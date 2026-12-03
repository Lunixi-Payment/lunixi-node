'use strict';

class LunixiError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = this.constructor.name;
    this.cause = options.cause;
  }
}

class ConfigurationError extends LunixiError {}
class SignatureError extends LunixiError {}

class ApiError extends LunixiError {
  constructor(message, options = {}) {
    super(message, options);
    this.statusCode = options.statusCode || 0;
    this.code = options.code || null;
    this.response = options.response || null;
    this.requestId = options.requestId || null;
  }
}

/**
 * 400 — the gateway rejected the request body.
 *
 * Fraud raises this for a declared value outside its dictionary: `channel`
 * outside the standalone-declarable set, an `integrationMode` other than
 * `standalone`, or a `productContext` reserved for platform senders. `code`
 * carries the gateway error code.
 */
class ValidationError extends ApiError {}

/**
 * 429 — quota exceeded.
 *
 * `retryAfter` is the `Retry-After` value in seconds when the gateway sent one.
 * `quota` carries the `X-RateLimit-*` / `X-Quota-*` headers when present; the
 * gateway omits them rather than guessing, so every field may be null.
 */
class RateLimitError extends ApiError {
  constructor(message, options = {}) {
    super(message, options);
    this.retryAfter = options.retryAfter ?? null;
    this.quota = options.quota || null;
  }
}

/** 503 — the service (or its quota backend) is unavailable. Carries `Retry-After` when sent. */
class ServiceUnavailableError extends ApiError {
  constructor(message, options = {}) {
    super(message, options);
    this.retryAfter = options.retryAfter ?? null;
    this.quota = options.quota || null;
  }
}

/**
 * Physical POS — the request carried card data (`physical_pos.payment.card_data_rejected`).
 *
 * The API never takes a card number, expiry date, security code or track
 * data: the card is read on the device. `field` is the field path only
 * (`items[1].name`, `cardNumber`); the value is never echoed. `statusCode` is
 * 400 when the gateway rejected it and 0 when the SDK refused to send it.
 */
class PhysicalPosCardDataRejectedError extends ValidationError {
  constructor(message, options = {}) {
    super(message, { ...options, code: options.code || PhysicalPosCardDataRejectedError.CODE });
    this.field = options.field ?? null;
  }
}
PhysicalPosCardDataRejectedError.CODE = 'physical_pos.payment.card_data_rejected';

/**
 * Physical POS — 429 `RATE_LIMITED` (payment writes are limited per API key).
 * `retryAfter` is the `Retry-After` header in seconds, or
 * `details.retryAfterSeconds` when the header is missing.
 */
class PhysicalPosRateLimitError extends RateLimitError {}

/**
 * Physical POS — the outcome of a payment write (start, reversal, cancel) is
 * unknown; the payment may or may not exist. Raised when an attempt got no
 * HTTP answer (also while the body was read), a 2xx without a readable
 * payment, or a 5xx that does not say "not started" — and then for the whole
 * call, whatever a later attempt answered (a 429 or 409 included).
 *
 * Call again with the same `idempotencyKey` (safe: an existing payment comes
 * back with `replayed: true`), or look it up with
 * `listPayments({ merchantReference })`. A new key can start a second payment.
 * `cause` is the last error; `statusCode` / `code` are the last HTTP answer's
 * (0 / null when there was none); `attempts` is the number of attempts made.
 */
class PhysicalPosOutcomeUnknownError extends ApiError {
  constructor(message, options = {}) {
    super(message, options);
    this.idempotencyKey = options.idempotencyKey || null;
    this.retryAfter = options.retryAfter ?? null;
    this.attempts = options.attempts ?? null;
  }
}

/**
 * Physical POS — 409 `physical_pos.payment.void_after_settlement`: the payment
 * is already in a device end-of-day, so it can no longer be voided. Return the
 * amount with a `REFUND` reversal on the same payment (with a new
 * `Idempotency-Key`). `allowedOperation` is `details.allowedOperation`
 * (`REFUND`).
 */
class PhysicalPosVoidAfterSettlementError extends ApiError {
  constructor(message, options = {}) {
    super(message, { ...options, code: options.code || PhysicalPosVoidAfterSettlementError.CODE });
    this.allowedOperation = options.allowedOperation ?? null;
  }
}
PhysicalPosVoidAfterSettlementError.CODE = 'physical_pos.payment.void_after_settlement';

/**
 * Wallet customer session (merchant-vouched, `/api/v1/wallet/customer-sessions`
 * and the portal calls made with its tokens). `sessionEnded` is true when the
 * session can no longer be used and the customer has to start a new one
 * (`customerSessions.start`); through `client.wallet.portal()` the stored
 * tokens of `customerKey` are already deleted then.
 */
class WalletCustomerSessionError extends ApiError {
  constructor(message, options = {}) {
    super(message, options);
    this.sessionEnded = Boolean(options.sessionEnded);
    this.customerKey = options.customerKey ?? null;
  }
}

/**
 * 401 `AUTH_SESSION_BINDING_MISMATCH` (the request was signed by another key or
 * tenant than the one that opened the session) or `AUTH_SESSION_BINDING_REQUIRED`
 * (a bound session refreshed through the portal). The session is not burned;
 * the request was made with the wrong key.
 */
class WalletCustomerSessionBindingError extends WalletCustomerSessionError {}

/**
 * 401 `AUTH_REFRESH_REUSED`: a refresh token that was already rotated was sent
 * again. The gateway has revoked the whole session; start a new one.
 */
class WalletCustomerRefreshReusedError extends WalletCustomerSessionError {}

/**
 * The session can no longer be used: expired, revoked, refresh token invalid,
 * re-authentication required, or no session is stored for the customer
 * (`statusCode` 0). Start a new session.
 */
class WalletCustomerSessionExpiredError extends WalletCustomerSessionError {}

/**
 * 503 `WALLET_CUSTOMER_SESSION_NOT_ISSUED`: the code was accepted and consumed
 * but no session was opened. Do not retry the completion; start a new session.
 */
class WalletCustomerSessionNotIssuedError extends ServiceUnavailableError {}
WalletCustomerSessionNotIssuedError.CODE = 'WALLET_CUSTOMER_SESSION_NOT_ISSUED';

/**
 * 503 `WALLET_CUSTOMER_REVOKE_INCOMPLETE`: the revocation was recorded but
 * closing the access did not finish. Send the same `revoke()` again (it is
 * idempotent: an already revoked installation answers 200).
 */
class WalletCustomerRevokeIncompleteError extends ServiceUnavailableError {}
WalletCustomerRevokeIncompleteError.CODE = 'WALLET_CUSTOMER_REVOKE_INCOMPLETE';

/**
 * 502 `AUTH_UPSTREAM_ERROR` (customer session routes only): the identity
 * service answered with a code the gateway does not map. Not retryable as is;
 * the session record is kept.
 */
class WalletCustomerUpstreamError extends WalletCustomerSessionError {}
WalletCustomerUpstreamError.CODE = 'AUTH_UPSTREAM_ERROR';

module.exports = {
  WalletCustomerSessionError,
  WalletCustomerSessionBindingError,
  WalletCustomerRefreshReusedError,
  WalletCustomerSessionExpiredError,
  WalletCustomerSessionNotIssuedError,
  WalletCustomerRevokeIncompleteError,
  WalletCustomerUpstreamError,
  PhysicalPosCardDataRejectedError,
  PhysicalPosVoidAfterSettlementError,
  PhysicalPosRateLimitError,
  PhysicalPosOutcomeUnknownError,
  LunixiError,
  ConfigurationError,
  SignatureError,
  ApiError,
  ValidationError,
  RateLimitError,
  ServiceUnavailableError,
};
