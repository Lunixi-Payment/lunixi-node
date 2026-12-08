'use strict';

/**
 * Named lists — wire values of `/api/v1/fraud/named-lists`.
 *
 * A named list is referenced in a rule value as `@list:<slug>` and resolved at
 * decision time, so a change reaches decisions without republishing the flow.
 * Source: api-gateway `dtos/fraud-named-list.dto.ts`, fraud-service
 * `lists/named/fraud-named-list.types.ts`.
 */

const NAMED_LIST_VALUE_KINDS = Object.freeze([
  'country',
  'currency',
  'mcc',
  'bin',
  'ip',
  'asn',
  'customer_id',
  'terminal_id',
  'text',
  'email',
  'phone',
  'tc_number',
  'card_fingerprint',
]);

/** Stored only as a keyed digest plus a mask; returned masked. */
const NAMED_LIST_PERSONAL_DATA_KINDS = Object.freeze(['email', 'phone', 'tc_number', 'card_fingerprint']);

/** Per-row result of `addItems`. */
const NAMED_LIST_ITEM_VERDICTS = Object.freeze(['new', 'duplicate_in_request', 'already_listed', 'invalid']);

/** `reason` of an `invalid` row. */
const NAMED_LIST_ITEM_REASONS = Object.freeze(['invalid_value', 'note_too_long', 'invalid_expires_at']);

const NAMED_LIST_SCOPES = Object.freeze(['platform', 'merchant']);
const NAMED_LIST_STATUSES = Object.freeze(['ACTIVE', 'ARCHIVED']);

const NAMED_LIST_CREATE_FIELDS = Object.freeze(['slug', 'label', 'valueKind', 'description']);
const NAMED_LIST_UPDATE_FIELDS = Object.freeze(['label', 'description']);
const NAMED_LIST_ITEM_FIELDS = Object.freeze(['value', 'note', 'expiresAt']);
const NAMED_LIST_REMOVE_FIELDS = Object.freeze(['values', 'itemIds']);

const NAMED_LIST_REFERENCE_PREFIX = '@list:';
const NAMED_LIST_SLUG_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

const NAMED_LIST_LIMITS = Object.freeze({
  listsPerMerchant: 200,
  itemsPerList: 100000,
  itemsPerCall: 5000,
  labelLength: 120,
  descriptionLength: 500,
  noteLength: 200,
  valueLength: 256,
  pageSizeMax: 500,
});

module.exports = {
  NAMED_LIST_VALUE_KINDS,
  NAMED_LIST_PERSONAL_DATA_KINDS,
  NAMED_LIST_ITEM_VERDICTS,
  NAMED_LIST_ITEM_REASONS,
  NAMED_LIST_SCOPES,
  NAMED_LIST_STATUSES,
  NAMED_LIST_CREATE_FIELDS,
  NAMED_LIST_UPDATE_FIELDS,
  NAMED_LIST_ITEM_FIELDS,
  NAMED_LIST_REMOVE_FIELDS,
  NAMED_LIST_REFERENCE_PREFIX,
  NAMED_LIST_SLUG_PATTERN,
  NAMED_LIST_LIMITS,
};
