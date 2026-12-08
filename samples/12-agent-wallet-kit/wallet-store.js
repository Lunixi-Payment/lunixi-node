'use strict';

/*
 * YOUR wallet, kept in memory for the sample. It stands for your own ledger:
 * Lunixi does not hold this money and the sample never calls Lunixi's wallet
 * product (`client.wallet`). Replace every function with your ledger's call,
 * keeping the same rules: the account belongs to the user, the amount is a
 * canonical minor-unit string, and the idempotency key makes a retried call
 * return the first result instead of moving money twice.
 */

const crypto = require('node:crypto');

const MINOR = /^(0|[1-9][0-9]{0,17})$/;

class WalletError extends Error {
  constructor(code) {
    super(code);
    this.name = 'WalletError';
    this.code = code;
  }
}

function createWalletStore() {
  /** accountId → { userId, currency, balance: bigint } */
  const accounts = new Map();
  /** walletNo → accountId */
  const walletNumbers = new Map();
  /** idempotencyKey → operation (a retried call gets the same operation) */
  const operations = new Map();

  function openAccount({ userId, accountId, walletNo, currency = 'TRY', balance = '0' }) {
    accounts.set(accountId, { userId, currency, balance: BigInt(balance) });
    walletNumbers.set(walletNo, accountId);
  }

  function ownAccount(userId, accountId) {
    const account = accounts.get(accountId);
    if (!account || account.userId !== userId) throw new WalletError('account_not_found');
    return account;
  }

  function minor(amount) {
    if (typeof amount !== 'string' || !MINOR.test(amount) || amount === '0') throw new WalletError('amount_invalid');
    return BigInt(amount);
  }

  function once(idempotencyKey, run) {
    if (operations.has(idempotencyKey)) return operations.get(idempotencyKey);
    const operation = { operationId: `op_${crypto.randomUUID()}`, ...run(), at: new Date().toISOString() };
    operations.set(idempotencyKey, operation);
    return operation;
  }

  function debit(account, amount, currency) {
    if (account.currency !== currency) throw new WalletError('currency_mismatch');
    if (account.balance < amount) throw new WalletError('insufficient_funds');
    account.balance -= amount;
  }

  return {
    openAccount,

    balance({ userId, accountId }) {
      const account = ownAccount(userId, accountId);
      return { accountId, currency: account.currency, balance: account.balance.toString() };
    },

    transfer({ userId, sourceAccountId, destinationWalletNo, amount, currency, idempotencyKey }) {
      return once(idempotencyKey, () => {
        const source = ownAccount(userId, sourceAccountId);
        const targetId = walletNumbers.get(destinationWalletNo);
        const target = targetId && accounts.get(targetId);
        if (!target || targetId === sourceAccountId) throw new WalletError('recipient_not_found');
        if (target.currency !== currency) throw new WalletError('currency_mismatch');
        const value = minor(amount);
        debit(source, value, currency);
        target.balance += value;
        return { type: 'transfer', amount, currency };
      });
    },

    ibanPayout({ userId, sourceAccountId, iban, amount, currency, idempotencyKey }) {
      return once(idempotencyKey, () => {
        if (typeof iban !== 'string' || !/^TR[0-9]{24}$/.test(iban)) throw new WalletError('iban_invalid');
        debit(ownAccount(userId, sourceAccountId), minor(amount), currency);
        // Your payout rail sends the money to the IBAN here.
        return { type: 'iban_payout', amount, currency };
      });
    },

    topUp({ userId, creditAccountId, amount, currency, idempotencyKey }) {
      return once(idempotencyKey, () => {
        const account = ownAccount(userId, creditAccountId);
        if (account.currency !== currency) throw new WalletError('currency_mismatch');
        // Your funding source (the user's saved card, a bank pull) is charged here.
        account.balance += minor(amount);
        return { type: 'top_up', amount, currency };
      });
    },
  };
}

module.exports = { createWalletStore, WalletError };
