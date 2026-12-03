'use strict';

const { ConfigurationError, ApiError } = require('../errors');
const { assertOrderDetails } = require('../payment/order-details-values');
const { minor, validateMoneyFields } = require('../money');
const { toPlain, assertNoRemovedAmountFields, requirePreauth } = require('../payment/dto');
const { assertRoutingPinField } = require('../payment/routing-pin-values');
const {
  sendRoute,
  checkValue,
  requireText,
  optionalText,
  plainObject,
  compact,
  unwrap,
  mergeRoot,
  toPage,
} = require('../route-request');
const {
  MARKETPLACE_ROUTES,
  MARKETPLACE_SELLER_FIELDS,
  MARKETPLACE_CHARGE_REQUIRED_FIELDS,
  MarketplaceDealerStatus,
  MarketplaceDealerType,
  MarketplaceMultiSellerPolicy,
} = require('./marketplace-values');

const call = (api, name, options) => sendRoute(api, MARKETPLACE_ROUTES, name, options);

/**
 * Marketplace — `client.marketplace`: split charges across sub-dealers, the
 * sub-dealer lifecycle, commissions, payouts and the audit log.
 *
 * Split charges (`/api/v1/payments/marketplace/*`) are signed per request and
 * take an optional `Idempotency-Key`. A split is aggregate per seller: group
 * the basket by vendor and pass one leg per sub-dealer,
 * `{ subDealerId, amountMinor, scenario? }`; the legs must add up to `amount`.
 * Dealer, commission, payout and audit routes (`/api/v1/marketplace/*`) are
 * bearer-only.
 *
 * Card data (card number, expiry, security code) is sent as given and never
 * logged or put in an error message; a direct card charge is PCI DSS SAQ-D
 * scope, so most marketplaces use `createCheckoutIntent()` (hosted form).
 *
 * Amounts are canonical minor-unit strings. Entity calls return the
 * envelope's `data`; lists return `{ items, nextCursor, hasMore, totalCount, raw }`.
 */
class MarketplaceClient {
  constructor(api) {
    this.api = api;
  }

  // ── Split charges ─────────────────────────────────────────────────────────

  /**
   * Hosted-form split checkout (`POST /payments/marketplace/intents`): a
   * `CreateIntentRequest` (or its body) plus the seller legs. Returns the
   * answer as it came (`token`, `checkoutFormContent`, `paymentId` …); an
   * answer without a token or form (a seller not eligible under
   * `ALL_OR_NOTHING`) throws `ApiError` instead of leaving the buyer on an
   * empty page. Same route as `payments.createMarketplaceIntent()`.
   */
  async createCheckoutIntent(request, sellers, multiSellerPolicy = MarketplaceMultiSellerPolicy.ALL_OR_NOTHING, idempotencyKey = null) {
    const body = splitBody(plainObject(toPlain(request), 'createCheckoutIntent request'), sellers, multiSellerPolicy);
    assertOrderDetails(body, 'A marketplace payment intent', { checkoutIntent: true });
    assertRoutingPinField(body);
    const response = await call(this.api, 'createCheckoutIntent', { body, idempotencyKey });
    const intent = mergeRoot(response);
    if (!text(intent.token) && !text(intent.checkoutFormContent)) {
      throw new ApiError(text(intent.message) || 'The marketplace checkout intent did not return a token.', {
        code: text(intent.code),
        response,
        requestId: text(intent.requestId),
      });
    }
    return response;
  }

  /**
   * Direct split card charge from a raw body (`amount`, `currency`, `orderId`,
   * `card`, `buyer`, `billingAddress`, `basketItems`, `sellers`,
   * `multiSellerPolicy`, `preauth?` …): `POST /payments/marketplace/3d` when
   * `threeDS` is true, `/2d` otherwise. Prefer `chargeMarketplaceCard2d()` /
   * `chargeMarketplaceCard3d()`, which check the body and the legs.
   */
  async chargeMarketplaceCard(payload, threeDS = false, idempotencyKey = null) {
    const body = plainObject(toPlain(payload), 'chargeMarketplaceCard payload');
    assertChargeAmount(body);
    assertRoutingPinField(body);
    return call(this.api, threeDS ? 'chargeMarketplaceCard3d' : 'chargeMarketplaceCard2d', { body, idempotencyKey });
  }

  /** Split card charge without 3-D Secure: the card payment body plus the seller legs. */
  async chargeMarketplaceCard2d(request, sellers, multiSellerPolicy = MarketplaceMultiSellerPolicy.ALL_OR_NOTHING, idempotencyKey = null) {
    return this.chargeMarketplaceCard(chargeBody(request, sellers, multiSellerPolicy), false, idempotencyKey);
  }

  /** Split card charge with 3-D Secure: the card payment body plus the seller legs. */
  async chargeMarketplaceCard3d(request, sellers, multiSellerPolicy = MarketplaceMultiSellerPolicy.ALL_OR_NOTHING, idempotencyKey = null) {
    return this.chargeMarketplaceCard(chargeBody(request, sellers, multiSellerPolicy), true, idempotencyKey);
  }

  // ── Sub-dealers ───────────────────────────────────────────────────────────

  /**
   * `{ legalName, taxId?, dealerType?, categoryCode?, email?, externalRef? }`. The
   * dealer then onboards itself (KYC, IBAN, contract) before it is `ACTIVE`.
   */
  async createDealer(request) {
    return unwrap(await call(this.api, 'createDealer', { body: dealerBody(request, 'createDealer request') }));
  }

  /** Several dealers at once (an import); each row as in `createDealer`. */
  async bulkCreateDealers(dealers) {
    if (!Array.isArray(dealers) || dealers.length === 0) throw new ConfigurationError('bulkCreateDealers needs a non-empty array of dealers.');
    const rows = dealers.map((dealer, index) => plainObject(toPlain(dealer), `dealers[${index}]`));
    return unwrap(await call(this.api, 'bulkCreateDealers', { body: { dealers: rows } }));
  }

  /** Filters: `status`, `search`, `limit`, `offset`. */
  async listDealers(filters = {}) {
    return toPage(await call(this.api, 'listDealers', { query: filters }));
  }

  async getDealer(dealerId) {
    return unwrap(await call(this.api, 'getDealer', { params: { dealerId } }));
  }

  async updateDealerStatus(dealerId, status) {
    checkValue('status', Object.values(MarketplaceDealerStatus), status);
    return unwrap(await call(this.api, 'updateDealerStatus', { params: { dealerId }, body: { status } }));
  }

  /**
   * Self-onboarding link: `{ token, url, … }` (`token` also starts the embedded
   * onboarding SDK). `marketplaceOnboardingUrl(link)` gives the URL.
   */
  async onboardingToken(dealerId) {
    return mergeRoot(await call(this.api, 'onboardingToken', { params: { dealerId } }));
  }

  /** Onboarding / application status. */
  async dealerApplication(dealerId) {
    return unwrap(await call(this.api, 'dealerApplication', { params: { dealerId } }));
  }

  async submitDealerApplication(dealerId, payload = {}) {
    return unwrap(await call(this.api, 'submitDealerApplication', { params: { dealerId }, body: plainObject(payload, 'submitDealerApplication payload') }));
  }

  /** Commission / terms definition. */
  async setDealerTerms(dealerId, payload) {
    return unwrap(await call(this.api, 'setDealerTerms', { params: { dealerId }, body: plainObject(payload, 'setDealerTerms payload') }));
  }

  /** Signature / contract acceptance. */
  async signDealerContract(dealerId, payload = {}) {
    return unwrap(await call(this.api, 'signDealerContract', { params: { dealerId }, body: plainObject(payload, 'signDealerContract payload') }));
  }

  async activateDealer(dealerId) {
    return unwrap(await call(this.api, 'activateDealer', { params: { dealerId } }));
  }

  /** A KYC outcome, when you run the dealer's KYC yourself. */
  async recordDealerKycResult(dealerId, payload) {
    return unwrap(await call(this.api, 'recordDealerKycResult', { params: { dealerId }, body: plainObject(payload, 'recordDealerKycResult payload') }));
  }

  // ── Reporting and commissions ─────────────────────────────────────────────

  /** Filters: `status`, `subDealerId`, `days`, `limit`. */
  async payoutLedger(filters = {}) {
    return toPage(await call(this.api, 'payoutLedger', { query: filters }));
  }

  /** Filters: `status`, `subDealerId`, `limit`. */
  async transactions(filters = {}) {
    return toPage(await call(this.api, 'transactions', { query: filters }));
  }

  /** Filter: `limit`. */
  async commissionRules(filters = {}) {
    return toPage(await call(this.api, 'commissionRules', { query: filters }));
  }

  async upsertCommissionRule(rule) {
    return unwrap(await call(this.api, 'upsertCommissionRule', { body: plainObject(rule, 'upsertCommissionRule rule') }));
  }

  /** Dry run of a rule's effect. */
  async previewCommissionRule(rule) {
    return unwrap(await call(this.api, 'previewCommissionRule', { body: plainObject(rule, 'previewCommissionRule rule') }));
  }

  /** Effective commission of a dealer (and category) at a month-to-date volume (`mtdVolumeMinor`, a minor-unit string). */
  async resolveCommission(subDealerId, { categoryCode, mtdVolumeMinor } = {}) {
    const query = compact({
      subDealerId: requireText(subDealerId, 'subDealerId'),
      categoryCode: optionalText(categoryCode, 'categoryCode'),
      mtdVolumeMinor,
    });
    return unwrap(await call(this.api, 'resolveCommission', { query }));
  }

  // ── Payouts ───────────────────────────────────────────────────────────────

  /** A manual payout: `{ subDealerId, amountMinor, currency, reference?, … }`. */
  async createPayout(payload) {
    const body = plainObject(payload, 'createPayout payload');
    if (body.amountMinor !== undefined && body.amountMinor !== null) minor(body.amountMinor, 'amountMinor');
    return unwrap(await call(this.api, 'createPayout', { body }));
  }

  /** `{ paidAt?, reference?, … }`. */
  async markPayoutPaid(payoutId, payload = {}) {
    return unwrap(await call(this.api, 'markPayoutPaid', { params: { payoutId }, body: plainObject(payload, 'markPayoutPaid payload') }));
  }

  async bulkMarkPayoutsPaid(payoutIds, extra = {}) {
    if (!Array.isArray(payoutIds) || payoutIds.length === 0) throw new ConfigurationError('bulkMarkPayoutsPaid needs a non-empty array of payout ids.');
    const ids = payoutIds.map((id, index) => requireText(id, `payoutIds[${index}]`));
    return unwrap(await call(this.api, 'bulkMarkPayoutsPaid', { body: { ...plainObject(extra, 'bulkMarkPayoutsPaid extra'), payoutIds: ids } }));
  }

  // ── Audit log (append-only, hash-chained) ─────────────────────────────────

  /** Filters: `limit`, `type`. */
  async auditLog(filters = {}) {
    return toPage(await call(this.api, 'auditLog', { query: filters }));
  }

  /** Verifies the integrity of the hash chain. */
  async verifyAuditLog() {
    return unwrap(await call(this.api, 'verifyAuditLog'));
  }
}

function dealerBody(request, label) {
  const body = plainObject(toPlain(request), label);
  if (body.dealerType !== undefined && body.dealerType !== null) {
    checkValue('dealerType', Object.values(MarketplaceDealerType), body.dealerType);
  }
  return body;
}

/** The charge body of `chargeMarketplaceCard2d` / `3d`: the commercial context is required. */
function chargeBody(request, sellers, multiSellerPolicy) {
  const body = plainObject(toPlain(request), 'marketplace charge request');
  const missing = MARKETPLACE_CHARGE_REQUIRED_FIELDS.filter((field) => body[field] === undefined || body[field] === null || body[field] === '');
  if (missing.length > 0) throw new ConfigurationError(`A marketplace card charge requires ${missing.join(', ')}.`);
  assertOrderDetails(body, 'A marketplace card charge');
  return splitBody(body, sellers, multiSellerPolicy);
}

/** Adds the seller legs and the policy; the legs must add up to `amount`. */
function splitBody(body, sellers, multiSellerPolicy) {
  if (body.sellers !== undefined || body.multiSellerPolicy !== undefined) {
    throw new ConfigurationError('Pass the seller legs and multiSellerPolicy as arguments, not in the request body.');
  }
  assertChargeAmount(body);
  checkValue('multiSellerPolicy', Object.values(MarketplaceMultiSellerPolicy), multiSellerPolicy);
  if (!Array.isArray(sellers) || sellers.length === 0) throw new ConfigurationError('A marketplace split requires at least one seller leg.');
  const legs = sellers.map(sellerLeg);
  const total = legs.reduce((sum, leg) => sum + BigInt(leg.amountMinor), 0n);
  if (total !== BigInt(body.amount)) {
    throw new ConfigurationError(`The seller legs add up to ${total}, not to amount ${body.amount}; the gateway refuses any other total.`);
  }
  return { ...body, sellers: legs, multiSellerPolicy };
}

function sellerLeg(seller, index) {
  const leg = compact(plainObject(toPlain(seller), `sellers[${index}]`));
  const unknown = Object.keys(leg).filter((key) => !MARKETPLACE_SELLER_FIELDS.includes(key));
  if (unknown.length > 0) throw new ConfigurationError(`sellers[${index}] does not accept ${unknown.join(', ')}.`);
  const out = {
    subDealerId: requireText(leg.subDealerId, `sellers[${index}].subDealerId`),
    amountMinor: minor(leg.amountMinor, `sellers[${index}].amountMinor`),
  };
  if (leg.scenario !== undefined) out.scenario = plainObject(leg.scenario, `sellers[${index}].scenario`);
  return out;
}

/** `amount` (the basket total) is a positive minor-unit string; `price` / `paidPrice` are gone; `preauth` is a boolean. */
function assertChargeAmount(body) {
  assertNoRemovedAmountFields(body);
  minor(body.amount, 'amount');
  if (Object.prototype.hasOwnProperty.call(body, 'preauth')) requirePreauth(body.preauth);
  validateMoneyFields(body);
}

function text(value) {
  return typeof value === 'string' && value !== '' ? value : null;
}

module.exports = { MarketplaceClient };
