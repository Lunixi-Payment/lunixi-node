'use strict';

/**
 * The only file of the agent MCP gate that reaches into the rest of the SDK.
 *
 * Everything the gate needs from the SDK (the agent gate core, tool
 * mappings, proof extraction, errors and the client) is imported here, so
 * the gate directory can be moved into its own package by replacing this
 * file with `module.exports = require('@lunixi/node-sdk')`-style imports.
 */

const { ConfigurationError } = require('../errors');
const { createAgentGate } = require('../agent-guard/agent-gate');
const { OUTCOMES } = require('../agent-guard/agent-decision');
const { streamableHttpProofExtractor } = require('../agent-guard/agent-proof');
const { agentGuardPolicies } = require('../agent-guard/agent-policies');
const {
  defineAgentToolMapping,
  AGENT_TOOL_KINDS,
  AGENT_TOOL_AMOUNT_FORMATS,
} = require('../agent-guard/agent-tool-mapping');

const PACKAGE_VERSION = require('../../package.json').version;

/** A LunixiClient. Required lazily: the SDK entry point also exports the gate. */
function createLunixiClient(options) {
  const { LunixiClient } = require('../index');
  return new LunixiClient(options);
}

module.exports = {
  ConfigurationError,
  createAgentGate,
  OUTCOMES,
  streamableHttpProofExtractor,
  agentGuardPolicies,
  defineAgentToolMapping,
  AGENT_TOOL_KINDS,
  AGENT_TOOL_AMOUNT_FORMATS,
  PACKAGE_VERSION,
  createLunixiClient,
};
