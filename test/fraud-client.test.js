'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  FraudEvents,
  FRAUD_EVENT_TYPES,
  FraudDecisionValue,
  fraud,
  ConfigurationError,
  ValidationError,
  RateLimitError,
  ServiceUnavailableError,
} = require('../src');

function jsonResponse(status, body, headers = {}) {
  const map = new Map(Object.entries(headers));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: map,
    text: async () => JSON.stringify(body),
  };
}

function makeClient(responder) {
  const keys = LunixiClient.generateKeyPair();
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, ...options });
    if (String(url).endsWith('/api/v1/auth/token')) {
      return jsonResponse(200, { access_token: 'bearer_x', expires_in: 3600 });
    }
    return responder(String(url), options);
  };

  const client = new LunixiClient({
    baseUrl: 'https://gw.example.com',
    keyId: 'kid_1',
    privateKey: keys.privateKey,
    fetch,
    maxRetries: 0,
  });
  return { client, calls };
}

test('evaluate posts to the decision endpoint and unwraps the envelope', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, {
    success: true,
    data: { decision: 'force_3d', score: 72.5, traceId: 'tr_1', reasonCodes: ['high_amount_non_3d'] },
  }));

  const decision = await client.fraud.evaluate({
    channel: fraud.CHANNELS.STANDALONE_API,
    surface: fraud.SURFACES.TRANSACTION,
    stage: fraud.STAGES.PRE_AUTHORIZATION,
    operationKind: fraud.OPERATION_KINDS.CARD_SALE,
    authModeRequested: fraud.AUTH_MODES.TWO_D,
    transactionRef: 'order-2026-0001',
    subjectId: 'order-2026-0001',
    payment: { amount: "25000", currency: 'TRY' },
  });

  assert.equal(decision.decision, FraudDecisionValue.FORCE_3D);
  assert.equal(decision.traceId, 'tr_1');

  const call = calls.at(-1);
  assert.equal(call.method, 'POST');
  assert.equal(call.url, 'https://gw.example.com/api/v1/fraud/decisions/evaluate');
  const body = JSON.parse(call.body);
  assert.equal(body.channel, 'standalone_api');
  assert.equal(body.transactionRef, 'order-2026-0001');
});

test('evaluate rejects unknown fields locally instead of sending a 400-bound body', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, { success: true, data: {} }));

  await assert.rejects(
    () => client.fraud.evaluate({ transactionRef: 'o1', flow: { id: 'f1' } }),
    (error) => error instanceof ConfigurationError && /flow/.test(error.message),
  );

  // Nothing but the token call went out.
  assert.ok(calls.every((call) => String(call.url).endsWith('/api/v1/auth/token')));
});

test('tenantId is not an accepted evaluate field — the token decides the tenant', async () => {
  const { client } = makeClient(() => jsonResponse(200, { success: true, data: {} }));

  await assert.rejects(
    () => client.fraud.evaluate({ transactionRef: 'o1', tenantId: 'someone-else' }),
    (error) => error instanceof ConfigurationError && /tenantId/.test(error.message),
  );
});

test('evaluate enforces the 180-character bound on transactionRef', async () => {
  const { client } = makeClient(() => jsonResponse(200, { success: true, data: {} }));

  await assert.rejects(
    () => client.fraud.evaluate({ transactionRef: 'x'.repeat(181) }),
    (error) => error instanceof ConfigurationError && /180/.test(error.message),
  );
});

test('event ingest signs each request (step-up), single and batch', async () => {
  const { client, calls } = makeClient(() => jsonResponse(202, { success: true, data: { accepted: 1 } }));

  await client.fraud.events.record({
    eventId: 'evt-1',
    subjectType: 'bank_transfer',
    eventType: 'transfer_completed',
    occurredAt: '2026-09-21T00:00:00.000Z',
  });
  let call = calls.at(-1);
  assert.equal(call.url, 'https://gw.example.com/api/v1/fraud/events/transactions');
  assert.ok(call.headers['X-Signature'], 'event ingest must carry a per-request signature');
  assert.ok(call.headers.Digest);

  await client.fraud.events.recordBatch([{
    eventId: 'evt-2',
    subjectType: 'bank_transfer',
    eventType: 'transfer_completed',
    occurredAt: '2026-09-21T00:00:00.000Z',
  }]);
  call = calls.at(-1);
  assert.equal(call.url, 'https://gw.example.com/api/v1/fraud/events/transactions/batch');
  assert.ok(call.headers['X-Signature']);
  assert.ok(Array.isArray(JSON.parse(call.body)));
});

test('event ingest refuses an empty batch', async () => {
  const { client } = makeClient(() => jsonResponse(202, { success: true, data: {} }));
  await assert.rejects(() => client.fraud.events.recordBatch([]), ConfigurationError);
});

test('decision log listing sends the cursor and reads pageInfo beside data', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, {
    success: true,
    data: [{ traceId: 'tr_1', decision: 'allow' }],
    pageInfo: { hasMore: true, nextCursor: 'cur_abc', totalCount: null },
  }));

  const page = await client.fraud.decisions.list({ limit: 1, cursor: 'cur_prev' });

  assert.equal(page.items.length, 1);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, 'cur_abc');
  assert.equal(page.totalCount, null);
  assert.match(String(calls.at(-1).url), /cursor=cur_prev/);
  assert.match(String(calls.at(-1).url), /limit=1/);
});

test('iterate follows cursors until the last page', async () => {
  let page = 0;
  const { client } = makeClient(() => {
    page += 1;
    return page === 1
      ? jsonResponse(200, {
        success: true,
        data: [{ traceId: 'tr_1' }],
        pageInfo: { hasMore: true, nextCursor: 'cur_2', totalCount: null },
      })
      : jsonResponse(200, {
        success: true,
        data: [{ traceId: 'tr_2' }],
        pageInfo: { hasMore: false, nextCursor: null, totalCount: 2 },
      });
  });

  const seen = [];
  for await (const row of client.fraud.decisions.iterate({ limit: 1 })) seen.push(row.traceId);

  assert.deepEqual(seen, ['tr_1', 'tr_2']);
});

test('400 surfaces as ValidationError carrying the gateway code', async () => {
  const { client } = makeClient(() => jsonResponse(400, {
    message: 'channel yalnız şu değerlerden biri olabilir: merchant_form, standalone_api',
    code: 'FRAUD_CHANNEL_NOT_DECLARABLE',
  }));

  await assert.rejects(
    () => client.fraud.evaluate({ channel: 'lunixi_checkout' }),
    (error) => error instanceof ValidationError
      && error.statusCode === 400
      && error.code === 'FRAUD_CHANNEL_NOT_DECLARABLE',
  );
});

test('429 surfaces as RateLimitError with Retry-After and quota headers', async () => {
  const { client } = makeClient(() => jsonResponse(429, { message: 'Quota exceeded', code: 'fraud.quota.exceeded' }, {
    'retry-after': '30',
    'x-ratelimit-limit': '100',
    'x-ratelimit-remaining': '0',
    'x-quota-limit': '10000',
    'x-quota-remaining': '0',
  }));

  await assert.rejects(
    () => client.fraud.evaluate({ transactionRef: 'o1' }),
    (error) => error instanceof RateLimitError
      && error.retryAfter === 30
      && error.quota.rateLimit === 100
      && error.quota.dailyRemaining === 0,
  );
});

test('503 surfaces as ServiceUnavailableError; absent quota headers stay null, never guessed', async () => {
  const { client } = makeClient(() => jsonResponse(503, { message: 'Quota backend unavailable' }, {
    'retry-after': '5',
  }));

  await assert.rejects(
    () => client.fraud.evaluate({ transactionRef: 'o1' }),
    (error) => error instanceof ServiceUnavailableError
      && error.retryAfter === 5
      && error.quota === null,
  );
});

test('fraud webhook event types are the six platform catalogue keys, no internal topics', () => {
  assert.deepEqual(FRAUD_EVENT_TYPES, [
    'fraud.flow.async_completed',
    'fraud.flow.action_triggered',
    'fraud.quota.threshold_reached',
    'fraud.alert.triggered',
    'fraud.service.degraded',
    'fraud.service.recovered',
    'fraud.report.ready',
    'fraud.uk_claim.deadline',
  ]);
  assert.equal(FraudEvents.FLOW_ASYNC_COMPLETED, 'fraud.flow.async_completed');
  for (const key of FRAUD_EVENT_TYPES) {
    assert.ok(!key.endsWith('.v1'), `${key} looks like an internal topic, not a webhook type`);
  }
});

test('only standalone is a declarable integration mode', () => {
  assert.equal(fraud.INTEGRATION_MODE_STANDALONE, 'standalone');
  assert.deepEqual(fraud.CHANNEL_VALUES, ['merchant_form', 'standalone_api', 'card_present']);
});

const ukClaim = () => ({
  role: 'sending',
  reportedAt: '2026-11-24T09:15:00Z',
  externalClaimRef: 'RCMS-2026-000123',
  payerType: 'individual',
  scamType: 'impersonation_bank_police',
  payments: [{ executedAt: '2026-11-23T16:02:00Z', amountMinor: '250000', scheme: 'faster_payments', receivingPspCode: '040004' }],
});

test('ukClaims.open posts the claim with X-Actor-Id and unwraps the envelope', async () => {
  const { client, calls } = makeClient(() => jsonResponse(201, {
    success: true,
    data: { id: 'claim_1', caseId: 'case_1', regime: 'UK_APP_FPS', claimState: 'open', channel: 'api', deadlineAlerts: [] },
  }));
  const claim = await client.fraud.ukClaims.open(ukClaim(), { actorId: 'analyst.7' });
  assert.equal(claim.id, 'claim_1');
  assert.equal(claim.channel, 'api');
  const call = calls.find((c) => c.url.endsWith('/api/v1/fraud/uk-claims'));
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['X-Actor-Id'], 'analyst.7');
  assert.equal(JSON.parse(call.body).payments[0].amountMinor, '250000');
});

test('ukClaims.open requires a valid actorId before any request', async () => {
  const { client, calls } = makeClient(() => jsonResponse(201, { data: {} }));
  for (const actorId of [undefined, '', 'a:b', 'a b', 'x'.repeat(65)]) {
    await assert.rejects(() => client.fraud.ukClaims.open(ukClaim(), { actorId }), ConfigurationError);
  }
  assert.equal(calls.filter((c) => c.url.endsWith('/uk-claims')).length, 0);
});

test('ukClaims.open rejects unknown fields, numeric amounts and non-GBP locally', async () => {
  const { client } = makeClient(() => jsonResponse(201, { data: {} }));
  const opts = { actorId: 'analyst.7' };
  await assert.rejects(() => client.fraud.ukClaims.open({ ...ukClaim(), merchantId: 'other' }, opts), /merchantId/);
  const numeric = ukClaim(); numeric.payments[0].amountMinor = 250000;
  await assert.rejects(() => client.fraud.ukClaims.open(numeric, opts), /minor-unit/);
  await assert.rejects(() => client.fraud.ukClaims.open({ ...ukClaim(), currency: 'EUR' }, opts), /GBP/);
  await assert.rejects(() => client.fraud.ukClaims.open({ ...ukClaim(), payments: [] }, opts), /1 to 200/);
  await assert.rejects(() => client.fraud.ukClaims.open({ ...ukClaim(), role: 'payer' }, opts), /role/);
});

test('X-Actor-Id is not sent on other fraud calls', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, { data: [], pageInfo: {} }));
  await client.fraud.decisions.list({});
  assert.equal(calls.find((c) => c.url.includes('/decision-logs')).headers['X-Actor-Id'], undefined);
});


const LIST_ID = '6c1f0e2a-8b4d-4f3e-9a7c-1d2e3f4a5b6c';
const namedListView = (extra = {}) => ({
  id: LIST_ID,
  slug: 'vip_customers',
  reference: '@list:vip_customers',
  label: 'VIP customers',
  description: null,
  valueKind: 'customer_id',
  personalData: false,
  scope: 'merchant',
  readOnly: false,
  status: 'ACTIVE',
  version: 1,
  itemCount: 0,
  ...extra,
});

test('namedLists.list reads the lists array and sends includeArchived only when true', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, { success: true, data: { lists: [namedListView()] } }));
  const lists = await client.fraud.namedLists.list();
  assert.equal(lists[0].reference, '@list:vip_customers');
  await client.fraud.namedLists.list({ includeArchived: true });
  const urls = calls.filter((c) => c.url.includes('/named-lists')).map((c) => c.url);
  assert.equal(urls[0], 'https://gw.example.com/api/v1/fraud/named-lists');
  assert.equal(urls[1], 'https://gw.example.com/api/v1/fraud/named-lists?includeArchived=true');
  assert.equal(calls.find((c) => c.url.includes('/named-lists')).headers['X-Actor-Id'], undefined);
  await assert.rejects(() => client.fraud.namedLists.list({ merchantId: 'x' }), /merchantId/);
});

test('namedLists write calls use the documented method, path and X-Actor-Id', async () => {
  const { client, calls } = makeClient((url, options) => {
    if (url.endsWith('/items/remove')) {
      return jsonResponse(200, { removed: 1, notFound: 0, invalid: 0, listVersion: 3, itemCount: 1 });
    }
    if (url.endsWith('/items')) {
      return jsonResponse(201, {
        dryRun: false, listVersion: 2, itemCount: 2, added: 2, duplicates: 0, invalid: 1,
        rows: [
          { index: 0, verdict: 'new', value: 'C-10045' },
          { index: 1, verdict: 'new', value: 'C-10046' },
          { index: 2, verdict: 'invalid', reason: 'invalid_value' },
        ],
      });
    }
    return jsonResponse(options.method === 'POST' ? 201 : 200, namedListView({ status: options.method === 'DELETE' ? 'ARCHIVED' : 'ACTIVE' }));
  });
  const opts = { actorId: 'ops.jane' };
  const lists = client.fraud.namedLists;

  const created = await lists.create({ slug: 'vip_customers', label: 'VIP customers', valueKind: 'customer_id' }, opts);
  assert.equal(created.id, LIST_ID);
  await lists.update(LIST_ID, { label: 'VIP' }, opts);
  const archived = await lists.archive(LIST_ID, opts);
  assert.equal(archived.status, 'ARCHIVED');
  const added = await lists.addItems(LIST_ID, [
    { value: 'C-10045', note: 'Corporate account' },
    { value: 'C-10046', expiresAt: '2027-06-30T00:00:00+03:00' },
    { value: '??' },
  ], opts);
  assert.equal(added.rows[2].verdict, 'invalid');
  assert.equal(added.rows[2].reason, 'invalid_value');
  const removed = await lists.removeItems(LIST_ID, { values: ['C-10046'] }, opts);
  assert.equal(removed.removed, 1);

  const sent = calls.filter((c) => c.url.includes('/named-lists'));
  const base = 'https://gw.example.com/api/v1/fraud/named-lists';
  assert.deepEqual(sent.map((c) => `${c.method} ${c.url}`), [
    `POST ${base}`,
    `PATCH ${base}/${LIST_ID}`,
    `DELETE ${base}/${LIST_ID}`,
    `POST ${base}/${LIST_ID}/items`,
    `POST ${base}/${LIST_ID}/items/remove`,
  ]);
  for (const call of sent) assert.equal(call.headers['X-Actor-Id'], 'ops.jane');
  assert.deepEqual(JSON.parse(sent[0].body), { slug: 'vip_customers', label: 'VIP customers', valueKind: 'customer_id' });
  assert.deepEqual(JSON.parse(sent[1].body), { label: 'VIP' });
  assert.equal(sent[2].body, null);
  assert.equal(JSON.parse(sent[3].body).items.length, 3);
  assert.equal('dryRun' in JSON.parse(sent[3].body), false);
  assert.deepEqual(JSON.parse(sent[4].body), { values: ['C-10046'] });
});

test('namedLists.addItems sends dryRun and listItems sends the page query', async () => {
  const { client, calls } = makeClient((url, options) => (options.method === 'GET'
    ? jsonResponse(200, { list: namedListView(), items: [], total: 0, limit: 100, offset: 200 })
    : jsonResponse(201, { dryRun: true, listVersion: 1, itemCount: 0, added: 1, duplicates: 0, invalid: 0, rows: [] })));
  await client.fraud.namedLists.addItems(LIST_ID, [{ value: 'TR' }], { actorId: 'ops.jane', dryRun: true });
  assert.equal(JSON.parse(calls.find((c) => c.url.endsWith('/items')).body).dryRun, true);
  const page = await client.fraud.namedLists.listItems(LIST_ID, { limit: 100, offset: 200, search: 'a@b.co' });
  assert.equal(page.offset, 200);
  const get = calls.find((c) => c.url.includes('/items?'));
  assert.equal(get.method, 'GET');
  assert.equal(get.url, `https://gw.example.com/api/v1/fraud/named-lists/${LIST_ID}/items?limit=100&offset=200&search=a%40b.co`);
  assert.equal(get.headers['X-Actor-Id'], undefined);
});

test('namedLists writes require a valid actorId before any request', async () => {
  const { client, calls } = makeClient(() => jsonResponse(201, {}));
  const lists = client.fraud.namedLists;
  for (const actorId of [undefined, '', 'a:b', 'x'.repeat(65)]) {
    await assert.rejects(() => lists.create({ slug: 'ab', label: 'A', valueKind: 'text' }, { actorId }), /X-Actor-Id/);
    await assert.rejects(() => lists.archive(LIST_ID, { actorId }), /X-Actor-Id/);
    await assert.rejects(() => lists.addItems(LIST_ID, [{ value: 'x' }], { actorId }), /X-Actor-Id/);
  }
  assert.equal(calls.filter((c) => c.url.includes('/named-lists')).length, 0);
});

test('namedLists validates the contract locally', async () => {
  const { client, calls } = makeClient(() => jsonResponse(201, {}));
  const lists = client.fraud.namedLists;
  const opts = { actorId: 'ops.jane' };
  const list = { slug: 'vip_customers', label: 'VIP', valueKind: 'customer_id' };
  await assert.rejects(() => lists.create({ ...list, slug: 'VIP' }, opts), /slug/);
  await assert.rejects(() => lists.create({ ...list, slug: '1ab' }, opts), /slug/);
  await assert.rejects(() => lists.create({ ...list, valueKind: 'iban' }, opts), /valueKind/);
  await assert.rejects(() => lists.create({ ...list, label: 'x'.repeat(121) }, opts), /label/);
  await assert.rejects(() => lists.create({ ...list, merchantId: 'm' }, opts), /merchantId/);
  await assert.rejects(() => lists.update(LIST_ID, {}, opts), /label/);
  await assert.rejects(() => lists.update(LIST_ID, { valueKind: 'ip' }, opts), /valueKind/);
  await assert.rejects(() => lists.update('not-a-uuid', { label: 'A' }, opts), /UUID/);
  await assert.rejects(() => lists.addItems(LIST_ID, [], opts), /1 to 5000/);
  const tooMany = Array.from({ length: 5001 }, (_, i) => ({ value: String(i) }));
  await assert.rejects(() => lists.addItems(LIST_ID, tooMany, opts), /1 to 5000/);
  await assert.rejects(() => lists.addItems(LIST_ID, [{ value: 'x', note: 'n'.repeat(201) }], opts), /note/);
  await assert.rejects(() => lists.addItems(LIST_ID, [{ value: 'x', expiresAt: 'soon' }], opts), /expiresAt/);
  await assert.rejects(() => lists.addItems(LIST_ID, [{ value: 'x', merchantId: 'm' }], opts), /merchantId/);
  await assert.rejects(() => lists.removeItems(LIST_ID, {}, opts), /1 to 5000/);
  await assert.rejects(() => lists.removeItems(LIST_ID, { itemIds: ['x'] }, opts), /UUID/);
  await assert.rejects(() => lists.listItems(LIST_ID, { limit: 501 }), /limit/);
  await assert.rejects(() => lists.listItems(LIST_ID, { offset: -1 }), /offset/);
  assert.equal(calls.filter((c) => c.url.includes('/named-lists')).length, 0);
});

test('named list values match the gateway contract', () => {
  const values = require('../src');
  assert.equal(values.NAMED_LIST_VALUE_KINDS.length, 13);
  assert.deepEqual(values.NAMED_LIST_PERSONAL_DATA_KINDS, ['email', 'phone', 'tc_number', 'card_fingerprint']);
  assert.deepEqual(values.NAMED_LIST_ITEM_VERDICTS, ['new', 'duplicate_in_request', 'already_listed', 'invalid']);
  assert.deepEqual(values.NAMED_LIST_ITEM_REASONS, ['invalid_value', 'note_too_long', 'invalid_expires_at']);
  assert.equal(values.NAMED_LIST_LIMITS.listsPerMerchant, 200);
  assert.equal(values.NAMED_LIST_LIMITS.itemsPerList, 100000);
  assert.equal(values.NAMED_LIST_LIMITS.itemsPerCall, 5000);
  assert.equal(values.NAMED_LIST_REFERENCE_PREFIX, '@list:');
});

test('card-present evaluate sends pointOfSale with channel card_present', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, { success: true, data: { decision: 'allow', traceId: 'tr_pos' } }));
  const pointOfSale = {
    terminalId: 'T-0042',
    terminalLocation: { country: 'TR', city: 'Istanbul', district: 'Kadikoy' },
    storeId: 'store-17',
    cashierId: 'cashier-208',
    timezone: 'Europe/Istanbul',
    paymentInstrument: 'card',
    entryMode: 'contactless',
    cardholderVerification: 'none',
    offlineApproved: false,
    cardType: 'debit',
    original: { paymentId: 'pay_1', amount: '125000', currency: 'TRY' },
  };
  await client.fraud.evaluate({
    channel: fraud.CHANNELS.CARD_PRESENT,
    operationKind: fraud.OPERATION_KINDS.POS_REFUND,
    payment: { amount: '125000', currency: 'TRY', cardFingerprint: 'fp_abc' },
    pointOfSale,
  });
  const body = JSON.parse(calls.find((c) => c.url.endsWith('/decisions/evaluate')).body);
  assert.equal(body.channel, 'card_present');
  assert.equal(body.operationKind, 'pos_refund');
  assert.deepEqual(body.pointOfSale, pointOfSale);
});

test('card-present evaluate rejects unknown pointOfSale keys locally, so no raw card data is sent', async () => {
  const { client, calls } = makeClient(() => jsonResponse(200, { success: true, data: {} }));
  await assert.rejects(client.fraud.evaluate({ pointOfSale: { cardNumber: '4111' } }), ConfigurationError);
  await assert.rejects(client.fraud.evaluate({ pointOfSale: { terminalLocation: { street: 'x' } } }), ConfigurationError);
  await assert.rejects(client.fraud.evaluate({ pointOfSale: { original: { pan: 'x' } } }), ConfigurationError);
  await assert.rejects(client.fraud.evaluate({ pointOfSale: 'T-1' }), ConfigurationError);
  assert.equal(calls.filter((c) => c.url.endsWith('/decisions/evaluate')).length, 0);
});

test('card-present values match the gateway dictionaries', () => {
  const sdk = require('../src');
  assert.equal(sdk.CARD_PRESENT_CHANNEL, 'card_present');
  assert.deepEqual([...sdk.POS_OPERATION_KINDS], ['pos_sale', 'pos_preauth', 'pos_preauth_close', 'pos_void', 'pos_refund', 'pos_unmatched_refund']);
  assert.deepEqual([...sdk.POS_ENTRY_MODES], ['chip', 'contactless', 'swipe', 'manual', 'qr', 'other']);
  assert.deepEqual([...sdk.POS_CARDHOLDER_VERIFICATIONS], ['pin', 'signature', 'consumer_device', 'none']);
  assert.deepEqual([...sdk.POS_CARD_TYPES], ['credit', 'debit', 'prepaid']);
  assert.equal(sdk.POS_CONTEXT_EVENT_TYPES.length, 11);
  assert.equal(sdk.POS_CONTEXT_EVENT_TYPES.at(-1), 'settlement_reported');
  assert.ok(sdk.FRAUD_EVALUATE_FIELDS.includes('pointOfSale'));
  for (const kind of sdk.POS_OPERATION_KINDS) assert.ok(Object.values(fraud.OPERATION_KINDS).includes(kind));
  for (const field of sdk.POINT_OF_SALE_FIELDS.concat(sdk.POS_EVENT_FIELDS)) {
    assert.ok(!/pan|cardNumber|cvv|pin|track/i.test(field), field);
  }
});
