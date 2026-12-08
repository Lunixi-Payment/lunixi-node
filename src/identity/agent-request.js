'use strict';

const net = require('node:net');
const { ConfigurationError } = require('../errors');
const { minor } = require('../money');
const {
  IDENTITY_AGENT_VERIFY_FIELDS,
  IDENTITY_AGENT_VERIFY_CONTEXT_FIELDS,
  IDENTITY_AGENT_HTTP_SIGNATURE_FIELDS,
  IDENTITY_AGENT_MANDATE_CREATE_FIELDS,
  IDENTITY_AGENT_MANDATE_ACTION_FIELDS,
  IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS,
  IDENTITY_AGENT_MANDATE_LIMITS_FIELDS,
  IDENTITY_AGENT_MANDATE_DELEGATION_FIELDS,
  IDENTITY_AGENT_DELEGATION_MIN_DEPTH,
  IDENTITY_AGENT_DELEGATION_MAX_DEPTH,
  IDENTITY_AGENT_DELEGATION_CREATE_FIELDS,
  IDENTITY_AGENT_REVOKE_ALL_FIELDS,
  IDENTITY_AGENT_MANDATE_SEARCH_FIELDS,
  IDENTITY_AGENT_EMERGENCY_STOP_FIELDS,
  IDENTITY_AGENT_ENDPOINT_DOMAIN_FIELDS,
  IDENTITY_AGENT_VERIFY_INCLUDE_VALUES,
  IDENTITY_AGENT_ACTIONS,
  IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS,
  IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS,
  IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH,
  IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS,
  IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS,
  IDENTITY_AGENT_RESERVATION_RELEASE_FIELDS,
  IDENTITY_AGENT_SESSION_OPEN_FIELDS,
  IDENTITY_AGENT_SESSION_OPEN_CONTEXT_FIELDS,
  IDENTITY_AGENT_SESSION_INTROSPECT_FIELDS,
  IDENTITY_AGENT_SESSION_REFRESH_FIELDS,
  IDENTITY_AGENT_SESSION_END_FIELDS,
  IDENTITY_AGENT_SESSION_STATUSES,
  IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS,
  IDENTITY_AGENT_CONFIRMATION_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_KEY_REGISTER_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_KEY_PUBLIC_KEY_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_ALGORITHMS,
  IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES,
  IDENTITY_AGENT_SURFACES,
  IDENTITY_AGENT_PRODUCT_CONTEXTS,
  IDENTITY_AGENT_CLASSIFICATIONS,
  IDENTITY_AGENT_MANDATE_STATUSES,
  IDENTITY_AGENT_RESERVATION_STATUSES,
  IDENTITY_AGENT_RECOMMENDATION_DECISIONS,
  IDENTITY_AGENT_ACTION_NATURES,
  IDENTITY_AGENT_ACTION_LIMIT_FORMS,
  IDENTITY_AGENT_ACTION_RISKS,
} = require('./identity-values');

/**
 * Request checks of the agent routes (`agents.verify`, `agents.*Session`,
 * `agentMandates.*`).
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
// `<family>.<type>` or `custom:<name>`; a well-formed code outside the catalog is accepted.
const ACTION_CODE = /^(?:[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,63}|custom:[a-z0-9][a-z0-9._-]{0,63})$/;
const ARGUMENTS_DIGEST = /^sha256:[0-9a-f]{64}$/;
// One `Content-Digest` member computed by you: `sha-256=:<base64>:` or `sha-512=:<base64>:`.
const BODY_DIGEST = /^(?:sha-256|sha-512)=:[A-Za-z0-9+/]+={0,2}:$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const VERIFICATION_ID = /^agv_[0-9a-f]{32}$/;
// The signing key id (`keyid`) of an agent call: 1-128 visible ASCII characters.
const AGENT_KEY_ID = /^[\x21-\x7e]{1,128}$/;
// Characters a masked recipient display cannot hold (C0 / C1 controls, line and paragraph separators).
const DISPLAY_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const DISPLAY_DIGIT = /\p{Nd}/gu;
// An agent session token: `ags_` + base64url of 32 bytes. A secret: never echoed in an error.
const SESSION_TOKEN = /^ags_[A-Za-z0-9_-]{43}$/;
const MIN_SESSION_TTL = 60;
const MAX_SESSION_TTL = 86400;
const MIN_SESSION_IDLE = 60;
const MAX_SESSION_IDLE = 3600;
const MAX_SIGNATURE_HEADER = 8192;
const MAX_BODY_DIGEST = 160;
const MAX_AUTHORITY = 255;
const MAX_PATH = 2048;
const MAX_CURSOR = 512;
const MAX_REASON = 256;
const MAX_RECIPIENTS = 50;
const MAX_COUNT = 1000000;
const MAX_PAGE = 100;
const MIN_RESERVE_TTL = 10;
const MAX_RESERVE_TTL = 900;
const MAX_LOOKBACK_DAYS = 3660;
const MAX_ACTIONS = 50;
const MAX_TOOLS = 50;
const MAX_LIST_REFS = 50;
const MAX_AUDIENCE = 260;
const MAX_VELOCITY_RULES = 5;
const MIN_VELOCITY_WINDOW = 60;
const MAX_VELOCITY_WINDOW = 2678400;
// Passkey assertion and key sizes (base64url characters), as the gateway checks them.
const MAX_CREDENTIAL_ID = 1364;
const MAX_CLIENT_DATA = 4096;
const MAX_AUTHENTICATOR_DATA = 2048;
const MAX_ASSERTION_SIGNATURE = 1024;
const MAX_JWK_MEMBER = 700;
const MAX_JWK_ALG = 16;
const MAX_JWK_KID = 128;
const MAX_RP_ID = 253;
// A publisher directory entry id (lower case, digits, `.` `_` `-`; at most 64).
const DIRECTORY_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// One label of an agent endpoint domain (the server's rule).
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_DOMAIN_INPUT = 260;
const MAX_DOMAIN_HOST = 253;
// Without money limits a mandate cannot carry rules that work with amounts.
const NO_MONEY_LIMITS = 'limits.perTransactionMax, limits.totalMax and limits.currency are required unless actions lists only catalog '
  + 'actions that carry no amount (a no-money mandate).';
const JWK_KEY_TYPES = ['EC', 'RSA', 'OKP'];
const JWK_CURVES = ['P-256', 'Ed25519'];
// The members each algorithm needs (the server checks the key itself).
const JWK_SHAPES = {
  ES256: { kty: 'EC', crv: 'P-256', members: ['x', 'y'] },
  RS256: { kty: 'RSA', crv: null, members: ['n', 'e'] },
  EdDSA: { kty: 'OKP', crv: 'Ed25519', members: ['x'] },
};
// A mandate is granted to the publisher's agent; the server refuses `agent.actorId` on creation.
const AGENT_ACTOR_NOT_SUPPORTED = "agent.actorId is not supported: a mandate is granted to the publisher's agent (agent.issuerId).";
// The `status` filter of a mandate's reservations (`rejected` holds are not listed).
const RESERVATION_FILTER_STATUSES = IDENTITY_AGENT_RESERVATION_STATUSES.filter((status) => status !== 'rejected');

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

function reference(value, field, required = false) {
  return text(value, field, { pattern: REFERENCE, max: 256, required });
}

function integer(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw fail(`${field} must be an integer from ${min} to ${max}.`);
  return value;
}

function boolean(value, field) {
  if (typeof value !== 'boolean') throw fail(`${field} must be a boolean.`);
  return value;
}

/** Sets `out[key]` when `value` is not undefined. */
function put(out, key, value) {
  if (value !== undefined) out[key] = value;
}

/** A mandate id: the UUID the create call returned. */
function toMandateId(value) {
  return toUuid(value, 'mandateId');
}

/** A reservation id: the `mandateReservation.reservationId` of `agents.verify`. */
function toReservationId(value) {
  return toUuid(value, 'reservationId');
}

function toUuid(value, field) {
  if (typeof value !== 'string' || !UUID.test(value.trim())) throw fail(`${field} must be a UUID.`);
  return value.trim();
}

function toHttpSignature(value) {
  const proof = closed(value, 'agentProof.httpSignature', IDENTITY_AGENT_HTTP_SIGNATURE_FIELDS);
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
  put(out, 'contentDigest', text(proof.contentDigest, 'agentProof.httpSignature.contentDigest', { max: MAX_SIGNATURE_HEADER }));
  put(out, 'bodyDigest', text(proof.bodyDigest, 'agentProof.httpSignature.bodyDigest', { max: MAX_BODY_DIGEST, pattern: BODY_DIGEST }));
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
  const context = closed(value, 'context', IDENTITY_AGENT_VERIFY_CONTEXT_FIELDS);
  const out = {};
  put(out, 'toolName', text(context.toolName, 'context.toolName', { pattern: TOOL_NAME }));
  if (given(context.productContext)) out.productContext = oneOf(context.productContext, 'context.productContext', IDENTITY_AGENT_PRODUCT_CONTEXTS);
  put(out, 'recipientRef', reference(context.recipientRef, 'context.recipientRef'));
  put(out, 'accountRef', reference(context.accountRef, 'context.accountRef'));
  if (context.lookbackDays !== undefined) out.lookbackDays = integer(context.lookbackDays, 'context.lookbackDays', 0, MAX_LOOKBACK_DAYS);
  put(out, 'instrumentRef', reference(context.instrumentRef, 'context.instrumentRef'));
  put(out, 'institutionRef', reference(context.institutionRef, 'context.institutionRef'));
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Body of `POST /api/v1/identity/agents/verify`.
 *
 * `surface` and `idempotencyKey` (8-128 of `A-Z a-z 0-9 . _ : -`) are
 * required. `mandateId` needs `amount` unless `action` is given (an action
 * that moves no money); `amount` and `currency` go together.
 * `consume: true` asks for the mandate to be debited; `reserve: true` holds the
 * amount or count instead (commit or release it later); the two cannot be
 * sent together, and `reserveTtlSeconds` (10-900) only with `reserve: true`.
 * The server only debits or holds for a verified agent with `subjectRef` and a
 * replay-protected signature, and says why not in `skippedReason`.
 */
function toVerifyBody(request) {
  const body = closed(request, 'agents.verify request', IDENTITY_AGENT_VERIFY_FIELDS);
  const out = {
    agentProof: toAgentProof(body.agentProof),
    surface: oneOf(body.surface, 'surface', IDENTITY_AGENT_SURFACES),
    idempotencyKey: text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true }),
  };
  if (given(body.mandateId)) out.mandateId = toMandateId(body.mandateId);
  const action = text(body.action, 'action', { pattern: ACTION_CODE });
  const hasAmount = given(body.amount);
  if (out.mandateId && action === undefined && !hasAmount) throw fail('amount is required with mandateId unless action is given.');
  if (hasAmount !== given(body.currency)) throw fail('amount and currency go together.');
  if (hasAmount) {
    out.amount = minor(body.amount, 'amount');
    out.currency = currency(body.currency, 'currency');
  }
  const subjectRef = text(body.subjectRef, 'subjectRef', { pattern: REFERENCE, max: 256 });
  if (subjectRef !== undefined) out.subjectRef = subjectRef;
  const context = toVerifyContext(body.context);
  if (context) out.context = context;
  if (body.consume !== undefined) out.consume = boolean(body.consume, 'consume');
  if (body.reserve !== undefined) out.reserve = boolean(body.reserve, 'reserve');
  if (out.reserve === true && out.consume === true) throw fail('reserve and consume cannot both be true.');
  if (body.reserveTtlSeconds !== undefined) {
    if (out.reserve !== true) throw fail('reserveTtlSeconds is only accepted with reserve: true.');
    out.reserveTtlSeconds = integer(body.reserveTtlSeconds, 'reserveTtlSeconds', MIN_RESERVE_TTL, MAX_RESERVE_TTL);
  }
  put(out, 'action', action);
  put(out, 'argumentsDigest', text(body.argumentsDigest, 'argumentsDigest', { pattern: ARGUMENTS_DIGEST }));
  if (given(body.sessionToken)) out.sessionToken = toSessionToken(body.sessionToken);
  const include = toVerifyInclude(body.include);
  if (include !== undefined) out.include = include;
  return out;
}

/**
 * `include` of `agents.verify`: a list of distinct `trust` / `agentHistory`.
 * An empty list is not sent (the answer is then unchanged).
 */
function toVerifyInclude(value) {
  const seen = new Set();
  const list = toList(value, 'include', IDENTITY_AGENT_VERIFY_INCLUDE_VALUES.length, (entry, field) => {
    const include = oneOf(entry, field, IDENTITY_AGENT_VERIFY_INCLUDE_VALUES);
    if (seen.has(include)) throw fail(`${field} is listed twice.`);
    seen.add(include);
    return include;
  });
  return list === undefined || list.length === 0 ? undefined : list;
}

/**
 * An agent session token (`ags_` + 43 base64url characters), as the agent
 * presented it. The error names the field only: the token is a secret.
 */
function toSessionToken(value, field = 'sessionToken') {
  if (typeof value !== 'string' || !SESSION_TOKEN.test(value)) throw fail(`${field} has an invalid format.`);
  return value;
}

/** An agent session id: the `session.id` of `agents.openSession`. */
function toSessionId(value) {
  return toUuid(value, 'sessionId');
}

/**
 * Body of `POST /api/v1/identity/agents/sessions`: `{ agentProof, surface,
 * mandateId, subjectRef, idempotencyKey, ttlSeconds?, idleTimeoutSeconds?,
 * context?: { toolName? } }`. `agentProof` is the signature of the agent's
 * login request (as for `agents.verify`); `ttlSeconds` 60-86400 (server
 * default 900), `idleTimeoutSeconds` 60-3600.
 */
function toOpenSessionBody(request) {
  const body = closed(request ?? null, 'agents.openSession request', IDENTITY_AGENT_SESSION_OPEN_FIELDS);
  if (body.agentProof === undefined) throw fail('agentProof is required.');
  const out = {
    agentProof: toAgentProof(body.agentProof),
    surface: oneOf(body.surface, 'surface', IDENTITY_AGENT_SURFACES),
    mandateId: toMandateId(body.mandateId),
    subjectRef: text(body.subjectRef, 'subjectRef', { pattern: REFERENCE, max: 256, required: true }),
    idempotencyKey: text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true }),
  };
  if (body.ttlSeconds !== undefined) out.ttlSeconds = integer(body.ttlSeconds, 'ttlSeconds', MIN_SESSION_TTL, MAX_SESSION_TTL);
  if (body.idleTimeoutSeconds !== undefined) {
    out.idleTimeoutSeconds = integer(body.idleTimeoutSeconds, 'idleTimeoutSeconds', MIN_SESSION_IDLE, MAX_SESSION_IDLE);
  }
  if (body.context !== undefined) {
    const context = closed(body.context, 'context', IDENTITY_AGENT_SESSION_OPEN_CONTEXT_FIELDS);
    const toolName = text(context.toolName, 'context.toolName', { pattern: TOOL_NAME });
    if (toolName !== undefined) out.context = { toolName };
  }
  return out;
}

/**
 * Body of `POST /api/v1/identity/agents/sessions/introspect`:
 * `{ sessionToken, agentProof? }`. With `agentProof` (the signature of the
 * agent's current call) the answer carries `session.binding`.
 */
function toIntrospectSessionBody(request) {
  const body = closed(request ?? null, 'agents.introspectSession request', IDENTITY_AGENT_SESSION_INTROSPECT_FIELDS);
  if (!given(body.sessionToken)) throw fail('sessionToken is required.');
  const out = { sessionToken: toSessionToken(body.sessionToken) };
  if (body.agentProof !== undefined) out.agentProof = toAgentProof(body.agentProof);
  return out;
}

/** Body of `POST /api/v1/identity/agents/sessions/{sessionId}/refresh`: `{ idempotencyKey, ttlSeconds? }` (60-86400). */
function toRefreshSessionBody(options) {
  const body = closed(options ?? null, 'agents.refreshSession options', IDENTITY_AGENT_SESSION_REFRESH_FIELDS);
  const out = { idempotencyKey: text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true }) };
  if (body.ttlSeconds !== undefined) out.ttlSeconds = integer(body.ttlSeconds, 'ttlSeconds', MIN_SESSION_TTL, MAX_SESSION_TTL);
  return out;
}

/** Body of `POST /api/v1/identity/agents/sessions/{sessionId}/end`: `{ endReason? }` (`logout` by default, or `ended_by_merchant`). */
function toEndSessionBody(options) {
  const body = closed(options ?? {}, 'agents.endSession options', IDENTITY_AGENT_SESSION_END_FIELDS);
  return given(body.endReason) ? { endReason: oneOf(body.endReason, 'endReason', IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS) } : {};
}

/** A base64url member of a passkey assertion or key, at most `max` characters. */
function base64url(value, field, max, required = true) {
  return text(value, field, { max, pattern: BASE64URL, required });
}

/**
 * `confirmation`: the passkey assertion your page obtained from the user,
 * `{ type: 'webauthn', challengeId, credentialId, clientDataJSON,
 * authenticatorData, signature }`. The SDK checks the shape and the sizes
 * only; the server verifies the assertion.
 */
function toConfirmation(value, field = 'confirmation') {
  const confirmation = closed(value, field, IDENTITY_AGENT_CONFIRMATION_FIELDS);
  if (confirmation.type !== 'webauthn') throw fail(`${field}.type must be webauthn.`);
  return {
    type: 'webauthn',
    challengeId: toUuid(confirmation.challengeId, `${field}.challengeId`),
    credentialId: base64url(confirmation.credentialId, `${field}.credentialId`, MAX_CREDENTIAL_ID),
    clientDataJSON: base64url(confirmation.clientDataJSON, `${field}.clientDataJSON`, MAX_CLIENT_DATA),
    authenticatorData: base64url(confirmation.authenticatorData, `${field}.authenticatorData`, MAX_AUTHENTICATOR_DATA),
    signature: base64url(confirmation.signature, `${field}.signature`, MAX_ASSERTION_SIGNATURE),
  };
}

/**
 * Body of `POST /api/v1/identity/agents/reservations/{reservationId}/commit`:
 * `{ amount?, argumentsDigest?, idempotencyKey, confirmation?, currency?,
 * action?, recipientRef?, agentKeyId? }`. `amount` and `argumentsDigest` must
 * be the ones the reservation was made with; `confirmation` is the passkey
 * assertion of a challenge made for this reservation. `currency`, `action`,
 * `recipientRef` (your recipient reference; hashed by the server, not stored)
 * and `agentKeyId` (the signing key id of the agent call that runs the tool)
 * are checked only when sent: each must match the hold.
 */
function toCommitReservationBody(options) {
  const body = closed(options ?? null, 'agents.commitReservation options', IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS);
  const out = {};
  if (given(body.amount)) out.amount = minor(body.amount, 'amount');
  put(out, 'argumentsDigest', text(body.argumentsDigest, 'argumentsDigest', { pattern: ARGUMENTS_DIGEST }));
  out.idempotencyKey = text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true });
  if (body.confirmation !== undefined) out.confirmation = toConfirmation(body.confirmation);
  put(out, 'currency', text(body.currency, 'currency', { pattern: CURRENCY }));
  put(out, 'action', text(body.action, 'action', { pattern: ACTION_CODE }));
  put(out, 'recipientRef', reference(body.recipientRef, 'recipientRef'));
  put(out, 'agentKeyId', text(body.agentKeyId, 'agentKeyId', { pattern: AGENT_KEY_ID }));
  return out;
}

/**
 * `recipientDisplay`: the recipient as you show it to the user, masked by
 * you (`TR** **** **** **** **** **26`, `A*** Y****`). A string of 1-128
 * characters (after trimming), no control characters and at most 6 digits:
 * an unmasked account, card or phone number is refused. The error never
 * contains the value.
 */
function toRecipientDisplay(value) {
  if (typeof value !== 'string') throw fail('recipientDisplay must be a string.');
  const display = value.trim();
  if (display.length === 0 || value.length > IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH) {
    throw fail(`recipientDisplay must be 1 to ${IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH} characters.`);
  }
  if (DISPLAY_CONTROL.test(display)) throw fail('recipientDisplay has an invalid format.');
  if ((display.match(DISPLAY_DIGIT) || []).length > IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS) {
    throw fail(`recipientDisplay must be masked: at most ${IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS} digits.`);
  }
  return value;
}

/**
 * Body of `POST /api/v1/identity/agents/reservations/{reservationId}/confirmation-challenge`:
 * `{ recipientDisplay? }`. Without options no body is sent.
 */
function toReservationChallengeBody(options) {
  if (options === undefined || options === null) return undefined;
  const body = closed(options, 'agents.createReservationConfirmationChallenge options', IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS);
  return body.recipientDisplay === undefined ? undefined : { recipientDisplay: toRecipientDisplay(body.recipientDisplay) };
}

/**
 * Body of `POST /api/v1/identity/agents/reservations/{reservationId}/confirm`:
 * `{ confirmation, idempotencyKey }`. `confirmation` (the passkey assertion of
 * a challenge made for this reservation) is required here.
 */
function toConfirmReservationBody(options) {
  const body = closed(options ?? null, 'agents.confirmReservation options', IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS);
  if (body.confirmation === undefined) throw fail('confirmation is required.');
  return {
    confirmation: toConfirmation(body.confirmation),
    idempotencyKey: text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true }),
  };
}

/** Body of `POST /api/v1/identity/agents/reservations/{reservationId}/release`: `{ idempotencyKey }`. */
function toReleaseReservationBody(options) {
  const body = closed(options ?? null, 'agents.releaseReservation options', IDENTITY_AGENT_RESERVATION_RELEASE_FIELDS);
  return { idempotencyKey: text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true }) };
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

function toList(value, field, max, check, min = 0) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > max || value.length < min) {
    throw fail(min > 0 ? `${field} must be a list of ${min} to ${max} entries.` : `${field} must be a list of at most ${max} entries.`);
  }
  return value.map((entry, index) => check(entry, `${field}[${index}]`));
}

/** A list of 1-50 references (no leading or trailing whitespace, 1-256 characters). */
function toReferenceList(value, field) {
  return toList(value, field, MAX_LIST_REFS, (entry, name) => reference(entry, name, true), 1);
}

/** `attributes` of an action that is not in the catalog: `{ nature?, limitForms?, risk?, reversible? }`. */
function toActionAttributes(value, field) {
  const attributes = closed(value, field, ['nature', 'limitForms', 'risk', 'reversible']);
  const out = {};
  if (attributes.nature !== undefined) out.nature = oneOf(attributes.nature, `${field}.nature`, IDENTITY_AGENT_ACTION_NATURES);
  put(out, 'limitForms', toList(attributes.limitForms, `${field}.limitForms`, IDENTITY_AGENT_ACTION_LIMIT_FORMS.length,
    (entry, name) => oneOf(entry, name, IDENTITY_AGENT_ACTION_LIMIT_FORMS), 1));
  if (attributes.risk !== undefined) out.risk = oneOf(attributes.risk, `${field}.risk`, IDENTITY_AGENT_ACTION_RISKS);
  if (attributes.reversible !== undefined) out.reversible = boolean(attributes.reversible, `${field}.reversible`);
  return out;
}

/**
 * `limits` of one action: `{ perTransactionMax?, totalMax?, maxCount?,
 * dataScope?: { accountRefs?, lookbackDays? }, allowList?: { recipientRefs?,
 * instrumentRefs?, institutionRefs? } }`. Amounts in the mandate currency.
 */
function toActionLimits(value, field) {
  const limits = closed(value, field, ['perTransactionMax', 'totalMax', 'maxCount', 'dataScope', 'allowList']);
  const out = {};
  if (limits.perTransactionMax !== undefined) out.perTransactionMax = minor(limits.perTransactionMax, `${field}.perTransactionMax`);
  if (limits.totalMax !== undefined) out.totalMax = minor(limits.totalMax, `${field}.totalMax`);
  if (out.perTransactionMax !== undefined && out.totalMax !== undefined && BigInt(out.perTransactionMax) > BigInt(out.totalMax)) {
    throw fail(`${field}.perTransactionMax cannot exceed ${field}.totalMax.`);
  }
  if (limits.maxCount !== undefined) out.maxCount = integer(limits.maxCount, `${field}.maxCount`, 1, MAX_COUNT);
  if (limits.dataScope !== undefined) {
    const scope = closed(limits.dataScope, `${field}.dataScope`, ['accountRefs', 'lookbackDays']);
    const outScope = {};
    put(outScope, 'accountRefs', toReferenceList(scope.accountRefs, `${field}.dataScope.accountRefs`));
    if (scope.lookbackDays !== undefined) {
      outScope.lookbackDays = integer(scope.lookbackDays, `${field}.dataScope.lookbackDays`, 1, MAX_LOOKBACK_DAYS);
    }
    if (Object.keys(outScope).length === 0) throw fail(`${field}.dataScope needs accountRefs or lookbackDays.`);
    out.dataScope = outScope;
  }
  if (limits.allowList !== undefined) {
    const list = closed(limits.allowList, `${field}.allowList`, ['recipientRefs', 'instrumentRefs', 'institutionRefs']);
    const outList = {};
    for (const key of ['recipientRefs', 'instrumentRefs', 'institutionRefs']) {
      put(outList, key, toReferenceList(list[key], `${field}.allowList.${key}`));
    }
    if (Object.keys(outList).length === 0) throw fail(`${field}.allowList needs recipientRefs, instrumentRefs or institutionRefs.`);
    out.allowList = outList;
  }
  return out;
}

/** `actions`: 1-50 `{ code, attributes?, limits?, requiresConfirmation?, requireBodyBound? }`, each code once. */
function toActions(value) {
  const seen = new Set();
  return toList(value, 'actions', MAX_ACTIONS, (entry, field) => {
    const action = closed(entry, field, IDENTITY_AGENT_MANDATE_ACTION_FIELDS);
    const code = text(action.code, `${field}.code`, { pattern: ACTION_CODE, required: true });
    if (seen.has(code)) throw fail(`${field}.code is listed twice.`);
    seen.add(code);
    const out = { code };
    if (action.attributes !== undefined) out.attributes = toActionAttributes(action.attributes, `${field}.attributes`);
    if (action.limits !== undefined) out.limits = toActionLimits(action.limits, `${field}.limits`);
    if (action.requiresConfirmation !== undefined) out.requiresConfirmation = boolean(action.requiresConfirmation, `${field}.requiresConfirmation`);
    if (action.requireBodyBound !== undefined) out.requireBodyBound = boolean(action.requireBodyBound, `${field}.requireBodyBound`);
    return out;
  }, 1);
}

/** `velocity`: 1-5 `{ windowSeconds, maxAmount?, maxCount? }`, each window once, at least one limit. */
function toVelocity(value) {
  const windows = new Set();
  return toList(value, 'velocity', MAX_VELOCITY_RULES, (entry, field) => {
    const rule = closed(entry, field, ['windowSeconds', 'maxAmount', 'maxCount']);
    const windowSeconds = integer(rule.windowSeconds, `${field}.windowSeconds`, MIN_VELOCITY_WINDOW, MAX_VELOCITY_WINDOW);
    if (windows.has(windowSeconds)) throw fail(`${field}.windowSeconds is listed twice.`);
    windows.add(windowSeconds);
    const out = { windowSeconds };
    if (rule.maxAmount !== undefined) out.maxAmount = minor(rule.maxAmount, `${field}.maxAmount`);
    if (rule.maxCount !== undefined) out.maxCount = integer(rule.maxCount, `${field}.maxCount`, 1, MAX_COUNT);
    if (out.maxAmount === undefined && out.maxCount === undefined) throw fail(`${field} needs maxAmount or maxCount.`);
    return out;
  }, 1);
}

/**
 * Body of `POST /api/v1/identity/agent-mandates`:
 * `{ subject: { type: 'account', id }, agent: { issuerId },
 *    limits: { perTransactionMax, totalMax, currency, maxCount? },
 *    scope?: { productContexts?, recipientRefs? }, validFrom?, validUntil,
 *    actions?, tools?, audience?, velocity?, confirmationAbove?, integrity?,
 *    confirmation? }`.
 * `perTransactionMax` cannot exceed `totalMax` (compared exactly). A mandate
 * without `actions`, `tools`, `audience`, `velocity` and `confirmationAbove`
 * behaves as before. `integrity: { requireBodyBound }` (a boolean, required
 * inside `integrity`) asks for agent signatures that cover the request body.
 * `confirmation` is the passkey assertion of a challenge made with
 * `agentMandates.createConfirmationChallenge` for the same body.
 */
function toCreateMandateBody(request) {
  const body = closed(request, 'agentMandates.create request', IDENTITY_AGENT_MANDATE_CREATE_FIELDS);

  const subject = closed(body.subject ?? null, 'subject', ['type', 'id']);
  if (subject.type !== 'account') throw fail('subject.type must be account.');
  const subjectId = text(subject.id, 'subject.id', { pattern: REFERENCE, max: 256, required: true });

  if (isObject(body.agent) && Object.prototype.hasOwnProperty.call(body.agent, 'actorId') && body.agent.actorId !== undefined) {
    throw fail(AGENT_ACTOR_NOT_SUPPORTED);
  }
  const agent = closed(body.agent ?? null, 'agent', ['issuerId']);
  const outAgent = { issuerId: text(agent.issuerId, 'agent.issuerId', { pattern: AGENT_ID, required: true }) };

  const outLimits = toMandateLimits(body);

  const out = { subject: { type: 'account', id: subjectId }, agent: outAgent };
  if (outLimits !== undefined) out.limits = outLimits;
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
  put(out, 'actions', toActions(body.actions));
  put(out, 'tools', toList(body.tools, 'tools', MAX_TOOLS, (entry, field) => text(entry, field, { pattern: TOOL_NAME, required: true }), 1));
  put(out, 'audience', text(body.audience, 'audience', { max: MAX_AUDIENCE }));
  put(out, 'velocity', toVelocity(body.velocity));
  if (body.confirmationAbove !== undefined) out.confirmationAbove = minor(body.confirmationAbove, 'confirmationAbove', { positive: false });
  if (body.integrity !== undefined) {
    const integrity = closed(body.integrity, 'integrity', IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS);
    out.integrity = { requireBodyBound: boolean(integrity.requireBodyBound, 'integrity.requireBodyBound') };
  }
  if (body.delegation !== undefined) out.delegation = toDelegationSettings(body.delegation);
  if (outLimits === undefined || outLimits.perTransactionMax === undefined) checkNoMoneyRules(out);
  if (body.confirmation !== undefined) out.confirmation = toConfirmation(body.confirmation);
  return out;
}

/**
 * `limits` of a mandate. `perTransactionMax`, `totalMax` and `currency` go
 * together (`perTransactionMax` ≤ `totalMax`, compared exactly). All three
 * (or `limits` itself) may be left out only when `actions` lists catalog
 * actions alone: a no-money mandate (the server checks that none of them
 * carries an amount). Returns undefined when nothing is to be sent.
 */
function toMandateLimits(body) {
  const limits = body.limits === undefined || body.limits === null ? {} : closed(body.limits, 'limits', IDENTITY_AGENT_MANDATE_LIMITS_FIELDS);
  const out = {};
  if (['perTransactionMax', 'totalMax', 'currency'].some((field) => limits[field] !== undefined)) {
    out.perTransactionMax = minor(limits.perTransactionMax, 'limits.perTransactionMax');
    out.totalMax = minor(limits.totalMax, 'limits.totalMax');
    if (BigInt(out.perTransactionMax) > BigInt(out.totalMax)) throw fail('limits.perTransactionMax cannot exceed limits.totalMax.');
    out.currency = currency(limits.currency, 'limits.currency');
  } else if (!onlyCatalogActions(body.actions)) {
    throw fail(NO_MONEY_LIMITS);
  }
  if (limits.maxCount !== undefined) {
    if (!Number.isInteger(limits.maxCount) || limits.maxCount < 1 || limits.maxCount > MAX_COUNT) {
      throw fail(`limits.maxCount must be an integer from 1 to ${MAX_COUNT}.`);
    }
    out.maxCount = limits.maxCount;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** True for a non-empty `actions` list whose every code is in the action catalog (no `custom:` code). */
function onlyCatalogActions(actions) {
  return Array.isArray(actions) && actions.length > 0
    && actions.every((action) => isObject(action) && IDENTITY_AGENT_ACTIONS.includes(action.code));
}

/** A no-money mandate cannot carry `confirmationAbove` or `velocity[].maxAmount` (the server refuses them). */
function checkNoMoneyRules(out) {
  if (out.confirmationAbove !== undefined) throw fail('confirmationAbove needs the money limits (limits.perTransactionMax, totalMax, currency).');
  const index = (out.velocity || []).findIndex((rule) => rule.maxAmount !== undefined);
  if (index >= 0) throw fail(`velocity[${index}].maxAmount needs the money limits (limits.perTransactionMax, totalMax, currency).`);
}

/**
 * `delegation`: `{ allowed, maxDepth? }`. `allowed: true` needs `maxDepth`
 * (1-3, the deepest the chain may go; the root is depth 0); `allowed: false`
 * takes no `maxDepth`.
 */
function toDelegationSettings(value) {
  const delegation = closed(value, 'delegation', IDENTITY_AGENT_MANDATE_DELEGATION_FIELDS);
  const allowed = boolean(delegation.allowed, 'delegation.allowed');
  if (!allowed) {
    if (delegation.maxDepth !== undefined) throw fail('delegation.maxDepth is only accepted with allowed: true.');
    return { allowed: false };
  }
  if (delegation.maxDepth === undefined) throw fail('delegation.maxDepth is required with allowed: true.');
  return {
    allowed: true,
    maxDepth: integer(delegation.maxDepth, 'delegation.maxDepth', IDENTITY_AGENT_DELEGATION_MIN_DEPTH, IDENTITY_AGENT_DELEGATION_MAX_DEPTH),
  };
}

/**
 * Body of `POST /api/v1/identity/agent-mandates/{mandateId}/delegations`: the
 * create body of the delegated mandate, checked as `agentMandates.create`
 * does (the same `limits` rule; `confirmation` is not accepted), plus
 * `agentProof` (the delegating agent's HTTP message signature, required) and
 * `idempotencyKey` (required). Constraints you leave out (count, lists, tools,
 * actions, windows, confirmation threshold, body rule) are inherited from the
 * parent by the server.
 */
function toDelegationBody(request) {
  const body = closed(request ?? null, 'agentMandates.createDelegation request', IDENTITY_AGENT_DELEGATION_CREATE_FIELDS);
  if (body.agentProof === undefined) throw fail('agentProof is required.');
  const agentProof = toAgentProof(body.agentProof);
  if (agentProof.httpSignature === undefined) throw fail('agentProof.httpSignature is required: the delegating agent signs the request.');
  const idempotencyKey = text(body.idempotencyKey, 'idempotencyKey', { pattern: IDEMPOTENCY_KEY, required: true });
  const { agentProof: _proof, idempotencyKey: _key, ...create } = body;
  return { ...toCreateMandateBody(create), agentProof, idempotencyKey };
}

/**
 * Body of `POST /api/v1/identity/agent-mandates/confirmation-challenges`: the
 * create body you are about to send, checked as `agentMandates.create` does.
 * A `confirmation` member is not sent: the challenge is bound to the body
 * without it.
 */
function toMandateChallengeBody(request) {
  if (isObject(request) && Object.prototype.hasOwnProperty.call(request, 'confirmation')) {
    const { confirmation: _ignored, ...rest } = request;
    return toCreateMandateBody(rest);
  }
  return toCreateMandateBody(request);
}

/**
 * Filters of `agentMandates.list`: `limit` (1-100), `cursor`, `status`,
 * `parentMandateId` (the direct delegated mandates of one mandate).
 */
function toMandateListQuery(filters) {
  const query = closed(filters ?? {}, 'agentMandates.list filters', ['limit', 'cursor', 'status', 'parentMandateId']);
  const out = {};
  if (query.limit !== undefined) out.limit = toPageLimit(query.limit);
  const cursor = text(query.cursor, 'cursor', { max: MAX_CURSOR });
  if (cursor !== undefined) out.cursor = cursor;
  if (given(query.status)) out.status = oneOf(query.status, 'status', IDENTITY_AGENT_MANDATE_STATUSES);
  if (given(query.parentMandateId)) out.parentMandateId = toUuid(query.parentMandateId, 'parentMandateId');
  return out;
}

function toPageLimit(value) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_PAGE) throw fail(`limit must be an integer from 1 to ${MAX_PAGE}.`);
  return value;
}

/** Filters of `agentMandates.listSessions`: `limit` (1-100), `cursor`, `status` (`active`, `ended`, `expired`). */
function toSessionListQuery(filters) {
  const query = closed(filters ?? {}, 'agentMandates.listSessions filters', ['limit', 'cursor', 'status']);
  const out = {};
  if (query.limit !== undefined) out.limit = toPageLimit(query.limit);
  put(out, 'cursor', text(query.cursor, 'cursor', { max: MAX_CURSOR }));
  if (given(query.status)) out.status = oneOf(query.status, 'status', IDENTITY_AGENT_SESSION_STATUSES);
  return out;
}

/** Filters of `agentMandates.listReservations`: `limit` (1-100), `cursor`, `status` (`reserved`, `committed`, `released`, `expired`). */
function toReservationListQuery(filters) {
  const query = closed(filters ?? {}, 'agentMandates.listReservations filters', ['limit', 'cursor', 'status']);
  const out = {};
  if (query.limit !== undefined) out.limit = toPageLimit(query.limit);
  put(out, 'cursor', text(query.cursor, 'cursor', { max: MAX_CURSOR }));
  if (given(query.status)) out.status = oneOf(query.status, 'status', RESERVATION_FILTER_STATUSES);
  return out;
}

/**
 * Filters of `agents.listVerifications`: `limit` (1-100), `cursor`,
 * `classification`, `mandateId`, `action`, `recommendation`, `sessionId`,
 * `createdFrom`, `createdTo` (ISO 8601 or `Date`; `createdFrom` not after
 * `createdTo`).
 */
function toVerificationListQuery(filters) {
  const query = closed(filters ?? {}, 'agents.listVerifications filters', [
    'limit', 'cursor', 'classification', 'mandateId', 'action', 'recommendation', 'sessionId', 'createdFrom', 'createdTo',
  ]);
  const out = {};
  if (query.limit !== undefined) out.limit = toPageLimit(query.limit);
  put(out, 'cursor', text(query.cursor, 'cursor', { max: MAX_CURSOR }));
  if (given(query.classification)) out.classification = oneOf(query.classification, 'classification', IDENTITY_AGENT_CLASSIFICATIONS);
  if (given(query.mandateId)) out.mandateId = toMandateId(query.mandateId);
  put(out, 'action', text(query.action, 'action', { pattern: ACTION_CODE }));
  if (given(query.recommendation)) out.recommendation = oneOf(query.recommendation, 'recommendation', IDENTITY_AGENT_RECOMMENDATION_DECISIONS);
  if (given(query.sessionId)) out.sessionId = toSessionId(query.sessionId);
  put(out, 'createdFrom', toInstant(query.createdFrom, 'createdFrom', false));
  put(out, 'createdTo', toInstant(query.createdTo, 'createdTo', false));
  if (out.createdFrom !== undefined && out.createdTo !== undefined && Date.parse(out.createdFrom) > Date.parse(out.createdTo)) {
    throw fail('createdFrom cannot be after createdTo.');
  }
  return out;
}

/** A verification id: the `verificationId` of `agents.verify` (`agv_` + 32 lowercase hex). */
function toVerificationId(value) {
  if (typeof value !== 'string' || !VERIFICATION_ID.test(value.trim())) throw fail('verificationId has an invalid format.');
  return value.trim();
}

/** A confirmation key id: the `id` `agentConfirmationKeys.register` returned. */
function toConfirmationKeyId(value) {
  return toUuid(value, 'keyId');
}

function toSubject(value, field = 'subject') {
  const subject = closed(value ?? null, field, ['type', 'id']);
  if (subject.type !== 'account') throw fail(`${field}.type must be account.`);
  return { type: 'account', id: text(subject.id, `${field}.id`, { pattern: REFERENCE, max: 256, required: true }) };
}

/**
 * `publicKey` of a confirmation key: a public JWK. A private member (`d` …)
 * is refused; `kty` and `crv` must match `algorithm` (ES256: EC P-256 with
 * `x`, `y`; RS256: RSA with `n`, `e`; EdDSA: OKP Ed25519 with `x`).
 */
function toPublicKey(value, algorithm) {
  const jwk = closed(value ?? null, 'publicKey', IDENTITY_AGENT_CONFIRMATION_KEY_PUBLIC_KEY_FIELDS);
  const out = { kty: oneOf(jwk.kty, 'publicKey.kty', JWK_KEY_TYPES) };
  if (jwk.crv !== undefined) out.crv = oneOf(jwk.crv, 'publicKey.crv', JWK_CURVES);
  for (const member of ['x', 'y', 'n', 'e']) {
    put(out, member, base64url(jwk[member], `publicKey.${member}`, MAX_JWK_MEMBER, false));
  }
  put(out, 'alg', text(jwk.alg, 'publicKey.alg', { max: MAX_JWK_ALG }));
  if (jwk.use !== undefined) out.use = oneOf(jwk.use, 'publicKey.use', ['sig']);
  put(out, 'kid', text(jwk.kid, 'publicKey.kid', { max: MAX_JWK_KID }));
  const shape = JWK_SHAPES[algorithm];
  if (out.kty !== shape.kty || (shape.crv !== null && out.crv !== shape.crv)) throw fail(`publicKey does not match algorithm ${algorithm}.`);
  for (const member of shape.members) {
    if (out[member] === undefined) throw fail(`publicKey.${member} is required for ${algorithm}.`);
  }
  return out;
}

/**
 * Body of `POST /api/v1/identity/agent-confirmation-keys`:
 * `{ subject: { type: 'account', id }, credentialId, publicKey, algorithm,
 * rpId }`. `credentialId` is the passkey's raw id (base64url); `rpId` is the
 * domain the passkey belongs to, one of your registered domains.
 */
function toConfirmationKeyRegisterBody(request) {
  const body = closed(request ?? null, 'agentConfirmationKeys.register request', IDENTITY_AGENT_CONFIRMATION_KEY_REGISTER_FIELDS);
  const subject = toSubject(body.subject);
  const credentialId = base64url(body.credentialId, 'credentialId', MAX_CREDENTIAL_ID);
  const algorithm = oneOf(body.algorithm, 'algorithm', IDENTITY_AGENT_CONFIRMATION_ALGORITHMS);
  const publicKey = toPublicKey(body.publicKey, algorithm);
  const rpId = text(body.rpId, 'rpId', { max: MAX_RP_ID, required: true });
  return { subject, credentialId, publicKey, algorithm, rpId };
}

/**
 * Body of `POST /api/v1/identity/agent-confirmation-keys/query`: `{ subject,
 * status?, limit?, cursor? }`. The customer id travels in the body, never in
 * the URL.
 */
function toConfirmationKeyQuery(request) {
  const body = closed(request ?? null, 'agentConfirmationKeys.list request', ['subject', 'status', 'limit', 'cursor']);
  const out = { subject: toSubject(body.subject) };
  if (given(body.status)) out.status = oneOf(body.status, 'status', IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES);
  if (body.limit !== undefined) out.limit = toPageLimit(body.limit);
  put(out, 'cursor', text(body.cursor, 'cursor', { max: MAX_CURSOR }));
  return out;
}

/**
 * Body of `POST /api/v1/identity/agent-mandates/search`: `subjectRef`
 * (required, your customer id), `status?`, `issuerId?`, `limit?` (1-100),
 * `cursor?`. The customer id travels in the body, never in the URL; the error
 * never contains it.
 */
function toMandateSearchBody(request) {
  const body = closed(request ?? null, 'agentMandates.search request', IDENTITY_AGENT_MANDATE_SEARCH_FIELDS);
  const out = { subjectRef: reference(body.subjectRef, 'subjectRef', true) };
  if (given(body.status)) out.status = oneOf(body.status, 'status', IDENTITY_AGENT_MANDATE_STATUSES);
  put(out, 'issuerId', text(body.issuerId, 'issuerId', { pattern: AGENT_ID }));
  if (body.limit !== undefined) out.limit = toPageLimit(body.limit);
  put(out, 'cursor', text(body.cursor, 'cursor', { max: MAX_CURSOR }));
  return out;
}

/** Body of `agentMandates.revoke`: `{ reason? }` (at most 256 characters). */
function toRevokeBody(options) {
  const body = closed(options ?? {}, 'agentMandates.revoke options', ['reason']);
  const reason = text(body.reason, 'reason', { max: MAX_REASON });
  return reason === undefined ? {} : { reason };
}

/**
 * Body of `POST /api/v1/identity/agent-mandates/revoke-all`: exactly one of
 * `subjectRef` (your customer id; hashed by the server, never stored) or
 * `issuerId` (an agent publisher), plus `reason?` (at most 256 characters).
 * The error never contains the customer id.
 */
function toRevokeAllBody(request) {
  const body = closed(request ?? null, 'agentMandates.revokeAll request', IDENTITY_AGENT_REVOKE_ALL_FIELDS);
  const subjectRef = reference(body.subjectRef, 'subjectRef');
  const issuerId = text(body.issuerId, 'issuerId', { pattern: AGENT_ID });
  if ((subjectRef === undefined) === (issuerId === undefined)) throw fail('Exactly one of subjectRef or issuerId is required.');
  const out = subjectRef !== undefined ? { subjectRef } : { issuerId };
  put(out, 'reason', text(body.reason, 'reason', { max: MAX_REASON }));
  return out;
}

/**
 * Body of `PUT /api/v1/identity/agents/policy/emergency-stop`: `{ suspended,
 * reason? }`. `reason` (at most 256 characters) is required when turning the
 * stop on.
 */
function toEmergencyStopBody(request) {
  const body = closed(request ?? null, 'agents.setEmergencyStop request', IDENTITY_AGENT_EMERGENCY_STOP_FIELDS);
  const out = { suspended: boolean(body.suspended, 'suspended') };
  const reason = text(body.reason, 'reason', { max: MAX_REASON, required: out.suspended });
  if (reason !== undefined && reason.trim() !== '') out.reason = reason;
  else if (out.suspended) throw fail('reason is required.');
  return out;
}

/** An agent publisher id (`agent.issuerId` of a mandate): 1-128 of `A-Z a-z 0-9 . _ : / @ -`. */
function toIssuerId(value) {
  const issuerId = typeof value === 'string' ? value.trim() : value;
  return text(issuerId, 'issuerId', { pattern: AGENT_ID, required: true });
}

/** Query of `agents.getIssuerHistory`: `{ keyId? }` (a signing key id of the publisher, same format as `issuerId`). */
function toIssuerHistoryQuery(options) {
  const query = closed(options ?? {}, 'agents.getIssuerHistory options', ['keyId']);
  const keyId = text(query.keyId, 'keyId', { pattern: AGENT_ID });
  return keyId === undefined ? {} : { keyId };
}

/**
 * An agent endpoint domain, checked as the server does: a host name with an
 * optional port (`mcp.shop.example`, `api.shop.example:8443`); no scheme,
 * path, query, user info, whitespace, wildcard or IP address; at least two
 * labels of 1-63 `a-z 0-9 -` (not starting or ending with `-`), at most 253
 * characters, the last label not all digits; port 1-65535 without a leading
 * zero. Upper case and a trailing dot are accepted (the server lower-cases
 * them and drops `:443`). Returns the value as given.
 */
function toEndpointDomain(raw) {
  if (typeof raw !== 'string' || raw.trim().length === 0) throw fail('domain is required.');
  if (raw.length > MAX_DOMAIN_INPUT) throw fail(`domain is longer than ${MAX_DOMAIN_INPUT} characters.`);
  let value = raw.trim().toLowerCase();
  if (value.includes('://')) throw fail('domain must not have a scheme (https://).');
  if (/\s/.test(value)) throw fail('domain must not contain whitespace.');
  if (value.includes('*')) throw fail('domain must not be a wildcard.');
  if (value.includes('@')) throw fail('domain must not contain user info.');
  if (/[/?#]/.test(value)) throw fail('domain must not have a path, query or fragment.');
  if (value.startsWith('[')) throw fail('domain must be a host name, not an IP address.');
  const colon = value.lastIndexOf(':');
  if (colon !== -1) {
    const port = value.slice(colon + 1);
    value = value.slice(0, colon);
    if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535 || port.startsWith('0')) {
      throw fail('domain has an invalid port.');
    }
    if (value.includes(':')) throw fail('domain must be a host name, not an IP address.');
  }
  if (value.endsWith('.')) value = value.slice(0, -1);
  if (net.isIP(value) !== 0) throw fail('domain must be a host name, not an IP address.');
  const labels = value.split('.');
  if (value.length === 0 || value.length > MAX_DOMAIN_HOST || labels.length < 2
    || labels.some((label) => !DOMAIN_LABEL.test(label)) || /^[0-9]+$/.test(labels[labels.length - 1])) {
    throw fail('domain has an invalid host name.');
  }
  return raw;
}

/** Body of `POST /api/v1/identity/agents/endpoint-domains`: `{ domain }`. */
function toEndpointDomainBody(request) {
  const body = closed(request ?? null, 'agents.addEndpointDomain request', IDENTITY_AGENT_ENDPOINT_DOMAIN_FIELDS);
  return { domain: toEndpointDomain(body.domain) };
}

/** An endpoint domain id: the `id` of a listed or added domain. */
function toEndpointDomainId(value) {
  return toUuid(value, 'domainId');
}

/** A publisher directory entry id (`directoryId`): 1-64 of `a-z 0-9 . _ -`, starting with a letter or digit. */
function toDirectoryId(value) {
  const directoryId = typeof value === 'string' ? value.trim() : value;
  return text(directoryId, 'directoryId', { pattern: DIRECTORY_ID, required: true });
}

module.exports = {
  toVerifyBody,
  toCommitReservationBody,
  toConfirmReservationBody,
  toReleaseReservationBody,
  toReservationChallengeBody,
  toRecipientDisplay,
  toReservationId,
  toCreateMandateBody,
  toMandateChallengeBody,
  toMandateListQuery,
  toReservationListQuery,
  toRevokeBody,
  toMandateId,
  toConfirmation,
  toConfirmationKeyRegisterBody,
  toConfirmationKeyQuery,
  toConfirmationKeyId,
  toVerificationListQuery,
  toVerificationId,
  toSessionToken,
  toSessionId,
  toOpenSessionBody,
  toIntrospectSessionBody,
  toRefreshSessionBody,
  toEndSessionBody,
  toSessionListQuery,
  toVerifyInclude,
  toDelegationBody,
  toRevokeAllBody,
  toMandateSearchBody,
  toEmergencyStopBody,
  toIssuerId,
  toIssuerHistoryQuery,
  toEndpointDomain,
  toEndpointDomainBody,
  toEndpointDomainId,
  toDirectoryId,
};
