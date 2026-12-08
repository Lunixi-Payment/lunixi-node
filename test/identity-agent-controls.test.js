'use strict';

/*
 * Agent controls: bulk revoke and emergency stop (P18), delegation chain (P20),
 * agent history and trust layers (P19), endpoint domains (K11), the shared
 * publisher directory (P21) and no-money mandates.
 * Contract source: api-gateway `identity-agent-mandate.controller.ts`,
 * `identity-agent.controller.ts`, `dtos/create-agent-mandate.dto.ts`,
 * `dtos/agent-policy.dto.ts`, `dtos/verify-agent.dto.ts`, `dtos/agent-registry.dto.ts`;
 * identity-service `agent-endpoint-domain.policy.ts` (`parseAgentEndpointDomain`),
 * `agent-delegation.policy.ts`, `agent-mandate.policy.ts`, `agent-history.policy.ts`.
 * Every id, key, domain and reference here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LunixiClient,
  IDENTITY_ROUTES,
  IdentityAgentErrorCode,
  ApiError,
  ConfigurationError,
  IDENTITY_AGENT_VERIFY_FIELDS,
  IDENTITY_AGENT_VERIFY_INCLUDE_VALUES,
  IDENTITY_AGENT_MANDATE_CREATE_FIELDS,
  IDENTITY_AGENT_MANDATE_REASON_CODES,
  IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS,
  IDENTITY_AGENT_RESERVATION_OUTCOMES,
  IDENTITY_AGENT_RESERVATION_RELEASE_REASONS,
  IDENTITY_AGENT_RECOMMENDATION_REASON_CODES,
  IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS,
  IDENTITY_AGENT_DELEGATION_CREATE_FIELDS,
  IDENTITY_AGENT_REVOKE_ALL_FIELDS,
  IDENTITY_AGENT_MANDATE_SEARCH_FIELDS,
  IDENTITY_AGENT_ENDPOINT_DOMAIN_REJECTIONS,
  IDENTITY_AGENT_DELEGATION_MAX_DEPTH,
  IDENTITY_AGENT_REVOKE_ALL_BATCH_LIMIT,
} = require('../src');

const BASE_URL = 'https://gw.example.com';
const TOKEN_PATH = '/api/v1/auth/token';
const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const DOMAIN_ID = '5d6e7f80-9a1b-4c2d-8e3f-4a5b6c7d8e9f';
const SUBJECT = 'customer-test-001';
const PROOF = {
  httpSignature: {
    signature: 'sig1=:dGVzdA==:',
    signatureInput: 'sig1=("@method" "@authority" "@path");created=1765180800;nonce="n1";keyid="k1";tag="web-bot-auth"',
    signatureAgent: '"https://agent.example"',
    method: 'POST',
    authority: 'mcp.shop.example',
    path: '/mcp',
  },
};

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, headers: new Map(), text: async () => JSON.stringify(body) };
}

function makeClient(responder = () => jsonResponse(200, { success: true, data: {} })) {
  const keys = LunixiClient.generateKeyPair();
  const calls = [];
  const fetch = async (url, options = {}) => {
    const call = { url: String(url), ...options };
    if (call.url === BASE_URL + TOKEN_PATH) return jsonResponse(200, { access_token: 'at_test_1', expires_in: 1800 });
    calls.push(call);
    return responder(call);
  };
  const client = new LunixiClient({ baseUrl: BASE_URL, keyId: 'mk_test_sk_kid_1', privateKey: keys.privateKey, fetch, maxRetries: 0 });
  return { identity: client.identity, calls };
}

const bodyOf = (call) => (call.body ? JSON.parse(call.body) : null);

function mandateRequest(extra = {}) {
  return {
    subject: { type: 'account', id: SUBJECT },
    agent: { issuerId: 'agent.example.com' },
    limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY' },
    validUntil: '2027-01-08T00:00:00Z',
    ...extra,
  };
}

// ── Value lists and routes ──────────────────────────────────────────────────

test('value lists: new members appended in server order', () => {
  assert.deepEqual(IDENTITY_AGENT_MANDATE_REASON_CODES.slice(-4), ['agent_operations_suspended', 'issuer_inactive', 'parent_not_active', 'amount_not_allowed']);
  assert.equal(IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS.at(-1), 'agent_operations_suspended');
  assert.deepEqual(IDENTITY_AGENT_RESERVATION_OUTCOMES.slice(-3), ['agent_operations_suspended', 'issuer_inactive', 'parent_not_active']);
  assert.equal(IDENTITY_AGENT_RECOMMENDATION_REASON_CODES.at(-1), 'agent_operations_suspended');
  assert.deepEqual([...IDENTITY_AGENT_RESERVATION_RELEASE_REASONS], ['requested', 'expired', 'subject_erased', 'mandate_revoked']);
  assert.deepEqual([...IDENTITY_AGENT_VERIFY_INCLUDE_VALUES], ['trust', 'agentHistory']);
  assert.equal(IDENTITY_AGENT_VERIFY_FIELDS.at(-1), 'include');
  assert.deepEqual(IDENTITY_AGENT_MANDATE_CREATE_FIELDS.slice(-3), ['integrity', 'delegation', 'confirmation']);
  assert.ok(!IDENTITY_AGENT_DELEGATION_CREATE_FIELDS.includes('confirmation'));
  assert.deepEqual(IDENTITY_AGENT_DELEGATION_CREATE_FIELDS.slice(-2), ['agentProof', 'idempotencyKey']);
  assert.deepEqual([...IDENTITY_AGENT_REVOKE_ALL_FIELDS], ['subjectRef', 'issuerId', 'reason']);
  assert.equal(IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS.length, 17);
  assert.equal(IDENTITY_AGENT_ENDPOINT_DOMAIN_REJECTIONS.length, 10);
  assert.equal(IDENTITY_AGENT_DELEGATION_MAX_DEPTH, 3);
  assert.equal(IDENTITY_AGENT_REVOKE_ALL_BATCH_LIMIT, 500);
  assert.equal(IdentityAgentErrorCode.MANDATE_DELEGATION_REFUSED, 'identity.agent_mandate.delegation_refused');
  assert.equal(IdentityAgentErrorCode.PUBLISHER_DIRECTORY_ISSUER_CONFLICT, 'identity.agent_publisher_directory.issuer_conflict');
  assert.equal(IDENTITY_ROUTES.setAgentEmergencyStop.method, 'PUT');
  assert.equal(IDENTITY_ROUTES.removeAgentEndpointDomain.method, 'DELETE');
  assert.equal(IDENTITY_ROUTES.disableAgentPublisherDirectoryEntry.method, 'DELETE');
  assert.equal(IDENTITY_ROUTES.createAgentMandateDelegation.path, '/api/v1/identity/agent-mandates/:mandateId/delegations');
  assert.ok(!IDENTITY_ROUTES.createAgentMandate.required.includes('limits'));
  assert.ok(IDENTITY_ROUTES.listAgentMandates.query.includes('parentMandateId'));
});

// ── Bulk revoke ─────────────────────────────────────────────────────────────

test('agentMandates.revokeAll sends exactly one selector; refuses none or both without echoing the customer id', async () => {
  const result = {
    selector: 'issuer', mandatesRevoked: 500, alreadyRevoked: 0, reservationsReleased: 3, sessionsEnded: 2, processed: 500, hasMore: true, batchLimit: 500,
  };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: result }));
  assert.deepEqual(await identity.agentMandates.revokeAll({ issuerId: 'agent.example.com', reason: 'publisher_incident' }), result);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates/revoke-all`);
  assert.deepEqual(bodyOf(calls[0]), { issuerId: 'agent.example.com', reason: 'publisher_incident' });
  await identity.agentMandates.revokeAll({ subjectRef: SUBJECT });
  assert.deepEqual(bodyOf(calls[1]), { subjectRef: SUBJECT });

  await assert.rejects(identity.agentMandates.revokeAll({}), /Exactly one of subjectRef or issuerId/);
  await assert.rejects(identity.agentMandates.revokeAll({ subjectRef: SUBJECT, issuerId: 'agent.example.com' }),
    (error) => error instanceof ConfigurationError && !error.message.includes(SUBJECT));
  await assert.rejects(identity.agentMandates.revokeAll({ issuerId: 'bad issuer' }), /issuerId has an invalid format/);
  await assert.rejects(identity.agentMandates.revokeAll({ issuerId: 'agent.example.com', merchantId: 'm' }), /does not accept merchantId/);
  assert.equal(calls.length, 2);
});

// ── Searching the mandates of one customer ──────────────────────────────────

test('agentMandates.search posts the customer id in the body (never the URL) and returns a page like list', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, {
    success: true, data: [{ id: MANDATE_ID, status: 'active' }], pageInfo: { hasMore: true, nextCursor: 'cur_test_2' },
  }));
  const page = await identity.agentMandates.search({ subjectRef: SUBJECT, status: 'active', issuerId: 'agent.example.com', limit: 20, cursor: 'cur_test_1' });
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates/search`);
  assert.ok(!calls[0].url.includes(SUBJECT), 'the customer id never goes in the URL');
  assert.deepEqual(bodyOf(calls[0]), { subjectRef: SUBJECT, status: 'active', issuerId: 'agent.example.com', limit: 20, cursor: 'cur_test_1' });
  assert.deepEqual(page.items.map((mandate) => mandate.id), [MANDATE_ID]);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, 'cur_test_2');
  await identity.agentMandates.search({ subjectRef: SUBJECT });
  assert.deepEqual(bodyOf(calls[1]), { subjectRef: SUBJECT });
  assert.deepEqual([...IDENTITY_AGENT_MANDATE_SEARCH_FIELDS], ['subjectRef', 'status', 'issuerId', 'limit', 'cursor']);
  assert.equal(IDENTITY_ROUTES.searchAgentMandates.method, 'POST');

  await assert.rejects(identity.agentMandates.search({}), /subjectRef is required/);
  await assert.rejects(identity.agentMandates.search(), ConfigurationError);
  await assert.rejects(identity.agentMandates.search({ subjectRef: ` ${SUBJECT}` }), (error) => error instanceof ConfigurationError && !error.message.includes(SUBJECT));
  await assert.rejects(identity.agentMandates.search({ subjectRef: 'x'.repeat(257) }), ConfigurationError);
  await assert.rejects(identity.agentMandates.search({ subjectRef: SUBJECT, status: 'paused' }), /status must be one of/);
  await assert.rejects(identity.agentMandates.search({ subjectRef: SUBJECT, issuerId: 'bad issuer' }), /issuerId has an invalid format/);
  await assert.rejects(identity.agentMandates.search({ subjectRef: SUBJECT, limit: 101 }), /limit must be an integer from 1 to 100/);
  await assert.rejects(identity.agentMandates.search({ subjectRef: SUBJECT, parentMandateId: MANDATE_ID }), /does not accept parentMandateId/);
  assert.equal(calls.length, 2);
});

// ── Emergency stop ──────────────────────────────────────────────────────────

test('agents.getEmergencyStop / setEmergencyStop: GET and PUT, reason required when turning it on', async () => {
  const view = { suspended: true, version: 4, changedBy: 'api-key:kid_1', changedAt: '2026-12-08T10:00:00.000Z', reason: 'incident', history: [] };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { changed: true, ...view } }));
  await identity.agents.getEmergencyStop();
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/policy/emergency-stop`);
  assert.equal((await identity.agents.setEmergencyStop({ suspended: true, reason: 'incident' })).changed, true);
  assert.equal(calls[1].method, 'PUT');
  assert.deepEqual(bodyOf(calls[1]), { suspended: true, reason: 'incident' });
  await identity.agents.setEmergencyStop({ suspended: false });
  assert.deepEqual(bodyOf(calls[2]), { suspended: false });

  await assert.rejects(identity.agents.setEmergencyStop({ suspended: true }), /reason is required/);
  await assert.rejects(identity.agents.setEmergencyStop({ suspended: true, reason: '   ' }), /reason is required/);
  await assert.rejects(identity.agents.setEmergencyStop({ suspended: 'yes', reason: 'x' }), /suspended must be a boolean/);
  await assert.rejects(identity.agents.setEmergencyStop({ suspended: true, reason: 'x'.repeat(257) }), /longer than 256/);
  await assert.rejects(identity.agents.setEmergencyStop({ suspended: true, reason: 'x', changedBy: 'me' }), /does not accept changedBy/);
  assert.equal(calls.length, 3);
});

// ── Delegation ──────────────────────────────────────────────────────────────

test('agentMandates.create sends delegation; maxDepth rules are checked before sending', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { id: MANDATE_ID } }));
  await identity.agentMandates.create(mandateRequest({ delegation: { allowed: true, maxDepth: 2 } }));
  assert.deepEqual(bodyOf(calls[0]).delegation, { allowed: true, maxDepth: 2 });
  await identity.agentMandates.create(mandateRequest({ delegation: { allowed: false } }));
  assert.deepEqual(bodyOf(calls[1]).delegation, { allowed: false });

  await assert.rejects(identity.agentMandates.create(mandateRequest({ delegation: { allowed: true } })), /delegation\.maxDepth is required/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ delegation: { allowed: true, maxDepth: 4 } })), /from 1 to 3/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ delegation: { allowed: true, maxDepth: 0 } })), /from 1 to 3/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ delegation: { allowed: false, maxDepth: 1 } })), /only accepted with allowed: true/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ delegation: { allowed: 'yes' } })), /delegation\.allowed must be a boolean/);
  await assert.rejects(identity.agentMandates.create(mandateRequest({ delegation: { allowed: true, maxDepth: 1, depth: 1 } })), /does not accept depth/);
  assert.equal(calls.length, 2);
});

test('agentMandates.createDelegation: POST the delegated body with the delegating agent proof and the idempotency key', async () => {
  const child = { id: '9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f', parentMandateId: MANDATE_ID, depth: 1, replayed: false };
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: child }));
  const request = {
    ...mandateRequest({ agent: { issuerId: 'helper.agent.example' }, limits: { perTransactionMax: '10000', totalMax: '20000', currency: 'TRY' } }),
    agentProof: PROOF,
    idempotencyKey: 'delegate-test-0001',
  };
  assert.deepEqual(await identity.agentMandates.createDelegation(MANDATE_ID, request), child);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates/${MANDATE_ID}/delegations`);
  const body = bodyOf(calls[0]);
  assert.equal(body.idempotencyKey, 'delegate-test-0001');
  assert.equal(body.agentProof.httpSignature.authority, 'mcp.shop.example');
  assert.equal(body.agent.issuerId, 'helper.agent.example');
  assert.equal(Object.prototype.hasOwnProperty.call(body, 'confirmation'), false);
});

test('agentMandates.createDelegation refuses confirmation, a missing proof and a missing key before sending', async () => {
  const { identity, calls } = makeClient();
  const base = { ...mandateRequest(), agentProof: PROOF, idempotencyKey: 'delegate-test-0002' };
  await assert.rejects(identity.agentMandates.createDelegation(MANDATE_ID, { ...base, confirmation: {} }), /does not accept confirmation/);
  const { agentProof: _proof, ...noProof } = base;
  await assert.rejects(identity.agentMandates.createDelegation(MANDATE_ID, noProof), /agentProof is required/);
  await assert.rejects(identity.agentMandates.createDelegation(MANDATE_ID, { ...base, agentProof: {} }), /agentProof\.httpSignature is required/);
  const { idempotencyKey: _key, ...noKey } = base;
  await assert.rejects(identity.agentMandates.createDelegation(MANDATE_ID, noKey), /idempotencyKey is required/);
  await assert.rejects(identity.agentMandates.createDelegation('parent-1', base), /mandateId must be a UUID/);
  assert.equal(calls.length, 0);
});

test('agentMandates.createDelegation: a broken rule comes back as ApiError delegation_refused with details', async () => {
  const refusal = {
    success: false, code: 'identity.agent_mandate.delegation_refused', message: 'Delegated mandate refused: limits.totalMax (exceeds_parent).',
    details: { field: 'limits.totalMax', reason: 'exceeds_parent' },
  };
  const { identity } = makeClient(() => jsonResponse(400, refusal));
  await assert.rejects(identity.agentMandates.createDelegation(MANDATE_ID, { ...mandateRequest(), agentProof: PROOF, idempotencyKey: 'delegate-test-0003' }),
    (error) => error instanceof ApiError && error.statusCode === 400 && error.code === IdentityAgentErrorCode.MANDATE_DELEGATION_REFUSED);
});

test('agentMandates.getChain and list({ parentMandateId })', async () => {
  const chain = { mandateId: MANDATE_ID, depth: 0, ancestors: [], children: [], childrenHasMore: false };
  const { identity, calls } = makeClient((call) => jsonResponse(200, call.url.includes('/chain')
    ? { success: true, data: chain }
    : { success: true, data: [], pageInfo: { hasMore: false, nextCursor: null } }));
  assert.deepEqual(await identity.agentMandates.getChain(MANDATE_ID), chain);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agent-mandates/${MANDATE_ID}/chain`);
  await identity.agentMandates.list({ parentMandateId: MANDATE_ID });
  assert.equal(new URL(calls[1].url).searchParams.get('parentMandateId'), MANDATE_ID);
  await assert.rejects(identity.agentMandates.list({ parentMandateId: 'nope' }), /parentMandateId must be a UUID/);
});

// ── No-money mandates ───────────────────────────────────────────────────────

test('no-money mandate: limits may be left out for an action list of catalog actions only', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { id: MANDATE_ID } }));
  const reads = [{ code: 'account.balance_read' }, { code: 'account.transactions_read' }];
  const { limits: _limits, ...withoutLimits } = mandateRequest({ actions: reads });
  await identity.agentMandates.create(withoutLimits);
  assert.equal(Object.prototype.hasOwnProperty.call(bodyOf(calls[0]), 'limits'), false);
  await identity.agentMandates.create({ ...withoutLimits, limits: { maxCount: 20 } });
  assert.deepEqual(bodyOf(calls[1]).limits, { maxCount: 20 });

  await assert.rejects(identity.agentMandates.create({ ...withoutLimits, actions: undefined }), /required unless actions lists only catalog actions/);
  await assert.rejects(identity.agentMandates.create({ ...withoutLimits, actions: [{ code: 'custom:report_export' }] }),
    /required unless actions lists only catalog actions/);
  await assert.rejects(identity.agentMandates.create({ ...withoutLimits, confirmationAbove: '0' }), /confirmationAbove needs the money limits/);
  await assert.rejects(identity.agentMandates.create({ ...withoutLimits, velocity: [{ windowSeconds: 3600, maxAmount: '100' }] }),
    /velocity\[0\]\.maxAmount needs the money limits/);
  await assert.rejects(identity.agentMandates.create({ ...withoutLimits, limits: { currency: 'TRY' } }), /limits\.perTransactionMax/);
  assert.equal(calls.length, 2);
});

// ── Verify include, issuer history ──────────────────────────────────────────

test('agents.verify sends include (distinct values; an empty list is not sent)', async () => {
  const { identity, calls } = makeClient(() => jsonResponse(200, { success: true, data: { verificationId: 'agv_test' } }));
  const base = { agentProof: PROOF, surface: 'mcp', idempotencyKey: 'verify-test-0001' };
  await identity.agents.verify({ ...base, include: ['trust', 'agentHistory'] });
  assert.deepEqual(bodyOf(calls[0]).include, ['trust', 'agentHistory']);
  await identity.agents.verify({ ...base, include: [] });
  assert.equal(Object.prototype.hasOwnProperty.call(bodyOf(calls[1]), 'include'), false);
  await assert.rejects(identity.agents.verify({ ...base, include: ['score'] }), /include\[0\] must be one of trust, agentHistory/);
  await assert.rejects(identity.agents.verify({ ...base, include: ['trust', 'trust'] }), /include\[1\] is listed twice/);
  await assert.rejects(identity.agents.verify({ ...base, include: 'trust' }), /include must be a list/);
  assert.equal(calls.length, 2);
});

test('agents.getIssuerHistory: GET with the encoded publisher id and keyId; 404 as ApiError', async () => {
  const answers = [
    jsonResponse(200, { success: true, data: { issuerId: 'agent.example.com', keyId: 'k1', windowCapped: false } }),
    jsonResponse(404, { success: false, code: 'identity.agent_history.issuer_not_found', message: 'Agent issuer not found.' }),
  ];
  const { identity, calls } = makeClient(() => answers.shift());
  await identity.agents.getIssuerHistory('agent.example.com', { keyId: 'k1' });
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/api/v1/identity/agents/issuers/agent.example.com/history');
  assert.equal(url.searchParams.get('keyId'), 'k1');
  await assert.rejects(identity.agents.getIssuerHistory('agent.example.com'),
    (error) => error instanceof ApiError && error.statusCode === 404 && error.code === IdentityAgentErrorCode.HISTORY_ISSUER_NOT_FOUND);
  await assert.rejects(identity.agents.getIssuerHistory('bad issuer'), /issuerId has an invalid format/);
  await assert.rejects(identity.agents.getIssuerHistory('agent.example.com', { keyId: 'bad key' }), /keyId has an invalid format/);
});

// ── Endpoint domains ────────────────────────────────────────────────────────

test('endpoint domains: list, add (value sent as given), remove', async () => {
  const domain = { id: DOMAIN_ID, domain: 'mcp.shop.example', createdBy: 'api-key:kid_1', createdAt: '2026-12-08T10:00:00.000Z' };
  const { identity, calls } = makeClient((call) => jsonResponse(200, {
    success: true,
    data: call.method === 'DELETE' ? { removed: true, domain } : call.method === 'POST' ? { added: true, domain } : { items: [domain], maxItems: 50 },
  }));
  assert.equal((await identity.agents.listEndpointDomains()).maxItems, 50);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/endpoint-domains`);
  await identity.agents.addEndpointDomain({ domain: 'API.Shop.Example:8443' });
  assert.deepEqual(bodyOf(calls[1]), { domain: 'API.Shop.Example:8443' });
  await identity.agents.removeEndpointDomain(DOMAIN_ID);
  assert.equal(calls[2].method, 'DELETE');
  assert.equal(calls[2].url, `${BASE_URL}/api/v1/identity/agents/endpoint-domains/${DOMAIN_ID}`);
  await assert.rejects(identity.agents.removeEndpointDomain('d-1'), /domainId must be a UUID/);
});

test('endpoint domain: the server rules are checked before sending', async () => {
  const { identity, calls } = makeClient();
  const refuse = (domain, pattern) => assert.rejects(identity.agents.addEndpointDomain({ domain }), pattern);
  await refuse('https://mcp.shop.example', /must not have a scheme/);
  await refuse('mcp.shop.example/path', /must not have a path/);
  await refuse('*.shop.example', /must not be a wildcard/);
  await refuse('user@mcp.shop.example', /must not contain user info/);
  await refuse('mcp shop.example', /must not contain whitespace/);
  await refuse('192.0.2.10', /not an IP address/);
  await refuse('[2001:db8::1]:443', /not an IP address/);
  await refuse('localhost', /invalid host name/);
  await refuse('mcp.shop.123', /invalid host name/);
  await refuse('-mcp.shop.example', /invalid host name/);
  await refuse('mcp.shop.example:0', /invalid port/);
  await refuse('mcp.shop.example:08443', /invalid port/);
  await refuse('mcp.shop.example:65536', /invalid port/);
  await refuse('', /domain is required/);
  await refuse(`${'a'.repeat(255)}.example`, /longer than 260|invalid host name/);
  assert.equal(calls.length, 0);
  await identity.agents.addEndpointDomain({ domain: 'mcp.shop.example.' });
  assert.equal(calls.length, 1);
});

test('endpoint domain limit: 409 limit_reached comes back as ApiError', async () => {
  const { identity } = makeClient(() => jsonResponse(409, {
    success: false, code: 'identity.agent_endpoint_domain.limit_reached', message: 'Limit reached.', details: { maxItems: 50 },
  }));
  await assert.rejects(identity.agents.addEndpointDomain({ domain: 'mcp.shop.example' }),
    (error) => error instanceof ApiError && error.statusCode === 409 && error.code === IdentityAgentErrorCode.ENDPOINT_DOMAIN_LIMIT_REACHED);
});

// ── Publisher directory ─────────────────────────────────────────────────────

test('publisher directory: list, enable (POST), disable (DELETE); 409 codes as ApiError', async () => {
  const answers = [
    jsonResponse(200, { success: true, data: { items: [] } }),
    jsonResponse(200, { success: true, data: { changed: true, entry: { directoryId: 'example-agent', enabled: true } } }),
    jsonResponse(200, { success: true, data: { changed: true, directoryId: 'example-agent' } }),
    jsonResponse(409, { success: false, code: 'identity.agent_publisher_directory.entry_suspended', message: 'Suspended.' }),
  ];
  const { identity, calls } = makeClient(() => answers.shift());
  await identity.agents.listPublisherDirectory();
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/identity/agents/publisher-directory`);
  await identity.agents.enablePublisherDirectoryEntry('example-agent');
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].url, `${BASE_URL}/api/v1/identity/agents/publisher-directory/example-agent/enable`);
  await identity.agents.disablePublisherDirectoryEntry('example-agent');
  assert.equal(calls[2].method, 'DELETE');
  assert.equal(calls[2].url, `${BASE_URL}/api/v1/identity/agents/publisher-directory/example-agent`);
  await assert.rejects(identity.agents.enablePublisherDirectoryEntry('example-agent'),
    (error) => error instanceof ApiError && error.statusCode === 409 && error.code === IdentityAgentErrorCode.PUBLISHER_DIRECTORY_ENTRY_SUSPENDED);
  await assert.rejects(identity.agents.enablePublisherDirectoryEntry('Example Agent'), /directoryId has an invalid format/);
});
