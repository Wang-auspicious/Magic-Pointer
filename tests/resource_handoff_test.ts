import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventSession} from '../electron/runtime/session';
import {createProjectStore} from '../electron/project_store';
import {libraryProjectDescription} from '../electron/library_project_focus';
import {
  synchronizeProjectSettings,
  withProjectSettings,
} from '../electron/runtime/project_settings';

test('an unnamed project focus can use the README introduction without badges or installation commands', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mp-library-readme-'));
  await writeFile(join(root, 'README.md'), '# Dash\n\n[![CI](https://example.test/ci.svg)](https://example.test)\n\nA visualization component library for interactive maps.\n\n## Installation\n\nnpm install other\n');
  assert.equal(libraryProjectDescription({root}), 'A visualization component library for interactive maps.');
  assert.equal(libraryProjectDescription({root, description: 'Current direction'}), 'Current direction');
});

test('Library organization is notified when a project is created or changes focus', async () => {
  const baseDir = await mkdtemp(join(tmpdir(), 'mp-project-focus-'));
  let changes = 0;
  const projects = createProjectStore({baseDir, onChange: () => changes++});
  const added = projects.create({name: 'Interface Lab'});
  assert.ok(added.ok);
  projects.update(added.project.id, {description: '交互设计与组件可视化'});
  projects.list([]);
  assert.equal(changes, 2);
});

test('new project task receives collected handoffs as data, and removing them removes their context', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'mp-resource-handoff-'));
  const session = await EventSession.open(folder, 'handoff-task');
  await session.startTurn();
  try {
    const settings = await synchronizeProjectSettings(session, {
      id: 'paper',
      root: folder,
      name: 'Paper',
      resourceProposals: [{resourceId: 'r2', title: 'Prototype', evidence: '可访问性回归', proposal: '在组件库的弹窗中测试键盘导航。'}],
      resourceInbox: [
        {
          id: 'r1',
          title: 'Study',
          summary: 'Useful baseline',
          path: join(folder, 'handoff.md'),
        },
      ],
    } as Parameters<typeof synchronizeProjectSettings>[1]);
    const messages = withProjectSettings(
      [{role: 'user', content: 'Continue working', origin: 'instruction'}],
      settings,
    );
    assert.ok(
      messages.some(item => item.origin === 'data' && item.content?.includes('r2') && item.content.includes('键盘导航')),
    );
    assert.ok(
      messages.some(
        message =>
          message.origin === 'data' &&
          message.content?.includes('Useful baseline'),
      ),
    );
    const cleared = await synchronizeProjectSettings(session, {
      id: 'paper',
      root: folder,
      name: 'Paper',
    });
    assert.ok(
      !withProjectSettings([], cleared).some(message =>
        message.content?.includes('Useful baseline'),
      ),
    );
  } finally {
    await session.endTurn('completed');
  }
});
