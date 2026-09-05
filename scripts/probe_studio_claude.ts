// Deterministic render probe for Claude-fidelity Studio states
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const ROOT = fs.existsSync(path.join(__dirname, '..', 'package.json'))
  ? path.resolve(__dirname, '..')
  : path.resolve(__dirname, '..', '..');

// Parse CLI flags
function parseArg(flag: string, defaultValue = ''): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return defaultValue;
}

const width = parseInt(parseArg('--width', '1560'), 10);
const height = parseInt(parseArg('--height', '992'), 10);
const scaleFactor = parseFloat(parseArg('--scale-factor', '2'));
const theme = parseArg('--theme', 'light');
const state = parseArg('--state', 'landing');
const rawOutput = parseArg('--output', path.join(ROOT, 'data', 'runtime', 'probe-studio.png'));
const output = path.isAbsolute(rawOutput) ? rawOutput : path.resolve(ROOT, rawOutput);

// If running in Node without Electron runtime, spawn Electron with tsx loader
if (!process.versions.electron) {
  const electronBinary = require('electron') as unknown as string;
  const compiledScript = path.join(ROOT, 'build', 'scripts', 'probe_studio_claude.js');
  const targetScript = fs.existsSync(compiledScript) ? compiledScript : __filename;
  const child = spawn(
    electronBinary,
    [targetScript, ...process.argv.slice(2)],
    {
      cwd: path.join(ROOT, 'build'),
      env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
      stdio: 'inherit',
    },
  );
  child.on('exit', (code: number | null) => {
    process.exit(code ?? 0);
  });
} else {
  // Inside Electron
  const { app, BrowserWindow } = require('electron');

  app.setPath('userData', path.join(ROOT, 'data', 'runtime', 'probe-claude-profile'));
  app.disableHardwareAcceleration();

  async function waitFrames(window: any, count = 3) {
    for (let i = 0; i < count; i++) {
      await window.webContents.executeJavaScript('new Promise(requestAnimationFrame)');
    }
  }

  async function settle(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  app.whenReady().then(async () => {
    const consoleErrors: string[] = [];
    try {
      const window = new BrowserWindow({
        width: Math.round(width / (scaleFactor || 1)),
        height: Math.round(height / (scaleFactor || 1)),
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          offscreen: true,
        },
      });

      window.webContents.on('console-message', (_e: unknown, level: number, message: string) => {
        if (level >= 2) consoleErrors.push(String(message).slice(0, 300));
      });

      const studioHtmlPath = path.join(ROOT, 'build', 'electron', 'renderer', 'studio.html');
      const htmlToLoad = fs.existsSync(studioHtmlPath)
        ? studioHtmlPath
        : path.join(ROOT, 'electron', 'renderer', 'studio.html');

      await window.loadFile(htmlToLoad);
      await settle(800);

      // Apply theme
      await window.webContents.executeJavaScript(`
        (function() {
          const dark = '${theme}' === 'dark';
          document.documentElement.dataset.theme = dark ? 'dark' : 'light';
          document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
          document.body.toggleAttribute('data-ds-dark-theme', dark);
        })();
      `);

      // Apply state
      if (state === 'landing') {
        await window.webContents.executeJavaScript(`
          (function() {
            if (typeof startNewChat === 'function') startNewChat();
            const home = document.getElementById('studio-home');
            if (home) home.hidden = false;
            const stream = document.getElementById('stream');
            if (stream) stream.hidden = true;
          })();
        `);
      } else if (state === 'conversation-inspector') {
        await window.webContents.executeJavaScript(`
          (function() {
            const home = document.getElementById('studio-home');
            if (home) home.hidden = true;
            const stream = document.getElementById('stream');
            if (stream) stream.hidden = false;
            if (typeof setInspector === 'function') setInspector(true, 'files');
          })();
        `);
      } else if (state === 'running') {
        await window.webContents.executeJavaScript(`
          (function() {
            const home = document.getElementById('studio-home');
            if (home) home.hidden = true;
            const stream = document.getElementById('stream');
            if (stream) stream.hidden = false;
            const form = document.getElementById('composer-form');
            if (form) form.setAttribute('data-state', 'running');
          })();
        `);
      } else if (state === 'awaiting-permission') {
        await window.webContents.executeJavaScript(`
          (function() {
            const home = document.getElementById('studio-home');
            if (home) home.hidden = true;
            const ask = document.getElementById('composer-permission-ask');
            if (ask) {
              ask.hidden = false;
              ask.innerHTML = '<div class="dshw-perm-card"><span>需要确认写入权限</span></div>';
            }
          })();
        `);
      } else if (state === 'inspector-maximized') {
        await window.webContents.executeJavaScript(`
          (function() {
            if (typeof setInspector === 'function') setInspector(true, 'files');
            const shell = document.getElementById('shell');
            if (shell) shell.dataset.inspector = 'maximised';
          })();
        `);
      } else if (state === 'customize') {
        await window.webContents.executeJavaScript(`
          (function() {
            if (typeof show === 'function') show('settings');
          })();
        `);
      } else if (state === 'design') {
        await window.webContents.executeJavaScript(`
          (function() {
            if (typeof show === 'function') show('design');
          })();
        `);
      }

      await waitFrames(window, 3);
      await settle(400);

      fs.mkdirSync(path.dirname(output), { recursive: true });
      const image = await window.webContents.capturePage();
      fs.writeFileSync(output, image.toPNG());

      console.log(`Probe rendered state=${state} theme=${theme} size=${width}x${height} -> ${output}`);
      if (consoleErrors.length > 0) {
        console.warn(`Console errors (${consoleErrors.length}):`, consoleErrors.slice(0, 3));
      }
    } catch (err) {
      console.error('Probe failed:', err);
      process.exitCode = 1;
    } finally {
      app.quit();
    }
  });
}
