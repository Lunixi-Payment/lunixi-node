'use strict';

const http = require('node:http');
const { createLunixiClient, ConfigurationError } = require('./sdk');
const {
  checkAgentMcpGateConfig, readGateSecrets, headerValue,
} = require('./gate-config');
const {
  RpcErrorCode, parseMessage, messageKind, protocolVersionOf, isObject, errorResponse,
} = require('./json-rpc');
const { createHttpUpstream } = require('./http-upstream');
const { createStdioUpstream } = require('./stdio-upstream');
const { createExchange } = require('./upstream-exchange');
const { createToolCallHandler } = require('./tool-call');
const { createReply } = require('./gate-reply');
const { createGateLog } = require('./gate-log');

/**
 * The agent's request body, up to `max` bytes. Resolves to null when it is
 * larger (the stream is paused, not read further) and to undefined when the
 * agent went away.
 */
function readAgentBody(req, max) {
  return new Promise((resolve) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > max) {
      resolve(null);
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      req.removeListener('data', onData);
      resolve(value);
    };
    function onData(chunk) {
      size += chunk.length;
      if (size > max) {
        req.pause();
        finish(null);
        return;
      }
      chunks.push(chunk);
    }
    req.on('data', onData);
    req.on('end', () => finish(Buffer.concat(chunks)));
    req.on('error', () => finish(undefined));
    req.on('close', () => finish(undefined));
  });
}

/**
 * `client.identity.agents` of the runtime identity. A verification that
 * fails before reaching Lunixi (for example a network failure of the token
 * request) is handled by the agent gate core as an unavailable verification.
 */
function identityAgentsOf(identity) {
  const agents = [identity && identity.identity && identity.identity.agents, identity && identity.agents, identity]
    .find((entry) => entry && typeof entry.verify === 'function');
  if (!agents) throw new ConfigurationError('createAgentMcpGate: identity must be a LunixiClient, client.identity or client.identity.agents.');
  return agents;
}

/**
 * The agent MCP gate: a proxy in front of one MCP server you did not write.
 * Agents talk to the gate over Streamable HTTP; the gate talks to the
 * upstream over Streamable HTTP or stdio. Every `tools/call` goes through
 * the agent guard core (`createAgentGate`): verification of the agent's
 * HTTP message signature, the mandate hold and your policy. Everything else
 * passes through unchanged.
 *
 * MCP revision implemented: 2026-07-28 (stateless Streamable HTTP and stdio,
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
 * and …/transports/stdio). The session header, GET streams and DELETE of
 * revisions 2025-06-18 and 2025-11-25 are passed through to an HTTP
 * upstream. JSON-RPC batches (only revision 2025-03-26 had them) are refused.
 *
 *   const gate = createAgentMcpGate(config, { identity: client });
 *   await gate.listen();                    // or mount gate.handleRequest(req, res)
 *   …
 *   await gate.close();
 *
 * `runtime` (optional): `identity` (a LunixiClient; built from the
 * LUNIXI_* environment variables when not given), `env` (default
 * process.env), `writeLog(line)` (default: stdout), `onFatal({ reason,
 * code, signal })` (called when a stdio upstream exits).
 */
function createAgentMcpGate(config, runtime = {}) {
  if (runtime === null || typeof runtime !== 'object') throw new ConfigurationError('createAgentMcpGate: runtime options must be an object.');
  const settings = checkAgentMcpGateConfig(config);
  const env = runtime.env || process.env;
  const secrets = readGateSecrets(settings, env, { needLunixi: runtime.identity === undefined });
  const identity = identityAgentsOf(runtime.identity !== undefined ? runtime.identity : createLunixiClient({
    baseUrl: secrets.lunixi.baseUrl,
    keyId: secrets.lunixi.keyId,
    privateKey: secrets.lunixi.privateKey,
    timeoutMs: settings.timeouts.verifyMs,
    maxRetries: 0,
  }));
  const log = createGateLog(runtime.writeLog);
  const isStdio = settings.upstream.type === 'stdio';
  let fatal = false;

  const upstream = isStdio
    ? createStdioUpstream({
      command: settings.upstream.command,
      args: settings.upstream.args,
      cwd: settings.upstream.cwd,
      env: secrets.childEnv,
      stderr: settings.upstream.stderr,
      maxLineBytes: settings.limits.maxResultBytes,
      onExit: ({ code, signal }) => {
        fatal = true;
        log('upstream_exited', { code, signal });
        if (typeof runtime.onFatal === 'function') runtime.onFatal({ reason: 'upstream_exited', code, signal });
      },
    })
    : createHttpUpstream({
      url: settings.upstream.url,
      upstreamHeaders: secrets.upstreamHeaders,
      forwardRequestHeaders: settings.forwardRequestHeaders,
      forwardResponseHeaders: settings.forwardResponseHeaders,
      timeouts: settings.timeouts,
    });
  const exchange = createExchange({ upstream, maxResultBytes: settings.limits.maxResultBytes });
  const handleToolCall = createToolCallHandler({
    settings, identity, exchange, log,
  });

  let started = null;
  let closing = false;
  let server = null;
  const inFlight = new Set();
  let stdioInitialize = null;
  let stdioInitializedSent = false;

  function start() {
    if (!started) started = isStdio ? upstream.start() : Promise.resolve();
    return started;
  }

  /** The authority the agent signed: the gate's public host (see `publicAuthority`, `trustedProxy`). */
  function authorityOf(req) {
    const list = settings.publicAuthorities;
    const proxy = settings.trustedProxy;
    if (proxy) {
      const remote = String(req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : '').replace(/^::ffff:/, '');
      if (proxy.addresses.includes(remote)) {
        const forwarded = headerValue(req.headers, proxy.hostHeader);
        const host = typeof forwarded === 'string' ? forwarded.split(',')[0].trim().toLowerCase() : '';
        if (list.includes(host)) return host;
      }
    }
    const host = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
    return list.includes(host) ? host : list[0];
  }

  function originAllowed(req) {
    const origin = headerValue(req.headers, 'origin');
    if (origin === undefined) return true;
    return typeof origin === 'string' && settings.allowedOrigins.includes(origin.toLowerCase());
  }

  function track(promise) {
    inFlight.add(promise);
    promise.finally(() => inFlight.delete(promise)).catch(() => {});
    return promise;
  }

  /** Pass-through to an HTTP upstream: status, allowed headers and body streamed as they come. */
  async function pipeHttp(req, res, reply, body, id) {
    let sent;
    try {
      sent = await upstream.send({ method: req.method, headers: req.headers, body });
    } catch (error) {
      const status = error && error.reason === 'timeout' ? 504 : 502;
      if (req.method === 'POST') reply.json(status, errorResponse(id, RpcErrorCode.INTERNAL_ERROR, 'The upstream MCP server did not answer.'));
      else reply.empty(status);
      return;
    }
    const { response, abort } = sent;
    if (res.destroyed) {
      abort();
      return;
    }
    res.writeHead(response.statusCode, upstream.responseHeaders(response));
    res.flushHeaders();
    response.pipe(res);
    res.on('close', () => {
      if (!response.complete) abort();
    });
    response.on('error', () => res.destroy());
  }

  /** Pass-through to a stdio upstream: requests wait for their answer, everything else is sent as is. */
  async function passStdio(reply, parsed, kind) {
    const { message } = parsed;
    if (kind !== 'request') {
      // Ids in notifications (notifications/cancelled) and in answers to
      // server requests cannot be mapped to the shared process: dropped.
      if (kind === 'notification' && message.method !== 'notifications/cancelled'
        && !(message.method === 'notifications/initialized' && stdioInitializedSent)) {
        try {
          upstream.notify(parsed);
          if (message.method === 'notifications/initialized') stdioInitializedSent = true;
        } catch {
          reply.empty(502);
          return;
        }
      }
      reply.empty(202);
      return;
    }
    if (message.method === 'subscriptions/listen') {
      reply.message(errorResponse(message.id, RpcErrorCode.METHOD_NOT_FOUND, 'Subscriptions are not available through the agent gate with a stdio upstream.'));
      return;
    }
    if (message.method === 'initialize' && stdioInitialize) {
      // Initialisation-based revisions: one process serves every agent, so it is initialised once.
      reply.message({ jsonrpc: '2.0', id: message.id, result: stdioInitialize });
      return;
    }
    const answer = await exchange({ parsed }, { timeoutMs: settings.timeouts.upstreamHeadersMs });
    if (answer.type !== 'final') {
      reply.json(answer.reason === 'timeout' ? 504 : 502, errorResponse(message.id, RpcErrorCode.INTERNAL_ERROR, 'The upstream MCP server did not answer.'));
      return;
    }
    if (message.method === 'initialize' && isObject(answer.message.result)) stdioInitialize = answer.message.result;
    reply.message(answer.text);
  }

  /** tools/list with the tools that have no mapping taken out. */
  async function listTools(ctx) {
    const { reply, parsed } = ctx;
    const filter = (answer) => {
      const result = answer.message.result;
      if (!isObject(result) || !Array.isArray(result.tools)) return answer.text;
      return JSON.stringify({ ...answer.message, result: { ...result, tools: result.tools.filter((tool) => isObject(tool) && settings.tools.has(tool.name)) } });
    };
    const answer = await exchange(ctx, {
      timeoutMs: settings.timeouts.upstreamHeadersMs,
      onSseStart: (headers) => reply.sseStart(headers),
      onSseEvent: (raw) => reply.sseEvent(raw),
    });
    if (answer.type === 'final') {
      const text = filter(answer);
      const raw = answer.raw === null ? null : `${answer.raw.split('\n').filter((line) => line !== '' && !line.startsWith('data')).concat(`data: ${text}`).join('\n')}\n\n`;
      reply.message(text, { raw, headers: answer.headers });
    } else if (answer.type === 'http_status') {
      reply.relay(answer.status, answer.headers, answer.body);
    } else if (answer.reason !== 'client_closed') {
      reply.message(errorResponse(parsed.message.id, RpcErrorCode.INTERNAL_ERROR, 'The upstream MCP server did not answer.'));
    }
  }

  async function handlePost(req, res, reply) {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      reply.json(415, errorResponse(null, RpcErrorCode.INVALID_REQUEST, 'Content-Type must be application/json.'));
      return;
    }
    const body = await readAgentBody(req, settings.limits.maxBodyBytes);
    if (body === null) {
      // Too large: answer, then drop the connection without reading the rest.
      res.on('finish', () => req.destroy());
      reply.json(413, errorResponse(null, RpcErrorCode.INVALID_REQUEST, 'The request body is too large.'), { connection: 'close' });
      return;
    }
    if (body === undefined) return;
    const parsed = parseMessage(body.toString('utf8'));
    if (!parsed.ok) {
      reply.json(400, errorResponse(null, parsed.code, parsed.problem));
      return;
    }
    const { message } = parsed;
    if (Array.isArray(message)) {
      // Batches were removed from MCP after revision 2025-03-26; a batch is
      // never forwarded, so a tool call cannot hide in one.
      reply.json(400, errorResponse(null, RpcErrorCode.INVALID_REQUEST, 'JSON-RPC batches are not accepted: send each message in its own request.'));
      return;
    }
    const kind = messageKind(message);
    if (kind === 'invalid') {
      reply.json(400, errorResponse(null, RpcErrorCode.INVALID_REQUEST, 'The body is not a JSON-RPC request, notification or response.'));
      return;
    }
    const methodHeader = headerValue(req.headers, 'mcp-method');
    if (kind !== 'response' && typeof methodHeader === 'string' && methodHeader !== message.method) {
      reply.json(400, errorResponse(kind === 'request' ? message.id : null, RpcErrorCode.HEADER_MISMATCH, 'Header mismatch: Mcp-Method does not match the method in the body.'));
      return;
    }
    if (message.method === 'tools/call' && kind !== 'request') {
      reply.json(400, errorResponse(null, RpcErrorCode.INVALID_REQUEST, 'A tools/call needs an id.'));
      return;
    }

    const sessionHeader = headerValue(req.headers, 'mcp-session-id');
    const ctx = {
      req,
      res,
      reply,
      body,
      parsed,
      version: protocolVersionOf(headerValue(req.headers, 'mcp-protocol-version'), message),
      sessionId: typeof sessionHeader === 'string' && sessionHeader !== '' ? sessionHeader : null,
      authority: authorityOf(req),
    };

    if (kind === 'request' && message.method === 'tools/call') {
      await track(handleToolCall(ctx));
      return;
    }
    if (kind === 'request' && message.method === 'tools/list' && settings.filterToolsList) {
      await listTools(ctx);
      return;
    }
    if (isStdio) {
      await passStdio(reply, parsed, kind);
      return;
    }
    await pipeHttp(req, res, reply, body, kind === 'request' ? message.id : null);
  }

  /** Handles one HTTP request to the MCP endpoint (mount it at the path agents sign). */
  async function handleRequest(req, res) {
    const reply = createReply(res);
    try {
      if (closing || fatal) {
        const text = fatal ? 'The upstream MCP server is not available.' : 'The agent gate is shutting down.';
        reply.json(503, errorResponse(null, RpcErrorCode.INTERNAL_ERROR, text), { connection: 'close' });
        return;
      }
      await start();
      if (!originAllowed(req)) {
        reply.json(403, errorResponse(null, RpcErrorCode.INVALID_REQUEST, 'Origin not allowed.'));
        return;
      }
      if (req.method === 'POST') {
        await handlePost(req, res, reply);
      } else if ((req.method === 'GET' || req.method === 'DELETE') && !isStdio) {
        req.resume();
        await pipeHttp(req, res, reply, null, null);
      } else {
        req.resume();
        reply.empty(405, { allow: isStdio ? 'POST' : 'GET, POST, DELETE' });
      }
    } catch {
      log('internal_error', {});
      if (!res.headersSent) reply.json(500, errorResponse(null, RpcErrorCode.INTERNAL_ERROR, 'Internal error of the agent gate.'));
      else res.destroy();
    }
  }

  /** Starts the upstream (a stdio child) and the HTTP listener. Resolves to `{ host, port, path }`. */
  async function listen() {
    if (server) throw new ConfigurationError('The agent gate is already listening.');
    await start();
    server = http.createServer({ maxHeaderSize: settings.limits.maxHeaderBytes }, (req, res) => {
      const path = (req.url || '').split('?')[0];
      if (path !== settings.listen.path) {
        req.resume();
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify(errorResponse(null, RpcErrorCode.INVALID_REQUEST, 'Not found.')));
        return;
      }
      handleRequest(req, res);
    });
    server.headersTimeout = settings.timeouts.headersMs;
    server.requestTimeout = settings.timeouts.requestMs;
    server.keepAliveTimeout = settings.timeouts.keepAliveMs;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(settings.listen.port, settings.listen.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    log('gate_started', {
      host: address.address, port: address.port, path: settings.listen.path, upstream: settings.upstream.type, policy: settings.policy.name, tools: settings.tools.size,
    });
    return { host: address.address, port: address.port, path: settings.listen.path };
  }

  /** Stops accepting, lets tool calls in flight finish (up to `timeouts.shutdownMs`), then stops the upstream. */
  async function close() {
    if (closing) return;
    closing = true;
    const serverClosed = server ? new Promise((resolve) => { server.close(() => resolve()); }) : Promise.resolve();
    if (server && typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    await Promise.race([
      Promise.allSettled([...inFlight]),
      new Promise((resolve) => { setTimeout(resolve, settings.timeouts.shutdownMs).unref(); }),
    ]);
    if (server && typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await serverClosed;
    if (isStdio) await upstream.stop();
    else upstream.close();
    log('gate_stopped', { inFlight: inFlight.size });
  }

  return Object.freeze({
    listen,
    close,
    handleRequest,
    /** The effective settings (no secrets). */
    settings,
  });
}

module.exports = { createAgentMcpGate };
