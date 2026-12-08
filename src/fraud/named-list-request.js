'use strict';

const { ConfigurationError } = require('../errors');
const {
  NAMED_LIST_VALUE_KINDS,
  NAMED_LIST_CREATE_FIELDS,
  NAMED_LIST_UPDATE_FIELDS,
  NAMED_LIST_ITEM_FIELDS,
  NAMED_LIST_REMOVE_FIELDS,
  NAMED_LIST_SLUG_PATTERN,
  NAMED_LIST_LIMITS,
} = require('./named-list-values');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function optionalText(value, max, field) {
  if (value === undefined) return;
  if (typeof value !== 'string' || value.length > max) {
    throw new ConfigurationError(`${field} must be a string of at most ${max} characters.`);
  }
}

/** Validates a list id (UUID) and returns it URL-encoded for the path. */
function toListId(listId) {
  if (typeof listId !== 'string' || !UUID_PATTERN.test(listId)) {
    throw new ConfigurationError('listId must be the list\'s UUID.');
  }
  return encodeURIComponent(listId);
}

/** `POST /named-lists` body. The slug and value kind cannot be changed later. */
function toCreateBody(list) {
  if (!isPlainObject(list)) throw new ConfigurationError('Named list must be an object.');
  rejectUnknown(list, NAMED_LIST_CREATE_FIELDS, 'named list');
  if (typeof list.slug !== 'string' || !NAMED_LIST_SLUG_PATTERN.test(list.slug)) {
    throw new ConfigurationError(
      'slug must start with a lowercase letter and hold 2-64 lowercase letters, digits or underscores.',
    );
  }
  if (typeof list.label !== 'string' || list.label.trim() === '') {
    throw new ConfigurationError('label is required.');
  }
  optionalText(list.label, NAMED_LIST_LIMITS.labelLength, 'label');
  if (!NAMED_LIST_VALUE_KINDS.includes(list.valueKind)) {
    throw new ConfigurationError(`valueKind must be one of: ${NAMED_LIST_VALUE_KINDS.join(', ')}.`);
  }
  optionalText(list.description, NAMED_LIST_LIMITS.descriptionLength, 'description');
  return list;
}

/** `PATCH /named-lists/:id` body: label and/or description. */
function toUpdateBody(changes) {
  if (!isPlainObject(changes)) throw new ConfigurationError('Named list changes must be an object.');
  rejectUnknown(changes, NAMED_LIST_UPDATE_FIELDS, 'named list update');
  if (changes.label === undefined && changes.description === undefined) {
    throw new ConfigurationError('Pass label and/or description to change.');
  }
  optionalText(changes.label, NAMED_LIST_LIMITS.labelLength, 'label');
  optionalText(changes.description, NAMED_LIST_LIMITS.descriptionLength, 'description');
  return changes;
}

function requireCallSize(count, what) {
  if (count < 1 || count > NAMED_LIST_LIMITS.itemsPerCall) {
    throw new ConfigurationError(`${what} must hold 1 to ${NAMED_LIST_LIMITS.itemsPerCall} entries per call.`);
  }
}

/**
 * `POST /named-lists/:id/items` body. The value format of each kind is checked
 * by the gateway and reported per row (`verdict: "invalid"`), not here.
 */
function toAddItemsBody(items, dryRun) {
  if (!Array.isArray(items)) throw new ConfigurationError('items must be an array.');
  requireCallSize(items.length, 'items');
  items.forEach((item, index) => {
    const where = `items[${index}]`;
    if (!isPlainObject(item)) throw new ConfigurationError(`${where} must be an object.`);
    rejectUnknown(item, NAMED_LIST_ITEM_FIELDS, where);
    if (typeof item.value !== 'string' || item.value === '' || item.value.length > NAMED_LIST_LIMITS.valueLength) {
      throw new ConfigurationError(`${where}.value must be a non-empty string of at most ${NAMED_LIST_LIMITS.valueLength} characters.`);
    }
    optionalText(item.note, NAMED_LIST_LIMITS.noteLength, `${where}.note`);
    if (item.expiresAt !== undefined
      && (typeof item.expiresAt !== 'string' || Number.isNaN(Date.parse(item.expiresAt)))) {
      throw new ConfigurationError(`${where}.expiresAt must be an ISO 8601 date-time string.`);
    }
  });
  if (dryRun !== undefined && typeof dryRun !== 'boolean') {
    throw new ConfigurationError('dryRun must be a boolean.');
  }
  return dryRun === undefined ? { items } : { items, dryRun };
}

/** `POST /named-lists/:id/items/remove` body: `values` and/or `itemIds`. */
function toRemoveItemsBody(selection) {
  if (!isPlainObject(selection)) throw new ConfigurationError('Pass { values } and/or { itemIds }.');
  rejectUnknown(selection, NAMED_LIST_REMOVE_FIELDS, 'remove');
  const body = {};
  let count = 0;
  for (const key of NAMED_LIST_REMOVE_FIELDS) {
    const entries = selection[key];
    if (entries === undefined) continue;
    if (!Array.isArray(entries) || entries.some((entry) => typeof entry !== 'string' || entry === '')) {
      throw new ConfigurationError(`${key} must be an array of non-empty strings.`);
    }
    if (key === 'itemIds' && entries.some((entry) => !UUID_PATTERN.test(entry))) {
      throw new ConfigurationError('itemIds must hold item UUIDs.');
    }
    body[key] = entries;
    count += entries.length;
  }
  requireCallSize(count, 'values and itemIds together');
  return body;
}

/** `GET /named-lists/:id/items` query. */
function toItemsQuery(filters) {
  if (!isPlainObject(filters)) throw new ConfigurationError('Item filters must be an object.');
  rejectUnknown(filters, ['limit', 'offset', 'search'], 'item filter');
  const query = {};
  if (filters.limit !== undefined) {
    if (!Number.isInteger(filters.limit) || filters.limit < 1 || filters.limit > NAMED_LIST_LIMITS.pageSizeMax) {
      throw new ConfigurationError(`limit must be an integer from 1 to ${NAMED_LIST_LIMITS.pageSizeMax}.`);
    }
    query.limit = filters.limit;
  }
  if (filters.offset !== undefined) {
    if (!Number.isInteger(filters.offset) || filters.offset < 0) {
      throw new ConfigurationError('offset must be a non-negative integer.');
    }
    query.offset = filters.offset;
  }
  if (filters.search !== undefined && filters.search !== '') {
    optionalText(filters.search, NAMED_LIST_LIMITS.valueLength, 'search');
    query.search = filters.search;
  }
  return query;
}

module.exports = {
  toListId,
  toCreateBody,
  toUpdateBody,
  toAddItemsBody,
  toRemoveItemsBody,
  toItemsQuery,
};
