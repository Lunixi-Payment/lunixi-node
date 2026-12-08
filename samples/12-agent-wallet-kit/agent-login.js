'use strict';

/*
 * The agent logs in with the user's mandate instead of the user's password.
 *
 *   POST /agent/login    { mandateId, loginId }  → { sessionToken, expiresAt, idleExpiresAt }
 *   POST /agent/refresh  header Agent-Session    → { expiresAt }
 *   POST /agent/logout   header Agent-Session    → 204
 *
 * Every request is signed by the agent (HTTP message signature, `Signature`,
 * `Signature-Input`, `Signature-Agent`, and `Content-Digest` for the body);
 * Lunixi verifies the signature and the mandate. The session token is a
 * secret: it is returned once, only in this response body, never logged, and
 * the wallet keeps only its hash (agent-records.js).
 */

const express = require('express');
const { requestProofReader, idempotencyKeyOf } = require('./agent-proof');
const { route, reply } = require('./http-helpers');

const SESSION_HEADER = 'agent-session';
const LOGIN_ID = /^[A-Za-z0-9._-]{8,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createAgentLoginRouter({ lunixi, records, publicHost }) {
  const router = express.Router();
  const proofOf = requestProofReader(publicHost);
  const agents = lunixi.identity.agents;

  router.post('/login', route(async (req, res) => {
    const { mandateId, loginId } = req.body ?? {};
    if (typeof mandateId !== 'string' || !UUID.test(mandateId) || typeof loginId !== 'string' || !LOGIN_ID.test(loginId)) {
      return reply(res, 400, { code: 'login_invalid' });
    }
    const proof = proofOf(req);
    if (!proof.httpSignature) return reply(res, 401, { code: 'agent_proof_missing' });
    // The user comes from your own record of the consent, never from the agent.
    const userId = records.ownerOfMandate(mandateId);
    if (!userId) return reply(res, 403, { code: 'login_refused' });

    const opening = await agents.openSession({
      agentProof: { httpSignature: proof.httpSignature },
      surface: 'api',
      mandateId,
      subjectRef: userId,
      // The agent repeats the same loginId when it retries the same login.
      idempotencyKey: `login:${mandateId}:${loginId}`,
      ttlSeconds: 900,
      idleTimeoutSeconds: 300,
    });
    const { session } = opening;
    // Let the agent in only when the session is opened, not on HTTP 200.
    if (session.opened !== true) return reply(res, 403, { code: 'login_refused', reason: session.reason });
    // A replay of the same loginId does not return the token again: log in with a new loginId.
    if (!session.tokenReturned || !session.token) return reply(res, 409, { code: 'login_already_completed' });

    records.addSession(session.token, { sessionId: session.id, mandateId, userId });
    reply(res, 200, { sessionToken: session.token, expiresAt: session.expiresAt, idleExpiresAt: session.idleExpiresAt });
  }));

  router.post('/refresh', route(async (req, res) => {
    const token = req.get(SESSION_HEADER);
    const known = records.sessionOfToken(token);
    if (!known) return reply(res, 401, { code: 'session_not_active' });
    // Only the agent that opened the session may extend it.
    const proof = proofOf(req);
    if (!proof.httpSignature) return reply(res, 401, { code: 'agent_proof_missing' });
    const check = await agents.introspectSession({ sessionToken: token, agentProof: { httpSignature: proof.httpSignature } });
    if (check.session.status !== 'active' || check.session.binding !== 'matched') return reply(res, 401, { code: 'session_not_active' });

    const refresh = await agents.refreshSession(known.sessionId, { idempotencyKey: idempotencyKeyOf('refresh') });
    if (!refresh.refreshed) return reply(res, 401, { code: 'session_not_active' });
    reply(res, 200, { expiresAt: refresh.session.expiresAt, idleExpiresAt: refresh.session.idleExpiresAt });
  }));

  router.post('/logout', route(async (req, res) => {
    const known = records.sessionOfToken(req.get(SESSION_HEADER));
    if (known) {
      await agents.endSession(known.sessionId, { endReason: 'logout' });
      records.dropSession(known.sessionId);
    }
    res.status(204).set({ 'Cache-Control': 'no-store' }).end();
  }));

  return router;
}

module.exports = { createAgentLoginRouter, SESSION_HEADER };
