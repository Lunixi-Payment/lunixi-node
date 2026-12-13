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

/**
 * Body of `analyze` / `analyzeSync`; the nested objects are forwarded as given.
 * `requestNonce` is the replay-protection nonce (1-200 characters); the SDK
 * generates one per call when you give none.
 */
const IDENTITY_ANALYZE_FIELDS = freeze([
  'subjectType', 'subjectId', 'productContext', 'integrationMode', 'customer', 'device',
  'session', 'source', 'account', 'metadata', 'paymentId', 'requestNonce', 'telemetry',
]);

/**
 * Body of `agents.verify`. The idempotency key travels in the body
 * (`idempotencyKey`), not as an `Idempotency-Key` header.
 */
const IDENTITY_AGENT_VERIFY_FIELDS = freeze([
  'agentProof', 'surface', 'idempotencyKey', 'mandateId', 'amount', 'currency', 'subjectRef', 'context', 'consume',
  'reserve', 'reserveTtlSeconds', 'action', 'argumentsDigest', 'sessionToken', 'include',
]);

/**
 * `include` of `agents.verify`: optional answer blocks. `trust` names the
 * trust layers separately (`publisher`, `session`, `bodyBound`,
 * `userConfirmed`, `history`); `agentHistory` gives facts about the agent
 * publisher at your account. Without `include` the answer is unchanged.
 */
const IDENTITY_AGENT_VERIFY_INCLUDE_VALUES = freeze(['trust', 'agentHistory']);

/**
 * `trust` of `agents.verify` (with `include: ['trust']`). The layers are
 * never combined into a score or a verdict: "verified" means the publisher's
 * signature checked out, not that the agent is trustworthy.
 */
const IDENTITY_AGENT_TRUST_FIELDS = freeze(['publisher', 'session', 'bodyBound', 'userConfirmed', 'history']);

/** `trust.publisher`: the publisher signature verified, was not verified, or failed verification. */
const IDENTITY_AGENT_TRUST_PUBLISHER_STATES = freeze(['verified', 'unverified', 'failed']);

/**
 * `trust.session.status`: a session lookup status, `not_presented` (no
 * `sessionToken` sent) or, when opening a session, `active` / `not_opened`.
 */
const IDENTITY_AGENT_TRUST_SESSION_STATUSES = freeze(['active', 'ended', 'expired', 'not_found', 'not_presented', 'not_opened']);

/**
 * `agentHistory` of `agents.verify` (with `include: ['agentHistory']`):
 * facts about the agent publisher at your account, this call excluded.
 * Numbers and timestamps only, no score; `null` when the publisher is not
 * known.
 */
const IDENTITY_AGENT_HISTORY_FIELDS = freeze(['issuerId', 'firstSeenAt', 'lastSeenAt', 'last24h', 'last30d', 'windowCapped']);

/**
 * Answer of `agents.getIssuerHistory`: the `agentHistory` members plus the
 * signing key filter, mandate refusals by reason, invalid confirmations and
 * ended sessions by end reason (each for the last 24 hours and 30 days).
 */
const IDENTITY_AGENT_ISSUER_HISTORY_FIELDS = freeze([
  'issuerId', 'firstSeenAt', 'lastSeenAt', 'last24h', 'last30d', 'windowCapped', 'keyId', 'mandateRefusals',
  'invalidConfirmations', 'sessionsEnded', 'computedAt',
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
  'integrity', 'delegation', 'confirmation',
]);

/**
 * `limits` of a mandate. `perTransactionMax`, `totalMax` and `currency` go
 * together; all three may be left out (or `limits` itself) only when the
 * mandate has an `actions` list made solely of catalog actions that carry no
 * amount (data reads, access, settings): a no-money mandate, which refuses
 * every use with an amount (`amount_not_allowed`) and reads back
 * `limits.perTransactionMax`, `totalMax` and `currency` as null.
 */
const IDENTITY_AGENT_MANDATE_LIMITS_FIELDS = freeze(['perTransactionMax', 'totalMax', 'currency', 'maxCount']);

/**
 * `delegation` of a mandate. With `allowed: true` the mandate's agent may let
 * another publisher's agent act under a narrower delegated mandate
 * (`agentMandates.createDelegation`); `maxDepth` (1-3, required then) is the
 * deepest the chain may go (the root is depth 0). With `allowed: false`
 * `maxDepth` is not sent.
 */
const IDENTITY_AGENT_MANDATE_DELEGATION_FIELDS = freeze(['allowed', 'maxDepth']);

/** `delegation.maxDepth`: smallest value. */
const IDENTITY_AGENT_DELEGATION_MIN_DEPTH = 1;

/** `delegation.maxDepth`: largest value. */
const IDENTITY_AGENT_DELEGATION_MAX_DEPTH = 3;

/**
 * Body of `agentMandates.createDelegation`: the create fields without
 * `confirmation`, plus the delegating agent's `agentProof` and an
 * `idempotencyKey` (both required).
 */
const IDENTITY_AGENT_DELEGATION_CREATE_FIELDS = freeze([
  'subject', 'agent', 'limits', 'scope', 'validFrom', 'validUntil', 'actions', 'tools', 'audience', 'velocity', 'confirmationAbove',
  'integrity', 'delegation', 'agentProof', 'idempotencyKey',
]);

/**
 * `details.reason` of HTTP 400 `identity.agent_mandate.delegation_refused`
 * (`details.field` names the body field): the delegated mandate is not inside
 * its parent, or the chain cannot take it now.
 */
const IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS = freeze([
  'not_subset', 'exceeds_parent', 'looser_than_parent', 'currency_mismatch', 'before_parent', 'after_parent', 'differs_from_parent',
  'not_allowed', 'exceeds_max_depth', 'same_issuer', 'subject_mismatch', 'parent_not_active', 'agent_operations_suspended',
  'issuer_inactive', 'issuer_not_registered', 'issuer_mismatch', 'not_supported',
]);

/** Members of one link of `agentMandates.getChain` (`ancestors[]`, `children[]`). */
const IDENTITY_AGENT_MANDATE_CHAIN_LINK_FIELDS = freeze(['id', 'depth', 'status', 'agentIssuerId', 'delegatedByIssuerId', 'validUntil']);

/**
 * Body of `agentMandates.revokeAll`: exactly one of `subjectRef` (every
 * mandate of one customer) or `issuerId` (every mandate granted to one agent
 * publisher), plus an optional `reason`.
 */
const IDENTITY_AGENT_REVOKE_ALL_FIELDS = freeze(['subjectRef', 'issuerId', 'reason']);

/**
 * Body of `agentMandates.search`: `subjectRef` (required; your customer id,
 * sent in the body and never in a URL), `status`, `issuerId`, `limit`, `cursor`.
 */
const IDENTITY_AGENT_MANDATE_SEARCH_FIELDS = freeze(['subjectRef', 'status', 'issuerId', 'limit', 'cursor']);

/** `selector` of the `agentMandates.revokeAll` answer. */
const IDENTITY_AGENT_REVOKE_ALL_SELECTORS = freeze(['subject', 'issuer']);

/** Answer of `agentMandates.revokeAll`. */
const IDENTITY_AGENT_REVOKE_ALL_RESULT_FIELDS = freeze([
  'selector', 'mandatesRevoked', 'alreadyRevoked', 'reservationsReleased', 'sessionsEnded', 'processed', 'hasMore', 'batchLimit',
]);

/** Most mandates one `agentMandates.revokeAll` call handles (`batchLimit`); repeat while `hasMore`. */
const IDENTITY_AGENT_REVOKE_ALL_BATCH_LIMIT = 500;

/**
 * Body of `agents.setEmergencyStop`: `suspended` (required) and `reason`
 * (required when turning the stop on, at most 256 characters).
 */
const IDENTITY_AGENT_EMERGENCY_STOP_FIELDS = freeze(['suspended', 'reason']);

/** Body of `agents.addEndpointDomain`. */
const IDENTITY_AGENT_ENDPOINT_DOMAIN_FIELDS = freeze(['domain']);

/** Most agent endpoint domains one account can register. */
const IDENTITY_AGENT_ENDPOINT_DOMAIN_MAX = 50;

/**
 * `details.reason` of HTTP 400 `identity.agent_endpoint_domain.invalid_input`.
 * The SDK refuses the same values before sending.
 */
const IDENTITY_AGENT_ENDPOINT_DOMAIN_REJECTIONS = freeze([
  'required', 'too_long', 'scheme_not_allowed', 'path_not_allowed', 'wildcard_not_allowed', 'userinfo_not_allowed',
  'whitespace_not_allowed', 'ip_literal_not_allowed', 'invalid_port', 'invalid_hostname',
]);

/** `status` of a publisher directory entry (Lunixi lists or suspends it). */
const IDENTITY_AGENT_PUBLISHER_DIRECTORY_STATUSES = freeze(['listed', 'suspended']);

/** Members of one publisher directory entry. */
const IDENTITY_AGENT_PUBLISHER_DIRECTORY_ENTRY_FIELDS = freeze([
  'directoryId', 'displayName', 'issuerId', 'signatureAgent', 'keyDirectoryUrl', 'status', 'enabled', 'issuerStatus', 'updatedAt',
]);

/**
 * One entry of a mandate's `actions`. `requireBodyBound` overrides the
 * mandate's `integrity.requireBodyBound` for this action.
 */
const IDENTITY_AGENT_MANDATE_ACTION_FIELDS = freeze(['code', 'attributes', 'limits', 'requiresConfirmation', 'requireBodyBound']);

/**
 * `integrity` of a mandate. With `requireBodyBound: true` the mandate is
 * neither debited nor held for an agent call whose signature does not cover
 * the request body (reason `body_not_bound`). Without `integrity` the mandate
 * asks for nothing (an action can still ask with `actions[].requireBodyBound`).
 */
const IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS = freeze(['requireBodyBound']);

/**
 * Body of `agents.commitReservation` (the reservation id is in the path).
 * `currency`, `action`, `recipientRef` and `agentKeyId` are optional; each one
 * you send must match the hold (the context the user confirmed), otherwise
 * the hold stays open and the outcome names the mismatch.
 */
const IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS = freeze([
  'amount', 'argumentsDigest', 'idempotencyKey', 'confirmation', 'currency', 'action', 'recipientRef', 'agentKeyId',
]);

/**
 * Body of `agents.createReservationConfirmationChallenge` (optional). The
 * recipient as you show it to the user, masked by you: 1-128 characters, at
 * most 6 digits. It comes back in `statement.recipient` and is not stored.
 */
const IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS = freeze(['recipientDisplay']);

/** `recipientDisplay`: at most this many characters (after trimming). */
const IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH = 128;

/** `recipientDisplay`: at most this many digits (an unmasked account, card or phone number is refused). */
const IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS = 6;

/**
 * `context` of a reservation confirmation challenge: what the challenge is
 * derived from. `recipientHash` is present only when the hold carries a
 * recipient; every other member is always present (`null` when the hold has
 * no value). `contextDigest` is the SHA-256 (hex) of its canonical JSON and
 * `challenge = base64url(SHA-256(serverNonce bytes || contextDigest bytes))`
 * (see `verifyConfirmationChallenge()`).
 */
const IDENTITY_AGENT_CONFIRMATION_CONTEXT_FIELDS = freeze([
  'typ', 'v', 'mandateId', 'reservationId', 'action', 'amount', 'currency', 'recipientHash', 'argumentsDigest', 'agentIssuerId',
  'agentKeyId', 'expiresAt',
]);

/** `context.typ` of a reservation confirmation challenge. */
const IDENTITY_AGENT_CONFIRMATION_CONTEXT_TYPE = 'agent_confirmation_context';

/** `context.v` the SDK verifies. */
const IDENTITY_AGENT_CONFIRMATION_CONTEXT_VERSION = 1;

/**
 * `statement` of a reservation confirmation challenge: show it to the user
 * exactly as returned BEFORE the passkey prompt. `recipient` is present only
 * when you sent `recipientDisplay`; `agentPublisher` is the verified agent
 * publisher.
 */
const IDENTITY_AGENT_CONFIRMATION_STATEMENT_FIELDS = freeze(['action', 'amount', 'currency', 'recipient', 'agentPublisher']);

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
 * Body of `agents.openSession`. `agentProof`, `surface`, `mandateId`,
 * `subjectRef` and `idempotencyKey` are required.
 */
const IDENTITY_AGENT_SESSION_OPEN_FIELDS = freeze([
  'agentProof', 'surface', 'mandateId', 'subjectRef', 'idempotencyKey', 'ttlSeconds', 'idleTimeoutSeconds', 'context',
]);

/** `context` of `agents.openSession`. */
const IDENTITY_AGENT_SESSION_OPEN_CONTEXT_FIELDS = freeze(['toolName']);

/** Body of `agents.introspectSession`. */
const IDENTITY_AGENT_SESSION_INTROSPECT_FIELDS = freeze(['sessionToken', 'agentProof']);

/** Body of `agents.refreshSession` (the session id is in the path). */
const IDENTITY_AGENT_SESSION_REFRESH_FIELDS = freeze(['idempotencyKey', 'ttlSeconds']);

/** Body of `agents.endSession` (the session id is in the path). */
const IDENTITY_AGENT_SESSION_END_FIELDS = freeze(['endReason']);

/**
 * Version of the action catalog the constants below describe. A mandate keeps
 * the version it was created with (`actionCatalogVersion`); the evidence of
 * `agents.verify` carries the version it was evaluated with.
 */
const IDENTITY_AGENT_ACTION_CATALOG_VERSION = 2;

/** Product families of the action catalog (the part of an action code before the dot). */
const IDENTITY_AGENT_ACTION_FAMILIES = freeze([
  'account', 'transfer', 'payee', 'card', 'payment', 'wallet', 'loan', 'investment', 'insurance', 'open_banking',
  'commercial', 'profile', 'support', 'auth',
]);

/**
 * Action codes of catalog version 2, `<family>.<type>`. Version 2 added the
 * `auth` family (agent sessions); a mandate created with version 1 treats
 * those codes as outside the catalog and cannot open sessions. The list is not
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
  'auth.login', 'auth.token_refresh', 'auth.logout', 'auth.signup', 'auth.password_reset', 'auth.session_list',
]);

/**
 * `attributes.nature` of a mandate action that is not in the catalog.
 * `access` (catalog version 2) is the nature of `auth.login`,
 * `auth.token_refresh` and `auth.logout`.
 */
const IDENTITY_AGENT_ACTION_NATURES = freeze(['money_movement', 'commitment', 'setting_change', 'data_read', 'access']);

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

/**
 * `agent.mandate.reason` and `mandateConsumption.outcome` (besides `allowed`).
 * `agent_operations_suspended`: your emergency stop is on; `issuer_inactive`:
 * the agent publisher of the mandate (or of one of its ancestors) is inactive
 * at your account; `parent_not_active`: an ancestor of a delegated mandate is
 * revoked, expired, exhausted or not yet valid; `amount_not_allowed`: a
 * no-money mandate refuses a use with an amount.
 */
const IDENTITY_AGENT_MANDATE_REASON_CODES = freeze([
  'subject_mismatch', 'revoked', 'expired', 'not_yet_valid', 'exhausted', 'agent_mismatch', 'context_not_allowed',
  'recipient_not_allowed', 'currency_mismatch', 'per_transaction_limit', 'count_limit', 'total_limit', 'not_found',
  'action_not_allowed', 'tool_not_allowed', 'audience_mismatch', 'amount_missing', 'data_scope_not_allowed', 'instrument_not_allowed',
  'institution_not_allowed', 'action_per_transaction_limit', 'action_count_limit', 'action_total_limit', 'velocity_amount_limit',
  'velocity_count_limit', 'confirmation_required', 'body_not_bound', 'agent_operations_suspended', 'issuer_inactive', 'parent_not_active',
  'amount_not_allowed',
]);

/**
 * `mandateConsumption.skippedReason` (and `mandateReservation.skippedReason`):
 * why the mandate was not debited or held. `session_not_active` and
 * `session_binding_mismatch` answer a verify call with `sessionToken`;
 * `session_limit` and `catalog_version_unsupported` answer
 * `agents.openSession` (also as `session.reason`). `agent_operations_suspended`:
 * your emergency stop is on (the evidence is still produced).
 */
const IDENTITY_AGENT_CONSUMPTION_SKIP_REASONS = freeze([
  'consume_not_requested', 'mandate_not_provided', 'agent_not_verified', 'subject_ref_missing', 'replay_unprotected',
  'session_not_active', 'session_binding_mismatch', 'session_limit', 'catalog_version_unsupported', 'agent_operations_suspended',
]);

/**
 * `outcome` of `agents.commitReservation` / `agents.releaseReservation`.
 * `body_not_bound` is a mandate reason (the hold was not made), not a step
 * outcome. `currency_mismatch`, `action_mismatch`, `recipient_mismatch` and
 * `agent_key_mismatch` answer a commit that sent that field with a value other
 * than the hold's; the hold stays open.
 * `confirmation_required` (the hold asks for the user's confirmation and the
 * commit had none) and `confirmation_invalid` (the confirmation was not
 * accepted; why in `confirmationReason`) leave the hold open until it expires.
 * `confirmed` answers `agents.confirmReservation`: the user's confirmation was
 * verified and recorded on the hold, which stays open (an already confirmed
 * hold answers `confirmed` with `applied: false`).
 * `agent_operations_suspended` (emergency stop on), `issuer_inactive` and
 * `parent_not_active` (a delegated mandate's ancestor) leave the hold open:
 * nothing is confirmed or committed, releasing it still works.
 */
const IDENTITY_AGENT_RESERVATION_OUTCOMES = freeze([
  'committed', 'released', 'reservation_expired', 'reservation_committed', 'reservation_released', 'amount_mismatch', 'arguments_mismatch',
  'confirmation_required', 'confirmation_invalid', 'confirmed', 'currency_mismatch', 'action_mismatch', 'recipient_mismatch',
  'agent_key_mismatch', 'agent_operations_suspended', 'issuer_inactive', 'parent_not_active',
]);

/**
 * `releaseReason` of a hold. `mandate_revoked`: the mandate (or one of its
 * ancestors) was revoked, which releases its open holds at once.
 */
const IDENTITY_AGENT_RESERVATION_RELEASE_REASONS = freeze(['requested', 'expired', 'subject_erased', 'mandate_revoked']);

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
 * reason (`IDENTITY_AGENT_MANDATE_REASON_CODES`) follows. `body_not_bound`
 * (policy `strict`): a money movement or commitment by a verified agent whose
 * signature does not cover the request body. `agent_operations_suspended`:
 * your emergency stop is on; every preset then recommends `deny` with this
 * code alone.
 */
const IDENTITY_AGENT_RECOMMENDATION_REASON_CODES = freeze([
  'agent_proof_failed', 'agent_proof_missing', 'mandate_not_provided', 'mandate_refused', 'confirmation_required',
  'session_not_active', 'session_binding_mismatch', 'body_not_bound', 'agent_operations_suspended',
]);

/**
 * Stored status of an agent session (`status` filter of
 * `agentMandates.listSessions`). An active session past its expiry or idle
 * timeout reads `expired`.
 */
const IDENTITY_AGENT_SESSION_STATUSES = freeze(['active', 'ended', 'expired']);

/**
 * `session.status` of `agents.introspectSession` and of `agents.verify` with
 * `sessionToken`: the stored status, or `not_found` (an unknown token and
 * another merchant's token get the same answer).
 */
const IDENTITY_AGENT_SESSION_LOOKUP_STATUSES = freeze(['active', 'ended', 'expired', 'not_found']);

/** `endReason` of an agent session. */
const IDENTITY_AGENT_SESSION_END_REASONS = freeze([
  'logout', 'mandate_revoked', 'subject_erased', 'expired', 'idle_timeout', 'ended_by_merchant',
]);

/** `endReason` you can send to `agents.endSession` (default `logout`). */
const IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS = freeze(['logout', 'ended_by_merchant']);

/**
 * `session.binding`: whether the agent that signed this call opened the
 * session. `matched` only for a verified, replay-protected signature of the
 * same publisher and signing key.
 */
const IDENTITY_AGENT_SESSION_BINDINGS = freeze(['matched', 'issuer_mismatch', 'key_mismatch', 'proof_failed', 'proof_missing']);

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
  RECEIPT_NOT_FOUND: 'identity.agent_mandate.receipt_not_found',
  CONFIRMATION_KEY_INVALID_INPUT: 'identity.agent_confirmation_key.invalid_input',
  CONFIRMATION_KEY_ALREADY_REGISTERED: 'identity.agent_confirmation_key.already_registered',
  CONFIRMATION_KEY_RP_ID_NOT_REGISTERED: 'identity.agent_confirmation_key.rp_id_not_registered',
  CONFIRMATION_KEY_NOT_FOUND: 'identity.agent_confirmation_key.not_found',
  CONFIRMATION_KEY_INVALID_CURSOR: 'identity.agent_confirmation_key.invalid_cursor',
  CONFIRMATION_KEY_INVALID_STATUS_FILTER: 'identity.agent_confirmation_key.invalid_status_filter',
  VERIFICATION_INVALID_FILTER: 'identity.agent_verification.invalid_filter',
  VERIFICATION_INVALID_CURSOR: 'identity.agent_verification.invalid_cursor',
  VERIFICATION_NOT_FOUND: 'identity.agent_verification.not_found',
  SESSION_INVALID_INPUT: 'identity.agent_session.invalid_input',
  SESSION_INVALID_PAYLOAD: 'identity.agent_session.invalid_payload',
  SESSION_INVALID_TOKEN: 'identity.agent_session.invalid_token',
  SESSION_NOT_FOUND: 'identity.agent_session.not_found',
  SESSION_UNAVAILABLE: 'identity.agent_session.unavailable',
  SESSION_INVALID_CURSOR: 'identity.agent_session.invalid_cursor',
  SESSION_INVALID_STATUS_FILTER: 'identity.agent_session.invalid_status_filter',
  MANDATE_DELEGATION_REFUSED: 'identity.agent_mandate.delegation_refused',
  POLICY_INVALID_INPUT: 'identity.agent_policy.invalid_input',
  HISTORY_INVALID_INPUT: 'identity.agent_history.invalid_input',
  HISTORY_ISSUER_NOT_FOUND: 'identity.agent_history.issuer_not_found',
  REGISTRY_INVALID_INPUT: 'identity.agent_registry.invalid_input',
  ENDPOINT_DOMAIN_INVALID_INPUT: 'identity.agent_endpoint_domain.invalid_input',
  ENDPOINT_DOMAIN_LIMIT_REACHED: 'identity.agent_endpoint_domain.limit_reached',
  ENDPOINT_DOMAIN_NOT_FOUND: 'identity.agent_endpoint_domain.not_found',
  PUBLISHER_DIRECTORY_INVALID_INPUT: 'identity.agent_publisher_directory.invalid_input',
  PUBLISHER_DIRECTORY_NOT_FOUND: 'identity.agent_publisher_directory.not_found',
  PUBLISHER_DIRECTORY_NOT_ENABLED: 'identity.agent_publisher_directory.not_enabled',
  PUBLISHER_DIRECTORY_ENTRY_SUSPENDED: 'identity.agent_publisher_directory.entry_suspended',
  PUBLISHER_DIRECTORY_ISSUER_CONFLICT: 'identity.agent_publisher_directory.issuer_conflict',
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
    optional: [
      'mandateId', 'amount', 'currency', 'subjectRef', 'context', 'consume', 'reserve', 'reserveTtlSeconds', 'action', 'argumentsDigest',
      'sessionToken', 'include',
    ],
  }),
  commitAgentReservation: route('POST', `${AGENTS}/reservations/:reservationId/commit`, {
    required: ['idempotencyKey'],
    optional: ['amount', 'argumentsDigest', 'confirmation', 'currency', 'action', 'recipientRef', 'agentKeyId'],
  }),
  confirmAgentReservation: route('POST', `${AGENTS}/reservations/:reservationId/confirm`, {
    required: ['confirmation', 'idempotencyKey'],
  }),
  releaseAgentReservation: route('POST', `${AGENTS}/reservations/:reservationId/release`, { required: ['idempotencyKey'] }),
  createAgentReservationConfirmationChallenge: route('POST', `${AGENTS}/reservations/:reservationId/confirmation-challenge`, {
    optional: ['recipientDisplay'],
    optionalBody: true,
  }),
  getAgentReservationReceipt: route('GET', `${AGENTS}/reservations/:reservationId/receipt`),
  listAgentVerifications: route('GET', `${AGENTS}/verifications`, {
    query: ['limit', 'cursor', 'classification', 'mandateId', 'action', 'recommendation', 'sessionId', 'createdFrom', 'createdTo'],
  }),
  getAgentVerification: route('GET', `${AGENTS}/verifications/:verificationId`),
  getAgentPolicy: route('GET', `${AGENTS}/policy`),
  getAgentEmergencyStop: route('GET', `${AGENTS}/policy/emergency-stop`),
  setAgentEmergencyStop: route('PUT', `${AGENTS}/policy/emergency-stop`, { required: ['suspended'], optional: ['reason'] }),
  getAgentIssuerHistory: route('GET', `${AGENTS}/issuers/:issuerId/history`, { query: ['keyId'] }),
  listAgentEndpointDomains: route('GET', `${AGENTS}/endpoint-domains`),
  addAgentEndpointDomain: route('POST', `${AGENTS}/endpoint-domains`, { required: ['domain'] }),
  removeAgentEndpointDomain: route('DELETE', `${AGENTS}/endpoint-domains/:domainId`),
  listAgentPublisherDirectory: route('GET', `${AGENTS}/publisher-directory`),
  enableAgentPublisherDirectoryEntry: route('POST', `${AGENTS}/publisher-directory/:directoryId/enable`),
  disableAgentPublisherDirectoryEntry: route('DELETE', `${AGENTS}/publisher-directory/:directoryId`),
  openAgentSession: route('POST', `${AGENTS}/sessions`, {
    required: ['agentProof', 'surface', 'mandateId', 'subjectRef', 'idempotencyKey'],
    optional: ['ttlSeconds', 'idleTimeoutSeconds', 'context'],
  }),
  introspectAgentSession: route('POST', `${AGENTS}/sessions/introspect`, { required: ['sessionToken'], optional: ['agentProof'] }),
  refreshAgentSession: route('POST', `${AGENTS}/sessions/:sessionId/refresh`, { required: ['idempotencyKey'], optional: ['ttlSeconds'] }),
  endAgentSession: route('POST', `${AGENTS}/sessions/:sessionId/end`, { optional: ['endReason'] }),
  createAgentMandate: route('POST', MANDATES, {
    required: ['subject', 'agent', 'validUntil'],
    optional: [
      'limits', 'scope', 'validFrom', 'actions', 'tools', 'audience', 'velocity', 'confirmationAbove', 'integrity', 'delegation', 'confirmation',
    ],
  }),
  createAgentMandateConfirmationChallenge: route('POST', `${MANDATES}/confirmation-challenges`, {
    required: ['subject', 'agent', 'validUntil'],
    optional: ['limits', 'scope', 'validFrom', 'actions', 'tools', 'audience', 'velocity', 'confirmationAbove', 'integrity', 'delegation'],
  }),
  revokeAllAgentMandates: route('POST', `${MANDATES}/revoke-all`, { optional: ['subjectRef', 'issuerId', 'reason'] }),
  searchAgentMandates: route('POST', `${MANDATES}/search`, { required: ['subjectRef'], optional: ['status', 'issuerId', 'limit', 'cursor'] }),
  createAgentMandateDelegation: route('POST', `${MANDATES}/:mandateId/delegations`, {
    required: ['subject', 'agent', 'validUntil', 'agentProof', 'idempotencyKey'],
    optional: ['limits', 'scope', 'validFrom', 'actions', 'tools', 'audience', 'velocity', 'confirmationAbove', 'integrity', 'delegation'],
  }),
  getAgentMandateChain: route('GET', `${MANDATES}/:mandateId/chain`),
  getAgentMandate: route('GET', `${MANDATES}/:mandateId`),
  listAgentMandates: route('GET', MANDATES, { query: ['limit', 'cursor', 'status', 'parentMandateId'] }),
  listAgentMandateReservations: route('GET', `${MANDATES}/:mandateId/reservations`, { query: ['limit', 'cursor', 'status'] }),
  listAgentMandateSessions: route('GET', `${MANDATES}/:mandateId/sessions`, { query: ['limit', 'cursor', 'status'] }),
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
  IDENTITY_AGENT_VERIFY_INCLUDE_VALUES,
  IDENTITY_AGENT_TRUST_FIELDS,
  IDENTITY_AGENT_TRUST_PUBLISHER_STATES,
  IDENTITY_AGENT_TRUST_SESSION_STATUSES,
  IDENTITY_AGENT_HISTORY_FIELDS,
  IDENTITY_AGENT_ISSUER_HISTORY_FIELDS,
  IDENTITY_AGENT_VERIFY_CONTEXT_FIELDS,
  IDENTITY_AGENT_HTTP_SIGNATURE_FIELDS,
  IDENTITY_AGENT_MANDATE_CREATE_FIELDS,
  IDENTITY_AGENT_MANDATE_LIMITS_FIELDS,
  IDENTITY_AGENT_MANDATE_DELEGATION_FIELDS,
  IDENTITY_AGENT_DELEGATION_MIN_DEPTH,
  IDENTITY_AGENT_DELEGATION_MAX_DEPTH,
  IDENTITY_AGENT_DELEGATION_CREATE_FIELDS,
  IDENTITY_AGENT_DELEGATION_REFUSAL_REASONS,
  IDENTITY_AGENT_MANDATE_CHAIN_LINK_FIELDS,
  IDENTITY_AGENT_REVOKE_ALL_FIELDS,
  IDENTITY_AGENT_MANDATE_SEARCH_FIELDS,
  IDENTITY_AGENT_REVOKE_ALL_SELECTORS,
  IDENTITY_AGENT_REVOKE_ALL_RESULT_FIELDS,
  IDENTITY_AGENT_REVOKE_ALL_BATCH_LIMIT,
  IDENTITY_AGENT_EMERGENCY_STOP_FIELDS,
  IDENTITY_AGENT_ENDPOINT_DOMAIN_FIELDS,
  IDENTITY_AGENT_ENDPOINT_DOMAIN_MAX,
  IDENTITY_AGENT_ENDPOINT_DOMAIN_REJECTIONS,
  IDENTITY_AGENT_PUBLISHER_DIRECTORY_STATUSES,
  IDENTITY_AGENT_PUBLISHER_DIRECTORY_ENTRY_FIELDS,
  IDENTITY_AGENT_MANDATE_ACTION_FIELDS,
  IDENTITY_AGENT_MANDATE_INTEGRITY_FIELDS,
  IDENTITY_AGENT_RESERVATION_COMMIT_FIELDS,
  IDENTITY_AGENT_RESERVATION_CHALLENGE_FIELDS,
  IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_LENGTH,
  IDENTITY_AGENT_RECIPIENT_DISPLAY_MAX_DIGITS,
  IDENTITY_AGENT_CONFIRMATION_CONTEXT_FIELDS,
  IDENTITY_AGENT_CONFIRMATION_CONTEXT_TYPE,
  IDENTITY_AGENT_CONFIRMATION_CONTEXT_VERSION,
  IDENTITY_AGENT_CONFIRMATION_STATEMENT_FIELDS,
  IDENTITY_AGENT_RESERVATION_CONFIRM_FIELDS,
  IDENTITY_AGENT_RESERVATION_RELEASE_FIELDS,
  IDENTITY_AGENT_SESSION_OPEN_FIELDS,
  IDENTITY_AGENT_SESSION_OPEN_CONTEXT_FIELDS,
  IDENTITY_AGENT_SESSION_INTROSPECT_FIELDS,
  IDENTITY_AGENT_SESSION_REFRESH_FIELDS,
  IDENTITY_AGENT_SESSION_END_FIELDS,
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
  IDENTITY_AGENT_RESERVATION_RELEASE_REASONS,
  IDENTITY_AGENT_RESERVATION_STATUSES,
  IDENTITY_AGENT_CONFIRMATION_ALGORITHMS,
  IDENTITY_AGENT_CONFIRMATION_KEY_STATUSES,
  IDENTITY_AGENT_CONFIRMATION_REASON_CODES,
  IDENTITY_AGENT_RECOMMENDATION_DECISIONS,
  IDENTITY_AGENT_RECOMMENDATION_REASON_CODES,
  IDENTITY_AGENT_SESSION_STATUSES,
  IDENTITY_AGENT_SESSION_LOOKUP_STATUSES,
  IDENTITY_AGENT_SESSION_END_REASONS,
  IDENTITY_AGENT_SESSION_REQUESTED_END_REASONS,
  IDENTITY_AGENT_SESSION_BINDINGS,
  IDENTITY_AGENT_POLICY_PRESETS,
  IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS,
  IDENTITY_AGENT_CONTENT_DIGEST_REASON_CODES,
  IdentityAgentErrorCode,
  IDENTITY_ROUTES,
  isIdentityDeviceShared,
  identityLinkReasons,
};
