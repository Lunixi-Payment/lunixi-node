'use strict';

const { ConfigurationError } = require('../errors');
const { OUTCOMES } = require('./agent-decision');
const { AgentGuardRejectedError } = require('./agent-guard');
const { createAgentGate } = require('./agent-gate');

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
 * The handler is called as `handler(args, callContext, guard)` with
 * `guard = { idempotencyKey, verification, call, reasonCodes, confirmed }`.
 * Reuse `idempotencyKey` for what the tool starts (a payment, a transfer):
 * a retried call then starts nothing twice.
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
      result = await handler(args, callContext, Object.freeze({
        idempotencyKey: handle.keys.call,
        verification: handle.verification,
        call: handle.call,
        reasonCodes: handle.reasonCodes,
        confirmed: handle.confirmed,
      }));
    } catch (error) {
      await handle.release('tool_failed');
      throw error;
    }
    await handle.commit();
    return result;
  };
}

module.exports = { guardAgentTool };
