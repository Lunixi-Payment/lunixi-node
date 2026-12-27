'use strict';

/**
 * Wallet portal — the customer's own routes, `/api/portal/v1/wallet/me/*` and
 * `/api/portal/v1/wallet/auth/email-change*`,
 * called by your server with a merchant-vouched customer session
 * (`client.wallet.portal(...)`).
 *
 * Every call carries `Authorization: Bearer <accessToken>` AND the Ed25519
 * signature of the key that opened the session (canonical string as for every
 * signed call). The end user is the session's: no route takes an end-user id.
 *
 * `WALLET_PORTAL_ROUTES` is the single description of the portal routes the
 * SDK calls (same shape as `WALLET_ROUTES`). `idempotencyKey: true` here means
 * the SDK requires one: the gateway passes it through on these money routes
 * and the step-up start refuses to run without it. The OTP channel is never
 * sent (the platform policy decides it).
 *
 * Source of truth: nest-payment-gateway
 *   apps/api-gateway/src/wallet/portal/wallet-portal-me.controller.ts
 *   apps/api-gateway/src/wallet/portal/wallet-portal-action.controller.ts
 *   apps/api-gateway/src/wallet/portal/wallet-portal-contact.controller.ts
 *   apps/api-gateway/src/wallet/portal/dto/wallet-portal-me.dtos.ts
 */

const { UUID_PATTERN } = require('./wallet-values');

const freeze = (value) => Object.freeze(value);

const BASE = '/api/portal/v1/wallet';

/** The step-up start takes a stable request key: 8-100 of `[A-Za-z0-9_-]`. */
const WALLET_PORTAL_ACTION_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
/** Loyalty redeem carries its idempotency key in the body: 8-128 characters. */
const WALLET_PORTAL_REDEEM_KEY = freeze({ min: 8, max: 128 });
/** The step-up verification code: 6-10 digits. */
const WALLET_PORTAL_ACTION_CODE_PATTERN = /^\d{6,10}$/;
/** Phone verification start takes an optional key: 16-64 of `[A-Za-z0-9_-]`. */
const WALLET_PORTAL_PHONE_VERIFICATION_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** The e-mail change start takes a required key: 16-64 of `[A-Za-z0-9_-]`. */
const WALLET_PORTAL_CONTACT_CHANGE_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** The e-mail change codes (current and new address): 6-10 digits. */
const WALLET_PORTAL_CONTACT_CODE_PATTERN = /^\d{6,10}$/;

const uuid = freeze({ pattern: UUID_PATTERN });
const currency = freeze({ pattern: /^[A-Za-z]{3,8}$/ });
const text = (max) => freeze({ max });

const TRANSFER_FIELDS = freeze({
  easyAddressResolutionId: uuid,
  sourceWalletAccountId: uuid,
  destinationWalletNo: freeze({ pattern: /^\d{10}$/ }),
  destinationPhone: freeze({ pattern: /^[+0-9 ()-]{8,20}$/ }),
  currency,
  paymentPurpose: text(64),
  scheduleVersionId: text(64),
  feeQuoteToken: text(2048),
  locale: text(8),
});

/**
 * @typedef {object} WalletPortalRoute
 * @property {'GET'|'POST'|'DELETE'} method
 * @property {string} path
 * @property {boolean} idempotencyKey  the SDK requires an `Idempotency-Key` header
 * @property {boolean} [idempotencyKeyOptional] the gateway also takes one (sent only when given)
 * @property {RegExp} [idempotencyKeyPattern] the key's format when the gateway checks it
 * @property {string[]} [required]
 * @property {string[]} [optional]
 * @property {string[]} [query]
 * @property {string[]} [requiredQuery]
 * @property {object} [rules]
 * @property {string[]} [passThrough] body objects the gateway validates (sent as given)
 */

/** @type {Readonly<Record<string, WalletPortalRoute>>} */
const WALLET_PORTAL_ROUTES = freeze({
  getMe: { method: 'GET', path: `${BASE}/me`, idempotencyKey: false },
  getBalances: { method: 'GET', path: `${BASE}/me/balances`, idempotencyKey: false },
  listWallets: { method: 'GET', path: `${BASE}/me/wallets`, idempotencyKey: false },
  getLimits: {
    method: 'GET', path: `${BASE}/me/limits`, idempotencyKey: false,
    query: ['operationType', 'currency'],
    rules: freeze({ operationType: freeze({ pattern: /^[A-Za-z0-9_]{1,32}$/ }), currency }),
  },
  getKycLevel: { method: 'GET', path: `${BASE}/me/kyc-level`, idempotencyKey: false },

  // Operations and receipts
  listOperations: {
    method: 'GET', path: `${BASE}/me/operations`, idempotencyKey: false,
    query: ['operationType', 'createdFrom', 'createdTo', 'search', 'statuses', 'walletAccountId', 'status', 'limit', 'cursor'],
    rules: freeze({
      operationType: freeze({ pattern: /^[A-Z0-9_]{3,64}$/ }),
      createdFrom: freeze({ pattern: /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/ }),
      createdTo: freeze({ pattern: /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/ }),
      search: text(140),
      statuses: freeze({ list: freeze({ max: 12, pattern: /^[A-Z_]{3,24}$/ }) }),
      walletAccountId: uuid,
      status: freeze({ pattern: /^[A-Z_]{3,24}$/ }),
      limit: freeze({ int: freeze({ min: 1, max: 100 }) }),
      cursor: text(512),
    }),
  },
  getOperation: { method: 'GET', path: `${BASE}/me/operations/:operationId`, idempotencyKey: false },
  getOperationReceipt: { method: 'GET', path: `${BASE}/me/operations/:operationId/receipt`, idempotencyKey: false },

  // Card top-up into my own wallet (3-D Secure)
  startCardTopup: {
    method: 'POST', path: `${BASE}/me/topups/card`, idempotencyKey: true,
    required: ['creditWalletAccountId', 'amount', 'currency'],
    optional: ['fundingCardId', 'returnUrl', 'buyer', 'billingAddress', 'shippingAddress'],
    passThrough: ['buyer', 'billingAddress', 'shippingAddress'],
    rules: freeze({ creditWalletAccountId: uuid, currency, fundingCardId: uuid, returnUrl: text(2048) }),
  },
  getTopup: { method: 'GET', path: `${BASE}/me/topups/:operationId`, idempotencyKey: false },

  // Wallet-to-wallet transfer
  quoteW2W: {
    method: 'POST', path: `${BASE}/me/transfers/w2w/quote`, idempotencyKey: false,
    required: ['sourceWalletAccountId', 'amount', 'currency'],
    optional: ['easyAddressResolutionId', 'destinationWalletNo', 'destinationPhone', 'paymentPurpose'],
    rules: TRANSFER_FIELDS,
  },
  initiateW2W: {
    method: 'POST', path: `${BASE}/me/transfers/w2w`, idempotencyKey: true,
    required: ['sourceWalletAccountId', 'amount', 'currency'],
    optional: ['easyAddressResolutionId', 'destinationWalletNo', 'destinationPhone', 'paymentPurpose', 'scheduleVersionId', 'feeQuoteToken', 'locale'],
    rules: TRANSFER_FIELDS,
  },
  completeW2W: {
    method: 'POST', path: `${BASE}/me/transfers/w2w/:operationId/complete`, idempotencyKey: true,
    required: ['integrityHash', 'nonce'],
    optional: ['otpCode', 'trustedActionToken'],
    rules: freeze({ integrityHash: text(128), nonce: text(64), otpCode: text(16), trustedActionToken: text(2048) }),
  },

  // Step-up of a money operation: wallet password + a code bound to the operation
  // (PASSWORD_AND_ACTION_OTP) → a single-use `trustedActionToken` for complete.
  startOperationStepUp: {
    method: 'POST', path: `${BASE}/me/operations/:operationId/step-up`, idempotencyKey: true,
    idempotencyKeyPattern: WALLET_PORTAL_ACTION_KEY_PATTERN,
    required: ['password'],
    optional: ['locale'],
    rules: freeze({ password: freeze({ min: 1, max: 256 }), locale: text(8) }),
  },
  verifyOperationStepUp: {
    method: 'POST', path: `${BASE}/me/operations/:operationId/step-up/verify`, idempotencyKey: false,
    required: ['challengeId', 'code'],
    rules: freeze({ challengeId: uuid, code: freeze({ pattern: WALLET_PORTAL_ACTION_CODE_PATTERN }) }),
  },

  // Pay a scanned QR
  // Instant discount quote for a business DYNAMIC QR (basket and amount from the QR): budget is
  // reserved, the QR is not. A printed (static) QR carries no basket and is refused. The `quoteId`
  // (2 minutes, single use) goes to `payQr` as `priceQuoteId`.
  priceQrPay: {
    method: 'POST', path: `${BASE}/me/qr/pay/price`, idempotencyKey: false,
    required: ['payload', 'sourceWalletAccountId'],
    rules: freeze({ payload: text(2048), sourceWalletAccountId: uuid }),
  },
  payQr: {
    method: 'POST', path: `${BASE}/me/qr/pay`, idempotencyKey: true,
    required: ['payload', 'sourceWalletAccountId'],
    // `amount` only for a static QR; a dynamic QR carries its own. `priceQuoteId`: the quote of `priceQrPay`.
    optional: ['amount', 'locale', 'priceQuoteId'],
    rules: freeze({ payload: text(2048), sourceWalletAccountId: uuid, locale: text(8), priceQuoteId: text(128) }),
  },
  completeQrPay: {
    method: 'POST', path: `${BASE}/me/qr/pay/:qrId/complete`, idempotencyKey: true,
    required: ['operationId', 'integrityHash', 'nonce'],
    optional: ['otpCode', 'trustedActionToken'],
    rules: freeze({ operationId: uuid, integrityHash: text(256), nonce: text(128), otpCode: text(16), trustedActionToken: text(2048) }),
  },

  // Payment code shown at the till (customer-presented)
  mintPaymentCode: {
    method: 'POST', path: `${BASE}/me/payment-code`, idempotencyKey: false,
    required: ['currency'],
    rules: freeze({ currency }),
  },
  revokePaymentCode: { method: 'DELETE', path: `${BASE}/me/payment-code`, idempotencyKey: false },

  // Loyalty, cashback, tier
  listLoyaltyPrograms: { method: 'GET', path: `${BASE}/me/loyalty/programs`, idempotencyKey: false },
  getLoyaltyBalance: {
    method: 'GET', path: `${BASE}/me/loyalty/balance`, idempotencyKey: false,
    query: ['loyaltyProgramId', 'lotLimit'], requiredQuery: ['loyaltyProgramId'],
    rules: freeze({ loyaltyProgramId: uuid, lotLimit: freeze({ int: freeze({ min: 1, max: 500 }) }) }),
  },
  getLoyaltyHistory: {
    method: 'GET', path: `${BASE}/me/loyalty/history`, idempotencyKey: false,
    query: ['loyaltyProgramId', 'limit'], requiredQuery: ['loyaltyProgramId'],
    rules: freeze({ loyaltyProgramId: uuid, limit: freeze({ int: freeze({ min: 1, max: 200 }) }) }),
  },
  redeemLoyaltyPoints: {
    // The idempotency key travels in the body (`idempotencyKey`), not as a header.
    method: 'POST', path: `${BASE}/me/loyalty/redeem`, idempotencyKey: false,
    required: ['loyaltyProgramId', 'walletAccountId', 'points', 'idempotencyKey'],
    rules: freeze({
      loyaltyProgramId: uuid,
      walletAccountId: uuid,
      points: freeze({ pattern: /^\d{1,19}$/ }),
      idempotencyKey: WALLET_PORTAL_REDEEM_KEY,
    }),
  },
  getCashback: {
    method: 'GET', path: `${BASE}/me/cashback`, idempotencyKey: false,
    query: ['limit'],
    rules: freeze({ limit: freeze({ int: freeze({ min: 1 }) }) }),
  },
  getTier: { method: 'GET', path: `${BASE}/me/tier`, idempotencyKey: false },

  // Phone verification of the session's identity (always by SMS). Needed before
  // the platform moves codes to SMS: an unverified phone cannot receive them.
  startPhoneVerification: {
    method: 'POST', path: `${BASE}/me/phone-verification/start`, idempotencyKey: false, idempotencyKeyOptional: true,
    idempotencyKeyPattern: WALLET_PORTAL_PHONE_VERIFICATION_KEY_PATTERN,
    optional: ['locale'],
    rules: freeze({ locale: freeze({ pattern: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/ }) }),
  },
  completePhoneVerification: {
    method: 'POST', path: `${BASE}/me/phone-verification/complete`, idempotencyKey: false,
    required: ['challengeId', 'code'],
    rules: freeze({ challengeId: uuid, code: freeze({ pattern: /^\d{4,10}$/ }) }),
  },

  // Wallet e-mail change (the address codes go to): wallet password + a code to the
  // current address, then a code to the new address. Completion answers
  // `reauthRequired: true`: the platform ends the customer's sessions.
  startEmailChange: {
    method: 'POST', path: `${BASE}/auth/email-change`, idempotencyKey: true,
    idempotencyKeyPattern: WALLET_PORTAL_CONTACT_CHANGE_KEY_PATTERN,
    required: ['newEmail', 'password'],
    optional: ['locale'],
    rules: freeze({
      newEmail: freeze({ max: 160, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ }),
      password: freeze({ min: 1, max: 256 }),
      locale: text(8),
    }),
  },
  getEmailChange: { method: 'GET', path: `${BASE}/auth/email-change/:changeId`, idempotencyKey: false },
  resendEmailChange: {
    method: 'POST', path: `${BASE}/auth/email-change/:changeId/resend`, idempotencyKey: false,
    optional: ['locale'],
    rules: freeze({ locale: text(8) }),
  },
  verifyCurrentEmailChange: {
    method: 'POST', path: `${BASE}/auth/email-change/:changeId/current`, idempotencyKey: false,
    required: ['code'],
    optional: ['locale'],
    rules: freeze({ code: freeze({ pattern: WALLET_PORTAL_CONTACT_CODE_PATTERN }), locale: text(8) }),
  },
  completeEmailChange: {
    method: 'POST', path: `${BASE}/auth/email-change/:changeId/complete`, idempotencyKey: false,
    required: ['code'],
    optional: ['locale'],
    rules: freeze({ code: freeze({ pattern: WALLET_PORTAL_CONTACT_CODE_PATTERN }), locale: text(8) }),
  },
});

/** Body fields that carry a minor-unit amount string. */
const WALLET_PORTAL_AMOUNT_FIELDS = freeze(['amount']);

module.exports = {
  WALLET_PORTAL_ROUTES,
  WALLET_PORTAL_AMOUNT_FIELDS,
  WALLET_PORTAL_ACTION_KEY_PATTERN,
  WALLET_PORTAL_ACTION_CODE_PATTERN,
  WALLET_PORTAL_PHONE_VERIFICATION_KEY_PATTERN,
  WALLET_PORTAL_CONTACT_CHANGE_KEY_PATTERN,
  WALLET_PORTAL_CONTACT_CODE_PATTERN,
};
