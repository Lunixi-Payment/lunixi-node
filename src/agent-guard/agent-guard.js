'use strict';

const crypto = require('node:crypto');
const { LunixiError, ConfigurationError, ApiError } = require('../errors');
const { IDENTITY_AGENT_SURFACES, IDENTITY_AGENT_PRODUCT_CONTEXTS } = require('../identity/identity-values');

/**
 * Agent guard for your own MCP server (or API): put it in front of a tool
 * handler.
 *
 *   const guarded = withAgentGuard(handler, { identity, extractProof, callId, policy, ... });
 *   // in your MCP server: tool handler = (args, callContext) => guarded(args, callContext)
 *
 * On every call it
 *   1. derives a stable idempotency key from your call id and the arguments,
 *   2. reads the agent proof (`extractProof`) and, if you give one, the
 *      mandate and amount (`resolveMandate`),
 *   3. calls `identity.agents.verify` (evidence, not a decision),
 *   4. hands the evidence to YOUR rule (`policy`): allow, deny or require
 *      confirmation. There is no default rule.
 *   5. runs the handler only on allow.
 *
 * It does not depend on any MCP library, writes nothing to logs and never
 * puts signature headers, mandate details or tool arguments in an error
 * message.
 */

const OUTCOMES = Object.freeze({ ALLOW: 'allow', DENY: 'deny', REQUIRE_CONFIRMATION: 'require_confirmation' });
const AGENT_GUARD_OUTCOMES = Object.freeze(Object.values(OUTCOMES));
const ON_VERIFY_ERROR = Object.freeze(['deny', 'allow']);
const TOOL_NAME = /^[A-Za-z0-9._:/-]{1,128}$/;
const MAX_CALL_ID = 512;
const MAX_REASON = 256;
const KEY_PREFIX = 'agk_';
const VERIFY_IN_PROGRESS = 'identity.agent_verify.in_progress';
const MANDATE_FIELDS = ['mandateId', 'amount', 'currency', 'subjectRef', 'recipientRef', 'consume'];

/** Decisions a `policy` returns. */
const AgentGuardDecision = Object.freeze({
  allow: () => Object.freeze({ outcome: OUTCOMES.ALLOW }),
  deny: (reason) => Object.freeze({ outcome: OUTCOMES.DENY, reason: decisionReason(reason) }),
  requireConfirmation: (reason) => Object.freeze({ outcome: OUTCOMES.REQUIRE_CONFIRMATION, reason: decisionReason(reason) }),
});

function decisionReason(reason) {
  if (reason === undefined || reason === null) return null;
  if (typeof reason !== 'string' || reason.length > MAX_REASON) {
    throw new ConfigurationError(`A decision reason must be a string of at most ${MAX_REASON} characters.`);
  }
  return reason;
}

/**
 * The tool call was not run: your policy denied it or asked for the user's
 * confirmation, or the verification could not be used. `outcome` is `deny`
 * or `require_confirmation`; `reason` is the policy's reason, or
 * `verify_unavailable` / `verify_rejected` when the verification call
 * failed. `evidence` is what the policy saw (null when it did not run).
 */
class AgentGuardRejectedError extends LunixiError {
  constructor(outcome, reason, evidence, options = {}) {
    super(outcome === OUTCOMES.REQUIRE_CONFIRMATION
      ? 'The tool call needs the user\'s confirmation.'
      : 'The tool call was denied by the agent guard.', options);
    this.outcome = outcome;
    this.reason = reason ?? null;
    this.evidence = evidence ?? null;
  }
}

/** JSON with sorted object keys; a value JSON cannot carry (bigint, function, symbol, cycle) is refused. */
function canonicalJson(value, seen = new Set()) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new ConfigurationError('Tool arguments must be JSON values.');
      return JSON.stringify(value);
    case 'object': {
      if (seen.has(value)) throw new ConfigurationError('Tool arguments must be JSON values.');
      if (typeof value.toJSON === 'function') return canonicalJson(value.toJSON(), seen);
      seen.add(value);
      let out;
      if (Array.isArray(value)) {
        out = `[${value.map((entry) => (entry === undefined ? 'null' : canonicalJson(entry, seen))).join(',')}]`;
      } else {
        const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
        out = `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key], seen)}`).join(',')}}`;
      }
      seen.delete(value);
      return out;
    }
    default:
      throw new ConfigurationError('Tool arguments must be JSON values.');
  }
}

/**
 * The idempotency key of one tool call: `agk_` + SHA-256 of the tool name,
 * your call id and the canonical JSON of the arguments (object keys sorted).
 * The same call retried gives the same key, so the mandate is not debited
 * twice; other arguments or another call id give another key. Reuse it as the
 * idempotency key of what the handler starts (a payment, an order).
 */
function agentGuardIdempotencyKey({ toolName = null, callId, args }) {
  if (typeof callId !== 'string' || callId.trim() === '' || callId.length > MAX_CALL_ID) {
    throw new ConfigurationError(`The call id must be a non-empty string of at most ${MAX_CALL_ID} characters.`);
  }
  const material = canonicalJson(['agent-guard/v1', toolName ?? '', callId, args === undefined ? null : args]);
  return KEY_PREFIX + crypto.createHash('sha256').update(material, 'utf8').digest('hex');
}

function requireFunction(options, name) {
  if (typeof options[name] !== 'function') throw new ConfigurationError(`withAgentGuard: ${name} must be a function.`);
  return options[name];
}

/** `client.identity.agents`, from a LunixiClient, an IdentityClient or the agents client itself. */
function agentsOf(identity) {
  const candidates = [identity?.identity?.agents, identity?.agents, identity];
  const agents = candidates.find((entry) => entry && typeof entry.verify === 'function');
  if (!agents) throw new ConfigurationError('withAgentGuard: identity must be a LunixiClient, client.identity or client.identity.agents.');
  return agents;
}

function checkOptions(handler, options) {
  if (typeof handler !== 'function') throw new ConfigurationError('withAgentGuard: the handler must be a function.');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigurationError('withAgentGuard: options are required.');
  }
  if (typeof options.policy !== 'function') {
    throw new ConfigurationError('withAgentGuard: policy is required. There is no default rule; the decision is yours.');
  }
  const onVerifyError = options.onVerifyError === undefined ? 'deny' : options.onVerifyError;
  if (!ON_VERIFY_ERROR.includes(onVerifyError)) throw new ConfigurationError('withAgentGuard: onVerifyError must be deny or allow.');
  const surface = options.surface === undefined ? 'mcp' : options.surface;
  if (!IDENTITY_AGENT_SURFACES.includes(surface)) throw new ConfigurationError('withAgentGuard: surface must be api or mcp.');
  if (options.toolName !== undefined && (typeof options.toolName !== 'string' || !TOOL_NAME.test(options.toolName))) {
    throw new ConfigurationError('withAgentGuard: toolName must be 1-128 of A-Z a-z 0-9 . _ : / -.');
  }
  if (options.productContext !== undefined && !IDENTITY_AGENT_PRODUCT_CONTEXTS.includes(options.productContext)) {
    throw new ConfigurationError(`withAgentGuard: productContext must be one of ${IDENTITY_AGENT_PRODUCT_CONTEXTS.join(', ')}.`);
  }
  for (const name of ['resolveMandate', 'onReject']) {
    if (options[name] !== undefined && typeof options[name] !== 'function') {
      throw new ConfigurationError(`withAgentGuard: ${name} must be a function.`);
    }
  }
  return {
    agents: agentsOf(options.identity),
    extractProof: requireFunction(options, 'extractProof'),
    callId: requireFunction(options, 'callId'),
    policy: options.policy,
    resolveMandate: options.resolveMandate ?? null,
    onReject: options.onReject ?? null,
    onVerifyError,
    surface,
    toolName: options.toolName ?? null,
    productContext: options.productContext ?? null,
  };
}

function checkProof(proof) {
  if (!proof || typeof proof !== 'object' || !['http', 'stdio'].includes(proof.transport)) {
    throw new ConfigurationError('extractProof must return { transport: "http" | "stdio", httpSignature }.');
  }
  const signature = proof.httpSignature ?? null;
  if (signature !== null && (typeof signature !== 'object' || Array.isArray(signature))) {
    throw new ConfigurationError('extractProof: httpSignature must be an object or null.');
  }
  if (proof.transport === 'stdio' && signature !== null) {
    throw new ConfigurationError('extractProof: a stdio call has no HTTP signature.');
  }
  return { transport: proof.transport, httpSignature: signature };
}

function checkMandate(mandate) {
  if (mandate === undefined || mandate === null) return null;
  if (typeof mandate !== 'object' || Array.isArray(mandate)) throw new ConfigurationError('resolveMandate must return an object or null.');
  const unknown = Object.keys(mandate).filter((key) => !MANDATE_FIELDS.includes(key));
  if (unknown.length > 0) throw new ConfigurationError(`resolveMandate returned unknown field(s) ${unknown.join(', ')}.`);
  if (mandate.consume !== undefined && typeof mandate.consume !== 'boolean') throw new ConfigurationError('resolveMandate: consume must be a boolean.');
  return mandate;
}

/** The verification is unavailable (network, timeout, 5xx, 429, still in progress): `onVerifyError` decides. */
function verifyUnavailable(error) {
  if (!(error instanceof ApiError)) return false;
  const status = error.statusCode;
  return status === 0 || status >= 500 || status === 429 || (status === 409 && error.code === VERIFY_IN_PROGRESS);
}

function checkDecision(decision) {
  if (!decision || typeof decision !== 'object' || !AGENT_GUARD_OUTCOMES.includes(decision.outcome)) {
    throw new ConfigurationError('policy must return AgentGuardDecision.allow(), .deny(reason) or .requireConfirmation(reason).');
  }
  return decision;
}

/**
 * Wraps a tool handler. Returns `async (args, callContext) => result`; the
 * handler is called as `handler(args, callContext, { evidence, idempotencyKey })`
 * only when the policy allows.
 *
 * Options:
 *   identity        LunixiClient (or client.identity / client.identity.agents)
 *   extractProof    (callContext) => { transport, httpSignature } — see
 *                   streamableHttpProofExtractor / stdioProofExtractor
 *   callId          (callContext, args) => string: the same for a retry of the
 *                   same call, different for another call
 *   policy          (evidence, callContext) => AgentGuardDecision — required
 *   resolveMandate  (callContext, args) => { mandateId, amount, currency,
 *                   subjectRef?, recipientRef?, consume? } | null
 *   onVerifyError   'deny' (default) | 'allow'
 *   surface         'mcp' (default) | 'api'
 *   toolName, productContext   sent as the verification context
 *   onReject        (error, args, callContext) => value: returned instead of
 *                   throwing AgentGuardRejectedError
 */
function withAgentGuard(handler, options) {
  const config = checkOptions(handler, options);

  async function reject(outcome, reason, evidence, args, callContext, cause) {
    const error = new AgentGuardRejectedError(outcome, reason, evidence, cause ? { cause } : {});
    if (config.onReject) return config.onReject(error, args, callContext);
    throw error;
  }

  return async function agentGuardedHandler(args, callContext) {
    const callId = await config.callId(callContext, args);
    const idempotencyKey = agentGuardIdempotencyKey({ toolName: config.toolName, callId, args });
    const proof = checkProof(await config.extractProof(callContext));
    const mandate = checkMandate(config.resolveMandate ? await config.resolveMandate(callContext, args) : null);

    const context = {};
    if (config.toolName) context.toolName = config.toolName;
    if (config.productContext) context.productContext = config.productContext;
    if (mandate && mandate.recipientRef !== undefined && mandate.recipientRef !== null) context.recipientRef = mandate.recipientRef;
    const request = {
      agentProof: proof.httpSignature ? { httpSignature: proof.httpSignature } : {},
      surface: config.surface,
      idempotencyKey,
      ...(Object.keys(context).length > 0 ? { context } : {}),
    };
    if (mandate) {
      for (const field of ['mandateId', 'amount', 'currency', 'subjectRef']) {
        if (mandate[field] !== undefined && mandate[field] !== null) request[field] = mandate[field];
      }
      if (mandate.consume === true) request.consume = true;
    }

    let verification = null;
    let verifyError = null;
    try {
      verification = await config.agents.verify(request);
    } catch (error) {
      if (error instanceof ConfigurationError) throw error;
      const summary = error instanceof ApiError ? { statusCode: error.statusCode, code: error.code } : { statusCode: 0, code: null };
      if (!verifyUnavailable(error)) return reject(OUTCOMES.DENY, 'verify_rejected', null, args, callContext, error);
      if (config.onVerifyError === 'deny') return reject(OUTCOMES.DENY, 'verify_unavailable', null, args, callContext, error);
      verifyError = summary;
    }

    const evidence = Object.freeze({
      verification,
      verifyError,
      transport: proof.transport,
      proofPresented: proof.httpSignature !== null,
      mandate: mandate && mandate.mandateId
        ? Object.freeze({ mandateId: mandate.mandateId, amount: mandate.amount, currency: mandate.currency, consumeRequested: mandate.consume === true })
        : null,
      idempotencyKey,
    });

    const decision = checkDecision(await config.policy(evidence, callContext));
    if (decision.outcome !== OUTCOMES.ALLOW) return reject(decision.outcome, decision.reason ?? null, evidence, args, callContext);
    return handler(args, callContext, { evidence, idempotencyKey });
  };
}

module.exports = {
  withAgentGuard,
  AgentGuardDecision,
  AgentGuardRejectedError,
  AGENT_GUARD_OUTCOMES,
  agentGuardIdempotencyKey,
};
