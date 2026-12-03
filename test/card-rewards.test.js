'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { LunixiClient, CardDetails, DirectMethodPaymentRequest, SplitPaymentRequest, ConfigurationError } = require('../src');
const { completeOrder } = require('./fixtures/order-details');
const { rewardSelection, assertRewardSelection } = require('../src/payment/card-reward-values');
const id = '3f1c2a9e-5b7d-4c1e-9a2b-6d8e0f1a2b3c';
const card = { cardHolderName: 'Synthetic Buyer', cardNumber: '5400000000000004', expireMonth: '12', expireYear: '30', cvcNumber: '123' };
const request = { orderId: 'reward-order', amount: '10000', currency: 'TRY' };
function client() {
  const calls = [];
  const keys = LunixiClient.generateKeyPair();
  const sdk = new LunixiClient({ baseUrl: 'https://gateway.example', keyId: 'test', privateKey: keys.privateKey, maxRetries: 0,
    fetch: async (url, options) => {
      if (url.endsWith('/auth/token')) return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ access_token: 'test', expires_in: 3600 }) };
      calls.push({ url, ...options });
      return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ data: { amountMinor: '9007199254740993' } }) };
    } });
  return { sdk, calls };
}
test('reward reads use signed read endpoints and preserve minor strings without charging', async () => {
  const f = client();
  await f.sdk.payments.listCardRewards(request);
  const result = await f.sdk.payments.queryCardRewards({ ...request, card, optionId: 'opt1_' + 'a'.repeat(43), emailAddress: 'buyer@example.test', ipAddress: '203.0.113.1' });
  assert.equal(result.data.amountMinor, '9007199254740993');
  assert.deepEqual(f.calls.map(c => c.url.split('/api/v1')[1]), ['/payments/direct/rewards/options', '/payments/direct/rewards/query']);
  for (const call of f.calls) {
    assert.equal(call.method, 'POST'); assert.ok(call.headers['X-Signature']);
    assert.equal(JSON.parse(call.body).amount, '10000');
  }
  await assert.rejects(() => f.sdk.payments.listCardRewards({ ...request, amount: 10000 }), ConfigurationError);
  assert.equal(f.calls.length, 2);
});
test('existing direct and split requests carry an approved selection; totals remain the full charge', () => {
  const direct = completeOrder(new DirectMethodPaymentRequest('10000', 'TRY', 'reward-order'), '10000')
    .withCard(new CardDetails(card)).withCardRewardSelection(id, '2000').toJSON();
  assert.equal(direct.amount, '10000'); assert.deepEqual(direct.cardRewardSelection, { selectionId: id, amountMinor: '2000' });
  const split = completeOrder(new SplitPaymentRequest('10000', 'TRY', 'owner'), '10000').withOrderId('reward-order')
    .addRewardCardLeg(new CardDetails(card), '6000', id, '2000').addCardLeg('stored-other-card', '4000').toJSON();
  assert.deepEqual(split.legs[0].cardRewardSelection, direct.cardRewardSelection);
  assert.equal(split.legs[0].amount, '6000'); assert.equal(split.totalAmount, '10000');
  assert.equal(split.legs[0].card.cardSave, undefined);
});
test('reward amounts are strings and cannot enable a different method, 3DS, preauth or saved cards', () => {
  for (const amount of [2000, null, '02000', '0', '-1']) assert.throws(() => rewardSelection(id, amount), ConfigurationError);
  const base = { card, cardRewardSelection: rewardSelection(id, '2000') };
  for (const change of [{ force3D: true }, { preauth: true }, { paymentMethod: 'WALLET' }, { cardToken: 'stored' }, { card: { ...card, cardSave: true } }])
    assert.throws(() => assertRewardSelection({ ...base, ...change }), ConfigurationError);
});
