'use strict';

/**
 * Identity (device and account-linking signals) — `/api/v1/identity/*`.
 *
 * `IDENTITY_ROUTES` describes every route the SDK calls. The surface is
 * bearer-only; the browser fingerprint SDK uses the publishable key
 * (`/identity/sdk/init`), which is not here.
 */

const freeze = (value) => Object.freeze(value);

const LIVE = '/api/v1/identity/live-sessions';

/** Body of `analyze` / `analyzeSync`; the nested objects are forwarded as given. */
const IDENTITY_ANALYZE_FIELDS = freeze([
  'subjectType', 'subjectId', 'productContext', 'integrationMode', 'customer', 'device',
  'session', 'source', 'account', 'metadata', 'paymentId',
]);

const route = (method, path, extra = {}) => freeze({ method, path, stepUp: false, idempotencyKey: 'none', ...extra });

/** @type {Readonly<Record<string, object>>} */
const IDENTITY_ROUTES = freeze({
  analyzeSync: route('POST', `${LIVE}/analyze-sync`, { optional: IDENTITY_ANALYZE_FIELDS }),
  analyze: route('POST', `${LIVE}/analyze`, { optional: IDENTITY_ANALYZE_FIELDS }),
  accountLinks: route('GET', `${LIVE}/:traceId/account-links`),
  getSession: route('GET', `${LIVE}/:traceId`),
  relatedSessions: route('GET', `${LIVE}/:traceId/related-sessions`, { query: ['limit'] }),
  timeline: route('GET', `${LIVE}/:traceId/timeline`),
  topSources: route('GET', `${LIVE}/top-sources`, { query: ['days', 'limit'] }),
  listSessions: route('GET', LIVE, { query: ['fingerprintId', 'deviceId', 'paymentId', 'limit'] }),
});

/**
 * True when the device of an `accountLinks()` answer is shared by at least
 * `threshold` accounts, counting the current one (`linkedAccounts` excludes
 * it). With the default 2, a second account on the device trips it.
 */
function isIdentityDeviceShared(accountLinks, threshold = 2) {
  const linked = accountLinks && Array.isArray(accountLinks.linkedAccounts) ? accountLinks.linkedAccounts.length : 0;
  return linked + 1 >= Math.max(2, threshold);
}

/** The distinct `linkReasons` of an `accountLinks()` answer's sessions (`same_device_cluster`, `same_fingerprint`, …). */
function identityLinkReasons(accountLinks) {
  const sessions = accountLinks && Array.isArray(accountLinks.sessions) ? accountLinks.sessions : [];
  const reasons = new Set();
  for (const session of sessions) {
    if (session && Array.isArray(session.linkReasons)) session.linkReasons.forEach((reason) => reasons.add(String(reason)));
  }
  return [...reasons];
}

module.exports = {
  IDENTITY_ANALYZE_FIELDS,
  IDENTITY_ROUTES,
  isIdentityDeviceShared,
  identityLinkReasons,
};
