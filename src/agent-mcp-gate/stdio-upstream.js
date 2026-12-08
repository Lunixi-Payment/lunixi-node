'use strict';

const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const {
  RpcErrorCode, parseMessage, replaceId, messageKind, errorResponse,
} = require('./json-rpc');
const { UpstreamUnavailableError } = require('./http-upstream');

/**
 * The upstream MCP server as a child process speaking newline-delimited
 * JSON-RPC on stdin / stdout (MCP stdio transport).
 *
 * Many agents share one process, so the gate gives every forwarded request
 * its own id and maps the answer back; the rest of each message is sent
 * byte for byte (line breaks between JSON tokens become spaces, as the
 * transport forbids embedded newlines). The child gets only the
 * environment variables the configuration names. Requests the child sends
 * on its own are answered with "method not found"; its notifications are
 * not relayed. There is no restart: when the child exits, `onExit` is
 * called and every pending request fails.
 */

const ID_PREFIX = 'lunixi-gate-';
const STOP_GRACE_MS = 2000;

function createStdioUpstream({ command, args, cwd, env, stderr, maxLineBytes, onExit }) {
  let child = null;
  let exited = false;
  let stopping = false;
  let counter = 0;
  const pending = new Map();
  let exitPromise = null;

  function failAll(reason) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new UpstreamUnavailableError(reason));
    }
    pending.clear();
  }

  function writeLine(text) {
    if (!child || exited) throw new UpstreamUnavailableError('exited');
    child.stdin.write(`${text.replace(/[\r\n]/g, ' ')}\n`);
  }

  function onLine(line) {
    if (line.trim() === '') return;
    const parsed = parseMessage(line);
    if (!parsed.ok) return;
    const kind = messageKind(parsed.message);
    if (kind === 'response' && typeof parsed.message.id === 'string' && pending.has(parsed.message.id)) {
      const entry = pending.get(parsed.message.id);
      pending.delete(parsed.message.id);
      clearTimeout(entry.timer);
      const text = parsed.idSpan ? replaceId(line, parsed.idSpan, entry.originalId) : line;
      entry.resolve({ message: { ...parsed.message, id: entry.originalId }, text });
      return;
    }
    if (kind === 'request') {
      // Server-to-client requests cannot be routed to one of many agents.
      try {
        writeLine(JSON.stringify(errorResponse(parsed.message.id, RpcErrorCode.METHOD_NOT_FOUND, 'Not available through the agent gate.')));
      } catch {
        // The child is gone; nothing to answer.
      }
    }
  }

  function start() {
    return new Promise((resolve, reject) => {
      child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', stderr === 'inherit' ? 'inherit' : 'ignore'], windowsHide: true });
      const decoder = new StringDecoder('utf8');
      let buffer = '';
      let discarding = false;
      child.stdout.on('data', (chunk) => {
        buffer += decoder.write(chunk);
        let index = buffer.indexOf('\n');
        while (index !== -1) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (discarding) discarding = false;
          else onLine(line.replace(/\r$/, ''));
          index = buffer.indexOf('\n');
        }
        if (buffer.length > maxLineBytes) {
          // A message larger than the cap is dropped; its request times out.
          buffer = '';
          discarding = true;
        }
      });
      child.stdin.on('error', () => {});
      exitPromise = new Promise((done) => {
        child.on('exit', (code, signal) => {
          exited = true;
          failAll('exited');
          done();
          if (!stopping && onExit) onExit({ code, signal });
        });
      });
      child.once('spawn', () => resolve());
      child.once('error', (error) => {
        exited = true;
        failAll('exited');
        reject(new UpstreamUnavailableError(error && error.code ? error.code : 'spawn_failed'));
      });
    });
  }

  /**
   * Sends one request (a parsed message whose text has an id span) and
   * resolves with `{ message, text }` of the answer, with the agent's id
   * restored. Rejects with `UpstreamUnavailableError` (`timeout`, `exited`).
   */
  function request(parsed, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!child || exited) {
        reject(new UpstreamUnavailableError('exited'));
        return;
      }
      counter += 1;
      const id = `${ID_PREFIX}${counter}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new UpstreamUnavailableError('timeout'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer, originalId: parsed.message.id });
      try {
        writeLine(replaceId(parsed.text, parsed.idSpan, id));
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
      }
    });
  }

  /** Sends a notification or a response as is. */
  function notify(parsed) {
    writeLine(parsed.text);
  }

  /** Closes stdin, then escalates to SIGTERM and SIGKILL (MCP stdio shutdown). */
  async function stop() {
    if (!child || exited) return;
    stopping = true;
    const wait = (ms) => Promise.race([exitPromise, new Promise((resolve) => { setTimeout(resolve, ms).unref(); })]);
    child.stdin.end();
    await wait(STOP_GRACE_MS);
    if (!exited) child.kill('SIGTERM');
    await wait(STOP_GRACE_MS);
    if (!exited) child.kill('SIGKILL');
    await exitPromise;
  }

  return {
    type: 'stdio', start, request, notify, stop, isRunning: () => Boolean(child) && !exited,
  };
}

module.exports = { createStdioUpstream };
