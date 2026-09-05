'use strict';

/* Design 概览契约:
   bento 营销卡阵已退休，Design 采用与 Studio 整体一致的工作台安静行动行。
   不带 marketing eyebrow / hero，直接暴露 Canvas / Assets / Files / Artifacts。 */

const assert = require('node:assert');
const fs = require('node:fs');

const html = fs.readFileSync('electron/renderer/studio.html', 'utf8');
const icons = fs.readFileSync('electron/renderer/icons.ts', 'utf8');

// Bento markup and marketing hero removed
assert(!html.includes('class="mp-design-bento"'), 'marketing bento grid is retired');
assert(!html.includes('sv-bento-card'), 'sv-bento-card animation classes are retired');
assert(!html.includes('<p>DESIGN</p>'), 'marketing eyebrow is retired');

// Replaced with workbench rows
assert(html.includes('id="design-rows"') || html.includes('class="mp-design-rows"'), 'Design workbench rows container exists');

// Four functional action destinations remain
for (const action of ['canvas', 'list', 'files', 'artifacts']) {
  assert(html.includes(`data-design-action="${action}"`), `Design workbench row missing action: ${action}`);
}

// Icons remain available
for (const id of ['ic-file-text', 'ic-file-input', 'ic-folder-open', 'ic-docs']) {
  assert(icons.includes(`id="${id}"`), `sprite must contain ${id}`);
}

console.log('studio_bento_contract ok');
