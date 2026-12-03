'use strict';

const {
  ApiError,
  ConfigurationError,
  ServiceUnavailableError,
  WalletCustomerSessionError,
  WalletCustomerSessionBindingError,
  WalletCustomerRefreshReusedError,
  WalletCustomerSessionExpiredError,
  WalletCustomerSessionNotIssuedError,
  WalletCustomerRevokeIncompleteError,
  WalletCustomerUpstreamError,
} = require('../errors');
const { WalletCustomerSessionErrorCode: Code } = require('./wallet-values');

/**
 * Customer session tokens of the merchant-vouched wallet session.
 *
 * Token store contract (`tokenStore` of `client.wallet.portal()`), one record
 * per customer key, every method may return a promise:
 *
 *   get(customerKey)          → record | null
 *   set(customerKey, record)  → void
 *   delete(customerKey)       → void
 *   withLock?(customerKey, fn) → fn's result, run while holding a lock that
 *                               other processes sharing the store respect
 *
 * record = { accessToken, refreshToken, sessionId, expiresAt, refreshExpiresAt }
 * (`expiresAt` / `refreshExpiresAt`: epoch seconds). The tokens are secrets:
 * encrypt them at rest. Each portal call and each refresh must also carry the
 * signature of the key that opened the session, so a leaked token alone does
 * not open the wallet; keep them encrypted all the same.
 *
 * Refresh is single-flight per customer key inside this process. Implement
 * `withLock` when several processes or servers share the store (PHP-FPM
 * workers, a cluster): a refresh token sent twice revokes the whole session
 * (401 `AUTH_REFRESH_REUSED`).
 */
class InMemoryWalletCustomerTokenStore {
  constructor() {
    this.records = new Map();
  }

  get(customerKey) {
    const record = this.records.get(customerKey);
    return record ? { ...record } : null;
  }

  set(customerKey, record) {
    this.records.set(customerKey, { ...record });
  }

  delete(customerKey) {
    this.records.delete(customerKey);
  }
}

/** Codes after which the session cannot be used any more (start a new one). */
const SESSION_ENDED_CODES = new Set([
  Code.SESSION_EXPIRED,
  Code.REFRESH_INVALID,
  Code.CUSTOMER_REAUTH_REQUIRED,
  Code.DEVICE_REVERIFY_REQUIRED,
]);
const BINDING_CODES = new Set([Code.SESSION_BINDING_MISMATCH, Code.SESSION_BINDING_REQUIRED]);

/** How long to wait for another process's refresh (gateway lock: 5 s). */
const REFRESH_IN_PROGRESS_WAITS_MS = Object.freeze([250, 500, 1000, 1500]);

/**
 * Turns a gateway error of a customer session route or portal call into the
 * typed session error; other errors are returned unchanged.
 */
function toCustomerSessionError(error, { customerKey = null, sessionEnded } = {}) {
  if (error instanceof WalletCustomerSessionError || error instanceof WalletCustomerSessionNotIssuedError
      || error instanceof WalletCustomerRevokeIncompleteError) {
    if (customerKey !== null && error.customerKey === null && error instanceof WalletCustomerSessionError) error.customerKey = customerKey;
    return error;
  }
  if (!(error instanceof ApiError)) return error;
  const options = {
    statusCode: error.statusCode,
    code: error.code,
    response: error.response,
    requestId: error.requestId,
    cause: error,
    customerKey,
  };
  if (error.code === Code.SESSION_NOT_ISSUED || error.code === Code.REVOKE_INCOMPLETE) {
    const Typed = error.code === Code.SESSION_NOT_ISSUED ? WalletCustomerSessionNotIssuedError : WalletCustomerRevokeIncompleteError;
    return new Typed(error.message, {
      ...options,
      retryAfter: error instanceof ServiceUnavailableError ? error.retryAfter : null,
      quota: error instanceof ServiceUnavailableError ? error.quota : null,
    });
  }
  if (error.code === Code.UPSTREAM_ERROR) return new WalletCustomerUpstreamError(error.message, { ...options, sessionEnded: false });
  if (BINDING_CODES.has(error.code)) return new WalletCustomerSessionBindingError(error.message, { ...options, sessionEnded: false });
  if (error.code === Code.REFRESH_REUSED) return new WalletCustomerRefreshReusedError(error.message, { ...options, sessionEnded: true });
  if (SESSION_ENDED_CODES.has(error.code) || sessionEnded === true) {
    return new WalletCustomerSessionExpiredError(error.message, { ...options, sessionEnded: true });
  }
  return error;
}

/**
 * The stored record of a complete / refresh answer:
 * `{ accessToken, refreshToken, sessionId, expiresAt, refreshExpiresAt }`.
 */
function sessionRecord(issued, previous = null, now = nowSeconds()) {
  const data = issued && typeof issued === 'object' ? issued : {};
  const expiresIn = Number(data.expiresIn);
  const refreshExpiresAt = Number(data.refreshExpiresAt);
  if (typeof data.accessToken !== 'string' || !data.accessToken.startsWith('at_cust_')
      || typeof data.refreshToken !== 'string' || !data.refreshToken.startsWith('at_custr_')
      || !Number.isFinite(expiresIn) || expiresIn <= 0 || !Number.isFinite(refreshExpiresAt)) {
    throw new ApiError('The customer session answer did not carry customer tokens.', { response: null });
  }
  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    sessionId: typeof data.sessionId === 'string' ? data.sessionId : previous?.sessionId ?? null,
    expiresAt: now + Math.floor(expiresIn),
    refreshExpiresAt: Math.floor(refreshExpiresAt),
  };
}

/**
 * Hands out a usable access token per customer and refreshes it, one refresh
 * at a time per customer key (every portal client of one `LunixiClient` shares
 * this lock).
 */
class WalletCustomerTokens {
  constructor(customerSessions, { sleep = defaultSleep, clock = nowSeconds } = {}) {
    this.customerSessions = customerSessions;
    this.inflight = new Map();
    this.sleep = sleep;
    this.clock = clock;
  }

  /** The stored record; a missing session is `WalletCustomerSessionExpiredError` (`statusCode` 0). */
  async read(customerKey, store) {
    const record = await store.get(customerKey);
    if (record === null || record === undefined) throw missingSession(customerKey);
    if (typeof record !== 'object' || typeof record.accessToken !== 'string' || typeof record.refreshToken !== 'string'
        || !Number.isFinite(record.expiresAt) || !Number.isFinite(record.refreshExpiresAt)) {
      throw new ConfigurationError('tokenStore.get() returned a record without accessToken, refreshToken, expiresAt and refreshExpiresAt.');
    }
    return record;
  }

  async save(customerKey, store, issued) {
    const record = sessionRecord(issued, null, this.clock());
    await store.set(customerKey, record);
    return record;
  }

  /** An access token valid for at least `skewSeconds` more; refreshed first otherwise. */
  async accessToken(customerKey, store, skewSeconds) {
    const record = await this.read(customerKey, store);
    if (record.expiresAt - skewSeconds > this.clock()) return record.accessToken;
    return (await this.refresh(customerKey, store, record.accessToken)).accessToken;
  }

  /**
   * Refreshes the customer's session once, however many calls ask at the same
   * time. `staleAccessToken` is the token the caller found unusable: when the
   * store already holds another, unexpired one (refreshed meanwhile, here or
   * by another process), that one is used and no refresh is sent.
   */
  refresh(customerKey, store, staleAccessToken) {
    const running = this.inflight.get(customerKey);
    if (running) return running;
    const task = this.locked(customerKey, store, () => this.rotate(customerKey, store, staleAccessToken))
      .finally(() => this.inflight.delete(customerKey));
    this.inflight.set(customerKey, task);
    return task;
  }

  locked(customerKey, store, work) {
    return typeof store.withLock === 'function' ? Promise.resolve(store.withLock(customerKey, work)) : work();
  }

  async rotate(customerKey, store, staleAccessToken) {
    const current = await this.read(customerKey, store);
    const now = this.clock();
    if (current.accessToken !== staleAccessToken && current.expiresAt > now) return current;
    if (current.refreshExpiresAt <= now) {
      await store.delete(customerKey);
      throw missingSession(customerKey, 'The customer session has expired; start a new session.');
    }
    let issued;
    try {
      issued = await this.customerSessions.refresh(current.refreshToken);
    } catch (error) {
      if (error instanceof ApiError && error.code === Code.REFRESH_IN_PROGRESS) {
        return this.awaitOtherRefresh(customerKey, store, current.refreshToken, error);
      }
      const typed = toCustomerSessionError(error, { customerKey });
      if (typed instanceof WalletCustomerSessionError && typed.sessionEnded) await store.delete(customerKey);
      throw typed;
    }
    const record = sessionRecord(issued, current, this.clock());
    await store.set(customerKey, record);
    return record;
  }

  /**
   * Another process holds the gateway's refresh lock for this session. Never
   * re-send the same refresh token (it may already be rotated, which would
   * revoke the session): wait for the other process to store the new tokens.
   */
  async awaitOtherRefresh(customerKey, store, oldRefreshToken, error) {
    for (const wait of REFRESH_IN_PROGRESS_WAITS_MS) {
      await this.sleep(wait);
      const record = await store.get(customerKey);
      if (record && record.refreshToken !== oldRefreshToken && Number.isFinite(record.expiresAt) && record.expiresAt > this.clock()) {
        return record;
      }
    }
    throw new WalletCustomerSessionError('Another refresh of this customer session is in progress; retry shortly.', {
      statusCode: error.statusCode,
      code: error.code,
      response: error.response,
      requestId: error.requestId,
      cause: error,
      customerKey,
      sessionEnded: false,
    });
  }
}

function missingSession(customerKey, message = 'No customer session is stored for this customer; start a new session.') {
  return new WalletCustomerSessionExpiredError(message, { statusCode: 0, code: null, customerKey, sessionEnded: true });
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  InMemoryWalletCustomerTokenStore,
  WalletCustomerTokens,
  toCustomerSessionError,
  sessionRecord,
  REFRESH_IN_PROGRESS_WAITS_MS,
};
