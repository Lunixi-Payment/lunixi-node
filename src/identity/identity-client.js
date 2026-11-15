'use strict';

const { ConfigurationError } = require('../errors');
const { sendRoute, plainObject, unwrap, toPage } = require('../route-request');
const { IDENTITY_ROUTES } = require('./identity-values');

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
 */
class IdentityClient {
  constructor(api) {
    this.api = api;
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

module.exports = { IdentityClient };
