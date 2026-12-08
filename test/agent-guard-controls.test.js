'use strict';

/*
 * Agent guard and the server's agent controls: the emergency stop
 * (`agent_operations_suspended`), an inactive publisher (`issuer_inactive`)
 * and an inactive ancestor of a delegated mandate (`parent_not_active`)
 * refuse the call before any policy, with that exact reason, and never fail
 * open. The `include` option passes the trust layers and the agent history
 * to the policy and the history counts to the audit event.
 * Server tables: identity-service `agent-recommendation.policy.ts`
 * (SUSPENDED_OUTCOME), `agent-verification.policy.ts` (consumption gate),
 * `agent-mandate.interface.ts` (reasons and outcomes).
 * Every key, header, reference and amount here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  guardAgentTool,
  createAgentGate,
  AgentGuardRejectedError,
  AgentGuardReasonCode,
  strictAgentPolicy,
  balancedAgentPolicy,
  observeAgentPolicy,
  AgentGuardDecision,
  bankTransferToolTemplate,
  accountReadToolTemplate,
  cardSettingToolTemplate,
  extendAgentToolMapping,
  ConfigurationError,
} = require('../src');

const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const RESERVATION_ID = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const CHALLENGE_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const SIGNED_HEADERS = {
  signature: 'sig1=:dGVzdC1zaWduYXR1cmUtdmFsdWU=:',
  'signature-input': 'sig1=("@method" "@authority" "@path" "signature-agent");created=1765180800;nonce="n-test";keyid="kid-test";tag="web-bot-auth"',
  'signature-agent': '"https://agent.example"',
};
const SUBJECT = 'customer-test-42';
const ARGS = Object.freeze({ transferReference: 'TRF-TEST-1', amount: '125.50', currency: 'TRY', toIban: 'TR000000000000000000000001' });
const ASSERTION = Object.freeze({
  type: 'webauthn',
  challengeId: CHALLENGE_ID,
  credentialId: 'Y3JlZGVudGlhbC10ZXN0',
  clientDataJSON: 'Y2xpZW50LWRhdGEtdGVzdA',
  authenticatorData: 'AAAAAAAAAAAAAAAAAAAA',
  signature: 'c2lnbmF0dXJlLXRlc3Q',
});

function httpContext() {
  return {
    customerId: SUBJECT,
    mandateId: MANDATE_ID,
    request: { method: 'POST', url: '/mcp', headers: { host: 'bank.example.com', ...SIGNED_HEADERS } },
  };
}

const TRANSFER = bankTransferToolTemplate({
  toolName: 'send_fast_transfer',
  amount: 'amount',
  amountFormat: 'decimal',
  currency: 'currency',
  recipientRef: 'toIban',
  subjectRef: (args, callContext) => callContext.customerId,
  mandateId: (args, callContext) => callContext.mandateId,
});

const HELD = Object.freeze({
  requested: true, performed: true, outcome: 'allowed', reservationId: RESERVATION_ID, expiresAt: '2026-12-08T10:05:00.000Z',
  reservationStatus: 'reserved', replayed: false, status: 'active', availableTotal: '187500',
});

function answer({ mandate = { status: 'valid', userConfirmed: false }, reservation = HELD, recommendation, extra = {} } = {}) {
  return {
    verificationId: 'agv_test',
    snapshotId: 'idsnp_agv_test',
    surface: 'mcp',
    agent: {
      classification: 'verified_agent', declaredBy: 'signature', inputModes: [], humanEvidence: 'not_measured', mandate, evidence: [], reasonCodes: [], observations: [],
    },
    mandateConsumption: { requested: false, performed: false, skippedReason: 'consume_not_requested' },
    ...(reservation === null ? {} : { mandateReservation: reservation }),
    ...(recommendation ? { recommendation } : {}),
    proof: { verifiable: false, alg: 'HS256' },
    computedAt: '2026-12-08T10:00:00.000Z',
    expiresAt: '2026-12-08T10:05:00.000Z',
    replayed: false,
    ...extra,
  };
}

function stubIdentity({ verify = () => answer(), confirm } = {}) {
  const calls = { verify: [], commit: [], release: [], confirm: [] };
  return {
    calls,
    agents: {
      async verify(request) { calls.verify.push(request); return verify(request); },
      async commitReservation(id, options) {
        calls.commit.push({ id, options });
        return { reservationId: id, outcome: 'committed', applied: true, reservationStatus: 'committed', userConfirmed: false };
      },
      async confirmReservation(id, options) { calls.confirm.push({ id, options }); return confirm(id, options); },
      async releaseReservation(id, options) {
        calls.release.push({ id, options });
        return { reservationId: id, outcome: 'released', applied: true, reservationStatus: 'released', userConfirmed: false };
      },
    },
  };
}

function options(identity, extra = {}) {
  return {
    identity,
    mapping: TRANSFER,
    policy: 'strict',
    requestId: (callContext, args) => `${callContext.customerId}:${args.transferReference}`,
    commitRetryDelayMs: 0,
    ...extra,
  };
}

const SUSPENDED_HOLD = Object.freeze({ requested: true, performed: false, skippedReason: 'agent_operations_suspended' });
const SUSPENDED_RECOMMENDATION = Object.freeze({
  decision: 'deny', reasonCodes: ['agent_operations_suspended'], policy: 'observe', policyVersion: 3,
  wouldDecide: 'deny', wouldDecideReasonCodes: ['agent_operations_suspended'],
});

test('reason codes: the three server controls are explicit guard reason codes', () => {
  assert.equal(AgentGuardReasonCode.AGENT_OPERATIONS_SUSPENDED, 'agent_operations_suspended');
  assert.equal(AgentGuardReasonCode.ISSUER_INACTIVE, 'issuer_inactive');
  assert.equal(AgentGuardReasonCode.PARENT_NOT_ACTIVE, 'parent_not_active');
});

test('emergency stop: the hold was skipped → deny agent_operations_suspended before the policy, under every preset and a custom policy', async () => {
  for (const policy of ['strict', 'balanced', 'observe', () => AgentGuardDecision.allow()]) {
    const identity = stubIdentity({ verify: () => answer({ reservation: SUSPENDED_HOLD }) });
    let ran = false;
    let policyCalls = 0;
    const run = typeof policy === 'function' ? (ctx) => { policyCalls += 1; return policy(ctx); } : policy;
    const tool = guardAgentTool(async () => { ran = true; }, options(identity, { policy: run }));
    await assert.rejects(tool(ARGS, httpContext()), (error) => error instanceof AgentGuardRejectedError
      && error.outcome === 'deny' && error.reason === 'agent_operations_suspended' && error.reasonCodes.length === 1);
    assert.equal(ran, false);
    assert.equal(policyCalls, 0, 'the policy is not asked');
    assert.equal(identity.calls.release.length, 0, 'nothing was held');
  }
});

test('emergency stop: a data read without a mandate is refused through the recommendation code (no fail-open either)', async () => {
  const read = accountReadToolTemplate({ toolName: 'read_transactions', accountRef: 'account' });
  const identity = stubIdentity({ verify: () => answer({ mandate: { status: 'none', userConfirmed: false }, reservation: null, recommendation: SUSPENDED_RECOMMENDATION }) });
  const tool = guardAgentTool(async () => 'rows', options(identity, {
    mapping: read, policy: 'balanced', failOpenFor: ['data_read'], requestId: () => 'read-1',
  }));
  await assert.rejects(tool({ account: 'acc-1' }, httpContext()), (error) => error.reason === 'agent_operations_suspended');
});

test('inactive publisher and inactive ancestor: the mandate reason or the hold outcome is the first reason', async () => {
  const issuer = stubIdentity({
    verify: () => answer({
      mandate: { status: 'mismatch', userConfirmed: false, reason: 'issuer_inactive' },
      reservation: { requested: true, performed: false, outcome: 'issuer_inactive', reservationStatus: 'rejected' },
    }),
  });
  await assert.rejects(guardAgentTool(async () => 'ran', options(issuer))(ARGS, httpContext()),
    (error) => error.outcome === 'deny' && error.reasonCodes.join(',') === 'issuer_inactive');

  const parent = stubIdentity({
    verify: () => answer({
      mandate: { status: 'mismatch', userConfirmed: false, reason: 'parent_not_active' },
      reservation: { requested: true, performed: false, outcome: 'parent_not_active', reservationStatus: 'rejected' },
      extra: {},
    }),
  });
  await assert.rejects(guardAgentTool(async () => 'ran', options(parent, { policy: 'observe' }))(ARGS, httpContext()),
    (error) => error.outcome === 'deny' && error.reason === 'parent_not_active');
});

test('ready policies mirror the server table: deny with the control reason under strict, balanced and observe', () => {
  const ctx = (verification, kind = 'money_movement') => ({
    verification, call: { mandateId: MANDATE_ID, kind }, reservation: { held: false }, transport: 'http', proofPresented: true, recommendation: null,
  });
  const suspended = answer({ reservation: SUSPENDED_HOLD });
  for (const policy of [strictAgentPolicy, balancedAgentPolicy, observeAgentPolicy]) {
    for (const kind of ['money_movement', 'commitment', 'setting_change', 'data_read']) {
      const decision = policy(ctx(suspended, kind));
      assert.equal(decision.outcome, 'deny');
      assert.deepEqual([...decision.reasonCodes], ['agent_operations_suspended']);
    }
  }
  // The most general reason wins when several are present.
  const both = answer({ mandate: { status: 'mismatch', userConfirmed: false, reason: 'parent_not_active' }, reservation: SUSPENDED_HOLD });
  assert.deepEqual([...strictAgentPolicy(ctx(both)).reasonCodes], ['agent_operations_suspended']);
});

test('confirm step answered with a control outcome refuses the call with that reason and releases the hold', async () => {
  const identity = stubIdentity({
    verify: () => answer({ mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } }),
    confirm: () => ({ reservationId: RESERVATION_ID, outcome: 'agent_operations_suspended', applied: false, reservationStatus: 'reserved', userConfirmed: false }),
  });
  let ran = false;
  const tool = guardAgentTool(async () => { ran = true; }, options(identity, { onConfirmationRequired: () => ASSERTION }));
  await assert.rejects(tool(ARGS, httpContext()), (error) => error.outcome === 'deny' && error.reason === 'agent_operations_suspended');
  assert.equal(ran, false);
  assert.equal(identity.calls.release.length, 1);
});

test('include: sent to verify; the policy sees trust and agentHistory; the audit event carries the counts only', async () => {
  const trust = {
    publisher: 'verified', session: { status: 'not_presented' }, bodyBound: true, userConfirmed: false,
    history: { firstSeenAt: '2026-11-01T00:00:00.000Z', verifications30d: 40, failedProofs30d: 1 },
  };
  const agentHistory = {
    issuerId: 'agent.example', firstSeenAt: '2026-11-01T00:00:00.000Z', lastSeenAt: '2026-12-08T09:00:00.000Z',
    last24h: { verifications: 3, failedProofs: 0 }, last30d: { verifications: 40, failedProofs: 1 }, windowCapped: false,
  };
  const identity = stubIdentity({ verify: () => answer({ extra: { trust, agentHistory } }) });
  const events = [];
  let seen = null;
  const policy = (ctx) => { seen = ctx; return strictAgentPolicy(ctx); };
  const tool = guardAgentTool(async () => 'ok', options(identity, { policy, include: ['trust', 'agentHistory'], onAudit: (event) => events.push(event) }));
  assert.equal(await tool(ARGS, httpContext()), 'ok');
  assert.deepEqual(identity.calls.verify[0].include, ['trust', 'agentHistory']);
  assert.deepEqual(seen.trust, trust);
  assert.deepEqual(seen.agentHistory, agentHistory);
  const decision = events.find((event) => event.event === 'decision');
  assert.deepEqual(decision.agentHistory, { last24h: { verifications: 3, failedProofs: 0 }, last30d: { verifications: 40, failedProofs: 1 } });
  assert.equal(JSON.stringify(events).includes('agent.example'), false, 'no publisher id in the audit events');
  assert.equal(JSON.stringify(events).includes('2026-11-01'), false, 'no timestamps from the history');
});

test('include: only the requested keys reach the policy; absent → the verify request and the context are unchanged', async () => {
  const onlyTrust = stubIdentity();
  let seen = null;
  await guardAgentTool(async () => 'ok', options(onlyTrust, {
    policy: (ctx) => { seen = ctx; return AgentGuardDecision.allow(); }, include: ['trust'],
  }))(ARGS, httpContext());
  assert.equal(seen.trust, null);
  assert.equal(Object.prototype.hasOwnProperty.call(seen, 'agentHistory'), false);

  const plain = stubIdentity();
  const events = [];
  await guardAgentTool(async () => 'ok', options(plain, {
    policy: (ctx) => { seen = ctx; return AgentGuardDecision.allow(); }, onAudit: (event) => events.push(event),
  }))(ARGS, httpContext());
  assert.equal(Object.prototype.hasOwnProperty.call(plain.calls.verify[0], 'include'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(seen, 'trust'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(seen, 'agentHistory'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(events[0], 'agentHistory'), false);
});

test('include: a wrong value is a setup error', () => {
  const identity = stubIdentity();
  for (const include of [[], ['score'], ['trust', 'trust'], 'trust']) {
    assert.throws(() => createAgentGate(options(identity, { include })), (error) => error instanceof ConfigurationError && /include must be a list/.test(error.message));
  }
});

test('mapping templates without an amount send no amount (usable with a no-money mandate)', async () => {
  const setting = extendAgentToolMapping(cardSettingToolTemplate({ toolName: 'freeze_card', instrumentRef: 'cardRef' }), {
    subjectRef: (args, callContext) => callContext.customerId, mandateId: (args, callContext) => callContext.mandateId,
  });
  const identity = stubIdentity();
  await guardAgentTool(async () => 'ok', options(identity, { mapping: setting, requestId: () => 'card-1' }))({ cardRef: 'card-test-1' }, httpContext());
  const request = identity.calls.verify[0];
  assert.equal(Object.prototype.hasOwnProperty.call(request, 'amount'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(request, 'currency'), false);
  assert.equal(request.reserve, true);
  assert.equal(Object.prototype.hasOwnProperty.call(identity.calls.commit[0].options, 'amount'), false);
});
