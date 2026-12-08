'use strict';

/**
 * Identity (device and account-linking signals, agent verification, agent
 * mandates and user confirmation keys) — `/api/v1/identity/*`.
 *
 * `IDENTITY_ROUTES` describes every route the SDK calls. The surface is
 * bearer-only; the browser fingerprint SDK uses the publishable key
 * (`/identity/sdk/init`), which is not here. The agent routes accept an API
 * key only (a dashboard session gets 403).
 */

const freeze = (value) => Object.freeze(value);

const LIVE = '/api/v1/identity/live-sessions';
const AGENTS = '/api/v1/identity/agents';
const MANDATES = '/api/v1/identity/agent-mandates';
const CONFIRMATION_KEYS = '/api/v1/identity/agent-confirmation-keys';

/** Body of `analyze` / `analyzeSync`; the nested objects are forwarded as given. */
const IDENTITY_ANALYZE_FIELDS = freeze([
  'subjectType', 'subjectId', 'productContext', 'integrationMode', 'customer', 'device',
  'session', 'source', 'account', 'metadata', 'paymentId',
]);

/**
 * Body of `agents.verify`. The idempotency key travels in the body
 * (`idempotencyKey`), not as an `Idempotency-Key` header.
 */
const IDENTITY_AGENT_VERIFY_FIELDS = freeze([
  'agentProof', 'surface', 'idempotencyKey', 'mandateId', 'amount', 'currency', 'subjectRef', 'context', 'consume',
  'reserve', 'reserveTtlSeconds', 'action', 'argumentsDigest',
]);

/** `context` of `agents.verify`. */
const IDENTITY_AGENT_VERIFY_CONTEXT_FIELDS = freeze([
  'toolName', 'productContext', 'recipientRef', 'accountRef', 'lookbackDays', 'instrumentRef', 'institutionRef',
]);

/**
 * `agentProof.httpSignature` of `agents.verify`: the agent's signature
 * headers and the request components they cover, forwarded exactly as they
 * reached your server. `contentDigest` is the request's `Content-Digest`
 * header; `bodyDigest` is the digest you computed over the body you received
 * (`contentDigest()`), so that a signature covering the body can be checked.
 */
const IDENTITY_AGENT_HTTP_SIGNATURE_FIELDS = freeze([
  'signature', 'signatureInput', 'signatureAgent', 'method', 'authority', 'path', 'query', 'contentDigest', 'bodyDigest',
]);

/**
 * Body of `agentMandates.create`. `agentMandates.createConfirmationChallenge`
 * takes the same body without `confirmation`.
 */
const IDENTITY_AGENT_MANDATE_CREATE_FIELDS = freeze([
  'subject', 'agent', 'limits', 'scope', 'validFrom', 'validUntil', 'actions', 'tools', 'audience', 'velocity', 'confirmationAbove',
  'confirmation',
]);

/** Body of `agents.commitReservation` (the reservation id is in the path). */
const IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS = freeze(['amount', 'argumentsDigest', 'idempotencyKey', 'confirmation']);

/**
 * `confirmation` of `agentMandates.create` and `agents.commitReservation`:
 * the passkey assertion your page obtained from the user
 * (`navigator.credentials.get`). Every member except `type` and
 * `challengeId` is base64url.
 */
const IDENTITY_AGENT_CONFIRMATION_FIELDS = freeze([
  'type', 'challengeId', 'credentialId', 'clientDataJSON', 'authenticatorData', 'signature',
]);

/** Body of `agentConfirmationKeys.register`. */
const IDENTITY_AGENT_CONFIRMATION_KEY_REGISTER_FIELDS = freeze(['subject', 'credentialId', 'publicKey', 'algorithm', 'rpId']);

/** `publicKey` (JWK) of `agentConfirmationKeys.register`: public members only. */
const IDENTITY_AGENT_CONFIRMATION_KEY_PUBLIC_KEY_FIELDS = freeze(['kty', 'crv', 'x', 'y', 'n', 'e', 'alg', 'use', 'kid']);

/**
 * Body of `agents.confirmReservation` (the reservation id is in the path): the
 * user's passkey assertion and the idempotency key.
 */
const IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS = freeze(['confirmation', 'idempotencyKey']);

/** Body of `agents.releaseReservation` (the reservation id is in the path). */
const IDENTITY_AGENT_RESERVATION_RELEASE_FIELDS = freeze(['idempotencyKey']);

/**
 * Version of the action catalog the constants below describe. A mandate keeps
 * the version it was created with (`actionCatalogVersion`); the evidence of
 * `agents.verify` carries the version it was evaluated with.
 */
const IDENTITY_AGENT_ACTION_CATALOG_VERSION = 1;

/** Product families of the action catalog (the part of an action code before the dot). */
const IDENTITY_AGENT_ACTION_FAMILIES = freeze([
  'account', 'transfer', 'payee', 'card', 'payment', 'wallet', 'loan', 'investment', 'insurance', 'open_banking',
  'commercial', 'profile', 'support',
]);

/**
 * Action codes of catalog version 1, `<family>.<type>`. The list is not
 * closed: `custom:<name>` (your own action type) and a well-formed code that is
 * not in the catalog are accepted too; the server then uses the attributes you
 * give in the mandate, or the most cautious ones.
 */
const IDENTITY_AGENT_ACTIONS = freeze([
  'account.balance_read', 'account.transactions_read', 'account.statement_read', 'account.details_read', 'account.open', 'account.close',
  'transfer.internal', 'transfer.havale', 'transfer.eft', 'transfer.fast', 'transfer.swift', 'transfer.easy_address', 'transfer.bulk',
  'payee.add', 'payee.remove', 'payee.standing_order_create', 'payee.auto_payment_create', 'payee.scheduled_transfer_create',
  'card.virtual_create', 'card.status_change', 'card.limit_change', 'card.usage_settings_change', 'card.installment', 'card.cash_advance',
  'card.debt_payment',
  'payment.card', 'payment.wallet', 'payment.qr', 'payment.bill', 'payment.tax', 'payment.institution', 'payment.lottery', 'payment.donation',
  'wallet.transfer', 'wallet.withdraw_iban', 'wallet.top_up', 'wallet.points_spend',
  'loan.application', 'loan.offer_read', 'loan.drawdown', 'loan.early_repayment', 'loan.restructure', 'loan.overdraft_limit_change',
  'investment.time_deposit_open', 'investment.time_deposit_break', 'investment.fund_trade', 'investment.equity_trade', 'investment.bond_trade',
  'investment.fx_trade', 'investment.gold_trade', 'investment.order_cancel',
  'insurance.quote_read', 'insurance.policy_purchase', 'insurance.policy_cancel', 'insurance.pension_contribution_change',
  'open_banking.account_consent_grant', 'open_banking.payment_consent_grant', 'open_banking.consent_revoke',
  'commercial.cheque_book_request', 'commercial.letter_of_guarantee', 'commercial.collection', 'commercial.supplier_payment',
  'commercial.payroll_payment',
  'profile.contact_change', 'profile.credential_change', 'profile.limit_setting_change', 'profile.notification_change',
  'support.ticket_create', 'support.dispute_create', 'support.document_request',
]);

/** `attributes.nature` of a mandate action that is not in the catalog. */
const IDENTITY_AGENT_ACTION_NATURES = freeze(['money_movement', 'commitment', 'setting_change', 'data_read']);

/** `attributes.limitForms` of a mandate action that is not in the catalog. */
const IDENTITY_AGENT_ACTION_LIMIT_FORMS = freeze(['amount', 'count', 'data_scope', 'allow_list']);

/** `attributes.risk` of a mandate action that is not in the catalog. */
const IDENTITY_AGENT_ACTION_RISKS = freeze(['low', 'medium', 'high']);

/** Where the agent's request reached you. */
const IDENTITY_AGENT_SURFACES = freeze(['api', 'mcp']);

/** `context.productContext` of `agents.verify` and `scope.productContexts` of a mandate. */
const IDENTITY_AGENT_PRODUCT_CONTEXTS = freeze([
  'live_session', 'payment_form', 'hosted_payment_form', 'kyc', 'direct_api', 'manual_review', 'simulation',
]);

/**
 * `agent.classification`. `none` means no agent proof (not "a human");
 * `verification_failed` is an answer, not an error.
 */
const IDENTITY_AGENT_CLASSIFICATIONS = freeze([
  'none', 'suspected_agent', 'declared_unverified', 'verified_agent', 'verification_failed',
]);

/** `agent.mandate.status` in the evidence. */
const IDENTITY_AGENT_MANDATE_EVIDENCE_STATUSES = freeze([
  'none', 'valid', 'exceeded', 'expired', 'revoked', 'mismatch', 'not_yet_valid',
]);

/** Stored status of a mandate (`status` filter of `agentMandates.list`). */
const IDENTITY_AGENT_MANDATE_STATUSES = freeze(['active', 'revoked', 'exhausted', 'expired']);

/** `agent.mandate.reason` and `mandateConsumption.outcome` (besides `allowed`). */
const IDENTITY_AGENT_MANDATE_REASON_CODES = freeze([
  'subject_mismatch', 'revoked', 'expired', 'not_yet_valid', 'exhausted', 'agent_mismatch', 'context_not_allowed',
  'recipient_not_allowed', 'currency_mismatch', 'per_transaction_limit', 'count_limit', 'total_limit', 'not_found',
  'action_not_allowed', 'tool_not_allowed', 'audience_mismatch', 'amount_missing', 'data_scope_not_allowed', 'instrument_not_allowed',
  'institution_not_allowed', 'action_per_transaction_limit', 'action_count_limit', 'action_total_limit', 'velocity_amount_limit',
  'velocity_count_limit', 'confirmation_required',
]);

/** `mandateConsumption.skippedReason`: why the mandate was not debited. */
const IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS = freeze([
  'consume_not_requested', 'mandate_not_provided', 'agent_not_verified', 'subject_ref_missing', 'replay_unprotected',
]);

/**
 * `outcome` of `agents.commitReservation` / `agents.releaseReservation`.
 * `confirmation_required` (the hold asks for the user's confirmation and the
 * commit had none) and `confirmation_invalid` (the confirmation was not
 * accepted; why in `confirmationReason`) leave the hold open until it expires.
 * `confirmed` answers `agents.confirmReservation`: the user's confirmation was
 * verified and recorded on the hold, which stays open (an already confirmed
 * hold answers `confirmed` with `applied: false`).
 */
const IDENTITY_AGENT_RESERVATION_OUTCOMES = freeze([
  'committed', 'released', 'reservation_expired', 'reservation_committed', 'reservation_released', 'amount_mismatch', 'arguments_mismatch',
  'confirmation_required', 'confirmation_invalid', 'confirmed',
]);

/**
 * `reservationStatus` of a reservation (an open reservation past its expiry
 * reads `expired`). The `status` filter of `agentMandates.listReservations`
 * takes the first four.
 */
const IDENTITY_AGENT_RESERVATION_STATUSES = freeze(['reserved', 'committed', 'released', 'expired', 'rejected']);

/** Signature algorithms of a confirmation key (WebAuthn COSE ES256, RS256, EdDSA). */
const IDENTITY_AGENT_CONFIRMATION_ALGORITHMS = freeze(['ES256', 'RS256', 'EdDSA']);

/** `status` of a confirmation key (and the `status` filter of `agentConfirmationKeys.list`). */
const IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES = freeze(['active', 'revoked']);

/**
 * Why a confirmation was not accepted: `confirmationReason` of a commit with
 * `outcome: 'confirmation_invalid'`, and `details.reason` of the HTTP 400
 * `identity.agent_mandate.confirmation_invalid` of `agentMandates.create`.
 */
const IDENTITY_AGENT_CONFIRMATION_REASON_CODES = freeze([
  'challenge_not_found', 'challenge_used', 'challenge_expired', 'challenge_purpose_mismatch', 'challenge_binding_mismatch',
  'key_not_found', 'key_revoked', 'client_data_malformed', 'client_data_type_mismatch', 'client_data_challenge_mismatch',
  'origin_not_allowed', 'authenticator_data_malformed', 'rp_id_hash_mismatch', 'user_not_present', 'user_not_verified',
  'signature_invalid', 'sign_count_regressed',
]);

/** `recommendation.decision` of `agents.verify` (only when you chose an agent policy in the panel). */
const IDENTITY_AGENT_RECOMMENDATION_DECISIONS = freeze(['allow', 'deny', 'require_confirmation']);

/**
 * `recommendation.reasonCodes`. With `mandate_refused` the mandate's own
 * reason (`IDENTITY_AGENT_MANDATE_REASON_CODES`) follows.
 */
const IDENTITY_AGENT_RECOMMENDATION_REASON_CODES = freeze([
  'agent_proof_failed', 'agent_proof_missing', 'mandate_not_provided', 'mandate_refused', 'confirmation_required',
]);

/** The agent policies you choose from in the panel (`agents.getPolicy`). */
const IDENTITY_AGENT_POLICY_PRESETS = freeze(['strict', 'balanced', 'observe']);

/** Digest algorithms of `Content-Digest` / `bodyDigest` (`contentDigest()` uses `sha-256`). */
const IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS = freeze(['sha-256', 'sha-512']);

/**
 * `agent.reasonCodes` of a signature that covers the request body
 * (`content-digest`) when the body could not be bound to it.
 */
const IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES = freeze([
  'signature_content_digest_missing', 'signature_content_digest_malformed', 'signature_content_digest_algorithm_unsupported',
  'signature_body_digest_missing', 'signature_body_digest_malformed', 'signature_content_digest_algorithm_mismatch',
  'signature_content_digest_mismatch',
]);

/** Error codes of the agent routes (`ApiError.code`). */
const IdentityAgentErrorCode = freeze({
  VERIFY_INVALID_INPUT: 'identity.agent_verify.invalid_input',
  VERIFY_PROOF_TYPE_UNSUPPORTED: 'identity.agent_verify.proof_type_unsupported',
  VERIFY_IDEMPOTENCY_CONFLICT: 'identity.agent_verify.idempotency_conflict',
  VERIFY_IN_PROGRESS: 'identity.agent_verify.in_progress',
  VERIFY_VERIFICATION_UNAVAILABLE: 'identity.agent_verify.verification_unavailable',
  VERIFY_SIGNING_UNAVAILABLE: 'identity.agent_verify.signing_unavailable',
  VERIFY_IDEMPOTENCY_UNAVAILABLE: 'identity.agent_verify.idempotency_unavailable',
  VERIFY_CONSUMPTION_UNCERTAIN: 'identity.agent_verify.consumption_uncertain',
  VERIFY_MERCHANT_DOMAINS_UNAVAILABLE: 'identity.agent_verify.merchant_domains_unavailable',
  VERIFY_RESERVATION_UNCERTAIN: 'identity.agent_verify.reservation_uncertain',
  VERIFY_POLICY_UNAVAILABLE: 'identity.agent_verify.policy_unavailable',
  MANDATE_INVALID_INPUT: 'identity.agent_mandate.invalid_input',
  MANDATE_NOT_FOUND: 'identity.agent_mandate.not_found',
  MANDATE_IDEMPOTENCY_CONFLICT: 'identity.agent_mandate.idempotency_conflict',
  MANDATE_CONFIRMATION_INVALID: 'identity.agent_mandate.confirmation_invalid',
  MANDATE_INVALID_CURSOR: 'identity.agent_mandate.invalid_cursor',
  MANDATE_INVALID_STATUS_FILTER: 'identity.agent_mandate.invalid_status_filter',
  RESERVATION_NOT_FOUND: 'identity.agent_mandate.reservation_not_found',
  RESERVATION_NOT_OPEN: 'identity.agent_mandate.reservation_not_open',
  CONFIRMATION_KEY_INVALID_INPUT: 'identity.agent_confirmation_key.invalid_input',
  CONFIRMATION_KEY_ALREADY_REGISTERED: 'identity.agent_confirmation_key.already_registered',
  CONFIRMATION_KEY_RP_ID_NOT_REGISTERED: 'identity.agent_confirmation_key.rp_id_not_registered',
  CONFIRMATION_KEY_NOT_FOUND: 'identity.agent_confirmation_key.not_found',
  CONFIRMATION_KEY_INVALID_CURSOR: 'identity.agent_confirmation_key.invalid_cursor',
  CONFIRMATION_KEY_INVALID_STATUS_FILTER: 'identity.agent_confirmation_key.invalid_status_filter',
  VERIFICATION_INVALID_FILTER: 'identity.agent_verification.invalid_filter',
  VERIFICATION_INVALID_CURSOR: 'identity.agent_verification.invalid_cursor',
  VERIFICATION_NOT_FOUND: 'identity.agent_verification.not_found',
});

const route = (method, path, extra = {}) => freeze({ method, path, stepUp: false, idempotencyKey: 'none', ...extra });

/** @type {Readonly<Record<string, object>>} */
const IDENTITY_ROUTES = freeze({
  analyzeSync: route('POST', `${LIVE}/analyze-sync`, { optional: IDENTITY_ANALYZE_FIELDS }),
  analyze: route('POST', `${LIVE}/analyze`, { optional: IDENTITY_ANALYZE_FIELDS }),
  accountLinks: route('GET', `${LIVE}/:traceId/account-links`),
  getSession: route('GET', `${LIVE}/:traceId`),
  relatedSessions: route('GET', `${LIVE}/:traceId/related-sessions`, { query: ['limit'] }),
  timeline: route('GET', `${LIVE}/:traceId/timeline`),
  topSources: route('GET', `${LIVE}/top-sources`, { query: ['days', 'limit'] }),
  listSessions: route('GET', LIVE, { query: ['fingerprintId', 'deviceId', 'paymentId', 'limit'] }),
  verifyAgent: route('POST', `${AGENTS}/verify`, {
    required: ['agentProof', 'surface', 'idempotencyKey'],
    optional: ['mandateId', 'amount', 'currency', 'subjectRef', 'context', 'consume', 'reserve', 'reserveTtlSeconds', 'action', 'argumentsDigest'],
  }),
  commitAgentReservation: route('POST', `${AGENTS}/reservations/:reservationId/commit`, {
    required: ['idempotencyKey'],
    optional: ['amount', 'argumentsDigest', 'confirmation'],
  }),
  confirmAgentReservation: route('POST', `${AGENTS}/reservations/:reservationId/confirm`, {
    required: ['confirmation', 'idempotencyKey'],
  }),
  releaseAgentReservation: route('POST', `${AGENTS}/reservations/:reservationId/release`, { required: ['idempotencyKey'] }),
  createAgentReservationConfirmationChallenge: route('POST', `${AGENTS}/reservations/:reservationId/confirmation-challenge`),
  listAgentVerifications: route('GET', `${AGENTS}/verifications`, {
    query: ['limit', 'cursor', 'classification', 'mandateId', 'action', 'recommendation', 'createdFrom', 'createdTo'],
  }),
  getAgentVerification: route('GET', `${AGENTS}/verifications/:verificationId`),
  getAgentPolicy: route('GET', `${AGENTS}/policy`),
  createAgentMandate: route('POST', MANDATES, {
    required: ['subject', 'agent', 'limits', 'validUntil'],
    optional: ['scope', 'validFrom', 'actions', 'tools', 'audience', 'velocity', 'confirmationAbove', 'confirmation'],
  }),
  createAgentMandateConfirmationChallenge: route('POST', `${MANDATES}/confirmation-challenges`, {
    required: ['subject', 'agent', 'limits', 'validUntil'],
    optional: ['scope', 'validFrom', 'actions', 'tools', 'audience', 'velocity', 'confirmationAbove'],
  }),
  getAgentMandate: route('GET', `${MANDATES}/:mandateId`),
  listAgentMandates: route('GET', MANDATES, { query: ['limit', 'cursor', 'status'] }),
  listAgentMandateReservations: route('GET', `${MANDATES}/:mandateId/reservations`, { query: ['limit', 'cursor', 'status'] }),
  revokeAgentMandate: route('POST', `${MANDATES}/:mandateId/revoke`, { optional: ['reason'] }),
  registerAgentConfirmationKey: route('POST', CONFIRMATION_KEYS, {
    required: ['subject', 'credentialId', 'publicKey', 'algorithm', 'rpId'],
  }),
  listAgentConfirmationKeys: route('POST', `${CONFIRMATION_KEYS}/query`, { required: ['subject'], optional: ['status', 'limit', 'cursor'] }),
  revokeAgentConfirmationKey: route('POST', `${CONFIRMATION_KEYS}/:keyId/revoke`),
});

/**
 * True when the device of an `accountLinks()` answer is shared by at least
 * `threshold` accounts, counting the current one (`linkedAccounts` excludes
 * it). With the default 2, a second account on the device trips it.
 */
function isIdentityDeviceShared(accountLinks, threshold = 2) {
  const linked = accountLinks && Array.isArray(accountLinks.linkedAccounts) ? accountLinks.linkedAccounts.length : 0;
  return linked + 1 >= Math.max(2, threshold);
}

/** The distinct `linkReasons` of an `accountLinks()` answer's sessions (`same_device_cluster`, `same_fingerprint`, …). */
function identityLinkReasons(accountLinks) {
  const sessions = accountLinks && Array.isArray(accountLinks.sessions) ? accountLinks.sessions : [];
  const reasons = new Set();
  for (const session of sessions) {
    if (session && Array.isArray(session.linkReasons)) session.linkReasons.forEach((reason) => reasons.add(String(reason)));
  }
  return [...reasons];
}

module.exports = {
  IDENTITY_ANALYZE_FIELDS,
  IDENTITY_AGENT_VERIFY_FIELDS,
  IDENTITY_AGENT_VERIFY_CONTEXT_FIELDS,
  IDENTITY_AGENT_HTTP_SIGNATURE_FIELDS,
  IDENTITY_AGENT_MANDATE_CREATE_FIELDS,
  IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS,
  IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS,
  IDENTITY_AGENT_RESERVATION_RELEASE_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_KEY_REGISTER_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_KEY_PUBLIC_KEY_FIELDS,
  IDENTITY_AGENT_ACTION_CATALOG_VERSION,
  IDENTITY_AGENT_ACTION_FAMILIES,
  IDENTITY_AGENT_ACTIONS,
  IDENTITY_AGENT_ACTION_NATURES,
  IDENTITY_AGENT_ACTION_LIMIT_FORMS,
  IDENTITY_AGENT_ACTION_RISKS,
  IDENTITY_AGENT_SURFACES,
  IDENTITY_AGENT_PRODUCT_CONTEXTS,
  IDENTITY_AGENT_CLASSIFICATIONS,
  IDENTITY_AGENT_MANDATE_EVIDENCE_STATUSES,
  IDENTITY_AGENT_MANDATE_STATUSES,
  IDENTITY_AGENT_MANDATE_REASON_CODES,
  IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS,
  IDENTITY_AGENT_RESERVATION_OUTCOMES,
  IDENTITY_AGENT_RESERVATION_STATUSES,
  IDENTITY_AGENT_CONFIRMATION_ALGORITHMS,
  IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES,
  IDENTITY_AGENT_CONFIRMATION_REASON_CODES,
  IDENTITY_AGENT_RECOMMENDATION_DECISIONS,
  IDENTITY_AGENT_RECOMMENDATION_REASON_CODES,
  IDENTITY_AGENT_POLICY_PRESETS,
  IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS,
  IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES,
  IdentityAgentErrorCode,
  IDENTITY_ROUTES,
  isIdentityDeviceShared,
  identityLinkReasons,
};
