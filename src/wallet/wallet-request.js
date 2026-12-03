'use strict';

const net = require('node:net');
const { minor } = require('../money');
const { ConfigurationError } = require('../errors');
const { WALLET_IDEMPOTENCY_KEY_MAX, AMOUNT_PATTERN } = require('./wallet-values');

/**
 * Checks shared by the wallet merchant client and the wallet portal client.
 * Every check runs before anything leaves the process and fails with a
 * `ConfigurationError` that names the field, never its value (passwords and
 * codes included).
 */

function fillPath(template, params) {
  return template.replace(/:([A-Za-z]+)/g, (_, name) => {
    const value = params[name];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new ConfigurationError(`${name} is required.`);
    }
    return encodeURIComponent(value.trim());
  });
}

/**
 * The accepted query parameters of a route; unknown filters are refused,
 * `requiredQuery` must be present and `rules` are applied.
 */
function pickQuery(routeName, route, filters) {
  const allowed = route.query || [];
  const unknown = Object.keys(filters).filter((key) => !allowed.includes(key) && filters[key] !== undefined);
  if (unknown.length > 0) {
    throw new ConfigurationError(`${routeName} does not accept the filter(s) ${unknown.join(', ')}.`);
  }
  const picked = compact(Object.fromEntries(allowed.map((key) => [key, filters[key]])));
  const missing = (route.requiredQuery || []).filter((key) => picked[key] === undefined || picked[key] === '');
  if (missing.length > 0) {
    throw new ConfigurationError(`${routeName} requires ${missing.join(', ')}.`);
  }
  return route.rules ? applyRules(routeName, route.rules, picked) : picked;
}

/**
 * Applies per-field rules to the fields that are present:
 *   pattern  the string must match
 *   min/max  string length (UTF-16 code units, as the gateway counts)
 *   trim     the gateway trims the value; the trimmed value is checked and sent
 *   oneOf    one of the listed strings
 *   int      { min, max }: an integer (number or digit string), sent as a number
 *   list     { max, pattern }: an array of strings, sent comma-separated
 * Returns a copy with the values to send.
 */
function applyRules(routeName, rules, values) {
  const out = { ...values };
  for (const [field, rule] of Object.entries(rules)) {
    if (out[field] === undefined) continue;
    out[field] = checkRule(`${routeName}.${field}`, rule, out[field]);
  }
  return out;
}

function checkRule(label, rule, value) {
  if (rule.int) return checkInteger(label, rule.int, value);
  if (rule.list) return checkList(label, rule.list, value);
  if (typeof value !== 'string') throw new ConfigurationError(`${label} must be a string.`);
  const text = rule.trim ? value.trim() : value;
  if (rule.min !== undefined && text.length < rule.min) throw new ConfigurationError(`${label} must be at least ${rule.min} characters.`);
  if (rule.max !== undefined && text.length > rule.max) throw new ConfigurationError(`${label} must be at most ${rule.max} characters.`);
  if (rule.oneOf && !rule.oneOf.includes(text)) throw new ConfigurationError(`${label} must be one of ${rule.oneOf.join(', ')}.`);
  if (rule.pattern && !rule.pattern.test(text)) throw new ConfigurationError(`${label} has an invalid format.`);
  return text;
}

function checkInteger(label, { min, max }, value) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || (min !== undefined && number < min) || (max !== undefined && number > max)) {
    throw new ConfigurationError(`${label} must be an integer${min !== undefined ? ` ${min}` : ''}${max !== undefined ? `-${max}` : ''}.`);
  }
  return number;
}

function checkList(label, { max, pattern }, value) {
  const items = typeof value === 'string' ? value.split(',') : value;
  if (!Array.isArray(items) || items.length === 0 || (max !== undefined && items.length > max)) {
    throw new ConfigurationError(`${label} must be a list of 1-${max} values.`);
  }
  for (const item of items) {
    if (typeof item !== 'string' || (pattern && !pattern.test(item))) {
      throw new ConfigurationError(`${label} has an invalid value.`);
    }
  }
  return items.join(',');
}

/**
 * Minor units only. A number is accepted when it is a safe non-negative
 * integer and sent as its decimal string; a float is refused rather than
 * rounded.
 */
function requireAmount(label, value) {
  const text = minor(value, label);
  if (typeof text !== 'string' || !AMOUNT_PATTERN.test(text)) {
    throw new ConfigurationError(`${label} must be minor units as a digit string (e.g. "12550" for 125.50); got ${JSON.stringify(value)}.`);
  }
  return text;
}

/** The trimmed key, 1-`max` characters without control characters (or `pattern` when given). */
function requireIdempotencyKey(routeName, key, { max = WALLET_IDEMPOTENCY_KEY_MAX, pattern } = {}) {
  const value = typeof key === 'string' ? key.trim() : '';
  if (!value) {
    throw new ConfigurationError(`A stable Idempotency-Key is required for ${routeName}. Reuse the same key when retrying the same operation.`);
  }
  if (pattern) {
    if (!pattern.test(value)) throw new ConfigurationError(`Idempotency-Key for ${routeName} has an invalid format.`);
    return value;
  }
  if (value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ConfigurationError(`Idempotency-Key must be 1-${max} characters without control characters.`);
  }
  return value;
}

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null));
}

function unwrap(response) {
  return response && Object.prototype.hasOwnProperty.call(response, 'data') ? response.data : response;
}

/**
 * Wallet lists answer `{ items, nextCursor }` (operations: `{ operations,
 * nextCursor }`, with `items` and `pageInfo` added by the gateway).
 */
function toPage(response) {
  const data = unwrap(response) ?? {};
  const pageInfo = response?.pageInfo ?? data.pageInfo ?? {};
  const items = Array.isArray(data) ? data : firstArray(data);
  const nextCursor = data.nextCursor ?? pageInfo.nextCursor ?? null;
  return { items, nextCursor, hasMore: Boolean(pageInfo.hasMore ?? nextCursor), raw: data };
}

function firstArray(data) {
  if (Array.isArray(data.items)) return data.items;
  for (const value of Object.values(data)) if (Array.isArray(value)) return value;
  return [];
}

async function* paginate(fetchPage, filters) {
  let cursor = filters.cursor;
  do {
    const page = await fetchPage(cursor ? { ...filters, cursor } : filters);
    for (const item of page.items) yield item;
    cursor = page.nextCursor;
  } while (cursor);
}

/** `X-Lunixi-End-User-Ip`: the end user's IP as you saw it (IPv4 or IPv6), a signal only. */
function requireEndUserIp(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (net.isIP(text) === 0) throw new ConfigurationError('endUserIp must be an IPv4 or IPv6 address.');
  return text;
}

module.exports = {
  fillPath,
  pickQuery,
  applyRules,
  requireAmount,
  requireIdempotencyKey,
  compact,
  unwrap,
  toPage,
  paginate,
  requireEndUserIp,
};
