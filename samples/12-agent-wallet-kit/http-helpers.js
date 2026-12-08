'use strict';

/*
 * Small Express helpers shared by the routers: async handlers and one error
 * answer. Errors never carry a token, a signature, an amount or a user id:
 * only a code the wallet app can show.
 */

const { ApiError, ConfigurationError } = require('../../src');
const { WalletError } = require('./wallet-store');

const NO_STORE = { 'Cache-Control': 'no-store' };

/** Wraps an async handler so a rejected promise reaches the error middleware. */
const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

/** Answers with `{ code }` and no store. */
function reply(res, status, body) {
  res.status(status).set(NO_STORE).json(body);
}

/** The last middleware of the app. */
function errorAnswer(error, req, res, next) {
  void req; void next;
  if (error instanceof WalletError) return reply(res, 422, { code: error.code });
  if (error instanceof ConfigurationError) return reply(res, 400, { code: 'request_invalid' });
  if (error instanceof ApiError) {
    const status = [400, 403, 404, 409, 422].includes(error.statusCode) ? error.statusCode : 502;
    return reply(res, status, { code: error.code || 'lunixi_unavailable' });
  }
  return reply(res, 500, { code: 'internal_error' });
}

module.exports = { route, reply, errorAnswer };
