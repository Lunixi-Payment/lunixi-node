'use strict';

/*
 * Contract source: the PHP SDK's Lunixi\Sdk\Subscription clients (same routes,
 * Idempotency-Key rules and wire values). Names in the fixtures are fictional.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  SubscriptionsClient,
  SubscriptionStatus,
  SubscriptionEvents,
  SubscriptionCollectionMethod,
  SubscriptionPortalSdkMode,
  SUBSCRIPTION_ROUTES,
  isSubscriptionActive,
  isSubscriptionTerminal,
  subscriptionPortalUrl,
  ConfigurationError,
} = require('../src');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';

function jsonResponse(status, body, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Map(Object.entries(headers)), text: async () => JSON.stringify(body) };
}

function makeClient(responder = () => jsonResponse(200, { success: true, data: {} })) {
  const keys = LunixiClient.generateKeyPair();
  const calls = [];
  const fetch = async (url, options = {}) => {
    const call = { url: String(url), ...options };
    if (call.url === BASE_URL + TOKEN_PATH) return jsonResponse(200, { access_token: 'at_test_1', expires_in: 1800 });
    calls.push(call);
    return responder(call);
  };
  const client = new LunixiClient({ baseUrl: BASE_URL, keyId: 'mk_test_sk_kid_1', privateKey: keys.privateKey, fetch, maxRetries: 0 });
  return { subscriptions: client.subscriptions, calls };
}

const bodyOf = (call) => (call.body ? JSON.parse(call.body) : null);

test('client.subscriptions is a SubscriptionsClient with every sub-client', () => {
  const { subscriptions } = makeClient();
  assert.ok(subscriptions instanceof SubscriptionsClient);
  for (const name of ['plans', 'customers', 'cards', 'invoices', 'portal', 'products', 'features', 'addons', 'usage']) {
    assert.equal(typeof subscriptions[name], 'object', name);
  }
});

test('the route table is bearer-only and keeps the API paths', () => {
  for (const [name, route] of Object.entries(SUBSCRIPTION_ROUTES)) {
    assert.equal(route.stepUp, false, name);
    assert.match(route.path, /^\/api\/(v1|panel\/v1)\/subscriptions\//, name);
  }
  assert.equal(SUBSCRIPTION_ROUTES.create.idempotencyKey, 'required');
  assert.equal(SUBSCRIPTION_ROUTES['portal.createPortalLink'].path, '/api/panel/v1/subscriptions/portal/links');
});

test('values match the PHP constants', () => {
  assert.equal(SubscriptionStatus.PAST_DUE, 'PAST_DUE');
  assert.equal(SubscriptionEvents.TRIAL_WILL_END, 'subscription.trial_will_end');
  assert.equal(SubscriptionEvents.INVOICE_PAYMENT_FAILED, 'invoice.payment_failed');
  assert.equal(SubscriptionEvents.CARD_EXPIRING_SOON, 'card.expiring_soon');
  assert.equal(Object.keys(SubscriptionEvents).length, 23);
  assert.ok(isSubscriptionActive({ status: 'PAST_DUE' }));
  assert.ok(!isSubscriptionActive('PAUSED'));
  assert.ok(isSubscriptionTerminal('CANCELED'));
});

test('create sends the Idempotency-Key in the header and the body, bearer-only', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(201, { success: true, data: {
    id: 'sub_1', status: 'ACTIVE', customerId: 'cus_1', planId: 'plan_1', priceSnapshotAmount: '9900', priceSnapshotCurrency: 'TRY',
  } }));
  const sub = await subscriptions.create({ customerId: 'cus_1', planId: 'plan_1', paymentCardId: 'card_1', collectionMethod: SubscriptionCollectionMethod.AUTO_CHARGE }, 'idem-sub-1');
  assert.equal(sub.id, 'sub_1');
  assert.equal(sub.priceSnapshotAmount, '9900');
  const [call] = calls;
  assert.equal(call.method, 'POST');
  assert.equal(call.url, `${BASE_URL}/api/v1/subscriptions/subscriptions`);
  assert.equal(call.headers['Idempotency-Key'], 'idem-sub-1');
  assert.equal(call.headers['X-Signature'], undefined);
  assert.deepEqual(bodyOf(call), { customerId: 'cus_1', planId: 'plan_1', paymentCardId: 'card_1', collectionMethod: 'AUTO_CHARGE', idempotencyKey: 'idem-sub-1' });
});

test('create refuses a missing key, an unknown field and an unknown collection method before sending', async () => {
  const { subscriptions, calls } = makeClient();
  await assert.rejects(subscriptions.create({ customerId: 'cus_1', planId: 'plan_1' }), ConfigurationError);
  await assert.rejects(subscriptions.create({ customerId: 'cus_1', planId: 'plan_1', amount: '1' }, 'k1'), /does not accept amount/);
  await assert.rejects(subscriptions.create({ customerId: 'cus_1', planId: 'plan_1', collectionMethod: 'CASH' }, 'k1'), ConfigurationError);
  await assert.rejects(subscriptions.create({ customerId: 'cus_1', planId: 'plan_1', idempotencyKey: 'a' }, 'b'), /differ/);
  assert.equal(calls.length, 0);
});

test('cancel, pause, resume and changePlan', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(200, { success: true, data: { id: 'sub_1', status: 'ACTIVE' } }));
  await subscriptions.cancel('sub_1', { atPeriodEnd: true, reason: 'too expensive' });
  await subscriptions.pause('sub_1');
  await subscriptions.pause('sub_1', '2026-12-01T00:00:00Z');
  await subscriptions.resume('sub_1');
  await subscriptions.changePlan('sub_1', { newPlanId: 'plan_2', behavior: 'next_period' }, 'idem-cp-1');

  assert.equal(calls[0].url, `${BASE_URL}/api/v1/subscriptions/subscriptions/sub_1/cancel`);
  assert.deepEqual(bodyOf(calls[0]), { cancelAtPeriodEnd: true, reason: 'too expensive' });
  assert.equal(calls[1].body, null);
  assert.deepEqual(bodyOf(calls[2]), { resumeAt: '2026-12-01T00:00:00Z' });
  assert.equal(calls[3].url, `${BASE_URL}/api/v1/subscriptions/subscriptions/sub_1/resume`);
  assert.equal(calls[3].body, null);
  assert.equal(calls[4].url, `${BASE_URL}/api/v1/subscriptions/subscriptions/sub_1/change-plan`);
  assert.equal(calls[4].headers['Idempotency-Key'], 'idem-cp-1');
  assert.deepEqual(bodyOf(calls[4]), { newPlanId: 'plan_2', behavior: 'NEXT_PERIOD', idempotencyKey: 'idem-cp-1' });
});

test('plan lists read the cursor envelope and send booleans as true/false', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(200, {
    success: true,
    data: [{ id: 'plan_1', name: 'Pro', price: '9900', currency: 'TRY' }],
    nextPageToken: 'tok_next',
    pageSize: 20,
  }));
  const page = await subscriptions.plans.list({ includeArchived: false, productId: 'prod_1' });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].price, '9900');
  assert.equal(page.nextPageToken, 'tok_next');
  assert.equal(page.hasMore, true);
  assert.equal(page.pageSize, 20);
  assert.match(calls[0].url, /includeArchived=false/);
  assert.match(calls[0].url, /productId=prod_1/);
  await assert.rejects(subscriptions.plans.list({ archived: true }), /does not accept the filter/);
});

test('plans.create checks price, currency and the billing rule', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(201, { success: true, data: { id: 'plan_1', price: '0' } }));
  const plan = { productId: 'prod_1', code: 'free', name: 'Free', price: '0', currency: 'try', billing: { frequency: 'monthly' } };
  await subscriptions.plans.create(plan, 'idem-plan-1');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/subscriptions/plans`);
  assert.equal(calls[0].headers['Idempotency-Key'], 'idem-plan-1');
  assert.deepEqual(bodyOf(calls[0]).billing, { frequency: 'MONTHLY', interval: 1 });
  assert.equal(bodyOf(calls[0]).currency, 'TRY');

  await assert.rejects(subscriptions.plans.create({ ...plan, price: 9900 }), /price must be a canonical string/);
  await assert.rejects(subscriptions.plans.create({ ...plan, currency: 'XXX' }), ConfigurationError);
  await assert.rejects(subscriptions.plans.create({ ...plan, billing: { frequency: 'HOURLY' } }), ConfigurationError);
  await assert.rejects(subscriptions.plans.create({ ...plan, billing: { frequency: 'DAILY', interval: 0 } }), ConfigurationError);
  assert.equal(calls.length, 1);
});

test('an answer with a numeric amount is refused', async () => {
  const { subscriptions } = makeClient(() => jsonResponse(200, { success: true, data: { id: 'inv_1', totalAmount: 9900 } }));
  await assert.rejects(subscriptions.invoices.get('inv_1'), /totalAmount must be a canonical string/);
});

test('cards.add sends the token and refuses card numbers without echoing them', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(201, { success: true, data: { id: 'card_1', last4: '4242', isDefault: true } }));
  const card = await subscriptions.cards.add({ customerId: 'cus_1', paymentMethodToken: 'tok_abc', brand: 'VISA', last4: '4242', expireMonth: 12, expireYear: 2030, isDefault: true });
  assert.equal(card.last4, '4242');
  assert.equal(bodyOf(calls[0]).paymentMethodToken, 'tok_abc');

  const error = await subscriptions.cards.add({ customerId: 'cus_1', paymentMethodToken: 'tok_abc', cardNumber: '4111111111111111' }).catch((caught) => caught);
  assert.ok(error instanceof ConfigurationError);
  assert.match(error.message, /cardNumber/);
  assert.doesNotMatch(error.message, /4111/);
  assert.equal(calls.length, 1);
});

test('cards.list, setDefault, deactivate and invoice operations', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(200, { success: true, data: [] }));
  await subscriptions.cards.list('cus_1', { pageSize: 10 });
  await subscriptions.cards.setDefault('card_1');
  await subscriptions.cards.deactivate('card_1');
  await subscriptions.invoices.list({ subscriptionId: 'sub_1', status: 'OPEN' });
  await subscriptions.invoices.void('inv_1', 'duplicate');
  await subscriptions.invoices.retryCharge('inv_1', 'idem-retry-1');

  assert.match(calls[0].url, /\/api\/v1\/subscriptions\/cards\?customerId=cus_1&includeInactive=false&pageSize=10$/);
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/subscriptions/cards/card_1/set-default`);
  assert.equal(calls[2].method, 'DELETE');
  assert.equal(calls[2].body, null);
  assert.match(calls[3].url, /subscriptionId=sub_1&status=OPEN/);
  assert.deepEqual(bodyOf(calls[4]), { reason: 'duplicate' });
  assert.equal(calls[5].url, `${BASE_URL}/api/v1/subscriptions/invoices/inv_1/retry-charge`);
  assert.equal(calls[5].headers['Idempotency-Key'], 'idem-retry-1');
});

test('customers: upsert by externalId and lookup by external id', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(200, { success: true, data: { id: 'cus_1', externalId: 'u-42' } }));
  await subscriptions.customers.upsert({
    externalId: 'u-42', name: 'Ada', surname: 'Lovelace', email: 'ada@example.com', gsmNumber: '+905350000000',
    identityNumber: '11111111111', billingAddress: 'Test Street 1', billingCity: 'Istanbul', billingCountry: 'Turkey', billingZipCode: '34000',
  }, 'idem-cus-1');
  await subscriptions.customers.getByExternalId('u-42');
  await subscriptions.customers.adjustCredit('cus_1', { amountMinor: '500', currency: 'TRY', type: 'GRANT' });
  assert.equal(calls[0].method, 'PUT');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/subscriptions/customers`);
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/subscriptions/customers/by-external/u-42`);
  assert.equal(calls[2].url, `${BASE_URL}/api/v1/subscriptions/customers/cus_1/credit-balance/adjust`);
  await assert.rejects(subscriptions.customers.adjustCredit('cus_1', { amountMinor: 5 }), /amountMinor/);
});

test('portal SDK session reads the proof at the envelope root', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(200, {
    success: true, code: 'OK', portalToken: 'cp_abc', sessionProof: 'hmac_xyz', proofNonce: 'nonce_1', proofExpiresAt: '2026-06-16T03:00:00Z',
  }));
  const session = await subscriptions.portal.createSdkSession('cus_1', 'https://shop.example', { sdkMode: SubscriptionPortalSdkMode.HYBRID });
  assert.equal(session.portalToken, 'cp_abc');
  assert.equal(session.sessionProof, 'hmac_xyz');
  assert.equal(session.proofNonce, 'nonce_1');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/subscriptions/portal/sdk-session`);
  assert.deepEqual(bodyOf(calls[0]), { customerId: 'cus_1', origin: 'https://shop.example', sdkMode: 'HYBRID' });
  await assert.rejects(subscriptions.portal.createSdkSession('cus_1', 'https://shop.example', { sdkMode: 'EMBED' }), ConfigurationError);
});

test('portal link is created on the panel route and gives the hosted URL', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(201, { success: true, data: { id: 'lnk_1', customerId: 'cus_1', token: 'cp_xyz', status: 'ACTIVE' } }));
  const link = await subscriptions.portal.createPortalLink('cus_1', { allowedPlanIds: ['plan_1'] });
  assert.equal(subscriptionPortalUrl(link), 'https://portal.lunixi.com/?token=cp_xyz');
  assert.equal(calls[0].url, `${BASE_URL}/api/panel/v1/subscriptions/portal/links`);
  assert.deepEqual(bodyOf(calls[0]), { allowedPlanIds: ['plan_1'], customerId: 'cus_1' });

  await subscriptions.portal.revokeLink('lnk_1');
  assert.equal(calls[1].method, 'DELETE');
  assert.equal(calls[1].body, null);
});

test('catalog, feature, add-on and usage routes', async () => {
  const { subscriptions, calls } = makeClient(() => jsonResponse(200, { success: true, data: { items: [], pageInfo: { hasMore: false, nextCursor: null } } }));
  await subscriptions.products.list({ limit: 5, active: true });
  await subscriptions.products.upsertTranslation('prod_1', 'en', { name: 'Pro' });
  await subscriptions.features.delete('feat_1');
  await subscriptions.addons.deactivate('addon_1');
  await subscriptions.usage.record({ subscriptionId: 'sub_1', featureKey: 'api_calls', quantity: 3 });
  await subscriptions.usage.checkEntitlement({ subscriptionId: 'sub_1', featureKey: 'api_calls' });

  assert.match(calls[0].url, /\/api\/v1\/subscriptions\/products\?limit=5&active=true$/);
  assert.equal(calls[1].method, 'PATCH');
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/subscriptions/products/prod_1/translations/en`);
  assert.equal(calls[2].method, 'DELETE');
  assert.equal(calls[3].url, `${BASE_URL}/api/v1/subscriptions/addons/addon_1`);
  assert.equal(calls[4].url, `${BASE_URL}/api/v1/subscriptions/usage/record`);
  assert.equal(calls[5].url, `${BASE_URL}/api/v1/subscriptions/usage/check-entitlement`);
});
