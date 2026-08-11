import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const main = readFileSync('electron/main.ts', 'utf8');

test('main owns one resident capture client and coordinator', () => {
  assert.match(main, /createFrameCaptureWorkerClient/);
  assert.match(main, /new CaptureCommitCoordinator/);
  assert.match(main, /frameCaptureWorkerClient\.shutdown\(\)/);
});

test('overlay and stage share the capture-protection policy', () => {
  const overlay = main.slice(main.indexOf('function createOverlayWindow'), main.indexOf('function ensureFreshGestureOverlay'));
  const stage = main.slice(main.indexOf('function createStageWindow'), main.indexOf('function placeStageOnDisplay'));
  assert.match(overlay, /CAPSULE_CONTENT_PROTECTED/);
  assert.match(overlay, /setContentProtection\(true\)/);
  assert.match(stage, /CAPSULE_CONTENT_PROTECTED/);
  assert.match(stage, /setContentProtection\(true\)/);
});

test('gesture arm binds physical display bounds and foreground identity', () => {
  const arm = main.slice(main.indexOf('function armSelectionGesture'), main.indexOf('function markSelectionGestureDrawing'));
  assert.match(arm, /physicalDisplayBounds\(display\)/);
  assert.match(arm, /captureCommitCoordinator\.arm/);
  assert.match(arm, /targetWindow:/);
  assert.match(arm, /foregroundHwnd/);
  assert.match(arm, /foregroundProcessId/);
  assert.match(arm, /overlayExcluded: overlayCaptureProtectionActive/);
});

test('pointerup commits before releasing overlay and beginning a session', () => {
  const complete = main.slice(main.indexOf('async function completeSelectionGesture'), main.indexOf('function schedulePassThroughChainFinalize'));
  assert.match(complete, /await captureCommitCoordinator\.complete/);
  assert.doesNotMatch(complete, /setTimeout/);
  assert.doesNotMatch(main, /selectionGestureCommitTimer/);
});

test('selection bridge receives the immutable frame lease reference', () => {
  assert.match(main, /function beginSelectionSession\([^)]*frameLease/);
  const capture = main.slice(main.indexOf("mode: 'capture_selection_snapshot'"), main.indexOf("'scripts/selection_snapshot_bridge.py'"));
  assert.match(capture, /frameLease: safeClone\(frameLease\)/);
});
