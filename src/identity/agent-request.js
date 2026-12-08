'use strict';

const { ConfigurationError } = require('../errors');
const { minor } = require('../money');
const {
  IDENTITY_AGENT_SURFACES,
  IDENTITY_AGENT_PRODUCT_CONTEXTS,
  IDENTITY_AGENT_MANDATE_STATUSES,
} = require('./identity-values');

/**
 * Request checks of the agent routes (`agents.verify`, `agentMandates.*`).
 *
 * The rules mirror the gateway and identity validation of
 * `POST /api/v1/identity/agents/verify` and `/api/v1/identity/agent-mandates`
 * so that a request the gateway would refuse fails before it leaves the
 * process. Errors name the field, never its value: signature headers,
 * customer and recipient references stay out of messages.
 *
 * Amounts are canonical minor-unit strings (`"12500"`); they are never
 * turned into numbers.
 */

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;
const TOOL_NAME = /^[A-Za-z0-9._:/-]{1,128}$/;
const AGENT_ID = /^[A-Za-z0-9._:/@-]{1,128}$/;
const METHOD = /^[A-Za-z]{1,16}$/;
const CURRENCY = /^[A-Z]{3}$/;
// No leading or trailing whitespace, 1-256 characters (identity REF pattern).
const REFERENCE = /^[^\s].{0,254}[^\s]$|^[^\s]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SIGNATURE_HEADER = 8192;
const MAX_AUTHORITY = 255;
const MAX_PATH = 2048;
const MAX_CURSOR = 512;
const MAX_REASON = 256;
const MAX_RECIPIENTS = 50;
const MAX_COUNT = 1000000;
const MAX_PAGE = 100;

const VERIFY_FIELDS = ['agentProof', 'surface', 'idempotencyKey', 'mandateId', 'amount', 'currency', 'subjectRef', 'context', 'consume'];
const SIGNATURE_FIELDS = ['signature', 'signatureInput', 'signatureAgent', 'method', 'authority', 'path', 'query'];
const CONTEXT_FIELDS = ['toolName', 'productContext', 'recipientRef'];
const CREATE_FIELDS = ['subject', 'agent', 'limits', 'scope', 'validFrom', 'validUntil'];

function fail(message) {
  return new ConfigurationError(message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function given(value) {
  return value !== undefined && value !== null && value !== '';
}

/** An object with only the listed keys (null / undefined members dropped). */
function closed(value, field, allowed) {
  if (!isObject(value)) throw fail(`${field} must be an object.`);
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!allowed.includes(key)) throw fail(`${field} does not accept ${key}.`);
    if (entry !== undefined && entry !== null) out[key] = entry;
  }
  return out;
}

function text(value, field, { pattern, max, required = false } = {}) {
  if (!given(value)) {
    if (required) throw fail(`${field} is required.`);
    return undefined;
  }
  if (typeof value !== 'string') throw fail(`${field} must be a string.`);
  if (max !== undefined && value.length > max) throw fail(`${field} is longer than ${max} characters.`);
  if (pattern && !pattern.test(value)) throw fail(`${field} has an invalid format.`);
  return value;
}

function oneOf(value, field, allowed) {
  if (!allowed.includes(value)) throw fail(`${field} must be one of ${allowed.join(', ')}.`);
  return value;
}

function currency(value, field) {
  return text(value, field, { pattern: CURRENCY, required: true });
}

/** A mandate id: the UUID the create call returned. */
function toMandateId(value) {
  if (typeof value !== 'string' || !UUID.test(value.trim())) throw fail('mandateId must be a UUID.');
  return value.trim();
}

function toHttpSignature(value) {
  const proof = closed(value, 'agentProof.httpSignature', SIGNATURE_FIELDS);
  const out = {};
  for (const header of ['signature', 'signatureInput', 'signatureAgent']) {
    const entry = text(proof[header], `agentProof.httpSignature.${header}`, { max: MAX_SIGNATURE_HEADER });
    if (entry !== undefined) out[header] = entry;
  }
  out.method = text(proof.method, 'agentProof.httpSignature.method', { pattern: METHOD, required: true }).toUpperCase();
  out.authority = text(proof.authority, 'agentProof.httpSignature.authority', { max: MAX_AUTHORITY, required: true });
  const path = text(proof.path, 'agentProof.httpSignature.path', { max: MAX_PATH, required: true });
  if (!path.startsWith('/')) throw fail('agentProof.httpSignature.path must start with "/".');
  out.path = path;
  const query = text(proof.query, 'agentProof.httpSignature.query', { max: MAX_PATH });
  if (query !== undefined) out.query = query.startsWith('?') ? query.slice(1) : query;
  return out;
}

/**
 * `agentProof`: only an HTTP message signature forwarded exactly as it reached
 * your server. An empty object (or none) means "no proof": the answer then
 * carries classification `none` and reason `agent_proof_missing`.
 */
function toAgentProof(value) {
  if (value === undefined || value === null) return {};
  if (!isObject(value)) throw fail('agentProof must be an object.');
  if (value.botTrust !== undefined && value.botTrust !== null) {
    throw fail('agentProof.botTrust is not accepted by agents.verify: only an HTTP message signature (agentProof.httpSignature) is '
      + '(the gateway answers 400 identity.agent_verify.proof_type_unsupported).');
  }
  const proof = closed(value, 'agentProof', ['httpSignature', 'botTrust']);
  return proof.httpSignature === undefined ? {} : { httpSignature: toHttpSignature(proof.httpSignature) };
}

function toVerifyContext(value) {
  if (value === undefined || value === null) return undefined;
  const context = closed(value, 'context', CONTEXT_FIELDS);
  const out = {};
  const toolName = text(context.toolName, 'context.toolName', { pattern: TOOL_NAME });
  if (toolName !== undefined) out.toolName = toolName;
  if (given(context.productContext)) out.productContext = oneOf(context.productContext, 'context.productContext', IDENTITY_AGENT_PRODUCT_CONTEXTS);
  const recipientRef = text(context.recipientRef, 'context.recipientRef', { pattern: REFERENCE, max: 256 });
  if (recipientRef !== undefined) out.recipientRef = recipientRef;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Body of `POST /api/v1/identity/agents/verify`.
 *
 * `surface` and `idempotencyKey` (8-128 of `A-Z a-z 0-9 . _ : -`) are
 * required. `mandateId` needs `amount`; `amount` and `currency` go together.
 * `consume: true` asks for the mandate to be debited; the server only does it
 * for a verified agent with `subjectRef` and a replay-protected signature, and
 * says why not in `mandateConsumption.skippedReason`.
 */
function toVerifyBody(request) {
  const body = closed(request, 'agents.verify request', VERIFY_FIELDS);
  const out = {
    agentProof: toAgentProof(body.agentProof),
    surface: oneOf(body.surface, 'surface', IDENTITY_AGENT_SURFACES),
    idempotencyKey: text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true }),
  };
  if (given(body.mandateId)) out.mandateId = toMandateId(body.mandateId);
  const hasAmount = given(body.amount);
  if (out.mandateId && !hasAmount) throw fail('amount is required with mandateId.');
  if (hasAmount !== given(body.currency)) throw fail('amount and currency go together.');
  if (hasAmount) {
    out.amount = minor(body.amount, 'amount');
    out.currency = currency(body.currency, 'currency');
  }
  const subjectRef = text(body.subjectRef, 'subjectRef', { pattern: REFERENCE, max: 256 });
  if (subjectRef !== undefined) out.subjectRef = subjectRef;
  const context = toVerifyContext(body.context);
  if (context) out.context = context;
  if (body.consume !== undefined) {
    if (typeof body.consume !== 'boolean') throw fail('consume must be a boolean.');
    out.consume = body.consume;
  }
  return out;
}

function toInstant(value, field, required) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw fail(`${field} is not a valid date.`);
    return value.toISOString();
  }
  const instant = text(value, field, { max: 40, required });
  if (instant !== undefined && Number.isNaN(Date.parse(instant))) throw fail(`${field} must be an ISO 8601 timestamp.`);
  return instant;
}

function toList(value, field, max, check) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > max) throw fail(`${field} must be a list of at most ${max} entries.`);
  return value.map((entry, index) => check(entry, `${field}[${index}]`));
}

/**
 * Body of `POST /api/v1/identity/agent-mandates`:
 * `{ subject: { type: 'account', id }, agent: { issuerId, actorId? },
 *    limits: { perTransactionMax, totalMax, currency, maxCount? },
 *    scope?: { productContexts?, recipientRefs? }, validFrom?, validUntil }`.
 * `perTransactionMax` cannot exceed `totalMax` (compared exactly).
 */
function toCreateMandateBody(request) {
  const body = closed(request, 'agentMandates.create request', CREATE_FIELDS);

  const subject = closed(body.subject ?? null, 'subject', ['type', 'id']);
  if (subject.type !== 'account') throw fail('subject.type must be account.');
  const subjectId = text(subject.id, 'subject.id', { pattern: REFERENCE, max: 256, required: true });

  const agent = closed(body.agent ?? null, 'agent', ['issuerId', 'actorId']);
  const outAgent = { issuerId: text(agent.issuerId, 'agent.issuerId', { pattern: AGENT_ID, required: true }) };
  const actorId = text(agent.actorId, 'agent.actorId', { pattern: AGENT_ID });
  if (actorId !== undefined) outAgent.actorId = actorId;

  const limits = closed(body.limits ?? null, 'limits', ['perTransactionMax', 'totalMax', 'currency', 'maxCount']);
  const perTransactionMax = minor(limits.perTransactionMax, 'limits.perTransactionMax');
  const totalMax = minor(limits.totalMax, 'limits.totalMax');
  if (BigInt(perTransactionMax) > BigInt(totalMax)) throw fail('limits.perTransactionMax cannot exceed limits.totalMax.');
  const outLimits = { perTransactionMax, totalMax, currency: currency(limits.currency, 'limits.currency') };
  if (limits.maxCount !== undefined) {
    if (!Number.isInteger(limits.maxCount) || limits.maxCount < 1 || limits.maxCount > MAX_COUNT) {
      throw fail(`limits.maxCount must be an integer from 1 to ${MAX_COUNT}.`);
    }
    outLimits.maxCount = limits.maxCount;
  }

  const out = { subject: { type: 'account', id: subjectId }, agent: outAgent, limits: outLimits };
  if (body.scope !== undefined) {
    const scope = closed(body.scope, 'scope', ['productContexts', 'recipientRefs']);
    const outScope = {};
    const contexts = toList(scope.productContexts, 'scope.productContexts', IDENTITY_AGENT_PRODUCT_CONTEXTS.length,
      (entry, field) => oneOf(entry, field, IDENTITY_AGENT_PRODUCT_CONTEXTS));
    if (contexts) outScope.productContexts = contexts;
    const recipients = toList(scope.recipientRefs, 'scope.recipientRefs', MAX_RECIPIENTS,
      (entry, field) => text(entry, field, { pattern: REFERENCE, max: 256, required: true }));
    if (recipients) outScope.recipientRefs = recipients;
    out.scope = outScope;
  }
  const validFrom = toInstant(body.validFrom, 'validFrom', false);
  if (validFrom !== undefined) out.validFrom = validFrom;
  out.validUntil = toInstant(body.validUntil, 'validUntil', true);
  return out;
}

/** Filters of `agentMandates.list`: `limit` (1-100), `cursor`, `status`. */
function toMandateListQuery(filters) {
  const query = closed(filters ?? {}, 'agentMandates.list filters', ['limit', 'cursor', 'status']);
  const out = {};
  if (query.limit !== undefined) {
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_PAGE) throw fail(`limit must be an integer from 1 to ${MAX_PAGE}.`);
    out.limit = query.limit;
  }
  const cursor = text(query.cursor, 'cursor', { max: MAX_CURSOR });
  if (cursor !== undefined) out.cursor = cursor;
  if (given(query.status)) out.status = oneOf(query.status, 'status', IDENTITY_AGENT_MANDATE_STATUSES);
  return out;
}

/** Body of `agentMandates.revoke`: `{ reason? }` (at most 256 characters). */
function toRevokeBody(options) {
  const body = closed(options ?? {}, 'agentMandates.revoke options', ['reason']);
  const reason = text(body.reason, 'reason', { max: MAX_REASON });
  return reason === undefined ? {} : { reason };
}

module.exports = {
  toVerifyBody,
  toCreateMandateBody,
  toMandateListQuery,
  toRevokeBody,
  toMandateId,
};
