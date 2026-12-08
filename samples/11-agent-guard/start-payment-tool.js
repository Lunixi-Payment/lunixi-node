'use strict';

/*
 * Guarding a "start payment" tool of YOUR MCP server with guardAgentTool.
 *
 * Mount it into your own server; it is not runnable on its own. Lunixi does
 * not run an MCP server: this guard sits in front of your tool handler.
 *
 *   - `startPayment` is your existing function that starts the payment (for
 *     example with client.payments.createIntent). This sample does not start
 *     payments.
 *   - The policy is the ready `strict` one, tightened with your own amount
 *     threshold. Change it to your own risk appetite.
 *   - Every id, host and amount here is made up.
 *
 * Per call: the agent is verified and the mandate amount is HELD (not yet
 * debited); your policy decides; the payment starts; then the hold is
 * committed. A refused call or a payment that throws gives the hold back.
 */

const {
  guardAgentTool,
  extendAgentToolMapping,
  paymentToolMapping,
  strictAgentPolicy,
  AgentGuardDecision,
  AgentGuardRejectedError,
  streamableHttpProofExtractor,
  stdioProofExtractor,
} = require('../../src');

/** Above this amount (minor units) the user confirms in your own flow. */
const CONFIRM_ABOVE_MINOR = 20000n;

/** strict, plus your own threshold. */
function startPaymentPolicy(ctx) {
  const base = strictAgentPolicy(ctx);
  if (base.outcome === 'allow' && BigInt(ctx.call.amount) > CONFIRM_ABOVE_MINOR) {
    return AgentGuardDecision.requireConfirmation('amount_needs_user_confirmation');
  }
  return base;
}

/**
 * Tool arguments (your tool's inputSchema): `orderReference` (the agent sends
 * the same value when it retries), `amount` (minor-unit string), `currency`.
 * The customer and the mandate come from your own authenticated session, not
 * from the arguments.
 */
function createStartPaymentTool({ lunixi, startPayment, confirmWithUser, audit, transport = 'http', publicHost = 'shop.example.com' }) {
  if (typeof startPayment !== 'function') throw new Error('Pass your own startPayment function.');
  return guardAgentTool(async (args, callContext, guard) => {
    // Reuse the guard's key as the payment's idempotency key: a retried call
    // does not start a second payment either.
    const payment = await startPayment({
      orderReference: args.orderReference,
      amount: args.amount,
      currency: args.currency,
      customerId: callContext.customerId,
      idempotencyKey: guard.idempotencyKey,
    });
    return { content: [{ type: 'text', text: `Payment started for ${args.orderReference}.` }], structuredContent: { paymentId: payment.id } };
  }, {
    identity: lunixi,
    mapping: extendAgentToolMapping(paymentToolMapping, {
      toolName: 'start_payment',
      subjectRef: (args, callContext) => callContext.customerId,
      mandateId: (args, callContext) => callContext.mandateId,
    }),
    policy: startPaymentPolicy,
    extractProof: transport === 'stdio' ? stdioProofExtractor() : streamableHttpProofExtractor({ authority: publicHost }),
    // MCP has no stable call id (a retry may carry a new JSON-RPC id), so the
    // request id comes from your data: the customer and their order.
    requestId: (callContext, args) => `${callContext.customerId}:${args.orderReference}`,
    reserveTtlSeconds: 120,
    // The user's passkey confirmation: get a challenge with
    // lunixi.identity.agents.createReservationConfirmationChallenge(ctx.reservationId),
    // run the passkey prompt in your app and return the assertion; return null
    // to refuse the call with `confirmation_required`. The guard confirms the
    // hold with it (agents.confirmReservation) before the tool runs, so the
    // tool runs only when it was accepted; the hold is committed afterwards.
    onConfirmationRequired: confirmWithUser ? (ctx) => confirmWithUser(ctx) : undefined,
    // Ids, decision, reason codes and timings only: safe to ship to your log pipeline.
    onAudit: audit,
    onReject: (error) => toolError(error),
  });
}

/** A refused call as an MCP tool result with `isError: true` (no evidence details). */
function toolError(error) {
  if (!(error instanceof AgentGuardRejectedError)) throw error;
  const text = error.outcome === 'require_confirmation'
    ? 'This payment needs the customer\'s confirmation.'
    : 'This payment cannot be started by an agent.';
  return { isError: true, content: [{ type: 'text', text }], structuredContent: { outcome: error.outcome, reasonCodes: error.reasonCodes } };
}

/*
 * Streamable HTTP: in your POST handler of the MCP endpoint, after your own
 * authentication (which gives you the customer and their mandate), call the
 * tool with the incoming request as the call context:
 *
 *   const tool = createStartPaymentTool({ lunixi, startPayment, audit: (event) => metrics.record(event) });
 *   app.post('/mcp', express.json(), async (req, res) => {
 *     const message = req.body;                       // JSON-RPC tools/call
 *     if (message.method === 'tools/call' && message.params.name === 'start_payment') {
 *       const result = await tool(message.params.arguments, {
 *         request: req, customerId: req.user.customerId, mandateId: req.user.agentMandateId,
 *       });
 *       res.json({ jsonrpc: '2.0', id: message.id, result });
 *     }
 *   });
 *
 * stdio: createStartPaymentTool({ lunixi, startPayment, transport: 'stdio' })
 * and call it with { customerId, mandateId } from your process's
 * configuration. Without HTTP headers the agent cannot be verified, so the
 * strict policy refuses.
 */

module.exports = { createStartPaymentTool, startPaymentPolicy };
