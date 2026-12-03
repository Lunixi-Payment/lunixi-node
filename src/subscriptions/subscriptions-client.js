'use strict';

const { ConfigurationError } = require('../errors');
const { requireSupportedCurrency } = require('../money');
const {
  sendRoute,
  idempotencyKeyOf,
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
  SUBSCRIPTION_ROUTES,
  SUBSCRIPTION_BILLING_RULE_FIELDS,
  SubscriptionCollectionMethod,
  SubscriptionBillingFrequency,
  SubscriptionCardVerificationMode,
  SubscriptionPlanChangeBehavior,
  SubscriptionPortalSdkMode,
} = require('./subscriptions-values');
const { requireRoutingPin } = require('../payment/routing-pin-values');

const call = (api, name, options) => sendRoute(api, SUBSCRIPTION_ROUTES, name, options);

/**
 * Subscriptions — `/api/v1/subscriptions/*`, `client.subscriptions`.
 *
 * Calls carry the access token minted from your API key (no per-request
 * signature). Creating a subscription needs an `Idempotency-Key` (reuse it
 * when retrying the same subscription); plan, customer, card, plan-change and
 * charge-retry writes accept one.
 *
 * Amounts are canonical minor-unit strings (`"9900"` = 99.00 TRY), checked in
 * bodies, filters and answers. Entity calls return the envelope's `data`;
 * subscription, plan, customer, card and invoice lists return
 * `{ items, nextPageToken, hasMore, pageSize, totalCount, raw }` (send
 * `nextPageToken` back as `pageToken`). The related resources hang off
 * `plans`, `customers`, `cards`, `invoices`, `portal`, `products`,
 * `features`, `addons` and `usage`.
 */
class SubscriptionsClient {
  constructor(api) {
    this.api = api;
    this.plans = new SubscriptionPlans(api);
    this.customers = new SubscriptionCustomers(api);
    this.cards = new SubscriptionCards(api);
    this.invoices = new SubscriptionInvoices(api);
    this.portal = new SubscriptionPortal(api);
    this.products = new SubscriptionProducts(api);
    this.features = new SubscriptionFeatures(api);
    this.addons = new SubscriptionAddons(api);
    this.usage = new SubscriptionUsage(api);
  }

  /**
   * `{ customerId, planId, paymentCardId?, paymentMethodId?, collectionMethod?, routing?, … }`.
   * The `Idempotency-Key` is required (argument or `request.idempotencyKey`);
   * it is also sent in the body.
   *
   * `routing` (`{ providerCode?, credentialId?, mode? }`, `RoutingPinMode`)
   * is stored on the subscription and sent with every period charge and
   * retry. These charges run without the buyer, so there is no 3D Secure step:
   * a `STRICT` target that cannot charge without 3D Secure answers 422
   * `payment.routing.pin_not_eligible` and the charge is not retried daily.
   */
  async create(request, idempotencyKey = null) {
    const body = { ...plainObject(request, 'create request') };
    const key = idempotencyKeyOf('create', body, idempotencyKey);
    if (key) body.idempotencyKey = key;
    if (body.collectionMethod !== undefined && body.collectionMethod !== null) {
      checkValue('collectionMethod', Object.values(SubscriptionCollectionMethod), body.collectionMethod);
    }
    for (const field of ['chargeOnCreate', 'skipTrial']) booleanField(body, field);
    if (body.metadata !== undefined && body.metadata !== null) plainObject(body.metadata, 'metadata');
    if (body.routing !== undefined && body.routing !== null) body.routing = requireRoutingPin(body.routing);
    return unwrap(await call(this.api, 'create', { body, idempotencyKey: key }));
  }

  async get(subscriptionId) {
    return unwrap(await call(this.api, 'get', { params: { subscriptionId } }));
  }

  /** Filters: `customerId`, `status`, `pageSize`, `pageToken`. */
  async list(filters = {}) {
    return cursorPage(await call(this.api, 'list', { query: filters }));
  }

  /** Cancels now, or at the period end with `atPeriodEnd: true`. */
  async cancel(subscriptionId, { atPeriodEnd = false, reason } = {}) {
    if (typeof atPeriodEnd !== 'boolean') throw new ConfigurationError('atPeriodEnd must be a boolean.');
    const body = compact({ cancelAtPeriodEnd: atPeriodEnd, reason: optionalText(reason, 'reason') });
    return unwrap(await call(this.api, 'cancel', { params: { subscriptionId }, body }));
  }

  /** Pauses billing; `resumeAt` (ISO-8601) resumes it automatically. */
  async pause(subscriptionId, resumeAt = null) {
    return unwrap(await call(this.api, 'pause', { params: { subscriptionId }, body: compact({ resumeAt: optionalText(resumeAt, 'resumeAt') }) }));
  }

  async resume(subscriptionId) {
    return unwrap(await call(this.api, 'resume', { params: { subscriptionId } }));
  }

  /**
   * `{ newPlanId, behavior?: 'IMMEDIATE' | 'NEXT_PERIOD', reason? }`. An
   * `Idempotency-Key` (argument or `request.idempotencyKey`) is sent in the
   * header and the body.
   */
  async changePlan(subscriptionId, request, idempotencyKey = null) {
    const body = { ...plainObject(request, 'changePlan request') };
    const key = idempotencyKeyOf('changePlan', body, idempotencyKey);
    if (key) body.idempotencyKey = key;
    if (body.behavior !== undefined && body.behavior !== null) {
      body.behavior = checkValue('behavior', Object.values(SubscriptionPlanChangeBehavior), String(body.behavior).toUpperCase());
    }
    return unwrap(await call(this.api, 'changePlan', { params: { subscriptionId }, body, idempotencyKey: key }));
  }

  /**
   * Changes the routing pin of the subscription's charges
   * (`POST …/subscriptions/:id/routing`). `routing` is a pin
   * (`{ providerCode?, credentialId?, mode? }`) or `null` to remove it
   * (normal routing); `reason` (≤ 500 characters) goes to the audit trail.
   * The block mark (`routing.blocked`) is cleared and an open invoice held
   * by the old pin is charged again in the next retry round. Returns the
   * subscription.
   */
  async updateRouting(subscriptionId, routing, { reason } = {}) {
    if (routing === undefined) {
      throw new ConfigurationError('updateRouting needs routing: a pin such as { credentialId, mode: \'STRICT\' }, or null to remove the pin.');
    }
    const body = { routing: routing === null ? null : requireRoutingPin(routing) };
    const text = optionalText(reason, 'reason');
    if (text !== undefined && text !== null) {
      if (text.length > 500) throw new ConfigurationError('reason must be at most 500 characters.');
      body.reason = text;
    }
    return unwrap(await call(this.api, 'updateRouting', { params: { subscriptionId }, body, nullFields: ['routing'] }));
  }

  /** Audit trail of a subscription; filters `limit`, `pageToken`. */
  async auditLogs(subscriptionId, filters = {}) {
    return cursorPage(await call(this.api, 'auditLogs', { params: { subscriptionId }, query: filters }));
  }
}

/** Plans: the templates a subscription is created against. */
class SubscriptionPlans {
  constructor(api) {
    this.api = api;
  }

  /**
   * `{ productId, code, name, price, currency, billing, description?, trialPeriodDays?,
   * maxDunningAttempts?, dunningScheduleDays?, gracePeriodDays?, metadata? }`.
   * `price` is a minor-unit string (`"0"` for a free plan); `billing` is
   * `{ frequency, interval?, byMonthDay?, byWeekDay?, timezone?, lastDayOfMonthFix?, count? }`
   * (`interval` defaults to 1).
   */
  async create(request, idempotencyKey = null) {
    const body = { ...plainObject(request, 'plans.create request') };
    for (const field of ['productId', 'code', 'name']) {
      if (body[field] !== undefined && body[field] !== null) body[field] = requireText(body[field], field);
    }
    if (body.price === undefined || body.price === null) throw new ConfigurationError('plans.create requires price.');
    if (body.currency !== undefined && body.currency !== null) body.currency = requireSupportedCurrency(body.currency);
    if (body.billing !== undefined && body.billing !== null) body.billing = billingRule(body.billing);
    for (const field of ['trialPeriodDays', 'maxDunningAttempts', 'gracePeriodDays']) countField(body, field, 0);
    if (body.dunningScheduleDays !== undefined && body.dunningScheduleDays !== null) {
      body.dunningScheduleDays = integerList(body.dunningScheduleDays, 'dunningScheduleDays', 0);
    }
    return unwrap(await call(this.api, 'plans.create', { body, idempotencyKey }));
  }

  async get(planId) {
    return unwrap(await call(this.api, 'plans.get', { params: { planId } }));
  }

  /** Filters: `productId`, `includeArchived`, `pageSize`, `pageToken`. */
  async list(filters = {}) {
    return cursorPage(await call(this.api, 'plans.list', { query: filters }));
  }

  /** Price, billing, metadata…; a `price` is a minor-unit string. */
  async update(planId, changes) {
    return unwrap(await call(this.api, 'plans.update', { params: { planId }, body: requireChanges(changes, 'plans.update') }));
  }

  async archive(planId) {
    return unwrap(await call(this.api, 'plans.archive', { params: { planId } }));
  }

  async translations(planId) {
    return unwrap(await call(this.api, 'plans.translations', { params: { planId } }));
  }

  async upsertTranslation(planId, locale, translation) {
    return unwrap(await call(this.api, 'plans.upsertTranslation', { params: { planId, locale }, body: requireChanges(translation, 'plans.upsertTranslation') }));
  }
}

/** Customers, upserted by your own `externalId` (one stable customer per user). */
class SubscriptionCustomers {
  constructor(api) {
    this.api = api;
  }

  /** `{ externalId, email?, name?, phone?, locale?, metadata? }`. */
  async upsert(request, idempotencyKey = null) {
    return unwrap(await call(this.api, 'customers.upsert', { body: request, idempotencyKey }));
  }

  async get(customerId) {
    return unwrap(await call(this.api, 'customers.get', { params: { customerId } }));
  }

  async getByExternalId(externalId) {
    return unwrap(await call(this.api, 'customers.getByExternalId', { params: { externalId } }));
  }

  /** Filters: `search`, `includeArchived`, `pageSize`, `pageToken`. */
  async list(filters = {}) {
    return cursorPage(await call(this.api, 'customers.list', { query: filters }));
  }

  async creditBalance(customerId) {
    return unwrap(await call(this.api, 'customers.creditBalance', { params: { customerId } }));
  }

  /** Grants or deducts credit: `{ amountMinor, currency, reason, type, … }` (`amountMinor` a minor-unit string). */
  async adjustCredit(customerId, adjustment) {
    return unwrap(await call(this.api, 'customers.adjustCredit', { params: { customerId }, body: requireChanges(adjustment, 'customers.adjustCredit') }));
  }

  async archive(customerId) {
    return unwrap(await call(this.api, 'customers.archive', { params: { customerId } }));
  }
}

/**
 * Saved cards for automatic charges. A card is added from the checkout SDK's
 * `paymentMethodToken`; a card number or security code is never sent (the
 * fields are refused, and the refusal names only the field).
 */
class SubscriptionCards {
  constructor(api) {
    this.api = api;
  }

  /**
   * `{ customerId, paymentMethodToken, brand?, last4?, bin?, expireMonth?, expireYear?,
   * cardholderName?, isDefault?, nickname?, verificationMode?, supportedCurrencies? }`.
   */
  async add(request, idempotencyKey = null) {
    const body = { ...plainObject(request, 'cards.add request') };
    if (body.verificationMode !== undefined && body.verificationMode !== null) {
      checkValue('verificationMode', Object.values(SubscriptionCardVerificationMode), body.verificationMode);
    }
    for (const field of ['expireMonth', 'expireYear']) countField(body, field, 1);
    booleanField(body, 'isDefault');
    if (body.supportedCurrencies !== undefined && body.supportedCurrencies !== null) {
      if (!Array.isArray(body.supportedCurrencies)) throw new ConfigurationError('supportedCurrencies must be an array.');
      body.supportedCurrencies = body.supportedCurrencies.map((currency) => requireSupportedCurrency(currency, 'supportedCurrencies'));
    }
    return unwrap(await call(this.api, 'cards.add', { body, idempotencyKey }));
  }

  async get(cardId) {
    return unwrap(await call(this.api, 'cards.get', { params: { cardId } }));
  }

  /** A customer's cards; options `includeInactive`, `pageSize`, `pageToken`. */
  async list(customerId, { includeInactive = false, pageToken, pageSize } = {}) {
    const query = { customerId: requireText(customerId, 'customerId'), includeInactive, pageToken, pageSize };
    return cursorPage(await call(this.api, 'cards.list', { query }));
  }

  async setDefault(cardId) {
    return unwrap(await call(this.api, 'cards.setDefault', { params: { cardId } }));
  }

  async deactivate(cardId, reason = null) {
    return unwrap(await call(this.api, 'cards.deactivate', { params: { cardId }, body: compact({ reason: optionalText(reason, 'reason') }) }));
  }

  /** Verifies a saved card (a small authorisation or a 3-D check); `options` as the gateway documents them. */
  async verify(cardId, options = {}) {
    return unwrap(await call(this.api, 'cards.verify', { params: { cardId }, body: options }));
  }

  /** Card metadata (label, expiry, billing…); never a card number. */
  async update(cardId, changes) {
    return unwrap(await call(this.api, 'cards.update', { params: { cardId }, body: requireChanges(changes, 'cards.update') }));
  }
}

/** Invoices: billing history, void and charge retry. */
class SubscriptionInvoices {
  constructor(api) {
    this.api = api;
  }

  /** Filters: `subscriptionId`, `status`, `pageSize`, `pageToken`. */
  async list(filters = {}) {
    return cursorPage(await call(this.api, 'invoices.list', { query: filters }));
  }

  async get(invoiceId) {
    return unwrap(await call(this.api, 'invoices.get', { params: { invoiceId } }));
  }

  async void(invoiceId, reason = null) {
    return unwrap(await call(this.api, 'invoices.void', { params: { invoiceId }, body: compact({ reason: optionalText(reason, 'reason') }) }));
  }

  async retryCharge(invoiceId, idempotencyKey = null) {
    return unwrap(await call(this.api, 'invoices.retryCharge', { params: { invoiceId }, idempotencyKey }));
  }
}

/**
 * Customer portal. Embedded: `createSdkSession()` mints an origin-bound
 * session for the browser portal SDK (`origin` must be allow-listed). Hosted:
 * `createPortalLink()` returns a link whose `token` opens the hosted portal
 * (`subscriptionPortalUrl(link)`); the customer verifies with a one-time code.
 */
class SubscriptionPortal {
  constructor(api) {
    this.api = api;
  }

  /**
   * Returns `{ portalToken, sessionProof, proofNonce, proofExpiresAt, … }` (the
   * gateway answers at the envelope root); hand those four to the browser.
   */
  async createSdkSession(customerId, origin, { sdkMode, portalLinkId } = {}) {
    if (sdkMode !== undefined && sdkMode !== null && sdkMode !== '') {
      checkValue('sdkMode', Object.values(SubscriptionPortalSdkMode), sdkMode);
    }
    const body = compact({
      customerId: requireText(customerId, 'customerId'),
      origin: requireText(origin, 'origin'),
      sdkMode: optionalText(sdkMode, 'sdkMode'),
      portalLinkId: optionalText(portalLinkId, 'portalLinkId'),
    });
    const session = mergeRoot(await call(this.api, 'portal.createSdkSession', { body }));
    if (session.proofNonce === undefined && session.nonce !== undefined) session.proofNonce = session.nonce;
    if (session.proofExpiresAt === undefined && session.expiresAt !== undefined) session.proofExpiresAt = session.expiresAt;
    return session;
  }

  /** `options`: `allowedPlanIds`, `defaultPlanId`, `permissions`, `sessionDurationMinutes`, `expiresAt`, `requireEmailVerification`, … */
  async createPortalLink(customerId, options = {}) {
    const body = { ...plainObject(options, 'createPortalLink options'), customerId: requireText(customerId, 'customerId') };
    return unwrap(await call(this.api, 'portal.createPortalLink', { body }));
  }

  /** Filters: `customerId`, `status`, `limit`. */
  async listLinks(filters = {}) {
    return toPage(await call(this.api, 'portal.listLinks', { query: filters }));
  }

  async getLink(linkId) {
    return unwrap(await call(this.api, 'portal.getLink', { params: { linkId } }));
  }

  async updateLink(linkId, changes) {
    return unwrap(await call(this.api, 'portal.updateLink', { params: { linkId }, body: requireChanges(changes, 'portal.updateLink') }));
  }

  async revokeLink(linkId, reason = null) {
    return unwrap(await call(this.api, 'portal.revokeLink', { params: { linkId }, body: compact({ reason: optionalText(reason, 'reason') }) }));
  }

  async linkActivity(linkId) {
    return unwrap(await call(this.api, 'portal.linkActivity', { params: { linkId } }));
  }

  /** Emails a portal invite: `{ customerId, email?, allowedPlanIds?, … }`. */
  async sendInvite(invite) {
    return unwrap(await call(this.api, 'portal.sendInvite', { body: requireChanges(invite, 'portal.sendInvite') }));
  }

  /** Portal settings (branding, allowed origins). */
  async getSettings() {
    return unwrap(await call(this.api, 'portal.getSettings'));
  }

  async updateSettings(settings) {
    return unwrap(await call(this.api, 'portal.updateSettings', { body: requireChanges(settings, 'portal.updateSettings') }));
  }
}

/** Catalog products (groups of plans). */
class SubscriptionProducts {
  constructor(api) {
    this.api = api;
  }

  async create(product) {
    return unwrap(await call(this.api, 'products.create', { body: requireChanges(product, 'products.create') }));
  }

  /** Filters: `limit`, `cursor`, `active`. Returns `{ items, nextCursor, hasMore, totalCount, raw }`. */
  async list(filters = {}) {
    return toPage(await call(this.api, 'products.list', { query: filters }));
  }

  async get(productId) {
    return unwrap(await call(this.api, 'products.get', { params: { productId } }));
  }

  async update(productId, changes) {
    return unwrap(await call(this.api, 'products.update', { params: { productId }, body: requireChanges(changes, 'products.update') }));
  }

  async archive(productId) {
    return unwrap(await call(this.api, 'products.archive', { params: { productId } }));
  }

  async translations(productId) {
    return unwrap(await call(this.api, 'products.translations', { params: { productId } }));
  }

  async upsertTranslation(productId, locale, translation) {
    return unwrap(await call(this.api, 'products.upsertTranslation', { params: { productId, locale }, body: requireChanges(translation, 'products.upsertTranslation') }));
  }
}

/** Entitlement features. */
class SubscriptionFeatures {
  constructor(api) {
    this.api = api;
  }

  async create(feature) {
    return unwrap(await call(this.api, 'features.create', { body: requireChanges(feature, 'features.create') }));
  }

  async list(filters = {}) {
    return toPage(await call(this.api, 'features.list', { query: filters }));
  }

  async get(featureId) {
    return unwrap(await call(this.api, 'features.get', { params: { featureId } }));
  }

  async update(featureId, changes) {
    return unwrap(await call(this.api, 'features.update', { params: { featureId }, body: requireChanges(changes, 'features.update') }));
  }

  async delete(featureId) {
    return unwrap(await call(this.api, 'features.delete', { params: { featureId } }));
  }

  async translations(featureId) {
    return unwrap(await call(this.api, 'features.translations', { params: { featureId } }));
  }

  async upsertTranslation(featureId, locale, translation) {
    return unwrap(await call(this.api, 'features.upsertTranslation', { params: { featureId, locale }, body: requireChanges(translation, 'features.upsertTranslation') }));
  }
}

/** Add-ons. */
class SubscriptionAddons {
  constructor(api) {
    this.api = api;
  }

  async create(addon) {
    return unwrap(await call(this.api, 'addons.create', { body: requireChanges(addon, 'addons.create') }));
  }

  async list(filters = {}) {
    return toPage(await call(this.api, 'addons.list', { query: filters }));
  }

  async update(addonId, changes) {
    return unwrap(await call(this.api, 'addons.update', { params: { addonId }, body: requireChanges(changes, 'addons.update') }));
  }

  async deactivate(addonId) {
    return unwrap(await call(this.api, 'addons.deactivate', { params: { addonId } }));
  }
}

/** Metered usage and entitlement checks. */
class SubscriptionUsage {
  constructor(api) {
    this.api = api;
  }

  /** A metered-usage event: `{ customerId | subscriptionId, featureKey, quantity, timestamp?, idempotencyKey?, … }`. */
  async record(usage) {
    return unwrap(await call(this.api, 'usage.record', { body: requireChanges(usage, 'usage.record') }));
  }

  /** Whether the customer is entitled / has quota left: `{ customerId | subscriptionId, featureKey, requested?, … }`. */
  async checkEntitlement(check) {
    return unwrap(await call(this.api, 'usage.checkEntitlement', { body: requireChanges(check, 'usage.checkEntitlement') }));
  }
}

/** Subscription lists carry `nextPageToken` (and `pageSize`) at the envelope root. */
function cursorPage(response) {
  const page = toPage(response, 'nextPageToken');
  const raw = response && typeof response === 'object' ? response : {};
  const pageSize = typeof raw.pageSize === 'number' ? raw.pageSize : page.items.length;
  return { items: page.items, nextPageToken: page.nextPageToken, hasMore: page.hasMore, pageSize, totalCount: page.totalCount, raw: page.raw };
}

function billingRule(value) {
  const rule = compact(plainObject(value, 'billing'));
  const unknown = Object.keys(rule).filter((key) => !SUBSCRIPTION_BILLING_RULE_FIELDS.includes(key));
  if (unknown.length > 0) throw new ConfigurationError(`billing does not accept ${unknown.join(', ')}.`);
  const out = {
    ...rule,
    frequency: checkValue('billing.frequency', Object.values(SubscriptionBillingFrequency), String(rule.frequency ?? '').toUpperCase()),
    interval: rule.interval === undefined ? 1 : rule.interval,
  };
  countField(out, 'interval', 1, 'billing.interval');
  countField(out, 'count', 0, 'billing.count');
  if (out.byMonthDay !== undefined) out.byMonthDay = integerList(out.byMonthDay, 'billing.byMonthDay', 1, 31);
  if (out.byWeekDay !== undefined) {
    if (!Array.isArray(out.byWeekDay) || out.byWeekDay.some((day) => typeof day !== 'string')) {
      throw new ConfigurationError('billing.byWeekDay must be an array of week days (MO, TU, WE, TH, FR, SA, SU).');
    }
  }
  booleanField(out, 'lastDayOfMonthFix', 'billing.lastDayOfMonthFix');
  return out;
}

function requireChanges(value, label) {
  return plainObject(value, `${label} body`);
}

function booleanField(body, field, label = field) {
  if (body[field] !== undefined && body[field] !== null && typeof body[field] !== 'boolean') {
    throw new ConfigurationError(`${label} must be a boolean.`);
  }
}

function countField(body, field, min, label = field) {
  const value = body[field];
  if (value === undefined || value === null) return;
  if (!Number.isInteger(value) || value < min) throw new ConfigurationError(`${label} must be an integer of at least ${min}.`);
}

function integerList(values, field, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Array.isArray(values) || values.some((value) => !Number.isInteger(value) || value < min || value > max)) {
    throw new ConfigurationError(`${field} must be an array of integers from ${min}${max === Number.MAX_SAFE_INTEGER ? '' : ` to ${max}`}.`);
  }
  return [...values];
}

module.exports = {
  SubscriptionsClient,
  SubscriptionPlans,
  SubscriptionCustomers,
  SubscriptionCards,
  SubscriptionInvoices,
  SubscriptionPortal,
  SubscriptionProducts,
  SubscriptionFeatures,
  SubscriptionAddons,
  SubscriptionUsage,
};
