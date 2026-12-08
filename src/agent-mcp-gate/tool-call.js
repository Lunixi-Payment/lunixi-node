'use strict';

const crypto = require('node:crypto');
const {
  ConfigurationError, createAgentGate, OUTCOMES, streamableHttpProofExtractor,
} = require('./sdk');
const {
  RpcErrorCode, GATE_META_KEY, isObject, decodeHeaderValue, errorResponse, refusalResponse,
} = require('./json-rpc');
const { readSources, headerValue } = require('./gate-config');

/** Reason codes the gate adds to those of the agent guard. */
const AgentMcpGateReasonCode = Object.freeze({
  TOOL_NOT_MAPPED: 'tool_not_mapped',
  REQUEST_ID_MISSING: 'request_id_missing',
  REQUEST_ID_INVALID: 'request_id_invalid',
  DUPLICATE_CALL: 'duplicate_call',
  TASK_NOT_SUPPORTED: 'task_augmentation_not_supported',
  OUTCOME_UNKNOWN: 'outcome_unknown',
  GATE_ERROR: 'gate_error',
});

const G = AgentMcpGateReasonCode;
const MAX_REQUEST_ID = 512;

function now() {
  return Number(process.hrtime.bigint() / 1000n) / 1000;
}

function since(start) {
  return Math.round((now() - start) * 1000) / 1000;
}

/** What the upstream's final answer means for the hold. */
function classify(message) {
  if (Object.prototype.hasOwnProperty.call(message, 'error')) return 'rpc_error';
  const result = message.result;
  if (!isObject(result)) return 'malformed';
  if (result.isError === true) return 'tool_error';
  if (result.resultType === 'input_required') return 'input_required';
  if (result.resultType !== undefined && result.resultType !== 'complete') return 'malformed';
  if (result.task !== undefined) return 'malformed';
  return 'result';
}

/**
 * Handles one `tools/call` request: mapping → `createAgentGate().begin()` →
 * refuse, or forward the original call → commit on a successful result,
 * release on a tool or JSON-RPC error, and leave the hold in place (to
 * expire) when the outcome is unknown.
 */
function createToolCallHandler({ settings, identity, exchange, log }) {
  /**
   * The request id of the agent guard keys. A configured source (header,
   * argument, _meta) makes retries idempotent. Without one: the session id
   * and the JSON-RPC id when there is a session (unique per session), else a
   * fresh value per call, so a retried call is a new call with a new hold.
   */
  async function requestIdOf(args, callContext) {
    if (settings.requestId) {
      const value = await readSources([settings.requestId], args, callContext);
      if (value === undefined) return { error: G.REQUEST_ID_MISSING };
      const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
      if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_REQUEST_ID) return { error: G.REQUEST_ID_INVALID };
      return { value: `request:${text}` };
    }
    if (callContext.sessionId) {
      const digest = crypto.createHash('sha256').update(JSON.stringify([callContext.sessionId, callContext.rpcId])).digest('hex');
      return { value: `session:${digest}` };
    }
    return { value: `call:${crypto.randomUUID()}` };
  }

  function baseLine(tool, toolName) {
    return {
      tool: toolName,
      action: tool ? tool.mapping.action : null,
      kind: tool ? tool.mapping.kind : null,
      policy: settings.policy.name,
    };
  }

  function refuse(ctx, line, outcome, reasonCodes, start) {
    ctx.reply.message(refusalResponse(ctx.parsed.message.id, outcome, reasonCodes, ctx.version));
    log('tool_call', {
      ...line, outcome, reasonCodes, forwarded: false, settlement: 'none', timings: { totalMs: since(start) },
    });
  }

  return async function handleToolCall(ctx) {
    const start = now();
    const { message } = ctx.parsed;
    const id = message.id;
    const params = isObject(message.params) ? message.params : null;
    const toolName = params && typeof params.name === 'string' ? params.name : null;

    if (!params || toolName === null || (params.arguments !== undefined && !isObject(params.arguments))) {
      ctx.reply.message(errorResponse(id, RpcErrorCode.INVALID_PARAMS, 'Invalid tools/call params: name (string) and arguments (object) are expected.'));
      log('tool_call', { tool: null, outcome: 'deny', reasonCodes: ['invalid_params'], forwarded: false, timings: { totalMs: since(start) } });
      return;
    }
    const nameHeader = headerValue(ctx.req.headers, 'mcp-name');
    if (typeof nameHeader === 'string' && decodeHeaderValue(nameHeader) !== toolName) {
      ctx.reply.json(400, errorResponse(id, RpcErrorCode.HEADER_MISMATCH, 'Header mismatch: Mcp-Name does not match the tool name in the body.'));
      log('tool_call', { tool: toolName, outcome: 'deny', reasonCodes: ['header_mismatch'], forwarded: false, timings: { totalMs: since(start) } });
      return;
    }

    const tool = settings.tools.get(toolName) ?? null;
    const line = baseLine(tool, toolName);
    if (!tool) {
      ctx.reply.message(errorResponse(id, RpcErrorCode.INVALID_PARAMS, 'Unknown tool: not available through this gate.', { reasonCodes: [G.TOOL_NOT_MAPPED] }));
      log('tool_call', {
        ...line, outcome: 'deny', reasonCodes: [G.TOOL_NOT_MAPPED], forwarded: false, settlement: 'none', timings: { totalMs: since(start) },
      });
      return;
    }
    if (params.task !== undefined) {
      ctx.reply.message(errorResponse(id, RpcErrorCode.INVALID_PARAMS, 'Task-augmented tool calls are not available through this gate.', { reasonCodes: [G.TASK_NOT_SUPPORTED] }));
      log('tool_call', {
        ...line, outcome: 'deny', reasonCodes: [G.TASK_NOT_SUPPORTED], forwarded: false, settlement: 'none', timings: { totalMs: since(start) },
      });
      return;
    }

    const args = params.arguments;
    const callContext = Object.freeze({
      request: Object.freeze({ method: ctx.req.method, url: ctx.req.originalUrl || ctx.req.url, headers: ctx.req.headers }),
      authority: ctx.authority,
      headers: ctx.req.headers,
      meta: isObject(params._meta) ? params._meta : {},
      sessionId: ctx.sessionId,
      rpcId: id,
    });
    const requestId = await requestIdOf(args, callContext);
    if (requestId.error) {
      refuse(ctx, line, OUTCOMES.DENY, [requestId.error], start);
      return;
    }

    const events = [];
    let handle;
    try {
      const gate = createAgentGate({
        identity,
        mapping: tool.mapping,
        policy: settings.policy.value,
        requestId: () => requestId.value,
        // The raw body the agent sent: its digest (`bodyDigest`) is sent next to
        // the request's Content-Digest header so that a signature covering the
        // body can be checked. The body itself never leaves the gate.
        extractProof: (context) => streamableHttpProofExtractor({ authority: context.authority, rawBody: () => ctx.body })(context),
        surface: 'mcp',
        failOpenFor: [...settings.failOpenFor],
        // The agent session token travels in its own request header: it is sent
        // with the verification only, never logged and never forwarded upstream.
        ...(settings.session ? {
          session: { token: (context) => headerValue(context.headers, settings.session.header), required: settings.session.required },
        } : {}),
        ...(settings.reserveTtlSeconds === undefined ? {} : { reserveTtlSeconds: settings.reserveTtlSeconds }),
        // The body digest is always sent, so a signature that covers the body can be bound to it.
        ...(settings.requireBodyBound === undefined ? {} : { requireBodyBound: settings.requireBodyBound }),
        onAudit: (event) => { events.push(event); },
      });
      handle = await gate.begin(args, callContext);
    } catch (error) {
      // A policy that throws, or a setup mistake: nothing is forwarded (the core released any hold).
      ctx.reply.message(errorResponse(id, RpcErrorCode.INTERNAL_ERROR, 'The agent gate could not check this call.', { reasonCodes: [G.GATE_ERROR] }));
      log('tool_call', {
        ...line, outcome: 'deny', reasonCodes: [G.GATE_ERROR], forwarded: false, settlement: 'none',
        error: error instanceof ConfigurationError ? 'configuration' : 'policy_or_hook', timings: { totalMs: since(start) },
      });
      return;
    }

    const decision = events.find((event) => event.event === 'decision');
    const ids = {
      callKey: handle.keys ? handle.keys.call : null,
      verificationId: handle.verification?.verificationId ?? null,
      reservationId: handle.reservation.reservationId,
    };
    const decided = {
      ...line,
      ...ids,
      outcome: handle.outcome,
      reasonCodes: [...handle.reasonCodes],
      ...(handle.observed ? { observed: handle.observed } : {}),
      ...(handle.failedOpen ? { failedOpen: true } : {}),
      ...(handle.verifyError ? { verifyError: handle.verifyError } : {}),
      ...(handle.argumentError ? { argumentField: handle.argumentError.field } : {}),
      // Session evidence only (presented, status, binding): never the token.
      ...(handle.session ? { session: handle.session } : {}),
      // Whether the forwarded arguments are the signed ones: never the body or the arguments.
      argumentsBodyCheck: handle.argumentsBodyCheck,
    };
    const { totalMs: gateMs, ...coreTimings } = decision && decision.timings ? decision.timings : {};
    const gateTimings = { ...coreTimings, ...(gateMs === undefined ? {} : { gateMs }) };

    if (handle.outcome !== OUTCOMES.ALLOW) {
      ctx.reply.message(refusalResponse(id, handle.outcome, handle.reasonCodes, ctx.version));
      const release = events.find((event) => event.event === 'released' || event.event === 'release_failed');
      log('tool_call', {
        ...decided, forwarded: false, settlement: release ? release.event : 'none', timings: { ...gateTimings, totalMs: since(start) },
      });
      return;
    }

    const reservation = handle.reservation;
    if (reservation.held && (handle.verification?.replayed === true || handle.verification?.mandateReservation?.replayed === true || reservation.status === 'committed')) {
      // The same call (same request id and arguments) came again. Its hold
      // belongs to the first attempt, which the gate already forwarded or
      // is still forwarding; forwarding again could run the tool twice.
      ctx.reply.message(refusalResponse(id, OUTCOMES.DENY, [G.DUPLICATE_CALL], ctx.version));
      log('tool_call', {
        ...decided, outcome: 'deny', reasonCodes: [G.DUPLICATE_CALL], forwarded: false, settlement: 'none', timings: { ...gateTimings, totalMs: since(start) },
      });
      return;
    }

    const upstreamStart = now();
    const answer = await exchange(ctx, {
      timeoutMs: settings.timeouts.toolCallMs,
      keepOnClientClose: true,
      onSseStart: (headers) => ctx.reply.sseStart(headers),
      onSseEvent: (raw) => ctx.reply.sseEvent(raw),
    });
    const upstreamMs = since(upstreamStart);

    let upstreamResult;
    if (answer.type === 'final') upstreamResult = classify(answer.message);
    else if (answer.type === 'http_status') upstreamResult = answer.status >= 500 ? 'http_5xx' : 'http_4xx';
    else upstreamResult = answer.reason;

    const settleStart = now();
    let settlement;
    if (upstreamResult === 'result') {
      settlement = await handle.commit();
    } else if (['rpc_error', 'tool_error', 'http_4xx'].includes(upstreamResult)) {
      settlement = await handle.release('tool_failed');
    } else if (upstreamResult === 'input_required') {
      // The tool waits for input the agent sends in a new call (a new hold).
      settlement = await handle.release('abandoned');
    } else {
      settlement = null;
    }
    const timings = {
      ...gateTimings, upstreamMs, ...(settlement ? { settleMs: since(settleStart) } : {}), totalMs: since(start),
    };

    if (settlement === null) {
      // Forwarded, but the outcome is unknown (timeout, broken connection,
      // a 5xx, an answer the gate cannot read). The tool may have run: the
      // hold is neither committed nor released and expires on its own; the
      // call is not retried.
      ctx.reply.message(errorResponse(id, RpcErrorCode.INTERNAL_ERROR,
        'The outcome of this tool call is unknown: it may have taken effect. Check before calling it again.',
        { reasonCodes: [G.OUTCOME_UNKNOWN] }));
      log('tool_call_outcome_unknown', {
        ...decided, forwarded: true, upstream: upstreamResult, settlement: 'left_to_expire', timings,
      });
      return;
    }

    if (answer.type === 'http_status') {
      ctx.reply.relay(answer.status, answer.headers, answer.body);
    } else {
      ctx.reply.message(answer.text, { raw: answer.raw, headers: answer.headers });
    }
    log('tool_call', {
      ...decided,
      forwarded: true,
      upstream: upstreamResult,
      settlement: settlement.status,
      ...(settlement.attempts !== undefined ? { attempts: settlement.attempts } : {}),
      ...(settlement.error ? { settleError: settlement.error } : {}),
      timings,
    });
  };
}

module.exports = { createToolCallHandler, AgentMcpGateReasonCode, GATE_META_KEY };
