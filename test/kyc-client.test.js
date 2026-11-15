'use strict';

/*
 * Contract source: the PHP SDK's Lunixi\Sdk\Kyc client (same routes and wire
 * values). Names in the fixtures are fictional.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  KycClient,
  KycSessionType,
  KycSessionStatus,
  KycEvents,
  KycAssuranceLevel,
  KycAssuranceDomain,
  KYC_ROUTES,
  isKycSessionTerminal,
  kycAssuranceMeets,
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
  return { kyc: client.kyc, calls };
}

const bodyOf = (call) => (call.body ? JSON.parse(call.body) : null);

test('client.kyc is a KycClient and every route is bearer-only under /api/v1/kyc', () => {
  const { kyc } = makeClient();
  assert.ok(kyc instanceof KycClient);
  for (const [name, route] of Object.entries(KYC_ROUTES)) {
    assert.equal(route.stepUp, false, name);
    assert.match(route.path, /^\/api\/v1\/kyc\//, name);
  }
  assert.ok(!Object.values(KYC_ROUTES).some((route) => route.path.includes('/sdk/init')), 'the SDK bootstrap is publishable-key only');
});

test('values match the PHP constants', () => {
  assert.equal(KycEvents.MONITORING_ALERT_CREATED, 'ongoing_monitoring.alert.created');
  assert.equal(KycEvents.KYB_RELATED_KYC_COMPLETED, 'kyb.related_kyc.completed');
  assert.equal(Object.keys(KycEvents).length, 25);
  assert.equal(KycAssuranceDomain.BIOMETRIC, 'possession_biometric_binding');
  assert.equal(Object.keys(KycSessionStatus).length, 17);
  assert.ok(isKycSessionTerminal('manual_review'));
  assert.ok(!isKycSessionTerminal('PROCESSING'));
  assert.ok(kycAssuranceMeets(KycAssuranceLevel.HIGH, KycAssuranceLevel.SUBSTANTIAL));
  assert.ok(!kycAssuranceMeets(KycAssuranceLevel.NOT_PERFORMED, KycAssuranceLevel.LOW));
});

test('createSession sends the body bearer-only with the Idempotency-Key in header and body', async () => {
  const { kyc, calls } = makeClient(() => jsonResponse(201, { success: true, data: { session: { sessionId: 'sess_1', status: 'CREATED', externalCustomerId: '42' } } }));
  const result = await kyc.createSession({
    subjectId: '42',
    sessionType: 'kyc',
    externalCustomerId: '42',
    jurisdiction: 'TR',
    person: { firstName: 'Ada' },
    metadata: { orderId: 'o-1' },
  }, 'idem-kyc-1');
  assert.equal(result.session.sessionId, 'sess_1');
  const [call] = calls;
  assert.equal(call.method, 'POST');
  assert.equal(call.url, `${BASE_URL}/api/v1/kyc/sessions`);
  assert.equal(call.headers['X-Signature'], undefined);
  assert.equal(call.headers['Idempotency-Key'], 'idem-kyc-1');
  assert.deepEqual(bodyOf(call), {
    subjectId: '42',
    sessionType: 'KYC',
    externalCustomerId: '42',
    jurisdiction: 'TR',
    customer: { customerType: 'PERSON', firstName: 'Ada' },
    evidenceContextJson: '{"orderId":"o-1"}',
    idempotencyKey: 'idem-kyc-1',
  });
});

test('createSession refuses an unknown type, two identities and an out-of-range ttl before sending', async () => {
  const { kyc, calls } = makeClient();
  await assert.rejects(kyc.createSession({ subjectId: '42', sessionType: 'AML' }), ConfigurationError);
  await assert.rejects(kyc.createSession({ subjectId: '42', sessionType: KycSessionType.KYB, person: {}, company: {} }), /one of person, company or customer/);
  await assert.rejects(kyc.createSession({ subjectId: '42', sessionType: KycSessionType.KYC, ttlMinutes: 2000 }), /ttlMinutes/);
  await assert.rejects(kyc.createSession({ subjectId: '42', sessionType: KycSessionType.KYC, status: 'APPROVED' }), /does not accept status/);
  assert.equal(calls.length, 0);
});

test('listSessions takes only limit / cursor and maps pageSize / pageToken', async () => {
  const { kyc, calls } = makeClient(() => jsonResponse(200, { status: 'success', data: { items: [{ sessionId: 's1' }, { sessionId: 's2' }], nextCursor: 'tok2' } }));
  const page = await kyc.listSessions({ pageSize: 2, pageToken: 'abc' });
  assert.equal(page.items.length, 2);
  assert.equal(page.nextCursor, 'tok2');
  assert.equal(page.hasMore, true);
  assert.match(calls[0].url, /\/api\/v1\/kyc\/sessions\?limit=2&cursor=abc$/);
  await assert.rejects(kyc.listSessions({ status: 'APPROVED' }), /does not accept the filter\(s\) status/);
  assert.equal(calls.length, 1);
});

test('listSessions: a pageInfo without a cursor is the last page', async () => {
  const { kyc } = makeClient(() => jsonResponse(200, { status: 'success', data: { items: [{ sessionId: 's1' }], nextCursor: 'stale', pageInfo: { hasMore: false, nextCursor: null } } }));
  const page = await kyc.listSessions();
  assert.equal(page.nextCursor, null);
  assert.equal(page.hasMore, false);
});

test('session operations and admin routes', async () => {
  const { kyc, calls } = makeClient();
  await kyc.setPrimaryDocument('sess_1', 'PASSPORT');
  await kyc.setJurisdiction('sess_1', 'TR');
  await kyc.submit('sess_1');
  await kyc.manualReview('sess_1');
  await kyc.manualReview('sess_1', { reasonCode: 'DOC_BLUR' });
  await kyc.merchantPolicy();
  await kyc.rotateWebhookSecret();
  await kyc.webhookOutbox({ status: 'FAILED', limit: 10 });
  await kyc.retryWebhookEvent('evt_1');
  await kyc.erasureRequests({ limit: 5 });

  assert.equal(calls[0].url, `${BASE_URL}/api/v1/kyc/sessions/sess_1/primary-document`);
  assert.deepEqual(bodyOf(calls[0]), { documentType: 'PASSPORT' });
  assert.deepEqual(bodyOf(calls[1]), { jurisdiction: 'TR' });
  assert.equal(calls[2].body, null);
  assert.equal(calls[3].body, null);
  assert.deepEqual(bodyOf(calls[4]), { reasonCode: 'DOC_BLUR' });
  assert.equal(calls[5].url, `${BASE_URL}/api/v1/kyc/admin/merchant-policy`);
  assert.equal(calls[6].url, `${BASE_URL}/api/v1/kyc/admin/merchant-policy/webhook-secret/rotate`);
  assert.match(calls[7].url, /\/admin\/webhook-outbox\?status=FAILED&limit=10$/);
  assert.equal(calls[8].url, `${BASE_URL}/api/v1/kyc/admin/webhook-outbox/evt_1/retry`);
  assert.match(calls[9].url, /\/admin\/erasure-requests\?limit=5$/);
});

test('uploadDocument never echoes the image', async () => {
  const { kyc, calls } = makeClient();
  const error = await kyc.uploadDocument('sess_1', { documentType: 'PASSPORT', fileBase64: 'SECRETIMAGEDATA', mimeType: 'image/jpeg', extra: 'SECRETIMAGEDATA' }).catch((caught) => caught);
  assert.ok(error instanceof ConfigurationError);
  assert.doesNotMatch(error.message, /SECRETIMAGEDATA/);
  assert.equal(calls.length, 0);
});
