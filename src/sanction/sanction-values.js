'use strict';

/**
 * Sanctions screening — the merchant API surface, `/api/v1/sanction/*`.
 *
 * `SANCTION_ROUTES` is the single description of every route the SDK calls:
 * the HTTP method, the path template, the body fields the gateway forwards to
 * the sanction service and the query parameters it reads. The client checks a
 * call against it before sending, the PHP SDK's `Sanction\SanctionRoutes` is
 * the same table, and the Postman collection test reads it, so the three
 * cannot drift.
 *
 * Only routes an API key can reach are listed. Every route is behind
 * `BearerAuthGuard → PermissionsGuard → ProductGuard(SANCTION_SERVICE)`; a
 * key's permissions are capped by the sanction plan (`sanction:view_results`,
 * `sanction:override`, `sanction:view_reports`), so the screening, monitoring,
 * intelligence and deny-list routes below need `sanction:view_results`. The
 * bulk screening routes need `sanction:batch_screen` (writes; with an API key
 * also the `X-Actor-Id` header, `actorId: true`) or `sanction:batch_view`
 * (reads). Not listed, on purpose:
 *   - `GET /screening/:requestId/report` (PDF): panel session only;
 *   - `POST /blacklist`, the analyst decision, approval and assignment routes
 *     and `POST /intelligence/entity-resolution/run`: they need
 *     `sanction:add_list_entry`, `sanction:adjudicate` or `sanction:assign_case`,
 *     which an API key does not carry;
 *   - the list-source syncs and the adverse-media policy write: compliance
 *     operator routes, not a merchant integration.
 *
 * Source of truth: nest-payment-gateway
 *   apps/api-gateway/src/sanction/sanction.controller.ts (routes, permissions)
 *   apps/api-gateway/src/sanction/sanction.service.ts    (response shapes)
 *   libs/proto/sanction/sanction.proto                   (request fields)
 *   apps/api-gateway/src/sanction/batch/sanction-batch.controller.ts and
 *   sanction-batch-gateway.service.ts                    (bulk screening)
 */

const freeze = (value) => Object.freeze(value);

/** Risk domains a screening can be narrowed to (`riskDomains`). Omitted: every domain. */
const SanctionRiskDomain = freeze({
  SANCTIONS: 'sanctions',
  PEP: 'pep',
  RCA: 'rca',
  WANTED: 'wanted',
  REGULATORY: 'regulatory',
  DEBARMENT: 'debarment',
  OWNERSHIP: 'ownership',
  VESSEL: 'vessel',
  SECURITIES: 'securities',
});

/** Name-screening presets. Sent with `riskDomains`, their intersection is screened. */
const SanctionScreenMode = freeze({
  SANCTIONS_ONLY: 'sanctions_only',
  SANCTIONS_PEP: 'sanctions_pep',
  FULL_RISK: 'full_risk',
});

/** Wallet-screening depth; the wider modes add exposure and crypto-intelligence hits. */
const SanctionWalletScreenMode = freeze({
  WALLET_SANCTIONS: 'wallet_sanctions',
  WALLET_RISK: 'wallet_risk',
  WALLET_FULL_AML: 'wallet_full_aml',
});

const SanctionSubjectType = freeze({ PERSON: 'person', ORGANIZATION: 'organization' });

/**
 * How much of the requested scope a screening covered.
 *   COMPLETE: every requested risk domain was screened.
 *   PARTIAL:  some requested domain has no list (`uncoveredRiskDomains`,
 *             `uncoveredSources`); no match is clear only for what was screened.
 *   DEGRADED: the candidate search was limited; run the screening again.
 */
const SanctionCoverageStatus = freeze({ COMPLETE: 'COMPLETE', PARTIAL: 'PARTIAL', DEGRADED: 'DEGRADED' });

const SanctionHitType = freeze({ EXACT: 'exact', PROBABLE: 'probable', POSSIBLE: 'possible' });

/**
 * Why a screening's coverage is not `COMPLETE` (`coverageReasons`).
 * `JURISDICTION_LISTS_UNAVAILABLE` is informational: the country risk lists
 * could not be read, so the country was not assessed; the name result and
 * `coverageStatus` are unchanged.
 */
const SanctionCoverageReason = freeze({
  NO_APPLICABLE_DOMAIN: 'NO_APPLICABLE_DOMAIN',
  DOMAIN_NOT_PUBLISHED: 'DOMAIN_NOT_PUBLISHED',
  DATASET_NOT_PUBLISHED: 'DATASET_NOT_PUBLISHED',
  JURISDICTION_LISTS_UNAVAILABLE: 'JURISDICTION_LISTS_UNAVAILABLE',
});

/**
 * Country risk lists of name screening (`jurisdictionRisk`). The subject's
 * countries (`country`, `nationality`, `residenceCountry`,
 * `registrationCountry`) are compared with each list one by one.
 *   FATF_CALL_FOR_ACTION:         FATF high-risk jurisdictions subject to a call for action
 *                                 (effect REVIEW: turns an allow into a review);
 *   FATF_INCREASED_MONITORING:    FATF jurisdictions under increased monitoring (INFO);
 *   EU_HIGH_RISK_THIRD_COUNTRIES: EU high-risk third countries, Delegated Regulation
 *                                 (EU) 2016/1675 (INFO).
 * A country never blocks on its own.
 */
const SanctionJurisdictionListCode = freeze({
  FATF_CALL_FOR_ACTION: 'FATF_CALL_FOR_ACTION',
  FATF_INCREASED_MONITORING: 'FATF_INCREASED_MONITORING',
  EU_HIGH_RISK_THIRD_COUNTRIES: 'EU_HIGH_RISK_THIRD_COUNTRIES',
});

/** Effect of a country risk match (`jurisdictionRisk.effect` is the strongest; `NONE`: no match). */
const SanctionJurisdictionRiskEffect = freeze({ REVIEW: 'REVIEW', INFO: 'INFO', NONE: 'NONE' });

/**
 * Whether the country risk was assessed (`jurisdictionRisk.status`).
 *   ASSESSED:    at least one country was compared with the lists;
 *   NO_COUNTRY:  the request gave no country to compare;
 *   UNAVAILABLE: the lists could not be read; the country was not assessed.
 */
const SanctionJurisdictionRiskStatus = freeze({ ASSESSED: 'ASSESSED', NO_COUNTRY: 'NO_COUNTRY', UNAVAILABLE: 'UNAVAILABLE' });

/**
 * Why a website hit matched (`hits[].matchType`).
 *   EXACT_HOST:    the screened host is the listed host (score 100);
 *   PARENT_DOMAIN: the screened host is a subdomain of a listed host (score 80).
 */
const SanctionWebsiteMatchType = freeze({ EXACT_HOST: 'EXACT_HOST', PARENT_DOMAIN: 'PARENT_DOMAIN' });

/**
 * Bulk screening job states. `DRAFT → UPLOADED → VALIDATING → VALIDATED →
 * QUEUED → RUNNING → REPORTING → COMPLETED`; a job can also end `FAILED`
 * (see `failureCode`), `CANCELLED` or `ERASED`.
 */
const SanctionBatchStatus = freeze({
  DRAFT: 'DRAFT',
  UPLOADED: 'UPLOADED',
  VALIDATING: 'VALIDATING',
  VALIDATED: 'VALIDATED',
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  REPORTING: 'REPORTING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  ERASED: 'ERASED',
});

/** Decision of a bulk screening row or hit. */
const SanctionBatchDecision = freeze({ BLOCK: 'block', REVIEW: 'review', ALLOW: 'allow' });

/** Row status in the results (`status` filter). */
const SanctionBatchRowStatus = freeze({ SCREENED: 'SCREENED', INVALID: 'INVALID', ERROR: 'ERROR' });

/** Result tier: a hit on one of the job's headline groups, or on any other list in scope. */
const SanctionBatchTier = freeze({ HEADLINE: 'HEADLINE', OTHER: 'OTHER' });

/**
 * Downloadable report formats. `PDF` picks the language from `lang`, then the
 * `Accept-Language` header, then Turkish.
 */
const SanctionBatchReportFormat = freeze({
  PDF: 'pdf',
  PDF_TR: 'pdf_tr',
  PDF_EN: 'pdf_en',
  XLSX: 'xlsx',
  CSV: 'csv',
});

/** Fields a file column can be mapped to; also `identifier:<type>` (at most four). */
const SanctionBatchMappingField = freeze({
  NAME: 'name',
  SUBJECT_TYPE: 'subjectType',
  DATE_OF_BIRTH: 'dateOfBirth',
  COUNTRY: 'country',
  TCKN: 'tckn',
  VKN: 'vkn',
  PASSPORT: 'passport',
  CUSTOMER_REFERENCE: 'customerReference',
  /** Country risk only (ISO code or country name, resolved to the ISO code): a person's nationality. */
  NATIONALITY: 'nationality',
  /** Country risk only: a person's country of residence. */
  RESIDENCE_COUNTRY: 'residenceCountry',
  /** Country risk only: an organization's country of registration. */
  REGISTRATION_COUNTRY: 'registrationCountry',
});

/** Why a decision was reached for a row or hit. */
const SanctionBatchReasonCode = freeze({
  BLOCK_IDENTIFIER_MATCH: 'BLOCK_IDENTIFIER_MATCH',
  BLOCK_EXACT_NAME_DOB: 'BLOCK_EXACT_NAME_DOB',
  REVIEW_EXACT_NAME_UNCONFIRMED: 'REVIEW_EXACT_NAME_UNCONFIRMED',
  REVIEW_SIMILARITY: 'REVIEW_SIMILARITY',
  /** The subject's country is on the FATF call-for-action list (no hit made the row a review). */
  REVIEW_HIGH_RISK_JURISDICTION: 'REVIEW_HIGH_RISK_JURISDICTION',
  ALLOW_BELOW_THRESHOLD: 'ALLOW_BELOW_THRESHOLD',
});

/** Why a job ended `FAILED` (`failureCode`). */
const SanctionBatchFailureCode = freeze({
  INPUT_UNREADABLE: 'INPUT_UNREADABLE',
  INPUT_LIMIT_EXCEEDED: 'INPUT_LIMIT_EXCEEDED',
  NO_VALID_ROWS: 'NO_VALID_ROWS',
  LIST_STALE: 'LIST_STALE',
  PIN_LOST: 'PIN_LOST',
  COVERAGE_PARTIAL: 'COVERAGE_PARTIAL',
  COVERAGE_DEGRADED_RATE: 'COVERAGE_DEGRADED_RATE',
  ERROR_RATE_EXCEEDED: 'ERROR_RATE_EXCEEDED',
  INVARIANT_BROKEN: 'INVARIANT_BROKEN',
  REPORT_LEAK_BLOCKED: 'REPORT_LEAK_BLOCKED',
  INTERNAL: 'INTERNAL',
});

/** Why a row was not screened (`invalidReason`, `invalidByReason`). */
const SanctionBatchInvalidReason = freeze({
  NAME_EMPTY: 'NAME_EMPTY',
  NAME_TOO_LONG: 'NAME_TOO_LONG',
  SUBJECT_TYPE_INVALID: 'SUBJECT_TYPE_INVALID',
  DOB_INVALID: 'DOB_INVALID',
  COUNTRY_INVALID: 'COUNTRY_INVALID',
  TCKN_INVALID: 'TCKN_INVALID',
  VKN_INVALID: 'VKN_INVALID',
  IDENTIFIER_TOO_SHORT: 'IDENTIFIER_TOO_SHORT',
  IDENTIFIER_TYPE_INVALID: 'IDENTIFIER_TYPE_INVALID',
  TOO_MANY_IDENTIFIERS: 'TOO_MANY_IDENTIFIERS',
  CUSTOMER_REFERENCE_TOO_LONG: 'CUSTOMER_REFERENCE_TOO_LONG',
  ROW_UNREADABLE: 'ROW_UNREADABLE',
});

/** How the estimate was priced. */
const SanctionBatchPricingSource = freeze({
  PLAN_UNIT_FEE: 'PLAN_UNIT_FEE',
  UNPRICED: 'UNPRICED',
  UNLIMITED: 'UNLIMITED',
  NO_ACCESS: 'NO_ACCESS',
});

/**
 * Sanction webhook event types (same signed envelope as the other products).
 * The screening and monitoring events also fire from KYC's AML screening, so
 * reconcile them by the carried customer/session reference. The bulk
 * screening events carry `batchId`; their event id is `<type>:<batchId>`.
 */
const SanctionEvents = freeze({
  MATCH_DETECTED: 'screening.match.detected',
  FALSE_POSITIVE_CLEARED: 'screening.false_positive.cleared',
  MONITORING_ALERT_CREATED: 'ongoing_monitoring.alert.created',
  MONITORING_CLEAR: 'ongoing_monitoring.clear',
  /** A bulk screening job finished: `batchId, status, counts, scopeHash, resultsSha256, startedAt, finishedAt, expiresAt`. */
  BATCH_SCREENING_COMPLETED: 'sanction.batch_screening.completed',
  /** A bulk screening job failed: the completed payload plus `failureCode`. */
  BATCH_SCREENING_FAILED: 'sanction.batch_screening.failed',
  /** A bulk screening job's rows, results and reports were erased: `batchId, erasedAt, certificateSha256`. */
  BATCH_SCREENING_ERASED: 'sanction.batch_screening.erased',
  /**
   * A monitored subject's country was added to the FATF call-for-action list:
   * `monitoredEntityId, externalCustomerId?, subjectName, fields[], country, listCode,
   * listName, listDate, listVersionId, screeningRequestId, detectedAt, caseId, severity?`.
   * Event id `sanction.monitoring.jurisdiction_risk_found:<finding id>`.
   */
  MONITORING_JURISDICTION_RISK_FOUND: 'sanction.monitoring.jurisdiction_risk_found',
});

const PAGE_QUERY = ['limit', 'cursor'];
const BATCH = '/api/v1/sanction/batches';

/**
 * @typedef {object} SanctionRoute
 * @property {'GET'|'POST'|'DELETE'} method
 * @property {string} path         path template; `:name` segments are filled from arguments
 * @property {boolean} screening   a screening: the answer must be `status: "success"` to be read
 * @property {boolean} [actorId]   sends `X-Actor-Id` (the person acting; required with an API key)
 * @property {boolean} [idempotencyKey] sends an `Idempotency-Key`
 * @property {string[]} [required] body fields the call cannot do without
 * @property {string[]} [optional] other body fields the gateway forwards
 * @property {string[]} [anyOf]    at least one of these body fields must be present (a list: non-empty)
 * @property {string[]} [query]    accepted query parameters
 */

/** @type {Readonly<Record<string, SanctionRoute>>} */
const SANCTION_ROUTES = freeze({
  // Screening
  screenName: {
    method: 'POST', path: '/api/v1/sanction/screening/name', screening: true,
    required: ['name'],
    optional: [
      'subjectType', 'country', 'dateOfBirth', 'identifiers', 'riskDomains', 'mode', 'threshold', 'customerReference',
      'nationality', 'residenceCountry', 'registrationCountry',
    ],
  },
  screenWallet: {
    method: 'POST', path: '/api/v1/sanction/screening/wallet', screening: true,
    required: ['walletAddress'],
    optional: ['chain', 'mode', 'customerReference'],
  },
  screenWebsite: {
    method: 'POST', path: '/api/v1/sanction/screening/website', screening: true,
    required: ['website'],
    optional: ['customerReference'],
  },
  screenAccount: {
    method: 'POST', path: '/api/v1/sanction/screening/account', screening: true,
    required: ['accountValue', 'accountScheme'],
    optional: ['providerCode', 'productChannel', 'customerReference'],
  },
  screenTransaction: {
    method: 'POST', path: '/api/v1/sanction/screening/transaction', screening: true,
    required: [],
    optional: ['transactionType', 'direction', 'amount', 'currency', 'channel', 'occurredAt', 'parties', 'accounts', 'metadataJson'],
    // Neither: the sanction service holds the transaction as not screenable.
    anyOf: ['parties', 'accounts'],
  },
  screenPublicProcurementBan: {
    method: 'POST', path: '/api/v1/sanction/intelligence/public-procurement-ban', screening: true,
    required: [],
    optional: ['entityName', 'tckn', 'vkn', 'entityType', 'onlyActive', 'limit', 'customerReference', 'productChannel'],
    anyOf: ['entityName', 'tckn', 'vkn'],
  },
  screenAdverseMedia: {
    method: 'POST', path: '/api/v1/sanction/intelligence/adverse-media', screening: true,
    required: [],
    optional: ['entityName', 'entityType', 'tckn', 'vkn', 'countryCode', 'limit', 'onlyActive', 'customerReference', 'productChannel'],
  },
  evaluateBehavioralAlert: {
    method: 'POST', path: '/api/v1/sanction/intelligence/behavioral-alert', screening: true,
    required: [],
    optional: ['subjectReference', 'customerReference', 'productChannel', 'velocityScore', 'unusualPattern', 'countryRiskLevel', 'metadataJson'],
  },
  listScreeningHistory: {
    method: 'GET', path: '/api/v1/sanction/screening/history', screening: false,
    query: [...PAGE_QUERY],
  },

  // Ongoing monitoring
  registerMonitoring: {
    method: 'POST', path: '/api/v1/sanction/monitoring/register', screening: false,
    required: ['externalCustomerId'],
    optional: ['subjectType', 'profileJson', 'frequency', 'riskDomainScope'],
  },
  listMonitoringAlerts: {
    method: 'GET', path: '/api/v1/sanction/monitoring/alerts', screening: false,
    query: ['status', ...PAGE_QUERY, 'includeTotal'],
  },
  listMonitoredEntities: {
    method: 'GET', path: '/api/v1/sanction/monitoring/entities', screening: false,
    query: ['activeOnly', ...PAGE_QUERY, 'includeTotal'],
  },
  listMonitoringMatches: {
    method: 'GET', path: '/api/v1/sanction/monitoring/matches', screening: false,
    query: ['status', ...PAGE_QUERY],
  },
  getDatasetFreshness: {
    method: 'GET', path: '/api/v1/sanction/monitoring/dataset-freshness', screening: false,
  },

  // Entity intelligence
  searchEntities: {
    method: 'GET', path: '/api/v1/sanction/intelligence/entity-search', screening: false,
    query: ['q', 'limit'],
  },
  getEntityProfile: {
    method: 'GET', path: '/api/v1/sanction/intelligence/entity-profiles/:entityId', screening: false,
    query: ['screeningRequestId'],
  },
  getEntityGraph: {
    method: 'GET', path: '/api/v1/sanction/intelligence/entity-graph/:entityId', screening: false,
    query: ['depth'],
  },
  getIndirectExposure: {
    method: 'GET', path: '/api/v1/sanction/intelligence/indirect-exposure/:entityId', screening: false,
    query: ['maxDepth', 'entityIds'],
  },
  getOwnershipAggregation: {
    method: 'GET', path: '/api/v1/sanction/intelligence/ownership-aggregation/:entityId', screening: false,
    query: ['depth', 'entityIds'],
  },

  // Your own deny list (read; adding an entry is not an API-key route)
  listBlacklistEntries: {
    method: 'GET', path: '/api/v1/sanction/blacklist', screening: false,
    query: [...PAGE_QUERY],
  },

  // Bulk screening. Writes need `sanction:batch_screen` and, with an API key,
  // `X-Actor-Id`; reads need `sanction:batch_view` (or `sanction:batch_screen`).
  listCatalog: {
    method: 'GET', path: '/api/v1/sanction/lists', screening: false,
    query: ['riskDomain'],
  },
  createBatch: {
    method: 'POST', path: BATCH, screening: false, actorId: true, idempotencyKey: true,
    required: ['name'],
    optional: ['retentionDays', 'defaultSubjectType', 'listScope', 'headlineGroups'],
  },
  createBatchUploadSession: {
    method: 'POST', path: `${BATCH}/:batchId/upload-session`, screening: false, actorId: true,
    required: ['fileName', 'contentType', 'bytes', 'sha256'],
    optional: [],
  },
  completeBatchUpload: {
    method: 'POST', path: `${BATCH}/:batchId/upload-complete`, screening: false, actorId: true,
    required: ['uploadId', 'parts'],
    optional: [],
  },
  appendBatchRows: {
    method: 'POST', path: `${BATCH}/:batchId/rows`, screening: false, actorId: true,
    required: ['chunkNo', 'rows'],
    optional: [],
  },
  setBatchColumnMapping: {
    method: 'POST', path: `${BATCH}/:batchId/column-mapping`, screening: false, actorId: true,
    required: ['mapping'],
    optional: ['defaultSubjectType'],
  },
  getBatchValidation: {
    method: 'GET', path: `${BATCH}/:batchId/validation`, screening: false,
  },
  getBatchEstimate: {
    method: 'GET', path: `${BATCH}/:batchId/estimate`, screening: false,
  },
  submitBatch: {
    method: 'POST', path: `${BATCH}/:batchId/submit`, screening: false, actorId: true,
    required: ['confirmEstimate', 'estimateAmountMinor'],
    optional: [],
  },
  cancelBatch: {
    method: 'POST', path: `${BATCH}/:batchId/cancel`, screening: false, actorId: true,
    required: [],
    optional: ['reason'],
  },
  listBatches: {
    method: 'GET', path: BATCH, screening: false,
    query: [...PAGE_QUERY, 'status'],
  },
  getBatch: {
    method: 'GET', path: `${BATCH}/:batchId`, screening: false,
  },
  listBatchResults: {
    method: 'GET', path: `${BATCH}/:batchId/results`, screening: false,
    query: [...PAGE_QUERY, 'decision', 'tier', 'group', 'listId', 'basis', 'customerReference', 'status'],
  },
  getBatchResultRow: {
    method: 'GET', path: `${BATCH}/:batchId/results/:rowNo`, screening: false,
  },
  getBatchReportUrl: {
    method: 'GET', path: `${BATCH}/:batchId/reports/:format`, screening: false,
    query: ['lang'],
  },
  eraseBatch: {
    method: 'DELETE', path: `${BATCH}/:batchId`, screening: false, actorId: true,
    required: [],
    optional: ['reason'],
  },
  getBatchErasureCertificate: {
    method: 'GET', path: `${BATCH}/:batchId/erasure-certificate`, screening: false,
  },
});

/**
 * Fields of the nested lists and objects, checked element by element (the
 * proto drops anything else). A key names the route, then each field on the
 * way down: `appendBatchRows.rows.identifiers` is the identifiers of a row.
 * A plain object (`createBatch.listScope`) is checked as one element.
 */
const SANCTION_NESTED_FIELDS = freeze({
  'screenName.identifiers': freeze({ required: ['type', 'value'], optional: [] }),
  'screenTransaction.parties': freeze({
    required: ['name'],
    optional: ['role', 'subjectType', 'countryCode', 'customerId', 'dateOfBirth', 'nationalId'],
  }),
  'screenTransaction.accounts': freeze({ required: ['accountType', 'value'], optional: ['role', 'providerCode', 'chain'] }),
  'createBatch.listScope': freeze({ object: true, required: [], optional: ['riskDomain', 'listIds', 'excludeListIds'] }),
  'createBatch.headlineGroups': freeze({ required: ['id', 'listIds'], optional: ['labelTr', 'labelEn'] }),
  'completeBatchUpload.parts': freeze({ required: ['partNo', 'etag'], optional: [] }),
  'appendBatchRows.rows': freeze({
    required: ['name'],
    optional: [
      'subjectType', 'dateOfBirth', 'country', 'identifiers', 'customerReference',
      'nationality', 'residenceCountry', 'registrationCountry',
    ],
  }),
  'appendBatchRows.rows.identifiers': freeze({ required: ['type', 'value'], optional: [] }),
});

/** Value sets checked before sending; the sanction service refuses anything else with 400. */
const SANCTION_VALUE_SETS = freeze({
  'screenName.riskDomains': Object.values(SanctionRiskDomain),
  'screenName.mode': Object.values(SanctionScreenMode),
  'screenName.subjectType': Object.values(SanctionSubjectType),
  'screenWallet.mode': Object.values(SanctionWalletScreenMode),
  'registerMonitoring.subjectType': Object.values(SanctionSubjectType),
  'registerMonitoring.riskDomainScope': Object.values(SanctionRiskDomain),
  'createBatch.defaultSubjectType': Object.values(SanctionSubjectType),
  'appendBatchRows.rows.subjectType': Object.values(SanctionSubjectType),
  'setBatchColumnMapping.defaultSubjectType': Object.values(SanctionSubjectType),
});

/**
 * Whether a screening answer can be read as "nothing found".
 *
 * True only when the answer has no match or hit of any kind and, when it
 * reports coverage, its `coverageStatus` is `COMPLETE`. A `PARTIAL` or
 * `DEGRADED` screening, a replay without coverage (`null`), a wallet held by
 * a listed party, a matched procurement ban, a transaction that needs a case
 * or a blocking decision is never clear. A failed screening (HTTP 503,
 * `status: "failure"`) never reaches this function: the client throws.
 *
 * Account and adverse-media screening do not report coverage; for them the
 * hits and flags decide.
 *
 * @param {object} result the `data` a screening method returned
 * @returns {boolean}
 */
function isClearScreening(result) {
  if (!result || typeof result !== 'object') return false;
  for (const key of ['matches', 'hits', 'publicationHits']) {
    if (Array.isArray(result[key]) && result[key].length > 0) return false;
  }
  if (result.isSanctioned === true || result.isBlacklisted === true || result.matched === true || result.caseRequired === true) {
    return false;
  }
  const decision = typeof result.decision === 'string' ? result.decision.toLowerCase() : '';
  if (['block', 'blocked', 'reject', 'rejected', 'review', 'hit', 'escalate'].includes(decision)) return false;
  if (Object.prototype.hasOwnProperty.call(result, 'coverageStatus')) {
    return result.coverageStatus === SanctionCoverageStatus.COMPLETE;
  }
  return true;
}

module.exports = {
  SanctionRiskDomain,
  SanctionScreenMode,
  SanctionWalletScreenMode,
  SanctionSubjectType,
  SanctionCoverageStatus,
  SanctionHitType,
  SanctionCoverageReason,
  SanctionJurisdictionListCode,
  SanctionJurisdictionRiskEffect,
  SanctionJurisdictionRiskStatus,
  SanctionWebsiteMatchType,
  SanctionBatchStatus,
  SanctionBatchDecision,
  SanctionBatchRowStatus,
  SanctionBatchTier,
  SanctionBatchReportFormat,
  SanctionBatchMappingField,
  SanctionBatchReasonCode,
  SanctionBatchFailureCode,
  SanctionBatchInvalidReason,
  SanctionBatchPricingSource,
  SanctionEvents,
  SANCTION_ROUTES,
  SANCTION_NESTED_FIELDS,
  SANCTION_VALUE_SETS,
  isClearScreening,
};
