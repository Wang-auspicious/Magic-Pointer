import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  cloneFrameLease,
  validateFrameArtifactReady,
  validateFrameLease,
} from '../electron/frame_lease';

const fixture = JSON.parse(readFileSync('tests/fixtures/frame-lease-v1.json', 'utf8'));
const v2Fixture = JSON.parse(readFileSync('tests/fixtures/frame-lease-v2.json', 'utf8'));
const artifactFixture = JSON.parse(
  readFileSync('tests/fixtures/frame-artifact-ready-v1.json', 'utf8'),
);

test('accepts and deeply freezes a v1 frame lease in physical coordinates', () => {
  const lease = validateFrameLease(fixture);

  assert.equal(lease.frameLeaseId, 'frame-1');
  if (lease.schemaVersion !== 1) assert.fail('expected v1 lease');
  assert.deepEqual(lease.surfaceBoundsPx, [0, 0, 1920, 1080]);
  assert.equal(lease.gesture.coordinateSpace, 'physical_screen_pixels');
  assert.ok(Object.isFrozen(lease));
  assert.ok(Object.isFrozen(lease.targetWindow));
  assert.ok(Object.isFrozen(lease.surfaceBoundsPx));
  assert.ok(Object.isFrozen(lease.gesture));
  assert.ok(Object.isFrozen(lease.gesture.strokes));
  assert.ok(Object.isFrozen(lease.localArtifact));
});

test('copies caller-owned data before freezing it', () => {
  const input = structuredClone(fixture);
  const lease = validateFrameLease(input);

  input.targetWindow.title = 'Changed later';
  input.surfaceBoundsPx[2] = 1;
  input.gesture.strokes[0].points[0].x = 999;

  assert.equal(lease.targetWindow.title, 'Demo');
  assert.equal(lease.surfaceBoundsPx[2], 1920);
  assert.equal(lease.gesture.strokes[0].points[0].x, 100);
});

test('clones a validated lease into a different immutable object graph', () => {
  const lease = validateFrameLease(fixture);
  const clone = cloneFrameLease(lease);

  assert.deepEqual(clone, lease);
  assert.notEqual(clone, lease);
  assert.notEqual(clone.targetWindow, lease.targetWindow);
  assert.ok(Object.isFrozen(clone));
});

test('rejects incomplete, non-physical, or invalid frame leases', () => {
  assert.throws(() => validateFrameLease({ schemaVersion: 1 }), /frameLeaseId/);
  assert.throws(
    () => validateFrameLease({ ...fixture, surfaceBoundsPx: [0, 0, 0, 1080] }),
    /surfaceBoundsPx/,
  );
  assert.throws(
    () => validateFrameLease({
      ...fixture,
      gesture: { ...fixture.gesture, coordinateSpace: 'electron_dip' },
    }),
    /physical_screen_pixels/,
  );
  assert.throws(() => validateFrameLease({ ...fixture, source: 'imagegrab' }), /source/);
  assert.throws(() => validateFrameLease({ ...fixture, captureLatencyMs: -1 }), /captureLatencyMs/);
});

test('accepts and deeply freezes a detached v2 native frozen artifact', () => {
  const input = structuredClone(v2Fixture);
  const lease = validateFrameLease(input);

  assert.equal(lease.schemaVersion, 2);
  if (lease.schemaVersion !== 2) assert.fail('expected v2 lease');
  assert.equal(lease.frozenArtifact.storage, 'native-host');
  assert.equal(lease.frozenArtifact.rowPitch, 7680);
  assert.ok(Object.isFrozen(lease));
  assert.ok(Object.isFrozen(lease.frozenArtifact));

  input.frozenArtifact.hostGeneration = 99;
  assert.equal(lease.frozenArtifact.hostGeneration, 3);
});

test('rejects impossible or contaminated v2 frozen artifacts', () => {
  assert.throws(
    () => validateFrameLease({ ...v2Fixture, localArtifact: fixture.localArtifact }),
    /localArtifact/,
  );
  assert.throws(
    () => validateFrameLease({ ...v2Fixture, contentHash: fixture.contentHash }),
    /contentHash/,
  );
  assert.throws(
    () => validateFrameLease({ ...v2Fixture, captureLatencyMs: 1 }),
    /captureLatencyMs/,
  );
  assert.throws(
    () => validateFrameLease({
      ...v2Fixture,
      frozenArtifact: { ...v2Fixture.frozenArtifact, rowPitch: 7679 },
    }),
    /rowPitch/,
  );
  assert.throws(
    () => validateFrameLease({
      ...v2Fixture,
      frozenArtifact: { ...v2Fixture.frozenArtifact, hostGeneration: 0 },
    }),
    /hostGeneration/,
  );
});

test('validates a materialized PNG inside its configured artifact root', () => {
  const ready = validateFrameArtifactReady(artifactFixture, { artifactRoot: 'D:/tmp/frame-leases' });

  assert.equal(ready.frameLeaseId, 'frame-2');
  assert.equal(ready.artifact.mimeType, 'image/png');
  assert.ok(Object.isFrozen(ready));
  assert.ok(Object.isFrozen(ready.artifact));
});

test('rejects mismatched, malformed, or escaped materialized artifacts', () => {
  assert.throws(
    () => validateFrameArtifactReady(
      { ...artifactFixture, contentHash: 'sha256:abc' },
      { artifactRoot: 'D:/tmp/frame-leases' },
    ),
    /contentHash/,
  );
  assert.throws(
    () => validateFrameArtifactReady(
      { ...artifactFixture, artifact: { ...artifactFixture.artifact, path: 'D:/tmp/escape.png' } },
      { artifactRoot: 'D:/tmp/frame-leases' },
    ),
    /artifact.path/,
  );
  assert.throws(
    () => validateFrameArtifactReady(
      { ...artifactFixture, frozenArtifactId: 'wrong' },
      {
        artifactRoot: 'D:/tmp/frame-leases',
        expected: { frameLeaseId: 'frame-2', frozenArtifactId: 'frozen-2' },
      },
    ),
    /frozenArtifactId/,
  );
  assert.throws(
    () => validateFrameArtifactReady(
      artifactFixture,
      {
        artifactRoot: 'D:/tmp/frame-leases',
        expected: {
          frameLeaseId: 'frame-2',
          frozenArtifactId: 'frozen-2',
          width: 1280,
          height: 1080,
        },
      },
    ),
    /artifact.width/,
  );
});
