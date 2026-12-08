'use strict';

const { StringDecoder } = require('node:string_decoder');

/**
 * A minimal incremental parser for a `text/event-stream` body, used only on
 * the responses the gate has to read (tool calls and, when filtering,
 * tool lists). Every other stream is piped through untouched.
 *
 * Each event is reported as `{ raw, data }`: `raw` is the event's lines as
 * received (ids, event names, retry fields and comments kept) followed by a
 * blank line, ready to be written to the agent; `data` is the joined `data:`
 * field or null when the event has none.
 */
class SseEventTooLargeError extends Error {}

function createSseParser({ maxEventBytes, onEvent }) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let lines = [];
  let size = 0;

  function dispatch() {
    if (lines.length === 0) return;
    const dataLines = [];
    for (const line of lines) {
      if (line === 'data') dataLines.push('');
      else if (line.startsWith('data:')) dataLines.push(line.slice(line[5] === ' ' ? 6 : 5));
    }
    const event = { raw: `${lines.join('\n')}\n\n`, data: dataLines.length > 0 ? dataLines.join('\n') : null };
    lines = [];
    size = 0;
    onEvent(event);
  }

  function consume(final) {
    let start = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      const c = buffer[i];
      if (c !== '\n' && c !== '\r') continue;
      if (c === '\r' && i === buffer.length - 1 && !final) break; // may be the first half of \r\n
      const line = buffer.slice(start, i);
      if (c === '\r' && buffer[i + 1] === '\n') i += 1;
      start = i + 1;
      if (line === '') {
        dispatch();
      } else {
        lines.push(line);
        size += line.length + 1;
      }
    }
    buffer = buffer.slice(start);
  }

  return {
    push(chunk) {
      buffer += decoder.write(chunk);
      consume(false);
      // Counted in UTF-16 units of the event still open: close enough for a cap.
      if (size + buffer.length > maxEventBytes) throw new SseEventTooLargeError('An event of the upstream stream is too large.');
    },
    end() {
      buffer += decoder.end();
      consume(true);
      // An event without its closing blank line is incomplete and is dropped (as the SSE standard does).
      buffer = '';
      lines = [];
      size = 0;
    },
  };
}

module.exports = { createSseParser, SseEventTooLargeError };
