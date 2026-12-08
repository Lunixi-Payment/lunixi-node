'use strict';

const crypto = require('node:crypto');
const { ConfigurationError, ApiError } = require('../errors');
const { sendRoute, plainObject, unwrap, toPage } = require('../route-request');
const { IDENTITY_ROUTES } = require('./identity-values');
const {
  toVerifyBody,
  toCommitReservationBody,
  toConfirmReservationBody,
  toReleaseReservationBody,
  toReservationChallengeBody,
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
  toSessionId,
  toOpenSessionBody,
  toIntrospectSessionBody,
  toRefreshSessionBody,
  toEndSessionBody,
  toSessionListQuery,
  toDelegationBody,
  toRevokeAllBody,
  toMandateSearchBody,
  toEmergencyStopBody,
  toIssuerId,
  toIssuerHistoryQuery,
  toEndpointDomainBody,
  toEndpointDomainId,
  toDirectoryId,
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
   * customer?, device?, session?, source?, account?, metadata?, paymentId?, requestNonce? }`.
   * Returns `{ traceId, analysisStatus, riskFlags, reasonCodes, identitySnapshot, … }`.
   *
   * Replay protection: the server refuses a synchronous analysis without
   * `requestNonce` (`identity.analysis.nonce_required`, the answer's `code`
   * with `analysisStatus: 'failed'`). Without one the SDK generates a
   * random nonce for the call (32 hex characters). Every attempt of the same
   * call sends the same nonce, so a repeated request gets the stored result
   * instead of a second analysis. Give your own nonce (1-200 characters) to
   * repeat a call yourself; a nonce reused with a different body is refused
   * (`identity.analysis.nonce_reuse`).
   */
  async analyzeSync(request) {
    return unwrap(await call(this.api, 'analyzeSync', { body: analyzeBody(request) }));
  }

  /** Queues the analysis and returns the `traceId` at once. Sends `requestNonce` like `analyzeSync`. */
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
   * reserveTtlSeconds?, action?, argumentsDigest?, sessionToken? }`.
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
   *
   * `sessionToken` is the agent session token (`ags_…`) the agent presented
   * (see `openSession`). The answer then carries `session: { status, binding? }`
   * (`binding` is absent when `status` is `not_found`) and the mandate is
   * neither debited nor held unless the session is active and was opened by
   * the agent that signed this call (`skippedReason` `session_not_active` /
   * `session_binding_mismatch`).
   *
   * `include` (a list of `trust` and / or `agentHistory`) adds answer blocks;
   * without it the answer is unchanged. `trust: { publisher: 'verified' |
   * 'unverified' | 'failed', session: { status, binding? }, bodyBound,
   * userConfirmed, history: { firstSeenAt, verifications30d, failedProofs30d }
   * | null }` names each trust layer separately: verified is not the same as
   * trusted, and the layers are never combined into a score. `agentHistory:
   * { issuerId, firstSeenAt, lastSeenAt, last24h: { verifications,
   * failedProofs }, last30d, windowCapped } | null` gives facts about this
   * publisher at your account (this call excluded), not a score.
   *
   * While your emergency stop is on (`setEmergencyStop`) the evidence is
   * still produced, but nothing is debited or held (`skippedReason`
   * `agent_operations_suspended`) and a chosen policy recommends `deny`.
   */
  async verify(request) {
    return unwrapOrThrow(await call(this.api, 'verifyAgent', { body: toVerifyBody(request) }));
  }

  /**
   * Confirms a hold made by `verify` with `reserve: true`, once your tool
   * succeeded. `options`: `{ amount?, argumentsDigest?, idempotencyKey,
   * confirmation?, currency?, action?, recipientRef?, agentKeyId? }`; `amount`
   * and `argumentsDigest` must be the ones of the hold. `currency`, `action`,
   * `recipientRef` (hashed by the server, never stored) and `agentKeyId` (the
   * `keyid` of the agent call that runs the tool) are checked only when sent:
   * each must match the hold, which is the context the user confirmed. `confirmation` is the user's passkey assertion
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
   * arguments, or `currency_mismatch`, `action_mismatch`, `recipient_mismatch`,
   * `agent_key_mismatch` for a field you sent; the hold then stays open) is an
   * answer with `applied: false` and the `outcome`, not an error. A committed
   * hold gets a transaction receipt (`getReservationReceipt`). `outcome: 'confirmation_required'` (no confirmation) and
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
   * hold. Valid for 5 minutes and never past the hold's expiry. `options`
   * (optional): `{ recipientDisplay? }`, the recipient as you show it to the
   * user, masked by you (1-128 characters, at most 6 digits; refused before
   * sending otherwise). It comes back in `statement.recipient` and is not
   * stored.
   *
   * Returns `{ challengeId, challenge, purpose: 'reservation_commit',
   * expiresAt, serverNonce, contextDigest, context, statement }`. The
   * challenge is derived: `challenge = base64url(SHA-256(serverNonce bytes ||
   * contextDigest bytes))`, `contextDigest` = SHA-256 of the canonical JSON of
   * `context` (`{ typ, v, mandateId, reservationId, action, amount, currency,
   * recipientHash?, argumentsDigest, agentIssuerId, agentKeyId, expiresAt }`);
   * check it with `verifyConfirmationChallenge(answer)`. Show `statement`
   * (`{ action, amount, currency, recipient?, agentPublisher }`) to the user
   * exactly as returned BEFORE the passkey prompt, then pass `challenge`
   * (base64url) to the prompt on your page and send the assertion with
   * `challengeId` to `confirmReservation` (or as `confirmation` to
   * `commitReservation`). Not found throws `ApiError` 404
   * `identity.agent_mandate.reservation_not_found`; a hold that is no longer
   * open throws 409 `identity.agent_mandate.reservation_not_open`.
   */
  async createReservationConfirmationChallenge(reservationId, options) {
    const body = toReservationChallengeBody(options);
    return unwrapOrThrow(await call(this.api, 'createAgentReservationConfirmationChallenge', {
      params: { reservationId: toReservationId(reservationId) },
      ...(body === undefined ? {} : { body }),
    }));
  }

  /**
   * The transaction receipt of a committed hold: `{ reservationId,
   * mandateId, receipt, receiptDigest, signingAlg, verifiable, receiptJws?,
   * signingKid?, createdAt, subjectErasedAt? }`. `receipt` (null after the
   * customer's data was erased; the digest and times stay) is `{ typ:
   * 'agent_transaction_receipt', v: 1, merchantId, mandateId, reservationId,
   * agentVerification: { verificationId, issuerId, keyId, bodyBound,
   * signatureDigest }, reservation: { action, toolName, amount, currency,
   * recipientHash, argumentsDigest, reservedAt, expiresAt }, confirmation:
   * { method: 'passkey', credentialIdHash, challengeId, challenge,
   * contextDigest, statementDigest, confirmedAt } | null, committedAt }`;
   * `receiptDigest` is the SHA-256 (hex) of its canonical JSON. `receiptJws`
   * and `signingKid` are present only when `verifiable` is true (asymmetric
   * signature; verify it with the published keys). A hold that is not found
   * throws `ApiError` 404 `identity.agent_mandate.reservation_not_found`; one
   * without a receipt (not committed, or committed before receipts existed)
   * throws 404 `identity.agent_mandate.receipt_not_found`.
   */
  async getReservationReceipt(reservationId) {
    return unwrapOrThrow(await call(this.api, 'getAgentReservationReceipt', {
      params: { reservationId: toReservationId(reservationId) },
    }));
  }

  /**
   * Opens an agent session: the agent logs in with the user's mandate instead
   * of the user's password. `request`: `{ agentProof, surface: 'api' | 'mcp',
   * mandateId, subjectRef, idempotencyKey, ttlSeconds?, idleTimeoutSeconds?,
   * context?: { toolName? } }`. `agentProof` is the signature of the agent's
   * login request (replay-protected, as for `verify`); the mandate must allow
   * `auth.login` (catalog version 2) and one login is debited from it.
   *
   * Returns the evidence of `verify` (`verificationId`, `agent`,
   * `recommendation?`, `replayed`, …) plus `session`: `{ opened: true, id,
   * mandateId, token, tokenReturned: true, expiresAt, idleExpiresAt }`, or
   * `{ opened: false, reason }` (a skip reason such as `session_limit`,
   * `catalog_version_unsupported`, or a mandate reason). Let the agent in only
   * when `session.opened === true`, not on a successful HTTP status.
   *
   * `session.token` is a secret returned ONCE: keep it on your server (only
   * its holder, the agent, gets it back), never log it and never put it in a
   * URL. A retry with the same `idempotencyKey` returns the same session id
   * with `tokenReturned: false` and no `token`.
   */
  async openSession(request) {
    return unwrapOrThrow(await call(this.api, 'openAgentSession', { body: toOpenSessionBody(request) }));
  }

  /**
   * Is the session still valid, and does it belong to this agent?
   * `request`: `{ sessionToken, agentProof? }`. Returns `{ session: { status:
   * 'active' | 'ended' | 'expired' | 'not_found', id?, mandateId?, expiresAt?,
   * idleExpiresAt?, endReason?, binding? }, recommendation?, checkedAt }`.
   * `binding` (`matched`, `issuer_mismatch`, `key_mismatch`, `proof_failed`,
   * `proof_missing`) is present only when you sent `agentProof` and the
   * session was found. An unknown token and another merchant's token both
   * answer `not_found`. An active session's idle timeout is renewed.
   */
  async introspectSession(request) {
    return unwrapOrThrow(await call(this.api, 'introspectAgentSession', { body: toIntrospectSessionBody(request) }));
  }

  /**
   * Extends an active session within the mandate's validity; the token does
   * not change. `options`: `{ idempotencyKey, ttlSeconds? }` (60-86400; the
   * opening lifetime when not given). The mandate must allow
   * `auth.token_refresh` (one use is debited). Returns `{ refreshed, replayed,
   * reason?, session }`; not refreshed is `refreshed: false` with `reason`
   * (`session_not_active` or a mandate reason), not an error. A session that
   * is not found throws `ApiError` 404 `identity.agent_session.not_found`.
   */
  async refreshSession(sessionId, options) {
    return unwrapOrThrow(await call(this.api, 'refreshAgentSession', {
      params: { sessionId: toSessionId(sessionId) },
      body: toRefreshSessionBody(options),
    }));
  }

  /**
   * Ends a session at once (logout). `options`: `{ endReason?: 'logout' |
   * 'ended_by_merchant' }` (default `logout`). Idempotent: returns `{ ended,
   * session }`, `ended: false` when it was already over. A session that is
   * not found throws `ApiError` 404 `identity.agent_session.not_found`.
   */
  async endSession(sessionId, options = {}) {
    return unwrapOrThrow(await call(this.api, 'endAgentSession', {
      params: { sessionId: toSessionId(sessionId) },
      body: toEndSessionBody(options),
    }));
  }

  /**
   * The durable record of your agent verifications, newest first: `{ items,
   * nextCursor, hasMore, totalCount, raw }`. Filters: `limit` (1-100, default
   * 25), `cursor` (send `nextCursor` back unchanged), `classification`,
   * `mandateId`, `action`, `recommendation`, `sessionId` (the opening
   * verification and every verification made with that session),
   * `createdFrom`, `createdTo` (ISO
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

  /**
   * The agent emergency stop of your account: `{ suspended, version,
   * changedBy, changedAt, reason, history }` (`history`: the recent changes,
   * newest first, each `{ suspended, version, changedBy, changedAt, reason }`).
   * Never changed: `suspended: false`, the other members null, `history` empty.
   */
  async getEmergencyStop() {
    return unwrapOrThrow(await call(this.api, 'getAgentEmergencyStop'));
  }

  /**
   * Turns the agent emergency stop on or off. `request`: `{ suspended,
   * reason? }`; `reason` (at most 256 characters) is required when turning it
   * on. While on, no agent debit, hold, confirmation, commit, session open or
   * session refresh happens (`agent_operations_suspended`); `verify` still
   * returns evidence about who the agent is. Ending sessions, revoking
   * mandates and releasing holds keep working. Returns the stop view plus
   * `changed` (`false` when it already was in that state).
   */
  async setEmergencyStop(request) {
    return unwrapOrThrow(await call(this.api, 'setAgentEmergencyStop', { body: toEmergencyStopBody(request) }));
  }

  /**
   * Facts about one agent publisher registered for your account, not a
   * score: `{ issuerId, keyId, firstSeenAt, lastSeenAt, last24h, last30d,
   * windowCapped, mandateRefusals: { last24h, last30d }, invalidConfirmations:
   * { last24h, last30d }, sessionsEnded: { last24h, last30d }, computedAt }`
   * (`mandateRefusals` and `sessionsEnded` count by reason). Counts cover at
   * most the newest 10,000 verifications of the 30 days (`windowCapped`).
   * `options`: `{ keyId? }` (facts for that signing key only). A publisher
   * that is not registered throws `ApiError` 404
   * `identity.agent_history.issuer_not_found`.
   */
  async getIssuerHistory(issuerId, options = {}) {
    return unwrapOrThrow(await call(this.api, 'getAgentIssuerHistory', {
      params: { issuerId: toIssuerId(issuerId) },
      query: toIssuerHistoryQuery(options),
    }));
  }

  /**
   * The host names of your agent endpoints (MCP / API servers): `{ items:
   * [{ id, domain, createdBy, createdAt }], maxItems }`. A verify signature
   * whose `@authority` is one of them (or one of your identity SDK origins) is
   * accepted. Passkey origins are not affected.
   */
  async listEndpointDomains() {
    return unwrapOrThrow(await call(this.api, 'listAgentEndpointDomains'));
  }

  /**
   * Adds an agent endpoint domain. `request`: `{ domain }`, a host name with
   * an optional port (`mcp.shop.example`, `api.shop.example:8443`); no scheme,
   * path, wildcard or IP address (refused before sending). Returns `{ added,
   * domain: { id, domain, createdBy, createdAt } }`; a domain that is already
   * registered answers `added: false`. At most 50 per account: one more
   * throws `ApiError` 409 `identity.agent_endpoint_domain.limit_reached`.
   */
  async addEndpointDomain(request) {
    return unwrapOrThrow(await call(this.api, 'addAgentEndpointDomain', { body: toEndpointDomainBody(request) }));
  }

  /**
   * Removes an agent endpoint domain (by its `id`); the next verification no
   * longer accepts it. Returns `{ removed: true, domain }`. Not found throws
   * `ApiError` 404 `identity.agent_endpoint_domain.not_found`.
   */
  async removeEndpointDomain(domainId) {
    return unwrapOrThrow(await call(this.api, 'removeAgentEndpointDomain', { params: { domainId: toEndpointDomainId(domainId) } }));
  }

  /**
   * The shared agent publisher directory kept by Lunixi: `{ items: [{
   * directoryId, displayName, issuerId, signatureAgent, keyDirectoryUrl,
   * status: 'listed' | 'suspended', enabled, issuerStatus, updatedAt }] }`,
   * listed entries plus the ones your account enabled. Enabling an entry
   * registers that publisher for you without manual setup.
   */
  async listPublisherDirectory() {
    return unwrapOrThrow(await call(this.api, 'listAgentPublisherDirectory'));
  }

  /**
   * Enables a directory publisher for your account. Returns `{ changed,
   * entry }` (`changed: false` when it already was enabled). Throws `ApiError`
   * 404 `identity.agent_publisher_directory.not_found`, 409
   * `identity.agent_publisher_directory.entry_suspended` (Lunixi suspended the
   * entry) or 409 `identity.agent_publisher_directory.issuer_conflict` (you
   * registered the same publisher manually).
   */
  async enablePublisherDirectoryEntry(directoryId) {
    return unwrapOrThrow(await call(this.api, 'enableAgentPublisherDirectoryEntry', {
      params: { directoryId: toDirectoryId(directoryId) },
    }));
  }

  /**
   * Disables a directory publisher for your account (the publisher becomes
   * inactive: its mandates are no longer debited). Returns `{ changed,
   * directoryId }`. An entry your account did not enable throws `ApiError`
   * 404 `identity.agent_publisher_directory.not_enabled`.
   */
  async disablePublisherDirectoryEntry(directoryId) {
    return unwrapOrThrow(await call(this.api, 'disableAgentPublisherDirectoryEntry', {
      params: { directoryId: toDirectoryId(directoryId) },
    }));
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
   * `{ subject: { type: 'account', id }, agent: { issuerId },
   * limits?: { perTransactionMax, totalMax, currency, maxCount? },
   * scope?: { productContexts?, recipientRefs? }, validFrom?, validUntil,
   * actions?: [{ code, attributes?, limits?, requiresConfirmation? }],
   * tools?, audience?, velocity?: [{ windowSeconds, maxAmount?, maxCount? }],
   * confirmationAbove?, integrity?, delegation?: { allowed, maxDepth? },
   * confirmation? }`. The money limits may be left out only when `actions`
   * lists catalog actions that carry no amount (a no-money mandate: every use
   * with an amount is refused, `amount_not_allowed`, and the view reads
   * `limits.perTransactionMax`, `totalMax`, `currency` as null).
   * `delegation: { allowed: true, maxDepth }` (1-3) lets the mandate's agent
   * delegate (`createDelegation`). `confirmation` is the user's passkey
   * assertion for a challenge of `createConfirmationChallenge` made with the
   * same body; the mandate then records `userConfirmation: { method:
   * 'passkey', confirmed: true, confirmedAt, credentialIdHash }`. A mandate is
   * granted to the publisher's agent (`agent.issuerId`): `agent.actorId` is
   * refused before sending (the server refuses it too). A mandate created
   * earlier with an actor still shows `agent.actorId` and refuses a call that
   * does not present that actor (`agent_mismatch`). Returns the mandate;
   * `documentJws` is present only when `documentVerifiable` is true.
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
   * `status` (`active`, `revoked`, `exhausted`, `expired`),
   * `parentMandateId` (the direct delegated mandates of one mandate).
   */
  async list(filters = {}) {
    const response = await call(this.api, 'listAgentMandates', { query: toMandateListQuery(filters) });
    rejectFailure(response);
    return toPage(response);
  }

  /**
   * Every mandate one customer granted (delegated mandates of the same
   * customer included), newest first: `{ items, nextCursor, hasMore,
   * totalCount, raw }`, items as `list`. `request`: `subjectRef` (required,
   * your customer id; sent in the body, never in a URL, and not stored by
   * Lunixi), `status?` (`active`, `revoked`, `exhausted`, `expired`),
   * `issuerId?` (one agent publisher), `limit?` (1-100), `cursor?` (send
   * `nextCursor` back with the same request). Mandates of an erased customer
   * are not matched.
   */
  async search(request) {
    const response = await call(this.api, 'searchAgentMandates', { body: toMandateSearchBody(request) });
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

  /**
   * The agent sessions of a mandate, newest first: `{ items, nextCursor,
   * hasMore, totalCount, raw }`, each item `{ id, mandateId, status,
   * endReason, agent: { issuerId, keyId }, createdAt, expiresAt,
   * idleExpiresAt, lastSeenAt, endedAt, endedBy, verificationId,
   * subjectErased }` (never the token). Filters: `limit` (1-100), `cursor`,
   * `status` (`active`, `ended`, `expired`). A mandate that is not found
   * throws `ApiError` 404 `identity.agent_mandate.not_found`.
   */
  async listSessions(mandateId, filters = {}) {
    const response = await call(this.api, 'listAgentMandateSessions', {
      params: { mandateId: toMandateId(mandateId) },
      query: toSessionListQuery(filters),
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

  /**
   * Revokes a mandate; revoking a revoked mandate returns it unchanged. The
   * open agent sessions of the mandate end, its open holds are released
   * (`releaseReason: 'mandate_revoked'`) and its delegated mandates are
   * revoked too, at once. `options`: `{ reason? }`.
   */
  async revoke(mandateId, options = {}) {
    return unwrapOrThrow(await call(this.api, 'revokeAgentMandate', {
      params: { mandateId: toMandateId(mandateId) },
      body: toRevokeBody(options),
    }));
  }

  /**
   * Revokes every mandate of one customer or of one agent publisher, each
   * exactly like `revoke` (holds released, sessions ended, delegated mandates
   * revoked). `request`: exactly one of `subjectRef` (your customer id; hashed
   * by the server, never stored) or `issuerId`, plus `reason?`. At most 500
   * mandates per call: while the answer says `hasMore: true`, call again with
   * the same request. Returns `{ selector: 'subject' | 'issuer',
   * mandatesRevoked, alreadyRevoked, reservationsReleased, sessionsEnded,
   * processed, hasMore, batchLimit }`. Idempotent.
   */
  async revokeAll(request) {
    return unwrapOrThrow(await call(this.api, 'revokeAllAgentMandates', { body: toRevokeAllBody(request) }));
  }

  /**
   * Lets another publisher's agent act under a narrower mandate (a delegated
   * mandate) of mandate `mandateId`, whose `delegation.allowed` is true. Call
   * it on behalf of the delegating agent: `request` is the create body of the
   * delegated mandate (no `confirmation`) plus `agentProof` (the delegating
   * agent's HTTP message signature, forwarded as for `agents.verify`; it must
   * be the parent's publisher) and `idempotencyKey`. `agent.issuerId` is the
   * other publisher (registered and active at your account). The delegated
   * mandate must fit inside the parent: same customer and currency, a subset
   * of the scope, limits and validity, depth at most `delegation.maxDepth`;
   * what you leave out is inherited. Every use also counts against every
   * ancestor. Returns the mandate plus `replayed` (the same key and body
   * return the first one). A rule it breaks throws `ApiError` 400
   * `identity.agent_mandate.delegation_refused` with `details.field` and
   * `details.reason` (`IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS`).
   */
  async createDelegation(mandateId, request) {
    return unwrapOrThrow(await call(this.api, 'createAgentMandateDelegation', {
      params: { mandateId: toMandateId(mandateId) },
      body: toDelegationBody(request),
    }));
  }

  /**
   * The delegation chain of a mandate: `{ mandateId, depth, ancestors,
   * children, childrenHasMore }`; `ancestors` root first, `children` the
   * direct delegated mandates, each `{ id, depth, status, agentIssuerId,
   * delegatedByIssuerId, validUntil }`. Not found throws `ApiError` 404
   * `identity.agent_mandate.not_found`.
   */
  async getChain(mandateId) {
    return unwrapOrThrow(await call(this.api, 'getAgentMandateChain', { params: { mandateId: toMandateId(mandateId) } }));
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

/** Longest `requestNonce` the gateway accepts. */
const REQUEST_NONCE_MAX_LENGTH = 200;

function analyzeBody(request) {
  const source = request && typeof request.toJSON === 'function' ? request.toJSON() : request;
  const body = { ...plainObject(source, 'analyze request') };
  for (const field of ['customer', 'device', 'session', 'source', 'account', 'metadata']) {
    if (body[field] !== undefined && body[field] !== null) plainObject(body[field], field);
  }
  if ((body.subjectType === undefined) !== (body.subjectId === undefined)) {
    throw new ConfigurationError('subjectType and subjectId go together.');
  }
  body.requestNonce = requestNonceOf(body.requestNonce);
  return body;
}

/**
 * The caller's nonce (checked, never echoed in an error) or a new random one.
 * Generated once per SDK call, before the transport, so a repeated attempt
 * carries the same nonce and the server answers it idempotently.
 */
function requestNonceOf(value) {
  if (value === undefined || value === null) return crypto.randomBytes(16).toString('hex');
  if (typeof value !== 'string' || value.trim() === '' || value.length > REQUEST_NONCE_MAX_LENGTH) {
    throw new ConfigurationError(`requestNonce must be a non-blank string of at most ${REQUEST_NONCE_MAX_LENGTH} characters.`);
  }
  return value;
}

module.exports = {
  IdentityClient, IdentityAgentsClient, IdentityAgentMandatesClient, IdentityAgentConfirmationKeysClient,
};
