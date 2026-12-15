import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {appendFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PersonalActivityStore} from '../electron/personal_activity';

test('review reads a bounded suffix and opens the same file after more changes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'study-review-'));
  const date = '2026-12-15';
  const days = join(dir, 'days');
  const base = join(days, date);
  try {
    await mkdir(days);
    const store = new PersonalActivityStore(dir, {readonly: true});
    const rows = Array.from({length: 9000}, (_, i) => ({
      path: '讲义/第一章/' + i + '.md', kind: 'modified', at: '2026-12-15T08:15:00Z',
    }));
    const write = (n: number) => writeFile(base + '.json', JSON.stringify({
      date, fileCounts: {modified: n}, files: [], screens: [], intervals: [],
    }));
    await write(rows.length);
    await writeFile(base + '.files.jsonl', rows.map(row => JSON.stringify(row) + '\n').join(''));
    const day = await store.getDay(date, 512);
    assert.equal(day?.files.length, 512);
    assert.equal(day?.files[0].path, rows[8488].path);
    await appendFile(base + '.files.jsonl', JSON.stringify(rows[0]) + '\n');
    await write(9001);
    const first = day!.fileIndices![0];
    assert.equal((await store.fileChangeAt(date, first))?.path, rows[8488].path);
    const older = await store.getDay(date, 512, '/17.md');
    assert.equal(older?.files.length, 1);
    assert.equal(older?.fileIndices?.[0], 17);
    assert.equal((await store.getDay(date))?.files.length, 9001);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
