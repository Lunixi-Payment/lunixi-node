'use strict';

/**
 * Order details every payment endpoint requires: the buyer, the billing address
 * and at least one basket item; a basket with a `PHYSICAL` item also requires
 * the shipping address. Payment providers do not start a payment without them.
 *
 * The gateway refuses a missing field with `payment.order.field_required` and
 * an invalid one with `payment.order.field_invalid`; `details.field` is the
 * dotted path of the first failing field, `details.reason` the reason and
 * `details.fields` every field failing for the same reason. The SDK checks the
 * same rule before sending and names the same paths.
 *
 * The values are the same as the PHP SDK's `Lunixi\Sdk\Payment\OrderDetails`
 * constants.
 */

const { ConfigurationError } = require('../errors');

const freeze = (value) => Object.freeze(value);

/** Order objects required on every payment endpoint. */
const ORDER_DETAILS_REQUIRED_FIELDS = freeze(['buyer', 'billingAddress', 'basketItems']);

/** `buyer` fields that must be non-empty strings. `identityNumber`: Turkish ID or passport number; `ip`: the buyer's browser IP. */
const BUYER_REQUIRED_FIELDS = freeze([
  'name', 'surname', 'identityNumber', 'email', 'gsmNumber', 'city', 'country', 'zipCode', 'ip',
]);

/**
 * `buyer` fields a checkout intent may leave out (`createIntent()`,
 * `createMarketplaceIntent()`): the Lunixi form takes the IP from the buyer's
 * browser. A given `ip` is still sent and wins.
 */
const CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS = freeze(['ip']);

/** Fields of `billingAddress` and `shippingAddress` that must be non-empty strings. */
const ADDRESS_REQUIRED_FIELDS = freeze(['contactName', 'address', 'city', 'country', 'zipCode']);

/** Fields of each `basketItems[]` entry the gateway requires. */
const BASKET_ITEM_REQUIRED_FIELDS = freeze(['id', 'name', 'category1', 'itemType', 'price']);

/** Error codes of a missing or invalid order field. */
const OrderFieldErrorCode = freeze({
  FIELD_REQUIRED: 'payment.order.field_required',
  FIELD_INVALID: 'payment.order.field_invalid',
});

/** `details.reason` of an order field error. */
const OrderFieldReason = freeze({
  REQUIRED: 'required',
  REQUIRED_WHEN_PHYSICAL: 'required_when_physical',
  INVALID_TYPE: 'invalid_type',
  INVALID_FORMAT: 'invalid_format',
  TOO_LONG: 'too_long',
  TOO_FEW_ITEMS: 'too_few_items',
});

/** A DTO (`Buyer`, `Address`, `BasketItem`) as its JSON form; other values as they are. */
const plain = (value) => (value && typeof value.toJSON === 'function' ? value.toJSON() : value);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const filled = (value) => typeof value === 'string' && value.trim().length > 0;

function missingFieldsOf(object, fields, path) {
  if (!isObject(object)) return [path];
  return fields.filter((field) => !filled(object[field])).map((field) => `${path}.${field}`);
}

/**
 * Paths of the missing order fields of a payment body, in the gateway's format
 * (`buyer`, `buyer.email`, `billingAddress.city`, `shippingAddress`). An empty
 * list means the order details are complete. `options.basket: false` skips the
 * basket (card storage takes the buyer and billing address only);
 * `options.checkoutIntent: true` does not require
 * `CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS`.
 */
function missingOrderDetails(rawBody, options = {}) {
  const withBasket = options.basket !== false;
  const buyerFields = options.checkoutIntent === true
    ? BUYER_REQUIRED_FIELDS.filter((field) => !CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS.includes(field))
    : BUYER_REQUIRED_FIELDS;
  // Raw bodies may carry DTO instances; check what goes on the wire.
  const body = {
    buyer: plain(rawBody?.buyer),
    billingAddress: plain(rawBody?.billingAddress),
    shippingAddress: plain(rawBody?.shippingAddress),
    basketItems: Array.isArray(rawBody?.basketItems) ? rawBody.basketItems.map(plain) : rawBody?.basketItems,
  };
  const missing = [
    ...(body?.buyer === undefined || body?.buyer === null ? ['buyer'] : missingFieldsOf(body.buyer, buyerFields, 'buyer')),
    ...(body?.billingAddress === undefined || body?.billingAddress === null
      ? ['billingAddress']
      : missingFieldsOf(body.billingAddress, ADDRESS_REQUIRED_FIELDS, 'billingAddress')),
  ];
  if (!withBasket) return missing;
  const items = body?.basketItems;
  if (!Array.isArray(items) || items.length === 0) {
    missing.push('basketItems');
    return missing;
  }
  items.forEach((item, index) => {
    if (!isObject(item)) { missing.push(`basketItems.${index}`); return; }
    for (const field of BASKET_ITEM_REQUIRED_FIELDS) {
      const value = item[field];
      if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) missing.push(`basketItems.${index}.${field}`);
    }
  });
  const physical = items.some((item) => isObject(item) && item.itemType === 'PHYSICAL');
  if (physical) {
    if (body.shippingAddress === undefined || body.shippingAddress === null) missing.push('shippingAddress');
    else missing.push(...missingFieldsOf(body.shippingAddress, ADDRESS_REQUIRED_FIELDS, 'shippingAddress'));
  } else if (body.shippingAddress !== undefined && body.shippingAddress !== null) {
    missing.push(...missingFieldsOf(body.shippingAddress, ADDRESS_REQUIRED_FIELDS, 'shippingAddress'));
  }
  return missing;
}

/** Throws `ConfigurationError` naming the missing order fields (see `missingOrderDetails`). */
function assertOrderDetails(body, label, options = {}) {
  const missing = missingOrderDetails(body, options);
  if (missing.length > 0) {
    throw new ConfigurationError(`${label} requires the order details: ${missing.join(', ')}.`);
  }
}

module.exports = {
  ORDER_DETAILS_REQUIRED_FIELDS,
  BUYER_REQUIRED_FIELDS,
  CHECKOUT_INTENT_BUYER_OPTIONAL_FIELDS,
  ADDRESS_REQUIRED_FIELDS,
  BASKET_ITEM_REQUIRED_FIELDS,
  OrderFieldErrorCode,
  OrderFieldReason,
  missingOrderDetails,
  assertOrderDetails,
};
