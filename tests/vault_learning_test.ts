import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {VaultWorkspace} from '../electron/vault_workspace';
import {buildLearnNeuralGraph} from '../electron/learn_course_store';

test(
  'editing a vault updates full-text results without reopening the app',
  {timeout: 12000},
  async t => {
    const root = mkdtempSync(join(tmpdir(), 'mp-watch-'));
    const dir = join(root, 'A');
    mkdirSync(dir);
    const workspace = new VaultWorkspace(root, dir);
    t.after(() => rmSync(root, {recursive: true, force: true}));
    for (let i = 0; i < 52; i++) {
      writeFileSync(join(dir, i + '.md'), 'SwiGLU');
    }
    await workspace.refresh();
    assert.equal(workspace.search('SwiGLU', 100).length, 52);
    const changed = new Promise<void>((resolve, reject) => {
      const stop = workspace.watch(() => {
        if (workspace.search('worked example').length === 1) {
          resolve();
        }
      }, reject);
      t.after(stop);
    });
    writeFileSync(join(dir, '51.md'), 'worked example');
    await changed;
  },
);

test('course graph keeps duplicate note paths and their wiki links in their original vaults', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mp-study-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const persistenceDir = join(root, 'A');
  const second = join(root, 'B');
  const athenaeumDir = join(root, 'Courses');
  for (const dir of [persistenceDir, second]) {
    mkdirSync(dir);
    writeFileSync(join(dir, 'Lesson.md'), 'CS336 architecture [[RoPE]]');
    writeFileSync(join(dir, 'RoPE.md'), 'CS336 Transformer [[Lesson]]');
  }
  const vaults = new VaultWorkspace(root, persistenceDir);
  vaults.bind(second);
  await vaults.refresh();
  const graph = buildLearnNeuralGraph(root, {
    persistenceDir,
    athenaeumDir,
    vaults: vaults.overviews(),
  });
  const files = new Map(
    graph.nodes
      .filter(n => n.group === 'vault')
      .map(n => [n.id, n.sourcePath!]),
  );
  assert.equal(files.size, 4);
  const links = graph.edges.filter(e => e.kind === 'wikilink');
  assert.ok(links.length >= 2);
  for (const edge of links) {
    assert.equal(
      dirname(files.get(edge.source)!),
      dirname(files.get(edge.target)!),
    );
  }
});
