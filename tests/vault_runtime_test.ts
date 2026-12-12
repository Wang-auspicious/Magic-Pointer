import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {VaultWorkspace} from '../electron/vault_workspace';
import {ToolRegistry} from '../electron/runtime/tools';
import {prepareTaskContext} from '../electron/runtime/context_prepare';
import {EventSession} from '../electron/runtime/session';
import {runRuntime} from '../electron/runtime/index';
import {registerLearnCaptureTool} from '../electron/runtime/learn_capture_tool';

test('study notes command searches both roots and an exact reference survives a write target change', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mp-dual-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const a = join(root, 'First');
  const b = join(root, 'Second');
  for (const dir of [a, b]) {
    mkdirSync(dir);
  }
  writeFileSync(join(a, 'Lesson.md'), '梯度下降 theoretical proof');
  writeFileSync(join(b, 'Lesson.md'), '梯度下降 worked example');
  writeFileSync(join(root, 'vault-config.json'), JSON.stringify({vaultDir: a}));
  const workspace = new VaultWorkspace(root);
  const dest = workspace.bind(b);
  await workspace.refresh();
  const original = workspace.active();
  workspace.activate(dest.id);
  assert.equal(
    workspace.read('vault://First/Lesson.md').content,
    '梯度下降 theoretical proof',
  );
  workspace.activate(original.id);
  for (const prefix of ['/笔记', '/notes']) {
    const result = await runRuntime(
      {question: prefix + ' 梯度下降', conversationId: 'vault-study'},
      {root, userDataDir: root},
    );
    assert.equal(result.usedBackend, 'knowledge_vault');
    assert.match(result.answer, /First/);
    assert.match(result.answer, /Second/);
    assert.match(result.answer, /worked example/);
  }
  const session = await EventSession.open(root, 'vault');
  const registry = new ToolRegistry();
  await prepareTaskContext(
    session,
    {knowledgeVaultDir: a},
    {root, userDataDir: root, registry},
  );
  const search = await registry.execute({
    id: 's',
    name: 'Knowledge.search',
    arguments: {query: '梯度下降', vaultId: dest.id},
  });
  assert.equal(search.is_error, false, search.error_message);
  const hits = search.value as Array<{entryId: string; vaultName: string}>;
  assert.deepEqual(
    hits.map(h => h.vaultName),
    ['Second'],
  );
  const read = await registry.execute({
    id: 'r',
    name: 'Knowledge.read',
    arguments: {entry_id: hits[0].entryId},
  });
  assert.equal(
    (read.value as {content: string}).content,
    '梯度下降 worked example',
  );
  const fromDraft = await registry.execute({
    id: 'draft',
    name: 'Knowledge.read',
    arguments: {entry_id: 'vault://Second/Lesson.md'},
  });
  assert.equal(
    (fromDraft.value as {content: string}).content,
    '梯度下降 worked example',
  );
  registerLearnCaptureTool(registry, {
    userDataDir: root,
    vaultDir: a,
    storeOpts: {persistenceDir: a, athenaeumDir: join(root, 'Courses')},
  });
  const captured = await registry.execute({
    id: 'w',
    name: 'Learn.capture_to_course',
    arguments: {
      quote: '梯度下降',
      section: 'Lesson',
      saveToVault: true,
      addTodo: '重新推导',
      vaultId: dest.id,
    },
  });
  assert.equal(captured.is_error, false, captured.error_message);
  assert.match(readFileSync(join(b, 'LEARNING_TODOS.md'), 'utf8'), /重新推导/);
  assert.equal((captured.value as {vaultId: string}).vaultId, dest.id);
});
