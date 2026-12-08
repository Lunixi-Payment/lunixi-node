'use strict';

/**
 * Card-present (physical POS) wire values.
 *
 * A payment institution that runs physical POS terminals sends the terminal,
 * store, cashier and card-reading details of a transaction with the decision
 * request (`pointOfSale`, with `channel: 'card_present'`) and with event
 * ingest (flat fields). Every field is optional; a field you leave out is
 * "unknown" to the flow nodes, not a failure.
 *
 * The model is generic: it does not follow one terminal vendor.
 *
 * PCI: there is no field for a card number, track data, PIN block or CVV, and
 * none must be sent. The card is identified only by your own digest or token,
 * `payment.cardFingerprint` (`cardFingerprint` in an event / in `original`).
 *
 * How the two endpoints treat a value outside these dictionaries:
 *   • decision request — the value is dropped and the decision still runs (a
 *     typo never stops a payment);
 *   • event ingest — 400, so a typo cannot make a node silently miss.
 *
 * Formats the service checks: terminal, store, register, cashier and reference
 * ids are letters, digits and `. _ : @ / -` (1-128 characters); the terminal
 * software version is letters, digits and `. _ + -` (1-64); `timezone` is an
 * IANA zone; countries are ISO 3166 alpha-2; amounts are minor-unit integer
 * strings with a `currency`.
 *
 * Source of truth: `libs/proto/src/fraud-card-present-taxonomy.ts` and
 * `apps/api-gateway/src/fraud/dtos/evaluate-fraud-decision.dto.ts`.
 */

const freeze = Object.freeze;

/** Channel of a card-present decision request. */
const CARD_PRESENT_CHANNEL = 'card_present';

/** Operation kinds of a card-present transaction (`operationKind`). */
const POS_OPERATION_KINDS = freeze([
  'pos_sale',
  'pos_preauth',
  'pos_preauth_close',
  'pos_void',
  'pos_refund',
  'pos_unmatched_refund',
]);

/** Payment instrument; separates cards from non-card instruments. */
const POS_PAYMENT_INSTRUMENTS = freeze([
  'card',
  'meal_card',
  'gift_card',
  'city_card',
  'qr',
  'wallet',
  'cash',
  'bank_transfer',
  'other',
]);

/** How the card was read at the terminal. */
const POS_ENTRY_MODES = freeze(['chip', 'contactless', 'swipe', 'manual', 'qr', 'other']);

/** Cardholder verification method (CVM). */
const POS_CARDHOLDER_VERIFICATIONS = freeze(['pin', 'signature', 'consumer_device', 'none']);

/** Card type. */
const POS_CARD_TYPES = freeze(['credit', 'debit', 'prepaid']);

/** Terminal events (event ingest). Not money movements: they feed no amount or count counter. */
const POS_TERMINAL_EVENT_TYPES = freeze([
  'terminal_relocated',
  'terminal_bank_list_changed',
  'terminal_software_changed',
  'terminal_went_offline',
  'terminal_came_online',
  'terminal_paired',
  'terminal_pairing_rejected',
  'terminal_key_rotated',
]);

/** Cashier events (event ingest). */
const POS_CASHIER_EVENT_TYPES = freeze(['cashier_login_failed', 'cashier_locked']);

/**
 * The bank's end-of-day report compared with the transactions in your system.
 * Requires `settlement.bankCount` or `settlement.bankAmount`. It carries the
 * bank's end-of-day only; no fiscal document is validated.
 */
const POS_SETTLEMENT_EVENT_TYPE = 'settlement_reported';

/** Every card-present context event type accepted by event ingest. */
const POS_CONTEXT_EVENT_TYPES = freeze([
  ...POS_TERMINAL_EVENT_TYPES,
  ...POS_CASHIER_EVENT_TYPES,
  POS_SETTLEMENT_EVENT_TYPE,
]);

/** Keys of the decision request's `pointOfSale` object. */
const POINT_OF_SALE_FIELDS = freeze([
  'terminalId',
  'terminalLocation',
  'storeId',
  'registerId',
  'cashierId',
  'timezone',
  'paymentInstrument',
  'entryMode',
  'cardholderVerification',
  'offlineApproved',
  'fallbackUsed',
  'cardType',
  'cardDomestic',
  'terminalSoftwareVersion',
  'original',
]);

/** Keys of `pointOfSale.terminalLocation` (country: ISO 3166 alpha-2; city and district: up to 64 characters). */
const POINT_OF_SALE_LOCATION_FIELDS = freeze(['country', 'city', 'district']);

/**
 * Keys of `original`: the original transaction of a refund, void or
 * pre-authorization close. `amount` is a minor-unit integer string and needs
 * `currency`.
 */
const POINT_OF_SALE_ORIGINAL_FIELDS = freeze([
  'paymentId',
  'transactionRef',
  'occurredAt',
  'amount',
  'currency',
  'terminalId',
  'storeId',
  'cashierId',
  'cardFingerprint',
]);

/**
 * Card-present fields of an ingested event. They sit flat on the event, next
 * to the existing `terminalId`; the service maps them onto the same
 * `pointOfSale` shape the decision request uses.
 */
const POS_EVENT_FIELDS = freeze([
  'terminalCountry',
  'terminalCity',
  'terminalDistrict',
  'terminalTimezone',
  'terminalSoftwareVersion',
  'storeId',
  'registerId',
  'cashierId',
  'paymentInstrument',
  'entryMode',
  'cardholderVerification',
  'offlineApproved',
  'fallbackUsed',
  'cardType',
  'cardDomestic',
  'cardCountry',
  'original',
  'settlement',
]);

/** Keys of an event's `settlement` object (`settlement_reported`). Amounts need `currency`. */
const POS_SETTLEMENT_FIELDS = freeze([
  'businessDate',
  'bankCount',
  'bankAmount',
  'systemCount',
  'systemAmount',
  'currency',
]);

module.exports = {
  CARD_PRESENT_CHANNEL,
  POS_OPERATION_KINDS,
  POS_PAYMENT_INSTRUMENTS,
  POS_ENTRY_MODES,
  POS_CARDHOLDER_VERIFICATIONS,
  POS_CARD_TYPES,
  POS_TERMINAL_EVENT_TYPES,
  POS_CASHIER_EVENT_TYPES,
  POS_SETTLEMENT_EVENT_TYPE,
  POS_CONTEXT_EVENT_TYPES,
  POINT_OF_SALE_FIELDS,
  POINT_OF_SALE_LOCATION_FIELDS,
  POINT_OF_SALE_ORIGINAL_FIELDS,
  POS_EVENT_FIELDS,
  POS_SETTLEMENT_FIELDS,
};
