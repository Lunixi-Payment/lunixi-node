'use strict';

const { createAgentMcpGate } = require('./agent-mcp-gate');
const {
  AgentMcpGateConfigError, loadAgentMcpGateConfig, checkAgentMcpGateConfig, describeAgentMcpGate,
} = require('./gate-config');
const { PACKAGE_VERSION } = require('./sdk');

/** Exit codes of `lunixi-agent-gate`. */
const EXIT = Object.freeze({
  OK: 0,
  INTERNAL: 1,
  CONFIG: 2,
  UPSTREAM: 3,
  LISTEN: 4,
});

const USAGE = `Usage: lunixi-agent-gate --config <file> [--check]

  --config <file>  configuration (.json, or .js / .cjs for function accessors)
  --check          validate the configuration, print the effective tool table, do not start
  --version        print the version
  --help           print this help

Exit codes: 0 stopped cleanly or configuration valid, 1 internal error,
2 usage or configuration error, 3 upstream server exited or could not start,
4 cannot listen on the configured address.
`;

function parseArgs(argv) {
  const out = { config: null, check: false, help: false, version: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') out.check = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--version') out.version = true;
    else if (arg === '--config') {
      out.config = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith('--config=')) out.config = arg.slice('--config='.length);
    else return { error: 'unknown argument' };
  }
  return out;
}

/** Runs the executable. Resolves to the exit code once the gate stopped (or right away for --check). */
async function main(argv, { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  const args = parseArgs(argv);
  if (args.error || (!args.help && !args.version && !args.config)) {
    stderr.write(USAGE);
    return EXIT.CONFIG;
  }
  if (args.help) {
    stdout.write(USAGE);
    return EXIT.OK;
  }
  if (args.version) {
    stdout.write(`${PACKAGE_VERSION}\n`);
    return EXIT.OK;
  }

  let config;
  try {
    config = loadAgentMcpGateConfig(args.config);
    if (args.check) {
      stdout.write(describeAgentMcpGate(checkAgentMcpGateConfig(config), env));
      return EXIT.OK;
    }
  } catch (error) {
    if (!(error instanceof AgentMcpGateConfigError)) throw error;
    stderr.write(`${error.message}\n`);
    return EXIT.CONFIG;
  }

  return new Promise((resolve) => {
    let gate;
    let stopping = false;
    const stop = async (code) => {
      if (stopping) return;
      stopping = true;
      try {
        if (gate) await gate.close();
      } catch {
        // Closing is best effort; the process ends anyway.
      }
      resolve(code);
    };
    try {
      gate = createAgentMcpGate(config, {
        env,
        onFatal: () => { stop(EXIT.UPSTREAM); },
      });
    } catch (error) {
      if (error instanceof AgentMcpGateConfigError || (error && error.name === 'ConfigurationError')) {
        stderr.write(`${error.message}\n`);
        resolve(EXIT.CONFIG);
        return;
      }
      throw error;
    }
    process.once('SIGTERM', () => { stop(EXIT.OK); });
    process.once('SIGINT', () => { stop(EXIT.OK); });
    gate.listen().catch((error) => {
      const code = error && ['EADDRINUSE', 'EACCES', 'EADDRNOTAVAIL'].includes(error.code) ? EXIT.LISTEN : EXIT.UPSTREAM;
      stderr.write(code === EXIT.LISTEN ? `Cannot listen on the configured address (${error.code}).\n` : 'The upstream MCP server could not be started.\n');
      stop(code);
    });
  });
}

module.exports = { main, EXIT, USAGE };
