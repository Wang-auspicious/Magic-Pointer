import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {runRuntime} from '../electron/runtime/index';
import {libraryToolRegistry} from '../electron/library_tools';
import {resourceCollection} from '../electron/resource_collection_contract';

test('Chinese compound clues stay intact and outrank incidental words in a long post', async () => {
  const {findInLibrary} = await import('../electron/library_tools');
  const entries = [
    '生活帖子 精度 卡住',
    '模型训练 调参后精度卡在基线',
    '复刻网页指针',
  ].map((title, n) => ({
    id: String(n),
    capturedAt: n + 1,
    relPath: String(n),
    media: 'text',
    collection: resourceCollection({title, platform: 'x'}),
  }));
  const source = {
    list: () => entries,
    post: () => ({text: '', coverage: ''}),
    importedAt: async () => 1,
  };
  const signal = new AbortController().signal;
  assert.equal(
    (await findInLibrary(source, '之前那个调参后精度卡住的帖子', signal))
      .ids[0],
    '1',
  );
  assert.deepEqual(
    (await findInLibrary(source, '用鼠标指针复刻网页的工具', signal)).ids,
    ['2'],
  );
});

test('composer /找 and /find use local evidence without starting an Agent turn', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'mp-find-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const stash = path.join(root, 'stash');
  await mkdir(stash);
  const {LibraryIndex} = await import('../electron/library_index');
  const index = new LibraryIndex(stash);
  const row = {
    id: 'one',
    media: 'text' as const,
    capturedAt: 1,
    relPath: 'source.txt',
    collection: resourceCollection({
      title: 'Motion Lab',
      url: 'https://example.org/motion',
      sourceExcerpt: 'A UI reference',
      captureStatus: 'saved',
      platform: 'x',
    }),
  };
  const doc = await index.index(row);
  index.save(doc!, '拖动鼠标指针就能复刻整个网页的动效。');
  index.close();
  await writeFile(path.join(stash, 'index.json'), JSON.stringify([row]));
  for (const prefix of ['/找', '/find']) {
    const result = await runRuntime(
      {
        question: prefix + ' 之前那个跟着光标还原网站的工具',
        conversationId: 'find-test',
      },
      {root, userDataDir: root},
    );
    assert.equal(result.usedBackend, 'resource_library');
    assert.match(result.answer, /Motion Lab/);
    assert.match(result.answer, /https:\/\/example.org\/motion/);
    assert.match(result.answer, /鼠标指针/);
  }
});

test('a partial multilingual clue produces a labeled lead without increasing the exact count', async () => {
  const entry = {
    id: 'clip',
    media: 'text' as const,
    relPath: 'clip',
    capturedAt: 100,
    collection: resourceCollection({
      title: '演示 https://example.org/extensions/canvas-rebuild',
      platform: 'douyin',
      postPath: 'post.json',
    }),
  };
  const registry = libraryToolRegistry({
    list: () => [entry],
    importedAt: async () => 100,
    post: () => ({text: '演示', coverage: '已存', media: [{kind: 'video'}]}),
  });
  const result = (await registry.get('library_search')!.execute(
    {query: '鼠标指针 重建 网页', mediaKind: 'video'},
    {
      signal: new AbortController().signal,
      tool_call_id: 'test',
    },
  )) as {
    total: number;
    items: unknown[];
    nearMatches: Array<{id: string; matchedTerms: string[]}>;
  };
  assert.equal(result.total, 0);
  assert.deepEqual(result.items, []);
  assert.equal(result.nearMatches[0].id, 'clip');
  assert.ok(result.nearMatches[0].matchedTerms.includes('重建'));
});

test('searches bilingual terms across selected platforms and returns links and video evidence', async () => {
  const toolset = libraryToolRegistry({
    list: () =>
      ['x', 'wechat'].map(platform => ({
        id: platform,
        media: 'text',
        relPath: 'archive',
        capturedAt: 100,
        collection: resourceCollection({
          title: 'Agent cursors rebuilding a website',
          platform,
          postPath: 'body.json',
          url: 'https://example.org/post',
        }),
      })),
    importedAt: async () => 100,
    post: () => ({
      text: 'A demo.',
      coverage: 'archived',
      links: ['https://example.org/repo'],
      media: [{kind: 'video', localPath: 'private/path'}],
    }),
  });
  const ctx = {signal: new AbortController().signal, tool_call_id: 'test'};
  const result = (await toolset.get('library_search').execute(
    {
      query: '指针|cursor 网站|website',
      platform: 'x|xiaohongshu',
      mediaKind: 'video',
    },
    ctx,
  )) as {total: number};
  assert.equal(result.total, 1);
  const read = (await toolset.get('library_read').execute({id: 'x'}, ctx)) as {
    links: string[];
    mediaKinds: string[];
  };
  assert.deepEqual(read.links, ['https://example.org/repo']);
  assert.deepEqual(read.mediaKinds, ['video']);
});

test('desktop Agent finds archived body and manual tags from a natural Library question in its first tool set', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'mp-library-runtime-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const stash = path.join(root, 'custom-collection');
  const plugin = path.join(root, 'data/plugins/provider');
  await mkdir(plugin, {recursive: true});
  await mkdir(path.join(stash, 'posts'), {recursive: true});
  const {defaultSettings} = require('../electron/settings_store');
  const settings = defaultSettings();
  settings.stash.dir = stash;
  await writeFile(
    path.join(root, 'fabric-settings.json'),
    JSON.stringify(settings),
  );
  await writeFile(
    path.join(stash, 'index.json'),
    JSON.stringify([
      {
        id: 'article',
        capturedAt: Date.now(),
        collection: {
          title: '图形指南',
          tags: ['交互设计'],
          postPath: 'posts/article.json',
          url: 'https://example.org/article',
        },
      },
      {
        id: 'partial',
        capturedAt: Date.now(),
        collection: {title: '交互设计', tags: []},
      },
      {id: 'clipboard', text: '可视化 交互设计'},
      {
        id: 'trash',
        collection: {title: '可视化交互设计', trashedAt: Date.now()},
      },
    ]),
  );
  await writeFile(
    path.join(stash, 'posts/article.json'),
    JSON.stringify({text: '正文里的可视化案例编号 Q51', coverage: '正文'}),
  );
  await writeFile(
    path.join(root, 'data/harness.patch.json'),
    JSON.stringify({
      schemaVersion: 1,
      patch: {'llm-provider': {disabled: true}},
    }),
  );
  await writeFile(
    path.join(plugin, 'plugin.json'),
    JSON.stringify({main: 'plugin.cjs'}),
  );
  await writeFile(
    path.join(plugin, 'plugin.cjs'),
    `module.exports={name:'provider',apply:async ctx=>{let turn=0;await ctx.provideUp('llm',async req=>{
    const tools=req.tools.map(t=>t.name);
    if(!tools.includes('library_search')||!tools.includes('library_read'))throw Error('Library tools unavailable');
    if(++turn===1)return {text:'',tool_calls:[{id:'s',name:'library_search',arguments:{query:'去图书馆找一下可视化 交互设计的资料'}}]};
    const r=JSON.parse(req.messages.at(-1).content);
    if(turn===2){if(r.total!==1||r.items[0].id!=='article'||!r.items[0].url)throw Error('Incorrect source results '+JSON.stringify(r));return {text:'',tool_calls:[{id:'r',name:'library_read',arguments:{id:'article'}}]};}
    if(!r.text.includes('Q51'))throw Error('No archived text');return {text:'查到 Q51',tool_calls:[]};
  })}}`,
  );
  const result = await runRuntime(
    {
      question: '去图书馆找一下可视化和交互设计的资料',
      conversationId: 'library-test',
      permissionPreset: 'read-only',
    },
    {root, userDataDir: root},
  );
  assert.equal(
    result.answer,
    '查到 Q51',
    String(result.error || result.answer),
  );
});
