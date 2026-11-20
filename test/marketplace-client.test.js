'use strict';

/*
 * Contract source: the PHP SDK's Lunixi\Sdk\Marketplace client (same routes,
 * signing and Idempotency-Key rules). Names and card data in the fixtures are
 * fictional test values.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  MarketplaceClient,
  MarketplaceDealerStatus,
  MarketplaceMultiSellerPolicy,
  MARKETPLACE_ROUTES,
  marketplaceOnboardingUrl,
  CreateIntentRequest,
  CardDetails,
  Buyer,
  Address,
  BasketItem,
  ConfigurationError,
  ApiError,
} = require('../src');
const { BUYER, ADDRESS, completeOrder } = require('./fixtures/order-details');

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
  return { marketplace: client.marketplace, calls };
}

const bodyOf = (call) => (call.body ? JSON.parse(call.body) : null);
const legs = () => [
  { subDealerId: 'd_alice', amountMinor: '60000' },
  { subDealerId: 'd_bob', amountMinor: '40000', scenario: { type: 'DYNAMIC_RATE', ratePercent: '5' } },
];

function chargeRequest(amount = '100000') {
  return {
    amount,
    currency: 'TRY',
    orderId: 'ORD-MP-1',
    card: new CardDetails({ cardHolderName: 'Ada Yilmaz', cardNumber: '5400000000000004', expireMonth: '12', expireYear: '28', cvcNumber: '123' }),
    // The order objects are plain (toJSON()): the SDK checks their fields before sending.
    buyer: new Buyer(BUYER).toJSON(),
    billingAddress: new Address(ADDRESS).toJSON(),
    shippingAddress: new Address(ADDRESS).toJSON(),
    basketItems: [new BasketItem({ id: 'SKU-1', price: amount, name: 'Demo', category1: 'Demo', itemType: BasketItem.TYPE_PHYSICAL }).toJSON()],
  };
}

test('client.marketplace is a MarketplaceClient; charges are signed, dealer routes bearer-only', () => {
  const { marketplace } = makeClient();
  assert.ok(marketplace instanceof MarketplaceClient);
  for (const [name, route] of Object.entries(MARKETPLACE_ROUTES)) {
    const charge = route.path.startsWith('/api/v1/payments/marketplace/');
    assert.equal(route.stepUp, charge, name);
    if (!charge) assert.match(route.path, /^\/api\/v1\/marketplace\//, name);
  }
});

test('createCheckoutIntent sends the split signed with the Idempotency-Key', async () => {
  const { marketplace, calls } = makeClient(() => jsonResponse(201, { success: true, paymentId: 'pi_1', token: 'tok_1', checkoutFormContent: '<script></script>' }));
  const intent = await marketplace.createCheckoutIntent(completeOrder(new CreateIntentRequest('100000', 'TRY', 'WC-7'), '100000'), legs(), MarketplaceMultiSellerPolicy.ALL_OR_NOTHING, 'idem-mp-1');
  assert.equal(intent.token, 'tok_1');
  const [call] = calls;
  assert.equal(call.url, `${BASE_URL}/api/v1/payments/marketplace/intents`);
  assert.ok(call.headers['X-Signature'], 'the split checkout is signed');
  assert.equal(call.headers['Idempotency-Key'], 'idem-mp-1');
  const body = bodyOf(call);
  assert.equal(body.amount, '100000');
  assert.equal(body.multiSellerPolicy, 'ALL_OR_NOTHING');
  assert.deepEqual(body.sellers[0], { subDealerId: 'd_alice', amountMinor: '60000' });
  assert.equal(body.sellers[1].scenario.type, 'DYNAMIC_RATE');
});

test('createCheckoutIntent throws when the answer has no token', async () => {
  const { marketplace } = makeClient(() => jsonResponse(200, { success: false, code: 'marketplace.payment.seller_not_eligible', message: 'seller not eligible' }));
  const error = await marketplace.createCheckoutIntent(completeOrder(new CreateIntentRequest('1000', 'TRY', 'o1'), '1000'), [{ subDealerId: 'd_1', amountMinor: '1000' }]).catch((caught) => caught);
  assert.ok(error instanceof ApiError);
  assert.equal(error.code, 'marketplace.payment.seller_not_eligible');
});

test('seller legs are checked before sending', async () => {
  const { marketplace, calls } = makeClient();
  const intent = new CreateIntentRequest('1000', 'TRY', 'o1');
  await assert.rejects(marketplace.createCheckoutIntent(intent, []), /at least one seller/);
  await assert.rejects(marketplace.createCheckoutIntent(intent, [{ subDealerId: 'd_1', amountMinor: '0' }]), ConfigurationError);
  await assert.rejects(marketplace.createCheckoutIntent(intent, [{ subDealerId: 'd_1', amountMinor: 1000 }]), ConfigurationError);
  await assert.rejects(marketplace.createCheckoutIntent(intent, [{ subDealerId: 'd_1', amountMinor: '999' }]), /add up to 999/);
  await assert.rejects(marketplace.createCheckoutIntent(intent, [{ subDealerId: 'd_1', amountMinor: '1000' }], 'SOME'), /multiSellerPolicy/);
  assert.equal(calls.length, 0);
});

test('chargeMarketplaceCard2d / 3d send the card body with the legs to the right route', async () => {
  const { marketplace, calls } = makeClient(() => jsonResponse(200, { status: 'success', data: { paymentId: 'pay_1', status: 'SUCCEEDED' } }));
  await marketplace.chargeMarketplaceCard2d(chargeRequest(), legs(), MarketplaceMultiSellerPolicy.PARTIAL_ALLOWED, 'idem-2d');
  await marketplace.chargeMarketplaceCard3d({ ...chargeRequest(), callbackUrl: 'https://shop.example/3ds' }, legs());
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/payments/marketplace/2d`);
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/payments/marketplace/3d`);
  assert.ok(calls[0].headers['X-Signature']);
  assert.equal(calls[0].headers['Idempotency-Key'], 'idem-2d');
  const body = bodyOf(calls[0]);
  assert.equal(body.multiSellerPolicy, 'PARTIAL_ALLOWED');
  assert.equal(body.sellers.length, 2);
  assert.equal(body.card.cardNumber, '5400000000000004');
});

test('a charge without its commercial context, with price, or with a string preauth is refused without echoing the card', async () => {
  const { marketplace, calls } = makeClient();
  const { buyer, ...noBuyer } = chargeRequest();
  assert.ok(buyer);
  const errors = await Promise.all([
    marketplace.chargeMarketplaceCard2d(noBuyer, legs()).catch((caught) => caught),
    marketplace.chargeMarketplaceCard2d({ ...chargeRequest(), price: '100000' }, legs()).catch((caught) => caught),
    marketplace.chargeMarketplaceCard2d({ ...chargeRequest(), preauth: 'false' }, legs()).catch((caught) => caught),
    marketplace.chargeMarketplaceCard({ ...chargeRequest(), amount: 100000 }).catch((caught) => caught),
  ]);
  for (const error of errors) {
    assert.ok(error instanceof ConfigurationError, String(error));
    assert.doesNotMatch(error.message, /5400000000000004|\b123\b/);
  }
  assert.match(errors[0].message, /buyer/);
  assert.equal(calls.length, 0);
});

test('dealer lifecycle routes are bearer-only', async () => {
  const { marketplace, calls } = makeClient(() => jsonResponse(201, { success: true, data: { id: 'd_1', legalName: 'Acme', status: 'DRAFT' } }));
  const dealer = await marketplace.createDealer({ legalName: 'Acme', taxId: '123', externalRef: '42' });
  assert.equal(dealer.id, 'd_1');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/marketplace/dealers`);
  assert.equal(calls[0].headers['X-Signature'], undefined);
  assert.deepEqual(bodyOf(calls[0]), { legalName: 'Acme', taxId: '123', externalRef: '42' });

  await marketplace.updateDealerStatus('d_1', MarketplaceDealerStatus.SUSPENDED);
  assert.equal(calls[1].method, 'PUT');
  assert.deepEqual(bodyOf(calls[1]), { status: 'SUSPENDED' });
  await marketplace.activateDealer('d_1');
  assert.equal(calls[2].url, `${BASE_URL}/api/v1/marketplace/dealers/d_1/activate`);
  assert.equal(calls[2].body, null);
  await marketplace.setDealerTerms('d_1', { commissionBps: 250 });
  assert.equal(calls[3].url, `${BASE_URL}/api/v1/marketplace/dealers/d_1/terms`);

  await assert.rejects(marketplace.updateDealerStatus('d_1', 'PAUSED'), ConfigurationError);
  await assert.rejects(marketplace.createDealer({ legalName: 'Acme', dealerType: 'COMPANY' }), ConfigurationError);
  await assert.rejects(marketplace.createDealer({ taxId: '123' }), /requires legalName/);
});

test('listDealers reads the items envelope', async () => {
  const { marketplace, calls } = makeClient(() => jsonResponse(200, { status: 'success', data: {
    items: [{ id: 'd_1', status: 'ACTIVE' }, { id: 'd_2', status: 'DRAFT' }],
    total: 2,
    pageInfo: { hasMore: false, nextCursor: null, totalCount: 2 },
  } }));
  const page = await marketplace.listDealers({ status: 'ACTIVE' });
  assert.equal(page.items.length, 2);
  assert.equal(page.totalCount, 2);
  assert.equal(page.hasMore, false);
  assert.match(calls[0].url, /status=ACTIVE/);
});

test('onboarding link: the answer url, else the hosted wizard', async () => {
  const { marketplace, calls } = makeClient(() => jsonResponse(201, { success: true, token: 'mp_xyz' }));
  const link = await marketplace.onboardingToken('d_1');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/marketplace/dealers/d_1/onboarding-token`);
  assert.equal(link.token, 'mp_xyz');
  assert.equal(marketplaceOnboardingUrl(link), 'https://altbayi.lunixi.com/m/mp_xyz');
  assert.equal(marketplaceOnboardingUrl({ token: 'mp_xyz', url: 'https://onboard.example/m/mp_xyz' }), 'https://onboard.example/m/mp_xyz');
});

test('payouts, commissions and the audit log', async () => {
  const { marketplace, calls } = makeClient(() => jsonResponse(200, { success: true, data: { items: [] } }));
  await marketplace.createPayout({ subDealerId: 'd_1', amountMinor: '5000', currency: 'TRY' });
  await marketplace.resolveCommission('d_1', { categoryCode: 'ELECTRONICS', mtdVolumeMinor: '100000' });
  await marketplace.bulkMarkPayoutsPaid(['po_1', 'po_2'], { reference: 'R-1' });
  await marketplace.auditLog({ limit: 20 });
  await marketplace.verifyAuditLog();

  assert.equal(calls[0].url, `${BASE_URL}/api/v1/marketplace/payouts`);
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/marketplace/commission/resolve?subDealerId=d_1&categoryCode=ELECTRONICS&mtdVolumeMinor=100000`);
  assert.deepEqual(bodyOf(calls[2]), { reference: 'R-1', payoutIds: ['po_1', 'po_2'] });
  assert.equal(calls[3].url, `${BASE_URL}/api/v1/marketplace/audit-log?limit=20`);
  assert.equal(calls[4].url, `${BASE_URL}/api/v1/marketplace/audit-log/verify`);

  await assert.rejects(marketplace.createPayout({ subDealerId: 'd_1', amountMinor: 5000 }), ConfigurationError);
  await assert.rejects(marketplace.resolveCommission('d_1', { mtdVolumeMinor: 100000 }), /mtdVolumeMinor/);
  await assert.rejects(marketplace.commissionRules({ includeArchived: true }), /does not accept the filter/);
  assert.equal(calls.length, 5);
});
