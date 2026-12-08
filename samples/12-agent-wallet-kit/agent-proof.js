'use strict';

/*
 * The agent's HTTP message signature, read from an Express request with the
 * SDK's extractor. `publicHost` is the host the agent addressed (set it when
 * a proxy rewrites `Host`). The raw body (captured by `express.json({ verify })`
 * in app.js) gives Lunixi the body digest; the body itself is never sent.
 */

const crypto = require('node:crypto');
const { streamableHttpProofExtractor: sdkExtractor } = require('../../src');

/** `(req) => AgentProof` for the login routes; `callContext.request` / `rawBody` for the tools. */
function requestProofReader(publicHost) {
  const extract = sdkExtractor({
    authority: publicHost,
    request: (callContext) => callContext.request,
    rawBody: (callContext) => callContext.rawBody ?? null,
  });
  return (req) => extract(callContextOf(req));
}

/** What the extractor reads from an Express request: method, the full path (`originalUrl`), headers, raw body. */
function callContextOf(req) {
  return { request: { method: req.method, url: req.originalUrl, headers: req.headers }, rawBody: req.rawBody ?? null };
}

/** A fresh key for a call that has no stable id of its own (8-128 of `A-Z a-z 0-9 . _ : -`). */
function idempotencyKeyOf(prefix) {
  return `${prefix}-${crypto.randomBytes(12).toString('hex')}`;
}

module.exports = { requestProofReader, callContextOf, idempotencyKeyOf };
