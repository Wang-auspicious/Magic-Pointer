'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/**
 * Capture provider selection: verified native Windows host with working WGC
 * wins; every other combination falls back to the Python GDI worker with a
 * structured reason. The decision is made before arm and stays fixed.
 */

export type CaptureProviderKind = 'native-wgc' | 'python-gdi';

export interface CaptureProviderDecision {
  kind: CaptureProviderKind;
  backend: 'wgc-window' | 'wgc-display' | 'gdi-fallback';
  reason: string;
  hostExe?: string;
}

export interface CaptureProviderInput {
  platform: NodeJS.Platform;
  nativeHostPresent: boolean;
  wgcSupported: boolean;
  targetIsWindow: boolean;
  allowNative: boolean;
}

export function selectCaptureProvider(input: CaptureProviderInput): CaptureProviderDecision {
  if (!input.allowNative) {
    return { kind: 'python-gdi', backend: 'gdi-fallback', reason: 'native_provider_disabled' };
  }
  if (input.platform !== 'win32') {
    return { kind: 'python-gdi', backend: 'gdi-fallback', reason: 'native_host_requires_windows' };
  }
  if (!input.nativeHostPresent) {
    return { kind: 'python-gdi', backend: 'gdi-fallback', reason: 'native_host_missing' };
  }
  if (!input.wgcSupported) {
    return { kind: 'python-gdi', backend: 'gdi-fallback', reason: 'wgc_unavailable' };
  }
  return {
    kind: 'native-wgc',
    backend: input.targetIsWindow ? 'wgc-window' : 'wgc-display',
    reason: 'wgc_available',
  };
}

export interface NativeHostProbeResult {
  present: boolean;
  wgcSupported: boolean;
  version?: string;
}

export interface NativeHostManifest {
  schemaVersion?: number;
  executable?: string;
  executableSha256?: string;
}

export async function verifyNativeHost(
  hostExe: string,
  manifestPath: string,
  readFile: (target: string) => Promise<Buffer> = target => fs.promises.readFile(target),
): Promise<boolean> {
  if (!hostExe || !manifestPath) return false;
  let manifest: NativeHostManifest;
  try {
    manifest = JSON.parse((await readFile(manifestPath)).toString('utf8')) as NativeHostManifest;
  } catch {
    return false;
  }
  if (!manifest.executable || typeof manifest.executableSha256 !== 'string') return false;
  if (path.basename(hostExe).toLowerCase() !== manifest.executable.toLowerCase()) return false;
  try {
    const bytes = await readFile(hostExe);
    const digest = createHash('sha256').update(bytes).digest('hex');
    return digest === manifest.executableSha256.toLowerCase();
  } catch {
    return false;
  }
}

export interface NativeHostProbeOptions {
  runPing: (hostExe: string) => Promise<{ wgcSupported: boolean; version?: string }>;
}

export async function probeNativeHost(
  hostExe: string,
  options: NativeHostProbeOptions,
): Promise<NativeHostProbeResult> {
  if (!hostExe) return { present: false, wgcSupported: false };
  try {
    const ping = await options.runPing(hostExe);
    return { present: true, wgcSupported: ping.wgcSupported === true, version: ping.version };
  } catch {
    return { present: false, wgcSupported: false };
  }
}

export interface NativeHostPingResult {
  wgcSupported: boolean;
  version?: string;
}

export async function runNativeHostPing(
  hostExe: string,
  spawnProcess: (exe: string, args: string[]) => import('node:child_process').ChildProcessWithoutNullStreams,
  timeoutMs = 5000,
): Promise<NativeHostPingResult> {
  return await new Promise<NativeHostPingResult>((resolve, reject) => {
    const child = spawnProcess(hostExe, ['--backend', 'wgc-display']);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* already gone */ }
      reject(new Error('native_host_ping_timeout'));
    }, timeoutMs);
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += String(chunk);
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(line) as { result?: { wgcSupport?: { available?: boolean }; version?: string } };
        resolve({
          wgcSupported: parsed.result?.wgcSupport?.available === true,
          version: parsed.result?.version,
        });
      } catch {
        reject(new Error('native_host_ping_invalid'));
      } finally {
        try { child.stdin.end(); } catch { /* closed */ }
        try { child.kill(); } catch { /* closed */ }
      }
    });
    child.stderr.resume();
    child.once('error', error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    try {
      child.stdin.write('{"method":"ping","id":"ping","params":{}}\n');
    } catch (error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
