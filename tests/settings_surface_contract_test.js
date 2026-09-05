'use strict';

const assert = require('assert');
const fs = require('fs');

const html = fs.readFileSync('electron/renderer/studio.html', 'utf8');
const source = fs.readFileSync('electron/renderer/settings.ts', 'utf8');
const modelSource = fs.readFileSync('electron/renderer/settings_model.ts', 'utf8');
const css = fs.existsSync('electron/renderer/claude_shell.css')
  ? fs.readFileSync('electron/renderer/claude_shell.css', 'utf8')
  : fs.readFileSync('electron/renderer/magic_studio.css', 'utf8');

assert(html.includes('settings_model.js'), 'Studio must load the canonical settings model');
assert(html.includes('id="settings-save-status"'), 'settings must have a visible save status live region');
assert(source.includes('SettingsModel'), 'renderer must consume the canonical settings model');
assert(!source.includes('const KEYMAP'), 'renderer-local key translation table must be removed');
assert.match(source, /await api\.saveFabricSettings\(patch\)/,
  'control state may settle only after the main process acknowledges the save');
assert(source.includes("dataset.saveState = 'saving'"));
assert(source.includes("dataset.saveState = 'error'"));
assert(source.includes('hydrateCanonical(response.settings)'));
assert(source.includes('document.documentElement.dataset.theme = resolvedTheme'),
  'theme changes must update the actual Studio surface, not just the native title bar');
assert(source.includes('let settingsQuery ='), 'settings search needs persistent renderer state');
assert(source.includes('renderSettingsSearchResults'), 'settings search must render actual matching controls');
assert(source.includes("closest<HTMLInputElement>('#settings-search')"),
  'the search field must have live behavior');
assert(source.includes('directoryCache'), 'settings search covers directory entries');
assert(css.includes('.settings-save-status'));
assert(css.includes("[data-save-state='error']") || css.includes("[data-state='error']"));
assert(source.includes('claude-settings-row'));
assert(source.includes('claude-settings-list'));
assert(!source.includes('settings-section-frame'), 'the rejected rounded settings cards must be gone');
assert(css.includes('.claude-settings-row'));
assert(css.includes('.claude-settings-list'));

// Customize categories
const expectedPages = [
  'general', 'interaction', 'voice', 'models-agents',
  'perception-privacy', 'permissions', 'memory-context', 'storage', 'appearance-accessibility',
];
for (const pid of expectedPages) {
  assert(modelSource.includes(`id: '${pid}'`), `SETTINGS_PAGES must include ${pid}`);
}

console.log('settings surface contract test ok');
