'use strict';

const { minor, validateMoneyFields } = require('../money');

const { ConfigurationError, ValidationError } = require('../errors');
const {
  toPlain,
  requirePreauth,
  requireEnabledInstallments,
  assertNoRemovedAmountFields,
} = require('./dto');
const {
  DIRECT_METHOD_PAYMENT_FIELDS,
  CARD_ONLY_FIELDS,
  requireMethodFeeQuoteToken,
  PAYMENT_ACTION_CONFIRM_FIELDS,
  METHOD_BLOCK_FIELDS,
  PaymentMethod,
  normalizePaymentMethod,
  listPaymentMethodsQuery,
  blockNameOf,
  requireMethodFields,
  assertShoppingLoanBasket,
} = require('./payment-method-values');
const {
  assertPromissoryNotePlan,
  assertIntentPromissoryNote,
  requireSerialNumbers,
  requireDocumentLocale,
} = require('./promissory-note-values');
const { bankTransferExceptionsQuery, bankTransferExceptionPath } = require('./bank-transfer-values');
const { assertOrderDetails } = require('./order-details-values');
const {
  SPLIT_PAYMENT_IN_PROGRESS_STATUSES,
  assertSplitPaymentPayload,
  requireSplitIdempotencyKey,
  requireSplitPaymentId,
  splitRefundBody,
  listSplitPaymentsQuery,
} = require('./split-payment-values');

const { cardRewardsRequest, assertRewardSelection } = require('./card-reward-values');
const { assertRoutingPinField } = require('./routing-pin-values');
const { PaymentConnectionsClient } = require('./payment-connections-client');
const {
  REFUND_TO_WALLET_FIELDS,
  REFUND_TO_WALLET_ELIGIBILITY_FIELDS,
  refundToWalletBody,
  requireIntentId,
} = require('./refund-to-wallet-values');
const BASE = '/api/v1/payments';

class PaymentClient {
  constructor(api) {
    this.api = api;
    /** Your provider connections, the targets of `routing.credentialId` (`connections.list()`). */
    this.connections = new PaymentConnectionsClient(api);
  }

  /**
   * `POST /payments/intents`. `amount` is the only amount field (the basket
   * total in minor units); a raw body with `price` / `paidPrice` throws
   * `ConfigurationError` before sending. A raw `enabledInstallments` follows
   * the rules of `CreateIntentRequest.withEnabledInstallments()`. The buyer,
   * billing address and basket are required (shipping address for a physical
   * item); a body without them throws `ConfigurationError` before sending.
   * `routing` (`CreateIntentRequest.withRouting()`) pins the payment to a
   * provider or connection; the browser never sees the pin.
   */
  async createIntent(request, idempotencyKey = null) {
    const body = withSortedEnabledInstallments(toPlain(request));
    assertNoRemovedAmountFields(body);
    assertRoutingPinField(body);
    validateMoneyFields(body);
    assertOrderDetails(body, 'A payment intent', { checkoutIntent: true });
    if (body.promissoryNote !== undefined && body.promissoryNote !== null) {
      assertIntentPromissoryNote(body.promissoryNote, body.amount);
    }
    return this.api.request('POST', `${BASE}/intents`, body, {
      stepUp: true,
      idempotencyKey,
    });
  }

  /**
   * `POST /payments/marketplace/intents`: the intent body plus `sellers[]`
   * (`{ subDealerId, amountMinor, scenario? }`, `amountMinor` a digit string) and
   * `multiSellerPolicy`. The sellers' `amountMinor` values must add up to
   * `amount`; the gateway refuses any other total with 400. The order details
   * are required as on `createIntent()`.
   */
  async createMarketplaceIntent(request, idempotencyKey = null) {
    const body = toPlain(request);
    assertNoRemovedAmountFields(body);
    assertRoutingPinField(body);
    validateMoneyFields(body);
    assertOrderDetails(body, 'A marketplace payment intent', { checkoutIntent: true });
    return this.api.request('POST', `${BASE}/marketplace/intents`, body, {
      stepUp: true,
      idempotencyKey,
    });
  }

  async capture(intentId, amount = undefined, idempotencyKey = null) {
    if (amount !== undefined) minor(amount);
    const body = amount === undefined ? { paymentIntentId: intentId } : { paymentIntentId: intentId, amount };
    return this.api.request('POST', `${BASE}/${encodeURIComponent(intentId)}/capture`, body, {
      stepUp: true,
      idempotencyKey: requireIdempotencyKey('capture', idempotencyKey),
    });
  }

  async refund(intentId, amount = undefined, reason = null, idempotencyKey = null) {
    const body = { paymentIntentId: intentId };
    if (amount !== undefined) body.amount = minor(amount);
    if (reason) body.reason = reason;
    return this.api.request('POST', `${BASE}/${encodeURIComponent(intentId)}/refund`, body, {
      stepUp: true,
      idempotencyKey: requireIdempotencyKey('refund', idempotencyKey),
    });
  }

  /**
   * Refunds a captured LIVE payment to the buyer's wallet in your wallet
   * program instead of the card (`POST /payments/{id}/refund-to-wallet`,
   * permission `payment:refund-to-wallet`, signed; Idempotency-Key required).
   *
   * `request` takes only `REFUND_TO_WALLET_FIELDS`: `amount` (positive
   * minor-unit string; omit it to refund the remaining refundable amount),
   * `reason`, `programId` (omit when you run a single program) and
   * `customerId` (your own id of the buyer — a STRONG match inside the
   * program; without it only the phone recorded on the order is tried, a WEAK
   * match). When no wallet user is found the refund goes to the card instead.
   * Marketplace / split payments are refused. A payment paid WITH the wallet is
   * refunded with `refund()` and only in full
   * (`WALLET_PARTIAL_REFUND_UNSUPPORTED`). Answer: the payment, as `refund()`.
   */
  async refundToWallet(intentId, request = {}, idempotencyKey = null) {
    const id = requireIntentId('refundToWallet', intentId);
    const body = refundToWalletBody(request, REFUND_TO_WALLET_FIELDS, 'refundToWallet');
    const key = requireIdempotencyKey('refundToWallet', idempotencyKey);
    return this.api.request('POST', `${BASE}/${encodeURIComponent(id)}/refund-to-wallet`, Object.keys(body).length > 0 ? body : null, {
      stepUp: true,
      idempotencyKey: key,
    });
  }

  /**
   * Read-only: can `refundToWallet()` be offered for this payment, to whom
   * (masked) and how strong is the match
   * (`POST /payments/{id}/refund-to-wallet/eligibility`, same permission,
   * signed, no Idempotency-Key; a POST keeps `customerId` out of URLs and
   * logs). `request` takes only `REFUND_TO_WALLET_ELIGIBILITY_FIELDS`
   * (`customerId`, `programId`). Answer `data`: `{ eligible, matchedBy,
   * matchStrength, maskedTarget, defaultDestination: 'CARD', reason }`.
   * Nothing moves: the refund goes to the card unless `refundToWallet()` is
   * called.
   */
  async refundToWalletEligibility(intentId, request = {}) {
    const id = requireIntentId('refundToWalletEligibility', intentId);
    const body = refundToWalletBody(request, REFUND_TO_WALLET_ELIGIBILITY_FIELDS, 'refundToWalletEligibility');
    return this.api.request('POST', `${BASE}/${encodeURIComponent(id)}/refund-to-wallet/eligibility`, body, { stepUp: true });
  }

  async void(intentId, idempotencyKey = null) {
    return this.api.request('POST', `${BASE}/${encodeURIComponent(intentId)}/void`, null, {
      stepUp: true,
      idempotencyKey: requireIdempotencyKey('void', idempotencyKey),
    });
  }

  /**
   * Starts a payment with any payment method from the merchant server
   * (`POST /payments/direct/payment`). Build the body with
   * `DirectMethodPaymentRequest`. `idempotencyKey` is required: reuse the same
   * key when retrying the same payment.
   *
   * This is the only server-side card charge: `withCard(card)`, plus
   * `withForce3D(true)` for 3D Secure (the former direct 2D/3D card endpoints
   * were removed).
   *
   * The gateway envelope comes back as it is: `data` holds `paymentId`,
   * `orderId`, `status`, `paymentMethod`, `providerCode` and, when the buyer must
   * act, `action` (HTTP 202). A declined payment is a 400 and throws
   * `ValidationError` whose `response.data` carries the same fields.
   *
   * On a method with `providerSelectionMode: PLATFORM` a request without
   * `providerCode` lets the platform pick the provider; when none of the
   * connected providers can take the payment the gateway answers 422
   * `payment.provider.none_eligible` (`details.candidates[]`) and nothing is
   * charged.
   */
  /** Lists available reward programmes without creating or charging a payment. */
  async listCardRewards(request) {
    return this.api.request('POST', `${BASE}/direct/rewards/options`, cardRewardsRequest(toPlain(request)), { stepUp: true });
  }

  /** Queries a card-bound, expiring reward selection. Keep the response server-side. */
  async queryCardRewards(request) {
    return this.api.request('POST', `${BASE}/direct/rewards/query`, cardRewardsRequest(toPlain(request), true), { stepUp: true });
  }

  /**
   * `POST /payments/direct/payment` (see the comment above `listCardRewards`).
   * `routing` (`DirectMethodPaymentRequest.withRouting()`) pins the payment to
   * a provider or one of your connections: `STRICT` answers 422
   * `payment.routing.pin_not_eligible` (`details.reason`) when the target
   * cannot take it, `PREFER` falls back to normal routing. A pinned payment's
   * response carries `data.routing` (`requested`, `outcome`, `reason`).
   */
  async directMethodPayment(request, idempotencyKey = null) {
    const body = toPlain(request);
    assertDirectMethodPaymentPayload(body);
    return this.api.request('POST', `${BASE}/direct/payment`, body, {
      stepUp: true,
      idempotencyKey: requireIdempotencyKey('direct method payment', idempotencyKey),
    });
  }

  /**
   * Completes the open action of a payment
   * (`POST /payments/{paymentId}/actions/{actionId}/confirm`): the buyer's
   * one-time code (`otp`), the agreement consent (`consentAccepted`) when
   * `action.consent.required` is true, or the values an `INPUT` action asks for
   * (`fields`). It does not start a new charge; repeating the same confirm
   * returns the recorded result. A rejected code is a 422 with
   * `details.attemptsRemaining`; the action stays open.
   */
  async confirmPaymentAction(paymentId, actionId, input = {}) {
    return this.api.request('POST', actionPath(paymentId, actionId, 'confirm'), confirmBody(input), { stepUp: true });
  }

  /**
   * Sends a new one-time code (`POST /payments/{paymentId}/actions/{actionId}/resend`).
   * The previous action is closed; confirm with the new `data.action.id`.
   */
  async resendPaymentAction(paymentId, actionId) {
    return this.api.request('POST', actionPath(paymentId, actionId, 'resend'), null, { stepUp: true });
  }

  /**
   * The payment methods open for your account (`GET /payments/methods`): for
   * each method its `blockName`, `providerSelection`, `providerSelectionMode`
   * (who picks the provider when you call the API), `preauth` support, limits,
   * `splitEligible` / `splitBehavior` (split payments) and providers with the
   * `inputFields` to send in the method block.
   *
   * Methods and providers come in the order set in your form settings (the
   * platform's default order when you set none). A provider turned off only in
   * the checkout form stays in this list and can be used through the API.
   *
   * `{ paymentMethod }` lists that method only (`QR` is sent as `QR_CODE`); a
   * method that is not open for the account gives `{ methods: [] }`. An unknown
   * code is a 400 `payment.method.unknown`.
   *
   * `{ amount, currency }` (the sale amount) adds `pricing` to a method whose
   * fee you pass on to the buyer: show `pricing.chargeAmount` and send
   * `pricing.quoteToken` with `withMethodFeeQuoteToken()`. A method without
   * `pricing` costs the buyer the sale amount.
   */
  async listPaymentMethods(options = undefined) {
    const query = listPaymentMethodsQuery(options);
    return this.api.request('GET', `${BASE}/methods`, null, query ? { stepUp: true, query } : { stepUp: true });
  }

  /**
   * Bank transfer exceptions (`GET /payments/bank-transfer/exceptions`, signed):
   * late (`LATE`), short (`UNDERPAID`) and excess (`OVERPAID`) transfers of
   * `BANK_TRANSFER` payments. Filters: `{ environment: 'TEST' | 'LIVE', status,
   * limit (1–200) }`. The gateway envelope's `data` is `{ items: [{ id, paymentId, kind, status,
   * environment, amountMinor, currency, expectedMinor, receivedMinor,
   * counterpartyNameMasked, acceptedPaymentId, refundSource, decidedAt,
   * refundedAt, createdAt }] }`; the sender name is masked.
   */
  async listBankTransferExceptions(filters = undefined) {
    const query = bankTransferExceptionsQuery(filters);
    return this.api.request('GET', `${BASE}/bank-transfer/exceptions`, null, query ? { stepUp: true, query } : { stepUp: true });
  }

  /**
   * Accepts a bank transfer exception (`POST …/exceptions/{id}/accept`, signed;
   * the key needs `payment:refund`). `LATE`: a new captured payment linked to the
   * original is opened for the same order (its ID is `acceptedPaymentId`);
   * `UNDERPAID`: the payment is captured with the amount received. `OVERPAID`
   * cannot be accepted (409 `payment.bank_transfer.decision_not_supported`).
   */
  async acceptBankTransferException(exceptionId) {
    return this.api.request('POST', bankTransferExceptionPath(BASE, exceptionId, 'accept'), null, { stepUp: true });
  }

  /**
   * Reports that you refunded the money of a bank transfer exception to the
   * sender from your own bank (`POST …/exceptions/{id}/refunded`, signed; the key
   * needs `payment:refund`). Lunixi does not send the refund. For `UNDERPAID`
   * the waiting payment closes as failed.
   */
  async markBankTransferExceptionRefunded(exceptionId) {
    return this.api.request('POST', bankTransferExceptionPath(BASE, exceptionId, 'refunded'), null, { stepUp: true });
  }

  /**
   * The notes of a Senetle Ödeme payment
   * (`GET /payments/{paymentId}/promissory-notes`, signed): `documentType`,
   * `rowSerialNumber`, `totalAmount` and per note `serialNumber`, `sequence`,
   * `amount` (minor units), `dueDate` and `status` (`ISSUED`, `PAID`,
   * `PROTESTED`, `CANCELLED`). Statuses are refreshed from the provider
   * periodically; changes also arrive as `payment.promissory_note.*` webhooks.
   * A payment without notes (or of another merchant) is a 404
   * `payment.promissory_note.not_found`.
   */
  async getPromissoryNotes(paymentId) {
    return this.api.request('GET', promissoryNotesPath(paymentId), null, { stepUp: true });
  }

  /**
   * Cancels notes at the provider
   * (`POST /payments/{paymentId}/promissory-notes/cancel`, signed). Without
   * `serialNumbers` every open note is cancelled. The answer is the note list
   * plus `cancelResults[]` per note (`CANCELLED`, `ALREADY_CLOSED`,
   * `NOT_CANCELLABLE` for a collected note, `FAILED`) with a Lunixi
   * `errorCode` (`PromissoryNoteCancelErrorCode`: `provider_unavailable` is
   * temporary, `cancel_rejected` permanent; never the provider's code). The payment stays
   * `CAPTURED`: no funds moved through the platform, so there is nothing to
   * refund.
   */
  async cancelPromissoryNotes(paymentId, serialNumbers = null, idempotencyKey = null) {
    const body = serialNumbers === null || serialNumbers === undefined
      ? null
      : { serialNumbers: requireSerialNumbers(serialNumbers) };
    return this.api.request('POST', `${promissoryNotesPath(paymentId)}/cancel`, body, {
      stepUp: true,
      idempotencyKey,
    });
  }

  /**
   * The printable notes as a PDF, one note per page
   * (`GET /payments/{paymentId}/promissory-notes/document`, signed). Built from the
   * provider's current data and not stored: download it when you need it.
   * Returns `{ contentType: 'application/pdf', data: Buffer }`. A 503
   * `payment.promissory_note.document_unavailable` means the provider could
   * not be reached; try again later.
   */
  async downloadPromissoryNoteDocument(paymentId, locale = null) {
    const query = locale === null || locale === undefined ? undefined : { locale: requireDocumentLocale(locale) };
    return this.api.request('GET', `${promissoryNotesPath(paymentId)}/document`, null, {
      stepUp: true,
      binary: true,
      accept: PDF_ACCEPT,
      query,
    });
  }

  binInfo(binOrPan) {
    return this.api.request('POST', '/api/v1/bin/info', { binOrPan });
  }

  /**
   * `POST /bin/installments`. A raw `enabledInstallments` follows the rules of
   * `InstallmentOptionsRequest.withEnabledInstallments()`. With `routing` the
   * table is computed for the pinned target; charge with the same `routing`
   * (another pin answers 422 `installment.quote.pin_mismatch`).
   */
  installmentOptions(request) {
    const body = withSortedEnabledInstallments(toPlain(request));
    assertRoutingPinField(body);
    return this.api.request('POST', '/api/v1/bin/installments', body);
  }

  cardTaxonomy() {
    return this.api.request('GET', '/api/v1/bin/card-taxonomy');
  }

  /**
   * Verifies and stores a card without a payment (`POST /payments/cards`): a
   * 3D Secure authorization is taken and released. The buyer and billing
   * address are required (no basket); later stored-card charges take the buyer
   * from this first payment.
   */
  storeCard(request, idempotencyKey = null) {
    const body = toPlain(request);
    assertOrderDetails(body, 'Storing a card', { basket: false });
    return this.api.request('POST', `${BASE}/cards`, body, {
      stepUp: true,
      idempotencyKey: requireIdempotencyKey('store card', idempotencyKey),
    });
  }

  listStoredCards(cardUserKey) {
    return this.api.request('GET', `${BASE}/cards`, null, { query: { cardUserKey } });
  }

  getStoredCard(storedCardToken) {
    return this.api.request('GET', `${BASE}/cards/${encodeURIComponent(storedCardToken)}`);
  }

  deactivateStoredCard(storedCardToken, idempotencyKey = null) {
    return this.api.request('DELETE', `${BASE}/cards/${encodeURIComponent(storedCardToken)}`, null, {
      stepUp: true,
      idempotencyKey: requireIdempotencyKey('deactivate stored card', idempotencyKey),
    });
  }

  get(intentId) {
    return this.api.request('GET', `${BASE}/${encodeURIComponent(intentId)}`);
  }

  /**
   * `GET /payments`. A split payment is one row (its main payment, `split.role`
   * `PARENT`); `{ includeLegs: true }` also returns each leg as a row
   * (`split.role` `LEG`). Rows of other payments carry no `split`.
   */
  list(filters = {}) {
    const query = {};
    for (const key of ['page', 'limit', 'status', 'customerId']) {
      if (filters[key] !== undefined && filters[key] !== null && filters[key] !== '') query[key] = filters[key];
    }
    if (filters.includeLegs !== undefined && filters.includeLegs !== null) {
      if (typeof filters.includeLegs !== 'boolean') {
        throw new ConfigurationError(`includeLegs must be a boolean; got ${JSON.stringify(filters.includeLegs)}.`);
      }
      query.includeLegs = String(filters.includeLegs);
    }
    return this.api.request('GET', BASE, null, { query });
  }

  /**
   * Starts a split payment, or continues it (`POST /payments/split`). Build the
   * body with `SplitPaymentRequest`. `idempotencyKey` is required and is the
   * identity of the split payment: after a step (an OTP confirmed, the buyer
   * back from 3D Secure) send the SAME request with the SAME key. No new
   * payment is created; the payment continues where it stopped and the next
   * non-card leg starts with its block from this request.
   *
   * The answer carries `splitPaymentId`, `status`, `steps` (the order the
   * platform set) and `pendingStep` (what the payment waits for):
   *   - `THREE_DS`: send the buyer to `pendingStep.redirectPath`;
   *   - `ACTION`: complete it with `confirmPaymentAction(pendingStep.paymentId,
   *     pendingStep.actionId, …)` (`pendingStep.action` has the details when the
   *     action was opened by this call), then call this method again;
   *   - `START_METHOD`: call this method again;
   *   - `RESULT_PENDING`, `CREDIT_APPROVAL`: read the payment later with
   *     `getSplitPayment()`; the result also arrives by webhook.
   *
   * While the payment is running (`SPLIT_PAYMENT_IN_PROGRESS_STATUSES`) the
   * gateway answers with HTTP 400 and the status as `code`; that answer is
   * returned here, not thrown. `COMPLETED` is HTTP 200. A failed payment
   * (`VOIDED`, `FAILED`, `COMPENSATING`, `RECONCILIATION_REQUIRED`) throws
   * `ValidationError` whose `response.data` carries the same fields. Rule
   * violations are 422 `split_pay.validation.*` (`SplitPayErrorCode`).
   */
  async createSplitPayment(request, idempotencyKey = null) {
    const body = toPlain(request);
    assertSplitPaymentPayload(body);
    const key = requireSplitIdempotencyKey('split payment', idempotencyKey);
    try {
      return await this.api.request('POST', `${BASE}/split`, body, { stepUp: true, idempotencyKey: key });
    } catch (error) {
      const running = runningSplitResponse(error);
      if (running) { validateMoneyFields(running, { response: true }); return running; }
      throw error;
    }
  }

  /**
   * One split payment with its legs (`GET /payments/split/{splitPaymentId}`):
   * per leg `paymentMethod`, `providerCode`, `legAmount`, `installmentCount`,
   * `chargeAmount`, `capturedAmount`, `refundedAmount`, `refundState`,
   * `dispute`; for the main payment `aggregate`, `refund` and `dispute`. The card
   * token is never returned. Another merchant's split is a 404.
   */
  getSplitPayment(splitPaymentId) {
    return this.api.request('GET', `${BASE}/split/${encodeURIComponent(requireSplitPaymentId(splitPaymentId))}`);
  }

  /**
   * Split payments, newest first (`GET /payments/split`). Filters: `status`
   * and `currency` (a value or a list), `createdFrom`, `createdTo`, `orderId`,
   * `ownerRef`, `limit` (1–100) and `after` (the `pageInfo.endCursor` of the
   * previous page).
   */
  listSplitPayments(filters = {}) {
    const query = listSplitPaymentsQuery(filters);
    return this.api.request('GET', query ? `${BASE}/split?${query}` : `${BASE}/split`);
  }

  /**
   * Refunds the main payment of a completed split payment
   * (`POST /payments/split/{splitPaymentId}/refund`). The amount is spread over
   * the legs: card legs first (partial refunds allowed), then the other
   * refundable legs (each in full); a non-reversible leg is never refunded.
   * `idempotencyKey` is required; retry with the same key.
   *
   * `data` gives the result per leg and `refundableAmount` /
   * `nonRefundableAmount`. When some legs could not be refunded the gateway
   * answers `split_pay.refund.incomplete` (thrown as `ValidationError`,
   * `response.data` has the per-leg result); retry with the same key. The main
   * payment of a Checkout Form split is refunded with `refund(paymentId, …)`,
   * which spreads the amount the same way.
   */
  async refundSplitPayment(splitPaymentId, amount, reason = null, idempotencyKey = null) {
    const id = requireSplitPaymentId(splitPaymentId);
    const body = splitRefundBody(amount, reason);
    return this.api.request('POST', `${BASE}/split/${encodeURIComponent(id)}/refund`, body, {
      stepUp: true,
      idempotencyKey: requireSplitIdempotencyKey('split payment refund', idempotencyKey),
    });
  }

  failoverRecoveryAnalytics(filters = {}) {
    return this.api.request('GET', `${BASE}/analytics/failover-recovery`, null, { query: filters });
  }

  providerCredentialAnalytics(credentialId, filters = {}) {
    return this.api.request('GET', `${BASE}/analytics/provider-credentials/${encodeURIComponent(credentialId)}`, null, { query: filters });
  }
}

const PDF_ACCEPT = 'application/pdf, application/json';

function promissoryNotesPath(paymentId) {
  if (typeof paymentId !== 'string' || paymentId.trim() === '') {
    throw new ConfigurationError('paymentId is required (data.paymentId of the promissory-note payment).');
  }
  return `${BASE}/${encodeURIComponent(paymentId)}/promissory-notes`;
}

/**
 * The gateway answers a running split payment with HTTP 400 and the split
 * status as `code` (the payment has not failed). That answer is the result of
 * the call, so it is returned instead of thrown. Only a body that is the split
 * payment itself (`data.splitPaymentId`) and a running status qualify.
 */
function runningSplitResponse(error) {
  if (!(error instanceof ValidationError) || error.statusCode !== 400) return null;
  const body = error.response;
  if (!body || !SPLIT_PAYMENT_IN_PROGRESS_STATUSES.includes(body.code)) return null;
  const data = body.data;
  if (!data || typeof data !== 'object' || typeof data.splitPaymentId !== 'string' || data.splitPaymentId === '') return null;
  return body;
}

function requireIdempotencyKey(operation, key) {
  const trimmed = typeof key === 'string' ? key.trim() : '';
  if (!trimmed) {
    throw new ConfigurationError(`A stable Idempotency-Key is required for ${operation}. Reuse the same key when retrying the same merchant operation.`);
  }
  return trimmed;
}

function assertDirectMethodPaymentPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ConfigurationError('A direct method payment needs a body. Use DirectMethodPaymentRequest to build it.');
  }
  assertRewardSelection(payload);
  assertNoRemovedAmountFields(payload);
  validateMoneyFields(payload);
  const unknown = Object.keys(payload).filter((key) => !DIRECT_METHOD_PAYMENT_FIELDS.includes(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`Unknown direct method payment field(s): ${unknown.join(', ')}.`);
  }
  for (const field of ['paymentMethod', 'amount', 'currency', 'orderId']) {
    if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
      throw new ConfigurationError(`Direct method payments require '${field}'. Use DirectMethodPaymentRequest to build the request.`);
    }
  }
  assertOrderDetails(payload, 'A direct method payment');
  const method = normalizePaymentMethod(payload.paymentMethod);
  const ownBlock = blockNameOf(method);
  const given = (field) => payload[field] !== undefined && payload[field] !== null;
  if (method !== PaymentMethod.CARD) {
    const cardField = CARD_ONLY_FIELDS.find(given);
    if (cardField) throw new ConfigurationError(`${cardField} can only be sent with paymentMethod CARD.`);
  } else if (given('methodFeeQuoteToken')) {
    throw new ConfigurationError('methodFeeQuoteToken cannot be sent with paymentMethod CARD.');
  }
  if (given('methodFeeQuoteToken')) requireMethodFeeQuoteToken(payload.methodFeeQuoteToken);
  const otherBlock = METHOD_BLOCK_FIELDS.find((field) => field !== ownBlock && given(field));
  if (otherBlock) {
    throw new ConfigurationError(`paymentMethod ${method} takes only the '${ownBlock}' block; '${otherBlock}' must not be sent.`);
  }
  if ((ownBlock === 'card' || METHOD_BLOCK_FIELDS.includes(ownBlock)) && !given(ownBlock)) {
    throw new ConfigurationError(`paymentMethod ${method} requires the '${ownBlock}' block.`);
  }
  if (method === PaymentMethod.PROMISSORY_NOTE) assertPromissoryNotePlan(payload.promissoryNote, payload.amount);
  assertShoppingLoanBasket(method, payload.basketItems);
  if (method === PaymentMethod.BANK_TRANSFER && Object.prototype.hasOwnProperty.call(payload.bankTransfer ?? {}, 'providerCode')) {
    throw new ConfigurationError('paymentMethod BANK_TRANSFER takes no providerCode in the bankTransfer block.');
  }
  const ownBlockValue = method === PaymentMethod.CARD ? null : payload[ownBlock];
  assertRoutingPinField(payload, 'routing', {
    paymentMethod: method,
    blockProviderCode: ownBlockValue && typeof ownBlockValue === 'object' ? ownBlockValue.providerCode ?? null : null,
  });
  if (Object.prototype.hasOwnProperty.call(payload, 'preauth')) requirePreauth(payload.preauth);
  if (Object.prototype.hasOwnProperty.call(payload, 'force3D') && typeof payload.force3D !== 'boolean') {
    throw new ConfigurationError(`force3D must be a boolean; got ${JSON.stringify(payload.force3D)}.`);
  }
}

/** Checks a raw body's `enabledInstallments` and returns a copy that sends it in ascending order. */
function withSortedEnabledInstallments(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.enabledInstallments === undefined) return body;
  return { ...body, enabledInstallments: requireEnabledInstallments(body.enabledInstallments) };
}

function actionPath(paymentId, actionId, operation) {
  for (const [name, value] of [['paymentId', paymentId], ['actionId', actionId]]) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new ConfigurationError(`${name} is required (from the payment response: data.paymentId and data.action.id).`);
    }
  }
  return `${BASE}/${encodeURIComponent(paymentId)}/actions/${encodeURIComponent(actionId)}/${operation}`;
}

function confirmBody(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ConfigurationError('confirmPaymentAction input must be an object: { otp, consentAccepted, fields }.');
  }
  const unknown = Object.keys(input).filter((key) => !PAYMENT_ACTION_CONFIRM_FIELDS.includes(key));
  if (unknown.length > 0) {
    throw new ConfigurationError(`Unknown confirm field(s): ${unknown.join(', ')}. A merchant server confirms with its signature and sends only ${PAYMENT_ACTION_CONFIRM_FIELDS.join(', ')}.`);
  }
  const body = {};
  if (input.otp !== undefined && input.otp !== null) {
    if (typeof input.otp !== 'string' || !/^[0-9]{1,16}$/.test(input.otp)) {
      throw new ConfigurationError('otp must be the code the buyer entered, as a string of digits.');
    }
    body.otp = input.otp;
  }
  if (input.consentAccepted !== undefined && input.consentAccepted !== null) {
    if (typeof input.consentAccepted !== 'boolean') {
      throw new ConfigurationError(`consentAccepted must be a boolean; got ${JSON.stringify(input.consentAccepted)}.`);
    }
    body.consentAccepted = input.consentAccepted;
  }
  if (input.fields !== undefined && input.fields !== null) {
    body.fields = requireMethodFields(input.fields, 'fields');
  }
  if (Object.keys(body).length === 0) {
    throw new ConfigurationError('confirmPaymentAction needs otp, consentAccepted or fields.');
  }
  return body;
}

module.exports = { PaymentClient, requireIdempotencyKey, assertDirectMethodPaymentPayload };
