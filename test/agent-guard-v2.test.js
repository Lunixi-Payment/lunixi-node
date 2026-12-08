'use strict';

/*
 * Agent guard v2: tool mappings, ready policies, createAgentGate and
 * guardAgentTool. The identity client is replaced by a recording stub of
 * `agents.verify`, `agents.commitReservation` and `agents.releaseReservation`
 * (the HTTP contract of those calls is covered in identity-agent.test.js).
 * Every key, header, reference and amount here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  guardAgentTool,
  createAgentGate,
  agentGuardCallKeys,
  AgentGuardDecision,
  AgentGuardRejectedError,
  AgentGuardArgumentError,
  AgentGuardReasonCode,
  strictAgentPolicy,
  balancedAgentPolicy,
  observeAgentPolicy,
  agentGuardPolicies,
  defineAgentToolMapping,
  extendAgentToolMapping,
  readAgentToolCall,
  toMinorAmount,
  paymentToolMapping,
  walletPaymentToolMapping,
  walletTransferToolMapping,
  walletIbanPayoutToolMapping,
  walletTopUpToolMapping,
  refundToolMapping,
  bankTransferToolTemplate,
  cardSettingToolTemplate,
  loanToolTemplate,
  investmentOrderToolTemplate,
  accountReadToolTemplate,
  argumentsDigest,
  confirmationContextDigest,
  deriveConfirmationChallenge,
  streamableHttpProofExtractor,
  stdioProofExtractor,
  ConfigurationError,
  ApiError,
  ServiceUnavailableError,
  ValidationError,
} = require('../src');

const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const RESERVATION_ID = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const SIGNATURE_HEADER = 'sig1=:dGVzdC1zaWduYXR1cmUtdmFsdWU=:';
const SIGNATURE_INPUT = 'sig1=("@method" "@authority" "@path" "signature-agent");created=1765180800;nonce="n-test";keyid="kid-test";tag="web-bot-auth"';
const SIGNATURE_AGENT = '"https://agent.example"';
const SIGNED_HEADERS = { signature: SIGNATURE_HEADER, 'signature-input': SIGNATURE_INPUT, 'signature-agent': SIGNATURE_AGENT };
const SUBJECT = 'customer-test-42';
const RECIPIENT = 'TR000000000000000000000001';
const ARGS = Object.freeze({ transferReference: 'TRF-TEST-1', amount: '125.50', currency: 'TRY', toIban: RECIPIENT, fromAccount: 'acc-test-1' });

function httpContext(headers = SIGNED_HEADERS) {
  return {
    customerId: SUBJECT,
    mandateId: MANDATE_ID,
    request: { method: 'POST', url: '/mcp', headers: { host: 'bank.example.com', ...headers } },
  };
}

const TRANSFER = bankTransferToolTemplate({
  toolName: 'send_fast_transfer',
  amount: 'amount',
  amountFormat: 'decimal',
  currency: 'currency',
  recipientRef: 'toIban',
  accountRef: 'fromAccount',
  subjectRef: (args, callContext) => callContext.customerId,
  mandateId: (args, callContext) => callContext.mandateId,
});

function answer({ classification = 'verified_agent', mandate = { status: 'valid', userConfirmed: false }, reservation, action, replayed = false } = {}) {
  return {
    verificationId: 'agv_test',
    snapshotId: 'idsnp_agv_test',
    surface: 'mcp',
    agent: {
      classification, declaredBy: 'signature', inputModes: [], humanEvidence: 'not_measured', mandate, evidence: [], reasonCodes: [], observations: [],
    },
    mandateConsumption: { requested: false, performed: false, skippedReason: 'consume_not_requested' },
    ...(reservation === null ? {} : {
      mandateReservation: reservation ?? {
        requested: true, performed: true, outcome: 'allowed', reservationId: RESERVATION_ID, expiresAt: '2026-12-08T10:05:00.000Z',
        reservationStatus: 'reserved', replayed: false, status: 'active', availableTotal: '187500',
      },
    }),
    ...(action ? { action } : {}),
    proof: { verifiable: false, alg: 'HS256' },
    computedAt: '2026-12-08T10:00:00.000Z',
    expiresAt: '2026-12-08T10:05:00.000Z',
    replayed,
  };
}

function step(outcome, applied = true) {
  return {
    mandateId: MANDATE_ID, reservationId: RESERVATION_ID, outcome, applied, replayed: false, reservationStatus: applied ? outcome : 'expired',
    status: 'active', consumedTotal: '12550', consumedCount: 1, availableTotal: '187450',
  };
}

function stubIdentity({
  verify = () => answer(), commit = () => step('committed'), release = () => step('released'), confirm = () => ({ ...step('confirmed'), reservationStatus: 'reserved', userConfirmed: true }),
} = {}) {
  const calls = { verify: [], commit: [], release: [], confirm: [] };
  return {
    calls,
    agents: {
      async verify(request) { calls.verify.push(request); return verify(request); },
      async commitReservation(id, options) { calls.commit.push({ id, options }); return commit(id, options, calls.commit.length); },
      async confirmReservation(id, options) { calls.confirm.push({ id, options }); return confirm(id, options, calls.confirm.length); },
      async releaseReservation(id, options) { calls.release.push({ id, options }); return release(id, options); },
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

// ── Mappings ────────────────────────────────────────────────────────────────

test('mapping: paths, functions, exact decimal conversion and the verify request', async () => {
  const call = await readAgentToolCall(TRANSFER, ARGS, httpContext());
  assert.deepEqual({ ...call }, {
    toolName: 'send_fast_transfer', action: 'transfer.fast', kind: 'money_movement', productContext: null,
    amount: '12550', currency: 'TRY', recipientRef: RECIPIENT, accountRef: 'acc-test-1', instrumentRef: null, institutionRef: null,
    lookbackDays: null, subjectRef: SUBJECT, mandateId: MANDATE_ID,
  });
  assert.ok(Object.isFrozen(call));

  const nested = defineAgentToolMapping({
    toolName: 'pay_bill', action: 'payment.bill', kind: 'money_movement', amount: 'lines.0.total', currency: 'meta.currency',
    recipientRef: (args) => `biller:${args.billerCode}`,
  });
  const read = await readAgentToolCall(nested, { lines: [{ total: '4999' }], meta: { currency: 'TRY' }, billerCode: 'B-1' });
  assert.equal(read.amount, '4999');
  assert.equal(read.recipientRef, 'biller:B-1');

  const identity = stubIdentity();
  await guardAgentTool(async () => 'ok', options(identity))(ARGS, httpContext());
  const request = identity.calls.verify[0];
  assert.equal(request.amount, '12550');
  assert.equal(request.currency, 'TRY');
  assert.equal(request.action, 'transfer.fast');
  assert.equal(request.reserve, true);
  assert.equal(request.consume, undefined);
  assert.equal(request.mandateId, MANDATE_ID);
  assert.equal(request.subjectRef, SUBJECT);
  assert.equal(request.argumentsDigest, argumentsDigest(ARGS));
  assert.deepEqual(request.context, { toolName: 'send_fast_transfer', recipientRef: RECIPIENT, accountRef: 'acc-test-1' });
  assert.equal(request.agentProof.httpSignature.authority, 'bank.example.com');
});

test('mapping: decimal to minor units is exact per currency; nothing is rounded', () => {
  const cases = [
    ['125.5', 'TRY', '12550'], ['125.50', 'TRY', '12550'], ['125.500', 'TRY', '12550'], ['0.01', 'TRY', '1'],
    ['1000', 'JPY', '1000'], ['1.234', 'KWD', '1234'], ['92233720368547758.07', 'TRY', '9223372036854775807'],
  ];
  for (const [value, currency, expected] of cases) assert.equal(toMinorAmount(value, currency, 'decimal'), expected, `${value} ${currency}`);
  for (const [value, currency] of [['125.505', 'TRY'], ['1000.5', 'JPY'], ['0.00', 'TRY'], ['1e3', 'TRY'], ['-1', 'TRY'], ['12.5', 'XYZ'], [' 1', 'TRY']]) {
    assert.throws(() => toMinorAmount(value, currency, 'decimal'), (error) => error instanceof AgentGuardArgumentError && error.field === 'amount');
  }
  assert.equal(toMinorAmount('12500', 'TRY'), '12500');
  for (const value of ['012500', '125.00', 12500, '0']) {
    assert.throws(() => toMinorAmount(value, 'TRY'), (error) => error instanceof AgentGuardArgumentError && !error.message.includes(String(value)));
  }
});

test('mapping: an unusable argument names the field, never the value', async () => {
  const cases = [
    [{ ...ARGS, amount: 125.5 }, 'amount'],
    [{ ...ARGS, amount: '125.505' }, 'amount'],
    [{ ...ARGS, amount: undefined }, 'amount'],
    [{ ...ARGS, currency: 'try' }, 'currency'],
    [{ ...ARGS, toIban: ` ${RECIPIENT}` }, 'recipientRef'],
  ];
  for (const [args, field] of cases) {
    await assert.rejects(readAgentToolCall(TRANSFER, args, httpContext()), (error) => error instanceof AgentGuardArgumentError
      && error.field === field && !error.message.includes(RECIPIENT));
  }
  const read = accountReadToolTemplate({ toolName: 'read_transactions', accountRef: 'account', lookbackDays: 'days' });
  assert.equal((await readAgentToolCall(read, { account: 'acc-1', days: 90 })).lookbackDays, 90);
  assert.equal((await readAgentToolCall(read, { account: 'acc-1', days: '30' })).lookbackDays, 30);
  await assert.rejects(readAgentToolCall(read, { account: 'acc-1', days: 4000 }), (error) => error.field === 'lookbackDays');
  await assert.rejects(readAgentToolCall(extendAgentToolMapping(read, { mandateId: 'm' }), { account: 'acc-1', m: 'not-a-uuid' }),
    (error) => error.field === 'mandateId');
});

test('mapping: ready mappings follow the SDK method arguments; templates fill in defaults', async () => {
  assert.deepEqual([paymentToolMapping.action, paymentToolMapping.amount, paymentToolMapping.currency], ['payment.card', 'amount', 'currency']);
  assert.equal(walletPaymentToolMapping.action, 'payment.wallet');
  assert.deepEqual([walletIbanPayoutToolMapping.action, walletIbanPayoutToolMapping.recipientRef, walletIbanPayoutToolMapping.accountRef],
    ['wallet.withdraw_iban', 'iban', 'sourceWalletAccountId']);
  assert.deepEqual([walletTopUpToolMapping.action, walletTopUpToolMapping.accountRef], ['wallet.top_up', 'creditWalletAccountId']);
  assert.equal(refundToolMapping.action, 'custom:payment_refund');
  for (const mapping of [paymentToolMapping, walletPaymentToolMapping, walletTransferToolMapping, walletIbanPayoutToolMapping, walletTopUpToolMapping, refundToolMapping]) {
    assert.equal(mapping.kind, 'money_movement');
    assert.ok(Object.isFrozen(mapping));
  }
  const byPhone = await readAgentToolCall(walletTransferToolMapping, { amount: '500', currency: 'TRY', destinationPhone: '+900000000000', sourceWalletAccountId: 'wa-1' });
  assert.equal(byPhone.recipientRef, '+900000000000');
  const byNumber = await readAgentToolCall(walletTransferToolMapping, { amount: '500', currency: 'TRY', destinationWalletNo: 'W-1', destinationPhone: '+900000000000' });
  assert.equal(byNumber.recipientRef, 'W-1');

  assert.deepEqual([cardSettingToolTemplate({ toolName: 'card_settings', instrumentRef: 'cardId' }).kind, loanToolTemplate({ toolName: 'draw', amount: 'a', currency: 'c' }).kind,
    investmentOrderToolTemplate({ toolName: 'buy_fund', amount: 'a', currency: 'c', instrumentRef: 'fund' }).action],
  ['setting_change', 'commitment', 'investment.fund_trade']);
  assert.throws(() => bankTransferToolTemplate({ toolName: 'send', amount: 'a', currency: 'c' }), /needs recipientRef/);
});

// ── Configuration errors ────────────────────────────────────────────────────

test('configuration errors are thrown when the guard is created', () => {
  const identity = stubIdentity();
  const { policy: _policy, ...withoutPolicy } = options(identity);
  assert.throws(() => guardAgentTool(async () => {}, withoutPolicy), /policy is required: strict, balanced, observe or your own function. There is no default/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { policy: 'lenient' })), /policy must be strict, balanced, observe or a function/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { mapping: { toolName: 'x' } })), /mapping is required/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { requestId: 'fixed' })), /requestId must be a function/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { failOpenFor: ['money_movement'] })), /failOpenFor can only list data_read/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { reserveTtlSeconds: 5 })), /reserveTtlSeconds must be an integer from 10 to 900/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { commitAttempts: 9 })), /commitAttempts must be an integer from 1 to 5/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { identity: {} })), /identity must be/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { onAudit: 'log' })), /onAudit must be a function/);
  assert.throws(() => guardAgentTool(null, options(identity)), /handler must be a function/);
  assert.throws(() => guardAgentTool(async () => {}, options(identity, { onReject: true })), /onReject must be a function/);
  for (const spec of [
    { toolName: 'x', action: 'Transfer', kind: 'data_read' },
    { toolName: 'x', action: 'account.balance_read', kind: 'reading' },
    { toolName: 'x', action: 'transfer.fast', kind: 'money_movement' },
    { toolName: 'x', action: 'account.balance_read', kind: 'data_read', accountRef: '__proto__.polluted' },
    { toolName: 'x', action: 'account.balance_read', kind: 'data_read', amount: 'amount' },
    { toolName: 'x', action: 'account.balance_read', kind: 'data_read', unknownField: 'x' },
    { toolName: 'bad name', action: 'account.balance_read', kind: 'data_read' },
  ]) {
    assert.throws(() => defineAgentToolMapping(spec), ConfigurationError);
  }
});

// ── Policy decision tables ──────────────────────────────────────────────────

const AGENTS = {
  verified: 'verified_agent',
  failed: 'verification_failed',
  noProof: 'none',
};
const MANDATES = {
  ok: { mandateId: MANDATE_ID, mandate: { status: 'valid', userConfirmed: false }, reservation: { requested: true, held: true, reservationId: RESERVATION_ID } },
  missing: { mandateId: null, mandate: { status: 'none', userConfirmed: false }, reservation: { requested: false, held: false } },
  limit: {
    mandateId: MANDATE_ID,
    mandate: { status: 'exceeded', userConfirmed: false, reason: 'per_transaction_limit' },
    reservation: { requested: true, held: false, outcome: 'per_transaction_limit' },
  },
};
const KINDS = ['money_movement', 'commitment', 'setting_change', 'data_read'];

function policyContext(kind, agent, mandate) {
  const entry = MANDATES[mandate];
  return {
    verification: { agent: { classification: AGENTS[agent], mandate: entry.mandate } },
    call: { kind, mandateId: entry.mandateId },
    reservation: entry.reservation,
    transport: 'http',
    proofPresented: agent !== 'noProof',
  };
}

function strictExpected(agent, mandate) {
  if (agent === 'failed') return 'deny:agent_verification_failed';
  if (agent === 'noProof') return 'deny:agent_proof_missing';
  if (mandate === 'missing') return 'deny:mandate_missing';
  if (mandate === 'limit') return 'deny:mandate_exceeded,per_transaction_limit';
  return 'allow:';
}

const show = (decision) => `${decision.outcome}:${decision.reasonCodes.join(',')}`;

test('policy tables: strict, balanced and observe × four kinds × agent × mandate', () => {
  for (const kind of KINDS) {
    for (const agent of Object.keys(AGENTS)) {
      for (const mandate of Object.keys(MANDATES)) {
        const ctx = policyContext(kind, agent, mandate);
        const label = `${kind}/${agent}/${mandate}`;
        const strict = strictExpected(agent, mandate);
        assert.equal(show(strictAgentPolicy(ctx)), strict, `strict ${label}`);

        const balanced = kind === 'data_read' && agent === 'verified' && mandate === 'missing' ? 'allow:' : strict;
        assert.equal(show(balancedAgentPolicy(ctx)), balanced, `balanced ${label}`);

        const observed = observeAgentPolicy(ctx);
        assert.equal(show(observed), 'allow:', `observe ${label}`);
        assert.equal(`${observed.observed.outcome}:${observed.observed.reasonCodes.join(',')}`, strict, `observe reports strict ${label}`);
      }
    }
  }
  assert.equal(agentGuardPolicies.strict, strictAgentPolicy);
});

test('policy: confirmation, unverified claims, not-found mandates, holds that were not made', () => {
  const ok = policyContext('money_movement', 'verified', 'ok');
  const confirm = { ...ok, verification: { agent: { classification: 'verified_agent', mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } } } };
  assert.equal(show(strictAgentPolicy(confirm)), 'require_confirmation:confirmation_required');
  assert.equal(show(balancedAgentPolicy({ ...confirm, call: { kind: 'data_read', mandateId: MANDATE_ID } })), 'require_confirmation:confirmation_required');

  const declared = { ...ok, verification: { agent: { classification: 'declared_unverified', mandate: ok.verification.agent.mandate } } };
  assert.equal(show(strictAgentPolicy(declared)), `deny:${AgentGuardReasonCode.AGENT_NOT_VERIFIED}`);
  assert.equal(show(balancedAgentPolicy({ ...declared, call: { kind: 'data_read', mandateId: null } })), 'deny:agent_not_verified');

  const notFound = { ...ok, verification: { agent: { classification: 'verified_agent', mandate: { status: 'none', userConfirmed: false, reason: 'not_found' } } } };
  assert.equal(show(strictAgentPolicy(notFound)), 'deny:mandate_not_found');

  const skipped = { ...ok, reservation: { requested: true, held: false, skippedReason: 'replay_unprotected' } };
  assert.equal(show(strictAgentPolicy(skipped)), 'deny:reservation_not_held,replay_unprotected');

  // balanced: a catalog action of a more cautious nature overrides a data_read label.
  const mislabelled = {
    ...policyContext('data_read', 'verified', 'missing'),
    verification: { agent: { classification: 'verified_agent', mandate: { status: 'none', userConfirmed: false } }, action: { code: 'transfer.fast', custom: false, nature: 'money_movement' } },
  };
  assert.equal(show(balancedAgentPolicy(mislabelled)), 'deny:mandate_missing');
  const customRead = { ...mislabelled, verification: { ...mislabelled.verification, action: { code: 'custom:read_offers', custom: true, nature: 'money_movement' } } };
  assert.equal(show(balancedAgentPolicy(customRead)), 'allow:');

  // A wrapped policy tightens a ready one.
  const tightened = (ctx) => {
    const base = strictAgentPolicy(ctx);
    return base.outcome === 'allow' && BigInt(ctx.call.amount) > 50000n ? AgentGuardDecision.requireConfirmation('large_amount') : base;
  };
  assert.equal(show(tightened({ ...ok, call: { ...ok.call, amount: '60000' } })), 'require_confirmation:large_amount');
  assert.equal(show(tightened({ ...ok, call: { ...ok.call, amount: '100' } })), 'allow:');
});

// ── Gate flow ───────────────────────────────────────────────────────────────

test('allow: the tool runs with the call key, then the hold is committed with the same amount and digest', async () => {
  const identity = stubIdentity();
  const events = [];
  const seen = [];
  const tool = guardAgentTool(async (args, callContext, guard) => { seen.push(guard); return { started: args.transferReference }; },
    options(identity, { onAudit: (event) => events.push(event) }));
  assert.deepEqual(await tool(ARGS, httpContext()), { started: 'TRF-TEST-1' });
  const keys = agentGuardCallKeys({ toolName: 'send_fast_transfer', requestId: `${SUBJECT}:TRF-TEST-1`, argumentsDigest: argumentsDigest(ARGS) });
  assert.equal(seen[0].idempotencyKey, keys.call);
  assert.equal(identity.calls.verify[0].idempotencyKey, keys.verify);
  assert.deepEqual(identity.calls.commit, [{ id: RESERVATION_ID, options: { idempotencyKey: keys.commit, argumentsDigest: argumentsDigest(ARGS), amount: '12550' } }]);
  assert.equal(identity.calls.release.length, 0);
  assert.deepEqual(events.map((event) => event.event), ['decision', 'committed']);
  assert.equal(events[0].outcome, 'allow');
  assert.equal(events[0].policy, 'strict');
  assert.equal(events[0].reservationHeld, true);
  assert.equal(events[1].attempts, 1);
});

test('deny: the hold is released and the tool does not run', async () => {
  const identity = stubIdentity({ verify: () => answer({ classification: 'verification_failed' }) });
  let ran = false;
  const events = [];
  const tool = guardAgentTool(async () => { ran = true; }, options(identity, { onAudit: (event) => events.push(event) }));
  await assert.rejects(tool(ARGS, httpContext()), (error) => error instanceof AgentGuardRejectedError
    && error.outcome === 'deny' && error.reason === 'agent_verification_failed' && error.evidence.kind === 'money_movement');
  assert.equal(ran, false);
  assert.equal(identity.calls.release.length, 1);
  assert.match(identity.calls.release[0].options.idempotencyKey, /^agk2_[0-9a-f]{64}\.release$/);
  assert.deepEqual(events.map((event) => [event.event, event.cause ?? null]), [['decision', null], ['released', 'denied']]);
});

test('deny without a hold releases nothing; onReject turns the refusal into a tool result', async () => {
  const identity = stubIdentity({
    verify: () => answer({ mandate: { status: 'exceeded', userConfirmed: false, reason: 'velocity_amount_limit' },
      reservation: { requested: true, performed: false, outcome: 'velocity_amount_limit', reservationStatus: 'rejected' } }),
  });
  const tool = guardAgentTool(async () => 'ran', options(identity, {
    onReject: (error) => ({ isError: true, outcome: error.outcome, reasonCodes: error.reasonCodes }),
  }));
  assert.deepEqual(await tool(ARGS, httpContext()), { isError: true, outcome: 'deny', reasonCodes: ['mandate_exceeded', 'velocity_amount_limit'] });
  assert.equal(identity.calls.release.length, 0);
});

test('the tool throws: the hold is released and the original error is rethrown', async () => {
  const identity = stubIdentity({ release: () => { throw new ServiceUnavailableError('down', { statusCode: 503 }); } });
  const failure = new Error('upstream refused');
  const events = [];
  const tool = guardAgentTool(async () => { throw failure; }, options(identity, { onAudit: (event) => events.push(event) }));
  await assert.rejects(tool(ARGS, httpContext()), (error) => error === failure);
  assert.equal(identity.calls.release.length, 1);
  assert.equal(identity.calls.commit.length, 0);
  // A release that fails does not hide the tool's error; it is reported.
  assert.deepEqual(events.map((event) => [event.event, event.cause ?? null]), [['decision', null], ['release_failed', 'tool_failed']]);
  assert.deepEqual(events[1].error, { statusCode: 503, code: null });
});

test('commit: transient failures are retried with the same key; the tool result stands when the commit fails', async () => {
  const flaky = stubIdentity({ commit: (id, opts, attempt) => {
    if (attempt < 3) throw new ServiceUnavailableError('down', { statusCode: 503 });
    return step('committed');
  } });
  let runs = 0;
  const events = [];
  const tool = guardAgentTool(async () => { runs += 1; return 'done'; }, options(flaky, { onAudit: (event) => events.push(event) }));
  assert.equal(await tool(ARGS, httpContext()), 'done');
  assert.equal(runs, 1);
  assert.equal(flaky.calls.commit.length, 3);
  assert.equal(new Set(flaky.calls.commit.map((entry) => entry.options.idempotencyKey)).size, 1);
  assert.equal(events.at(-1).event, 'committed');
  assert.equal(events.at(-1).attempts, 3);

  const down = stubIdentity({ commit: () => { throw new ApiError('timeout', { statusCode: 0 }); } });
  const failedEvents = [];
  const tool2 = guardAgentTool(async () => 'done', options(down, { commitAttempts: 2, onAudit: (event) => failedEvents.push(event) }));
  assert.equal(await tool2(ARGS, httpContext()), 'done');
  assert.equal(down.calls.commit.length, 2);
  assert.equal(down.calls.release.length, 0);
  assert.equal(failedEvents.at(-1).event, 'commit_failed');
  assert.equal(failedEvents.at(-1).attempts, 2);

  const expired = stubIdentity({ commit: () => step('reservation_expired', false) });
  const expiredEvents = [];
  await guardAgentTool(async () => 'done', options(expired, { onAudit: (event) => expiredEvents.push(event) }))(ARGS, httpContext());
  assert.equal(expired.calls.commit.length, 1, 'an answer is not retried');
  assert.equal(expiredEvents.at(-1).event, 'commit_failed');
  assert.equal(expiredEvents.at(-1).outcome, 'reservation_expired');

  const refused = stubIdentity({ commit: () => { throw new ValidationError('bad', { statusCode: 400, code: 'identity.agent_verify.invalid_input' }); } });
  await guardAgentTool(async () => 'done', options(refused))(ARGS, httpContext());
  assert.equal(refused.calls.commit.length, 1, 'a 400 is not retried');
});

const CHALLENGE_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ASSERTION = Object.freeze({
  type: 'webauthn',
  challengeId: CHALLENGE_ID,
  credentialId: 'Y3JlZGVudGlhbC10ZXN0',
  clientDataJSON: 'Y2xpZW50LWRhdGEtdGVzdA',
  authenticatorData: 'AAAAAAAAAAAAAAAAAAAA',
  signature: 'c2lnbmF0dXJlLXRlc3Q',
});

test('confirmation: the hook gets the reservation id; the hold is confirmed BEFORE the tool runs, committed after it without an assertion', async () => {
  const confirmAnswer = () => answer({ mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } });
  const order = [];
  const identity = stubIdentity({
    verify: confirmAnswer,
    confirm: () => { order.push('confirm'); return { ...step('confirmed'), reservationStatus: 'reserved', userConfirmed: true }; },
    commit: () => { order.push('commit'); return step('committed'); },
  });
  const hookSaw = [];
  const events = [];
  const tool = guardAgentTool(async (args, callContext, guard) => { order.push('tool'); return guard.confirmed; }, options(identity, {
    onConfirmationRequired: (ctx) => { hookSaw.push([ctx.reservationId, ctx.decision.reasonCodes]); return ASSERTION; },
    onAudit: (event) => events.push(event),
  }));
  assert.equal(await tool(ARGS, httpContext()), true);
  assert.deepEqual(hookSaw, [[RESERVATION_ID, ['confirmation_required']]]);
  assert.deepEqual(order, ['confirm', 'tool', 'commit'], 'the server verifies the confirmation before the tool has effect');
  const keys = agentGuardCallKeys({ toolName: 'send_fast_transfer', requestId: `${SUBJECT}:TRF-TEST-1`, argumentsDigest: argumentsDigest(ARGS) });
  assert.deepEqual(identity.calls.confirm, [{ id: RESERVATION_ID, options: { confirmation: ASSERTION, idempotencyKey: keys.confirm } }]);
  assert.equal(identity.calls.commit[0].options.confirmation, undefined, 'a confirmed hold is committed without an assertion');
  assert.equal(identity.calls.commit[0].options.amount, '12550');
  assert.deepEqual(events.map((event) => event.event), ['confirmed', 'decision', 'committed']);

  const failing = stubIdentity({ verify: confirmAnswer });
  await assert.rejects(guardAgentTool(async () => { throw new Error('tool down'); }, options(failing, { onConfirmationRequired: () => ASSERTION }))(ARGS, httpContext()),
    /tool down/);
  assert.equal(failing.calls.confirm.length, 1);
  assert.equal(failing.calls.commit.length, 0);
  assert.equal(failing.calls.release.length, 1, 'the confirmed hold is given back when the tool fails');

  const already = stubIdentity({ verify: confirmAnswer, confirm: () => ({ ...step('confirmed', false), reservationStatus: 'reserved', userConfirmed: true }) });
  assert.equal(await guardAgentTool(async () => 'ran', options(already, { onConfirmationRequired: () => ASSERTION }))(ARGS, httpContext()), 'ran',
    'an already confirmed hold (applied: false) is confirmed');
});

test('confirmation: confirmation_invalid or a hold that is no longer open refuses the call; the tool does not run', async () => {
  const confirmAnswer = () => answer({ mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } });
  const identity = stubIdentity({
    verify: confirmAnswer,
    confirm: () => ({ ...step('confirmation_invalid', false), reservationStatus: 'reserved', userConfirmed: false, confirmationReason: 'signature_invalid' }),
  });
  const events = [];
  let ran = false;
  const tool = guardAgentTool(async () => { ran = true; }, options(identity, { onConfirmationRequired: () => ASSERTION, onAudit: (event) => events.push(event) }));
  await assert.rejects(tool(ARGS, httpContext()), (error) => error.outcome === 'require_confirmation' && error.reason === 'confirmation_invalid'
    && error.reasonCodes.includes('signature_invalid'));
  assert.equal(ran, false);
  assert.equal(identity.calls.confirm.length, 1, 'an answer is not retried');
  assert.equal(identity.calls.commit.length, 0);
  assert.equal(identity.calls.release.length, 1, 'the open hold is given back');
  const failed = events.find((event) => event.event === 'confirm_failed');
  assert.equal(failed.outcome, 'confirmation_invalid');
  assert.equal(failed.confirmationReason, 'signature_invalid');
  assert.equal(events.find((event) => event.event === 'decision').confirmed, undefined);

  const expired = stubIdentity({ verify: confirmAnswer, confirm: () => step('reservation_expired', false) });
  await assert.rejects(guardAgentTool(async () => { ran = true; }, options(expired, { onConfirmationRequired: () => ASSERTION }))(ARGS, httpContext()),
    (error) => error.outcome === 'deny' && error.reasonCodes.join(',') === 'reservation_not_held,reservation_expired');
  assert.equal(ran, false);
});

test('confirmation: a confirm that cannot be completed refuses the call (confirmation_unsettled) and releases', async () => {
  const confirmAnswer = () => answer({ mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } });
  for (const failure of [() => { throw new ServiceUnavailableError('down', { statusCode: 503 }); }, () => { throw new TypeError('fetch failed'); }]) {
    const unreachable = stubIdentity({ verify: confirmAnswer, confirm: failure });
    let ran = false;
    await assert.rejects(guardAgentTool(async () => { ran = true; }, options(unreachable, { onConfirmationRequired: () => ASSERTION }))(ARGS, httpContext()),
      (error) => error.outcome === 'deny' && error.reason === 'confirmation_unsettled');
    assert.equal(ran, false);
    assert.equal(unreachable.calls.confirm.length, 3, 'a transient failure is retried with the same key');
    assert.equal(new Set(unreachable.calls.confirm.map((entry) => entry.options.idempotencyKey)).size, 1);
    assert.equal(unreachable.calls.commit.length, 0);
    assert.equal(unreachable.calls.release.length, 1);
  }
  const refused = stubIdentity({ verify: confirmAnswer, confirm: () => { throw new ValidationError('bad', { statusCode: 400 }); } });
  await assert.rejects(guardAgentTool(async () => {}, options(refused, { onConfirmationRequired: () => ASSERTION }))(ARGS, httpContext()),
    (error) => error.reason === 'confirmation_unsettled');
  assert.equal(refused.calls.confirm.length, 1, 'a 400 is not retried');
});

test('confirmation: refused (null), no hook, no hold, or an unusable assertion', async () => {
  const confirmAnswer = () => answer({ mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } });
  const declined = stubIdentity({ verify: confirmAnswer });
  let ran = false;
  const tool2 = guardAgentTool(async () => { ran = true; }, options(declined, { onConfirmationRequired: () => null }));
  await assert.rejects(tool2(ARGS, httpContext()), (error) => error.outcome === 'require_confirmation' && error.reason === 'confirmation_required');
  assert.equal(ran, false);
  assert.equal(declined.calls.release.length, 1);
  assert.equal(declined.calls.confirm.length, 0);

  const noHook = stubIdentity({ verify: confirmAnswer });
  await assert.rejects(guardAgentTool(async () => {}, options(noHook))(ARGS, httpContext()), (error) => error.outcome === 'require_confirmation');
  assert.equal(noHook.calls.release.length, 1);
  assert.equal(noHook.calls.commit.length, 0);

  let asked = false;
  const noHold = stubIdentity({ verify: () => answer({ reservation: null, mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } }) });
  const custom = (ctx) => (ctx.reservation.held ? AgentGuardDecision.allow() : AgentGuardDecision.requireConfirmation('own_rule'));
  await assert.rejects(guardAgentTool(async () => {}, options(noHold, { policy: custom, onConfirmationRequired: () => { asked = true; return ASSERTION; } }))(ARGS, httpContext()),
    (error) => error.outcome === 'require_confirmation');
  assert.equal(asked, false, 'without a hold there is nothing the server can verify the confirmation against');

  const bad = stubIdentity({ verify: confirmAnswer });
  await assert.rejects(guardAgentTool(async () => {}, options(bad, { onConfirmationRequired: () => 'yes' }))(ARGS, httpContext()), /plain object/);
  assert.equal(bad.calls.release.length, 1);
  const malformed = stubIdentity({ verify: confirmAnswer });
  await assert.rejects(guardAgentTool(async () => {}, options(malformed, { onConfirmationRequired: () => ({ ...ASSERTION, challengeId: 'challenge-1' }) }))(ARGS, httpContext()),
    (error) => error instanceof ConfigurationError && /confirmation\.challengeId must be a UUID/.test(error.message));
  assert.equal(malformed.calls.release.length, 1);
  assert.equal(malformed.calls.confirm.length, 0);
});

test('policy context: the server recommendation is passed read-only; the ready policies keep their own tables', async () => {
  const recommendation = { decision: 'deny', reasonCodes: ['mandate_refused', 'total_limit'], policy: 'strict', policyVersion: 3 };
  const identity = stubIdentity({ verify: () => ({ ...answer(), recommendation }) });
  const seen = [];
  const tool = guardAgentTool(async () => 'ran', options(identity, {
    policy: (ctx) => { seen.push(ctx.recommendation); return strictAgentPolicy(ctx); },
  }));
  assert.equal(await tool(ARGS, httpContext()), 'ran', 'strict decides by its own table, not by the recommendation');
  assert.deepEqual(seen[0], recommendation);
  assert.ok(Object.isFrozen(seen[0]));
  const without = stubIdentity();
  await guardAgentTool(async () => 'ran', options(without, { policy: (ctx) => { seen.push(ctx.recommendation); return AgentGuardDecision.allow(); } }))(ARGS, httpContext());
  assert.equal(seen[1], null);
});

test('verify unavailable: fail closed by default; failOpenFor data_read allows reads only', async () => {
  const unavailable = () => { throw new ServiceUnavailableError('unavailable', { statusCode: 503, code: 'identity.agent_verify.verification_unavailable' }); };
  const identity = stubIdentity({ verify: unavailable });
  await assert.rejects(guardAgentTool(async () => 'ran', options(identity))(ARGS, httpContext()), (error) => error.reason === 'verify_unavailable');

  const read = accountReadToolTemplate({ toolName: 'read_transactions', accountRef: 'account', lookbackDays: 'days' });
  const events = [];
  const readTool = guardAgentTool(async () => 'rows', options(stubIdentity({ verify: unavailable }), {
    mapping: read, requestId: (callContext, args) => `${callContext.customerId}:${args.account}`, failOpenFor: ['data_read'], onAudit: (event) => events.push(event),
  }));
  assert.equal(await readTool({ account: 'acc-1', days: 30 }, httpContext()), 'rows');
  assert.equal(events[0].failedOpen, true);
  assert.deepEqual(events[0].error, { statusCode: 503, code: 'identity.agent_verify.verification_unavailable' });

  // A failure that is not an SDK error (the network failure of the token request is a plain TypeError) is "unavailable".
  const network = () => { throw new TypeError('fetch failed'); };
  const networkEvents = [];
  await assert.rejects(guardAgentTool(async () => 'ran', options(stubIdentity({ verify: network }), { onAudit: (event) => networkEvents.push(event) }))(ARGS, httpContext()),
    (error) => error.outcome === 'deny' && error.reason === 'verify_unavailable');
  assert.deepEqual(networkEvents[0].error, { statusCode: 0, code: null });
  const readOpen = guardAgentTool(async () => 'rows', options(stubIdentity({ verify: network }), {
    mapping: read, requestId: () => 'r-network', failOpenFor: ['data_read'],
  }));
  assert.equal(await readOpen({ account: 'acc-1', days: 30 }, httpContext()), 'rows');

  const rejected = stubIdentity({ verify: () => { throw new ValidationError('bad', { statusCode: 400, code: 'identity.agent_verify.invalid_input' }); } });
  await assert.rejects(guardAgentTool(async () => 'rows', options(rejected, { mapping: read, failOpenFor: ['data_read'], requestId: () => 'r-1' }))({ account: 'acc-1' }, httpContext()),
    (error) => error.reason === 'verify_rejected');
});

test('data_read without an amount: same path, the hold is a count (commit without amount)', async () => {
  const read = extendAgentToolMapping(accountReadToolTemplate({ toolName: 'read_transactions', accountRef: 'account', lookbackDays: 'days' }), {
    subjectRef: (args, callContext) => callContext.customerId, mandateId: (args, callContext) => callContext.mandateId,
  });
  const identity = stubIdentity();
  const tool = guardAgentTool(async () => 'rows', options(identity, { mapping: read, policy: 'balanced', requestId: () => 'read-1' }));
  assert.equal(await tool({ account: 'acc-1', days: 30 }, httpContext()), 'rows');
  const request = identity.calls.verify[0];
  assert.equal(request.amount, undefined);
  assert.equal(request.action, 'account.transactions_read');
  assert.deepEqual(request.context, { toolName: 'read_transactions', accountRef: 'acc-1', lookbackDays: 30 });
  assert.equal(identity.calls.commit[0].options.amount, undefined);

  // balanced, verified agent, no mandate: allowed without a hold; nothing to commit.
  const noMandate = stubIdentity({ verify: () => answer({ mandate: { status: 'none', userConfirmed: false }, reservation: null }) });
  const plain = accountReadToolTemplate({ toolName: 'read_transactions', accountRef: 'account' });
  assert.equal(await guardAgentTool(async () => 'rows', options(noMandate, { mapping: plain, policy: 'balanced', requestId: () => 'read-2' }))({ account: 'acc-1' }, httpContext()), 'rows');
  assert.equal(noMandate.calls.verify[0].reserve, undefined);
  assert.equal(noMandate.calls.commit.length, 0);
});

test('idempotency: a retried call maps to the same keys; other arguments or request ids do not', async () => {
  const identity = stubIdentity();
  const tool = guardAgentTool(async () => 'ok', options(identity));
  await tool(ARGS, httpContext());
  await tool({ fromAccount: 'acc-test-1', toIban: RECIPIENT, currency: 'TRY', amount: '125.50', transferReference: 'TRF-TEST-1' }, httpContext());
  await tool({ ...ARGS, amount: '125.51' }, httpContext());
  await tool({ ...ARGS, transferReference: 'TRF-TEST-2' }, httpContext());
  const keys = identity.calls.verify.map((request) => request.idempotencyKey);
  assert.equal(keys[0], keys[1]);
  assert.equal(new Set(keys).size, 3);
  assert.equal(identity.calls.commit[0].options.idempotencyKey, identity.calls.commit[1].options.idempotencyKey);

  // A replayed answer whose hold is no longer open does not count as held.
  const replay = stubIdentity({ verify: () => answer({ replayed: true, reservation: {
    requested: true, performed: true, outcome: 'allowed', reservationId: RESERVATION_ID, reservationStatus: 'released',
  } }) });
  await assert.rejects(guardAgentTool(async () => 'ok', options(replay))(ARGS, httpContext()),
    (error) => error.reasonCodes.join(',') === 'reservation_not_held,released');
  assert.equal(replay.calls.release.length, 0);
  assert.throws(() => agentGuardCallKeys({ toolName: 't', requestId: '', argumentsDigest: argumentsDigest({}) }), /request id/);
});

test('arguments the agent sent wrong are refused before verification; numbers that are not whole too', async () => {
  const identity = stubIdentity();
  const events = [];
  const tool = guardAgentTool(async () => 'ran', options(identity, { onAudit: (event) => events.push(event) }));
  await assert.rejects(tool({ ...ARGS, amount: '125.505' }, httpContext()), (error) => error.reason === 'arguments_invalid' && error.evidence.argumentField === 'amount');
  await assert.rejects(tool({ ...ARGS, extra: 1.5 }, httpContext()), (error) => error.reason === 'arguments_invalid' && error.evidence.argumentField === 'arguments');
  assert.equal(identity.calls.verify.length, 0);
  assert.equal(events[0].argumentField, 'amount');
});

test('createAgentGate: the core without the wrapper; commit and release are once-only', async () => {
  const identity = stubIdentity();
  const gate = createAgentGate(options(identity, { policy: (ctx) => strictAgentPolicy(ctx) }));
  assert.equal(gate.policy, 'custom');
  const handle = await gate.begin(ARGS, httpContext());
  assert.equal(handle.outcome, 'allow');
  assert.equal(handle.reservation.held, true);
  assert.equal(handle.call.amount, '12550');
  const first = await handle.commit();
  const second = await handle.commit();
  assert.equal(first, second);
  assert.equal(identity.calls.commit.length, 1);
  await assert.rejects(handle.release('tool_failed'), /committed/);
  assert.throws(() => handle.release('because'), /release cause/);

  const stdio = stubIdentity({ verify: () => answer({ classification: 'none', reservation: { requested: true, performed: false, skippedReason: 'agent_not_verified' } }) });
  const denied = await createAgentGate(options(stdio, { extractProof: stdioProofExtractor() })).begin(ARGS, httpContext());
  assert.equal(denied.outcome, 'deny');
  assert.deepEqual(stdio.calls.verify[0].agentProof, {});
  await assert.rejects(denied.commit(), /Only an allowed call/);
  assert.equal(typeof streamableHttpProofExtractor, 'function');

  // A policy that returns something else is refused, and the hold is given back.
  const broken = stubIdentity();
  await assert.rejects(createAgentGate(options(broken, { policy: () => 'allow' })).begin(ARGS, httpContext()), /policy must return AgentGuardDecision/);
  assert.equal(broken.calls.release.length, 1);
});

test('observe: the tool runs and the audit event says what strict would have decided', async () => {
  const identity = stubIdentity({ verify: () => answer({ classification: 'none', reservation: { requested: true, performed: false, skippedReason: 'agent_not_verified' } }) });
  const events = [];
  const tool = guardAgentTool(async () => 'ran', options(identity, { policy: 'observe', onAudit: (event) => events.push(event) }));
  assert.equal(await tool(ARGS, httpContext({})), 'ran');
  assert.deepEqual(events[0].observed, { outcome: 'deny', reasonCodes: ['agent_proof_missing'] });
  assert.equal(events[0].outcome, 'allow');
  assert.equal(identity.calls.commit.length, 0, 'nothing held, nothing committed');
});

test('nothing is logged; audit events and errors carry no argument values, references or headers', async () => {
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'];
  const original = Object.fromEntries(methods.map((name) => [name, console[name]]));
  const written = [];
  for (const name of methods) console[name] = (...parts) => { written.push(parts.join(' ')); };
  const secrets = [SIGNATURE_HEADER, SIGNATURE_INPUT, SIGNATURE_AGENT, SUBJECT, RECIPIENT, 'acc-test-1', 'TRF-TEST-1', '12550', '125.50', MANDATE_ID];
  const events = [];
  try {
    const identities = [
      stubIdentity(),
      stubIdentity({ verify: () => answer({ classification: 'verification_failed' }) }),
      stubIdentity({ verify: () => { throw new ServiceUnavailableError('unavailable', { statusCode: 503 }); } }),
      stubIdentity({ commit: () => { throw new ServiceUnavailableError('down', { statusCode: 503 }); } }),
    ];
    for (const identity of identities) {
      const tool = guardAgentTool(async () => 'ok', options(identity, { onAudit: (event) => events.push(event) }));
      try {
        await tool(ARGS, httpContext());
      } catch (error) {
        assert.ok(error instanceof AgentGuardRejectedError);
        for (const secret of secrets) assert.equal(`${error.message}${error.stack}`.includes(secret), false, 'error leaks a value');
      }
    }
    await guardAgentTool(async () => 'ok', options(stubIdentity(), { onAudit: () => { throw new Error('audit sink down'); } }))(ARGS, httpContext());
  } finally {
    for (const name of methods) console[name] = original[name];
  }
  assert.deepEqual(written, []);
  assert.ok(events.length >= 6);
  const serialized = JSON.stringify(events);
  for (const secret of secrets) assert.equal(serialized.includes(secret), false, 'audit leaks a value');
});

test('commitReservation body: confirmation is the passkey assertion, checked for shape and size', () => {
  const { toCommitReservationBody } = require('../src/identity/agent-request');
  const base = { idempotencyKey: 'commit-test-0101', amount: '12550', argumentsDigest: argumentsDigest(ARGS) };
  assert.deepEqual(toCommitReservationBody(base), base);
  assert.deepEqual(toCommitReservationBody({ ...base, confirmation: ASSERTION }).confirmation, ASSERTION);
  for (const bad of ['yes', ['a'], new Date(0)]) {
    assert.throws(() => toCommitReservationBody({ ...base, confirmation: bad }), /confirmation(?: must be an object| does not accept|\.type must be webauthn)/);
  }
  assert.throws(() => toCommitReservationBody({ ...base, confirmation: { method: 'passkey', assertion: 'x' } }), /confirmation does not accept method/);
});

test('proof extractor: Content-Digest is forwarded; with rawBody the body digest is added', () => {
  const body = '{"hello":"world"}';
  const digest = 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:';
  const context = { request: { method: 'POST', url: '/mcp', headers: { host: 'bank.example.com', ...SIGNED_HEADERS, 'content-digest': digest } }, rawBody: body };
  const plain = streamableHttpProofExtractor()(context);
  assert.equal(plain.httpSignature.contentDigest, digest);
  assert.equal(plain.httpSignature.bodyDigest, undefined, 'no raw body accessor: no body digest');
  const withBody = streamableHttpProofExtractor({ rawBody: (callContext) => callContext.rawBody })(context);
  assert.equal(withBody.httpSignature.bodyDigest, digest);
  const bytes = streamableHttpProofExtractor({ rawBody: () => Buffer.from(body) })(context);
  assert.equal(bytes.httpSignature.bodyDigest, digest);
  const onlySha512 = { ...context, request: { ...context.request, headers: { ...context.request.headers, 'content-digest': 'sha-512=:AAAA:' } } };
  assert.match(streamableHttpProofExtractor({ rawBody: () => body })(onlySha512).httpSignature.bodyDigest, /^sha-512=:/);
  const noDigest = streamableHttpProofExtractor({ rawBody: () => body })({ request: { method: 'POST', url: '/mcp', headers: { host: 'bank.example.com', ...SIGNED_HEADERS } } });
  assert.equal(noDigest.httpSignature.contentDigest, undefined);
  assert.equal(noDigest.httpSignature.bodyDigest, undefined, 'a body digest only with a Content-Digest header');
  assert.equal(streamableHttpProofExtractor({ rawBody: () => null })(context).httpSignature.bodyDigest, undefined);
  assert.throws(() => streamableHttpProofExtractor({ rawBody: 'body' }), /rawBody must be a function/);
  assert.throws(() => streamableHttpProofExtractor({ rawBody: () => ({}) })(context), ConfigurationError);
});

test('the gate sends contentDigest and bodyDigest to agents.verify', async () => {
  const body = '{"hello":"world"}';
  const digest = 'sha-256=:k6I5cakU5erL8KjSUVTNownDwccvu5kU1Hxg88toFYg=:';
  const identity = stubIdentity();
  const context = { ...httpContext({ ...SIGNED_HEADERS, 'content-digest': digest }), rawBody: body };
  await guardAgentTool(async () => 'ok', options(identity, {
    extractProof: streamableHttpProofExtractor({ rawBody: (callContext) => callContext.rawBody }),
  }))(ARGS, context);
  const signature = identity.calls.verify[0].agentProof.httpSignature;
  assert.equal(signature.contentDigest, digest);
  assert.equal(signature.bodyDigest, digest);
});

// ── Agent sessions (`session` option) ──────────────────────────────────────

const SESSION_TOKEN = `ags_${'S'.repeat(43)}`;

// No argument: the valid test token. An explicit `undefined` means "no token"
// (a default parameter would silently turn it back into the valid token).
function sessionContext(...given) {
  const token = given.length === 0 ? SESSION_TOKEN : given[0];
  const context = httpContext();
  return token === undefined ? context : { ...context, sessionToken: token };
}

const sessionOption = (extra = {}) => ({ token: (callContext) => callContext.sessionToken, ...extra });

test('session: the token rides in the same verify call; an active, matched session reaches the policy', async () => {
  const identity = stubIdentity({ verify: () => ({ ...answer(), session: { status: 'active', binding: 'matched' } }) });
  const events = [];
  const seen = [];
  const tool = guardAgentTool(async () => 'ok', options(identity, {
    session: sessionOption({ required: true }),
    policy: (ctx) => { seen.push(ctx.session); return strictAgentPolicy(ctx); },
    onAudit: (event) => events.push(event),
  }));
  assert.equal(await tool(ARGS, sessionContext()), 'ok');
  assert.equal(identity.calls.verify.length, 1, 'no separate introspection call');
  assert.equal(identity.calls.verify[0].sessionToken, SESSION_TOKEN);
  assert.equal(identity.calls.verify[0].reserve, true);
  assert.deepEqual({ ...seen[0] }, { status: 'active', binding: 'matched' });
  assert.deepEqual({ ...events[0].session }, { presented: true, status: 'active', binding: 'matched' });
  assert.equal(identity.calls.commit.length, 1);
  assert.ok(!JSON.stringify(events).includes(SESSION_TOKEN), 'audit events never carry the token');
});

test('session: required and missing is refused before verifying (session_missing)', async () => {
  const identity = stubIdentity();
  let ran = false;
  const tool = guardAgentTool(async () => { ran = true; }, options(identity, { session: sessionOption({ required: true }) }));
  for (const token of [undefined, null, '']) {
    await assert.rejects(tool(ARGS, sessionContext(token)), (error) => error instanceof AgentGuardRejectedError
      && error.outcome === 'deny' && error.reason === AgentGuardReasonCode.SESSION_MISSING);
  }
  assert.equal(identity.calls.verify.length, 0);
  assert.equal(ran, false);

  // Not required: a call without a token is verified as before, without sessionToken.
  const optional = stubIdentity();
  assert.equal(await guardAgentTool(async () => 'ok', options(optional, { session: sessionOption() }))(ARGS, sessionContext(undefined)), 'ok');
  assert.equal('sessionToken' in optional.calls.verify[0], false);
});

test('session: not active or bound to another agent refuses the call before the policy; nothing is held', async () => {
  const cases = [
    [{ status: 'ended', binding: 'matched' }, 'session_not_active'],
    [{ status: 'expired', binding: 'matched' }, 'session_not_active'],
    [{ status: 'not_found' }, 'session_not_active'],
    [undefined, 'session_not_active'],
    [{ status: 'active', binding: 'key_mismatch' }, 'session_binding_mismatch'],
    [{ status: 'active', binding: 'issuer_mismatch' }, 'session_binding_mismatch'],
    [{ status: 'active', binding: 'proof_missing' }, 'session_binding_mismatch'],
  ];
  for (const [session, reason] of cases) {
    const identity = stubIdentity({
      verify: () => ({
        ...answer({ reservation: { requested: true, performed: false, skippedReason: reason } }),
        ...(session ? { session } : {}),
      }),
    });
    let policyRan = false;
    const tool = guardAgentTool(async () => 'ran', options(identity, {
      session: sessionOption(), policy: () => { policyRan = true; return AgentGuardDecision.allow(); },
    }));
    await assert.rejects(tool(ARGS, sessionContext()), (error) => error.outcome === 'deny' && error.reason === reason, JSON.stringify(session));
    assert.equal(policyRan, false);
    assert.equal(identity.calls.release.length, 0);
  }

  // A matched session of another mandate: the server skipped the hold with session_binding_mismatch.
  const otherMandate = stubIdentity({
    verify: () => ({
      ...answer({ reservation: { requested: true, performed: false, skippedReason: 'session_binding_mismatch' } }),
      session: { status: 'active', binding: 'matched' },
    }),
  });
  await assert.rejects(guardAgentTool(async () => 'ran', options(otherMandate, { session: sessionOption() }))(ARGS, sessionContext()),
    (error) => error.reason === 'session_binding_mismatch');
});

test('session: a malformed token is never sent and refuses the call; errors and audit carry no token', async () => {
  const identity = stubIdentity();
  const events = [];
  const tool = guardAgentTool(async () => 'ran', options(identity, { session: sessionOption(), onAudit: (event) => events.push(event) }));
  const bad = 'ags_short-secret-value';
  await assert.rejects(tool(ARGS, sessionContext(bad)), (error) => error.reason === 'session_not_active'
    && !error.message.includes(bad) && !JSON.stringify(error.evidence).includes(bad));
  await assert.rejects(tool(ARGS, sessionContext(['a', 'b'])), (error) => error.reason === 'session_not_active');
  assert.equal(identity.calls.verify.length, 0);
  assert.ok(!JSON.stringify(events).includes(bad));
});

test('session: no fail-open while a session is in play; without the option the gate is unchanged', async () => {
  const unavailable = () => { throw new ServiceUnavailableError('unavailable', { statusCode: 503 }); };
  const read = accountReadToolTemplate({ toolName: 'read_transactions', accountRef: 'account', lookbackDays: 'days' });
  const readOptions = (identity, extra) => options(identity, {
    mapping: read, requestId: () => 'r-session', failOpenFor: ['data_read'], ...extra,
  });
  await assert.rejects(guardAgentTool(async () => 'rows', readOptions(stubIdentity({ verify: unavailable }), { session: sessionOption() }))(
    { account: 'acc-1', days: 30 }, sessionContext()), (error) => error.reason === 'verify_unavailable');
  assert.equal(await guardAgentTool(async () => 'rows', readOptions(stubIdentity({ verify: unavailable }), {}))(
    { account: 'acc-1', days: 30 }, sessionContext()), 'rows');

  const identity = stubIdentity();
  const gate = createAgentGate(options(identity));
  const handle = await gate.begin(ARGS, sessionContext());
  assert.equal('session' in handle, false);
  assert.equal('sessionToken' in identity.calls.verify[0], false);

  assert.throws(() => createAgentGate(options(identity, { session: {} })), /session.token must be a function/);
  assert.throws(() => createAgentGate(options(identity, { session: { token: () => null, required: 'yes' } })), /session.required must be a boolean/);
  assert.throws(() => createAgentGate(options(identity, { session: { token: () => null, header: 'x' } })), /session does not accept header/);
});

// ── Signed body: strict body rule, requireBodyBound, arguments = signed arguments ──

const BOUND = (bodyBound, extra = {}) => () => ({ ...answer(extra), bodyBound });

test('strict body rule: a verified agent whose signature does not cover the body may not move money (as the server table)', () => {
  const ctxOf = (verification, kind = 'money_movement') => ({
    verification,
    call: { ...readAgentToolCallSync(), kind },
    reservation: { requested: true, held: true, reservationId: RESERVATION_ID },
  });
  const unbound = { ...answer(), bodyBound: false };
  assert.deepEqual(strictAgentPolicy(ctxOf(unbound)).reasonCodes, ['body_not_bound']);
  assert.equal(strictAgentPolicy(ctxOf(unbound)).outcome, 'deny');
  assert.equal(strictAgentPolicy(ctxOf(unbound, 'commitment')).outcome, 'deny');
  assert.equal(strictAgentPolicy(ctxOf(unbound, 'setting_change')).outcome, 'allow', 'only money movement and commitment');
  assert.equal(strictAgentPolicy(ctxOf({ ...answer() })).outcome, 'allow', 'no bodyBound in the answer (older gateway): no rule');
  assert.equal(strictAgentPolicy(ctxOf({ ...answer(), bodyBound: true })).outcome, 'allow');
  const refused = { ...answer({ mandate: { status: 'mismatch', reason: 'body_not_bound' } }), bodyBound: false };
  assert.deepEqual([...strictAgentPolicy(ctxOf(refused)).reasonCodes], ['body_not_bound', 'mandate_mismatch'], 'body reason first, once');
  const notVerified = { ...answer({ classification: 'verification_failed' }), bodyBound: false };
  assert.deepEqual([...strictAgentPolicy(ctxOf(notVerified)).reasonCodes], ['agent_verification_failed'], 'only for a verified agent');
  assert.equal(balancedAgentPolicy(ctxOf(unbound)).outcome, 'allow', 'balanced has no body rule');
  const observed = observeAgentPolicy(ctxOf(unbound));
  assert.equal(observed.outcome, 'allow');
  assert.deepEqual(observed.observed, { outcome: 'deny', reasonCodes: ['body_not_bound'] });
  const catalogMoney = { ...unbound, action: { code: 'transfer.fast', custom: false, nature: 'money_movement' } };
  assert.equal(strictAgentPolicy(ctxOf(catalogMoney, 'data_read')).outcome, 'deny', 'the more cautious catalog nature counts');
});

function readAgentToolCallSync() {
  return {
    toolName: 'send_fast_transfer', action: 'transfer.fast', kind: 'money_movement', productContext: null, amount: '12550', currency: 'TRY',
    recipientRef: RECIPIENT, accountRef: 'acc-test-1', instrumentRef: null, institutionRef: null, lookbackDays: null, subjectRef: SUBJECT,
    mandateId: MANDATE_ID,
  };
}

test('requireBodyBound: absent changes nothing; true refuses an unbound call before the policy and releases the hold', async () => {
  const plain = stubIdentity({ verify: BOUND(undefined) });
  const handle = await createAgentGate(options(plain, { policy: 'balanced' })).begin(ARGS, httpContext());
  assert.equal(handle.outcome, 'allow');
  assert.equal(handle.argumentsBodyCheck, 'not_available');

  for (const bodyBound of [false, undefined]) {
    const identity = stubIdentity({ verify: BOUND(bodyBound) });
    let policyRan = false;
    let ran = false;
    const tool = guardAgentTool(async () => { ran = true; }, options(identity, {
      requireBodyBound: true, policy: (ctx) => { policyRan = true; return balancedAgentPolicy(ctx); },
    }));
    await assert.rejects(tool(ARGS, httpContext()), (error) => error.outcome === 'deny' && error.reason === 'body_not_bound');
    assert.equal(policyRan, false);
    assert.equal(ran, false);
    assert.equal(identity.calls.release.length, 1, 'the hold is released');
  }
  const bound = stubIdentity({ verify: BOUND(true) });
  assert.equal(await guardAgentTool(async () => 'ok', options(bound, { requireBodyBound: true }))(ARGS, httpContext()), 'ok');
  assert.throws(() => createAgentGate(options(bound, { requireBodyBound: 'yes' })), /requireBodyBound must be true, false or 'auto'/);
});

test("requireBodyBound 'auto': strict preset and money movement / commitment only", async () => {
  const refusedUnder = async (policy, mapping = TRANSFER) => {
    const identity = stubIdentity({ verify: BOUND(undefined) });
    const handle = await createAgentGate(options(identity, { requireBodyBound: 'auto', policy, mapping })).begin(ARGS, httpContext());
    return handle.reasonCodes.includes('body_not_bound');
  };
  assert.equal(await refusedUnder('strict'), true);
  assert.equal(await refusedUnder('balanced'), false);
  assert.equal(await refusedUnder((ctx) => strictAgentPolicy(ctx)), false, 'a custom policy is not the strict preset');
  const setting = cardSettingToolTemplate({ toolName: 'card_limits', instrumentRef: 'card', mandateId: (args, callContext) => callContext.mandateId });
  const identity = stubIdentity({ verify: BOUND(undefined) });
  const handle = await createAgentGate(options(identity, { requireBodyBound: 'auto', mapping: setting, requestId: () => 'r-card' }))
    .begin({ card: 'card-test-1' }, httpContext());
  assert.equal(handle.reasonCodes.includes('body_not_bound'), false, 'a setting change is not covered by auto');
});

function signedBody(args) {
  return JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'send_fast_transfer', arguments: args } });
}

function bodyContext(body) {
  const digest = `sha-256=:${require('node:crypto').createHash('sha256').update(body).digest('base64')}:`;
  return { ...httpContext({ ...SIGNED_HEADERS, 'content-digest': digest }), rawBody: body };
}

const withRawBody = { extractProof: streamableHttpProofExtractor({ rawBody: (callContext) => callContext.rawBody }) };

test('arguments = signed arguments: matched runs the tool; a difference refuses it before the policy; never logged', async () => {
  const events = [];
  const identity = stubIdentity({ verify: BOUND(true) });
  const gate = createAgentGate(options(identity, { ...withRawBody, onAudit: (event) => events.push(event) }));
  const matched = await gate.begin(ARGS, bodyContext(signedBody({ ...ARGS })));
  assert.equal(matched.outcome, 'allow');
  assert.equal(matched.argumentsBodyCheck, 'matched');
  assert.equal(events[0].argumentsBodyCheck, 'matched');

  const tampered = stubIdentity({ verify: BOUND(true) });
  let ran = false;
  const tool = guardAgentTool(async () => { ran = true; }, options(tampered, { ...withRawBody, onAudit: (event) => events.push(event) }));
  await assert.rejects(tool({ ...ARGS, toIban: 'TR000000000000000000000002' }, bodyContext(signedBody(ARGS))),
    (error) => error.outcome === 'deny' && error.reason === 'arguments_body_mismatch');
  assert.equal(ran, false);
  assert.equal(tampered.calls.release.length, 1);
  assert.ok(!JSON.stringify(events).includes(RECIPIENT), 'neither the body nor the arguments are in the audit events');

  const notJson = stubIdentity({ verify: BOUND(true) });
  const handle = await createAgentGate(options(notJson, withRawBody)).begin(ARGS, bodyContext('not json'));
  assert.equal(handle.argumentsBodyCheck, 'mismatch');

  const unbound = stubIdentity({ verify: BOUND(false) });
  const skipped = await createAgentGate(options(unbound, { ...withRawBody, policy: 'balanced' })).begin({ ...ARGS, amount: '1.00' }, bodyContext(signedBody(ARGS)));
  assert.equal(skipped.argumentsBodyCheck, 'not_available', 'a body that is not bound to the signature is not compared');
  assert.equal(skipped.outcome, 'allow');
});

// ── Confirmation statement (`confirmationChallenge` option) ────────────────

const SERVER_NONCE = Buffer.alloc(32, 7).toString('base64url');

function derivedChallenge(overrides = {}) {
  const context = {
    typ: 'agent_confirmation_context', v: 1, mandateId: MANDATE_ID, reservationId: RESERVATION_ID, action: 'transfer.fast', amount: '12550',
    currency: 'TRY', recipientHash: `v2:${'c'.repeat(64)}`, argumentsDigest: argumentsDigest(ARGS), agentIssuerId: 'agent.example',
    agentKeyId: 'kid-test', expiresAt: '2026-12-08T10:05:00.000Z', ...overrides,
  };
  const contextDigest = confirmationContextDigest(context);
  return {
    challengeId: CHALLENGE_ID, challenge: deriveConfirmationChallenge(SERVER_NONCE, contextDigest), purpose: 'reservation_commit',
    expiresAt: '2026-12-08T10:04:00.000Z', serverNonce: SERVER_NONCE, contextDigest, context,
    statement: { action: 'transfer.fast', amount: '12550', currency: 'TRY', recipient: 'TR** **** **01', agentPublisher: 'agent.example' },
  };
}

function challengeIdentity(challenge) {
  const confirmAnswer = () => answer({ mandate: { status: 'valid', userConfirmed: false, confirmationRequired: true } });
  const identity = stubIdentity({ verify: confirmAnswer });
  identity.calls.challenge = [];
  identity.agents.createReservationConfirmationChallenge = async (id, challengeOptions) => {
    identity.calls.challenge.push({ id, options: challengeOptions });
    return challenge();
  };
  return identity;
}

test('confirmationChallenge: the gate fetches and checks the challenge; the hook gets the statement before the passkey prompt', async () => {
  const identity = challengeIdentity(() => derivedChallenge());
  const seen = [];
  const tool = guardAgentTool(async () => 'sent', options(identity, {
    confirmationChallenge: { recipientDisplay: () => 'TR** **** **01' },
    onConfirmationRequired: (ctx) => { seen.push({ statement: ctx.statement, challenge: ctx.challenge.challenge }); return ASSERTION; },
  }));
  assert.equal(await tool(ARGS, httpContext()), 'sent');
  assert.deepEqual(identity.calls.challenge, [{ id: RESERVATION_ID, options: { recipientDisplay: 'TR** **** **01' } }]);
  assert.equal(seen[0].statement.recipient, 'TR** **** **01');
  assert.equal(seen[0].challenge, derivedChallenge().challenge);

  const without = challengeIdentity(() => derivedChallenge());
  const hookCtx = [];
  await guardAgentTool(async () => 'sent', options(without, { onConfirmationRequired: (ctx) => { hookCtx.push(ctx); return ASSERTION; } }))(ARGS, httpContext());
  assert.equal(without.calls.challenge.length, 0, 'without the option the hook fetches the challenge itself');
  assert.equal('statement' in hookCtx[0], false);
});

test('confirmationChallenge: a challenge of another context or one that is not derived refuses; a fetch failure is unsettled', async () => {
  for (const [challenge, reason] of [
    [() => derivedChallenge({ amount: '99999' }), 'confirmation_challenge_mismatch'],
    [() => ({ ...derivedChallenge(), challenge: deriveConfirmationChallenge(SERVER_NONCE, 'a'.repeat(64)) }), 'confirmation_challenge_mismatch'],
    [() => { throw new ServiceUnavailableError('unavailable', { statusCode: 503 }); }, 'confirmation_unsettled'],
  ]) {
    const identity = challengeIdentity(challenge);
    let hookCalled = false;
    const tool = guardAgentTool(async () => 'sent', options(identity, {
      confirmationChallenge: true, onConfirmationRequired: () => { hookCalled = true; return ASSERTION; },
    }));
    await assert.rejects(tool(ARGS, httpContext()), (error) => error.reason === reason);
    assert.equal(hookCalled, false);
    assert.equal(identity.calls.confirm.length, 0);
    assert.equal(identity.calls.release.length, 1);
  }
  const unmasked = challengeIdentity(() => derivedChallenge());
  await assert.rejects(guardAgentTool(async () => 'sent', options(unmasked, {
    confirmationChallenge: { recipientDisplay: () => 'TR12 3456 7890 1234' }, onConfirmationRequired: () => ASSERTION,
  }))(ARGS, httpContext()), (error) => error instanceof ConfigurationError && /must be masked/.test(error.message) && !error.message.includes('3456'));
  assert.equal(unmasked.calls.release.length, 1);
  assert.throws(() => createAgentGate(options(unmasked, { confirmationChallenge: { display: () => 'x' } })), /confirmationChallenge does not accept display/);
});

// ── The handler's guard context: the ids of the call ───────────────────────

test('guard context: the handler receives the hold, verification and mandate ids of its call; session state only with the option', async () => {
  const identity = stubIdentity();
  const seen = [];
  const events = [];
  const tool = guardAgentTool(async (args, callContext, guard) => { seen.push(guard); return { started: true }; },
    options(identity, { onAudit: (event) => events.push(event) }));
  assert.deepEqual(await tool(ARGS, httpContext()), { started: true }, 'the return value is not wrapped');
  const guard = seen[0];
  assert.equal(Object.isFrozen(guard), true);
  assert.equal(guard.reservationId, RESERVATION_ID);
  assert.equal(guard.verificationId, 'agv_test');
  assert.equal(guard.mandateId, MANDATE_ID);
  assert.equal(guard.session, null, 'no session option: null');
  // The ids are the ones the committed audit event names, and the hold the guard committed.
  const committed = events.find((event) => event.event === 'committed');
  assert.equal(committed.reservationId, guard.reservationId);
  assert.equal(committed.verificationId, guard.verificationId);
  assert.equal(committed.callKey, guard.idempotencyKey);
  assert.equal(identity.calls.commit[0].id, guard.reservationId);

  // No hold (verified agent, no mandate, balanced read): reservationId and mandateId are null.
  const noMandate = stubIdentity({ verify: () => answer({ mandate: { status: 'none', userConfirmed: false }, reservation: null }) });
  const plain = accountReadToolTemplate({ toolName: 'read_transactions', accountRef: 'account' });
  const readSeen = [];
  await guardAgentTool(async (args, callContext, readGuard) => { readSeen.push(readGuard); return 'rows'; },
    options(noMandate, { mapping: plain, policy: 'balanced', requestId: () => 'read-ids' }))({ account: 'acc-1' }, httpContext());
  assert.equal(readSeen[0].reservationId, null);
  assert.equal(readSeen[0].mandateId, null);
  assert.equal(readSeen[0].verificationId, 'agv_test');

  // A hold seen again on a retry that is no longer open is not handed to the handler.
  const expired = stubIdentity({ verify: () => answer({ reservation: {
    requested: true, performed: true, outcome: 'allowed', reservationId: RESERVATION_ID, reservationStatus: 'released', replayed: true,
  } }) });
  const expiredSeen = [];
  await guardAgentTool(async (args, callContext, expiredGuard) => { expiredSeen.push(expiredGuard); return 'ok'; },
    options(expired, { policy: () => AgentGuardDecision.allow() }))(ARGS, httpContext());
  assert.equal(expiredSeen[0].reservationId, null);

  // Failed open (data_read, verification unavailable): no verification id, nothing held.
  const unavailable = stubIdentity({ verify: () => { throw new ServiceUnavailableError('unavailable', { statusCode: 503 }); } });
  const openSeen = [];
  await guardAgentTool(async (args, callContext, openGuard) => { openSeen.push(openGuard); return 'rows'; }, options(unavailable, {
    mapping: plain, requestId: () => 'read-open', failOpenFor: ['data_read'],
  }))({ account: 'acc-1' }, httpContext());
  assert.equal(openSeen[0].verificationId, null);
  assert.equal(openSeen[0].reservationId, null);
});

test('guard context: with the session option the handler sees the session state, never the token', async () => {
  const identity = stubIdentity({ verify: () => ({ ...answer(), session: { status: 'active', binding: 'matched' } }) });
  const seen = [];
  const tool = guardAgentTool(async (args, callContext, guard) => { seen.push(guard); return 'ok'; },
    options(identity, { session: sessionOption({ required: true }) }));
  assert.equal(await tool(ARGS, sessionContext()), 'ok');
  assert.deepEqual({ ...seen[0].session }, { presented: true, status: 'active', binding: 'matched' });
  assert.equal(seen[0].reservationId, RESERVATION_ID);
  assert.ok(!JSON.stringify(seen[0]).includes(SESSION_TOKEN), 'the guard context never carries the token');
});

test('guard context: a handler that reads only two arguments runs and returns as before', async () => {
  const identity = stubIdentity();
  const tool = guardAgentTool(async (args, callContext) => `${args.transferReference}:${callContext.customerId}`, options(identity));
  assert.equal(await tool(ARGS, httpContext()), `TRF-TEST-1:${SUBJECT}`);
  assert.equal(identity.calls.commit.length, 1);
});
