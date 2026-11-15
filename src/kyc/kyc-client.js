'use strict';

const { ConfigurationError } = require('../errors');
const {
  sendRoute,
  idempotencyKeyOf,
  checkValue,
  requireText,
  optionalText,
  plainObject,
  compact,
  unwrap,
  toPage,
} = require('../route-request');
const { KYC_ROUTES, KycSessionType, KYC_SESSION_TTL_MAX_MINUTES } = require('./kyc-values');

const call = (api, name, options) => sendRoute(api, KYC_ROUTES, name, options);

/**
 * KYC / KYB / evidence sessions — `/api/v1/kyc/*`, `client.kyc`.
 *
 * Bearer-only (no per-request signature). Your server creates the session
 * (`externalCustomerId` = your own user id, echoed on every webhook); the
 * browser SDK then runs the capture with the publishable key. The `kyc.*`
 * webhook is the authority for the verification result.
 *
 * Session calls return the envelope's `data` (`{ session, capturePolicy, … }`;
 * no personal data comes back, only status, decision, risk and the achieved
 * assurance). Lists return `{ items, nextCursor, hasMore, totalCount, raw }`.
 */
class KycClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * `{ subjectId, sessionType, externalCustomerId?, customerMode?, person? | company? | customer?,
   * jurisdiction?, requiredDocumentTypes?, primaryDocumentType?, evidencePurpose?, ttlMinutes?, metadata? }`.
   * `person` / `company` are sent as `customer` with `customerType` PERSON /
   * COMPANY; `metadata` is sent as `evidenceContextJson`. An
   * `Idempotency-Key` (argument or `request.idempotencyKey`) goes in the
   * header and the body.
   */
  async createSession(request, idempotencyKey = null) {
    const { body, key } = sessionBody('createSession', request, idempotencyKey);
    return unwrap(await call(this.api, 'createSession', { body, idempotencyKey: key }));
  }

  async getSession(sessionId) {
    return unwrap(await call(this.api, 'getSession', { params: { sessionId } }));
  }

  /**
   * Filters: `limit`, `cursor` (`pageSize` / `pageToken` are read as the
   * same). Anything else is refused: the merchant list has no status or
   * customer filter, and dropping one would return every session.
   */
  async listSessions(filters = {}) {
    const given = plainObject(filters, 'listSessions filters');
    const unknown = Object.keys(compact(given)).filter((key) => !['limit', 'cursor', 'pageSize', 'pageToken'].includes(key));
    if (unknown.length > 0) {
      throw new ConfigurationError(`listSessions does not accept the filter(s) ${unknown.join(', ')}; it takes limit, cursor.`);
    }
    const query = compact({ limit: given.limit ?? given.pageSize, cursor: given.cursor ?? given.pageToken });
    return toPage(await call(this.api, 'listSessions', { query }));
  }

  /** Applicant jurisdiction (ISO country) on a server-created session. */
  async setJurisdiction(sessionId, jurisdiction) {
    return unwrap(await call(this.api, 'setJurisdiction', { params: { sessionId }, body: { jurisdiction: requireText(jurisdiction, 'jurisdiction') } }));
  }

  /** `PASSPORT`, `NATIONAL_ID`, `DRIVERS_LICENSE` or `RESIDENCE_PERMIT`. */
  async setPrimaryDocument(sessionId, documentType) {
    return unwrap(await call(this.api, 'setPrimaryDocument', { params: { sessionId }, body: { documentType: requireText(documentType, 'documentType') } }));
  }

  /**
   * Server-side document upload (most flows use the browser SDK):
   * `{ documentType, fileBase64, mimeType, side?, jurisdiction?, metadataJson?, idempotencyKey? }`.
   * The image never appears in an error message.
   */
  async uploadDocument(sessionId, document) {
    return unwrap(await call(this.api, 'uploadDocument', { params: { sessionId }, body: plainObject(document, 'uploadDocument document') }));
  }

  /** Session event timeline (audit). */
  async timeline(sessionId) {
    return unwrap(await call(this.api, 'timeline', { params: { sessionId } }));
  }

  async submit(sessionId) {
    return unwrap(await call(this.api, 'submit', { params: { sessionId } }));
  }

  async manualReview(sessionId, { reasonCode, reasonDetail } = {}) {
    const body = compact({ reasonCode: optionalText(reasonCode, 'reasonCode'), reasonDetail: optionalText(reasonDetail, 'reasonDetail') });
    return unwrap(await call(this.api, 'manualReview', { params: { sessionId }, body }));
  }

  /** An `EVIDENCE` session (proof-of-X), optionally linked to a payment or order; same body as `createSession`. */
  async evidenceRequest(request, idempotencyKey = null) {
    const { body, key } = sessionBody('evidenceRequest', request, idempotencyKey);
    return unwrap(await call(this.api, 'evidenceRequest', { body, idempotencyKey: key }));
  }

  /** Your KYC policy (required assurance, providers…). */
  async merchantPolicy() {
    return unwrap(await call(this.api, 'merchantPolicy'));
  }

  async updateMerchantPolicy(policy) {
    return unwrap(await call(this.api, 'updateMerchantPolicy', { body: plainObject(policy, 'updateMerchantPolicy policy') }));
  }

  /** Rotates the KYC webhook signing secret. */
  async rotateWebhookSecret() {
    return unwrap(await call(this.api, 'rotateWebhookSecret'));
  }

  /** KYC webhook deliveries; filters `limit`, `status`. */
  async webhookOutbox(filters = {}) {
    return toPage(await call(this.api, 'webhookOutbox', { query: filters }));
  }

  async retryWebhookEvent(eventId) {
    return unwrap(await call(this.api, 'retryWebhookEvent', { params: { eventId } }));
  }

  /** Data erasure requests; filters `limit`, `status`. */
  async erasureRequests(filters = {}) {
    return toPage(await call(this.api, 'erasureRequests', { query: filters }));
  }
}

function sessionBody(name, request, idempotencyKey) {
  const { person, company, metadata, ...rest } = plainObject(request, `${name} request`);
  const body = compact(rest);
  const key = idempotencyKeyOf(name, body, idempotencyKey);
  if (key) body.idempotencyKey = key;
  if (body.sessionType !== undefined) {
    body.sessionType = checkValue('sessionType', Object.values(KycSessionType), String(body.sessionType).toUpperCase());
  }
  const identities = [['person', person], ['company', company], ['customer', body.customer]].filter(([, value]) => value !== undefined && value !== null);
  if (identities.length > 1) throw new ConfigurationError(`${name} takes one of person, company or customer.`);
  if (person !== undefined && person !== null) body.customer = { customerType: 'PERSON', ...plainObject(person, 'person') };
  if (company !== undefined && company !== null) body.customer = { customerType: 'COMPANY', ...plainObject(company, 'company') };
  if (metadata !== undefined && metadata !== null) {
    if (body.evidenceContextJson !== undefined) throw new ConfigurationError(`${name} takes metadata or evidenceContextJson, not both.`);
    body.evidenceContextJson = JSON.stringify(plainObject(metadata, 'metadata'));
  }
  if (body.ttlMinutes !== undefined) {
    if (!Number.isInteger(body.ttlMinutes) || body.ttlMinutes < 1 || body.ttlMinutes > KYC_SESSION_TTL_MAX_MINUTES) {
      throw new ConfigurationError(`ttlMinutes must be an integer from 1 to ${KYC_SESSION_TTL_MAX_MINUTES}.`);
    }
  }
  if (body.requiredDocumentTypes !== undefined && (!Array.isArray(body.requiredDocumentTypes) || body.requiredDocumentTypes.some((type) => typeof type !== 'string'))) {
    throw new ConfigurationError('requiredDocumentTypes must be an array of document types.');
  }
  return { body, key };
}

module.exports = { KycClient };
