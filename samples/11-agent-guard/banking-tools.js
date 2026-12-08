'use strict';

/*
 * Banking tools of YOUR MCP server behind the agent guard, built from the
 * templates: a money transfer (decimal amounts), a card setting and an
 * account read. Mount them into your own server; this file does not move
 * money. Every id, argument name and amount here is made up: use your own.
 *
 *   - Transfer: `balanced` = strict for money movement (verified agent, a
 *     mandate that covers the transfer, the amount held).
 *   - Card setting: strict as well (setting change).
 *   - Account read: a verified agent may read without a mandate; data reads
 *     may run while the verification is unavailable (`failOpenFor`).
 *
 * The last part shows the core (`createAgentGate`) for a framework where a
 * wrapper does not fit.
 */

const {
  guardAgentTool,
  createAgentGate,
  bankTransferToolTemplate,
  cardSettingToolTemplate,
  accountReadToolTemplate,
} = require('../../src');

/** Customer and mandate come from your own authenticated session. */
const fromSession = {
  subjectRef: (args, callContext) => callContext.customerId,
  mandateId: (args, callContext) => callContext.mandateId,
};

// Your tool's inputSchema: { reference, transfer: { amount: "1500.75", currency: "TRY", toIban }, fromAccount }
const transferMapping = bankTransferToolTemplate({
  toolName: 'send_eft',
  action: 'transfer.eft',
  amount: 'transfer.amount',
  amountFormat: 'decimal',          // "1500.75" TRY → "150075", exactly; "1500.755" is refused
  currency: 'transfer.currency',
  recipientRef: 'transfer.toIban',
  accountRef: 'fromAccount',
  ...fromSession,
});

// Your tool's inputSchema: { reference, cardId, onlinePayments: true | false }
const cardSettingMapping = cardSettingToolTemplate({
  toolName: 'card_online_payments',
  instrumentRef: 'cardId',
  ...fromSession,
});

// Your tool's inputSchema: { accountId, days }
const accountReadMapping = accountReadToolTemplate({
  toolName: 'read_transactions',
  accountRef: 'accountId',
  lookbackDays: 'days',
  ...fromSession,
});

function createBankingTools({ lunixi, bank, audit }) {
  const common = { identity: lunixi, onAudit: audit };

  const sendEft = guardAgentTool(
    (args, callContext, guard) => bank.sendEft({ ...args, idempotencyKey: guard.idempotencyKey }),
    { ...common, mapping: transferMapping, policy: 'balanced', requestId: (ctx, args) => `${ctx.customerId}:${args.reference}` },
  );

  const setOnlinePayments = guardAgentTool(
    (args) => bank.setCardOnlinePayments(args.cardId, args.onlinePayments),
    { ...common, mapping: cardSettingMapping, policy: 'balanced', requestId: (ctx, args) => `${ctx.customerId}:${args.reference}` },
  );

  const readTransactions = guardAgentTool(
    (args) => bank.listTransactions(args.accountId, args.days),
    {
      ...common,
      mapping: accountReadMapping,
      policy: 'balanced',
      failOpenFor: ['data_read'],
      // Each read is a new call: use your own id of the incoming request (the
      // same when the client retries it), not the arguments alone.
      requestId: (ctx) => `${ctx.customerId}:${ctx.callReference}`,
    },
  );

  return { sendEft, setOnlinePayments, readTransactions };
}

/**
 * The same transfer with the core: begin → your code → commit or release.
 * `refuse` builds your framework's error answer from the reason codes.
 */
function createTransferStep({ lunixi, bank, refuse }) {
  const gate = createAgentGate({
    identity: lunixi,
    mapping: transferMapping,
    policy: 'strict',
    requestId: (ctx, args) => `${ctx.customerId}:${args.reference}`,
  });
  return async function transferStep(args, callContext) {
    const handle = await gate.begin(args, callContext);
    if (handle.outcome !== 'allow') return refuse(handle.outcome, handle.reasonCodes);   // the hold was released
    try {
      const result = await bank.sendEft({ ...args, idempotencyKey: handle.keys.call });
      await handle.commit();                                                          // never throws for an API failure
      return result;
    } catch (error) {
      await handle.release('tool_failed');
      throw error;
    }
  };
}

module.exports = { createBankingTools, createTransferStep, transferMapping, cardSettingMapping, accountReadMapping };
