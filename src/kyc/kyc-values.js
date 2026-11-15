'use strict';

/**
 * KYC / KYB / evidence — `/api/v1/kyc/*`.
 *
 * `KYC_ROUTES` describes every route the SDK calls (method, path, the
 * `Idempotency-Key` rule, body and query fields). The surface is bearer-only.
 * The browser bootstraps its own SDK token with the publishable key
 * (`/kyc/sdk/init`); that route is not reachable from a server key and is not
 * here. The values below are the same codes as the PHP SDK's `Lunixi\Sdk\Kyc`
 * constants.
 */

const freeze = (value) => Object.freeze(value);

/** Session types. `EVIDENCE` is proof-of-X (address, funds, card ownership…), not only onboarding. */
const KycSessionType = freeze({
  /** A person's identity. */
  KYC: 'KYC',
  /** A company and its beneficial owners. */
  KYB: 'KYB',
  EVIDENCE: 'EVIDENCE',
});

/** Session status (the KYC service's session status). */
const KycSessionStatus = freeze({
  CREATED: 'CREATED',
  INITIATED: 'INITIATED',
  DOCUMENT_SUBMITTED: 'DOCUMENT_SUBMITTED',
  PROCESSING: 'PROCESSING',
  AWAITING_PROVIDER_CALLBACK: 'AWAITING_PROVIDER_CALLBACK',
  AWAITING_ADDITIONAL_DOCUMENT: 'AWAITING_ADDITIONAL_DOCUMENT',
  AWAITING_USER_ACTION: 'AWAITING_USER_ACTION',
  UNDER_REVIEW: 'UNDER_REVIEW',
  PENDING_ADDITIONAL_INFO: 'PENDING_ADDITIONAL_INFO',
  RESCREEN_REQUIRED: 'RESCREEN_REQUIRED',
  REOPENED: 'REOPENED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  MANUAL_REVIEW: 'MANUAL_REVIEW',
  EXPIRED: 'EXPIRED',
  ABANDONED: 'ABANDONED',
  CANCELLED: 'CANCELLED',
});

const KYC_SESSION_TERMINAL_STATES = freeze([
  KycSessionStatus.APPROVED,
  KycSessionStatus.REJECTED,
  KycSessionStatus.MANUAL_REVIEW,
  KycSessionStatus.EXPIRED,
  KycSessionStatus.ABANDONED,
  KycSessionStatus.CANCELLED,
]);

/** `evidencePurpose` of an `EVIDENCE` session. */
const KycEvidencePurpose = freeze({
  IDENTITY_VERIFICATION: 'IDENTITY_VERIFICATION',
  BUSINESS_VERIFICATION: 'BUSINESS_VERIFICATION',
  PROOF_OF_FUNDS: 'PROOF_OF_FUNDS',
  PROOF_OF_ADDRESS: 'PROOF_OF_ADDRESS',
  SOURCE_OF_FUNDS: 'SOURCE_OF_FUNDS',
  SOURCE_OF_WEALTH: 'SOURCE_OF_WEALTH',
  TRANSACTION_EVIDENCE: 'TRANSACTION_EVIDENCE',
  CARD_OWNERSHIP: 'CARD_OWNERSHIP',
  PAYMENT_METHOD_OWNERSHIP: 'PAYMENT_METHOD_OWNERSHIP',
  PAYOUT_EVIDENCE: 'PAYOUT_EVIDENCE',
  MERCHANT_ONBOARDING: 'MERCHANT_ONBOARDING',
});

/** Assurance ladder (rank-aligned with NIST 800-63 IAL / eIDAS LoA). A gate passes when achieved >= required. */
const KycAssuranceLevel = freeze({
  NONE: 'NONE',
  NOT_PERFORMED: 'NOT_PERFORMED',
  LOW: 'LOW',
  SUBSTANTIAL: 'SUBSTANTIAL',
  HIGH: 'HIGH',
});

/**
 * Domains of the achieved assurance snapshot
 * (`session.decision.assuranceSnapshot.achieved`), each an assurance level.
 */
const KycAssuranceDomain = freeze({
  IDENTITY: 'identity_evidence_strength',
  DOCUMENT: 'document_authenticity_level',
  BIOMETRIC: 'possession_biometric_binding',
  AUTHORITATIVE: 'authoritative_source_level',
  ADDRESS: 'address_assurance',
  AML: 'aml_freshness',
  HUMAN_REVIEW: 'human_review_level',
});

/**
 * Webhook event types (same signed envelope as payment events). `data` always
 * carries `sessionId` and `externalCustomerId`; terminal events carry the
 * decision. A rescreen or screening hit on an approved session must revoke access.
 */
const KycEvents = freeze({
  SESSION_CREATED: 'kyc.session.created',
  SESSION_INITIATED: 'kyc.session.initiated',
  SESSION_EXPIRED: 'kyc.session.expired',
  SESSION_ABANDONED: 'kyc.session.abandoned',
  SESSION_CANCELLED: 'kyc.session.cancelled',
  DOCUMENT_RECEIVED: 'kyc.document.received',
  DOCUMENT_REJECTED: 'kyc.document.rejected',
  LIVENESS_COMPLETED: 'kyc.liveness.completed',
  PROCESSING_STARTED: 'kyc.processing.started',
  MANUAL_REVIEW_REQUIRED: 'kyc.manual_review.required',
  APPROVED: 'kyc.approved',
  REJECTED: 'kyc.rejected',
  RESCREEN_REQUIRED: 'kyc.rescreen.required',
  KYB_SESSION_CREATED: 'kyb.session.created',
  KYB_COMPANY_VERIFIED: 'kyb.company.verified',
  KYB_COMPANY_NOT_FOUND: 'kyb.company.not_found',
  KYB_UBO_PENDING: 'kyb.ubo.pending',
  KYB_RELATED_KYC_REQUIRED: 'kyb.related_kyc.required',
  KYB_RELATED_KYC_COMPLETED: 'kyb.related_kyc.completed',
  KYB_MANUAL_REVIEW_REQUIRED: 'kyb.manual_review.required',
  KYB_APPROVED: 'kyb.approved',
  KYB_REJECTED: 'kyb.rejected',
  SCREENING_MATCH_DETECTED: 'screening.match.detected',
  SCREENING_FALSE_POSITIVE_CLEARED: 'screening.false_positive.cleared',
  MONITORING_ALERT_CREATED: 'ongoing_monitoring.alert.created',
});

const KYC_EVENT_TYPES = freeze(Object.values(KycEvents));

/** Longest session lifetime `ttlMinutes` accepts (one day). */
const KYC_SESSION_TTL_MAX_MINUTES = 1440;

const KYC = '/api/v1/kyc';
const SESSION_FIELDS = [
  'externalCustomerId', 'customerMode', 'customer', 'jurisdiction', 'requiredDocumentTypes',
  'primaryDocumentType', 'evidencePurpose', 'ttlMinutes', 'idempotencyKey', 'evidenceContextJson',
];

const route = (method, path, extra = {}) => freeze({ method, path, stepUp: false, idempotencyKey: 'none', ...extra });

/** @type {Readonly<Record<string, object>>} */
const KYC_ROUTES = freeze({
  createSession: route('POST', `${KYC}/sessions`, { idempotencyKey: 'optional', required: ['subjectId', 'sessionType'], optional: SESSION_FIELDS }),
  getSession: route('GET', `${KYC}/sessions/:sessionId`),
  // The merchant list takes only these two; an unknown filter is a 400 on the gateway.
  listSessions: route('GET', `${KYC}/sessions`, { query: ['limit', 'cursor'] }),
  setJurisdiction: route('POST', `${KYC}/sessions/:sessionId/jurisdiction`, { required: ['jurisdiction'] }),
  setPrimaryDocument: route('POST', `${KYC}/sessions/:sessionId/primary-document`, { required: ['documentType'] }),
  uploadDocument: route('POST', `${KYC}/sessions/:sessionId/documents`, {
    required: ['documentType', 'fileBase64', 'mimeType'],
    optional: ['side', 'jurisdiction', 'metadataJson', 'idempotencyKey'],
  }),
  timeline: route('GET', `${KYC}/sessions/:sessionId/timeline`),
  submit: route('POST', `${KYC}/sessions/:sessionId/submit`),
  manualReview: route('POST', `${KYC}/sessions/:sessionId/manual-review`, { optional: ['reasonCode', 'reasonDetail'], optionalBody: true }),
  evidenceRequest: route('POST', `${KYC}/evidence-requests`, { idempotencyKey: 'optional', required: ['subjectId', 'sessionType'], optional: SESSION_FIELDS }),
  merchantPolicy: route('GET', `${KYC}/admin/merchant-policy`),
  updateMerchantPolicy: route('POST', `${KYC}/admin/merchant-policy`, { free: true }),
  rotateWebhookSecret: route('POST', `${KYC}/admin/merchant-policy/webhook-secret/rotate`),
  webhookOutbox: route('GET', `${KYC}/admin/webhook-outbox`, { query: ['limit', 'status'] }),
  retryWebhookEvent: route('POST', `${KYC}/admin/webhook-outbox/:eventId/retry`),
  erasureRequests: route('GET', `${KYC}/admin/erasure-requests`, { query: ['limit', 'status'] }),
});

/** True for `APPROVED`, `REJECTED`, `MANUAL_REVIEW`, `EXPIRED`, `ABANDONED`, `CANCELLED` (case-insensitive). */
function isKycSessionTerminal(status) {
  return typeof status === 'string' && KYC_SESSION_TERMINAL_STATES.includes(status.toUpperCase());
}

/** Rank on the assurance ladder: `HIGH` 3, `SUBSTANTIAL` 2, `LOW` 1, anything else 0. */
function kycAssuranceRank(level) {
  switch (typeof level === 'string' ? level.toUpperCase() : '') {
    case KycAssuranceLevel.HIGH: return 3;
    case KycAssuranceLevel.SUBSTANTIAL: return 2;
    case KycAssuranceLevel.LOW: return 1;
    default: return 0;
  }
}

/** True when `achieved` meets or exceeds `required`. */
function kycAssuranceMeets(achieved, required) {
  return kycAssuranceRank(achieved) >= kycAssuranceRank(required);
}

module.exports = {
  KycSessionType,
  KycSessionStatus,
  KYC_SESSION_TERMINAL_STATES,
  KycEvidencePurpose,
  KycAssuranceLevel,
  KycAssuranceDomain,
  KycEvents,
  KYC_EVENT_TYPES,
  KYC_SESSION_TTL_MAX_MINUTES,
  KYC_ROUTES,
  isKycSessionTerminal,
  kycAssuranceRank,
  kycAssuranceMeets,
};
