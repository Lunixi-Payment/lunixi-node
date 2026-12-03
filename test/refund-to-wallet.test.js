'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ConfigurationError,
  REFUND_TO_WALLET_FIELDS,
  REFUND_TO_WALLET_ELIGIBILITY_FIELDS,
  RefundToWalletMatchStrength,
  RefundToWalletEligibilityReason,
  WALLET_PARTIAL_REFUND_UNSUPPORTED,
} = require('../src');
const { PaymentClient } = require('../src/payment/payment-client');

const INTENT = 'pi_01HZX';

function recordingClient(answer = { status: 'success', data: {} }) {
  const calls = [];
  const client = new PaymentClient({
    request: async (method, path, body, options) => {
      calls.push({ method, path, body, options });
      return answer;
    },
  });
  return { client, calls };
}

test('refund-to-wallet field lists and values match the gateway DTOs', () => {
  assert.deepEqual([...REFUND_TO_WALLET_FIELDS], ['amount', 'reason', 'programId', 'customerId']);
  assert.deepEqual([...REFUND_TO_WALLET_ELIGIBILITY_FIELDS], ['customerId', 'programId']);
  assert.deepEqual(Object.values(RefundToWalletMatchStrength), ['STRONG', 'WEAK', 'NONE']);
  assert.equal(RefundToWalletEligibilityReason.WALLET_REQUIRES_LIVE_PAYMENT, 'WALLET_REQUIRES_LIVE_PAYMENT');
  assert.equal(WALLET_PARTIAL_REFUND_UNSUPPORTED, 'payment.refund.wallet_partial_unsupported');
});

test('refundToWallet posts the given fields, signed, with the Idempotency-Key', async () => {
  const { client, calls } = recordingClient();
  await client.refundToWallet(INTENT, { amount: '1500', reason: 'store credit', programId: 'wp_1', customerId: 'cust_10241' }, ' rtw-order-1 ');
  await client.refundToWallet(INTENT, {}, 'rtw-order-2');
  assert.deepEqual(calls[0], {
    method: 'POST',
    path: `/api/v1/payments/${INTENT}/refund-to-wallet`,
    body: { amount: '1500', reason: 'store credit', programId: 'wp_1', customerId: 'cust_10241' },
    options: { stepUp: true, idempotencyKey: 'rtw-order-1' },
  });
  assert.equal(calls[1].body, null, 'no amount: the remaining refundable amount, no body');
  assert.equal(calls[1].options.idempotencyKey, 'rtw-order-2');
});

test('refundToWalletEligibility posts customerId / programId without a key', async () => {
  const answer = { status: 'success', data: { eligible: true, matchedBy: 'CUSTOMER_ID', matchStrength: 'STRONG', maskedTarget: 'A*** L***', defaultDestination: 'CARD', reason: 'MATCHED' } };
  const { client, calls } = recordingClient(answer);
  const result = await client.refundToWalletEligibility(INTENT, { customerId: 'cust_10241' });
  await client.refundToWalletEligibility(INTENT);
  assert.equal(result.data.defaultDestination, 'CARD');
  assert.deepEqual(calls[0], {
    method: 'POST',
    path: `/api/v1/payments/${INTENT}/refund-to-wallet/eligibility`,
    body: { customerId: 'cust_10241' },
    options: { stepUp: true },
  });
  assert.deepEqual(calls[1].body, {}, 'an empty body is sent (signed)');
});

test('refund-to-wallet calls are checked before anything is sent', async () => {
  const { client, calls } = recordingClient();
  const cases = [
    [() => client.refundToWallet(INTENT, { amount: '1500' }), /Idempotency-Key is required/],
    [() => client.refundToWallet(INTENT, { amount: '1500' }, '  '), /Idempotency-Key is required/],
    [() => client.refundToWallet(INTENT, { amount: 1500 }, 'k'), /canonical string in minor units/],
    [() => client.refundToWallet(INTENT, { amount: '0' }, 'k'), /canonical string in minor units/],
    [() => client.refundToWallet(INTENT, { amount: '15.00' }, 'k'), /canonical string in minor units/],
    [() => client.refundToWallet(INTENT, { phone: '+905551112233' }, 'k'), /does not accept phone/],
    [() => client.refundToWallet(INTENT, { paymentIntentId: INTENT }, 'k'), /does not accept paymentIntentId/],
    [() => client.refundToWallet(INTENT, { customerId: '' }, 'k'), /customerId must be a non-empty string/],
    [() => client.refundToWallet(INTENT, { programId: 7 }, 'k'), /programId must be a non-empty string/],
    [() => client.refundToWallet('', {}, 'k'), /requires a payment intent id/],
    [() => client.refundToWalletEligibility(INTENT, { amount: '1500' }), /does not accept amount/],
    [() => client.refundToWalletEligibility(INTENT, { customerId: ' ' }), /customerId must be a non-empty string/],
    [() => client.refundToWalletEligibility(' '), /requires a payment intent id/],
  ];
  for (const [run, message] of cases) {
    await assert.rejects(run, (error) => error instanceof ConfigurationError && message.test(error.message), String(message));
  }
  assert.equal(calls.length, 0);
});
