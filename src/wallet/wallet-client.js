'use strict';

const { ConfigurationError } = require('../errors');
const {
  WALLET_ROUTES,
  WALLET_AMOUNT_FIELDS,
  WALLET_NESTED_FIELDS,
  WALLET_CUSTOMER_CONTACT_FIELDS,
  WALLET_CUSTOMER_CONTACT_EMAIL_MAX,
  WalletAccountType,
  WalletQrImageFormat,
} = require('./wallet-values');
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
const { checkWalletBasket } = require('./wallet-basket');
const { WalletCustomerTokens, toCustomerSessionError } = require('./wallet-customer-tokens');
const { WalletPortalClient } = require('./wallet-portal-client');

/**
 * Wallet — `/api/v1/wallet/*`, the merchant server-to-server surface of the
 * closed-loop wallet.
 *
 * Every route is authenticated by the API key's per-request Ed25519 signature,
 * so every call is sent signed (reads included); the merchant, its programs and
 * its end users come from the signing key. The key also needs:
 *   - the `WALLET_SERVICE` product (otherwise 403 `PRODUCT_NOT_ENABLED`), and
 *   - the wallet permission behind the route (otherwise 403
 *     `WALLET_INSUFFICIENT_SCOPE`): `wallet:*:read` for reads,
 *     `wallet:program|enduser|limit|fee:manage` for set-up,
 *     `wallet:operation:intervene` for moving money inside the wallet,
 *     `wallet:bank-payout:operate` for IBAN transfers and bank withdrawals,
 *     `wallet:qr:manage`, `wallet:bulk:create`, `wallet:bulk:approve`,
 *     `wallet:enduser:kyc-override` for the KYC level.
 *
 * Amounts are minor units as decimal strings (`"12550"` = 125.50 TRY). A call
 * that moves money for an end user names that end user (`endUserId`,
 * `buyerEndUserId`); the source account must belong to them or the answer is
 * 404 `WALLET_NOT_FOUND`.
 *
 * Responses are the gateway envelope's `data`, unwrapped. List calls return
 * `{ items, nextCursor, hasMore, raw }`.
 *
 * Customer sessions: `customerSessions` opens a merchant-vouched session for an
 * end user created with `customerContact` (permission
 * `wallet:customer-session:create`); `portal({ customerKey, tokenStore })`
 * then calls the customer's own portal routes with that session.
 */
class WalletClient {
  constructor(api) {
    this.api = api;
    const call = (route, params, body, idempotencyKey, extra) => invoke(api, route, params, body, idempotencyKey, extra);
    this.programs = new WalletPrograms(call);
    this.endUsers = new WalletEndUsers(call);
    this.wallets = new WalletAccounts(call);
    this.deposits = new WalletDeposits(call);
    this.corporate = new WalletCorporate(call);
    this.fees = new WalletFees(call);
    this.transfers = new WalletTransfers(call);
    this.withdrawals = new WalletWithdrawals(call);
    this.operations = new WalletOperations(call);
    this.topups = new WalletTopups(call);
    this.payments = new WalletPayments(call);
    this.qr = new WalletQr(api, call);
    this.bulkPayouts = new WalletBulkPayouts(call);
    this.rewards = new WalletRewards(call);
    this.promoCredits = new WalletPromoCredits(call);
    this.segments = new WalletSegments(call);
    this.loyalty = new WalletLoyalty(call);
    this.referrals = new WalletReferrals(call);
    this.coupons = new WalletCoupons(call);
    this.quests = new WalletQuests(call);
    this.leaderboards = new WalletLeaderboards(call);
    this.campaigns = new WalletCampaigns(call);
    this.customerSessions = new WalletCustomerSessions(call);
    // One refresher per client: the single-flight lock is per customer across
    // every portal client this LunixiClient hands out. Not enumerable: it is
    // state, not a sub-client.
    Object.defineProperty(this, 'customerTokens', {
      value: new WalletCustomerTokens(this.customerSessions),
      enumerable: false,
    });
  }

  /** Checks the key reaches the wallet (signature, product, a `wallet:*:manage` permission). */
  async ping() {
    return unwrap(await invoke(this.api, 'ping'));
  }

  /**
   * The customer's own portal routes (`/api/portal/v1/wallet/me/*`) with a
   * merchant-vouched session. Every call carries `Authorization: Bearer
   * <accessToken>` and the Ed25519 signature of this client's key (the key
   * that opened the session).
   *
   * `customerKey` names the customer in `tokenStore` (for example
   * `${programId}:${externalCustomerId}`); `tokenStore` keeps the session
   * tokens (`get` / `set` / `delete`, encrypted at rest by you). The access
   * token is refreshed when it is about to expire or the gateway reports it
   * expired, one refresh at a time per customer. `endUserIp` (the customer's
   * IP as your server saw it, IPv4 or IPv6) is sent on every portal call as
   * `X-Lunixi-End-User-Ip`, a signal only (3-D Secure, fraud).
   */
  portal({ customerKey, tokenStore, refreshSkewSeconds, endUserIp } = {}) {
    return new WalletPortalClient(this.api, this.customerTokens, { customerKey, tokenStore, refreshSkewSeconds, endUserIp });
  }
}

class WalletPrograms {
  constructor(call) { this.call = call; }

  /** The wallet programs of the signing merchant. */
  async listMine() {
    return toPage(await this.call('listMyPrograms'));
  }

  /**
   * Sets the end user whose wallet collects the program's merchant payments.
   * Omitting `collectionEndUserId` clears the anchor.
   */
  async setCollectionAnchor(programId, { collectionEndUserId, reason, expectedVersion } = {}) {
    return unwrap(await this.call('setCollectionAnchor', { programId }, compact({ collectionEndUserId, reason, expectedVersion })));
  }
}

class WalletEndUsers {
  constructor(call) { this.call = call; }

  /**
   * Creates an end user and their default wallet. `phone` is required for
   * PERSONAL; a BUSINESS end user may be opened without it, then
   * `externalCustomerId` is required, `phoneMasked` is `null` and the wallet
   * cannot be found by phone.
   */
  async create(request, idempotencyKey) {
    return unwrap(await this.call('createEndUser', {}, request, idempotencyKey));
  }

  async list(filters = {}) {
    return toPage(await this.call('listEndUsers', { query: filters }));
  }

  async *iterate(filters = {}) {
    yield* paginate((pageFilters) => this.list(pageFilters), filters);
  }

  async get(endUserId) {
    return unwrap(await this.call('getEndUser', { endUserId }));
  }

  /** Finds an end user by the merchant's own customer id. */
  async getByExternalId(externalCustomerId, programId = undefined) {
    return unwrap(await this.call('getEndUserByExternalId', { externalCustomerId, query: compact({ programId }) }));
  }

  async freeze(endUserId, { reason } = {}, idempotencyKey) {
    return unwrap(await this.call('freezeEndUser', { endUserId }, compact({ reason }), idempotencyKey));
  }

  /**
   * Closes the end user: every balance must be zero (409 `WALLET_BALANCE_NOT_ZERO`) and nothing may be
   * pending (409 `WALLET_ENDUSER_PENDING_OPERATIONS`); pending rewards are taken back. Optional `reason`.
   * The Idempotency-Key is required. Returns `{ endUser }`. (`POST /end-users/:endUserId/close`)
   */
  async close(endUserId, { reason } = {}, idempotencyKey) {
    return unwrap(await this.call('closeEndUser', { endUserId }, compact({ reason }), idempotencyKey));
  }

  /**
   * Reopens a CLOSED end user (a returning customer). Optional `reason`; optional `externalCustomerId`
   * links the customer's new number at your business (kept as it is when omitted). When another end user
   * already has that number the gateway answers 409 `WALLET_ENDUSER_EXISTS` with
   * `details: { endUserId, status, matchedBy }`. The Idempotency-Key is required. Returns `{ endUser }`.
   * (`POST /end-users/:endUserId/reopen`)
   */
  async reopen(endUserId, { reason, externalCustomerId } = {}, idempotencyKey) {
    return unwrap(await this.call('reopenEndUser', { endUserId }, compact({ reason, externalCustomerId }), idempotencyKey));
  }

  /**
   * `{ balances }`; each row carries `rewardScopes` (`[{ amountMinor, categories, merchantIds,
   * storeCodes, earliestExpiresAt }]`): the part of `rewardSpendableMinor` spendable only there.
   */
  async getBalances(endUserId) {
    return unwrap(await this.call('getBalances', { endUserId }));
  }

  async getKycLevel(endUserId) {
    return unwrap(await this.call('getKycLevel', { endUserId }));
  }

  /** Records the KYC level from your own verification (`sourceRef` = your KYC session id). */
  async updateKycLevel(endUserId, request, idempotencyKey) {
    return unwrap(await this.call('updateKycLevel', { endUserId }, request, idempotencyKey));
  }

  /** Limit usage per operation type; `operationType` and `currency` narrow the answer. */
  async getLimits(endUserId, { operationType, currency } = {}) {
    return unwrap(await this.call('getLimits', { endUserId, query: compact({ operationType, currency }) }));
  }

  async createWallet(endUserId, { name, currencies } = {}, idempotencyKey) {
    return unwrap(await this.call('createWallet', { endUserId }, compact({ name, currencies }), idempotencyKey));
  }

  /**
   * Starts adding a funding card to the end user's wallet, without a charge
   * (`POST /end-users/:endUserId/funding-cards/setup`, key required). Body: `buyer` and
   * `billingAddress` (the card top-up rule: a missing field is 400
   * `payment.order.field_required` with the paths in `details.fields`); optional `returnUrl`
   * (https, at most 2048, no fragment; `setupId` and `status` are added to it) and
   * `shippingAddress`. Answer: `{ setupId, endUserId, status, url, expiresAt, cardId, card,
   * alreadySaved, failureReason, createdAt, completedAt }`; send the customer to `url` (30
   * minutes). The result comes with `wallet.funding_card.added` / `wallet.funding_card.failed`.
   */
  async startFundingCardSetup(endUserId, request, idempotencyKey) {
    return unwrap(await this.call('startFundingCardSetup', { endUserId }, request, idempotencyKey));
  }

  /** A funding card setup: the same shape as the start answer; `url` only while PENDING. */
  async getFundingCardSetup(endUserId, setupId) {
    return unwrap(await this.call('getFundingCardSetup', { endUserId, setupId }));
  }

  /**
   * The end user's saved funding cards, masked only: `{ items: [{ id, name, maskedNumber,
   * lastFour, expireMonth, expireYear, brand, bankName, createdAt }], cardStorageEnabled }`.
   */
  async listFundingCards(endUserId) {
    return unwrap(await this.call('listFundingCards', { endUserId }));
  }

  /** Removes a saved funding card from the end user's wallet: `{ deleted: true }`. */
  async deleteFundingCard(endUserId, cardId) {
    return unwrap(await this.call('deleteFundingCard', { endUserId, cardId }));
  }
}

class WalletAccounts {
  constructor(call) { this.call = call; }

  /** Adds a currency account to a wallet. */
  async createAccount(walletId, currency, idempotencyKey) {
    return unwrap(await this.call('createWalletAccount', { walletId }, { currency }, idempotencyKey));
  }

  /** Resolves a wallet number or phone to `{ exists, walletNo, maskedName }` before a transfer. */
  async lookup(request) {
    return unwrap(await this.call('lookupWallet', {}, request));
  }
}

class WalletDeposits {
  constructor(call) { this.call = call; }

  /** Bank transfer details the end user pays into to top up. */
  async listInstructions(endUserId) {
    return unwrap(await this.call('listDepositInstructions', { endUserId }));
  }

  async createInstruction(endUserId, { walletAccountId, currency } = {}) {
    return unwrap(await this.call('createDepositInstruction', { endUserId }, compact({ walletAccountId, currency })));
  }

  /** Test only: books an incoming bank transfer as the bank rail would. */
  async simulateInboundCredit(request) {
    return unwrap(await this.call('simulateInboundCredit', {}, request));
  }
}

class WalletCorporate {
  constructor(call) { this.call = call; }

  async create(request, idempotencyKey) {
    return unwrap(await this.call('createCorporateAccount', {}, request, idempotencyKey));
  }

  async list(filters = {}) {
    return toPage(await this.call('listCorporateAccounts', { query: filters }));
  }

  async *iterate(filters = {}) {
    yield* paginate((pageFilters) => this.list(pageFilters), filters);
  }

  /** Imports up to 1000 employees at once; all or nothing (422 writes nothing). */
  async importEmployees(corporateAccountId, rows, idempotencyKey) {
    return unwrap(await this.call('importCorporateEmployees', { corporateAccountId }, { rows }, idempotencyKey));
  }

  async offboardEmployees(corporateAccountId, rows, { reason } = {}, idempotencyKey) {
    return unwrap(await this.call('offboardCorporateEmployees', { corporateAccountId }, compact({ rows, reason }), idempotencyKey));
  }
}

class WalletFees {
  constructor(call) { this.call = call; }

  /**
   * The fee, tax and total charge an operation would cost, and why: the fee
   * rule applied (`appliedRuleKey`, `appliedRuleName`), `resultKind`, the
   * default fee without the rule (`tariffFee`) and the customer's remaining
   * free allowance (`allowance`). With `endUserId` the answer carries a signed
   * `feeQuoteToken` to send back when starting the operation.
   *
   * Card spending (`operationType` `CARD_AUTH`): the optional `merchantCode`
   * (4 digits), `spendRegion` and `cardEntryMode` give the fee a real card
   * spend would be charged; a field left out counts as not provided with the
   * spend. With another `operationType` the gateway refuses them (400
   * `WALLET_VALIDATION`).
   *
   * Card top-up (`TOPUP_CARD`): `amountTooLow` is `true` when fee + tax is not
   * less than the amount; starting that top-up is refused (422
   * `WALLET_TOPUP_AMOUNT_TOO_LOW`, the card is not charged).
   */
  async quote(request) {
    return unwrap(await this.call('quoteFees', {}, request));
  }
}

/**
 * Money moves in two steps: `initiate*` reserves the limit and returns
 * `{ operationId, integrityHash, nonce, otpRequired, … }`; `complete*` with the
 * same `integrityHash` and `nonce` (and the OTP when `otpRequired`) commits it.
 * Quote first to show the fee; send its `feeQuoteToken` back to `initiate*` to
 * hold that fee (`scheduleVersionId` keeps working for older integrations). If
 * the fee changed before the customer confirmed, `initiate*` is refused
 * (`isWalletFeeRequoteRequired(error.code, error.message)`): quote again, show
 * the new fee and ask the customer to confirm again.
 */
class WalletTransfers {
  constructor(call) { this.call = call; }

  async quoteW2W(request) {
    return unwrap(await this.call('quoteW2W', {}, request));
  }

  async initiateW2W(request, idempotencyKey) {
    return unwrap(await this.call('initiateW2W', {}, request, idempotencyKey));
  }

  async completeW2W(operationId, request, idempotencyKey) {
    return unwrap(await this.call('completeW2W', { operationId }, withOperationId(operationId, request), idempotencyKey));
  }

  /**
   * Cancels a W2W transfer (`POST /transfers/w2w/:id/cancel`, no
   * Idempotency-Key). Only for a transfer started with the merchant API that is
   * not completed (`INITIALIZED`, `CHALLENGED`); a completed or held one is
   * refused (`WALLET_OPERATION_STATE_INVALID`). Body: `endUserId`. The
   * transfer becomes `FAILED` (`failureCode: WALLET_TRANSFER_CANCELLED`), the
   * reserved limit is released and `wallet.transfer.failed` is sent; no money
   * moves. A repeat returns the same answer: `operationId`, `status`,
   * `failureCode`.
   */
  async cancelW2W(operationId, request) {
    return unwrap(await this.call('cancelW2W', { operationId }, request));
  }

  /**
   * Sends the code of a W2W transfer again (`POST /transfers/w2w/:id/otp/resend`,
   * no Idempotency-Key). Only for a transfer started with the merchant API that
   * is still waiting for the code. Body: `endUserId`; optional `otpDestination`
   * (must be the first send's destination) and `locale`. The channel and the
   * destination stay as on the first send; refused before `resendAvailableAt`
   * and after the most sends. The previous code stops working. Answer:
   * `operationId`, `otpChannel`, `destinationMasked`, `expiresAt`,
   * `resendAvailableAt`.
   */
  async resendW2WOtp(operationId, request) {
    return unwrap(await this.call('resendW2WOtp', { operationId }, request));
  }

  async quoteW2Iban(request) {
    return unwrap(await this.call('quoteW2Iban', {}, request));
  }

  async initiateW2Iban(request, idempotencyKey) {
    return unwrap(await this.call('initiateW2Iban', {}, request, idempotencyKey));
  }

  async completeW2Iban(operationId, request, idempotencyKey) {
    return unwrap(await this.call('completeW2Iban', { operationId }, withOperationId(operationId, request), idempotencyKey));
  }
}

/** Withdrawal to the end user's own bank account (same two steps as transfers). */
class WalletWithdrawals {
  constructor(call) { this.call = call; }

  async quote(request) {
    return unwrap(await this.call('quoteBankWithdrawal', {}, request));
  }

  async initiate(request, idempotencyKey) {
    return unwrap(await this.call('initiateBankWithdrawal', {}, request, idempotencyKey));
  }

  async complete(operationId, request, idempotencyKey) {
    return unwrap(await this.call('completeBankWithdrawal', { operationId }, withOperationId(operationId, request), idempotencyKey));
  }

  /** `{ operation, history }` */
  async get(operationId) {
    return unwrap(await this.call('getWithdrawal', { operationId }));
  }
}

class WalletOperations {
  constructor(call) { this.call = call; }

  /**
   * List rows carry the basket summary only: `orderDescription`, `basketItemCount`.
   * Filters also include `createdFrom` (inclusive) / `createdTo` (exclusive),
   * ISO 8601; `orderRefPrefix` (case-sensitive, at most 128); `idempotencyKey`
   * (the exact key of the request that opened the operation: find a request
   * whose answer was lost; an empty list means none yet, the request may still
   * be running).
   */
  async list(filters = {}) {
    return toPage(await this.call('listOperations', { query: filters }));
  }

  async *iterate(filters = {}) {
    yield* paginate((pageFilters) => this.list(pageFilters), filters);
  }

  /** `{ operation, history }`; `operation` carries the basket as `payments.get` does. */
  async get(operationId) {
    return unwrap(await this.call('getOperation', { operationId }));
  }

  async getReceipt(operationId) {
    return unwrap(await this.call('getOperationReceipt', { operationId }));
  }
}

class WalletTopups {
  constructor(call) { this.call = call; }

  /**
   * Starts a card top-up. Render `checkoutFormContent` (or follow
   * `redirectUrl` / `threeDsHtml`); the wallet is credited when the payment
   * completes (`wallet.topup.completed`). `buyer` (`name`, `surname`,
   * `identityNumber`, `email`, `gsmNumber`, `ip`) and `billingAddress` are
   * required; a missing field is 400 `payment.order.field_required` and
   * `error.response.details.fields` lists the paths. Retry with a new key.
   * Optional `paymentMethods` (`WalletTopupFormMethod` codes) narrows the methods the payment
   * form opens; a method the program's top-up form does not offer is 400.
   * Optional `fundingCardId` pays with a saved funding card of the credited account's owner
   * (`endUsers.listFundingCards`): not with the `saved*` fields (400 `WALLET_VALIDATION`), the key
   * also needs `wallet:enduser:manage` (403 `WALLET_INSUFFICIENT_SCOPE`), an unknown or removed
   * card is 404 `WALLET_NOT_FOUND`. Optional `endUserId` names the owner (another end user is 400).
   * A new card always goes through 3-D Secure; a saved funding card may be 2D when the POS limits
   * allow it. `force3D: true` forces 3-D Secure (`false`: 400). On the form path the answer also
   * carries `checkoutToken` (the form session), `checkoutTokenExpiresAt` (ISO-8601; start a new
   * top-up after it), `threeDsRequired` (true: send the card to `payments/form/3d`, false:
   * `payments/form/2d`) and `cvcRequired` (ask for the CVC unless it is false). All four are `null`
   * on the `saved*` path.
   */
  async startCard(request, idempotencyKey) {
    return unwrap(await this.call('startCardTopup', {}, request, idempotencyKey));
  }

  /**
   * `{ operation, history }`. A refused top-up carries the bank's reason as
   * `operation.declineCode` (a normalized key such as `INSUFFICIENT_FUNDS`, `null` otherwise);
   * `failureCode` stays as it was.
   */
  async get(operationId) {
    return unwrap(await this.call('getTopup', { operationId }));
  }

  /**
   * Refunds a card top-up to the card. Four eyes: `approverPrincipal` is
   * required and must differ from `requesterPrincipal`; binding them to two
   * real people is your approval flow's job.
   */
  async refund(operationId, request) {
    return unwrap(await this.call('refundTopup', { operationId }, request));
  }

  /** Cash top-up through an agent of the program. */
  async agent(request, idempotencyKey) {
    return unwrap(await this.call('agentTopup', {}, request, idempotencyKey));
  }

  /**
   * The top-up methods of a program: `{ topupMethods, topupFormMethods }`. `topupMethods` are the
   * methods `startMethod` opens (`OPEN_BANKING`, `REQUEST_TO_PAY`, `SHOPPING_LOAN`; `[]` when none);
   * `topupFormMethods` are the methods the card top-up form opens (`WalletTopupFormMethod`; `["CARD"]`
   * without a setting). (`GET /programs/:programId/topup-methods`)
   */
  async getMethods(programId) {
    return unwrap(await this.call('getProgramTopupMethods', { programId }));
  }

  /**
   * Banks the customer can choose for a method top-up: `{ items: [{ bankCode, bankName }] }` (`[]`
   * when the program does not offer the method). `programId` and `method` are required.
   * (`GET /topups/method/banks`)
   */
  async listMethodBanks(filters = {}) {
    return unwrap(await this.call('listMethodTopupBanks', { query: filters }));
  }

  /**
   * Starts a top-up by open banking, request-to-pay or shopping loan (method). Body: `method`,
   * `creditWalletAccountId`, `amount`, `currency`; optional `returnUrl`, `bankCode`, `iban`,
   * `accountHolderName`, `buyer`, `billingAddress`, `shippingAddress`. The Idempotency-Key is required.
   * (`POST /topups/method`)
   */
  async startMethod(request, idempotencyKey) {
    return unwrap(await this.call('startMethodTopup', {}, request, idempotencyKey));
  }

  /**
   * Shopping-loan top-up: starts the customer's verification (a code is sent). Body: `identityNumber`,
   * `birthDate`, `phone`. (`POST /topups/:operationId/loan/verification`)
   */
  async startLoanVerification(operationId, request) {
    return unwrap(await this.call('startLoanTopupVerification', { operationId }, request));
  }

  /**
   * Shopping-loan top-up: sends the started verification's code again (no body; the identity,
   * birth date and phone are not asked again): `{ verificationId, maskedPhone, expiresAt,
   * resendAvailableAt }`. Within 60 seconds 429 `WALLET_OTP_COOLDOWN` (`details.retryAfterSeconds`);
   * after five codes 429 `WALLET_OTP_RESEND_LIMIT`. (`POST /topups/:operationId/loan/verification/resend`)
   */
  async resendLoanVerification(operationId) {
    return unwrap(await this.call('resendLoanTopupVerification', { operationId }));
  }

  /**
   * Shopping-loan top-up: the loan offers after the code. Body: `verificationId`, `code`.
   * (`POST /topups/:operationId/loan/offers`)
   */
  async getLoanOffers(operationId, request) {
    return unwrap(await this.call('getLoanTopupOffers', { operationId }, request));
  }

  /**
   * Shopping-loan top-up: starts the chosen offer. Body: `offerId`; optional `consent`
   * (`{ textId, version, acceptedAt }`: the id and version of the consent text the customer accepted,
   * and when, ISO-8601 with a time zone). The Idempotency-Key is required.
   * Errors of the loan steps: `WalletLoanTopupErrorCode`.
   * (`POST /topups/:operationId/loan/start`)
   */
  async startLoan(operationId, request, idempotencyKey) {
    return unwrap(await this.call('startLoanTopupOffer', { operationId }, request, idempotencyKey));
  }
}

/**
 * The end user pays the merchant. The creditor is the wallet terminal bound to
 * the signing key (`WALLET_TERMINAL_*` 403 without one); a `businessAccountId`
 * in the body is refused.
 */
class WalletPayments {
  constructor(call) { this.call = call; }

  /**
   * Asks the buyer (by wallet number or phone) to pay; approve with `approve()`.
   * `basketItems` is required (at least one item, prices adding up to
   * `amount`); `orderDescription` is the order title the buyer sees.
   * Optional `priceQuoteId` (from `priceBasket()`) applies the instant discount.
   * Optional `couponCode` and `pointsToUse` (positive integer string) apply a
   * coupon and loyalty points at payment: the answer adds `discountTotal`,
   * `customerCharge` (taken from the buyer's balance: `buyerTotalCharge` −
   * `discountTotal`) and `discounts`. The business receives the full `amount`.
   */
  async request(request, idempotencyKey) {
    return unwrap(await this.call('requestPayment', {}, request, idempotencyKey));
  }

  /**
   * Platform payment (`POST /payments/platform/buy`, key permission
   * `wallet:payment:platform`): asks the buyer to pay any business wallet of
   * the program, named by the business's own customer id
   * (`businessExternalCustomerId`, required; a business wallet in the buyer's
   * program). The buyer is `buyerExternalCustomerId`, `buyerWalletNo` or
   * `buyerPhone`. Same body as `request()` without `cashierRef` (400); same
   * answer. Approve with `approve()` (`wallet:operation:intervene`); with this
   * permission `refund()` works only on payments started here.
   */
  async platformBuy(request, idempotencyKey) {
    return unwrap(await this.call('requestPlatformPayment', {}, request, idempotencyKey));
  }

  /**
   * Coupon / points preview at payment (`POST /payments/quote`): the coupon
   * discount, the points used and their value, the remaining amount and the
   * most points usable. Body: `amount`, `currency`; optional `buyerWalletNo`,
   * `buyerPhone`, `couponCode`, `pointsToUse` (omit it to read only
   * `maxUsablePoints`). Reserves nothing; fees and tax are not part of it.
   */
  async quote(request) {
    return unwrap(await this.call('quotePaymentDiscount', {}, request));
  }

  /**
   * Instant discount at the till, before payment (`POST /baskets/price`, no key). Body:
   * `amount`, `currency`, `basketItems` (checked as for `request()`), the customer as
   * `buyerWalletNo`, `buyerPhone` or `paymentCode` (only read, not used up), optional
   * `orderDescription`. Answer: `{ quoteId, currency, amount, discountTotal, payableAmount,
   * expiresAt, discounts: [{ campaignId, amount, lines: [{ lineNo, amount }] }] }`. `quoteId` is
   * `null` when no INSTANT campaign applies; otherwise send it as `priceQuoteId` on `request()`,
   * `platformBuy()` or `collect()` within 2 minutes, with the same customer, terminal, basket and
   * amount (single use; refusals: `WalletPriceQuoteErrorCode`).
   */
  async priceBasket(request) {
    return unwrap(await this.call('priceBasket', {}, request));
  }

  async approve(operationId, request, idempotencyKey) {
    return unwrap(await this.call('approvePayment', { operationId }, request, idempotencyKey));
  }

  /**
   * Collects with the payment code the buyer shows (customer-presented).
   * `basketItems` is required: the lines of the till receipt, prices adding up
   * to `amount`. A basket error is answered before the code is used up.
   * Optional `couponCode` applies a coupon at payment; points are chosen by
   * the customer when creating the code (`pointsToUse` here is refused, 400
   * `WALLET_POINTS_NOT_ACCEPTED`). The answer carries `discountTotal`,
   * `customerCharge` and `discounts`.
   */
  async collect(request, idempotencyKey) {
    return unwrap(await this.call('collectByCode', {}, request, idempotencyKey));
  }

  /**
   * `{ operation, history }`. `operation` carries `basketItems` (with
   * `lineNo`), `orderDescription`, `basketItemCount` and `basketDigest`; all
   * four are `null` without a basket. `discountAmount` is the coupon / points
   * discount (`"0"` without one) and `discounts` its lines (empty array).
   */
  async get(operationId) {
    return unwrap(await this.call('getPayment', { operationId }));
  }

  /**
   * Refunds a completed payment in full or in part. Without `amount` and
   * `items` the remaining amount is refunded; `amount` refunds part of it;
   * `items` (`[{ lineNo, amount?, quantity? }]`, the payment's basket lines)
   * names the returned products and, without `amount`, sets it to their sum.
   * The payer's fee, tax and the commission go back in proportion. The payment
   * stays `COMPLETED` until the last refund, which makes it `REVERSED`.
   * `currency` and `orderRef` are optional checks against the payment.
   * The key is required and is the refund's identity: after a timeout or a 5xx
   * retry with the same key; a repeat returns the same refund with
   * `replayed: true`; a new key is a new refund. Send it with the key of a terminal bound to the business
   * account that received the payment; another business account's key gets 404.
   * `refundedAmount` includes the coupon / points discount; what goes back to the customer is
   * `customerRefundAmount` (`customerCashAmount` to the main balance, `customerRewardAmount` to the
   * reward balance), the discount's payer gets `discountRefundAmount`; `totalCustomerRefunded` sums
   * every refund. They are `null` on an old refund whose split cannot be proven.
   */
  async refund(operationId, request, idempotencyKey) {
    return unwrap(await this.call('refundPayment', { operationId }, request ?? {}, idempotencyKey));
  }

  async getCommission(businessAccountId) {
    return unwrap(await this.call('getBusinessCommission', { businessAccountId }));
  }
}

class WalletQr {
  constructor(api, call) {
    this.api = api;
    this.call = call;
  }

  /**
   * Static QR codes carry no amount; dynamic ones require it. A
   * `MERCHANT_DYNAMIC` QR requires `basketItems` (kept with the QR and copied to
   * the payment); the other types refuse a basket.
   */
  async create(request, idempotencyKey) {
    return unwrap(await this.call('createQr', {}, request, idempotencyKey));
  }

  async list(filters = {}) {
    return toPage(await this.call('listQr', { query: filters }));
  }

  async *iterate(filters = {}) {
    yield* paginate((pageFilters) => this.list(pageFilters), filters);
  }

  async get(qrId) {
    return unwrap(await this.call('getQr', { qrId }));
  }

  /**
   * The QR as an image: `{ contentType, data: Buffer }`.
   * `format` is `svg` (default) or `png`; `scale` 1-20.
   */
  async image(qrId, { format, scale } = {}) {
    if (format !== undefined && !Object.values(WalletQrImageFormat).includes(format)) {
      throw new ConfigurationError(`QR image format must be one of ${Object.values(WalletQrImageFormat).join(', ')}.`);
    }
    if (scale !== undefined && (!Number.isSafeInteger(scale) || scale < 1 || scale > 20)) {
      throw new ConfigurationError('QR image scale must be an integer 1-20.');
    }
    return this.call('getQrImage', { qrId, query: compact({ format, scale }) });
  }

  async revoke(qrId) {
    return unwrap(await this.call('revokeQr', { qrId }));
  }

  /** Decodes a scanned QR payload. */
  async parse(payload) {
    return unwrap(await this.call('parseQr', {}, { payload }));
  }
}

/**
 * Bulk payouts follow maker-checker: the approver must be a DIFFERENT key than
 * the creator (the principal is the signing key id). Creating needs
 * `wallet:bulk:create`; submit, approve, process and retry-failed need
 * `wallet:bulk:approve` — so the maker key holds both, the checker key holds
 * `wallet:bulk:approve`.
 */
class WalletBulkPayouts {
  constructor(call) { this.call = call; }

  async create(request, idempotencyKey) {
    return unwrap(await this.call('createBulkPayout', {}, request, idempotencyKey));
  }

  async list(filters = {}) {
    return toPage(await this.call('listBulkPayouts', { query: filters }));
  }

  async get(batchId) {
    return unwrap(await this.call('getBulkPayout', { batchId }));
  }

  async listItems(batchId, filters = {}) {
    return toPage(await this.call('listBulkPayoutItems', { batchId, query: filters }));
  }

  async submit(batchId) {
    return unwrap(await this.call('submitBulkPayout', { batchId }));
  }

  /** `approve: false` declines the batch with `reason`. */
  async approve(batchId, { approve = true, reason } = {}) {
    return unwrap(await this.call('approveBulkPayout', { batchId }, compact({ approve, reason })));
  }

  async reject(batchId, { reason } = {}) {
    return unwrap(await this.call('rejectBulkPayout', { batchId }, compact({ reason })));
  }

  async process(batchId) {
    return unwrap(await this.call('processBulkPayout', { batchId }));
  }

  async retryFailed(batchId) {
    return unwrap(await this.call('retryFailedBulkPayout', { batchId }));
  }
}

/** Event rewards: report customer events, read the rewards they earned, export grants. */
class WalletRewards {
  constructor(call) { this.call = call; }

  /**
   * Reward event types defined for your program. Filters: `programId`, `status` (`ACTIVE`, `DISABLED`,
   * `ARCHIVED`; all, archived included, when omitted). (`GET /reward-event-types`)
   */
  async listEventTypes(filters = {}) {
    return toPage(await this.call('listRewardEventTypes', { query: filters }));
  }

  /**
   * Reports a customer event that may earn a reward. The same eventId again earns nothing new (replayed:
   * true). Body: `programId`, `eventTypeCode`, `eventId`, `endUserId`, `occurredAt`; optional `attributes`,
   * `triggeringOperationId`, `deviceRef`, `attestation`. (`POST /reward-events`)
   */
  async submitEvent(request) {
    return unwrap(await this.call('submitRewardEvent', {}, request));
  }

  /**
   * Previews which rewards an event would earn; nothing is written. Body: `programId`, `eventTypeCode`,
   * `eventId`, `endUserId`, `occurredAt`; optional `attributes`, `triggeringOperationId`, `deviceRef`,
   * `attestation`. (`POST /reward-events/dry-run`)
   */
  async dryRunEvent(request) {
    return unwrap(await this.call('dryRunRewardEvent', {}, request));
  }

  /**
   * Sends the verifier attestation of an event whose type is verified by a signed attestation (written once).
   * Body: `attestation`. (`POST /reward-events/:rewardEventId/attestation`)
   */
  async attestEvent(rewardEventId, request) {
    return unwrap(await this.call('attestRewardEvent', { rewardEventId }, request));
  }

  /**
   * Reported reward events. Filters: `programId`, `endUserId`, `status`, `eventTypeCode`, `limit`.
   * (`GET /reward-events`)
   */
  async listEvents(filters = {}) {
    return toPage(await this.call('listRewardEvents', { query: filters }));
  }

  /** One reward event. (`GET /reward-events/:rewardEventId`) */
  async getEvent(rewardEventId) {
    return unwrap(await this.call('getRewardEvent', { rewardEventId }));
  }

  /**
   * Cancels a reward event (its pending rewards are not paid). Optional: `reason`.
   * (`POST /reward-events/:rewardEventId/cancel`)
   */
  async cancelEvent(rewardEventId, request = {}) {
    return unwrap(await this.call('cancelRewardEvent', { rewardEventId }, request));
  }

  /**
   * Rewards earned from events. Filters: `campaignId`, `status`, `endUserId`, `beneficiaryRole`, `limit`.
   * (`GET /reward-awards`)
   */
  async listAwards(filters = {}) {
    return toPage(await this.call('listRewardAwards', { query: filters }));
  }

  /**
   * Rewards granted to end users (every source). Filters: `campaignId`, `endUserId`, `status`, `sourceKind`,
   * `limit`. (`GET /reward-grants`)
   */
  async listGrants(filters = {}) {
    return toPage(await this.call('listRewardGrants', { query: filters }));
  }

  /**
   * Granted rewards as export rows (rows, nextCursor). Filters: `from`, `to`, `campaignId`, `limit`,
   * `cursor`. (`GET /reward-grants/export`)
   */
  async exportGrants(filters = {}) {
    return unwrap(await this.call('exportRewardGrants', { query: filters }));
  }

  /**
   * The unified reward ledger: every reward type (cashback, event, referral, promo credit, coupon, quest,
   * leaderboard, badge) in one stream, oldest first. Filters: `from`, `to` (window at most 366 days),
   * `campaignId`, `endUserId`, `types` (comma-separated, e.g. `CASHBACK,BADGE`), `limit` (1-1000),
   * `cursor`. Returns `{ rows, nextCursor }`; amounts are minor-unit strings. Permission
   * `wallet:report:read`. (`GET /reward-ledger/export`)
   */
  async exportLedger(filters = {}) {
    return unwrap(await this.call('exportRewardLedger', { query: filters }));
  }

  /**
   * What the end user can earn now (campaigns open to them). Filters: `programId`, `language`, `merchantId`
   * (only campaigns at this business) (`programId` required). (`GET /end-users/:endUserId/earn-opportunities`)
   */
  async getEarnOpportunities(endUserId, filters = {}) {
    return unwrap(await this.call('getEarnOpportunities', { endUserId, query: filters }));
  }

  /**
   * The end user's reward movements (cashback, event reward, referral, promo credit, coupon, quest,
   * leaderboard), newest first. Filters: `language`, `limit` (1-100), `cursor`, `kinds` (comma-separated,
   * e.g. `CASHBACK,EVENT,REFERRAL`, at most 10). Items carry `rewardKind`, `amountMinor`, `asset`, `status`,
   * `campaignId`, `campaignName`, `title`, `description`. Permission `wallet:enduser:read`.
   * (`GET /end-users/:endUserId/reward-history`)
   */
  async listHistory(endUserId, filters = {}) {
    return toPage(await this.call('listEndUserRewardHistory', { endUserId, query: filters }));
  }
}

/**
 * Customer groups (segments): list groups and members, add or remove up to 1000 customers per request on a
 * manually managed group. Permissions `wallet:segment:read` / `wallet:segment:write`.
 */
class WalletSegments {
  constructor(call) { this.call = call; }

  /** Customer groups. Filter: `programId`. (`GET /segments`) */
  async list(filters = {}) {
    return toPage(await this.call('listSegments', { query: filters }));
  }

  /** Members of a group, cursor paged. Filters: `limit` (1-200), `cursor`. (`GET /segments/:segmentId/members`) */
  async listMembers(segmentId, filters = {}) {
    return toPage(await this.call('listSegmentMembers', { segmentId, query: filters }));
  }

  /**
   * Adds customers to a manually managed group. Body: `endUserIds` (1-1000), `reason` (3-400 characters).
   * Row results: `ADDED`, `ALREADY_MEMBER`, `NOT_FOUND`. The Idempotency-Key is required.
   * (`POST /segments/:segmentId/members`)
   */
  async addMembers(segmentId, request, idempotencyKey) {
    return unwrap(await this.call('addSegmentMembers', { segmentId }, request, idempotencyKey));
  }

  /**
   * Removes customers from a manually managed group. Body: `endUserIds` (1-1000), `reason`. Row results:
   * `REMOVED`, `NOT_MEMBER`. The Idempotency-Key is required. (`POST /segments/:segmentId/members/remove`)
   */
  async removeMembers(segmentId, request, idempotencyKey) {
    return unwrap(await this.call('removeSegmentMembers', { segmentId }, request, idempotencyKey));
  }
}

/**
 * Loyalty of an end user: points, points about to expire, tier and distance to the next tier, badges, the
 * points ledger, and converting points into balance on the customer's own wallet account. Permissions
 * `wallet:loyalty:read` / `wallet:loyalty:redeem`.
 */
class WalletLoyalty {
  constructor(call) { this.call = call; }

  /**
   * Points balance per loyalty program with the points expiring within `expiringWithinDays` (1-366, default
   * 30), tier with `nextTier`, and badges. Filter: `loyaltyProgramId`. (`GET /end-users/:endUserId/loyalty`)
   */
  async getSummary(endUserId, filters = {}) {
    return unwrap(await this.call('getLoyaltySummary', { endUserId, query: filters }));
  }

  /**
   * Points movements, newest first. Filters: `loyaltyProgramId` (required when the program has several
   * loyalty programs), `limit` (1-200), `cursor`. (`GET /end-users/:endUserId/loyalty/ledger`)
   */
  async listLedger(endUserId, filters = {}) {
    return toPage(await this.call('listLoyaltyLedger', { endUserId, query: filters }));
  }

  /**
   * Converts points into balance on the customer's own wallet account, at the program's rate. Body:
   * `loyaltyProgramId`, `walletAccountId`, `points` (positive integer string). The Idempotency-Key is
   * required. (`POST /end-users/:endUserId/loyalty/redeem`)
   */
  async redeem(endUserId, request, idempotencyKey) {
    return unwrap(await this.call('redeemLoyaltyPoints', { endUserId }, request, idempotencyKey));
  }
}

/** Promo credit: grant a campaign credit to an end user, list and reverse it. */
class WalletPromoCredits {
  constructor(call) { this.call = call; }

  /**
   * Grants promo credit to an end user from a campaign budget. The same externalRef never grants twice. Body:
   * `programId`, `campaignId`, `endUserId`, `amountMinor`, `reasonCode`, `externalRef`; optional
   * `reasonText`. The Idempotency-Key is required. (`POST /promo-credits`)
   */
  async grant(request, idempotencyKey) {
    return unwrap(await this.call('grantPromoCredit', {}, request, idempotencyKey));
  }

  /** Promo credits. Filters: `campaignId`, `endUserId`, `status`, `limit`. (`GET /promo-credits`) */
  async list(filters = {}) {
    return toPage(await this.call('listPromoCredits', { query: filters }));
  }

  /** Reverses a promo credit. Optional: `reason`. (`POST /promo-credits/:promoCreditId/reverse`) */
  async reverse(promoCreditId, request = {}) {
    return unwrap(await this.call('reversePromoCredit', { promoCreditId }, request));
  }
}

/** Referrals (invite and earn): referral codes, invites, attaching a referee, funnel and lists. */
class WalletReferrals {
  constructor(call) { this.call = call; }

  /** The end user's referral code; created on first call. (`POST /end-users/:endUserId/referral-code`) */
  async getOrCreateCode(endUserId) {
    return unwrap(await this.call('getOrCreateReferralCode', { endUserId }));
  }

  /**
   * Sets a custom referral code for the end user. Body: `referralCode`; optional `campaignId`.
   * (`PUT /end-users/:endUserId/referral-code`)
   */
  async setCustomCode(endUserId, request) {
    return unwrap(await this.call('setCustomReferralCode', { endUserId }, request));
  }

  /**
   * The end user's referral summary (code, invites, rewards). `rewardAvailable`: the referral campaign is
   * live and its budget is not used up. Filters: `language`. (`GET /end-users/:endUserId/referral`)
   */
  async getSummary(endUserId, filters = {}) {
    return unwrap(await this.call('getEndUserReferral', { endUserId, query: filters }));
  }

  /**
   * Invites a phone number on behalf of the end user. Body: `phone`; optional `sendSms` (`true`: Lunixi sends
   * the invite SMS with the SMS provider your business set up in the panel; without one, 422 and no invite
   * is recorded) and `language` (of the SMS text). Returns `{ invite, smsStatus }`; `smsStatus` is `null`
   * without `sendSms`, otherwise `QUEUED`; the outcome arrives as `wallet.referral.invite_sms_sent` /
   * `wallet.referral.invite_sms_failed`. (`POST /end-users/:endUserId/referral-invites`)
   */
  async createInvite(endUserId, request) {
    return unwrap(await this.call('createReferralInvite', { endUserId }, request));
  }

  /** The end user's invites. Filters: `limit`. (`GET /end-users/:endUserId/referral-invites`) */
  async listInvites(endUserId, filters = {}) {
    return toPage(await this.call('listReferralInvites', { endUserId, query: filters }));
  }

  /**
   * Checks a referral code before sign-up (an invalid code says only valid: false). Filters: `programId`,
   * `language` (`programId` required). (`GET /referral-codes/:code`)
   */
  async validateCode(code, filters = {}) {
    return unwrap(await this.call('validateReferralCode', { code, query: filters }));
  }

  /**
   * Attaches a new end user (referee) to the referrer, by code or by referrer id. Body: `refereeEndUserId`;
   * optional `referralCode`, `referrerEndUserId`, `deviceRef`. (`POST /referrals/attach`)
   */
  async attach(request) {
    return unwrap(await this.call('attachReferral', {}, request));
  }

  /** Referral funnel counts. Filters: `programId`, `campaignId`, `from`, `to`. (`GET /referrals/funnel`) */
  async getFunnel(filters = {}) {
    return unwrap(await this.call('getReferralFunnel', { query: filters }));
  }

  /**
   * Referrers ranked by referral count. Filters: `programId`, `campaignId`, `from`, `to`, `limit`
   * (`programId` required). (`GET /referrals/top-referrers`)
   */
  async listTopReferrers(filters = {}) {
    return toPage(await this.call('listTopReferrers', { query: filters }));
  }

  /**
   * Referrals. Filters: `programId`, `campaignId`, `status`, `reason`, `referrerEndUserId`,
   * `refereeEndUserId`, `from`, `to`, `cursor`, `limit`. (`GET /referrals`)
   */
  async list(filters = {}) {
    return toPage(await this.call('listReferrals', { query: filters }));
  }

  /** One referral. (`GET /referrals/:referralId`) */
  async get(referralId) {
    return unwrap(await this.call('getReferral', { referralId }));
  }
}

/** Coupons: redeem, the end user's coupons, campaign coupon codes and redemptions. */
class WalletCoupons {
  constructor(call) { this.call = call; }

  /**
   * Redeems a coupon code (or coupon QR) for an end user. Body: `programId`, `endUserId`; optional
   * `couponCode`, `qrPayload`, `channel`, `requestRef`. The Idempotency-Key is required.
   * (`POST /coupons/redeem`)
   */
  async redeem(request, idempotencyKey) {
    return unwrap(await this.call('redeemCoupon', {}, request, idempotencyKey));
  }

  /**
   * "Get code": gives the customer one of the coupon campaign's free codes
   * (`POST /campaigns/:campaignId/claim-code`, permission `wallet:reward:event`). Body:
   * `programId`, `endUserId`; optional `requestRef` (the same reference returns the same code),
   * `language`. Answer: `{ coupon: { code, campaignId, title, description, imageUrl, validUntil,
   * redemptionChannel, partnerName } | null, alreadyClaimed }`; no codes left is 409
   * `WALLET_COUPON_OUT_OF_STOCK`. Sends `wallet.coupon.claimed` (without the code).
   */
  async claimCode(campaignId, request) {
    return unwrap(await this.call('claimCouponCode', { campaignId }, request));
  }

  /**
   * The end user's coupons. Filters: `programId`, `language` (`programId` required).
   * (`GET /end-users/:endUserId/coupons`)
   */
  async listForEndUser(endUserId, filters = {}) {
    return toPage(await this.call('listEndUserCoupons', { endUserId, query: filters }));
  }

  /**
   * Adds a coupon code to a coupon campaign. Body: `code`; optional `maxRedemptions`, `validFrom`,
   * `validUntil`. (`POST /campaigns/:campaignId/coupon-codes`)
   */
  async createCode(campaignId, request) {
    return unwrap(await this.call('createCouponCode', { campaignId }, request));
  }

  /**
   * Generates a batch of coupon codes. The same key never generates a second batch. Body: `count`; optional
   * `length`, `prefix`, `validFrom`, `validUntil`. The Idempotency-Key is required.
   * (`POST /campaigns/:campaignId/coupon-codes/generate`)
   */
  async generateCodes(campaignId, request, idempotencyKey) {
    return unwrap(await this.call('generateCouponCodes', { campaignId }, request, idempotencyKey));
  }

  /**
   * The coupon codes of a campaign. Filters: `status`, `batchId`, `beforeId`, `limit`.
   * (`GET /campaigns/:campaignId/coupon-codes`)
   */
  async listCodes(campaignId, filters = {}) {
    return toPage(await this.call('listCouponCodes', { campaignId, query: filters }));
  }

  /** Activates or deactivates a coupon code. Body: `status`. (`POST /coupon-codes/:couponCodeId/status`) */
  async setCodeStatus(couponCodeId, request) {
    return unwrap(await this.call('setCouponCodeStatus', { couponCodeId }, request));
  }

  /** The QR payload of a coupon code. (`GET /coupon-codes/:couponCodeId/qr`) */
  async getCodeQr(couponCodeId) {
    return unwrap(await this.call('getCouponCodeQr', { couponCodeId }));
  }

  /**
   * Coupon redemptions. Filters: `campaignId`, `endUserId`, `status`, `limit`, `channel` (APP, QR, API,
   * PANEL, PAYMENT, PARTNER). (`GET /coupon-redemptions`)
   */
  async listRedemptions(filters = {}) {
    return toPage(await this.call('listCouponRedemptions', { query: filters }));
  }

  /**
   * Partner: checks a partner coupon code without using it (`POST /coupons/partner/verify`,
   * the partner's key with `wallet:coupon:partner`). Body: `programId`, `couponCode`. Answer:
   * `{ coupon: { couponCode, campaignId, campaignName, partnerName, status, validUntil,
   * claimedAt, redemptionId, redeemedAt, partnerReference } | null }`; `status` is a
   * `WalletPartnerCouponStatus`. Only this partner's codes are visible.
   */
  async verifyPartner(request) {
    return unwrap(await this.call('verifyPartnerCoupon', {}, request));
  }

  /**
   * Partner: marks a partner coupon code as used (`POST /coupons/partner/redeem`, key
   * required). Body: `programId`, `couponCode`; optional `partnerReference` (your order or
   * receipt number). The same code with the same reference returns the same use with
   * `replayed: true`; another reference is 409 `WALLET_COUPON_ALREADY_REDEEMED`.
   */
  async redeemPartner(request, idempotencyKey) {
    return unwrap(await this.call('redeemPartnerCoupon', {}, request, idempotencyKey));
  }
}

/** Quests: an end user's quests and quest progress. */
class WalletQuests {
  constructor(call) { this.call = call; }

  /**
   * The end user's quests and their progress. Filters: `programId`, `language` (`programId` required).
   * (`GET /end-users/:endUserId/quests`)
   */
  async listForEndUser(endUserId, filters = {}) {
    return toPage(await this.call('listEndUserQuests', { endUserId, query: filters }));
  }

  /**
   * Quest progress across end users. Filters: `campaignId`, `endUserId`, `status`, `limit`.
   * (`GET /quest-progress`)
   */
  async listProgress(filters = {}) {
    return toPage(await this.call('listQuestProgress', { query: filters }));
  }
}

/** Leaderboards: standings, periods and period standings of a campaign. */
class WalletLeaderboards {
  constructor(call) { this.call = call; }

  /**
   * The leaderboard of a campaign (current period unless periodId). Filters: `periodId`, `endUserId`.
   * (`GET /leaderboards/:campaignId`)
   */
  async get(campaignId, filters = {}) {
    return unwrap(await this.call('getLeaderboard', { campaignId, query: filters }));
  }

  /**
   * The leaderboard periods of a campaign. Filters: `limit`.
   * (`GET /campaigns/:campaignId/leaderboard-periods`)
   */
  async listPeriods(campaignId, filters = {}) {
    return toPage(await this.call('listLeaderboardPeriods', { campaignId, query: filters }));
  }

  /**
   * The standings of a leaderboard period (afterRank pages). Filters: `afterRank`, `limit`.
   * (`GET /leaderboard-periods/:periodId/standings`)
   */
  async listStandings(periodId, filters = {}) {
    return toPage(await this.call('listLeaderboardStandings', { periodId, query: filters }));
  }
}

/** Campaigns (wallet:campaign:api): templates, versions, status, display, business-funded budget and reports. */
class WalletCampaigns {
  constructor(call) { this.call = call; }

  /** Ready campaign templates. (`GET /campaign-templates`) */
  async listTemplates() {
    return toPage(await this.call('listCampaignTemplates'));
  }

  /**
   * Creates a campaign (and its first DRAFT version) from a template. Body: `templateKey`, `programId`,
   * `name`, `asset`, `rewardQuantity`; optional `eventTypeCode`, `minAmountMinor`, `rewardType`,
   * `rewardOptions`, `payerType`, `payerAccountRef`, `totalBudgetMinor`, `startsAt`, `endsAt`,
   * `displayMetadata`, `refereeRewardQuantity`, `bonusQuantity`, `tierEveryN`, `basketMatch`,
   * `rewardBasketMatch`. Basket templates (NTH_ITEM_DISCOUNT, FIXED_PRICE, BUNDLE): `basketMatch` is the
   * campaign product (`{ anyOf: { productCategory?, category1?, sku?, barcode? }, minLineAmount?,
   * minQuantity? }`), `rewardBasketMatch` the BUNDLE reward product; `rewardQuantity` is the discount in
   * bps (NTH_ITEM_DISCOUNT), the price of a 2-item group (FIXED_PRICE) or the reward product's price
   * (BUNDLE, `"0"` = free). (`POST /campaign-templates/campaigns`)
   */
  async createFromTemplate(request) {
    return unwrap(await this.call('createCampaignFromTemplate', {}, request));
  }

  /** Campaigns. Filters: `programId`, `kind`. (`GET /campaigns`) */
  async list(filters = {}) {
    return toPage(await this.call('listCampaigns', { query: filters }));
  }

  /**
   * Creates a campaign with its first DRAFT version. Body: `programId`, `name`, `asset`; optional
   * `payerType`, `payerAccountRef`, `accrualTiming`, `accrualDelayDays`, `startsAt`, `endsAt`, `stackable`,
   * `priority`, `exclusiveGroup`, `perOperationCapMinor`, `minTransactionAmountMinor`, `totalBudgetMinor`,
   * `perUserCapMinor`, `displayMetadata`, `ruleSet`, `calculatorType`, `calculatorParams`, `kind`,
   * `rewardForm`, `rewardTransferable`, `rewardExpiryDays`, `rewardConfig`, `rewardLimits`,
   * `reviewTimeoutHours`, `reviewTimeoutAction`, `budgetAlertPercent`, `paidRewardOnReversal`, `rewardType`,
   * `rewardOptions`, `variants`, `ownerMerchantId`, `rewardSpendScope` (SPENDABLE reward only: `{ categories?,
   * merchants?, storeCodes? }`, lists AND-ed, values OR-ed), `applyMode` (`WalletCampaignApplyMode`),
   * `redemptionChannel` (COUPON only, fixed: `WalletCouponRedemptionChannel`) and `partnerName` (required
   * with PARTNER). `calculatorType`: `WalletCampaignCalculatorType`. Reads carry `redemptionChannel`,
   * `partnerName`. (`POST /campaigns`)
   */
  async create(request) {
    return unwrap(await this.call('createCampaign', {}, request));
  }

  /** One campaign with its versions. (`GET /campaigns/:campaignId`) */
  async get(campaignId) {
    return unwrap(await this.call('getCampaign', { campaignId }));
  }

  /**
   * Copies a campaign as a new DRAFT. Optional: `name`, `startsAt`, `endsAt`.
   * (`POST /campaigns/:campaignId/copy`)
   */
  async copy(campaignId, request = {}) {
    return unwrap(await this.call('copyCampaign', { campaignId }, request));
  }

  /**
   * Adds a DRAFT version to a campaign (`rewardSpendScope` is not inherited from the previous version;
   * `applyMode` CASHBACK | INSTANT). Optional: `rewardSpendScope`, `applyMode`, `ruleSet`, `calculatorType`, `calculatorParams`,
   * `rewardConfig`. (`POST /campaigns/:campaignId/versions`)
   */
  async createVersion(campaignId, request = {}) {
    return unwrap(await this.call('createCampaignVersion', { campaignId }, request));
  }

  /**
   * Changes a DRAFT version. Optional: `ruleSet`, `calculatorType`, `calculatorParams`, `rewardConfig`,
   * `rewardSpendScope` (omit to keep it, `{}` removes it), `applyMode`.
   * (`PATCH /campaign-versions/:versionId`)
   */
  async updateVersion(versionId, request = {}) {
    return unwrap(await this.call('updateCampaignVersion', { versionId }, request));
  }

  /**
   * Submits a DRAFT version for approval (a different person approves it in the panel).
   * (`POST /campaign-versions/:versionId/submit`)
   */
  async submitVersion(versionId) {
    return unwrap(await this.call('submitCampaignVersion', { versionId }));
  }

  /**
   * Pauses or ends a campaign (targetStatus PAUSED or ENDED). Body: `targetStatus`.
   * (`POST /campaigns/:campaignId/status`)
   */
  async setStatus(campaignId, request) {
    return unwrap(await this.call('setCampaignStatus', { campaignId }, request));
  }

  /**
   * Resumes a paused campaign on its approved version (PAUSED → ACTIVE); not a new go-live, which stays
   * four-eyes. Refused when the end date has passed (409 `WALLET_CAMPAIGN_ENDS_AT_PASSED`) or the budget is
   * used up (409 `WALLET_CAMPAIGN_BUDGET_EXHAUSTED`). (`POST /campaigns/:campaignId/resume`)
   */
  async resume(campaignId) {
    return unwrap(await this.call('resumeCampaign', { campaignId }));
  }

  /**
   * Replaces what the customer sees (displayMetadata). Body: `displayMetadata`.
   * (`PUT /campaigns/:campaignId/display`)
   */
  async updateDisplay(campaignId, request) {
    return unwrap(await this.call('updateCampaignDisplay', { campaignId }, request));
  }

  /**
   * Changes the reward type, reward options and variants. Optional: `rewardType`, `rewardOptions`,
   * `variants`. (`PUT /campaigns/:campaignId/engagement-settings`)
   */
  async updateEngagementSettings(campaignId, request = {}) {
    return unwrap(await this.call('updateCampaignEngagementSettings', { campaignId }, request));
  }

  /**
   * Turns payment-time use of a coupon campaign's coupons on or off, also on a live campaign. Body:
   * `usableAtPayment` (boolean); optional `minPaymentAmountMinor` (positive integer string, only when on;
   * omitted = no minimum). Turning it on needs a cash reward and a named payer account. Returns
   * `{ campaign, couponPayment: { usableAtPayment, minPaymentAmountMinor } }`.
   * (`PUT /campaigns/:campaignId/coupon-payment`)
   */
  async updateCouponPaymentSettings(campaignId, request) {
    return unwrap(await this.call('updateCampaignCouponPaymentSettings', { campaignId }, request));
  }

  /**
   * Asks the funding business to approve a business-funded campaign with a one-time code (answer: masked
   * target). (`POST /campaign-versions/:versionId/sponsor-activation`)
   */
  async requestSponsorActivation(versionId) {
    return unwrap(await this.call('requestSponsorActivation', { versionId }));
  }

  /** Resends the business approval code. (`POST /sponsor-requests/:requestId/resend`) */
  async resendSponsorCode(requestId) {
    return unwrap(await this.call('resendSponsorCode', { requestId }));
  }

  /**
   * Confirms with the code the business received; the budget is held and the campaign goes live. Body:
   * `code`. (`POST /sponsor-requests/:requestId/confirm`)
   */
  async confirmSponsorCode(requestId, request) {
    return unwrap(await this.call('confirmSponsorCode', { requestId }, request));
  }

  /** Cancels a pending business approval. (`POST /sponsor-requests/:requestId/cancel`) */
  async cancelSponsorRequest(requestId) {
    return unwrap(await this.call('cancelSponsorRequest', { requestId }));
  }

  /** The budget held from the business wallet and its usage. (`GET /campaigns/:campaignId/sponsor-budget`) */
  async getSponsorBudget(campaignId) {
    return unwrap(await this.call('getSponsorBudget', { campaignId }));
  }

  /**
   * Raises the business-funded budget to newTotalBudgetMinor. Body: `newTotalBudgetMinor`.
   * (`POST /campaigns/:campaignId/sponsor-budget/increase`)
   */
  async increaseSponsorBudget(campaignId, request) {
    return unwrap(await this.call('increaseSponsorBudget', { campaignId }, request));
  }

  /**
   * Lowers the business-funded budget to newTotalBudgetMinor. Body: `newTotalBudgetMinor`.
   * (`POST /campaigns/:campaignId/sponsor-budget/decrease`)
   */
  async decreaseSponsorBudget(campaignId, request) {
    return unwrap(await this.call('decreaseSponsorBudget', { campaignId }, request));
  }

  /**
   * Engagement report of a campaign. Filters: `from`, `to`. (`GET /campaigns/:campaignId/engagement-report`)
   */
  async getEngagementReport(campaignId, filters = {}) {
    return unwrap(await this.call('getCampaignEngagementReport', { campaignId, query: filters }));
  }

  /**
   * Requests a new total budget for a live campaign you fund yourself (not business-funded); another
   * authorised person approves it in the panel. Body: `newBudgetMinor` (positive integer string, not below
   * spent + reserved), `reason` (3-400 characters). Returns `{ change }`.
   * (`POST /campaigns/:campaignId/budget-changes`)
   */
  async requestBudgetChange(campaignId, request) {
    return unwrap(await this.call('requestCampaignBudgetChange', { campaignId }, request));
  }

  /**
   * Budget change requests of a campaign and their decisions, newest first. Filters: `status` (`PENDING`,
   * `APPLIED`, `REJECTED`, `CANCELLED`), `limit` (1-100, default 20). Returns `{ changes }`.
   * (`GET /campaigns/:campaignId/budget-changes`)
   */
  async listBudgetChanges(campaignId, filters = {}) {
    return unwrap(await this.call('listCampaignBudgetChanges', { campaignId, query: filters }));
  }

  /**
   * The campaign announcement: `{ announcement, editable }` (`announcement` is `null` without one).
   * (`GET /campaigns/:campaignId/announcement`)
   */
  async getAnnouncement(campaignId) {
    return unwrap(await this.call('getCampaignAnnouncement', { campaignId }));
  }

  /**
   * Saves the announcement sent once when the campaign first goes live (only before that). Body: `channels`
   * (1-3 of `IN_APP`, `EMAIL`, `SMS`), `audience` (`CAMPAIGN_ELIGIBLE` or `SEGMENT`), `segmentId` (required with
   * `SEGMENT`), `title` (1-160, one line), `body` (1-4000; at most 320 with `SMS`), optional `sendAt` (ISO 8601 with
   * a time zone; sent at the later of first go-live and `sendAt`). (`PUT /campaigns/:campaignId/announcement`)
   */
  async setAnnouncement(campaignId, request) {
    return unwrap(await this.call('setCampaignAnnouncement', { campaignId }, request));
  }

  /** Removes the announcement (only before the campaign first goes live). (`DELETE /campaigns/:campaignId/announcement`) */
  async removeAnnouncement(campaignId) {
    return unwrap(await this.call('removeCampaignAnnouncement', { campaignId }));
  }

  /**
   * How many consenting customers the announcement would reach now: `recipients`, `byChannel`, `scanned`,
   * `capped`. Same body as `setAnnouncement`; saves nothing. (`POST /campaigns/:campaignId/announcement/preview`)
   */
  async previewAnnouncement(campaignId, request) {
    return unwrap(await this.call('previewCampaignAnnouncement', { campaignId }, request));
  }
}

/**
 * Merchant-vouched customer session (`/api/v1/wallet/customer-sessions`). The
 * end user must have been created with `customerContact` (else 409
 * `WALLET_CUSTOMER_NOT_ENROLLED`). The code goes to that pinned contact over
 * the channel the platform picks; your signature replaces the password on
 * first activation, never the code. The key needs
 * `wallet:customer-session:create` and `wallet:enduser:read`; a missing one is
 * always 403 `auth.permission.forbidden` (body `required`, `missing`).
 *
 * 1. `start()` sends the code and returns `{ challengeId, destinationMasked,
 *    deliveryChannel, expiresAt, codeLength, resendAvailableAt,
 *    passwordSetupRequired, otpPurpose }`. An ACTIVE customer sends
 *    `password` (the wallet password): signing in again, or an end user whose
 *    enrollment answered `LINKED_EXISTING` (an existing, phone-verified wallet
 *    identity; the code then goes to that identity's own address).
 * 2. `complete()` with the code (and `newPassword` when
 *    `passwordSetupRequired`) returns the tokens. Store them with
 *    `client.wallet.portal({ customerKey, tokenStore }).saveSession(result)`.
 * 3. `refresh()` rotates them; `portal()` does it for you, one at a time per
 *    customer (a reused refresh token revokes the session).
 * 4. `revoke()` ends this installation's access (user deleted, wallet
 *    detached, credentials changed) — not on logout.
 *
 * `options.endUserIp` is sent as `X-Lunixi-End-User-Ip` (a signal only). All
 * five calls are sent once — no automatic retry on 5xx/network errors (a code
 * e-mail must not go out twice, a code or a refresh token must not be burnt) —
 * and a 401 is a verdict on the request (wrong password, binding), never
 * answered by re-sending.
 */
class WalletCustomerSessions {
  constructor(call) { this.call = call; }

  /** Sends the code to the pinned contact. The Idempotency-Key is required. */
  async start(request, idempotencyKey, { endUserIp } = {}) {
    return unwrap(await sendCustomerSession(this.call, 'startCustomerSession', {}, request, idempotencyKey, { endUserIp, retry: false }));
  }

  /** Sends the same challenge's code again (`resendAvailableAt` tells when). */
  async resend(request, idempotencyKey = undefined, { endUserIp } = {}) {
    return unwrap(await sendCustomerSession(this.call, 'resendCustomerSession', {}, request, idempotencyKey, { endUserIp, retry: false }));
  }

  /**
   * Consumes the code. Sent once, never retried by the SDK: the code is
   * consumed on the first answer. 503 `WALLET_CUSTOMER_SESSION_NOT_ISSUED`
   * (`WalletCustomerSessionNotIssuedError`) = no session was opened; start again.
   */
  async complete(request, idempotencyKey = undefined, { endUserIp } = {}) {
    return unwrap(await sendCustomerSession(this.call, 'completeCustomerSession', {}, request, idempotencyKey, { endUserIp, retry: false }));
  }

  /**
   * Rotates the tokens; signed with the key that opened the session. Sent
   * once: re-sending a refresh token the gateway already rotated revokes the
   * session (`WalletCustomerRefreshReusedError`). Prefer `portal()`, which
   * serialises refreshes per customer.
   */
  async refresh(refreshToken, { endUserIp } = {}) {
    return unwrap(await sendCustomerSession(this.call, 'refreshCustomerSession', {}, { refreshToken }, undefined, { endUserIp, retry: false }));
  }

  /**
   * `{ revoked: true }`. `reason`: `WalletCustomerSessionRevokeReason` (default
   * `WALLET_DETACHED`). Only this installation's device and its sessions are
   * revoked; the wallet link stays. Idempotent: 503
   * `WALLET_CUSTOMER_REVOKE_INCOMPLETE` (`WalletCustomerRevokeIncompleteError`)
   * = send the same call again.
   */
  async revoke({ programId, externalCustomerId, clientInstanceId, reason } = {}, { endUserIp } = {}) {
    const query = compact({ programId, externalCustomerId, clientInstanceId, reason });
    return unwrap(await sendCustomerSession(this.call, 'revokeCustomerSession', { query }, undefined, undefined, { endUserIp, retry: false }));
  }
}

/** A customer session route: no 401 re-authentication; typed session errors. */
async function sendCustomerSession(call, routeName, params, body, idempotencyKey, extra) {
  try {
    return await call(routeName, params, body, idempotencyKey, { ...extra, reauth: false });
  } catch (error) {
    throw toCustomerSessionError(error);
  }
}

/**
 * Sends one route of `WALLET_ROUTES`, signed. The body and query are checked
 * against the route before anything leaves the process: an unknown field, a
 * missing required field, a value a field rule refuses, a non-string amount or
 * a missing Idempotency-Key is a `ConfigurationError`, not a 400 from the
 * gateway.
 *
 * `extra`: `endUserIp` (sent as `X-Lunixi-End-User-Ip`), `retry: false`,
 * `reauth: false` (see `ApiClient.request`).
 */
async function invoke(api, routeName, params = {}, body = undefined, idempotencyKey = undefined, extra = {}) {
  const route = WALLET_ROUTES[routeName];
  const path = fillPath(route.path, params);
  const query = params.query ? pickQuery(routeName, route, params.query) : undefined;
  const hasBody = route.method !== 'GET' && route.method !== 'DELETE' && (route.required || route.optional);
  const payload = hasBody ? checkBody(routeName, route, body ?? {}) : undefined;
  const options = { stepUp: true };
  if (query && Object.keys(query).length > 0) options.query = query;
  if (route.binary) options.binary = true;
  if (route.idempotencyKey) {
    options.idempotencyKey = requireIdempotencyKey(routeName, idempotencyKey);
  } else if (idempotencyKey !== undefined && idempotencyKey !== null) {
    if (!route.idempotencyKeyOptional) throw new ConfigurationError(`${routeName} does not take an Idempotency-Key.`);
    options.idempotencyKey = requireIdempotencyKey(routeName, idempotencyKey);
  }
  if (extra.endUserIp !== undefined) options.endUserIp = requireEndUserIp(extra.endUserIp);
  if (extra.retry === false) options.retry = false;
  if (extra.reauth === false) options.reauth = false;
  return api.request(route.method, path, payload === undefined ? null : payload, options);
}

function checkBody(routeName, route, body) {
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
  for (const field of WALLET_AMOUNT_FIELDS) {
    if (plain[field] !== undefined) plain[field] = requireAmount(`${routeName}.${field}`, plain[field]);
  }
  const nested = WALLET_NESTED_FIELDS[routeName];
  if (nested) {
    const listField = routeName === 'createBulkPayout' ? 'items' : 'rows';
    plain[listField] = checkRows(`${routeName}.${listField}`, nested, plain[listField]);
  }
  if (plain.customerContact !== undefined) plain.customerContact = checkCustomerContact(routeName, plain);
  if (routeName === 'createEndUser') checkEndUserPhone(routeName, plain);
  if (allowed.has('basketItems')) plain = checkWalletBasket(routeName, plain);
  return plain;
}

/**
 * `customerContact: { email }` pins the address the customer session code goes
 * to; it cannot be changed through the API later. The gateway requires
 * `externalCustomerId` and `accountType: PERSONAL` with it (400
 * `WALLET_VALIDATION`). The e-mail syntax itself is the gateway's call.
 */
function checkCustomerContact(routeName, plain) {
  const contact = plain.customerContact;
  if (contact === null || typeof contact !== 'object' || Array.isArray(contact)) {
    throw new ConfigurationError(`${routeName}.customerContact must be an object.`);
  }
  const fields = compact(contact);
  const unknown = Object.keys(fields).filter((key) => !WALLET_CUSTOMER_CONTACT_FIELDS.includes(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`${routeName}.customerContact does not accept ${unknown.join(', ')} (only ${WALLET_CUSTOMER_CONTACT_FIELDS.join(', ')}).`);
  }
  const email = typeof fields.email === 'string' ? fields.email.trim() : '';
  if (!email || email.length > WALLET_CUSTOMER_CONTACT_EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ConfigurationError(`${routeName}.customerContact.email must be an e-mail address of at most ${WALLET_CUSTOMER_CONTACT_EMAIL_MAX} characters.`);
  }
  if (typeof plain.externalCustomerId !== 'string' || plain.externalCustomerId.trim() === '') {
    throw new ConfigurationError(`${routeName} requires externalCustomerId with customerContact.`);
  }
  if (plain.accountType !== WalletAccountType.PERSONAL) {
    throw new ConfigurationError(`${routeName} takes customerContact only with accountType PERSONAL.`);
  }
  return { email };
}

/**
 * `phone` is required for a PERSONAL end user. A BUSINESS end user may be
 * opened without it (e.g. the owner already has a personal wallet with that
 * phone); then `externalCustomerId` is required and the wallet cannot be found
 * by phone.
 */
function checkEndUserPhone(routeName, plain) {
  const hasText = (value) => typeof value === 'string' && value.trim() !== '';
  if (hasText(plain.phone)) return;
  if (plain.accountType !== WalletAccountType.BUSINESS) {
    throw new ConfigurationError(`${routeName} requires phone for accountType ${plain.accountType}.`);
  }
  if (!hasText(plain.externalCustomerId)) {
    throw new ConfigurationError(`${routeName} requires externalCustomerId for a BUSINESS end user without phone.`);
  }
}

function checkRows(label, spec, rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new ConfigurationError(`${label} must be a non-empty array.`);
  }
  const allowed = new Set([...spec.required, ...spec.optional]);
  return rows.map((row, index) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new ConfigurationError(`${label}[${index}] must be an object.`);
    }
    const plain = compact(row);
    const unknown = Object.keys(plain).filter((key) => !allowed.has(key));
    if (unknown.length > 0) throw new ConfigurationError(`${label}[${index}] does not accept ${unknown.join(', ')}.`);
    const missing = spec.required.filter((key) => plain[key] === undefined || plain[key] === '');
    if (missing.length > 0) throw new ConfigurationError(`${label}[${index}] requires ${missing.join(', ')}.`);
    if (plain.amount !== undefined) plain.amount = requireAmount(`${label}[${index}].amount`, plain.amount);
    return plain;
  });
}

/** The complete DTOs require `operationId` in the body as well; the path wins on the server. */
function withOperationId(operationId, request = {}) {
  if (request.operationId !== undefined && request.operationId !== operationId) {
    throw new ConfigurationError('operationId in the body must match the operation being completed.');
  }
  return { ...request, operationId };
}

module.exports = {
  WalletClient,
  WalletPrograms,
  WalletEndUsers,
  WalletAccounts,
  WalletDeposits,
  WalletCorporate,
  WalletFees,
  WalletTransfers,
  WalletWithdrawals,
  WalletOperations,
  WalletTopups,
  WalletPayments,
  WalletQr,
  WalletBulkPayouts,
  WalletRewards,
  WalletPromoCredits,
  WalletSegments,
  WalletLoyalty,
  WalletReferrals,
  WalletCoupons,
  WalletQuests,
  WalletLeaderboards,
  WalletCampaigns,
  WalletCustomerSessions,
};
