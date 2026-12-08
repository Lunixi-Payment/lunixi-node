#!/usr/bin/env node
'use strict';

const { main, EXIT } = require('../src/agent-mcp-gate/cli');

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
  // Timers of a stopped gate must not keep the process alive.
  setImmediate(() => process.exit(code));
}, () => {
  process.stderr.write('lunixi-agent-gate: internal error.\n');
  process.exit(EXIT.INTERNAL);
});
