'use strict';

/*
 * Guarding a "start payment" tool of YOUR MCP server with withAgentGuard.
 *
 * Mount it into your own server; it is not runnable on its own. Lunixi does
 * not run an MCP server: this guard sits in front of your tool handler.
 *
 *   - `startPayment` is your existing function that starts the payment (for
 *     example with client.payments). This sample does not start payments.
 *   - The rule below (`startPaymentPolicy`) is an example of YOUR rule. The
 *     SDK has no default rule; change it to your own risk appetite.
 *   - Every id, host and amount here is made up.
 */

const {
  withAgentGuard,
  AgentGuardDecision,
  AgentGuardRejectedError,
  streamableHttpProofExtractor,
  stdioProofExtractor,
} = require('../../src');

/** Above this amount (minor units) the user confirms in your own flow. */
const CONFIRM_ABOVE_MINOR = 20000n;

/**
 * Your rule. `evidence.verification` is the agents.verify answer (evidence,
 * not a decision); it is null only when verification failed and you chose
 * onVerifyError: 'allow'.
 */
function startPaymentPolicy(evidence) {
  const verification = evidence.verification;
  if (!verification) return AgentGuardDecision.deny('agent_evidence_unavailable');
  if (!evidence.mandate) return AgentGuardDecision.deny('mandate_missing');
  if (verification.agent.classification !== 'verified_agent') return AgentGuardDecision.deny('agent_not_verified');
  if (verification.agent.mandate.status !== 'valid') return AgentGuardDecision.deny(`mandate_${verification.agent.mandate.status}`);
  if (BigInt(evidence.mandate.amount) > CONFIRM_ABOVE_MINOR) return AgentGuardDecision.requireConfirmation('amount_needs_user_confirmation');
  if (verification.mandateConsumption.performed !== true) return AgentGuardDecision.deny('mandate_not_debited');
  return AgentGuardDecision.allow();
}

/**
 * Tool arguments (your tool's inputSchema): `orderReference` (the agent sends
 * the same value when it retries), `mandateId`, `amount` (minor-unit string),
 * `currency`. The customer comes from your own authenticated session, not from
 * the arguments.
 */
function createStartPaymentTool({ lunixi, startPayment, transport = 'http', publicHost = 'shop.example.com' }) {
  if (typeof startPayment !== 'function') throw new Error('Pass your own startPayment function.');
  return withAgentGuard(async (args, callContext, guard) => {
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
    toolName: 'start_payment',
    productContext: 'direct_api',
    extractProof: transport === 'stdio' ? stdioProofExtractor() : streamableHttpProofExtractor({ authority: publicHost }),
    // MCP 2026-07-28 has no stable call id (a retry may carry a new JSON-RPC id),
    // so the call id comes from your data: the customer and their order.
    callId: (callContext, args) => `${callContext.customerId}:${args.orderReference}`,
    resolveMandate: (callContext, args) => ({
      mandateId: args.mandateId,
      amount: args.amount,
      currency: args.currency,
      subjectRef: callContext.customerId,
      // The mandate is debited during verification, before the policy runs.
      // Ask for the debit only where the policy can allow without confirmation.
      consume: BigInt(args.amount) <= CONFIRM_ABOVE_MINOR,
    }),
    policy: startPaymentPolicy,
    onVerifyError: 'deny',
    onReject: (error) => toolError(error),
  });
}

/** A rejected call as an MCP tool result with `isError: true` (no evidence details). */
function toolError(error) {
  if (!(error instanceof AgentGuardRejectedError)) throw error;
  const text = error.outcome === 'require_confirmation'
    ? 'This payment needs the customer\'s confirmation.'
    : 'This payment cannot be started by an agent.';
  return { isError: true, content: [{ type: 'text', text }], structuredContent: { outcome: error.outcome } };
}

/*
 * Streamable HTTP: in your POST handler of the MCP endpoint, after your own
 * authentication (which gives you the customer), call the tool with the
 * incoming request as the call context:
 *
 *   const tool = createStartPaymentTool({ lunixi, startPayment });
 *   app.post('/mcp', express.json(), async (req, res) => {
 *     const message = req.body;                       // JSON-RPC tools/call
 *     if (message.method === 'tools/call' && message.params.name === 'start_payment') {
 *       const result = await tool(message.params.arguments, { request: req, customerId: req.user.customerId });
 *       res.json({ jsonrpc: '2.0', id: message.id, result });
 *     }
 *   });
 *
 * stdio: createStartPaymentTool({ lunixi, startPayment, transport: 'stdio' })
 * and call it with { customerId } from your process's configuration. Without
 * HTTP headers the agent cannot be verified, so startPaymentPolicy denies.
 */

module.exports = { createStartPaymentTool, startPaymentPolicy };
