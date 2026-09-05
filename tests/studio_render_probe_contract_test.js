'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const scriptPath = path.resolve(__dirname, '..', 'scripts', 'probe_studio_claude.ts');
assert(fs.existsSync(scriptPath), 'scripts/probe_studio_claude.ts must exist');

const content = fs.readFileSync(scriptPath, 'utf8');

// Verify CLI flag support
for (const flag of ['--width', '--height', '--scale-factor', '--theme', '--state', '--output']) {
  assert(content.includes(flag), `probe script must support ${flag}`);
}

// Verify required states
for (const state of ['landing', 'conversation-inspector', 'running', 'customize', 'design']) {
  assert(content.includes(state), `probe script must handle state: ${state}`);
}

console.log('studio render probe contract ok');
