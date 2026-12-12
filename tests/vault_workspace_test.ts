import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  renameSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  saveVaultNote,
  scanKnowledgeVault,
  toggleVaultTodo,
} from '../electron/knowledge_vault';
import {VaultWorkspace} from '../electron/vault_workspace';

function make() {
  const base = mkdtempSync(join(tmpdir(), 'learning-vault-'));
  const a = join(base, 'Course');
  const b = join(base, 'Research');
  mkdirSync(a);
  mkdirSync(b);
  writeFileSync(join(base, 'vault-config.json'), JSON.stringify({vaultDir: a}));
  return {base, a, b};
}

test('short technical names do not match inside unrelated English words', async t => {
  const {base, a} = make();
  t.after(() => rmSync(base, {recursive: true, force: true}));
  writeFileSync(join(a, 'handbook.md'), 'properties of a European design');
  writeFileSync(join(a, 'math.md'), '相对位置 RoPE（旋转位置编码）');
  const workspace = new VaultWorkspace(base);
  await workspace.refresh();
  assert.deepEqual(
    workspace.search('rope').map(hit => hit.relativePath),
    ['math.md'],
  );
});

test('two vaults retain identity past 500 files, aliases and full text; changes survive restart', async t => {
  const {base, a, b} = make();
  t.after(() => rmSync(base, {recursive: true, force: true}));
  for (let i = 0; i < 505; i++) {
    writeFileSync(join(a, i + '.md'), 'lecture');
  }
  mkdirSync(join(a, 'Week'));
  writeFileSync(
    join(a, 'Week', 'Same.md'),
    '---\naliases: [旋转编码]\ntags: [math]\n---\n' +
      'x'.repeat(400) +
      ' RoPE formula\n- [ ] check',
  );
  writeFileSync(join(a, 'Link.md'), '[[Week/Same#Proof|a]]\n[[旋转编码]]');
  writeFileSync(join(b, 'Same.md'), 'RoPE research\n- [ ] inspect');
  mkdirSync(join(b, '.obsidian'));
  writeFileSync(join(b, '.obsidian', 'private.md'), 'RoPE hidden');
  const w = new VaultWorkspace(base);
  assert.equal(w.active().dir, a);
  const second = w.bind(b);
  assert.equal(w.active().dir, a);
  assert.equal(w.bind(b).id, second.id);
  const snapshot = await w.refresh();
  assert.equal(snapshot.notes.length, 508);
  assert.equal(snapshot.todos.length, 2);
  assert.equal(scanKnowledgeVault(a).notes.length, 507);
  const hits = w.search('RoPE');
  assert.equal(hits.length, 2);
  assert.equal(new Set(hits.map(h => h.entryId)).size, 2);
  assert.equal(w.search('旋转编码')[0].relativePath, 'Week/Same.md');
  assert.equal(
    w
      .read(hits.find(h => h.vaultId === second.id)!.entryId)
      .content?.split('\n')[0],
    'RoPE research',
  );
  assert.deepEqual(w.read(w.search('旋转编码')[0].entryId).backlinks, ['Link']);
  assert.equal(w.read('vault:' + second.id + ':../Course/Link.md').ok, false);
  w.activate(second.id);
  const again = new VaultWorkspace(base);
  assert.equal(again.active().dir, b);
  assert.equal(again.search('RoPE').length, 2);
  assert.equal(again.search('RoPE', 5, second.id).length, 1);
  renameSync(join(b, 'Same.md'), join(b, 'Renamed.md'));
  writeFileSync(join(b, 'Renamed.md'), 'different subject');
  await again.refresh();
  assert.equal(again.search('RoPE').length, 1);
  assert.equal(again.search('different')[0].relativePath, 'Renamed.md');
  assert.throws(() => again.detach(second.id));
  again.detach(again.vaults().find(v => v.dir === a)!.id);
  assert.equal(again.search('RoPE').length, 0);
  assert.equal(
    readFileSync(join(a, 'Link.md'), 'utf8').includes('Proof'),
    true,
  );
});

test('saving does not overwrite an existing note; stale or out-of-vault checkboxes never modify another task', t => {
  const {base, a} = make();
  t.after(() => rmSync(base, {recursive: true, force: true}));
  const old = saveVaultNote(a, {title: 'Study', body: '- [ ] first'});
  const newer = saveVaultNote(a, {title: 'Study', body: '- [ ] second'});
  assert.notEqual(newer.relativePath, old.relativePath);
  assert.match(readFileSync(old.filePath, 'utf8'), /first/);
  const item = scanKnowledgeVault(a).todos.find(row => row.text === 'first')!;
  assert.equal(
    toggleVaultTodo(a, item.filePath, item.lineIndex, true, 'wrong').ok,
    false,
  );
  assert.equal(
    toggleVaultTodo(a, item.filePath, item.lineIndex, true, 'first').ok,
    true,
  );
  const adjacent = a + '-extra';
  mkdirSync(adjacent);
  const file = join(adjacent, 'Task.md');
  writeFileSync(file, '- [ ] first');
  assert.equal(toggleVaultTodo(a, file, 0, true).ok, false);
  assert.equal(readFileSync(file, 'utf8'), '- [ ] first');
});
