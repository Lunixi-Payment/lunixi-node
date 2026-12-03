'use strict';

const { ConfigurationError } = require('./errors');
const MAX_FIAT_MINOR = 9223372036854775807n;
const EXPONENTS = Object.freeze({ JPY: 0, KWD: 3, TRY: 2, USD: 2, EUR: 2, GBP: 2, RUB: 2, AED: 2, SAR: 2, QAR: 2, CHF: 2, CAD: 2, AUD: 2, CNY: 2, AZN: 2 });

/** Validate canonical fiat minor-unit text without coercion or floating-point arithmetic. */
function minor(value, field = 'amount', { positive = true, signed = false } = {}) {
  const pattern = signed ? /^(0|-?[1-9][0-9]*)$/ : positive ? /^[1-9][0-9]*$/ : /^(0|[1-9][0-9]*)$/;
  if (typeof value !== 'string' || value !== value.trim() || !pattern.test(value)) throw new ConfigurationError(`${field} must be a canonical string in minor units.`);
  const exact = BigInt(value);
  if (exact > MAX_FIAT_MINOR || exact < -MAX_FIAT_MINOR - 1n) throw new ConfigurationError(`${field} exceeds the signed 64-bit fiat range.`);
  return value;
}

/** Convert decimal text using the validated currency exponent; excess precision fails closed. */
function decimalToMinor(value, currency) {
  const exponent = EXPONENTS[currency];
  if (exponent === undefined) throw new ConfigurationError('Unsupported gateway currency.');
  if (typeof value !== 'string' || value !== value.trim() || !/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) throw new ConfigurationError('Exact nonnegative decimal text is required.');
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > exponent && /[1-9]/.test(fraction.slice(exponent))) throw new ConfigurationError('Amount exceeds currency precision.');
  const text = (whole + fraction.slice(0, exponent).padEnd(exponent, '0')).replace(/^0+(?=[0-9])/, '');
  return minor(text, 'amount', { positive: false });
}

// Public gateway monetary fields. Arbitrary merchant metadata and provider input values are not DTOs.
const MONEY_FIELDS = new Set(['availableMinor', 'blockedMinor', 'availableWithoutOverdraftMinor', 'overdraftAvailableMinor', 'balanceAfterMinor', 'sourceBalanceAfterMinor', 'targetBalanceAfterMinor', 'amount', 'amountMinor', 'authorizedAmount', 'availableBalance', 'balanceMinor', 'buyerTotalCharge', 'cancelledPremiumAmount', 'capturedAmount', 'capturedAmountMinor', 'chargeAmount', 'collectedAmountMinor', 'collectedPremiumAmount', 'compensatedAmount', 'disputedAmount', 'feeTotal', 'fixedFee', 'inForcePremiumAmount', 'insuranceValueAmount', 'legAmount', 'legsAmount', 'lineTotalMinor', 'maxAmount', 'maxAmountMinor', 'minAmount', 'minAmountMinor', 'nonRefundableAmount', 'paidAmount', 'paidPrice', 'pendingBalance', 'premiumAmount', 'price', 'refundAmount', 'refundOpenPremiumAmount', 'refundableAmount', 'refundedAmount', 'refundedAmountMinor', 'refundedPremiumAmount', 'requestedAmount', 'reservedBalance', 'sourceAmountMinor', 'targetAmountMinor', 'taxAmountMinor', 'taxTotal', 'totalAmount', 'unitPriceMinor']);
const MONEY_CONTAINERS = new Set(['data', 'details', 'items', 'rows', 'results', 'payments', 'operations', 'balances', 'wallets', 'legs', 'aggregate', 'refund', 'refunds', 'totals', 'charge', 'fees', 'fee', 'balance', 'splits', 'sellers', 'basketItems', 'promissoryNote', 'schedule', 'notes', 'lines', 'offers', 'policies', 'reconciliation', 'quotes', 'payment', 'transactions', 'accounts', 'settlements', 'payouts', 'limits', 'options', 'quote', 'cardRewardSelection', 'cardRewardAllocation', 'actual']);
function validateMoneyFields(value, { response = false } = {}) {
  if (Array.isArray(value)) { value.forEach(entry => validateMoneyFields(entry, { response })); return; }
  if (!value || typeof value !== 'object') return;
  if (typeof value.toJSON === 'function') value = value.toJSON();
  for (const [key, entry] of Object.entries(value)) {
    if (['metadata', 'fields', 'inputFields', 'insuranceData'].includes(key) || entry === null || entry === undefined) continue;
    if (MONEY_FIELDS.has(key)) {
      minor(entry, key, { positive: !response && ['amount', 'price', 'totalAmount'].includes(key), signed: /balance|difference/i.test(key) });
    } else if (key === 'suggestedAmountsMinor') {
      if (!Array.isArray(entry)) throw new ConfigurationError('suggestedAmountsMinor must be an array.');
      entry.forEach(amount => minor(amount, key));
    } else if (MONEY_CONTAINERS.has(key)) validateMoneyFields(entry, { response });
  }
}
module.exports = { minor, decimalToMinor, validateMoneyFields };

/** Only the declared fiat API families use this signed-64 domain (the wallet portal routes included). */
function isFiatRoute(path) { return /^\/api\/(?:v1\/(payments|wallet|insurance|bank-connect|fraud)|portal\/v1\/wallet)(?:[/?]|$)/.test(path); }
module.exports.isFiatRoute = isFiatRoute;

/** Optional capture/refund amount is omitted, never JSON null. Other nullable DTO fields are unaffected. */
function validateOperationAmount(path, body) {
  if (/^\/api\/v1\/payments\/(?:split\/)?[^/]+\/(?:capture|refund)(?:[?]|$)/.test(path)
      && body && Object.prototype.hasOwnProperty.call(body, 'amount') && body.amount !== undefined) minor(body.amount);
}
module.exports.validateOperationAmount = validateOperationAmount;

/** Gateway currencies (ISO 4217, uppercase). */
function requireSupportedCurrency(value, field = 'currency') {
  const currency = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (EXPONENTS[currency] === undefined) throw new ConfigurationError(`${field} must be a supported currency (${Object.keys(EXPONENTS).join(', ')}).`);
  return currency;
}
module.exports.requireSupportedCurrency = requireSupportedCurrency;

// Money members of the subscription and marketplace contracts (the members the PHP SDK checks on these routes).
const WIRE_MONEY_FIELDS = new Set([
  'amount', 'amountMinor', 'price', 'priceAmount', 'paidAmount', 'totalAmount', 'subtotalAmount', 'taxAmount', 'amountPaid',
  'legAmount', 'chargeAmount', 'capturedAmount', 'refundedAmount', 'authorizedAmount', 'compensatedAmount',
  'requestedAmount', 'refundableAmount', 'nonRefundableAmount', 'disputedAmount', 'legsAmount',
  'minAmount', 'maxAmount', 'minAmountMinor', 'maxAmountMinor', 'unitPriceMinor', 'collectedAmountMinor',
  'premiumAmount', 'collectedPremiumAmount', 'inForcePremiumAmount', 'cancelledPremiumAmount',
  'refundedPremiumAmount', 'refundOpenPremiumAmount', 'insuranceValueAmount', 'priceSnapshotAmount',
  'sourceAmountMinor', 'targetAmountMinor', 'taxAmountMinor', 'balanceMinor', 'balanceAfterMinor',
  'availableMinor', 'blockedMinor', 'availableWithoutOverdraftMinor', 'overdraftAvailableMinor',
  'sourceBalanceAfterMinor', 'targetBalanceAfterMinor', 'balance', 'availableBalance', 'blockedBalance',
  'feeAmount', 'feeAmountMinor', 'fixedAmountMinor', 'minTransactionMinor', 'commissionAmountMinor', 'payoutAmountMinor',
  'settlementAmountMinor', 'netAmountMinor', 'grossAmountMinor', 'fixedAmount', 'fixedFee', 'fixedFeeMinor', 'mtdVolumeMinor',
  'orderAmountMinor', 'capturedAmountMinor', 'cumulativeCapturedMinor', 'remainingCapturableMinor',
  'refundAmountMinor', 'cumulativeRefundedMinor', 'remainingRefundableMinor', 'netAmount', 'grossAmount',
]);
// Closed schema containers; metadata, custom fields and provider bodies are opaque.
const WIRE_MONEY_CONTAINERS = new Set([
  'data', 'items', 'legs', 'steps', 'pendingSteps', 'schedule', 'promissoryNote', 'notes',
  'aggregate', 'refund', 'dispute', 'details', 'payment', 'basketItems', 'sellers', 'scenario',
  'counters', 'balances', 'totals', 'orders', 'policies', 'options', 'quote', 'order', 'transfer',
  'commission', 'commissionRule', 'fee', 'settlement', 'payout', 'context',
]);

/**
 * Subscription and marketplace bodies, filters and answers: every listed money
 * member is a canonical minor-unit string (signed only for balances). Checked
 * the same way in both directions, without coercion.
 */
function validateWireMoney(value) {
  if (Array.isArray(value)) { value.forEach(validateWireMoney); return; }
  if (!value || typeof value !== 'object') return;
  if (typeof value.toJSON === 'function') value = value.toJSON();
  for (const [key, entry] of Object.entries(value)) {
    if (entry === null || entry === undefined) continue;
    if (WIRE_MONEY_FIELDS.has(key)) {
      minor(entry, key, { positive: false, signed: /balance/i.test(key) || key === 'availableMinor' || key === 'availableWithoutOverdraftMinor' });
    } else if (key === 'suggestedAmountsMinor') {
      if (!Array.isArray(entry)) throw new ConfigurationError('suggestedAmountsMinor must be an array.');
      entry.forEach((amount) => minor(amount, key));
    } else if (WIRE_MONEY_CONTAINERS.has(key)) validateWireMoney(entry);
  }
}
module.exports.validateWireMoney = validateWireMoney;
