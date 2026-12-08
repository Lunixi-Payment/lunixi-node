'use strict';

/*
 * withAgentGuard and the proof extractors. The identity client is replaced by
 * a recording stub of `agents.verify` (the guard's only dependency); the
 * HTTP contract of that call is covered in identity-agent.test.js.
 * Every key, header and reference here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  withAgentGuard,
  AgentGuardDecision,
  AgentGuardRejectedError,
  AGENT_GUARD_OUTCOMES,
  agentGuardIdempotencyKey,
  streamableHttpProofExtractor,
  stdioProofExtractor,
  ConfigurationError,
  ApiError,
  ServiceUnavailableError,
  ValidationError,
} = require('../src');

const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const SIGNATURE_HEADER = 'sig1=:dGVzdC1zaWduYXR1cmUtdmFsdWU=:';
const SIGNATURE_INPUT = 'sig1=("@method" "@authority" "@path" "signature-agent");created=1765180800;nonce="n-test";keyid="kid-test";tag="web-bot-auth"';
const SIGNATURE_AGENT = '"https://agent.example"';
const SUBJECT = 'customer-test-42';

function verifiedAnswer(overrides = {}) {
  return {
    verificationId: 'agv_test',
    snapshotId: 'idsnp_agv_test',
    surface: 'mcp',
    agent: {
      classification: 'verified_agent',
      declaredBy: 'signature',
      inputModes: [],
      humanEvidence: 'not_measured',
      mandate: { status: 'valid', userConfirmed: false },
      evidence: [],
      reasonCodes: [],
      observations: [],
    },
    mandateConsumption: { requested: true, performed: true, outcome: 'allowed', replayed: false, status: 'active', remainingTotal: '187500' },
    proof: { verifiable: false, alg: 'HS256' },
    computedAt: '2026-12-08T10:00:00.000Z',
    expiresAt: '2026-12-08T10:05:00.000Z',
    replayed: false,
    ...overrides,
  };
}

function stubIdentity(answer = () => verifiedAnswer()) {
  const requests = [];
  return {
    requests,
    agents: {
      async verify(request) {
        requests.push(request);
        return answer(request);
      },
    },
  };
}

function httpContext(headers = {}) {
  return {
    callId: 'session-test-1:call-7',
    request: {
      method: 'POST',
      url: '/mcp?tenant=shop-1',
      headers: { host: 'shop.example.com', 'content-type': 'application/json', ...headers },
    },
  };
}

const SIGNED_HEADERS = { signature: SIGNATURE_HEADER, 'signature-input': SIGNATURE_INPUT, 'signature-agent': SIGNATURE_AGENT };
const ARGS = Object.freeze({ orderId: 'ORD-TEST-1', amount: '12500', currency: 'TRY', customerId: SUBJECT });

/** The merchant's rule in these tests: verified agent, valid mandate, at most 20000 without confirmation. */
function samplePolicy(evidence) {
  const verification = evidence.verification;
  if (!verification) return AgentGuardDecision.deny('no_evidence');
  if (verification.agent.classification !== 'verified_agent') return AgentGuardDecision.deny('agent_not_verified');
  if (verification.agent.mandate.status !== 'valid') return AgentGuardDecision.deny(`mandate_${verification.agent.mandate.status}`);
  if (BigInt(evidence.mandate.amount) > 20000n) return AgentGuardDecision.requireConfirmation('large_amount');
  return AgentGuardDecision.allow();
}

function guardOptions(identity, extra = {}) {
  return {
    identity,
    toolName: 'start_payment',
    productContext: 'direct_api',
    extractProof: streamableHttpProofExtractor(),
    callId: (callContext) => callContext.callId,
    resolveMandate: (callContext, args) => ({ mandateId: MANDATE_ID, amount: args.amount, currency: args.currency, subjectRef: args.customerId, consume: true }),
    policy: samplePolicy,
    ...extra,
  };
}

test('allow: the handler runs with the evidence and the idempotency key', async () => {
  const identity = stubIdentity();
  const seen = [];
  const guarded = withAgentGuard(async (args, callContext, guard) => {
    seen.push(guard);
    return { started: args.orderId };
  }, guardOptions(identity));

  const result = await guarded(ARGS, httpContext(SIGNED_HEADERS));
  assert.deepEqual(result, { started: 'ORD-TEST-1' });
  assert.equal(identity.requests.length, 1);
  const request = identity.requests[0];
  assert.deepEqual(request.agentProof, {
    httpSignature: {
      signature: SIGNATURE_HEADER,
      signatureInput: SIGNATURE_INPUT,
      signatureAgent: SIGNATURE_AGENT,
      method: 'POST',
      authority: 'shop.example.com',
      path: '/mcp',
      query: 'tenant=shop-1',
    },
  });
  assert.equal(request.surface, 'mcp');
  assert.equal(request.mandateId, MANDATE_ID);
  assert.equal(request.amount, '12500');
  assert.equal(request.subjectRef, SUBJECT);
  assert.equal(request.consume, true);
  assert.deepEqual(request.context, { toolName: 'start_payment', productContext: 'direct_api' });
  assert.match(request.idempotencyKey, /^agk_[0-9a-f]{64}$/);
  assert.equal(seen[0].idempotencyKey, request.idempotencyKey);
  assert.equal(seen[0].evidence.verification.agent.classification, 'verified_agent');
  assert.equal(seen[0].evidence.proofPresented, true);
  assert.equal(seen[0].evidence.transport, 'http');
  assert.ok(Object.isFrozen(seen[0].evidence));
});

test('deny: the handler does not run; the error carries the policy reason', async () => {
  const identity = stubIdentity(() => verifiedAnswer({
    agent: { ...verifiedAnswer().agent, mandate: { status: 'exceeded', userConfirmed: false, reason: 'per_transaction_limit' } },
  }));
  let ran = false;
  const guarded = withAgentGuard(async () => { ran = true; }, guardOptions(identity));
  await assert.rejects(guarded(ARGS, httpContext(SIGNED_HEADERS)), (error) => error instanceof AgentGuardRejectedError
    && error.outcome === 'deny' && error.reason === 'mandate_exceeded' && error.evidence.verification.agent.mandate.reason === 'per_transaction_limit');
  assert.equal(ran, false);
});

test('deny on an unverified agent (verification_failed is an answer, not an error)', async () => {
  const identity = stubIdentity(() => verifiedAnswer({ agent: { ...verifiedAnswer().agent, classification: 'verification_failed' } }));
  let ran = false;
  const guarded = withAgentGuard(async () => { ran = true; }, guardOptions(identity));
  await assert.rejects(guarded(ARGS, httpContext(SIGNED_HEADERS)), (error) => error.reason === 'agent_not_verified');
  assert.equal(ran, false);
});

test('requireConfirmation: the handler does not run; onReject can turn it into a tool result', async () => {
  const identity = stubIdentity();
  let ran = false;
  const options = guardOptions(identity, {
    onReject: (error) => ({ isError: true, outcome: error.outcome, reason: error.reason }),
  });
  const guarded = withAgentGuard(async () => { ran = true; }, options);
  const result = await guarded({ ...ARGS, amount: '50000' }, httpContext(SIGNED_HEADERS));
  assert.deepEqual(result, { isError: true, outcome: 'require_confirmation', reason: 'large_amount' });
  assert.equal(ran, false);
  assert.deepEqual([...AGENT_GUARD_OUTCOMES], ['allow', 'deny', 'require_confirmation']);
});

test('verify unavailable + onVerifyError deny (default): denied without calling the policy', async () => {
  for (const failure of [
    new ApiError('Gateway request failed: timeout', { statusCode: 0 }),
    new ServiceUnavailableError('unavailable', { statusCode: 503, code: 'identity.agent_verify.verification_unavailable' }),
    new ApiError('busy', { statusCode: 409, code: 'identity.agent_verify.in_progress' }),
  ]) {
    const identity = stubIdentity(() => { throw failure; });
    let policyRan = false;
    let ran = false;
    const guarded = withAgentGuard(async () => { ran = true; }, guardOptions(identity, { policy: () => { policyRan = true; return AgentGuardDecision.allow(); } }));
    await assert.rejects(guarded(ARGS, httpContext(SIGNED_HEADERS)), (error) => error instanceof AgentGuardRejectedError
      && error.outcome === 'deny' && error.reason === 'verify_unavailable' && error.cause === failure && error.evidence === null);
    assert.equal(policyRan, false);
    assert.equal(ran, false);
  }
});

test('verify unavailable + onVerifyError allow: the policy still decides, with verification null', async () => {
  const identity = stubIdentity(() => { throw new ServiceUnavailableError('unavailable', { statusCode: 503, code: 'identity.agent_verify.verification_unavailable' }); });
  const seen = [];
  const allowSmall = (evidence) => {
    seen.push(evidence);
    return BigInt(evidence.mandate.amount) <= 1000n ? AgentGuardDecision.allow() : AgentGuardDecision.deny('no_evidence');
  };
  const guarded = withAgentGuard(async () => 'ran', guardOptions(identity, { onVerifyError: 'allow', policy: allowSmall }));
  assert.equal(await guarded({ ...ARGS, amount: '900' }, httpContext(SIGNED_HEADERS)), 'ran');
  assert.equal(seen[0].verification, null);
  assert.deepEqual(seen[0].verifyError, { statusCode: 503, code: 'identity.agent_verify.verification_unavailable' });
  await assert.rejects(guarded(ARGS, httpContext(SIGNED_HEADERS)), (error) => error.reason === 'no_evidence');
});

test('a rejected request (400, 409 conflict) is denied even with onVerifyError allow; local mistakes throw', async () => {
  for (const failure of [
    new ValidationError('bad', { statusCode: 400, code: 'identity.agent_verify.invalid_input' }),
    new ApiError('conflict', { statusCode: 409, code: 'identity.agent_verify.idempotency_conflict' }),
  ]) {
    const identity = stubIdentity(() => { throw failure; });
    const guarded = withAgentGuard(async () => 'ran', guardOptions(identity, { onVerifyError: 'allow', policy: () => AgentGuardDecision.allow() }));
    await assert.rejects(guarded(ARGS, httpContext(SIGNED_HEADERS)), (error) => error.outcome === 'deny' && error.reason === 'verify_rejected');
  }
  const local = stubIdentity(() => { throw new ConfigurationError('amount must be a canonical string in minor units.'); });
  const guarded = withAgentGuard(async () => 'ran', guardOptions(local, { onVerifyError: 'allow', policy: () => AgentGuardDecision.allow() }));
  await assert.rejects(guarded(ARGS, httpContext(SIGNED_HEADERS)), ConfigurationError);
});

test('no policy, a bad onVerifyError or a missing callId fails at setup', () => {
  const identity = stubIdentity();
  const { policy: _policy, ...withoutPolicy } = guardOptions(identity);
  assert.throws(() => withAgentGuard(async () => {}, withoutPolicy), /policy is required. There is no default rule/);
  assert.throws(() => withAgentGuard(async () => {}, guardOptions(identity, { onVerifyError: 'retry' })), /onVerifyError must be deny or allow/);
  assert.throws(() => withAgentGuard(async () => {}, guardOptions(identity, { callId: undefined })), /callId must be a function/);
  assert.throws(() => withAgentGuard(async () => {}, guardOptions(identity, { extractProof: undefined })), /extractProof must be a function/);
  assert.throws(() => withAgentGuard(async () => {}, guardOptions(identity, { identity: {} })), /identity must be/);
  assert.throws(() => withAgentGuard(null, guardOptions(identity)), /handler must be a function/);
});

test('a policy that returns something else is refused; the handler does not run', async () => {
  let ran = false;
  const guarded = withAgentGuard(async () => { ran = true; }, guardOptions(stubIdentity(), { policy: () => 'allow' }));
  await assert.rejects(guarded(ARGS, httpContext(SIGNED_HEADERS)), /policy must return AgentGuardDecision/);
  assert.equal(ran, false);
});

test('idempotency key: stable for a retry of the same call, different otherwise', async () => {
  const base = { toolName: 'start_payment', callId: 'session-test-1:call-7', args: { amount: '12500', currency: 'TRY', items: [{ sku: 'A', qty: 1 }] } };
  const key = agentGuardIdempotencyKey(base);
  assert.match(key, /^agk_[0-9a-f]{64}$/);
  // Key order of the arguments does not matter.
  assert.equal(agentGuardIdempotencyKey({ ...base, args: { items: [{ qty: 1, sku: 'A' }], currency: 'TRY', amount: '12500' } }), key);
  assert.notEqual(agentGuardIdempotencyKey({ ...base, args: { ...base.args, amount: '12501' } }), key);
  assert.notEqual(agentGuardIdempotencyKey({ ...base, callId: 'session-test-1:call-8' }), key);
  assert.notEqual(agentGuardIdempotencyKey({ ...base, toolName: 'refund_payment' }), key);
  assert.throws(() => agentGuardIdempotencyKey({ ...base, callId: '' }), /call id/);
  assert.throws(() => agentGuardIdempotencyKey({ ...base, args: { amount: 10n } }), /JSON values/);

  // Through the guard: the same call twice sends the same key (the server returns the first answer, no second debit).
  const identity = stubIdentity();
  const guarded = withAgentGuard(async () => 'ok', guardOptions(identity));
  await guarded(ARGS, httpContext(SIGNED_HEADERS));
  await guarded({ customerId: SUBJECT, currency: 'TRY', amount: '12500', orderId: 'ORD-TEST-1' }, httpContext(SIGNED_HEADERS));
  await guarded({ ...ARGS, orderId: 'ORD-TEST-2' }, httpContext(SIGNED_HEADERS));
  assert.equal(identity.requests[0].idempotencyKey, identity.requests[1].idempotencyKey);
  assert.notEqual(identity.requests[0].idempotencyKey, identity.requests[2].idempotencyKey);
});

test('streamable HTTP extractor: no signature headers means no proof; authority option; absolute URL; header arrays', () => {
  assert.deepEqual(streamableHttpProofExtractor()(httpContext()), { transport: 'http', httpSignature: null });

  const fixed = streamableHttpProofExtractor({ authority: 'shop.example.com' });
  const behindProxy = httpContext(SIGNED_HEADERS);
  behindProxy.request.headers.host = 'internal-upstream:8080';
  assert.equal(fixed(behindProxy).httpSignature.authority, 'shop.example.com');

  const fetchStyle = streamableHttpProofExtractor({ request: (ctx) => ctx.req })({
    req: { method: 'post', url: 'https://shop.example.com/mcp', headers: new Map(Object.entries(SIGNED_HEADERS)) },
  });
  assert.deepEqual(fetchStyle.httpSignature, {
    signature: SIGNATURE_HEADER, signatureInput: SIGNATURE_INPUT, signatureAgent: SIGNATURE_AGENT,
    method: 'POST', authority: 'shop.example.com', path: '/mcp',
  });

  const split = streamableHttpProofExtractor()(httpContext({ ...SIGNED_HEADERS, signature: ['sig1=:YQ==:', 'sig2=:Yg==:'] }));
  assert.equal(split.httpSignature.signature, 'sig1=:YQ==:, sig2=:Yg==:');
  assert.throws(() => streamableHttpProofExtractor()({}), /no HTTP request/);
});

test('stdio: no proof is sent; the mandate is only read; the policy sees transport stdio', async () => {
  const identity = stubIdentity(() => verifiedAnswer({
    agent: { ...verifiedAnswer().agent, classification: 'none', declaredBy: 'none', reasonCodes: ['agent_proof_missing'], mandate: { status: 'valid', userConfirmed: false } },
    mandateConsumption: { requested: true, performed: false, skippedReason: 'agent_not_verified' },
  }));
  const seen = [];
  const guarded = withAgentGuard(async () => 'ok', guardOptions(identity, {
    extractProof: stdioProofExtractor(),
    policy: (evidence) => { seen.push(evidence); return samplePolicy(evidence); },
  }));
  await assert.rejects(guarded(ARGS, { callId: 'stdio-call-1' }), (error) => error.reason === 'agent_not_verified');
  assert.deepEqual(identity.requests[0].agentProof, {});
  assert.equal(seen[0].transport, 'stdio');
  assert.equal(seen[0].proofPresented, false);
  assert.equal(seen[0].verification.mandateConsumption.performed, false);
  const claimed = withAgentGuard(async () => 'ok', guardOptions(identity, {
    extractProof: () => ({ transport: 'stdio', httpSignature: { method: 'POST' } }),
  }));
  await assert.rejects(claimed(ARGS, { callId: 'stdio-call-2' }), /a stdio call has no HTTP signature/);
  assert.equal(identity.requests.length, 1);
});

test('nothing is logged; signature headers, mandate and arguments stay out of error messages', async () => {
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'];
  const original = Object.fromEntries(methods.map((name) => [name, console[name]]));
  const written = [];
  for (const name of methods) console[name] = (...parts) => { written.push(parts.join(' ')); };
  try {
    const cases = [
      stubIdentity(() => { throw new ServiceUnavailableError('unavailable', { statusCode: 503 }); }),
      stubIdentity(() => verifiedAnswer({ agent: { ...verifiedAnswer().agent, classification: 'verification_failed' } })),
      stubIdentity(),
    ];
    for (const identity of cases) {
      const guarded = withAgentGuard(async () => 'ok', guardOptions(identity));
      try {
        await guarded({ ...ARGS, amount: '50000' }, httpContext(SIGNED_HEADERS));
        assert.fail('expected a rejection');
      } catch (error) {
        assert.ok(error instanceof AgentGuardRejectedError);
        for (const secret of [SIGNATURE_HEADER, SIGNATURE_INPUT, SIGNATURE_AGENT, MANDATE_ID, SUBJECT, 'ORD-TEST-1', '50000']) {
          assert.equal(error.message.includes(secret), false, 'error message leaks a value');
          assert.equal(String(error.stack).includes(secret), false, 'error stack leaks a value');
        }
      }
    }
  } finally {
    for (const name of methods) console[name] = original[name];
  }
  assert.deepEqual(written, []);
});
