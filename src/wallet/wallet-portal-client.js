'use strict';

const { ApiError, ConfigurationError, WalletCustomerSessionError } = require('../errors');
const { WALLET_PORTAL_ROUTES, WALLET_PORTAL_AMOUNT_FIELDS } = require('./wallet-portal-values');
const { WalletCustomerSessionErrorCode: Code } = require('./wallet-values');
const {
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
} = require('./wallet-request');
const { toCustomerSessionError } = require('./wallet-customer-tokens');

const DEFAULT_REFRESH_SKEW_SECONDS = 30;
const CUSTOMER_KEY_MAX = 512;

/**
 * Wallet portal for one customer: `/api/portal/v1/wallet/me/*` (and the
 * wallet e-mail change, `/api/portal/v1/wallet/auth/email-change*`) with the
 * merchant-vouched session stored under `customerKey`
 * (`client.wallet.portal({ customerKey, tokenStore })`).
 *
 * Every call sends `Authorization: Bearer <accessToken>` and the Ed25519
 * signature of this client's key. The access token is refreshed when it
 * expires within `refreshSkewSeconds` (default 30) or when the gateway answers
 * 401 `AUTH_CUSTOMER_SESSION_INVALID` (the request is then sent once more with
 * the new token: it was refused before any work was done).
 *
 * Errors: `WalletCustomerSessionExpiredError` / `WalletCustomerRefreshReusedError`
 * (`sessionEnded`: the stored tokens are deleted; start a new session),
 * `WalletCustomerSessionBindingError` (signed with another key than the one
 * that opened the session), otherwise the gateway's `ApiError`.
 *
 * Money moves in two steps as on the merchant API: `initiateW2W` / `payQr`
 * return `{ operationId, integrityHash, nonce, otpRequired, stepUpRequired, … }`;
 * when a step-up is required, `startOperationStepUp(operationId, { password })`
 * sends a code bound to the operation and `verifyOperationStepUp(operationId,
 * { challengeId, code })` returns the single-use `trustedActionToken` for
 * `completeW2W` / `completeQrPay`.
 *
 * `endUserIp` (optional): the customer's IP as your server saw it (IPv4 or
 * IPv6), sent on every portal call as `X-Lunixi-End-User-Ip` — a signal for
 * 3-D Secure and fraud checks, never signed. Create the portal client per
 * request to send the current IP.
 */
class WalletPortalClient {
  constructor(api, tokens, { customerKey, tokenStore, refreshSkewSeconds = DEFAULT_REFRESH_SKEW_SECONDS, endUserIp } = {}) {
    if (typeof customerKey !== 'string' || customerKey.trim() === '' || customerKey.length > CUSTOMER_KEY_MAX) {
      throw new ConfigurationError(`customerKey must be a non-empty string of at most ${CUSTOMER_KEY_MAX} characters.`);
    }
    if (!tokenStore || ['get', 'set', 'delete'].some((name) => typeof tokenStore[name] !== 'function')) {
      throw new ConfigurationError('tokenStore must implement get(customerKey), set(customerKey, record) and delete(customerKey).');
    }
    if (!Number.isSafeInteger(refreshSkewSeconds) || refreshSkewSeconds < 0 || refreshSkewSeconds > 600) {
      throw new ConfigurationError('refreshSkewSeconds must be an integer 0-600.');
    }
    const ip = endUserIp === undefined || endUserIp === null ? undefined : requireEndUserIp(endUserIp);
    Object.defineProperties(this, {
      api: { value: api },
      tokens: { value: tokens },
      tokenStore: { value: tokenStore },
      customerKey: { value: customerKey, enumerable: true },
      refreshSkewSeconds: { value: refreshSkewSeconds, enumerable: true },
      endUserIp: { value: ip, enumerable: true },
    });
  }

  // ── Session record ─────────────────────────────────────────────────────

  /**
   * Stores the answer of `customerSessions.complete()` (or of a refresh you
   * made yourself) for this customer. Returns `{ sessionId, expiresAt,
   * refreshExpiresAt }` (epoch seconds).
   */
  async saveSession(issued) {
    const record = await this.tokens.save(this.customerKey, this.tokenStore, issued);
    return { sessionId: record.sessionId, expiresAt: record.expiresAt, refreshExpiresAt: record.refreshExpiresAt };
  }

  /** True when a session is stored whose refresh token has not expired. */
  async hasSession() {
    const record = await this.tokenStore.get(this.customerKey);
    return Boolean(record && Number.isFinite(record.refreshExpiresAt) && record.refreshExpiresAt > Math.floor(Date.now() / 1000));
  }

  /**
   * Deletes the stored tokens (your logout). It does not revoke anything at
   * the gateway; revoke this installation's access with
   * `client.wallet.customerSessions.revoke()`.
   */
  async forgetSession() {
    await this.tokenStore.delete(this.customerKey);
  }

  // ── Account ────────────────────────────────────────────────────────────

  /** Identity, program and wallet provisioning state. */
  async getMe() {
    return unwrap(await sendPortal(this, 'getMe'));
  }

  async getBalances() {
    return unwrap(await sendPortal(this, 'getBalances'));
  }

  async listWallets() {
    return unwrap(await sendPortal(this, 'listWallets'));
  }

  async getLimits({ operationType, currency } = {}) {
    return unwrap(await sendPortal(this, 'getLimits', { query: compact({ operationType, currency }) }));
  }

  /** Current and effective KYC level and what each level unlocks. */
  async getKycLevel() {
    return unwrap(await sendPortal(this, 'getKycLevel'));
  }

  // ── Operations ─────────────────────────────────────────────────────────

  /** `{ items, nextCursor, hasMore, raw }`; `statuses` may be an array. */
  async listOperations(filters = {}) {
    return toPage(await sendPortal(this, 'listOperations', { query: filters }));
  }

  async *iterateOperations(filters = {}) {
    yield* paginate((pageFilters) => this.listOperations(pageFilters), filters);
  }

  async getOperation(operationId) {
    return unwrap(await sendPortal(this, 'getOperation', { operationId }));
  }

  async getOperationReceipt(operationId) {
    return unwrap(await sendPortal(this, 'getOperationReceipt', { operationId }));
  }

  // ── Top-up ─────────────────────────────────────────────────────────────

  /**
   * Card top-up into one of the customer's accounts. Render the answer's form
   * or follow its 3-D Secure redirect; the wallet is credited when the card
   * payment completes.
   */
  async startCardTopup(request, idempotencyKey) {
    return unwrap(await sendPortal(this, 'startCardTopup', {}, request, idempotencyKey));
  }

  async getTopup(operationId) {
    return unwrap(await sendPortal(this, 'getTopup', { operationId }));
  }

  // ── Wallet-to-wallet transfer ──────────────────────────────────────────

  async quoteW2W(request) {
    return unwrap(await sendPortal(this, 'quoteW2W', {}, request));
  }

  async initiateW2W(request, idempotencyKey) {
    return unwrap(await sendPortal(this, 'initiateW2W', {}, request, idempotencyKey));
  }

  /** `{ integrityHash, nonce }` from `initiateW2W`, plus `otpCode` and/or `trustedActionToken`. */
  async completeW2W(operationId, request, idempotencyKey) {
    return unwrap(await sendPortal(this, 'completeW2W', { operationId }, request, idempotencyKey));
  }

  // ── Step-up (wallet password + operation code) ─────────────────────────

  /**
   * Checks the wallet password and sends a code bound to this operation (its
   * amount and beneficiary). The key (8-100 of `[A-Za-z0-9_-]`) is required.
   * Answer: `{ requiresOtp, otpPurpose, otpChallengeId, otpExpiresAt,
   * otpCodeLength, otpResendAvailableAt, destinationMasked }`.
   */
  async startOperationStepUp(operationId, body = {}, idempotencyKey) {
    return unwrap(await sendPortal(this, 'startOperationStepUp', { operationId }, body, idempotencyKey));
  }

  /** `{ operationId, trustedActionToken, expiresAt }`: the token is single-use and short-lived. */
  async verifyOperationStepUp(operationId, body = {}, idempotencyKey = undefined) {
    return unwrap(await sendPortal(this, 'verifyOperationStepUp', { operationId }, body, idempotencyKey));
  }

  // ── QR payment ─────────────────────────────────────────────────────────

  /**
   * Instant discount quote for a business dynamic QR before paying it: `{ quoteId, currency, amount,
   * discountTotal, payableAmount, expiresAt, discounts }`. `quoteId` is `null` when no campaign
   * applies; otherwise pass it to `payQr` as `priceQuoteId` within 2 minutes. A static QR is refused.
   */
  async priceQrPay(request) {
    return unwrap(await sendPortal(this, 'priceQrPay', {}, request));
  }

  /** Pays a scanned QR: `amount` only for a static QR; optional `priceQuoteId` from `priceQrPay`. */
  async payQr(request, idempotencyKey) {
    return unwrap(await sendPortal(this, 'payQr', {}, request, idempotencyKey));
  }

  /** `{ operationId, integrityHash, nonce }` from `payQr`, plus `otpCode` and/or `trustedActionToken`. */
  async completeQrPay(qrId, request, idempotencyKey) {
    return unwrap(await sendPortal(this, 'completeQrPay', { qrId }, request, idempotencyKey));
  }

  // ── Payment code (shown at the till) ───────────────────────────────────

  /** The plain code is only in this answer; a new code revokes the previous one. */
  async mintPaymentCode(currency) {
    return unwrap(await sendPortal(this, 'mintPaymentCode', {}, { currency }));
  }

  async revokePaymentCode() {
    return unwrap(await sendPortal(this, 'revokePaymentCode'));
  }

  // ── Loyalty, cashback, tier ────────────────────────────────────────────

  async listLoyaltyPrograms() {
    return unwrap(await sendPortal(this, 'listLoyaltyPrograms'));
  }

  async getLoyaltyBalance(loyaltyProgramId, { lotLimit } = {}) {
    return unwrap(await sendPortal(this, 'getLoyaltyBalance', { query: compact({ loyaltyProgramId, lotLimit }) }));
  }

  async getLoyaltyHistory(loyaltyProgramId, { limit } = {}) {
    return unwrap(await sendPortal(this, 'getLoyaltyHistory', { query: compact({ loyaltyProgramId, limit }) }));
  }

  /** Redeems points into a wallet account; the key (8-128 characters) is sent in the body. */
  async redeemLoyaltyPoints({ loyaltyProgramId, walletAccountId, points } = {}, idempotencyKey) {
    const key = requireIdempotencyKey('redeemLoyaltyPoints', idempotencyKey);
    return unwrap(await sendPortal(this, 'redeemLoyaltyPoints', {}, compact({ loyaltyProgramId, walletAccountId, points, idempotencyKey: key })));
  }

  async getCashback({ limit } = {}) {
    return unwrap(await sendPortal(this, 'getCashback', { query: compact({ limit }) }));
  }

  async getTier() {
    return unwrap(await sendPortal(this, 'getTier'));
  }

  // ── Phone verification (SMS) ───────────────────────────────────────────

  /**
   * Sends a code by SMS to the identity's phone. Answer: `{ phoneVerified:
   * false, challengeId, destinationMasked, deliveryChannel: 'SMS', expiresAt,
   * codeLength, resendAvailableAt }`, or `{ phoneVerified: true,
   * phoneVerifiedAt }` when it is already verified (no code is sent). 503
   * `AUTH_OTP_CHANNEL_UNAVAILABLE` while the SMS channel is off. The optional
   * key is 16-64 of `[A-Za-z0-9_-]`.
   */
  async startPhoneVerification(body = {}, idempotencyKey = undefined) {
    return unwrap(await sendPortal(this, 'startPhoneVerification', {}, body, idempotencyKey));
  }

  /** `{ phoneVerified: true, phoneVerifiedAt }`. Only the session that started it can complete it. */
  async completePhoneVerification(body = {}, idempotencyKey = undefined) {
    return unwrap(await sendPortal(this, 'completePhoneVerification', {}, body, idempotencyKey));
  }

  // ── Wallet e-mail change ───────────────────────────────────────────────

  /**
   * Starts changing the wallet's e-mail address (the address codes go to):
   * `{ newEmail, password, locale? }` — the wallet password is checked and a
   * code goes to the CURRENT address. The key (16-64 of `[A-Za-z0-9_-]`) is
   * required: a repeated start with the same key is the same request.
   * Answer: `{ changeId, phase: 'CURRENT', targetMasked, destinationMasked,
   * otpChallengeId, otpExpiresAt, otpCodeLength, otpResendAvailableAt,
   * expiresAt, reauthRequired }`.
   */
  async startEmailChange(body = {}, idempotencyKey) {
    return unwrap(await sendPortal(this, 'startEmailChange', {}, body, idempotencyKey));
  }

  /** The change request: `changeId`, `phase` (`CURRENT` | `NEW` | `COMPLETED` | `CANCELLED` | `EXPIRED`) and the masked addresses. */
  async getEmailChange(changeId) {
    return unwrap(await sendPortal(this, 'getEmailChange', { changeId }));
  }

  /** A new code to the address of the current phase: `{ locale? }`. */
  async resendEmailChange(changeId, body = {}) {
    return unwrap(await sendPortal(this, 'resendEmailChange', { changeId }, body));
  }

  /** `{ code, locale? }` — the code sent to the current address; then a code goes to the new address (`phase: 'NEW'`). */
  async verifyCurrentEmailChange(changeId, body = {}) {
    return unwrap(await sendPortal(this, 'verifyCurrentEmailChange', { changeId }, body));
  }

  /**
   * `{ code, locale? }` — the code sent to the new address. On success the
   * answer carries `reauthRequired: true`: the platform ends the customer's
   * sessions, so the stored tokens are deleted here and the customer signs in
   * again (`customerSessions.start()`; codes now go to the new address).
   */
  async completeEmailChange(changeId, body = {}) {
    const answer = unwrap(await sendPortal(this, 'completeEmailChange', { changeId }, body));
    if (answer && answer.reauthRequired === true) await this.tokenStore.delete(this.customerKey);
    return answer;
  }
}

/**
 * Sends one route of `WALLET_PORTAL_ROUTES` with the customer's bearer token
 * and the client's signature, checked before sending like the merchant wallet
 * routes. A 401 `AUTH_CUSTOMER_SESSION_INVALID` (access token expired or
 * rotated elsewhere) refreshes once and re-sends; if the fresh token is
 * refused too, the session was revoked: the record is deleted.
 */
async function sendPortal(client, routeName, params = {}, body = undefined, idempotencyKey = undefined) {
  const route = WALLET_PORTAL_ROUTES[routeName];
  const path = fillPath(route.path, params);
  const options = { stepUp: true };
  if (client.endUserIp) options.endUserIp = client.endUserIp;
  const query = params.query ? pickQuery(routeName, route, params.query) : undefined;
  if (query && Object.keys(query).length > 0) options.query = query;
  const hasBody = route.method === 'POST' && (route.required || route.optional);
  const payload = hasBody ? checkPortalBody(routeName, route, body ?? {}) : null;
  if (route.idempotencyKey) {
    options.idempotencyKey = requireIdempotencyKey(routeName, idempotencyKey, { pattern: route.idempotencyKeyPattern });
  } else if (idempotencyKey !== undefined && idempotencyKey !== null) {
    if (!route.idempotencyKeyOptional) throw new ConfigurationError(`${routeName} does not take an Idempotency-Key.`);
    options.idempotencyKey = requireIdempotencyKey(routeName, idempotencyKey, { pattern: route.idempotencyKeyPattern });
  }

  const { customerKey, tokenStore } = client;
  let token = await client.tokens.accessToken(customerKey, tokenStore, client.refreshSkewSeconds);
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await client.api.request(route.method, path, payload, { ...options, bearer: token });
    } catch (error) {
      const expired = error instanceof ApiError && error.statusCode === 401 && error.code === Code.CUSTOMER_SESSION_INVALID;
      if (expired && attempt === 0) {
        token = (await client.tokens.refresh(customerKey, tokenStore, token)).accessToken;
        continue;
      }
      const typed = toCustomerSessionError(error, { customerKey, sessionEnded: expired ? true : undefined });
      if (typed instanceof WalletCustomerSessionError && typed.sessionEnded) await tokenStore.delete(customerKey);
      throw typed;
    }
  }
}

function checkPortalBody(routeName, route, body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ConfigurationError(`${routeName} body must be an object.`);
  }
  let plain = compact(typeof body.toJSON === 'function' ? body.toJSON() : body);
  const allowed = new Set([...(route.required || []), ...(route.optional || [])]);
  const unknown = Object.keys(plain).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`${routeName} does not accept ${unknown.join(', ')} (the gateway rejects unknown fields).`);
  }
  const missing = (route.required || []).filter((key) => plain[key] === undefined || plain[key] === '');
  if (missing.length > 0) {
    throw new ConfigurationError(`${routeName} requires ${missing.join(', ')}.`);
  }
  if (route.rules) plain = applyRules(routeName, route.rules, plain);
  for (const field of route.passThrough || []) {
    if (plain[field] !== undefined && (typeof plain[field] !== 'object' || Array.isArray(plain[field]))) {
      throw new ConfigurationError(`${routeName}.${field} must be an object.`);
    }
  }
  for (const field of WALLET_PORTAL_AMOUNT_FIELDS) {
    if (plain[field] !== undefined) plain[field] = requireAmount(`${routeName}.${field}`, plain[field]);
  }
  return plain;
}

module.exports = { WalletPortalClient, DEFAULT_REFRESH_SKEW_SECONDS };
