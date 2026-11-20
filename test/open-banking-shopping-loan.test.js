'use strict';

// Open banking (OPEN_BANKING), shopping loan (SHOPPING_LOAN), meal card (MEAL_CARD)
// and redirect wallets on POST /payments/direct/payment. The blocks follow the
// gateway's MethodPaymentSelectionDto (openBanking, shoppingLoan, mealCard).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  BasketItem,
  DirectMethodPaymentRequest,
  SplitPaymentRequest,
  PaymentMethod,
  PaymentActionType,
  DIRECT_METHOD_PAYMENT_FIELDS,
  METHOD_BLOCK_FIELDS,
  SHOPPING_LOAN_MAX_BASKET_ITEMS,
  SPLIT_LEG_BLOCK_FIELDS,
  SPLIT_PAYMENT_LEG_FIELDS,
  ConfigurationError,
} = require('../src');
const { basketItem, orderDetails, withOrder, completeOrder } = require('./fixtures/order-details');

const PAYMENT_ID = '3f1c2a9e-5b7d-4c1e-9a2b-6d8e0f1a2b3c';

function makeClient(answer) {
  const keys = LunixiClient.generateKeyPair();
  const calls = [];
  const fetch = async (url, options = {}) => {
    if (String(url).endsWith('/api/v1/auth/token')) {
      return jsonResponse(200, { access_token: 'bearer_x', expires_in: 3600 });
    }
    calls.push({ url, ...options });
    const [status, body] = answer(String(url), options);
    return jsonResponse(status, body);
  };
  const client = new LunixiClient({ baseUrl: 'https://gw.example.com', keyId: 'kid_1', privateKey: keys.privateKey, fetch, maxRetries: 0 });
  return { client, calls };
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(),
    text: async () => JSON.stringify(body),
  };
}

function redirectAnswer(paymentMethod, providerCode) {
  return [202, {
    status: 'partial',
    code: 'payment.action.required',
    statusCode: 202,
    data: {
      paymentId: PAYMENT_ID,
      orderId: 'ORD-OB-1',
      status: 'INITIATED',
      paymentMethod,
      providerCode,
      action: { id: 'act_1', type: 'REDIRECT', expiresAt: '2026-11-12T10:05:00.000Z', redirect: { url: 'https://pay.example.com/launch/abc' } },
    },
  }];
}

function basket(count, price = '1000') {
  return Array.from({ length: count }, (_, index) => new BasketItem({
    id: `i${index}`, name: 'Telefon', category1: 'Elektronik', itemType: 'PHYSICAL', price, productCategory: 'MOBILE_PHONE',
  }));
}

test('the direct/payment block list carries mealCard, openBanking and shoppingLoan', () => {
  assert.deepEqual([...METHOD_BLOCK_FIELDS], ['mobileBilling', 'wallet', 'promissoryNote', 'mealCard', 'openBanking', 'shoppingLoan', 'bankTransfer']);
  for (const block of ['mealCard', 'openBanking', 'shoppingLoan']) {
    assert.ok(DIRECT_METHOD_PAYMENT_FIELDS.includes(block), block);
  }
  assert.equal(SHOPPING_LOAN_MAX_BASKET_ITEMS, 100);
});

test('open banking sends the chosen bank in the openBanking block', () => {
  const body = new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-OB-1')
    .withMethodFields(PaymentMethod.OPEN_BANKING, 'COMPAY', { bankCode: '0062' })
    .withCallbackUrl('https://merchant.example.com/payment/callback')
    .toJSON();

  assert.deepEqual(body, {
    paymentMethod: 'OPEN_BANKING',
    amount: '5000',
    currency: 'TRY',
    orderId: 'ORD-OB-1',
    callbackUrl: 'https://merchant.example.com/payment/callback',
    openBanking: { providerCode: 'COMPAY', bankCode: '0062' },
  });
  for (const key of Object.keys(body)) assert.ok(DIRECT_METHOD_PAYMENT_FIELDS.includes(key), key);
});

test('shopping loan sends the shoppingLoan block with the basket', () => {
  const body = new DirectMethodPaymentRequest('2000', 'TRY', 'ORD-SL-1')
    .withMethodFields(PaymentMethod.SHOPPING_LOAN, 'COMPAY', { bankCode: '0062' })
    .withBasketItems(basket(2))
    .toJSON();

  assert.deepEqual(body.shoppingLoan, { providerCode: 'COMPAY', bankCode: '0062' });
  assert.equal(body.paymentMethod, 'SHOPPING_LOAN');
  assert.equal(body.basketItems.length, 2);
  assert.equal(body.basketItems[0].productCategory, 'MOBILE_PHONE');
  assert.equal(body.openBanking, undefined);
});

test('a shopping loan without a basket or with more than 100 items is refused before sending', () => {
  const request = () => new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-SL-2')
    .withMethodFields(PaymentMethod.SHOPPING_LOAN, 'COMPAY', { bankCode: '0062' });

  assert.throws(() => request().toJSON(), /requires basketItems/);
  assert.throws(() => request().withBasketItems([]).toJSON(), /requires basketItems/);
  assert.throws(() => request().withBasketItems(basket(101, '50')).toJSON(), /at most 100 basket items/);
  assert.doesNotThrow(() => request().withBasketItems(basket(100, '50')).toJSON());
  // Other methods do not need a basket.
  assert.doesNotThrow(() => new DirectMethodPaymentRequest('5000', 'TRY', 'O')
    .withMethodFields(PaymentMethod.OPEN_BANKING, 'COMPAY', { bankCode: '0062' }).toJSON());
});

test('meal card sends the mealCard block', () => {
  const body = new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-MC-1')
    .withMethodFields(PaymentMethod.MEAL_CARD, 'METROPOL', {})
    .toJSON();
  assert.deepEqual(body.mealCard, { providerCode: 'METROPOL' });
});

test('a redirect wallet is a wallet block with its providerCode and no fields', () => {
  for (const providerCode of ['COMPAY_PAYCELL_WALLET', 'COMPAY_FASTPAY', 'COMPAY_PASSO_WALLET']) {
    const body = new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-W-1')
      .withMethodFields(PaymentMethod.WALLET, providerCode)
      .toJSON();
    assert.deepEqual(body.wallet, { providerCode });
  }
});

test('open banking is posted signed and keyed; the REDIRECT action carries the URL', async () => {
  const { client, calls } = makeClient(() => redirectAnswer('OPEN_BANKING', 'COMPAY'));
  const request = completeOrder(new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-OB-1'), '5000')
    .withMethodFields(PaymentMethod.OPEN_BANKING, 'COMPAY', { bankCode: '0062' })
    .withCallbackUrl('https://merchant.example.com/payment/callback');

  const response = await client.payments.directMethodPayment(request, 'pay:ORD-OB-1');

  const call = calls.at(-1);
  assert.equal(call.url, 'https://gw.example.com/api/v1/payments/direct/payment');
  assert.equal(call.headers['Idempotency-Key'], 'pay:ORD-OB-1');
  assert.ok(call.headers['X-Signature']);
  assert.deepEqual(JSON.parse(call.body).openBanking, { providerCode: 'COMPAY', bankCode: '0062' });
  assert.equal(response.data.action.type, PaymentActionType.REDIRECT);
  assert.equal(response.data.action.redirect.url, 'https://pay.example.com/launch/abc');
});

test('raw bodies: one block per method, and a shopping loan needs its basket', async () => {
  const { client, calls } = makeClient(() => redirectAnswer('SHOPPING_LOAN', 'COMPAY'));
  const base = withOrder({ paymentMethod: 'OPEN_BANKING', amount: '5000', currency: 'TRY', orderId: 'O', openBanking: { providerCode: 'COMPAY', bankCode: '0062' } });
  // Buyer and billing address, no basket: a missing basket is refused for every method (order details).
  const loan = { ...orderDetails(), paymentMethod: 'SHOPPING_LOAN', amount: '1000', currency: 'TRY', orderId: 'O', shoppingLoan: { providerCode: 'COMPAY', bankCode: '0062' } };

  const bad = [
    { ...base, openBanking: undefined },
    { ...base, shoppingLoan: { bankCode: '0062' } },
    { ...base, mealCard: { providerCode: 'METROPOL' } },
    { ...base, installment: 1 },
    loan,
    { ...loan, basketItems: [] },
    { ...loan, amount: '1010', basketItems: Array.from({ length: 101 }, (_, i) => basketItem('10', 'VIRTUAL', `i${i}`)) },
    { ...loan, shoppingLoan: undefined, openBanking: { bankCode: '0062' }, basketItems: [basketItem('1000', 'VIRTUAL', 'i1')] },
  ];
  for (const body of bad) {
    await assert.rejects(() => client.payments.directMethodPayment(body, 'k-1'), ConfigurationError, JSON.stringify(body));
  }
  assert.equal(calls.length, 0);

  await client.payments.directMethodPayment(base, 'k-2');
  await client.payments.directMethodPayment(withOrder({ ...loan, basketItems: [{ id: 'i1', name: 'Telefon', category1: 'Elektronik', itemType: 'PHYSICAL', price: '1000' }] }), 'k-3');
  assert.equal(calls.length, 2);
});

test('open banking, shopping loan and meal card cannot be split payment legs', () => {
  assert.deepEqual([...SPLIT_LEG_BLOCK_FIELDS], ['mobileBilling', 'wallet', 'promissoryNote']);
  for (const block of ['mealCard', 'openBanking', 'shoppingLoan']) {
    assert.equal(SPLIT_PAYMENT_LEG_FIELDS.includes(block), false, block);
  }
  for (const method of [PaymentMethod.OPEN_BANKING, PaymentMethod.SHOPPING_LOAN, PaymentMethod.MEAL_CARD]) {
    assert.throws(
      () => new SplitPaymentRequest('10000', 'TRY', 'cuk_1').addMethodLeg(method, 'COMPAY', '10000', { bankCode: '0062' }),
      /cannot be a split payment leg/,
      method,
    );
  }
});
