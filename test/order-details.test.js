'use strict';

// Order details every payment endpoint requires: buyer, billing address and the
// basket (shipping address for a PHYSICAL item; card storage takes no basket).
// The SDK refuses a body without them before sending, naming the gateway paths.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CardDetails,
  CreateIntentRequest,
  DirectMethodPaymentRequest,
  SplitPaymentRequest,
  StoreCardRequest,
  PaymentMethod,
  ORDER_DETAILS_REQUIRED_FIELDS,
  BUYER_REQUIRED_FIELDS,
  ADDRESS_REQUIRED_FIELDS,
  BASKET_ITEM_REQUIRED_FIELDS,
  OrderFieldErrorCode,
  missingOrderDetails,
  ConfigurationError,
} = require('../src');
const { PaymentClient } = require('../src/payment/payment-client');
const { BUYER, ADDRESS, basketItem, orderDetails, withOrder, completeOrder } = require('./fixtures/order-details');

function makePayments() {
  const calls = [];
  const payments = new PaymentClient({
    request: async (method, path, body) => { calls.push({ method, path, body }); return { success: true, data: {} }; },
  });
  return { payments, calls };
}

const without = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));

test('the required field lists match the gateway', () => {
  assert.deepEqual([...ORDER_DETAILS_REQUIRED_FIELDS], ['buyer', 'billingAddress', 'basketItems']);
  assert.deepEqual([...BUYER_REQUIRED_FIELDS], ['name', 'surname', 'identityNumber', 'email', 'gsmNumber', 'city', 'country', 'zipCode', 'ip']);
  assert.deepEqual([...ADDRESS_REQUIRED_FIELDS], ['contactName', 'address', 'city', 'country', 'zipCode']);
  assert.deepEqual([...BASKET_ITEM_REQUIRED_FIELDS], ['id', 'name', 'category1', 'itemType', 'price']);
  assert.equal(OrderFieldErrorCode.FIELD_REQUIRED, 'payment.order.field_required');
  for (const list of [ORDER_DETAILS_REQUIRED_FIELDS, BUYER_REQUIRED_FIELDS, ADDRESS_REQUIRED_FIELDS, BASKET_ITEM_REQUIRED_FIELDS]) {
    assert.ok(Object.isFrozen(list));
  }
});

test('complete order details have no missing field', () => {
  assert.deepEqual(missingOrderDetails(orderDetails('1000')), []);
  assert.deepEqual(missingOrderDetails(orderDetails('1000', 'PHYSICAL')), []);
  assert.deepEqual(missingOrderDetails({ ...orderDetails(), basketItems: [basketItem('600', 'VIRTUAL', 'a'), basketItem('400', 'PHYSICAL', 'b')], shippingAddress: { ...ADDRESS } }), []);
});

test('a missing or incomplete buyer is named by path', () => {
  const complete = orderDetails('1000');
  assert.deepEqual(missingOrderDetails(without(complete, 'buyer')), ['buyer']);
  assert.deepEqual(missingOrderDetails({ ...complete, buyer: null }), ['buyer']);
  assert.deepEqual(missingOrderDetails({ ...complete, buyer: 'Ada' }), ['buyer']);
  assert.deepEqual(missingOrderDetails({ ...complete, buyer: { ...without(BUYER, 'ip'), email: '   ' } }), ['buyer.email', 'buyer.ip']);
  assert.deepEqual(
    missingOrderDetails({ ...complete, buyer: {} }),
    BUYER_REQUIRED_FIELDS.map((field) => `buyer.${field}`),
  );
});

test('a missing or incomplete billing address is named by path', () => {
  const complete = orderDetails('1000');
  assert.deepEqual(missingOrderDetails(without(complete, 'billingAddress')), ['billingAddress']);
  assert.deepEqual(missingOrderDetails({ ...complete, billingAddress: { ...ADDRESS, city: '' } }), ['billingAddress.city']);
  assert.deepEqual(missingOrderDetails({}), ['buyer', 'billingAddress', 'basketItems']);
});

test('the basket needs at least one item with every required field', () => {
  const order = orderDetails();
  assert.deepEqual(missingOrderDetails(order), ['basketItems']);
  assert.deepEqual(missingOrderDetails({ ...order, basketItems: [] }), ['basketItems']);
  assert.deepEqual(missingOrderDetails({ ...order, basketItems: 'SKU-1' }), ['basketItems']);
  assert.deepEqual(missingOrderDetails({ ...order, basketItems: [null] }), ['basketItems.0']);
  assert.deepEqual(
    missingOrderDetails({ ...order, basketItems: [basketItem('500', 'VIRTUAL', 'a'), without(basketItem('500'), 'category1', 'price')] }),
    ['basketItems.1.category1', 'basketItems.1.price'],
  );
});

test('a PHYSICAL item requires the shipping address; a given shipping address must be complete', () => {
  const physical = { ...orderDetails(), basketItems: [basketItem('1000', 'PHYSICAL')] };
  assert.deepEqual(missingOrderDetails(physical), ['shippingAddress']);
  assert.deepEqual(missingOrderDetails({ ...physical, shippingAddress: without(ADDRESS, 'zipCode') }), ['shippingAddress.zipCode']);
  assert.deepEqual(missingOrderDetails({ ...physical, shippingAddress: { ...ADDRESS } }), []);

  const virtual = orderDetails('1000');
  assert.deepEqual(missingOrderDetails({ ...virtual, shippingAddress: without(ADDRESS, 'contactName') }), ['shippingAddress.contactName']);
});

test('{ basket: false } checks only the buyer and the billing address (card storage)', () => {
  assert.deepEqual(missingOrderDetails(orderDetails(), { basket: false }), []);
  assert.deepEqual(missingOrderDetails({}, { basket: false }), ['buyer', 'billingAddress']);
  assert.deepEqual(missingOrderDetails({ ...orderDetails(), buyer: without(BUYER, 'gsmNumber') }, { basket: false }), ['buyer.gsmNumber']);
});

test('createIntent and createMarketplaceIntent refuse a body without order details before sending', async () => {
  const { payments, calls } = makePayments();

  await assert.rejects(
    payments.createIntent(new CreateIntentRequest('1000', 'TRY', 'ORD-OD-1'), 'k-1'),
    (error) => error instanceof ConfigurationError && /A payment intent requires the order details: buyer, billingAddress, basketItems\./.test(error.message),
  );
  await assert.rejects(
    payments.createIntent({ ...orderDetails(), amount: '1000', currency: 'TRY', orderId: 'ORD-OD-1', basketItems: [basketItem('1000', 'PHYSICAL')] }, 'k-2'),
    (error) => error instanceof ConfigurationError && /: shippingAddress\./.test(error.message),
  );
  await assert.rejects(
    payments.createMarketplaceIntent(withOrder({ amount: '1000', currency: 'TRY', orderId: 'ORD-OD-1', buyer: without(BUYER, 'email') }), 'k-3'),
    (error) => error instanceof ConfigurationError && /A marketplace payment intent requires the order details: buyer\.email\./.test(error.message),
  );
  assert.equal(calls.length, 0);

  await payments.createIntent(completeOrder(new CreateIntentRequest('1000', 'TRY', 'ORD-OD-1'), '1000'), 'k-4');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.buyer, BUYER);
  assert.deepEqual(calls[0].body.basketItems, [basketItem('1000')]);
});

test('a checkout intent may leave out buyer.ip: the Lunixi form takes it from the browser', async () => {
  const { payments, calls } = makePayments();
  const noIp = { ...orderDetails('1000'), buyer: without(BUYER, 'ip') };
  assert.deepEqual(missingOrderDetails(noIp, { checkoutIntent: true }), []);
  assert.deepEqual(missingOrderDetails(noIp), ['buyer.ip']);
  await payments.createIntent({ ...noIp, amount: '1000', currency: 'TRY', orderId: 'ORD-OD-2' }, 'k-5');
  await payments.createMarketplaceIntent(withOrder({ amount: '1000', currency: 'TRY', orderId: 'ORD-OD-3', buyer: without(BUYER, 'ip') }), 'k-6');
  assert.equal(calls.length, 2);
  assert.equal('ip' in calls[0].body.buyer, false);
  await assert.rejects(
    payments.directMethodPayment({ ...noIp, paymentMethod: 'MOBILE_BILLING', amount: '1000', currency: 'TRY', orderId: 'ORD-OD-4', mobileBilling: { providerCode: 'p', gsmNumber: '+905321234567' } }, 'k-7'),
    (error) => error instanceof ConfigurationError && /buyer\.ip/.test(error.message),
  );
});

test('directMethodPayment refuses a body without order details before sending', async () => {
  const { payments, calls } = makePayments();
  const request = () => new DirectMethodPaymentRequest('5000', 'TRY', 'ORD-OD-2')
    .withMethodFields(PaymentMethod.MOBILE_BILLING, null, { gsmNumber: '+905350000000' });

  await assert.rejects(
    payments.directMethodPayment(request(), 'k-1'),
    (error) => error instanceof ConfigurationError && /A direct method payment requires the order details: buyer, billingAddress, basketItems\./.test(error.message),
  );
  await assert.rejects(
    payments.directMethodPayment(request().withBuyer({ ...BUYER }).withBillingAddress({ ...ADDRESS }), 'k-2'),
    (error) => error instanceof ConfigurationError && /: basketItems\./.test(error.message),
  );
  assert.equal(calls.length, 0);

  await payments.directMethodPayment(completeOrder(request(), '5000'), 'k-3');
  assert.equal(calls.length, 1);
});

test('createSplitPayment and SplitPaymentRequest.toJSON refuse a body without order details', async () => {
  const { payments, calls } = makePayments();
  const request = () => new SplitPaymentRequest('10000', 'TRY', 'cuk_1').addCardLeg('ct_1', '10000');

  assert.throws(() => request().toJSON(), /A split payment requires the order details: buyer, billingAddress, basketItems\./);
  await assert.rejects(
    payments.createSplitPayment(completeOrder(request()), 'split-k-1'),
    (error) => error instanceof ConfigurationError && /: basketItems\./.test(error.message),
  );
  await assert.rejects(
    payments.createSplitPayment(withOrder({ totalAmount: '10000', currency: 'TRY', ownerRef: 'cuk_1', legs: [{ cardToken: 'ct_1', amount: '10000' }], billingAddress: undefined }), 'split-k-2'),
    (error) => error instanceof ConfigurationError && /: billingAddress\./.test(error.message),
  );
  assert.equal(calls.length, 0);

  const physical = completeOrder(request(), '10000', 'PHYSICAL').toJSON();
  assert.deepEqual(physical.shippingAddress, ADDRESS);
  await payments.createSplitPayment(completeOrder(request(), '10000'), 'split-k-3');
  assert.equal(calls.length, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].body, 'shippingAddress'), false, 'no shipping address is sent for a VIRTUAL basket');
});

test('storeCard requires the buyer and the billing address but no basket', async () => {
  const { payments, calls } = makePayments();
  const card = new CardDetails({ cardHolderName: 'Ada Yilmaz', cardNumber: '5400000000000004', expireMonth: '12', expireYear: '28', cvcNumber: '123' });
  const request = () => new StoreCardRequest(card, 'cuk_1', 'https://merchant.example/store-card-return').withCurrency('TRY');

  assert.throws(() => payments.storeCard(request(), 'store-k-1'), (error) => error instanceof ConfigurationError
    && /Storing a card requires the order details: buyer, billingAddress\./.test(error.message));
  assert.throws(() => payments.storeCard(request().withBuyer({ ...BUYER }), 'store-k-2'), /: billingAddress\./);
  assert.equal(calls.length, 0);

  await payments.storeCard(completeOrder(request()), 'store-k-3');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/v1/payments/cards');
  assert.deepEqual(calls[0].body.buyer, BUYER);
  assert.deepEqual(calls[0].body.billingAddress, ADDRESS);
  assert.equal(calls[0].body.basketItems, undefined);
});
