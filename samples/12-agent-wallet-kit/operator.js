'use strict';

/*
 * The wallet's back office (your operator login in front of it):
 *
 *   GET /ops/agents/emergency-stop                    current state and history
 *   PUT /ops/agents/emergency-stop  { suspended, reason }
 *       While on, Lunixi refuses every agent debit, hold, confirmation,
 *       commit, session open and refresh for your account; the guard refuses
 *       the call before your tool runs (`agent_operations_suspended`).
 *       Verify, ending sessions, revoking and releasing still work.
 *   GET /ops/agents/receipts/:reservationId           the signed receipt of a committed hold (disputes)
 *   GET /ops/agents/users/:userId/operations          the user's agent operations with their reservation ids
 */

const express = require('express');
const { route, reply } = require('./http-helpers');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createOperatorRouter({ lunixi, records }) {
  const router = express.Router();
  const agents = lunixi.identity.agents;

  router.get('/agents/emergency-stop', route(async (req, res) => {
    reply(res, 200, await agents.getEmergencyStop());
  }));

  router.put('/agents/emergency-stop', route(async (req, res) => {
    const { suspended, reason } = req.body ?? {};
    if (typeof suspended !== 'boolean') return reply(res, 400, { code: 'suspended_invalid' });
    // `reason` is required when turning it on; it is kept in the stop's history.
    const state = await agents.setEmergencyStop(suspended ? { suspended, reason } : { suspended });
    reply(res, 200, { suspended: state.suspended, changed: state.changed, version: state.version, changedAt: state.changedAt });
  }));

  router.get('/agents/receipts/:reservationId', route(async (req, res) => {
    if (!UUID.test(req.params.reservationId)) return reply(res, 400, { code: 'reservation_invalid' });
    // 404 `identity.agent_mandate.receipt_not_found` when the hold was never committed.
    const receipt = await agents.getReservationReceipt(req.params.reservationId);
    // Keep `receiptJws` with the dispute file: it verifies against Lunixi's published key (`signingKid`).
    reply(res, 200, receipt);
  }));

  router.get('/agents/users/:userId/operations', (req, res) => reply(res, 200, { operations: records.operationsOf(req.params.userId) }));

  return router;
}

module.exports = { createOperatorRouter };
