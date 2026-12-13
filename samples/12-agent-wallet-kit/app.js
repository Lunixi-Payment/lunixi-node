'use strict';

/*
 * The wallet kit as one Express app. Mount it into your wallet backend with
 * your own user and operator authentication:
 *
 *   authenticateUser(req)     → your wallet user's id, or null (your session cookie / token)
 *   authenticateOperator(req) → true for your back-office staff
 *
 * The agent routes (/agent, /mcp) have no user login: the agent proves itself
 * with its signature and the session it opened with the user's mandate.
 */

const express = require('express');
const { createConsentRouter } = require('./consent');
const { createAgentLoginRouter } = require('./agent-login');
const { createAgentMcpRouter } = require('./agent-mcp');
const { createWalletTools } = require('./wallet-tools');
const { createMyAgentsRouter } = require('./my-agents');
const { createOperatorRouter } = require('./operator');
const { createBrowserScreensRouter } = require('./browser-screens');
const { reply, errorAnswer } = require('./http-helpers');

function createWalletKitApp({ lunixi, wallet, records, prompts, publicHost, rpId, authenticateUser, authenticateOperator, log }) {
  if (typeof authenticateUser !== 'function' || typeof authenticateOperator !== 'function') {
    throw new Error('Pass your own authenticateUser and authenticateOperator.');
  }
  const app = express();
  app.disable('x-powered-by');
  // Keep the raw bytes: the agent's Content-Digest covers them (never logged, never sent to Lunixi).
  app.use(express.json({ limit: '64kb', verify: (req, res, buffer) => { req.rawBody = Buffer.from(buffer); } }));

  const tools = createWalletTools({ lunixi, wallet, records, prompts, publicHost, log });
  app.use('/agent', createAgentLoginRouter({ lunixi, records, publicHost }));
  app.use('/mcp', createAgentMcpRouter({ tools, records }));

  app.use('/me', async (req, res, next) => {
    try {
      const userId = await authenticateUser(req);
      if (!userId) return reply(res, 401, { code: 'login_required' });
      req.userId = userId;
      return next();
    } catch (error) { return next(error); }
  });
  app.use('/me/agents', createConsentRouter({ lunixi, records, publicHost, rpId }));
  app.use('/me', createMyAgentsRouter({ lunixi, records, prompts }));
  app.use('/me', createBrowserScreensRouter({ lunixi }));

  app.use('/ops', async (req, res, next) => {
    try {
      return (await authenticateOperator(req)) ? next() : reply(res, 403, { code: 'operator_required' });
    } catch (error) { return next(error); }
  });
  app.use('/ops', createOperatorRouter({ lunixi, records }));

  app.use(errorAnswer);
  return app;
}

module.exports = { createWalletKitApp };
