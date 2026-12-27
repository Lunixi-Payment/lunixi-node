'use strict';

const { ConfigurationError } = require('../errors');
const {
  PaymentMethod,
  normalizePaymentMethod,
  blockNameOf,
  requireProviderCode,
  requireMethodFields,
  requireMethodFeeQuoteToken,
} = require('./payment-method-values');
const { assertSplitPaymentPayload, SPLIT_LEG_BLOCK_FIELDS } = require('./split-payment-values');
const { requireNoteCount } = require('./promissory-note-values');
const { requireRoutingPin } = require('./routing-pin-values');

const CARD_LEG_OPTIONS = Object.freeze(['force3D', 'installment', 'installmentQuoteToken', 'routing']);

/**
 * Body of `POST /payments/split` (`payments.createSplitPayment()`): one payment
 * funded by several legs.
 *
 *   - `addCardLeg(cardToken, amount, options)`: a stored card of `ownerRef`
 *     (`options.force3D` for 3D Secure, `options.installment` +
 *     `options.installmentQuoteToken` for installments; the quote comes from
 *     `payments.installmentOptions()` with this leg's amount).
 *   - `addMethodLeg(paymentMethod, providerCode, amount, fields)`: a non-card
 *     method with the same block as `direct/payment`. `providerCode` is
 *     required: a provider with `splitEligible: true` from
 *     `payments.listPaymentMethods()`. A promissory-note leg gives the number
 *     of notes as `noteCount` in `fields` (no schedule).
 *
 * The leg amounts are minor units and must add up to `totalAmount`. The order
 * in which you add the legs does not matter: the platform sets the order of
 * the steps.
 */
class SplitPaymentRequest {
  constructor(totalAmount, currency, ownerRef) {
    this.payload = {
      totalAmount,
      currency: String(currency || '').toUpperCase(),
      ownerRef,
    };
    this.legs = [];
  }

  /** Your order reference. */
  withOrderId(value) { this.payload.orderId = value; return this; }

  /** Where the buyer returns after a card leg's 3D Secure step. Required when a card leg sets `force3D`. */
  withCallbackUrl(value) { this.payload.callbackUrl = value; return this; }

  /** The buyer (required). Every leg goes to the payment provider with it. */
  withBuyer(value) { this.payload.buyer = plainOf(value); return this; }
  /** The billing address (required). */
  withBillingAddress(value) { this.payload.billingAddress = plainOf(value); return this; }
  /** The shipping address; required when a basket item is `PHYSICAL`. */
  withShippingAddress(value) { this.payload.shippingAddress = plainOf(value); return this; }
  /** Basket items (at least one); their `price` values add up to `totalAmount`. */
  withBasketItems(value) { this.payload.basketItems = value.map(plainOf); return this; }

  /**
   * A stored card leg (`cardToken` of a card saved for `ownerRef`).
   * `options.routing` pins this leg to a provider and/or one of your
   * connections (`{ providerCode?, credentialId?, mode? }`).
   */
  addCardLeg(cardToken, amount, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ConfigurationError('addCardLeg options must be an object: { force3D, installment, installmentQuoteToken, routing }.');
    }
    const unknown = Object.keys(options).filter((key) => !CARD_LEG_OPTIONS.includes(key));
    if (unknown.length > 0) throw new ConfigurationError(`Unknown card leg option(s): ${unknown.join(', ')}.`);
    const leg = { cardToken, amount };
    for (const key of ['force3D', 'installment', 'installmentQuoteToken']) {
      if (options[key] !== undefined && options[key] !== null) leg[key] = options[key];
    }
    if (options.routing !== undefined && options.routing !== null) leg.routing = requireRoutingPin(options.routing, `legs[${this.legs.length}].routing`);
    this.legs.push(leg);
    return this;
  }

  /** A new-card leg using a buyer-approved reward selection. */
  addRewardCardLeg(card, amount, selectionId, amountMinor, options = {}) {
    const { rewardSelection, assertRewardSelection } = require('./card-reward-values');
    const raw = plainOf(card);
    const leg = { paymentMethod: 'CARD', card: raw, amount,
      cardRewardSelection: rewardSelection(selectionId, amountMinor), ...options };
    if (Object.keys(options).some(key => !['installment', 'installmentQuoteToken'].includes(key)))
      throw new ConfigurationError('Reward card leg options are installment and installmentQuoteToken.');
    assertRewardSelection(leg);
    leg.card = Object.fromEntries(['cardHolderName', 'cardNumber', 'expireMonth', 'expireYear', 'cvcNumber']
      .filter(key => raw[key] !== undefined).map(key => [key, raw[key]]));
    this.legs.push(leg);
    return this;
  }

  /**
   * A non-card leg. `fields` are the provider's `inputFields` values (for
   * Faturana Yansıt `{ gsmNumber }`), as in `DirectMethodPaymentRequest.withMethodFields()`.
   * `options.routing` pins the leg to one of the provider's connections
   * (`{ credentialId, mode? }`; a `providerCode` in it must equal `providerCode`).
   * `options.methodFeeQuoteToken` is the method's `pricing.quoteToken` listed
   * with this leg's amount; required when the method has `pricing`.
   */
  addMethodLeg(paymentMethod, providerCode, amount, fields = {}, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ConfigurationError('addMethodLeg options must be an object: { methodFeeQuoteToken, routing }.');
    }
    const unknownOption = Object.keys(options).filter((key) => !['methodFeeQuoteToken', 'routing'].includes(key));
    if (unknownOption.length > 0) throw new ConfigurationError(`Unknown method leg option(s): ${unknownOption.join(', ')}.`);
    const code = normalizePaymentMethod(paymentMethod);
    if (code === PaymentMethod.CARD) throw new ConfigurationError('Use addCardLeg(cardToken, amount) for a card leg.');
    if (providerCode === null || providerCode === undefined) {
      throw new ConfigurationError('providerCode is required in a split payment leg (a provider with splitEligible: true from payments.listPaymentMethods()).');
    }
    const blockName = blockNameOf(code);
    if (!SPLIT_LEG_BLOCK_FIELDS.includes(blockName)) {
      throw new ConfigurationError(`paymentMethod ${code} cannot be a split payment leg; a non-card leg carries one of the blocks ${SPLIT_LEG_BLOCK_FIELDS.join(', ')}.`);
    }
    const block = { providerCode: requireProviderCode(providerCode), ...requireMethodFields(fields, blockName) };
    if (code === PaymentMethod.PROMISSORY_NOTE && block.noteCount !== undefined) {
      block.noteCount = requireNoteCount(block.noteCount, `${blockName}.noteCount`);
    }
    const leg = { paymentMethod: code, amount, [blockName]: block };
    if (options.methodFeeQuoteToken !== undefined && options.methodFeeQuoteToken !== null) {
      leg.methodFeeQuoteToken = requireMethodFeeQuoteToken(options.methodFeeQuoteToken, `legs[${this.legs.length}].methodFeeQuoteToken`);
    }
    if (options.routing !== undefined && options.routing !== null) leg.routing = requireRoutingPin(options.routing, `legs[${this.legs.length}].routing`);
    this.legs.push(leg);
    return this;
  }

  toJSON() {
    const body = { ...this.payload, legs: this.legs.map((leg) => ({ ...leg })) };
    for (const key of ['orderId', 'callbackUrl', 'shippingAddress']) {
      if (body[key] === undefined || body[key] === null) delete body[key];
    }
    assertSplitPaymentPayload(body);
    return body;
  }
}

/** A DTO (`Buyer`, `Address`, `BasketItem`) or a plain object. */
function plainOf(value) {
  return value && typeof value.toJSON === 'function' ? value.toJSON() : value;
}

module.exports = { SplitPaymentRequest };
