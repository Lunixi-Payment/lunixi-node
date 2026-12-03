'use strict';

/**
 * UK APP reimbursement claim — wire values of `POST /api/v1/fraud/uk-claims`.
 *
 * The gateway validates the body with `forbidNonWhitelisted`: an unknown key is
 * a 400. These lists let the SDK fail locally with the offending key name.
 * Source: api-gateway `dtos/fraud-uk-claims.dto.ts` (`OpenUkClaimDto`,
 * `UkClaimPaymentDto`).
 */

const UK_CLAIM_FIELDS = Object.freeze([
  'role',
  'reportedAt',
  'externalClaimRef',
  'linkedClaimIds',
  'subMerchantRef',
  'victimRef',
  'payerType',
  'payerStaffCount',
  'payerTurnoverOrBalanceEurMinor',
  'payerAnnualIncomeGbpMinor',
  'reportedBy',
  'scamType',
  'currency',
  'counterpartyPspCode',
  'payments',
]);

const UK_CLAIM_PAYMENT_FIELDS = Object.freeze([
  'paymentRef',
  'fraudDecisionLogId',
  'traceId',
  'scheme',
  'executedAt',
  'amountMinor',
  'receivingPspCode',
  'payeeIban',
  'payeeSortCode',
  'payeeAccountNumber',
  'warningRecord',
  'delayRecord',
]);

const UK_CLAIM_ROLES = Object.freeze(['sending', 'receiving']);

const UK_CLAIM_PAYER_TYPES = Object.freeze(['individual', 'micro_enterprise', 'charity', 'business_other']);

const UK_CLAIM_REPORTED_BY = Object.freeze(['victim', 'agent']);

const UK_CLAIM_SCAM_TYPES = Object.freeze([
  'impersonation_bank_police',
  'impersonation_other',
  'investment',
  'romance',
  'purchase',
  'advance_fee',
  'invoice_mandate',
  'ceo_fraud',
  'other',
]);

const UK_CLAIM_SCHEMES = Object.freeze([
  'faster_payments',
  'chaps',
  'bacs',
  'sepa',
  'swift',
  'on_us',
  'card',
  'other',
]);

/** Deadline kinds carried by the `fraud.uk_claim.deadline` webhook event. */
const UK_CLAIM_DEADLINE_KINDS = Object.freeze(['receiving_notify', 'reimburse', 'hard_close']);

module.exports = {
  UK_CLAIM_FIELDS,
  UK_CLAIM_PAYMENT_FIELDS,
  UK_CLAIM_ROLES,
  UK_CLAIM_PAYER_TYPES,
  UK_CLAIM_REPORTED_BY,
  UK_CLAIM_SCAM_TYPES,
  UK_CLAIM_SCHEMES,
  UK_CLAIM_DEADLINE_KINDS,
};
