'use strict';

/*
 * Records what a customer allowed an agent to do, reads it back and lists the
 * active mandates. Run: node samples/11-agent-guard/create-agent-mandate.js
 *
 * The customer id, agent ids and limits are made up; use your own customer
 * id (it is stored only as a keyed hash) and the agent's registered ids.
 */

const { sampleClient } = require('../_common/bootstrap');

async function main() {
  const client = sampleClient();
  const validUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  const mandate = await client.identity.agentMandates.create({
    subject: { type: 'account', id: 'customer-test-42' },
    agent: { issuerId: 'agent.example', actorId: 'assistant-01' },
    limits: { perTransactionMax: '50000', totalMax: '200000', currency: 'TRY', maxCount: 10 },
    scope: { productContexts: ['direct_api'] },
    validUntil,
  });
  console.log('mandate', mandate.id, mandate.status, 'remaining', mandate.usage.remainingTotal);
  console.log('signed copy returned:', mandate.documentVerifiable);

  const again = await client.identity.agentMandates.get(mandate.id);
  console.log('read back', again.id, again.limits.currency);

  const page = await client.identity.agentMandates.list({ status: 'active', limit: 20 });
  console.log('active mandates on this page', page.items.length, 'more:', page.hasMore);
}

main().catch((error) => {
  console.error(error.code || error.name, error.message);
  process.exitCode = 1;
});
