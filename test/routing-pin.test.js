'use strict';

// Routing pin (`routing: { providerCode?, credentialId?, mode? }`) on the
// payment bodies and GET /payments/connections.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  CardDetails,
  CreateIntentRequest,
  DirectMethodPaymentRequest,
  InstallmentOptionsRequest,
  SplitPaymentRequest,
  CreatePaymentLinkRequest,
  PaymentMethod,
  PaymentLinkUsage,
  RoutingPinMode,
  RoutingPinOutcome,
  RoutingPinReason,
  RoutingPinErrorCode,
  RoutingPinMismatch,
  ROUTING_PIN_FIELDS,
  PaymentConnectionStatus,
  PaymentConnectionEvents,
  PAYMENT_CONNECTION_FIELDS,
  PAYMENT_CONNECTION_STATUS_CHANGED_FIELDS,
  SubscriptionEvents,
  SUBSCRIPTION_ROUTING_FIELDS,
  SUBSCRIPTION_ROUTING_BLOCK_FIELDS,
  SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS,
  PAYMENT_LINK_CREATE_ONLY_FIELDS,
  DIRECT_METHOD_PAYMENT_FIELDS,
  SPLIT_PAYMENT_LEG_FIELDS,
  SUBSCRIPTION_ROUTES,
  ConfigurationError,
} = require('../src');
const { completeOrder, withOrder } = require('./fixtures/order-details');

const CREDENTIAL_ID = '8b1f0c3a-2d4e-4f6a-9b8c-1d2e3f4a5b6c';
const CARD = { cardHolderName: 'Ada Yilmaz', cardNumber: '5400000000000004', expireMonth: '12', expireYear: '30', cvcNumber: '123' };

function makeClient(answer = () => [200, { status: 'success', code: 'SUCCESS', data: {} }]) {
  const keys = LunixiClient.generateKeyPair();
  const calls = [];
  const fetch = async (url, options = {}) => {
    if (String(url).endsWith('/api/v1/auth/token')) return jsonResponse(200, { access_token: 'bearer_x', expires_in: 3600 });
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

test('value sets match the contract', () => {
  assert.deepEqual(Object.values(RoutingPinMode), ['PREFER', 'STRICT']);
  assert.deepEqual(Object.values(RoutingPinOutcome), ['APPLIED', 'FALLBACK']);
  assert.deepEqual(Object.values(RoutingPinReason), [
    'INACTIVE', 'MAINTENANCE', 'CAPACITY', 'ENVIRONMENT_MISMATCH', 'CURRENCY_NOT_SUPPORTED', 'AMOUNT_OUT_OF_RANGE',
    'INSTALLMENT_NOT_AUTHORIZED', 'THREE_DS_NOT_SUPPORTED', 'TWO_D_NOT_SUPPORTED', 'BANK_NOT_ENABLED', 'REWARD_BINDING',
  ]);
  assert.deepEqual(Object.values(RoutingPinErrorCode), [
    'payment.routing.credential_unknown', 'payment.routing.provider_not_connected', 'payment.routing.pin_mismatch',
    'payment.routing.pin_not_eligible', 'payment.routing.pin_conflict', 'payment.routing.pin_violation',
    'installment.quote.pin_mismatch',
  ]);
  assert.deepEqual(Object.values(RoutingPinMismatch), ['PROVIDER_CREDENTIAL', 'BLOCK_PROVIDER', 'PAYMENT_METHOD', 'ENVIRONMENT']);
  assert.deepEqual([...ROUTING_PIN_FIELDS], ['providerCode', 'credentialId', 'mode']);
  assert.deepEqual(Object.values(PaymentConnectionStatus), ['ACTIVE', 'MAINTENANCE', 'INACTIVE', 'DELETED']);
  assert.equal(PaymentConnectionEvents.STATUS_CHANGED, 'payment.connection.status_changed');
  assert.deepEqual([...PAYMENT_CONNECTION_STATUS_CHANGED_FIELDS], [
    'credentialId', 'merchantId', 'providerCode', 'displayName', 'environment', 'status', 'previousStatus',
  ]);
  assert.equal(SubscriptionEvents.ROUTING_PIN_BLOCKED, 'subscription.routing_pin_blocked');
  assert.deepEqual([...SUBSCRIPTION_ROUTING_FIELDS], ['requested', 'blocked']);
  assert.deepEqual([...SUBSCRIPTION_ROUTING_BLOCK_FIELDS], ['code', 'reason', 'at']);
  assert.deepEqual([...SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS], ['subscriptionId', 'invoiceId', 'routing', 'code', 'reason', 'blockedAt']);
  assert.ok(DIRECT_METHOD_PAYMENT_FIELDS.includes('routing'));
  assert.ok(SPLIT_PAYMENT_LEG_FIELDS.includes('routing'));
  assert.ok(SUBSCRIPTION_ROUTES.create.optional.includes('routing'));
  assert.deepEqual([...PAYMENT_LINK_CREATE_ONLY_FIELDS], ['environment']);
  assert.equal(SUBSCRIPTION_ROUTES.updateRouting.path, '/api/v1/subscriptions/subscriptions/:subscriptionId/routing');
});

test('a card payment carries the pin as given; without a pin the body has no routing', () => {
  const pinned = completeOrder(new DirectMethodPaymentRequest('10000', 'TRY', 'ORD-PIN-1'), '10000')
    .withCard(new CardDetails(CARD))
    .withRouting({ credentialId: CREDENTIAL_ID, mode: RoutingPinMode.STRICT })
    .toJSON();
  assert.deepEqual(pinned.routing, { credentialId: CREDENTIAL_ID, mode: 'STRICT' });

  const plain = completeOrder(new DirectMethodPaymentRequest('10000', 'TRY', 'ORD-PIN-2'), '10000')
    .withCard(new CardDetails(CARD))
    .toJSON();
  assert.equal(Object.prototype.hasOwnProperty.call(plain, 'routing'), false);
});

test('the pin object is checked before sending', () => {
  const request = () => new DirectMethodPaymentRequest('10000', 'TRY', 'ORD-PIN-3');
  for (const bad of [
    {},
    { mode: 'STRICT' },
    { credentialId: 'not-a-uuid' },
    { providerCode: 'has space' },
    { providerCode: 'PROVIDER_A', mode: 'strict' },
    { providerCode: 'PROVIDER_A', extra: true },
    null,
    [],
  ]) {
    assert.throws(() => request().withRouting(bad), ConfigurationError, JSON.stringify(bad));
  }
  assert.deepEqual(request().withRouting({ providerCode: 'PROVIDER_A' }).payload.routing, { providerCode: 'PROVIDER_A' });
});

test('a non-card block providerCode must equal routing.providerCode; BANK_TRANSFER takes no routing', () => {
  const wallet = () => completeOrder(new DirectMethodPaymentRequest('10000', 'TRY', 'ORD-PIN-4'), '10000')
    .withMethodFields(PaymentMethod.WALLET, 'PROVIDER_A');
  assert.deepEqual(wallet().withRouting({ credentialId: CREDENTIAL_ID }).toJSON().routing, { credentialId: CREDENTIAL_ID });
  assert.throws(() => wallet().withRouting({ providerCode: 'PROVIDER_B' }).toJSON(), ConfigurationError);

  const transfer = completeOrder(new DirectMethodPaymentRequest('10000', 'TRY', 'ORD-PIN-5'), '10000')
    .withMethodFields(PaymentMethod.BANK_TRANSFER, null, { bankCode: '9999' })
    .withRouting({ credentialId: CREDENTIAL_ID });
  assert.throws(() => transfer.toJSON(), ConfigurationError);
});

test('directMethodPayment checks a raw body routing (block mismatch) before any request', async () => {
  const { client, calls } = makeClient();
  const body = withOrder({
    paymentMethod: 'WALLET', amount: '10000', currency: 'TRY', orderId: 'ORD-PIN-6',
    wallet: { providerCode: 'PROVIDER_A' }, routing: { providerCode: 'PROVIDER_B' },
  });
  await assert.rejects(() => client.payments.directMethodPayment(body, 'idem-pin-6-000000'), ConfigurationError);
  assert.equal(calls.length, 0);
});

test('checkout intent, installment quote and payment link carry the pin', async () => {
  const { client, calls } = makeClient((url) => [200, url.endsWith('/intents')
    ? { status: 'success', code: 'SUCCESS', data: { token: 'tok', paymentId: 'p1' } }
    : { status: 'success', code: 'SUCCESS', data: {} }]);
  const routing = { providerCode: 'PROVIDER_A', mode: RoutingPinMode.PREFER };

  await client.payments.createIntent(completeOrder(new CreateIntentRequest('10000', 'TRY', 'ORD-PIN-7'), '10000').withRouting(routing));
  await client.payments.installmentOptions(new InstallmentOptionsRequest('10000', 'TRY').withBinOrPan('540000').withRouting(routing));
  await client.paymentLinks.create(CreatePaymentLinkRequest.fixed(PaymentLinkUsage.SINGLE_USE, '10000', 'TRY', 'Order').withRouting(routing), 'link-pin-7-0000');

  const bodies = calls.map((call) => JSON.parse(call.body));
  assert.deepEqual([bodies[0].routing, bodies[1].routing, bodies[2].checkout.routing], [routing, routing, routing]);
  assert.equal('routing' in bodies[2], false);
  await assert.rejects(() => client.payments.createIntent(withOrder({ amount: '10000', currency: 'TRY', orderId: 'ORD-PIN-8', routing: {} })), ConfigurationError);
  // A link's pin is `checkout.routing`, on create and update; `routing` is not a link field.
  await assert.rejects(() => client.paymentLinks.update('link-1', 1, { routing }), ConfigurationError);
  await client.paymentLinks.update('link-1', 1, { checkout: { requireThreeDs: false, paymentMethods: [], routing } });
  assert.deepEqual(JSON.parse(calls[3].body).checkout.routing, routing);
  await assert.rejects(() => client.paymentLinks.update('link-1', 1, { checkout: { routing: { mode: 'STRICT' } } }), ConfigurationError);
  const kept = CreatePaymentLinkRequest.fixed(PaymentLinkUsage.SINGLE_USE, '10000', 'TRY', 'Order')
    .withRouting(routing).withCheckout({ requireThreeDs: true }).toJSON();
  assert.deepEqual(kept.checkout, { requireThreeDs: true, paymentMethods: [], routing });
});

test('an installment quote with a STRICT pin the target does not offer comes back with routing', async () => {
  const routing = {
    requested: { providerCode: null, credentialId: CREDENTIAL_ID, mode: 'STRICT' },
    outcome: null,
    reason: RoutingPinReason.MAINTENANCE,
  };
  const { client } = makeClient(() => [200, { success: true, code: 'INSTALLMENT_QUOTE_UNAVAILABLE', data: { binding: false, methods: {}, routing } }]);
  const answer = await client.payments.installmentOptions(new InstallmentOptionsRequest('10000', 'TRY')
    .withBinOrPan('540000').withRouting({ credentialId: CREDENTIAL_ID, mode: 'STRICT' }));
  assert.deepEqual(answer.data.routing, routing);
});

test('split legs carry their own pin; a method leg pin must match the leg provider', () => {
  const split = () => completeOrder(new SplitPaymentRequest('10000', 'TRY', 'owner-1'), '10000').withOrderId('ORD-PIN-9');
  const body = split()
    .addCardLeg('stored-card-1', '6000', { routing: { credentialId: CREDENTIAL_ID, mode: 'STRICT' } })
    .addMethodLeg(PaymentMethod.MOBILE_BILLING, 'PROVIDER_A', '4000', {}, { routing: { credentialId: CREDENTIAL_ID } })
    .toJSON();
  assert.deepEqual(body.legs[0].routing, { credentialId: CREDENTIAL_ID, mode: 'STRICT' });
  assert.deepEqual(body.legs[1].routing, { credentialId: CREDENTIAL_ID });
  assert.throws(() => split()
    .addCardLeg('stored-card-1', '6000')
    .addMethodLeg(PaymentMethod.MOBILE_BILLING, 'PROVIDER_A', '4000', {}, { routing: { providerCode: 'PROVIDER_B' } })
    .toJSON(), ConfigurationError);
});

test('subscription create sends a checked routing', async () => {
  const { client, calls } = makeClient(() => [200, { status: 'success', code: 'SUCCESS', data: { id: 'sub_1' } }]);
  await client.subscriptions.create({ customerId: 'cus_1', planId: 'plan_1', routing: { credentialId: CREDENTIAL_ID, mode: 'STRICT' } }, 'sub-pin-key-0001');
  assert.deepEqual(JSON.parse(calls[0].body).routing, { credentialId: CREDENTIAL_ID, mode: 'STRICT' });
  await assert.rejects(() => client.subscriptions.create({ customerId: 'cus_1', planId: 'plan_1', routing: { mode: 'STRICT' } }, 'sub-pin-key-0002'), ConfigurationError);
});

test('subscription updateRouting sends a pin, or null to remove it', async () => {
  const answer = {
    id: 'sub_1',
    status: 'PAST_DUE',
    routing: {
      requested: { providerCode: null, credentialId: CREDENTIAL_ID, mode: 'STRICT' },
      blocked: { code: 'payment.routing.pin_not_eligible', reason: 'TWO_D_NOT_SUPPORTED', at: '2026-11-25T10:00:00.000Z' },
    },
  };
  const { client, calls } = makeClient(() => [200, { status: 'success', code: 'SUCCESS', data: answer }]);
  const subscription = await client.subscriptions.updateRouting('sub_1', { credentialId: CREDENTIAL_ID, mode: 'STRICT' }, { reason: 'new account' });
  await client.subscriptions.updateRouting('sub_1', null);
  assert.equal(calls[0].method, 'POST');
  assert.ok(calls[0].url.endsWith('/api/v1/subscriptions/subscriptions/sub_1/routing'));
  assert.deepEqual(JSON.parse(calls[0].body), { routing: { credentialId: CREDENTIAL_ID, mode: 'STRICT' }, reason: 'new account' });
  assert.deepEqual(JSON.parse(calls[1].body), { routing: null });
  assert.deepEqual(Object.keys(subscription.routing), [...SUBSCRIPTION_ROUTING_FIELDS]);
  assert.deepEqual(Object.keys(subscription.routing.blocked), [...SUBSCRIPTION_ROUTING_BLOCK_FIELDS]);
  await assert.rejects(() => client.subscriptions.updateRouting('sub_1', undefined), ConfigurationError);
  await assert.rejects(() => client.subscriptions.updateRouting('sub_1', {}), ConfigurationError);
  await assert.rejects(() => client.subscriptions.updateRouting('sub_1', null, { reason: 'x'.repeat(501) }), ConfigurationError);
  assert.equal(calls.length, 2);
});

test('connections.list is a signed GET with the method filter', async () => {
  const row = {
    credentialId: CREDENTIAL_ID, providerCode: 'PROVIDER_A', providerName: 'Provider A', displayName: 'Blocked settlement',
    paymentMethods: ['CARD'], environment: 'LIVE', status: 'ACTIVE', supports2D: true, supports3DS: true, installment: true, currencies: ['TRY'],
  };
  const { client, calls } = makeClient(() => [200, { status: 'success', code: 'SUCCESS', data: { connections: [row] } }]);
  const all = await client.payments.connections.list();
  await client.payments.connections.list({ paymentMethod: 'QR' });
  assert.deepEqual(Object.keys(all.data.connections[0]), [...PAYMENT_CONNECTION_FIELDS]);
  assert.equal(calls[0].method, 'GET');
  assert.ok(calls[0].url.endsWith('/api/v1/payments/connections'));
  assert.ok(calls[0].headers['X-Signature']);
  assert.ok(calls[1].url.endsWith('/api/v1/payments/connections?paymentMethod=QR_CODE'));
  await assert.rejects(() => client.payments.connections.list({ method: 'CARD' }), ConfigurationError);
  await assert.rejects(() => client.payments.connections.list({ paymentMethod: 'card' }), ConfigurationError);
  assert.equal(calls.length, 2);
});
