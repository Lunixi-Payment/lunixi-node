'use strict';

/**
 * Wallet — the merchant (server-to-server) API surface, `/api/v1/wallet/*`.
 *
 * `WALLET_ROUTES` is the single description of every route the SDK calls: the
 * HTTP method, the path template, whether the gateway requires an
 * `Idempotency-Key`, and the body / query fields the gateway DTO accepts. The
 * client validates against it before sending (the gateway runs with
 * `forbidNonWhitelisted`, so an unknown body key is a 400), and the Postman
 * collection test reads the same table so the two cannot drift.
 *
 * Source of truth: nest-payment-gateway
 *   apps/api-gateway/src/wallet/wallet-api.controller.ts (routes, idempotency)
 *   apps/api-gateway/src/wallet/dto/wallet.dtos.ts       (fields)
 */

const freeze = (value) => Object.freeze(value);

const WalletAccountType = freeze({ PERSONAL: 'PERSONAL', BUSINESS: 'BUSINESS' });
const WalletEndUserStatus = freeze({ ACTIVE: 'ACTIVE', FROZEN: 'FROZEN', CLOSED: 'CLOSED' });
const WalletKycLevel = freeze({ NONE: 'NONE', LOW: 'LOW', SUBSTANTIAL: 'SUBSTANTIAL', HIGH: 'HIGH' });
const WalletOtpChannel = freeze({ EMAIL: 'EMAIL', SMS: 'SMS', PUSH: 'PUSH' });
const WalletQrType = freeze({
  P2P_STATIC: 'P2P_STATIC',
  P2P_DYNAMIC: 'P2P_DYNAMIC',
  MERCHANT_STATIC: 'MERCHANT_STATIC',
  MERCHANT_DYNAMIC: 'MERCHANT_DYNAMIC',
});
const WalletQrImageFormat = freeze({ SVG: 'svg', PNG: 'png' });
const WalletBulkTargetType = freeze({ WALLET: 'WALLET', IBAN: 'IBAN' });
const WalletCorporateAccountStatus = freeze({ ACTIVE: 'ACTIVE', ARCHIVED: 'ARCHIVED' });

/**
 * Merchant-vouched customer session (`/api/v1/wallet/customer-sessions`).
 * The code goes to the contact pinned when the end user was created
 * (`customerContact`); the channel is the platform's notification policy and
 * is never sent by the merchant.
 */
const WalletCustomerSessionRevokeReason = freeze({
  USER_DELETED: 'USER_DELETED',
  WALLET_DETACHED: 'WALLET_DETACHED',
  CREDENTIALS_CHANGED: 'CREDENTIALS_CHANGED',
});
/** Where the code was sent (information only; the merchant does not choose it). */
const WalletCustomerSessionDeliveryChannel = freeze({ EMAIL: 'EMAIL', SMS: 'SMS' });
/** `MERCHANT_LOGIN` = first activation; `LOGIN` / `DEVICE_VERIFY` = an active customer signing in again. */
const WalletCustomerSessionOtpPurpose = freeze({
  MERCHANT_LOGIN: 'MERCHANT_LOGIN',
  LOGIN: 'LOGIN',
  DEVICE_VERIFY: 'DEVICE_VERIFY',
});
/** `enrollment` of a create-end-user answer that carried `customerContact`. */
const WalletCustomerEnrollmentStatus = freeze({
  CREATED: 'CREATED',
  ALREADY_ENROLLED: 'ALREADY_ENROLLED',
  LINKED_EXISTING: 'LINKED_EXISTING',
});
const WalletCustomerIdentityStatus = freeze({ PENDING_ACTIVATION: 'PENDING_ACTIVATION', ACTIVE: 'ACTIVE' });
const WalletCustomerAttachStatus = freeze({ ATTACHED: 'ATTACHED', ALREADY_ATTACHED: 'ALREADY_ATTACHED' });
/**
 * Error codes of the customer session routes and of the portal calls made with
 * its tokens — the codes the gateway really returns (gateway
 * `customer-auth-error.map.ts`, `customer-token.service.ts`). A missing key
 * permission is always 403 `auth.permission.forbidden` (body `required`,
 * `missing`) on these routes, never `WALLET_INSUFFICIENT_SCOPE`.
 */
const WalletCustomerSessionErrorCode = freeze({
  PERMISSION_FORBIDDEN: 'auth.permission.forbidden',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  // Wallet side
  NOT_FOUND: 'WALLET_NOT_FOUND',
  CONTACT_PINNED: 'WALLET_CUSTOMER_CONTACT_PINNED',
  CONTACT_CONFLICT: 'WALLET_CUSTOMER_CONTACT_CONFLICT',
  ENDUSER_ATTACH_MISMATCH: 'WALLET_ENDUSER_ATTACH_MISMATCH',
  ATTACH_UNCONFIRMED: 'WALLET_CUSTOMER_ATTACH_UNCONFIRMED',
  NOT_ENROLLED: 'WALLET_CUSTOMER_NOT_ENROLLED',
  STATE_INVALID: 'WALLET_STATE_INVALID',
  STORE_NAME_UNAVAILABLE: 'WALLET_STORE_NAME_UNAVAILABLE',
  SESSION_NOT_ISSUED: 'WALLET_CUSTOMER_SESSION_NOT_ISSUED',
  REVOKE_INCOMPLETE: 'WALLET_CUSTOMER_REVOKE_INCOMPLETE',
  // Session tokens (refresh and portal)
  SESSION_BINDING_MISMATCH: 'AUTH_SESSION_BINDING_MISMATCH',
  SESSION_BINDING_REQUIRED: 'AUTH_SESSION_BINDING_REQUIRED',
  REFRESH_REUSED: 'AUTH_REFRESH_REUSED',
  REFRESH_INVALID: 'AUTH_REFRESH_INVALID',
  REFRESH_IN_PROGRESS: 'AUTH_REFRESH_IN_PROGRESS',
  SESSION_EXPIRED: 'AUTH_SESSION_EXPIRED',
  CUSTOMER_SESSION_INVALID: 'AUTH_CUSTOMER_SESSION_INVALID',
  CUSTOMER_REAUTH_REQUIRED: 'AUTH_CUSTOMER_REAUTH_REQUIRED',
  DEVICE_REVERIFY_REQUIRED: 'AUTH_DEVICE_REVERIFY_REQUIRED',
  // Customer authentication
  MERCHANT_SESSION_INPUT_INVALID: 'AUTH_MERCHANT_SESSION_INPUT_INVALID',
  MERCHANT_SESSION_UNAVAILABLE: 'AUTH_MERCHANT_SESSION_UNAVAILABLE',
  MERCHANT_SESSION_RATE_LIMITED: 'AUTH_MERCHANT_SESSION_RATE_LIMITED',
  MERCHANT_SESSION_PASSWORD_NOT_EXPECTED: 'AUTH_MERCHANT_SESSION_PASSWORD_NOT_EXPECTED',
  MERCHANT_REVOKE_REASON_INVALID: 'AUTH_MERCHANT_REVOKE_REASON_INVALID',
  CUSTOMER_PHONE_INVALID: 'AUTH_CUSTOMER_PHONE_INVALID',
  CUSTOMER_EMAIL_REQUIRED: 'AUTH_CUSTOMER_EMAIL_REQUIRED',
  CUSTOMER_PASSWORD_REQUIRED: 'AUTH_CUSTOMER_PASSWORD_REQUIRED',
  CUSTOMER_PASSWORD_EXPIRED: 'AUTH_CUSTOMER_PASSWORD_EXPIRED',
  CUSTOMER_OTP_DESTINATION_NOT_VERIFIED: 'AUTH_CUSTOMER_OTP_DESTINATION_NOT_VERIFIED',
  INVALID_CREDENTIALS: 'AUTH_INVALID_CREDENTIALS',
  CREDENTIAL_BINDING_MISMATCH: 'AUTH_CREDENTIAL_BINDING_MISMATCH',
  ACCOUNT_NOT_ACTIVE: 'AUTH_ACCOUNT_NOT_ACTIVE',
  ACCOUNT_LOCKED: 'AUTH_ACCOUNT_LOCKED',
  CONTACT_SYNC_PENDING: 'AUTH_CONTACT_SYNC_PENDING',
  OTP_INVALID: 'AUTH_OTP_INVALID',
  OTP_INVALID_INPUT: 'AUTH_OTP_INVALID_INPUT',
  OTP_VERIFY_FAILED: 'AUTH_OTP_VERIFY_FAILED',
  OTP_EXPIRED: 'AUTH_OTP_EXPIRED',
  OTP_NOT_PENDING: 'AUTH_OTP_NOT_PENDING',
  OTP_FRESH_START_REQUIRED: 'AUTH_OTP_FRESH_START_REQUIRED',
  OTP_RESEND_THROTTLED: 'AUTH_OTP_RESEND_THROTTLED',
  OTP_ACCOUNT_LOCKED: 'AUTH_OTP_ACCOUNT_LOCKED',
  OTP_ACCOUNT_UNAVAILABLE: 'AUTH_OTP_ACCOUNT_UNAVAILABLE',
  OTP_DEVICE_UNAVAILABLE: 'AUTH_OTP_DEVICE_UNAVAILABLE',
  OTP_CHANNEL_UNAVAILABLE: 'AUTH_OTP_CHANNEL_UNAVAILABLE',
  SERVICE_UNAVAILABLE: 'AUTH_SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'AUTH_INTERNAL_ERROR',
  /** 502 — customer-session endpoints only: auth answered with a code the gateway does not map. */
  UPSTREAM_ERROR: 'AUTH_UPSTREAM_ERROR',
  // Phone verification (portal `me/phone-verification/*`)
  CONTACT_CHANGE_IN_PROGRESS: 'AUTH_CONTACT_CHANGE_IN_PROGRESS',
  CUSTOMER_IDENTITY_NOT_FOUND: 'AUTH_CUSTOMER_IDENTITY_NOT_FOUND',
  PHONE_VERIFICATION_BINDING_INVALID: 'AUTH_CUSTOMER_PHONE_VERIFICATION_BINDING_INVALID',
  PHONE_VERIFICATION_REJECTED: 'AUTH_CUSTOMER_PHONE_VERIFICATION_REJECTED',
  PHONE_VERIFICATION_UNAVAILABLE: 'AUTH_CUSTOMER_PHONE_VERIFICATION_UNAVAILABLE',
});
/**
 * 422 password policy refusals of `complete` (`newPassword`). The code is not
 * consumed: ask for another password and complete again with the same code.
 */
const WALLET_CUSTOMER_PASSWORD_POLICY_CODES = freeze([
  'AUTH_CUSTOMER_PASSWORD_TOO_SHORT',
  'AUTH_CUSTOMER_PASSWORD_TOO_LONG',
  'AUTH_CUSTOMER_PASSWORD_SEQUENTIAL',
  'AUTH_CUSTOMER_PASSWORD_REPEATED',
  'AUTH_CUSTOMER_PASSWORD_DATE_PATTERN',
  'AUTH_CUSTOMER_PASSWORD_CONTAINS_PHONE',
  'AUTH_CUSTOMER_PASSWORD_TOO_COMMON',
  'AUTH_CUSTOMER_PASSWORD_INVALID',
  'AUTH_CUSTOMER_PASSWORD_REUSED',
]);

/** Minor units as a decimal string: `"12550"` is 125.50 TRY. Never a float. */
const AMOUNT_PATTERN = /^\d{1,18}$/;
/** The gateway trims the header and accepts 1-128 characters. */
const WALLET_IDEMPOTENCY_KEY_MAX = 128;

const PAGE_QUERY = ['limit', 'cursor'];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The plugin installation id (one per installation, stable): the customer's MERCHANT device is derived from it. */
const WALLET_CLIENT_INSTANCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
/**
 * The device name the customer sees ("Mağaza: example.com"): 2-64 characters,
 * starts with a letter or digit, no `< > { } "` and no line break. It is not a
 * trust source; the shop name in the message comes from your registered
 * organization name.
 */
const WALLET_CLIENT_LABEL_PATTERN = /^[\p{L}\p{N}][^<>{}"\r\n\u0000-\u001f\u007f]{1,63}$/u;
const WALLET_LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const WALLET_SESSION_CODE_PATTERN = /^\d{4,10}$/;
const WALLET_CUSTOMER_REFRESH_TOKEN_PATTERN = /^at_custr_/;
/** `customerContact` of `createEndUser`: the code address, pinned for good. */
const WALLET_CUSTOMER_CONTACT_FIELDS = freeze(['email']);
const WALLET_CUSTOMER_CONTACT_EMAIL_MAX = 160;

/**
 * Per-field checks of the customer session routes, run before sending (the
 * gateway DTO rules). `trim`: the gateway trims the value, so the SDK sends it
 * trimmed. Strings only; lengths are UTF-16 code units, as the gateway counts.
 */
const CUSTOMER_SESSION_RULES = freeze({
  programId: freeze({ pattern: UUID_PATTERN }),
  externalCustomerId: freeze({ trim: true, min: 1, max: 128 }),
  clientInstanceId: freeze({ pattern: WALLET_CLIENT_INSTANCE_ID_PATTERN }),
  clientLabel: freeze({ trim: true, pattern: WALLET_CLIENT_LABEL_PATTERN }),
  locale: freeze({ pattern: WALLET_LOCALE_PATTERN }),
  password: freeze({ min: 1, max: 256 }),
  challengeId: freeze({ pattern: UUID_PATTERN }),
  code: freeze({ pattern: WALLET_SESSION_CODE_PATTERN }),
  newPassword: freeze({ min: 8, max: 256 }),
  refreshToken: freeze({ pattern: WALLET_CUSTOMER_REFRESH_TOKEN_PATTERN, max: 200 }),
  reason: freeze({ oneOf: Object.values(WalletCustomerSessionRevokeReason) }),
});

/**
 * @typedef {object} WalletRoute
 * @property {'GET'|'POST'|'PUT'|'DELETE'} method
 * @property {string} path            path template; `:name` segments are filled from arguments
 * @property {boolean} idempotencyKey the gateway rejects the call without an `Idempotency-Key`
 * @property {boolean} [idempotencyKeyOptional] the gateway also takes one (sent only when given)
 * @property {string[]} [required]    body fields the gateway requires
 * @property {string[]} [optional]    other body fields it accepts
 * @property {string[]} [query]       accepted query parameters
 * @property {string[]} [requiredQuery] query parameters the gateway requires
 * @property {object} [rules]         per-field value checks (pattern, min/max length, oneOf, trim)
 * @property {boolean} [binary]       2xx answer is an image, not the JSON envelope
 */

/** @type {Readonly<Record<string, WalletRoute>>} */
const WALLET_ROUTES = freeze({
  ping: { method: 'GET', path: '/api/v1/wallet/ping', idempotencyKey: false },

  // Programs
  listMyPrograms: { method: 'GET', path: '/api/v1/wallet/programs/me', idempotencyKey: false },
  setCollectionAnchor: {
    method: 'PUT', path: '/api/v1/wallet/programs/:programId/collection-anchor', idempotencyKey: false,
    optional: ['collectionEndUserId', 'reason', 'expectedVersion'],
  },

  // End users
  createEndUser: {
    method: 'POST', path: '/api/v1/wallet/end-users', idempotencyKey: true,
    required: ['programId', 'accountType', 'phone'],
    // `customerContact: { email }` pins the code address of the customer session
    // (requires `externalCustomerId` and `accountType: PERSONAL`).
    optional: ['externalCustomerId', 'kycRef', 'kycLevelCache', 'displayName', 'corporateAccountId', 'defaultCurrency', 'customerContact'],
  },
  listEndUsers: {
    method: 'GET', path: '/api/v1/wallet/end-users', idempotencyKey: false,
    query: ['programId', 'accountType', 'status', 'corporateAccountId', 'merchantCategoryState', ...PAGE_QUERY],
  },
  getEndUserByExternalId: {
    method: 'GET', path: '/api/v1/wallet/end-users/by-external/:externalCustomerId', idempotencyKey: false,
    query: ['programId'],
  },
  getEndUser: { method: 'GET', path: '/api/v1/wallet/end-users/:endUserId', idempotencyKey: false },
  freezeEndUser: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/freeze', idempotencyKey: true,
    optional: ['reason'],
  },
  getBalances: { method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/balances', idempotencyKey: false },
  getKycLevel: { method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/kyc-level', idempotencyKey: false },
  updateKycLevel: {
    method: 'PUT', path: '/api/v1/wallet/end-users/:endUserId/kyc-level', idempotencyKey: true,
    required: ['kycLevel', 'sourceRef'],
    optional: ['externalCustomerId', 'programId', 'reason', 'effectiveAt', 'expectedCurrentLevel'],
  },
  getLimits: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/limits', idempotencyKey: false,
    query: ['operationType', 'currency'],
  },
  createWallet: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/wallets', idempotencyKey: true,
    optional: ['name', 'currencies'],
  },

  // Wallets and accounts
  createWalletAccount: {
    method: 'POST', path: '/api/v1/wallet/wallets/:walletId/accounts', idempotencyKey: true,
    required: ['currency'],
  },
  lookupWallet: {
    method: 'POST', path: '/api/v1/wallet/wallets/lookup', idempotencyKey: false,
    optional: ['programId', 'phone', 'walletNo'],
  },

  // Deposits (bank transfer in)
  listDepositInstructions: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/deposit-instructions', idempotencyKey: false,
  },
  createDepositInstruction: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/deposit-instructions', idempotencyKey: false,
    required: ['walletAccountId'], optional: ['currency'],
  },
  simulateInboundCredit: {
    method: 'POST', path: '/api/v1/wallet/bank-integrations/inbound-credits', idempotencyKey: false,
    required: ['programId', 'railId', 'amount', 'currency', 'rawReference'],
    optional: ['senderName', 'senderIban', 'creditedIban', 'receiptNumber'],
  },

  // Corporate accounts
  createCorporateAccount: {
    method: 'POST', path: '/api/v1/wallet/corporate-accounts', idempotencyKey: true,
    required: ['programId', 'code', 'name', 'ownerEndUserId'], optional: ['fundingCurrency'],
  },
  listCorporateAccounts: {
    method: 'GET', path: '/api/v1/wallet/corporate-accounts', idempotencyKey: false,
    query: ['programId', 'status', ...PAGE_QUERY],
  },
  importCorporateEmployees: {
    method: 'POST', path: '/api/v1/wallet/corporate-accounts/:corporateAccountId/employees/import', idempotencyKey: true,
    required: ['rows'],
  },
  offboardCorporateEmployees: {
    method: 'POST', path: '/api/v1/wallet/corporate-accounts/:corporateAccountId/employees/offboard', idempotencyKey: true,
    required: ['rows'], optional: ['reason'],
  },

  // Fees
  quoteFees: {
    method: 'POST', path: '/api/v1/wallet/fees/quote', idempotencyKey: false,
    required: ['programId', 'operationType', 'currency', 'amount'], optional: ['at'],
  },

  // Wallet-to-wallet transfers
  quoteW2W: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2w/quote', idempotencyKey: false,
    required: ['endUserId', 'sourceWalletAccountId', 'amount', 'currency'],
    optional: ['destinationWalletNo', 'destinationPhone', 'paymentPurpose'],
  },
  initiateW2W: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2w', idempotencyKey: true,
    required: ['endUserId', 'sourceWalletAccountId', 'amount', 'currency'],
    optional: ['destinationWalletNo', 'destinationPhone', 'paymentPurpose', 'scheduleVersionId', 'otpDestination', 'otpChannel', 'locale'],
  },
  completeW2W: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2w/:operationId/complete', idempotencyKey: true,
    required: ['endUserId', 'operationId', 'integrityHash', 'nonce'], optional: ['otpCode', 'trustedActionToken'],
  },

  // Transfers to an IBAN
  quoteW2Iban: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2iban/quote', idempotencyKey: false,
    required: ['endUserId', 'sourceWalletAccountId', 'beneficiaryName', 'iban', 'amount', 'currency'],
    optional: ['bankCode', 'paymentPurpose'],
  },
  initiateW2Iban: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2iban', idempotencyKey: true,
    required: ['endUserId', 'sourceWalletAccountId', 'beneficiaryName', 'iban', 'amount', 'currency'],
    optional: ['bankCode', 'paymentPurpose', 'scheduleVersionId', 'otpDestination', 'otpChannel', 'locale'],
  },
  completeW2Iban: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2iban/:operationId/complete', idempotencyKey: true,
    required: ['endUserId', 'operationId', 'integrityHash', 'nonce'], optional: ['otpCode', 'trustedActionToken'],
  },

  // Withdrawals to the end user's own bank account
  quoteBankWithdrawal: {
    method: 'POST', path: '/api/v1/wallet/withdrawals/bank/quote', idempotencyKey: false,
    required: ['endUserId', 'sourceWalletAccountId', 'beneficiaryName', 'iban', 'amount', 'currency'],
    optional: ['bankCode', 'paymentPurpose'],
  },
  initiateBankWithdrawal: {
    method: 'POST', path: '/api/v1/wallet/withdrawals/bank', idempotencyKey: true,
    required: ['endUserId', 'sourceWalletAccountId', 'beneficiaryName', 'iban', 'amount', 'currency'],
    optional: ['bankCode', 'paymentPurpose', 'scheduleVersionId', 'otpDestination', 'otpChannel', 'locale'],
  },
  completeBankWithdrawal: {
    method: 'POST', path: '/api/v1/wallet/withdrawals/bank/:operationId/complete', idempotencyKey: true,
    required: ['endUserId', 'operationId', 'integrityHash', 'nonce'], optional: ['otpCode', 'trustedActionToken'],
  },
  getWithdrawal: { method: 'GET', path: '/api/v1/wallet/withdrawals/:operationId', idempotencyKey: false },

  // Operations
  listOperations: {
    method: 'GET', path: '/api/v1/wallet/operations', idempotencyKey: false,
    query: ['endUserId', 'walletAccountId', 'status', 'operationType', 'destinationWalletAccountId', ...PAGE_QUERY],
  },
  getOperation: { method: 'GET', path: '/api/v1/wallet/operations/:operationId', idempotencyKey: false },
  getOperationReceipt: { method: 'GET', path: '/api/v1/wallet/operations/:operationId/receipt', idempotencyKey: false },

  // Top-ups
  // The payment provider requires the buyer and billing address (`buyer.ip`: the user's browser IP);
  // a missing field is 400 `payment.order.field_required` with the paths in `details.fields`.
  startCardTopup: {
    method: 'POST', path: '/api/v1/wallet/topups/card', idempotencyKey: true,
    required: ['creditWalletAccountId', 'amount', 'currency', 'buyer', 'billingAddress'],
    optional: ['fundingMerchantId', 'savedCardUserKey', 'savedCardToken', 'savedConsumerToken', 'savedPublicCardStorageToken', 'returnUrl', 'shippingAddress'],
  },
  getTopup: { method: 'GET', path: '/api/v1/wallet/topups/:operationId', idempotencyKey: false },
  refundTopup: {
    method: 'POST', path: '/api/v1/wallet/topups/:operationId/refund', idempotencyKey: false,
    // The gateway DTO marks approverPrincipal optional, but wallet-service refuses
    // the refund without it (400 WALLET_VALIDATION): it is required in practice.
    required: ['reason', 'requesterPrincipal', 'approverPrincipal'],
  },
  agentTopup: {
    method: 'POST', path: '/api/v1/wallet/agent-topups', idempotencyKey: true,
    required: ['agentId', 'creditWalletAccountId', 'amount', 'currency'],
  },

  // Payments to the merchant (Wallet2Buy, payment code)
  requestPayment: {
    method: 'POST', path: '/api/v1/wallet/payments/buy', idempotencyKey: true,
    required: ['amount', 'currency', 'paymentPurpose'],
    optional: ['buyerWalletNo', 'buyerPhone', 'orderRef', 'cashierRef', 'otpDestination', 'otpChannel', 'locale'],
  },
  approvePayment: {
    method: 'POST', path: '/api/v1/wallet/payments/:operationId/approve', idempotencyKey: true,
    required: ['buyerEndUserId', 'integrityHash', 'nonce'], optional: ['otpCode', 'trustedActionToken'],
  },
  collectByCode: {
    method: 'POST', path: '/api/v1/wallet/collect', idempotencyKey: true,
    required: ['code', 'amount', 'currency'], optional: ['orderRef', 'paymentPurpose', 'locale'],
  },
  getPayment: { method: 'GET', path: '/api/v1/wallet/payments/:operationId', idempotencyKey: false },
  getBusinessCommission: {
    method: 'GET', path: '/api/v1/wallet/business-accounts/:businessAccountId/commission', idempotencyKey: false,
  },

  // QR codes
  createQr: {
    method: 'POST', path: '/api/v1/wallet/qr', idempotencyKey: true,
    required: ['qrType', 'currency'],
    optional: ['targetEndUserId', 'targetExternalCustomerId', 'programId', 'amount', 'expiresInSeconds', 'metadata'],
  },
  listQr: {
    method: 'GET', path: '/api/v1/wallet/qr', idempotencyKey: false,
    query: ['programId', 'qrType', 'status', 'targetEndUserId', ...PAGE_QUERY],
  },
  getQr: { method: 'GET', path: '/api/v1/wallet/qr/:qrId', idempotencyKey: false },
  getQrImage: {
    method: 'GET', path: '/api/v1/wallet/qr/:qrId/image', idempotencyKey: false, binary: true,
    query: ['format', 'scale'],
  },
  revokeQr: { method: 'POST', path: '/api/v1/wallet/qr/:qrId/revoke', idempotencyKey: false },
  parseQr: { method: 'POST', path: '/api/v1/wallet/qr/parse', idempotencyKey: false, required: ['payload'] },

  // Bulk payouts
  createBulkPayout: {
    method: 'POST', path: '/api/v1/wallet/bulk-payouts', idempotencyKey: true,
    required: ['programId', 'sourceWalletAccountId', 'currency', 'items'], optional: ['reason'],
  },
  listBulkPayouts: {
    method: 'GET', path: '/api/v1/wallet/bulk-payouts', idempotencyKey: false,
    query: ['programId', 'status', 'limit'],
  },
  getBulkPayout: { method: 'GET', path: '/api/v1/wallet/bulk-payouts/:batchId', idempotencyKey: false },
  listBulkPayoutItems: {
    method: 'GET', path: '/api/v1/wallet/bulk-payouts/:batchId/items', idempotencyKey: false,
    query: ['status', 'limit'],
  },
  submitBulkPayout: { method: 'POST', path: '/api/v1/wallet/bulk-payouts/:batchId/submit', idempotencyKey: false },
  approveBulkPayout: {
    method: 'POST', path: '/api/v1/wallet/bulk-payouts/:batchId/approve', idempotencyKey: false,
    required: ['approve'], optional: ['reason'],
  },
  rejectBulkPayout: {
    method: 'POST', path: '/api/v1/wallet/bulk-payouts/:batchId/reject', idempotencyKey: false,
    optional: ['reason'],
  },
  processBulkPayout: { method: 'POST', path: '/api/v1/wallet/bulk-payouts/:batchId/process', idempotencyKey: false },
  retryFailedBulkPayout: {
    method: 'POST', path: '/api/v1/wallet/bulk-payouts/:batchId/retry-failed', idempotencyKey: false,
  },

  // Merchant-vouched customer session (permission `wallet:customer-session:create`).
  // No end-user id, identity id, tenant, channel or shop name in the body (400).
  startCustomerSession: {
    method: 'POST', path: '/api/v1/wallet/customer-sessions', idempotencyKey: true,
    required: ['programId', 'externalCustomerId', 'clientInstanceId', 'clientLabel', 'locale'],
    // `password`: required when the customer is ACTIVE (signing in again, or an
    // enrollment answered LINKED_EXISTING); refused (400) while PENDING_ACTIVATION.
    optional: ['password'],
    rules: CUSTOMER_SESSION_RULES,
  },
  resendCustomerSession: {
    method: 'POST', path: '/api/v1/wallet/customer-sessions/resend', idempotencyKey: false, idempotencyKeyOptional: true,
    required: ['programId', 'externalCustomerId', 'clientInstanceId', 'challengeId'],
    optional: ['locale'],
    rules: CUSTOMER_SESSION_RULES,
  },
  completeCustomerSession: {
    method: 'POST', path: '/api/v1/wallet/customer-sessions/complete', idempotencyKey: false, idempotencyKeyOptional: true,
    required: ['programId', 'externalCustomerId', 'clientInstanceId', 'challengeId', 'code'],
    // `newPassword`: required on first activation (`passwordSetupRequired` in the start answer).
    optional: ['newPassword', 'locale'],
    rules: CUSTOMER_SESSION_RULES,
  },
  refreshCustomerSession: {
    method: 'POST', path: '/api/v1/wallet/customer-sessions/refresh', idempotencyKey: false,
    required: ['refreshToken'],
    rules: CUSTOMER_SESSION_RULES,
  },
  revokeCustomerSession: {
    method: 'DELETE', path: '/api/v1/wallet/customer-sessions', idempotencyKey: false,
    query: ['programId', 'externalCustomerId', 'clientInstanceId', 'reason'],
    requiredQuery: ['programId', 'externalCustomerId', 'clientInstanceId'],
    rules: CUSTOMER_SESSION_RULES,
  },
});

/** Body fields that carry a minor-unit amount string. */
const WALLET_AMOUNT_FIELDS = freeze(['amount']);

/** Fields of the nested rows/items the gateway validates element by element. */
const WALLET_NESTED_FIELDS = freeze({
  importCorporateEmployees: freeze({ required: ['phone'], optional: ['displayName', 'externalCustomerId', 'kycRef'] }),
  offboardCorporateEmployees: freeze({ required: [], optional: ['endUserId', 'externalCustomerId'] }),
  createBulkPayout: freeze({ required: ['targetType', 'targetRef', 'amount'], optional: ['beneficiaryName'] }),
});

module.exports = {
  WalletAccountType,
  WalletEndUserStatus,
  WalletKycLevel,
  WalletOtpChannel,
  WalletQrType,
  WalletQrImageFormat,
  WalletBulkTargetType,
  WalletCorporateAccountStatus,
  WalletCustomerSessionRevokeReason,
  WalletCustomerSessionDeliveryChannel,
  WalletCustomerSessionOtpPurpose,
  WalletCustomerEnrollmentStatus,
  WalletCustomerIdentityStatus,
  WalletCustomerAttachStatus,
  WalletCustomerSessionErrorCode,
  WALLET_CUSTOMER_PASSWORD_POLICY_CODES,
  WALLET_ROUTES,
  WALLET_AMOUNT_FIELDS,
  WALLET_NESTED_FIELDS,
  WALLET_IDEMPOTENCY_KEY_MAX,
  WALLET_CLIENT_INSTANCE_ID_PATTERN,
  WALLET_CLIENT_LABEL_PATTERN,
  WALLET_LOCALE_PATTERN,
  WALLET_SESSION_CODE_PATTERN,
  WALLET_CUSTOMER_CONTACT_FIELDS,
  WALLET_CUSTOMER_CONTACT_EMAIL_MAX,
  AMOUNT_PATTERN,
  UUID_PATTERN,
};
