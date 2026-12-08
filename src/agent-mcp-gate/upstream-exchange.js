'use strict';

const { parseMessage, messageKind } = require('./json-rpc');
const { readBody } = require('./http-upstream');
const { createSseParser } = require('./sse');

/**
 * One request whose answer the gate has to read (a tool call, or a tool
 * list it filters). Resolves to one of:
 *
 *   { type: 'final', message, text, raw, headers }   the JSON-RPC response to this request
 *                                                     (raw: the SSE event, when streamed)
 *   { type: 'http_status', status, headers, body }   the upstream answered with a non-2xx status
 *   { type: 'lost', reason }                          no answer: timeout, connection, exited,
 *                                                     malformed, too_large, stream_ended
 *
 * Events before the final response (progress, log messages, legacy
 * server requests) are relayed with `onSseStart` / `onSseEvent` as they
 * arrive. `timeoutMs` bounds the whole exchange. With `keepOnClientClose`
 * the upstream request continues when the agent goes away, so a forwarded
 * tool call still learns its outcome.
 */
function createExchange({ upstream, maxResultBytes }) {
  if (upstream.type === 'stdio') {
    return async function stdioExchange({ parsed }, { timeoutMs }) {
      try {
        const answer = await upstream.request(parsed, timeoutMs);
        return { type: 'final', message: answer.message, text: answer.text, raw: null, headers: {} };
      } catch (error) {
        return { type: 'lost', reason: error && error.reason ? error.reason : 'connection' };
      }
    };
  }

  return function httpExchange({ req, res, body, parsed }, { timeoutMs, onSseStart, onSseEvent, keepOnClientClose }) {
    return new Promise((resolve) => {
      let done = false;
      let abort = () => {};
      const finish = (outcome) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        abort();
        resolve(outcome);
      };
      const timer = setTimeout(() => finish({ type: 'lost', reason: 'timeout' }), timeoutMs);
      if (!keepOnClientClose) {
        res.on('close', () => {
          if (!res.writableFinished) finish({ type: 'lost', reason: 'client_closed' });
        });
      }

      upstream.send({ method: 'POST', headers: req.headers, body }).then(({ response, abort: stop }) => {
        abort = stop;
        if (done) {
          stop();
          return;
        }
        const headers = upstream.responseHeaders(response);
        const status = response.statusCode;
        const type = String(response.headers['content-type'] || '').toLowerCase();

        if (status < 200 || status > 299) {
          readBody(response, maxResultBytes)
            .then((data) => finish({ type: 'http_status', status, headers, body: data }))
            .catch(() => finish({ type: 'http_status', status, headers, body: Buffer.alloc(0) }));
          return;
        }

        const isAnswer = (message) => messageKind(message) === 'response' && message.id === parsed.message.id;

        if (type.startsWith('application/json')) {
          readBody(response, maxResultBytes).then((data) => {
            const text = data.toString('utf8');
            const answer = parseMessage(text);
            if (!answer.ok || !isAnswer(answer.message)) finish({ type: 'lost', reason: 'malformed' });
            else finish({ type: 'final', message: answer.message, text, raw: null, headers });
          }).catch((error) => finish({ type: 'lost', reason: error && error.message === 'too_large' ? 'too_large' : 'connection' }));
          return;
        }

        if (type.startsWith('text/event-stream')) {
          if (onSseStart) onSseStart(headers);
          const parser = createSseParser({
            maxEventBytes: maxResultBytes,
            onEvent(event) {
              if (done) return;
              if (event.data !== null && event.data !== '') {
                const answer = parseMessage(event.data);
                if (answer.ok && isAnswer(answer.message)) {
                  finish({ type: 'final', message: answer.message, text: event.data, raw: event.raw, headers });
                  return;
                }
              }
              if (onSseEvent) onSseEvent(event.raw);
            },
          });
          response.on('data', (chunk) => {
            if (done) return;
            try {
              parser.push(chunk);
            } catch {
              finish({ type: 'lost', reason: 'too_large' });
            }
          });
          response.on('end', () => {
            if (!done) parser.end();
            finish({ type: 'lost', reason: 'stream_ended' });
          });
          response.on('error', () => finish({ type: 'lost', reason: 'connection' }));
          response.on('close', () => finish({ type: 'lost', reason: 'connection' }));
          return;
        }

        // 202 or another body for a request: there is no answer to read.
        response.resume();
        finish({ type: 'lost', reason: 'malformed' });
      }).catch((error) => finish({ type: 'lost', reason: error && error.reason ? error.reason : 'connection' }));
    });
  };
}

module.exports = { createExchange };
