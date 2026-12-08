'use strict';

/*
 * Contract source: api-gateway `identity-agent.controller.ts` / `dtos/verify-agent.dto.ts`
 * (POST /api/v1/identity/agents/verify) and `identity-agent-mandate.controller.ts` /
 * `dtos/create-agent-mandate.dto.ts` (/api/v1/identity/agent-mandates); identity-service
 * `agent-verification.policy.ts`, `agent-mandate.policy.ts`.
 * Every key, id, header and reference here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  IdentityAgentsClient,
  IdentityAgentMandatesClient,
  IDENTITY_ROUTES,
  IdentityAgentErrorCode,
  ConfigurationError,
  ApiError,
  IDENTITY_AGENT_ACTION_CATALOG_VERSION,
  IDENTITY_AGENT_ACTION_FAMILIES,
  IDENTITY_AGENT_ACTIONS,
  IDENTITY_AGENT_ACTION_NATURES,
  IDENTITY_AGENT_ACTION_LIMIT_FORMS,
  IDENTITY_AGENT_ACTION_RISKS,
  argumentsDigest,
} = require('../src');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';
const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';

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

const SIGNATURE = Object.freeze({
  signature: 'sig1=:ZmFrZS1zaWduYXR1cmUtZm9yLXRlc3Rz:',
  signatureInput: 'sig1=("@method" "@authority" "@path" "signature-agent");created=1765180800;expires=1765181100;nonce="n-test-1";keyid="kid-test";tag="web-bot-auth"',
  signatureAgent: '"https://agent.example"',
  method: 'post',
  authority: 'shop.example.com',
  path: '/mcp?session=abc',
});

const VERIFICATION = Object.freeze({
  verificationId: 'agv_0123456789abcdef0123456789abcdef',
  snapshotId: 'idsnp_agv_0123456789abcdef0123456789abcdef',
  surface: 'mcp',
  agent: {
    classification: 'verified_agent',
    declaredBy: 'signature',
    inputModes: [],
    humanEvidence: 'not_measured',
    mandate: { status: 'valid', userConfirmed: false },
    evidence: [],
    reasonCodes: [],
    observations: [],
  },
  mandateConsumption: { requested: true, performed: true, outcome: 'allowed', replayed: false, status: 'active', remainingTotal: '187500' },
  proof: { verifiable: true, token: ['eyJhbGciOiJFUzI1NiJ9', 'e30', 'c2ln'].join('.'), alg: 'ES256', kid: 'kid-es-1' },
  computedAt: '2026-12-08T10:00:00.000Z',
  expiresAt: '2026-12-08T10:05:00.000Z',
  replayed: false,
});

test('client.identity exposes agents and agentMandates', () => {
  const { identity } = makeClient();
  assert.ok(identity.agents instanceof IdentityAgentsClient);
  assert.ok(identity.agentMandates instanceof IdentityAgentMandatesClient);
  assert.equal(IDENTITY_ROUTES.verifyAgent.path, '/api/v1/identity/agents/verify');
  assert.equal(IDENTITY_ROUTES.createAgentMandate.path, '/api/v1/identity/agent-mandates');
});

test('agents.verify sends the forwarded signature, mandate and context; no Idempotency-Key header', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, code: 'identity.agent_verify.verified', data: VERIFICATION }));
  const result = await identity.agents.verify({
    agentProof: { httpSignature: SIGNATURE },
    surface: 'mcp',
    idempotencyKey: 'agk_test-0001',
    mandateId: MANDATE_ID,
    amount: '12500',
    currency: 'TRY',
    subjectRef: 'customer-test-42',
    context: { toolName: 'start_payment', productContext: 'direct_api', recipientRef: 'merchant-order-1' },
    consume: true,
  });
  assert.deepEqual(result, VERIFICATION);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/verify`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
  assert.equal(calls[0].headers['X-Signature'], undefined);
  const body = bodyOf(calls[0]);
  assert.equal(body.idempotencyKey, 'agk_test-0001');
  assert.equal(body.amount, '12500');
  assert.equal(typeof body.amount, 'string');
  assert.equal(body.agentProof.httpSignature.method, 'POST');
  assert.equal(body.agentProof.httpSignature.path, '/mcp?session=abc');
  assert.equal(body.consume, true);
});

test('agents.verify: no proof is sent as an empty agentProof; verification_failed is an answer', async () => {
  const failed = { ...VERIFICATION, agent: { ...VERIFICATION.agent, classification: 'verification_failed' }, proof: { verifiable: false, alg: 'HS256' } };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: failed }));
  const result = await identity.agents.verify({ surface: 'api', idempotencyKey: 'order-7f3a-0001' });
  assert.equal(result.agent.classification, 'verification_failed');
  assert.equal(result.proof.verifiable, false);
  assert.equal(result.proof.token, undefined);
  assert.deepEqual(bodyOf(calls[0]).agentProof, {});
});

test('agents.verify refuses what the gateway refuses, before sending', async () => {
  const { identity, calls } = makeClient();
  const base = { surface: 'mcp', idempotencyKey: 'agk_test-0002' };
  await assert.rejects(identity.agents.verify({ ...base, agentProof: { botTrust: { token: 'x' } } }), /proof_type_unsupported/);
  await assert.rejects(identity.agents.verify({ ...base, surface: 'browser' }), /surface must be one of api, mcp/);
  await assert.rejects(identity.agents.verify({ ...base, idempotencyKey: 'short' }), /idempotencyKey has an invalid format/);
  await assert.rejects(identity.agents.verify({ ...base, mandateId: MANDATE_ID }), /amount is required with mandateId/);
  await assert.rejects(identity.agents.verify({ ...base, amount: '100' }), /amount and currency go together/);
  await assert.rejects(identity.agents.verify({ ...base, amount: 125, currency: 'TRY' }), /canonical string in minor units/);
  await assert.rejects(identity.agents.verify({ ...base, amount: '12.50', currency: 'TRY' }), /canonical string in minor units/);
  await assert.rejects(identity.agents.verify({ ...base, mandateId: 'not-a-uuid', amount: '1', currency: 'TRY' }), /mandateId must be a UUID/);
  await assert.rejects(identity.agents.verify({ ...base, merchantId: 'm_1' }), /does not accept merchantId/);
  await assert.rejects(identity.agents.verify({ ...base, context: { toolName: 'bad name' } }), /context.toolName/);
  await assert.rejects(identity.agents.verify({ ...base, agentProof: { httpSignature: { ...SIGNATURE, path: 'mcp' } } }), /must start with/);
  await assert.rejects(identity.agents.verify({ ...base, consume: 'yes' }), ConfigurationError);
  assert.equal(calls.length, 0);
});

test('agents.verify errors name the field, never the signature or reference value', async () => {
  const { identity } = makeClient();
  const secret = 'sig1=:c2VjcmV0LXNpZ25hdHVyZQ==:';
  await assert.rejects(
    identity.agents.verify({ surface: 'mcp', idempotencyKey: 'agk_test-0003', agentProof: { httpSignature: { ...SIGNATURE, signature: secret.repeat(400) } } }),
    (error) => error instanceof ConfigurationError && !error.message.includes(secret) && /agentProof.httpSignature.signature/.test(error.message),
  );
  await assert.rejects(
    identity.agents.verify({ surface: 'mcp', idempotencyKey: 'agk_test-0004', subjectRef: ' customer-with-space ' }),
    (error) => !error.message.includes('customer-with-space'),
  );
});

test('agents.verify passes gateway errors through (409 conflict, 503 unavailable)', async () => {
  const { identity } = makeClient(() => jsonResponse(409, { code: IdentityAgentErrorCode.VERIFY_IDEMPOTENCY_CONFLICT, message: 'Idempotency key was already used with a different request.' }));
  await assert.rejects(identity.agents.verify({ surface: 'mcp', idempotencyKey: 'agk_test-0005' }),
    (error) => error instanceof ApiError && error.statusCode === 409 && error.code === 'identity.agent_verify.idempotency_conflict');
  const down = makeClient(() => jsonResponse(503, { code: IdentityAgentErrorCode.VERIFY_VERIFICATION_UNAVAILABLE, message: 'Agent verification is temporarily unavailable.' }));
  await assert.rejects(down.identity.agents.verify({ surface: 'mcp', idempotencyKey: 'agk_test-0006' }),
    (error) => error.statusCode === 503 && error.code === 'identity.agent_verify.verification_unavailable');
});

const MANDATE = Object.freeze({
  id: MANDATE_ID,
  status: 'active',
  subject: { type: 'account', hash: 'h_0f0f0f' },
  agent: { issuerId: 'agent.example', actorId: 'assistant-01' },
  limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY', maxCount: 10 },
  scope: { productContexts: ['direct_api'], recipientHashes: null },
  usage: { consumedTotal: '0', consumedCount: 0, remainingTotal: '200000' },
  validFrom: '2026-12-08T00:00:00.000Z',
  validUntil: '2027-01-08T00:00:00.000Z',
  userConfirmation: { method: 'none', confirmed: false },
  documentDigest: 'ab'.repeat(32),
  signingAlg: 'HS256',
  documentVerifiable: false,
  createdBy: 'api_key:kid-test',
  createdAt: '2026-12-08T10:00:00.000Z',
  revokedAt: null,
});

test('agentMandates.create sends the mandate with string limits', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, code: 'identity.agent_mandate.created', data: MANDATE }));
  const mandate = await identity.agentMandates.create({
    subject: { type: 'account', id: 'customer-test-42' },
    agent: { issuerId: 'agent.example' },
    limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY', maxCount: 10 },
    scope: { productContexts: ['direct_api'] },
    validUntil: new Date('2027-01-08T00:00:00Z'),
  });
  assert.equal(mandate.documentVerifiable, false);
  assert.equal(mandate.documentJws, undefined);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates`);
  const body = bodyOf(calls[0]);
  assert.deepEqual(body.limits, { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY', maxCount: 10 });
  assert.equal(body.validUntil, '2027-01-08T00:00:00.000Z');
  assert.deepEqual(body.agent, { issuerId: 'agent.example' });
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
  assert.equal(mandate.agent.actorId, 'assistant-01', 'a mandate created earlier with an actor still reads it');
});

test('agentMandates.create and createConfirmationChallenge refuse agent.actorId, naming the field', async () => {
  const { identity, calls } = makeClient();
  const request = {
    subject: { type: 'account', id: 'customer-test-42' },
    agent: { issuerId: 'agent.example', actorId: 'assistant-secret-01' },
    limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
    validUntil: '2027-01-08T00:00:00Z',
  };
  const refused = (error) => error instanceof ConfigurationError
    && error.message === "agent.actorId is not supported: a mandate is granted to the publisher's agent (agent.issuerId)."
    && !error.message.includes('assistant-secret-01');
  await assert.rejects(identity.agentMandates.create(request), refused);
  await assert.rejects(identity.agentMandates.createConfirmationChallenge(request), refused);
  await assert.rejects(identity.agentMandates.create({ ...request, agent: { issuerId: 'agent.example', actorId: null } }), refused);
  assert.equal(calls.length, 0);
});

test('agentMandates.create refuses bad limits and fields before sending', async () => {
  const { identity, calls } = makeClient();
  const valid = {
    subject: { type: 'account', id: 'customer-test-42' },
    agent: { issuerId: 'agent.example' },
    limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
    validUntil: '2027-01-08T00:00:00Z',
  };
  await assert.rejects(identity.agentMandates.create({ ...valid, limits: { ...valid.limits, perTransactionMax: '300000' } }), /cannot exceed/);
  await assert.rejects(identity.agentMandates.create({ ...valid, limits: { ...valid.limits, totalMax: 200000 } }), /canonical string/);
  await assert.rejects(identity.agentMandates.create({ ...valid, limits: { ...valid.limits, maxCount: 0 } }), /maxCount/);
  await assert.rejects(identity.agentMandates.create({ ...valid, subject: { type: 'email', id: 'x' } }), /subject.type must be account/);
  await assert.rejects(identity.agentMandates.create({ ...valid, scope: { productContexts: ['checkout'] } }), /scope.productContexts\[0\]/);
  await assert.rejects(identity.agentMandates.create({ ...valid, validUntil: undefined }), /validUntil is required/);
  await assert.rejects(identity.agentMandates.create({ ...valid, merchantId: 'm_1' }), /does not accept merchantId/);
  assert.equal(calls.length, 0);
});

test('agentMandates.get, list (keyset page), iterate and revoke', async () => {
  let page = 0;
  const { identity, calls } = makeClient((call) => {
    if (call.method === 'GET' && call.url.includes('/agent-mandates?')) {
      page += 1;
      return jsonResponse(200, page === 1
        ? { success: true, data: [MANDATE], pageInfo: { hasMore: true, nextCursor: 'cur_test_2', totalCount: null } }
        : { success: true, data: [{ ...MANDATE, status: 'revoked' }], pageInfo: { hasMore: false, nextCursor: null, totalCount: null } });
    }
    if (call.method === 'POST') return jsonResponse(200, { success: true, data: { ...MANDATE, status: 'revoked', revokedAt: '2026-12-08T11:00:00.000Z' } });
    return jsonResponse(200, { success: true, data: MANDATE });
  });
  const one = await identity.agentMandates.get(MANDATE_ID);
  assert.equal(one.id, MANDATE_ID);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates/${MANDATE_ID}`);

  const first = await identity.agentMandates.list({ limit: 1, status: 'active' });
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/agent-mandates?limit=1&status=active`);
  assert.equal(first.items.length, 1);
  assert.equal(first.nextCursor, 'cur_test_2');
  assert.equal(first.hasMore, true);

  page = 0;
  const all = [];
  for await (const mandate of identity.agentMandates.iterate({ limit: 1 })) all.push(mandate.status);
  assert.deepEqual(all, ['active', 'revoked']);
  assert.match(calls[3].url, /cursor=cur_test_2/);

  const revoked = await identity.agentMandates.revoke(MANDATE_ID, { reason: 'user_request' });
  assert.equal(revoked.status, 'revoked');
  assert.equal(calls[4].url, `${BASE_URL}/api/v1/identity/agent-mandates/${MANDATE_ID}/revoke`);
  assert.deepEqual(bodyOf(calls[4]), { reason: 'user_request' });

  await identity.agentMandates.revoke(MANDATE_ID);
  assert.deepEqual(bodyOf(calls[5]), {});

  await assert.rejects(identity.agentMandates.get('42'), /mandateId must be a UUID/);
  await assert.rejects(identity.agentMandates.list({ limit: 101 }), /limit must be an integer/);
  await assert.rejects(identity.agentMandates.list({ status: 'deleted' }), /status must be one of/);
  await assert.rejects(identity.agentMandates.list({ subjectId: 'x' }), /does not accept subjectId/);
});

test('a mandate that is not found throws ApiError (HTTP 404; an HTTP 200 success: false envelope too)', async () => {
  const notFound = makeClient(() => jsonResponse(404, {
    success: false, code: 'identity.agent_mandate.not_found', message: 'Agent mandate not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(notFound.identity.agentMandates.get(MANDATE_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.MANDATE_NOT_FOUND);

  const { identity } = makeClient(() => jsonResponse(200, {
    success: false, code: 'identity.agent_mandate.not_found', message: 'Agent mandate not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(identity.agentMandates.get(MANDATE_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.MANDATE_NOT_FOUND);
  await assert.rejects(identity.agentMandates.revoke(MANDATE_ID), (error) => error.code === 'identity.agent_mandate.not_found');
});

// ── Action scope and two-step reservation ───────────────────────────────────

const RESERVATION_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const DIGEST = `sha256:${'0a'.repeat(32)}`;

test('agents.verify sends reserve, reserveTtlSeconds, action, argumentsDigest and the scope context', async () => {
  const reservation = {
    requested: true, performed: true, outcome: 'allowed', reservationId: RESERVATION_ID,
    expiresAt: '2026-12-08T10:05:00.000Z', reservationStatus: 'reserved', status: 'active', availableTotal: '187500',
  };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { ...VERIFICATION, mandateReservation: reservation } }));
  const result = await identity.agents.verify({
    agentProof: { httpSignature: SIGNATURE },
    surface: 'mcp',
    idempotencyKey: 'agk_test-0101',
    mandateId: MANDATE_ID,
    amount: '12500',
    currency: 'TRY',
    subjectRef: 'customer-001',
    context: {
      toolName: 'create_transfer', recipientRef: 'TR000000000000000000000001', accountRef: 'account-001', lookbackDays: 0,
      instrumentRef: 'card-001', institutionRef: 'institution-001',
    },
    reserve: true,
    reserveTtlSeconds: 120,
    action: 'transfer.fast',
    argumentsDigest: DIGEST,
  });
  assert.equal(result.mandateReservation.reservationId, RESERVATION_ID);
  const body = bodyOf(calls[0]);
  assert.equal(body.reserve, true);
  assert.equal(body.reserveTtlSeconds, 120);
  assert.equal(body.action, 'transfer.fast');
  assert.equal(body.argumentsDigest, DIGEST);
  assert.equal(body.consume, undefined);
  assert.deepEqual(body.context, {
    toolName: 'create_transfer', recipientRef: 'TR000000000000000000000001', accountRef: 'account-001', lookbackDays: 0,
    instrumentRef: 'card-001', institutionRef: 'institution-001',
  });
});

test('agents.verify: mandateId without amount is accepted when action is given', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: VERIFICATION }));
  await identity.agents.verify({ surface: 'api', idempotencyKey: 'agk_test-0102', mandateId: MANDATE_ID, action: 'account.balance_read' });
  await identity.agents.verify({ surface: 'api', idempotencyKey: 'agk_test-0103', mandateId: MANDATE_ID, action: 'custom:loyalty.redeem' });
  assert.equal(bodyOf(calls[0]).amount, undefined);
  assert.equal(bodyOf(calls[1]).action, 'custom:loyalty.redeem');
});

test('agents.verify refuses bad reserve, action, digest and scope context before sending', async () => {
  const { identity, calls } = makeClient();
  const base = { surface: 'mcp', idempotencyKey: 'agk_test-0104' };
  await assert.rejects(identity.agents.verify({ ...base, reserve: true, consume: true }), /reserve and consume cannot both be true/);
  await assert.rejects(identity.agents.verify({ ...base, reserveTtlSeconds: 60 }), /reserveTtlSeconds is only accepted with reserve/);
  await assert.rejects(identity.agents.verify({ ...base, reserve: false, reserveTtlSeconds: 60 }), /only accepted with reserve/);
  await assert.rejects(identity.agents.verify({ ...base, reserve: true, reserveTtlSeconds: 9 }), /reserveTtlSeconds must be an integer from 10 to 900/);
  await assert.rejects(identity.agents.verify({ ...base, reserve: true, reserveTtlSeconds: 901 }), /from 10 to 900/);
  await assert.rejects(identity.agents.verify({ ...base, reserve: true, reserveTtlSeconds: 30.5 }), /from 10 to 900/);
  await assert.rejects(identity.agents.verify({ ...base, reserve: 'yes' }), /reserve must be a boolean/);
  await assert.rejects(identity.agents.verify({ ...base, action: 'Transfer.Fast' }), /action has an invalid format/);
  await assert.rejects(identity.agents.verify({ ...base, action: 'transfer' }), /action has an invalid format/);
  await assert.rejects(identity.agents.verify({ ...base, action: 'custom:' }), /action has an invalid format/);
  await assert.rejects(identity.agents.verify({ ...base, argumentsDigest: `sha256:${'0A'.repeat(32)}` }), /argumentsDigest has an invalid format/);
  await assert.rejects(identity.agents.verify({ ...base, argumentsDigest: 'sha256:abc' }), /argumentsDigest has an invalid format/);
  await assert.rejects(identity.agents.verify({ ...base, mandateId: MANDATE_ID }), /amount is required with mandateId unless action is given/);
  await assert.rejects(identity.agents.verify({ ...base, action: 'transfer.fast', amount: '100' }), /amount and currency go together/);
  await assert.rejects(identity.agents.verify({ ...base, context: { lookbackDays: 3661 } }), /context.lookbackDays must be an integer from 0 to 3660/);
  await assert.rejects(identity.agents.verify({ ...base, context: { lookbackDays: -1 } }), /context.lookbackDays/);
  await assert.rejects(identity.agents.verify({ ...base, context: { accountRef: ' account-001' } }), /context.accountRef has an invalid format/);
  await assert.rejects(identity.agents.verify({ ...base, context: { instrumentRef: 'x'.repeat(257) } }), /context.instrumentRef is longer than 256/);
  await assert.rejects(identity.agents.verify({ ...base, context: { institutionRef: 42 } }), /context.institutionRef must be a string/);
  await assert.rejects(identity.agents.verify({ ...base, context: { merchantRef: 'x' } }), /context does not accept merchantRef/);
  assert.equal(calls.length, 0);
});

test('agents.commitReservation and releaseReservation post to the reservation routes', async () => {
  const step = {
    mandateId: MANDATE_ID, reservationId: RESERVATION_ID, outcome: 'committed', applied: true, replayed: false,
    reservationStatus: 'committed', status: 'active', consumedTotal: '12500', consumedCount: 1, availableTotal: '187500',
  };
  const { identity, calls } = makeClient((call) => jsonResponse(200, {
    success: true,
    code: call.url.endsWith('/commit') ? 'identity.agent_mandate.reservation_committed' : 'identity.agent_mandate.release_rejected',
    data: call.url.endsWith('/commit') ? step : { ...step, outcome: 'reservation_committed', applied: false },
  }));
  const committed = await identity.agents.commitReservation(RESERVATION_ID, { amount: '12500', argumentsDigest: DIGEST, idempotencyKey: 'commit-test-0001' });
  assert.equal(committed.applied, true);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/reservations/${RESERVATION_ID}/commit`);
  assert.deepEqual(bodyOf(calls[0]), { amount: '12500', argumentsDigest: DIGEST, idempotencyKey: 'commit-test-0001' });
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);

  const released = await identity.agents.releaseReservation(RESERVATION_ID, { idempotencyKey: 'release-test-0001' });
  assert.equal(released.applied, false);
  assert.equal(released.outcome, 'reservation_committed');
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/agents/reservations/${RESERVATION_ID}/release`);
  assert.deepEqual(bodyOf(calls[1]), { idempotencyKey: 'release-test-0001' });

  await identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0002' });
  assert.deepEqual(bodyOf(calls[2]), { idempotencyKey: 'commit-test-0002' });
  assert.equal(IDENTITY_ROUTES.commitAgentReservation.path, '/api/v1/identity/agents/reservations/:reservationId/commit');
  assert.equal(IDENTITY_ROUTES.releaseAgentReservation.path, '/api/v1/identity/agents/reservations/:reservationId/release');
});

test('agents.commitReservation / releaseReservation refuse bad input before sending', async () => {
  const { identity, calls } = makeClient();
  await assert.rejects(identity.agents.commitReservation('not-a-uuid', { idempotencyKey: 'commit-test-0003' }), /reservationId must be a UUID/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, {}), /idempotencyKey is required/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID), /must be an object/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0004', amount: 12500 }), /canonical string/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0005', amount: '0' }), /canonical string/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0006', argumentsDigest: 'md5:00' }), /argumentsDigest has an invalid format/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0007', merchantId: 'm_1' }), /does not accept merchantId/);
  await assert.rejects(identity.agents.releaseReservation(RESERVATION_ID, { idempotencyKey: 'short' }), /idempotencyKey has an invalid format/);
  await assert.rejects(identity.agents.releaseReservation(RESERVATION_ID, { idempotencyKey: 'release-test-0002', amount: '1' }), /does not accept amount/);
  await assert.rejects(identity.agents.releaseReservation(42, { idempotencyKey: 'release-test-0003' }), /reservationId must be a UUID/);
  assert.equal(calls.length, 0);
});

test('a reservation that is not found throws ApiError 404', async () => {
  const { identity } = makeClient(() => jsonResponse(404, {
    success: false, code: 'identity.agent_mandate.reservation_not_found', message: 'Agent mandate reservation not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0008' }),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.RESERVATION_NOT_FOUND);
  const legacy = makeClient(() => jsonResponse(200, {
    success: false, code: 'identity.agent_mandate.reservation_not_found', message: 'Agent mandate reservation not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(legacy.identity.agents.releaseReservation(RESERVATION_ID, { idempotencyKey: 'release-test-0004' }),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === 'identity.agent_mandate.reservation_not_found');
});

const SCOPED_MANDATE_REQUEST = Object.freeze({
  subject: { type: 'account', id: 'customer-001' },
  agent: { issuerId: 'agent.example' },
  limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
  validUntil: '2027-01-08T00:00:00Z',
});

test('agentMandates.create sends actions, tools, audience, velocity and confirmationAbove', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { ...MANDATE, actionCatalogVersion: 1 } }));
  const actions = [
    {
      code: 'transfer.fast',
      limits: {
        perTransactionMax: '25000', totalMax: '100000', maxCount: 20,
        allowList: { recipientRefs: ['TR000000000000000000000001'], institutionRefs: ['institution-001'] },
      },
      requiresConfirmation: true,
    },
    { code: 'account.transactions_read', limits: { dataScope: { accountRefs: ['account-001'], lookbackDays: 90 } } },
    { code: 'custom:loyalty.redeem', attributes: { nature: 'commitment', limitForms: ['count'], risk: 'low', reversible: true } },
  ];
  await identity.agentMandates.create({
    ...SCOPED_MANDATE_REQUEST,
    actions,
    tools: ['create_transfer', 'read_transactions'],
    audience: 'mcp.example.com',
    velocity: [{ windowSeconds: 86400, maxAmount: '100000', maxCount: 10 }, { windowSeconds: 60, maxCount: 2 }],
    confirmationAbove: '0',
  });
  const body = bodyOf(calls[0]);
  assert.deepEqual(body.actions, actions);
  assert.deepEqual(body.tools, ['create_transfer', 'read_transactions']);
  assert.equal(body.audience, 'mcp.example.com');
  assert.deepEqual(body.velocity, [{ windowSeconds: 86400, maxAmount: '100000', maxCount: 10 }, { windowSeconds: 60, maxCount: 2 }]);
  assert.equal(body.confirmationAbove, '0');
  assert.equal(typeof body.velocity[0].maxAmount, 'string');
});

test('agentMandates.create refuses bad actions, tools, audience, velocity and confirmationAbove before sending', async () => {
  const { identity, calls } = makeClient();
  const create = (extra) => identity.agentMandates.create({ ...SCOPED_MANDATE_REQUEST, ...extra });
  await assert.rejects(create({ actions: [] }), /actions must be a list of 1 to 50 entries/);
  await assert.rejects(create({ actions: Array.from({ length: 51 }, (_, index) => ({ code: `custom:a${index}` })) }), /actions must be a list of 1 to 50/);
  await assert.rejects(create({ actions: [{}] }), /actions\[0\].code is required/);
  await assert.rejects(create({ actions: [{ code: 'Transfer.fast' }] }), /actions\[0\].code has an invalid format/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast' }, { code: 'transfer.fast' }] }), /actions\[1\].code is listed twice/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast', scope: {} }] }), /actions\[0\] does not accept scope/);
  await assert.rejects(create({ actions: [{ code: 'custom:x', attributes: { nature: 'gift' } }] }), /actions\[0\].attributes.nature must be one of/);
  await assert.rejects(create({ actions: [{ code: 'custom:x', attributes: { limitForms: [] } }] }), /actions\[0\].attributes.limitForms must be a list of 1 to 4/);
  await assert.rejects(create({ actions: [{ code: 'custom:x', attributes: { limitForms: ['time'] } }] }), /limitForms\[0\] must be one of/);
  await assert.rejects(create({ actions: [{ code: 'custom:x', attributes: { risk: 'extreme' } }] }), /attributes.risk must be one of/);
  await assert.rejects(create({ actions: [{ code: 'custom:x', attributes: { reversible: 'no' } }] }), /attributes.reversible must be a boolean/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast', limits: { perTransactionMax: 100 } }] }), /canonical string/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast', limits: { perTransactionMax: '300', totalMax: '200' } }] }), /cannot exceed/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast', limits: { maxCount: 0 } }] }), /limits.maxCount must be an integer from 1 to 1000000/);
  await assert.rejects(create({ actions: [{ code: 'account.balance_read', limits: { dataScope: {} } }] }), /dataScope needs accountRefs or lookbackDays/);
  await assert.rejects(create({ actions: [{ code: 'account.balance_read', limits: { dataScope: { lookbackDays: 0 } } }] }), /lookbackDays must be an integer from 1 to 3660/);
  await assert.rejects(create({ actions: [{ code: 'account.balance_read', limits: { dataScope: { accountRefs: [] } } }] }), /accountRefs must be a list of 1 to 50/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast', limits: { allowList: {} } }] }), /allowList needs recipientRefs/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast', limits: { allowList: { recipientRefs: [' x'] } } }] }), /recipientRefs\[0\] has an invalid format/);
  await assert.rejects(create({ actions: [{ code: 'transfer.fast', requiresConfirmation: 1 }] }), /requiresConfirmation must be a boolean/);
  await assert.rejects(create({ tools: [] }), /tools must be a list of 1 to 50 entries/);
  await assert.rejects(create({ tools: ['bad tool'] }), /tools\[0\] has an invalid format/);
  await assert.rejects(create({ audience: 'a'.repeat(261) }), /audience is longer than 260/);
  await assert.rejects(create({ velocity: [] }), /velocity must be a list of 1 to 5 entries/);
  await assert.rejects(create({ velocity: Array.from({ length: 6 }, (_, index) => ({ windowSeconds: 60 + index, maxCount: 1 })) }), /velocity must be a list of 1 to 5/);
  await assert.rejects(create({ velocity: [{ windowSeconds: 59, maxCount: 1 }] }), /windowSeconds must be an integer from 60 to 2678400/);
  await assert.rejects(create({ velocity: [{ windowSeconds: 2678401, maxCount: 1 }] }), /from 60 to 2678400/);
  await assert.rejects(create({ velocity: [{ windowSeconds: 3600 }] }), /velocity\[0\] needs maxAmount or maxCount/);
  await assert.rejects(create({ velocity: [{ windowSeconds: 3600, maxCount: 1 }, { windowSeconds: 3600, maxCount: 2 }] }), /velocity\[1\].windowSeconds is listed twice/);
  await assert.rejects(create({ velocity: [{ windowSeconds: 3600, maxAmount: 100 }] }), /canonical string/);
  await assert.rejects(create({ confirmationAbove: 0 }), /confirmationAbove must be a canonical string/);
  await assert.rejects(create({ confirmationAbove: '-1' }), /confirmationAbove must be a canonical string/);
  await assert.rejects(create({ confirmationAbove: '01' }), /confirmationAbove must be a canonical string/);
  assert.equal(calls.length, 0);
});

test('action catalog constants: version 2, 14 families, 76 codes, value lists', () => {
  assert.equal(IDENTITY_AGENT_ACTION_CATALOG_VERSION, 2);
  assert.equal(IDENTITY_AGENT_ACTION_FAMILIES.length, 14);
  assert.equal(IDENTITY_AGENT_ACTIONS.length, 76);
  assert.equal(new Set(IDENTITY_AGENT_ACTIONS).size, 76);
  assert.equal(IDENTITY_AGENT_ACTION_FAMILIES[0], 'account');
  assert.equal(IDENTITY_AGENT_ACTION_FAMILIES[13], 'auth');
  assert.equal(IDENTITY_AGENT_ACTIONS[0], 'account.balance_read');
  assert.equal(IDENTITY_AGENT_ACTIONS[69], 'support.document_request');
  assert.deepEqual(IDENTITY_AGENT_ACTIONS.slice(70),
    ['auth.login', 'auth.token_refresh', 'auth.logout', 'auth.signup', 'auth.password_reset', 'auth.session_list']);
  for (const code of IDENTITY_AGENT_ACTIONS) assert.ok(IDENTITY_AGENT_ACTION_FAMILIES.includes(code.split('.')[0]), code);
  assert.deepEqual([...IDENTITY_AGENT_ACTION_NATURES], ['money_movement', 'commitment', 'setting_change', 'data_read', 'access']);
  assert.deepEqual([...IDENTITY_AGENT_ACTION_LIMIT_FORMS], ['amount', 'count', 'data_scope', 'allow_list']);
  assert.deepEqual([...IDENTITY_AGENT_ACTION_RISKS], ['low', 'medium', 'high']);
  assert.ok(Object.isFrozen(IDENTITY_AGENT_ACTIONS));
});

test('argumentsDigest refuses numbers that are not safe integers and unsupported types, naming no value', () => {
  assert.match(argumentsDigest({ amount: '12.50' }), /^sha256:[0-9a-f]{64}$/);
  assert.equal(argumentsDigest({ b: 1, a: 'x' }), argumentsDigest({ a: 'x', b: 1 }));
  for (const bad of [{ amount: 12.5 }, { n: 2 ** 53 }, { n: -(2 ** 53) }, { n: NaN }, { n: Infinity }, [1.5],
    { n: 1n }, { n: undefined }, [undefined], { d: new Date(0) }, { m: new Map() }, { f: () => 1 }, { s: Symbol('s') }, { t: '\uD800' }]) {
    assert.throws(() => argumentsDigest(bad), (error) => error instanceof ConfigurationError
      && /pass amounts and decimals as strings/.test(error.message) && !/12\.5|9007199254740992/.test(error.message));
  }
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => argumentsDigest(cyclic), ConfigurationError);
});
