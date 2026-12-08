'use strict';

const crypto = require('crypto');
const { ConfigurationError } = require('../errors');
const { IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS } = require('./identity-values');

/**
 * `contentDigest(body)`: the digest of a request body in `Content-Digest`
 * syntax (RFC 9530), one member: `sha-256=:<base64 of SHA-256 over the body
 * bytes>:`. Send it as `agentProof.httpSignature.bodyDigest` to
 * `agents.verify`, next to the request's own `Content-Digest` header
 * (`contentDigest`): when the agent's signature covers the body, the server
 * compares the two and answers `bodyBound`.
 *
 * Hash the body exactly as you received it, before any parsing. A string is
 * hashed as its UTF-8 bytes (a string that is not valid Unicode is refused);
 * a `Buffer`, `Uint8Array`, other typed array or `ArrayBuffer` as it is.
 * Anything else throws `ConfigurationError`. `algorithm` is `sha-256`
 * (default) or `sha-512`.
 */

const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
const HASHES = { 'sha-256': 'sha256', 'sha-512': 'sha512' };

function bodyBytes(body) {
  if (typeof body === 'string') {
    if (LONE_SURROGATE.test(body)) throw new ConfigurationError('contentDigest cannot encode a string that is not valid Unicode.');
    return Buffer.from(body, 'utf8');
  }
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  throw new ConfigurationError('contentDigest takes the request body as a string or bytes (Buffer, Uint8Array, ArrayBuffer).');
}

function contentDigest(body, algorithm = 'sha-256') {
  if (!IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS.includes(algorithm)) {
    throw new ConfigurationError(`contentDigest algorithm must be one of ${IDENTITY_AGENT_CONTENT_DIGEST_ALGORITHMS.join(', ')}.`);
  }
  const digest = crypto.createHash(HASHES[algorithm]).update(bodyBytes(body)).digest('base64');
  return `${algorithm}=:${digest}:`;
}

module.exports = { contentDigest };
