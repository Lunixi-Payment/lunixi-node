'use strict';

/**
 * Writes the gate's answer to the agent: a single JSON body, or an SSE
 * stream once the upstream chose one (events are relayed as they arrive and
 * the final JSON-RPC response closes the stream).
 */
function createReply(res) {
  let sse = false;

  function json(status, body, headers = {}) {
    if (res.headersSent || res.destroyed) return;
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  }

  function empty(status, headers = {}) {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(status, headers);
    res.end();
  }

  /** An upstream answer passed on as received (status, allowed headers, body). */
  function relay(status, headers, body) {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(status, { ...headers, 'content-length': body.length });
    res.end(body);
  }

  function sseStart(headers = {}) {
    if (sse || res.headersSent || res.destroyed) return;
    sse = true;
    res.writeHead(200, {
      ...headers, 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no',
    });
    res.flushHeaders();
  }

  function sseEvent(raw) {
    if (sse && !res.destroyed && !res.writableEnded) res.write(raw);
  }

  /** The final JSON-RPC message: an SSE event that ends the stream, or a JSON body. */
  function message(body, { raw = null, headers = {} } = {}) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    if (sse) {
      if (!res.destroyed && !res.writableEnded) res.end(raw ?? `event: message\ndata: ${text}\n\n`);
      return;
    }
    json(200, text, headers);
  }

  return {
    json, empty, relay, sseStart, sseEvent, message, isSse: () => sse,
  };
}

module.exports = { createReply };
