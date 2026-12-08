'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const {
  ConfigurationError, agentGuardPolicies, defineAgentToolMapping,
} = require('./sdk');

/**
 * Configuration of the agent MCP gate: loading (`.json`, or `.js` / `.cjs`
 * for function accessors), checking (every problem is reported with the
 * field it concerns, never with a value) and the effective tool table.
 */

const KIB = 1024;
const MIB = 1024 * KIB;

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PATH = '/mcp';
const DEFAULT_SUBJECT_HEADER = 'lunixi-subject-ref';
const DEFAULT_MANDATE_HEADER = 'lunixi-mandate-id';
const DEFAULT_SESSION_HEADER = 'lunixi-agent-session';
const DEFAULT_FORWARDED_HOST_HEADER = 'x-forwarded-host';
const DEFAULT_INHERIT_ENV = Object.freeze(['PATH', 'HOME', 'LANG', 'TZ', 'TMPDIR', 'SYSTEMROOT']);

/** name → [min, max, default] */
const TIMEOUTS = Object.freeze({
  headersMs: [1000, 120000, 15000],
  requestMs: [1000, 600000, 30000],
  keepAliveMs: [100, 120000, 5000],
  upstreamHeadersMs: [100, 600000, 30000],
  toolCallMs: [100, 900000, 120000],
  verifyMs: [1000, 120000, 15000],
  shutdownMs: [0, 120000, 10000],
});
const LIMITS = Object.freeze({
  maxBodyBytes: [KIB, 16 * MIB, MIB],
  maxHeaderBytes: [KIB, 64 * KIB, 16 * KIB],
  maxResultBytes: [KIB, 64 * MIB, 8 * MIB],
});

const TOP_LEVEL_FIELDS = new Set([
  'listen', 'publicAuthority', 'trustedProxy', 'allowedOrigins', 'upstream', 'policy', 'failOpenFor',
  'reserveTtlSeconds', 'customer', 'requestId', 'tools', 'filterToolsList', 'forwardRequestHeaders',
  'forwardResponseHeaders', 'timeouts', 'limits', 'session', 'requireBodyBound',
]);
const TOOL_FIELDS = new Set([
  'action', 'kind', 'amount', 'amountFormat', 'currency', 'recipientRef', 'accountRef', 'instrumentRef',
  'institutionRef', 'lookbackDays', 'productContext', 'subjectRef', 'mandateId',
]);
const ARGUMENT_FIELDS = ['amount', 'currency', 'recipientRef', 'accountRef', 'instrumentRef', 'institutionRef', 'lookbackDays'];

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const ARGUMENT_PATH = /^[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
const AUTHORITY = /^(?:(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?$/;
const ORIGIN = /^https?:\/\/[^/?#\s]+$/;
// Headers an HTTP upstream always receives: the agent session header cannot be one of them.
const UPSTREAM_REQUEST_HEADERS = new Set(['accept', 'content-type', 'last-event-id']);
const HOP_BY_HOP = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'upgrade', 'te', 'trailer', 'proxy-connection']);

/** One or more problems in a configuration. `issues` lists `{ field, problem }`. */
class AgentMcpGateConfigError extends ConfigurationError {
  constructor(issues) {
    super(`Agent MCP gate configuration is invalid:\n${issues.map((issue) => `  - ${issue.field}: ${issue.problem}`).join('\n')}`);
    this.issues = Object.freeze(issues.map((issue) => Object.freeze({ ...issue })));
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ownKeys(object) {
  return Object.keys(object).filter((key) => !key.startsWith('$comment'));
}

function isLoopbackHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/** Reads a configuration file: `.json`, or a `.js` / `.cjs` module exporting the object. */
function loadAgentMcpGateConfig(file) {
  if (typeof file !== 'string' || file.trim() === '') throw new AgentMcpGateConfigError([{ field: 'file', problem: 'a configuration file path is required' }]);
  const full = path.resolve(file);
  const extension = path.extname(full).toLowerCase();
  if (extension === '.js' || extension === '.cjs') {
    try {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      const loaded = require(full);
      return loaded && loaded.__esModule && loaded.default ? loaded.default : loaded;
    } catch (error) {
      throw new AgentMcpGateConfigError([{ field: 'file', problem: `the module cannot be loaded (${error && error.code ? error.code : 'error'})` }]);
    }
  }
  if (extension !== '.json') throw new AgentMcpGateConfigError([{ field: 'file', problem: 'must be a .json, .js or .cjs file' }]);
  let text;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch (error) {
    throw new AgentMcpGateConfigError([{ field: 'file', problem: `cannot be read (${error && error.code ? error.code : 'error'})` }]);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AgentMcpGateConfigError([{ field: 'file', problem: 'is not valid JSON' }]);
  }
}

/**
 * Checks a configuration object and returns the effective, frozen settings.
 * Environment variables are not read here (see `readGateSecrets`), so a
 * configuration can be checked on a machine without the secrets.
 */
function checkAgentMcpGateConfig(config) {
  const issues = [];
  const issue = (field, problem) => { issues.push({ field, problem }); };

  if (!isPlainObject(config)) throw new AgentMcpGateConfigError([{ field: 'config', problem: 'must be an object' }]);
  for (const key of ownKeys(config)) if (!TOP_LEVEL_FIELDS.has(key)) issue(key, 'is not a known field');

  const listen = checkListen(config.listen, issue);
  const publicAuthorities = checkPublicAuthority(config.publicAuthority, issue);
  const trustedProxy = checkTrustedProxy(config.trustedProxy, issue);
  const allowedOrigins = checkStringList(config.allowedOrigins, 'allowedOrigins', issue, (value) => ORIGIN.test(value), 'must list origins such as https://app.example.com')
    .map((origin) => origin.toLowerCase());
  const upstream = checkUpstream(config.upstream, issue);
  const policy = checkPolicy(config.policy, issue);
  const failOpenFor = checkFailOpen(config.failOpenFor, issue);
  const reserveTtlSeconds = checkInteger(config.reserveTtlSeconds, 'reserveTtlSeconds', 10, 900, undefined, issue);
  const customer = checkCustomer(config.customer, issue);
  const requestId = config.requestId === undefined ? null : checkSource(config.requestId, 'requestId', issue);
  const timeouts = checkNumbers(config.timeouts, 'timeouts', TIMEOUTS, issue);
  const limits = checkNumbers(config.limits, 'limits', LIMITS, issue);
  const filterToolsList = config.filterToolsList === undefined ? true : config.filterToolsList;
  if (typeof filterToolsList !== 'boolean') issue('filterToolsList', 'must be true or false');
  const forwardRequestHeaders = checkHeaderNames(config.forwardRequestHeaders, 'forwardRequestHeaders', issue);
  const forwardResponseHeaders = checkHeaderNames(config.forwardResponseHeaders, 'forwardResponseHeaders', issue);
  if (upstream && upstream.type === 'http') {
    for (const name of forwardRequestHeaders) {
      if (upstream.headers.some((header) => header.name === name)) issue('forwardRequestHeaders', `${name} is also set by upstream.headers`);
    }
  }
  const tools = checkTools(config.tools, customer, issue);
  const session = checkSession(config.session, issue);
  const requireBodyBound = checkRequireBodyBound(config.requireBodyBound, issue);
  if (session && forwardRequestHeaders.includes(session.header)) {
    issue('forwardRequestHeaders', `${session.header} is the agent session header: it is never forwarded to the upstream`);
  }

  if (timeouts.headersMs > timeouts.requestMs) issue('timeouts.headersMs', 'must not be larger than timeouts.requestMs');
  const ttl = reserveTtlSeconds === undefined ? 300 : reserveTtlSeconds;
  if (timeouts.toolCallMs + timeouts.verifyMs > ttl * 1000) {
    issue('timeouts.toolCallMs', `with timeouts.verifyMs must fit in the hold lifetime (reserveTtlSeconds, ${ttl} s): a hold must not expire while its call is still running`);
  }

  if (issues.length > 0) throw new AgentMcpGateConfigError(issues);
  return Object.freeze({
    listen,
    publicAuthorities,
    trustedProxy,
    allowedOrigins: Object.freeze(allowedOrigins),
    upstream,
    policy,
    failOpenFor,
    reserveTtlSeconds,
    customer,
    requestId,
    tools,
    filterToolsList,
    forwardRequestHeaders,
    forwardResponseHeaders,
    timeouts,
    limits,
    session,
    // Only when configured, so that a configuration without it gives the same settings as before.
    ...(requireBodyBound === undefined ? {} : { requireBodyBound }),
  });
}

/**
 * `requireBodyBound`: true | false | "auto". `true` refuses every tool call
 * whose verification does not say `bodyBound: true` (the agent's signature
 * covers the request body, and the gate always sends the body digest);
 * `"auto"` does so under the strict policy for money movements and
 * commitments. Not given: as before.
 */
function checkRequireBodyBound(value, issue) {
  if (value === undefined) return undefined;
  if (value !== true && value !== false && value !== 'auto') {
    issue('requireBodyBound', 'must be true, false or "auto"');
    return undefined;
  }
  return value;
}

/**
 * `session`: `{ header?: string (default lunixi-agent-session), required?: boolean (default false) }`.
 * The token is read from that request header, sent as `sessionToken` with the
 * verification of the call and never logged or forwarded to the upstream.
 */
function checkSession(value, issue) {
  if (value === undefined) return null;
  if (!isPlainObject(value)) {
    issue('session', `must be an object: { "header": "${DEFAULT_SESSION_HEADER}", "required": true }`);
    return null;
  }
  for (const key of ownKeys(value)) if (!['header', 'required'].includes(key)) issue(`session.${key}`, 'is not a known field');
  const header = value.header === undefined ? DEFAULT_SESSION_HEADER : value.header;
  let name = DEFAULT_SESSION_HEADER;
  if (typeof header !== 'string' || !HEADER_NAME.test(header)) {
    issue('session.header', 'must be a header name');
  } else {
    name = header.toLowerCase();
    if (HOP_BY_HOP.has(name) || UPSTREAM_REQUEST_HEADERS.has(name) || name.startsWith('mcp-')) {
      issue('session.header', 'cannot be a transport header (it would reach the upstream)');
    }
  }
  const required = value.required === undefined ? false : value.required;
  if (typeof required !== 'boolean') issue('session.required', 'must be true or false');
  return Object.freeze({ header: name, required: required === true });
}

function checkListen(value, issue) {
  if (!isPlainObject(value)) {
    issue('listen', 'is required: { "port": 8931 } (host defaults to 127.0.0.1, path to /mcp)');
    return Object.freeze({ host: DEFAULT_HOST, port: 0, path: DEFAULT_PATH });
  }
  for (const key of ownKeys(value)) if (!['host', 'port', 'path'].includes(key)) issue(`listen.${key}`, 'is not a known field');
  const host = value.host === undefined ? DEFAULT_HOST : value.host;
  if (typeof host !== 'string' || (net.isIP(host) === 0 && host !== 'localhost')) issue('listen.host', 'must be an IP address or localhost');
  const port = value.port;
  if (!Number.isInteger(port) || port < 0 || port > 65535) issue('listen.port', 'is required: an integer from 0 to 65535');
  const route = value.path === undefined ? DEFAULT_PATH : value.path;
  if (typeof route !== 'string' || !/^\/[A-Za-z0-9._~\-/]*$/.test(route)) issue('listen.path', 'must be a path such as /mcp');
  return Object.freeze({ host, port, path: route });
}

function checkPublicAuthority(value, issue) {
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list) || list.length === 0) {
    issue('publicAuthority', 'is required: the host (and port) agents address and sign, for example mcp.shop.example.com');
    return Object.freeze([]);
  }
  const out = [];
  list.forEach((entry, index) => {
    const field = Array.isArray(value) ? `publicAuthority[${index}]` : 'publicAuthority';
    if (typeof entry !== 'string' || !AUTHORITY.test(entry.trim().toLowerCase())) {
      issue(field, 'must be a host name with an optional port, without scheme or path');
      return;
    }
    out.push(entry.trim().toLowerCase());
  });
  return Object.freeze(out);
}

function checkTrustedProxy(value, issue) {
  if (value === undefined) return null;
  if (!isPlainObject(value)) {
    issue('trustedProxy', 'must be an object: { "addresses": ["10.0.0.5"], "hostHeader": "x-forwarded-host" }');
    return null;
  }
  for (const key of ownKeys(value)) if (!['addresses', 'hostHeader'].includes(key)) issue(`trustedProxy.${key}`, 'is not a known field');
  const addresses = checkStringList(value.addresses, 'trustedProxy.addresses', issue, (entry) => net.isIP(entry) !== 0, 'must list the IP addresses of your proxy');
  if (addresses.length === 0) issue('trustedProxy.addresses', 'must list at least one IP address');
  const hostHeader = value.hostHeader === undefined ? DEFAULT_FORWARDED_HOST_HEADER : value.hostHeader;
  if (typeof hostHeader !== 'string' || !HEADER_NAME.test(hostHeader)) issue('trustedProxy.hostHeader', 'must be a header name');
  return Object.freeze({ addresses: Object.freeze(addresses), hostHeader: String(hostHeader).toLowerCase() });
}

function checkStringList(value, field, issue, test, problem) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issue(field, 'must be a list');
    return [];
  }
  const out = [];
  value.forEach((entry, index) => {
    if (typeof entry !== 'string' || !test(entry)) issue(`${field}[${index}]`, problem);
    else out.push(entry);
  });
  return out;
}

function checkHeaderNames(value, field, issue) {
  const names = checkStringList(value, field, issue, (entry) => HEADER_NAME.test(entry), 'must be a header name')
    .map((name) => name.toLowerCase());
  names.forEach((name, index) => {
    if (HOP_BY_HOP.has(name)) issue(`${field}[${index}]`, 'cannot be forwarded');
  });
  return Object.freeze(names);
}

/** `{ fromEnv: NAME }`: a secret is always read from the environment, never written in the file. */
function checkEnvReference(value, field, issue) {
  if (!isPlainObject(value) || typeof value.fromEnv !== 'string' || ownKeys(value).length !== 1) {
    issue(field, 'must be { "fromEnv": "VARIABLE_NAME" }; values are never written in the configuration');
    return null;
  }
  if (!ENV_NAME.test(value.fromEnv)) {
    issue(field, 'fromEnv must be an environment variable name');
    return null;
  }
  if (value.fromEnv.toUpperCase().startsWith('LUNIXI_')) {
    issue(field, 'must not pass a LUNIXI_ variable to the upstream server');
    return null;
  }
  return value.fromEnv;
}

function checkUpstream(value, issue) {
  if (!isPlainObject(value)) {
    issue('upstream', 'is required: { "type": "http", "url": … } or { "type": "stdio", "command": … }');
    return null;
  }
  if (value.type === 'http') return checkHttpUpstream(value, issue);
  if (value.type === 'stdio') return checkStdioUpstream(value, issue);
  issue('upstream.type', 'must be http or stdio');
  return null;
}

function checkHttpUpstream(value, issue) {
  for (const key of ownKeys(value)) if (!['type', 'url', 'headers', 'allowPlainHttp'].includes(key)) issue(`upstream.${key}`, 'is not a known field');
  let url = null;
  try {
    url = typeof value.url === 'string' ? new URL(value.url) : null;
  } catch {
    url = null;
  }
  const allowPlainHttp = value.allowPlainHttp === undefined ? false : value.allowPlainHttp;
  if (typeof allowPlainHttp !== 'boolean') issue('upstream.allowPlainHttp', 'must be true or false');
  if (!url || !['https:', 'http:'].includes(url.protocol)) {
    issue('upstream.url', 'must be the http(s) URL of the upstream MCP endpoint');
  } else {
    if (url.username || url.password) issue('upstream.url', 'must not carry credentials; use upstream.headers with fromEnv');
    if (url.search) issue('upstream.url', 'must not carry a query; put secrets in upstream.headers with fromEnv');
    if (url.hash) issue('upstream.url', 'must not carry a fragment');
    if (url.protocol === 'http:' && !isLoopbackHost(url.hostname) && allowPlainHttp !== true) {
      issue('upstream.url', 'must use https unless the upstream is on this machine (or allowPlainHttp is true)');
    }
  }
  const headers = [];
  if (value.headers !== undefined) {
    if (!isPlainObject(value.headers)) {
      issue('upstream.headers', 'must be an object of header name → { "fromEnv": "VARIABLE_NAME" }');
    } else {
      for (const name of ownKeys(value.headers)) {
        const field = `upstream.headers.${name}`;
        if (!HEADER_NAME.test(name) || HOP_BY_HOP.has(name.toLowerCase())) {
          issue(field, 'is not a header name the gate can set');
          continue;
        }
        const env = checkEnvReference(value.headers[name], field, issue);
        if (env) headers.push(Object.freeze({ name: name.toLowerCase(), env }));
      }
    }
  }
  return Object.freeze({
    type: 'http',
    url: url ? url.href : null,
    displayUrl: url ? `${url.origin}${url.pathname}` : null,
    headers: Object.freeze(headers),
  });
}

function checkStdioUpstream(value, issue) {
  for (const key of ownKeys(value)) {
    if (!['type', 'command', 'args', 'cwd', 'env', 'inheritEnv', 'stderr'].includes(key)) issue(`upstream.${key}`, 'is not a known field');
  }
  if (typeof value.command !== 'string' || value.command.trim() === '') issue('upstream.command', 'is required: the program that starts the upstream MCP server');
  const args = value.args === undefined ? [] : value.args;
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) issue('upstream.args', 'must be a list of strings');
  if (value.cwd !== undefined && (typeof value.cwd !== 'string' || value.cwd === '')) issue('upstream.cwd', 'must be a directory path');
  const env = [];
  if (value.env !== undefined) {
    if (!isPlainObject(value.env)) {
      issue('upstream.env', 'must be an object of variable name → { "fromEnv": "VARIABLE_NAME" }');
    } else {
      for (const name of ownKeys(value.env)) {
        const field = `upstream.env.${name}`;
        if (!ENV_NAME.test(name)) {
          issue(field, 'is not an environment variable name');
          continue;
        }
        const from = checkEnvReference(value.env[name], field, issue);
        if (from) env.push(Object.freeze({ name, env: from }));
      }
    }
  }
  const inheritEnv = value.inheritEnv === undefined
    ? [...DEFAULT_INHERIT_ENV]
    : checkStringList(value.inheritEnv, 'upstream.inheritEnv', issue, (entry) => ENV_NAME.test(entry), 'must be an environment variable name');
  inheritEnv.forEach((name, index) => {
    if (name.toUpperCase().startsWith('LUNIXI_')) issue(`upstream.inheritEnv[${index}]`, 'must not pass a LUNIXI_ variable to the upstream server');
  });
  const stderr = value.stderr === undefined ? 'inherit' : value.stderr;
  if (!['inherit', 'ignore'].includes(stderr)) issue('upstream.stderr', 'must be inherit or ignore');
  return Object.freeze({
    type: 'stdio',
    command: typeof value.command === 'string' ? value.command : '',
    args: Object.freeze(Array.isArray(args) ? [...args] : []),
    cwd: value.cwd,
    env: Object.freeze(env),
    inheritEnv: Object.freeze(inheritEnv),
    stderr,
  });
}

function checkPolicy(value, issue) {
  if (typeof value === 'function') return Object.freeze({ name: 'custom', value });
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(agentGuardPolicies, value)) return Object.freeze({ name: value, value });
  issue('policy', 'is required: strict, balanced or observe (or a function in a .js configuration); there is no default');
  return null;
}

function checkFailOpen(value, issue) {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value) || value.some((kind) => kind !== 'data_read')) {
    issue('failOpenFor', 'can only be [] or ["data_read"]');
    return Object.freeze([]);
  }
  return Object.freeze([...new Set(value)]);
}

function checkInteger(value, field, min, max, fallback, issue) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    issue(field, `must be an integer from ${min} to ${max}`);
    return fallback;
  }
  return value;
}

function checkNumbers(value, field, table, issue) {
  const out = {};
  if (value !== undefined && !isPlainObject(value)) issue(field, 'must be an object');
  const given = isPlainObject(value) ? value : {};
  for (const key of ownKeys(given)) if (!Object.prototype.hasOwnProperty.call(table, key)) issue(`${field}.${key}`, 'is not a known field');
  for (const [key, [min, max, fallback]] of Object.entries(table)) {
    out[key] = checkInteger(given[key], `${field}.${key}`, min, max, fallback, issue);
  }
  return Object.freeze(out);
}

function checkArgumentPath(value, field, issue) {
  if (typeof value !== 'string' || !ARGUMENT_PATH.test(value) || value.split('.').some((segment) => FORBIDDEN_SEGMENTS.has(segment))) {
    issue(field, 'must be a dotted path into the tool arguments (for example payment.amount)');
    return false;
  }
  return true;
}

/**
 * Where a value (customer, mandate, request id) comes from:
 * `{ "header": "name" }`, `{ "argument": "path" }`, `{ "meta": "key" }`
 * (a key of the call's `_meta`) or, in a .js configuration, a function
 * `(args, callContext) => value`.
 */
function checkSource(value, field, issue) {
  if (typeof value === 'function') return Object.freeze({ type: 'function', fn: value, label: 'function' });
  if (!isPlainObject(value) || ownKeys(value).length !== 1) {
    issue(field, 'must be { "header": … }, { "argument": … } or { "meta": … }');
    return null;
  }
  if (typeof value.header === 'string') {
    if (!HEADER_NAME.test(value.header)) {
      issue(`${field}.header`, 'must be a header name');
      return null;
    }
    return Object.freeze({ type: 'header', name: value.header.toLowerCase(), label: `header ${value.header.toLowerCase()}` });
  }
  if (typeof value.argument === 'string') {
    if (!checkArgumentPath(value.argument, `${field}.argument`, issue)) return null;
    return Object.freeze({ type: 'argument', name: value.argument, label: `argument ${value.argument}` });
  }
  if (typeof value.meta === 'string') {
    if (value.meta === '' || value.meta.length > 256 || FORBIDDEN_SEGMENTS.has(value.meta)) {
      issue(`${field}.meta`, 'must be a _meta key of 1-256 characters');
      return null;
    }
    return Object.freeze({ type: 'meta', name: value.meta, label: `_meta ${value.meta}` });
  }
  issue(field, 'must be { "header": … }, { "argument": … } or { "meta": … }');
  return null;
}

function checkSources(value, field, fallback, issue) {
  if (value === undefined) return fallback;
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0) {
    issue(field, 'must name at least one source');
    return fallback;
  }
  const out = list.map((entry, index) => checkSource(entry, Array.isArray(value) ? `${field}[${index}]` : field, issue)).filter(Boolean);
  return Object.freeze(out);
}

function checkCustomer(value, issue) {
  const defaults = {
    subjectRef: Object.freeze([Object.freeze({ type: 'header', name: DEFAULT_SUBJECT_HEADER, label: `header ${DEFAULT_SUBJECT_HEADER}` })]),
    mandateId: Object.freeze([Object.freeze({ type: 'header', name: DEFAULT_MANDATE_HEADER, label: `header ${DEFAULT_MANDATE_HEADER}` })]),
  };
  if (value === undefined) return Object.freeze(defaults);
  if (!isPlainObject(value)) {
    issue('customer', 'must be an object: { "subjectRef": …, "mandateId": … }');
    return Object.freeze(defaults);
  }
  for (const key of ownKeys(value)) if (!['subjectRef', 'mandateId'].includes(key)) issue(`customer.${key}`, 'is not a known field');
  return Object.freeze({
    subjectRef: checkSources(value.subjectRef, 'customer.subjectRef', defaults.subjectRef, issue),
    mandateId: checkSources(value.mandateId, 'customer.mandateId', defaults.mandateId, issue),
  });
}

/** Own property at a dotted path; undefined when any step is missing. */
function readPath(value, dotted) {
  let current = value;
  for (const segment of dotted.split('.')) {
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

/** A header value: a string, or the list as received when the header was repeated (which a mapping then refuses). */
function headerValue(headers, name) {
  if (!headers) return undefined;
  const value = headers[name];
  if (Array.isArray(value)) return value.length === 1 ? value[0] : value;
  return value;
}

/** The value of the first source that has one. */
async function readSources(sources, args, callContext) {
  for (const source of sources) {
    let value;
    if (source.type === 'header') value = headerValue(callContext.headers, source.name);
    else if (source.type === 'argument') value = readPath(args, source.name);
    else if (source.type === 'meta') value = callContext.meta && Object.prototype.hasOwnProperty.call(callContext.meta, source.name) ? callContext.meta[source.name] : undefined;
    else value = await source.fn(args, callContext);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function checkTools(value, customer, issue) {
  const tools = new Map();
  if (!isPlainObject(value) || ownKeys(value).length === 0) {
    issue('tools', 'is required: at least one tool mapping (tools that are not listed are refused)');
    return tools;
  }
  for (const toolName of ownKeys(value)) {
    const field = `tools.${toolName}`;
    const entry = value[toolName];
    if (!isPlainObject(entry)) {
      issue(field, 'must be an object with action and kind');
      continue;
    }
    const unknown = ownKeys(entry).filter((key) => !TOOL_FIELDS.has(key));
    if (unknown.length > 0) {
      unknown.forEach((key) => issue(`${field}.${key}`, 'is not a known field'));
      continue;
    }
    if (entry.kind === undefined) {
      issue(`${field}.kind`, 'is required: money_movement, commitment, setting_change or data_read');
      continue;
    }
    let ok = true;
    for (const key of ARGUMENT_FIELDS) {
      if (entry[key] !== undefined && typeof entry[key] !== 'function' && !checkArgumentPath(entry[key], `${field}.${key}`, issue)) ok = false;
    }
    const subjectSources = checkSources(entry.subjectRef, `${field}.subjectRef`, customer.subjectRef, issue);
    const mandateSources = checkSources(entry.mandateId, `${field}.mandateId`, customer.mandateId, issue);
    if (!ok) continue;
    const spec = { toolName, subjectRef: (args, callContext) => readSources(subjectSources, args, callContext), mandateId: (args, callContext) => readSources(mandateSources, args, callContext) };
    for (const key of ['action', 'kind', 'amountFormat', 'productContext', ...ARGUMENT_FIELDS]) {
      if (entry[key] !== undefined) spec[key] = entry[key];
    }
    try {
      const mapping = defineAgentToolMapping(spec);
      tools.set(toolName, Object.freeze({
        name: toolName,
        mapping,
        describe: Object.freeze({
          action: mapping.action,
          kind: mapping.kind,
          amount: entry.amount === undefined ? null : `${typeof entry.amount === 'function' ? 'function' : entry.amount} (${mapping.amountFormat})`,
          currency: entry.currency === undefined ? null : (typeof entry.currency === 'function' ? 'function' : entry.currency),
          references: ['recipientRef', 'accountRef', 'instrumentRef', 'institutionRef', 'lookbackDays']
            .filter((key) => entry[key] !== undefined)
            .map((key) => `${key}=${typeof entry[key] === 'function' ? 'function' : entry[key]}`),
          subjectRef: subjectSources.map((source) => source.label),
          mandateId: mandateSources.map((source) => source.label),
        }),
      }));
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
      issue(field, error.message.replace(/^Agent tool mapping: /, ''));
    }
  }
  return tools;
}

/**
 * The secrets a running gate needs, read from the environment once:
 * upstream headers or child variables, and the Lunixi credentials (unless a
 * client is passed in). Missing variables are reported by name.
 */
function readGateSecrets(settings, env, { needLunixi }) {
  const issues = [];
  const read = (name, field) => {
    const value = env[name];
    if (typeof value !== 'string' || value === '') {
      issues.push({ field, problem: `environment variable ${name} is not set` });
      return null;
    }
    if (/[\r\n]/.test(value)) {
      issues.push({ field, problem: `environment variable ${name} contains a line break` });
      return null;
    }
    return value;
  };
  const upstreamHeaders = [];
  const childEnv = {};
  if (settings.upstream.type === 'http') {
    for (const header of settings.upstream.headers) {
      const value = read(header.env, `upstream.headers.${header.name}`);
      if (value !== null) upstreamHeaders.push([header.name, value]);
    }
  } else {
    for (const name of settings.upstream.inheritEnv) {
      if (typeof env[name] === 'string') childEnv[name] = env[name];
    }
    for (const entry of settings.upstream.env) {
      const value = read(entry.env, `upstream.env.${entry.name}`);
      if (value !== null) childEnv[entry.name] = value;
    }
  }
  let lunixi = null;
  if (needLunixi) {
    const keyId = read('LUNIXI_KEY_ID', 'lunixi');
    let privateKey = null;
    if (typeof env.LUNIXI_PRIVATE_KEY_PATH === 'string' && env.LUNIXI_PRIVATE_KEY_PATH !== '') {
      try {
        privateKey = fs.readFileSync(env.LUNIXI_PRIVATE_KEY_PATH, 'utf8');
      } catch (error) {
        issues.push({ field: 'lunixi', problem: `the file named by LUNIXI_PRIVATE_KEY_PATH cannot be read (${error && error.code ? error.code : 'error'})` });
      }
    } else if (typeof env.LUNIXI_PRIVATE_KEY === 'string' && env.LUNIXI_PRIVATE_KEY !== '') {
      privateKey = env.LUNIXI_PRIVATE_KEY.replace(/\\n/g, '\n');
    } else {
      issues.push({ field: 'lunixi', problem: 'set LUNIXI_PRIVATE_KEY_PATH or LUNIXI_PRIVATE_KEY' });
    }
    const baseUrl = typeof env.LUNIXI_BASE_URL === 'string' && env.LUNIXI_BASE_URL !== '' ? env.LUNIXI_BASE_URL : 'https://api-gateway.lunixi.com';
    lunixi = { baseUrl, keyId, privateKey };
  }
  if (issues.length > 0) throw new AgentMcpGateConfigError(issues);
  return { upstreamHeaders, childEnv, lunixi };
}

/** The environment variables a configuration uses, and whether each is set (never the value). */
function environmentOf(settings, env) {
  const rows = [];
  const add = (name, purpose) => rows.push({ name, purpose, set: typeof env[name] === 'string' && env[name] !== '' });
  add('LUNIXI_KEY_ID', 'Lunixi key id');
  add('LUNIXI_PRIVATE_KEY_PATH', 'Lunixi private key file (or LUNIXI_PRIVATE_KEY)');
  add('LUNIXI_PRIVATE_KEY', 'Lunixi private key (or LUNIXI_PRIVATE_KEY_PATH)');
  add('LUNIXI_BASE_URL', 'Lunixi API base URL (optional)');
  if (settings.upstream.type === 'http') {
    for (const header of settings.upstream.headers) add(header.env, `upstream header ${header.name}`);
  } else {
    for (const entry of settings.upstream.env) add(entry.env, `upstream variable ${entry.name}`);
  }
  return rows;
}

/** Whether a tool can pass without a mandate under the chosen policy. */
function withoutMandate(policyName, kind) {
  if (policyName === 'observe') return 'allowed (observe: nothing is enforced)';
  if (policyName === 'balanced' && kind === 'data_read') return 'allowed for a verified agent';
  if (policyName === 'custom') return 'your policy decides';
  return 'refused';
}

/** A plain-text description of the effective configuration (no secrets, no values). */
function describeAgentMcpGate(settings, env = {}) {
  const lines = [];
  lines.push(`Listen:            ${settings.listen.host}:${settings.listen.port}${settings.listen.path}`);
  lines.push(`Public authority:  ${settings.publicAuthorities.join(', ')}`);
  lines.push(`Trusted proxy:     ${settings.trustedProxy ? `${settings.trustedProxy.addresses.join(', ')} (${settings.trustedProxy.hostHeader})` : 'none (forwarded host headers are ignored)'}`);
  lines.push(`Upstream:          ${settings.upstream.type === 'http' ? `http ${settings.upstream.displayUrl}` : `stdio ${settings.upstream.command}`}`);
  lines.push(`Policy:            ${settings.policy.name}`);
  lines.push(`Fail open for:     ${settings.failOpenFor.length > 0 ? settings.failOpenFor.join(', ') : 'nothing'}`);
  lines.push(`Hold lifetime:     ${settings.reserveTtlSeconds === undefined ? 'server default (300 s)' : `${settings.reserveTtlSeconds} s`}`);
  lines.push(`Request id:        ${settings.requestId ? settings.requestId.label : 'derived (session id + JSON-RPC id, or a fresh value per call)'}`);
  lines.push(`Filter tools/list: ${settings.filterToolsList ? 'yes' : 'no'}`);
  lines.push(`Agent session:     ${settings.session ? `header ${settings.session.header} (${settings.session.required ? 'required' : 'checked when present'}; never logged or forwarded)` : 'not used'}`);
  if (settings.requireBodyBound !== undefined) {
    const bodyRule = { true: 'required for every tool', false: 'not required', auto: 'required for money movements and commitments under strict' };
    lines.push(`Signed body:       ${bodyRule[String(settings.requireBodyBound)]}`);
  }
  lines.push('');
  const rows = [['Tool', 'Action', 'Kind', 'Amount', 'Currency', 'References', 'Customer', 'Mandate', 'Without a mandate']];
  for (const tool of settings.tools.values()) {
    const d = tool.describe;
    rows.push([tool.name, d.action, d.kind, d.amount ?? '-', d.currency ?? '-', d.references.join(' ') || '-',
      d.subjectRef.join(' | '), d.mandateId.join(' | '), withoutMandate(settings.policy.name, d.kind)]);
  }
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  rows.forEach((row, index) => {
    lines.push(row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd());
    if (index === 0) lines.push(widths.map((width) => '-'.repeat(width)).join('  '));
  });
  lines.push('');
  lines.push('Tools that are not listed are refused.');
  lines.push('');
  lines.push('Environment:');
  for (const row of environmentOf(settings, env)) lines.push(`  ${row.name.padEnd(28)} ${row.set ? 'set    ' : 'not set'}  ${row.purpose}`);
  return `${lines.join('\n')}\n`;
}

module.exports = {
  AgentMcpGateConfigError,
  loadAgentMcpGateConfig,
  checkAgentMcpGateConfig,
  readGateSecrets,
  describeAgentMcpGate,
  environmentOf,
  readPath,
  readSources,
  headerValue,
  isLoopbackHost,
  DEFAULT_SUBJECT_HEADER,
  DEFAULT_MANDATE_HEADER,
  DEFAULT_SESSION_HEADER,
};
