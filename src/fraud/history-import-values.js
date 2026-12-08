'use strict';

/**
 * History import — wire values of `/api/v1/fraud/history-imports`.
 *
 * A job imports up to 13 months of past events, outcome labels, block /
 * trusted list entries and declared customer profiles, in batches. Imported
 * rows are not billed and raise no alerts; counters are built once the job is
 * sealed. Source: api-gateway `dtos/fraud-history-import.dto.ts`, fraud-service
 * `events/history-import/fraud-history-import.types.ts`.
 */

const HISTORY_IMPORT_KINDS = Object.freeze(['events', 'labels', 'list_entries', 'customer_profiles']);

const HISTORY_IMPORT_STATUSES = Object.freeze([
  'OPEN',
  'SEALED',
  'REBUILDING',
  'DONE',
  'FAILED',
  'CANCELLED',
  'ROLLED_BACK',
]);

/** `label` of an outcome label row. */
const HISTORY_IMPORT_LABEL_OUTCOMES = Object.freeze(['fraud', 'legit', 'loss_non_fraud']);

/** `listType` of a list entry row. */
const HISTORY_IMPORT_LIST_TYPES = Object.freeze(['block', 'trusted']);

const HISTORY_IMPORT_CREATE_FIELDS = Object.freeze(['rangeFrom', 'cutoverAt', 'kinds', 'label']);
const HISTORY_IMPORT_LABEL_FIELDS = Object.freeze(['eventId', 'paymentId', 'label', 'labeledAt', 'reasonCode']);
const HISTORY_IMPORT_LIST_ENTRY_FIELDS = Object.freeze(['ref', 'listType', 'dataType', 'value', 'description', 'expiresAt']);
const HISTORY_IMPORT_CUSTOMER_PROFILE_FIELDS = Object.freeze([
  'ref',
  'customerId',
  'declaredMonthlyIncome',
  'expectedMonthlyVolume',
  'declaredAt',
]);

/** ISO-8601 with an explicit offset (`Z` or `±hh:mm`); a timestamp without one is rejected. */
const HISTORY_IMPORT_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

const HISTORY_IMPORT_LIMITS = Object.freeze({
  eventsPerBatch: 500,
  labelsPerBatch: 1000,
  listEntriesPerBatch: 1000,
  customerProfilesPerBatch: 1000,
  maxDepthMonths: 13,
  labelLength: 120,
  batchSeqMax: 2147483647,
  listPageSizeMax: 100,
  rejectionsPageSizeMax: 500,
});

module.exports = {
  HISTORY_IMPORT_KINDS,
  HISTORY_IMPORT_STATUSES,
  HISTORY_IMPORT_LABEL_OUTCOMES,
  HISTORY_IMPORT_LIST_TYPES,
  HISTORY_IMPORT_CREATE_FIELDS,
  HISTORY_IMPORT_LABEL_FIELDS,
  HISTORY_IMPORT_LIST_ENTRY_FIELDS,
  HISTORY_IMPORT_CUSTOMER_PROFILE_FIELDS,
  HISTORY_IMPORT_TIMESTAMP_PATTERN,
  HISTORY_IMPORT_LIMITS,
};
