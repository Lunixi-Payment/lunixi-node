'use strict';

/*
 * The wallet's own web screens (transfer, withdrawal, top-up), for the
 * logged-in user:
 *
 *   POST /me/screens/check   { screen, agentSignals? } → { traceId, agent }
 *
 * Was the screen filled in by an agent driving a browser? The page loads the
 * Lunixi Web SDK and, before it submits, sends the interaction trace it took
 * from the SDK. The wallet server forwards that trace, unchanged, in
 * `telemetry.agentSignals` of its own analysis call; the answer's `agent`
 * block is the evidence (a classification, never a decision: the wallet
 * decides).
 *
 * Page side:
 *
 *   const signals = window.Lunixi.identity.agentSignals;
 *   signals.reset();                      // when the screen opens
 *   // … the form is filled in, the user or the agent presses confirm …
 *   const trace = signals.snapshot();     // may be null
 *   await fetch('/me/screens/check', {
 *     method: 'POST',
 *     headers: { 'Content-Type': 'application/json' },
 *     body: JSON.stringify({ screen: 'transfer', ...(trace ? { agentSignals: trace } : {}) }),
 *   });
 *
 * The trace carries counters, lengths and timings only (no field value, key,
 * code or password). Never build or change it yourself and never log it. An
 * agent that calls /mcp without a browser leaves no trace: that path is
 * verified by signature (agent-mcp.js).
 */

const express = require('express');
const { route, reply } = require('./http-helpers');

const SCREENS = new Set(['transfer', 'withdrawal', 'top_up']);

function createBrowserScreensRouter({ lunixi }) {
  const router = express.Router();

  router.post('/screens/check', route(async (req, res) => {
    const { screen, agentSignals } = req.body || {};
    if (!SCREENS.has(screen)) return reply(res, 400, { code: 'request_invalid' });
    const trace = agentSignals && typeof agentSignals === 'object' && !Array.isArray(agentSignals) ? agentSignals : null;
    const analysis = await lunixi.identity.analyzeSync({
      subjectType: 'account',
      subjectId: req.userId,
      productContext: `wallet_${screen}`,
      ...(trace ? { telemetry: { agentSignals: trace } } : {}),
    });
    return reply(res, 200, { traceId: analysis.traceId, agent: analysis.agent ?? null });
  }));

  return router;
}

module.exports = { createBrowserScreensRouter };
