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
 * Wallet movements a fee can be defined for — `operationType` of
 * `fees.quote` (gateway `WALLET_FEE_BEARING_MOVEMENTS`, 15 movements). Card
 * spending (`CARD_AUTH`) is charged on the authorisation: the fee is reserved
 * with the hold and taken when the spend clears.
 */
const WalletFeeOperationType = freeze({
  W2W_TRANSFER: 'W2W_TRANSFER',
  W2IBAN_WITHDRAW: 'W2IBAN_WITHDRAW',
  WITHDRAW_BANK: 'WITHDRAW_BANK',
  TOPUP_CARD: 'TOPUP_CARD',
  TOPUP_AGENT: 'TOPUP_AGENT',
  PAYMENT_BUY: 'PAYMENT_BUY',
  BILL_PAY: 'BILL_PAY',
  CASHOUT_ATM: 'CASHOUT_ATM',
  CASHOUT_QR: 'CASHOUT_QR',
  TOPUP_TRANSFER: 'TOPUP_TRANSFER',
  BULK_PAYOUT_WALLET: 'BULK_PAYOUT_WALLET',
  BULK_PAYOUT_IBAN: 'BULK_PAYOUT_IBAN',
  CRYPTO_SWAP: 'CRYPTO_SWAP',
  CRYPTO_TRANSFER: 'CRYPTO_TRANSFER',
  CARD_AUTH: 'CARD_AUTH',
});
/** `operationType` of an operation (`operations.list` / `operations.get`). */
const WalletOperationType = freeze({
  W2W_TRANSFER: 'W2W_TRANSFER',
  W2IBAN_WITHDRAW: 'W2IBAN_WITHDRAW',
  WITHDRAW_BANK: 'WITHDRAW_BANK',
  TOPUP_CARD: 'TOPUP_CARD',
  TOPUP_TRANSFER: 'TOPUP_TRANSFER',
  TOPUP_AGENT: 'TOPUP_AGENT',
  TOPUP_REFUND: 'TOPUP_REFUND',
  PAYMENT_BUY: 'PAYMENT_BUY',
  REFUND_CREDIT: 'REFUND_CREDIT',
  CASHOUT_ATM: 'CASHOUT_ATM',
  CASHOUT_QR: 'CASHOUT_QR',
  BILL_PAY: 'BILL_PAY',
  CRYPTO_SWAP: 'CRYPTO_SWAP',
  CARD_AUTH: 'CARD_AUTH',
  /** A fee refund credited to the customer. */
  FEE_GOODWILL_CREDIT: 'FEE_GOODWILL_CREDIT',
});
/** `resultKind` of a fee quote and `feeResultKind` of an operation. */
const WalletFeeResultKind = freeze({
  /** The program has no fee schedule: no fee. */
  NO_TARIFF: 'NO_TARIFF',
  /** The program's default fee schedule applied. */
  TARIFF: 'TARIFF',
  /** A fee rule set its own fee. */
  OWN_FEE: 'OWN_FEE',
  /** A fee rule discounted the default fee. */
  DISCOUNT: 'DISCOUNT',
  /** A fee rule made the movement free. */
  FREE: 'FREE',
  /** The customer's free allowance covered the whole movement. */
  ALLOWANCE: 'ALLOWANCE',
});
/** `feeReason` the customer portal returns (no internal rule key). */
const WalletFeeReason = freeze({
  NO_FEE: 'NO_FEE',
  TARIFF: 'TARIFF',
  OWN_FEE: 'OWN_FEE',
  DISCOUNT: 'DISCOUNT',
  FREE: 'FREE',
  ALLOWANCE: 'ALLOWANCE',
});
/** `rail` of a fee quote (IBAN transfer / bank withdrawal). */
const WalletFeeRail = freeze({ FAST: 'FAST', EFT: 'EFT', HAVALE: 'HAVALE' });
/** `recipientType` of a fee quote (wallet-to-wallet transfer). */
const WalletFeeRecipientType = freeze({ PERSONAL: 'PERSONAL', BUSINESS: 'BUSINESS' });
/** `spendRegion` of a card spending (`CARD_AUTH`) fee quote. */
const WalletFeeSpendRegion = freeze({ DOMESTIC: 'DOMESTIC', INTERNATIONAL: 'INTERNATIONAL' });
/** `cardEntryMode` of a card spending (`CARD_AUTH`) fee quote: how the card was used. */
const WalletFeeCardEntryMode = freeze({ CONTACTLESS: 'CONTACTLESS', CHIP: 'CHIP', ECOMMERCE: 'ECOMMERCE', OTHER: 'OTHER' });
/** `clamp` of a fee quote: the fee was raised to the minimum or cut to the maximum. */
const WalletFeeClamp = freeze({ MIN: 'MIN', MAX: 'MAX' });
const WalletFeeAllowanceUnit = freeze({ COUNT: 'COUNT', AMOUNT: 'AMOUNT' });
const WalletFeeAllowancePeriod = freeze({
  DAY: 'DAY',
  WEEK: 'WEEK',
  MONTH: 'MONTH',
  YEAR: 'YEAR',
  LIFETIME: 'LIFETIME',
});
/**
 * `feeStatus` of a card spend (portal card movements): `NONE` no fee;
 * `RESERVED` the authorisation is open, the reserved fee is shown; `CHARGED`
 * the spend cleared, the fee taken is shown; `RETURNED` declined, reversed or
 * expired — the reserved fee is shown and `totalCharge` is `"0"`.
 */
const WalletCardFeeStatus = freeze({
  NONE: 'NONE',
  RESERVED: 'RESERVED',
  CHARGED: 'CHARGED',
  RETURNED: 'RETURNED',
});
/**
 * `details` of 422 `WALLET_BULK_INSUFFICIENT_FUNDS` (bulk payout approval):
 * minor-unit amounts in the batch currency. `requiredMinor` = amounts + fees +
 * taxes, `shortfallMinor` = what is missing.
 */
const WALLET_BULK_INSUFFICIENT_FUNDS_DETAIL_FIELDS = freeze([
  'requiredMinor',
  'availableMinor',
  'shortfallMinor',
  'amountMinor',
  'feeTotalMinor',
  'taxTotalMinor',
  'currency',
]);
/** `paymentPurpose` of a fee refund credit (`FEE_GOODWILL_CREDIT`): `FEE_REFUND:<movement>`. */
const WALLET_FEE_REFUND_PURPOSE_PREFIX = 'FEE_REFUND:';

/**
 * The movement whose fee a fee refund credit returned (`FEE_REFUND:CASHOUT_ATM`
 * → `CASHOUT_ATM`); `null` for any other purpose. The credit's
 * `destinationRef` is the Lunixi id of the record the fee was taken on.
 *
 * @param {string|undefined|null} paymentPurpose
 * @returns {string|null}
 */
function walletFeeRefundMovement(paymentPurpose) {
  const value = String(paymentPurpose ?? '').trim();
  if (!value.startsWith(WALLET_FEE_REFUND_PURPOSE_PREFIX)) return null;
  const movement = value.slice(WALLET_FEE_REFUND_PURPOSE_PREFIX.length);
  return /^[A-Z0-9_]{1,48}$/.test(movement) ? movement : null;
}

/** `initiationChannel` of an operation: where it was started (set by the gateway). */
const WalletInitiationChannel = freeze({
  APP: 'APP',
  API: 'API',
  PANEL: 'PANEL',
  QR_MERCHANT: 'QR_MERCHANT',
  QR_P2P: 'QR_P2P',
  TERMINAL: 'TERMINAL',
  CPM: 'CPM',
  INVOICE: 'INVOICE',
  AGENT: 'AGENT',
  ATM: 'ATM',
  CARD_NETWORK: 'CARD_NETWORK',
  BANK_INBOUND: 'BANK_INBOUND',
  BULK: 'BULK',
  SYSTEM: 'SYSTEM',
});
/** Fee related error codes of the wallet routes. */
const WalletFeeErrorCode = freeze({
  /** 400 — validation; with a `quote expired: … re-quote required` message the fee changed since the quote. */
  VALIDATION: 'WALLET_VALIDATION',
  /** 400 — the `feeQuoteToken` sent back was altered or is not readable: quote again. */
  QUOTE_INVALID: 'WALLET_INTEGRITY_INVALID',
  /** 422 — a bulk payout with fees: the balance does not cover amounts + fees + taxes. */
  BULK_INSUFFICIENT_FUNDS: 'WALLET_BULK_INSUFFICIENT_FUNDS',
  /**
   * 422 — a card top-up whose fee + tax is not less than the amount: nothing
   * would reach the wallet. The card is not charged; ask for a higher amount
   * (the fee quote flags it with `amountTooLow`).
   */
  TOPUP_AMOUNT_TOO_LOW: 'WALLET_TOPUP_AMOUNT_TOO_LOW',
  /** The customer's free allowance was used up by another operation. */
  ALLOWANCE_EXHAUSTED: 'WALLET_FEE_ALLOWANCE_EXHAUSTED',
});

const FEE_REQUOTE_MESSAGE = /quote expired:.*re-quote required/i;

/**
 * True when an `initiate*` call was refused because the fee shown to the
 * customer is no longer the fee that would be charged (the fee changed, the
 * `feeQuoteToken` expired after 10 minutes, or it belongs to another request).
 * Quote again, show the new fee and ask the customer to confirm again — do not
 * retry silently.
 *
 * @param {string|undefined|null} code    the error code (`error.code`)
 * @param {string|undefined|null} message the error message
 */
function isWalletFeeRequoteRequired(code, message) {
  if (code === WalletFeeErrorCode.QUOTE_INVALID) return true;
  return code === WalletFeeErrorCode.VALIDATION && FEE_REQUOTE_MESSAGE.test(String(message ?? ''));
}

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
 * Wallet basket (`basketItems`): what the buyer pays for, line by line. Required
 * on `payments.request` and `payments.collect`, and on `qr.create` for a
 * `MERCHANT_DYNAMIC` QR (refused on the other QR types). An item is the card
 * basket item (`id`, `name`, `price`, `category1`, `itemType`, optional
 * `category2`, `productCategory`) plus optional wallet fields. `price` is the
 * line total in minor units and the prices add up to `amount`; shipping is an
 * item too.
 */
const WALLET_BASKET_ITEM_FIELDS = freeze({
  required: freeze(['id', 'name', 'price', 'category1', 'itemType']),
  optional: freeze([
    'category2', 'productCategory', 'quantity', 'unit', 'unitPrice', 'discountAmount',
    'vatRate', 'vatAmount', 'sku', 'barcode', 'description', 'imageUrl', 'productUrl',
  ]),
});
/** Minor-unit amount fields of a basket item (canonical non-negative digit strings). */
const WALLET_BASKET_AMOUNT_FIELDS = freeze(['price', 'unitPrice', 'discountAmount', 'vatAmount']);
/** `unit` of a basket item; `PIECE` when left out. */
const WalletBasketUnit = freeze({
  PIECE: 'PIECE',
  KG: 'KG',
  G: 'G',
  L: 'L',
  ML: 'ML',
  M: 'M',
  HOUR: 'HOUR',
  DAY: 'DAY',
  MONTH: 'MONTH',
  SERVICE: 'SERVICE',
});
/** Error codes of the basket (HTTP 400). Nothing is booked. */
const WalletBasketErrorCode = freeze({
  /** No `basketItems` where they are required. */
  REQUIRED: 'WALLET_BASKET_REQUIRED',
  /** An item or `orderDescription` is malformed, or a basket was sent on a QR type that takes none. */
  INVALID: 'WALLET_BASKET_INVALID',
  /** The item prices do not add up to `amount`. */
  TOTAL_MISMATCH: 'WALLET_BASKET_TOTAL_MISMATCH',
  /** More than 200 items, or the basket is larger than 128 KB. */
  TOO_LARGE: 'WALLET_BASKET_TOO_LARGE',
});
/**
 * Error codes of the instant discount quote (`priceBasket` → `priceQuoteId` on the payment).
 * Quote again and show the new amount; never retry the payment silently without a quote.
 */
const WalletPriceQuoteErrorCode = freeze({
  /** 422 — the quote id was altered or does not belong to this merchant. */
  INVALID: 'WALLET_PRICE_QUOTE_INVALID',
  /** 410 — older than 2 minutes. */
  EXPIRED: 'WALLET_PRICE_QUOTE_EXPIRED',
  /** 409 — already used by another payment. */
  USED: 'WALLET_PRICE_QUOTE_USED',
  /** 409 — the payment's customer, terminal, basket or amount is not the quote's. */
  MISMATCH: 'WALLET_PRICE_QUOTE_MISMATCH',
  /** 404 — unknown quote. */
  NOT_FOUND: 'WALLET_PRICE_QUOTE_NOT_FOUND',
});
/**
 * `calculatorType` of a campaign. The basket calculators (`nth_item_discount`, `fixed_price`,
 * `bundle`) work on the payment's basket lines, CASHBACK campaigns only.
 */
const WalletCampaignCalculatorType = freeze({
  FIXED_AMOUNT: 'fixed_amount',
  PERCENTAGE: 'percentage',
  TIERED: 'tiered',
  MULTIPLIER: 'multiplier',
  FEE_BASED: 'fee_based',
  PROGRESSIVE: 'progressive',
  /** `{ nth 2..100, bps 1..10000, repeat?, pick? CHEAPEST|MOST_EXPENSIVE, capMinor? }` */
  NTH_ITEM_DISCOUNT: 'nth_item_discount',
  /** `{ priceMinor, quantity 1..100, repeat?, capMinor? }` */
  FIXED_PRICE: 'fixed_price',
  /** `{ trigger, reward (basket conditions), rewardPriceMinor, maxPerBasket 1..100, capMinor? }` */
  BUNDLE: 'bundle',
});
/**
 * `applyMode` of a campaign: CASHBACK (default) credits after the payment; INSTANT is deducted at
 * the till before payment (`priceBasket` → `priceQuoteId`), wallet payments only.
 */
const WalletCampaignApplyMode = freeze({ CASHBACK: 'CASHBACK', INSTANT: 'INSTANT' });
/** `redemptionChannel` of a COUPON campaign, fixed at creation: PARTNER codes are used only at a partner. */
const WalletCouponRedemptionChannel = freeze({ WALLET: 'WALLET', PARTNER: 'PARTNER' });
/** `status` of a partner coupon (`coupons.verifyPartner` / `redeemPartner`). */
const WalletPartnerCouponStatus = freeze({
  VALID: 'VALID',
  REDEEMED: 'REDEEMED',
  EXPIRED: 'EXPIRED',
  INACTIVE: 'INACTIVE',
  NOT_CLAIMED: 'NOT_CLAIMED',
});
/** `status` of a funding card setup. */
const WalletFundingCardSetupStatus = freeze({ PENDING: 'PENDING', COMPLETED: 'COMPLETED', FAILED: 'FAILED' });
/** `failureReason` of a FAILED funding card setup (and `reason` of `wallet.funding_card.failed`). */
const WalletFundingCardFailureReason = freeze({
  CARD_VERIFICATION_FAILED: 'CARD_VERIFICATION_FAILED',
  EXPIRED: 'EXPIRED',
  CARD_NOT_SAVED: 'CARD_NOT_SAVED',
  CARD_STORAGE_DISABLED: 'CARD_STORAGE_DISABLED',
});
/** `paymentMethods` of a card top-up: the methods the payment form opens. */
const WalletTopupFormMethod = freeze({
  CARD: 'CARD',
  BANK_TRANSFER: 'BANK_TRANSFER',
  OPEN_BANKING: 'OPEN_BANKING',
  SHOPPING_LOAN: 'SHOPPING_LOAN',
});
/** Error codes of the shopping-loan top-up steps (`loan/verification`, `loan/verification/resend`, `loan/offers`, `loan/start`). */
const WalletLoanTopupErrorCode = freeze({
  /** 422 — wrong one-time code; `details.attemptsRemaining`. */
  CODE_INVALID: 'WALLET_LOAN_CODE_INVALID',
  /** 429 — too many wrong codes; start a new verification. */
  OTP_MAX_ATTEMPTS: 'WALLET_OTP_MAX_ATTEMPTS',
  /** 410 — the code expired. */
  OTP_EXPIRED: 'WALLET_OTP_EXPIRED',
  /** 404 — no verification for this top-up. */
  OTP_NOT_FOUND: 'WALLET_OTP_NOT_FOUND',
  /** 429 — a new code is not available yet; `details.retryAfterSeconds`. */
  OTP_COOLDOWN: 'WALLET_OTP_COOLDOWN',
  /** 429 — the most codes for this top-up were sent. */
  OTP_RESEND_LIMIT: 'WALLET_OTP_RESEND_LIMIT',
  /** 422 — the applicant's details were refused; `details.field`. */
  APPLICANT_INVALID: 'WALLET_LOAN_APPLICANT_INVALID',
  /** 422 — no loan offer for this customer. */
  NOT_ELIGIBLE: 'WALLET_LOAN_NOT_ELIGIBLE',
  /** 409 — the top-up is not at this step. */
  OPERATION_STATE_INVALID: 'WALLET_OPERATION_STATE_INVALID',
  /** 503 — the payment side is unavailable; retry later. */
  PAYMENT_UNAVAILABLE: 'WALLET_PAYMENT_UNAVAILABLE',
});
const WALLET_BASKET_MAX_ITEMS = 200;
/** `orderDescription`: the order title on the buyer's approval screen, receipt and operation lists (sent with `basketItems` only). */
const WALLET_ORDER_DESCRIPTION_MAX = 140;
/** `quantity`: a decimal string with at most 3 fraction digits (`"2"`, `"0.75"`); `"1"` when left out. */
const WALLET_BASKET_QUANTITY_PATTERN = /^(0|[1-9][0-9]{0,6})(\.[0-9]{1,3})?$/;
/** `vatRate`: a percentage string between 0 and 100 (`"20"`, `"8.5"`), informational. */
const WALLET_BASKET_VAT_RATE_PATTERN = /^(0|[1-9][0-9]?|100)(\.[0-9]{1,2})?$/;
/**
 * Basket fields of a payment or operation detail (`payments.get`,
 * `operations.get`): all four are `null` on an operation without a basket.
 * Lists carry `orderDescription` and `basketItemCount` only.
 */
const WALLET_BASKET_DETAIL_FIELDS = freeze(['basketItems', 'orderDescription', 'basketItemCount', 'basketDigest']);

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
    required: ['programId', 'accountType'],
    // `phone` is required for PERSONAL; a BUSINESS end user may be opened without
    // it, and then `externalCustomerId` is required (it cannot be found by phone).
    // `customerContact: { email }` pins the code address of the customer session
    // (requires `externalCustomerId` and `accountType: PERSONAL`). `referralCode`: the
    // code the customer signed up with (attaches the referral); `deviceRef`: your device
    // reference for referral abuse checks.
    optional: ['phone', 'externalCustomerId', 'kycRef', 'kycLevelCache', 'displayName', 'corporateAccountId', 'defaultCurrency', 'customerContact', 'referralCode', 'deviceRef'],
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
  // Close: every balance zero and nothing pending (409 WALLET_BALANCE_NOT_ZERO /
  // WALLET_ENDUSER_PENDING_OPERATIONS). Reopen: a CLOSED end user comes back, optionally
  // under a new `externalCustomerId` (409 WALLET_ENDUSER_EXISTS when another end user has it).
  closeEndUser: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/close', idempotencyKey: true,
    optional: ['reason'],
  },
  reopenEndUser: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/reopen', idempotencyKey: true,
    optional: ['reason', 'externalCustomerId'],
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
  // Funding cards: add a card to the end user's wallet without a charge (Lunixi hosted card
  // page, 3-D Secure). Buyer and billing address follow the card top-up rule (400
  // `payment.order.field_required`). Result: get the setup or the `wallet.funding_card.added` /
  // `.failed` webhook. Reads `wallet:enduser:read`, add / delete `wallet:enduser:manage`.
  startFundingCardSetup: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/funding-cards/setup', idempotencyKey: true,
    required: ['buyer', 'billingAddress'],
    optional: ['returnUrl', 'shippingAddress'],
  },
  getFundingCardSetup: { method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/funding-cards/setups/:setupId', idempotencyKey: false },
  listFundingCards: { method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/funding-cards', idempotencyKey: false },
  deleteFundingCard: { method: 'DELETE', path: '/api/v1/wallet/end-users/:endUserId/funding-cards/:cardId', idempotencyKey: false },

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
    required: ['programId', 'operationType', 'currency', 'amount'],
    // endUserId: fee rules for this customer + a signed `feeQuoteToken` in the
    // answer. rail (IBAN / bank withdrawal), recipientType (wallet transfer),
    // merchantEndUserId (payment at a business): context of the fee rules.
    // merchantCode (4 digits), spendRegion, cardEntryMode: card spending
    // (operationType CARD_AUTH) only; the gateway refuses them otherwise.
    optional: ['at', 'endUserId', 'rail', 'recipientType', 'merchantEndUserId', 'merchantCode', 'spendRegion', 'cardEntryMode'],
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
    optional: ['destinationWalletNo', 'destinationPhone', 'paymentPurpose', 'scheduleVersionId', 'feeQuoteToken', 'otpDestination', 'otpChannel', 'locale'],
  },
  completeW2W: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2w/:operationId/complete', idempotencyKey: true,
    required: ['endUserId', 'operationId', 'integrityHash', 'nonce'], optional: ['otpCode', 'trustedActionToken'],
  },
  // Sends the code of a W2W transfer started with the merchant API again (still
  // waiting for the code). Channel and destination stay as on the first send;
  // refused before the cooldown ends and after the most sends. No key: the
  // previous code stops working.
  resendW2WOtp: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2w/:operationId/otp/resend', idempotencyKey: false,
    required: ['endUserId'], optional: ['otpDestination', 'locale'],
  },
  // Cancels a W2W transfer started with the merchant API that is not completed
  // (INITIALIZED / CHALLENGED): it becomes FAILED (WALLET_TRANSFER_CANCELLED) and
  // the reserved limit is released. No key: a repeat returns the same answer.
  cancelW2W: {
    method: 'POST', path: '/api/v1/wallet/transfers/w2w/:operationId/cancel', idempotencyKey: false,
    required: ['endUserId'],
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
    optional: ['bankCode', 'paymentPurpose', 'scheduleVersionId', 'feeQuoteToken', 'otpDestination', 'otpChannel', 'locale'],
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
    optional: ['bankCode', 'paymentPurpose', 'scheduleVersionId', 'feeQuoteToken', 'otpDestination', 'otpChannel', 'locale'],
  },
  completeBankWithdrawal: {
    method: 'POST', path: '/api/v1/wallet/withdrawals/bank/:operationId/complete', idempotencyKey: true,
    required: ['endUserId', 'operationId', 'integrityHash', 'nonce'], optional: ['otpCode', 'trustedActionToken'],
  },
  getWithdrawal: { method: 'GET', path: '/api/v1/wallet/withdrawals/:operationId', idempotencyKey: false },

  // Operations
  listOperations: {
    method: 'GET', path: '/api/v1/wallet/operations', idempotencyKey: false,
    // createdFrom (inclusive) / createdTo (exclusive): ISO 8601. orderRefPrefix:
    // case-sensitive. idempotencyKey: the exact key of the request that opened
    // the operation (an empty list: none yet; the request may still be running).
    query: ['endUserId', 'walletAccountId', 'status', 'operationType', 'destinationWalletAccountId', 'participantWalletAccountId', 'createdFrom', 'createdTo', 'orderRefPrefix', 'idempotencyKey', ...PAGE_QUERY],
  },
  getOperation: { method: 'GET', path: '/api/v1/wallet/operations/:operationId', idempotencyKey: false },
  getOperationReceipt: { method: 'GET', path: '/api/v1/wallet/operations/:operationId/receipt', idempotencyKey: false },

  // Top-ups
  // The payment provider requires the buyer and billing address (`buyer.ip`: the user's browser IP);
  // a missing field is 400 `payment.order.field_required` with the paths in `details.fields`.
  startCardTopup: {
    method: 'POST', path: '/api/v1/wallet/topups/card', idempotencyKey: true,
    required: ['creditWalletAccountId', 'amount', 'currency', 'buyer', 'billingAddress'],
    // `paymentMethods`: the methods the payment form opens (`WalletTopupFormMethod`); it only
    // narrows the program's top-up form setting, a method the program does not offer is 400.
    // `fundingCardId`: a saved funding card of the credited account's owner (`endUsers.listFundingCards`);
    // not with the `saved*` fields (400), the key also needs `wallet:enduser:manage` (403).
    // `endUserId`: the credited account's owner; another end user is 400.
    // `force3D`: only `true` (forces 3-D Secure); `false` is 400.
    optional: ['fundingMerchantId', 'savedCardUserKey', 'savedCardToken', 'savedConsumerToken', 'savedPublicCardStorageToken', 'returnUrl', 'shippingAddress', 'paymentMethods', 'fundingCardId', 'endUserId', 'force3D'],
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
    required: ['amount', 'currency', 'paymentPurpose', 'basketItems'],
    // `priceQuoteId`: the instant discount quote of `priceBasket` (same customer, terminal, basket and amount).
    optional: ['buyerWalletNo', 'buyerPhone', 'orderRef', 'cashierRef', 'otpDestination', 'otpChannel', 'locale', 'orderDescription', 'couponCode', 'pointsToUse', 'priceQuoteId'],
  },
  // Platform payment (key permission wallet:payment:platform): the business that
  // receives the payment is named by its own customer id; no cashierRef and no
  // businessAccountId (400). Approve and refund use the payments/buy routes.
  requestPlatformPayment: {
    method: 'POST', path: '/api/v1/wallet/payments/platform/buy', idempotencyKey: true,
    required: ['amount', 'currency', 'paymentPurpose', 'basketItems', 'businessExternalCustomerId'],
    optional: ['buyerWalletNo', 'buyerPhone', 'buyerExternalCustomerId', 'orderRef', 'otpDestination', 'otpChannel', 'locale', 'orderDescription', 'couponCode', 'pointsToUse', 'priceQuoteId'],
  },
  // Coupon / points preview at payment: reserves nothing; fees and tax are not part of it.
  quotePaymentDiscount: {
    method: 'POST', path: '/api/v1/wallet/payments/quote', idempotencyKey: false,
    required: ['amount', 'currency'],
    optional: ['buyerWalletNo', 'buyerPhone', 'couponCode', 'pointsToUse'],
  },
  // Instant discount at the till, before payment: the discount of the eligible INSTANT campaigns,
  // the amount to pay and a `quoteId` (2 minutes, single use) for the payment's `priceQuoteId`.
  // Budget and per-customer cap are reserved by the quote. No businessAccountId (400): the
  // creditor is the wallet terminal of the signing key. A `paymentCode` is only read, not used up.
  priceBasket: {
    method: 'POST', path: '/api/v1/wallet/baskets/price', idempotencyKey: false,
    required: ['amount', 'currency', 'basketItems'],
    optional: ['buyerWalletNo', 'buyerPhone', 'paymentCode', 'orderDescription'],
  },
  approvePayment: {
    method: 'POST', path: '/api/v1/wallet/payments/:operationId/approve', idempotencyKey: true,
    required: ['buyerEndUserId', 'integrityHash', 'nonce'], optional: ['otpCode', 'trustedActionToken'],
  },
  collectByCode: {
    method: 'POST', path: '/api/v1/wallet/collect', idempotencyKey: true,
    // No `pointsToUse`: the customer attaches points to the payment code in the app (400 WALLET_POINTS_NOT_ACCEPTED).
    required: ['code', 'amount', 'currency', 'basketItems'], optional: ['orderRef', 'paymentPurpose', 'locale', 'orderDescription', 'couponCode', 'priceQuoteId'],
  },
  getPayment: { method: 'GET', path: '/api/v1/wallet/payments/:operationId', idempotencyKey: false },
  // Full or partial refund of a completed wallet payment, optionally per basket
  // line. The key is the refund's identity: retry a timeout or 5xx with the SAME key.
  refundPayment: {
    method: 'POST', path: '/api/v1/wallet/payments/:operationId/refund', idempotencyKey: true,
    optional: ['amount', 'currency', 'orderRef', 'reason', 'items'],
  },
  getBusinessCommission: {
    method: 'GET', path: '/api/v1/wallet/business-accounts/:businessAccountId/commission', idempotencyKey: false,
  },

  // QR codes
  createQr: {
    method: 'POST', path: '/api/v1/wallet/qr', idempotencyKey: true,
    required: ['qrType', 'currency'],
    // `basketItems` (with `orderDescription`): required on a MERCHANT_DYNAMIC QR, refused on the others.
    optional: ['targetEndUserId', 'targetExternalCustomerId', 'programId', 'amount', 'expiresInSeconds', 'metadata', 'basketItems', 'orderDescription'],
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

  // Event rewards (WALLET_SERVICE; reads and event reports)
  listRewardEventTypes: {
    method: 'GET', path: '/api/v1/wallet/reward-event-types', idempotencyKey: false,
    query: ['programId', 'status'],
  },
  submitRewardEvent: {
    method: 'POST', path: '/api/v1/wallet/reward-events', idempotencyKey: false,
    required: ['programId', 'eventTypeCode', 'eventId', 'endUserId', 'occurredAt'],
    optional: ['attributes', 'triggeringOperationId', 'deviceRef', 'attestation'],
  },
  dryRunRewardEvent: {
    method: 'POST', path: '/api/v1/wallet/reward-events/dry-run', idempotencyKey: false,
    required: ['programId', 'eventTypeCode', 'eventId', 'endUserId', 'occurredAt'],
    optional: ['attributes', 'triggeringOperationId', 'deviceRef', 'attestation'],
  },
  attestRewardEvent: {
    method: 'POST', path: '/api/v1/wallet/reward-events/:rewardEventId/attestation', idempotencyKey: false,
    required: ['attestation'],
  },
  listRewardEvents: {
    method: 'GET', path: '/api/v1/wallet/reward-events', idempotencyKey: false,
    query: ['programId', 'endUserId', 'status', 'eventTypeCode', 'limit'],
  },
  getRewardEvent: { method: 'GET', path: '/api/v1/wallet/reward-events/:rewardEventId', idempotencyKey: false },
  cancelRewardEvent: {
    method: 'POST', path: '/api/v1/wallet/reward-events/:rewardEventId/cancel', idempotencyKey: false,
    optional: ['reason'],
  },
  listRewardAwards: {
    method: 'GET', path: '/api/v1/wallet/reward-awards', idempotencyKey: false,
    query: ['campaignId', 'status', 'endUserId', 'beneficiaryRole', 'limit'],
  },
  listRewardGrants: {
    method: 'GET', path: '/api/v1/wallet/reward-grants', idempotencyKey: false,
    query: ['campaignId', 'endUserId', 'status', 'sourceKind', 'limit'],
  },
  exportRewardGrants: {
    method: 'GET', path: '/api/v1/wallet/reward-grants/export', idempotencyKey: false,
    query: ['from', 'to', 'campaignId', 'limit', 'cursor'],
  },
  getEarnOpportunities: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/earn-opportunities', idempotencyKey: false,
    query: ['programId', 'language', 'merchantId'],
    requiredQuery: ['programId'],
  },
  // The end user's reward movements, newest first, cursor paged; `kinds` comma-separated.
  listEndUserRewardHistory: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/reward-history', idempotencyKey: false,
    query: ['language', 'limit', 'cursor', 'kinds'],
  },

  // Promo credit (granted from a campaign budget)
  grantPromoCredit: {
    method: 'POST', path: '/api/v1/wallet/promo-credits', idempotencyKey: true,
    required: ['programId', 'campaignId', 'endUserId', 'amountMinor', 'reasonCode', 'externalRef'],
    optional: ['reasonText'],
  },
  listPromoCredits: {
    method: 'GET', path: '/api/v1/wallet/promo-credits', idempotencyKey: false,
    query: ['campaignId', 'endUserId', 'status', 'limit'],
  },
  reversePromoCredit: {
    method: 'POST', path: '/api/v1/wallet/promo-credits/:promoCreditId/reverse', idempotencyKey: false,
    optional: ['reason'],
  },

  // Unified reward ledger (every reward type, one stream; `types` comma-separated)
  exportRewardLedger: {
    method: 'GET', path: '/api/v1/wallet/reward-ledger/export', idempotencyKey: false,
    query: ['from', 'to', 'campaignId', 'endUserId', 'types', 'limit', 'cursor'],
  },

  // Customer groups (segments): lists, members, bulk add / remove on a manual group
  listSegments: {
    method: 'GET', path: '/api/v1/wallet/segments', idempotencyKey: false,
    query: ['programId'],
  },
  listSegmentMembers: {
    method: 'GET', path: '/api/v1/wallet/segments/:segmentId/members', idempotencyKey: false,
    query: ['limit', 'cursor'],
  },
  addSegmentMembers: {
    method: 'POST', path: '/api/v1/wallet/segments/:segmentId/members', idempotencyKey: true,
    required: ['endUserIds', 'reason'],
  },
  removeSegmentMembers: {
    method: 'POST', path: '/api/v1/wallet/segments/:segmentId/members/remove', idempotencyKey: true,
    required: ['endUserIds', 'reason'],
  },

  // Loyalty: summary (points, expiring points, tier, badges), points ledger, redeem
  getLoyaltySummary: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/loyalty', idempotencyKey: false,
    query: ['loyaltyProgramId', 'expiringWithinDays'],
  },
  listLoyaltyLedger: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/loyalty/ledger', idempotencyKey: false,
    query: ['loyaltyProgramId', 'limit', 'cursor'],
  },
  redeemLoyaltyPoints: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/loyalty/redeem', idempotencyKey: true,
    required: ['loyaltyProgramId', 'walletAccountId', 'points'],
  },

  // Referrals (invite and earn)
  getOrCreateReferralCode: { method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/referral-code', idempotencyKey: false },
  setCustomReferralCode: {
    method: 'PUT', path: '/api/v1/wallet/end-users/:endUserId/referral-code', idempotencyKey: false,
    required: ['referralCode'],
    optional: ['campaignId'],
  },
  getEndUserReferral: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/referral', idempotencyKey: false,
    query: ['language'],
  },
  createReferralInvite: {
    method: 'POST', path: '/api/v1/wallet/end-users/:endUserId/referral-invites', idempotencyKey: false,
    required: ['phone'],
    // `sendSms: true`: Lunixi sends the invite SMS with the SMS provider the business set up in the panel.
    optional: ['sendSms', 'language'],
  },
  listReferralInvites: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/referral-invites', idempotencyKey: false,
    query: ['limit'],
  },
  validateReferralCode: {
    method: 'GET', path: '/api/v1/wallet/referral-codes/:code', idempotencyKey: false,
    query: ['programId', 'language'],
    requiredQuery: ['programId'],
  },
  attachReferral: {
    method: 'POST', path: '/api/v1/wallet/referrals/attach', idempotencyKey: false,
    required: ['refereeEndUserId'],
    optional: ['referralCode', 'referrerEndUserId', 'deviceRef'],
  },
  getReferralFunnel: {
    method: 'GET', path: '/api/v1/wallet/referrals/funnel', idempotencyKey: false,
    query: ['programId', 'campaignId', 'from', 'to'],
  },
  listTopReferrers: {
    method: 'GET', path: '/api/v1/wallet/referrals/top-referrers', idempotencyKey: false,
    query: ['programId', 'campaignId', 'from', 'to', 'limit'],
    requiredQuery: ['programId'],
  },
  listReferrals: {
    method: 'GET', path: '/api/v1/wallet/referrals', idempotencyKey: false,
    query: ['programId', 'campaignId', 'status', 'reason', 'referrerEndUserId', 'refereeEndUserId', 'from', 'to', 'cursor', 'limit'],
  },
  getReferral: { method: 'GET', path: '/api/v1/wallet/referrals/:referralId', idempotencyKey: false },

  // Coupons
  redeemCoupon: {
    method: 'POST', path: '/api/v1/wallet/coupons/redeem', idempotencyKey: true,
    required: ['programId', 'endUserId'],
    optional: ['couponCode', 'qrPayload', 'channel', 'requestRef'],
  },
  // "Get code": gives the customer one of the campaign's free codes (permission `wallet:reward:event`).
  // A customer at the per-customer limit gets the code they hold with `alreadyClaimed: true`; the
  // same `requestRef` returns the same code; no codes left is 409 WALLET_COUPON_OUT_OF_STOCK.
  claimCouponCode: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/claim-code', idempotencyKey: false,
    required: ['programId', 'endUserId'],
    optional: ['requestRef', 'language'],
  },
  listEndUserCoupons: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/coupons', idempotencyKey: false,
    query: ['programId', 'language'],
    requiredQuery: ['programId'],
  },
  createCouponCode: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/coupon-codes', idempotencyKey: false,
    required: ['code'],
    optional: ['maxRedemptions', 'validFrom', 'validUntil'],
  },
  generateCouponCodes: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/coupon-codes/generate', idempotencyKey: true,
    required: ['count'],
    optional: ['length', 'prefix', 'validFrom', 'validUntil'],
  },
  listCouponCodes: {
    method: 'GET', path: '/api/v1/wallet/campaigns/:campaignId/coupon-codes', idempotencyKey: false,
    query: ['status', 'batchId', 'beforeId', 'limit'],
  },
  setCouponCodeStatus: {
    method: 'POST', path: '/api/v1/wallet/coupon-codes/:couponCodeId/status', idempotencyKey: false,
    required: ['status'],
  },
  getCouponCodeQr: { method: 'GET', path: '/api/v1/wallet/coupon-codes/:couponCodeId/qr', idempotencyKey: false },
  listCouponRedemptions: {
    method: 'GET', path: '/api/v1/wallet/coupon-redemptions', idempotencyKey: false,
    // `channel`: APP | QR | API | PANEL | PAYMENT | PARTNER (PARTNER = codes used at a partner).
    query: ['campaignId', 'endUserId', 'status', 'limit', 'channel'],
  },
  // Partner codes — called with the partner's key (permission `wallet:coupon:partner`, the key is
  // bound to the partner in the panel); only that partner's codes are visible.
  verifyPartnerCoupon: {
    method: 'POST', path: '/api/v1/wallet/coupons/partner/verify', idempotencyKey: false,
    required: ['programId', 'couponCode'],
  },
  // The same code with the same `partnerReference` returns the same use (`replayed: true`); another
  // reference is 409 WALLET_COUPON_ALREADY_REDEEMED.
  redeemPartnerCoupon: {
    method: 'POST', path: '/api/v1/wallet/coupons/partner/redeem', idempotencyKey: true,
    required: ['programId', 'couponCode'],
    optional: ['partnerReference'],
  },

  // Quests
  listEndUserQuests: {
    method: 'GET', path: '/api/v1/wallet/end-users/:endUserId/quests', idempotencyKey: false,
    query: ['programId', 'language'],
    requiredQuery: ['programId'],
  },
  listQuestProgress: {
    method: 'GET', path: '/api/v1/wallet/quest-progress', idempotencyKey: false,
    query: ['campaignId', 'endUserId', 'status', 'limit'],
  },

  // Leaderboards
  getLeaderboard: {
    method: 'GET', path: '/api/v1/wallet/leaderboards/:campaignId', idempotencyKey: false,
    query: ['periodId', 'endUserId'],
  },
  listLeaderboardPeriods: {
    method: 'GET', path: '/api/v1/wallet/campaigns/:campaignId/leaderboard-periods', idempotencyKey: false,
    query: ['limit'],
  },
  listLeaderboardStandings: {
    method: 'GET', path: '/api/v1/wallet/leaderboard-periods/:periodId/standings', idempotencyKey: false,
    query: ['afterRank', 'limit'],
  },

  // Campaigns through the API (permission `wallet:campaign:api`). Approval stays in the panel
  // (four eyes); a business-funded budget is confirmed with the business's one-time code.
  listCampaignTemplates: { method: 'GET', path: '/api/v1/wallet/campaign-templates', idempotencyKey: false },
  createCampaignFromTemplate: {
    method: 'POST', path: '/api/v1/wallet/campaign-templates/campaigns', idempotencyKey: false,
    required: ['templateKey', 'programId', 'name', 'asset', 'rewardQuantity'],
    // `basketMatch` / `rewardBasketMatch`: the campaign product of the basket templates (NTH_ITEM_DISCOUNT,
    // FIXED_PRICE, BUNDLE) and the reward product of BUNDLE.
    optional: ['eventTypeCode', 'minAmountMinor', 'rewardType', 'rewardOptions', 'payerType', 'payerAccountRef', 'totalBudgetMinor', 'startsAt', 'endsAt', 'displayMetadata', 'refereeRewardQuantity', 'bonusQuantity', 'tierEveryN', 'basketMatch', 'rewardBasketMatch'],
  },
  listCampaigns: {
    method: 'GET', path: '/api/v1/wallet/campaigns', idempotencyKey: false,
    query: ['programId', 'kind', 'merchantId'],
  },
  createCampaign: {
    method: 'POST', path: '/api/v1/wallet/campaigns', idempotencyKey: false,
    required: ['programId', 'name', 'asset'],
    optional: ['payerType', 'payerAccountRef', 'accrualTiming', 'accrualDelayDays', 'startsAt', 'endsAt', 'stackable', 'priority', 'exclusiveGroup', 'perOperationCapMinor', 'minTransactionAmountMinor', 'totalBudgetMinor', 'perUserCapMinor', 'displayMetadata', 'ruleSet', 'calculatorType', 'calculatorParams', 'kind', 'rewardForm', 'rewardTransferable', 'rewardExpiryDays', 'rewardConfig', 'rewardLimits', 'reviewTimeoutHours', 'reviewTimeoutAction', 'budgetAlertPercent', 'paidRewardOnReversal', 'rewardType', 'rewardOptions', 'variants', 'ownerMerchantId', 'rewardSpendScope', 'applyMode', 'redemptionChannel', 'partnerName'],
  },
  getCampaign: { method: 'GET', path: '/api/v1/wallet/campaigns/:campaignId', idempotencyKey: false },
  copyCampaign: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/copy', idempotencyKey: false,
    optional: ['name', 'startsAt', 'endsAt'],
  },
  createCampaignVersion: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/versions', idempotencyKey: false,
    optional: ['ruleSet', 'calculatorType', 'calculatorParams', 'rewardConfig', 'rewardSpendScope', 'applyMode'],
  },
  updateCampaignVersion: {
    method: 'PATCH', path: '/api/v1/wallet/campaign-versions/:versionId', idempotencyKey: false,
    optional: ['ruleSet', 'calculatorType', 'calculatorParams', 'rewardConfig', 'rewardSpendScope', 'applyMode'],
  },
  submitCampaignVersion: { method: 'POST', path: '/api/v1/wallet/campaign-versions/:versionId/submit', idempotencyKey: false },
  setCampaignStatus: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/status', idempotencyKey: false,
    required: ['targetStatus'],
  },
  // Resumes a paused campaign on its approved version (not a new go-live).
  resumeCampaign: { method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/resume', idempotencyKey: false },
  updateCampaignDisplay: {
    method: 'PUT', path: '/api/v1/wallet/campaigns/:campaignId/display', idempotencyKey: false,
    required: ['displayMetadata'],
  },
  updateCampaignEngagementSettings: {
    method: 'PUT', path: '/api/v1/wallet/campaigns/:campaignId/engagement-settings', idempotencyKey: false,
    optional: ['rewardType', 'rewardOptions', 'variants'],
  },
  // Payment-time use of a coupon campaign's coupons (also on a live campaign).
  updateCampaignCouponPaymentSettings: {
    method: 'PUT', path: '/api/v1/wallet/campaigns/:campaignId/coupon-payment', idempotencyKey: false,
    required: ['usableAtPayment'],
    optional: ['minPaymentAmountMinor'],
  },
  requestSponsorActivation: { method: 'POST', path: '/api/v1/wallet/campaign-versions/:versionId/sponsor-activation', idempotencyKey: false },
  resendSponsorCode: { method: 'POST', path: '/api/v1/wallet/sponsor-requests/:requestId/resend', idempotencyKey: false },
  confirmSponsorCode: {
    method: 'POST', path: '/api/v1/wallet/sponsor-requests/:requestId/confirm', idempotencyKey: false,
    required: ['code'],
  },
  cancelSponsorRequest: { method: 'POST', path: '/api/v1/wallet/sponsor-requests/:requestId/cancel', idempotencyKey: false },
  getSponsorBudget: { method: 'GET', path: '/api/v1/wallet/campaigns/:campaignId/sponsor-budget', idempotencyKey: false },
  increaseSponsorBudget: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/sponsor-budget/increase', idempotencyKey: false,
    required: ['newTotalBudgetMinor'],
  },
  decreaseSponsorBudget: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/sponsor-budget/decrease', idempotencyKey: false,
    required: ['newTotalBudgetMinor'],
  },
  getCampaignEngagementReport: {
    method: 'GET', path: '/api/v1/wallet/campaigns/:campaignId/engagement-report', idempotencyKey: false,
    query: ['from', 'to'],
  },
  // Budget change of a live campaign you fund yourself (not business-funded); another person approves it in the panel.
  requestCampaignBudgetChange: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/budget-changes', idempotencyKey: false,
    required: ['newBudgetMinor', 'reason'],
  },
  listCampaignBudgetChanges: {
    method: 'GET', path: '/api/v1/wallet/campaigns/:campaignId/budget-changes', idempotencyKey: false,
    query: ['status', 'limit'],
  },
  // Campaign announcement: sent once when the campaign first goes live (or at `sendAt`, whichever is later);
  // changeable only before that.
  getCampaignAnnouncement: { method: 'GET', path: '/api/v1/wallet/campaigns/:campaignId/announcement', idempotencyKey: false },
  setCampaignAnnouncement: {
    method: 'PUT', path: '/api/v1/wallet/campaigns/:campaignId/announcement', idempotencyKey: false,
    required: ['channels', 'audience', 'title', 'body'], optional: ['segmentId', 'sendAt'],
  },
  removeCampaignAnnouncement: { method: 'DELETE', path: '/api/v1/wallet/campaigns/:campaignId/announcement', idempotencyKey: false },
  previewCampaignAnnouncement: {
    method: 'POST', path: '/api/v1/wallet/campaigns/:campaignId/announcement/preview', idempotencyKey: false,
    required: ['channels', 'audience', 'title', 'body'], optional: ['segmentId', 'sendAt'],
  },

  // Top-up by open banking / request-to-pay / shopping loan (`method`); the loan steps follow
  // the operation the method top-up returned.
  // The methods a program offers: `topupMethods` for `startMethodTopup`, `topupFormMethods` for the card top-up form.
  getProgramTopupMethods: { method: 'GET', path: '/api/v1/wallet/programs/:programId/topup-methods', idempotencyKey: false },
  // Banks the customer can choose for an open banking top-up (`bankCode` goes to `startMethodTopup`).
  listMethodTopupBanks: {
    method: 'GET', path: '/api/v1/wallet/topups/method/banks', idempotencyKey: false,
    query: ['programId', 'method'],
    requiredQuery: ['programId', 'method'],
  },
  startMethodTopup: {
    method: 'POST', path: '/api/v1/wallet/topups/method', idempotencyKey: true,
    required: ['method', 'creditWalletAccountId', 'amount', 'currency'],
    optional: ['returnUrl', 'bankCode', 'iban', 'accountHolderName', 'buyer', 'billingAddress', 'shippingAddress'],
  },
  startLoanTopupVerification: {
    method: 'POST', path: '/api/v1/wallet/topups/:operationId/loan/verification', idempotencyKey: false,
    required: ['identityNumber', 'birthDate', 'phone'],
  },
  // A new code for the started verification (no body): 429 `WALLET_OTP_COOLDOWN` within 60 seconds,
  // 429 `WALLET_OTP_RESEND_LIMIT` after five codes.
  resendLoanTopupVerification: { method: 'POST', path: '/api/v1/wallet/topups/:operationId/loan/verification/resend', idempotencyKey: false },
  getLoanTopupOffers: {
    method: 'POST', path: '/api/v1/wallet/topups/:operationId/loan/offers', idempotencyKey: false,
    required: ['verificationId', 'code'],
  },
  startLoanTopupOffer: {
    method: 'POST', path: '/api/v1/wallet/topups/:operationId/loan/start', idempotencyKey: true,
    required: ['offerId'],
    // `consent`: `{ textId, version, acceptedAt }` of the loan consent text the customer accepted (kept).
    optional: ['consent'],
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
  WalletFeeOperationType,
  WalletOperationType,
  WalletFeeResultKind,
  WalletFeeReason,
  WalletFeeRail,
  WalletFeeRecipientType,
  WalletFeeSpendRegion,
  WalletFeeCardEntryMode,
  WalletFeeClamp,
  WalletFeeAllowanceUnit,
  WalletFeeAllowancePeriod,
  WalletInitiationChannel,
  WalletFeeErrorCode,
  isWalletFeeRequoteRequired,
  WalletCardFeeStatus,
  WALLET_BULK_INSUFFICIENT_FUNDS_DETAIL_FIELDS,
  WALLET_FEE_REFUND_PURPOSE_PREFIX,
  walletFeeRefundMovement,
  WalletCustomerSessionRevokeReason,
  WalletCustomerSessionDeliveryChannel,
  WalletCustomerSessionOtpPurpose,
  WalletCustomerEnrollmentStatus,
  WalletCustomerIdentityStatus,
  WalletCustomerAttachStatus,
  WalletCustomerSessionErrorCode,
  WALLET_CUSTOMER_PASSWORD_POLICY_CODES,
  WalletBasketUnit,
  WalletBasketErrorCode,
  WALLET_BASKET_ITEM_FIELDS,
  WALLET_BASKET_AMOUNT_FIELDS,
  WALLET_BASKET_MAX_ITEMS,
  WalletPriceQuoteErrorCode,
  WalletCampaignCalculatorType,
  WalletCampaignApplyMode,
  WalletCouponRedemptionChannel,
  WalletPartnerCouponStatus,
  WalletFundingCardSetupStatus,
  WalletFundingCardFailureReason,
  WalletTopupFormMethod,
  WalletLoanTopupErrorCode,
  WALLET_ORDER_DESCRIPTION_MAX,
  WALLET_BASKET_QUANTITY_PATTERN,
  WALLET_BASKET_VAT_RATE_PATTERN,
  WALLET_BASKET_DETAIL_FIELDS,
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
