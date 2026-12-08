'use strict';

const { ConfigurationError } = require('../errors');
const {
  UK_CLAIM_FIELDS,
  UK_CLAIM_PAYMENT_FIELDS,
  UK_CLAIM_ROLES,
  UK_CLAIM_PAYER_TYPES,
  UK_CLAIM_REPORTED_BY,
  UK_CLAIM_SCAM_TYPES,
  UK_CLAIM_SCHEMES,
} = require('./uk-claim-values');

/** `X-Actor-Id`: the analyst recording the claim (1–64 chars, no `:`). */
const ACTOR_ID_PATTERN = /^[A-Za-z0-9._@+-]{1,64}$/;
const POSITIVE_MINOR = /^[1-9][0-9]*$/;
const NONNEGATIVE_MINOR = /^(0|[1-9][0-9]*)$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rejectUnknown(object, allowed, where) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      throw new ConfigurationError(`Unknown ${where} field "${key}"; the gateway rejects it with 400.`);
    }
  }
}

function requireIso(value, field) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new ConfigurationError(`${field} must be an ISO 8601 date-time string.`);
  }
}

function requireOneOf(value, values, field) {
  if (value !== undefined && !values.includes(value)) {
    throw new ConfigurationError(`${field} must be one of: ${values.join(', ')}.`);
  }
}

function requireMinor(value, pattern, field) {
  if (value === undefined) return;
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new ConfigurationError(`${field} must be a minor-unit integer string (e.g. "250000"), not a number.`);
  }
}

/** Validates the `X-Actor-Id` value; returns it trimmed. */
function toActorId(actorId, who = 'the analyst recording the claim') {
  const value = typeof actorId === 'string' ? actorId.trim() : '';
  if (!ACTOR_ID_PATTERN.test(value)) {
    throw new ConfigurationError(
      `actorId (X-Actor-Id) is required: ${who}, 1-64 characters of letters, digits and . _ @ + -`,
    );
  }
  return value;
}

/**
 * Validates a claim body against the gateway contract and returns it unchanged.
 * Currency is GBP only; amounts are canonical minor-unit strings.
 */
function toUkClaimBody(claim) {
  if (!isPlainObject(claim)) throw new ConfigurationError('UK claim must be an object.');
  rejectUnknown(claim, UK_CLAIM_FIELDS, 'UK claim');
  requireOneOf(claim.role, UK_CLAIM_ROLES, 'role');
  if (claim.role === undefined) throw new ConfigurationError('role is required (sending | receiving).');
  requireIso(claim.reportedAt, 'reportedAt');
  requireOneOf(claim.payerType, UK_CLAIM_PAYER_TYPES, 'payerType');
  requireOneOf(claim.reportedBy, UK_CLAIM_REPORTED_BY, 'reportedBy');
  requireOneOf(claim.scamType, UK_CLAIM_SCAM_TYPES, 'scamType');
  if (claim.currency !== undefined && claim.currency !== 'GBP') {
    throw new ConfigurationError('UK reimbursement claims are GBP only.');
  }
  if (claim.payerStaffCount !== undefined
    && (!Number.isInteger(claim.payerStaffCount) || claim.payerStaffCount < 0)) {
    throw new ConfigurationError('payerStaffCount must be a non-negative integer.');
  }
  requireMinor(claim.payerTurnoverOrBalanceEurMinor, NONNEGATIVE_MINOR, 'payerTurnoverOrBalanceEurMinor');
  requireMinor(claim.payerAnnualIncomeGbpMinor, NONNEGATIVE_MINOR, 'payerAnnualIncomeGbpMinor');
  if (claim.linkedClaimIds !== undefined
    && (!Array.isArray(claim.linkedClaimIds) || claim.linkedClaimIds.length > 20)) {
    throw new ConfigurationError('linkedClaimIds must be an array of at most 20 ids.');
  }
  if (!Array.isArray(claim.payments) || claim.payments.length < 1 || claim.payments.length > 200) {
    throw new ConfigurationError('payments must be an array of 1 to 200 payments.');
  }
  claim.payments.forEach((payment, index) => {
    const where = `payments[${index}]`;
    if (!isPlainObject(payment)) throw new ConfigurationError(`${where} must be an object.`);
    rejectUnknown(payment, UK_CLAIM_PAYMENT_FIELDS, where);
    requireIso(payment.executedAt, `${where}.executedAt`);
    if (payment.amountMinor === undefined) throw new ConfigurationError(`${where}.amountMinor is required.`);
    requireMinor(payment.amountMinor, POSITIVE_MINOR, `${where}.amountMinor`);
    requireOneOf(payment.scheme, UK_CLAIM_SCHEMES, `${where}.scheme`);
  });
  return claim;
}

module.exports = { toUkClaimBody, toActorId, ACTOR_ID_PATTERN };
