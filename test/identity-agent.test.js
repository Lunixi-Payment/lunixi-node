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
    agent: { issuerId: 'agent.example', actorId: 'assistant-01' },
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
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);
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

test('a mandate that is not found (HTTP 200, success: false) throws ApiError', async () => {
  const { identity } = makeClient(() => jsonResponse(200, {
    success: false, code: 'identity.agent_mandate.not_found', message: 'Agent mandate not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(identity.agentMandates.get(MANDATE_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.MANDATE_NOT_FOUND);
  await assert.rejects(identity.agentMandates.revoke(MANDATE_ID), (error) => error.code === 'identity.agent_mandate.not_found');
});
