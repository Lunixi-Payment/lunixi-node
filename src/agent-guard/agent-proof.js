'use strict';

const { ConfigurationError } = require('../errors');
const { contentDigest } = require('../identity/content-digest');

/**
 * Proof extractors for `withAgentGuard` — one per MCP transport.
 *
 * An extractor reads the call context your MCP server passes to the guarded
 * handler and returns `{ transport, httpSignature }`:
 *
 *   transport       'http' (Streamable HTTP) or 'stdio'
 *   httpSignature   the agent's HTTP message signature headers and the
 *                   request components they cover, exactly as they reached
 *                   your server, or null when there is none. When the
 *                   request carries a `Content-Digest` header it is
 *                   forwarded as `contentDigest`, with `bodyDigest` (the
 *                   digest of the body you received) when the extractor can
 *                   read the raw body
 *   rawBody         (optional) the raw body the digest was computed over.
 *                   The agent gate parses the tool arguments from it when
 *                   the server answers `bodyBound: true`, to check that your
 *                   tool runs with the arguments the agent signed. It never
 *                   leaves your process and is never logged
 *
 * Nothing here verifies anything: verification happens in Lunixi
 * (`identity.agents.verify`). Header values are not logged or put in errors.
 */

const SIGNATURE_HEADERS = Object.freeze({
  signature: 'signature',
  signatureInput: 'signature-input',
  signatureAgent: 'signature-agent',
});

/** A header of a Node `IncomingMessage` (lower-case keys, string or string[]) or a Fetch `Headers`. */
function readHeader(headers, name) {
  if (!headers) return undefined;
  let value;
  if (typeof headers.get === 'function') {
    value = headers.get(name);
  } else if (typeof headers === 'object') {
    const key = Object.keys(headers).find((entry) => entry.toLowerCase() === name);
    value = key === undefined ? undefined : headers[key];
  }
  if (Array.isArray(value)) value = value.join(', ');
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The digest algorithm for `bodyDigest`: `sha-256` unless the agent's
 * `Content-Digest` header carries only `sha-512`.
 */
function bodyDigestAlgorithm(header) {
  if (/(?:^|,)\s*sha-256\s*=/.test(header)) return 'sha-256';
  return /(?:^|,)\s*sha-512\s*=/.test(header) ? 'sha-512' : 'sha-256';
}

/** `{ path, query }` from an origin-form target (`/mcp?x=1`) or an absolute URL; the query without `?`, encoded as received. */
function splitTarget(target) {
  let path = target;
  let authority;
  const absolute = /^https?:\/\/([^/?#]+)([^#]*)/i.exec(target);
  if (absolute) {
    authority = absolute[1];
    path = absolute[2] || '/';
  }
  const hash = path.indexOf('#');
  if (hash !== -1) path = path.slice(0, hash);
  const mark = path.indexOf('?');
  if (mark === -1) return { path, authority };
  const query = path.slice(mark + 1);
  return { path: path.slice(0, mark), query: query === '' ? undefined : query, authority };
}

/**
 * Extractor for the Streamable HTTP transport.
 *
 * `options.request(callContext)` returns the incoming HTTP request of the
 * tool call (default: `callContext.request`). It needs `method`, the request
 * target (`url`: origin-form as in Node's `IncomingMessage.url`, or an
 * absolute URL as in a Fetch `Request`) and `headers`.
 *
 * `options.authority` is the host name the agent addressed (`shop.example.com`).
 * Set it when a proxy in front of your server rewrites `Host`; otherwise the
 * request's `Host` (or the absolute URL's host) is used. It must be one of the
 * origins registered for your identity key, or the signature is reported as
 * failed.
 *
 * `options.rawBody(callContext)` returns the request body exactly as it was
 * received (a string or bytes, synchronously), or null when you do not have
 * it. When the request carries a `Content-Digest` header, the extractor
 * forwards it as `contentDigest` and, with `rawBody`, adds `bodyDigest`
 * (`contentDigest(rawBody)`) so that a signature covering the body can be
 * checked (`bodyBound` in the answer). The extractor also returns that body
 * (`rawBody`) to the agent gate, which compares the arguments signed in it
 * with the arguments your tool receives. The raw body never leaves your
 * server.
 *
 * No `Signature`, `Signature-Input` or `Signature-Agent` header: the proof is
 * null (the evidence then says no agent proof was presented).
 */
function streamableHttpProofExtractor(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigurationError('streamableHttpProofExtractor options must be an object.');
  }
  const pick = options.request === undefined ? (callContext) => callContext && callContext.request : options.request;
  if (typeof pick !== 'function') throw new ConfigurationError('streamableHttpProofExtractor: request must be a function.');
  if (options.authority !== undefined && (typeof options.authority !== 'string' || options.authority.trim() === '')) {
    throw new ConfigurationError('streamableHttpProofExtractor: authority must be a non-empty string.');
  }
  const fixedAuthority = options.authority === undefined ? undefined : options.authority.trim();
  if (options.rawBody !== undefined && typeof options.rawBody !== 'function') {
    throw new ConfigurationError('streamableHttpProofExtractor: rawBody must be a function.');
  }
  const readBody = options.rawBody;

  return function extractStreamableHttpProof(callContext) {
    const request = pick(callContext);
    if (!request || typeof request !== 'object') {
      throw new ConfigurationError('The tool call has no HTTP request to read the agent proof from.');
    }
    const headers = request.headers;
    const found = {};
    for (const [field, header] of Object.entries(SIGNATURE_HEADERS)) {
      const value = readHeader(headers, header);
      if (value !== undefined) found[field] = value;
    }
    if (Object.keys(found).length === 0) return { transport: 'http', httpSignature: null };

    const target = typeof request.url === 'string' && request.url !== '' ? request.url : request.path;
    if (typeof target !== 'string' || target === '') throw new ConfigurationError('The HTTP request has no url.');
    const { path, query, authority: urlAuthority } = splitTarget(target);
    const authority = fixedAuthority || readHeader(headers, 'host') || readHeader(headers, ':authority') || urlAuthority;
    if (!authority) throw new ConfigurationError('The HTTP request has no Host; set the authority option.');
    if (typeof request.method !== 'string' || request.method === '') throw new ConfigurationError('The HTTP request has no method.');

    const httpSignature = { ...found, method: request.method.toUpperCase(), authority, path: path || '/' };
    if (query !== undefined) httpSignature.query = query;
    const declared = readHeader(headers, 'content-digest');
    if (declared !== undefined) {
      httpSignature.contentDigest = declared;
      const body = readBody ? readBody(callContext) : undefined;
      if (body !== undefined && body !== null) {
        if (typeof body.then === 'function') throw new ConfigurationError('streamableHttpProofExtractor: rawBody must return the body, not a promise.');
        httpSignature.bodyDigest = contentDigest(body, bodyDigestAlgorithm(declared));
        return { transport: 'http', httpSignature, rawBody: body };
      }
    }
    return { transport: 'http', httpSignature };
  };
}

/**
 * Extractor for the stdio transport.
 *
 * A stdio tool call carries no HTTP layer: there are no signature headers, so
 * the agent's identity cannot be verified and a mandate cannot be debited
 * (the server debits only for a verified agent). The proof is always null;
 * a mandate is still checked read-only when `resolveMandate` names one.
 * Anything the client says about itself in the message (`clientInfo`) is an
 * unverified claim and is not sent as proof.
 */
function stdioProofExtractor() {
  return function extractStdioProof() {
    return { transport: 'stdio', httpSignature: null };
  };
}

module.exports = {
  streamableHttpProofExtractor,
  stdioProofExtractor,
};
