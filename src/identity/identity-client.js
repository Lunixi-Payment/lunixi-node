'use strict';

const { ConfigurationError, ApiError } = require('../errors');
const { sendRoute, plainObject, unwrap, toPage } = require('../route-request');
const { IDENTITY_ROUTES } = require('./identity-values');
const {
  toVerifyBody,
  toCommitReservationBody,
  toConfirmReservationBody,
  toReleaseReservationBody,
  toReservationId,
  toCreateMandateBody,
  toMandateChallengeBody,
  toMandateListQuery,
  toReservationListQuery,
  toRevokeBody,
  toMandateId,
  toConfirmationKeyRegisterBody,
  toConfirmationKeyQuery,
  toConfirmationKeyId,
  toVerificationListQuery,
  toVerificationId,
} = require('./agent-request');

const call = (api, name, options) => sendRoute(api, IDENTITY_ROUTES, name, options);

/**
 * Identity signals — `/api/v1/identity/*`, `client.identity`.
 *
 * Bearer-only. The browser fingerprint SDK produces a `traceId`; your server
 * reads the linked accounts of that trace and flags or blocks when the device
 * is shared ("one person, many accounts", `isIdentityDeviceShared()`).
 *
 * This is a signal surface: it carries risk flags, reason codes, similarity
 * probabilities and the identity snapshot, not an allow / review / block
 * verdict (that is the fraud decision). Calls return the envelope's `data`;
 * `listSessions` returns `{ items, nextCursor, hasMore, totalCount, raw }`.
 *
 * `agents` verifies an agent that called your API or MCP tool without a
 * browser; `agentMandates` records what a user allowed an agent to do;
 * `agentConfirmationKeys` holds the passkeys your users confirm with.
 */
class IdentityClient {
  constructor(api) {
    this.api = api;
    this.agents = new IdentityAgentsClient(api);
    this.agentMandates = new IdentityAgentMandatesClient(api);
    this.agentConfirmationKeys = new IdentityAgentConfirmationKeysClient(api);
  }

  /**
   * Synchronous analysis: `{ subjectType?, subjectId?, productContext?, integrationMode?,
   * customer?, device?, session?, source?, account?, metadata?, paymentId? }`.
   * Returns `{ traceId, analysisStatus, riskFlags, reasonCodes, identitySnapshot, … }`.
   */
  async analyzeSync(request) {
    return unwrap(await call(this.api, 'analyzeSync', { body: analyzeBody(request) }));
  }

  /** Queues the analysis and returns the `traceId` at once. */
  async analyze(request) {
    return unwrap(await call(this.api, 'analyze', { body: analyzeBody(request) }));
  }

  /** Other accounts seen on this device / fingerprint / IP (account keys hashed). */
  async accountLinks(traceId) {
    return unwrap(await call(this.api, 'accountLinks', { params: { traceId } }));
  }

  async getSession(traceId) {
    return unwrap(await call(this.api, 'getSession', { params: { traceId } }));
  }

  /** Recent sessions of the same device-identity cluster. */
  async relatedSessions(traceId, limit = null) {
    return unwrap(await call(this.api, 'relatedSessions', { params: { traceId }, query: limit === null || limit === undefined ? {} : { limit } }));
  }

  /** Session summary and recorded lifecycle events. */
  async timeline(traceId) {
    return unwrap(await call(this.api, 'timeline', { params: { traceId } }));
  }

  /** Source domains ranked by repeated risky activity; filters `days`, `limit`. */
  async topSources(filters = {}) {
    return unwrap(await call(this.api, 'topSources', { query: filters }));
  }

  /** Filters: `fingerprintId`, `deviceId`, `paymentId`, `limit`. */
  async listSessions(filters = {}) {
    return toPage(await call(this.api, 'listSessions', { query: filters }));
  }
}

/**
 * Agent verification without a browser — `POST /api/v1/identity/agents/verify`,
 * `client.identity.agents`. Call it from your server with your API key.
 *
 * The answer is evidence, not an allow / deny decision, and it never starts a
 * payment: your own rule decides. An agent that could not be verified is an
 * answer (`agent.classification: 'verification_failed'` or `'none'`), not an
 * error.
 */
class IdentityAgentsClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * Verifies the agent proof that reached your server and checks (optionally
   * debits) an agent mandate.
   *
   * `request`: `{ agentProof: { httpSignature?: { signature, signatureInput,
   * signatureAgent, method, authority, path, query?, contentDigest?,
   * bodyDigest? } }, surface: 'api' | 'mcp',
   * idempotencyKey, mandateId?, amount?, currency?, subjectRef?,
   * context?: { toolName?, productContext?, recipientRef?, accountRef?,
   * lookbackDays?, instrumentRef?, institutionRef? }, consume?, reserve?,
   * reserveTtlSeconds?, action?, argumentsDigest? }`.
   * Only an HTTP message signature is accepted as proof; `agentProof.botTrust`
   * is refused before sending. Send the same `idempotencyKey` for a retry of
   * the same request: the first answer comes back with `replayed: true` and the
   * mandate is not debited twice. The same key with a different request is
   * 409 `identity.agent_verify.idempotency_conflict`.
   *
   * `reserve: true` holds the amount (or count) instead of debiting it; the
   * answer then carries `mandateReservation` with `reservationId` and
   * `expiresAt`. Confirm the hold with `commitReservation` once your tool
   * succeeded, give it back with `releaseReservation` when it failed. A hold
   * that is neither is given back when it expires (`reserveTtlSeconds`,
   * 10-900, default 300). `action` names what the agent is about to do
   * (`transfer.fast`, `custom:<name>`); `argumentsDigest` (see
   * `argumentsDigest()`) binds the hold to the exact tool arguments.
   *
   * When the agent's signature covers the request body, forward the request's
   * `Content-Digest` header as `httpSignature.contentDigest` and the digest of
   * the body you received as `httpSignature.bodyDigest` (`contentDigest(body)`);
   * the raw body is never sent. `bodyBound: true` in the answer says the body
   * you received is the one the agent signed.
   *
   * Returns `{ verificationId, snapshotId, surface, agent, mandateConsumption,
   * mandateReservation?, action?, proof, bodyBound, bodyDigestAlgorithm?,
   * recommendation?, computedAt, expiresAt, replayed }`. `proof.token` (the
   * signed evidence) is present only when `proof.verifiable` is true.
   * `recommendation` (`{ decision: 'allow' | 'deny' | 'require_confirmation',
   * reasonCodes, policy, policyVersion, wouldDecide?, wouldDecideReasonCodes? }`)
   * is present only when you chose an agent policy in the panel: it is advice
   * about this agent call, not a payment or fraud decision, and Lunixi never
   * acts on it (a hold made by this call stays held until you commit or
   * release it). Your own rule still decides.
   */
  async verify(request) {
    return unwrapOrThrow(await call(this.api, 'verifyAgent', { body: toVerifyBody(request) }));
  }

  /**
   * Confirms a hold made by `verify` with `reserve: true`, once your tool
   * succeeded. `options`: `{ amount?, argumentsDigest?, idempotencyKey,
   * confirmation? }`; `amount` and `argumentsDigest` must be the ones of the
   * hold. `confirmation` is the user's passkey assertion
   * (`{ type: 'webauthn', challengeId, credentialId, clientDataJSON,
   * authenticatorData, signature }`) for a challenge made with
   * `createReservationConfirmationChallenge`. A hold that asks for the user's
   * confirmation commits only when it was confirmed: preferably before your
   * tool runs with `confirmReservation` (then no assertion is needed here), or
   * with `confirmation` on this call; when given it is always verified.
   *
   * Returns `{ mandateId, reservationId, outcome, applied, replayed,
   * reservationStatus, releaseReason?, status, consumedTotal, consumedCount,
   * availableTotal, userConfirmed, confirmationRequired?, confirmationReason? }`;
   * `userConfirmed` (every step answer) says whether a verified confirmation is
   * recorded on the hold.
   * A hold that cannot be confirmed (expired, released, different amount or
   * arguments) is an answer with `applied: false` and the `outcome`, not an
   * error. `outcome: 'confirmation_required'` (no confirmation) and
   * `'confirmation_invalid'` (not accepted; why in `confirmationReason`) leave
   * the hold open until it expires. A reservation that is not found throws
   * `ApiError` (HTTP 404, `identity.agent_mandate.reservation_not_found`).
   */
  async commitReservation(reservationId, options) {
    return unwrapOrThrow(await call(this.api, 'commitAgentReservation', {
      params: { reservationId: toReservationId(reservationId) },
      body: toCommitReservationBody(options),
    }));
  }

  /**
   * Verifies the user's passkey confirmation of an open hold BEFORE your tool
   * runs, and records it on the hold. `options`: `{ confirmation,
   * idempotencyKey }`; `confirmation` is the assertion for a challenge of
   * `createReservationConfirmationChallenge`. The hold stays open: commit it
   * (no assertion needed any more) once your tool succeeded, or release it when
   * the tool failed (the amount comes back).
   *
   * Returns the same step answer as `commitReservation`. `outcome: 'confirmed'`
   * (`userConfirmed: true`; an already confirmed hold answers `confirmed` with
   * `applied: false`), or, with `applied: false`, `confirmation_invalid` (why in
   * `confirmationReason`), `reservation_expired`, `reservation_committed`,
   * `reservation_released`. A reservation that is not found throws `ApiError`
   * (HTTP 404, `identity.agent_mandate.reservation_not_found`).
   */
  async confirmReservation(reservationId, options) {
    return unwrapOrThrow(await call(this.api, 'confirmAgentReservation', {
      params: { reservationId: toReservationId(reservationId) },
      body: toConfirmReservationBody(options),
    }));
  }

  /**
   * Gives a hold back, when your tool failed or your own rule refused.
   * `options`: `{ idempotencyKey }`. A confirmed hold is never given back
   * (`applied: false`, `outcome: 'reservation_committed'`). Same answer and
   * not-found rule as `commitReservation`.
   */
  async releaseReservation(reservationId, options) {
    return unwrapOrThrow(await call(this.api, 'releaseAgentReservation', {
      params: { reservationId: toReservationId(reservationId) },
      body: toReleaseReservationBody(options),
    }));
  }

  /**
   * A single-use challenge for the user's passkey prompt, bound to this open
   * hold (its amount, currency, action and arguments digest). Valid for 5
   * minutes and never past the hold's expiry. Returns `{ challengeId,
   * challenge, purpose: 'reservation_commit', expiresAt }`: pass `challenge`
   * (base64url) to the passkey prompt on your page, then send the assertion
   * with `challengeId` as `confirmation` to `commitReservation`. Not found
   * throws `ApiError` 404 `identity.agent_mandate.reservation_not_found`; a hold
   * that is no longer open throws 409 `identity.agent_mandate.reservation_not_open`.
   */
  async createReservationConfirmationChallenge(reservationId) {
    return unwrapOrThrow(await call(this.api, 'createAgentReservationConfirmationChallenge', {
      params: { reservationId: toReservationId(reservationId) },
    }));
  }

  /**
   * The durable record of your agent verifications, newest first: `{ items,
   * nextCursor, hasMore, totalCount, raw }`. Filters: `limit` (1-100, default
   * 25), `cursor` (send `nextCursor` back unchanged), `classification`,
   * `mandateId`, `action`, `recommendation`, `createdFrom`, `createdTo` (ISO
   * 8601 or `Date`, both inclusive). A record holds ids, the classification,
   * reason codes, the mandate, hold and recommendation outcomes; never
   * signature headers, customer references or digests of them.
   */
  async listVerifications(filters = {}) {
    const response = await call(this.api, 'listAgentVerifications', { query: toVerificationListQuery(filters) });
    rejectFailure(response);
    return toPage(response);
  }

  /** One verification record by `verificationId`. Not found throws `ApiError` 404 `identity.agent_verification.not_found`. */
  async getVerification(verificationId) {
    return unwrapOrThrow(await call(this.api, 'getAgentVerification', { params: { verificationId: toVerificationId(verificationId) } }));
  }

  /**
   * The agent policy chosen in the panel and its recent changes:
   * `{ policy: { preset, version, changedBy, changedAt } | null, history }`.
   * `policy` is null when none was chosen; `verify` then answers without a
   * recommendation. Read only: the policy is changed in the panel.
   */
  async getPolicy() {
    return unwrapOrThrow(await call(this.api, 'getAgentPolicy'));
  }
}

/**
 * Agent mandates — `/api/v1/identity/agent-mandates`, `client.identity.agentMandates`.
 *
 * A mandate records what a user allowed an agent to do: for which customer
 * (`subject.id`, stored only as a keyed hash), which agent, the amount limits
 * (minor-unit strings) and the validity window. It is evidence; it does not
 * start or stop a payment. Debiting happens through `agents.verify` with
 * `consume: true` (or `reserve: true`, then `agents.commitReservation`).
 * `actions`, `tools`, `audience`, `velocity` and `confirmationAbove` narrow
 * what the agent may do. Another merchant's mandate answers as not found.
 */
class IdentityAgentMandatesClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * `{ subject: { type: 'account', id }, agent: { issuerId, actorId? },
   * limits: { perTransactionMax, totalMax, currency, maxCount? },
   * scope?: { productContexts?, recipientRefs? }, validFrom?, validUntil,
   * actions?: [{ code, attributes?, limits?, requiresConfirmation? }],
   * tools?, audience?, velocity?: [{ windowSeconds, maxAmount?, maxCount? }],
   * confirmationAbove?, confirmation? }`. `confirmation` is the user's passkey
   * assertion for a challenge of `createConfirmationChallenge` made with the
   * same body; the mandate then records `userConfirmation: { method:
   * 'passkey', confirmed: true, confirmedAt, credentialIdHash }`. A mandate
   * limited to one agent actor (`agent.actorId`) refuses a call that does not
   * present that actor (`agent_mismatch`). Returns the mandate; `documentJws`
   * is present only when `documentVerifiable` is true.
   */
  async create(request) {
    return unwrapOrThrow(await call(this.api, 'createAgentMandate', { body: toCreateMandateBody(request) }));
  }

  /**
   * A single-use challenge (5 minutes) for the user's passkey prompt, bound to
   * the create body you are about to send. Pass the exact body of `create`
   * (a `confirmation` member is not sent). Returns `{ challengeId, challenge,
   * purpose: 'mandate_create', expiresAt }`; then call `create` with the same
   * body plus `confirmation`. A confirmation that is not accepted throws
   * `ApiError` 400 `identity.agent_mandate.confirmation_invalid` (why in
   * `details.reason`) and no mandate is created.
   */
  async createConfirmationChallenge(createRequest) {
    return unwrapOrThrow(await call(this.api, 'createAgentMandateConfirmationChallenge', { body: toMandateChallengeBody(createRequest) }));
  }

  /** One mandate. Not found (or another merchant's) throws `ApiError` with code `identity.agent_mandate.not_found`. */
  async get(mandateId) {
    return unwrapOrThrow(await call(this.api, 'getAgentMandate', { params: { mandateId: toMandateId(mandateId) } }));
  }

  /**
   * One page, newest first: `{ items, nextCursor, hasMore, totalCount, raw }`.
   * Filters: `limit` (1-100), `cursor` (send `nextCursor` back unchanged),
   * `status` (`active`, `revoked`, `exhausted`, `expired`).
   */
  async list(filters = {}) {
    const response = await call(this.api, 'listAgentMandates', { query: toMandateListQuery(filters) });
    rejectFailure(response);
    return toPage(response);
  }

  /**
   * The holds of a mandate, newest first: `{ items, nextCursor, hasMore,
   * totalCount, raw }`, each item `{ id, status, releaseReason, action,
   * toolName, amount, currency, confirmationRequired, userConfirmed,
   * createdAt, expiresAt, committedAt, releasedAt }`. Filters: `limit`
   * (1-100), `cursor`, `status` (`reserved`, `committed`, `released`,
   * `expired`). A mandate that is not found throws `ApiError` 404
   * `identity.agent_mandate.not_found`.
   */
  async listReservations(mandateId, filters = {}) {
    const response = await call(this.api, 'listAgentMandateReservations', {
      params: { mandateId: toMandateId(mandateId) },
      query: toReservationListQuery(filters),
    });
    rejectFailure(response);
    return toPage(response);
  }

  /** Every mandate matching the filters, page by page. */
  async *iterate(filters = {}) {
    let cursor = filters && typeof filters === 'object' ? filters.cursor : undefined;
    for (;;) {
      const page = await this.list({ ...filters, cursor });
      yield* page.items;
      if (!page.hasMore || !page.nextCursor) return;
      cursor = page.nextCursor;
    }
  }

  /** Revokes a mandate; revoking a revoked mandate returns it unchanged. `options`: `{ reason? }`. */
  async revoke(mandateId, options = {}) {
    return unwrapOrThrow(await call(this.api, 'revokeAgentMandate', {
      params: { mandateId: toMandateId(mandateId) },
      body: toRevokeBody(options),
    }));
  }
}

/**
 * User confirmation keys — `/api/v1/identity/agent-confirmation-keys`,
 * `client.identity.agentConfirmationKeys`.
 *
 * Your user creates a passkey on your domain (the registration runs on your
 * page; Lunixi does not check attestation) and you register its public key
 * here. A mandate or a hold that asks for the user's confirmation is then
 * confirmed with a passkey assertion of that user. Customer ids and
 * credential ids are stored only as keyed hashes; another merchant's key
 * answers as not found.
 */
class IdentityAgentConfirmationKeysClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * `{ subject: { type: 'account', id }, credentialId, publicKey, algorithm,
   * rpId }`: `credentialId` is the passkey's raw id (base64url), `publicKey`
   * its public JWK (`ES256`: EC P-256 `x`/`y`; `RS256`: RSA `n`/`e`, at least
   * 2048 bits; `EdDSA`: OKP Ed25519 `x`), `rpId` the domain the passkey belongs
   * to (one of your registered domains). Returns the key `{ id, status,
   * subject: { type, hash }, credentialIdHash, algorithm, rpId, createdBy,
   * createdAt, lastUsedAt, revokedAt }`. The same credential registered twice
   * while active throws `ApiError` 409
   * `identity.agent_confirmation_key.already_registered`; an `rpId` that is not
   * one of your domains throws 400 `identity.agent_confirmation_key.rp_id_not_registered`.
   */
  async register(request) {
    return unwrapOrThrow(await call(this.api, 'registerAgentConfirmationKey', { body: toConfirmationKeyRegisterBody(request) }));
  }

  /**
   * The keys of one customer, newest first: `{ items, nextCursor, hasMore,
   * totalCount, raw }`. `request`: `{ subject: { type: 'account', id }, status?
   * ('active' | 'revoked'), limit? (1-100), cursor? }`. The customer id is sent
   * in the body, never in the URL.
   */
  async list(request) {
    const response = await call(this.api, 'listAgentConfirmationKeys', { body: toConfirmationKeyQuery(request) });
    rejectFailure(response);
    return toPage(response);
  }

  /**
   * Revokes a key; a revoked key verifies nothing. Revoking a revoked key
   * returns it unchanged. Not found throws `ApiError` 404
   * `identity.agent_confirmation_key.not_found`.
   */
  async revoke(keyId) {
    return unwrapOrThrow(await call(this.api, 'revokeAgentConfirmationKey', { params: { keyId: toConfirmationKeyId(keyId) } }));
  }
}

/**
 * A mandate, reservation, confirmation key or verification record that is not
 * found answers HTTP 404 (`code`
 * `identity.agent_mandate.not_found` / `identity.agent_mandate.reservation_not_found`),
 * which the transport raises as an `ApiError`. An envelope with
 * `success: false` that still arrives with HTTP 200 is raised the same way
 * (status from `meta.statusCode`) instead of returning an empty value.
 */
function rejectFailure(response) {
  if (!response || typeof response !== 'object' || response.success !== false) return;
  const statusCode = response.meta && Number.isInteger(response.meta.statusCode) ? response.meta.statusCode : 0;
  throw new ApiError(typeof response.message === 'string' && response.message !== '' ? response.message : 'Identity request failed.', {
    statusCode,
    code: typeof response.code === 'string' ? response.code : null,
    response,
  });
}

function unwrapOrThrow(response) {
  rejectFailure(response);
  return unwrap(response);
}

function analyzeBody(request) {
  const body = plainObject(request, 'analyze request');
  for (const field of ['customer', 'device', 'session', 'source', 'account', 'metadata']) {
    if (body[field] !== undefined && body[field] !== null) plainObject(body[field], field);
  }
  if ((body.subjectType === undefined) !== (body.subjectId === undefined)) {
    throw new ConfigurationError('subjectType and subjectId go together.');
  }
  return body;
}

module.exports = {
  IdentityClient, IdentityAgentsClient, IdentityAgentMandatesClient, IdentityAgentConfirmationKeysClient,
};
