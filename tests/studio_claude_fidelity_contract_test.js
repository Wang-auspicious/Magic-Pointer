'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const html = fs.readFileSync('electron/renderer/studio.html', 'utf8');
const tokens = fs.readFileSync('electron/renderer/claude_tokens.css', 'utf8');
const shell = fs.readFileSync('electron/renderer/claude_shell.css', 'utf8');
const chat = fs.readFileSync('electron/renderer/claude_chat.css', 'utf8');

for (const href of ['claude_tokens.css', 'claude_shell.css', 'claude_chat.css']) {
  assert(html.includes(`href="${href}`), `missing ${href}`);
}
assert(!html.includes('studio_system.css'));
assert(!html.includes('mp-window-menu-bar'));
for (const legacy of [
  'studio_system.css', 'dsh_tokens.css', 'dsh_chat.css',
  'studio.css', 'dsh_web.css', 'magic_studio.css', 'sv.css', 'sv_motion.js',
]) {
  assert(!html.includes(legacy), `studio.html must not reference legacy asset: ${legacy}`);
}

const retiredFiles = [
  'electron/renderer/studio_system.css',
  'scripts/consolidate_studio_css.ts',
  'tests/studio_css_consolidation_test.js',
  'electron/renderer/dsh_tokens.css',
  'electron/renderer/dsh_chat.css',
  'electron/renderer/studio.css',
  'electron/renderer/dsh_web.css',
  'electron/renderer/magic_studio.css',
  'electron/renderer/sv.css',
  'electron/renderer/sv_motion.ts',
  'tests/studio_plan_checkbox_contract_test.js',
];
for (const file of retiredFiles) {
  assert(!fs.existsSync(file), `retired file must not exist: ${file}`);
}
assert(html.includes('id="app-menu"'));
assert(html.includes('id="global-search-toggle"'));
assert(html.includes('id="mode-work"') && html.includes('id="mode-design"'));
assert(html.includes('id="studio-home"'));
assert(html.includes('id="composer-workspace"'));
assert.match(tokens, /--mp-window-bar:\s*36px/);
assert.match(tokens, /--mp-sidebar-width:\s*288px/);
assert.match(tokens, /--mp-content-width:\s*768px/);
assert.match(tokens, /--mp-page:\s*#FCFCFB/);
assert.match(tokens, /--mp-page:\s*#151515/);
assert.match(tokens, /--mp-ease-out:\s*cubic-bezier\(\.32,\.72,0,1\)/);
assert.match(shell, /grid-template-rows:\s*var\(--mp-window-bar\) minmax\(0,1fr\)/);
assert.match(shell, /\.mp-inspector\s*\{[^}]*inset:\s*8px 8px 8px auto/s);
assert.match(chat, /max-width:\s*var\(--mp-content-width\)/);
console.log('studio Claude fidelity contract ok');
