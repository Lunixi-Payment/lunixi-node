'use strict';

/*
 * Contract source: the PHP SDK's Lunixi\Sdk\Identity client (same routes).
 * Names in the fixtures are fictional.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  IdentityClient,
  IDENTITY_ROUTES,
  isIdentityDeviceShared,
  identityLinkReasons,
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
  return { identity: client.identity, calls };
}

const bodyOf = (call) => (call.body ? JSON.parse(call.body) : null);

test('client.identity is an IdentityClient; routes are bearer-only', () => {
  const { identity } = makeClient();
  assert.ok(identity instanceof IdentityClient);
  for (const [name, route] of Object.entries(IDENTITY_ROUTES)) {
    assert.equal(route.stepUp, false, name);
    assert.match(route.path, /^\/api\/v1\/identity\/(?:live-sessions|agents|agent-mandates|agent-confirmation-keys)(?:\/|$)/, name);
    assert.equal(route.idempotencyKey, 'none', name);
  }
});

test('analyzeSync sends the signal body and returns the trace', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: {
    traceId: 'tr_1', analysisStatus: 'completed', riskFlags: ['same_device_cluster'], identitySnapshot: { decisionGrade: true },
  } }));
  const analysis = await identity.analyzeSync({
    subjectType: 'user', subjectId: '42', device: { deviceId: 'fp_1', ipAddress: '203.0.113.7' }, account: { accountId: '42' },
  });
  assert.equal(analysis.traceId, 'tr_1');
  assert.deepEqual(analysis.riskFlags, ['same_device_cluster']);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/live-sessions/analyze-sync`);
  assert.equal(calls[0].headers['X-Signature'], undefined);
  assert.deepEqual(bodyOf(calls[0]).device, { deviceId: 'fp_1', ipAddress: '203.0.113.7' });

  await identity.analyze({ paymentId: 'pay_1' });
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/live-sessions/analyze`);
  await assert.rejects(identity.analyzeSync({ subjectId: '42' }), /subjectType and subjectId/);
  await assert.rejects(identity.analyzeSync({ verdict: 'allow' }), ConfigurationError);
});

test('analyze sends a generated requestNonce, or the caller\'s own', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { traceId: 'tr_1' } }));
  const request = { paymentId: 'pay_1' };
  await identity.analyzeSync(request);
  await identity.analyze(request);
  const first = bodyOf(calls[0]).requestNonce;
  const second = bodyOf(calls[1]).requestNonce;
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.match(second, /^[0-9a-f]{32}$/);
  assert.notEqual(first, second);
  assert.equal(request.requestNonce, undefined);

  await identity.analyzeSync({ paymentId: 'pay_1', requestNonce: 'nonce-fixture-1' });
  assert.equal(bodyOf(calls[2]).requestNonce, 'nonce-fixture-1');
  await identity.analyzeSync({ paymentId: 'pay_1', telemetry: { agentSignals: { schemaVersion: 1 } } });
  assert.deepEqual(bodyOf(calls[3]).telemetry, { agentSignals: { schemaVersion: 1 } });
  await assert.rejects(identity.analyzeSync({ requestNonce: '' }), /requestNonce must be/);
  await assert.rejects(identity.analyzeSync({ requestNonce: '   ' }), /requestNonce must be/);
  await assert.rejects(identity.analyzeSync({ requestNonce: 'n'.repeat(201) }), /requestNonce must be/);
  await assert.rejects(identity.analyzeSync({ requestNonce: 42 }), ConfigurationError);
});

test('a repeated attempt of the same analyze call sends the same requestNonce', async () => {
  let attempt = 0;
  const { identity, calls } = makeClient(() => {
    attempt += 1;
    return attempt === 1 ? jsonResponse(401, { success: false, code: 'auth.token_expired' }) : jsonResponse(200, { success: true, data: { traceId: 'tr_1' } });
  });
  await identity.analyzeSync({ paymentId: 'pay_1' });
  assert.equal(calls.length, 2);
  assert.equal(bodyOf(calls[0]).requestNonce, bodyOf(calls[1]).requestNonce);
});

test('accountLinks detects a shared device', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: {
    totalLinkedSessions: 3,
    linkedAccounts: ['h_a'],
    sessions: [{ linkReasons: ['same_fingerprint'] }, { linkReasons: ['same_fingerprint', 'same_ip_asn'] }],
  } }));
  const links = await identity.accountLinks('tr_1');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/live-sessions/tr_1/account-links`);
  assert.equal(isIdentityDeviceShared(links), true);
  assert.equal(isIdentityDeviceShared(links, 3), false);
  assert.deepEqual(identityLinkReasons(links), ['same_fingerprint', 'same_ip_asn']);
  assert.equal(isIdentityDeviceShared({ linkedAccounts: [] }), false);
});

test('session reads, related sessions, timeline, top sources and lists', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { items: [{ traceId: 'tr_1' }] } }));
  await identity.getSession('tr_1');
  await identity.relatedSessions('tr_1', 5);
  await identity.timeline('tr_1');
  await identity.topSources({ days: 7, limit: 10 });
  const page = await identity.listSessions({ deviceId: 'fp_1' });

  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/live-sessions/tr_1`);
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/live-sessions/tr_1/related-sessions?limit=5`);
  assert.equal(calls[2].url, `${BASE_URL}/api/v1/identity/live-sessions/tr_1/timeline`);
  assert.equal(calls[3].url, `${BASE_URL}/api/v1/identity/live-sessions/top-sources?days=7&limit=10`);
  assert.equal(calls[4].url, `${BASE_URL}/api/v1/identity/live-sessions?deviceId=fp_1`);
  assert.equal(page.items[0].traceId, 'tr_1');
  await assert.rejects(identity.listSessions({ email: 'ada@example.com' }), /does not accept the filter/);
});
