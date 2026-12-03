'use strict';

/*
 * Contract source: nest-payment-gateway apps/api-gateway/src/sanction/sanction.controller.ts
 * (routes, permissions), sanction.service.ts (response shapes), libs/proto/sanction/sanction.proto
 * (request fields) and libs/common/src/interceptors/gateway-format.interceptor.ts (envelope).
 * Names in the fixtures are fictional.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  SanctionClient,
  SanctionRiskDomain,
  SanctionScreenMode,
  SanctionCoverageStatus,
  SANCTION_ROUTES,
  isClearScreening,
  ConfigurationError,
  ApiError,
  ServiceUnavailableError,
} = require('../src');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';

function jsonResponse(status, body, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Map(Object.entries(headers)), text: async () => JSON.stringify(body) };
}

function envelope(data, extra = {}) {
  return { status: 'success', code: 'sanction.screen_name.completed', data, statusCode: 200, requestId: 'req_http_1', ...extra };
}

function makeClient(responder) {
  const keys = LunixiClient.generateKeyPair();
  const calls = [];
  const fetch = async (url, options = {}) => {
    const call = { url: String(url), ...options };
    if (call.url === BASE_URL + TOKEN_PATH) return jsonResponse(200, { access_token: 'at_test_1', expires_in: 1800 });
    calls.push(call);
    return responder(call);
  };
  const client = new LunixiClient({ baseUrl: BASE_URL, keyId: 'mk_test_sk_kid_1', privateKey: keys.privateKey, fetch, maxRetries: 0 });
  return { sanction: client.sanction, calls };
}

const nameResult = (overrides = {}) => ({
  latencyMs: 128,
  screeningRequestId: 'scr_01',
  publicationId: 'pub_01',
  publicationRevision: 34,
  coverageStatus: 'COMPLETE',
  evidenceRef: 'ev_01',
  screenedRiskDomains: ['sanctions', 'pep'],
  uncoveredRiskDomains: [],
  matches: [],
  datasetFreshnessJson: '{}',
  ...overrides,
});

test('client.sanction is a SanctionClient', () => {
  const { sanction } = makeClient(() => jsonResponse(200, envelope({})));
  assert.ok(sanction instanceof SanctionClient);
});

test('the route table covers only API-key routes and leaves the panel report out', () => {
  const paths = Object.values(SANCTION_ROUTES).map((route) => `${route.method} ${route.path}`);
  assert.equal(paths.length, 37);
  assert.ok(!paths.some((entry) => entry.includes('/screening/') && entry.includes('/report')), 'the screening PDF report is panel-session only');
  assert.ok(!paths.some((entry) => entry.startsWith('POST /api/v1/sanction/blacklist')), 'adding an entry needs sanction:add_list_entry');
  assert.ok(!paths.some((entry) => entry.includes('/analyst/')), 'analyst routes are not merchant integration routes');
  assert.ok(!paths.some((entry) => entry.endsWith('/sync')), 'source syncs are operator routes');
  for (const route of Object.values(SANCTION_ROUTES)) assert.match(route.path, /^\/api\/v1\/sanction\//);
});

test('screenName sends the documented body bearer-only and returns data with screeningRequestId', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope(nameResult({
    matches: [{ hitId: 'h1', entityId: 'e1', matchedName: 'Ayla Kurgu', score: 0.91, hitType: 'probable', lists: [{ datasetCode: 'OFAC', entityIds: ['e1'] }] }],
  }))));

  const result = await sanction.screenName({
    name: 'Ayla Kurgu',
    subjectType: 'person',
    country: 'TR',
    riskDomains: [SanctionRiskDomain.SANCTIONS, SanctionRiskDomain.PEP],
    mode: SanctionScreenMode.SANCTIONS_PEP,
    threshold: 0.85,
    identifiers: [{ type: 'passport', value: 'X0000000' }],
    customerReference: 'cust_1',
  });

  assert.equal(result.screeningRequestId, 'scr_01');
  assert.equal(result.matches[0].lists[0].datasetCode, 'OFAC');
  assert.equal(isClearScreening(result), false);
  const call = calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, `${BASE_URL}/api/v1/sanction/screening/name`);
  assert.equal(call.headers.Authorization, 'Bearer at_test_1');
  assert.equal(call.headers['X-Signature'], undefined, 'sanction routes are bearer-only');
  assert.deepEqual(JSON.parse(call.body).riskDomains, ['sanctions', 'pep']);
});

test('isClearScreening: no match is clear only with COMPLETE coverage', () => {
  assert.equal(isClearScreening(nameResult()), true);
  assert.equal(isClearScreening(nameResult({ coverageStatus: SanctionCoverageStatus.PARTIAL, uncoveredRiskDomains: ['vessel'] })), false);
  assert.equal(isClearScreening(nameResult({ coverageStatus: SanctionCoverageStatus.DEGRADED })), false);
  assert.equal(isClearScreening(nameResult({ coverageStatus: null })), false, 'a replay without coverage is not clear');
  assert.equal(isClearScreening({ isSanctioned: true, coverageStatus: 'COMPLETE', hits: [], publicationHits: [] }), false);
  assert.equal(isClearScreening({ coverageStatus: 'COMPLETE', hits: [], publicationHits: [{ hitId: 'w1' }] }), false);
  assert.equal(isClearScreening({ matched: false, hits: [], coverageStatus: 'PARTIAL', uncoveredSources: [{ datasetCode: 'TR_PUBLIC_PROCUREMENT_BAN' }] }), false);
  assert.equal(isClearScreening({ decision: 'allow', caseRequired: true, coverageStatus: 'COMPLETE' }), false);
  assert.equal(isClearScreening({ isSanctioned: false, isBlacklisted: false, hits: [] }), true, 'account screening has no coverage');
  assert.equal(isClearScreening(null), false);
});

test('a screening that cannot run throws, never an empty result', async () => {
  const { sanction } = makeClient(() => jsonResponse(503, { status: 'failure', code: 'sanction.screen_name.failed', message: 'No list publication.', statusCode: 503 }));
  await assert.rejects(sanction.screenName({ name: 'Ayla Kurgu' }), (error) => error instanceof ServiceUnavailableError && error.code === 'sanction.screen_name.failed');

  const odd = makeClient(() => jsonResponse(200, { status: 'failure', code: 'sanction.wallet.failed', data: { hits: [], publicationHits: [] } }));
  await assert.rejects(odd.sanction.screenWallet({ walletAddress: '0x0000000000000000000000000000000000000001' }), (error) => error instanceof ApiError && error.code === 'sanction.wallet.failed');
});

test('bodies are checked before sending', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({})));
  await assert.rejects(sanction.screenName({}), ConfigurationError);
  await assert.rejects(sanction.screenName({ name: 'Ayla Kurgu', riskDomain: ['pep'] }), /does not accept riskDomain/);
  await assert.rejects(sanction.screenName({ name: 'Ayla Kurgu', riskDomains: ['pep', 'crypto'] }), /riskDomains must be one of/);
  await assert.rejects(sanction.screenName({ name: 'Ayla Kurgu', mode: 'everything' }), /mode must be one of/);
  await assert.rejects(sanction.screenName({ name: 'Ayla Kurgu', identifiers: [{ type: 'passport' }] }), /identifiers\[0\] requires value/);
  await assert.rejects(sanction.screenWallet({ walletAddress: '0x01', mode: 'full' }), /mode must be one of/);
  await assert.rejects(sanction.screenPublicProcurementBan({ onlyActive: true }), /at least one of entityName, tckn, vkn/);
  await assert.rejects(sanction.screenTransaction({ amount: "100", currency: 'TRY', parties: [] }), /at least one of parties, accounts/);
  await assert.rejects(sanction.screenTransaction({ parties: [{ role: 'payer', name: 'Ayla Kurgu', iban: 'x' }] }), /parties\[0\] does not accept iban/);
  assert.equal(calls.length, 0, 'nothing reached the gateway');
});

test('wallet screening keeps publication hits apart from your own list hits', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({
    address: '0x0000000000000000000000000000000000000001', chain: 'ethereum', isSanctioned: true, riskScore: 100,
    publicationId: 'pub_01', publicationRevision: 34, coverageStatus: 'COMPLETE', evidenceRef: 'ev_w',
    publicationHits: [{ hitId: 'w1', entityName: 'Örnek Holding', riskCategory: 'sanctions', listedChains: ['ETH'], caseRule: 'EVM_HEX', lists: [] }],
    hits: [],
  }, { code: 'sanction.wallet.completed' })));

  const result = await sanction.screenWallet({ walletAddress: '0x0000000000000000000000000000000000000001', chain: 'ethereum', mode: 'wallet_sanctions' });
  assert.equal(result.publicationHits[0].caseRule, 'EVM_HEX');
  assert.deepEqual(result.hits, []);
  assert.equal(isClearScreening(result), false);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/sanction/screening/wallet`);
});

test('procurement ban screening is PARTIAL while KİK is uncovered', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({
    matched: false, riskScore: 0, hits: [], coverageStatus: 'PARTIAL', screenedRiskDomains: ['debarment'],
    searchedLists: [{ datasetCode: 'WB_DEBARRED', displayName: 'World Bank', datasetVersionId: 'v1' }],
    uncoveredSources: [{ datasetCode: 'TR_PUBLIC_PROCUREMENT_BAN', displayName: 'KİK', reason: 'NOT_PUBLISHED' }],
  }, { code: 'sanction.public_procurement.completed' })));

  const result = await sanction.screenPublicProcurementBan({ vkn: '0000000000', onlyActive: true });
  assert.equal(result.uncoveredSources[0].datasetCode, 'TR_PUBLIC_PROCUREMENT_BAN');
  assert.equal(isClearScreening(result), false);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/sanction/intelligence/public-procurement-ban`);
});

test('lists page with nextCursor or pageInfo, and an empty cursor ends the iteration', async () => {
  const answers = [
    envelope({ items: [{ runId: 'r1' }], nextCursor: 'c2', runsToday: 2 }),
    envelope({ items: [{ runId: 'r2' }], nextCursor: '' }),
  ];
  const { sanction, calls } = makeClient(() => jsonResponse(200, answers.shift()));
  const runs = [];
  for await (const run of sanction.iterateScreeningHistory({ limit: 1 })) runs.push(run.runId);
  assert.deepEqual(runs, ['r1', 'r2']);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/sanction/screening/history?limit=1`);
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/sanction/screening/history?limit=1&cursor=c2`);

  const deny = makeClient(() => jsonResponse(200, envelope({ items: [{ type: 'person' }], totalEntries: 7 }, { pageInfo: { hasMore: true, nextCursor: 'b2', totalCount: 7 } })));
  const page = await deny.sanction.listBlacklistEntries({ limit: 1 });
  assert.deepEqual([page.nextCursor, page.hasMore, page.totalCount], ['b2', true, 7]);

  await assert.rejects(sanction.listMonitoringAlerts({ severity: 'high' }), /does not accept the filter/);
});

test('monitoring and intelligence routes', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({ monitoredEntityId: 'me_1', items: [] })));

  const registered = await sanction.registerMonitoring({ externalCustomerId: 'cust_1', subjectType: 'person', profile: { name: 'Ayla Kurgu' }, riskDomainScope: ['sanctions'] });
  assert.equal(registered.monitoredEntityId, 'me_1');
  assert.deepEqual(JSON.parse(calls[0].body), { externalCustomerId: 'cust_1', subjectType: 'person', riskDomainScope: ['sanctions'], profileJson: '{"name":"Ayla Kurgu"}' });

  await sanction.listMonitoredEntities({ activeOnly: false, includeTotal: true });
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/sanction/monitoring/entities?activeOnly=false&includeTotal=true`);

  await sanction.getEntityProfile('ent/1', { screeningRequestId: 'scr_01' });
  assert.equal(calls[2].url, `${BASE_URL}/api/v1/sanction/intelligence/entity-profiles/ent%2F1?screeningRequestId=scr_01`);

  await sanction.getIndirectExposure('e1', { maxDepth: 3, entityIds: ['e1', 'e2'] });
  assert.equal(calls[3].url, `${BASE_URL}/api/v1/sanction/intelligence/indirect-exposure/e1?maxDepth=3&entityIds=e1%2Ce2`);

  await sanction.searchEntities({ q: 'Örnek', limit: 5 });
  assert.equal(calls[4].method, 'GET');
  assert.equal(calls[4].body, null);

  await assert.rejects(sanction.getEntityGraph(' '), /entityId is required/);
});

// ── Bulk screening ──────────────────────────────────────────────────────────
// Contract source: apps/api-gateway/src/sanction/batch/sanction-batch.controller.ts and
// sanction-batch-gateway.service.ts. Rows and names are synthetic.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { SanctionEvents, SanctionBatchReportFormat } = require('../src');

const BATCH_ID = '5b0f3a1c-2d4e-4f60-8a7b-9c0d1e2f3a4b';
const BATCH_BASE = `${BASE_URL}/api/v1/sanction/batches`;
const STORAGE = 'https://storage.example.com/batch-input';
const ACTOR = { actorId: 'analyst.01@example.com' };

const batchView = (overrides = {}) => ({ batchId: BATCH_ID, name: 'Q4 customers', status: 'DRAFT', counts: { rowCount: 0 }, ...overrides });

function storageResponse(status, etag, text = '') {
  const headers = new Map(etag ? [['etag', etag]] : []);
  return { ok: status >= 200 && status < 300, status, headers, text: async () => text };
}

test('createBatch sends X-Actor-Id and an Idempotency-Key, and checks the scope before sending', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(201, envelope({ batch: batchView() }, { code: 'sanction.batch.created' })));

  const created = await sanction.createBatch({
    name: 'Q4 customers',
    retentionDays: 30,
    defaultSubjectType: 'person',
    listScope: { listIds: ['list-a', 'list-b'], excludeListIds: ['list-c'] },
    headlineGroups: [{ id: 'core', labelTr: 'Temel', labelEn: 'Core', listIds: ['list-a'] }],
  }, { ...ACTOR, idempotencyKey: 'batch-create-0001' });

  assert.equal(created.batch.batchId, BATCH_ID);
  const call = calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, BATCH_BASE);
  assert.equal(call.headers['X-Actor-Id'], 'analyst.01@example.com');
  assert.equal(call.headers['Idempotency-Key'], 'batch-create-0001');
  assert.equal(call.headers['X-Signature'], undefined, 'sanction routes are bearer-only');
  assert.deepEqual(JSON.parse(call.body).listScope, { listIds: ['list-a', 'list-b'], excludeListIds: ['list-c'] });

  await sanction.createBatch({ name: 'Q4 customers' }, ACTOR);
  assert.match(calls[1].headers['Idempotency-Key'], /^sanction-batch-[0-9a-f-]{36}$/, 'a random key when none is passed');

  await assert.rejects(sanction.createBatch({ name: 'Q4 customers' }), /actorId \(X-Actor-Id\) is required/);
  await assert.rejects(sanction.createBatch({ name: 'Q4 customers' }, { actorId: 'team:ops' }), /actorId \(X-Actor-Id\)/);
  await assert.rejects(sanction.createBatch({ name: 'Q4 customers' }, { ...ACTOR, idempotencyKey: 'short' }), /Idempotency-Key/);
  await assert.rejects(sanction.createBatch({ name: 'Q4 customers', listScope: [{ listIds: ['a'] }] }, ACTOR), /listScope must be an object/);
  await assert.rejects(sanction.createBatch({ name: 'Q4 customers', listScope: { lists: ['a'] } }, ACTOR), /listScope does not accept lists/);
  await assert.rejects(sanction.createBatch({ name: 'Q4 customers', headlineGroups: [{ id: 'core' }] }, ACTOR), /headlineGroups\[0\] requires listIds/);
  await assert.rejects(sanction.createBatch({ name: 'Q4 customers', defaultSubjectType: 'vessel' }, ACTOR), /defaultSubjectType must be one of/);
  await assert.rejects(sanction.createBatch({ name: 'Q4 customers', merchantId: 'm_1' }, ACTOR), /does not accept merchantId/);
  assert.equal(calls.length, 2, 'refused calls never reached the gateway');
});

test('appendBatchRows checks every row and its identifiers', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({ accepted: 2, rowCount: 2 }, { code: 'sanction.batch.rows.accepted' })));
  const rows = [
    { name: 'Deniz Örnekoğlu', subjectType: 'person', dateOfBirth: '1985-02-03', country: 'TR', identifiers: [{ type: 'passport', value: 'P0000001' }], customerReference: 'cust-0001' },
    { name: 'Örnek Lojistik A.Ş.', subjectType: 'organization', customerReference: 'cust-0002' },
  ];

  const answer = await sanction.appendBatchRows(BATCH_ID, { chunkNo: 0, rows }, ACTOR);

  assert.deepEqual(answer, { accepted: 2, rowCount: 2 });
  assert.equal(calls[0].url, `${BATCH_BASE}/${BATCH_ID}/rows`);
  assert.deepEqual(JSON.parse(calls[0].body), { chunkNo: 0, rows });
  assert.equal(calls[0].headers['X-Actor-Id'], ACTOR.actorId);
  assert.equal(calls[0].headers['Idempotency-Key'], undefined);

  await assert.rejects(sanction.appendBatchRows(BATCH_ID, { chunkNo: 1, rows: [{ name: 'A', identifiers: [{ type: 'tckn' }] }] }, ACTOR), /rows\[0\]\.identifiers\[0\] requires value/);
  await assert.rejects(sanction.appendBatchRows(BATCH_ID, { chunkNo: 1, rows: [{ name: 'A', subjectType: 'ship' }] }, ACTOR), /rows\[0\]\.subjectType must be one of/);
  await assert.rejects(sanction.appendBatchRows(BATCH_ID, { chunkNo: 1, rows: [{ fullName: 'A' }] }, ACTOR), /rows\[0\] does not accept fullName/);
  await assert.rejects(sanction.appendBatchRows(BATCH_ID, { rows }, ACTOR), /requires chunkNo/);
  assert.equal(calls.length, 1);
});

test('every bulk screening write needs actorId, before anything is sent', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({})));
  const writes = {
    createBatch: () => sanction.createBatch({ name: 'x' }),
    appendBatchRows: () => sanction.appendBatchRows(BATCH_ID, { chunkNo: 0, rows: [{ name: 'x' }] }),
    createBatchUploadSession: () => sanction.createBatchUploadSession(BATCH_ID, { fileName: 'a.csv', contentType: 'text/csv', bytes: 1, sha256: 'a'.repeat(64) }),
    completeBatchUpload: () => sanction.completeBatchUpload(BATCH_ID, { uploadId: 'u', parts: [{ partNo: 1, etag: 'e' }] }),
    setBatchColumnMapping: () => sanction.setBatchColumnMapping(BATCH_ID, { mapping: { Ad: 'name' } }),
    submitBatch: () => sanction.submitBatch(BATCH_ID, { estimateAmountMinor: '0' }),
    cancelBatch: () => sanction.cancelBatch(BATCH_ID, {}),
    eraseBatch: () => sanction.eraseBatch(BATCH_ID, {}),
  };
  const actorRoutes = Object.entries(SANCTION_ROUTES).filter(([, route]) => route.actorId).map(([name]) => name).sort();
  assert.deepEqual(Object.keys(writes).sort(), actorRoutes, 'every X-Actor-Id route is covered');
  for (const [name, call] of Object.entries(writes)) await assert.rejects(call(), /actorId \(X-Actor-Id\) is required/, name);
  await assert.rejects(sanction.uploadBatchFile(BATCH_ID, { file: Buffer.from('Ad\nx\n'), fileName: 'a.csv' }), /actorId \(X-Actor-Id\) is required/);
  for (const [name, route] of Object.entries(SANCTION_ROUTES)) {
    if (route.method === 'GET') assert.equal(route.actorId, undefined, `${name}: a read sends no actor`);
  }
  assert.equal(calls.length, 0);
});

test('column mapping, validation, estimate and submit confirm the shown amount', async () => {
  const answers = [
    envelope({ batch: batchView({ status: 'VALIDATING' }) }, { code: 'sanction.batch.mapping.saved' }),
    envelope({ status: 'VALIDATED', counts: { rowCount: 3, invalidRowCount: 1 }, invalidByReason: { DOB_INVALID: 1 }, samples: [{ rowNo: 2, reason: 'DOB_INVALID' }] }, { code: 'sanction.batch.validation.loaded' }),
    envelope({ estimateRows: 2, estimateAmountMinor: '1500', unitFeeMinor: '750', currency: 'TRY', pricingSource: 'PLAN_UNIT_FEE' }, { code: 'sanction.batch.estimate.computed' }),
    envelope({ batch: batchView({ status: 'QUEUED' }) }, { code: 'sanction.batch.submitted' }),
  ];
  const { sanction, calls } = makeClient(() => jsonResponse(200, answers.shift()));

  await sanction.setBatchColumnMapping(BATCH_ID, { mapping: { 'Ad Soyad': 'name', Pasaport: 'passport', 'Vergi No': 'identifier:lei' }, defaultSubjectType: 'person' }, ACTOR);
  assert.equal(calls[0].url, `${BATCH_BASE}/${BATCH_ID}/column-mapping`);
  assert.deepEqual(JSON.parse(calls[0].body).mapping, { 'Ad Soyad': 'name', Pasaport: 'passport', 'Vergi No': 'identifier:lei' });

  const validation = await sanction.getBatchValidation(BATCH_ID);
  assert.equal(validation.samples[0].reason, 'DOB_INVALID');
  assert.equal(calls[1].url, `${BATCH_BASE}/${BATCH_ID}/validation`);
  assert.equal(calls[1].body, null);
  assert.equal(calls[1].headers['X-Actor-Id'], undefined);

  const estimate = await sanction.getBatchEstimate(BATCH_ID);
  assert.equal(calls[2].url, `${BATCH_BASE}/${BATCH_ID}/estimate`);
  const submitted = await sanction.submitBatch(BATCH_ID, estimate, ACTOR);
  assert.equal(submitted.batch.status, 'QUEUED');
  assert.equal(calls[3].url, `${BATCH_BASE}/${BATCH_ID}/submit`);
  assert.deepEqual(JSON.parse(calls[3].body), { confirmEstimate: true, estimateAmountMinor: '1500' });

  await assert.rejects(sanction.submitBatch(BATCH_ID, { estimateAmountMinor: 1500 }, ACTOR), /estimateAmountMinor must be/);
  await assert.rejects(sanction.setBatchColumnMapping(BATCH_ID, { mapping: [['Ad', 'name']] }, ACTOR), /mapping must be an object/);
  assert.equal(calls.length, 4);
});

test('a busy gateway is a ServiceUnavailableError with retryAfter', async () => {
  const { sanction } = makeClient(() => jsonResponse(503, { status: 'failure', code: 'sanction.batch.capacity_busy', message: 'Bulk screening is busy; retry shortly.', statusCode: 503 }, { 'retry-after': '5' }));
  await assert.rejects(
    sanction.appendBatchRows(BATCH_ID, { chunkNo: 0, rows: [{ name: 'Deniz Örnekoğlu' }] }, ACTOR),
    (error) => error instanceof ServiceUnavailableError && error.code === 'sanction.batch.capacity_busy' && error.retryAfter === 5,
  );
});

test('batch lists page and join list filters with commas', async () => {
  const answers = [
    envelope({ items: [batchView({ batchId: 'b1' })], nextCursor: 'c2', pageInfo: { hasMore: true, nextCursor: 'c2' } }),
    envelope({ items: [batchView({ batchId: 'b2' })], nextCursor: null, pageInfo: { hasMore: false, nextCursor: null } }),
    envelope({ items: [{ rowNo: 1, decision: 'block', hits: [] }], nextCursor: null, pageInfo: { hasMore: false, nextCursor: null } }),
  ];
  const { sanction, calls } = makeClient(() => jsonResponse(200, answers.shift()));

  const ids = [];
  for await (const batch of sanction.iterateBatches({ limit: 1, status: ['QUEUED', 'RUNNING'] })) ids.push(batch.batchId);
  assert.deepEqual(ids, ['b1', 'b2']);
  assert.equal(calls[0].url, `${BATCH_BASE}?limit=1&status=QUEUED%2CRUNNING`);
  assert.equal(calls[1].url, `${BATCH_BASE}?limit=1&cursor=c2&status=QUEUED%2CRUNNING`);

  const page = await sanction.listBatchResults(BATCH_ID, { decision: ['block', 'review'], tier: 'HEADLINE', basis: 'LINKED', status: 'SCREENED', limit: 50 });
  assert.equal(page.items[0].decision, 'block');
  assert.equal(page.hasMore, false);
  assert.equal(calls[2].url, `${BATCH_BASE}/${BATCH_ID}/results?limit=50&decision=block%2Creview&tier=HEADLINE&basis=LINKED&status=SCREENED`);

  await assert.rejects(sanction.listBatchResults(BATCH_ID, { severity: 'high' }), /does not accept the filter/);
  await assert.rejects(sanction.listBatches({ name: 'x' }), /does not accept the filter/);
});

test('rows, reports, erasure and the catalogue', async () => {
  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({ row: { rowNo: 7, hits: [] }, url: 'https://storage.example.com/report.pdf?X-Amz-Signature=x', certificate: { batchId: BATCH_ID }, lists: [] })));

  await sanction.getBatch(BATCH_ID);
  assert.equal(calls[0].url, `${BATCH_BASE}/${BATCH_ID}`);
  await sanction.getBatchResultRow(BATCH_ID, 7);
  assert.equal(calls[1].url, `${BATCH_BASE}/${BATCH_ID}/results/7`);
  await sanction.getBatchReportUrl(BATCH_ID, SanctionBatchReportFormat.PDF, { lang: 'en' });
  assert.equal(calls[2].url, `${BATCH_BASE}/${BATCH_ID}/reports/pdf?lang=en`);
  await sanction.getBatchReportUrl(BATCH_ID, 'xlsx');
  assert.equal(calls[3].url, `${BATCH_BASE}/${BATCH_ID}/reports/xlsx`);

  const erased = await sanction.eraseBatch(BATCH_ID, { reason: 'customer request' }, ACTOR);
  assert.equal(erased.certificate.batchId, BATCH_ID);
  assert.equal(calls[4].method, 'DELETE');
  assert.equal(calls[4].url, `${BATCH_BASE}/${BATCH_ID}`);
  assert.deepEqual(JSON.parse(calls[4].body), { reason: 'customer request' });
  assert.equal(calls[4].headers['X-Actor-Id'], ACTOR.actorId);

  await sanction.cancelBatch(BATCH_ID, {}, ACTOR);
  assert.equal(calls[5].url, `${BATCH_BASE}/${BATCH_ID}/cancel`);
  assert.equal(calls[5].body, '{}');
  await sanction.getBatchErasureCertificate(BATCH_ID);
  assert.equal(calls[6].url, `${BATCH_BASE}/${BATCH_ID}/erasure-certificate`);
  await sanction.listCatalog({ riskDomain: 'sanctions' });
  assert.equal(calls[7].url, `${BASE_URL}/api/v1/sanction/lists?riskDomain=sanctions`);

  await assert.rejects(sanction.getBatchResultRow(BATCH_ID, 0), /rowNo must be a positive integer/);
  await assert.rejects(sanction.getBatchReportUrl(BATCH_ID, 'docx'), /format must be one of/);
  await assert.rejects(sanction.getBatchReportUrl(BATCH_ID, 'pdf', { lang: 'de' }), /lang must be one of/);
  await assert.rejects(sanction.getBatch(' '), /batchId is required/);
  assert.equal(calls.length, 8);
});

/** A gateway + storage stand-in for the upload: two parts of `partBytes`. */
function uploadStandIn(partBytes, { storage = (call, index) => storageResponse(200, `"etag-${index + 1}"`) } = {}) {
  let puts = 0;
  return (call) => {
    if (call.url.startsWith(STORAGE)) return storage(call, puts++);
    if (call.url.endsWith('/upload-session')) {
      const { bytes } = JSON.parse(call.body);
      const parts = [];
      for (let offset = 0, partNo = 1; offset < bytes; offset += partBytes, partNo += 1) {
        parts.push({ partNo, url: `${STORAGE}/input.csv?partNumber=${partNo}&X-Amz-Signature=${'ab'.repeat(32)}`, bytes: Math.min(partBytes, bytes - offset), expiresAt: '2026-11-25T10:00:00.000Z' });
      }
      return jsonResponse(201, envelope({ uploadId: 'up-1', partSize: partBytes, expiresAt: '2026-11-25T10:00:00.000Z', parts }, { code: 'sanction.batch.upload_session.created' }));
    }
    return jsonResponse(200, envelope({ batch: batchView({ status: 'UPLOADED' }), columns: ['Ad Soyad'], suggestedMapping: { 'Ad Soyad': 'name' }, unmappedColumns: [], warnings: [] }, { code: 'sanction.batch.upload.completed' }));
  };
}

const CSV = Buffer.from('Ad Soyad,Ülke\nDeniz Örnekoğlu,TR\nÖrnek Lojistik A.Ş.,TR\n');

test('uploadBatchFile hashes the file, PUTs each part without credentials and completes with the ETags', async () => {
  const { sanction, calls } = makeClient(uploadStandIn(20));

  const result = await sanction.uploadBatchFile(BATCH_ID, { file: CSV, fileName: 'customers.csv' }, ACTOR);

  assert.deepEqual(result.suggestedMapping, { 'Ad Soyad': 'name' });
  const [session, ...rest] = calls;
  assert.equal(session.url, `${BATCH_BASE}/${BATCH_ID}/upload-session`);
  assert.equal(session.headers['X-Actor-Id'], ACTOR.actorId);
  assert.deepEqual(JSON.parse(session.body), {
    fileName: 'customers.csv',
    contentType: 'text/csv',
    bytes: CSV.byteLength,
    sha256: crypto.createHash('sha256').update(CSV).digest('hex'),
  });
  const puts = rest.filter((call) => call.method === 'PUT');
  assert.equal(puts.length, Math.ceil(CSV.byteLength / 20));
  assert.deepEqual(Buffer.concat(puts.map((put) => Buffer.from(put.body))), CSV, 'the parts are the file, in order');
  for (const put of puts) {
    assert.ok(put.url.startsWith(STORAGE));
    assert.deepEqual(Object.keys(put.headers), ['Content-Length'], 'only Content-Length, never the access token');
    assert.equal(put.headers['Content-Length'], String(put.body.byteLength));
  }
  const complete = rest[rest.length - 1];
  assert.equal(complete.url, `${BATCH_BASE}/${BATCH_ID}/upload-complete`);
  assert.deepEqual(JSON.parse(complete.body), { uploadId: 'up-1', parts: puts.map((_, index) => ({ partNo: index + 1, etag: `"etag-${index + 1}"` })) });
});

test('uploadBatchFile reads a path or a stream the same way', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunixi-batch-'));
  const file = path.join(dir, 'customers.xlsx');
  fs.writeFileSync(file, CSV);
  try {
    const fromPath = makeClient(uploadStandIn(16));
    await fromPath.sanction.uploadBatchFile(BATCH_ID, { file }, ACTOR);
    const declared = JSON.parse(fromPath.calls[0].body);
    assert.equal(declared.fileName, 'customers.xlsx', 'the base name of the path');
    assert.equal(declared.contentType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(declared.sha256, crypto.createHash('sha256').update(CSV).digest('hex'));
    assert.deepEqual(Buffer.concat(fromPath.calls.filter((c) => c.method === 'PUT').map((c) => Buffer.from(c.body))), CSV);

    const fromStream = makeClient(uploadStandIn(64));
    await fromStream.sanction.uploadBatchFile(BATCH_ID, { file: Readable.from([CSV.subarray(0, 10), CSV.subarray(10)]), fileName: 'customers.csv' }, ACTOR);
    assert.equal(JSON.parse(fromStream.calls[0].body).bytes, CSV.byteLength);
    assert.deepEqual(Buffer.from(fromStream.calls[1].body), CSV);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('uploadBatchFile stops on a storage error, an unusable session or a bad file', async () => {
  const denied = makeClient(uploadStandIn(20, { storage: () => storageResponse(403, null, '<Error><Code>AccessDenied</Code></Error>') }));
  await assert.rejects(
    denied.sanction.uploadBatchFile(BATCH_ID, { file: CSV, fileName: 'customers.csv' }, ACTOR),
    (error) => error instanceof ApiError && error.statusCode === 403 && error.code === 'AccessDenied',
  );
  assert.ok(!denied.calls.some((call) => call.url.endsWith('/upload-complete')), 'no completion after a failed part');

  const noEtag = makeClient(uploadStandIn(200, { storage: () => storageResponse(200, null) }));
  await assert.rejects(noEtag.sanction.uploadBatchFile(BATCH_ID, { file: CSV, fileName: 'customers.csv' }, ACTOR), /without an ETag/);

  const short = makeClient((call) => jsonResponse(201, envelope({ uploadId: 'up-1', parts: [{ partNo: 1, url: `${STORAGE}/x`, bytes: 3 }] })));
  await assert.rejects(short.sanction.uploadBatchFile(BATCH_ID, { file: CSV, fileName: 'customers.csv' }, ACTOR), /did not return usable upload parts/);
  assert.equal(short.calls.filter((call) => call.method === 'PUT').length, 0);

  const { sanction, calls } = makeClient(() => jsonResponse(200, envelope({})));
  await assert.rejects(sanction.uploadBatchFile(BATCH_ID, { file: CSV }, ACTOR), /fileName is required/);
  await assert.rejects(sanction.uploadBatchFile(BATCH_ID, { file: CSV, fileName: 'customers.txt' }, ACTOR), /must end in \.csv or \.xlsx/);
  await assert.rejects(sanction.uploadBatchFile(BATCH_ID, { file: Buffer.alloc(0), fileName: 'customers.csv' }, ACTOR), /empty/);
  await assert.rejects(sanction.uploadBatchFile(BATCH_ID, { file: 'Ad Soyad\nDeniz\n', fileName: 'customers.csv' }, ACTOR), /cannot be read/);
  await assert.rejects(sanction.uploadBatchFile(BATCH_ID, { file: 42, fileName: 'customers.csv' }, ACTOR), /file must be a path/);
  assert.equal(calls.length, 0);
});

test('bulk screening webhook events', () => {
  assert.equal(SanctionEvents.BATCH_SCREENING_COMPLETED, 'sanction.batch_screening.completed');
  assert.equal(SanctionEvents.BATCH_SCREENING_FAILED, 'sanction.batch_screening.failed');
  assert.equal(SanctionEvents.BATCH_SCREENING_ERASED, 'sanction.batch_screening.erased');
  assert.equal(SanctionEvents.MATCH_DETECTED, 'screening.match.detected');
});

test('index.d.ts declares exactly the SanctionClient methods', () => {
  const typings = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.d.ts'), 'utf8');
  const block = typings.match(/export class SanctionClient \{([\s\S]*?)\n\}/);
  assert.ok(block, 'SanctionClient is declared');
  const declared = new Set([...block[1].matchAll(/^\s{2}(\w+)\(/gm)].map((match) => match[1]).filter((name) => name !== 'constructor'));
  const actual = new Set(Object.getOwnPropertyNames(SanctionClient.prototype).filter((name) => name !== 'constructor'));
  assert.deepEqual([...actual].filter((name) => !declared.has(name)).sort(), [], 'runtime methods missing from index.d.ts');
  assert.deepEqual([...declared].filter((name) => !actual.has(name)).sort(), [], 'declared methods missing at runtime');
});
