import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  replyToWechatTurn,
  wechatModelConfig,
} from '../electron/wechat_agent_chat';
import type {ModelRequest} from '../electron/runtime/agent';

test('WeChat runtime reopens the same sender history and isolates other senders and bots', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'mp-wechat-chat-'));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const requests: ModelRequest[] = [];
  const options = {
    folder,
    config: {model: 'test-model'},
    model: async (request: ModelRequest) => {
      requests.push(request);
      return {text: '这是对话答复', tool_calls: []};
    },
    material: async () => ({
      title: '截图',
      text: '页内读数 73',
      coverage: 'OCR',
    }),
  };
  const turn = {
    botId: 'b',
    userId: 'u',
    messageId: '1',
    text: '讲讲截图',
    resourceIds: ['r'],
    signal: new AbortController().signal,
  };
  assert.equal(await replyToWechatTurn(options, turn), '这是对话答复');
  await replyToWechatTurn(
    {...options},
    {...turn, messageId: '2', text: '刚才是多少？', resourceIds: []},
  );
  assert.ok(
    requests[1].messages.some(
      m => m.origin === 'data' && m.content?.includes('页内读数 73'),
    ),
  );
  assert.ok(
    requests[1].messages.some(
      m => m.role === 'assistant' && m.content === '这是对话答复',
    ),
  );
  for (const changes of [{userId: 'v'}, {botId: 'c'}]) {
    await replyToWechatTurn(options, {...turn, ...changes, resourceIds: []});
    assert.ok(
      !requests.at(-1)!.messages.some(m => m.content?.includes('页内读数 73')),
    );
  }
  assert.ok(requests.every(request => request.tools.length === 0));
  const chatOnly = {...turn, userId: 'chat-only', resourceIds: [], text: '这条不要收进 MP，聊聊吧', archived: false};
  await replyToWechatTurn(options, chatOnly);
  assert.ok(requests.at(-1)!.messages.some(message =>
    message.origin === 'data' && message.content?.includes('"archived":false'),
  ));
  assert.equal(requests[0].sessionId, requests[1].sessionId);
  assert.notEqual(requests[0].sessionId, requests[2].sessionId);
  const silent = {
    ...turn,
    userId: 'silent',
    text: '一张收据，先收藏，不用回复',
  };
  const before = requests.length;
  assert.equal(await replyToWechatTurn(options, silent), '');
  assert.equal(requests.length, before);
  await replyToWechatTurn(options, {
    ...silent,
    messageId: '2',
    text: '刚才的收据是多少？',
    resourceIds: [],
    quotedText: '不用回复',
  });
  assert.ok(
    requests
      .at(-1)!
      .messages.some(
        m => m.origin === 'data' && m.content?.includes('页内读数 73'),
      ),
  );
  assert.equal(
    await replyToWechatTurn(options, {
      ...silent,
      messageId: '3',
      text: '只收藏。明天下午再讨论这份材料。',
    }),
    '',
  );
});

test('chooses the configured default among enabled Go DeepSeek profiles', () => {
  const profile = {
    id: 'go',
    model: 'deepseek-v4-pro',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    credentialRef: 'go-key',
  };
  const profiles = [
    {...profile, baseUrl: 'https://other.test/v1'},
    profile,
    {...profile, id: 'legacy-default', model: 'deepseek-v4.1-flash'},
  ];
  const config = wechatModelConfig(profiles, () => 'test', 'legacy-default');
  assert.equal(config.model, 'deepseek-v4.1-flash');
  assert.equal(config.credential, 'test');
});
