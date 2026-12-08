'use strict';

const crypto = require('crypto');
const { ConfigurationError } = require('../errors');

/**
 * `argumentsDigest(value)`: `"sha256:" + lowercase hex` of SHA-256 over the
 * UTF-8 bytes of the canonical JSON of `value`. Send it as `argumentsDigest`
 * to `agents.verify` (with `reserve: true`) and again to
 * `agents.commitReservation`: the reservation is bound to the exact tool
 * arguments.
 *
 * Canonical JSON is RFC 8785 restricted to integers: object members sorted by
 * key in UTF-16 code-unit order, no whitespace, strings escaped as in RFC 8785
 * (only `"`, `\` and control characters below U+0020; everything else as raw
 * UTF-8), `true` / `false` / `null`, and integers with a magnitude of at most
 * 9007199254740991 written in plain decimal.
 *
 * A fraction, a number beyond that range, `NaN` / `Infinity`, `undefined`,
 * a bigint, a function, a symbol, a string with a lone surrogate and any object
 * that is not a plain object or an array (`Date`, `Map` …) throw
 * `ConfigurationError`: pass amounts and decimals as strings (`"12.50"`,
 * `"12500"`).
 */

const MAX_SAFE = 9007199254740991;
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
const ADVICE = 'pass amounts and decimals as strings.';

function refuse(what) {
  return new ConfigurationError(`argumentsDigest cannot encode ${what}; ${ADVICE}`);
}

const SHORT_ESCAPES = { 0x08: '\\b', 0x09: '\\t', 0x0a: '\\n', 0x0c: '\\f', 0x0d: '\\r' };

function canonicalString(value) {
  if (LONE_SURROGATE.test(value)) throw refuse('a string that is not valid Unicode');
  let out = '"';
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit === 0x22) out += '\\"';
    else if (unit === 0x5c) out += '\\\\';
    else if (unit < 0x20) out += SHORT_ESCAPES[unit] || `\\u${unit.toString(16).padStart(4, '0')}`;
    else out += value[index];
  }
  return `${out}"`;
}

function canonicalNumber(value) {
  if (!Number.isFinite(value)) throw refuse('NaN or an infinite number');
  if (!Number.isInteger(value)) throw refuse('a non-integer number');
  if (Math.abs(value) > MAX_SAFE) throw refuse('an integer beyond 9007199254740991');
  return Object.is(value, -0) ? '0' : String(value);
}

function isPlainObject(value) {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonical(value, seen) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      return canonicalNumber(value);
    case 'string':
      return canonicalString(value);
    case 'object':
      break;
    default:
      throw refuse(`a value of type ${typeof value}`);
  }
  if (seen.has(value)) throw refuse('a circular structure');
  seen.add(value);
  let out;
  if (Array.isArray(value)) {
    out = `[${Array.from(value, (entry) => canonical(entry, seen)).join(',')}]`;
  } else if (isPlainObject(value)) {
    // Default string comparison of JavaScript is UTF-16 code-unit order.
    const keys = Object.keys(value).sort();
    out = `{${keys.map((key) => `${canonicalString(key)}:${canonical(value[key], seen)}`).join(',')}}`;
  } else {
    throw refuse('an object that is not a plain object or an array');
  }
  seen.delete(value);
  return out;
}

/** The canonical JSON text `argumentsDigest` hashes. */
function canonicalArgumentsJson(value) {
  return canonical(value, new Set());
}

/** `"sha256:<64 lowercase hex>"` of the canonical JSON of `value`. */
function argumentsDigest(value) {
  const hex = crypto.createHash('sha256').update(canonicalArgumentsJson(value), 'utf8').digest('hex');
  return `sha256:${hex}`;
}

module.exports = { argumentsDigest, canonicalArgumentsJson };
