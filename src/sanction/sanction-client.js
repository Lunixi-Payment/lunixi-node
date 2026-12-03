'use strict';

const crypto = require('node:crypto');
const { ConfigurationError, ApiError } = require('../errors');
const {
  SANCTION_ROUTES,
  SANCTION_NESTED_FIELDS,
  SANCTION_VALUE_SETS,
  SanctionBatchReportFormat,
} = require('./sanction-values');
const { openUploadSource, requireUploadSession, putPart } = require('./sanction-batch-upload');

/** `X-Actor-Id`: the person acting for your organization (1–64 chars, no `:`). */
const ACTOR_ID_PATTERN = /^[A-Za-z0-9._@+-]{1,64}$/;
/** Printable ASCII without spaces; the gateway keeps the first 160 characters. */
const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{8,160}$/;
/**
 * The optional `Idempotency-Key` of the screenings (name, wallet, website,
 * account, public procurement ban): 8–120 printable ASCII characters without
 * spaces (400 `sanction.idempotency_key.invalid` otherwise).
 */
const SCREENING_IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{8,120}$/;
const MINOR_PATTERN = /^(0|[1-9][0-9]*)$/;
const REPORT_LANGUAGES = ['tr', 'en'];

/**
 * Sanctions screening — `/api/v1/sanction/*`, `client.sanction`.
 *
 * Calls carry the access token minted from your API key (no per-request
 * signature). The key needs the `SANCTION_SERVICE` product and the
 * `sanction:view_results` permission (403 otherwise).
 *
 * Screening returns matches, not verdicts: the decision is yours. Read a
 * result with `isClearScreening(result)`: an empty match list is clear only
 * when `coverageStatus` is `COMPLETE`. When the screening cannot run (no list
 * publication can be pinned) the gateway answers 503 and the call throws a
 * `ServiceUnavailableError`; it never comes back as an empty result.
 *
 * Responses are the gateway envelope's `data`, unwrapped. The top-level
 * envelope `requestId` is the HTTP request's id; the screening's own id is
 * `screeningRequestId` (name screening). List calls return
 * `{ items, nextCursor, hasMore, totalCount, raw }`.
 *
 * The name, wallet, website, account, transaction and public procurement ban screenings
 * take an optional second argument `{ idempotencyKey }`, sent as the
 * `Idempotency-Key` header (8–120 printable ASCII characters); nothing is sent
 * without it.
 *
 * Bulk screening (`/api/v1/sanction/batches`) screens a whole customer file
 * or many API rows as one job and produces signed reports. Its writes need
 * `sanction:batch_screen` and take `{ actorId }`: sent as `X-Actor-Id`, the
 * person in your organization acting (required with an API key; 1–64
 * characters of letters, digits and `. _ @ + -`). Its reads need
 * `sanction:batch_view`. Heavy writes may answer 503
 * `sanction.batch.capacity_busy`: the `ServiceUnavailableError` carries
 * `retryAfter` (seconds).
 */
class SanctionClient {
  constructor(api) {
    this.api = api;
  }

  // ── Screening ─────────────────────────────────────────────────────────────

  /**
   * Person or organization: `{ name, subjectType?, country?, dateOfBirth?,
   * identifiers?, riskDomains?, mode?, threshold?, customerReference?,
   * nationality?, residenceCountry?, registrationCountry? }`.
   *
   * `nationality` and `residenceCountry` (a person) and `registrationCountry`
   * (an organization) are ISO 3166-1 alpha-2 codes read only by the country
   * risk lists, never by name matching; the answer's `jurisdictionRisk`
   * reports them. A field that does not apply to the subject type is refused with 400 `sanction.screen_name.failed`,
   * details.issues[].code `FIELD_NOT_APPLICABLE_FOR_SUBJECT_TYPE`; an invalid code likewise
   * (`NATIONALITY_INVALID`, `RESIDENCE_COUNTRY_INVALID`,
   * `REGISTRATION_COUNTRY_INVALID`). A country on the FATF call-for-action
   * list turns an `allow` into a `review` (`REVIEW_HIGH_RISK_JURISDICTION`);
   * a country never blocks on its own.
   */
  async screenName(request, { idempotencyKey } = {}) {
    return unwrapScreening(await invoke(this.api, 'screenName', { screeningKey: idempotencyKey }, request));
  }

  /** Crypto wallet address (exact match against the listed addresses). */
  async screenWallet(request, { idempotencyKey } = {}) {
    return unwrapScreening(await invoke(this.api, 'screenWallet', { screeningKey: idempotencyKey }, request));
  }

  /**
   * Website or host against the websites of the active list publication (e.g.
   * the SPK access-ban decisions): `{ website, customerReference? }`. The host
   * is compared in canonical form (lower case, punycode, no `www.`, port or
   * path): a hit is the listed host itself (`EXACT_HOST`) or a subdomain of it
   * (`PARENT_DOMAIN`). The registered domain is not derived, so a listed
   * subdomain does not match its parent. The decision is `review` or `allow`,
   * never a block. `website` is at most 2048 characters.
   *
   * @param {{website: string, customerReference?: string}} request
   * @param {{idempotencyKey?: string}} [options] sent as `Idempotency-Key` (8–120 characters)
   */
  async screenWebsite(request, { idempotencyKey } = {}) {
    return unwrapScreening(await invoke(this.api, 'screenWebsite', { screeningKey: idempotencyKey }, request));
  }

  /** Bank account / IBAN against your own deny list and account risk data (no list publication). */
  async screenAccount(request, { idempotencyKey } = {}) {
    return unwrapScreening(await invoke(this.api, 'screenAccount', { screeningKey: idempotencyKey }, request));
  }

  /** Every party and account of a transaction, against one list publication. */
  async screenTransaction(request, { idempotencyKey } = {}) {
    return unwrapScreening(await invoke(this.api, 'screenTransaction', { screeningKey: idempotencyKey }, request));
  }

  /**
   * Public procurement debarment lists, by name and TCKN/VKN. The Turkish KİK
   * list is not published, so `coverageStatus` is `PARTIAL` and
   * `uncoveredSources` names it: no match is not a clean result for it.
   */
  async screenPublicProcurementBan(request, { idempotencyKey } = {}) {
    return unwrapScreening(await invoke(this.api, 'screenPublicProcurementBan', { screeningKey: idempotencyKey }, request));
  }

  /** Adverse media. Runs only when your adverse-media policy is enabled. */
  async screenAdverseMedia(request) {
    return unwrapScreening(await invoke(this.api, 'screenAdverseMedia', {}, request));
  }

  /** Behavioural risk signal evaluation. */
  async evaluateBehavioralAlert(request) {
    return unwrapScreening(await invoke(this.api, 'evaluateBehavioralAlert', {}, request));
  }

  /** Earlier screenings (audit trail), newest first. */
  async listScreeningHistory(filters = {}) {
    return toPage(await invoke(this.api, 'listScreeningHistory', { query: filters }));
  }

  async *iterateScreeningHistory(filters = {}) {
    yield* paginate((pageFilters) => this.listScreeningHistory(pageFilters), filters);
  }

  // ── Ongoing monitoring ────────────────────────────────────────────────────

  /**
   * Registers a subject for ongoing monitoring; returns `{ monitoredEntityId }`.
   * `profile` (an object: name, dateOfBirth, country, identifiers…) is sent as
   * `profileJson`; pass one of the two.
   */
  async registerMonitoring(request = {}) {
    const { profile, ...rest } = request;
    if (profile !== undefined && rest.profileJson !== undefined) {
      throw new ConfigurationError('registerMonitoring takes profile or profileJson, not both.');
    }
    const body = profile === undefined ? rest : { ...rest, profileJson: JSON.stringify(profile) };
    return unwrap(await invoke(this.api, 'registerMonitoring', {}, body));
  }

  /** New-match alerts raised by monitoring; `status` narrows (e.g. `open`). */
  async listMonitoringAlerts(filters = {}) {
    return toPage(await invoke(this.api, 'listMonitoringAlerts', { query: filters }));
  }

  async *iterateMonitoringAlerts(filters = {}) {
    yield* paginate((pageFilters) => this.listMonitoringAlerts(pageFilters), filters);
  }

  /** Monitored subjects; `activeOnly` defaults to `true` on the gateway. */
  async listMonitoredEntities(filters = {}) {
    return toPage(await invoke(this.api, 'listMonitoredEntities', { query: filters }));
  }

  async *iterateMonitoredEntities(filters = {}) {
    yield* paginate((pageFilters) => this.listMonitoredEntities(pageFilters), filters);
  }

  /** Matches raised by monitoring. */
  async listMonitoringMatches(filters = {}) {
    return toPage(await invoke(this.api, 'listMonitoringMatches', { query: filters }));
  }

  async *iterateMonitoringMatches(filters = {}) {
    yield* paginate((pageFilters) => this.listMonitoringMatches(pageFilters), filters);
  }

  /**
   * Freshness of the source lists: `{ manifest }`. A manifest that could not be
   * produced comes back as `status: "failure"` and throws.
   */
  async getDatasetFreshness() {
    return unwrapScreening(await invoke(this.api, 'getDatasetFreshness'));
  }

  // ── Entity intelligence ───────────────────────────────────────────────────

  /** `{ q, limit? }` — entity search by name. */
  async searchEntities(filters = {}) {
    return unwrap(await invoke(this.api, 'searchEntities', { query: filters }));
  }

  /** Entity risk profile; pass `screeningRequestId` to read it on that screening's publication. */
  async getEntityProfile(entityId, { screeningRequestId } = {}) {
    return unwrap(await invoke(this.api, 'getEntityProfile', { entityId, query: compact({ screeningRequestId }) }));
  }

  /** Relationship graph, `depth` 1–3. */
  async getEntityGraph(entityId, { depth } = {}) {
    return unwrap(await invoke(this.api, 'getEntityGraph', { entityId, query: compact({ depth }) }));
  }

  /** Indirect exposure paths; `entityIds` are the records of a merged match. */
  async getIndirectExposure(entityId, { maxDepth, entityIds } = {}) {
    return unwrap(await invoke(this.api, 'getIndirectExposure', { entityId, query: compact({ maxDepth, entityIds: idList(entityIds) }) }));
  }

  /** Ownership aggregation (50% rule); `entityIds` are the records of a merged match. */
  async getOwnershipAggregation(entityId, { depth, entityIds } = {}) {
    return unwrap(await invoke(this.api, 'getOwnershipAggregation', { entityId, query: compact({ depth, entityIds: idList(entityIds) }) }));
  }

  // ── Deny list ─────────────────────────────────────────────────────────────

  /** Your own deny-list entries (read only with an API key). */
  async listBlacklistEntries(filters = {}) {
    return toPage(await invoke(this.api, 'listBlacklistEntries', { query: filters }));
  }

  async *iterateBlacklistEntries(filters = {}) {
    yield* paginate((pageFilters) => this.listBlacklistEntries(pageFilters), filters);
  }

  // ── Bulk screening ────────────────────────────────────────────────────────

  /**
   * The lists a bulk screening job can cover: `{ lists: [{ listId, listName,
   * authority, country, riskDomain, defaultGroup, inDefaultScope }] }`.
   * `riskDomain` narrows (e.g. `sanctions`).
   */
  async listCatalog({ riskDomain } = {}) {
    return unwrap(await invoke(this.api, 'listCatalog', { query: compact({ riskDomain }) }));
  }

  /**
   * Creates a job (`DRAFT`): `{ name, retentionDays?, defaultSubjectType?,
   * listScope?, headlineGroups? }`. `retentionDays` is 1–90 (default 30);
   * `listScope` is `{ riskDomain: 'sanctions' }` or `{ listIds }`, with
   * `excludeListIds`; `headlineGroups` are `[{ id, labelTr, labelEn, listIds }]`.
   * Resolves with `{ batch }`.
   *
   * `idempotencyKey` (8–160 printable characters) makes a retry return the
   * same job; reuse it when you retry the same creation. When omitted the SDK
   * sends a random key, so its own retries cannot open a second job. One
   * merchant has at most one active job (409 `sanction.batch.active_exists`).
   *
   * @param {object} request
   * @param {{actorId: string, idempotencyKey?: string}} options
   */
  async createBatch(request, { actorId, idempotencyKey } = {}) {
    const key = idempotencyKey === undefined || idempotencyKey === null ? `sanction-batch-${crypto.randomUUID()}` : idempotencyKey;
    return unwrap(await invoke(this.api, 'createBatch', { actorId, idempotencyKey: key }, request));
  }

  /**
   * Adds API rows to a `DRAFT` job: `{ chunkNo, rows }`, `chunkNo` 0–99 and at
   * most 5000 rows per chunk, each `{ name, subjectType?, dateOfBirth?,
   * country?, identifiers?: [{ type, value }], customerReference? }` (a row
   * without `subjectType` takes the job's `defaultSubjectType`). Rows are
   * validated as they are added. Sending the same chunk again with the same
   * rows changes nothing; different rows under a sent `chunkNo` are 409
   * `sanction.batch.chunk_conflict`. Resolves with `{ accepted, rowCount }`.
   */
  async appendBatchRows(batchId, { chunkNo, rows } = {}, { actorId } = {}) {
    return unwrap(await invoke(this.api, 'appendBatchRows', { batchId, actorId }, { chunkNo, rows }));
  }

  /**
   * File upload, step 1: `{ fileName, contentType, bytes, sha256 }` for a
   * `.csv` or `.xlsx` file of at most 200 MB (`sha256` in hex). Resolves with
   * `{ uploadId, partSize, expiresAt, parts: [{ partNo, url, bytes, expiresAt }] }`;
   * PUT each part's `bytes` to its `url` (the storage host, not the gateway:
   * no access token) and keep each answer's `ETag`. `uploadBatchFile()` runs
   * the whole upload.
   */
  async createBatchUploadSession(batchId, { fileName, contentType, bytes, sha256 } = {}, { actorId } = {}) {
    return unwrap(await invoke(this.api, 'createBatchUploadSession', { batchId, actorId }, { fileName, contentType, bytes, sha256 }));
  }

  /**
   * File upload, last step: `{ uploadId, parts: [{ partNo, etag }] }`. The
   * stored file must have the declared size and sha256. Resolves with
   * `{ batch, columns, suggestedMapping, unmappedColumns, warnings }`; confirm
   * the mapping with `setBatchColumnMapping()`.
   */
  async completeBatchUpload(batchId, { uploadId, parts } = {}, { actorId } = {}) {
    return unwrap(await invoke(this.api, 'completeBatchUpload', { batchId, actorId }, { uploadId, parts }));
  }

  /**
   * Uploads a `.csv` or `.xlsx` file in one call: computes its sha256, opens
   * the upload session, PUTs every part to its signed URL and completes the
   * upload. `file` is a path, a Buffer / Uint8Array / ArrayBuffer or a
   * readable stream (read to the end first); `fileName` defaults to the
   * path's base name and its extension decides how the file is read;
   * `contentType` defaults from the extension. Resolves with what
   * `completeBatchUpload()` returns.
   *
   * The PUTs go straight to the storage host with only the body and its
   * `Content-Length`; the access token never goes there. A failed PUT is not
   * retried: it rejects with an `ApiError` carrying the storage host's HTTP
   * status (and its error code, e.g. `AccessDenied` once the URLs expired).
   * Call `uploadBatchFile()` again: a new session replaces the open one.
   *
   * @param {string} batchId
   * @param {{file: string|Buffer|Uint8Array|ArrayBuffer|AsyncIterable<Buffer>, fileName?: string, contentType?: string}} upload
   * @param {{actorId: string}} options
   */
  async uploadBatchFile(batchId, { file, fileName, contentType } = {}, { actorId } = {}) {
    const actor = toActorId(actorId);
    const source = await openUploadSource({ file, fileName, contentType });
    try {
      const session = requireUploadSession(
        await this.createBatchUploadSession(batchId, source.declaration, { actorId: actor }),
        source.bytes,
      );
      const parts = [];
      let offset = 0;
      for (const part of session.parts) {
        const body = await source.read(offset, part.bytes);
        parts.push({ partNo: part.partNo, etag: await putPart(this.api.config, part, body) });
        offset += part.bytes;
      }
      return await this.completeBatchUpload(batchId, { uploadId: session.uploadId, parts }, { actorId: actor });
    } finally {
      await source.close();
    }
  }

  /**
   * Confirms which file column is which field: `{ mapping: { '<column
   * header>': '<field>' }, defaultSubjectType? }`. Fields: `name` (required),
   * `subjectType`, `dateOfBirth`, `country`, `tckn`, `vkn`, `passport`,
   * `customerReference` and at most four `identifier:<type>`
   * (`SanctionBatchMappingField`). Resolves with `{ batch }` (`VALIDATING`);
   * the file is then validated in the background.
   */
  async setBatchColumnMapping(batchId, { mapping, defaultSubjectType } = {}, { actorId } = {}) {
    if (mapping === null || typeof mapping !== 'object' || Array.isArray(mapping)) {
      throw new ConfigurationError('mapping must be an object of column header to field.');
    }
    return unwrap(await invoke(this.api, 'setBatchColumnMapping', { batchId, actorId }, { mapping, defaultSubjectType }));
  }

  /**
   * Validation summary: `{ status, counts, invalidByReason, samples }`;
   * `samples` (at most 100) carry `rowNo` and `reason`, never a value.
   */
  async getBatchValidation(batchId) {
    return unwrap(await invoke(this.api, 'getBatchValidation', { batchId }));
  }

  /**
   * What the job will cost: `{ estimateRows, estimateAmountMinor,
   * unitFeeMinor, currency, pricingSource }`. `estimateAmountMinor` is an
   * integer string in minor units; invalid rows are not billed.
   */
  async getBatchEstimate(batchId) {
    return unwrap(await invoke(this.api, 'getBatchEstimate', { batchId }));
  }

  /**
   * Queues the job, confirming the estimate you showed: pass the
   * `estimateAmountMinor` of `getBatchEstimate()` (or the estimate itself).
   * A price or row count that changed since is 409
   * `sanction.batch.estimate_mismatch`: read the estimate again. Resolves
   * with `{ batch }` (`QUEUED`).
   */
  async submitBatch(batchId, { estimateAmountMinor } = {}, { actorId } = {}) {
    if (typeof estimateAmountMinor !== 'string' || !MINOR_PATTERN.test(estimateAmountMinor)) {
      throw new ConfigurationError('estimateAmountMinor must be the estimate\'s integer string in minor units (e.g. "15000").');
    }
    return unwrap(await invoke(this.api, 'submitBatch', { batchId, actorId }, { confirmEstimate: true, estimateAmountMinor }));
  }

  /**
   * Cancels the job: `{ reason? }`. Rows screened before the cancellation
   * stay billed. Resolves with `{ batch, note }`.
   */
  async cancelBatch(batchId, { reason } = {}, { actorId } = {}) {
    return unwrap(await invoke(this.api, 'cancelBatch', { batchId, actorId }, { reason }));
  }

  /** Your jobs, newest first; `status` (one or a list) narrows. */
  async listBatches(filters = {}) {
    return toPage(await invoke(this.api, 'listBatches', { query: { ...filters, status: csv(filters.status) } }));
  }

  async *iterateBatches(filters = {}) {
    yield* paginate((pageFilters) => this.listBatches(pageFilters), filters);
  }

  /** One job: `{ batch }`. */
  async getBatch(batchId) {
    return unwrap(await invoke(this.api, 'getBatch', { batchId }));
  }

  /**
   * Result rows (without their hits). Filters: `decision` (`block`,
   * `review`, `allow`; one or a list), `tier` (`HEADLINE`, `OTHER`), `group`
   * (a headline group id), `listId`, `basis: 'LINKED'`, `customerReference`,
   * `status` (`SCREENED`, `INVALID`, `ERROR`; one or a list), `limit`, `cursor`.
   */
  async listBatchResults(batchId, filters = {}) {
    const query = { ...filters, decision: csv(filters.decision), status: csv(filters.status) };
    return toPage(await invoke(this.api, 'listBatchResults', { batchId, query }));
  }

  async *iterateBatchResults(batchId, filters = {}) {
    yield* paginate((pageFilters) => this.listBatchResults(batchId, pageFilters), filters);
  }

  /** One result row with its hits: `{ row }`. `rowNo` starts at 1. */
  async getBatchResultRow(batchId, rowNo) {
    const value = typeof rowNo === 'string' && /^[1-9][0-9]*$/.test(rowNo) ? Number(rowNo) : rowNo;
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new ConfigurationError(`rowNo must be a positive integer; got ${JSON.stringify(rowNo)}.`);
    }
    return unwrap(await invoke(this.api, 'getBatchResultRow', { batchId, rowNo: String(value) }));
  }

  /**
   * A signed download URL for a report: `{ url, expiresAt, sha256, bytes,
   * fileName }`, valid for 300 seconds. `format` is `pdf`, `pdf_tr`, `pdf_en`,
   * `xlsx` or `csv` (`SanctionBatchReportFormat`); `lang` (`tr`, `en`) picks
   * the language of `pdf`. Not ready yet: 409 `sanction.batch.report_not_ready`.
   */
  async getBatchReportUrl(batchId, format, { lang } = {}) {
    const formats = Object.values(SanctionBatchReportFormat);
    if (!formats.includes(format)) {
      throw new ConfigurationError(`format must be one of ${formats.join(', ')}; got ${JSON.stringify(format)}.`);
    }
    if (lang !== undefined && lang !== null && !REPORT_LANGUAGES.includes(lang)) {
      throw new ConfigurationError(`lang must be one of ${REPORT_LANGUAGES.join(', ')}; got ${JSON.stringify(lang)}.`);
    }
    return unwrap(await invoke(this.api, 'getBatchReportUrl', { batchId, format, query: compact({ lang }) }));
  }

  /**
   * Erases the job's rows, results and reports now (otherwise they are erased
   * when `retentionDays` runs out): `{ reason? }`. Resolves with
   * `{ certificate }`, the erasure certificate.
   */
  async eraseBatch(batchId, { reason } = {}, { actorId } = {}) {
    return unwrap(await invoke(this.api, 'eraseBatch', { batchId, actorId }, { reason }));
  }

  /** The erasure certificate of an erased job: `{ certificate }` (with `pdfUrl`). */
  async getBatchErasureCertificate(batchId) {
    return unwrap(await invoke(this.api, 'getBatchErasureCertificate', { batchId }));
  }
}

/**
 * Sends one route of `SANCTION_ROUTES`. The body and query are checked against
 * the route before anything leaves the process: an unknown field, a missing
 * required field, a value outside its set or an unknown filter is a
 * `ConfigurationError`, not a silently dropped field.
 */
async function invoke(api, routeName, params = {}, body = undefined) {
  const route = SANCTION_ROUTES[routeName];
  const options = {};
  if (route.actorId) options.actorId = toActorId(params.actorId);
  if (route.idempotencyKey) options.idempotencyKey = toIdempotencyKey(params.idempotencyKey);
  else if (params.screeningKey !== undefined && params.screeningKey !== null) {
    options.idempotencyKey = toScreeningIdempotencyKey(params.screeningKey);
  }
  const path = fillPath(route.path, params);
  const query = params.query ? pickQuery(routeName, route, params.query) : undefined;
  const payload = route.method === 'GET' ? null : checkBody(routeName, route, body ?? {});
  if (query && Object.keys(query).length > 0) options.query = query;
  return api.request(route.method, path, payload, options);
}

/** Validates the `X-Actor-Id` value; returns it trimmed. */
function toActorId(actorId) {
  const value = typeof actorId === 'string' ? actorId.trim() : '';
  if (!ACTOR_ID_PATTERN.test(value)) {
    throw new ConfigurationError(
      'actorId (X-Actor-Id) is required: the person in your organization acting, 1-64 characters of letters, digits and . _ @ + -',
    );
  }
  return value;
}

function toIdempotencyKey(key) {
  const value = typeof key === 'string' ? key.trim() : '';
  if (!IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new ConfigurationError('Idempotency-Key must be 8-160 printable ASCII characters without spaces.');
  }
  return value;
}

/** The optional key of a screening: 8–120 printable ASCII characters, checked before sending. */
function toScreeningIdempotencyKey(key) {
  const value = typeof key === 'string' ? key.trim() : '';
  if (!SCREENING_IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new ConfigurationError('Idempotency-Key of a screening must be 8-120 printable ASCII characters without spaces.');
  }
  return value;
}

/** One value or a list, sent comma-separated (the gateway splits it). */
function csv(value) {
  if (value === undefined || value === null) return undefined;
  const values = (Array.isArray(value) ? value : [value]).map((entry) => String(entry).trim()).filter(Boolean);
  return values.length > 0 ? values.join(',') : undefined;
}

function fillPath(template, params) {
  return template.replace(/:([A-Za-z]+)/g, (_, name) => {
    const value = params[name];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new ConfigurationError(`${name} is required.`);
    }
    return encodeURIComponent(value.trim());
  });
}

function checkBody(routeName, route, body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ConfigurationError(`${routeName} body must be an object.`);
  }
  const plain = fields(routeName, typeof body.toJSON === 'function' ? body.toJSON() : body, route.required || [], route.optional || []);
  if (route.anyOf && !route.anyOf.some((key) => present(plain[key]))) {
    throw new ConfigurationError(`${routeName} requires at least one of ${route.anyOf.join(', ')}.`);
  }
  return checkNested(routeName, routeName, plain);
}

/**
 * Checks the nested lists / objects and the value sets of one level. `spec`
 * is the table key of the level (`appendBatchRows.rows`), `label` the place
 * shown in an error (`appendBatchRows.rows[3]`).
 */
function checkNested(spec, label, plain) {
  for (const [key, value] of Object.entries(plain)) {
    const nested = SANCTION_NESTED_FIELDS[`${spec}.${key}`];
    if (nested) plain[key] = checkRows(`${spec}.${key}`, `${label}.${key}`, nested, value);
    const allowed = SANCTION_VALUE_SETS[`${spec}.${key}`];
    if (allowed) checkValues(`${label}.${key}`, allowed, value);
  }
  return plain;
}

function fields(label, object, required, optional) {
  const plain = compact(object);
  const allowed = new Set([...required, ...optional]);
  const unknown = Object.keys(plain).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`${label} does not accept ${unknown.join(', ')}.`);
  }
  const missing = required.filter((key) => !present(plain[key]));
  if (missing.length > 0) throw new ConfigurationError(`${label} requires ${missing.join(', ')}.`);
  return plain;
}

function checkRows(specKey, label, spec, rows) {
  if (spec.object) {
    if (!isPlainObject(rows)) throw new ConfigurationError(`${label} must be an object.`);
    return checkNested(specKey, label, fields(label, rows, spec.required, spec.optional));
  }
  if (!Array.isArray(rows)) throw new ConfigurationError(`${label} must be an array.`);
  return rows.map((row, index) => {
    if (!isPlainObject(row)) throw new ConfigurationError(`${label}[${index}] must be an object.`);
    return checkNested(specKey, `${label}[${index}]`, fields(`${label}[${index}]`, row, spec.required, spec.optional));
  });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function checkValues(label, allowed, value) {
  const values = Array.isArray(value) ? value : [value];
  const outside = values.filter((entry) => !allowed.includes(entry));
  if (outside.length > 0) {
    throw new ConfigurationError(`${label} must be one of ${allowed.join(', ')}; got ${outside.map((entry) => JSON.stringify(entry)).join(', ')}.`);
  }
}

function pickQuery(routeName, route, filters) {
  const allowed = route.query || [];
  const unknown = Object.keys(filters).filter((key) => !allowed.includes(key) && filters[key] !== undefined);
  if (unknown.length > 0) {
    throw new ConfigurationError(`${routeName} does not accept the filter(s) ${unknown.join(', ')}.`);
  }
  return compact(Object.fromEntries(allowed.map((key) => [key, filters[key]])));
}

/** Member ids of a merged match, sent comma-separated (the gateway accepts both forms). */
function idList(entityIds) {
  if (entityIds === undefined || entityIds === null) return undefined;
  const values = (Array.isArray(entityIds) ? entityIds : [entityIds]).map((id) => String(id).trim()).filter(Boolean);
  return values.length > 0 ? values.join(',') : undefined;
}

function present(value) {
  if (value === undefined || value === null || value === '') return false;
  return !Array.isArray(value) || value.length > 0;
}

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null));
}

function unwrap(response) {
  return response && Object.prototype.hasOwnProperty.call(response, 'data') ? response.data : response;
}

/**
 * A 2xx answer that is not `status: "success"` is refused rather than read: a
 * screening that did not run must never look like an empty result.
 */
function unwrapScreening(response) {
  if (response && typeof response.status === 'string' && response.status !== 'success') {
    throw new ApiError(response.message || 'The screening did not complete.', {
      statusCode: response.statusCode,
      code: response.code,
      response,
      requestId: response.requestId,
    });
  }
  return unwrap(response);
}

/**
 * Sanction lists answer `{ items, nextCursor }` (history, alerts, entities) or
 * `{ items }` with the envelope's `pageInfo` beside `data` (matches, deny list).
 */
function toPage(response) {
  const data = unwrap(response) ?? {};
  const pageInfo = response?.pageInfo ?? data.pageInfo ?? {};
  const items = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : []);
  const cursor = data.nextCursor ?? pageInfo.nextCursor ?? null;
  const nextCursor = typeof cursor === 'string' && cursor !== '' ? cursor : null;
  const total = data.totalCount ?? pageInfo.totalCount ?? null;
  return {
    items,
    nextCursor,
    hasMore: typeof pageInfo.hasMore === 'boolean' ? pageInfo.hasMore : nextCursor !== null,
    totalCount: typeof total === 'number' ? total : null,
    raw: data,
  };
}

async function* paginate(fetchPage, filters) {
  let cursor = filters.cursor;
  do {
    const page = await fetchPage(cursor ? { ...filters, cursor } : filters);
    for (const item of page.items) yield item;
    cursor = page.nextCursor;
  } while (cursor);
}

module.exports = { SanctionClient };
