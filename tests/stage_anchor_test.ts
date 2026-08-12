const assert = require('assert');
const {
  chooseAdaptivePanelAnchor,
  choosePointerAnchor,
  chooseStablePanelPlacement,
  chooseTargetInlineAnchor,
  chooseStableCapsuleAnchor,
} = require('../electron/stage_anchor');

assert.deepStrictEqual(
  chooseAdaptivePanelAnchor({
    source: { x: 80, y: 70, width: 700, height: 650 },
    focus: { x: 500, y: 300, width: 120, height: 60 },
    surface: { width: 360, height: 500 },
    viewport: { width: 1440, height: 900 },
  }),
  { x: 788, y: 78, side: 'right', mode: 'outside' },
  'a fitting right gutter must receive the panel with an 8 DIP gap',
);

assert.deepStrictEqual(
  chooseAdaptivePanelAnchor({
    source: { x: 420, y: 70, width: 900, height: 650 },
    focus: { x: 860, y: 300, width: 120, height: 60 },
    surface: { width: 360, height: 500 },
    viewport: { width: 1440, height: 900 },
  }),
  { x: 52, y: 78, side: 'left', mode: 'outside' },
  'a fitting left gutter must receive the panel instead of covering the source',
);

assert.deepStrictEqual(
  chooseAdaptivePanelAnchor({
    source: { x: 360, y: 70, width: 700, height: 650 },
    focus: { x: 600, y: 300, width: 120, height: 60 },
    surface: { width: 300, height: 500 },
    viewport: { width: 1440, height: 900 },
    preferredSide: 'left',
  }),
  { x: 52, y: 78, side: 'left', mode: 'outside' },
  'when both gutters fit, the current session side must remain stable',
);

assert.deepStrictEqual(
  chooseAdaptivePanelAnchor({
    source: { x: 0, y: 0, width: 1440, height: 900 },
    focus: { x: 1100, y: 300, width: 140, height: 80 },
    surface: { width: 380, height: 620 },
    viewport: { width: 1440, height: 900 },
  }),
  { x: 8, y: 30, side: 'left', mode: 'screen-edge' },
  'fullscreen surfaces must dock opposite a right-side focus rectangle',
);

assert.deepStrictEqual(
  chooseAdaptivePanelAnchor({
    source: { x: 0, y: 0, width: 1440, height: 900 },
    focus: { x: 80, y: 760, width: 140, height: 80 },
    surface: { width: 380, height: 980 },
    viewport: { width: 1440, height: 900 },
  }),
  { x: 1052, y: 8, side: 'right', mode: 'screen-edge' },
  'fullscreen fallback must clamp an oversized panel to the work-area edge',
);

const firstPanelPlacement = chooseStablePanelPlacement({
  previous: null,
  sessionToken: 'session-a',
  source: { x: 80, y: 70, width: 700, height: 650 },
  focus: { x: 500, y: 300, width: 120, height: 60 },
  surface: { width: 406, height: 560 },
  viewport: { width: 1440, height: 900 },
});
assert.deepStrictEqual(
  firstPanelPlacement,
  {
    sessionToken: 'session-a',
    x: 788,
    y: 78,
    width: 406,
    height: 560,
    side: 'right',
    mode: 'outside',
    viewportWidth: 1440,
    viewportHeight: 900,
  },
  'the first panel paint must freeze the complete outer rectangle',
);

assert.strictEqual(
  chooseStablePanelPlacement({
    previous: firstPanelPlacement,
    sessionToken: 'session-a',
    source: { x: 0, y: 0, width: 1440, height: 900 },
    focus: { x: 20, y: 20, width: 100, height: 40 },
    surface: { width: 840, height: 120 },
    viewport: { width: 1440, height: 900 },
  }),
  firstPanelPlacement,
  'streaming content and phase changes must reuse the same placement object',
);

const draggedPanelPlacement = Object.freeze({
  ...firstPanelPlacement,
  x: 624,
  y: 120,
});
assert.strictEqual(
  chooseStablePanelPlacement({
    previous: draggedPanelPlacement,
    sessionToken: 'session-a',
    surface: { width: 320, height: 300 },
    viewport: { width: 1440, height: 900 },
  }),
  draggedPanelPlacement,
  'a user drag must become the new frozen same-session rectangle',
);

assert.deepStrictEqual(
  chooseStablePanelPlacement({
    previous: draggedPanelPlacement,
    sessionToken: 'session-a',
    surface: { width: 840, height: 900 },
    viewport: { width: 900, height: 640 },
  }),
  {
    ...draggedPanelPlacement,
    x: 486,
    y: 72,
    viewportWidth: 900,
    viewportHeight: 640,
  },
  'viewport shrink may clamp the frozen rectangle but must preserve its side and size',
);

assert.notDeepStrictEqual(
  chooseStablePanelPlacement({
    previous: firstPanelPlacement,
    sessionToken: 'session-b',
    source: { x: 420, y: 70, width: 900, height: 650 },
    focus: { x: 860, y: 300, width: 120, height: 60 },
    surface: { width: 406, height: 560 },
    viewport: { width: 1440, height: 900 },
  }),
  firstPanelPlacement,
  'a new selection session must calculate its own placement',
);

assert.deepStrictEqual(
  choosePointerAnchor({ x: 500, y: 400 }, { width: 200, height: 44 }, { width: 1200, height: 800 }),
  { x: 518, y: 338, quadrant: 'top-right' },
);
assert.deepStrictEqual(
  choosePointerAnchor({ x: 1180, y: 790 }, { width: 200, height: 44 }, { width: 1200, height: 800 }),
  { x: 962, y: 728, quadrant: 'top-left' },
);
assert.deepStrictEqual(
  choosePointerAnchor({ x: 4, y: 6 }, { width: 200, height: 44 }, { width: 1200, height: 800 }),
  { x: 22, y: 24, quadrant: 'bottom-right' },
);
assert.deepStrictEqual(
  choosePointerAnchor({ x: 100, y: 100 }, { width: 9999, height: 9999 }, { width: 500, height: 400 }),
  { x: 12, y: 12, quadrant: 'bottom-right' },
);

assert.deepStrictEqual(
  chooseTargetInlineAnchor(
    { x: 100, y: 200, width: 300, height: 54 },
    { width: 144, height: 40 },
    { width: 1200, height: 800 },
  ),
  { x: 418, y: 207, quadrant: 'inline-right' },
  'a resolved text-line capsule must share the line center',
);
assert.deepStrictEqual(
  chooseTargetInlineAnchor(
    { x: 920, y: 200, width: 250, height: 54 },
    { width: 144, height: 40 },
    { width: 1200, height: 800 },
  ),
  { x: 758, y: 207, quadrant: 'inline-left' },
  'the capsule must flip inline before it falls off the right edge',
);

const firstPointerPlacement = chooseStableCapsuleAnchor({
  previous: null,
  sessionToken: 'session-a',
  mode: 'pointer',
  pointer: { x: 500, y: 400 },
  surface: { width: 40, height: 40 },
  viewport: { width: 1200, height: 800 },
});
assert.deepStrictEqual(
  chooseStableCapsuleAnchor({
    previous: firstPointerPlacement,
    sessionToken: 'session-a',
    mode: 'pointer',
    pointer: { x: 500, y: 400 },
    surface: { width: 144, height: 40 },
    viewport: { width: 1200, height: 800 },
  }),
  firstPointerPlacement,
  'background grounding or capsule expansion must not move a pointer-anchored ball',
);
assert.notDeepStrictEqual(
  chooseStableCapsuleAnchor({
    previous: firstPointerPlacement,
    sessionToken: 'session-b',
    mode: 'pointer',
    pointer: { x: 900, y: 600 },
    surface: { width: 40, height: 40 },
    viewport: { width: 1200, height: 800 },
  }),
  firstPointerPlacement,
  'a new selection session receives its own anchor',
);

console.log('stage anchor test ok');
