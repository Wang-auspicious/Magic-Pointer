import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventSession} from '../electron/runtime/session';
import {replyToWechatTurn} from '../electron/wechat_agent_chat';
import {
  resourceCollection,
  type CollectedResource,
} from '../electron/resource_collection_contract';
import {libraryToolRegistry} from '../electron/library_tools';

test('fuzzy search distinguishes a nearby explanation from unrelated sections', async () => {
  const entries = ['a', 'b'].map(id => ({
    id,
    capturedAt: 1,
    media: 'text',
    relPath: id,
    collection: resourceCollection({title: id, postPath: id}),
  }));
  const search = libraryToolRegistry({
    list: () => entries,
    importedAt: async () => 1,
    post: id => ({
      text: id === 'a' ? '光标' + '.'.repeat(1500) + '网页' : '用光标操作网页',
      coverage: 'full',
    }),
  }).get('library_search')!;
  const result = (await search.execute(
    {query: '光标 网页', fuzzy: true},
    {signal: new AbortController().signal, tool_call_id: 'recall'},
  )) as {total: number; items: {id: string}[]};
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, 'b');
});

test('backfilled articles use distinct import and saved days, exact totals and active IDs', async () => {
  const saved = new Date(2025, 1, 2, 12).getTime();
  const imported = new Date(2026, 9, 12, 8).getTime();
  const rows: CollectedResource[] = ['a', 'b'].map(id => ({
    id,
    capturedAt: id === 'a' ? saved : new Date(2025, 3, 1, 12).getTime(),
    media: 'text',
    relPath: id,
    collection: resourceCollection({
      sourceAccount: '笔记同步助手',
      platform: 'wechat',
      title: id,
      postPath: id,
    }),
  }));
  rows.push({
    id: 'clipboard',
    capturedAt: saved,
    media: 'text',
    relPath: 'file',
    text: '剪贴板',
  });
  rows.push({
    ...rows[0],
    id: 'trash',
    collection: resourceCollection({
      ...rows[0].collection,
      trashedAt: imported,
    }),
  });
  const registry = libraryToolRegistry({
    list: () => rows,
    importedAt: async () => imported,
    post: () => ({text: '正文', coverage: '完整'}),
  });
  const context = {signal: new AbortController().signal, tool_call_id: 'call'};
  const search = registry.get('library_search')!;
  const filters = {
    sourceAccount: 'Obsidian',
    platform: 'wechat',
    day: '2026-10-12',
    limit: 1,
  };
  const result = (await search.execute(filters, context)) as {
    total: number;
    savedDays: {first: string; last: string};
    items: unknown[];
  };
  assert.equal(result.total, 2);
  assert.equal(result.items.length, 1);
  assert.deepEqual(result.savedDays, {first: '2025-02-02', last: '2025-04-01'});
  assert.equal(
    (
      (await search.execute({...filters, dateField: 'saved'}, context)) as {
        total: number;
      }
    ).total,
    0,
  );
  const read = registry.get('library_read')!;
  await assert.rejects(async () => read.execute({id: 'clipboard'}, context));
  await assert.rejects(async () => read.execute({id: 'trash'}, context));
  assert.equal(
    ((await read.execute({id: 'a'}, context)) as {text: string}).text,
    '正文',
  );
  rows.shift();
  await assert.rejects(async () => read.execute({id: 'a'}, context));
});

test('paired sender can search then read inside an existing frozen WeChat session', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'mp-library-chat-'));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const old = await EventSession.open(
    join(folder, 'wechat-chat', '62', 'sender', '75'),
    'conversation',
  );
  await old.freezePrompt('只看到了本次会话传给你的东西。');
  const row = {
    id: 'r',
    capturedAt: Date.now(),
    media: 'text',
    relPath: 'a',
    collection: resourceCollection({
      title: '归档文章',
      postPath: 'post.json',
      sourceAccount: '笔记同步助手',
    }),
  };
  const source = {
    list: () => [row],
    importedAt: async () => Date.now(),
    post: () => ({text: '正文里的数字73', coverage: '完整'}),
  };
  let rounds = 0;
  const result = await replyToWechatTurn(
    {
      folder,
      config: {model: 'test'},
      material: async () => {
        throw new Error('无附件');
      },
      library: identity =>
        identity.botId === 'b' && identity.userId === 'u' ? source : undefined,
      model: async request => {
        assert.doesNotMatch(request.system, /只看到了本次会话/);
        assert.match(request.system, /library_search/);
        assert.equal(request.tools.length, 2);
        if (++rounds === 1)
          return {
            text: '',
            tool_calls: [
              {
                id: 's',
                name: 'library_search',
                arguments: {sourceAccount: '旧助手'},
              },
            ],
          };
        if (rounds === 2) {
          assert.match(JSON.stringify(request.messages.at(-1)), /归档文章/);
          return {
            text: '',
            tool_calls: [{id: 'r', name: 'library_read', arguments: {id: 'r'}}],
          };
        }
        assert.match(JSON.stringify(request.messages.at(-1)), /正文里的数字73/);
        return {text: '文章里写了73', tool_calls: []};
      },
    },
    {
      userId: 'u',
      botId: 'b',
      messageId: 'm',
      text: '旧助手的文章写了什么？',
      resourceIds: [],
      signal: new AbortController().signal,
    },
  );
  assert.equal(result, '文章里写了73');
});
