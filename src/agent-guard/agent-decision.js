'use strict';

const { ConfigurationError, ApiError } = require('../errors');

/**
 * Decisions of an agent guard policy, and the small checks both guard
 * versions share. A decision is `{ outcome, reason, reasonCodes }`:
 * `outcome` is `allow`, `deny` or `require_confirmation`; `reasonCodes` lists
 * why (empty for allow), `reason` is the first of them (or null).
 */

const OUTCOMES = Object.freeze({ ALLOW: 'allow', DENY: 'deny', REQUIRE_CONFIRMATION: 'require_confirmation' });
const AGENT_GUARD_OUTCOMES = Object.freeze(Object.values(OUTCOMES));
const MAX_REASON = 256;
const MAX_REASONS = 16;
const VERIFY_IN_PROGRESS = 'identity.agent_verify.in_progress';

function reasonList(reasons) {
  if (reasons === undefined || reasons === null) return [];
  const list = Array.isArray(reasons) ? reasons : [reasons];
  if (list.length > MAX_REASONS) throw new ConfigurationError(`A decision carries at most ${MAX_REASONS} reasons.`);
  const out = [];
  for (const reason of list) {
    if (reason === undefined || reason === null || reason === '') continue;
    if (typeof reason !== 'string' || reason.length > MAX_REASON) {
      throw new ConfigurationError(`A decision reason must be a string of at most ${MAX_REASON} characters.`);
    }
    if (!out.includes(reason)) out.push(reason);
  }
  return out;
}

function decision(outcome, reasons) {
  const reasonCodes = Object.freeze(reasonList(reasons));
  return Object.freeze({ outcome, reason: reasonCodes[0] ?? null, reasonCodes });
}

/** Decisions a policy returns. `deny` and `requireConfirmation` take a reason code or a list of them. */
const AgentGuardDecision = Object.freeze({
  allow: () => decision(OUTCOMES.ALLOW, []),
  deny: (reasons) => decision(OUTCOMES.DENY, reasons),
  requireConfirmation: (reasons) => decision(OUTCOMES.REQUIRE_CONFIRMATION, reasons),
});

/**
 * Checks what a policy returned and normalises it. A decision made with
 * `AgentGuardDecision` (or a plain `{ outcome, reason?, reasonCodes? }`) is
 * accepted; `observed` (what another policy would have decided, used by the
 * observe policy) is kept.
 */
function normaliseDecision(value, message) {
  if (!value || typeof value !== 'object' || !AGENT_GUARD_OUTCOMES.includes(value.outcome)) throw new ConfigurationError(message);
  const reasons = value.reasonCodes !== undefined ? value.reasonCodes : value.reason;
  const out = decision(value.outcome, reasons);
  if (value.observed === undefined || value.observed === null) return out;
  const observed = normaliseDecision(value.observed, message);
  return Object.freeze({ ...out, observed: Object.freeze({ outcome: observed.outcome, reasonCodes: observed.reasonCodes }) });
}

/** `client.identity.agents`, from a LunixiClient, an IdentityClient or the agents client itself. */
function agentsOf(identity, label) {
  const candidates = [identity?.identity?.agents, identity?.agents, identity];
  const agents = candidates.find((entry) => entry && typeof entry.verify === 'function');
  if (!agents) throw new ConfigurationError(`${label}: identity must be a LunixiClient, client.identity or client.identity.agents.`);
  return agents;
}

/** A raw request body: a string or bytes. */
function isRawBody(value) {
  return typeof value === 'string' || value instanceof Uint8Array || value instanceof ArrayBuffer || ArrayBuffer.isView(value);
}

/**
 * What an `extractProof` function returned: `{ transport, httpSignature,
 * rawBody? }`. `rawBody` (a string or bytes) is kept only for an HTTP call
 * with a signature.
 */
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
  const rawBody = proof.rawBody ?? null;
  if (rawBody !== null && !isRawBody(rawBody)) {
    throw new ConfigurationError('extractProof: rawBody must be the request body as a string or bytes.');
  }
  return { transport: proof.transport, httpSignature: signature, rawBody: signature === null ? null : rawBody };
}

/** A transient failure (network, timeout, 5xx, 429, a request still in progress): the call may be retried. */
function isTransientApiError(error) {
  if (!(error instanceof ApiError)) return false;
  const status = error.statusCode;
  return status === 0 || status >= 500 || status === 429 || (status === 409 && error.code === VERIFY_IN_PROGRESS);
}

/** `{ statusCode, code }` of an API error, without its message. */
function errorSummary(error) {
  return error instanceof ApiError ? { statusCode: error.statusCode, code: error.code } : { statusCode: 0, code: null };
}

module.exports = {
  OUTCOMES,
  AGENT_GUARD_OUTCOMES,
  AgentGuardDecision,
  normaliseDecision,
  agentsOf,
  checkProof,
  isTransientApiError,
  errorSummary,
};
