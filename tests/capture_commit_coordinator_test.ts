import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CaptureCommitCoordinator } from '../electron/capture_commit_coordinator';

const fixture = JSON.parse(readFileSync('tests/fixtures/frame-lease-v1.json', 'utf8'));

const arm = (token = 'gesture-1') => ({
  gestureToken: token,
  epochId: 'epoch-1',
  targetWindow: { hwnd: 42, processId: 7, processName: 'demo.exe', title: 'Demo' },
  surfaceBoundsPx: [0, 0, 1920, 1080] as [number, number, number, number],
  displayId: 'display-1',
  scaleFactor: 1,
  overlayExcluded: true,
});

const complete = (token = 'gesture-1') => ({
  gestureToken: token,
  committedAtMonotonicMs: 1300,
  gesture: { coordinateSpace: 'physical_screen_pixels' as const, strokes: [] },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('commits pixels before overlay release and session start', async () => {
  const events: string[] = [];
  const coordinator = new CaptureCommitCoordinator({
    provider: {
      async arm() { events.push('arm'); },
      async commit() { events.push('commit'); return fixture; },
      async cancel() { events.push('cancel'); },
    },
    releaseOverlay: () => { events.push('overlay-release'); },
    beginSession: async (_gesture, lease) => { events.push(`session:${lease.frameLeaseId}`); },
  });

  await coordinator.arm(arm());
  await coordinator.complete(complete());

  assert.deepEqual(events, ['arm', 'commit', 'overlay-release', 'session:frame-1']);
  assert.equal(coordinator.state, 'committed');
});

test('rejects stale tokens without touching the active capture', async () => {
  const events: string[] = [];
  const coordinator = new CaptureCommitCoordinator({
    provider: {
      async arm() { events.push('arm'); },
      async commit() { events.push('commit'); return fixture; },
      async cancel() { events.push('cancel'); },
    },
    releaseOverlay: () => { events.push('release'); },
    beginSession: async () => { events.push('session'); },
  });
  await coordinator.arm(arm('current'));

  await assert.rejects(coordinator.complete(complete('stale')), /stale_gesture_token/);
  assert.equal(coordinator.state, 'armed');
  assert.deepEqual(events, ['arm']);
});

test('rejects duplicate completion while the first commit is in flight', async () => {
  const commit = deferred<unknown>();
  const coordinator = new CaptureCommitCoordinator({
    provider: {
      async arm() {},
      async commit() { return commit.promise; },
      async cancel() {},
    },
    releaseOverlay: () => {},
    beginSession: async () => {},
  });
  await coordinator.arm(arm());
  const first = coordinator.complete(complete());

  await assert.rejects(coordinator.complete(complete()), /completion_already_started/);
  commit.resolve(fixture);
  await first;
});

test('commit failure releases overlay, reports failure, and never starts old capture path', async () => {
  const events: string[] = [];
  const failures: unknown[] = [];
  const coordinator = new CaptureCommitCoordinator({
    provider: {
      async arm() {},
      async commit() { throw new Error('frame_unavailable'); },
      async cancel() {},
    },
    releaseOverlay: () => { events.push('release'); },
    beginSession: async () => { events.push('session'); },
    reportFailure: failure => { failures.push(failure); },
  });
  await coordinator.arm(arm());

  await assert.rejects(coordinator.complete(complete()), /frame_unavailable/);
  assert.equal(coordinator.state, 'failed');
  assert.deepEqual(events, ['release']);
  assert.deepEqual(failures, [{ code: 'frame_commit_failed', epochId: 'epoch-1', message: 'frame_unavailable' }]);
});

test('cancellation during commit prevents late lease delivery', async () => {
  const commit = deferred<unknown>();
  const events: string[] = [];
  const coordinator = new CaptureCommitCoordinator({
    provider: {
      async arm() {},
      async commit() { events.push('commit'); return commit.promise; },
      async cancel() { events.push('cancel'); },
    },
    releaseOverlay: () => { events.push('release'); },
    beginSession: async () => { events.push('session'); },
  });
  await coordinator.arm(arm());
  const completion = coordinator.complete(complete());

  await coordinator.cancel('gesture-1');
  commit.resolve(fixture);
  await completion;

  assert.equal(coordinator.state, 'cancelled');
  assert.deepEqual(events, ['commit', 'cancel', 'release']);
});

test('beginSession receives a detached deeply frozen lease', async () => {
  let delivered: unknown;
  const mutable = structuredClone(fixture);
  const coordinator = new CaptureCommitCoordinator({
    provider: {
      async arm() {},
      async commit() { return mutable; },
      async cancel() {},
    },
    releaseOverlay: () => {},
    beginSession: async (_gesture, lease) => { delivered = lease; },
  });
  await coordinator.arm(arm());
  await coordinator.complete(complete());

  mutable.targetWindow.title = 'mutated-after-return';
  assert.ok(Object.isFrozen(delivered));
  assert.ok(Object.isFrozen((delivered as typeof fixture).gesture));
  assert.equal((delivered as typeof fixture).targetWindow.title, 'Demo');
});

test('late cancellation release is scoped to the old gesture token after re-arm', async () => {
  const oldCancel = deferred<void>();
  const released: string[] = [];
  const coordinator = new CaptureCommitCoordinator({
    provider: {
      async arm() {},
      async commit() { return fixture; },
      async cancel(epochId) {
        if (epochId === 'epoch-1') return oldCancel.promise;
      },
    },
    releaseOverlay: token => { released.push(token); },
    beginSession: async () => {},
  });
  await coordinator.arm(arm('old'));
  const cancelling = coordinator.cancel('old');
  await coordinator.arm({ ...arm('new'), epochId: 'epoch-2' });

  oldCancel.resolve();
  await cancelling;

  assert.deepEqual(released, ['old']);
  assert.equal(coordinator.state, 'armed');
  await coordinator.complete({ ...complete('new') });
  assert.deepEqual(released, ['old', 'new']);
});
