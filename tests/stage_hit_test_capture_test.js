'use strict';

const assert = require('assert');
const fs = require('fs');

const source = fs.readFileSync('electron/renderer/stage.ts', 'utf8');
const main = fs.readFileSync('electron/main.ts', 'utf8');

assert(source.includes('function hasInteractiveStageSurface()'),
  'mouse capture must be derived from currently visible interactive stage controls');
assert(source.includes('const hasInteractiveSurface ='),
  'syncHitRegions must derive whether the current stage exposes an interactive surface');
assert(/hitPolicy\.shouldCaptureMouse\(\{[\s\S]*?hasInteractiveSurface,[\s\S]*?pointer:\s*lastPointerPoint,[\s\S]*?interactiveRegions,/.test(source),
  'syncHitRegions must ask the hit-test policy with the live pointer and exact interactive regions');
assert(/name === 'capsule-text'.*!capsule\.hidden && !capsuleInput\.disabled/.test(source),
  'the text capsule must keep its input-focus capture contract');
assert(source.includes("querySelector('button:not([disabled])')"),
  'visible result actions must remain mouse-capturable');
assert(source.includes('if (!capsule.hidden || !threadPanel.hidden || !deliveryReceipt.hidden) return true;'),
  'a live shell, settled receipt, or composer must expose a body to capture the mouse');
assert(!/hasInteractiveSurface = name === 'capsule-text'/.test(source),
  'capture must not be gated on chips being visible — that disabled it during processing');
assert(/shouldCaptureMouse\(\{[\s\S]*?dragging: Boolean\(capsuleDrag \|\| surfaceDrag\)/.test(source),
  'a drag must hold the mouse until release, wherever the pointer travels');
assert(source.includes('[{ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }]'),
  'the shaped window must not clip a drag that outruns the panel');
assert(source.includes('elements.push(threadPanel);'),
  'the native shaped window must include the draggable thread panel body');
assert(source.includes('elements.push(deliveryReceipt);'),
  'the native shaped window must include the settled receipt body');
assert(source.includes("if (name === 'hidden' || name === 'dismissing') return false;"),
  'hidden or clearing stage states must release mouse capture before any fade completes');
assert(!source.includes("name === 'capsule-text' || name === 'result' || name === 'error' || chipsVisible"),
  'passive result/error surfaces must not intercept clicks across the transparent stage');
assert(
  main.indexOf('if (requestFocus) stageWindow.focus();')
    < main.indexOf('if (enabled && regions.length)'),
  'keyboard focus for the text capsule must not require full shaped-window mouse capture',
);

console.log('stage_hit_test_capture_test: all assertions passed');
