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

test('Windows taskbar windows and tray load the packaged application icon', () => {
  const main = read('electron/main.ts');
  for (const name of ['dashboardWindow', 'onboardingWindow']) {
    const start = main.indexOf(name + ' = new BrowserWindow({');
    assert.ok(start >= 0);
    assert.match(main.slice(start, main.indexOf('webPreferences:', start)), /icon: applicationIcon/);
  }
  assert.match(main, /new Tray\(applicationIcon\)/);
  const ico = fs.readFileSync('assets/app/icon.ico');
  const sizes = Array.from({length: ico.readUInt16LE(4)}, (_, i) => ico[6 + i * 16] || 256);
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
    assert.ok(sizes.includes(size), 'missing shell size ' + size);
  }
});
