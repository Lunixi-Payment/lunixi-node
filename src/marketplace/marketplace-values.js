'use strict';

/**
 * Marketplace (sub-dealer split) — `/api/v1/marketplace/*` for dealers,
 * commissions, payouts and the audit log (bearer-only), and the split charges
 * under `/api/v1/payments/marketplace/*` (signed per request).
 *
 * `MARKETPLACE_ROUTES` describes every route the SDK calls. The values below
 * are the same codes as the PHP SDK's `Lunixi\Sdk\Marketplace` constants.
 */

const freeze = (value) => Object.freeze(value);

/** Sub-dealer lifecycle. Only `ACTIVE` dealers can receive a split. */
const MarketplaceDealerStatus = freeze({
  DRAFT: 'DRAFT',
  PENDING_KYC: 'PENDING_KYC',
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  HOLD: 'HOLD',
  CLOSED: 'CLOSED',
});

/** `dealerType` of a sub-dealer. */
const MarketplaceDealerType = freeze({
  LEGAL_ENTITY: 'LEGAL_ENTITY',
  INDIVIDUAL: 'INDIVIDUAL',
});

/**
 * `multiSellerPolicy` of a split charge: every seller leg must be eligible,
 * or the eligible legs may go through without the others.
 */
const MarketplaceMultiSellerPolicy = freeze({
  ALL_OR_NOTHING: 'ALL_OR_NOTHING',
  PARTIAL_ALLOWED: 'PARTIAL_ALLOWED',
});

/** Hosted dealer onboarding wizard (`marketplaceOnboardingUrl()` when the answer carries no `url`). */
const MARKETPLACE_DEALER_ONBOARDING_HOSTED_BASE = 'https://altbayi.lunixi.com';

/** Fields of a seller leg: the aggregate amount of one sub-dealer. */
const MARKETPLACE_SELLER_FIELDS = freeze(['subDealerId', 'amountMinor', 'scenario']);

/**
 * Fields a split card charge (`chargeMarketplaceCard2d` / `3d`) needs besides
 * the seller legs: the commercial context of a traceable card payment.
 */
const MARKETPLACE_CHARGE_REQUIRED_FIELDS = freeze(['amount', 'currency', 'orderId', 'card', 'buyer', 'billingAddress', 'basketItems']);

const MP = '/api/v1/marketplace';
const PAY = '/api/v1/payments/marketplace';

const route = (method, path, extra = {}) => freeze({ method, path, stepUp: false, idempotencyKey: 'none', ...extra });
const charge = (path) => route('POST', path, { stepUp: true, idempotencyKey: 'optional', free: true });

/** @type {Readonly<Record<string, object>>} */
const MARKETPLACE_ROUTES = freeze({
  createCheckoutIntent: charge(`${PAY}/intents`),
  chargeMarketplaceCard2d: charge(`${PAY}/2d`),
  chargeMarketplaceCard3d: charge(`${PAY}/3d`),

  createDealer: route('POST', `${MP}/dealers`, { required: ['legalName'], optional: ['taxId', 'dealerType', 'categoryCode', 'email', 'externalRef'] }),
  bulkCreateDealers: route('POST', `${MP}/dealers/bulk`, { required: ['dealers'] }),
  listDealers: route('GET', `${MP}/dealers`, { query: ['status', 'search', 'limit', 'offset'] }),
  getDealer: route('GET', `${MP}/dealers/:dealerId`),
  updateDealerStatus: route('PUT', `${MP}/dealers/:dealerId/status`, { required: ['status'] }),
  onboardingToken: route('POST', `${MP}/dealers/:dealerId/onboarding-token`),
  dealerApplication: route('GET', `${MP}/dealers/:dealerId/application`),
  submitDealerApplication: route('POST', `${MP}/dealers/:dealerId/submit`, { free: true }),
  setDealerTerms: route('POST', `${MP}/dealers/:dealerId/terms`, { free: true }),
  signDealerContract: route('POST', `${MP}/dealers/:dealerId/sign`, { free: true }),
  activateDealer: route('POST', `${MP}/dealers/:dealerId/activate`),
  recordDealerKycResult: route('POST', `${MP}/dealers/:dealerId/kyc-result`, { free: true }),

  payoutLedger: route('GET', `${MP}/payout-ledger`, { query: ['status', 'subDealerId', 'days', 'limit'] }),
  transactions: route('GET', `${MP}/transactions`, { query: ['status', 'subDealerId', 'limit'] }),
  commissionRules: route('GET', `${MP}/commission-rules`, { query: ['limit'] }),
  upsertCommissionRule: route('POST', `${MP}/commission-rules`, { free: true }),
  previewCommissionRule: route('POST', `${MP}/commission-rules/preview`, { free: true }),
  resolveCommission: route('GET', `${MP}/commission/resolve`, { query: ['subDealerId', 'categoryCode', 'mtdVolumeMinor'] }),

  createPayout: route('POST', `${MP}/payouts`, { free: true }),
  markPayoutPaid: route('POST', `${MP}/payouts/:payoutId/mark-paid`, { free: true }),
  bulkMarkPayoutsPaid: route('POST', `${MP}/payouts/bulk-mark-paid`, { free: true }),

  auditLog: route('GET', `${MP}/audit-log`, { query: ['limit', 'type'] }),
  verifyAuditLog: route('GET', `${MP}/audit-log/verify`),
});

/** Onboarding URL of an `onboardingToken()` answer: its `url`, else the hosted wizard with its `token`. */
function marketplaceOnboardingUrl(link, base = MARKETPLACE_DEALER_ONBOARDING_HOSTED_BASE) {
  if (link && typeof link.url === 'string' && link.url !== '') return link.url;
  const token = link && typeof link.token === 'string' ? link.token : '';
  return `${String(base).replace(/\/+$/, '')}/m/${encodeURIComponent(token)}`;
}

module.exports = {
  MarketplaceDealerStatus,
  MarketplaceDealerType,
  MarketplaceMultiSellerPolicy,
  MARKETPLACE_DEALER_ONBOARDING_HOSTED_BASE,
  MARKETPLACE_SELLER_FIELDS,
  MARKETPLACE_CHARGE_REQUIRED_FIELDS,
  MARKETPLACE_ROUTES,
  marketplaceOnboardingUrl,
};
