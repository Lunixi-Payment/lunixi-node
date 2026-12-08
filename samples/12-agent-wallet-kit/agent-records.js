'use strict';

/*
 * What the wallet keeps about agents, in memory for the sample: which user a
 * mandate created at consent belongs to (the agent logs in with it), which
 * agent session a presented token is, and which Lunixi hold (reservation) a
 * wallet operation used. Put it in your database. The user's list of
 * mandates comes from Lunixi (`agentMandates.search`), not from here.
 *
 * The session token is never stored: only its SHA-256, to find the session
 * when the agent presents the token again.
 */

const crypto = require('node:crypto');

const tokenKey = (token) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

function createAgentRecords() {
  /** mandateId → userId */
  const userByMandate = new Map();
  /** sha256(token) → { sessionId, mandateId, userId } */
  const sessionsByToken = new Map();
  /** sessionId → sha256(token) */
  const tokenBySession = new Map();
  /** guard call key (the operation's idempotency key) → { operationId, userId, reservationId } */
  const operations = new Map();

  return {
    addMandate(userId, mandateId) {
      userByMandate.set(mandateId, userId);
    },
    ownerOfMandate: (mandateId) => userByMandate.get(mandateId) ?? null,
    forgetUser(userId) {
      for (const [mandateId, owner] of userByMandate) if (owner === userId) userByMandate.delete(mandateId);
      for (const [key, session] of sessionsByToken) {
        if (session.userId === userId) {
          sessionsByToken.delete(key);
          tokenBySession.delete(session.sessionId);
        }
      }
    },

    addSession(token, session) {
      const key = tokenKey(token);
      sessionsByToken.set(key, session);
      tokenBySession.set(session.sessionId, key);
    },
    sessionOfToken: (token) => (typeof token === 'string' && token !== '' ? sessionsByToken.get(tokenKey(token)) ?? null : null),
    sessionById(sessionId) {
      const key = tokenBySession.get(sessionId);
      return key ? sessionsByToken.get(key) ?? null : null;
    },
    dropSession(sessionId) {
      const key = tokenBySession.get(sessionId);
      if (key) sessionsByToken.delete(key);
      tokenBySession.delete(sessionId);
    },
    /** A revoked mandate's sessions are ended by Lunixi; forget their tokens here too. */
    dropSessionsOfMandate(mandateId) {
      for (const [key, session] of sessionsByToken) {
        if (session.mandateId === mandateId) {
          sessionsByToken.delete(key);
          tokenBySession.delete(session.sessionId);
        }
      }
    },

    /** A retried call (same key) updates its record; a reservation id already kept stays. */
    recordOperation(callKey, operation) {
      operations.set(callKey, { ...operations.get(callKey), ...operation });
    },
    operationsOf: (userId) => [...operations.values()].filter((operation) => operation.userId === userId),
  };
}

module.exports = { createAgentRecords };
