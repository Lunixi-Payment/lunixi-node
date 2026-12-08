'use strict';

/*
 * Contract source: api-gateway `identity-agent.controller.ts` (POST /api/v1/identity/agents/sessions,
 * …/sessions/introspect, …/sessions/:sessionId/refresh, …/sessions/:sessionId/end),
 * `identity-agent-mandate.controller.ts` (GET /api/v1/identity/agent-mandates/:id/sessions),
 * `dtos/agent-session.dto.ts`, `dtos/verify-agent.dto.ts` (`sessionToken`),
 * `dtos/query-agent-verification.dto.ts` (`sessionId`); identity-service
 * `interfaces/agent-session.interface.ts`, `services/agent-session.policy.ts`.
 * Every key, id, token, header and reference here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  IDENTITY_ROUTES,
  IdentityAgentErrorCode,
  ApiError,
  ConfigurationError,
  IDENTITY_AGENT_SESSION_OPEN_FIELDS,
  IDENTITY_AGENT_SESSION_STATUSES,
  IDENTITY_AGENT_SESSION_LOOKUP_STATUSES,
  IDENTITY_AGENT_SESSION_END_REASONS,
  IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS,
  IDENTITY_AGENT_SESSION_BINDINGS,
  IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS,
  IDENTITY_AGENT_VERIFY_FIELDS,
} = require('../src');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';
const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const SESSION_ID = '6d1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b';
const SESSION_TOKEN = `ags_${'Z'.repeat(20)}${'q'.repeat(23)}`;

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, headers: new Map(), text: async () => JSON.stringify(body) };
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

const SIGNATURE = Object.freeze({
  signature: 'sig1=:ZmFrZS1zaWduYXR1cmUtZm9yLXRlc3Rz:',
  signatureInput: 'sig1=("@method" "@authority" "@path" "signature-agent");created=1765180800;expires=1765181100;nonce="n-test-1";keyid="kid-test";tag="web-bot-auth"',
  signatureAgent: '"https://agent.example"',
  method: 'POST',
  authority: 'shop.example.com',
  path: '/login',
});

const SESSION_VIEW = Object.freeze({
  id: SESSION_ID,
  mandateId: MANDATE_ID,
  status: 'active',
  endReason: null,
  agent: { issuerId: 'https://agent.example', keyId: 'kid-test' },
  createdAt: '2026-12-08T10:00:00.000Z',
  expiresAt: '2026-12-08T10:15:00.000Z',
  idleExpiresAt: '2026-12-08T10:05:00.000Z',
  lastSeenAt: null,
  endedAt: null,
  endedBy: null,
  verificationId: 'agv_0123456789abcdef0123456789abcdef',
  subjectErased: false,
});

const OPEN_REQUEST = Object.freeze({
  agentProof: { httpSignature: SIGNATURE },
  surface: 'api',
  mandateId: MANDATE_ID,
  subjectRef: 'customer-001',
  idempotencyKey: 'login-test-0001',
  ttlSeconds: 900,
  idleTimeoutSeconds: 300,
  context: { toolName: 'login' },
});

test('agents.openSession posts the login body and returns the session with the token once', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: {
    verificationId: 'agv_0123456789abcdef0123456789abcdef',
    agent: { classification: 'verified_agent' },
    replayed: false,
    session: {
      opened: true, id: SESSION_ID, mandateId: MANDATE_ID, token: SESSION_TOKEN, tokenReturned: true,
      expiresAt: '2026-12-08T10:15:00.000Z', idleExpiresAt: '2026-12-08T10:05:00.000Z',
    },
  } }));
  const opened = await identity.agents.openSession(OPEN_REQUEST);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/sessions`);
  assert.deepEqual(bodyOf(calls[0]), {
    agentProof: { httpSignature: SIGNATURE },
    surface: 'api',
    mandateId: MANDATE_ID,
    subjectRef: 'customer-001',
    idempotencyKey: 'login-test-0001',
    ttlSeconds: 900,
    idleTimeoutSeconds: 300,
    context: { toolName: 'login' },
  });
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
  assert.equal(opened.session.opened, true);
  assert.equal(opened.session.token, SESSION_TOKEN);
  assert.ok(!calls[0].url.includes('ags_'), 'the token never travels in a URL');
});

test('agents.openSession: a replay has no token; not opened is an answer with a reason', async () => {
  const replay = makeClient(() => jsonResponse(200, { success: true, data: {
    replayed: true,
    session: { opened: true, id: SESSION_ID, mandateId: MANDATE_ID, tokenReturned: false, expiresAt: '2026-12-08T10:15:00.000Z', idleExpiresAt: null },
  } }));
  const again = await replay.identity.agents.openSession(OPEN_REQUEST);
  assert.equal(again.replayed, true);
  assert.equal(again.session.tokenReturned, false);
  assert.equal('token' in again.session, false);

  const refused = makeClient(() => jsonResponse(200, { success: true, data: { replayed: false, session: { opened: false, reason: 'session_limit' } } }));
  const answer = await refused.identity.agents.openSession(OPEN_REQUEST);
  assert.deepEqual(answer.session, { opened: false, reason: 'session_limit' });
});

test('agents.openSession refuses what the gateway refuses, before sending', async () => {
  const { identity, calls } = makeClient();
  const without = (field) => { const copy = { ...OPEN_REQUEST }; delete copy[field]; return copy; };
  await assert.rejects(identity.agents.openSession(without('agentProof')), /agentProof is required/);
  await assert.rejects(identity.agents.openSession(without('subjectRef')), /subjectRef is required/);
  await assert.rejects(identity.agents.openSession(without('idempotencyKey')), /idempotencyKey is required/);
  await assert.rejects(identity.agents.openSession(without('mandateId')), /mandateId must be a UUID/);
  await assert.rejects(identity.agents.openSession({ ...OPEN_REQUEST, surface: 'web' }), /surface must be one of/);
  await assert.rejects(identity.agents.openSession({ ...OPEN_REQUEST, ttlSeconds: 59 }), /ttlSeconds must be an integer from 60 to 86400/);
  await assert.rejects(identity.agents.openSession({ ...OPEN_REQUEST, ttlSeconds: 86401 }), /ttlSeconds/);
  await assert.rejects(identity.agents.openSession({ ...OPEN_REQUEST, idleTimeoutSeconds: 3601 }), /idleTimeoutSeconds must be an integer from 60 to 3600/);
  await assert.rejects(identity.agents.openSession({ ...OPEN_REQUEST, context: { productContext: 'kyc' } }), /context does not accept productContext/);
  await assert.rejects(identity.agents.openSession({ ...OPEN_REQUEST, consume: true }), /does not accept consume/);
  assert.equal(calls.length, 0);
});

test('agents.introspectSession sends the token in the body; binding only with agentProof', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: {
    session: {
      status: 'active', id: SESSION_ID, mandateId: MANDATE_ID, expiresAt: '2026-12-08T10:15:00.000Z',
      idleExpiresAt: '2026-12-08T10:10:00.000Z', binding: 'matched',
    },
    checkedAt: '2026-12-08T10:05:00.000Z',
  } }));
  const answer = await identity.agents.introspectSession({ sessionToken: SESSION_TOKEN, agentProof: { httpSignature: SIGNATURE } });
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/sessions/introspect`);
  assert.deepEqual(bodyOf(calls[0]), { sessionToken: SESSION_TOKEN, agentProof: { httpSignature: SIGNATURE } });
  assert.equal(answer.session.binding, 'matched');

  await identity.agents.introspectSession({ sessionToken: SESSION_TOKEN });
  assert.deepEqual(bodyOf(calls[1]), { sessionToken: SESSION_TOKEN });
});

test('a malformed session token is refused before sending; the error names the field, never the token', async () => {
  const { identity, calls } = makeClient();
  const secret = 'ags_not-a-real-token-but-secret';
  for (const run of [
    () => identity.agents.introspectSession({ sessionToken: secret }),
    () => identity.agents.verify({ agentProof: {}, surface: 'mcp', idempotencyKey: 'verify-test-0001', sessionToken: secret }),
  ]) {
    await assert.rejects(run(), (error) => error instanceof ConfigurationError
      && /sessionToken has an invalid format/.test(error.message) && !error.message.includes(secret));
  }
  await assert.rejects(identity.agents.introspectSession({}), /sessionToken is required/);
  assert.equal(calls.length, 0);
});

test('agents.verify sends sessionToken; the answer carries session evidence', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: {
    verificationId: 'agv_0123456789abcdef0123456789abcdef',
    mandateReservation: { requested: true, performed: false, skippedReason: 'session_not_active' },
    session: { status: 'expired', binding: 'matched' },
    replayed: false,
  } }));
  const answer = await identity.agents.verify({
    agentProof: { httpSignature: SIGNATURE }, surface: 'mcp', idempotencyKey: 'verify-test-0001', mandateId: MANDATE_ID,
    action: 'account.balance_read', subjectRef: 'customer-001', reserve: true, sessionToken: SESSION_TOKEN,
  });
  assert.equal(bodyOf(calls[0]).sessionToken, SESSION_TOKEN);
  assert.equal(answer.session.status, 'expired');
  assert.ok(IDENTITY_AGENT_VERIFY_FIELDS.includes('sessionToken'));
  assert.ok(IDENTITY_ROUTES.verifyAgent.optional.includes('sessionToken'));
});

test('agents.refreshSession and endSession post to the session routes', async () => {
  const { identity, calls } = makeClient((call) => (call.url.endsWith('/refresh')
    ? jsonResponse(200, { success: true, data: { refreshed: true, replayed: false, session: SESSION_VIEW } })
    : jsonResponse(200, { success: true, data: { ended: true, session: { ...SESSION_VIEW, status: 'ended', endReason: 'logout' } } })));
  const refreshed = await identity.agents.refreshSession(SESSION_ID, { idempotencyKey: 'refresh-test-0001', ttlSeconds: 1800 });
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/sessions/${SESSION_ID}/refresh`);
  assert.deepEqual(bodyOf(calls[0]), { idempotencyKey: 'refresh-test-0001', ttlSeconds: 1800 });
  assert.equal(refreshed.refreshed, true);

  const ended = await identity.agents.endSession(SESSION_ID);
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/agents/sessions/${SESSION_ID}/end`);
  assert.deepEqual(bodyOf(calls[1]) ?? {}, {});
  assert.equal(ended.ended, true);
  await identity.agents.endSession(SESSION_ID, { endReason: 'ended_by_merchant' });
  assert.deepEqual(bodyOf(calls[2]), { endReason: 'ended_by_merchant' });

  await assert.rejects(identity.agents.refreshSession('42', { idempotencyKey: 'refresh-test-0001' }), /sessionId must be a UUID/);
  await assert.rejects(identity.agents.refreshSession(SESSION_ID, {}), /idempotencyKey is required/);
  await assert.rejects(identity.agents.refreshSession(SESSION_ID, { idempotencyKey: 'refresh-test-0001', ttlSeconds: 10 }), /ttlSeconds/);
  await assert.rejects(identity.agents.endSession(SESSION_ID, { endReason: 'expired' }), /endReason must be one of logout, ended_by_merchant/);
  assert.equal(calls.length, 3);
});

test('a session that is not found throws ApiError 404 identity.agent_session.not_found', async () => {
  const { identity } = makeClient(() => jsonResponse(404, {
    success: false, code: 'identity.agent_session.not_found', message: 'Agent session not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(identity.agents.endSession(SESSION_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.SESSION_NOT_FOUND);
  await assert.rejects(identity.agents.refreshSession(SESSION_ID, { idempotencyKey: 'refresh-test-0001' }),
    (error) => error.code === 'identity.agent_session.not_found');
});

test('agentMandates.listSessions is a keyset page; listVerifications filters by sessionId', async () => {
  const { identity, calls } = makeClient((call) => (call.url.includes('/sessions')
    ? jsonResponse(200, { success: true, data: [SESSION_VIEW], pageInfo: { hasMore: true, nextCursor: 'cur_test_2', totalCount: null } })
    : jsonResponse(200, { success: true, data: [], pageInfo: { hasMore: false, nextCursor: null, totalCount: null } })));
  const page = await identity.agentMandates.listSessions(MANDATE_ID, { limit: 10, status: 'active' });
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates/${MANDATE_ID}/sessions?limit=10&status=active`);
  assert.equal(page.items[0].id, SESSION_ID);
  assert.equal(page.nextCursor, 'cur_test_2');
  assert.equal(page.hasMore, true);
  await assert.rejects(identity.agentMandates.listSessions(MANDATE_ID, { status: 'not_found' }), /status must be one of active, ended, expired/);
  await assert.rejects(identity.agentMandates.listSessions(MANDATE_ID, { limit: 0 }), /limit must be an integer/);

  await identity.agents.listVerifications({ sessionId: SESSION_ID });
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/agents/verifications?sessionId=${SESSION_ID}`);
  await assert.rejects(identity.agents.listVerifications({ sessionId: 'x' }), /sessionId must be a UUID/);
});

test('session value lists: members and order of the server lists', () => {
  assert.deepEqual([...IDENTITY_AGENT_SESSION_STATUSES], ['active', 'ended', 'expired']);
  assert.deepEqual([...IDENTITY_AGENT_SESSION_LOOKUP_STATUSES], ['active', 'ended', 'expired', 'not_found']);
  assert.deepEqual([...IDENTITY_AGENT_SESSION_END_REASONS],
    ['logout', 'mandate_revoked', 'subject_erased', 'expired', 'idle_timeout', 'ended_by_merchant']);
  assert.deepEqual([...IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS], ['logout', 'ended_by_merchant']);
  assert.deepEqual([...IDENTITY_AGENT_SESSION_BINDINGS], ['matched', 'issuer_mismatch', 'key_mismatch', 'proof_failed', 'proof_missing']);
  assert.deepEqual(IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS.slice(5),
    ['session_not_active', 'session_binding_mismatch', 'session_limit', 'catalog_version_unsupported', 'agent_operations_suspended']);
  assert.deepEqual([...IDENTITY_AGENT_SESSION_OPEN_FIELDS],
    ['agentProof', 'surface', 'mandateId', 'subjectRef', 'idempotencyKey', 'ttlSeconds', 'idleTimeoutSeconds', 'context']);
  assert.deepEqual(IDENTITY_ROUTES.openAgentSession.required, ['agentProof', 'surface', 'mandateId', 'subjectRef', 'idempotencyKey']);
  assert.equal(IDENTITY_ROUTES.listAgentMandateSessions.path, '/api/v1/identity/agent-mandates/:mandateId/sessions');
  assert.ok(Object.isFrozen(IDENTITY_AGENT_SESSION_BINDINGS));
});
