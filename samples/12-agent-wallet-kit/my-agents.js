'use strict';

/*
 * "My agents" in the wallet app, for the logged-in user:
 *
 *   GET  /me/agents                               mandates and their open sessions
 *   POST /me/agents/sessions/:sessionId/end       log one agent out
 *   POST /me/agents/mandates/:mandateId/revoke    withdraw one permission
 *   POST /me/agents/revoke-all                    remove every agent permission
 *   GET  /me/confirmations                        passkey prompts waiting for the user
 *   POST /me/confirmations/:promptId              ← the browser assertion arrives here
 *   POST /me/confirmations/:promptId/decline
 *
 * The user's mandates come from Lunixi (`agentMandates.search` with the
 * user id as `subjectRef`, sent in the request body, never in a URL).
 */

const express = require('express');
const { assertionOf } = require('./passkey-prompts');
const { route, reply } = require('./http-helpers');

/** Every mandate of the user, page by page (the same request with the previous page's cursor). */
async function* mandatesOfUser(mandates, userId) {
  let cursor;
  do {
    const page = await mandates.search({ subjectRef: userId, limit: 50, ...(cursor ? { cursor } : {}) });
    yield* page.items;
    cursor = page.hasMore ? page.nextCursor : null;
  } while (cursor);
}

function createMyAgentsRouter({ lunixi, records, prompts }) {
  const router = express.Router();
  const mandates = lunixi.identity.agentMandates;

  router.get('/agents', route(async (req, res) => {
    const list = [];
    for await (const mandate of mandatesOfUser(mandates, req.userId)) {
      const sessions = mandate.status === 'active' ? (await mandates.listSessions(mandateId, { status: 'active', limit: 20 })).items : [];
      list.push({
        mandateId: mandate.id,
        status: mandate.status,
        agent: mandate.agent.issuerId,
        validUntil: mandate.validUntil,
        limits: mandate.limits,
        usage: mandate.usage,
        sessions: sessions.map((session) => ({
          sessionId: session.id,
          createdAt: session.createdAt,
          lastSeenAt: session.lastSeenAt,
          expiresAt: session.expiresAt,
        })),
      });
    }
    reply(res, 200, { agents: list });
  }));

  router.post('/agents/sessions/:sessionId/end', route(async (req, res) => {
    const session = records.sessionById(req.params.sessionId);
    if (!session || session.userId !== req.userId) return reply(res, 404, { code: 'session_not_found' });
    const end = await lunixi.identity.agents.endSession(session.sessionId, { endReason: 'ended_by_merchant' });
    records.dropSession(session.sessionId);
    reply(res, 200, { ended: end.ended });
  }));

  router.post('/agents/mandates/:mandateId/revoke', route(async (req, res) => {
    if (records.ownerOfMandate(req.params.mandateId) !== req.userId) return reply(res, 404, { code: 'mandate_not_found' });
    // Also gives back its open holds and ends its sessions.
    const mandate = await mandates.revoke(req.params.mandateId, { reason: 'user_request' });
    records.dropSessionsOfMandate(mandate.id);
    reply(res, 200, { mandateId: mandate.id, status: mandate.status });
  }));

  router.post('/agents/revoke-all', route(async (req, res) => {
    const total = { mandatesRevoked: 0, alreadyRevoked: 0, reservationsReleased: 0, sessionsEnded: 0 };
    // At most 500 mandates per call: repeat while the answer says there are more.
    for (let more = true; more;) {
      const batch = await mandates.revokeAll({ subjectRef: req.userId, reason: 'user_request' });
      for (const key of Object.keys(total)) total[key] += batch[key];
      more = batch.hasMore;
    }
    records.forgetUser(req.userId);
    reply(res, 200, total);
  }));

  router.get('/confirmations', (req, res) => reply(res, 200, { prompts: prompts.pendingFor(req.userId) }));

  router.post('/confirmations/:promptId', (req, res) => {
    const assertion = assertionOf(req.body);
    if (!assertion) return reply(res, 400, { code: 'assertion_invalid' });
    return prompts.answer(req.params.promptId, req.userId, assertion)
      ? reply(res, 202, { accepted: true })
      : reply(res, 404, { code: 'prompt_not_found' });
  });

  router.post('/confirmations/:promptId/decline', (req, res) => (prompts.decline(req.params.promptId, req.userId)
    ? reply(res, 200, { declined: true })
    : reply(res, 404, { code: 'prompt_not_found' })));

  return router;
}

module.exports = { createMyAgentsRouter };
