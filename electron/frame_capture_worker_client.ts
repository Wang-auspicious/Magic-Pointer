'use strict';

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';

import {
  type FrameLease,
  type GestureGeometry,
  type WindowIdentity,
  validateFrameLease,
} from './frame_lease';
import type { CaptureProviderDecision } from './capture_provider';

const { pythonInvocationArgs, pythonSpawnEnvironment } = require('./python_runtime');

type UnknownRecord = Record<string, unknown>;

export interface CaptureArmRequest {
  epochId: string;
  targetWindow: WindowIdentity;
  surfaceBoundsPx: [number, number, number, number];
  displayId: string;
  scaleFactor: number;
  overlayExcluded: boolean;
}

export interface CaptureCommitRequest {
  epochId: string;
  committedAtMonotonicMs: number;
  committedAtUtcMs?: number;
  gesture: GestureGeometry;
}

export interface FrameCaptureWorkerClientOptions {
  spawnWorker: () => ChildProcessWithoutNullStreams;
  requestTimeoutMs?: number;
  logger?: (event: Readonly<WorkerProtocolLog>) => void;
}

export interface WorkerProtocolLog {
  direction: 'send' | 'receive' | 'error';
  id?: string;
  method?: string;
  code?: string;
}

export interface WorkerProtocolError {
  code: string;
  requestId?: string;
}

interface PendingRequest {
  id: string;
  method: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

export interface CreateFrameCaptureWorkerClientOptions {
  root: string;
  pythonExecutable?: string;
  pythonIsolated?: boolean;
  requestTimeoutMs?: number;
  outputRoot?: string;
  provider?: CaptureProviderDecision | (() => CaptureProviderDecision | undefined);
  logger?: (event: Readonly<WorkerProtocolLog>) => void;
  spawnProcess?: typeof spawn;
  baseEnv?: NodeJS.ProcessEnv;
}

export class FrameCaptureWorkerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'FrameCaptureWorkerError';
    this.code = code;
  }
}

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

export class FrameCaptureWorkerClient {
  readonly protocolErrors: WorkerProtocolError[] = [];
  private readonly spawnWorker: () => ChildProcessWithoutNullStreams;
  private readonly requestTimeoutMs: number;
  private readonly logger?: (event: Readonly<WorkerProtocolLog>) => void;
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = '';
  private nextRequestId = 1;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly pendingOrder: string[] = [];
  private closing = false;

  constructor({ spawnWorker, requestTimeoutMs = 1000, logger }: FrameCaptureWorkerClientOptions) {
    if (typeof spawnWorker !== 'function') throw new TypeError('spawnWorker must be a function');
    if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
      throw new TypeError('requestTimeoutMs must be positive');
    }
    this.spawnWorker = spawnWorker;
    this.requestTimeoutMs = requestTimeoutMs;
    this.logger = logger;
  }

  async start(): Promise<void> {
    const result = record(await this.request('ping', {}));
    if (result?.ok !== true) throw new FrameCaptureWorkerError('worker_not_ready', 'capture worker ping failed');
  }

  async arm(request: CaptureArmRequest): Promise<void> {
    const result = record(await this.request('arm', request));
    if (result?.armed !== true) throw new FrameCaptureWorkerError('arm_failed', 'worker did not arm');
  }

  async commit(request: CaptureCommitRequest): Promise<FrameLease> {
    const result = await this.request('commit', request, () => {
      this.writeNotification('cancel', { epochId: request.epochId });
    });
    return validateFrameLease(result);
  }

  async cancel(epochId: string): Promise<void> {
    const result = record(await this.request('cancel', { epochId }));
    if (result?.cancelled !== true) {
      throw new FrameCaptureWorkerError('cancel_failed', 'worker did not cancel the epoch');
    }
  }

  async shutdown(): Promise<void> {
    if (this.child === null) return;
    this.closing = true;
    const result = record(await this.request('shutdown', {}));
    if (result?.shutdown !== true) {
      throw new FrameCaptureWorkerError('shutdown_failed', 'worker did not acknowledge shutdown');
    }
  }

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (this.child !== null && !this.child.killed) return this.child;
    const child = this.spawnWorker();
    this.child = child;
    this.closing = false;
    this.stdoutBuffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (this.child === child) this.consumeStdout(String(chunk));
    });
    child.stderr.resume();
    child.once('error', error => {
      if (this.child === child) this.failChild('worker_error', error.message);
    });
    child.once('close', code => {
      if (this.child !== child) return;
      const expected = this.closing;
      this.child = null;
      if (!expected || this.pending.size > 0) {
        this.rejectAll('worker_exited', `frame capture worker exited with code ${code}`);
      }
    });
    return child;
  }

  private request(
    method: string,
    params: object,
    onTimeout?: () => void,
  ): Promise<unknown> {
    const child = this.ensureChild();
    const id = `capture-${this.nextRequestId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const pending = this.takePending(id);
        if (pending === null) return;
        try {
          onTimeout?.();
        } finally {
          const error = new FrameCaptureWorkerError(
            'request_timeout', `${method} request timed out after ${this.requestTimeoutMs}ms`,
          );
          this.log({ direction: 'error', id, method, code: error.code });
          reject(error);
        }
      }, this.requestTimeoutMs);
      timer.unref?.();
      this.pending.set(id, { id, method, resolve, reject, timer });
      this.pendingOrder.push(id);
      try {
        child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, 'utf8');
        this.log({ direction: 'send', id, method });
      } catch (error) {
        this.takePending(id);
        reject(new FrameCaptureWorkerError('worker_write_failed', String(error)));
      }
    });
  }

  private writeNotification(method: string, params: object): void {
    const child = this.child;
    if (child === null || child.killed || !child.stdin.writable) return;
    const id = `notify-${this.nextRequestId++}`;
    try {
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, 'utf8');
      this.log({ direction: 'send', id, method });
    } catch {
      this.recordProtocolError('worker_write_failed', id);
    }
  }

  private consumeStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    if (this.stdoutBuffer.length > 256 * 1024) {
      this.stdoutBuffer = '';
      this.rejectOldest('protocol_output_limit');
      return;
    }
    const lines = this.stdoutBuffer.split(/\r?\n/);
    this.stdoutBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let response: unknown;
      try {
        response = JSON.parse(line);
      } catch {
        this.rejectOldest('protocol_invalid_json');
        continue;
      }
      const payload = record(response);
      const id = typeof payload?.id === 'string' ? payload.id : '';
      if (!id) {
        this.rejectOldest('protocol_missing_id');
        continue;
      }
      const pending = this.takePending(id);
      if (pending === null) {
        if (!id.startsWith('notify-')) this.recordProtocolError('protocol_unexpected_response', id);
        continue;
      }
      const errorPayload = record(payload?.error);
      if (errorPayload !== null) {
        const code = typeof errorPayload.code === 'string' ? errorPayload.code : 'worker_request_failed';
        const message = typeof errorPayload.message === 'string' ? errorPayload.message : code;
        this.log({ direction: 'receive', id, method: pending.method, code });
        pending.reject(new FrameCaptureWorkerError(code, message));
      } else if ('result' in (payload ?? {})) {
        this.log({ direction: 'receive', id, method: pending.method });
        pending.resolve(payload?.result);
      } else {
        this.recordProtocolError('protocol_missing_result', id);
        pending.reject(new FrameCaptureWorkerError('protocol_missing_result', 'response has no result or error'));
      }
    }
  }

  private rejectOldest(code: string): void {
    let pending: PendingRequest | null = null;
    while (this.pendingOrder.length > 0 && pending === null) {
      pending = this.takePending(this.pendingOrder[0]);
    }
    this.recordProtocolError(code, pending?.id);
    pending?.reject(new FrameCaptureWorkerError(code, code));
  }

  private takePending(id: string): PendingRequest | null {
    const pending = this.pending.get(id) ?? null;
    if (pending === null) return null;
    this.pending.delete(id);
    const orderIndex = this.pendingOrder.indexOf(id);
    if (orderIndex >= 0) this.pendingOrder.splice(orderIndex, 1);
    clearTimeout(pending.timer);
    return pending;
  }

  private failChild(code: string, message: string): void {
    const child = this.child;
    this.child = null;
    try {
      if (child !== null && !child.killed) child.kill();
    } catch {
      // The rejection below is authoritative even if the OS process already exited.
    }
    this.rejectAll(code, message);
  }

  private rejectAll(code: string, message: string): void {
    for (const id of [...this.pendingOrder]) {
      const pending = this.takePending(id);
      pending?.reject(new FrameCaptureWorkerError(code, message));
    }
    this.recordProtocolError(code);
  }

  private recordProtocolError(code: string, requestId?: string): void {
    this.protocolErrors.push(requestId ? { code, requestId } : { code });
    if (this.protocolErrors.length > 50) this.protocolErrors.shift();
    this.log({ direction: 'error', id: requestId, code });
  }

  private log(event: WorkerProtocolLog): void {
    try {
      this.logger?.(Object.freeze({ ...event }));
    } catch {
      // Observability must never break capture ordering.
    }
  }
}

export function createFrameCaptureWorkerClient({
  root,
  pythonExecutable = 'python',
  pythonIsolated = false,
  requestTimeoutMs,
  outputRoot = path.join(root, 'data', 'runtime', 'frame-leases'),
  provider,
  logger,
  spawnProcess = spawn,
  baseEnv = process.env,
}: CreateFrameCaptureWorkerClientOptions): FrameCaptureWorkerClient {
  if (!path.isAbsolute(root)) throw new TypeError('root must be absolute');
  const resolveProvider = (): CaptureProviderDecision | undefined =>
    typeof provider === 'function' ? provider() : provider;
  return new FrameCaptureWorkerClient({
    requestTimeoutMs,
    logger,
    spawnWorker: () => {
      const decision = resolveProvider();
      if (decision?.kind === 'native-wgc' && typeof decision.hostExe === 'string') {
        return spawnProcess(decision.hostExe, [
          '--backend',
          decision.backend,
          '--artifact-root',
          outputRoot,
          '--capture-interval-ms',
          '16',
          '--lease-ttl-ms',
          '60000',
        ], {
          cwd: root,
          windowsHide: true,
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...baseEnv },
        });
      }
      return spawnProcess(
        pythonExecutable,
        pythonInvocationArgs([
          '-u',
          path.join(root, 'scripts', 'frame_capture_worker.py'),
          '--backend',
          'gdi',
          '--output-root',
          outputRoot,
        ], { isolated: pythonIsolated }),
        {
          cwd: root,
          windowsHide: true,
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: pythonSpawnEnvironment({
            env: { ...baseEnv, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
            isolated: pythonIsolated,
          }),
        },
      );
    },
  });
}
