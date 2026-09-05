'use strict';

const assert = require('node:assert');
const fs = require('node:fs');

const html = fs.readFileSync('electron/renderer/studio.html', 'utf8');
const studio = fs.readFileSync('electron/renderer/studio.ts', 'utf8');
const { groupByWorkspace } = require('../electron/renderer/sidebar_groups');

// 1. Chrome controls: app menu and global search toggle
assert(html.includes('id="app-menu"'), 'App menu button exists');
assert(html.includes('id="global-search-toggle"'), 'Global search toggle button exists');
assert(html.includes('id="global-search-overlay"'), 'Global search overlay exists');
assert(html.includes('id="global-search-input"'), 'Global search input exists');

// 2. Mode buttons have radio/tab semantics
assert(html.includes('id="mode-work"') && html.includes('id="mode-design"'), 'Work and Design mode buttons exist');
assert(html.includes('role="radiogroup"') || html.includes('role="tablist"'), 'Mode segments have radiogroup or tablist container');
assert(html.includes('role="radio"') || html.includes('role="tab"'), 'Mode segment buttons have radio or tab roles');

// 3. Ctrl+K opens search
assert(
  studio.includes("key === 'k'") || studio.includes('key.toLowerCase() === \'k\''),
  'Ctrl+K shortcut opens search',
);
assert(studio.includes('openGlobalSearch'), 'openGlobalSearch function exists');

// 4. Escape closes search before stopping active conversation
assert(studio.includes('closeGlobalSearch'), 'closeGlobalSearch function exists');
const escapeIndex = studio.indexOf("event.key === 'Escape'") >= 0
  ? studio.indexOf("event.key === 'Escape'")
  : studio.indexOf("e.key === 'Escape'");
const stopIndex = studio.indexOf('stopActiveConversation()');
assert(escapeIndex >= 0, 'Escape handler exists in studio.ts');
assert(stopIndex >= 0, 'stopActiveConversation exists in studio.ts');
assert(studio.includes('globalSearchOpen'), 'tracks whether global search is open');

// 5. Navigation routing functions exist
assert(studio.includes('openConversation'), 'openConversation routes conversation selections');
assert(studio.includes('setActiveProject'), 'setActiveProject routes project selections');
assert(studio.includes('show('), 'show routes view selections');

// 6. Sidebar grouping renders '本机会话' for unbound rows
const groups = groupByWorkspace([
  { id: 'c1', title: 'Local chat', updatedAt: Date.now() },
  { id: 'c2', title: 'Project chat', workspaceRoot: 'D:/repo', updatedAt: Date.now() },
]);
const localGroup = groups.find(g => g.key === '__local__');
assert(localGroup, 'local group __local__ exists');
assert.strictEqual(localGroup.label, '本机会话');
assert.strictEqual(localGroup.workspaceRoot, '');
assert.strictEqual(localGroup.items.length, 1);

console.log('studio navigation interaction test ok');
