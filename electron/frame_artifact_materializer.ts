'use strict';

import {
  type FrameArtifactReady,
  type FrameLeaseV2,
  validateFrameArtifactReady,
} from './frame_lease';

export interface NativeHostIdentity {
  hostInstanceId: string;
  hostGeneration: number;
}

export interface FrameArtifactReleaseRequest {
  frameLeaseId: string;
  frozenArtifactId: string;
  hostInstanceId: string;
  hostGeneration: number;
}

export interface FrameArtifactProvider {
  readonly hostIdentity: Readonly<NativeHostIdentity>;
  materialize(lease: FrameLeaseV2): Promise<unknown>;
  release(request: Readonly<FrameArtifactReleaseRequest>): Promise<void>;
}

export interface FrameArtifactHandle {
  readonly artifact: FrameArtifactReady;
  release(): Promise<void>;
}

export interface FrameArtifactMaterializerOptions {
  provider: FrameArtifactProvider;
  artifactRoot: string;
  materializationTimeoutMs?: number;
  leaseTtlMs?: number;
}

export interface FrameArtifactAcquireOptions {
  signal?: AbortSignal;
}

interface MaterializationEntry {
  readonly key: string;
  readonly lease: FrameLeaseV2;
  readonly promise: Promise<FrameArtifactReady>;
  consumers: number;
  released: boolean;
  ttlTimer: NodeJS.Timeout;
}

export class FrameArtifactMaterializationError extends Error {
  readonly code: string;

  constructor(code: string, message = code) {
    super(`${code}: ${message}`);
    this.name = 'FrameArtifactMaterializationError';
    this.code = code;
  }
}

export class FrameArtifactMaterializer {
  private readonly provider: FrameArtifactProvider;
  private readonly artifactRoot: string;
  private readonly materializationTimeoutMs: number;
  private readonly leaseTtlMs: number;
  private readonly entries = new Map<string, MaterializationEntry>();

  constructor({
    provider,
    artifactRoot,
    materializationTimeoutMs = 3000,
    leaseTtlMs = 30_000,
  }: FrameArtifactMaterializerOptions) {
    if (!provider) throw new TypeError('provider is required');
    if (typeof artifactRoot !== 'string' || artifactRoot.trim().length === 0) {
      throw new TypeError('artifactRoot must be a non-empty string');
    }
    if (!Number.isFinite(materializationTimeoutMs) || materializationTimeoutMs <= 0) {
      throw new TypeError('materializationTimeoutMs must be positive');
    }
    if (!Number.isFinite(leaseTtlMs) || leaseTtlMs <= 0) {
      throw new TypeError('leaseTtlMs must be positive');
    }
    this.provider = provider;
    this.artifactRoot = artifactRoot;
    this.materializationTimeoutMs = materializationTimeoutMs;
    this.leaseTtlMs = leaseTtlMs;
  }

  async acquire(
    lease: FrameLeaseV2,
    { signal }: FrameArtifactAcquireOptions = {},
  ): Promise<FrameArtifactHandle> {
    this.assertHostGeneration(lease);
    if (signal?.aborted) {
      throw new FrameArtifactMaterializationError('consumer_cancelled');
    }
    const key = this.entryKey(lease);
    let entry = this.entries.get(key);
    if (entry === undefined) {
      entry = this.createEntry(key, lease);
      this.entries.set(key, entry);
    }
    entry.consumers += 1;

    let artifact: FrameArtifactReady;
    try {
      artifact = await waitForConsumer(entry.promise, signal);
    } catch (error) {
      try {
        await this.dropConsumer(entry);
      } catch {
        // Preserve the authoritative materialization/cancellation failure.
      }
      throw error;
    }

    let handleReleased = false;
    return Object.freeze({
      artifact,
      release: async () => {
        if (handleReleased) return;
        handleReleased = true;
        await this.dropConsumer(entry);
      },
    });
  }

  private createEntry(key: string, lease: FrameLeaseV2): MaterializationEntry {
    const promise = withTimeout(
      this.provider.materialize(lease),
      this.materializationTimeoutMs,
      () => new FrameArtifactMaterializationError(
        'materialization_timeout',
        `materialization exceeded ${this.materializationTimeoutMs}ms`,
      ),
    ).then(value => {
      try {
        return validateFrameArtifactReady(value, {
          artifactRoot: this.artifactRoot,
          expected: {
            frameLeaseId: lease.frameLeaseId,
            frozenArtifactId: lease.frozenArtifact.frozenArtifactId,
            width: lease.frozenArtifact.width,
            height: lease.frozenArtifact.height,
          },
        });
      } catch (error) {
        throw new FrameArtifactMaterializationError(
          'invalid_materialized_artifact',
          error instanceof Error ? error.message : String(error),
        );
      }
    });
    const entry = {
      key,
      lease,
      promise,
      consumers: 0,
      released: false,
      ttlTimer: undefined as unknown as NodeJS.Timeout,
    };
    entry.ttlTimer = setTimeout(() => {
      void this.releaseEntry(entry).catch(() => undefined);
    }, this.leaseTtlMs);
    entry.ttlTimer.unref?.();
    return entry;
  }

  private async dropConsumer(entry: MaterializationEntry): Promise<void> {
    if (entry.consumers > 0) entry.consumers -= 1;
    if (entry.consumers === 0) await this.releaseEntry(entry);
  }

  private async releaseEntry(entry: MaterializationEntry): Promise<void> {
    if (entry.released) return;
    entry.released = true;
    clearTimeout(entry.ttlTimer);
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
    await this.provider.release({
      frameLeaseId: entry.lease.frameLeaseId,
      frozenArtifactId: entry.lease.frozenArtifact.frozenArtifactId,
      hostInstanceId: entry.lease.frozenArtifact.hostInstanceId,
      hostGeneration: entry.lease.frozenArtifact.hostGeneration,
    });
  }

  private assertHostGeneration(lease: FrameLeaseV2): void {
    const expected = lease.frozenArtifact;
    const actual = this.provider.hostIdentity;
    if (
      expected.hostInstanceId !== actual.hostInstanceId
      || expected.hostGeneration !== actual.hostGeneration
    ) {
      throw new FrameArtifactMaterializationError(
        'artifact_host_generation_expired',
        'the native host that owns this frozen frame is no longer active',
      );
    }
  }

  private entryKey(lease: FrameLeaseV2): string {
    const artifact = lease.frozenArtifact;
    return [
      artifact.hostInstanceId,
      artifact.hostGeneration,
      lease.frameLeaseId,
      artifact.frozenArtifactId,
    ].join(':');
  }
}

function waitForConsumer<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) {
    return Promise.reject(new FrameArtifactMaterializationError('consumer_cancelled'));
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      reject(new FrameArtifactMaterializationError('consumer_cancelled'));
    };
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      value => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutError: () => Error,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError()), timeoutMs);
    timer.unref?.();
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
