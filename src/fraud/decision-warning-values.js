'use strict';

/**
 * `warnings` of a fraud decision (`fraud.evaluate()` response).
 *
 * Each warning names a request field that was missing and the check family
 * that is weaker without it. Warnings are informational: they never change the
 * decision. New codes and families may be added; ignore unknown ones.
 * Source: fraud-service `decisions/fraud-decision-warnings.ts`.
 */

const FRAUD_DECISION_WARNING_CODES = Object.freeze(['field_missing']);

const FRAUD_DECISION_WARNING_AFFECTS = Object.freeze([
  'customer_history',
  'amount_rules',
  'outcome_labels',
  'device_signals',
  'network_signals',
  'card_signals',
  'payee_history',
]);

module.exports = {
  FRAUD_DECISION_WARNING_CODES,
  FRAUD_DECISION_WARNING_AFFECTS,
};
