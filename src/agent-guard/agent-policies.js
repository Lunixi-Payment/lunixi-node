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
 *   ctx.session         only with the gate's `session` option: the agent
 *                       session evidence of this call (`{ status, binding }`)
 *                       when a token was sent, null otherwise. A call reaches
 *                       the policy only with an active, matched session
 *   ctx.recommendation  the server's recommendation for this agent call
 *                       (`{ decision, reasonCodes, policy, policyVersion,
 *                       wouldDecide?, wouldDecideReasonCodes? }`), present only
 *                       when you chose an agent policy in the panel; null
 *                       otherwise. Read only: the ready policies below do not
 *                       use it, they decide by their own tables (which follow
 *                       the server's tables of the same name)
 *   ctx.argumentsBodyCheck  'matched' | 'mismatch' | 'not_available': whether
 *                       the arguments your tool receives are the ones in the
 *                       body the agent signed (see `createAgentGate`); a call
 *                       reaches the policy only with 'matched' or
 *                       'not_available'
 *   ctx.trust           only with the gate's `include: ['trust']` option: the
 *                       trust layers of the verify answer (`{ publisher,
 *                       session, bodyBound, userConfirmed, history }`), or
 *                       null. Each layer is a separate fact; verified is not
 *                       the same as trusted
 *   ctx.agentHistory    only with `include: ['agentHistory']`: facts about
 *                       the agent publisher at your account (`{ issuerId,
 *                       firstSeenAt, lastSeenAt, last24h, last30d,
 *                       windowCapped }`), or null. Facts, not a score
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
 * `session_missing`, `session_not_active` and `session_binding_mismatch` come
 * from the gate's `session` option, before any policy runs. `body_not_bound`
 * comes from the strict policy (a money movement or commitment by a verified
 * agent whose signature does not cover the request body) and from the gate's
 * `requireBodyBound` option; `arguments_body_mismatch` from the gate when the
 * arguments your tool would receive are not the ones in the body the agent
 * signed; `confirmation_challenge_mismatch` from the gate's
 * `confirmationChallenge` option when the challenge is not derived from this
 * call's context. `agent_operations_suspended` (your emergency stop is on),
 * `issuer_inactive` (the publisher of the mandate or of one of its ancestors
 * is inactive at your account) and `parent_not_active` (an ancestor of a
 * delegated mandate is no longer active) are the server's own reasons: the
 * gate refuses such a call before any policy runs, and the ready policies
 * deny it too.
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
  SESSION_MISSING: 'session_missing',
  SESSION_NOT_ACTIVE: 'session_not_active',
  SESSION_BINDING_MISMATCH: 'session_binding_mismatch',
  BODY_NOT_BOUND: 'body_not_bound',
  ARGUMENTS_BODY_MISMATCH: 'arguments_body_mismatch',
  CONFIRMATION_CHALLENGE_MISMATCH: 'confirmation_challenge_mismatch',
  AGENT_OPERATIONS_SUSPENDED: 'agent_operations_suspended',
  ISSUER_INACTIVE: 'issuer_inactive',
  PARENT_NOT_ACTIVE: 'parent_not_active',
});

const R = AgentGuardReasonCode;

/** The server's control reasons, most general first: the emergency stop, an inactive publisher, an inactive ancestor. */
const CONTROL_REASONS = Object.freeze([R.AGENT_OPERATIONS_SUSPENDED, R.ISSUER_INACTIVE, R.PARENT_NOT_ACTIVE]);

/**
 * The server control that refuses this agent call, or null: one of
 * `agent_operations_suspended`, `issuer_inactive`, `parent_not_active`, read
 * from the hold and debit summaries (`skippedReason`, `outcome`), the
 * mandate evidence (`agent.mandate.reason`) and the recommendation's reason
 * codes. The most general reason wins when several are present.
 */
function agentControlReason(verification) {
  if (!verification || typeof verification !== 'object') return null;
  const seen = new Set();
  for (const summary of [verification.mandateReservation, verification.mandateConsumption]) {
    if (summary && typeof summary === 'object') {
      seen.add(summary.skippedReason);
      seen.add(summary.outcome);
    }
  }
  seen.add(verification.agent?.mandate?.reason);
  const codes = verification.recommendation?.reasonCodes;
  if (Array.isArray(codes)) codes.forEach((code) => seen.add(code));
  return CONTROL_REASONS.find((reason) => seen.has(reason)) ?? null;
}

/** From the most to the least cautious. */
const KIND_ORDER = ['money_movement', 'commitment', 'setting_change', 'data_read'];

/** The kinds the body rule of strict covers (the server's strict table: money movement and commitment). */
const BODY_BOUND_KINDS = Object.freeze(['money_movement', 'commitment']);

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

/**
 * The body rule of strict (the server's strict table): a verified agent whose
 * signature does not cover the request body (`bodyBound: false`) may not move
 * money or make a commitment. A missing `bodyBound` (an older gateway) adds
 * nothing, as on the server.
 */
function bodyReasons(ctx) {
  if (ctx.verification?.bodyBound !== false) return [];
  return BODY_BOUND_KINDS.includes(effectiveKind(ctx)) ? [R.BODY_NOT_BOUND] : [];
}

/**
 * The checks strict applies to every call (and balanced to most). `bodyRule`
 * is false for balanced, which does not apply the body rule (as on the
 * server); the body reason comes before the mandate reasons.
 */
function strictDecision(ctx, bodyRule = true) {
  const control = agentControlReason(ctx.verification);
  if (control) return AgentGuardDecision.deny(control);
  const agent = agentReason(ctx.verification);
  if (agent) return AgentGuardDecision.deny(agent);
  const body = bodyRule ? bodyReasons(ctx) : [];
  const mandate = mandateReasons(ctx);
  if (body.length > 0 || mandate) return AgentGuardDecision.deny([...body, ...(mandate || [])]);
  if (ctx.verification.agent.mandate.confirmationRequired === true) return AgentGuardDecision.requireConfirmation(R.CONFIRMATION_REQUIRED);
  return AgentGuardDecision.allow();
}

/**
 * strict — for every kind of tool:
 *   the server says the emergency stop is on, the publisher
 *   is inactive or an ancestor mandate is not active          → deny (that reason)
 *   agent not verified (no proof, failed, unverified claim)  → deny
 *   no mandate, mandate not found                             → deny
 *   mandate not valid (limit, scope, velocity, expired …)     → deny (`mandate_<status>`, the reason code)
 *   the hold was not made (agent not verified, no customer
 *   reference, signature without replay protection …)         → deny (`reservation_not_held`, why)
 *   money movement or commitment by a verified agent whose
 *   signature does not cover the request body (`bodyBound:
 *   false`)                                                   → deny (`body_not_bound`, then any mandate reasons)
 *   the mandate asks for the user's confirmation              → require_confirmation
 *   otherwise                                                 → allow
 */
function strictAgentPolicy(ctx) {
  return strictDecision(ctx, true);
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
 * balanced (no body rule: `bodyBound: false` alone does not refuse; a mandate
 * that asks for a bound body still refuses through its own reason):
 *   emergency stop, inactive publisher or ancestor  → deny (that reason), every kind
 *   money_movement, commitment, setting_change  → as strict, without the body rule
 *   data_read  → agent verified, no mandate named → allow
 *                agent verified, mandate named    → as strict (its scope and count still apply)
 *                proof failed verification         → deny (`agent_verification_failed`)
 *                no proof at all                   → deny (`agent_proof_missing`)
 *                proof not verified otherwise      → deny (`agent_not_verified`)
 */
function balancedAgentPolicy(ctx) {
  const control = agentControlReason(ctx.verification);
  if (control) return AgentGuardDecision.deny(control);
  if (effectiveKind(ctx) !== 'data_read') return strictDecision(ctx, false);
  const agent = agentReason(ctx.verification);
  if (agent) return AgentGuardDecision.deny(agent);
  if (!ctx.call?.mandateId) return AgentGuardDecision.allow();
  return strictDecision(ctx, false);
}

/**
 * observe: allow, and report what strict would have decided (`observed` in
 * the decision and in the audit event), body rule included. For measuring
 * before you enforce; your tool runs for every call while you observe. The
 * one exception follows the server's table: when the server says the
 * emergency stop is on, the publisher is inactive or an ancestor mandate is
 * not active, observe denies with that reason too.
 */
function observeAgentPolicy(ctx) {
  const control = agentControlReason(ctx.verification);
  if (control) return AgentGuardDecision.deny(control);
  const would = strictDecision(ctx, true);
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
  agentControlReason,
  BODY_BOUND_KINDS,
  effectiveKind,
  strictAgentPolicy,
  balancedAgentPolicy,
  observeAgentPolicy,
  agentGuardPolicies,
};
