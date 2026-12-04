'use strict';

const { minor } = require('../money');
const { ConfigurationError } = require('../errors');
const {
  BankPosTransactionType,
  BANK_POS_CARD_BRAND_PATTERN,
  BANK_CONNECT_MAX_LIMIT,
  BANK_POS_FILTERS,
  BANK_POS_TRANSACTION_RANGE_MAX_DAYS,
} = require('./bank-connect-values');
const { paginate, unwrap, toPage } = require('./bank-connect-paging');

const BASE = '/api/v1/bank-connect/pos-accounts';
const DAY_MS = 24 * 60 * 60 * 1000;
const CURSOR_MAX_LENGTH = 2048;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * POS accounts — your merchant (acquiring) records at a connected bank:
 * merchant accounts, terminals, POS transactions, the value date calendar and
 * the end-of-day summary (`/api/v1/bank-connect/pos-accounts`).
 *
 * These are the bank's records: every terminal of yours at the bank is
 * included (other devices, virtual POS, e-commerce). They are read only on a
 * connection whose `capabilities` has `POS_ACQUIRING`. Card numbers are masked;
 * amounts are minor-unit strings.
 *
 * Scopes: `bank-connect:view` for accounts, terminals and `requestSync()`;
 * `bank-connect:transactions:view` for transactions, the statement and the
 * day summary. Every call is signed (`stepUp`), reads included. A field
 * without a value is `null`. 404 `bank_connect.acquiring_account.not_found`
 * for an unknown POS account; 400 `bank_connect.acquiring.range_invalid` for a
 * range the service rejects.
 */
class BankPosClient {
  constructor(api) {
    this.api = api;
  }

  /** Your POS accounts. `connectionId` narrows to one connection. */
  async listAccounts(filters = {}) {
    return toPage(await read(this.api, '', buildQuery(filters, 'listPosAccounts')));
  }

  async *iterateAccounts(filters = {}) {
    yield* paginate((page) => this.listAccounts(page), filters);
  }

  async getAccount(posAccountId) {
    return unwrap(await read(this.api, accountPath(posAccountId)));
  }

  async listTerminals(posAccountId, filters = {}) {
    return toPage(await read(this.api, `${accountPath(posAccountId)}/terminals`, buildQuery(filters, 'listPosTerminals')));
  }

  async *iterateTerminals(posAccountId, filters = {}) {
    yield* paginate((page) => this.listTerminals(posAccountId, page), filters);
  }

  /**
   * POS transactions (scope `bank-connect:transactions:view`). `from`
   * (inclusive) / `to` (exclusive) filter on the transaction time: a `Date`
   * or an ISO-8601 string with a time zone, at most 92 days apart; without
   * them the last 30 days. `type` takes one value or an array. `provisional`
   * `true` returns only intraday rows, `false` only final ones; an intraday
   * row is updated in place by the bank's end-of-day record.
   */
  async listTransactions(posAccountId, filters = {}) {
    const query = buildQuery(filters, 'listPosTransactions');
    assertTimeRange(filters);
    if (query.minAmountMinor !== undefined && query.maxAmountMinor !== undefined && BigInt(query.minAmountMinor) > BigInt(query.maxAmountMinor)) {
      throw new ConfigurationError("'minAmountMinor' must not be greater than 'maxAmountMinor'.");
    }
    return toPage(await read(this.api, `${accountPath(posAccountId)}/transactions`, query));
  }

  async *iterateTransactions(posAccountId, filters = {}) {
    yield* paginate((page) => this.listTransactions(posAccountId, page), filters);
  }

  /**
   * The value date calendar: amounts to be credited per value date (gross,
   * commission, service fee, net), oldest value date first. `from` / `to` are
   * `YYYY-MM-DD` value dates, both inclusive; without `from` today, without
   * `to` 60 days after today.
   */
  async listStatement(posAccountId, filters = {}) {
    return toPage(await read(this.api, `${accountPath(posAccountId)}/statement`, buildQuery(filters, 'listPosStatement')));
  }

  async *iterateStatement(posAccountId, filters = {}) {
    yield* paginate((page) => this.listStatement(posAccountId, page), filters);
  }

  /** End-of-day status and totals of one day (`YYYY-MM-DD`, Turkey time). */
  async getDaySummary(posAccountId, businessDate) {
    const day = requireDay(businessDate, 'businessDate');
    return unwrap(await read(this.api, `${accountPath(posAccountId)}/days/${day}`));
  }

  /**
   * Brings the intraday read forward. `SCHEDULED` with `scheduledAt` when the
   * bank's read interval has not passed; a request while one is waiting joins
   * it (`coalesced: true`). 409 `bank_connect.capability.disabled` when
   * POS_ACQUIRING is turned off on the connection.
   */
  async requestSync(posAccountId) {
    return unwrap(await this.api.request('POST', `${BASE}${accountPath(posAccountId)}/sync`, null, { stepUp: true }));
  }
}

function read(api, path, query) {
  const options = { stepUp: true };
  if (query && Object.keys(query).length > 0) options.query = query;
  return api.request('GET', `${BASE}${path}`, null, options);
}

function buildQuery(filters, route) {
  if (filters === null || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new ConfigurationError('POS account filters must be an object.');
  }
  const allowed = BANK_POS_FILTERS[route];
  const unknown = Object.keys(filters).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(
      `Unknown POS account filter(s): ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}. The gateway rejects unknown query fields with 400.`,
    );
  }
  const query = {};
  for (const key of allowed) {
    const value = filters[key];
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
    query[key] = filterValue(key, value, route);
  }
  return query;
}

function filterValue(key, value, route) {
  switch (key) {
    case 'limit':
      if (!Number.isInteger(value) || value < 1 || value > BANK_CONNECT_MAX_LIMIT) {
        throw new ConfigurationError(`'limit' must be an integer from 1 to ${BANK_CONNECT_MAX_LIMIT}.`);
      }
      return value;
    case 'cursor':
      if (typeof value !== 'string' || value.length > CURSOR_MAX_LENGTH) {
        throw new ConfigurationError("'cursor' must be the nextCursor of the previous page, passed back unchanged.");
      }
      return value;
    case 'connectionId':
    case 'terminalId':
      return requireId(value, key);
    case 'from':
    case 'to':
      return route === 'listPosStatement' ? requireDay(value, key) : isoTime(key, value);
    case 'type': {
      const allowed = Object.values(BankPosTransactionType);
      const values = Array.isArray(value) ? value : [value];
      for (const entry of values) {
        if (typeof entry !== 'string' || !allowed.includes(entry)) {
          throw new ConfigurationError(`'type' must be one of ${allowed.join(', ')}.`);
        }
      }
      return values.join(',');
    }
    case 'cardBrand':
      if (typeof value !== 'string' || !BANK_POS_CARD_BRAND_PATTERN.test(value.trim())) {
        throw new ConfigurationError("'cardBrand' must be a card brand such as VISA, MASTERCARD, TROY or AMEX.");
      }
      return value.trim();
    case 'minAmountMinor':
    case 'maxAmountMinor':
      minor(value, key, { positive: false });
      if (String(value).startsWith('-')) throw new ConfigurationError(`'${key}' must not be negative.`);
      return value;
    case 'provisional':
      if (typeof value !== 'boolean') throw new ConfigurationError("'provisional' must be true or false.");
      return String(value);
    default:
      throw new ConfigurationError(`Unknown POS account filter '${key}'.`);
  }
}

function isoTime(key, value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new ConfigurationError(`'${key}' is an invalid Date.`);
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  throw new ConfigurationError(`'${key}' must be a Date or an ISO-8601 string with a time zone.`);
}

/** `from` <= `to`, at most 92 days apart, checked when both ends are readable. */
function assertTimeRange(filters) {
  const from = epochMs(filters.from);
  const to = epochMs(filters.to);
  if (from === null || to === null) return;
  if (from > to) throw new ConfigurationError("'from' must not be after 'to'.");
  if (to - from > BANK_POS_TRANSACTION_RANGE_MAX_DAYS * DAY_MS) {
    throw new ConfigurationError(`'from' and 'to' may be at most ${BANK_POS_TRANSACTION_RANGE_MAX_DAYS} days apart.`);
  }
}

function epochMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function requireDay(value, field) {
  if (typeof value !== 'string' || !DAY_PATTERN.test(value.trim())) {
    throw new ConfigurationError(`'${field}' must be a date in YYYY-MM-DD form.`);
  }
  return value.trim();
}

function accountPath(posAccountId) {
  return `/${encodeURIComponent(requireId(posAccountId, 'posAccountId'))}`;
}

function requireId(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ConfigurationError(`${field} is required.`);
  }
  return value.trim();
}

module.exports = { BankPosClient };
