'use strict';

/*
 * The wallet's agent tools behind the agent guard. Each tool is your own
 * wallet function (wallet-store.js); the guard asks Lunixi before it runs:
 *
 *   - the agent's signature is verified and must cover the body (strict +
 *     `requireBodyBound: 'auto'` for money; the mandate asks for it too);
 *   - the agent must present an active session it opened itself
 *     (`session.required`), so the mandate and the user come from that login;
 *   - a money tool holds the amount on the mandate; above `confirmationAbove`
 *     (or for an IBAN payout) the user confirms with a passkey first;
 *   - the hold is committed when your function succeeded, given back when it
 *     threw.
 *
 * Argument names follow the SDK's wallet mappings (`amount`, `currency`,
 * `sourceWalletAccountId`, `destinationWalletNo`, `iban`,
 * `creditWalletAccountId`); `reference` is the agent's id of the call (the
 * same when it retries).
 */

const {
  guardAgentTool,
  extendAgentToolMapping,
  walletTransferToolMapping,
  walletIbanPayoutToolMapping,
  walletTopUpToolMapping,
  accountReadToolTemplate,
  streamableHttpProofExtractor,
  AgentGuardRejectedError,
} = require('../../src');
const { WalletAgentAction } = require('./wallet-mandate');

/** The user and the mandate come from the agent's session (agent-records.js), never from the arguments. */
const fromSession = {
  subjectRef: (args, callContext) => callContext.customerId,
  mandateId: (args, callContext) => callContext.mandateId,
};

const balanceMapping = accountReadToolTemplate({
  toolName: 'wallet_balance',
  action: WalletAgentAction.BALANCE_READ,
  accountRef: 'walletAccountId',
  ...fromSession,
});
const transferMapping = extendAgentToolMapping(walletTransferToolMapping, fromSession);
const ibanPayoutMapping = extendAgentToolMapping(walletIbanPayoutToolMapping, fromSession);
const topUpMapping = extendAgentToolMapping(walletTopUpToolMapping, fromSession);

/** Masked for the confirmation statement: at most 6 digits ever reach Lunixi. */
const lastFour = (value) => (typeof value === 'string' && value.length >= 4 ? value.slice(-4) : '');

function createWalletTools({ lunixi, wallet, records, prompts, publicHost, log = console.log }) {
  const common = {
    identity: lunixi,
    policy: 'strict',
    surface: 'mcp',
    extractProof: streamableHttpProofExtractor({
      authority: publicHost,
      request: (callContext) => callContext.request,
      rawBody: (callContext) => callContext.rawBody,
    }),
    session: { token: (callContext) => callContext.sessionToken, required: true },
    requireBodyBound: 'auto',
    include: ['trust', 'agentHistory'],
    requestId: (callContext, args) => `${callContext.customerId}:${args.reference}`,
    onAudit: (event) => audit(event, log),
    onReject: (error) => refused(error),
  };

  // PASSKEY HOOK (see passkey-prompts.js): the statement first, verbatim, then the prompt.
  const confirmWithUser = async (ctx) => {
    const assertion = await prompts.ask({ userId: ctx.call.subjectRef, challenge: ctx.challenge.challenge, statement: ctx.statement });
    return assertion ? { type: 'webauthn', challengeId: ctx.challenge.challengeId, ...assertion } : null;
  };
  const money = (recipientDisplay) => ({
    ...common,
    confirmationChallenge: recipientDisplay ? { recipientDisplay } : true,
    onConfirmationRequired: confirmWithUser,
  });

  // The guard hands the tool the id of the hold this call commits (`guard.reservationId`):
  // kept with the wallet operation for disputes (`getReservationReceipt`).
  const done = (guard, callContext, operation, text) => {
    records.recordOperation(guard.idempotencyKey, {
      operationId: operation.operationId,
      userId: callContext.customerId,
      type: operation.type,
      ...(guard.reservationId ? { reservationId: guard.reservationId } : {}),
    });
    return { content: [{ type: 'text', text }], structuredContent: { operationId: operation.operationId } };
  };

  return {
    wallet_balance: guardAgentTool((args, callContext) => {
      const balance = wallet.balance({ userId: callContext.customerId, accountId: args.walletAccountId });
      return { content: [{ type: 'text', text: `${balance.balance} ${balance.currency} (minor units)` }], structuredContent: balance };
    }, { ...common, mapping: balanceMapping }),

    wallet_transfer: guardAgentTool((args, callContext, guard) => done(guard, callContext, wallet.transfer({
      userId: callContext.customerId,
      sourceAccountId: args.sourceWalletAccountId,
      destinationWalletNo: args.destinationWalletNo,
      amount: args.amount,
      currency: args.currency,
      idempotencyKey: guard.idempotencyKey,
    }), 'Transfer done.'), {
      ...money((callContext, args) => `Wallet •••• ${lastFour(args.destinationWalletNo)}`),
      mapping: transferMapping,
    }),

    wallet_iban_payout: guardAgentTool((args, callContext, guard) => done(guard, callContext, wallet.ibanPayout({
      userId: callContext.customerId,
      sourceAccountId: args.sourceWalletAccountId,
      iban: args.iban,
      amount: args.amount,
      currency: args.currency,
      idempotencyKey: guard.idempotencyKey,
    }), 'Payout sent.'), {
      ...money((callContext, args) => `IBAN TR•• •••• ${lastFour(args.iban)}`),
      mapping: ibanPayoutMapping,
    }),

    wallet_top_up: guardAgentTool((args, callContext, guard) => done(guard, callContext, wallet.topUp({
      userId: callContext.customerId,
      creditAccountId: args.creditWalletAccountId,
      amount: args.amount,
      currency: args.currency,
      idempotencyKey: guard.idempotencyKey,
    }), 'Top-up done.'), {
      ...money(null),
      mapping: topUpMapping,
    }),
  };
}

/** A refused call as an MCP tool result (reason codes only, no evidence). */
function refused(error) {
  if (!(error instanceof AgentGuardRejectedError)) throw error;
  return { isError: true, content: [{ type: 'text', text: 'The wallet did not run this call.' }], structuredContent: { outcome: error.outcome, reasonCodes: error.reasonCodes } };
}

/**
 * The audit line: event, tool, outcome and reason codes, and the publisher's
 * history as counts only. Never a token, a reference, an amount or a user id.
 */
function audit(event, log) {
  const counts = (window) => (window ? { verifications: window.verifications ?? 0, failedProofs: window.failedProofs ?? 0 } : undefined);
  log(JSON.stringify({
    event: event.event,
    tool: event.toolName,
    outcome: event.outcome ?? null,
    reasonCodes: event.reasonCodes ?? [],
    agentHistory: event.agentHistory ? { last24h: counts(event.agentHistory.last24h), last30d: counts(event.agentHistory.last30d) } : undefined,
  }));
}

module.exports = { createWalletTools, balanceMapping, transferMapping, ibanPayoutMapping, topUpMapping };
