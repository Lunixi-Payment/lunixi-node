'use strict';

const { ConfigurationError } = require('../errors');
const { OUTCOMES } = require('./agent-decision');
const { AgentGuardRejectedError } = require('./agent-guard');
const { createAgentGate } = require('./agent-gate');

/**
 * The third argument of the handler, from the handle of an allowed call.
 * `reservationId` only for a hold that is open (the one `commit()` settles).
 */
function guardContextOf(handle) {
  return Object.freeze({
    idempotencyKey: handle.keys.call,
    verification: handle.verification,
    call: handle.call,
    reasonCodes: handle.reasonCodes,
    confirmed: handle.confirmed,
    reservationId: handle.reservation.held ? handle.reservation.reservationId : null,
    verificationId: handle.verification?.verificationId ?? null,
    mandateId: handle.call?.mandateId ?? null,
    session: handle.session ?? null,
  });
}

/**
 * Agent guard, version 2: puts `createAgentGate` in front of a tool handler.
 *
 *   const tool = guardAgentTool(handler, {
 *     identity: client,
 *     mapping: extendAgentToolMapping(walletTransferToolMapping, {
 *       subjectRef: (args, callContext) => callContext.customerId,
 *       mandateId: (args, callContext) => callContext.mandateId,
 *     }),
 *     policy: 'strict',
 *     requestId: (callContext, args) => `${callContext.customerId}:${args.transferReference}`,
 *   });
 *
 * For each call: verify the agent and hold the mandate → your policy → (the
 * confirmation hook) → the handler → commit the hold. A refused call has its
 * hold released and throws `AgentGuardRejectedError` (or returns what
 * `onReject` returns); a handler that throws has its hold released and the
 * error is rethrown unchanged. After the handler succeeded, its result is
 * returned even when the commit fails: the tool's effect happened, so the
 * guard never runs it again and reports `commit_failed` to `onAudit`.
 *
 * A call that needs the user's confirmation runs the handler only after the
 * server accepted the confirmation `onConfirmationRequired` returned
 * (`agents.confirmReservation`, `guard.confirmed: true`); the hold is then
 * committed after the handler succeeded, or released when it throws.
 *
 * With `session: { token, required? }` the agent session token is sent in
 * the same verify call and a call whose session is missing (when required),
 * not active or opened by another agent is refused before anything is held
 * (see `createAgentGate`).
 *
 * With `requireBodyBound: true` (or `'auto'`: strict preset, money movement
 * or commitment) a call whose agent signature does not cover the body the
 * agent sent is refused (`body_not_bound`). When the proof extractor returns
 * the raw body (`streamableHttpProofExtractor({ rawBody })`) and the server
 * says the body is bound, the arguments the handler would receive must be the
 * ones in that signed body, or the call is refused (`arguments_body_mismatch`).
 * With `confirmationChallenge` the guard fetches the confirmation challenge
 * and gives the hook its `statement`, which your page shows verbatim before
 * the passkey prompt (see `createAgentGate`).
 *
 * A verify answer that says the emergency stop is on, the publisher is
 * inactive or an ancestor mandate is not active refuses the call before any
 * policy (reason `agent_operations_suspended`, `issuer_inactive`,
 * `parent_not_active`). With `include: ['trust', 'agentHistory']` your policy
 * reads `ctx.trust` / `ctx.agentHistory` (see `createAgentGate`).
 *
 * The handler is called as `handler(args, callContext, guard)` with
 * `guard = { idempotencyKey, verification, call, reasonCodes, confirmed,
 * reservationId, verificationId, mandateId, session }`.
 * Reuse `idempotencyKey` for what the tool starts (a payment, a transfer):
 * a retried call then starts nothing twice. Keep `reservationId` (the hold
 * this call commits; null when nothing is held) next to your own record of
 * what the tool did: `identity.agents.getReservationReceipt(reservationId)`
 * returns the signed receipt once the hold is committed. `verificationId` is
 * the verify answer's id (null when the call failed open), `mandateId` the
 * mandate the mapping named (or null), `session` the session state of the
 * call (`{ presented, status, binding }`, never the token; null without the
 * `session` option). A handler that takes two arguments is not affected.
 */
function guardAgentTool(handler, options) {
  if (typeof handler !== 'function') throw new ConfigurationError('guardAgentTool: the handler must be a function.');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigurationError('guardAgentTool: options are required.');
  }
  const { onReject, ...gateOptions } = options;
  if (onReject !== undefined && typeof onReject !== 'function') throw new ConfigurationError('guardAgentTool: onReject must be a function.');
  const gate = createAgentGate(gateOptions);

  return async function agentGuardedTool(args, callContext) {
    const handle = await gate.begin(args, callContext);
    if (handle.outcome !== OUTCOMES.ALLOW) {
      const error = new AgentGuardRejectedError(handle.outcome, handle.reason, Object.freeze({
        verification: handle.verification,
        toolName: gate.mapping.toolName,
        action: gate.mapping.action,
        kind: gate.mapping.kind,
        argumentField: handle.argumentError ? handle.argumentError.field : null,
      }), { reasonCodes: handle.reasonCodes });
      if (onReject) return onReject(error, args, callContext);
      throw error;
    }

    let result;
    try {
      result = await handler(args, callContext, guardContextOf(handle));
    } catch (error) {
      await handle.release('tool_failed');
      throw error;
    }
    await handle.commit();
    return result;
  };
}

module.exports = { guardAgentTool };
