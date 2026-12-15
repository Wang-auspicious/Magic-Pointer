import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  LibraryIndex,
  cleanSummary,
  LibrarySummaries,
  type SummaryInput,
} from '../electron/library_index';
import {
  resourceCollection,
  type CollectedResource,
} from '../electron/resource_collection_contract';

test('incomplete batches retry in smaller groups and never assign shifted summaries', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-split-'));
  const index = new LibraryIndex(folder);
  t.after(() => {
    index.close();
    rmSync(folder, {recursive: true, force: true});
  });
  const rows: CollectedResource[] = [1, 2, 3].map(n => ({
    id: String(n),
    capturedAt: n,
    media: 'text',
    relPath: 'note.txt',
    collection: resourceCollection({
      title: 'Item' + n,
      sourceExcerpt: 'text' + n,
      captureStatus: 'saved',
    }),
  }));
  const queue = new LibrarySummaries(
    index,
    () => rows,
    async inputs => {
      if (inputs.length > 1) {
        throw Error('summary_incomplete');
      }
      return [inputs[0].text];
    },
  );
  await queue.run();
  assert.equal(queue.status().done, 3);
  assert.equal(index.summary('1'), 'text1');
  assert.equal(index.summary('3'), 'text3');
});

test('plain retrieval summaries preserve technical names and respect the Unicode limit', () => {
  assert.equal(
    cleanSummary(
      '## 摘要：**C++** 和 [TypeScript](https://example.org) \n- `API`',
    ),
    'C++ 和 TypeScript API',
  );
  assert.equal([...cleanSummary('🧩'.repeat(340))].length, 300);
  assert.equal(cleanSummary(''), '');
});

test('index summarizes newest first, resumes, skips trash, and invalidates replaced content', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-library-index-'));
  t.after(() => rmSync(folder, {recursive: true, force: true}));
  const rows: CollectedResource[] = [1, 2, 3, 4].map(n => ({
    id: String(n),
    capturedAt: n,
    media: 'text',
    relPath: n + '.txt',
    collection: resourceCollection({
      title: '文章 ' + n,
      postPath: n + '.json',
      sourceExcerpt: '主题' + n,
      captureStatus: 'saved',
      trashedAt: n === 3 ? 100 : 0,
      note: 'personal notes',
      summary: '手写备注',
    }),
  }));
  for (const row of rows) {
    writeFileSync(
      join(folder, row.id + '.json'),
      JSON.stringify({text: '正文 ' + row.id, media: [{kind: 'image'}]}),
    );
  }
  const calls: string[] = [];
  const model = async (inputs: SummaryInput[]) => {
    for (const item of inputs) {
      calls.push(item.text);
      assert.doesNotMatch(JSON.stringify(item), /personal notes|手写备注/);
    }
    return inputs.map(item => '**概述** ' + item.text);
  };
  const index = new LibraryIndex(folder);
  const queue = new LibrarySummaries(index, () => rows, model);
  await queue.run();
  assert.deepEqual(calls, ['正文 4', '正文 2', '正文 1']);
  assert.equal(index.summary('2'), '概述 正文 2');
  assert.equal(index.summary('3'), '');
  index.close();
  const next = new LibraryIndex(folder);
  const resumed = new LibrarySummaries(next, () => rows, model);
  await resumed.run();
  assert.equal(calls.length, 3);
  assert.equal(rows[1].collection!.summary, '手写备注');
  rows[1].collection!.sourceExcerpt = '新正文';
  writeFileSync(
    join(folder, '2.json'),
    JSON.stringify({text: '新正文', media: []}),
  );
  await resumed.run();
  assert.equal(next.summary('2'), '概述 新正文');
  assert.equal(calls.length, 4);
  next.close();
});
