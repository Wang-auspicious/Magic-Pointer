'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = path => fs.readFileSync(path, 'utf8');

test('download name, shortcuts and updater identify the same product', () => {
  const builder = read('electron-builder.yml');
  for (const field of ['productName', 'executableName', 'shortcutName', 'uninstallDisplayName']) {
    assert.equal(builder.match(new RegExp('^ *' + field + ': (.*)$', 'm'))?.[1], 'Learning harness');
  }
  assert.match(builder, /artifactName: Learning-harness-/);
  assert.match(builder, /repo: Learning-harness/);
  assert.match(builder, /appId: com\.magicpointer\.desktop/);
  assert.equal(require('../package.json').name, 'learning-harness');
  assert.equal(require('../package.json').version, require('../package-lock.json').packages[''].version);
  assert.match(read('electron/main.ts'), /process\.env\.LOCALAPPDATA, 'Magic Pointer'/);
});

test('installed surfaces consistently use the product display name', () => {
  for (const name of ['studio','stage','panel','onboarding','companion']) {
    const body = read('electron/renderer/' + name + '.html');
    assert.ok(body.includes('Learning harness'), name);
    assert.doesNotMatch(body, /magic pointer/i);
  }
  assert.ok(read('electron/main.ts').includes('Learning harness.lnk'));
  assert.ok(!read('electron/update_manager.ts').includes('Magic Pointer'));
});
