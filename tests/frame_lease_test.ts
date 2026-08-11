import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { cloneFrameLease, validateFrameLease } from '../electron/frame_lease';

const fixture = JSON.parse(readFileSync('tests/fixtures/frame-lease-v1.json', 'utf8'));

test('accepts and deeply freezes a v1 frame lease in physical coordinates', () => {
  const lease = validateFrameLease(fixture);

  assert.equal(lease.frameLeaseId, 'frame-1');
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
