'use strict';

const http = require('node:http');
const https = require('node:https');

/**
 * The upstream MCP server over Streamable HTTP.
 *
 * Requests are forwarded with an allow-list of headers: the MCP headers of
 * the transport (protocol version, session, method, name, `Mcp-Param-*`,
 * `Last-Event-ID`), content negotiation, and the names you add with
 * `forwardRequestHeaders`. The agent's own `Authorization`, cookies and
 * signature headers are not passed on. The upstream headers of the
 * configuration (its API key …) are added last and win.
 */

const REQUEST_HEADERS = new Set(['accept', 'content-type', 'mcp-protocol-version', 'mcp-session-id', 'mcp-method', 'mcp-name', 'last-event-id']);
const RESPONSE_HEADERS = new Set(['content-type', 'mcp-session-id', 'mcp-protocol-version', 'cache-control', 'retry-after', 'allow']);

class UpstreamUnavailableError extends Error {
  constructor(reason) {
    super(`The upstream MCP server is not reachable (${reason}).`);
    this.reason = reason;
  }
}

function createHttpUpstream({ url, upstreamHeaders, forwardRequestHeaders, forwardResponseHeaders, timeouts }) {
  const target = new URL(url);
  const client = target.protocol === 'https:' ? https : http;
  const agent = new client.Agent({ keepAlive: true });
  const extraRequest = new Set(forwardRequestHeaders);
  const extraResponse = new Set(forwardResponseHeaders);
  const fixed = new Map(upstreamHeaders);

  function outgoingHeaders(incoming, body) {
    const headers = {};
    for (const [name, value] of Object.entries(incoming)) {
      const lower = name.toLowerCase();
      if (REQUEST_HEADERS.has(lower) || lower.startsWith('mcp-param-') || extraRequest.has(lower)) headers[lower] = value;
    }
    if (headers.accept === undefined) headers.accept = 'application/json, text/event-stream';
    for (const [name, value] of fixed) headers[name] = value;
    headers['content-length'] = String(body ? body.length : 0);
    return headers;
  }

  /**
   * Sends one request and resolves with `{ response, abort }` once the
   * upstream answered with its status and headers (within
   * `timeouts.upstreamHeadersMs`). Rejects with `UpstreamUnavailableError`
   * (`timeout` or `connection`) when no answer came.
   */
  function send({ method, headers, body }) {
    return new Promise((resolve, reject) => {
      const request = client.request(target, { method, agent, headers: outgoingHeaders(headers, body) });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        request.destroy();
        reject(new UpstreamUnavailableError('timeout'));
      }, timeouts.upstreamHeadersMs);
      request.on('response', (response) => {
        clearTimeout(timer);
        if (settled) {
          response.destroy();
          return;
        }
        settled = true;
        resolve({ response, abort: () => { request.destroy(); response.destroy(); } });
      });
      request.on('error', () => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(new UpstreamUnavailableError('connection'));
      });
      request.end(body && body.length > 0 ? body : undefined);
    });
  }

  /** The headers of an upstream response the agent may see. */
  function responseHeaders(response) {
    const out = {};
    for (const [name, value] of Object.entries(response.headers)) {
      if (RESPONSE_HEADERS.has(name) || extraResponse.has(name)) out[name] = value;
    }
    if (String(response.headers['content-type'] || '').toLowerCase().startsWith('text/event-stream')) out['x-accel-buffering'] = 'no';
    return out;
  }

  function close() {
    agent.destroy();
  }

  return { type: 'http', send, responseHeaders, close };
}

/** The upstream body in full, up to `max` bytes; rejects when it is larger. */
function readBody(stream, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    stream.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) {
        stream.destroy();
        reject(new Error('too_large'));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    stream.on('close', () => {
      if (!stream.readableEnded) reject(new Error('aborted'));
    });
  });
}

module.exports = { createHttpUpstream, readBody, UpstreamUnavailableError };
