import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  FrameArtifactMaterializer,
  type FrameArtifactProvider,
} from '../electron/frame_artifact_materializer';
import {
  type FrameArtifactReady,
  type FrameLeaseV2,
  validateFrameArtifactReady,
  validateFrameLease,
} from '../electron/frame_lease';

const leaseValue = validateFrameLease(
  JSON.parse(readFileSync('tests/fixtures/frame-lease-v2.json', 'utf8')),
);
if (leaseValue.schemaVersion !== 2) throw new Error('fixture must be v2');
const lease: FrameLeaseV2 = leaseValue;
const ready = validateFrameArtifactReady(
  JSON.parse(readFileSync('tests/fixtures/frame-artifact-ready-v1.json', 'utf8')),
  { artifactRoot: 'D:/tmp/frame-leases' },
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function provider(overrides: Partial<FrameArtifactProvider> = {}) {
  const pending = deferred<FrameArtifactReady>();
  const releases: string[] = [];
  let materializeCalls = 0;
  const implementation: FrameArtifactProvider = {
    hostIdentity: { hostInstanceId: 'host-1', hostGeneration: 3 },
    async materialize() {
      materializeCalls += 1;
      return pending.promise;
    },
    async release(request) {
      releases.push(`${request.frameLeaseId}:${request.frozenArtifactId}`);
    },
    ...overrides,
  };
  return {
    implementation,
    pending,
    releases,
    materializeCalls: () => materializeCalls,
  };
}

test('concurrent consumers share one materialization and release after the last handle', async () => {
  const fake = provider();
  const materializer = new FrameArtifactMaterializer({
    provider: fake.implementation,
    artifactRoot: 'D:/tmp/frame-leases',
    materializationTimeoutMs: 1000,
    leaseTtlMs: 1000,
  });

  const first = materializer.acquire(lease);
  const second = materializer.acquire(lease);
  assert.equal(fake.materializeCalls(), 1);
  fake.pending.resolve(ready);

  const [firstHandle, secondHandle] = await Promise.all([first, second]);
  assert.equal(firstHandle.artifact, secondHandle.artifact);
  await firstHandle.release();
  assert.deepEqual(fake.releases, []);
  await secondHandle.release();
  assert.deepEqual(fake.releases, ['frame-2:frozen-2']);
});

test('one cancelled consumer does not cancel another consumer materialization', async () => {
  const fake = provider();
  const materializer = new FrameArtifactMaterializer({
    provider: fake.implementation,
    artifactRoot: 'D:/tmp/frame-leases',
    materializationTimeoutMs: 1000,
    leaseTtlMs: 1000,
  });
  const controller = new AbortController();

  const cancelled = materializer.acquire(lease, { signal: controller.signal });
  const survivor = materializer.acquire(lease);
  controller.abort();
  await assert.rejects(cancelled, (error: any) => error?.code === 'consumer_cancelled');

  fake.pending.resolve(ready);
  const handle = await survivor;
  assert.equal(handle.artifact.frameLeaseId, 'frame-2');
  assert.equal(fake.materializeCalls(), 1);
  await handle.release();
});

test('host generation mismatch expires opaque leases before materialization', async () => {
  const fake = provider({
    hostIdentity: { hostInstanceId: 'host-1', hostGeneration: 4 },
  });
  const materializer = new FrameArtifactMaterializer({
    provider: fake.implementation,
    artifactRoot: 'D:/tmp/frame-leases',
  });

  await assert.rejects(
    materializer.acquire(lease),
    (error: any) => error?.code === 'artifact_host_generation_expired',
  );
  assert.equal(fake.materializeCalls(), 0);
});

test('materialization timeout fails closed without invoking a capture path', async () => {
  const fake = provider();
  const materializer = new FrameArtifactMaterializer({
    provider: fake.implementation,
    artifactRoot: 'D:/tmp/frame-leases',
    materializationTimeoutMs: 10,
    leaseTtlMs: 1000,
  });

  await assert.rejects(
    materializer.acquire(lease),
    (error: any) => error?.code === 'materialization_timeout',
  );
  assert.equal(fake.materializeCalls(), 1);
  assert.deepEqual(fake.releases, ['frame-2:frozen-2']);
});

test('invalid native materialization output becomes a structured closed failure', async () => {
  const fake = provider();
  const materializer = new FrameArtifactMaterializer({
    provider: fake.implementation,
    artifactRoot: 'D:/tmp/frame-leases',
  });

  const acquired = materializer.acquire(lease);
  fake.pending.resolve({ ...ready, frozenArtifactId: 'other' });

  await assert.rejects(
    acquired,
    (error: any) => error?.code === 'invalid_materialized_artifact',
  );
  assert.deepEqual(fake.releases, ['frame-2:frozen-2']);
});

test('lease TTL eventually releases a forgotten native artifact handle', async () => {
  const fake = provider();
  const materializer = new FrameArtifactMaterializer({
    provider: fake.implementation,
    artifactRoot: 'D:/tmp/frame-leases',
    materializationTimeoutMs: 1000,
    leaseTtlMs: 15,
  });

  const acquired = materializer.acquire(lease);
  fake.pending.resolve(ready);
  await acquired;
  await new Promise(resolve => setTimeout(resolve, 35));

  assert.deepEqual(fake.releases, ['frame-2:frozen-2']);
});
