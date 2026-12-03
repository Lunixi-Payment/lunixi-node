'use strict';

/**
 * Subscriptions — `/api/v1/subscriptions/*` (and the portal-link routes under
 * `/api/panel/v1/subscriptions/portal`).
 *
 * `SUBSCRIPTION_ROUTES` is the single description of every route the SDK
 * calls: method, path, whether it is signed (`stepUp`, never here: the
 * subscription surface is bearer-only), the `Idempotency-Key` rule and the
 * body / query fields. Keys are the operation names (`plans.create`).
 * The values below are the same codes as the PHP SDK's `Lunixi\Sdk\Subscription`
 * constants.
 */

const freeze = (value) => Object.freeze(value);

/** Subscription status (the subscription service's `SubscriptionStatus`). */
const SubscriptionStatus = freeze({
  /** `startsAt` is in the future. */
  PENDING: 'PENDING',
  TRIALING: 'TRIALING',
  ACTIVE: 'ACTIVE',
  /** A charge failed; dunning runs. */
  PAST_DUE: 'PAST_DUE',
  /** Dunning exhausted; grace period. */
  UNPAID: 'UNPAID',
  /** Paused by the merchant; no charges. */
  PAUSED: 'PAUSED',
  UPGRADED: 'UPGRADED',
  DOWNGRADED: 'DOWNGRADED',
  CANCELED: 'CANCELED',
  /** The recurrence ran out. */
  EXPIRED: 'EXPIRED',
});

/** Live states: the subscription may be billed. */
const SUBSCRIPTION_ACTIVE_STATES = freeze([SubscriptionStatus.TRIALING, SubscriptionStatus.ACTIVE, SubscriptionStatus.PAST_DUE]);

/** Terminal states: no further transition. */
const SUBSCRIPTION_TERMINAL_STATES = freeze([
  SubscriptionStatus.UPGRADED,
  SubscriptionStatus.DOWNGRADED,
  SubscriptionStatus.CANCELED,
  SubscriptionStatus.EXPIRED,
]);

/** Invoice status: DRAFT → OPEN → PAID | UNCOLLECTIBLE | VOID. */
/** Error codes of a missing / invalid subscription customer field (`details.field`, `details.reason`, `details.fields`). */
const SubscriptionCustomerErrorCode = freeze({
  FIELD_REQUIRED: 'subscription.customer.field_required',
  FIELD_INVALID: 'subscription.customer.field_invalid',
});

const SubscriptionInvoiceStatus = freeze({
  DRAFT: 'DRAFT',
  OPEN: 'OPEN',
  PAID: 'PAID',
  UNCOLLECTIBLE: 'UNCOLLECTIBLE',
  VOID: 'VOID',
});

/**
 * How invoices are collected (`collectionMethod`).
 *   AUTO_CHARGE:  the saved card is charged each cycle (default).
 *   SEND_INVOICE: the invoice is finalised but not charged.
 *   MANUAL:       collection is up to the merchant.
 */
const SubscriptionCollectionMethod = freeze({
  AUTO_CHARGE: 'AUTO_CHARGE',
  SEND_INVOICE: 'SEND_INVOICE',
  MANUAL: 'MANUAL',
});

/** `billing.frequency` of a plan. */
const SubscriptionBillingFrequency = freeze({
  DAILY: 'DAILY',
  WEEKLY: 'WEEKLY',
  MONTHLY: 'MONTHLY',
  YEARLY: 'YEARLY',
});

/** `verificationMode` of a saved card. */
const SubscriptionCardVerificationMode = freeze({
  NONE: 'NONE',
  ON_ADD: 'ON_ADD',
  FIRST_CHARGE: 'FIRST_CHARGE',
});

/** `behavior` of a plan change: now (prorated) or at the next period. */
const SubscriptionPlanChangeBehavior = freeze({
  IMMEDIATE: 'IMMEDIATE',
  NEXT_PERIOD: 'NEXT_PERIOD',
});

/** `sdkMode` of a portal SDK session. */
const SubscriptionPortalSdkMode = freeze({
  FULL: 'FULL',
  HEADLESS: 'HEADLESS',
  HYBRID: 'HYBRID',
});

/** Hosted customer portal; a portal link's `token` opens it (`subscriptionPortalUrl()`). */
const SUBSCRIPTION_PORTAL_HOSTED_BASE = 'https://portal.lunixi.com';

/**
 * Webhook event types (same signed envelope as payment events; `data` amounts
 * are minor-unit strings).
 */
const SubscriptionEvents = freeze({
  CREATED: 'subscription.created',
  ACTIVATED: 'subscription.activated',
  TRIAL_WILL_END: 'subscription.trial_will_end',
  PAUSED: 'subscription.paused',
  RESUMED: 'subscription.resumed',
  CANCEL_SCHEDULED: 'subscription.cancel_scheduled',
  CANCELED: 'subscription.canceled',
  UPGRADED: 'subscription.upgraded',
  DOWNGRADED: 'subscription.downgraded',
  PLAN_CHANGE_SCHEDULED: 'subscription.plan_change_scheduled',
  PENDING_CHANGE_APPLIED: 'subscription.pending_change_applied',
  PAYMENT_CARD_SWAPPED: 'subscription.payment_card_swapped',
  PAYMENT_METHOD_LOST: 'subscription.payment_method_lost',
  /**
   * A charge stopped because of the subscription's routing pin (`STRICT`
   * target cannot take it). `data`: `SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS`.
   * The subscription waits in `PAST_DUE` (it is not canceled and does not
   * become `UNPAID`); the invoice is not retried automatically. Change the
   * pin with `updateRouting()` (the open invoice is charged again in the next
   * retry round) or, once the connection is fixed, retry the invoice with
   * `invoices.retryCharge()`. Sent once per block (the same block again is
   * not sent twice).
   */
  ROUTING_PIN_BLOCKED: 'subscription.routing_pin_blocked',
  INVOICE_CREATED: 'invoice.created',
  INVOICE_PAID: 'invoice.paid',
  /**
   * `data.retryable: false` (with `nextRetryAt: null`): the charge stopped
   * because of the routing pin and is not retried automatically
   * (`errorCode` is the `payment.routing.*` code).
   */
  INVOICE_PAYMENT_FAILED: 'invoice.payment_failed',
  INVOICE_VOIDED: 'invoice.voided',
  CARD_ADDED: 'card.added',
  CARD_SET_DEFAULT: 'card.set_default',
  CARD_UPDATED: 'card.updated',
  CARD_DEACTIVATED: 'card.deactivated',
  CARD_EXPIRING_SOON: 'card.expiring_soon',
  CARD_EXPIRED: 'card.expired',
});

const SUBSCRIPTION_EVENT_TYPES = freeze(Object.values(SubscriptionEvents));

/**
 * Fields of a subscription's `routing` (read model; only on a subscription
 * with a pin): `requested` (`{ providerCode, credentialId, mode }`, a field
 * not given is `null`) and `blocked` (`SUBSCRIPTION_ROUTING_BLOCK_FIELDS`, or
 * `null` when charges are not stopped by the pin).
 */
const SUBSCRIPTION_ROUTING_FIELDS = freeze(['requested', 'blocked']);

/**
 * Fields of `routing.blocked`: `code` (the `payment.routing.*` error code),
 * `reason` (a `RoutingPinReason` value or `null`) and `at` (ISO-8601).
 */
const SUBSCRIPTION_ROUTING_BLOCK_FIELDS = freeze(['code', 'reason', 'at']);

/**
 * Fields of the `subscription.routing_pin_blocked` event `data`. `routing` is
 * the pin (`{ providerCode, credentialId, mode }`), `code` and `reason` as in
 * `SUBSCRIPTION_ROUTING_BLOCK_FIELDS`, `blockedAt` ISO-8601.
 */
const SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS = freeze(['subscriptionId', 'invoiceId', 'routing', 'code', 'reason', 'blockedAt']);

const SUBS = '/api/v1/subscriptions';
const PORTAL_PANEL = '/api/panel/v1/subscriptions/portal';
const CURSOR_QUERY = ['pageSize', 'pageToken'];

/** Fields of a plan's `billing` rule. */
const SUBSCRIPTION_BILLING_RULE_FIELDS = freeze(['frequency', 'interval', 'byMonthDay', 'byWeekDay', 'timezone', 'lastDayOfMonthFix', 'count']);

const route = (method, path, extra = {}) => freeze({ method, path, stepUp: false, idempotencyKey: 'none', ...extra });

/** @type {Readonly<Record<string, object>>} */
const SUBSCRIPTION_ROUTES = freeze({
  create: route('POST', `${SUBS}/subscriptions`, {
    idempotencyKey: 'required',
    required: ['customerId', 'planId', 'idempotencyKey'],
    optional: [
      'paymentCardId', 'paymentMethodId', 'collectionMethod', 'priceUpdatePolicy', 'entitlementPolicy',
      'billingTimezone', 'startsAt', 'chargeOnCreate', 'billingCycleAnchorOverride', 'skipTrial', 'metadata',
      'routing',
    ],
  }),
  get: route('GET', `${SUBS}/subscriptions/:subscriptionId`),
  list: route('GET', `${SUBS}/subscriptions`, { query: ['customerId', 'status', ...CURSOR_QUERY] }),
  cancel: route('POST', `${SUBS}/subscriptions/:subscriptionId/cancel`, { required: ['cancelAtPeriodEnd'], optional: ['reason'] }),
  pause: route('POST', `${SUBS}/subscriptions/:subscriptionId/pause`, { optional: ['resumeAt'], optionalBody: true }),
  resume: route('POST', `${SUBS}/subscriptions/:subscriptionId/resume`),
  changePlan: route('POST', `${SUBS}/subscriptions/:subscriptionId/change-plan`, {
    idempotencyKey: 'optional',
    required: ['newPlanId'],
    optional: ['behavior', 'reason', 'idempotencyKey'],
  }),
  // `routing: null` removes the pin; the key is required (an empty body is 400).
  updateRouting: route('POST', `${SUBS}/subscriptions/:subscriptionId/routing`, { required: ['routing'], optional: ['reason'] }),
  auditLogs: route('GET', `${SUBS}/subscriptions/:subscriptionId/audit-logs`, { query: ['limit', 'pageToken'] }),

  'plans.create': route('POST', `${SUBS}/plans`, {
    idempotencyKey: 'optional',
    required: ['productId', 'code', 'name', 'price', 'currency', 'billing'],
    optional: ['description', 'trialPeriodDays', 'maxDunningAttempts', 'dunningScheduleDays', 'gracePeriodDays', 'metadata'],
  }),
  'plans.get': route('GET', `${SUBS}/plans/:planId`),
  'plans.list': route('GET', `${SUBS}/plans`, { query: ['productId', 'includeArchived', ...CURSOR_QUERY] }),
  'plans.update': route('PATCH', `${SUBS}/plans/:planId`, { free: true }),
  'plans.archive': route('DELETE', `${SUBS}/plans/:planId`),
  'plans.translations': route('GET', `${SUBS}/plans/:planId/translations`),
  'plans.upsertTranslation': route('PATCH', `${SUBS}/plans/:planId/translations/:locale`, { free: true }),

  // Renewals and collection attempts take the buyer from this record, so the identity, contact and
  // billing address are required (400 `subscription.customer.field_required`, paths in `details.fields`).
  'customers.upsert': route('PUT', `${SUBS}/customers`, {
    idempotencyKey: 'optional',
    required: [
      'externalId', 'name', 'surname', 'email', 'gsmNumber', 'identityNumber',
      'billingAddress', 'billingCity', 'billingCountry', 'billingZipCode',
    ],
    optional: [
      'billingContactName', 'shippingContactName', 'shippingAddress', 'shippingCity', 'shippingCountry', 'shippingZipCode',
    ],
  }),
  'customers.get': route('GET', `${SUBS}/customers/:customerId`),
  'customers.getByExternalId': route('GET', `${SUBS}/customers/by-external/:externalId`),
  'customers.list': route('GET', `${SUBS}/customers`, { query: ['search', 'includeArchived', ...CURSOR_QUERY] }),
  'customers.creditBalance': route('GET', `${SUBS}/customers/:customerId/credit-balance`),
  'customers.adjustCredit': route('POST', `${SUBS}/customers/:customerId/credit-balance/adjust`, { free: true }),
  'customers.archive': route('DELETE', `${SUBS}/customers/:customerId`),

  'cards.add': route('POST', `${SUBS}/cards`, {
    idempotencyKey: 'optional',
    required: ['customerId', 'paymentMethodToken'],
    optional: ['brand', 'last4', 'bin', 'expireMonth', 'expireYear', 'cardholderName', 'isDefault', 'nickname', 'verificationMode', 'supportedCurrencies'],
  }),
  'cards.get': route('GET', `${SUBS}/cards/:cardId`),
  'cards.list': route('GET', `${SUBS}/cards`, { query: ['customerId', 'includeInactive', ...CURSOR_QUERY] }),
  'cards.setDefault': route('POST', `${SUBS}/cards/:cardId/set-default`),
  'cards.deactivate': route('DELETE', `${SUBS}/cards/:cardId`, { optional: ['reason'], optionalBody: true }),
  'cards.verify': route('POST', `${SUBS}/cards/:cardId/verify`, { free: true, optionalBody: true }),
  'cards.update': route('PATCH', `${SUBS}/cards/:cardId`, { free: true }),

  'invoices.list': route('GET', `${SUBS}/invoices`, { query: ['subscriptionId', 'status', ...CURSOR_QUERY] }),
  'invoices.get': route('GET', `${SUBS}/invoices/:invoiceId`),
  'invoices.void': route('POST', `${SUBS}/invoices/:invoiceId/void`, { optional: ['reason'], optionalBody: true }),
  'invoices.retryCharge': route('POST', `${SUBS}/invoices/:invoiceId/retry-charge`, { idempotencyKey: 'optional' }),

  'portal.createSdkSession': route('POST', `${SUBS}/portal/sdk-session`, {
    required: ['customerId', 'origin'],
    optional: ['sdkMode', 'portalLinkId'],
  }),
  'portal.createPortalLink': route('POST', `${PORTAL_PANEL}/links`, { free: true }),
  'portal.listLinks': route('GET', `${PORTAL_PANEL}/links`, { query: ['customerId', 'status', 'limit'] }),
  'portal.getLink': route('GET', `${PORTAL_PANEL}/links/:linkId`),
  'portal.updateLink': route('PATCH', `${PORTAL_PANEL}/links/:linkId`, { free: true }),
  'portal.revokeLink': route('DELETE', `${PORTAL_PANEL}/links/:linkId`, { optional: ['reason'], optionalBody: true }),
  'portal.linkActivity': route('GET', `${PORTAL_PANEL}/links/:linkId/activity`),
  'portal.sendInvite': route('POST', `${PORTAL_PANEL}/invite`, { free: true }),
  'portal.getSettings': route('GET', `${PORTAL_PANEL}/settings`),
  'portal.updateSettings': route('PUT', `${PORTAL_PANEL}/settings`, { free: true }),

  'products.create': route('POST', `${SUBS}/products`, { free: true }),
  'products.list': route('GET', `${SUBS}/products`, { query: ['limit', 'cursor', 'active'] }),
  'products.get': route('GET', `${SUBS}/products/:productId`),
  'products.update': route('PATCH', `${SUBS}/products/:productId`, { free: true }),
  'products.archive': route('DELETE', `${SUBS}/products/:productId`),
  'products.translations': route('GET', `${SUBS}/products/:productId/translations`),
  'products.upsertTranslation': route('PATCH', `${SUBS}/products/:productId/translations/:locale`, { free: true }),

  'features.create': route('POST', `${SUBS}/features`, { free: true }),
  'features.list': route('GET', `${SUBS}/features`, { anyQuery: true }),
  'features.get': route('GET', `${SUBS}/features/:featureId`),
  'features.update': route('PATCH', `${SUBS}/features/:featureId`, { free: true }),
  'features.delete': route('DELETE', `${SUBS}/features/:featureId`),
  'features.translations': route('GET', `${SUBS}/features/:featureId/translations`),
  'features.upsertTranslation': route('PATCH', `${SUBS}/features/:featureId/translations/:locale`, { free: true }),

  'addons.create': route('POST', `${SUBS}/addons`, { free: true }),
  'addons.list': route('GET', `${SUBS}/addons`, { anyQuery: true }),
  'addons.update': route('PATCH', `${SUBS}/addons/:addonId`, { free: true }),
  'addons.deactivate': route('DELETE', `${SUBS}/addons/:addonId`),

  'usage.record': route('POST', `${SUBS}/usage/record`, { free: true }),
  'usage.checkEntitlement': route('POST', `${SUBS}/usage/check-entitlement`, { free: true }),
});

/** True while the subscription may be billed (`TRIALING`, `ACTIVE`, `PAST_DUE`). */
function isSubscriptionActive(subscription) {
  return SUBSCRIPTION_ACTIVE_STATES.includes(statusOf(subscription));
}

/** True for `UPGRADED`, `DOWNGRADED`, `CANCELED`, `EXPIRED`. */
function isSubscriptionTerminal(subscription) {
  return SUBSCRIPTION_TERMINAL_STATES.includes(statusOf(subscription));
}

/** Hosted portal URL of a portal link (`portal.createPortalLink()` answer, or its token). */
function subscriptionPortalUrl(link, base = SUBSCRIPTION_PORTAL_HOSTED_BASE) {
  const token = typeof link === 'string' ? link : (link && typeof link.token === 'string' ? link.token : '');
  return `${String(base).replace(/\/+$/, '')}/?token=${encodeURIComponent(token)}`;
}

function statusOf(subscription) {
  if (typeof subscription === 'string') return subscription;
  return subscription && typeof subscription.status === 'string' ? subscription.status : '';
}

module.exports = {
  SubscriptionStatus,
  SubscriptionCustomerErrorCode,
  SUBSCRIPTION_ACTIVE_STATES,
  SUBSCRIPTION_TERMINAL_STATES,
  SubscriptionInvoiceStatus,
  SubscriptionCollectionMethod,
  SubscriptionBillingFrequency,
  SubscriptionCardVerificationMode,
  SubscriptionPlanChangeBehavior,
  SubscriptionPortalSdkMode,
  SUBSCRIPTION_PORTAL_HOSTED_BASE,
  SubscriptionEvents,
  SUBSCRIPTION_EVENT_TYPES,
  SUBSCRIPTION_BILLING_RULE_FIELDS,
  SUBSCRIPTION_ROUTING_FIELDS,
  SUBSCRIPTION_ROUTING_BLOCK_FIELDS,
  SUBSCRIPTION_ROUTING_PIN_BLOCKED_FIELDS,
  SUBSCRIPTION_ROUTES,
  isSubscriptionActive,
  isSubscriptionTerminal,
  subscriptionPortalUrl,
};
