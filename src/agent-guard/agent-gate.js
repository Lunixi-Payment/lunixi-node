'use strict';

const crypto = require('node:crypto');
const { ConfigurationError, ApiError } = require('../errors');
const { IDENTITY_AGENT_SURFACES } = require('../identity/identity-values');
const { argumentsDigest, canonicalArgumentsJson } = require('../identity/arguments-digest');
const { toConfirmation } = require('../identity/agent-request');
const { streamableHttpProofExtractor } = require('./agent-proof');
const {
  OUTCOMES, AgentGuardDecision, normaliseDecision, agentsOf, checkProof, isTransientApiError, errorSummary,
} = require('./agent-decision');
const { agentGuardPolicies, AgentGuardReasonCode: R } = require('./agent-policies');
const { AgentGuardArgumentError, isAgentToolMapping, readAgentToolCall } = require('./agent-tool-mapping');

/**
 * The reusable core of the agent guard, independent of any MCP or HTTP
 * framework.
 *
 *   const gate = createAgentGate({ identity, mapping, policy: 'strict', requestId });
 *   const handle = await gate.begin(args, callContext);
 *   if (handle.outcome !== 'allow') return refuse(handle);    // nothing is held any more
 *   try {
 *     const result = await runTheTool(args, handle.keys.call);
 *     await handle.commit();                                  // never throws for an API failure
 *     return result;
 *   } catch (error) {
 *     await handle.release('tool_failed');
 *     throw error;
 *   }
 *
 * `begin` reads the call through the mapping, verifies the agent proof and
 * holds the mandate (`agents.verify` with `reserve: true`, the action and the
 * arguments digest), asks the policy, and — when the policy asks for the
 * user's confirmation — your `onConfirmationRequired` hook. A call that is not
 * allowed has its hold released before `begin` returns.
 *
 * User confirmation: the hook receives the hold's `reservationId`, obtains a
 * challenge (`identity.agents.createReservationConfirmationChallenge`), has
 * your user confirm with their passkey and returns the assertion. `begin`
 * sends it with `identity.agents.confirmReservation`, BEFORE your tool runs:
 * the server verifies it and records it on the hold, which stays open. The
 * call is allowed only when the answer is `confirmed`; then your tool runs,
 * `commit()` confirms the hold (no assertion needed) and `release()` gives the
 * amount back when the tool failed. `confirmation_invalid` refuses the call
 * (`require_confirmation`), a confirm that cannot be completed refuses it
 * (`deny`, `confirmation_unsettled`); in both cases the hold is released. A
 * hold that was not made (no mandate) cannot carry a confirmation: the hook is
 * not called and the call needs confirmation.
 *
 * Nothing is written to logs. Audit events (`onAudit`) carry ids, the
 * decision, reason codes and timings: never argument values, references or
 * signature headers.
 */

const SURFACES = IDENTITY_AGENT_SURFACES;
const MAX_REQUEST_ID = 512;
const KEY_PREFIX = 'agk2_';
const KEY_DOMAIN = 'agent-guard/v2';
const MIN_RESERVE_TTL = 10;
const MAX_RESERVE_TTL = 900;
const MAX_COMMIT_ATTEMPTS = 5;
const DEFAULT_COMMIT_ATTEMPTS = 3;
const DEFAULT_COMMIT_RETRY_DELAY_MS = 200;
const MAX_COMMIT_RETRY_DELAY_MS = 5000;
const FAIL_OPEN_KINDS = Object.freeze(['data_read']);
const OPEN_RESERVATION_STATUSES = new Set(['reserved', 'committed']);
const RELEASE_CAUSES = Object.freeze(['denied', 'confirmation_missing', 'tool_failed', 'abandoned']);
const CONFIRMATION_OUTCOMES = new Set(['confirmation_required', 'confirmation_invalid']);

/** Audit event names. */
const AgentGuardAuditEvent = Object.freeze({
  DECISION: 'decision',
  CONFIRMED: 'confirmed',
  CONFIRM_FAILED: 'confirm_failed',
  COMMITTED: 'committed',
  COMMIT_FAILED: 'commit_failed',
  RELEASED: 'released',
  RELEASE_FAILED: 'release_failed',
});

function now() {
  return Number(process.hrtime.bigint() / 1000n) / 1000;
}

function elapsed(start) {
  return Math.round((now() - start) * 1000) / 1000;
}

function sleep(ms) {
  return ms > 0 ? new Promise((resolve) => { setTimeout(resolve, ms); }) : Promise.resolve();
}

/**
 * The idempotency keys of one tool call, from the tool name, your request id
 * and the arguments digest: `call` (`agk2_` + 64 hex; reuse it for what your
 * tool starts, such as a payment), `verify`, `confirm`, `commit` and `release`
 * (`call` + `.verify` / `.confirm` / `.commit` / `.release`). The same call retried gives
 * the same keys, so the mandate is not held twice.
 */
function agentGuardCallKeys({ toolName, requestId, argumentsDigest: digest }) {
  if (typeof requestId !== 'string' || requestId.trim() === '' || requestId.length > MAX_REQUEST_ID) {
    throw new ConfigurationError(`The request id must be a non-empty string of at most ${MAX_REQUEST_ID} characters.`);
  }
  const material = canonicalArgumentsJson([KEY_DOMAIN, toolName ?? '', requestId, digest ?? '']);
  const call = KEY_PREFIX + crypto.createHash('sha256').update(material, 'utf8').digest('hex');
  return Object.freeze({
    call, verify: `${call}.verify`, confirm: `${call}.confirm`, commit: `${call}.commit`, release: `${call}.release`,
  });
}

function setupError(message) {
  return new ConfigurationError(`createAgentGate: ${message}`);
}

function resolvePolicy(policy) {
  if (policy === undefined || policy === null) {
    throw setupError('policy is required: strict, balanced, observe or your own function. There is no default.');
  }
  if (typeof policy === 'function') return { name: 'custom', run: policy };
  if (typeof policy === 'string' && Object.prototype.hasOwnProperty.call(agentGuardPolicies, policy)) {
    return { name: policy, run: agentGuardPolicies[policy] };
  }
  throw setupError('policy must be strict, balanced, observe or a function.');
}

function optionalFunction(options, name) {
  if (options[name] !== undefined && typeof options[name] !== 'function') throw setupError(`${name} must be a function.`);
  return options[name] ?? null;
}

function integerOption(options, name, min, max, fallback) {
  if (options[name] === undefined) return fallback;
  if (!Number.isInteger(options[name]) || options[name] < min || options[name] > max) {
    throw setupError(`${name} must be an integer from ${min} to ${max}.`);
  }
  return options[name];
}

function checkGateOptions(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw setupError('options are required.');
  const policy = resolvePolicy(options.policy);
  if (!isAgentToolMapping(options.mapping)) {
    throw setupError('mapping is required: a ready mapping or one made by defineAgentToolMapping.');
  }
  if (typeof options.requestId !== 'function') {
    throw setupError('requestId must be a function (callContext, args) => string, the same for a retry of the same call.');
  }
  const surface = options.surface === undefined ? 'mcp' : options.surface;
  if (!SURFACES.includes(surface)) throw setupError('surface must be api or mcp.');
  const failOpenFor = options.failOpenFor === undefined ? [] : options.failOpenFor;
  if (!Array.isArray(failOpenFor) || failOpenFor.some((kind) => !FAIL_OPEN_KINDS.includes(kind))) {
    throw setupError('failOpenFor can only list data_read.');
  }
  const reserveTtlSeconds = integerOption(options, 'reserveTtlSeconds', MIN_RESERVE_TTL, MAX_RESERVE_TTL, undefined);
  return {
    agents: agentsOf(options.identity, 'createAgentGate'),
    mapping: options.mapping,
    policy,
    requestId: options.requestId,
    extractProof: optionalFunction(options, 'extractProof') ?? streamableHttpProofExtractor(),
    surface,
    failOpenFor: new Set(failOpenFor),
    reserveTtlSeconds,
    commitAttempts: integerOption(options, 'commitAttempts', 1, MAX_COMMIT_ATTEMPTS, DEFAULT_COMMIT_ATTEMPTS),
    commitRetryDelayMs: integerOption(options, 'commitRetryDelayMs', 0, MAX_COMMIT_RETRY_DELAY_MS, DEFAULT_COMMIT_RETRY_DELAY_MS),
    onConfirmationRequired: optionalFunction(options, 'onConfirmationRequired'),
    onAudit: optionalFunction(options, 'onAudit'),
  };
}

/** The verify request of one mapped call. */
function verifyRequest(config, call, proof, keys, digest) {
  const context = { toolName: call.toolName };
  for (const field of ['productContext', 'recipientRef', 'accountRef', 'instrumentRef', 'institutionRef', 'lookbackDays']) {
    if (call[field] !== null) context[field] = call[field];
  }
  const request = {
    agentProof: proof.httpSignature ? { httpSignature: proof.httpSignature } : {},
    surface: config.surface,
    idempotencyKey: keys.verify,
    action: call.action,
    argumentsDigest: digest,
    context,
  };
  if (call.amount !== null) {
    request.amount = call.amount;
    request.currency = call.currency;
  }
  if (call.subjectRef !== null) request.subjectRef = call.subjectRef;
  if (call.mandateId !== null) {
    request.mandateId = call.mandateId;
    request.reserve = true;
    if (config.reserveTtlSeconds !== undefined) request.reserveTtlSeconds = config.reserveTtlSeconds;
  }
  return request;
}

/** The hold of a verify answer. A hold seen again on a retried call counts only while it is still open. */
function reservationOf(verification) {
  const summary = verification?.mandateReservation;
  if (!summary) {
    return Object.freeze({ requested: false, held: false, reservationId: null, expiresAt: null, skippedReason: null, outcome: null, status: null });
  }
  const status = summary.reservationStatus ?? null;
  const held = summary.performed === true && typeof summary.reservationId === 'string'
    && (status === null || OPEN_RESERVATION_STATUSES.has(status));
  return Object.freeze({
    requested: true,
    held,
    reservationId: summary.reservationId ?? null,
    expiresAt: summary.expiresAt ?? null,
    skippedReason: summary.skippedReason ?? null,
    outcome: summary.outcome ?? null,
    status,
  });
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Creates a gate for one tool. Options (checked once, here):
 *
 *   identity                LunixiClient, client.identity or client.identity.agents
 *   mapping                 the tool mapping (ready mapping, template or defineAgentToolMapping)
 *   policy                  'strict' | 'balanced' | 'observe' | (ctx) => decision. Required.
 *   requestId               (callContext, args) => string: the same for a retry of
 *                           the same call (for example your order reference)
 *   extractProof            default streamableHttpProofExtractor(); stdioProofExtractor()
 *                           for stdio
 *   surface                 'mcp' (default) | 'api'
 *   reserveTtlSeconds       10-900; the server default (300) when not given
 *   failOpenFor             ['data_read'] to allow data reads while the
 *                           verification is unavailable; default none
 *   onConfirmationRequired  async (ctx) => passkey assertion | null; ctx carries
 *                           reservationId (see "User confirmation" above)
 *   onAudit                 (event) => void
 *   commitAttempts          1-5 (default 3); commitRetryDelayMs 0-5000 (default 200)
 */
function createAgentGate(options) {
  const config = checkGateOptions(options);

  async function audit(event) {
    if (!config.onAudit) return;
    try {
      await config.onAudit(Object.freeze(event));
    } catch {
      // An audit hook never changes the outcome of a call.
    }
  }

  function baseEvent(state) {
    return {
      toolName: config.mapping.toolName,
      action: config.mapping.action,
      kind: config.mapping.kind,
      policy: config.policy.name,
      callKey: state.keys ? state.keys.call : null,
      verificationId: state.verification?.verificationId ?? null,
      reservationId: state.reservation?.reservationId ?? null,
    };
  }

  async function release(state, cause) {
    if (!state.reservation?.held) return Object.freeze({ status: 'not_held' });
    if (state.releasePromise) return state.releasePromise;
    if (state.commitPromise) throw new ConfigurationError('This call was committed; it cannot be released.');
    state.releasePromise = (async () => {
      const start = now();
      try {
        const answer = await config.agents.releaseReservation(state.reservation.reservationId, { idempotencyKey: state.keys.release });
        const status = answer && answer.applied === true ? 'released' : 'not_released';
        await audit({
          ...baseEvent(state),
          event: status === 'released' ? AgentGuardAuditEvent.RELEASED : AgentGuardAuditEvent.RELEASE_FAILED,
          cause,
          outcome: answer?.outcome ?? null,
          timings: { releaseMs: elapsed(start) },
        });
        return Object.freeze({ status, outcome: answer?.outcome ?? null });
      } catch (error) {
        if (error instanceof ConfigurationError) throw error;
        // The hold is given back when it expires; the original outcome stands.
        await audit({
          ...baseEvent(state), event: AgentGuardAuditEvent.RELEASE_FAILED, cause, error: errorSummary(error), timings: { releaseMs: elapsed(start) },
        });
        return Object.freeze({ status: 'release_failed', error: errorSummary(error) });
      }
    })();
    return state.releasePromise;
  }

  async function commit(state) {
    if (state.outcome !== OUTCOMES.ALLOW) throw new ConfigurationError('Only an allowed call can be committed.');
    if (!state.reservation?.held) return Object.freeze({ status: 'not_held', attempts: 0 });
    if (state.commitPromise) return state.commitPromise;
    if (state.releasePromise) throw new ConfigurationError('This call was released; it cannot be committed.');
    state.commitPromise = settle(state);
    return state.commitPromise;
  }

  /**
   * Commits the hold (never with an assertion: a confirmed hold needs none),
   * retrying a transient failure with the same key. `confirmation_required`
   * and `confirmation_invalid` answers are reported as `confirmation_rejected`.
   */
  function settle(state) {
    return (async () => {
      const start = now();
      const body = { idempotencyKey: state.keys.commit, argumentsDigest: state.digest };
      if (state.call.amount !== null) body.amount = state.call.amount;
      let attempts = 0;
      let lastError = null;
      let answer = null;
      while (attempts < config.commitAttempts) {
        attempts += 1;
        try {
          answer = await config.agents.commitReservation(state.reservation.reservationId, body);
          lastError = null;
          break;
        } catch (error) {
          if (error instanceof ConfigurationError) throw error;
          lastError = error;
          if (!isTransientApiError(error) || attempts >= config.commitAttempts) break;
          await sleep(config.commitRetryDelayMs * attempts);
        }
      }
      const committed = !lastError && answer && answer.applied === true;
      let result;
      if (committed) {
        result = { status: 'committed', attempts, outcome: answer.outcome ?? null };
      } else if (!lastError && answer && CONFIRMATION_OUTCOMES.has(answer.outcome)) {
        result = {
          status: 'confirmation_rejected', attempts, outcome: answer.outcome, confirmationReason: answer.confirmationReason ?? null,
        };
      } else {
        result = { status: 'commit_failed', attempts, outcome: answer?.outcome ?? null, ...(lastError ? { error: errorSummary(lastError) } : {}) };
      }
      await audit({
        ...baseEvent(state),
        event: committed ? AgentGuardAuditEvent.COMMITTED : AgentGuardAuditEvent.COMMIT_FAILED,
        outcome: result.outcome,
        ...(result.confirmationReason ? { confirmationReason: result.confirmationReason } : {}),
        attempts,
        ...(result.error ? { error: result.error } : {}),
        timings: { commitMs: elapsed(start) },
      });
      return Object.freeze(result);
    })();
  }

  /**
   * Sends the user's assertion with `agents.confirmReservation`, retrying a
   * transient failure (or an error raised before the request reached Lunixi)
   * with the same key. Resolves to `{ answer }` or `{ error }`.
   */
  async function confirmHold(state, confirmation) {
    const start = now();
    const body = { confirmation, idempotencyKey: state.keys.confirm };
    let attempts = 0;
    let lastError = null;
    let answer = null;
    while (attempts < config.commitAttempts) {
      attempts += 1;
      try {
        answer = await config.agents.confirmReservation(state.reservation.reservationId, body);
        lastError = null;
        break;
      } catch (error) {
        if (error instanceof ConfigurationError) throw error;
        lastError = error;
        const transient = !(error instanceof ApiError) || isTransientApiError(error);
        if (!transient || attempts >= config.commitAttempts) break;
        await sleep(config.commitRetryDelayMs * attempts);
      }
    }
    const confirmed = !lastError && answer && answer.outcome === 'confirmed';
    await audit({
      ...baseEvent(state),
      event: confirmed ? AgentGuardAuditEvent.CONFIRMED : AgentGuardAuditEvent.CONFIRM_FAILED,
      outcome: answer?.outcome ?? null,
      ...(answer?.confirmationReason ? { confirmationReason: answer.confirmationReason } : {}),
      attempts,
      ...(lastError ? { error: errorSummary(lastError) } : {}),
      timings: { confirmMs: elapsed(start) },
    });
    return lastError ? { error: lastError } : { answer };
  }

  /**
   * The user's confirmation of a call the policy marked
   * `require_confirmation`: ask the hook, then confirm the hold with the
   * assertion before the tool runs. Returns the final decision.
   */
  async function confirm(state, ctx, decision, timings) {
    const needed = AgentGuardDecision.requireConfirmation([R.CONFIRMATION_REQUIRED, ...decision.reasonCodes]);
    if (!config.onConfirmationRequired || !state.reservation?.held) return needed;
    if (typeof config.agents.confirmReservation !== 'function') {
      await release(state, 'confirmation_missing');
      throw setupError('identity must provide agents.confirmReservation to confirm a call.');
    }
    const confirmationStart = now();
    let confirmation;
    try {
      confirmation = await config.onConfirmationRequired(Object.freeze({
        ...ctx, decision, reservationId: state.reservation.reservationId,
      }));
    } catch (error) {
      state.reasonCodes = decision.reasonCodes;
      await release(state, 'confirmation_missing');
      throw error;
    }
    timings.confirmationMs = elapsed(confirmationStart);
    if (confirmation === null || confirmation === undefined) return needed;
    if (!isPlainObject(confirmation)) {
      await release(state, 'confirmation_missing');
      throw new ConfigurationError('onConfirmationRequired must return a plain object (the passkey assertion) or null.');
    }
    let assertion;
    try {
      assertion = toConfirmation(confirmation);
    } catch (error) {
      await release(state, 'confirmation_missing');
      throw new ConfigurationError(`onConfirmationRequired returned an unusable confirmation: ${error.message}`);
    }

    const confirmStart = now();
    let result;
    try {
      result = await confirmHold(state, assertion);
    } catch (error) {
      await release(state, 'confirmation_missing');
      throw error;
    }
    timings.confirmReservationMs = elapsed(confirmStart);
    if (result.error) return AgentGuardDecision.deny(R.CONFIRMATION_UNSETTLED);
    const { answer } = result;
    if (answer && answer.outcome === 'confirmed') {
      state.confirmed = true;
      return Object.freeze({ ...AgentGuardDecision.allow(), reasonCodes: decision.reasonCodes, reason: decision.reason });
    }
    // Not confirmed: the tool does not run and the hold is given back.
    if (answer && CONFIRMATION_OUTCOMES.has(answer.outcome)) {
      return AgentGuardDecision.requireConfirmation([answer.outcome, answer.confirmationReason, ...decision.reasonCodes]);
    }
    return AgentGuardDecision.deny([R.RESERVATION_NOT_HELD, answer?.outcome ?? null]);
  }

  function handleOf(state) {
    return Object.freeze({
      outcome: state.outcome,
      reason: state.reasonCodes[0] ?? null,
      reasonCodes: state.reasonCodes,
      observed: state.observed ?? null,
      failedOpen: state.failedOpen === true,
      confirmed: state.confirmed === true,
      verification: state.verification ?? null,
      verifyError: state.verifyError ?? null,
      call: state.call ?? null,
      transport: state.transport ?? null,
      reservation: state.reservation ?? reservationOf(null),
      keys: state.keys ?? null,
      argumentError: state.argumentError ?? null,
      /**
       * Confirms the hold once your tool succeeded (a call the user confirmed
       * needs no assertion here). Resolves to `{ status: 'committed' |
       * 'commit_failed' | 'confirmation_rejected' | 'not_held', attempts,
       * outcome? }`.
       */
      commit: () => commit(state),
      /**
       * Gives the hold back (your tool failed or you decided not to run it),
       * also after the user confirmed the call. Never throws for an API failure.
       */
      release: (cause = 'abandoned') => {
        if (!RELEASE_CAUSES.includes(cause)) throw new ConfigurationError(`release cause must be one of ${RELEASE_CAUSES.join(', ')}.`);
        return release(state, cause);
      },
    });
  }

  async function finish(state, decision, timings) {
    state.outcome = decision.outcome;
    state.reasonCodes = decision.reasonCodes;
    if (decision.observed) state.observed = decision.observed;
    await audit({
      ...baseEvent(state),
      event: AgentGuardAuditEvent.DECISION,
      outcome: state.outcome,
      reasonCodes: state.reasonCodes,
      ...(state.observed ? { observed: state.observed } : {}),
      ...(state.failedOpen ? { failedOpen: true } : {}),
      ...(state.confirmed ? { confirmed: true } : {}),
      replayed: state.verification?.replayed === true,
      reservationHeld: state.reservation?.held === true,
      ...(state.verifyError ? { error: state.verifyError } : {}),
      ...(state.argumentError ? { argumentField: state.argumentError.field } : {}),
      timings: { ...timings, totalMs: elapsed(state.start) },
    });
    if (state.outcome !== OUTCOMES.ALLOW) {
      await release(state, decision.outcome === OUTCOMES.REQUIRE_CONFIRMATION ? 'confirmation_missing' : 'denied');
    }
    return handleOf(state);
  }

  /**
   * Verifies and holds one call, then decides. Resolves to a handle:
   * `{ outcome, reason, reasonCodes, observed, failedOpen, confirmed,
   * verification, call, reservation, keys, commit(), release(cause) }`.
   * Throws `ConfigurationError` only for a mistake in your setup (a mapping
   * function that throws is passed through as is).
   */
  async function begin(args, callContext) {
    const state = { start: now(), reasonCodes: Object.freeze([]) };
    const timings = {};
    const requestId = await config.requestId(callContext, args);

    let digest;
    try {
      digest = argumentsDigest(args === undefined ? null : args);
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
      state.argumentError = { field: 'arguments' };
      return finish(state, AgentGuardDecision.deny(R.ARGUMENTS_INVALID), timings);
    }
    state.digest = digest;
    state.keys = agentGuardCallKeys({ toolName: config.mapping.toolName, requestId, argumentsDigest: digest });

    try {
      state.call = await readAgentToolCall(config.mapping, args, callContext);
    } catch (error) {
      if (!(error instanceof AgentGuardArgumentError)) throw error;
      state.argumentError = { field: error.field };
      return finish(state, AgentGuardDecision.deny(R.ARGUMENTS_INVALID), timings);
    }

    const proof = checkProof(await config.extractProof(callContext));
    state.transport = proof.transport;

    const verifyStart = now();
    try {
      state.verification = await config.agents.verify(verifyRequest(config, state.call, proof, state.keys, digest));
    } catch (error) {
      timings.verifyMs = elapsed(verifyStart);
      if (error instanceof ConfigurationError) {
        // Setup is checked when the gate is created and the mapped values when
        // they are read, so what is left here is the agent's own proof (for
        // example an oversized signature header): refuse the call.
        state.verifyError = { statusCode: 0, code: null };
        return finish(state, AgentGuardDecision.deny(R.VERIFY_REJECTED), timings);
      }
      // Anything that is not an SDK error (for example a network failure of
      // the token request, a plain `TypeError`) means the verification could
      // not be reached: unavailable, like a transient API error.
      state.verifyError = errorSummary(error);
      if (error instanceof ApiError && !isTransientApiError(error)) return finish(state, AgentGuardDecision.deny(R.VERIFY_REJECTED), timings);
      if (config.failOpenFor.has(state.call.kind)) {
        state.failedOpen = true;
        return finish(state, AgentGuardDecision.allow(), timings);
      }
      return finish(state, AgentGuardDecision.deny(R.VERIFY_UNAVAILABLE), timings);
    }
    timings.verifyMs = elapsed(verifyStart);
    state.reservation = reservationOf(state.verification);

    const ctx = Object.freeze({
      verification: state.verification,
      call: state.call,
      reservation: state.reservation,
      transport: proof.transport,
      proofPresented: proof.httpSignature !== null,
      recommendation: state.verification?.recommendation ? Object.freeze({ ...state.verification.recommendation }) : null,
    });
    const policyStart = now();
    let decision;
    try {
      decision = normaliseDecision(await config.policy.run(ctx),
        'policy must return AgentGuardDecision.allow(), .deny(reasonCodes) or .requireConfirmation(reasonCodes).');
    } catch (error) {
      // A policy that fails decides nothing: give the hold back, pass the error on.
      await release(state, 'denied');
      throw error;
    }
    timings.policyMs = elapsed(policyStart);

    if (decision.outcome === OUTCOMES.REQUIRE_CONFIRMATION) decision = await confirm(state, ctx, decision, timings);
    return finish(state, decision, timings);
  }

  return Object.freeze({ begin, mapping: config.mapping, policy: config.policy.name });
}

module.exports = {
  createAgentGate,
  agentGuardCallKeys,
  AgentGuardAuditEvent,
  AGENT_GUARD_FAIL_OPEN_KINDS: FAIL_OPEN_KINDS,
};
