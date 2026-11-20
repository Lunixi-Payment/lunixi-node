'use strict';

// Para Transferi (BANK_TRANSFER): the bankTransfer block on POST /payments/direct/payment,
// the DISPLAY transfer instruction and the bank transfer exception endpoints.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  DirectMethodPaymentRequest,
  PaymentMethod,
  PaymentActionType,
  DIRECT_METHOD_PAYMENT_FIELDS,
  BANK_TRANSFER_OTHER_BANKS_CODE,
  PaymentBankTransferEvents,
  PaymentBankTransferExceptionKind,
  PaymentBankTransferExceptionStatus,
  BankTransferEvents,
  ConfigurationError,
} = require('../src');
const { withOrder } = require('./fixtures/order-details');

const PAYMENT_ID = 'a71c2e4b-0f6d-4b8a-9c1e-2d3f4a5b6c7d';
const EXCEPTION_ID = '3d2b9a1c-7e4f-4b2a-8c6d-1e2f3a4b5c6d';

function makeClient(answer) {
  const keys = LunixiClient.generateKeyPair();
  const calls = [];
  const fetch = async (url, options = {}) => {
    if (String(url).endsWith('/api/v1/auth/token')) {
      return jsonResponse(200, { access_token: 'bearer_x', expires_in: 3600 });
    }
    calls.push({ url: String(url), ...options });
    const [status, body] = answer(String(url), options);
    return jsonResponse(status, body);
  };
  const client = new LunixiClient({ baseUrl: 'https://gw.example.com', keyId: 'kid_1', privateKey: keys.privateKey, fetch, maxRetries: 0 });
  return { client, calls };
}

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, headers: new Map(), text: async () => JSON.stringify(body) };
}

const INSTRUCTION = {
  bankCode: '0062',
  bankName: 'Garanti BBVA',
  holderName: 'ÖRNEK TİCARET A.Ş.',
  iban: 'TR000006200000000000000001',
  amountMinor: '125000',
  currency: 'TRY',
  paymentCode: 'LNXK7Q3P9',
  expiresAt: '2026-11-18T20:59:59.999Z',
  otherBank: false,
};

test('bankTransfer is a direct/payment block; the event names do not collide with Bank Connect transfers', () => {
  assert.ok(DIRECT_METHOD_PAYMENT_FIELDS.includes('bankTransfer'));
  assert.equal(BANK_TRANSFER_OTHER_BANKS_CODE, '9999');
  assert.equal(PaymentBankTransferEvents.LATE_ARRIVAL, 'payment.bank_transfer.late_arrival');
  assert.deepEqual(Object.keys(PaymentBankTransferExceptionKind), ['LATE', 'UNDERPAID', 'OVERPAID']);
  assert.equal(PaymentBankTransferExceptionStatus.PENDING_DECISION, 'PENDING_DECISION');
  // Bank Connect outgoing transfers keep their own constant.
  assert.equal(BankTransferEvents.CREATED, 'bank_transfer.created');
});

test('the buyer bank goes in the bankTransfer block, without a provider code', () => {
  const body = new DirectMethodPaymentRequest('125000', 'TRY', 'ORDER-2041')
    .withMethodFields(PaymentMethod.BANK_TRANSFER, null, { bankCode: '0062' })
    .toJSON();
  assert.deepEqual(body, { paymentMethod: 'BANK_TRANSFER', amount: '125000', currency: 'TRY', orderId: 'ORDER-2041', bankTransfer: { bankCode: '0062' } });

  assert.throws(
    () => new DirectMethodPaymentRequest('125000', 'TRY', 'O').withMethodFields(PaymentMethod.BANK_TRANSFER, 'ANY', { bankCode: '0062' }),
    /takes no providerCode/,
  );
});

test('direct payment returns the DISPLAY transfer instruction; a raw body with providerCode is refused before sending', async () => {
  const { client, calls } = makeClient(() => [202, {
    status: 'partial',
    code: 'CUSTOMER_ACTION_REQUIRED',
    statusCode: 202,
    data: {
      paymentId: PAYMENT_ID, orderId: 'ORDER-2041', status: 'PROCESSING', paymentMethod: 'BANK_TRANSFER',
      action: { id: 'act_1', type: 'DISPLAY', expiresAt: INSTRUCTION.expiresAt, bankTransfer: INSTRUCTION },
    },
  }]);
  const raw = withOrder({ paymentMethod: 'BANK_TRANSFER', amount: '125000', currency: 'TRY', orderId: 'ORDER-2041', bankTransfer: { bankCode: '0062' } });

  await assert.rejects(
    () => client.payments.directMethodPayment({ ...raw, bankTransfer: { providerCode: 'X', bankCode: '0062' } }, 'k-0'),
    ConfigurationError,
  );
  assert.equal(calls.length, 0);

  const response = await client.payments.directMethodPayment(raw, 'pay:ORDER-2041');
  assert.equal(calls.at(-1).url, 'https://gw.example.com/api/v1/payments/direct/payment');
  assert.deepEqual(JSON.parse(calls.at(-1).body).bankTransfer, { bankCode: '0062' });
  assert.equal(response.data.action.type, PaymentActionType.DISPLAY);
  assert.equal(response.data.action.bankTransfer.paymentCode, 'LNXK7Q3P9');
});

test('exception endpoints: signed list with filters, accept and refunded by id', async () => {
  const { client, calls } = makeClient((url) => [200, {
    status: 'success', code: 'SUCCESS', statusCode: 200,
    data: url.includes('/accept') || url.includes('/refunded') ? { id: EXCEPTION_ID, status: 'ACCEPTED' } : { items: [] },
  }]);

  await client.payments.listBankTransferExceptions({ environment: 'LIVE', status: 'PENDING_DECISION', limit: 20 });
  const list = new URL(calls.at(-1).url);
  assert.equal(list.pathname, '/api/v1/payments/bank-transfer/exceptions');
  assert.deepEqual(Object.fromEntries(list.searchParams), { environment: 'LIVE', status: 'PENDING_DECISION', limit: '20' });
  assert.ok(calls.at(-1).headers['X-Signature']);

  await client.payments.listBankTransferExceptions();
  assert.equal(new URL(calls.at(-1).url).search, '');

  await client.payments.acceptBankTransferException(EXCEPTION_ID);
  assert.equal(calls.at(-1).url, `https://gw.example.com/api/v1/payments/bank-transfer/exceptions/${EXCEPTION_ID}/accept`);
  assert.equal(calls.at(-1).method, 'POST');

  await client.payments.markBankTransferExceptionRefunded(EXCEPTION_ID);
  assert.equal(calls.at(-1).url, `https://gw.example.com/api/v1/payments/bank-transfer/exceptions/${EXCEPTION_ID}/refunded`);
});

test('invalid exception filters and ids are refused before sending', async () => {
  const { client, calls } = makeClient(() => [200, { status: 'success', data: { items: [] } }]);
  for (const filters of [{ environment: 'live' }, { status: 'OPEN' }, { limit: 0 }, { limit: 201 }, 'LIVE']) {
    await assert.rejects(() => client.payments.listBankTransferExceptions(filters), ConfigurationError, JSON.stringify(filters));
  }
  await assert.rejects(() => client.payments.acceptBankTransferException('not-a-uuid'), ConfigurationError);
  await assert.rejects(() => client.payments.markBankTransferExceptionRefunded(''), ConfigurationError);
  assert.equal(calls.length, 0);
});
