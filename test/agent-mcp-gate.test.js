'use strict';

/*
 * Agent MCP gate: a proxy in front of an MCP server. The upstream is an
 * in-process fake (Streamable HTTP) or a fake child process (stdio); the
 * identity client is a recording stub of agents.verify / commitReservation /
 * releaseReservation. Every key, header, reference and amount here is made up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const {
  createAgentMcpGate,
  checkAgentMcpGateConfig,
  describeAgentMcpGate,
  AgentMcpGateConfigError,
  AgentMcpGateReasonCode,
} = require('../src');

const MANDATE_ID = '3b2e8f4a-1c5d-4e7f-9a0b-c1d2e3f4a5b6';
const RESERVATION_ID = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const SUBJECT = 'customer-test-42';
const UPSTREAM_SECRET = 'Bearer upstream-test-secret-value';
const AUTHORITY = 'mcp.shop.example.com';
const SIGNED = {
  signature: 'sig1=:dGVzdC1zaWduYXR1cmUtdmFsdWU=:',
  'signature-input': 'sig1=("@method" "@authority" "@path" "signature-agent");created=1765180800;nonce="n-test";keyid="kid-test";tag="web-bot-auth"',
  'signature-agent': '"https://agent.example"',
};
const ON_BEHALF = { 'lunixi-subject-ref': SUBJECT, 'lunixi-mandate-id': MANDATE_ID };

const TOOLS = {
  create_payment: { action: 'payment.card', kind: 'money_movement', amount: 'amount', amountFormat: 'decimal', currency: 'currency' },
  create_refund: { action: 'custom:payment_refund', kind: 'money_movement', amount: 'amount', amountFormat: 'decimal', currency: 'currency' },
  get_balance: { action: 'account.balance_read', kind: 'data_read', accountRef: 'account_id' },
};

// ── Fakes ───────────────────────────────────────────────────────────────────

function verification({ mandate = { status: 'valid' }, held = true, replayed = false, classification } = {}, request) {
  return {
    verificationId: 'agv_test',
    replayed,
    agent: {
      classification: classification ?? (request.agentProof.httpSignature ? 'verified_agent' : 'none'),
      mandate: request.mandateId ? mandate : undefined,
    },
    ...(request.mandateId && held ? {
      mandateReservation: {
        requested: true, performed: true, outcome: 'allowed', reservationId: RESERVATION_ID, reservationStatus: replayed ? 'committed' : 'reserved',
      },
    } : {}),
  };
}

function stubIdentity(answer = {}) {
  const calls = { verify: [], commit: [], release: [] };
  return {
    calls,
    agents: {
      async verify(request) { calls.verify.push(request); return verification(typeof answer === 'function' ? answer(request) : answer, request); },
      async commitReservation(id, options) { calls.commit.push({ id, options }); return { applied: true, outcome: 'committed' }; },
      async releaseReservation(id, options) { calls.release.push({ id, options }); return { applied: true, outcome: 'released' }; },
    },
  };
}

function toolResult(id, text, extra = {}) {
  return JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], ...extra } });
}

/** A Streamable HTTP MCP server: `handlers[method or tool name](message, res)`; records what reached it. */
async function fakeHttpUpstream(t, handlers = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'session-test' });
      res.write('id: g1\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info"}}\n\n');
      setTimeout(() => res.end('id: g2\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info"}}\n\n'), 80);
      return;
    }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const message = JSON.parse(body);
      seen.push({ body, headers: req.headers, method: message.method, tool: message.params && message.params.name });
      const handler = handlers[message.method === 'tools/call' ? message.params.name : message.method];
      if (handler) {
        handler(message, res);
        return;
      }
      if (!Object.prototype.hasOwnProperty.call(message, 'id')) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'session-test' });
      res.end(message.method === 'tools/call' ? toolResult(message.id, 'done') : JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {} }));
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, seen };
}

function config(upstream, extra = {}) {
  return {
    listen: { port: 0 },
    publicAuthority: AUTHORITY,
    policy: 'strict',
    upstream,
    tools: TOOLS,
    ...extra,
  };
}

async function startGate(t, gateConfig, identity, runtime = {}) {
  const logs = [];
  const gate = createAgentMcpGate(gateConfig, {
    identity, env: { UPSTREAM_AUTH: UPSTREAM_SECRET }, writeLog: (line) => logs.push(line), ...runtime,
  });
  const { port } = await gate.listen();
  t.after(() => gate.close());
  return { gate, port, logs, lines: () => logs.map((line) => JSON.parse(line)) };
}

function post(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const request = http.request({
      host: '127.0.0.1',
      port,
      path: '/mcp',
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream', host: AUTHORITY, ...headers,
      },
    }, (res) => {
      res.on('data', (chunk) => chunks.push(chunk.toString('utf8')));
      res.on('end', () => {
        const text = chunks.join('');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, chunks, text, json });
      });
    });
    request.on('error', reject);
    request.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
}

function toolCall(id, name, args, extra = {}) {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args, ...extra } };
}

const HTTP_UPSTREAM = (url) => ({ type: 'http', url, headers: { authorization: { fromEnv: 'UPSTREAM_AUTH' } } });

// ── Pass-through ────────────────────────────────────────────────────────────

test('pass-through: initialize, notifications and an SSE answer reach the agent unchanged and streamed', async (t) => {
  const upstream = await fakeHttpUpstream(t, {
    ping(message, res) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}\n\n');
      setTimeout(() => res.end(`data: {"jsonrpc":"2.0","id":${JSON.stringify(message.id)},"result":{}}\n\n`), 150);
    },
  });
  const identity = stubIdentity();
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);

  const init = { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };
  const initAnswer = await post(port, init);
  assert.equal(initAnswer.status, 200);
  assert.equal(initAnswer.headers['mcp-session-id'], 'session-test');
  assert.equal(upstream.seen[0].body, JSON.stringify(init));
  assert.equal(upstream.seen[0].headers.authorization, UPSTREAM_SECRET);

  const note = await post(port, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(note.status, 202);

  const streamed = await post(port, { jsonrpc: '2.0', id: 'p-1', method: 'ping' });
  assert.equal(streamed.headers['content-type'], 'text/event-stream');
  assert.ok(streamed.chunks.length >= 2, 'the progress event arrives before the final answer');
  assert.match(streamed.chunks[0], /notifications\/progress/);
  assert.match(streamed.text, /"id":"p-1","result":\{\}/);
  assert.equal(identity.calls.verify.length, 0);
});

test('pass-through: a GET stream is piped as it comes', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), stubIdentity());
  const events = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: '/mcp', headers: { accept: 'text/event-stream', 'mcp-session-id': 'session-test' } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk.toString('utf8')));
      res.on('end', () => resolve({ type: res.headers['content-type'], chunks }));
    });
  });
  assert.equal(events.type, 'text/event-stream');
  assert.ok(events.chunks.length >= 2);
  assert.match(events.chunks.join(''), /id: g2/);
});

// ── Tool calls ──────────────────────────────────────────────────────────────

test('allowed call: verified with the incoming signature and the public authority, forwarded as received, committed', async (t) => {
  const upstream = await fakeHttpUpstream(t, {
    create_payment(message, res) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50}}\n\n');
      setTimeout(() => res.end(`id: e1\ndata: ${toolResult(message.id, 'paid')}\n\n`), 50);
    },
  });
  const identity = stubIdentity();
  const { port, lines } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);

  const call = toolCall(7, 'create_payment', { amount: '125.50', currency: 'TRY' });
  const answer = await post(port, call, { ...SIGNED, ...ON_BEHALF });

  assert.equal(answer.status, 200);
  assert.match(answer.text, /notifications\/progress/);
  assert.match(answer.text, /"text":"paid"/);
  assert.equal(upstream.seen.length, 1);
  assert.equal(upstream.seen[0].body, JSON.stringify(call));
  assert.equal(upstream.seen[0].headers.signature, undefined, 'the agent signature is not passed upstream');

  const request = identity.calls.verify[0];
  assert.deepEqual(request.agentProof.httpSignature, {
    signature: SIGNED.signature, signatureInput: SIGNED['signature-input'], signatureAgent: SIGNED['signature-agent'], method: 'POST', authority: AUTHORITY, path: '/mcp',
  });
  assert.equal(request.amount, '12550');
  assert.equal(request.currency, 'TRY');
  assert.equal(request.subjectRef, SUBJECT);
  assert.equal(request.mandateId, MANDATE_ID);
  assert.equal(request.reserve, true);
  assert.equal(identity.calls.commit.length, 1);
  assert.equal(identity.calls.release.length, 0);
  const [line] = lines().filter((entry) => entry.event === 'tool_call');
  assert.equal(line.outcome, 'allow');
  assert.equal(line.settlement, 'committed');
  assert.equal(line.upstream, 'result');
});

test('Content-Digest: forwarded with the digest of the body the gate received (only when the header is there)', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = stubIdentity();
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);
  const text = JSON.stringify(toolCall(8, 'create_payment', { amount: '125.50', currency: 'TRY' }));
  const declared = `sha-256=:${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}:`;
  const answer = await post(port, text, { ...SIGNED, ...ON_BEHALF, 'content-digest': declared });
  assert.equal(answer.status, 200);
  const signature = identity.calls.verify[0].agentProof.httpSignature;
  assert.equal(signature.contentDigest, declared);
  assert.equal(signature.bodyDigest, declared, 'computed by the gate from the raw body it received');
  assert.equal(upstream.seen[0].body, text);

  await post(port, toolCall(9, 'create_payment', { amount: '125.50', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.equal(identity.calls.verify[1].agentProof.httpSignature.contentDigest, undefined);
  assert.equal(identity.calls.verify[1].agentProof.httpSignature.bodyDigest, undefined);
});

test('a verification that cannot reach Lunixi (a plain network error) fails closed with verify_unavailable', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const calls = { verify: 0, release: 0 };
  const identity = {
    agents: {
      async verify() { calls.verify += 1; throw new TypeError('fetch failed'); },
      async commitReservation() { return { applied: true, outcome: 'committed' }; },
      async releaseReservation() { calls.release += 1; return { applied: true, outcome: 'released' }; },
    },
  };
  const { port, lines } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);
  const answer = await post(port, toolCall(1, 'create_payment', { amount: '1.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.json.result._meta['com.lunixi/agent-gate'], { outcome: 'deny', reasonCodes: ['verify_unavailable'] });
  assert.equal(upstream.seen.length, 0);
  assert.equal(calls.verify, 1);
  const [line] = lines().filter((entry) => entry.event === 'tool_call');
  assert.deepEqual(line.verifyError, { statusCode: 0, code: null });
});

test('refused call never reaches the upstream and its hold is released', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = stubIdentity({ mandate: { status: 'exceeded', reason: 'per_transaction_limit' } });
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);

  const answer = await post(port, toolCall(1, 'create_payment', { amount: '900.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.equal(answer.status, 200);
  assert.equal(answer.json.result.isError, true);
  assert.deepEqual(answer.json.result._meta['com.lunixi/agent-gate'], { outcome: 'deny', reasonCodes: ['mandate_exceeded', 'per_transaction_limit'] });
  assert.equal(upstream.seen.length, 0);
  assert.equal(identity.calls.release.length, 1);
  assert.equal(identity.calls.commit.length, 0);
});

test('refused without a signature or without a mandate (strict)', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = stubIdentity();
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);
  const unsigned = await post(port, toolCall(1, 'create_payment', { amount: '1.00', currency: 'TRY' }), ON_BEHALF);
  assert.deepEqual(unsigned.json.result._meta['com.lunixi/agent-gate'].reasonCodes, ['agent_proof_missing']);
  const noMandate = await post(port, toolCall(2, 'create_payment', { amount: '1.00', currency: 'TRY' }), SIGNED);
  assert.deepEqual(noMandate.json.result._meta['com.lunixi/agent-gate'].reasonCodes, ['mandate_missing']);
  assert.equal(upstream.seen.length, 0);
});

test('upstream tool error (isError) and JSON-RPC error release the hold and reach the agent unchanged', async (t) => {
  const upstream = await fakeHttpUpstream(t, {
    create_refund(message, res) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(toolResult(message.id, 'refund failed', { isError: true }));
    },
    create_payment(message, res) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'bad arguments' } }));
    },
  });
  const identity = stubIdentity();
  const { port, lines } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);

  const failed = await post(port, toolCall(1, 'create_refund', { amount: '1.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.equal(failed.json.result.isError, true);
  assert.equal(failed.json.result.content[0].text, 'refund failed');
  const rpcError = await post(port, toolCall(2, 'create_payment', { amount: '1.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.equal(rpcError.json.error.code, -32602);

  assert.equal(identity.calls.release.length, 2);
  assert.ok(identity.calls.release.every((entry) => entry.options.idempotencyKey.endsWith('.release')));
  assert.equal(identity.calls.commit.length, 0);
  assert.deepEqual(lines().filter((entry) => entry.event === 'tool_call').map((entry) => entry.upstream), ['tool_error', 'rpc_error']);
});

test('upstream timeout after forwarding: outcome unknown, the hold is neither committed nor released, no retry', async (t) => {
  const upstream = await fakeHttpUpstream(t, { create_payment() { /* never answers */ } });
  const identity = stubIdentity();
  const { port, lines } = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { timeouts: { toolCallMs: 300 } }), identity);

  const answer = await post(port, toolCall(1, 'create_payment', { amount: '5.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.equal(answer.json.error.code, -32603);
  assert.deepEqual(answer.json.error.data.reasonCodes, [AgentMcpGateReasonCode.OUTCOME_UNKNOWN]);
  assert.equal(upstream.seen.length, 1, 'forwarded once, not retried');
  assert.equal(identity.calls.commit.length, 0);
  assert.equal(identity.calls.release.length, 0);
  const unknown = lines().find((entry) => entry.event === 'tool_call_outcome_unknown');
  assert.equal(unknown.upstream, 'timeout');
  assert.equal(unknown.settlement, 'left_to_expire');
  assert.equal(unknown.reservationId, RESERVATION_ID);
});

test('unmapped tool: refused as an unknown tool, never forwarded, nothing verified', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = stubIdentity();
  const { port, lines } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);
  const answer = await post(port, toolCall(1, 'delete_everything', {}), { ...SIGNED, ...ON_BEHALF });
  assert.equal(answer.json.error.code, -32602);
  assert.deepEqual(answer.json.error.data.reasonCodes, ['tool_not_mapped']);
  assert.equal(upstream.seen.length, 0);
  assert.equal(identity.calls.verify.length, 0);
  assert.deepEqual(lines().find((entry) => entry.event === 'tool_call').reasonCodes, ['tool_not_mapped']);
});

test('data_read under balanced: a verified agent passes without a mandate', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = stubIdentity();
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { policy: 'balanced' }), identity);
  const answer = await post(port, toolCall(1, 'get_balance', { account_id: 'acc-test-1' }), SIGNED);
  assert.equal(answer.json.result.content[0].text, 'done');
  assert.equal(upstream.seen.length, 1);
  const refused = await post(port, toolCall(2, 'create_payment', { amount: '1.00', currency: 'TRY' }), SIGNED);
  assert.deepEqual(refused.json.result._meta['com.lunixi/agent-gate'].reasonCodes, ['mandate_missing']);
});

test('the same call again (same request id) is refused as a duplicate and not forwarded twice', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const seenKeys = new Set();
  const identity = stubIdentity((request) => {
    const replayed = seenKeys.has(request.idempotencyKey);
    seenKeys.add(request.idempotencyKey);
    return { replayed };
  });
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { requestId: { header: 'idempotency-key' } }), identity);
  const headers = { ...SIGNED, ...ON_BEHALF, 'idempotency-key': 'order-test-1' };
  const first = await post(port, toolCall(1, 'create_payment', { amount: '1.00', currency: 'TRY' }), headers);
  assert.equal(first.json.result.content[0].text, 'done');
  const second = await post(port, toolCall(2, 'create_payment', { amount: '1.00', currency: 'TRY' }), headers);
  assert.deepEqual(second.json.result._meta['com.lunixi/agent-gate'].reasonCodes, ['duplicate_call']);
  assert.equal(upstream.seen.length, 1);
  const missing = await post(port, toolCall(3, 'create_payment', { amount: '1.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.deepEqual(missing.json.result._meta['com.lunixi/agent-gate'].reasonCodes, ['request_id_missing']);
});

test('signed authority: publicAuthority, a forwarded host only from the named trusted proxy', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = stubIdentity();
  const direct = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { publicAuthority: ['mcp.shop.example.com', 'mcp2.shop.example.com'] }), identity);
  await post(direct.port, toolCall(1, 'create_payment', { amount: '1.00', currency: 'TRY' }), {
    ...SIGNED, ...ON_BEHALF, host: 'internal.example:8080', 'x-forwarded-host': 'mcp2.shop.example.com',
  });
  assert.equal(identity.calls.verify[0].agentProof.httpSignature.authority, 'mcp.shop.example.com', 'forwarded host ignored without a trusted proxy');

  const proxied = await startGate(t, config(HTTP_UPSTREAM(upstream.url), {
    publicAuthority: ['mcp.shop.example.com', 'mcp2.shop.example.com'], trustedProxy: { addresses: ['127.0.0.1'] },
  }), identity);
  await post(proxied.port, toolCall(2, 'create_payment', { amount: '1.00', currency: 'TRY' }), {
    ...SIGNED, ...ON_BEHALF, host: 'internal.example:8080', 'x-forwarded-host': 'mcp2.shop.example.com',
  });
  assert.equal(identity.calls.verify[1].agentProof.httpSignature.authority, 'mcp2.shop.example.com');
});

// ── tools/list ──────────────────────────────────────────────────────────────

test('tools/list: only mapped tools by default (JSON and SSE answers), all tools when filtering is off', async (t) => {
  const tools = ['create_payment', 'delete_everything', 'get_balance'].map((name) => ({ name, inputSchema: { type: 'object' } }));
  let streamed = false;
  const upstream = await fakeHttpUpstream(t, {
    'tools/list': (message, res) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools } });
      if (streamed) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(`id: l1\ndata: ${body}\n\n`);
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(body);
      }
    },
  });
  const filtered = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), stubIdentity());
  const json = await post(filtered.port, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.deepEqual(json.json.result.tools.map((tool) => tool.name), ['create_payment', 'get_balance']);
  streamed = true;
  const sse = await post(filtered.port, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.match(sse.text, /^id: l1\n/);
  assert.doesNotMatch(sse.text, /delete_everything/);

  streamed = false;
  const open = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { filterToolsList: false }), stubIdentity());
  const all = await post(open.port, { jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.equal(all.json.result.tools.length, 3);
});

// ── Batches and malformed messages ──────────────────────────────────────────

test('batches are refused and never forwarded, even when they hold a tool call', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = stubIdentity();
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), identity);
  const answer = await post(port, [
    { jsonrpc: '2.0', id: 1, method: 'ping' },
    toolCall(2, 'create_payment', { amount: '1.00', currency: 'TRY' }),
  ], { ...SIGNED, ...ON_BEHALF });
  assert.equal(answer.status, 400);
  assert.equal(answer.json.error.code, -32600);
  assert.equal(upstream.seen.length, 0);
  assert.equal(identity.calls.verify.length, 0);
});

test('a message that repeats a member name, a header mismatch and a tool call without id are refused', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const { port } = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), stubIdentity());
  const smuggled = await post(port, '{"jsonrpc":"2.0","id":1,"method":"tools/list","method":"tools/call","params":{"name":"delete_everything"}}');
  assert.equal(smuggled.status, 400);
  const mismatch = await post(port, toolCall(2, 'create_payment', {}), { 'mcp-method': 'tools/call', 'mcp-name': 'get_balance' });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.json.error.code, -32020);
  const notification = await post(port, { jsonrpc: '2.0', method: 'tools/call', params: { name: 'create_payment' } });
  assert.equal(notification.status, 400);
  assert.equal(upstream.seen.length, 0);
});

// ── Logs ────────────────────────────────────────────────────────────────────

test('logs on stdout carry no secrets, references, signature headers or argument values', async () => {
  // The gate runs in its own process with the default log writer, so this
  // asserts on what really reaches stdout.
  const calls = [
    { body: toolCall(1, 'create_payment', { amount: '4321.09', currency: 'TRY' }), headers: { ...SIGNED, ...ON_BEHALF, 'mcp-session-id': 'session-test' } },
    { body: toolCall(2, 'create_refund', { amount: '4321.09', currency: 'TRY' }), headers: ON_BEHALF },
    { body: toolCall(3, 'unknown_tool', { amount: '4321.09' }), headers: { ...SIGNED, ...ON_BEHALF } },
  ];
  const script = `
    const http = require('node:http');
    const { createAgentMcpGate } = require(${JSON.stringify(require.resolve('../src'))});
    const post = (port, call) => new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', ...call.headers } }, (res) => { res.resume(); res.on('end', resolve); });
      req.on('error', resolve);
      req.end(JSON.stringify(call.body));
    });
    (async () => {
      const upstream = http.createServer((req) => { req.resume(); });
      await new Promise((resolve) => { upstream.listen(0, '127.0.0.1', resolve); });
      const agents = {
        async verify(r) {
          return { verificationId: 'agv_log', agent: { classification: r.agentProof.httpSignature ? 'verified_agent' : 'none', mandate: r.mandateId ? { status: 'valid' } : undefined },
            ...(r.mandateId ? { mandateReservation: { requested: true, performed: true, outcome: 'allowed', reservationId: 'res-log', reservationStatus: 'reserved' } } : {}) };
        },
        async commitReservation() { return { applied: true }; },
        async releaseReservation() { return { applied: true }; },
      };
      const config = ${JSON.stringify(config({ type: 'http', url: 'http://127.0.0.1:1/mcp', headers: { authorization: { fromEnv: 'UPSTREAM_AUTH' } } }, { timeouts: { toolCallMs: 200 } }))};
      config.upstream.url = 'http://127.0.0.1:' + upstream.address().port + '/mcp';
      const gate = createAgentMcpGate(config, { identity: { agents }, env: { UPSTREAM_AUTH: ${JSON.stringify(UPSTREAM_SECRET)} } });
      const { port } = await gate.listen();
      for (const call of ${JSON.stringify(calls)}) await post(port, call);
      await gate.close();
      upstream.closeAllConnections();
      upstream.close();
    })();
  `;
  const { execFile } = require('node:child_process');
  const out = await new Promise((resolve, reject) => {
    execFile(process.execPath, ['-e', script], { timeout: 20000, env: { PATH: process.env.PATH } }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  assert.match(out, /"event":"tool_call_outcome_unknown"/);
  assert.match(out, /"reasonCodes":\["tool_not_mapped"\]/);
  for (const secret of [UPSTREAM_SECRET, 'upstream-test-secret', SUBJECT, MANDATE_ID, '4321.09', '432109', SIGNED.signature, 'kid-test', 'session-test']) {
    assert.equal(out.includes(secret), false, `stdout must not contain ${secret}`);
  }
  for (const line of out.trim().split('\n')) assert.doesNotThrow(() => JSON.parse(line));
});

// ── stdio upstream ──────────────────────────────────────────────────────────

const STDIO_SERVER = `
const rl = require('node:readline').createInterface({ input: process.stdin });
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'tools/call' && m.params.name === 'crash') process.exit(3);
  if (m.method === 'tools/call') {
    out({ jsonrpc: '2.0', id: 'own-1', method: 'roots/list' });
    out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'id=' + m.id + ' env=' + (process.env.TOOL_KEY ? 'set' : 'unset') + ' lunixi=' + (Object.keys(process.env).some((k) => k.startsWith('LUNIXI_')) ? 'leaked' : 'absent') }] } });
    return;
  }
  if (m.method === 'tools/list') { out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'create_payment' }, { name: 'hidden' }] } }); return; }
  if ('id' in m && m.method) out({ jsonrpc: '2.0', id: m.id, result: { seenId: m.id } });
});
`;

test('stdio upstream: ids mapped per request, only named variables passed, a mapped call commits', async (t) => {
  const identity = stubIdentity();
  const { port } = await startGate(t, config({
    type: 'stdio', command: process.execPath, args: ['-e', STDIO_SERVER], env: { TOOL_KEY: { fromEnv: 'UPSTREAM_AUTH' } }, stderr: 'ignore',
  }), identity, { env: { UPSTREAM_AUTH: UPSTREAM_SECRET, LUNIXI_PRIVATE_KEY: 'must-not-reach-the-child', PATH: process.env.PATH } });

  const [a, b] = await Promise.all([post(port, { jsonrpc: '2.0', id: 1, method: 'ping' }), post(port, { jsonrpc: '2.0', id: 1, method: 'ping' })]);
  assert.equal(a.json.id, 1);
  assert.equal(b.json.id, 1);
  assert.notEqual(a.json.result.seenId, b.json.result.seenId, 'two agents with the same id get separate upstream ids');

  const listed = await post(port, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(listed.json.result.tools.map((tool) => tool.name), ['create_payment']);

  const paid = await post(port, toolCall('c-1', 'create_payment', { amount: '10.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.equal(paid.json.id, 'c-1');
  assert.match(paid.json.result.content[0].text, /env=set lunixi=absent/);
  assert.equal(identity.calls.commit.length, 1);

  const get = await new Promise((resolve) => { http.get({ host: '127.0.0.1', port, path: '/mcp' }, (res) => { res.resume(); resolve(res.statusCode); }); });
  assert.equal(get, 405);
});

test('stdio upstream that exits: the call in flight is an unknown outcome and the gate reports a fatal error', async (t) => {
  const identity = stubIdentity();
  let fatal = null;
  const { port, lines } = await startGate(t, config({
    type: 'stdio', command: process.execPath, args: ['-e', STDIO_SERVER], stderr: 'ignore',
  }, { tools: { ...TOOLS, crash: { action: 'custom:crash_test', kind: 'commitment' } } }), identity, {
    env: { PATH: process.env.PATH }, onFatal: (event) => { fatal = event; },
  });
  const answer = await post(port, toolCall(1, 'crash', {}), { ...SIGNED, ...ON_BEHALF });
  assert.deepEqual(answer.json.error.data.reasonCodes, ['outcome_unknown']);
  assert.equal(identity.calls.release.length, 0);
  assert.equal(identity.calls.commit.length, 0);
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(fatal.reason, 'upstream_exited');
  assert.equal(fatal.code, 3);
  assert.ok(lines().some((entry) => entry.event === 'upstream_exited'));
  const after = await post(port, { jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.equal(after.status, 503);
});

// ── Configuration ───────────────────────────────────────────────────────────

function issuesOf(value) {
  try {
    checkAgentMcpGateConfig(value);
  } catch (error) {
    assert.ok(error instanceof AgentMcpGateConfigError);
    return error;
  }
  assert.fail('the configuration was accepted');
  return null;
}

test('config: required fields, secrets only from the environment, field-named errors without values', () => {
  const missing = issuesOf({ listen: { port: 1 }, upstream: { type: 'http', url: 'https://up.example.com/mcp' }, tools: TOOLS });
  const fields = missing.issues.map((entry) => entry.field);
  assert.ok(fields.includes('publicAuthority'));
  assert.ok(fields.includes('policy'));

  const literal = issuesOf(config({ type: 'http', url: 'https://up.example.com/mcp', headers: { authorization: 'Bearer literal-secret-value' } }));
  assert.equal(literal.issues[0].field, 'upstream.headers.authorization');
  assert.equal(literal.message.includes('literal-secret-value'), false);

  const urlSecret = issuesOf(config({ type: 'http', url: 'https://user:pass-secret@up.example.com/mcp?key=query-secret' }));
  assert.equal(urlSecret.message.includes('pass-secret'), false);
  assert.equal(urlSecret.message.includes('query-secret'), false);

  const plain = issuesOf(config({ type: 'http', url: 'http://up.example.com/mcp' }));
  assert.equal(plain.issues[0].field, 'upstream.url');

  const leak = issuesOf(config({ type: 'stdio', command: 'server', inheritEnv: ['PATH', 'LUNIXI_PRIVATE_KEY'] }));
  assert.equal(leak.issues[0].field, 'upstream.inheritEnv[1]');

  const tools = issuesOf(config({ type: 'http', url: 'https://up.example.com/mcp' }, {
    tools: { pay: { action: 'payment.card', amount: 'amount', currency: 'currency' }, refund: { action: 'payment.card', kind: 'money_movement' }, odd: { action: 'x', kind: 'data_read', extra: 1 } },
  }));
  const toolFields = tools.issues.map((entry) => entry.field);
  assert.ok(toolFields.includes('tools.pay.kind'));
  assert.ok(toolFields.includes('tools.refund'));
  assert.ok(toolFields.includes('tools.odd.extra'));

  const unknown = issuesOf(config({ type: 'http', url: 'https://up.example.com/mcp' }, { policies: 'strict', timeouts: { toolCallMs: 900000 } }));
  const unknownFields = unknown.issues.map((entry) => entry.field);
  assert.ok(unknownFields.includes('policies'));
  assert.ok(unknownFields.includes('timeouts.toolCallMs'), 'a call must not outlive its hold');
});

test('config: missing environment variables are named at start; --check describes the tool table', () => {
  const gateConfig = config({ type: 'http', url: 'https://up.example.com/mcp', headers: { authorization: { fromEnv: 'UPSTREAM_AUTH' } } }, { policy: 'balanced' });
  assert.throws(() => createAgentMcpGate(gateConfig, { identity: stubIdentity(), env: {} }), (error) => {
    assert.ok(error instanceof AgentMcpGateConfigError);
    assert.match(error.message, /UPSTREAM_AUTH is not set/);
    return true;
  });
  assert.throws(() => createAgentMcpGate(gateConfig, { env: { UPSTREAM_AUTH: 'x' } }), /LUNIXI_KEY_ID is not set/);

  const text = describeAgentMcpGate(checkAgentMcpGateConfig(gateConfig), { UPSTREAM_AUTH: UPSTREAM_SECRET });
  assert.match(text, /get_balance\s+account\.balance_read\s+data_read/);
  assert.match(text, /allowed for a verified agent/);
  assert.match(text, /UPSTREAM_AUTH\s+set/);
  assert.equal(text.includes(UPSTREAM_SECRET), false);
});

// ── Agent sessions ──────────────────────────────────────────────────────────

const SESSION_TOKEN = `ags_${'G'.repeat(43)}`;

function sessionIdentity(session) {
  const base = stubIdentity();
  const verify = base.agents.verify;
  base.agents.verify = async (request) => {
    const answer = await verify(request);
    return session === undefined ? answer : { ...answer, session };
  };
  return base;
}

test('session: the header token is sent with the verification, never logged and never forwarded upstream', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const identity = sessionIdentity({ status: 'active', binding: 'matched' });
  const { port, logs, lines } = await startGate(t, config(HTTP_UPSTREAM(upstream.url), {
    session: { required: true }, forwardRequestHeaders: ['x-request-source'],
  }), identity);

  const answer = await post(port, toolCall(11, 'create_payment', { amount: '10.00', currency: 'TRY' }),
    { ...SIGNED, ...ON_BEHALF, 'lunixi-agent-session': SESSION_TOKEN, 'x-request-source': 'agent' });
  assert.equal(answer.status, 200);
  assert.match(answer.text, /"text":"done"/);
  assert.equal(identity.calls.verify[0].sessionToken, SESSION_TOKEN);
  assert.equal(upstream.seen.length, 1);
  assert.equal(upstream.seen[0].headers['lunixi-agent-session'], undefined, 'the session header never reaches the upstream');
  assert.equal(upstream.seen[0].body.includes(SESSION_TOKEN), false);
  assert.equal(logs.join('').includes(SESSION_TOKEN), false, 'the token is never logged');
  const [line] = lines().filter((entry) => entry.event === 'tool_call');
  assert.deepEqual(line.session, { presented: true, status: 'active', binding: 'matched' });
});

test('session: missing (required), ended or bound to another agent is refused and never forwarded', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const missing = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { session: { required: true } }), sessionIdentity(undefined));
  const refused = await post(missing.port, toolCall(1, 'create_payment', { amount: '10.00', currency: 'TRY' }), { ...SIGNED, ...ON_BEHALF });
  assert.deepEqual(refused.json.result._meta['com.lunixi/agent-gate'].reasonCodes, ['session_missing']);

  for (const [session, reason] of [[{ status: 'ended', binding: 'matched' }, 'session_not_active'], [{ status: 'active', binding: 'key_mismatch' }, 'session_binding_mismatch']]) {
    const identity = sessionIdentity(session);
    const gate = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { session: { header: 'x-agent-session' } }), identity);
    const answer = await post(gate.port, toolCall(2, 'create_payment', { amount: '10.00', currency: 'TRY' }),
      { ...SIGNED, ...ON_BEHALF, 'x-agent-session': SESSION_TOKEN });
    assert.deepEqual(answer.json.result._meta['com.lunixi/agent-gate'].reasonCodes, [reason]);
    assert.equal(identity.calls.verify[0].sessionToken, SESSION_TOKEN);
    assert.equal(gate.logs.join('').includes(SESSION_TOKEN), false);
  }
  assert.equal(upstream.seen.length, 0);
});

test('config: session header checks; --check shows the session line', () => {
  const upstream = { type: 'http', url: 'https://up.example.com/mcp' };
  const forwarded = issuesOf(config(upstream, { session: { header: 'Lunixi-Agent-Session' }, forwardRequestHeaders: ['lunixi-agent-session'] }));
  assert.ok(forwarded.issues.some((entry) => entry.field === 'forwardRequestHeaders'));
  for (const header of ['mcp-session-id', 'content-type', 'bad header']) {
    assert.ok(issuesOf(config(upstream, { session: { header } })).issues.some((entry) => entry.field === 'session.header'), header);
  }
  assert.ok(issuesOf(config(upstream, { session: { required: 'yes' } })).issues.some((entry) => entry.field === 'session.required'));
  assert.ok(issuesOf(config(upstream, { session: { token: 'x' } })).issues.some((entry) => entry.field === 'session.token'));

  const settings = checkAgentMcpGateConfig(config(upstream, { session: { required: true } }));
  assert.deepEqual({ ...settings.session }, { header: 'lunixi-agent-session', required: true });
  assert.match(describeAgentMcpGate(settings), /Agent session:\s+header lunixi-agent-session \(required/);
  assert.match(describeAgentMcpGate(checkAgentMcpGateConfig(config(upstream))), /Agent session:\s+not used/);
});

// ── Signed body (`requireBodyBound`) ────────────────────────────────────────

function boundIdentity(bodyBound) {
  const base = stubIdentity();
  const verify = base.agents.verify;
  base.agents.verify = async (request) => {
    const answer = await verify(request);
    return bodyBound === undefined ? answer : { ...answer, bodyBound };
  };
  return base;
}

function digestHeader(body) {
  return { 'content-digest': `sha-256=:${crypto.createHash('sha256').update(body).digest('base64')}:` };
}

test('signed body: the arguments are checked against the signed body; requireBodyBound refuses an unbound call', async (t) => {
  const upstream = await fakeHttpUpstream(t);
  const body = JSON.stringify(toolCall(21, 'create_payment', { amount: '10.00', currency: 'TRY' }));

  const bound = boundIdentity(true);
  const allowed = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { requireBodyBound: true }), bound);
  const answer = await post(allowed.port, body, { ...SIGNED, ...ON_BEHALF, ...digestHeader(body) });
  assert.match(answer.text, /"text":"done"/);
  assert.equal(bound.calls.verify[0].agentProof.httpSignature.bodyDigest, digestHeader(body)['content-digest']);
  const [line] = allowed.lines().filter((entry) => entry.event === 'tool_call');
  assert.equal(line.argumentsBodyCheck, 'matched');
  assert.equal(allowed.logs.join('').includes('10.00'), false, 'the arguments are never logged');

  const unbound = boundIdentity(false);
  const refusedGate = await startGate(t, config(HTTP_UPSTREAM(upstream.url), { requireBodyBound: true }), unbound);
  const refused = await post(refusedGate.port, body, { ...SIGNED, ...ON_BEHALF, ...digestHeader(body) });
  assert.deepEqual(refused.json.result._meta['com.lunixi/agent-gate'].reasonCodes, ['body_not_bound']);
  assert.equal(unbound.calls.release.length, 1);
  assert.equal(upstream.seen.length, 1, 'the refused call was not forwarded');

  const plain = await startGate(t, config(HTTP_UPSTREAM(upstream.url)), boundIdentity(undefined));
  const passed = await post(plain.port, body, { ...SIGNED, ...ON_BEHALF });
  assert.match(passed.text, /"text":"done"/, 'without requireBodyBound the gate behaves as before');
  assert.equal(plain.lines().find((entry) => entry.event === 'tool_call').argumentsBodyCheck, 'not_available');
});

test('config: requireBodyBound is true, false or "auto"; --check shows it only when set', () => {
  const upstream = { type: 'http', url: 'https://up.example.com/mcp' };
  assert.ok(issuesOf(config(upstream, { requireBodyBound: 'always' })).issues.some((entry) => entry.field === 'requireBodyBound'));
  const auto = checkAgentMcpGateConfig(config(upstream, { requireBodyBound: 'auto' }));
  assert.equal(auto.requireBodyBound, 'auto');
  assert.match(describeAgentMcpGate(auto), /Signed body:\s+required for money movements and commitments under strict/);
  const unset = checkAgentMcpGateConfig(config(upstream));
  assert.equal('requireBodyBound' in unset, false);
  assert.equal(/Signed body:/.test(describeAgentMcpGate(unset)), false);
});
