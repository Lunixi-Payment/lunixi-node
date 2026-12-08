'use strict';

/**
 * JSON-lines log of the agent MCP gate (stdout by default): one line per
 * tool call and a few lifecycle lines. A line carries names, decisions,
 * reason codes, ids and timings only: never argument values, customer or
 * mandate references, session ids, signature headers or upstream
 * credentials.
 */

const MAX_TEXT = 128;

function clip(value) {
  return typeof value === 'string' && value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
}

function createGateLog(write) {
  const out = typeof write === 'function' ? write : (line) => { process.stdout.write(line); };
  return function log(event, fields = {}) {
    const entry = { ts: new Date().toISOString(), component: 'lunixi-agent-gate', event, ...fields };
    if (entry.tool !== undefined) entry.tool = clip(entry.tool);
    try {
      out(`${JSON.stringify(entry)}\n`);
    } catch {
      // Logging never changes the outcome of a call.
    }
  };
}

module.exports = { createGateLog };
