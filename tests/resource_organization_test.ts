import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ResourceCollectionService} from '../electron/resource_collection_service';
import {buildResourceOrganization} from '../electron/resource_topic_organization';
import {resourceCollection} from '../electron/resource_collection_contract';
const {createStashRuntime} = require('../electron/stash_runtime');

test('common title fragments are not topics or project evidence', async () => {
  const rows = [
    '不知道 最好的 是不是 试一下',
    '不知道 最好的 是不是 有意思',
    'ASCII Magic is here',
    'Magic is back',
    '书签：怎么开始',
    '书签：怎么使用',
  ].map((title, i) => ({
    id: String(i),
    relPath: '',
    capturedAt: i,
    media: 'text',
    collection: resourceCollection({title}),
  }));
  const result = await buildResourceOrganization(rows, [
    {id: 'mp', name: 'Magic Pointer', root: ''},
  ]);
  assert.deepEqual(
    result.flatMap(r => r.projectSuggestions),
    [],
  );
  assert.deepEqual(
    result.flatMap(r => r.autoTags),
    [],
  );
});

test('two everyday words shared with a recent task do not classify an unrelated short post', async () => {
  const rows = ['继续刷题积攒分数', '小猪包里有什么，全部更新'].map((title, i) => ({
    id: String(i), relPath: '', capturedAt: i, media: 'text',
    collection: resourceCollection({title, sourceExcerpt: title}),
  }));
  const plans = await buildResourceOrganization(rows, [{
    id: 'studio', root: '', name: '工作台', recentWork: ['继续刷题', '全部更新'],
  }]);
  assert.deepEqual(plans.flatMap(r => r.autoTags), []);
  assert.deepEqual(plans.flatMap(r => r.projectSuggestions), []);
});

test('organizes old and new resources by topic and proposes a use when projects change', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mp-organization-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const stash = createStashRuntime({baseDir: dir, clipboard: {}});
  const projects = [
    {
      id: 'design',
      name: '视觉组件库',
      root: dir,
      description: '用设计系统统一组件状态和设计令牌',
    },
  ];
  const service = new ResourceCollectionService({
    stash: () => stash,
    projects: () => projects,
    attach() {},
    analyze: async () => ({ok: false}),
  });
  const add = (
    title: string,
    sourceExcerpt: string,
    tags: string[] = [],
    projectId = '',
  ) =>
    stash.addText({
      text: title,
      collection: resourceCollection({title, sourceExcerpt, tags, projectId}),
    });
  const design = await add(
    'Design systems: Figma tokens',
    '把颜色、字号统一映射为设计令牌，并为交互组件保留禁用态。',
    ['待读'],
    'explicit',
  );
  const software = await add(
    '软件工厂的交付流水线',
    '先把失败的流水线作为回归样本，再检验自动修复。',
  );
  const drone = await add(
    'PX4 飞控标定手册',
    '对照飞控日志校准气压计，再比较悬停漂移。',
  );
  const empty = await add('随手看看', '');
  stash.updateResource(empty.id, {tags: ['X 书签']});
  const raw = await stash.addText({text: 'Figma 设计系统剪贴板'});
  await service.organizeLibrary();
  assert.deepEqual(stash.get(design.id).collection.tags, ['待读']);
  assert.equal(stash.get(design.id).collection.projectId, 'explicit');
  assert.ok(stash.get(design.id).collection.autoTags.includes('设计系统'));
  const suggestion = service
    .projectProposals('design')
    .find(item => item.resourceId === design.id);
  assert.ok(suggestion);
  assert.match(suggestion.evidence, /设计令牌|Figma/);
  assert.ok(suggestion.proposal.length > 10);
  assert.match(suggestion.proposal, /Figma tokens|设计令牌/);
  assert.equal(stash.get(raw.id).collection, undefined);
  assert.equal(
    service
      .query({topic: '__unclassified__'})
      .items.some(e => e.id === empty.id),
    true,
  );
  assert.ok(
    !service
      .query({topic: '__unclassified__'})
      .items.some(e => e.id === raw.id),
  );
  projects.push(
    {
      id: 'factory',
      name: 'AI 软件工厂',
      root: dir,
      description: '自动修复交付流水线',
    },
    {
      id: 'flight',
      name: 'PX4 飞控研发',
      root: dir,
      description: '标定气压计并检查飞控日志',
    },
  );
  const second = await add('PX4 气压计实验记录', '对飞控采集的高度进行补偿。');
  await service.organizeLibrary();
  assert.ok(
    service
      .projectProposals('factory')
      .some(item => item.resourceId === software.id),
  );
  assert.ok(
    service
      .projectProposals('flight')
      .some(item => item.resourceId === drone.id),
  );
  const common = stash
    .get(second.id)
    .collection.autoTags.find((tag: string) =>
      stash.get(drone.id).collection.autoTags.includes(tag),
    );
  assert.ok(
    common,
    'a topic not in the built-in vocabulary clusters both items',
  );
  assert.equal(service.query({topic: common}).filteredCount, 2);
  assert.ok(
    service
      .query({})
      .organization.topics.some(
        item => item.name === common && item.count === 2,
      ),
  );
  assert.equal((await service.organizeLibrary()).updated, 0);
  projects.splice(0, 1);
  await service.organizeLibrary();
  assert.equal(service.projectProposals('design').length, 0);
  assert.equal(stash.get(design.id).collection.revision, 1);
});
