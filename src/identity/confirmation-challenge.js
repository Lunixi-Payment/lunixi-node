'use strict';

const crypto = require('crypto');
const { ConfigurationError } = require('../errors');
const { canonicalArgumentsJson } = require('./arguments-digest');
const {
  IDENTITY_AGENT_CONFIRMATION_CONTEXT_TYPE,
  IDENTITY_AGENT_CONFIRMATION_CONTEXT_VERSION,
} = require('./identity-values');

/**
 * The derived challenge of a reservation confirmation
 * (`agents.createReservationConfirmationChallenge`), checked on your side.
 *
 *   contextDigest = lowercase hex of SHA-256 over the UTF-8 canonical JSON of
 *                   `context` (keys sorted, no whitespace: the same canonical
 *                   JSON as `argumentsDigest()`; the context holds only
 *                   strings, null and the integer `v`)
 *   challenge     = base64url (no padding) of SHA-256(serverNonce bytes (32)
 *                   || contextDigest bytes (32))
 *
 * `verifyConfirmationChallenge(answer)` recomputes both from the answer's
 * `serverNonce` and `context` and compares them with its `contextDigest` and
 * `challenge` in constant time. A `true` result means the challenge your user
 * signs with the passkey is bound to exactly this context (the hold, its
 * amount, currency, action, recipient hash, arguments digest, agent publisher,
 * agent key and expiry). It does not say the context is the one you expected:
 * compare `context` with your own call as well (reservation id, amount,
 * currency, action, arguments digest).
 */

const SERVER_NONCE = /^[A-Za-z0-9_-]{43}$/;
const CONTEXT_DIGEST = /^[0-9a-f]{64}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const NONCE_BYTES = 32;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The 32 bytes of a server nonce (base64url, canonical), or null. */
function nonceBytes(serverNonce) {
  if (typeof serverNonce !== 'string' || !SERVER_NONCE.test(serverNonce)) return null;
  const bytes = Buffer.from(serverNonce, 'base64url');
  return bytes.length === NONCE_BYTES && bytes.toString('base64url') === serverNonce ? bytes : null;
}

/** A context the SDK can verify: `typ` and `v` known, every other member a string or null. */
function isVerifiableContext(context) {
  if (!isPlainObject(context)) return false;
  if (context.typ !== IDENTITY_AGENT_CONFIRMATION_CONTEXT_TYPE || context.v !== IDENTITY_AGENT_CONFIRMATION_CONTEXT_VERSION) return false;
  return Object.entries(context).every(([key, value]) => key === 'v' || value === null || typeof value === 'string');
}

function digestOf(context) {
  return crypto.createHash('sha256').update(canonicalArgumentsJson(context), 'utf8').digest('hex');
}

function challengeOf(nonce, contextDigest) {
  return crypto.createHash('sha256').update(Buffer.concat([nonce, Buffer.from(contextDigest, 'hex')])).digest('base64url');
}

/** Constant-time equality of two strings (the lengths are compared after the digests). */
function sameText(left, right) {
  const a = crypto.createHash('sha256').update(left, 'utf8').digest();
  const b = crypto.createHash('sha256').update(right, 'utf8').digest();
  return crypto.timingSafeEqual(a, b) && left.length === right.length;
}

/**
 * `contextDigest` of a confirmation context: lowercase hex of SHA-256 over
 * its canonical JSON. Throws `ConfigurationError` for a value that is not a
 * plain object or that canonical JSON cannot encode.
 */
function confirmationContextDigest(context) {
  if (!isPlainObject(context)) throw new ConfigurationError('confirmationContextDigest takes the context object of the challenge answer.');
  return digestOf(context);
}

/**
 * `challenge` derived from a server nonce (base64url of 32 bytes) and a
 * context digest (64 lowercase hex). Throws `ConfigurationError` for a
 * malformed input (the error never contains the value).
 */
function deriveConfirmationChallenge(serverNonce, contextDigest) {
  const nonce = nonceBytes(serverNonce);
  if (!nonce) throw new ConfigurationError('serverNonce must be the base64url of 32 bytes.');
  if (typeof contextDigest !== 'string' || !CONTEXT_DIGEST.test(contextDigest)) {
    throw new ConfigurationError('contextDigest must be 64 lowercase hex characters.');
  }
  return challengeOf(nonce, contextDigest);
}

/**
 * True when the challenge answer is consistent: `challenge` is derived from
 * `serverNonce` and the digest of `context`, and `contextDigest` (when
 * present) is that digest. `answer`: `{ serverNonce, context, challenge,
 * contextDigest? }` (the answer of
 * `agents.createReservationConfirmationChallenge` as returned). Anything
 * malformed, a context whose `typ` is not `agent_confirmation_context` or
 * whose `v` is not 1, or an answer without `serverNonce` / `context` (a
 * challenge that is not derived) answers false. Throws `ConfigurationError`
 * only when `answer` is not an object.
 */
function verifyConfirmationChallenge(answer) {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) {
    throw new ConfigurationError('verifyConfirmationChallenge takes the challenge answer { serverNonce, context, challenge, contextDigest? }.');
  }
  const nonce = nonceBytes(answer.serverNonce);
  if (!nonce || !isVerifiableContext(answer.context)) return false;
  if (typeof answer.challenge !== 'string' || !CHALLENGE.test(answer.challenge)) return false;
  if (answer.contextDigest !== undefined && (typeof answer.contextDigest !== 'string' || !CONTEXT_DIGEST.test(answer.contextDigest))) {
    return false;
  }
  let digest;
  try {
    digest = digestOf(answer.context);
  } catch {
    return false;
  }
  const digestMatches = answer.contextDigest === undefined || sameText(digest, answer.contextDigest);
  const challengeMatches = sameText(challengeOf(nonce, digest), answer.challenge);
  return digestMatches && challengeMatches;
}

module.exports = { confirmationContextDigest, deriveConfirmationChallenge, verifyConfirmationChallenge };
