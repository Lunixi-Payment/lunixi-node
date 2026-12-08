'use strict';

/*
 * Contract source: api-gateway `identity-agent-confirmation-key.controller.ts`,
 * `identity-agent.controller.ts`, `identity-agent-mandate.controller.ts` and the DTOs
 * `agent-confirmation.dto.ts`, `agent-confirmation-assertion.dto.ts`,
 * `agent-mandate-reservation.dto.ts`, `create-agent-mandate.dto.ts`, `verify-agent.dto.ts`,
 * `query-agent-verification.dto.ts`; identity-service `agent-confirmation.interface.ts`,
 * `agent-policy.interface.ts`, `utils/content-digest.ts`.
 * Every key, id, header and reference here is made up; key pairs are generated here.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  LunixiClient,
  IdentityAgentConfirmationKeysClient,
  IDENTITY_ROUTES,
  IdentityAgentErrorCode,
  ApiError,
  ConfigurationError,
  contentDigest,
  IDENTITY_AGENT_RECOMMENDATION_DECISIONS,
  IDENTITY_AGENT_POLICY_PRESETS,
  IDENTITY_AGENT_RECOMMENDATION_REASON_CODES,
  IDENTITY_AGENT_CONFIRMATION_REASON_CODES,
  IDENTITY_AGENT_CONFIRMATION_ALGORITHMS,
  IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES,
  IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS,
  IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES,
  IDENTITY_AGENT_RESERVATION_OUTCOMES,
  IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS,
  IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS,
  IDENTITY_AGENT_MANDATE_CREATE_FIELDS,
  IDENTITY_AGENT_MANDATE_REASON_CODES,
} = require('../src');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';
const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const RESERVATION_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const KEY_ID = '5f0c2d1e-8a7b-4c3d-9e2f-1a0b9c8d7e6f';
const CHALLENGE_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const VERIFICATION_ID = 'agv_0123456789abcdef0123456789abcdef';
const SUBJECT = Object.freeze({ type: 'account', id: 'customer-001' });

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
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

function es256PublicJwk() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { kty, crv, x, y } = publicKey.export({ format: 'jwk' });
  return { kty, crv, x, y };
}

function assertion(extra = {}) {
  return {
    type: 'webauthn',
    challengeId: CHALLENGE_ID,
    credentialId: b64url(crypto.randomBytes(32)),
    clientDataJSON: b64url(JSON.stringify({ type: 'webauthn.get', challenge: 'test', origin: 'https://shop.example.com' })),
    authenticatorData: b64url(crypto.randomBytes(37)),
    signature: b64url(crypto.randomBytes(70)),
    ...extra,
  };
}

const MANDATE_REQUEST = Object.freeze({
  subject: SUBJECT,
  agent: { issuerId: 'agent.example' },
  limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
  validUntil: '2027-01-08T00:00:00Z',
  confirmationAbove: '0',
});

// ── Routes and values ───────────────────────────────────────────────────────

test('routes of the confirmation keys, challenges, reservation list, verification records and policy', () => {
  const { identity } = makeClient();
  assert.ok(identity.agentConfirmationKeys instanceof IdentityAgentConfirmationKeysClient);
  const expected = {
    registerAgentConfirmationKey: ['POST', '/api/v1/identity/agent-confirmation-keys'],
    listAgentConfirmationKeys: ['POST', '/api/v1/identity/agent-confirmation-keys/query'],
    revokeAgentConfirmationKey: ['POST', '/api/v1/identity/agent-confirmation-keys/:keyId/revoke'],
    createAgentMandateConfirmationChallenge: ['POST', '/api/v1/identity/agent-mandates/confirmation-challenges'],
    listAgentMandateReservations: ['GET', '/api/v1/identity/agent-mandates/:mandateId/reservations'],
    createAgentReservationConfirmationChallenge: ['POST', '/api/v1/identity/agents/reservations/:reservationId/confirmation-challenge'],
    confirmAgentReservation: ['POST', '/api/v1/identity/agents/reservations/:reservationId/confirm'],
    listAgentVerifications: ['GET', '/api/v1/identity/agents/verifications'],
    getAgentVerification: ['GET', '/api/v1/identity/agents/verifications/:verificationId'],
    getAgentPolicy: ['GET', '/api/v1/identity/agents/policy'],
  };
  for (const [name, [method, path]] of Object.entries(expected)) {
    assert.equal(IDENTITY_ROUTES[name].method, method, name);
    assert.equal(IDENTITY_ROUTES[name].path, path, name);
  }
  assert.ok(IDENTITY_ROUTES.commitAgentReservation.optional.includes('confirmation'));
  assert.ok(IDENTITY_ROUTES.createAgentMandate.optional.includes('confirmation'));
  assert.ok(!IDENTITY_ROUTES.createAgentMandateConfirmationChallenge.optional.includes('confirmation'));
});

test('value lists: members and order of the server lists', () => {
  assert.deepEqual([...IDENTITY_AGENT_RECOMMENDATION_DECISIONS], ['allow', 'deny', 'require_confirmation']);
  assert.deepEqual([...IDENTITY_AGENT_POLICY_PRESETS], ['strict', 'balanced', 'observe']);
  assert.deepEqual([...IDENTITY_AGENT_RECOMMENDATION_REASON_CODES],
    ['agent_proof_failed', 'agent_proof_missing', 'mandate_not_provided', 'mandate_refused', 'confirmation_required',
      'session_not_active', 'session_binding_mismatch', 'body_not_bound', 'agent_operations_suspended']);
  assert.equal(IDENTITY_AGENT_CONFIRMATION_REASON_CODES.length, 17);
  assert.equal(IDENTITY_AGENT_CONFIRMATION_REASON_CODES[0], 'challenge_not_found');
  assert.equal(IDENTITY_AGENT_CONFIRMATION_REASON_CODES[16], 'sign_count_regressed');
  assert.deepEqual([...IDENTITY_AGENT_CONFIRMATION_ALGORITHMS], ['ES256', 'RS256', 'EdDSA']);
  assert.deepEqual([...IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES], ['active', 'revoked']);
  assert.deepEqual([...IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS], ['sha-256', 'sha-512']);
  assert.equal(IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES.length, 7);
  assert.deepEqual(IDENTITY_AGENT_RESERVATION_OUTCOMES.slice(-10, -7), ['confirmation_required', 'confirmation_invalid', 'confirmed']);
  assert.deepEqual([...IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS], ['confirmation', 'idempotencyKey']);
  assert.deepEqual(IDENTITY_ROUTES.confirmAgentReservation.required, ['confirmation', 'idempotencyKey']);
  assert.equal(IDENTITY_AGENT_MANDATE_REASON_CODES.at(-6), 'confirmation_required');
  assert.ok(IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS.includes('confirmation'));
  assert.equal(IDENTITY_AGENT_MANDATE_CREATE_FIELDS.at(-1), 'confirmation');
  assert.equal(IdentityAgentErrorCode.MANDATE_CONFIRMATION_INVALID, 'identity.agent_mandate.confirmation_invalid');
  assert.equal(IdentityAgentErrorCode.CONFIRMATION_KEY_NOT_FOUND, 'identity.agent_confirmation_key.not_found');
  assert.equal(IdentityAgentErrorCode.VERIFICATION_NOT_FOUND, 'identity.agent_verification.not_found');
  assert.equal(IdentityAgentErrorCode.VERIFY_POLICY_UNAVAILABLE, 'identity.agent_verify.policy_unavailable');
});

// ── contentDigest ───────────────────────────────────────────────────────────

test('contentDigest: fixed vectors, bytes as they are, anything else refused', () => {
  assert.equal(contentDigest(''), 'sha-256=:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=:');
  assert.equal(contentDigest(Buffer.alloc(0)), 'sha-256=:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=:');
  assert.equal(contentDigest('{"hello":"world"}'), 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:');
  assert.equal(contentDigest(new TextEncoder().encode('{"hello":"world"}')), 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:');
  assert.equal(contentDigest(new TextEncoder().encode('{"hello":"world"}').buffer), 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:');
  assert.match(contentDigest('{"hello":"world"}', 'sha-512'), /^sha-512=:[A-Za-z0-9+/]{86}==:$/);
  for (const bad of [null, undefined, 42, {}, ['a'], '\uD800']) {
    assert.throws(() => contentDigest(bad), ConfigurationError);
  }
  assert.throws(() => contentDigest('', 'md5'), /algorithm must be one of sha-256, sha-512/);
});

// ── agents.verify: body digest ──────────────────────────────────────────────

test('agents.verify forwards contentDigest and bodyDigest; the answer carries bodyBound and recommendation', async () => {
  const answer = {
    verificationId: VERIFICATION_ID, bodyBound: true, bodyDigestAlgorithm: 'sha-256',
    recommendation: { decision: 'allow', reasonCodes: [], policy: 'strict', policyVersion: 2 },
  };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: answer }));
  const body = '{"hello":"world"}';
  const result = await identity.agents.verify({
    agentProof: {
      httpSignature: {
        signature: 'sig1=:dGVzdA==:', signatureInput: 'sig1=("@method" "content-digest")', method: 'POST', authority: 'shop.example.com',
        path: '/mcp', contentDigest: 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:', bodyDigest: contentDigest(body),
      },
    },
    surface: 'mcp',
    idempotencyKey: 'verify-test-0101',
  });
  assert.deepEqual(result, answer);
  const sent = bodyOf(calls[0]).agentProof.httpSignature;
  assert.equal(sent.contentDigest, 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:');
  assert.equal(sent.bodyDigest, 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:');
});

test('agents.verify refuses a malformed bodyDigest and an oversized contentDigest, naming the field', async () => {
  const { identity, calls } = makeClient();
  const base = { method: 'POST', authority: 'shop.example.com', path: '/mcp' };
  const send = (signature) => identity.agents.verify({ agentProof: { httpSignature: { ...base, ...signature } }, surface: 'api', idempotencyKey: 'verify-test-0102' });
  for (const bad of ['md5=:AAAA:', 'sha-256=:AAAA', 'sha-256=:AA AA:', `sha-512=:${'A'.repeat(200)}:`, 'sha-256=:AAAA:, sha-512=:BBBB:']) {
    await assert.rejects(send({ bodyDigest: bad }), (error) => error instanceof ConfigurationError
      && /agentProof\.httpSignature\.bodyDigest/.test(error.message) && !error.message.includes(bad));
  }
  await assert.rejects(send({ contentDigest: 'x'.repeat(8193) }), /agentProof\.httpSignature\.contentDigest is longer than 8192/);
  await assert.rejects(send({ contentDigest: 42 }), /agentProof\.httpSignature\.contentDigest must be a string/);
  assert.equal(calls.length, 0);
});

// ── Confirmation keys ───────────────────────────────────────────────────────

test('agentConfirmationKeys.register, list and revoke', async () => {
  const key = { id: KEY_ID, status: 'active', subject: { type: 'account', hash: 'h1' }, credentialIdHash: 'h2', algorithm: 'ES256', rpId: 'shop.example.com' };
  const { identity, calls } = makeClient((call) => (call.url.endsWith('/query')
    ? jsonResponse(200, { success: true, data: [key], pageInfo: { hasMore: true, nextCursor: 'c1', totalCount: null } })
    : jsonResponse(200, { success: true, data: key })));
  const jwk = es256PublicJwk();
  const credentialId = b64url(crypto.randomBytes(32));
  assert.deepEqual(await identity.agentConfirmationKeys.register({
    subject: SUBJECT, credentialId, publicKey: { ...jwk, use: 'sig' }, algorithm: 'ES256', rpId: 'shop.example.com',
  }), key);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-confirmation-keys`);
  assert.deepEqual(bodyOf(calls[0]), {
    subject: SUBJECT, credentialId, publicKey: { ...jwk, use: 'sig' }, algorithm: 'ES256', rpId: 'shop.example.com',
  });

  const page = await identity.agentConfirmationKeys.list({ subject: SUBJECT, status: 'active', limit: 10 });
  assert.deepEqual(page.items, [key]);
  assert.equal(page.nextCursor, 'c1');
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/agent-confirmation-keys/query`);
  assert.deepEqual(bodyOf(calls[1]), { subject: SUBJECT, status: 'active', limit: 10 });
  assert.ok(!calls[1].url.includes('customer-001'), 'the customer id stays out of the URL');

  await identity.agentConfirmationKeys.revoke(KEY_ID);
  assert.equal(calls[2].method, 'POST');
  assert.equal(calls[2].url, `${BASE_URL}/api/v1/identity/agent-confirmation-keys/${KEY_ID}/revoke`);
  assert.equal(bodyOf(calls[2]), null);
});

test('agentConfirmationKeys refuse bad keys before sending, naming the field', async () => {
  const { identity, calls } = makeClient();
  const jwk = es256PublicJwk();
  const good = { subject: SUBJECT, credentialId: b64url(crypto.randomBytes(16)), publicKey: jwk, algorithm: 'ES256', rpId: 'shop.example.com' };
  const register = (changes) => identity.agentConfirmationKeys.register({ ...good, ...changes });
  await assert.rejects(register({ publicKey: { ...jwk, d: b64url(crypto.randomBytes(32)) } }), /publicKey does not accept d/);
  await assert.rejects(register({ algorithm: 'RS256' }), /publicKey does not match algorithm RS256/);
  await assert.rejects(register({ algorithm: 'PS256' }), /algorithm must be one of ES256, RS256, EdDSA/);
  await assert.rejects(register({ publicKey: { kty: 'EC', crv: 'P-256', x: jwk.x } }), /publicKey\.y is required for ES256/);
  await assert.rejects(register({ publicKey: { ...jwk, x: 'not base64url!' } }), /publicKey\.x has an invalid format/);
  await assert.rejects(register({ publicKey: { ...jwk, use: 'enc' } }), /publicKey\.use must be one of sig/);
  await assert.rejects(register({ credentialId: 'a'.repeat(1365) }), /credentialId is longer than 1364/);
  await assert.rejects(register({ credentialId: 'with+plus' }), /credentialId has an invalid format/);
  await assert.rejects(register({ rpId: 'a'.repeat(254) }), /rpId is longer than 253/);
  await assert.rejects(register({ rpId: undefined }), /rpId is required/);
  await assert.rejects(register({ subject: { type: 'email', id: 'x' } }), /subject\.type must be account/);
  await assert.rejects(register({ attestation: 'x' }), /does not accept attestation/);
  await assert.rejects(identity.agentConfirmationKeys.list({ subject: SUBJECT, status: 'expired' }), /status must be one of active, revoked/);
  await assert.rejects(identity.agentConfirmationKeys.list({ subject: SUBJECT, limit: 101 }), /limit must be an integer from 1 to 100/);
  await assert.rejects(identity.agentConfirmationKeys.list({ status: 'active' }), /subject must be an object/);
  await assert.rejects(identity.agentConfirmationKeys.revoke('key-1'), /keyId must be a UUID/);
  assert.equal(calls.length, 0);
});

test('a confirmation key that is not found throws ApiError 404 (HTTP 404 and an HTTP 200 success: false envelope)', async () => {
  const envelope = { success: false, code: 'identity.agent_confirmation_key.not_found', message: 'Confirmation key not found.', meta: { statusCode: 404 } };
  const notFound = makeClient(() => jsonResponse(404, envelope));
  await assert.rejects(notFound.identity.agentConfirmationKeys.revoke(KEY_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.CONFIRMATION_KEY_NOT_FOUND);
  const legacy = makeClient(() => jsonResponse(200, envelope));
  await assert.rejects(legacy.identity.agentConfirmationKeys.revoke(KEY_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.CONFIRMATION_KEY_NOT_FOUND);
  await assert.rejects(legacy.identity.agentConfirmationKeys.list({ subject: SUBJECT }), (error) => error.statusCode === 404);
});

// ── Challenges and confirmation ─────────────────────────────────────────────

test('agentMandates.createConfirmationChallenge sends the create body without confirmation; create sends the assertion', async () => {
  const challenge = { challengeId: CHALLENGE_ID, challenge: b64url(crypto.randomBytes(32)), purpose: 'mandate_create', expiresAt: '2026-12-08T10:05:00.000Z' };
  const { identity, calls } = makeClient((call) => jsonResponse(200, {
    success: true, data: call.url.endsWith('/confirmation-challenges') ? challenge : { id: MANDATE_ID, userConfirmation: { method: 'passkey', confirmed: true } },
  }));
  const confirmation = assertion();
  assert.deepEqual(await identity.agentMandates.createConfirmationChallenge({ ...MANDATE_REQUEST, confirmation }), challenge);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates/confirmation-challenges`);
  const challengeBody = bodyOf(calls[0]);
  assert.equal(challengeBody.confirmation, undefined);

  await identity.agentMandates.create({ ...MANDATE_REQUEST, confirmation });
  const createBody = bodyOf(calls[1]);
  assert.deepEqual(createBody.confirmation, confirmation);
  const { confirmation: _sent, ...rest } = createBody;
  assert.deepEqual(rest, challengeBody, 'the challenge is bound to the same body');
});

test('agents.createReservationConfirmationChallenge and commitReservation with confirmation', async () => {
  const challenge = { challengeId: CHALLENGE_ID, challenge: 'Y2hhbGxlbmdl', purpose: 'reservation_commit', expiresAt: '2026-12-08T10:05:00.000Z' };
  const step = { reservationId: RESERVATION_ID, outcome: 'committed', applied: true, userConfirmed: true, confirmationRequired: true };
  const { identity, calls } = makeClient((call) => jsonResponse(200, { success: true, data: call.url.endsWith('/confirmation-challenge') ? challenge : step }));
  assert.deepEqual(await identity.agents.createReservationConfirmationChallenge(RESERVATION_ID), challenge);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/reservations/${RESERVATION_ID}/confirmation-challenge`);
  assert.equal(bodyOf(calls[0]), null);
  const confirmation = assertion();
  assert.deepEqual(await identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0101', amount: '12500', confirmation }), step);
  assert.deepEqual(bodyOf(calls[1]).confirmation, confirmation);
  await assert.rejects(identity.agents.createReservationConfirmationChallenge('res-1'), /reservationId must be a UUID/);
});

test('agents.confirmReservation posts the assertion; the hold stays open (outcome confirmed, userConfirmed)', async () => {
  const confirmed = { reservationId: RESERVATION_ID, outcome: 'confirmed', applied: true, reservationStatus: 'reserved', userConfirmed: true };
  const invalid = { reservationId: RESERVATION_ID, outcome: 'confirmation_invalid', applied: false, reservationStatus: 'reserved', userConfirmed: false,
    confirmationReason: 'challenge_used' };
  const answers = [confirmed, invalid];
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: answers.shift() }));
  const confirmation = assertion();
  assert.deepEqual(await identity.agents.confirmReservation(RESERVATION_ID, { confirmation, idempotencyKey: 'confirm-test-0001' }), confirmed);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/reservations/${RESERVATION_ID}/confirm`);
  assert.deepEqual(bodyOf(calls[0]), { confirmation, idempotencyKey: 'confirm-test-0001' });
  const answer = await identity.agents.confirmReservation(RESERVATION_ID, { confirmation: assertion(), idempotencyKey: 'confirm-test-0002' });
  assert.equal(answer.outcome, 'confirmation_invalid');
  assert.equal(answer.confirmationReason, 'challenge_used');
});

test('agents.confirmReservation refuses a missing or malformed confirmation before sending', async () => {
  const { identity, calls } = makeClient();
  const confirm = (options) => identity.agents.confirmReservation(RESERVATION_ID, options);
  await assert.rejects(confirm({ idempotencyKey: 'confirm-test-0003' }), /confirmation is required/);
  await assert.rejects(confirm({ confirmation: assertion() }), /idempotencyKey is required/);
  await assert.rejects(confirm({ confirmation: assertion({ type: 'passkey' }), idempotencyKey: 'confirm-test-0004' }), /confirmation\.type must be webauthn/);
  await assert.rejects(confirm({ confirmation: assertion(), idempotencyKey: 'confirm-test-0005', amount: '1' }), /does not accept amount/);
  await assert.rejects(identity.agents.confirmReservation('res-1', { confirmation: assertion(), idempotencyKey: 'confirm-test-0006' }), /reservationId must be a UUID/);
  await assert.rejects(confirm(), /must be an object/);
  assert.equal(calls.length, 0);
});

test('agents.confirmReservation of a reservation that is not found throws ApiError 404 (HTTP 404 and an HTTP 200 success: false envelope)', async () => {
  const envelope = { success: false, code: 'identity.agent_mandate.reservation_not_found', message: 'Reservation not found.', meta: { statusCode: 404 } };
  for (const status of [404, 200]) {
    const { identity } = makeClient(() => jsonResponse(status, envelope));
    await assert.rejects(identity.agents.confirmReservation(RESERVATION_ID, { confirmation: assertion(), idempotencyKey: 'confirm-test-0007' }),
      (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.RESERVATION_NOT_FOUND);
  }
});

test('a commit answered confirmation_required / confirmation_invalid is an answer, not an error', async () => {
  const invalid = { reservationId: RESERVATION_ID, outcome: 'confirmation_invalid', applied: false, confirmationReason: 'signature_invalid', reservationStatus: 'reserved' };
  const { identity } = makeClient(() => jsonResponse(200, { success: true, data: invalid }));
  const answer = await identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0102', confirmation: assertion() });
  assert.equal(answer.outcome, 'confirmation_invalid');
  assert.equal(answer.confirmationReason, 'signature_invalid');
});

test('confirmation: shape and sizes are checked before sending, naming the field', async () => {
  const { identity, calls } = makeClient();
  const commit = (confirmation) => identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0103', confirmation });
  await assert.rejects(commit('yes'), /confirmation must be an object/);
  await assert.rejects(commit(assertion({ type: 'passkey' })), /confirmation\.type must be webauthn/);
  await assert.rejects(commit(assertion({ challengeId: 'challenge-1' })), /confirmation\.challengeId must be a UUID/);
  await assert.rejects(commit(assertion({ credentialId: 'a'.repeat(1365) })), /confirmation\.credentialId is longer than 1364/);
  await assert.rejects(commit(assertion({ clientDataJSON: 'a'.repeat(4097) })), /confirmation\.clientDataJSON is longer than 4096/);
  await assert.rejects(commit(assertion({ authenticatorData: 'a'.repeat(2049) })), /confirmation\.authenticatorData is longer than 2048/);
  await assert.rejects(commit(assertion({ signature: 'a'.repeat(1025) })), /confirmation\.signature is longer than 1024/);
  await assert.rejects(commit(assertion({ signature: 'abc=' })), /confirmation\.signature has an invalid format/);
  await assert.rejects(commit(assertion({ signature: undefined })), /confirmation\.signature is required/);
  await assert.rejects(commit({ ...assertion(), userHandle: 'x' }), /confirmation does not accept userHandle/);
  await assert.rejects(identity.agentMandates.create({ ...MANDATE_REQUEST, confirmation: assertion({ type: 'other' }) }), /confirmation\.type must be webauthn/);
  assert.equal(calls.length, 0);
});

test('agentMandates.create: a confirmation that is not accepted throws ApiError 400 confirmation_invalid', async () => {
  const { identity } = makeClient(() => jsonResponse(400, {
    success: false, code: 'identity.agent_mandate.confirmation_invalid', message: 'User confirmation could not be verified; request a new challenge.',
    details: { reason: 'challenge_expired' }, meta: { statusCode: 400 },
  }));
  await assert.rejects(identity.agentMandates.create({ ...MANDATE_REQUEST, confirmation: assertion() }),
    (error) => error instanceof ApiError && error.statusCode === 400 && error.code === IdentityAgentErrorCode.MANDATE_CONFIRMATION_INVALID);
});

test('a reservation challenge for a hold that is not found or not open throws ApiError (404 / 409)', async () => {
  const notFound = makeClient(() => jsonResponse(404, {
    success: false, code: 'identity.agent_mandate.reservation_not_found', message: 'Reservation not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(notFound.identity.agents.createReservationConfirmationChallenge(RESERVATION_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.RESERVATION_NOT_FOUND);
  const legacy = makeClient(() => jsonResponse(200, {
    success: false, code: 'identity.agent_mandate.reservation_not_found', message: 'Reservation not found.', meta: { statusCode: 404 },
  }));
  await assert.rejects(legacy.identity.agents.createReservationConfirmationChallenge(RESERVATION_ID), (error) => error.statusCode === 404);
  const closed = makeClient(() => jsonResponse(409, {
    success: false, code: 'identity.agent_mandate.reservation_not_open', message: 'Reservation is not open.', meta: { statusCode: 409 },
  }));
  await assert.rejects(closed.identity.agents.createReservationConfirmationChallenge(RESERVATION_ID),
    (error) => error.statusCode === 409 && error.code === IdentityAgentErrorCode.RESERVATION_NOT_OPEN);
});

// ── Reservations of a mandate ───────────────────────────────────────────────

test('agentMandates.listReservations: GET with filters; a keyset page', async () => {
  const item = { id: RESERVATION_ID, status: 'reserved', amount: '12500', currency: 'TRY', confirmationRequired: true, userConfirmed: false };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: [item], pageInfo: { hasMore: false, nextCursor: null, totalCount: null } }));
  const page = await identity.agentMandates.listReservations(MANDATE_ID, { status: 'reserved', limit: 20, cursor: 'c0' });
  assert.deepEqual(page.items, [item]);
  assert.equal(page.hasMore, false);
  assert.equal(calls[0].method, 'GET');
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, `/api/v1/identity/agent-mandates/${MANDATE_ID}/reservations`);
  assert.equal(url.searchParams.get('status'), 'reserved');
  assert.equal(url.searchParams.get('limit'), '20');
  assert.equal(url.searchParams.get('cursor'), 'c0');
  await assert.rejects(identity.agentMandates.listReservations(MANDATE_ID, { status: 'rejected' }), /status must be one of reserved, committed, released, expired/);
  await assert.rejects(identity.agentMandates.listReservations(MANDATE_ID, { limit: 0 }), /limit must be an integer from 1 to 100/);
  await assert.rejects(identity.agentMandates.listReservations('m-1'), /mandateId must be a UUID/);
  await assert.rejects(identity.agentMandates.listReservations(MANDATE_ID, { from: 'x' }), /does not accept from/);
  assert.equal(calls.length, 1);
});

test('agentMandates.listReservations of a mandate that is not found throws ApiError 404', async () => {
  const envelope = { success: false, code: 'identity.agent_mandate.not_found', message: 'Agent mandate not found.', meta: { statusCode: 404 } };
  await assert.rejects(makeClient(() => jsonResponse(404, envelope)).identity.agentMandates.listReservations(MANDATE_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.MANDATE_NOT_FOUND);
  await assert.rejects(makeClient(() => jsonResponse(200, envelope)).identity.agentMandates.listReservations(MANDATE_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.MANDATE_NOT_FOUND);
});

// ── Verification records and policy ─────────────────────────────────────────

test('agents.listVerifications and getVerification', async () => {
  const record = { verificationId: VERIFICATION_ID, classification: 'verified_agent', bodyBound: false, recommendation: null };
  const { identity, calls } = makeClient((call) => (call.url.includes(VERIFICATION_ID)
    ? jsonResponse(200, { success: true, data: record })
    : jsonResponse(200, { success: true, data: [record], pageInfo: { hasMore: true, nextCursor: 'n1', totalCount: null } })));
  const page = await identity.agents.listVerifications({
    limit: 50, classification: 'verified_agent', mandateId: MANDATE_ID, action: 'transfer.fast', recommendation: 'deny',
    createdFrom: new Date('2026-12-01T00:00:00Z'), createdTo: '2026-12-08T23:59:59Z',
  });
  assert.deepEqual(page.items, [record]);
  assert.equal(page.nextCursor, 'n1');
  assert.equal(calls[0].method, 'GET');
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/api/v1/identity/agents/verifications');
  assert.equal(url.searchParams.get('createdFrom'), '2026-12-01T00:00:00.000Z');
  assert.equal(url.searchParams.get('recommendation'), 'deny');
  assert.equal(url.searchParams.get('mandateId'), MANDATE_ID);

  assert.deepEqual(await identity.agents.getVerification(VERIFICATION_ID), record);
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/agents/verifications/${VERIFICATION_ID}`);
});

test('agents.listVerifications / getVerification refuse bad filters before sending', async () => {
  const { identity, calls } = makeClient();
  await assert.rejects(identity.agents.listVerifications({ classification: 'human' }), /classification must be one of/);
  await assert.rejects(identity.agents.listVerifications({ recommendation: 'review' }), /recommendation must be one of allow, deny, require_confirmation/);
  await assert.rejects(identity.agents.listVerifications({ mandateId: 'm-1' }), /mandateId must be a UUID/);
  await assert.rejects(identity.agents.listVerifications({ action: 'Transfer' }), /action has an invalid format/);
  await assert.rejects(identity.agents.listVerifications({ createdFrom: 'yesterday' }), /createdFrom must be an ISO 8601 timestamp/);
  await assert.rejects(identity.agents.listVerifications({ createdFrom: '2026-12-08T00:00:00Z', createdTo: '2026-12-01T00:00:00Z' }),
    /createdFrom cannot be after createdTo/);
  await assert.rejects(identity.agents.listVerifications({ limit: 101 }), /limit must be an integer from 1 to 100/);
  await assert.rejects(identity.agents.listVerifications({ subjectRef: 'customer-001' }), (error) => /does not accept subjectRef/.test(error.message)
    && !error.message.includes('customer-001'));
  await assert.rejects(identity.agents.getVerification('agv_XYZ'), /verificationId has an invalid format/);
  await assert.rejects(identity.agents.getVerification(MANDATE_ID), /verificationId has an invalid format/);
  assert.equal(calls.length, 0);
});

test('a verification record that is not found throws ApiError 404 (HTTP 404 and an HTTP 200 success: false envelope)', async () => {
  const envelope = { success: false, code: 'identity.agent_verification.not_found', message: 'Agent verification not found.', meta: { statusCode: 404 } };
  await assert.rejects(makeClient(() => jsonResponse(404, envelope)).identity.agents.getVerification(VERIFICATION_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.VERIFICATION_NOT_FOUND);
  await assert.rejects(makeClient(() => jsonResponse(200, envelope)).identity.agents.getVerification(VERIFICATION_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.VERIFICATION_NOT_FOUND);
});

test('agents.getPolicy: GET, no body; policy null when none was chosen', async () => {
  const view = { policy: null, history: [] };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: view }));
  assert.deepEqual(await identity.agents.getPolicy(), view);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/policy`);
  assert.equal(bodyOf(calls[0]), null);
});
