'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  LunixiClient,
  WALLET_ROUTES,
  WALLET_PORTAL_ROUTES,
  WalletPortalClient,
  InMemoryWalletCustomerTokenStore,
  WalletCustomerSessionRevokeReason,
  WalletCustomerSessionError,
  WalletCustomerSessionBindingError,
  WalletCustomerRefreshReusedError,
  WalletCustomerSessionExpiredError,
  WalletCustomerSessionNotIssuedError,
  WalletCustomerRevokeIncompleteError,
  WalletCustomerSessionErrorCode,
  WALLET_CUSTOMER_PASSWORD_POLICY_CODES,
  ConfigurationError,
  ApiError,
} = require('../src');
const { WalletCustomerTokens } = require('../src/wallet/wallet-customer-tokens');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';
const PROGRAM = '10000000-0000-4000-8000-000000000001';
const CHALLENGE = 'b0000000-0000-4000-8000-00000000000b';
const OPERATION = '50000000-0000-4000-8000-000000000005';
const ACCOUNT = '40000000-0000-4000-8000-000000000004';
const QR = '70000000-0000-4000-8000-000000000007';
const LOYALTY = 'c0000000-0000-4000-8000-00000000000c';
const CHANGE = 'e0000000-0000-4000-8000-00000000000e';
const TARGET = { programId: PROGRAM, externalCustomerId: 'cust-1', clientInstanceId: 'wp-7f3c9a1e2b4d' };
const START = { ...TARGET, clientLabel: 'Mağaza: example.com', locale: 'tr' };
const CUSTOMER_KEY = `${PROGRAM}:cust-1`;

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(Object.entries(headers)),
    text: async () => JSON.stringify(body),
  };
}

function envelope(data) {
  return { status: 'success', code: 'SUCCESS', message: 'OK', data, statusCode: 200, requestId: 'req-1' };
}

/**
 * Verifies a request the way the gateway's SignatureGuard / MerchantRequestSignatureVerifier
 * does: Digest = SHA-256 over JSON.stringify of the parsed body; canonical string =
 * METHOD, request target (path + query), X-Date, X-Nonce and Digest when present.
 */
function signatureGuardVerdict(call, publicKey) {
  const h = call.headers;
  if (!h['X-Key-Id'] || !h['X-Date'] || !h['X-Nonce'] || !h['X-Signature']) return 'AUTH_HEADERS_MISSING';
  if (Math.abs(Date.now() - new Date(h['X-Date']).getTime()) > 300000) return 'INVALID_DATE';
  const body = call.body ? JSON.parse(call.body) : undefined;
  if (body && Object.keys(body).length > 0) {
    if (!h.Digest) return 'DIGEST_MISSING';
    const expected = 'SHA-256=' + crypto.createHash('sha256').update(JSON.stringify(body)).digest('base64');
    if (h.Digest !== expected) return 'INVALID_DIGEST';
  }
  const target = call.url.slice(BASE_URL.length);
  const lines = [call.method.toUpperCase(), target, `X-Date:${h['X-Date']}`, `X-Nonce:${h['X-Nonce']}`];
  if (h.Digest) lines.push(`Digest:${h.Digest}`);
  const ok = crypto.verify(null, Buffer.from(lines.join('\n')), publicKey, Buffer.from(h['X-Signature'], 'base64'));
  return ok ? 'OK' : 'INVALID_SIGNATURE';
}

function makeClient(responder = () => jsonResponse(200, envelope({}))) {
  const keys = LunixiClient.generateKeyPair();
  const publicKey = crypto.createPublicKey(keys.publicKey);
  const calls = [];
  const tokenCalls = [];
  const fetch = async (url, options = {}) => {
    const call = { url: String(url), ...options };
    if (call.url === BASE_URL + TOKEN_PATH) {
      tokenCalls.push(call);
      return jsonResponse(200, { access_token: 'at_live_merchant', expires_in: 1800 });
    }
    calls.push(call);
    return responder(call, calls.length);
  };
  const client = new LunixiClient({ baseUrl: BASE_URL, keyId: 'mk_test_sk_kid_1', privateKey: keys.privateKey, fetch, maxRetries: 2 });
  return { client, calls, tokenCalls, publicKey };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

function issued(n, { expiresIn = 900 } = {}) {
  return {
    tokenType: 'Bearer',
    accessToken: `at_cust_access_${n}`,
    refreshToken: `at_custr_refresh_${n}`,
    sessionId: 'cs_session_1',
    expiresIn,
    refreshExpiresAt: nowSeconds() + 30 * 86400,
  };
}

function storedRecord(n, { expiresAt = nowSeconds() + 900 } = {}) {
  return {
    accessToken: `at_cust_access_${n}`,
    refreshToken: `at_custr_refresh_${n}`,
    sessionId: 'cs_session_1',
    expiresAt,
    refreshExpiresAt: nowSeconds() + 30 * 86400,
  };
}

const isRefresh = (call) => call.url === `${BASE_URL}/api/v1/wallet/customer-sessions/refresh`;
const bearerOf = (call) => call.headers.Authorization.replace(/^Bearer /, '');

// ── Route table ──────────────────────────────────────────────────────────────

test('the customer session routes match the gateway contract', () => {
  assert.deepEqual(WALLET_ROUTES.startCustomerSession && {
    method: WALLET_ROUTES.startCustomerSession.method,
    path: WALLET_ROUTES.startCustomerSession.path,
    idempotencyKey: WALLET_ROUTES.startCustomerSession.idempotencyKey,
    required: WALLET_ROUTES.startCustomerSession.required,
    optional: WALLET_ROUTES.startCustomerSession.optional,
  }, {
    method: 'POST',
    path: '/api/v1/wallet/customer-sessions',
    idempotencyKey: true,
    required: ['programId', 'externalCustomerId', 'clientInstanceId', 'clientLabel', 'locale'],
    optional: ['password'],
  });
  const resend = WALLET_ROUTES.resendCustomerSession;
  assert.equal(resend.path, '/api/v1/wallet/customer-sessions/resend');
  assert.equal(resend.idempotencyKey, false);
  assert.equal(resend.idempotencyKeyOptional, true);
  assert.deepEqual(resend.required, ['programId', 'externalCustomerId', 'clientInstanceId', 'challengeId']);
  assert.deepEqual(resend.optional, ['locale']);
  const complete = WALLET_ROUTES.completeCustomerSession;
  assert.equal(complete.path, '/api/v1/wallet/customer-sessions/complete');
  assert.equal(complete.idempotencyKeyOptional, true);
  assert.deepEqual(complete.required, ['programId', 'externalCustomerId', 'clientInstanceId', 'challengeId', 'code']);
  assert.deepEqual(complete.optional, ['newPassword', 'locale']);
  const refresh = WALLET_ROUTES.refreshCustomerSession;
  assert.equal(refresh.path, '/api/v1/wallet/customer-sessions/refresh');
  assert.equal(refresh.idempotencyKey, false);
  assert.equal(refresh.idempotencyKeyOptional, undefined);
  assert.deepEqual(refresh.required, ['refreshToken']);
  const revoke = WALLET_ROUTES.revokeCustomerSession;
  assert.equal(revoke.method, 'DELETE');
  assert.equal(revoke.path, '/api/v1/wallet/customer-sessions');
  assert.deepEqual(revoke.query, ['programId', 'externalCustomerId', 'clientInstanceId', 'reason']);
  assert.deepEqual(revoke.requiredQuery, ['programId', 'externalCustomerId', 'clientInstanceId']);
  assert.equal(revoke.required, undefined, 'no body');
  assert.ok(WALLET_ROUTES.createEndUser.optional.includes('customerContact'));
  assert.deepEqual(Object.values(WalletCustomerSessionRevokeReason), ['USER_DELETED', 'WALLET_DETACHED', 'CREDENTIALS_CHANGED']);
  // K6: no channel parameter anywhere in the customer session surface.
  for (const name of ['startCustomerSession', 'resendCustomerSession', 'completeCustomerSession']) {
    const fields = [...WALLET_ROUTES[name].required, ...(WALLET_ROUTES[name].optional || [])];
    for (const forbidden of ['otpChannel', 'channel', 'endUserId', 'customerIdentityId', 'tenantId', 'storeDisplayName']) {
      assert.ok(!fields.includes(forbidden), `${name} must not take ${forbidden}`);
    }
  }
});

test('the portal routes never take an end-user id or an OTP channel', () => {
  for (const [name, route] of Object.entries(WALLET_PORTAL_ROUTES)) {
    assert.ok(route.path.startsWith('/api/portal/v1/wallet/'), name);
    const fields = [...(route.required || []), ...(route.optional || []), ...(route.query || [])];
    for (const forbidden of ['endUserId', 'otpChannel', 'otpDestination', 'customerIdentityId']) {
      assert.ok(!fields.includes(forbidden), `${name} must not take ${forbidden}`);
    }
  }
  assert.equal(WALLET_PORTAL_ROUTES.startOperationStepUp.path, '/api/portal/v1/wallet/me/operations/:operationId/step-up');
  assert.equal(WALLET_PORTAL_ROUTES.verifyOperationStepUp.path, '/api/portal/v1/wallet/me/operations/:operationId/step-up/verify');
  assert.equal(WALLET_PORTAL_ROUTES.completeQrPay.path, '/api/portal/v1/wallet/me/qr/pay/:qrId/complete');
  assert.equal(WALLET_PORTAL_ROUTES.revokePaymentCode.method, 'DELETE');
  assert.equal(Object.keys(WALLET_PORTAL_ROUTES).length, 33);
  assert.equal(WALLET_PORTAL_ROUTES.startEmailChange.path, '/api/portal/v1/wallet/auth/email-change');
  assert.equal(WALLET_PORTAL_ROUTES.startEmailChange.idempotencyKey, true);
  assert.deepEqual(WALLET_PORTAL_ROUTES.startEmailChange.required, ['newEmail', 'password']);
  assert.equal(WALLET_PORTAL_ROUTES.getEmailChange.path, '/api/portal/v1/wallet/auth/email-change/:changeId');
  assert.equal(WALLET_PORTAL_ROUTES.resendEmailChange.path, '/api/portal/v1/wallet/auth/email-change/:changeId/resend');
  assert.equal(WALLET_PORTAL_ROUTES.verifyCurrentEmailChange.path, '/api/portal/v1/wallet/auth/email-change/:changeId/current');
  assert.equal(WALLET_PORTAL_ROUTES.completeEmailChange.path, '/api/portal/v1/wallet/auth/email-change/:changeId/complete');
  for (const name of ['getEmailChange', 'resendEmailChange', 'verifyCurrentEmailChange', 'completeEmailChange']) {
    assert.equal(WALLET_PORTAL_ROUTES[name].idempotencyKey, false, name);
  }
});

// ── Local validation ─────────────────────────────────────────────────────────

test('customer session fields are validated before anything is sent', async () => {
  const { client, calls } = makeClient();
  const s = client.wallet.customerSessions;
  const cases = [
    [() => s.start(START), /Idempotency-Key is required/],
    [() => s.start({ ...START, clientLabel: '<script>' }, 'k1'), /clientLabel has an invalid format/],
    [() => s.start({ ...START, clientLabel: 'a' }, 'k1'), /clientLabel has an invalid format/],
    [() => s.start({ ...START, clientLabel: '-shop' }, 'k1'), /clientLabel has an invalid format/],
    [() => s.start({ ...START, clientLabel: 'Shop\nexample' }, 'k1'), /clientLabel has an invalid format/],
    [() => s.start({ ...START, clientLabel: 'Shop "x"' }, 'k1'), /clientLabel has an invalid format/],
    [() => s.start({ ...START, clientLabel: 'S'.repeat(65) }, 'k1'), /clientLabel has an invalid format/],
    [() => s.start({ ...START, clientInstanceId: 'short' }, 'k1'), /clientInstanceId has an invalid format/],
    [() => s.start({ ...START, clientInstanceId: '.wp-7f3c9a1e' }, 'k1'), /clientInstanceId has an invalid format/],
    [() => s.start({ ...START, clientInstanceId: 'wp 7f3c9a1e2b' }, 'k1'), /clientInstanceId has an invalid format/],
    [() => s.start({ ...START, clientInstanceId: 'w'.repeat(129) }, 'k1'), /clientInstanceId has an invalid format/],
    [() => s.start({ ...START, locale: 'Turkish' }, 'k1'), /locale has an invalid format/],
    [() => s.start({ ...START, programId: 'not-a-uuid' }, 'k1'), /programId has an invalid format/],
    [() => s.start({ ...START, externalCustomerId: 'x'.repeat(129) }, 'k1'), /externalCustomerId must be at most 128/],
    [() => s.start({ ...START, password: 'p'.repeat(257) }, 'k1'), /password must be at most 256/],
    [() => s.start({ ...START, otpChannel: 'SMS' }, 'k1'), /does not accept otpChannel/],
    [() => s.start({ ...START, endUserId: OPERATION }, 'k1'), /does not accept endUserId/],
    [() => s.start({ ...START, storeDisplayName: 'Shop' }, 'k1'), /does not accept storeDisplayName/],
    [() => s.start(START, 'k1', { endUserIp: 'not-an-ip' }), /endUserIp/],
    [() => s.resend({ ...TARGET, challengeId: 'abc' }), /challengeId has an invalid format/],
    [() => s.complete({ ...TARGET, challengeId: CHALLENGE, code: '12a456' }), /code has an invalid format/],
    [() => s.complete({ ...TARGET, challengeId: CHALLENGE, code: '123' }), /code has an invalid format/],
    [() => s.complete({ ...TARGET, challengeId: CHALLENGE, code: '12345678901' }), /code has an invalid format/],
    [() => s.complete({ ...TARGET, challengeId: CHALLENGE, code: 123456 }), /code must be a string/],
    [() => s.complete({ ...TARGET, challengeId: CHALLENGE, code: '123456', newPassword: 'short' }), /newPassword must be at least 8/],
    [() => s.complete({ ...TARGET, challengeId: CHALLENGE }), /requires code/],
    [() => s.refresh('at_cust_access_not_refresh'), /refreshToken has an invalid format/],
    [() => s.revoke({ programId: PROGRAM, externalCustomerId: 'cust-1' }), /requires clientInstanceId/],
    [() => s.revoke({ ...TARGET, reason: 'LOGOUT' }), /reason must be one of USER_DELETED, WALLET_DETACHED, CREDENTIALS_CHANGED/],
  ];
  for (const [run, message] of cases) {
    await assert.rejects(run, (error) => error instanceof ConfigurationError && message.test(error.message), String(message));
  }
  assert.equal(calls.length, 0);
});

test('a refresh takes no Idempotency-Key; resend and complete send one only when given', async () => {
  const { client, calls } = makeClient();
  const routes = WALLET_ROUTES;
  assert.equal(routes.refreshCustomerSession.idempotencyKeyOptional, undefined);
  await client.wallet.customerSessions.resend({ ...TARGET, challengeId: CHALLENGE }, 'resend-1');
  await client.wallet.customerSessions.resend({ ...TARGET, challengeId: CHALLENGE });
  await client.wallet.customerSessions.complete({ ...TARGET, challengeId: CHALLENGE, code: '123456' }, 'complete-1');
  assert.equal(calls[0].headers['Idempotency-Key'], 'resend-1');
  assert.equal(calls[1].headers['Idempotency-Key'], undefined);
  assert.equal(calls[2].headers['Idempotency-Key'], 'complete-1');
});

test('customerContact on create end user: only an e-mail, with externalCustomerId and a PERSONAL account', async () => {
  const { client, calls } = makeClient();
  const base = { programId: PROGRAM, accountType: 'PERSONAL', phone: '+905301234567', externalCustomerId: 'cust-1' };
  const cases = [
    [{ ...base, customerContact: { email: 'ayse@example.com', phone: '+90' } }, /customerContact does not accept phone/],
    [{ ...base, customerContact: { email: 'not-an-email' } }, /customerContact.email/],
    [{ ...base, customerContact: { email: `${'a'.repeat(150)}@example.com` } }, /customerContact.email/],
    [{ ...base, customerContact: 'ayse@example.com' }, /customerContact must be an object/],
    [{ ...base, externalCustomerId: undefined, customerContact: { email: 'ayse@example.com' } }, /requires externalCustomerId with customerContact/],
    [{ ...base, accountType: 'BUSINESS', customerContact: { email: 'ayse@example.com' } }, /only with accountType PERSONAL/],
  ];
  for (const [request, message] of cases) {
    await assert.rejects(() => client.wallet.endUsers.create(request, 'eu-1'), (error) => error instanceof ConfigurationError && message.test(error.message), String(message));
  }
  assert.equal(calls.length, 0);
  await client.wallet.endUsers.create({ ...base, customerContact: { email: '  ayse@example.com ' } }, 'eu-1');
  assert.deepEqual(JSON.parse(calls[0].body).customerContact, { email: 'ayse@example.com' });
});

test('trimmed fields are sent trimmed; the end-user IP travels as a header; revoke signs its query', async () => {
  const { client, calls, publicKey } = makeClient();
  await client.wallet.customerSessions.start({ ...START, externalCustomerId: '  cust-1 ', clientLabel: ' Mağaza: example.com ' }, 'start-1', { endUserIp: '2001:db8::1' });
  const body = JSON.parse(calls[0].body);
  assert.equal(body.externalCustomerId, 'cust-1');
  assert.equal(body.clientLabel, 'Mağaza: example.com');
  assert.equal(calls[0].headers['X-Lunixi-End-User-Ip'], '2001:db8::1');
  assert.equal(calls[0].headers['Idempotency-Key'], 'start-1');
  await client.wallet.customerSessions.revoke({ ...TARGET, reason: WalletCustomerSessionRevokeReason.CREDENTIALS_CHANGED });
  const revoke = calls[1];
  assert.equal(revoke.method, 'DELETE');
  assert.equal(revoke.body, null);
  const url = new URL(revoke.url);
  assert.equal(url.pathname, '/api/v1/wallet/customer-sessions');
  assert.deepEqual(Object.fromEntries(url.searchParams), { ...TARGET, reason: 'CREDENTIALS_CHANGED' });
  for (const call of calls) assert.equal(signatureGuardVerdict(call, publicKey), 'OK');
});

// ── Typed errors and no re-sending ───────────────────────────────────────────

test('complete is sent once: 503 WALLET_CUSTOMER_SESSION_NOT_ISSUED is typed and not retried', async () => {
  const { client, calls } = makeClient(() => jsonResponse(503, { code: 'WALLET_CUSTOMER_SESSION_NOT_ISSUED', message: 'start again' }, { 'retry-after': '1' }));
  await assert.rejects(
    () => client.wallet.customerSessions.complete({ ...TARGET, challengeId: CHALLENGE, code: '123456' }, 'complete-1'),
    (error) => error instanceof WalletCustomerSessionNotIssuedError && error.statusCode === 503 && error.code === 'WALLET_CUSTOMER_SESSION_NOT_ISSUED',
  );
  assert.equal(calls.length, 1, 'a consumed code is never re-sent, even with maxRetries and an Idempotency-Key');
});

test('phone verification: the optional key is sent only when given; an empty start body is signed', async () => {
  const { client, calls, publicKey } = makeClient();
  const store = new InMemoryWalletCustomerTokenStore();
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await portal.saveSession(issued(1));
  await portal.startPhoneVerification({}, 'phone-verify-key-0001');
  await portal.startPhoneVerification();
  assert.equal(calls[0].url, `${BASE_URL}/api/portal/v1/wallet/me/phone-verification/start`);
  assert.equal(calls[0].headers['Idempotency-Key'], 'phone-verify-key-0001');
  assert.equal(calls[1].headers['Idempotency-Key'], undefined);
  for (const call of calls) {
    assert.equal(call.headers.Authorization, 'Bearer at_cust_access_1');
    assert.equal(signatureGuardVerdict(call, publicKey), 'OK');
  }
});

test('e-mail change: routes, key header, body as given; completion with reauthRequired forgets the session', async () => {
  const { client, calls, publicKey } = makeClient((call) => (call.url.endsWith('/complete')
    ? jsonResponse(200, envelope({ changeId: CHANGE, phase: 'COMPLETED', reauthRequired: true }))
    : jsonResponse(200, envelope({ changeId: CHANGE, phase: 'CURRENT', reauthRequired: false }))));
  const store = new InMemoryWalletCustomerTokenStore();
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await portal.saveSession(issued(1));
  await portal.startEmailChange({ newEmail: 'new@example.com', password: 'wallet-pass-2026' }, 'email-change-key-0001');
  await portal.resendEmailChange(CHANGE);
  await portal.verifyCurrentEmailChange(CHANGE, { code: '123456' });
  assert.equal(await portal.hasSession(), true);
  const done = await portal.completeEmailChange(CHANGE, { code: '654321' });
  assert.equal(done.reauthRequired, true);
  assert.equal(calls[0].url, `${BASE_URL}/api/portal/v1/wallet/auth/email-change`);
  assert.equal(calls[0].headers['Idempotency-Key'], 'email-change-key-0001');
  assert.deepEqual(JSON.parse(calls[0].body), { newEmail: 'new@example.com', password: 'wallet-pass-2026' });
  assert.equal(calls[1].url, `${BASE_URL}/api/portal/v1/wallet/auth/email-change/${CHANGE}/resend`);
  assert.equal(calls[2].url, `${BASE_URL}/api/portal/v1/wallet/auth/email-change/${CHANGE}/current`);
  assert.equal(calls[3].url, `${BASE_URL}/api/portal/v1/wallet/auth/email-change/${CHANGE}/complete`);
  for (const call of calls) {
    assert.equal(call.headers.Authorization, 'Bearer at_cust_access_1');
    assert.equal(signatureGuardVerdict(call, publicKey), 'OK', call.url);
  }
  for (const call of calls.slice(1)) assert.equal(call.headers['Idempotency-Key'], undefined);
  assert.equal(await store.get(CUSTOMER_KEY), null, 'the platform ended the sessions: the stored tokens are deleted');
  assert.equal(await portal.hasSession(), false);
});

test('e-mail change: a completion without reauthRequired keeps the session', async () => {
  const { client } = makeClient(() => jsonResponse(200, envelope({ changeId: CHANGE, phase: 'NEW', reauthRequired: false })));
  const store = new InMemoryWalletCustomerTokenStore();
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await portal.saveSession(issued(1));
  await portal.completeEmailChange(CHANGE, { code: '654321' });
  assert.equal(await portal.hasSession(), true);
});

test('portal endUserIp: validated once, sent on every portal call as a header, outside the signature', async () => {
  const { client, calls, publicKey } = makeClient();
  const store = new InMemoryWalletCustomerTokenStore();
  for (const bad of ['not-an-ip', '300.1.1.1', '', 42]) {
    assert.throws(() => client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store, endUserIp: bad }), /endUserIp must be an IPv4 or IPv6 address/, String(bad));
  }
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store, endUserIp: ' 203.0.113.7 ' });
  assert.equal(portal.endUserIp, '203.0.113.7');
  await portal.saveSession(issued(1));
  await portal.getMe();
  await portal.startEmailChange({ newEmail: 'new@example.com', password: 'wallet-pass-2026' }, 'email-change-key-0001');
  const v6 = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store, endUserIp: '2001:db8::1' });
  await v6.getBalances();
  const without = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await without.getTier();
  assert.equal(calls[0].headers['X-Lunixi-End-User-Ip'], '203.0.113.7');
  assert.equal(calls[1].headers['X-Lunixi-End-User-Ip'], '203.0.113.7');
  assert.equal(calls[2].headers['X-Lunixi-End-User-Ip'], '2001:db8::1');
  assert.equal(calls[3].headers['X-Lunixi-End-User-Ip'], undefined);
  for (const call of calls) assert.equal(signatureGuardVerdict(call, publicKey), 'OK', call.url);
});

test('revoke: 503 WALLET_CUSTOMER_REVOKE_INCOMPLETE is typed (send the same call again)', async () => {
  const { client, calls } = makeClient(() => jsonResponse(503, { code: 'WALLET_CUSTOMER_REVOKE_INCOMPLETE', message: 'retry' }));
  await assert.rejects(
    () => client.wallet.customerSessions.revoke({ ...TARGET, reason: 'USER_DELETED' }),
    (error) => error instanceof WalletCustomerRevokeIncompleteError && error.statusCode === 503,
  );
  assert.equal(calls.length, 1);
});

test('the error code table carries only the codes the gateway returns', () => {
  const codes = Object.values(WalletCustomerSessionErrorCode);
  for (const removed of ['AUTH_PASSWORD_POLICY_VIOLATION', 'AUTH_PASSWORD_SETUP_REQUIRED', 'AUTH_PASSWORD_REQUIRED', 'AUTH_PASSWORD_NOT_ALLOWED']) {
    assert.ok(!codes.includes(removed), `${removed} is never produced`);
    assert.ok(!WALLET_CUSTOMER_PASSWORD_POLICY_CODES.includes(removed));
  }
  assert.equal(WalletCustomerSessionErrorCode.PERMISSION_FORBIDDEN, 'auth.permission.forbidden');
  assert.ok(!codes.includes('WALLET_INSUFFICIENT_SCOPE'), 'a missing permission is auth.permission.forbidden on these routes');
  for (const code of ['AUTH_CREDENTIAL_BINDING_MISMATCH', 'AUTH_INTERNAL_ERROR', 'WALLET_CUSTOMER_REVOKE_INCOMPLETE', 'WALLET_STORE_NAME_UNAVAILABLE', 'AUTH_MERCHANT_SESSION_RATE_LIMITED', 'AUTH_CUSTOMER_PASSWORD_REQUIRED', 'AUTH_MERCHANT_SESSION_PASSWORD_NOT_EXPECTED']) {
    assert.ok(codes.includes(code), code);
  }
  assert.ok(WALLET_CUSTOMER_PASSWORD_POLICY_CODES.every((code) => code.startsWith('AUTH_CUSTOMER_PASSWORD_')));
});

test('a 401 on a customer session route is not answered by re-sending (no password replay)', async () => {
  const { client, calls } = makeClient(() => jsonResponse(401, { code: 'AUTH_INVALID_CREDENTIALS', message: 'invalid' }));
  await assert.rejects(
    () => client.wallet.customerSessions.start({ ...START, password: 'wrong-pass' }, 'start-1'),
    (error) => error instanceof ApiError && error.code === 'AUTH_INVALID_CREDENTIALS',
  );
  assert.equal(calls.length, 1);
});

test('refresh errors are typed: reuse ends the session, binding does not', async () => {
  const reused = makeClient(() => jsonResponse(401, { code: 'AUTH_REFRESH_REUSED', message: 'reuse' }));
  await assert.rejects(
    () => reused.client.wallet.customerSessions.refresh('at_custr_refresh_1'),
    (error) => error instanceof WalletCustomerRefreshReusedError && error.sessionEnded === true,
  );
  assert.equal(reused.calls.length, 1, 'a refresh token is never sent twice');
  const binding = makeClient(() => jsonResponse(401, { code: 'AUTH_SESSION_BINDING_MISMATCH', message: 'other key' }));
  await assert.rejects(
    () => binding.client.wallet.customerSessions.refresh('at_custr_refresh_1'),
    (error) => error instanceof WalletCustomerSessionBindingError && error.sessionEnded === false,
  );
  const network = makeClient(() => { throw new Error('socket hang up'); });
  await assert.rejects(() => network.client.wallet.customerSessions.refresh('at_custr_refresh_1'), ApiError);
  assert.equal(network.calls.length, 1, 'no retry after a network error: the gateway may have rotated it');
});

// ── Portal: Bearer + signature ───────────────────────────────────────────────

test('portal calls carry the customer Bearer token AND the signature of the same key', async () => {
  const { client, calls, tokenCalls, publicKey } = makeClient();
  const store = new InMemoryWalletCustomerTokenStore();
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  assert.ok(portal instanceof WalletPortalClient);
  await portal.saveSession(issued(1));
  await portal.getMe();
  await portal.quoteW2W({ sourceWalletAccountId: ACCOUNT, destinationWalletNo: '5810763412', amount: '12550', currency: 'TRY' });
  await portal.getLoyaltyBalance(LOYALTY, { lotLimit: 10 });
  for (const call of calls) {
    assert.equal(call.headers.Authorization, 'Bearer at_cust_access_1');
    assert.equal(call.headers['X-Key-Id'], 'mk_test_sk_kid_1');
    assert.equal(signatureGuardVerdict(call, publicKey), 'OK', `${call.method} ${call.url}`);
  }
  assert.equal(calls[0].url, `${BASE_URL}/api/portal/v1/wallet/me`);
  assert.ok(calls[1].headers.Digest, 'a body is digested and the digest signed');
  assert.equal(calls[2].url, `${BASE_URL}/api/portal/v1/wallet/me/loyalty/balance?loyaltyProgramId=${LOYALTY}&lotLimit=10`);
  assert.equal(tokenCalls.length, 0, 'no merchant access token is minted for portal calls');
});

const PORTAL_INVOCATIONS = {
  getMe: (p) => p.getMe(),
  getBalances: (p) => p.getBalances(),
  listWallets: (p) => p.listWallets(),
  getLimits: (p) => p.getLimits({ operationType: 'W2W', currency: 'TRY' }),
  getKycLevel: (p) => p.getKycLevel(),
  listOperations: (p) => p.listOperations({ statuses: ['COMPLETED', 'FAILED'], limit: 20 }),
  getOperation: (p) => p.getOperation(OPERATION),
  getOperationReceipt: (p) => p.getOperationReceipt(OPERATION),
  startCardTopup: (p) => p.startCardTopup({ creditWalletAccountId: ACCOUNT, amount: '25000', currency: 'TRY', returnUrl: 'https://shop.example/return' }, 'topup-1'),
  getTopup: (p) => p.getTopup(OPERATION),
  quoteW2W: (p) => p.quoteW2W({ sourceWalletAccountId: ACCOUNT, destinationWalletNo: '5810763412', amount: '12550', currency: 'TRY' }),
  initiateW2W: (p) => p.initiateW2W({ sourceWalletAccountId: ACCOUNT, destinationWalletNo: '5810763412', amount: '12550', currency: 'TRY', locale: 'tr' }, 'w2w-init-1'),
  completeW2W: (p) => p.completeW2W(OPERATION, { integrityHash: 'a'.repeat(64), nonce: 'b'.repeat(32), trustedActionToken: 'tat_1' }, 'w2w-complete-1'),
  startOperationStepUp: (p) => p.startOperationStepUp(OPERATION, { password: 'wallet-pass-2026', locale: 'tr' }, 'stepup_req_0001'),
  verifyOperationStepUp: (p) => p.verifyOperationStepUp(OPERATION, { challengeId: CHALLENGE, code: '123456' }),
  priceQrPay: (p) => p.priceQrPay({ payload: 'LNX1|MERCHANT_DYNAMIC|TRY|sig', sourceWalletAccountId: ACCOUNT }),
  payQr: (p) => p.payQr({ payload: 'LNX1|P2P_STATIC|TRY|sig', sourceWalletAccountId: ACCOUNT, amount: '7500' }, 'qr-pay-1'),
  completeQrPay: (p) => p.completeQrPay(QR, { operationId: OPERATION, integrityHash: 'a'.repeat(64), nonce: 'b'.repeat(32), otpCode: '123456' }, 'qr-complete-1'),
  mintPaymentCode: (p) => p.mintPaymentCode('TRY'),
  revokePaymentCode: (p) => p.revokePaymentCode(),
  listLoyaltyPrograms: (p) => p.listLoyaltyPrograms(),
  getLoyaltyBalance: (p) => p.getLoyaltyBalance(LOYALTY),
  getLoyaltyHistory: (p) => p.getLoyaltyHistory(LOYALTY, { limit: 50 }),
  redeemLoyaltyPoints: (p) => p.redeemLoyaltyPoints({ loyaltyProgramId: LOYALTY, walletAccountId: ACCOUNT, points: '500' }, 'redeem-key-0001'),
  getCashback: (p) => p.getCashback({ limit: 10 }),
  getTier: (p) => p.getTier(),
  startPhoneVerification: (p) => p.startPhoneVerification({ locale: 'tr' }),
  completePhoneVerification: (p) => p.completePhoneVerification({ challengeId: CHALLENGE, code: '483920' }),
  startEmailChange: (p) => p.startEmailChange({ newEmail: 'new@example.com', password: 'wallet-pass-2026', locale: 'tr' }, 'email-change-key-0001'),
  getEmailChange: (p) => p.getEmailChange(CHANGE),
  resendEmailChange: (p) => p.resendEmailChange(CHANGE, { locale: 'tr' }),
  verifyCurrentEmailChange: (p) => p.verifyCurrentEmailChange(CHANGE, { code: '123456' }),
  completeEmailChange: (p) => p.completeEmailChange(CHANGE, { code: '654321', locale: 'tr' }),
};

test('every portal route is reachable, signed, and keyed as its route says', async () => {
  const { client, calls, publicKey } = makeClient();
  const store = new InMemoryWalletCustomerTokenStore();
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await portal.saveSession(issued(1));
  assert.deepEqual(Object.keys(PORTAL_INVOCATIONS).sort(), Object.keys(WALLET_PORTAL_ROUTES).sort());
  for (const [name, invoke] of Object.entries(PORTAL_INVOCATIONS)) {
    const before = calls.length;
    await invoke(portal);
    assert.equal(calls.length, before + 1, name);
    const call = calls[before];
    const route = WALLET_PORTAL_ROUTES[name];
    assert.equal(call.method, route.method, name);
    const pattern = new RegExp(`^${route.path.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
    assert.match(new URL(call.url).pathname, pattern, name);
    assert.equal(Boolean(call.headers['Idempotency-Key']), route.idempotencyKey, `${name}: Idempotency-Key`);
    assert.equal(signatureGuardVerdict(call, publicKey), 'OK', name);
    if (call.body) {
      const allowed = new Set([...(route.required || []), ...(route.optional || [])]);
      for (const key of Object.keys(JSON.parse(call.body))) assert.ok(allowed.has(key), `${name}: ${key}`);
    }
  }
  const list = calls.find((call) => call.url.includes('/me/operations?'));
  assert.equal(new URL(list.url).searchParams.get('statuses'), 'COMPLETED,FAILED');
  const redeem = calls.find((call) => call.url.endsWith('/me/loyalty/redeem'));
  assert.equal(JSON.parse(redeem.body).idempotencyKey, 'redeem-key-0001', 'the redeem key travels in the body');
  assert.equal(redeem.headers['Idempotency-Key'], undefined);
});

test('portal: a dynamic QR is priced without a key and paid with the quote', async () => {
  const { client, calls } = makeClient();
  const store = new InMemoryWalletCustomerTokenStore();
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await portal.saveSession(issued(1));
  await portal.priceQrPay({ payload: 'LNX1|MERCHANT_DYNAMIC|TRY|sig', sourceWalletAccountId: ACCOUNT });
  await portal.payQr({ payload: 'LNX1|MERCHANT_DYNAMIC|TRY|sig', sourceWalletAccountId: ACCOUNT, priceQuoteId: 'q-1' }, 'qr-pay-2');
  assert.equal(calls[0].method, 'POST');
  assert.match(calls[0].url, /\/api\/portal\/v1\/wallet\/me\/qr\/pay\/price$/);
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
  assert.deepEqual(JSON.parse(calls[0].body), { payload: 'LNX1|MERCHANT_DYNAMIC|TRY|sig', sourceWalletAccountId: ACCOUNT });
  assert.equal(JSON.parse(calls[1].body).priceQuoteId, 'q-1');
  await assert.rejects(() => portal.priceQrPay({ payload: 'LNX1|MERCHANT_DYNAMIC|TRY|sig', sourceWalletAccountId: 'not-a-uuid' }), ConfigurationError);
  await assert.rejects(() => portal.payQr({ payload: 'p', sourceWalletAccountId: ACCOUNT, priceQuoteId: 'q'.repeat(129) }, 'qr-pay-3'), ConfigurationError);
  assert.equal(calls.length, 2);
});

test('portal validation: step-up key and code, no OTP channel, amounts as minor-unit strings', async () => {
  const { client, calls } = makeClient();
  const store = new InMemoryWalletCustomerTokenStore();
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await portal.saveSession(issued(1));
  const cases = [
    [() => portal.startOperationStepUp(OPERATION, { password: 'p' }, 'short'), /invalid format/],
    [() => portal.startOperationStepUp(OPERATION, { password: 'p' }, 'has space 123'), /invalid format/],
    [() => portal.startOperationStepUp(OPERATION, { password: 'p' }), /Idempotency-Key is required/],
    [() => portal.verifyOperationStepUp(OPERATION, { challengeId: CHALLENGE, code: '1234' }), /code has an invalid format/],
    [() => portal.initiateW2W({ sourceWalletAccountId: ACCOUNT, amount: '100', currency: 'TRY', otpChannel: 'SMS' }, 'k1'), /does not accept otpChannel/],
    [() => portal.quoteW2W({ sourceWalletAccountId: ACCOUNT, amount: 125.5, currency: 'TRY' }), /minor units/],
    [() => portal.quoteW2W({ sourceWalletAccountId: ACCOUNT, amount: '100', currency: 'TRY', destinationWalletNo: '123' }), /destinationWalletNo has an invalid format/],
    [() => portal.initiateW2W({ sourceWalletAccountId: ACCOUNT, amount: '100', currency: 'TRY' }), /Idempotency-Key is required/],
    [() => portal.getLoyaltyBalance(undefined), /requires loyaltyProgramId/],
    [() => portal.getLoyaltyHistory(LOYALTY, { limit: 201 }), /limit must be an integer/],
    [() => portal.listOperations({ endUserId: 'x' }), /does not accept the filter/],
    [() => portal.redeemLoyaltyPoints({ loyaltyProgramId: LOYALTY, walletAccountId: ACCOUNT, points: '5' }, 'short'), /idempotencyKey must be at least 8/],
    [() => portal.startPhoneVerification({}, 'too-short-key'), /invalid format/],
    [() => portal.startPhoneVerification({ locale: 'Turkish' }), /locale has an invalid format/],
    [() => portal.startPhoneVerification({ locale: 'tr', channel: 'EMAIL' }), /does not accept channel/],
    [() => portal.completePhoneVerification({ challengeId: CHALLENGE, code: '12' }), /code has an invalid format/],
    [() => portal.completePhoneVerification({ challengeId: CHALLENGE, code: '123456' }, 'phone-verify-key-0001'), /does not take an Idempotency-Key/],
    [() => portal.startEmailChange({ newEmail: 'new@example.com', password: 'p' }), /Idempotency-Key is required/],
    [() => portal.startEmailChange({ newEmail: 'new@example.com', password: 'p' }, 'short-key'), /invalid format/],
    [() => portal.startEmailChange({ newEmail: 'not-an-address', password: 'p' }, 'email-change-key-0001'), /newEmail has an invalid format/],
    [() => portal.startEmailChange({ newEmail: `${'a'.repeat(150)}@example.com`, password: 'p' }, 'email-change-key-0001'), /newEmail must be at most 160/],
    [() => portal.startEmailChange({ newEmail: 'new@example.com' }, 'email-change-key-0001'), /requires password/],
    [() => portal.startEmailChange({ newEmail: 'new@example.com', password: 'p', channel: 'EMAIL' }, 'email-change-key-0001'), /does not accept channel/],
    [() => portal.verifyCurrentEmailChange(CHANGE, { code: '12345' }), /code has an invalid format/],
    [() => portal.completeEmailChange(CHANGE, { code: '1234567890a' }), /code has an invalid format/],
    [() => portal.resendEmailChange(CHANGE, { locale: 'tr', newEmail: 'x@example.com' }), /does not accept newEmail/],
    [() => portal.getEmailChange(''), /changeId is required/],
  ];
  for (const [run, message] of cases) {
    await assert.rejects(run, (error) => error instanceof ConfigurationError && message.test(error.message), String(message));
  }
  assert.equal(calls.length, 0);
});

// ── Token store contract ─────────────────────────────────────────────────────

test('token store contract: records, copies, missing sessions and malformed stores', async () => {
  const store = new InMemoryWalletCustomerTokenStore();
  const { client, calls } = makeClient();
  assert.throws(() => client.wallet.portal({ customerKey: '', tokenStore: store }), ConfigurationError);
  assert.throws(() => client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: { get() {}, set() {} } }), ConfigurationError);
  assert.throws(() => client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store, refreshSkewSeconds: -1 }), ConfigurationError);
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });

  assert.equal(await portal.hasSession(), false);
  await assert.rejects(() => portal.getMe(), (error) => error instanceof WalletCustomerSessionExpiredError && error.statusCode === 0 && error.sessionEnded && error.customerKey === CUSTOMER_KEY);
  assert.equal(calls.length, 0, 'nothing is sent without a session');

  const before = nowSeconds();
  const saved = await portal.saveSession(issued(1, { expiresIn: 900 }));
  assert.equal(saved.sessionId, 'cs_session_1');
  const record = store.get(CUSTOMER_KEY);
  assert.deepEqual(Object.keys(record).sort(), ['accessToken', 'expiresAt', 'refreshExpiresAt', 'refreshToken', 'sessionId']);
  assert.ok(record.expiresAt >= before + 900 && record.expiresAt <= nowSeconds() + 900);
  record.accessToken = 'tampered';
  assert.equal(store.get(CUSTOMER_KEY).accessToken, 'at_cust_access_1', 'the in-memory store hands out copies');
  assert.equal(await portal.hasSession(), true);

  await assert.rejects(() => portal.saveSession({ accessToken: 'at_live_x', refreshToken: 'at_custr_1', expiresIn: 900, refreshExpiresAt: 1 }), ApiError);
  await assert.rejects(() => portal.saveSession({ ...issued(2), expiresIn: 0 }), ApiError);

  await portal.forgetSession();
  assert.equal(store.get(CUSTOMER_KEY), null);

  const broken = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: { get: () => ({ accessToken: 'x' }), set() {}, delete() {} } });
  await assert.rejects(() => broken.getMe(), ConfigurationError);
});

// ── Refresh: single flight, reuse, other processes ───────────────────────────

function refreshingResponder({ refreshDelayMs = 20 } = {}) {
  let rotation = 1;
  return async (call) => {
    if (isRefresh(call)) {
      await new Promise((resolve) => setTimeout(resolve, refreshDelayMs));
      rotation += 1;
      return jsonResponse(200, envelope(issued(rotation)));
    }
    return jsonResponse(200, envelope({ ok: true }));
  };
}

test('an expiring access token is refreshed once for many concurrent calls (single flight)', async () => {
  const { client, calls } = makeClient(refreshingResponder());
  const store = new InMemoryWalletCustomerTokenStore();
  store.set(CUSTOMER_KEY, storedRecord(1, { expiresAt: nowSeconds() + 5 }));
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  const second = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await Promise.all([portal.getMe(), portal.getBalances(), portal.getTier(), second.getMe(), second.listWallets()]);
  const refreshes = calls.filter(isRefresh);
  assert.equal(refreshes.length, 1, 'one refresh per customer, shared by every portal client of the LunixiClient');
  assert.deepEqual(JSON.parse(refreshes[0].body), { refreshToken: 'at_custr_refresh_1' });
  assert.equal(refreshes[0].headers.Authorization, 'Bearer at_live_merchant', 'the refresh is a signed merchant call');
  for (const call of calls.filter((c) => !isRefresh(c))) assert.equal(bearerOf(call), 'at_cust_access_2');
  assert.equal(store.get(CUSTOMER_KEY).refreshToken, 'at_custr_refresh_2');
});

test('a 401 AUTH_CUSTOMER_SESSION_INVALID refreshes once and re-sends with the new token', async () => {
  let rotation = 1;
  const { client, calls } = makeClient((call) => {
    if (isRefresh(call)) { rotation += 1; return jsonResponse(200, envelope(issued(rotation))); }
    if (bearerOf(call) === 'at_cust_access_1') return jsonResponse(401, { code: 'AUTH_CUSTOMER_SESSION_INVALID', message: 'expired' });
    return jsonResponse(200, envelope({ id: 'me' }));
  });
  const store = new InMemoryWalletCustomerTokenStore();
  store.set(CUSTOMER_KEY, storedRecord(1));
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  assert.deepEqual(await portal.getMe(), { id: 'me' });
  assert.deepEqual(calls.map((call) => (isRefresh(call) ? 'refresh' : bearerOf(call))), ['at_cust_access_1', 'refresh', 'at_cust_access_2']);
});

test('a token still refused right after a refresh ends the session and deletes the record', async () => {
  const { client, calls } = makeClient((call) => (isRefresh(call)
    ? jsonResponse(200, envelope(issued(2)))
    : jsonResponse(401, { code: 'AUTH_CUSTOMER_SESSION_INVALID', message: 'revoked' })));
  const store = new InMemoryWalletCustomerTokenStore();
  store.set(CUSTOMER_KEY, storedRecord(1));
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await assert.rejects(() => portal.getMe(), (error) => error instanceof WalletCustomerSessionExpiredError && error.sessionEnded);
  assert.equal(calls.filter(isRefresh).length, 1);
  assert.equal(store.get(CUSTOMER_KEY), null);
});

test('AUTH_REFRESH_REUSED during a refresh deletes the record; binding mismatch keeps it', async () => {
  const reused = makeClient((call) => (isRefresh(call) ? jsonResponse(401, { code: 'AUTH_REFRESH_REUSED', message: 'reuse' }) : jsonResponse(200, envelope({}))));
  const store = new InMemoryWalletCustomerTokenStore();
  store.set(CUSTOMER_KEY, storedRecord(1, { expiresAt: nowSeconds() - 1 }));
  const portal = reused.client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await assert.rejects(() => portal.getMe(), (error) => error instanceof WalletCustomerRefreshReusedError && error.customerKey === CUSTOMER_KEY);
  assert.equal(store.get(CUSTOMER_KEY), null);
  assert.equal(reused.calls.length, 1, 'only the refresh was sent');

  const binding = makeClient(() => jsonResponse(401, { code: 'AUTH_SESSION_BINDING_MISMATCH', message: 'other key' }));
  const kept = new InMemoryWalletCustomerTokenStore();
  kept.set(CUSTOMER_KEY, storedRecord(1));
  const other = binding.client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: kept });
  await assert.rejects(() => other.getMe(), (error) => error instanceof WalletCustomerSessionBindingError && !error.sessionEnded);
  assert.equal(kept.get(CUSTOMER_KEY).accessToken, 'at_cust_access_1', 'a binding error does not burn the stored session');
});

test('an expired refresh token is not sent; the record is deleted', async () => {
  const { client, calls } = makeClient();
  const store = new InMemoryWalletCustomerTokenStore();
  store.set(CUSTOMER_KEY, { ...storedRecord(1, { expiresAt: nowSeconds() - 10 }), refreshExpiresAt: nowSeconds() - 1 });
  const portal = client.wallet.portal({ customerKey: CUSTOMER_KEY, tokenStore: store });
  await assert.rejects(() => portal.getMe(), WalletCustomerSessionExpiredError);
  assert.equal(calls.length, 0);
  assert.equal(store.get(CUSTOMER_KEY), null);
});

test('a refresh made by another process is picked up instead of refreshing again', async () => {
  const sent = [];
  const sessions = { refresh: async (token) => { sent.push(token); return issued(9); } };
  const tokens = new WalletCustomerTokens(sessions);
  const store = new InMemoryWalletCustomerTokenStore();
  store.set(CUSTOMER_KEY, storedRecord(2));
  // The caller still holds token 1 (it read the store before the other process refreshed).
  const record = await tokens.refresh(CUSTOMER_KEY, store, 'at_cust_access_1');
  assert.equal(record.accessToken, 'at_cust_access_2');
  assert.deepEqual(sent, []);
});

test('AUTH_REFRESH_IN_PROGRESS waits for the other refresh and never re-sends the refresh token', async () => {
  const sent = [];
  const store = new InMemoryWalletCustomerTokenStore();
  store.set(CUSTOMER_KEY, storedRecord(1, { expiresAt: nowSeconds() - 1 }));
  const sessions = {
    refresh: async (token) => {
      sent.push(token);
      throw new WalletCustomerSessionError('in progress', { statusCode: 409, code: 'AUTH_REFRESH_IN_PROGRESS' });
    },
  };
  let waits = 0;
  const sleep = async () => {
    waits += 1;
    if (waits === 2) store.set(CUSTOMER_KEY, storedRecord(2)); // the other process stored its rotation
  };
  const tokens = new WalletCustomerTokens(sessions, { sleep });
  const record = await tokens.refresh(CUSTOMER_KEY, store, 'at_cust_access_1');
  assert.equal(record.accessToken, 'at_cust_access_2');
  assert.deepEqual(sent, ['at_custr_refresh_1'], 'sent once');

  const stuck = new WalletCustomerTokens(sessions, { sleep: async () => {} });
  store.set(CUSTOMER_KEY, storedRecord(3, { expiresAt: nowSeconds() - 1 }));
  await assert.rejects(
    () => stuck.refresh(CUSTOMER_KEY, store, 'at_cust_access_3'),
    (error) => error instanceof WalletCustomerSessionError && error.code === 'AUTH_REFRESH_IN_PROGRESS' && error.sessionEnded === false,
  );
  assert.equal(store.get(CUSTOMER_KEY).refreshToken, 'at_custr_refresh_3', 'the record is kept');
});

test('a store with withLock runs each refresh inside the lock', async () => {
  const store = new InMemoryWalletCustomerTokenStore();
  const locks = [];
  store.withLock = async (customerKey, work) => { locks.push(customerKey); return work(); };
  store.set(CUSTOMER_KEY, storedRecord(1, { expiresAt: nowSeconds() - 1 }));
  const sent = [];
  const tokens = new WalletCustomerTokens({ refresh: async (token) => { sent.push(token); return issued(2); } });
  const results = await Promise.all([1, 2, 3].map(() => tokens.refresh(CUSTOMER_KEY, store, 'at_cust_access_1')));
  assert.deepEqual(results.map((r) => r.accessToken), ['at_cust_access_2', 'at_cust_access_2', 'at_cust_access_2']);
  assert.deepEqual(locks, [CUSTOMER_KEY]);
  assert.deepEqual(sent, ['at_custr_refresh_1']);
});
