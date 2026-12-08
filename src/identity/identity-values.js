'use strict';

/**
 * Identity (device and account-linking signals, agent verification and agent
 * mandates) — `/api/v1/identity/*`.
 *
 * `IDENTITY_ROUTES` describes every route the SDK calls. The surface is
 * bearer-only; the browser fingerprint SDK uses the publishable key
 * (`/identity/sdk/init`), which is not here. The agent routes accept an API
 * key only (a dashboard session gets 403).
 */

const freeze = (value) => Object.freeze(value);

const LIVE = '/api/v1/identity/live-sessions';
const AGENTS = '/api/v1/identity/agents';
const MANDATES = '/api/v1/identity/agent-mandates';

/** Body of `analyze` / `analyzeSync`; the nested objects are forwarded as given. */
const IDENTITY_ANALYZE_FIELDS = freeze([
  'subjectType', 'subjectId', 'productContext', 'integrationMode', 'customer', 'device',
  'session', 'source', 'account', 'metadata', 'paymentId',
]);

/**
 * Body of `agents.verify`. The idempotency key travels in the body
 * (`idempotencyKey`), not as an `Idempotency-Key` header.
 */
const IDENTITY_AGENT_VERIFY_FIELDS = freeze([
  'agentProof', 'surface', 'idempotencyKey', 'mandateId', 'amount', 'currency', 'subjectRef', 'context', 'consume',
]);

/** Body of `agentMandates.create`. */
const IDENTITY_AGENT_MANDATE_CREATE_FIELDS = freeze(['subject', 'agent', 'limits', 'scope', 'validFrom', 'validUntil']);

/** Where the agent's request reached you. */
const IDENTITY_AGENT_SURFACES = freeze(['api', 'mcp']);

/** `context.productContext` of `agents.verify` and `scope.productContexts` of a mandate. */
const IDENTITY_AGENT_PRODUCT_CONTEXTS = freeze([
  'live_session', 'payment_form', 'hosted_payment_form', 'kyc', 'direct_api', 'manual_review', 'simulation',
]);

/**
 * `agent.classification`. `none` means no agent proof (not "a human");
 * `verification_failed` is an answer, not an error.
 */
const IDENTITY_AGENT_CLASSIFICATIONS = freeze([
  'none', 'suspected_agent', 'declared_unverified', 'verified_agent', 'verification_failed',
]);

/** `agent.mandate.status` in the evidence. */
const IDENTITY_AGENT_MANDATE_EVIDENCE_STATUSES = freeze([
  'none', 'valid', 'exceeded', 'expired', 'revoked', 'mismatch', 'not_yet_valid',
]);

/** Stored status of a mandate (`status` filter of `agentMandates.list`). */
const IDENTITY_AGENT_MANDATE_STATUSES = freeze(['active', 'revoked', 'exhausted', 'expired']);

/** `agent.mandate.reason` and `mandateConsumption.outcome` (besides `allowed`). */
const IDENTITY_AGENT_MANDATE_REASON_CODES = freeze([
  'subject_mismatch', 'revoked', 'expired', 'not_yet_valid', 'exhausted', 'agent_mismatch', 'context_not_allowed',
  'recipient_not_allowed', 'currency_mismatch', 'per_transaction_limit', 'count_limit', 'total_limit', 'not_found',
]);

/** `mandateConsumption.skippedReason`: why the mandate was not debited. */
const IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS = freeze([
  'consume_not_requested', 'mandate_not_provided', 'agent_not_verified', 'subject_ref_missing', 'replay_unprotected',
]);

/** Error codes of the agent routes (`ApiError.code`). */
const IdentityAgentErrorCode = freeze({
  VERIFY_INVALID_INPUT: 'identity.agent_verify.invalid_input',
  VERIFY_PROOF_TYPE_UNSUPPORTED: 'identity.agent_verify.proof_type_unsupported',
  VERIFY_IDEMPOTENCY_CONFLICT: 'identity.agent_verify.idempotency_conflict',
  VERIFY_IN_PROGRESS: 'identity.agent_verify.in_progress',
  VERIFY_VERIFICATION_UNAVAILABLE: 'identity.agent_verify.verification_unavailable',
  VERIFY_SIGNING_UNAVAILABLE: 'identity.agent_verify.signing_unavailable',
  VERIFY_IDEMPOTENCY_UNAVAILABLE: 'identity.agent_verify.idempotency_unavailable',
  VERIFY_CONSUMPTION_UNCERTAIN: 'identity.agent_verify.consumption_uncertain',
  VERIFY_MERCHANT_DOMAINS_UNAVAILABLE: 'identity.agent_verify.merchant_domains_unavailable',
  MANDATE_INVALID_INPUT: 'identity.agent_mandate.invalid_input',
  MANDATE_NOT_FOUND: 'identity.agent_mandate.not_found',
});

const route = (method, path, extra = {}) => freeze({ method, path, stepUp: false, idempotencyKey: 'none', ...extra });

/** @type {Readonly<Record<string, object>>} */
const IDENTITY_ROUTES = freeze({
  analyzeSync: route('POST', `${LIVE}/analyze-sync`, { optional: IDENTITY_ANALYZE_FIELDS }),
  analyze: route('POST', `${LIVE}/analyze`, { optional: IDENTITY_ANALYZE_FIELDS }),
  accountLinks: route('GET', `${LIVE}/:traceId/account-links`),
  getSession: route('GET', `${LIVE}/:traceId`),
  relatedSessions: route('GET', `${LIVE}/:traceId/related-sessions`, { query: ['limit'] }),
  timeline: route('GET', `${LIVE}/:traceId/timeline`),
  topSources: route('GET', `${LIVE}/top-sources`, { query: ['days', 'limit'] }),
  listSessions: route('GET', LIVE, { query: ['fingerprintId', 'deviceId', 'paymentId', 'limit'] }),
  verifyAgent: route('POST', `${AGENTS}/verify`, {
    required: ['agentProof', 'surface', 'idempotencyKey'],
    optional: ['mandateId', 'amount', 'currency', 'subjectRef', 'context', 'consume'],
  }),
  createAgentMandate: route('POST', MANDATES, {
    required: ['subject', 'agent', 'limits', 'validUntil'],
    optional: ['scope', 'validFrom'],
  }),
  getAgentMandate: route('GET', `${MANDATES}/:mandateId`),
  listAgentMandates: route('GET', MANDATES, { query: ['limit', 'cursor', 'status'] }),
  revokeAgentMandate: route('POST', `${MANDATES}/:mandateId/revoke`, { optional: ['reason'] }),
});

/**
 * True when the device of an `accountLinks()` answer is shared by at least
 * `threshold` accounts, counting the current one (`linkedAccounts` excludes
 * it). With the default 2, a second account on the device trips it.
 */
function isIdentityDeviceShared(accountLinks, threshold = 2) {
  const linked = accountLinks && Array.isArray(accountLinks.linkedAccounts) ? accountLinks.linkedAccounts.length : 0;
  return linked + 1 >= Math.max(2, threshold);
}

/** The distinct `linkReasons` of an `accountLinks()` answer's sessions (`same_device_cluster`, `same_fingerprint`, …). */
function identityLinkReasons(accountLinks) {
  const sessions = accountLinks && Array.isArray(accountLinks.sessions) ? accountLinks.sessions : [];
  const reasons = new Set();
  for (const session of sessions) {
    if (session && Array.isArray(session.linkReasons)) session.linkReasons.forEach((reason) => reasons.add(String(reason)));
  }
  return [...reasons];
}

module.exports = {
  IDENTITY_ANALYZE_FIELDS,
  IDENTITY_AGENT_VERIFY_FIELDS,
  IDENTITY_AGENT_MANDATE_CREATE_FIELDS,
  IDENTITY_AGENT_SURFACES,
  IDENTITY_AGENT_PRODUCT_CONTEXTS,
  IDENTITY_AGENT_CLASSIFICATIONS,
  IDENTITY_AGENT_MANDATE_EVIDENCE_STATUSES,
  IDENTITY_AGENT_MANDATE_STATUSES,
  IDENTITY_AGENT_MANDATE_REASON_CODES,
  IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS,
  IdentityAgentErrorCode,
  IDENTITY_ROUTES,
  isIdentityDeviceShared,
  identityLinkReasons,
};
