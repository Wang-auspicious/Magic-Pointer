import assert from 'node:assert/strict';
import test from 'node:test';

import {
  probeNativeHost,
  selectCaptureProvider,
  verifyNativeHost,
} from '../electron/capture_provider';

test('native WGC provider wins when everything is verified', () => {
  const decision = selectCaptureProvider({
    platform: 'win32',
    nativeHostPresent: true,
    wgcSupported: true,
    targetIsWindow: true,
    allowNative: true,
  });
  assert.equal(decision.kind, 'native-wgc');
  assert.equal(decision.backend, 'wgc-window');
});

test('display gestures route to wgc-display', () => {
  const decision = selectCaptureProvider({
    platform: 'win32',
    nativeHostPresent: true,
    wgcSupported: true,
    targetIsWindow: false,
    allowNative: true,
  });
  assert.equal(decision.backend, 'wgc-display');
});

test('missing native host falls back to python gdi with a reason', () => {
  const decision = selectCaptureProvider({
    platform: 'win32',
    nativeHostPresent: false,
    wgcSupported: true,
    targetIsWindow: true,
    allowNative: true,
  });
  assert.equal(decision.kind, 'python-gdi');
  assert.equal(decision.backend, 'gdi-fallback');
  assert.equal(decision.reason, 'native_host_missing');
});

test('unavailable WGC falls back to python gdi even with a present host', () => {
  const decision = selectCaptureProvider({
    platform: 'win32',
    nativeHostPresent: true,
    wgcSupported: false,
    targetIsWindow: true,
    allowNative: true,
  });
  assert.equal(decision.kind, 'python-gdi');
  assert.equal(decision.reason, 'wgc_unavailable');
});

test('non-Windows and disabled native always fall back', () => {
  assert.equal(
    selectCaptureProvider({ platform: 'darwin', nativeHostPresent: true, wgcSupported: true, targetIsWindow: true, allowNative: true }).kind,
    'python-gdi',
  );
  assert.equal(
    selectCaptureProvider({ platform: 'win32', nativeHostPresent: true, wgcSupported: true, targetIsWindow: true, allowNative: false }).reason,
    'native_provider_disabled',
  );
});

test('verifyNativeHost accepts only matching hash and executable name', async () => {
  const exe = 'MagicPointer.WindowsHost.exe';
  const manifestPath = 'build/windows-host/manifest.json';
  const goodBytes = Buffer.from('binary');
  const fakeFs = {
    manifest: JSON.stringify({
      schemaVersion: 1,
      executable: exe,
      executableSha256: '79a8878128f6e0b9ae6a5ef0b0b0e0e6b0c0d0e0f0a0b0c0d0e0f0a0b0c0d0e0',
    }),
    exeBytes: goodBytes,
    async readFile(target: string): Promise<Buffer> {
      if (target === manifestPath) return Buffer.from(this.manifest);
      if (target === `build/windows-host/${exe}`) return this.exeBytes;
      throw new Error('missing');
    },
  };
  const digest = require('node:crypto').createHash('sha256').update(goodBytes).digest('hex');
  fakeFs.manifest = JSON.stringify({
    schemaVersion: 1,
    executable: exe,
    executableSha256: digest,
  });

  assert.equal(
    await verifyNativeHost(`build/windows-host/${exe}`, manifestPath, fakeFs.readFile.bind(fakeFs)),
    true,
  );
  assert.equal(
    await verifyNativeHost('build/windows-host/Other.exe', manifestPath, fakeFs.readFile.bind(fakeFs)),
    false,
  );
});

test('probeNativeHost reports wgc support and tolerates probe failure', async () => {
  const result = await probeNativeHost('host.exe', {
    runPing: async () => ({ wgcSupported: true, version: '0.2.0' }),
  });
  assert.deepEqual(result, { present: true, wgcSupported: true, version: '0.2.0' });

  const failed = await probeNativeHost('host.exe', {
    runPing: async () => {
      throw new Error('boom');
    },
  });
  assert.deepEqual(failed, { present: false, wgcSupported: false });
});
