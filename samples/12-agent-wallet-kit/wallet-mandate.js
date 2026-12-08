'use strict';

/*
 * What a wallet user allows an AI agent to do: the mandate request the
 * consent screen sends. Lunixi records and enforces it; the wallet stays
 * yours. Every amount here is made up (minor units, TRY): use your own.
 */

const { IDENTITY_AGENT_ACTIONS } = require('../../src');

/** The catalog codes this wallet lets an agent use (catalog version 2). */
const WalletAgentAction = Object.freeze({
  LOGIN: 'auth.login',
  TOKEN_REFRESH: 'auth.token_refresh',
  BALANCE_READ: 'account.balance_read',
  TRANSFER: 'wallet.transfer',
  IBAN_PAYOUT: 'wallet.withdraw_iban',
  TOP_UP: 'wallet.top_up',
});

for (const code of Object.values(WalletAgentAction)) {
  if (!IDENTITY_AGENT_ACTIONS.includes(code)) throw new Error(`${code} is not in the action catalog of this SDK.`);
}

const CURRENCY = 'TRY';
const MAX_VALID_DAYS = 90;

/**
 * The create body of `identity.agentMandates.create` for one user and one
 * agent publisher. The same object goes to `createConfirmationChallenge` and,
 * with the passkey assertion, to `create`: build it once and keep it.
 *
 * `publicHost` is the host the agent calls (your login and tool endpoints);
 * the server refuses a call that reached another host.
 */
function walletMandateRequest({ userId, issuerId, validDays = 30, publicHost, now = new Date() }) {
  if (!Number.isInteger(validDays) || validDays < 1 || validDays > MAX_VALID_DAYS) {
    throw new RangeError(`validDays must be an integer from 1 to ${MAX_VALID_DAYS}.`);
  }
  const validUntil = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000).toISOString();
  return {
    subject: { type: 'account', id: userId },
    agent: { issuerId },
    limits: { perTransactionMax: '200000', totalMax: '1000000', currency: CURRENCY, maxCount: 200 },
    validUntil,
    audience: publicHost,
    actions: [
      { code: WalletAgentAction.LOGIN, limits: { maxCount: 60 } },
      { code: WalletAgentAction.TOKEN_REFRESH, limits: { maxCount: 500 } },
      { code: WalletAgentAction.BALANCE_READ },
      { code: WalletAgentAction.TRANSFER, limits: { perTransactionMax: '200000' } },
      { code: WalletAgentAction.IBAN_PAYOUT, limits: { perTransactionMax: '100000' }, requiresConfirmation: true },
      { code: WalletAgentAction.TOP_UP, limits: { perTransactionMax: '200000' } },
    ],
    velocity: [{ windowSeconds: 24 * 60 * 60, maxAmount: '500000' }],
    // Above 500.00 TRY the user confirms with a passkey (the guard asks).
    confirmationAbove: '50000',
    // No debit and no hold for an agent call whose signature does not cover the body.
    integrity: { requireBodyBound: true },
  };
}

module.exports = { WalletAgentAction, walletMandateRequest, CURRENCY, MAX_VALID_DAYS };
