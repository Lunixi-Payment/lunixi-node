'use strict';

const { ConfigurationError } = require('../errors');
const {
  HISTORY_IMPORT_KINDS,
  HISTORY_IMPORT_STATUSES,
  HISTORY_IMPORT_CREATE_FIELDS,
  HISTORY_IMPORT_LABEL_FIELDS,
  HISTORY_IMPORT_LIST_ENTRY_FIELDS,
  HISTORY_IMPORT_CUSTOMER_PROFILE_FIELDS,
  HISTORY_IMPORT_TIMESTAMP_PATTERN,
  HISTORY_IMPORT_LIMITS,
} = require('./history-import-values');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NONNEGATIVE_MINOR = /^(0|[1-9][0-9]*)$/;
const REJECTIONS_CURSOR = /^\d{1,19}$/;

/**
 * Per kind: batch endpoint path segment, body key, batch size and the row
 * fields checked before sending (events follow the live event contract and
 * are only checked to be objects).
 */
const BATCH_KINDS = Object.freeze({
  events: { path: 'events', key: 'events', max: HISTORY_IMPORT_LIMITS.eventsPerBatch, fields: null },
  labels: { path: 'labels', key: 'labels', max: HISTORY_IMPORT_LIMITS.labelsPerBatch, fields: HISTORY_IMPORT_LABEL_FIELDS },
  list_entries: { path: 'list-entries', key: 'entries', max: HISTORY_IMPORT_LIMITS.listEntriesPerBatch, fields: HISTORY_IMPORT_LIST_ENTRY_FIELDS },
  customer_profiles: {
    path: 'customer-profiles',
    key: 'profiles',
    max: HISTORY_IMPORT_LIMITS.customerProfilesPerBatch,
    fields: HISTORY_IMPORT_CUSTOMER_PROFILE_FIELDS,
  },
});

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

function requireTimestamp(value, field) {
  if (typeof value !== 'string' || !HISTORY_IMPORT_TIMESTAMP_PATTERN.test(value)) {
    throw new ConfigurationError(`${field} must be an ISO-8601 timestamp with an explicit offset (Z or ±hh:mm).`);
  }
}

/** Validates a job id (UUID) and returns it URL-encoded for the path. */
function toJobId(jobId) {
  if (typeof jobId !== 'string' || !UUID_PATTERN.test(jobId)) {
    throw new ConfigurationError('jobId must be the history import job\'s UUID.');
  }
  return encodeURIComponent(jobId);
}

/** `POST /history-imports` body. */
function toCreateBody(job) {
  if (!isPlainObject(job)) throw new ConfigurationError('History import job must be an object.');
  rejectUnknown(job, HISTORY_IMPORT_CREATE_FIELDS, 'history import job');
  requireTimestamp(job.rangeFrom, 'rangeFrom');
  if (job.cutoverAt !== undefined) requireTimestamp(job.cutoverAt, 'cutoverAt');
  if (job.kinds !== undefined) {
    if (!Array.isArray(job.kinds) || job.kinds.length === 0 || job.kinds.length > HISTORY_IMPORT_KINDS.length
      || job.kinds.some((kind) => !HISTORY_IMPORT_KINDS.includes(kind))) {
      throw new ConfigurationError(`kinds must be a non-empty array of: ${HISTORY_IMPORT_KINDS.join(', ')}.`);
    }
  }
  if (job.label !== undefined && (typeof job.label !== 'string' || job.label.length > HISTORY_IMPORT_LIMITS.labelLength)) {
    throw new ConfigurationError(`label must be a string of at most ${HISTORY_IMPORT_LIMITS.labelLength} characters.`);
  }
  return job;
}

function toBatchSeq(batchSeq) {
  if (!Number.isInteger(batchSeq) || batchSeq < 1 || batchSeq > HISTORY_IMPORT_LIMITS.batchSeqMax) {
    throw new ConfigurationError(`batchSeq must be an integer from 1 to ${HISTORY_IMPORT_LIMITS.batchSeqMax}.`);
  }
  return batchSeq;
}

function checkMoney(row, field, index) {
  const money = row[field];
  if (money === undefined) return;
  if (!isPlainObject(money) || typeof money.amount !== 'string' || !NONNEGATIVE_MINOR.test(money.amount)
    || typeof money.currency !== 'string' || money.currency === '') {
    throw new ConfigurationError(
      `Row ${index}: ${field} must be { amount, currency } with a minor-unit integer string amount (e.g. "2500000"), not a number.`,
    );
  }
}

/**
 * Batch body for one kind: `{ batchSeq, <events|labels|entries|profiles> }`.
 * Rows are checked to be objects with known fields; everything else is checked
 * by the server row by row (a bad row is rejected with a code, not the batch).
 */
function toBatchBody(kind, batchSeq, rows) {
  const spec = BATCH_KINDS[kind];
  if (!spec) throw new ConfigurationError(`kind must be one of: ${HISTORY_IMPORT_KINDS.join(', ')}.`);
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > spec.max) {
    throw new ConfigurationError(`A ${kind} batch must hold 1-${spec.max} rows.`);
  }
  rows.forEach((row, index) => {
    if (!isPlainObject(row)) throw new ConfigurationError(`Row ${index} of the ${kind} batch must be an object.`);
    if (spec.fields) rejectUnknown(row, spec.fields, `${kind} row ${index}`);
  });
  if (kind === 'customer_profiles') {
    rows.forEach((row, index) => {
      checkMoney(row, 'declaredMonthlyIncome', index);
      checkMoney(row, 'expectedMonthlyVolume', index);
    });
  }
  return { batchSeq: toBatchSeq(batchSeq), [spec.key]: rows };
}

function toLimit(value, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new ConfigurationError(`limit must be an integer from 1 to ${max}.`);
  }
  return value;
}

/** `GET /history-imports` query. */
function toListQuery(filters) {
  if (!isPlainObject(filters)) throw new ConfigurationError('History import filters must be an object.');
  rejectUnknown(filters, ['limit', 'cursor', 'status'], 'history import filter');
  const query = {};
  if (filters.limit !== undefined) query.limit = toLimit(filters.limit, HISTORY_IMPORT_LIMITS.listPageSizeMax);
  if (filters.cursor !== undefined && filters.cursor !== null && filters.cursor !== '') {
    if (typeof filters.cursor !== 'string') throw new ConfigurationError('cursor must be the nextCursor string.');
    query.cursor = filters.cursor;
  }
  if (filters.status !== undefined) {
    if (!HISTORY_IMPORT_STATUSES.includes(filters.status)) {
      throw new ConfigurationError(`status must be one of: ${HISTORY_IMPORT_STATUSES.join(', ')}.`);
    }
    query.status = filters.status;
  }
  return query;
}

/** `GET /history-imports/:id/rejections` query. */
function toRejectionsQuery(filters) {
  if (!isPlainObject(filters)) throw new ConfigurationError('Rejection filters must be an object.');
  rejectUnknown(filters, ['limit', 'cursor'], 'rejection filter');
  const query = {};
  if (filters.limit !== undefined) query.limit = toLimit(filters.limit, HISTORY_IMPORT_LIMITS.rejectionsPageSizeMax);
  if (filters.cursor !== undefined && filters.cursor !== null && filters.cursor !== '') {
    if (typeof filters.cursor !== 'string' || !REJECTIONS_CURSOR.test(filters.cursor)) {
      throw new ConfigurationError('cursor must be the nextCursor string of the previous page.');
    }
    query.cursor = filters.cursor;
  }
  return query;
}

module.exports = {
  BATCH_KINDS,
  toJobId,
  toCreateBody,
  toBatchBody,
  toBatchSeq,
  toListQuery,
  toRejectionsQuery,
};
