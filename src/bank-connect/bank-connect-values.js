'use strict';

/**
 * Bank accounts (`/api/v1/bank-connect`, product BANK_CONNECT) — value sets
 * and query filters.
 *
 * Source: nest-payment-gateway apps/api-gateway/src/bank-connect/
 * (bank-connect.constants.ts, dtos/bank-connect-api.dto.ts,
 * dtos/bank-connect-transfer.dto.ts, mappers/bank-connect-api.mapper.ts,
 * mappers/bank-connect-transfer.mapper.ts). The PHP SDK's `BankConnect\*`
 * constants carry the same sets.
 */

/**
 * Status of a bank connection. Data is read only while a connection is ACTIVE
 * or DEGRADED (DEGRADED: the last reads from the bank failed, so the data may
 * be older; see the account's `freshness`). `requestSync()` on any other
 * status is 409 `bank_connect.connection.not_active`.
 */
const BankConnectionStatus = Object.freeze({
  PENDING_DOCUMENTS: 'PENDING_DOCUMENTS',
  UNDER_REVIEW: 'UNDER_REVIEW',
  PENDING_SETUP: 'PENDING_SETUP',
  ACTIVE: 'ACTIVE',
  DEGRADED: 'DEGRADED',
  SUSPENDED: 'SUSPENDED',
  DISCONNECTED: 'DISCONNECTED',
});

const BankAccountStatus = Object.freeze({ ACTIVE: 'ACTIVE', INACTIVE: 'INACTIVE' });

/** Money in (CREDIT) or out (DEBIT). `amountMinor` is always positive. */
const BankTransactionDirection = Object.freeze({ CREDIT: 'CREDIT', DEBIT: 'DEBIT' });

/** Lunixi's bank-independent transaction type (`canonicalType`). */
const BankTransactionType = Object.freeze({
  TRANSFER_IN: 'TRANSFER_IN',
  TRANSFER_OUT: 'TRANSFER_OUT',
  INTERNAL_IN: 'INTERNAL_IN',
  INTERNAL_OUT: 'INTERNAL_OUT',
  POS_SETTLEMENT: 'POS_SETTLEMENT',
  POS_SETTLEMENT_REFUND: 'POS_SETTLEMENT_REFUND',
  FEE: 'FEE',
  TAX: 'TAX',
  CASH_IN: 'CASH_IN',
  CASH_OUT: 'CASH_OUT',
  CARD: 'CARD',
  LOAN: 'LOAN',
  FX: 'FX',
  INTEREST: 'INTEREST',
  OTHER: 'OTHER',
});

/** AVAILABLE: the bank can be connected (connections are started in the Lunixi dashboard). */
const BankAvailability = Object.freeze({ AVAILABLE: 'AVAILABLE', COMING_SOON: 'COMING_SOON' });

/**
 * What a bank, a provider or a connection offers (`capabilities`).
 * OUTGOING_TRANSFER and FX_EXCHANGE: the connection can send transfers
 * (`bankConnect.transfers`) and exchange currency (`bankConnect.fx`). On a
 * connection, `capabilities` lists only the ENABLED features; every feature
 * but ACCOUNT_LIST can be turned on or off in the Lunixi dashboard (see the
 * connection's `capabilityStatus`).
 */
const BankCapability = Object.freeze({
  ACCOUNT_LIST: 'ACCOUNT_LIST',
  BALANCE: 'BALANCE',
  TRANSACTIONS: 'TRANSACTIONS',
  OUTGOING_TRANSFER: 'OUTGOING_TRANSFER',
  FX_EXCHANGE: 'FX_EXCHANGE',
  /** The bank's merchant (POS) records are read: `bankConnect.posAccounts`. Can be turned off in the dashboard. */
  POS_ACQUIRING: 'POS_ACQUIRING',
});

/**
 * Kind of a bank's provider (`providers[].kind`): BANK_DIRECT (the bank's own
 * API), AGGREGATOR (a licensed intermediary) or SIMULATOR (test bank). Unknown
 * values may appear: pass them through.
 */
const BankProviderKind = Object.freeze({
  BANK_DIRECT: 'BANK_DIRECT',
  AGGREGATOR: 'AGGREGATOR',
  SIMULATOR: 'SIMULATOR',
});

/**
 * How a connection through the provider is set up (`providers[].onboardingMode`):
 * API (set up online while connecting in the Lunixi dashboard) or MANUAL
 * (set up with the bank; the details are entered after the connection is
 * opened). Unknown values may appear: pass them through.
 */
const BankOnboardingMode = Object.freeze({ MANUAL: 'MANUAL', API: 'API' });

/**
 * State of one feature on a connection (`capabilityStatus[].status`).
 * ENABLED: in use (listed in `capabilities`). DISABLED: turned off by you in
 * the dashboard. SETUP_REQUIRED: needs more setup (see `reason`). BANK_DENIED:
 * the bank or provider refused it. UNAVAILABLE: the provider does not offer it.
 * Unknown values may appear: pass them through.
 */
const BankCapabilityStatus = Object.freeze({
  ENABLED: 'ENABLED',
  DISABLED: 'DISABLED',
  SETUP_REQUIRED: 'SETUP_REQUIRED',
  BANK_DENIED: 'BANK_DENIED',
  UNAVAILABLE: 'UNAVAILABLE',
});

/**
 * Why a feature is not ENABLED (`capabilityStatus[].reason`). Open set:
 * unknown values may appear, pass them through.
 */
const BankCapabilityStatusReason = Object.freeze({
  /** You turned the feature off in the dashboard. */
  MERCHANT_DISABLED: 'merchant_disabled',
  /** Bank credentials are missing for this feature. */
  CREDENTIAL_FIELDS: 'credential_fields',
  /** A signing certificate is missing for this feature. */
  SIGNING_CERTIFICATE: 'signing_certificate',
  /** The provider refused the feature. */
  PROVIDER_DENIED: 'provider_denied',
  /** The connection's provider does not offer the feature. */
  NOT_SUPPORTED_BY_PROVIDER: 'not_supported_by_provider',
});

/** QUEUED: the read starts now or is already waiting. SCHEDULED: it runs at `scheduledAt`. */
const BankSyncStatus = Object.freeze({ QUEUED: 'QUEUED', SCHEDULED: 'SCHEDULED' });

/**
 * Bank-account webhook event types, delivered in the same signed envelope as
 * every Lunixi webhook and verified with `WebhookVerifier`.
 */
const BankConnectEvents = Object.freeze({
  /**
   * A new transaction (CREDIT or DEBIT) was read from one of your connected
   * accounts. Sent once per transaction, for transactions first seen by a
   * regular read after the connection became active; the history loaded when
   * an account is first connected does not send it. The event id is the same
   * on every redelivery: dedupe on it.
   */
  TRANSACTION_RECEIVED: 'bank_account.transaction.received',
});

/** Subscription pattern covering every bank-account event. */
const BANK_CONNECT_EVENT_PATTERN = 'bank_account.*';

const BANK_CONNECT_EVENT_TYPES = Object.freeze(Object.values(BankConnectEvents));

/**
 * Bank-connection webhook events (product BANK_CONNECT), in the same signed
 * envelope as every Lunixi webhook. PROVIDER_CHANGED: a connection moved to
 * another provider (chosen in the Lunixi dashboard). The connection is
 * replaced: `data.previousConnectionId` is DISCONNECTED with the status reason
 * `provider_migrated` and `data.connectionId` is the new one (`status` ACTIVE,
 * or PENDING_SETUP when it needs more setup);
 * `data.accountLinks` maps each old account id to the new one. `data`:
 * previousConnectionId, connectionId, bankEftCode, bankName,
 * previousProviderCode, providerCode, providerDisplayName, status,
 * accountLinks, changedAt. A field without a value is `null`. The event id is
 * the same on every redelivery: dedupe on it.
 */
const BankConnectionEvents = Object.freeze({ PROVIDER_CHANGED: 'bank_connection.provider_changed' });

/** Subscription pattern covering every bank-connection event. */
const BANK_CONNECTION_EVENT_PATTERN = 'bank_connection.*';

const BANK_CONNECTION_EVENT_TYPES = Object.freeze(Object.values(BankConnectionEvents));

/**
 * Status of an outgoing transfer.
 *
 * PENDING_OTP: started in the dashboard, waiting for the user's e-mail code
 * (an API-key transfer never has it). SUBMITTED: approved and queued or sent
 * to the bank, waiting for its answer. PROCESSING: the bank is processing it.
 * COMPLETED: the bank completed it; it can still become RETURNED if the
 * receiving bank sends it back. FAILED, RETURNED, CANCELED are final.
 */
const BankTransferStatus = Object.freeze({
  PENDING_OTP: 'PENDING_OTP',
  SUBMITTED: 'SUBMITTED',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  RETURNED: 'RETURNED',
  CANCELED: 'CANCELED',
});

/** The rail the bank chose: own accounts, same bank, FAST, EFT; UNKNOWN until it says. */
const BankTransferRail = Object.freeze({
  INTERNAL: 'INTERNAL',
  INTRABANK: 'INTRABANK',
  FAST: 'FAST',
  EFT: 'EFT',
  UNKNOWN: 'UNKNOWN',
});

/** When a previewed transfer arrives: INSTANT (internal, same bank, FAST) or BANK_HOURS (EFT). */
const BankTransferArrival = Object.freeze({ INSTANT: 'INSTANT', BANK_HOURS: 'BANK_HOURS', UNKNOWN: 'UNKNOWN' });

/** The receiving bank's FAST status in a route preview; UNKNOWN means EFT is used (safe default). */
const BankFastStatus = Object.freeze({
  ACTIVE: 'ACTIVE',
  NOT_PARTICIPANT: 'NOT_PARTICIPANT',
  OUT_OF_SERVICE: 'OUT_OF_SERVICE',
  UNKNOWN: 'UNKNOWN',
});

/** Machine codes in `preview().notes`; explain why a route was chosen. */
const BankTransferPreviewNote = Object.freeze({
  OWN_ACCOUNT_INTERNAL: 'own_account_internal',
  OWN_ACCOUNT_OTHER_CONNECTION: 'own_account_other_connection',
  OWN_ACCOUNT_CURRENCY_MISMATCH: 'own_account_currency_mismatch',
  FAST_LIMIT_EXCEEDED: 'fast_limit_exceeded',
  FAST_RECEIVER_NOT_PARTICIPANT: 'fast_receiver_not_participant',
  FAST_RECEIVER_OUT_OF_SERVICE: 'fast_receiver_out_of_service',
  FAST_PARTICIPANTS_UNKNOWN: 'fast_participants_unknown',
  FAST_SENDER_IDENTITY_MISSING: 'fast_sender_identity_missing',
  EFT_LARGE_AMOUNT_DESCRIPTION_REQUIRED: 'eft_large_amount_description_required',
});

/** Where the transfer or exchange order was started. */
const BankTransferInitiatedVia = Object.freeze({ PANEL: 'PANEL', API: 'API' });

/** Status of a currency exchange order. An order is created SUBMITTED. */
const BankFxOrderStatus = Object.freeze({ SUBMITTED: 'SUBMITTED', COMPLETED: 'COMPLETED', FAILED: 'FAILED' });

/** Which amount of a quote you fixed: SOURCE (sell amount) or TARGET (buy amount). */
const BankFxRequestedSide = Object.freeze({ SOURCE: 'SOURCE', TARGET: 'TARGET' });

/**
 * Transfer webhook event types (product BANK_CONNECT), delivered in the same
 * signed envelope as every Lunixi webhook. One event per transfer and type;
 * the event id is the same on every redelivery.
 */
const BankTransferEvents = Object.freeze({
  /** A transfer was created (API: SUBMITTED; dashboard: PENDING_OTP). */
  CREATED: 'bank_transfer.created',
  /** The bank completed the transfer. */
  COMPLETED: 'bank_transfer.completed',
  /** The transfer failed; `failureCode` says why. */
  FAILED: 'bank_transfer.failed',
  /** The receiving bank sent a completed transfer back. */
  RETURNED: 'bank_transfer.returned',
});

/** Subscription pattern covering every transfer event. */
const BANK_TRANSFER_EVENT_PATTERN = 'bank_transfer.*';

const BANK_TRANSFER_EVENT_TYPES = Object.freeze(Object.values(BankTransferEvents));

const TRANSFER_BASE = '/api/v1/bank-connect';
const PAGE_QUERY = Object.freeze(['limit', 'cursor']);

/**
 * Transfer and exchange routes — the single source of method, path, body
 * fields, query fields and the Idempotency-Key rule for `BankTransferClient`,
 * `BankFxClient`, the PHP SDK's `BankConnect\BankTransferRoutes` and the
 * Postman lock. Source: gateway
 * bank-connect/transfers/bank-connect-transfer-api.controller.ts and
 * dtos/bank-connect-transfer.dto.ts (forbidNonWhitelisted: any other field is
 * a 400). Every route is signed and needs `bank-connect:transfer` plus a key
 * with an IP allowlist.
 */
const BANK_TRANSFER_ROUTES = Object.freeze({
  listTransferPurposes: Object.freeze({
    method: 'GET', path: `${TRANSFER_BASE}/transfer-purposes`, idempotencyKey: false, query: Object.freeze(['connectionId']),
  }),
  previewTransfer: Object.freeze({
    method: 'POST', path: `${TRANSFER_BASE}/transfers/preview`, idempotencyKey: false,
    required: Object.freeze(['accountId', 'amountMinor']),
    optional: Object.freeze(['receiverIban', 'recipientId', 'receiverAccountId', 'currency']),
  }),
  createTransfer: Object.freeze({
    method: 'POST', path: `${TRANSFER_BASE}/transfers`, idempotencyKey: true,
    required: Object.freeze(['accountId', 'amountMinor']),
    optional: Object.freeze([
      'receiverIban', 'recipientId', 'receiverAccountId', 'receiverName',
      'currency', 'paymentPurpose', 'description', 'saveRecipient',
    ]),
  }),
  listTransfers: Object.freeze({
    method: 'GET', path: `${TRANSFER_BASE}/transfers`, idempotencyKey: false,
    query: Object.freeze([...PAGE_QUERY, 'accountId', 'status', 'createdFrom', 'createdTo']),
  }),
  getTransfer: Object.freeze({ method: 'GET', path: `${TRANSFER_BASE}/transfers/:transferId`, idempotencyKey: false }),
  listFxRates: Object.freeze({
    method: 'GET', path: `${TRANSFER_BASE}/fx/rates`, idempotencyKey: false, query: Object.freeze(['connectionId']),
  }),
  createFxQuote: Object.freeze({
    method: 'POST', path: `${TRANSFER_BASE}/fx/quotes`, idempotencyKey: false,
    required: Object.freeze(['sourceAccountId', 'targetAccountId']),
    optional: Object.freeze(['sourceAmountMinor', 'targetAmountMinor']),
  }),
  createFxOrder: Object.freeze({
    method: 'POST', path: `${TRANSFER_BASE}/fx/orders`, idempotencyKey: true,
    required: Object.freeze(['quoteId']),
    optional: Object.freeze(['description']),
  }),
  listFxOrders: Object.freeze({
    method: 'GET', path: `${TRANSFER_BASE}/fx/orders`, idempotencyKey: false, query: Object.freeze([...PAGE_QUERY, 'status']),
  }),
  getFxOrder: Object.freeze({ method: 'GET', path: `${TRANSFER_BASE}/fx/orders/:orderId`, idempotencyKey: false }),
  listTransferRecipients: Object.freeze({
    method: 'GET', path: `${TRANSFER_BASE}/transfer-recipients`, idempotencyKey: false, query: Object.freeze([...PAGE_QUERY, 'q']),
  }),
  createTransferRecipient: Object.freeze({
    method: 'POST', path: `${TRANSFER_BASE}/transfer-recipients`, idempotencyKey: false,
    required: Object.freeze(['iban', 'name']),
    optional: Object.freeze(['nickname']),
  }),
  updateTransferRecipient: Object.freeze({
    method: 'PATCH', path: `${TRANSFER_BASE}/transfer-recipients/:recipientId`, idempotencyKey: false,
    required: Object.freeze([]),
    optional: Object.freeze(['name', 'nickname']),
  }),
  deleteTransferRecipient: Object.freeze({
    method: 'DELETE', path: `${TRANSFER_BASE}/transfer-recipients/:recipientId`, idempotencyKey: false,
  }),
});

/** The receiver of a transfer or a preview: exactly one of these fields. */
const BANK_TRANSFER_RECEIVER_FIELDS = Object.freeze(['receiverIban', 'recipientId', 'receiverAccountId']);
/** Longest saved recipient nickname. */
const BANK_TRANSFER_RECIPIENT_NICKNAME_MAX = 64;
/** Longest `q` of listTransferRecipients(). */
const BANK_TRANSFER_RECIPIENT_SEARCH_MAX = 64;

/** `Idempotency-Key` of createTransfer / createFxOrder: 8–200 printable ASCII characters. */
const BANK_TRANSFER_IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{8,200}$/;
/** Longest `description` of a transfer or an exchange order. */
const BANK_TRANSFER_DESCRIPTION_MAX = 140;
/** `receiverName` length range (characters). */
const BANK_TRANSFER_RECEIVER_NAME_MIN = 2;
const BANK_TRANSFER_RECEIVER_NAME_MAX = 140;
/** Longest `receiverIban` the gateway accepts (spaces included); the service checks TR IBAN mod-97. */
const BANK_TRANSFER_IBAN_MAX = 42;
/** `paymentPurpose`: a code from listTransferPurposes(). */
const BANK_TRANSFER_PAYMENT_PURPOSE_PATTERN = /^[A-Za-z0-9_]{1,64}$/;

/** Query filters each list route accepts (the gateway rejects any other with 400). */
const BANK_CONNECT_FILTERS = Object.freeze({
  listBanks: Object.freeze(['limit', 'cursor']),
  listConnections: Object.freeze(['limit', 'cursor', 'status', 'bankId']),
  listAccounts: Object.freeze(['limit', 'cursor', 'connectionId', 'bankId', 'currency', 'status']),
  listBalances: Object.freeze(['limit', 'cursor', 'accountId', 'currency']),
  listTransactions: Object.freeze([
    'limit', 'cursor', 'accountId', 'bookedFrom', 'bookedTo', 'direction',
    'minAmountMinor', 'maxAmountMinor', 'canonicalType',
  ]),
});

/** Type of a POS transaction in the bank's records; the amount is positive, the direction comes from the type. */
const BankPosTransactionType = Object.freeze({
  SALE: 'SALE',
  INSTALLMENT_SALE: 'INSTALLMENT_SALE',
  REFUND: 'REFUND',
  VOID: 'VOID',
  PREAUTH_CLOSE: 'PREAUTH_CLOSE',
  BONUS_SALE: 'BONUS_SALE',
  OTHER: 'OTHER',
});

/** CARD_PRESENT, ECOMMERCE, MOTO (mail/telephone order) or UNKNOWN. */
const BankPosChannel = Object.freeze({
  CARD_PRESENT: 'CARD_PRESENT',
  ECOMMERCE: 'ECOMMERCE',
  MOTO: 'MOTO',
  UNKNOWN: 'UNKNOWN',
});

/** DAILY: intraday (provisional). END_OF_DAY: the bank's final record. FORWARD: forward value date list. */
const BankPosTransactionSource = Object.freeze({ DAILY: 'DAILY', END_OF_DAY: 'END_OF_DAY', FORWARD: 'FORWARD' });

/** POS account and terminal status. MISSING: not in the bank's latest list; the record is kept. */
const BankPosRecordStatus = Object.freeze({ ACTIVE: 'ACTIVE', MISSING: 'MISSING' });

/** End-of-day read status of one POS account day. */
const BankPosDayStatus = Object.freeze({ PENDING: 'PENDING', COMPLETE: 'COMPLETE', FAILED: 'FAILED' });

/**
 * POS account webhook events (product BANK_CONNECT), in the same signed
 * envelope as every Lunixi webhook. DAY_CLOSED: a POS account's day closed —
 * the bank's end of day was read for the first time (once per account and
 * day, usually after 01:30 the next day). `data`: acquiringAccountId,
 * connectionId, bankEftCode, bankName, merchantNumber, businessDate,
 * saleCount, saleAmountMinor, refundCount, refundAmountMinor, netAmountMinor,
 * commissionAmountMinor, currency.
 */
const BankPosEvents = Object.freeze({ DAY_CLOSED: 'bank_pos.day_closed' });

/** Subscription pattern covering every POS account event. */
const BANK_POS_EVENT_PATTERN = 'bank_pos.*';

const BANK_POS_EVENT_TYPES = Object.freeze(Object.values(BankPosEvents));

/** Card brands the POS transaction filter takes (the gateway accepts 1–16 letters). */
const BANK_POS_CARD_BRAND_PATTERN = /^[A-Za-z]{1,16}$/;

/** Query fields each POS account list accepts. */
const BANK_POS_FILTERS = Object.freeze({
  listPosAccounts: Object.freeze(['limit', 'cursor', 'connectionId']),
  listPosTerminals: Object.freeze(['limit', 'cursor']),
  listPosTransactions: Object.freeze([
    'limit', 'cursor', 'terminalId', 'from', 'to', 'type', 'cardBrand',
    'minAmountMinor', 'maxAmountMinor', 'provisional',
  ]),
  listPosStatement: Object.freeze(['limit', 'cursor', 'terminalId', 'from', 'to']),
});

/** Widest `from` … `to` window of one POS transaction request, in days. */
const BANK_POS_TRANSACTION_RANGE_MAX_DAYS = 92;

/** Largest page (`limit` 1–100; the gateway's default is 25). */
const BANK_CONNECT_MAX_LIMIT = 100;
/** Most account ids one `accountId` filter may carry. */
const BANK_CONNECT_MAX_ACCOUNT_FILTER = 100;
/** Widest `bookedFrom` … `bookedTo` window of one transaction request, in days. */
const BANK_CONNECT_BOOKED_RANGE_MAX_DAYS = 92;

module.exports = {
  BankConnectionStatus,
  BankAccountStatus,
  BankTransactionDirection,
  BankTransactionType,
  BankAvailability,
  BankCapability,
  BankProviderKind,
  BankOnboardingMode,
  BankCapabilityStatus,
  BankCapabilityStatusReason,
  BankSyncStatus,
  BankConnectEvents,
  BANK_CONNECT_EVENT_PATTERN,
  BANK_CONNECT_EVENT_TYPES,
  BankConnectionEvents,
  BANK_CONNECTION_EVENT_PATTERN,
  BANK_CONNECTION_EVENT_TYPES,
  BANK_CONNECT_FILTERS,
  BANK_CONNECT_MAX_LIMIT,
  BANK_CONNECT_MAX_ACCOUNT_FILTER,
  BANK_CONNECT_BOOKED_RANGE_MAX_DAYS,
  BankPosTransactionType,
  BankPosChannel,
  BankPosTransactionSource,
  BankPosRecordStatus,
  BankPosDayStatus,
  BANK_POS_FILTERS,
  BANK_POS_TRANSACTION_RANGE_MAX_DAYS,
  BankPosEvents,
  BANK_POS_EVENT_PATTERN,
  BANK_POS_EVENT_TYPES,
  BANK_POS_CARD_BRAND_PATTERN,
  BankTransferStatus,
  BankTransferRail,
  BankTransferInitiatedVia,
  BankTransferArrival,
  BankFastStatus,
  BankTransferPreviewNote,
  BankFxOrderStatus,
  BankFxRequestedSide,
  BankTransferEvents,
  BANK_TRANSFER_EVENT_PATTERN,
  BANK_TRANSFER_EVENT_TYPES,
  BANK_TRANSFER_ROUTES,
  BANK_TRANSFER_IDEMPOTENCY_KEY_PATTERN,
  BANK_TRANSFER_DESCRIPTION_MAX,
  BANK_TRANSFER_RECEIVER_NAME_MIN,
  BANK_TRANSFER_RECEIVER_NAME_MAX,
  BANK_TRANSFER_IBAN_MAX,
  BANK_TRANSFER_PAYMENT_PURPOSE_PATTERN,
  BANK_TRANSFER_RECEIVER_FIELDS,
  BANK_TRANSFER_RECIPIENT_NICKNAME_MAX,
  BANK_TRANSFER_RECIPIENT_SEARCH_MAX,
};
