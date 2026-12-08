'use strict';

const { LunixiError, ConfigurationError } = require('../errors');
const { minor, decimalToMinor } = require('../money');
const { IDENTITY_AGENT_PRODUCT_CONTEXTS } = require('../identity/identity-values');

/**
 * Tool mappings: a declarative description of one tool of your MCP server (or
 * API operation) for the agent guard.
 *
 * A mapping says which action the tool performs (`action`, a code of the
 * action catalog such as `transfer.fast` or your own `custom:<name>`), what
 * kind of action it is (`kind`, stated by you: `money_movement`,
 * `commitment`, `setting_change` or `data_read`) and where the guard finds
 * the amount, the currency and the references in the tool arguments.
 *
 * Every reader ("accessor") is either a dotted path into the tool arguments
 * (`'amount'`, `'payment.amount'`, `'lines.0.amount'`) or a function
 * `(args, callContext) => value` (for values that come from your own
 * session, such as the customer id). A value read from the arguments comes
 * from the agent: it is checked here and a bad value refuses the call
 * (`AgentGuardArgumentError`, never a guess). Error messages name the
 * field, never its value.
 *
 * Amounts: `amountFormat: 'minor'` (default) reads a canonical minor-unit
 * string (`"12500"`); `amountFormat: 'decimal'` reads a decimal string
 * (`"125.00"`) and converts it exactly with the currency's exponent (string
 * and BigInt arithmetic, no floating point; more decimals than the currency
 * has are refused). A JSON number is never accepted as an amount.
 */

// The four kinds the ready policies have tables for. The catalog nature `access`
// (agent sessions, catalog version 2) is not a tool kind: sessions are opened and
// checked with `identity.agents.*Session` and the gate's `session` option.
const KINDS = Object.freeze(['money_movement', 'commitment', 'setting_change', 'data_read']);
const AMOUNT_FORMATS = Object.freeze(['minor', 'decimal']);
const TOOL_NAME = /^[A-Za-z0-9._:/-]{1,128}$/;
const ACTION_CODE = /^(?:[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,63}|custom:[a-z0-9][a-z0-9._-]{0,63})$/;
const PATH = /^[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
const CURRENCY = /^[A-Z]{3}$/;
// No leading or trailing whitespace, 1-256 characters (the reference rule of agents.verify).
const REFERENCE = /^[^\s].{0,254}[^\s]$|^[^\s]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_LOOKBACK_DAYS = 3660;

/** Readers a mapping can have, in the order they are read. */
const ACCESSOR_FIELDS = Object.freeze([
  'amount', 'currency', 'recipientRef', 'accountRef', 'instrumentRef', 'institutionRef', 'lookbackDays', 'subjectRef', 'mandateId',
]);
const MAPPING_FIELDS = Object.freeze(['toolName', 'action', 'kind', 'amountFormat', 'productContext', ...ACCESSOR_FIELDS]);
const REFERENCE_FIELDS = ['recipientRef', 'accountRef', 'instrumentRef', 'institutionRef', 'subjectRef'];
const MAPPING = Symbol('lunixi.agentToolMapping');

/**
 * A tool argument the agent sent cannot be used (missing, wrong type, not a
 * canonical amount, more decimals than the currency allows). The guard turns
 * it into a refusal with reason `arguments_invalid`. `field` names the
 * mapping field (`amount`, `currency`, `recipientRef` …), never the value.
 */
class AgentGuardArgumentError extends LunixiError {
  constructor(field, problem) {
    super(`The tool argument for ${field} ${problem}.`);
    this.field = field;
  }
}

function setupError(message) {
  return new ConfigurationError(`Agent tool mapping: ${message}`);
}

function checkAccessor(field, accessor) {
  if (typeof accessor === 'function') return accessor;
  if (typeof accessor !== 'string' || !PATH.test(accessor)) {
    throw setupError(`${field} must be a dotted path into the tool arguments or a function (args, callContext) => value.`);
  }
  if (accessor.split('.').some((segment) => FORBIDDEN_SEGMENTS.has(segment))) {
    throw setupError(`${field} must not read __proto__, prototype or constructor.`);
  }
  return accessor;
}

/**
 * Checks a mapping description and returns a frozen mapping.
 *
 * `spec`: `{ toolName, action, kind, amount?, amountFormat?, currency?,
 * recipientRef?, accountRef?, instrumentRef?, institutionRef?, lookbackDays?,
 * subjectRef?, mandateId?, productContext? }`. `toolName` is sent as the
 * verification context (a mandate's `tools` list is checked against it);
 * `productContext` is a constant (one of `IDENTITY_AGENT_PRODUCT_CONTEXTS`).
 * A `money_movement` mapping needs `amount` and `currency`; a decimal amount
 * needs `currency`.
 */
function defineAgentToolMapping(spec) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw setupError('the description must be an object.');
  const unknown = Object.keys(spec).filter((key) => !MAPPING_FIELDS.includes(key));
  if (unknown.length > 0) throw setupError(`unknown field(s) ${unknown.join(', ')}.`);
  if (typeof spec.toolName !== 'string' || !TOOL_NAME.test(spec.toolName)) {
    throw setupError('toolName must be 1-128 of A-Z a-z 0-9 . _ : / -.');
  }
  if (typeof spec.action !== 'string' || !ACTION_CODE.test(spec.action)) {
    throw setupError('action must be <family>.<type> (for example transfer.fast) or custom:<name>.');
  }
  if (!KINDS.includes(spec.kind)) throw setupError(`kind must be one of ${KINDS.join(', ')}.`);
  const amountFormat = spec.amountFormat === undefined ? 'minor' : spec.amountFormat;
  if (!AMOUNT_FORMATS.includes(amountFormat)) throw setupError('amountFormat must be minor or decimal.');
  if (spec.productContext !== undefined && !IDENTITY_AGENT_PRODUCT_CONTEXTS.includes(spec.productContext)) {
    throw setupError(`productContext must be one of ${IDENTITY_AGENT_PRODUCT_CONTEXTS.join(', ')}.`);
  }
  const mapping = { toolName: spec.toolName, action: spec.action, kind: spec.kind, amountFormat };
  if (spec.productContext !== undefined) mapping.productContext = spec.productContext;
  for (const field of ACCESSOR_FIELDS) {
    if (spec[field] !== undefined && spec[field] !== null) mapping[field] = checkAccessor(field, spec[field]);
  }
  if (spec.kind === 'money_movement' && (mapping.amount === undefined || mapping.currency === undefined)) {
    throw setupError('a money_movement tool needs amount and currency.');
  }
  if (mapping.amount !== undefined && mapping.currency === undefined) throw setupError('amount needs currency.');
  Object.defineProperty(mapping, MAPPING, { value: true });
  return Object.freeze(mapping);
}

/** A copy of `base` with some fields replaced (your tool name, your session's customer id, the mandate id …). */
function extendAgentToolMapping(base, overrides = {}) {
  if (!isAgentToolMapping(base)) throw setupError('extendAgentToolMapping needs a mapping made by defineAgentToolMapping.');
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) throw setupError('the overrides must be an object.');
  return defineAgentToolMapping({ ...base, ...overrides });
}

function isAgentToolMapping(value) {
  return Boolean(value && value[MAPPING] === true);
}

/** Own property at a dotted path; undefined when any step is missing. */
function readPath(args, path) {
  let current = args;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) return undefined;
      current = current[Number(segment)];
    } else {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
      current = current[segment];
    }
  }
  return current;
}

async function readAccessor(accessor, args, callContext) {
  if (accessor === undefined) return undefined;
  const value = typeof accessor === 'function' ? await accessor(args, callContext) : readPath(args, accessor);
  return value === null || value === '' ? undefined : value;
}

function checkReference(field, value) {
  if (typeof value !== 'string') throw new AgentGuardArgumentError(field, 'must be a string');
  if (!REFERENCE.test(value)) throw new AgentGuardArgumentError(field, 'must be 1-256 characters without leading or trailing whitespace');
  return value;
}

function checkCurrency(value) {
  if (typeof value !== 'string' || !CURRENCY.test(value)) throw new AgentGuardArgumentError('currency', 'must be a three-letter upper-case currency code');
  return value;
}

/**
 * The amount in minor units, exactly. `format` `minor`: a canonical minor-unit
 * string. `decimal`: a decimal string converted with the currency's exponent
 * (JPY 0, TRY 2, KWD 3 …); a fraction the currency cannot hold is refused,
 * nothing is rounded. Zero is refused (a tool moves a positive amount).
 */
function toMinorAmount(value, currency, format = 'minor') {
  if (typeof value !== 'string') throw new AgentGuardArgumentError('amount', 'must be a string (a JSON number is not accepted)');
  let text = value;
  if (format === 'decimal') {
    try {
      text = decimalToMinor(value, currency);
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
      throw new AgentGuardArgumentError('amount', 'must be an exact decimal string the currency can hold');
    }
  }
  try {
    return minor(text, 'amount');
  } catch (error) {
    if (!(error instanceof ConfigurationError)) throw error;
    throw new AgentGuardArgumentError('amount', format === 'decimal'
      ? 'must be a positive amount'
      : 'must be a positive canonical minor-unit string');
  }
}

function checkLookbackDays(value) {
  let days = value;
  if (typeof value === 'string' && /^(0|[1-9][0-9]{0,3})$/.test(value)) days = Number(value);
  if (!Number.isInteger(days) || days < 0 || days > MAX_LOOKBACK_DAYS) {
    throw new AgentGuardArgumentError('lookbackDays', `must be a whole number of days from 0 to ${MAX_LOOKBACK_DAYS}`);
  }
  return days;
}

/**
 * Reads one tool call through its mapping. Returns a frozen
 * `{ toolName, action, kind, productContext, amount, currency, recipientRef,
 * accountRef, instrumentRef, institutionRef, lookbackDays, subjectRef,
 * mandateId }` (a value that is not there is null). Throws
 * `AgentGuardArgumentError` for an argument that cannot be used.
 */
async function readAgentToolCall(mapping, args, callContext) {
  if (!isAgentToolMapping(mapping)) throw setupError('readAgentToolCall needs a mapping made by defineAgentToolMapping.');
  const raw = {};
  for (const field of ACCESSOR_FIELDS) raw[field] = await readAccessor(mapping[field], args, callContext);

  const call = {
    toolName: mapping.toolName,
    action: mapping.action,
    kind: mapping.kind,
    productContext: mapping.productContext ?? null,
    amount: null,
    currency: null,
    recipientRef: null,
    accountRef: null,
    instrumentRef: null,
    institutionRef: null,
    lookbackDays: null,
    subjectRef: null,
    mandateId: null,
  };
  if (raw.amount === undefined) {
    if (mapping.amount !== undefined && mapping.kind === 'money_movement') throw new AgentGuardArgumentError('amount', 'is required');
  } else {
    if (raw.currency === undefined) throw new AgentGuardArgumentError('currency', 'is required with an amount');
    call.currency = checkCurrency(raw.currency);
    call.amount = toMinorAmount(raw.amount, call.currency, mapping.amountFormat);
  }
  for (const field of REFERENCE_FIELDS) {
    if (raw[field] !== undefined) call[field] = checkReference(field, raw[field]);
  }
  if (raw.lookbackDays !== undefined) call.lookbackDays = checkLookbackDays(raw.lookbackDays);
  if (raw.mandateId !== undefined) {
    if (typeof raw.mandateId !== 'string' || !UUID.test(raw.mandateId.trim())) throw new AgentGuardArgumentError('mandateId', 'must be a UUID');
    call.mandateId = raw.mandateId.trim();
  }
  return Object.freeze(call);
}

// ── Ready mappings for Lunixi operations ────────────────────────────────────
//
// The argument names are those of the SDK method the tool calls, so a tool
// whose input schema mirrors the method can forward its arguments unchanged.
// The customer (`subjectRef`) and the mandate (`mandateId`) are not method
// arguments: add them with extendAgentToolMapping, ideally from your own
// authenticated session rather than from what the agent sent.

/** `client.payments.createIntent(request)`: `amount` (minor units), `currency`. */
const paymentToolMapping = defineAgentToolMapping({
  toolName: 'create_payment', action: 'payment.card', kind: 'money_movement', productContext: 'direct_api',
  amount: 'amount', currency: 'currency',
});

/** `client.wallet.payments.request(request)`: `amount`, `currency` (the payee is your wallet terminal). */
const walletPaymentToolMapping = defineAgentToolMapping({
  toolName: 'wallet_payment', action: 'payment.wallet', kind: 'money_movement',
  amount: 'amount', currency: 'currency',
});

/**
 * `client.wallet.transfers.initiateW2W(request)`: `amount`, `currency`,
 * recipient `destinationWalletNo` (or `destinationPhone` when no wallet
 * number is given), source account `sourceWalletAccountId`.
 */
const walletTransferToolMapping = defineAgentToolMapping({
  toolName: 'wallet_transfer', action: 'wallet.transfer', kind: 'money_movement',
  amount: 'amount', currency: 'currency',
  recipientRef: (args) => readPath(args, 'destinationWalletNo') ?? readPath(args, 'destinationPhone'),
  accountRef: 'sourceWalletAccountId',
});

/**
 * `client.wallet.transfers.initiateW2Iban(request)`: `amount`, `currency`,
 * recipient `iban`, source account `sourceWalletAccountId`.
 * `client.wallet.withdrawals.initiate(request)` takes the same names.
 */
const walletIbanPayoutToolMapping = defineAgentToolMapping({
  toolName: 'wallet_iban_payout', action: 'wallet.withdraw_iban', kind: 'money_movement',
  amount: 'amount', currency: 'currency', recipientRef: 'iban', accountRef: 'sourceWalletAccountId',
});

/** `client.wallet.topups.startCard(request)`: `amount`, `currency`, credited account `creditWalletAccountId`. */
const walletTopUpToolMapping = defineAgentToolMapping({
  toolName: 'wallet_top_up', action: 'wallet.top_up', kind: 'money_movement',
  amount: 'amount', currency: 'currency', accountRef: 'creditWalletAccountId',
});

/**
 * `client.payments.refund(intentId, amount, reason)`: `amount`. The refund
 * method takes the currency from the payment, so the tool must carry
 * `currency` too (the guard checks the amount against the mandate in that
 * currency), and an amount: a refund without one (the full remaining amount)
 * is refused by this mapping. The action is `custom:payment_refund`.
 */
const refundToolMapping = defineAgentToolMapping({
  toolName: 'refund_payment', action: 'custom:payment_refund', kind: 'money_movement', productContext: 'direct_api',
  amount: 'amount', currency: 'currency',
});

// ── Templates for banking tools ─────────────────────────────────────────────
//
// You fill in your own tool name and argument names (paths or functions);
// the action code and kind have a default you can change.

function template(name, defaults, required) {
  return function agentToolTemplate(spec) {
    if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw setupError(`${name} needs an object.`);
    for (const field of ['toolName', ...required]) {
      if (spec[field] === undefined || spec[field] === null) throw setupError(`${name} needs ${field}.`);
    }
    return defineAgentToolMapping({ ...defaults, ...spec });
  };
}

/** Money transfer (`transfer.fast` by default; `transfer.eft`, `transfer.swift` …): `amount`, `currency`, `recipientRef` required. */
const bankTransferToolTemplate = template('bankTransferToolTemplate',
  { action: 'transfer.fast', kind: 'money_movement' }, ['amount', 'currency', 'recipientRef']);

/** Card setting (`card.usage_settings_change` by default; `card.limit_change`, `card.status_change` …): `instrumentRef` (the card) required. */
const cardSettingToolTemplate = template('cardSettingToolTemplate',
  { action: 'card.usage_settings_change', kind: 'setting_change' }, ['instrumentRef']);

/** Loan (`loan.drawdown` by default; `loan.application` …): `amount`, `currency` required. */
const loanToolTemplate = template('loanToolTemplate',
  { action: 'loan.drawdown', kind: 'commitment' }, ['amount', 'currency']);

/** Investment order (`investment.fund_trade` by default; `investment.equity_trade` …): `amount`, `currency`, `instrumentRef` required. */
const investmentOrderToolTemplate = template('investmentOrderToolTemplate',
  { action: 'investment.fund_trade', kind: 'money_movement' }, ['amount', 'currency', 'instrumentRef']);

/** Account read (`account.transactions_read` by default; `account.balance_read` …): `accountRef` required, `lookbackDays` optional. */
const accountReadToolTemplate = template('accountReadToolTemplate',
  { action: 'account.transactions_read', kind: 'data_read' }, ['accountRef']);

module.exports = {
  AGENT_TOOL_KINDS: KINDS,
  AGENT_TOOL_AMOUNT_FORMATS: AMOUNT_FORMATS,
  AgentGuardArgumentError,
  defineAgentToolMapping,
  extendAgentToolMapping,
  isAgentToolMapping,
  readAgentToolCall,
  toMinorAmount,
  paymentToolMapping,
  walletPaymentToolMapping,
  walletTransferToolMapping,
  walletIbanPayoutToolMapping,
  walletTopUpToolMapping,
  refundToolMapping,
  bankTransferToolTemplate,
  cardSettingToolTemplate,
  loanToolTemplate,
  investmentOrderToolTemplate,
  accountReadToolTemplate,
};
