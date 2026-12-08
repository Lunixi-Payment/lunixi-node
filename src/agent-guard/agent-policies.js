'use strict';

const { AgentGuardDecision } = require('./agent-decision');

/**
 * Ready policies of the agent guard: `strict`, `balanced` and `observe`.
 *
 * A policy is a plain function `(ctx) => decision`. `ctx` is what the guard
 * learned about one tool call:
 *
 *   ctx.verification    the `identity.agents.verify` answer (evidence)
 *   ctx.call            the mapped call: toolName, action, kind, amount,
 *                       currency, references, mandateId, subjectRef
 *   ctx.reservation     the hold made for this call: { requested, held,
 *                       reservationId, expiresAt, skippedReason, outcome,
 *                       status }
 *   ctx.transport       'http' | 'stdio'
 *   ctx.proofPresented  true when the call carried an HTTP message signature
 *   ctx.recommendation  the server's recommendation for this agent call
 *                       (`{ decision, reasonCodes, policy, policyVersion,
 *                       wouldDecide?, wouldDecideReasonCodes? }`), present only
 *                       when you chose an agent policy in the panel; null
 *                       otherwise. Read only: the ready policies below do not
 *                       use it, they decide by their own tables
 *
 * and the decision is `AgentGuardDecision.allow()`, `.deny(reasonCodes)` or
 * `.requireConfirmation(reasonCodes)`. To tighten a ready policy, wrap it:
 *
 *   const mine = (ctx) => {
 *     const base = strictAgentPolicy(ctx);
 *     if (base.outcome === 'allow' && BigInt(ctx.call.amount ?? '0') > 500000n) {
 *       return AgentGuardDecision.requireConfirmation('large_amount');
 *     }
 *     return base;
 *   };
 *
 * The evidence never decides by itself; these functions are rules you choose.
 */

/**
 * Reason codes the ready policies and the gate return (besides the mandate
 * reason codes of the evidence). `confirmation_invalid` and
 * `confirmation_unsettled` come from the gate: the server did not accept the
 * user's confirmation, or the confirm step could not be completed.
 */
const AgentGuardReasonCode = Object.freeze({
  AGENT_PROOF_MISSING: 'agent_proof_missing',
  AGENT_VERIFICATION_FAILED: 'agent_verification_failed',
  AGENT_NOT_VERIFIED: 'agent_not_verified',
  MANDATE_MISSING: 'mandate_missing',
  MANDATE_NOT_FOUND: 'mandate_not_found',
  RESERVATION_NOT_HELD: 'reservation_not_held',
  CONFIRMATION_REQUIRED: 'confirmation_required',
  CONFIRMATION_INVALID: 'confirmation_invalid',
  CONFIRMATION_UNSETTLED: 'confirmation_unsettled',
  ARGUMENTS_INVALID: 'arguments_invalid',
  VERIFY_UNAVAILABLE: 'verify_unavailable',
  VERIFY_REJECTED: 'verify_rejected',
});

const R = AgentGuardReasonCode;

/** From the most to the least cautious. */
const KIND_ORDER = ['money_movement', 'commitment', 'setting_change', 'data_read'];

function agentReason(verification) {
  switch (verification?.agent?.classification) {
    case 'verified_agent':
      return null;
    case 'none':
      return R.AGENT_PROOF_MISSING;
    case 'verification_failed':
      return R.AGENT_VERIFICATION_FAILED;
    default:
      return R.AGENT_NOT_VERIFIED;
  }
}

/** Why the mandate does not cover this call (null when it does and the hold is in place). */
function mandateReasons(ctx) {
  const mandate = ctx.verification?.agent?.mandate;
  if (!ctx.call?.mandateId || !mandate) return [R.MANDATE_MISSING];
  if (mandate.status === 'none') return mandate.reason === 'not_found' ? [R.MANDATE_NOT_FOUND] : [R.MANDATE_MISSING];
  if (mandate.status !== 'valid') return [`mandate_${mandate.status}`, mandate.reason];
  const reservation = ctx.reservation;
  if (!reservation || !reservation.held) {
    const detail = reservation?.skippedReason
      ?? (reservation?.outcome && reservation.outcome !== 'allowed' ? reservation.outcome : null)
      ?? reservation?.status;
    return [R.RESERVATION_NOT_HELD, detail];
  }
  return null;
}

/** The checks strict applies to every call (and balanced to most). */
function strictDecision(ctx) {
  const agent = agentReason(ctx.verification);
  if (agent) return AgentGuardDecision.deny(agent);
  const mandate = mandateReasons(ctx);
  if (mandate) return AgentGuardDecision.deny(mandate);
  if (ctx.verification.agent.mandate.confirmationRequired === true) return AgentGuardDecision.requireConfirmation(R.CONFIRMATION_REQUIRED);
  return AgentGuardDecision.allow();
}

/**
 * strict — for every kind of tool:
 *   agent not verified (no proof, failed, unverified claim)  → deny
 *   no mandate, mandate not found                             → deny
 *   mandate not valid (limit, scope, velocity, expired …)     → deny (`mandate_<status>`, the reason code)
 *   the hold was not made (agent not verified, no customer
 *   reference, signature without replay protection …)         → deny (`reservation_not_held`, why)
 *   the mandate asks for the user's confirmation              → require_confirmation
 *   otherwise                                                 → allow
 */
function strictAgentPolicy(ctx) {
  return strictDecision(ctx);
}

/**
 * The kind used by `balanced`: the one you stated, unless the verification
 * reports a catalog action of a more cautious nature (a catalog code's nature
 * is fixed by the catalog; a `custom:` code keeps yours).
 */
function effectiveKind(ctx) {
  const stated = ctx.call?.kind;
  const action = ctx.verification?.action;
  if (!action || action.custom !== false || !KIND_ORDER.includes(action.nature)) return stated;
  return KIND_ORDER.indexOf(action.nature) < KIND_ORDER.indexOf(stated) ? action.nature : stated;
}

/**
 * balanced:
 *   money_movement, commitment, setting_change  → as strict
 *   data_read  → agent verified, no mandate named → allow
 *                agent verified, mandate named    → as strict (its scope and count still apply)
 *                proof failed verification         → deny (`agent_verification_failed`)
 *                no proof at all                   → deny (`agent_proof_missing`)
 *                proof not verified otherwise      → deny (`agent_not_verified`)
 */
function balancedAgentPolicy(ctx) {
  if (effectiveKind(ctx) !== 'data_read') return strictDecision(ctx);
  const agent = agentReason(ctx.verification);
  if (agent) return AgentGuardDecision.deny(agent);
  if (!ctx.call?.mandateId) return AgentGuardDecision.allow();
  return strictDecision(ctx);
}

/**
 * observe: always allow, and report what strict would have decided
 * (`observed` in the decision and in the audit event). For measuring before
 * you enforce; your tool runs for every call while you observe.
 */
function observeAgentPolicy(ctx) {
  const would = strictDecision(ctx);
  return Object.freeze({
    ...AgentGuardDecision.allow(),
    observed: Object.freeze({ outcome: would.outcome, reasonCodes: would.reasonCodes }),
  });
}

/** The ready policies by name: `policy: 'strict'` is the same as `policy: strictAgentPolicy`. */
const agentGuardPolicies = Object.freeze({
  strict: strictAgentPolicy,
  balanced: balancedAgentPolicy,
  observe: observeAgentPolicy,
});

module.exports = {
  AgentGuardReasonCode,
  strictAgentPolicy,
  balancedAgentPolicy,
  observeAgentPolicy,
  agentGuardPolicies,
};
