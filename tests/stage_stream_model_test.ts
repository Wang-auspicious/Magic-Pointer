const assert = require('assert');
const { pageForSteps, rowsForPage } = require('../electron/stage_stream_model');

const memory = [
  { phase: 'payload_read', label: '收到了你要问的', state: 'done' },
  { phase: 'settings_loaded', label: '读了设置', state: 'done' },
  { phase: 'context_from_snapshot', label: '凑上下文', note: 'cache', state: 'done' },
];
assert.strictEqual(pageForSteps(memory), 'project-memory');
assert.deepStrictEqual(
  rowsForPage(memory).map((row: any) => row.phase),
  ['payload_read', 'settings_loaded', 'context_from_snapshot'],
  'Project Memory keeps only the context-building rows',
);

const fresh = [
  ...memory,
  { phase: 'enrich_screen_region', label: '补屏幕上的信息', note: '1920×1080', state: 'done' },
  { phase: 'route_recipe', label: '挑了能用的能力', note: 'grounded_qa', state: 'done' },
];
assert.strictEqual(pageForSteps(fresh), 'fresh-verification');
assert.deepStrictEqual(
  rowsForPage(fresh).map((row: any) => row.phase),
  ['enrich_screen_region', 'route_recipe'],
  'Fresh Verification replaces Project Memory instead of accumulating a transcript',
);

const verified = [
  ...fresh,
  { phase: 'action_executed', label: '做完了', state: 'done' },
  { phase: 'verify', label: '回读确认', note: 'matched', state: 'done' },
];
assert.strictEqual(pageForSteps(verified), 'verified');
assert.deepStrictEqual(
  rowsForPage(verified).map((row: any) => row.phase),
  ['enrich_screen_region', 'route_recipe', 'action_executed', 'verify'],
  'Verified is the completed Fresh Verification page, not a third accumulated transcript',
);

assert.strictEqual(pageForSteps([]), 'project-memory');
assert.deepStrictEqual(rowsForPage(null), []);

console.log('stage stream model test ok');
