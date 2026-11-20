'use strict';

/*
 * Order details every payment endpoint requires (buyer, billing address, basket;
 * shipping address for a PHYSICAL item). The values are fictional test values:
 * a documentation IP (RFC 5737), a placeholder identity number and an
 * example.com address.
 */

const BUYER = Object.freeze({
  name: 'Ada',
  surname: 'Yilmaz',
  identityNumber: '11111111111',
  email: 'ada@example.com',
  gsmNumber: '+905350000000',
  city: 'Istanbul',
  country: 'Turkey',
  zipCode: '34000',
  ip: '203.0.113.10',
});

const ADDRESS = Object.freeze({
  contactName: 'Ada Yilmaz',
  address: 'Example Street 1',
  city: 'Istanbul',
  country: 'Turkey',
  zipCode: '34000',
});

/** One basket item priced `price` (minor units); `id` defaults to `SKU-1`. */
function basketItem(price, itemType = 'VIRTUAL', id = 'SKU-1') {
  return { id, name: 'Demo Product', category1: 'Demo', itemType, price };
}

const hasPhysicalItem = (items) => Array.isArray(items) && items.some((item) => item && item.itemType === 'PHYSICAL');

/**
 * The order fields of a raw body: buyer, billing address and one basket item
 * priced `amount` (plus the shipping address for a PHYSICAL item). Without
 * `amount` there is no basket (card storage).
 */
function orderDetails(amount = null, itemType = 'VIRTUAL') {
  const order = { buyer: { ...BUYER }, billingAddress: { ...ADDRESS } };
  if (amount === null) return order;
  order.basketItems = [basketItem(amount, itemType)];
  if (itemType === 'PHYSICAL') order.shippingAddress = { ...ADDRESS };
  return order;
}

/**
 * A raw body completed with the order fields; the basket item is priced
 * `amount` (default: the body's `amount`, or `totalAmount` of a split payment).
 * The body's own fields win (a body with its own `basketItems` keeps them); a
 * PHYSICAL basket without a shipping address gets one.
 */
function withOrder(body, amount = body.amount ?? body.totalAmount) {
  const completed = { ...orderDetails(amount), ...body };
  if (hasPhysicalItem(completed.basketItems) && completed.shippingAddress === undefined) {
    completed.shippingAddress = { ...ADDRESS };
  }
  return completed;
}

/**
 * Completes a request builder (`CreateIntentRequest`, `DirectMethodPaymentRequest`,
 * `SplitPaymentRequest`, `StoreCardRequest`) with the buyer and billing address
 * and, when `amount` is given, one basket item priced `amount` (plus the
 * shipping address for a PHYSICAL item). Pass no `amount` to keep the
 * request's own basket or to send none.
 */
function completeOrder(request, amount = null, itemType = 'VIRTUAL') {
  request.withBuyer({ ...BUYER }).withBillingAddress({ ...ADDRESS });
  if (amount === null) return request;
  request.withBasketItems([basketItem(amount, itemType)]);
  if (itemType === 'PHYSICAL') request.withShippingAddress({ ...ADDRESS });
  return request;
}

module.exports = { BUYER, ADDRESS, basketItem, orderDetails, withOrder, completeOrder };
