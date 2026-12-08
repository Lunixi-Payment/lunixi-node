'use strict';

const { ConfigurationError } = require('../errors');
const { toEvaluateBody } = require('./evaluate-request');
const { toUkClaimBody, toActorId } = require('./uk-claim-request');
const {
  toListId,
  toCreateBody,
  toUpdateBody,
  toAddItemsBody,
  toRemoveItemsBody,
  toItemsQuery,
} = require('./named-list-request');

const BASE = '/api/v1/fraud';

/**
 * Reads the list envelope. `pageInfo` is a SIBLING of `data` in the gateway
 * envelope, not nested inside it.
 */
function toPage(response) {
  const data = Array.isArray(response?.data) ? response.data : [];
  const pageInfo = response?.pageInfo || {};
  const nextCursor = typeof pageInfo.nextCursor === 'string' && pageInfo.nextCursor !== ''
    ? pageInfo.nextCursor
    : null;
  return {
    items: data,
    hasMore: Boolean(pageInfo.hasMore),
    nextCursor,
    totalCount: typeof pageInfo.totalCount === 'number' ? pageInfo.totalCount : null,
  };
}

function unwrap(response) {
  return response && typeof response === 'object' && 'data' in response ? response.data : response;
}

/**
 * Transaction event ingest.
 *
 * These routes are authenticated by the per-request Ed25519 signature
 * (`stepUp`), not by the bearer token alone — the signature is what binds the
 * event to your merchant, so the body cannot claim a different one.
 */
class FraudEventsClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * Records a single transaction event.
   *
   * Required: `eventId`, `subjectType`, `eventType`, `occurredAt`.
   * `merchantId` is stamped from the authenticated key and is never read from
   * the body, so a body value cannot claim a different merchant.
   *
   * @param {object} event
   * @param {string|null} idempotencyKey
   */
  async record(event, idempotencyKey = null) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new ConfigurationError('Fraud event must be an object.');
    }
    return unwrap(await this.api.request('POST', `${BASE}/events/transactions`, event, {
      stepUp: true,
      idempotencyKey,
    }));
  }

  /**
   * Records a batch of transaction events. Sent as a JSON array; the endpoint
   * also accepts `{ events: [...] }`.
   *
   * @param {object[]} events
   * @param {string|null} idempotencyKey
   */
  async recordBatch(events, idempotencyKey = null) {
    if (!Array.isArray(events) || events.length === 0) {
      throw new ConfigurationError('Fraud event batch must be a non-empty array.');
    }
    return unwrap(await this.api.request('POST', `${BASE}/events/transactions/batch`, events, {
      stepUp: true,
      idempotencyKey,
    }));
  }
}

/** Persisted decision logs. */
class FraudDecisionsClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * Lists decision logs. Paging is cursor-based: pass the previous page's
   * `nextCursor` back as `cursor`.
   *
   * @param {{paymentId?:string, decision?:string, integrationMode?:string,
   *          productContext?:string, limit?:number, cursor?:string}} filters
   */
  async list(filters = {}) {
    const query = {};
    for (const key of ['paymentId', 'decision', 'integrationMode', 'productContext', 'limit', 'cursor']) {
      const value = filters[key];
      if (value !== undefined && value !== null && value !== '') query[key] = value;
    }
    return toPage(await this.api.request('GET', `${BASE}/decision-logs`, null, { query }));
  }

  /** Returns one decision log by trace id. */
  async get(traceId) {
    if (typeof traceId !== 'string' || traceId.trim() === '') {
      throw new ConfigurationError('traceId is required.');
    }
    return unwrap(await this.api.request('GET', `${BASE}/decision-logs/${encodeURIComponent(traceId)}`));
  }

  /** The most recent decision for a payment intent, or null. */
  async latestForPayment(paymentId) {
    const page = await this.list({ paymentId, limit: 1 });
    return page.items[0] ?? null;
  }

  /**
   * Iterates every decision log matching the filters, following cursors.
   *
   * @param {object} filters
   */
  async *iterate(filters = {}) {
    let cursor = filters.cursor ?? undefined;
    for (;;) {
      const page = await this.list({ ...filters, cursor });
      for (const item of page.items) yield item;
      if (!page.hasMore || !page.nextCursor) return;
      cursor = page.nextCursor;
    }
  }
}

/**
 * UK APP reimbursement claims.
 *
 * Opening a claim is the only claim action available with an API key; the
 * assessment, approval, milestones and clock stops are done in the panel.
 */
class FraudUkClaimsClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * Records a UK APP reimbursement claim and returns the claim view (`id`,
   * `caseId`, `regime`, `claimState`, `amounts`, `deadlines`, `deadlineAlerts`,
   * `channel: "api"`).
   *
   * `actorId` is sent as `X-Actor-Id`: the analyst recording the claim. It is
   * required with an API key and is stored as your declaration. Sending the
   * same `externalClaimRef` again returns the existing claim.
   *
   * @param {object} claim
   * @param {{actorId: string}} options
   */
  async open(claim, options = {}) {
    const actorId = toActorId(options.actorId);
    return unwrap(await this.api.request('POST', `${BASE}/uk-claims`, toUkClaimBody(claim), { actorId }));
  }
}

const LIST_ACTOR = 'the person in your organization making the change';

/**
 * Named lists, referenced in rule values as `@list:<slug>`.
 *
 * Needs the `fraud:manage_lists` permission. Writes need `actorId` (sent as
 * `X-Actor-Id`, written to the audit log). Changes reach decisions within
 * seconds; flows do not need to be republished. Ready-made lists
 * (`scope: "platform"`, `readOnly: true`) can be read but not changed.
 */
class FraudNamedListsClient {
  constructor(api) {
    this.api = api;
  }

  /**
   * Your lists and the platform's ready-made lists.
   *
   * @param {{includeArchived?: boolean}} filters
   * @returns {Promise<object[]>}
   */
  async list(filters = {}) {
    if (filters === null || typeof filters !== 'object' || Array.isArray(filters)) {
      throw new ConfigurationError('Named list filters must be an object.');
    }
    for (const key of Object.keys(filters)) {
      if (key !== 'includeArchived') {
        throw new ConfigurationError(`Unknown named list filter "${key}"; the gateway rejects it with 400.`);
      }
    }
    const query = filters.includeArchived === true ? { includeArchived: 'true' } : {};
    const result = unwrap(await this.api.request('GET', `${BASE}/named-lists`, null, { query }));
    return Array.isArray(result?.lists) ? result.lists : [];
  }

  /**
   * Creates a list. The slug and value kind cannot be changed later.
   *
   * @param {{slug: string, label: string, valueKind: string, description?: string}} list
   * @param {{actorId: string}} options
   */
  async create(list, options = {}) {
    const actorId = toActorId(options.actorId, LIST_ACTOR);
    return unwrap(await this.api.request('POST', `${BASE}/named-lists`, toCreateBody(list), { actorId }));
  }

  /**
   * Changes the label and/or description.
   *
   * @param {string} listId
   * @param {{label?: string, description?: string}} changes
   * @param {{actorId: string}} options
   */
  async update(listId, changes, options = {}) {
    const id = toListId(listId);
    const actorId = toActorId(options.actorId, LIST_ACTOR);
    return unwrap(await this.api.request('PATCH', `${BASE}/named-lists/${id}`, toUpdateBody(changes), { actorId }));
  }

  /**
   * Archives a list. A list used by a flow or rule group that is not archived
   * is refused with 409 `fraud.named_list.in_use` (`details.usage`).
   *
   * @param {string} listId
   * @param {{actorId: string}} options
   */
  async archive(listId, options = {}) {
    const id = toListId(listId);
    const actorId = toActorId(options.actorId, LIST_ACTOR);
    return unwrap(await this.api.request('DELETE', `${BASE}/named-lists/${id}`, null, { actorId }));
  }

  /**
   * One page of a list's values: `{ list, items, total, limit, offset }`.
   * Personal data kinds are returned masked; `search` matches an exact value.
   *
   * @param {string} listId
   * @param {{limit?: number, offset?: number, search?: string}} filters
   */
  async listItems(listId, filters = {}) {
    const id = toListId(listId);
    const query = toItemsQuery(filters);
    return unwrap(await this.api.request('GET', `${BASE}/named-lists/${id}/items`, null, { query }));
  }

  /**
   * Adds up to 5,000 values. Values already on the list are reported, not
   * rewritten. Every row comes back with a `verdict` (`new`, `already_listed`,
   * `duplicate_in_request`, `invalid`) and, when invalid, a `reason`. With
   * `dryRun: true` nothing is written.
   *
   * @param {string} listId
   * @param {Array<{value: string, note?: string, expiresAt?: string}>} items
   * @param {{actorId: string, dryRun?: boolean}} options
   */
  async addItems(listId, items, options = {}) {
    const id = toListId(listId);
    const actorId = toActorId(options.actorId, LIST_ACTOR);
    const body = toAddItemsBody(items, options.dryRun);
    return unwrap(await this.api.request('POST', `${BASE}/named-lists/${id}/items`, body, { actorId }));
  }

  /**
   * Removes values by value and/or by item id (up to 5,000 together).
   * Returns `removed`, `notFound`, `invalid`, `listVersion`, `itemCount`.
   *
   * @param {string} listId
   * @param {{values?: string[], itemIds?: string[]}} selection
   * @param {{actorId: string}} options
   */
  async removeItems(listId, selection, options = {}) {
    const id = toListId(listId);
    const actorId = toActorId(options.actorId, LIST_ACTOR);
    const body = toRemoveItemsBody(selection);
    return unwrap(await this.api.request('POST', `${BASE}/named-lists/${id}/items/remove`, body, { actorId }));
  }
}

class FraudClient {
  constructor(api) {
    this.api = api;
    this.events = new FraudEventsClient(api);
    this.decisions = new FraudDecisionsClient(api);
    this.ukClaims = new FraudUkClaimsClient(api);
    this.namedLists = new FraudNamedListsClient(api);
  }

  /**
   * Evaluates a transaction and returns the decision.
   *
   * Unknown fields are rejected locally — the gateway rejects them with 400.
   *
   * @param {object} request
   */
  async evaluate(request) {
    return unwrap(await this.api.request('POST', `${BASE}/decisions/evaluate`, toEvaluateBody(request)));
  }
}

module.exports = {
  FraudClient,
  FraudEventsClient,
  FraudDecisionsClient,
  FraudUkClaimsClient,
  FraudNamedListsClient,
};
