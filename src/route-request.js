'use strict';

const { ConfigurationError } = require('./errors');
const { validateWireMoney } = require('./money');

/**
 * Request plumbing shared by the route-table clients (subscriptions, KYC,
 * identity, marketplace). Each product describes its routes in one table
 * (`<PRODUCT>_ROUTES` in its `-values.js`):
 *
 *   method, path     the HTTP method and path template (`:name` filled from arguments)
 *   stepUp           sent with the per-request Ed25519 signature
 *   idempotencyKey   'required' | 'optional' | 'none' (the `Idempotency-Key` header)
 *   required/optional  the body fields; anything else is refused before sending
 *   free             the body is an object the gateway validates (no field list)
 *   optionalBody     an empty body is sent as no body
 *   query            accepted query parameters; `anyQuery` accepts any scalar filter
 *
 * Every check runs before anything leaves the process and fails with a
 * `ConfigurationError` that names the field, never its value (card data and
 * document images included).
 *
 * A `null` body field is dropped, except the fields named in `nullFields`:
 * those are sent as an explicit `null` (a required one is then present).
 */
async function sendRoute(api, routes, name, { params = {}, query, body, idempotencyKey, nullFields = [] } = {}) {
  const route = routes[name];
  if (!route) throw new Error(`Unknown route ${name}.`);
  const path = fillPath(route.path, params);
  const key = checkIdempotencyKey(name, route.idempotencyKey || 'none', idempotencyKey);
  const filters = query === undefined ? undefined : pickQuery(name, route, query);
  const payload = buildBody(name, route, body, nullFields);
  const money = moneyContract(route.path);
  if (money) { validateWireMoney(payload); validateWireMoney(filters); }

  const options = {};
  if (route.stepUp) options.stepUp = true;
  if (filters && Object.keys(filters).length > 0) options.query = filters;
  if (key) options.idempotencyKey = key;
  const response = await api.request(route.method, path, payload, options);
  if (money) validateWireMoney(response);
  return response;
}

/** The subscription and marketplace contracts carry money members (canonical minor-unit strings). */
function moneyContract(path) {
  return /^\/api\/v1\/(?:subscriptions|marketplace)(?:\/|$)/.test(path);
}

function fillPath(template, params) {
  return template.replace(/:([A-Za-z]+)/g, (_, name) => encodeURIComponent(requireText(params[name], name)));
}

function buildBody(name, route, body, nullFields = []) {
  if (route.required || route.optional) {
    const object = toPlainObject(name, body ?? {});
    const explicitNull = nullFields.filter((key) => Object.prototype.hasOwnProperty.call(object, key) && object[key] === null);
    const required = (route.required || []).filter((key) => !explicitNull.includes(key));
    const plain = fields(name, object, required, route.optional || []);
    for (const key of explicitNull) plain[key] = null;
    return route.optionalBody && Object.keys(plain).length === 0 ? null : plain;
  }
  if (route.free) {
    const plain = compact(toPlainObject(name, body ?? {}));
    return route.optionalBody && Object.keys(plain).length === 0 ? null : plain;
  }
  if (body !== undefined && body !== null) throw new ConfigurationError(`${name} takes no body.`);
  return null;
}

function toPlainObject(label, value) {
  const plain = value && typeof value.toJSON === 'function' ? value.toJSON() : value;
  if (plain === null || typeof plain !== 'object' || Array.isArray(plain)) {
    throw new ConfigurationError(`${label} body must be an object.`);
  }
  return plain;
}

/** Keeps the allowed fields of an object; an unknown field or a missing required one is an error. */
function fields(label, object, required, optional) {
  const plain = compact(object);
  const allowed = new Set([...required, ...optional]);
  const unknown = Object.keys(plain).filter((key) => !allowed.has(key));
  if (unknown.length > 0) throw new ConfigurationError(`${label} does not accept ${unknown.join(', ')}.`);
  const missing = required.filter((key) => !present(plain[key]));
  if (missing.length > 0) throw new ConfigurationError(`${label} requires ${missing.join(', ')}.`);
  return plain;
}

function pickQuery(name, route, filters) {
  if (filters === null || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new ConfigurationError(`${name} filters must be an object.`);
  }
  const given = compact(filters);
  if (!route.anyQuery) {
    const allowed = route.query || [];
    const unknown = Object.keys(given).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
      throw new ConfigurationError(`${name} does not accept the filter(s) ${unknown.join(', ')}${allowed.length > 0 ? `; it takes ${allowed.join(', ')}` : ''}.`);
    }
  }
  const out = {};
  for (const [key, value] of Object.entries(given)) {
    if (value === '') continue;
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new ConfigurationError(`${name} filter ${key} must be a string, number or boolean.`);
    }
    out[key] = typeof value === 'boolean' ? String(value) : value;
  }
  return out;
}

function checkIdempotencyKey(name, rule, key) {
  if (key === undefined || key === null) {
    if (rule === 'required') {
      throw new ConfigurationError(`A stable Idempotency-Key is required for ${name}. Reuse the same key when retrying the same operation.`);
    }
    return null;
  }
  if (rule === 'none') throw new ConfigurationError(`${name} does not take an Idempotency-Key.`);
  if (typeof key !== 'string' || key.trim() === '') throw new ConfigurationError(`The Idempotency-Key of ${name} must be a non-empty string.`);
  return key.trim();
}

/** A request object's own `idempotencyKey` or the argument (both given: they must agree). */
function idempotencyKeyOf(name, request, key) {
  const own = request && typeof request === 'object' && typeof request.idempotencyKey === 'string' && request.idempotencyKey.trim() !== ''
    ? request.idempotencyKey.trim()
    : null;
  const given = typeof key === 'string' && key.trim() !== '' ? key.trim() : null;
  if (own && given && own !== given) {
    throw new ConfigurationError(`${name}: the request's idempotencyKey and the idempotencyKey argument differ.`);
  }
  return given || own;
}

function checkValue(field, allowed, value) {
  if (!allowed.includes(value)) {
    throw new ConfigurationError(`${field} must be one of ${allowed.join(', ')}; got ${JSON.stringify(value)}.`);
  }
  return value;
}

function requireText(value, field) {
  if (typeof value !== 'string' || value.trim() === '') throw new ConfigurationError(`${field} is required.`);
  return value.trim();
}

function optionalText(value, field) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new ConfigurationError(`${field} must be a string.`);
  return value;
}

function plainObject(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ConfigurationError(`${field} must be an object.`);
  }
  return value;
}

function present(value) {
  if (value === undefined || value === null || value === '') return false;
  return !Array.isArray(value) || value.length > 0;
}

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null));
}

/** The envelope's `data` (the answer itself when there is none). */
function unwrap(response) {
  return response && typeof response === 'object' && Object.prototype.hasOwnProperty.call(response, 'data') ? response.data : response;
}

/** Answers that put their fields at the envelope root and/or under `data`: both, merged. */
function mergeRoot(response) {
  if (!response || typeof response !== 'object') return {};
  const data = response.data && typeof response.data === 'object' && !Array.isArray(response.data) ? response.data : {};
  const { data: _ignored, ...root } = response;
  return { ...root, ...data };
}

/**
 * A list answer as `{ items, <tokenName>, hasMore, totalCount, raw }`. Reads
 * every list shape in use: `data` as the row array, `data.items` /
 * `operations` / `rows`, the cursor in `pageInfo` (a `pageInfo` without one
 * is the last page), `nextCursor` or `nextPageToken` (in `data` or at the
 * root). The cursor is opaque: send it back unchanged.
 */
function toPage(response, tokenName = 'nextCursor') {
  const data = unwrap(response);
  const container = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const rows = Array.isArray(data) ? data : ['items', 'operations', 'rows'].map((key) => container[key]).find(Array.isArray) || [];
  const root = response && typeof response === 'object' ? response : {};
  const pageInfo = [container.pageInfo, root.pageInfo].find((entry) => entry && typeof entry === 'object') || null;
  let token = null;
  if (pageInfo && (text(pageInfo.nextCursor) || text(pageInfo.endCursor))) {
    token = text(pageInfo.nextCursor) || text(pageInfo.endCursor);
  } else if (!(pageInfo && ('nextCursor' in pageInfo || 'endCursor' in pageInfo))) {
    token = [container.nextCursor, container.nextPageToken, root.nextPageToken, root.nextCursor].map(text).find(Boolean) || null;
  }
  const total = [pageInfo?.totalCount, container.totalCount, container.total].find((value) => typeof value === 'number');
  return {
    items: rows.filter((row) => row && typeof row === 'object'),
    [tokenName]: token,
    hasMore: typeof pageInfo?.hasMore === 'boolean' ? pageInfo.hasMore : token !== null,
    totalCount: total === undefined ? null : total,
    raw: data,
  };
}

function text(value) {
  return typeof value === 'string' && value !== '' ? value : null;
}

module.exports = {
  sendRoute,
  idempotencyKeyOf,
  checkValue,
  requireText,
  optionalText,
  plainObject,
  compact,
  unwrap,
  mergeRoot,
  toPage,
};
