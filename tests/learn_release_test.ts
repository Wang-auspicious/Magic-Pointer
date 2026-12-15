import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {registerDesktopTools} from '../electron/runtime/desktop';

test('a failed desktop step stops the batch before more input', async () => {
  const calls: string[] = [];
  let batch: any;
  registerDesktopTools({
    register(tool: any) {
      if (tool.name === 'desktop_batch') batch = tool;
    },
  } as any, {
    call: async (name: string) => {
      calls.push(name);
      return {ok: calls.length !== 2, error: calls.length === 2 ? 'target_changed' : undefined};
    },
  } as any);
  const result = await batch.execute({
    steps: [{action: 'click'}, {action: 'click'}, {action: 'press_key'}],
    include_screenshot: false,
  }, {signal: new AbortController().signal});
  assert.equal(result.ok, false);
  assert.equal(result.completedCount, 1);
  assert.equal(result.results[1].error, 'target_changed');
  assert.deepEqual(calls, ['click', 'click']);
});

test('project entry uses a study workspace rather than a dispatcher', () => {
  const source = readFileSync('electron/renderer/studio_libraries.ts', 'utf8');
  assert.doesNotMatch(source, /projectsMaSendGoal/);
  assert.match(source, /ProjectWorkspace\.mount/);
});

test('release shell does not ship the design editor or the old account identity', () => {
  const page = readFileSync('electron/renderer/studio.html', 'utf8');
  assert.equal(page.includes('mp-account-mark'), false);
  assert.equal(page.includes('data-design-workspace'), false);
  assert.equal(page.includes('id="design-canvas-new"'), false);
});

test('only an active response renders a nine-cell indicator', () => {
  const marks = require('../electron/renderer/activity_marks');
  const view = readFileSync('electron/renderer/chat_view.ts', 'utf8');
  assert.equal(marks.spark('thinking').match(/<i\b/g)?.length, 9);
  assert.equal(view.includes('mp-chat-run-meta-mark'), false);
});
