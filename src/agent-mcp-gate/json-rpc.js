'use strict';

/**
 * Small JSON-RPC 2.0 helpers for the agent MCP gate.
 *
 * Implemented against the MCP specification, revision 2026-07-28
 * (https://modelcontextprotocol.io/specification/2026-07-28), with the
 * Streamable HTTP and stdio transports of revisions 2025-06-18 and
 * 2025-11-25 passed through as well (sessions, GET streams, DELETE).
 */

const MAX_DEPTH = 128;

/** JSON-RPC and MCP error codes the gate itself uses. */
const RpcErrorCode = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  HEADER_MISMATCH: -32020,
});

/** The first protocol revision without `initialize`, sessions and GET streams (results carry `resultType`). */
const STATELESS_REVISION = '2026-07-28';
const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
const GATE_META_KEY = 'com.lunixi/agent-gate';

class JsonTooDeepError extends Error {}

/**
 * Walks a JSON text that `JSON.parse` already accepted and reports whether
 * any object repeats a member name, and where the value of the top-level
 * `id` member starts and ends. A repeated name is refused by the gate: two
 * parsers could otherwise read two different messages from the same bytes.
 */
function inspectJson(text) {
  let i = 0;
  let duplicate = false;
  let idSpan = null;
  const n = text.length;

  function ws() {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c !== 32 && c !== 9 && c !== 10 && c !== 13) return;
      i += 1;
    }
  }

  function string() {
    const start = i;
    i += 1;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 92) {
        i += 2;
      } else if (c === 34) {
        i += 1;
        return text.slice(start, i);
      } else {
        i += 1;
      }
    }
    return text.slice(start, i);
  }

  function value(depth) {
    if (depth > MAX_DEPTH) throw new JsonTooDeepError('JSON is nested too deeply.');
    ws();
    const c = text[i];
    if (c === '{') {
      i += 1;
      ws();
      if (text[i] === '}') { i += 1; return; }
      const names = new Set();
      for (;;) {
        ws();
        const name = JSON.parse(string());
        ws();
        i += 1; // ':'
        if (names.has(name)) duplicate = true;
        names.add(name);
        ws();
        const start = i;
        value(depth + 1);
        if (depth === 0 && name === 'id') idSpan = [start, i];
        ws();
        if (text[i] === ',') { i += 1; continue; }
        i += 1; // '}'
        return;
      }
    }
    if (c === '[') {
      i += 1;
      ws();
      if (text[i] === ']') { i += 1; return; }
      for (;;) {
        value(depth + 1);
        ws();
        if (text[i] === ',') { i += 1; continue; }
        i += 1; // ']'
        return;
      }
    }
    if (c === '"') { string(); return; }
    while (i < n && !',]} \t\r\n'.includes(text[i])) i += 1;
  }

  value(0);
  return { duplicate, idSpan };
}

/**
 * Parses one HTTP body or stdio line. Returns `{ ok: true, message, text,
 * idSpan }` or `{ ok: false, code, problem }`; `problem` never quotes the
 * input.
 */
function parseMessage(text) {
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return { ok: false, code: RpcErrorCode.PARSE_ERROR, problem: 'The body is not valid JSON.' };
  }
  let scan;
  try {
    scan = inspectJson(text);
  } catch (error) {
    if (error instanceof JsonTooDeepError) return { ok: false, code: RpcErrorCode.INVALID_REQUEST, problem: 'The message is nested too deeply.' };
    throw error;
  }
  if (scan.duplicate) return { ok: false, code: RpcErrorCode.INVALID_REQUEST, problem: 'The message repeats a member name.' };
  return { ok: true, message, text, idSpan: scan.idSpan };
}

/** The same JSON text with the top-level `id` value replaced, every other byte kept. */
function replaceId(text, idSpan, id) {
  return text.slice(0, idSpan[0]) + JSON.stringify(id) + text.slice(idSpan[1]);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasId(message) {
  return isObject(message) && Object.prototype.hasOwnProperty.call(message, 'id')
    && (typeof message.id === 'string' || typeof message.id === 'number');
}

/** A request (method and id), a notification (method, no id) or a response (id with result or error). */
function messageKind(message) {
  if (!isObject(message)) return 'invalid';
  if (typeof message.method === 'string') return hasId(message) ? 'request' : 'notification';
  if (Object.prototype.hasOwnProperty.call(message, 'id')
    && (Object.prototype.hasOwnProperty.call(message, 'result') || Object.prototype.hasOwnProperty.call(message, 'error'))) return 'response';
  return 'invalid';
}

/** The protocol revision of a request: the header, else `_meta`, else null. */
function protocolVersionOf(headerValue, message) {
  if (typeof headerValue === 'string' && headerValue !== '') return headerValue;
  const meta = isObject(message) && isObject(message.params) && isObject(message.params._meta) ? message.params._meta : null;
  const value = meta ? meta[META_PROTOCOL_VERSION] : undefined;
  return typeof value === 'string' ? value : null;
}

/** Revision dates compare as text. */
function isStatelessRevision(version) {
  return typeof version === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(version) && version >= STATELESS_REVISION;
}

/** Decodes the `=?base64?…?=` form of `Mcp-Name` / `Mcp-Param-*` header values. */
function decodeHeaderValue(value) {
  const match = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value);
  return match ? Buffer.from(match[1], 'base64').toString('utf8') : value;
}

function errorResponse(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error };
}

/**
 * The answer to a tool call the gate refused: a tool result with
 * `isError: true` (the form MCP prescribes for an execution the model can
 * act on), carrying the outcome and reason codes and nothing else.
 */
function refusalResponse(id, outcome, reasonCodes, version) {
  const result = {
    content: [{ type: 'text', text: `The agent gate refused this tool call (${outcome}): ${reasonCodes.join(', ') || 'no reason code'}.` }],
    isError: true,
    _meta: { [GATE_META_KEY]: { outcome, reasonCodes: [...reasonCodes] } },
  };
  if (isStatelessRevision(version)) result.resultType = 'complete';
  return { jsonrpc: '2.0', id, result };
}

module.exports = {
  RpcErrorCode,
  STATELESS_REVISION,
  GATE_META_KEY,
  inspectJson,
  parseMessage,
  replaceId,
  isObject,
  hasId,
  messageKind,
  protocolVersionOf,
  isStatelessRevision,
  decodeHeaderValue,
  errorResponse,
  refusalResponse,
};
