'use strict';

const { minor } = require('../money');
const { ConfigurationError } = require('../errors');

/**
 * Refund to wallet — `POST /api/v1/payments/{id}/refund-to-wallet` and the
 * read-only `POST /api/v1/payments/{id}/refund-to-wallet/eligibility`
 * (permission `payment:refund-to-wallet`, signed).
 *
 * Source of truth: nest-payment-gateway
 *   apps/api-gateway/src/payments/controllers/refund-to-wallet.controller.ts
 *   apps/api-gateway/src/payments/dtos/refund-to-wallet.dto.ts
 *   libs/proto/payment/payment-mgmt.proto (RefundToWalletEligibilityResponse)
 */

const freeze = (value) => Object.freeze(value);

/** Body members of `payments.refundToWallet()` (gateway `RefundToWalletDto`). */
const REFUND_TO_WALLET_FIELDS = freeze(['amount', 'reason', 'programId', 'customerId']);

/** Body members of `payments.refundToWalletEligibility()` (gateway `RefundToWalletEligibilityDto`). */
const REFUND_TO_WALLET_ELIGIBILITY_FIELDS = freeze(['customerId', 'programId']);

/** `matchStrength` of an eligibility answer. */
const RefundToWalletMatchStrength = freeze({
  /** Found by your `customerId` inside the wallet program. */
  STRONG: 'STRONG',
  /** Found only by the phone recorded on the order. */
  WEAK: 'WEAK',
  NONE: 'NONE',
});

/** `matchedBy` of an eligibility answer. */
const RefundToWalletMatchedBy = freeze({ CUSTOMER_ID: 'CUSTOMER_ID', PHONE: 'PHONE', NONE: 'NONE' });

/** `reason` of an eligibility answer. */
const RefundToWalletEligibilityReason = freeze({
  MATCHED: 'MATCHED',
  /** No `customerId` and no phone on the order. */
  NO_CANDIDATE: 'NO_CANDIDATE',
  NOT_FOUND: 'NOT_FOUND',
  /** The wallet could not be asked; the refund would go to the card. */
  LOOKUP_UNAVAILABLE: 'LOOKUP_UNAVAILABLE',
  /** Marketplace / split payments are refunded to the card. */
  MARKETPLACE_EXCLUDED: 'MARKETPLACE_EXCLUDED',
  /** Only a LIVE payment can be refunded to a wallet. */
  WALLET_REQUIRES_LIVE_PAYMENT: 'WALLET_REQUIRES_LIVE_PAYMENT',
});

/**
 * A payment that was paid with the wallet is refunded with `refund()` (back to
 * the wallet) and only in full; a partial refund is answered with this code.
 */
const WALLET_PARTIAL_REFUND_UNSUPPORTED = 'payment.refund.wallet_partial_unsupported';

/**
 * The checked body: only `allowed` members, `amount` a positive canonical
 * minor-unit string, every other member a non-empty string. Nothing is sent
 * when a member is refused.
 */
function refundToWalletBody(request, allowed, operation) {
  if (request === undefined || request === null) return {};
  if (typeof request !== 'object' || Array.isArray(request)) {
    throw new ConfigurationError(`${operation} request must be an object.`);
  }
  const unknown = Object.keys(request).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`${operation} does not accept ${unknown.join(', ')} (only ${allowed.join(', ')}; the gateway rejects unknown fields).`);
  }
  const body = {};
  for (const field of allowed) {
    const value = request[field];
    if (value === undefined) continue;
    if (field === 'amount') {
      body.amount = minor(value, `${operation}.amount`);
      continue;
    }
    if (typeof value !== 'string' || value.trim() === '') {
      throw new ConfigurationError(`${operation}.${field} must be a non-empty string.`);
    }
    body[field] = value;
  }
  return body;
}

function requireIntentId(operation, intentId) {
  if (typeof intentId !== 'string' || intentId.trim() === '') {
    throw new ConfigurationError(`${operation} requires a payment intent id.`);
  }
  return intentId;
}

module.exports = {
  REFUND_TO_WALLET_FIELDS,
  REFUND_TO_WALLET_ELIGIBILITY_FIELDS,
  RefundToWalletMatchStrength,
  RefundToWalletMatchedBy,
  RefundToWalletEligibilityReason,
  WALLET_PARTIAL_REFUND_UNSUPPORTED,
  refundToWalletBody,
  requireIntentId,
};
