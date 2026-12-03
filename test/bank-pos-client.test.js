'use strict';

/*
 * Contract source: the gateway bank-connect POS account routes (DTOs and mappers).
 * (POS accounts: paths and query fields; fields are proto camelCase).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BankConnectClient,
  BankPosClient,
  BankCapability,
  BankPosTransactionType,
  BankPosEvents,
  BANK_POS_EVENT_PATTERN,
  ConfigurationError,
} = require('../src');
const { BANK_POS_FILTERS } = require('../src/bank-connect/bank-connect-values');

const POS_ACCOUNT_ID = '7f3c2a1e-5b4d-4c6e-8f9a-0b1c2d3e4f50';
const TERMINAL_ID = '4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f';

/** A stand-in for the ApiClient: records each call and answers with `reply`. */
function fakeApi(reply) {
  const calls = [];
  return {
    calls,
    async request(method, path, body, options) {
      calls.push({ method, path, body, options });
      return reply;
    },
  };
}

const listReply = { status: 'success', data: { items: [{ acquiringAccountId: POS_ACCOUNT_ID }] }, pageInfo: { hasMore: false, nextCursor: null } };

test('bankConnect exposes posAccounts and the POS_ACQUIRING capability', () => {
  const client = new BankConnectClient(fakeApi(listReply));
  assert.ok(client.posAccounts instanceof BankPosClient);
  assert.equal(BankCapability.POS_ACQUIRING, 'POS_ACQUIRING');
});

test('POS webhook event names', () => {
  assert.equal(BankPosEvents.DAY_CLOSED, 'bank_pos.day_closed');
  assert.equal(BANK_POS_EVENT_PATTERN, 'bank_pos.*');
});

test('listAccounts is a signed GET with whitelisted filters only', async () => {
  const api = fakeApi(listReply);
  const page = await new BankPosClient(api).listAccounts({ connectionId: 'conn-1', limit: 10 });
  assert.equal(page.items[0].acquiringAccountId, POS_ACCOUNT_ID);
  assert.deepEqual(api.calls[0], {
    method: 'GET',
    path: '/api/v1/bank-connect/pos-accounts',
    body: null,
    options: { stepUp: true, query: { limit: 10, connectionId: 'conn-1' } },
  });
  await assert.rejects(() => new BankPosClient(api).listAccounts({ environment: 'test' }), ConfigurationError);
});

test('listTransactions builds the query and checks the window before sending', async () => {
  const api = fakeApi(listReply);
  const client = new BankPosClient(api);
  await client.listTransactions(POS_ACCOUNT_ID, {
    terminalId: TERMINAL_ID,
    from: new Date('2026-12-01T00:00:00+03:00'),
    to: '2026-12-02T00:00:00+03:00',
    type: [BankPosTransactionType.SALE, BankPosTransactionType.REFUND],
    cardBrand: ' VISA ',
    minAmountMinor: '100',
    maxAmountMinor: '50000',
    provisional: false,
  });
  const call = api.calls[0];
  assert.equal(call.path, `/api/v1/bank-connect/pos-accounts/${POS_ACCOUNT_ID}/transactions`);
  assert.deepEqual(call.options.query, {
    terminalId: TERMINAL_ID,
    from: '2026-11-30T21:00:00.000Z',
    to: '2026-12-02T00:00:00+03:00',
    type: 'SALE,REFUND',
    cardBrand: 'VISA',
    minAmountMinor: '100',
    maxAmountMinor: '50000',
    provisional: 'false',
  });
  for (const key of Object.keys(call.options.query)) assert.ok(BANK_POS_FILTERS.listPosTransactions.includes(key), key);

  await assert.rejects(() => client.listTransactions(POS_ACCOUNT_ID, { from: '2026-01-01T00:00:00Z', to: '2026-06-01T00:00:00Z' }), /92 days/);
  await assert.rejects(() => client.listTransactions(POS_ACCOUNT_ID, { from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' }), ConfigurationError);
  await assert.rejects(() => client.listTransactions(POS_ACCOUNT_ID, { type: 'PURCHASE' }), ConfigurationError);
  await assert.rejects(() => client.listTransactions(POS_ACCOUNT_ID, { minAmountMinor: '900', maxAmountMinor: '100' }), ConfigurationError);
  await assert.rejects(() => client.listTransactions(POS_ACCOUNT_ID, { provisional: 'yes' }), ConfigurationError);
  await assert.rejects(() => client.listTransactions(POS_ACCOUNT_ID, { cardBrand: 'VISA-1' }), ConfigurationError);
  await assert.rejects(() => client.listTransactions(POS_ACCOUNT_ID, { minAmountMinor: '-1' }), ConfigurationError);
  assert.equal(api.calls.length, 1, 'nothing invalid is sent');
});

test('statement takes YYYY-MM-DD value dates; day summary and sync use the account path', async () => {
  const api = fakeApi({ status: 'success', data: { acquiringAccountId: POS_ACCOUNT_ID } });
  const client = new BankPosClient(api);
  await client.listStatement(POS_ACCOUNT_ID, { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(api.calls[0].options.query, { from: '2026-12-01', to: '2026-12-31' });
  await assert.rejects(() => client.listStatement(POS_ACCOUNT_ID, { from: '2026-12-01T00:00:00Z' }), ConfigurationError);

  await client.getDaySummary(POS_ACCOUNT_ID, '2026-12-01');
  assert.equal(api.calls[1].path, `/api/v1/bank-connect/pos-accounts/${POS_ACCOUNT_ID}/days/2026-12-01`);
  await assert.rejects(() => client.getDaySummary(POS_ACCOUNT_ID, '01.12.2026'), ConfigurationError);

  await client.requestSync(POS_ACCOUNT_ID);
  assert.deepEqual(api.calls[2], {
    method: 'POST',
    path: `/api/v1/bank-connect/pos-accounts/${POS_ACCOUNT_ID}/sync`,
    body: null,
    options: { stepUp: true },
  });
  await assert.rejects(() => client.getAccount('  '), ConfigurationError);
});
