'use strict';

const { ConfigurationError, ApiError } = require('../errors');
const { sendRoute, plainObject, unwrap, toPage } = require('../route-request');
const { IDENTITY_ROUTES } = require('./identity-values');
const {
  toVerifyBody,
  toCreateMandateBody,
  toMandateListQuery,
  toRevokeBody,
  toMandateId,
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
 * browser; `agentMandates` records what a user allowed an agent to do.
 */
class IdentityClient {
  constructor(api) {
    this.api = api;
    this.agents = new IdentityAgentsClient(api);
    this.agentMandates = new IdentityAgentMandatesClient(api);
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
   * signatureAgent, method, authority, path, query? } }, surface: 'api' | 'mcp',
   * idempotencyKey, mandateId?, amount?, currency?, subjectRef?,
   * context?: { toolName?, productContext?, recipientRef? }, consume? }`.
   * Only an HTTP message signature is accepted as proof; `agentProof.botTrust`
   * is refused before sending. Send the same `idempotencyKey` for a retry of
   * the same request: the first answer comes back with `replayed: true` and the
   * mandate is not debited twice. The same key with a different request is
   * 409 `identity.agent_verify.idempotency_conflict`.
   *
   * Returns `{ verificationId, snapshotId, surface, agent, mandateConsumption,
   * proof, computedAt, expiresAt, replayed }`. `proof.token` (the signed
   * evidence) is present only when `proof.verifiable` is true.
   */
  async verify(request) {
    return unwrapOrThrow(await call(this.api, 'verifyAgent', { body: toVerifyBody(request) }));
  }
}

/**
 * Agent mandates — `/api/v1/identity/agent-mandates`, `client.identity.agentMandates`.
 *
 * A mandate records what a user allowed an agent to do: for which customer
 * (`subject.id`, stored only as a keyed hash), which agent, the amount limits
 * (minor-unit strings) and the validity window. It is evidence; it does not
 * start or stop a payment. Debiting happens through `agents.verify` with
 * `consume: true`. Another merchant's mandate answers as not found.
 */
class IdentityAgentMandatesClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * `{ subject: { type: 'account', id }, agent: { issuerId, actorId? },
   * limits: { perTransactionMax, totalMax, currency, maxCount? },
   * scope?: { productContexts?, recipientRefs? }, validFrom?, validUntil }`.
   * Returns the mandate; `documentJws` is present only when
   * `documentVerifiable` is true.
   */
  async create(request) {
    return unwrapOrThrow(await call(this.api, 'createAgentMandate', { body: toCreateMandateBody(request) }));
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
 * The agent routes can answer HTTP 200 with `success: false` (a mandate that
 * is not found: `code` `identity.agent_mandate.not_found`, `meta.statusCode`
 * 404). That is raised as an `ApiError` instead of returning an empty value.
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

module.exports = { IdentityClient, IdentityAgentsClient, IdentityAgentMandatesClient };
