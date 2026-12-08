'use strict';

/*
 * Integrity requirement (P16) and transaction binding, confirmation statement and receipt (P17).
 * Contract source: api-gateway `create-agent-mandate.dto.ts` (`integrity`, `actions[].requireBodyBound`),
 * `agent-mandate-reservation.dto.ts` (commit binding fields, challenge body `recipientDisplay`),
 * `identity-agent.controller.ts` (receipt route); identity-service `agent-confirmation.policy.ts`
 * (`buildConfirmationContext`, `confirmationContextDigest`, `deriveConfirmationChallenge`,
 * `parseRecipientDisplay`), `agent-mandate.interface.ts`, `agent-policy.interface.ts`.
 * Shared vectors: contracts/vectors/identity-confirmation-challenge.json at the repository root
 * (skipped when the package checkout has no contracts/ folder).
 * Every id, key, digest and reference here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  LunixiClient,
  IDENTITY_ROUTES,
  IdentityAgentErrorCode,
  ApiError,
  ConfigurationError,
  canonicalArgumentsJson,
  confirmationContextDigest,
  deriveConfirmationChallenge,
  verifyConfirmationChallenge,
  IDENTITY_AGENT_MANDATE_CREATE_FIELDS,
  IDENTITY_AGENT_MANDATE_ACTION_FIELDS,
  IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS,
  IDENTITY_AGENT_MANDATE_REASON_CODES,
  IDENTITY_AGENT_RESERVATION_OUTCOMES,
  IDENTITY_AGENT_RECOMMENDATION_REASON_CODES,
  IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS,
  IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_CONTEXT_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_STATEMENT_FIELDS,
  IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH,
  IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS,
} = require('../src');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';
const RESERVATION_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const CHALLENGE_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DIGEST = `sha256:${'a'.repeat(64)}`;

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

function mandateRequest(extra = {}) {
  return {
    subject: { type: 'account', id: 'customer-001' },
    agent: { issuerId: 'agent.example.com' },
    limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
    validUntil: '2027-01-08T00:00:00Z',
    ...extra,
  };
}

// ── Value lists ─────────────────────────────────────────────────────────────

test('value lists: new members appended in server order', () => {
  // Agent controls (emergency stop, issuer state, delegation) appended after these.
  assert.equal(IDENTITY_AGENT_MANDATE_REASON_CODES.at(-5), 'body_not_bound');
  assert.equal(IDENTITY_AGENT_MANDATE_REASON_CODES.at(-6), 'confirmation_required');
  assert.deepEqual(IDENTITY_AGENT_RESERVATION_OUTCOMES.slice(-8, -3),
    ['confirmed', 'currency_mismatch', 'action_mismatch', 'recipient_mismatch', 'agent_key_mismatch']);
  assert.equal(IDENTITY_AGENT_RECOMMENDATION_REASON_CODES.at(-2), 'body_not_bound');
  assert.deepEqual([...IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS],
    ['amount', 'argumentsDigest', 'idempotencyKey', 'confirmation', 'currency', 'action', 'recipientRef', 'agentKeyId']);
  assert.deepEqual([...IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS], ['requireBodyBound']);
  assert.equal(IDENTITY_AGENT_MANDATE_ACTION_FIELDS.at(-1), 'requireBodyBound');
  assert.ok(IDENTITY_AGENT_MANDATE_CREATE_FIELDS.includes('integrity'));
  assert.deepEqual([...IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS], ['recipientDisplay']);
  assert.deepEqual([...IDENTITY_AGENT_CONFIRMATION_STATEMENT_FIELDS], ['action', 'amount', 'currency', 'recipient', 'agentPublisher']);
  assert.equal(IDENTITY_AGENT_CONFIRMATION_CONTEXT_FIELDS.length, 12);
  assert.equal(IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH, 128);
  assert.equal(IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS, 6);
  assert.equal(IdentityAgentErrorCode.RECEIPT_NOT_FOUND, 'identity.agent_mandate.receipt_not_found');
  assert.equal(IDENTITY_ROUTES.getAgentReservationReceipt.method, 'GET');
  assert.equal(IDENTITY_ROUTES.getAgentReservationReceipt.path, '/api/v1/identity/agents/reservations/:reservationId/receipt');
  assert.ok(IDENTITY_ROUTES.createAgentMandate.optional.includes('integrity'));
  assert.ok(IDENTITY_ROUTES.createAgentMandateConfirmationChallenge.optional.includes('integrity'));
});

// ── Mandate integrity ───────────────────────────────────────────────────────

test('agentMandates.create sends integrity and actions[].requireBodyBound', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { id: MANDATE_ID, integrity: { requireBodyBound: true } } }));
  const mandate = await identity.agentMandates.create(mandateRequest({
    integrity: { requireBodyBound: true },
    actions: [{ code: 'transfer.fast', requireBodyBound: false }, { code: 'account.balance_read' }],
  }));
  assert.deepEqual(mandate.integrity, { requireBodyBound: true });
  const body = bodyOf(calls[0]);
  assert.deepEqual(body.integrity, { requireBodyBound: true });
  assert.deepEqual(body.actions, [{ code: 'transfer.fast', requireBodyBound: false }, { code: 'account.balance_read' }]);
});

test('agentMandates.create without integrity sends no integrity member', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { id: MANDATE_ID } }));
  await identity.agentMandates.create(mandateRequest());
  assert.equal(Object.prototype.hasOwnProperty.call(bodyOf(calls[0]), 'integrity'), false);
});

test('agentMandates.create refuses a malformed integrity before sending', async () => {
  const { identity, calls } = makeClient();
  await assert.rejects(identity.agentMandates.create(mandateRequest({ integrity: {} })), /integrity\.requireBodyBound must be a boolean/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ integrity: { requireBodyBound: 'yes' } })), ConfigurationError);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ integrity: { requireBodyBound: true, strict: true } })),
    /integrity does not accept strict/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ integrity: true })), /integrity must be an object/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ actions: [{ code: 'transfer.fast', requireBodyBound: 1 }] })),
    /actions\[0\]\.requireBodyBound must be a boolean/);
  assert.equal(calls.length, 0);
});

test('agentMandates.createConfirmationChallenge carries integrity (the challenge is bound to the same body)', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { challengeId: CHALLENGE_ID } }));
  await identity.agentMandates.createConfirmationChallenge(mandateRequest({ integrity: { requireBodyBound: false } }));
  assert.deepEqual(bodyOf(calls[0]).integrity, { requireBodyBound: false });
});

// ── Commit binding fields ───────────────────────────────────────────────────

test('agents.commitReservation sends the binding fields only when given', async () => {
  const step = { reservationId: RESERVATION_ID, outcome: 'recipient_mismatch', applied: false, reservationStatus: 'reserved', userConfirmed: true };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: step }));
  assert.deepEqual(await identity.agents.commitReservation(RESERVATION_ID, {
    idempotencyKey: 'commit-test-0201', amount: '12500', argumentsDigest: DIGEST,
    currency: 'TRY', action: 'transfer.fast', recipientRef: 'beneficiary-42', agentKeyId: 'agent-key-2026-01',
  }), step);
  assert.deepEqual(bodyOf(calls[0]), {
    amount: '12500', argumentsDigest: DIGEST, idempotencyKey: 'commit-test-0201',
    currency: 'TRY', action: 'transfer.fast', recipientRef: 'beneficiary-42', agentKeyId: 'agent-key-2026-01',
  });
  await identity.agents.commitReservation(RESERVATION_ID, { idempotencyKey: 'commit-test-0202' });
  assert.deepEqual(bodyOf(calls[1]), { idempotencyKey: 'commit-test-0202' });
});

test('agents.commitReservation refuses malformed binding fields without echoing them', async () => {
  const { identity, calls } = makeClient();
  const base = { idempotencyKey: 'commit-test-0203' };
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { ...base, currency: 'try' }), /currency has an invalid format/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { ...base, action: 'Transfer' }), /action has an invalid format/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { ...base, recipientRef: ' TR001 ' }),
    (error) => error instanceof ConfigurationError && !error.message.includes('TR001'));
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { ...base, agentKeyId: 'key with space' }), /agentKeyId has an invalid format/);
  await assert.rejects(identity.agents.commitReservation(RESERVATION_ID, { ...base, agentKeyId: 'k'.repeat(129) }), /agentKeyId has an invalid format/);
  assert.equal(calls.length, 0);
});

// ── Challenge with recipientDisplay and statement ───────────────────────────

test('agents.createReservationConfirmationChallenge: no options sends no body; recipientDisplay is sent as given', async () => {
  const answer = { challengeId: CHALLENGE_ID, statement: { action: 'transfer.fast', amount: '12500', currency: 'TRY', recipient: 'TR** **** **26', agentPublisher: 'agent.example.com' } };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: answer }));
  await identity.agents.createReservationConfirmationChallenge(RESERVATION_ID);
  assert.equal(bodyOf(calls[0]), null);
  await identity.agents.createReservationConfirmationChallenge(RESERVATION_ID, {});
  assert.equal(bodyOf(calls[1]), null);
  const got = await identity.agents.createReservationConfirmationChallenge(RESERVATION_ID, { recipientDisplay: 'TR** **** **26' });
  assert.deepEqual(bodyOf(calls[2]), { recipientDisplay: 'TR** **** **26' });
  assert.deepEqual(got.statement, answer.statement);
});

test('recipientDisplay: the server rules (1-128 characters, no control characters, at most 6 digits), never echoed', async () => {
  const { identity, calls } = makeClient();
  const refuse = (value, pattern) => assert.rejects(
    identity.agents.createReservationConfirmationChallenge(RESERVATION_ID, { recipientDisplay: value }),
    (error) => error instanceof ConfigurationError && pattern.test(error.message) && (typeof value !== 'string' || value.trim() === '' || !error.message.includes(value)),
  );
  await refuse('TR12 3456 7890 1234 5678 9012 34', /must be masked: at most 6 digits/);
  await refuse('٠١٢٣٤٥٦', /must be masked/); // Arabic-Indic digits count as digits too
  await refuse('   ', /1 to 128 characters/);
  await refuse('x'.repeat(129), /1 to 128 characters/);
  await refuse('A*** Y\u0007***', /invalid format/);
  await refuse(42, /must be a string/);
  await assert.rejects(identity.agents.createReservationConfirmationChallenge(RESERVATION_ID, { recipient: 'x' }), /does not accept recipient/);
  assert.equal(calls.length, 0);
  await identity.agents.createReservationConfirmationChallenge(RESERVATION_ID, { recipientDisplay: 'Card **** 123456' });
  assert.equal(calls.length, 1);
});

// ── Receipt ─────────────────────────────────────────────────────────────────

test('agents.getReservationReceipt: GET the receipt route; 404 codes come back as ApiError', async () => {
  const receipt = {
    reservationId: RESERVATION_ID, mandateId: MANDATE_ID, receipt: null, receiptDigest: 'b'.repeat(64), signingAlg: 'ES256',
    verifiable: false, createdAt: '2026-12-11T10:01:00.000Z', subjectErasedAt: '2026-12-12T00:00:00.000Z',
  };
  const answers = [
    jsonResponse(200, { success: true, data: receipt }),
    jsonResponse(404, { success: false, code: 'identity.agent_mandate.receipt_not_found', message: 'Receipt not found' }),
  ];
  const { identity, calls } = makeClient(() => answers.shift());
  assert.deepEqual(await identity.agents.getReservationReceipt(RESERVATION_ID), receipt);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/reservations/${RESERVATION_ID}/receipt`);
  await assert.rejects(identity.agents.getReservationReceipt(RESERVATION_ID),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.RECEIPT_NOT_FOUND);
  await assert.rejects(identity.agents.getReservationReceipt('res-1'), /reservationId must be a UUID/);
});

// ── verifyConfirmationChallenge and the shared vectors ──────────────────────

const VECTORS = path.join(__dirname, '..', '..', 'contracts', 'vectors', 'identity-confirmation-challenge.json');
const present = fs.existsSync(VECTORS);
const suite = present ? JSON.parse(fs.readFileSync(VECTORS, 'utf8')) : { vectors: [], rejected: [] };

test('the confirmation challenge vector file was read', { skip: !present && 'contracts/ is not in this checkout' }, () => {
  assert.ok(suite.vectors.length >= 3);
  assert.ok(suite.rejected.length >= 3);
});

for (const vector of suite.vectors) {
  test(`confirmation challenge vector: ${vector.name}`, () => {
    assert.equal(canonicalArgumentsJson(vector.context), vector.canonical);
    assert.equal(confirmationContextDigest(vector.context), vector.contextDigest);
    assert.equal(deriveConfirmationChallenge(vector.serverNonce, vector.contextDigest), vector.challenge);
    assert.equal(verifyConfirmationChallenge(vector), true);
    const { contextDigest: _digest, ...withoutDigest } = vector;
    assert.equal(verifyConfirmationChallenge(withoutDigest), true);
  });
}

for (const rejected of suite.rejected) {
  test(`confirmation challenge refused: ${rejected.name}`, () => {
    assert.equal(verifyConfirmationChallenge(rejected), false);
  });
}

test('verifyConfirmationChallenge: a random (mandate) challenge or a malformed answer is false; a non-object throws', () => {
  assert.equal(verifyConfirmationChallenge({ challengeId: CHALLENGE_ID, challenge: 'Y2hhbGxlbmdl', purpose: 'mandate_create' }), false);
  assert.equal(verifyConfirmationChallenge({ serverNonce: '!', context: {}, challenge: 'x' }), false);
  assert.throws(() => verifyConfirmationChallenge(null), ConfigurationError);
  assert.throws(() => deriveConfirmationChallenge('short', 'a'.repeat(64)), /serverNonce must be the base64url of 32 bytes/);
  assert.throws(() => deriveConfirmationChallenge('A'.repeat(43), 'A'.repeat(64)), /contextDigest must be 64 lowercase hex/);
  assert.throws(() => confirmationContextDigest([]), ConfigurationError);
});
