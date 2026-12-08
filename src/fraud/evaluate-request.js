'use strict';

const { ConfigurationError } = require('../errors');
const {
  TRANSACTION_REF_MAX_LENGTH,
  SUBJECT_ID_MAX_LENGTH,
  SUB_MERCHANT_REF_PATTERN,
} = require('./taxonomy');
const {
  POINT_OF_SALE_FIELDS,
  POINT_OF_SALE_LOCATION_FIELDS,
  POINT_OF_SALE_ORIGINAL_FIELDS,
} = require('./card-present-values');

/**
 * Fields the customer decision endpoint accepts.
 *
 * The gateway runs `forbidNonWhitelisted`, so an unknown key is a 400 from the
 * server. This list lets the SDK fail locally with the offending key name
 * instead, which is the difference between a readable error and a round trip.
 *
 * Deliberately absent:
 *   • `tenantId` — stamped from the access token; a body value is ignored, so
 *     accepting it here would imply the caller can choose their tenant.
 *   • engine-internal fields — they are not part of the customer surface.
 */
const ALLOWED_FIELDS = Object.freeze([
  'integrationMode',
  'productContext',
  'transactionRef',
  'channel',
  'surface',
  'stage',
  'operationKind',
  'authModeRequested',
  'authModeApplied',
  'subMerchantRef',
  'subjectType',
  'subjectId',
  'paymentRail',
  'transferDirection',
  'merchantGroupIds',
  'paymentId',
  'payment',
  'bankTransfer',
  'cryptoTransfer',
  'walletOperation',
  'billPayment',
  'loanApplication',
  'payout',
  'pointOfSale',
  'customer',
  'device',
  'session',
  'merchant',
  'mobileApp',
  'telemetry',
  'metadata',
  'identitySnapshot',
  'identityAssertion',
]);

const ALLOWED = new Set(ALLOWED_FIELDS);

function assertBoundedString(value, field, maxLength) {
  if (value === undefined || value === null) return;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ConfigurationError(`Fraud request field '${field}' must be a non-empty string.`);
  }
  if (value.length > maxLength) {
    throw new ConfigurationError(
      `Fraud request field '${field}' must be at most ${maxLength} characters (got ${value.length}).`,
    );
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new ConfigurationError(`Fraud request field '${field}' must not contain control characters.`);
  }
}

function assertKeys(value, path, allowed) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigurationError(`Fraud request field '${path}' must be an object.`);
  }
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(
      `Unknown key(s) in '${path}': ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}. `
      + 'Never send a card number, track data, PIN or CVV; identify the card with payment.cardFingerprint.',
    );
  }
}

/**
 * Card-present details. Only the key set is checked here: a value outside a
 * dictionary is dropped by the service without stopping the decision, so the
 * SDK does not turn a terminal's unexpected value into a failed payment.
 * Unknown keys are a programming error and fail locally, which also keeps raw
 * card data out of the request.
 */
function assertPointOfSale(pointOfSale) {
  if (pointOfSale === undefined || pointOfSale === null) return;
  assertKeys(pointOfSale, 'pointOfSale', POINT_OF_SALE_FIELDS);
  for (const [key, allowed] of [['terminalLocation', POINT_OF_SALE_LOCATION_FIELDS], ['original', POINT_OF_SALE_ORIGINAL_FIELDS]]) {
    const nested = pointOfSale[key];
    if (nested !== undefined && nested !== null) assertKeys(nested, `pointOfSale.${key}`, allowed);
  }
}

/**
 * Validates and normalizes an evaluate request.
 *
 * @param {object} request
 * @returns {object} a plain body ready to send
 */
function toEvaluateBody(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new ConfigurationError('Fraud evaluate request must be an object.');
  }

  const unknown = Object.keys(request).filter((key) => !ALLOWED.has(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(
      `Unknown fraud request field(s): ${unknown.join(', ')}. `
      + `The gateway rejects unknown fields with 400. Allowed: ${ALLOWED_FIELDS.join(', ')}.`,
    );
  }

  assertBoundedString(request.transactionRef, 'transactionRef', TRANSACTION_REF_MAX_LENGTH);
  assertBoundedString(request.subjectId, 'subjectId', SUBJECT_ID_MAX_LENGTH);
  assertPointOfSale(request.pointOfSale);

  if (request.subMerchantRef !== undefined && request.subMerchantRef !== null) {
    if (typeof request.subMerchantRef !== 'string' || !SUB_MERCHANT_REF_PATTERN.test(request.subMerchantRef)) {
      throw new ConfigurationError(
        "Fraud request field 'subMerchantRef' must match letters, digits and . _ : @ - (1-180 characters).",
      );
    }
  }

  const body = {};
  for (const key of ALLOWED_FIELDS) {
    const value = request[key];
    if (value !== undefined && value !== null) body[key] = value;
  }
  return body;
}

module.exports = { toEvaluateBody, ALLOWED_FIELDS };
