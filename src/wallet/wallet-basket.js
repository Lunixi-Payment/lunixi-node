'use strict';

const { ConfigurationError } = require('../errors');
const { minor } = require('../money');
const { BasketItem } = require('../payment/dto');
const {
  WalletQrType,
  WalletBasketUnit,
  WALLET_BASKET_ITEM_FIELDS,
  WALLET_BASKET_AMOUNT_FIELDS,
  WALLET_BASKET_MAX_ITEMS,
  WALLET_ORDER_DESCRIPTION_MAX,
  WALLET_BASKET_QUANTITY_PATTERN,
  WALLET_BASKET_VAT_RATE_PATTERN,
} = require('./wallet-values');
const { compact } = require('./wallet-request');

const ITEM_TYPES = [BasketItem.TYPE_PHYSICAL, BasketItem.TYPE_VIRTUAL];
const UNITS = Object.values(WalletBasketUnit);
const ALLOWED = new Set([...WALLET_BASKET_ITEM_FIELDS.required, ...WALLET_BASKET_ITEM_FIELDS.optional]);

/**
 * Checks `basketItems` and `orderDescription` of a wallet payment body the way
 * the gateway does before anything moves, and returns the body with the items
 * as plain objects. An item is a plain object or a card `BasketItem`.
 *
 * Checked here: the QR type rule, a non-empty list of at most 200 items, known
 * fields only, the required fields, minor-unit amounts, `itemType`, `unit`,
 * `quantity` and `vatRate` formats, the `orderDescription` length, and that the
 * prices add up to `amount`. The gateway also checks `unitPrice` × `quantity` −
 * `discountAmount` = `price`, barcode check digits, https links and the 128 KB
 * size (400 `WALLET_BASKET_INVALID` / `WALLET_BASKET_TOO_LARGE`).
 */
function checkWalletBasket(routeName, body) {
  const items = body.basketItems;
  const hasDescription = body.orderDescription !== undefined;
  if (routeName === 'createQr') {
    const takesBasket = body.qrType === WalletQrType.MERCHANT_DYNAMIC;
    if (!takesBasket && (items !== undefined || hasDescription)) {
      throw new ConfigurationError(`createQr takes basketItems and orderDescription only with qrType ${WalletQrType.MERCHANT_DYNAMIC}.`);
    }
    if (takesBasket && items === undefined) {
      throw new ConfigurationError(`createQr requires basketItems with qrType ${WalletQrType.MERCHANT_DYNAMIC}.`);
    }
  }
  if (items === undefined) {
    if (hasDescription) throw new ConfigurationError(`${routeName}.orderDescription is sent with basketItems only.`);
    return body;
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new ConfigurationError(`${routeName}.basketItems must be a non-empty array.`);
  }
  if (items.length > WALLET_BASKET_MAX_ITEMS) {
    throw new ConfigurationError(`${routeName}.basketItems takes at most ${WALLET_BASKET_MAX_ITEMS} items.`);
  }
  const checked = items.map((item, index) => checkItem(`${routeName}.basketItems[${index}]`, item));
  if (hasDescription) {
    const text = body.orderDescription;
    if (typeof text !== 'string' || text.trim() === '' || text.trim() !== text || [...text].length > WALLET_ORDER_DESCRIPTION_MAX) {
      throw new ConfigurationError(`${routeName}.orderDescription must be 1-${WALLET_ORDER_DESCRIPTION_MAX} characters without leading or trailing spaces.`);
    }
  }
  if (typeof body.amount === 'string') {
    const total = checked.reduce((sum, item) => sum + BigInt(item.price), 0n);
    if (total !== BigInt(body.amount)) {
      throw new ConfigurationError(`${routeName}: the basket item prices add up to ${total}, not to amount ${body.amount}; they must be equal.`);
    }
  }
  return { ...body, basketItems: checked };
}

function checkItem(label, item) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) {
    throw new ConfigurationError(`${label} must be an object.`);
  }
  const plain = compact(typeof item.toJSON === 'function' ? item.toJSON() : item);
  const unknown = Object.keys(plain).filter((key) => !ALLOWED.has(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`${label} does not accept ${unknown.join(', ')} (the gateway rejects unknown fields).`);
  }
  const missing = WALLET_BASKET_ITEM_FIELDS.required.filter((key) => plain[key] === undefined || plain[key] === '');
  if (missing.length > 0) throw new ConfigurationError(`${label} requires ${missing.join(', ')}.`);
  for (const field of WALLET_BASKET_AMOUNT_FIELDS) {
    if (plain[field] !== undefined) minor(plain[field], `${label}.${field}`, { positive: false });
  }
  if (!ITEM_TYPES.includes(plain.itemType)) {
    throw new ConfigurationError(`${label}.itemType must be one of ${ITEM_TYPES.join(', ')}.`);
  }
  if (plain.unit !== undefined && !UNITS.includes(plain.unit)) {
    throw new ConfigurationError(`${label}.unit must be one of ${UNITS.join(', ')}.`);
  }
  if (plain.quantity !== undefined && !isQuantity(plain.quantity)) {
    throw new ConfigurationError(`${label}.quantity must be a positive decimal string with at most 3 fraction digits (e.g. "2", "0.75").`);
  }
  if (plain.vatRate !== undefined && (typeof plain.vatRate !== 'string' || !WALLET_BASKET_VAT_RATE_PATTERN.test(plain.vatRate) || Number(plain.vatRate) > 100)) {
    throw new ConfigurationError(`${label}.vatRate must be a percentage string between 0 and 100 (e.g. "20", "8.5").`);
  }
  return plain;
}

function isQuantity(value) {
  return typeof value === 'string' && WALLET_BASKET_QUANTITY_PATTERN.test(value) && /[1-9]/.test(value);
}

module.exports = { checkWalletBasket };
