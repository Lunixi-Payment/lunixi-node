'use strict';

const { ConfigurationError } = require('../errors');
const { PaymentMethod, normalizePaymentMethod, requireProviderCode, isPlainObject } = require('./payment-method-values');

const freeze = (value) => Object.freeze(value);

/**
 * `routing.mode`: what happens when the pinned provider or connection cannot
 * take the payment.
 *
 *   - `PREFER` (the gateway's default): the first attempt goes to the target;
 *     when it cannot take the payment the platform routes it as usual and the
 *     response says so (`routing.outcome: FALLBACK` with a `reason`).
 *   - `STRICT`: only the target is used. When it cannot take the payment the
 *     gateway answers 422 `payment.routing.pin_not_eligible` before any bank
 *     call; with a `credentialId` there is no failover to another connection.
 *
 * On a method other than card the provider pin is always strict (the method
 * block's `providerCode` rule); `mode` then applies to the connection choice.
 */
const RoutingPinMode = freeze({
  PREFER: 'PREFER',
  STRICT: 'STRICT',
});

/**
 * `routing.outcome` of a pinned payment's response, detail and webhooks, and
 * of an installment quote's `data.routing`. In a quote with a `STRICT` pin
 * whose target does not offer the installment, `outcome` is `null`: the
 * installment is answered as not offered (`offered: false`) and `reason`
 * says why.
 */
const RoutingPinOutcome = freeze({
  /** The payment went to the pinned target. */
  APPLIED: 'APPLIED',
  /** `PREFER` only: the target could not take the payment; the platform routed it (see `reason`). */
  FALLBACK: 'FALLBACK',
});

/**
 * `routing.reason` of a `FALLBACK`, and `details.reason` of 422
 * `payment.routing.pin_not_eligible`: why the target could not take the
 * payment. The list may grow; treat an unknown value as "not eligible".
 */
const RoutingPinReason = freeze({
  INACTIVE: 'INACTIVE',
  MAINTENANCE: 'MAINTENANCE',
  CAPACITY: 'CAPACITY',
  ENVIRONMENT_MISMATCH: 'ENVIRONMENT_MISMATCH',
  CURRENCY_NOT_SUPPORTED: 'CURRENCY_NOT_SUPPORTED',
  AMOUNT_OUT_OF_RANGE: 'AMOUNT_OUT_OF_RANGE',
  INSTALLMENT_NOT_AUTHORIZED: 'INSTALLMENT_NOT_AUTHORIZED',
  THREE_DS_NOT_SUPPORTED: 'THREE_DS_NOT_SUPPORTED',
  TWO_D_NOT_SUPPORTED: 'TWO_D_NOT_SUPPORTED',
  BANK_NOT_ENABLED: 'BANK_NOT_ENABLED',
  /** A card reward selection is bound to another connection (`PREFER`: the pin is dropped). */
  REWARD_BINDING: 'REWARD_BINDING',
});

/** Error codes of the routing pin. */
const RoutingPinErrorCode = freeze({
  /** 400: `credentialId` is not one of your connections. */
  CREDENTIAL_UNKNOWN: 'payment.routing.credential_unknown',
  /** 400: `providerCode` is not connected to your account (same answer in `STRICT` and `PREFER`). */
  PROVIDER_NOT_CONNECTED: 'payment.routing.provider_not_connected',
  /** 400: the pin does not fit the request; `details.mismatch` is a `RoutingPinMismatch`. */
  PIN_MISMATCH: 'payment.routing.pin_mismatch',
  /** 422 (`STRICT`): the target cannot take this payment; `details.reason` is a `RoutingPinReason`. Nothing was charged. */
  PIN_NOT_ELIGIBLE: 'payment.routing.pin_not_eligible',
  /** 422 (`STRICT`): the pin conflicts with a card reward selection bound to another connection. */
  PIN_CONFLICT: 'payment.routing.pin_conflict',
  /** 500: the payment could not be completed; nothing was charged. Retry later. */
  PIN_VIOLATION: 'payment.routing.pin_violation',
  /** 422: the installment quote was made with another pin (or without one). Ask for a new quote with the same `routing`. */
  INSTALLMENT_QUOTE_PIN_MISMATCH: 'installment.quote.pin_mismatch',
});

/** `details.mismatch` of 400 `payment.routing.pin_mismatch`: what does not fit. */
const RoutingPinMismatch = freeze({
  /** The connection (`credentialId`) does not belong to `routing.providerCode`. */
  PROVIDER_CREDENTIAL: 'PROVIDER_CREDENTIAL',
  /** The method block's `providerCode` differs from `routing.providerCode`. */
  BLOCK_PROVIDER: 'BLOCK_PROVIDER',
  /** The target does not support this payment method (or none of the checkout's methods). */
  PAYMENT_METHOD: 'PAYMENT_METHOD',
  /** Payment link: the target has no connection in the link's environment (`details.environment`). */
  ENVIRONMENT: 'ENVIRONMENT',
});

/** Fields of the `routing` request object. At least one of `providerCode` and `credentialId` is required. */
const ROUTING_PIN_FIELDS = freeze(['providerCode', 'credentialId', 'mode']);

/** Fields of the `routing` result in a pinned payment's response, detail and webhooks. */
const ROUTING_PIN_RESULT_FIELDS = freeze(['requested', 'outcome', 'reason']);

/**
 * `status` of a connection in `payments.connections.list()` (`ACTIVE`,
 * `MAINTENANCE`, `INACTIVE`) and in the `payment.connection.status_changed`
 * event (`status`, `previousStatus`; also `DELETED`).
 */
const PaymentConnectionStatus = freeze({
  ACTIVE: 'ACTIVE',
  /** Listed so you can see why a `STRICT` pin to it answers 422. */
  MAINTENANCE: 'MAINTENANCE',
  INACTIVE: 'INACTIVE',
  /** Only in the event: the connection was deleted. A deleted connection is not listed. */
  DELETED: 'DELETED',
});

/** `environment` of a connection. */
const PaymentConnectionEnvironment = freeze({
  LIVE: 'LIVE',
  TEST: 'TEST',
});

/** Fields of one row of `GET /payments/connections`. Secrets and provider-side account numbers are never returned. */
const PAYMENT_CONNECTION_FIELDS = freeze([
  'credentialId',
  'providerCode',
  'providerName',
  'displayName',
  'paymentMethods',
  'environment',
  'status',
  'supports2D',
  'supports3DS',
  'installment',
  'currencies',
]);

/** Options of `payments.connections.list()`. */
const LIST_PAYMENT_CONNECTIONS_OPTIONS = freeze(['paymentMethod']);

/**
 * Webhook event of a connection. Delivered when the status of one of your
 * connections changes (put into or taken out of maintenance, deactivated,
 * reactivated or deleted), so a `STRICT` integration learns about it before a
 * payment is refused. It belongs to the `payment.*` events.
 */
const PaymentConnectionEvents = freeze({
  STATUS_CHANGED: 'payment.connection.status_changed',
});

/**
 * Fields of the `payment.connection.status_changed` event `data`.
 * `environment` is the connection's (`PaymentConnectionEnvironment`);
 * `status` and `previousStatus` are `PaymentConnectionStatus` values.
 */
const PAYMENT_CONNECTION_STATUS_CHANGED_FIELDS = freeze([
  'credentialId',
  'merchantId',
  'providerCode',
  'displayName',
  'environment',
  'status',
  'previousStatus',
]);

const CREDENTIAL_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Checks a `routing` object and returns a copy with the given fields only:
 * a plain object of `providerCode` (a provider code), `credentialId` (a
 * connection id from `payments.connections.list()` or the panel) and `mode`
 * (`PREFER` | `STRICT`; left out = `PREFER` on the gateway). At least one of
 * `providerCode` and `credentialId` is required. Whether the connection is
 * yours and belongs to the provider is checked by the gateway.
 */
function requireRoutingPin(value, path = 'routing') {
  if (!isPlainObject(value)) {
    throw new ConfigurationError(`${path} must be an object such as { credentialId, mode: 'STRICT' }.`);
  }
  const unknown = Object.keys(value).filter((key) => !ROUTING_PIN_FIELDS.includes(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`Unknown ${path} field(s): ${unknown.join(', ')}; ${path} takes ${ROUTING_PIN_FIELDS.join(', ')}.`);
  }
  const given = (key) => value[key] !== undefined && value[key] !== null;
  if (!given('providerCode') && !given('credentialId')) {
    throw new ConfigurationError(`${path} needs providerCode, credentialId or both.`);
  }
  const pin = {};
  if (given('providerCode')) pin.providerCode = requireProviderCode(value.providerCode);
  if (given('credentialId')) {
    if (typeof value.credentialId !== 'string' || !CREDENTIAL_ID_PATTERN.test(value.credentialId)) {
      throw new ConfigurationError(`${path}.credentialId must be a connection id (uuid) from payments.connections.list(); got ${JSON.stringify(value.credentialId)}.`);
    }
    pin.credentialId = value.credentialId;
  }
  if (given('mode')) {
    if (!Object.values(RoutingPinMode).includes(value.mode)) {
      throw new ConfigurationError(`${path}.mode must be ${Object.values(RoutingPinMode).join(' or ')}; got ${JSON.stringify(value.mode)}.`);
    }
    pin.mode = value.mode;
  }
  return pin;
}

/**
 * Checks the `routing` field of a raw body, if present. With a method block
 * that names a `providerCode`, both codes must be equal (the gateway answers
 * otherwise with 400 `payment.routing.pin_mismatch`). `BANK_TRANSFER` takes no
 * `routing` (one provider; the gateway answers 400).
 */
function assertRoutingPinField(body, path = 'routing', { paymentMethod = null, blockProviderCode = null } = {}) {
  if (!body || typeof body !== 'object' || body.routing === undefined) return;
  if (body.routing === null) {
    throw new ConfigurationError(`${path} must be an object; leave it out for no pin.`);
  }
  const pin = requireRoutingPin(body.routing, path);
  const method = paymentMethod === null || paymentMethod === undefined ? null : normalizePaymentMethod(paymentMethod);
  if (method === PaymentMethod.BANK_TRANSFER) {
    throw new ConfigurationError(`paymentMethod BANK_TRANSFER takes no ${path}: the platform picks its single provider.`);
  }
  if (blockProviderCode !== null && blockProviderCode !== undefined && pin.providerCode !== undefined && pin.providerCode !== blockProviderCode) {
    throw new ConfigurationError(`${path}.providerCode (${pin.providerCode}) must equal the method block's providerCode (${blockProviderCode}).`);
  }
}

/** Query of `GET /payments/connections`. */
function listPaymentConnectionsQuery(options) {
  if (options === undefined || options === null) return undefined;
  if (!isPlainObject(options)) {
    throw new ConfigurationError('connections.list options must be an object such as { paymentMethod: \'CARD\' }.');
  }
  for (const key of Object.keys(options)) {
    if (!LIST_PAYMENT_CONNECTIONS_OPTIONS.includes(key)) {
      throw new ConfigurationError(`connections.list does not take ${JSON.stringify(key)}; options: ${LIST_PAYMENT_CONNECTIONS_OPTIONS.join(', ')}.`);
    }
  }
  if (options.paymentMethod === undefined || options.paymentMethod === null) return undefined;
  return { paymentMethod: normalizePaymentMethod(options.paymentMethod) };
}

module.exports = {
  RoutingPinMode,
  RoutingPinOutcome,
  RoutingPinReason,
  RoutingPinErrorCode,
  RoutingPinMismatch,
  ROUTING_PIN_FIELDS,
  ROUTING_PIN_RESULT_FIELDS,
  PaymentConnectionStatus,
  PaymentConnectionEnvironment,
  PAYMENT_CONNECTION_FIELDS,
  LIST_PAYMENT_CONNECTIONS_OPTIONS,
  PaymentConnectionEvents,
  PAYMENT_CONNECTION_STATUS_CHANGED_FIELDS,
  requireRoutingPin,
  assertRoutingPinField,
  listPaymentConnectionsQuery,
};
