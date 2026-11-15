'use strict';

/**
 * Para Transferi (`BANK_TRANSFER`, havale / EFT / FAST): the buyer sends the
 * money from their own bank to the merchant's bank account. The money never
 * passes through Lunixi; the incoming transaction is read from the merchant's
 * connected bank account and matched to the payment by the payment code in the
 * description (or by the exact amount when there is no code).
 */

const { ConfigurationError } = require('../errors');

/** The "Other banks" option of the `bankCode` field: the buyer pays by EFT/FAST from a bank not listed. */
const BANK_TRANSFER_OTHER_BANKS_CODE = '9999';

/** Kind of a bank transfer exception. */
const PaymentBankTransferExceptionKind = Object.freeze({
  /** Arrived after the deadline (within 7 days). */
  LATE: 'LATE',
  /** The deadline passed with less than expected; the payment waits for your decision. */
  UNDERPAID: 'UNDERPAID',
  /** More than expected arrived; refund the excess. */
  OVERPAID: 'OVERPAID',
});

/** Status of a bank transfer exception. */
const PaymentBankTransferExceptionStatus = Object.freeze({
  PENDING_DECISION: 'PENDING_DECISION',
  ACCEPTED: 'ACCEPTED',
  REFUND_PENDING: 'REFUND_PENDING',
  REFUNDED: 'REFUNDED',
});

/**
 * Bank transfer webhook events (`payment.*` envelope, payload
 * `bankTransfer: { expectedMinor, receivedMinor, remainingMinor, excessMinor,
 * currency, late, transfers[] }`; events that open an exception also carry
 * `exceptionId`, `kind` and `amountMinor`). They do not change the payment's
 * status: the outcome is still `payment.captured` / `payment.failed`.
 */
const PaymentBankTransferEvents = Object.freeze({
  PARTIALLY_RECEIVED: 'payment.bank_transfer.partially_received',
  UNDERPAID: 'payment.bank_transfer.underpaid',
  OVERPAID: 'payment.bank_transfer.overpaid',
  LATE_ARRIVAL: 'payment.bank_transfer.late_arrival',
});

const EXCEPTION_ENVIRONMENTS = Object.freeze(['TEST', 'LIVE']);
const EXCEPTION_LIMIT_MAX = 200;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Query of `GET /payments/bank-transfer/exceptions`; empty filters are not sent. */
function bankTransferExceptionsQuery(filters = undefined) {
  if (filters === undefined || filters === null) return undefined;
  if (typeof filters !== 'object' || Array.isArray(filters)) {
    throw new ConfigurationError('Bank transfer exception filters must be an object ({ environment, status, limit }).');
  }
  const query = {};
  if (filters.environment !== undefined && filters.environment !== null) {
    if (!EXCEPTION_ENVIRONMENTS.includes(filters.environment)) {
      throw new ConfigurationError(`environment must be one of ${EXCEPTION_ENVIRONMENTS.join(', ')}; got ${JSON.stringify(filters.environment)}.`);
    }
    query.environment = filters.environment;
  }
  if (filters.status !== undefined && filters.status !== null) {
    if (!Object.values(PaymentBankTransferExceptionStatus).includes(filters.status)) {
      throw new ConfigurationError(`status must be one of ${Object.values(PaymentBankTransferExceptionStatus).join(', ')}; got ${JSON.stringify(filters.status)}.`);
    }
    query.status = filters.status;
  }
  if (filters.limit !== undefined && filters.limit !== null) {
    if (!Number.isInteger(filters.limit) || filters.limit < 1 || filters.limit > EXCEPTION_LIMIT_MAX) {
      throw new ConfigurationError(`limit must be an integer between 1 and ${EXCEPTION_LIMIT_MAX}; got ${JSON.stringify(filters.limit)}.`);
    }
    query.limit = String(filters.limit);
  }
  return Object.keys(query).length > 0 ? query : undefined;
}

function bankTransferExceptionPath(base, exceptionId, decision) {
  if (typeof exceptionId !== 'string' || !UUID_PATTERN.test(exceptionId)) {
    throw new ConfigurationError('exceptionId must be the UUID of a bank transfer exception (items[].id).');
  }
  return `${base}/bank-transfer/exceptions/${encodeURIComponent(exceptionId)}/${decision}`;
}

module.exports = {
  BANK_TRANSFER_OTHER_BANKS_CODE,
  BANK_TRANSFER_EXCEPTION_LIMIT_MAX: EXCEPTION_LIMIT_MAX,
  PaymentBankTransferExceptionKind,
  PaymentBankTransferExceptionStatus,
  PaymentBankTransferEvents,
  bankTransferExceptionsQuery,
  bankTransferExceptionPath,
};
