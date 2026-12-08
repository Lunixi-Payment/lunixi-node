'use strict';

/*
 * The endpoint the agent calls the wallet tools on: a minimal MCP
 * Streamable HTTP handler (`tools/list`, `tools/call`, one JSON-RPC message
 * per POST). Use your MCP server library instead if you have one; what
 * matters is the call context handed to the guarded tool: the HTTP request,
 * the raw body exactly as received, the session token the agent presented
 * and the user and mandate of that session.
 */

const express = require('express');
const { SESSION_HEADER } = require('./agent-login');

const REFERENCE = /^[A-Za-z0-9._:-]{8,64}$/;

const money = (account) => ({
  type: 'object',
  required: ['reference', 'amount', 'currency', account],
  properties: {
    reference: { type: 'string', description: 'Your id of this call; the same when you retry it.' },
    amount: { type: 'string', description: 'Minor units, e.g. "12500" for 125.00 TRY.' },
    currency: { type: 'string', enum: ['TRY'] },
    [account]: { type: 'string' },
  },
});

const TOOL_LIST = [
  { name: 'wallet_balance', description: 'Read the balance of one of the user\'s wallet accounts.',
    inputSchema: { type: 'object', required: ['reference', 'walletAccountId'], properties: { reference: { type: 'string' }, walletAccountId: { type: 'string' } } } },
  { name: 'wallet_transfer', description: 'Send money to another wallet.',
    inputSchema: withField(money('sourceWalletAccountId'), 'destinationWalletNo') },
  { name: 'wallet_iban_payout', description: 'Send money from the wallet to a bank account (IBAN).',
    inputSchema: withField(money('sourceWalletAccountId'), 'iban') },
  { name: 'wallet_top_up', description: 'Add money to a wallet account from the user\'s saved funding source.',
    inputSchema: money('creditWalletAccountId') },
];

function withField(schema, field) {
  return { ...schema, required: [...schema.required, field], properties: { ...schema.properties, [field]: { type: 'string' } } };
}

function createAgentMcpRouter({ tools, records }) {
  const router = express.Router();

  router.post('/', async (req, res, next) => {
    const message = req.body ?? {};
    const answer = (body) => res.set({ 'Cache-Control': 'no-store' }).json({ jsonrpc: '2.0', id: message.id ?? null, ...body });
    try {
      if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
        return answer({ error: { code: -32600, message: 'Invalid request' } });
      }
      if (message.method === 'tools/list') return answer({ result: { tools: TOOL_LIST } });
      if (message.method !== 'tools/call') return answer({ error: { code: -32601, message: 'Method not found' } });

      const name = message.params?.name;
      const args = message.params?.arguments;
      const tool = Object.prototype.hasOwnProperty.call(tools, name) ? tools[name] : null;
      if (!tool) return answer({ error: { code: -32602, message: 'Unknown tool' } });
      if (!args || typeof args !== 'object' || typeof args.reference !== 'string' || !REFERENCE.test(args.reference)) {
        return answer({ error: { code: -32602, message: 'Invalid arguments' } });
      }

      const sessionToken = req.get(SESSION_HEADER) ?? null;
      const session = records.sessionOfToken(sessionToken);
      if (!session) {
        return answer({ result: { isError: true, content: [{ type: 'text', text: 'Log in first.' }], structuredContent: { reasonCodes: ['session_missing'] } } });
      }
      const result = await tool(args, {
        request: { method: req.method, url: req.originalUrl, headers: req.headers },
        rawBody: req.rawBody ?? null,
        sessionToken,
        customerId: session.userId,
        mandateId: session.mandateId,
      });
      return answer({ result });
    } catch (error) {
      // Your wallet refused (insufficient funds, unknown account …): the hold was given back.
      if (error && error.name === 'WalletError') {
        return answer({ result: { isError: true, content: [{ type: 'text', text: 'The wallet refused this call.' }], structuredContent: { code: error.code } } });
      }
      return next(error);
    }
  });

  return router;
}

module.exports = { createAgentMcpRouter, TOOL_LIST };
