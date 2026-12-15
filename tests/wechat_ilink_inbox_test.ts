import assert from 'node:assert/strict';
import {createCipheriv, randomBytes} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ResourceCollectionService} from '../electron/resource_collection_service';
import {
  parseMpWeixinArticle,
  postPlatform,
  socialPostIdentity,
} from '../electron/resource_post';
import {
  ILINK_DEFAULT_BASE_URL,
  MessageItemType,
  MessageType,
  WeixinIlinkClient,
  decryptIlinkAesEcb,
  parseIlinkAesKey,
  parseIlinkJson,
  type GetUpdatesResp,
} from '../electron/wechat_ilink_client';
import {WechatIlinkService} from '../electron/resource_wechat_ilink';
import {encodeQrMatrix, renderQrSvgDataUrl} from '../electron/wechat_qr_svg';

const {createStashRuntime} = require('../electron/stash_runtime');

function makeClipboard() {
  return {
    availableFormats: () => [],
    readText: () => '',
    readImage: () => ({isEmpty: () => true}),
    write: () => {},
  };
}

function makeMemoryCredentials() {
  const map = new Map<string, string>();
  return {
    get(ref: string): string | null {
      return map.get(ref) ?? null;
    },
    set(ref: string, value: string) {
      map.set(ref, value);
      return {ref, present: true, backend: 'memory', available: true};
    },
    delete(ref: string) {
      return {ref, deleted: map.delete(ref)};
    },
  };
}

function encryptAes128Ecb(plaintext: Buffer, key: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
}

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

for (const outage of ['send', 'provider']) {
test('restart preserves ordered offline page after ' + outage + ' outage', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-ilink-restart-'));
  const path = join(folder, 'wechat-ilink-state.json');
  writeFileSync(path, JSON.stringify({
    connected: true, ilinkBotId: 'bot', ilinkUserId: 'owner', status: 'connected',
    getUpdatesBuf: 'old',
  }));
  const credentials = makeMemoryCredentials();
  const stash = createStashRuntime({baseDir: join(folder, 'stash'), clipboard: makeClipboard()});
  const resources = new ResourceCollectionService({
    stash: () => stash, projects: () => [], attach() {}, analyze: async () => ({ok: false}),
  });
  credentials.set('resources.wechat.ilink:wechat-1', 'test-token');
  const messages = ['m1', 'm2'].map(message_id => ({
    message_id, message_type: MessageType.USER, from_user_id: 'owner',
    context_token: message_id + '-ctx',
    item_list: [{type: MessageItemType.TEXT, text_item: {text: '刚才说了什么？'}}],
  }));
  const runs: string[] = [];
  const sent: Array<{client_id: string; context_token: string}> = [];
  let first = true;
  let service: WechatIlinkService;
  const makeService = () => new WechatIlinkService({
    monitorRetryDelayMs: 1,
    folder, credentials, stash: () => ({baseDir: folder}),
    resources: () => resources,
    replyToTurn: async turn => {
      runs.push(turn.messageId);
      if (outage === 'provider' && first && turn.messageId === 'm1') {
        throw new Error('provider unavailable');
      }
      return turn.messageId + ' reply';
    },
    fetchImpl: async (url, init) => {
      if (String(url).endsWith('/getupdates')) {
        const cursor = JSON.parse(String(init?.body)).get_updates_buf;
        if (cursor === 'old') {
          return Response.json({ret: 0, msgs: messages, get_updates_buf: 'next'});
        }
        assert.equal(cursor, 'next');
        while (sent.length < 2 && !init?.signal?.aborted) {
          await new Promise(resolve => setTimeout(resolve, 5));
        }
        return Response.json({errcode: -14});
      }
      if (String(url).endsWith('/sendmessage')) {
        sent.push(JSON.parse(String(init?.body)).msg);
        if (first && outage === 'send') {
          first = false;
          service.stop();
          throw new Error('Connection closed after request');
        }
      }
      return Response.json({ret: 0});
    },
  });
  try {
    service = makeService();
    service.startIfConnected();
    for (let i = 0; i < 100 && (outage === 'send' ? !sent.length : runs.length < 3); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const state = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(state.getUpdatesBuf, 'next');
    assert.equal(state.pending.length, 2);
    if (outage === 'provider') {
      assert.match(service.snapshot().error, /provider unavailable/);
      assert.deepEqual(sent, []);
      first = false;
    }
    service.stop();
    service = makeService();
    service.startIfConnected();
    for (let i = 0; i < 100 && service.snapshot().status !== 'auth_required'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    service.stop();
    assert.deepEqual(runs, outage === 'send' ? ['m1', 'm2'] : ['m1', 'm1', 'm1', 'm1', 'm2']);
    assert.deepEqual(sent.map(msg => msg.client_id), ['mp-weixin-m1', 'mp-weixin-m2']);
    assert.deepEqual(sent.map(msg => msg.context_token), ['m1-ctx', 'm2-ctx']);
    const finished = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual(finished.pending, []);
    if (outage === 'send') {
      assert.equal(finished.failed[0].msg.message_id, 'm1');
      assert.equal(finished.failed[0].reply, 'm1 reply');
    } else {
      assert.deepEqual(finished.failed, []);
    }
    assert.equal(finished.ingestedCount, 2);
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
});
}

test('rebinding clears the previous owner queue and missing context never attempts delivery', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-ilink-rebind-'));
  const path = join(folder, 'wechat-ilink-state.json');
  const oldMsg = {message_id: 'old-message', from_user_id: 'old-owner', context_token: 'old-token'};
  writeFileSync(path, JSON.stringify({
    connected: true, ilinkBotId: 'old-bot', ilinkUserId: 'old-owner',
    pending: [{msg: oldMsg, resourceIds: [], nextItem: 0, receipts: [], reply: 'old reply', attempts: 0}],
    getUpdatesBuf: 'old-cursor', contextTokens: {'old-owner': 'old-token'},
  }));
  const cursors: string[] = [];
  const sent: string[] = [];
  const store = createStashRuntime({baseDir: join(folder, 'stash'), clipboard: makeClipboard()});
  const resources = new ResourceCollectionService({
    stash: () => store, projects: () => [], attach() {}, analyze: async () => ({ok: false}),
  });
  const service = new WechatIlinkService({
    folder, credentials: makeMemoryCredentials(), stash: () => store, resources: () => resources,
    replyToTurn: async () => 'new reply',
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.includes('/get_bot_qrcode?')) {
        return Response.json({qrcode: 'qr', qrcode_img_content: 'https://example.com/qr'});
      }
      if (url.includes('/get_qrcode_status?')) {
        return Response.json({status: 'confirmed', ilink_bot_id: 'new-bot', ilink_user_id: 'new-owner', bot_token: 'token'});
      }
      if (url.endsWith('/getupdates')) {
        cursors.push(JSON.parse(String(init?.body)).get_updates_buf);
        if (cursors.length > 1) {
          while (!JSON.parse(readFileSync(path, 'utf8')).failed.length && !init?.signal?.aborted) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
        }
        return cursors.length === 1 ? Response.json({
          get_updates_buf: 'new-cursor',
          msgs: [{message_id: 'new', from_user_id: 'new-owner', message_type: MessageType.USER,
            item_list: [{type: MessageItemType.TEXT, text_item: {text: '你好'}}]}],
        }) : Response.json({errcode: -14});
      }
      if (url.endsWith('/sendmessage')) {
        sent.push(String(init?.body));
      }
      return Response.json({ret: 0});
    },
  });
  try {
    await service.startLogin();
    for (let i = 0; i < 100 && service.snapshot().status !== 'auth_required'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(cursors, ['', 'new-cursor']);
    assert.deepEqual(sent, []);
    const persisted = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(persisted.failed.length, 1);
    assert.equal(persisted.failed[0].msg.message_id, 'new');
    assert.equal(persisted.failed[0].attempts, 1);
    assert.equal(persisted.failed[0].sending, undefined);
    assert.match(persisted.failed[0].error, /回复凭证/);
  } finally {
    service.stop();
    rmSync(folder, {recursive: true, force: true});
  }
});

test('WeChat routes voice questions and follow-ups to chat and archives only requested voice notes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-ilink-chat-only-'));
  const path = join(folder, 'wechat-ilink-state.json');
  const cases = [
    {voice: '我给你发这条消息，这条消息不收进那个我们的MP里啊，你就给我介绍一下你自己吧。'},
    {text: '然后你能做什么？', quote: '这条不要保存 https://example.com/quoted', archived: true},
    {text: '只聊不收藏，看看附件', image: true},
    {text: '这条不要保存，你还在吗'},
    {text: '这条不用收藏'},
    {voice: '帮我查一下昨天或者前天这两天之间，那个公众号就从奥C店里我们拿了多少的这个文章放进去了。你已经收到library简单介绍一下这几篇文章'},
    {voice: '不是啊，就是magic point这个软件里面有一个资源resource，然后里面有一个library，里面不是存放我们的，就是外部媒体收件的一些知识嘛，在那里面看一下查一下呀'},
    {voice: '不收进去，这条不收藏，只是我随便发的语音'},
    {voice: '帮我收起来吧，这是一个语音笔记。', archived: true},
    {voice: '对了，记一下，我们周三讨论这个想法。', archived: true},
    {voice: '只收藏，不用回复', archived: true},
    {voice: '这段语音可以帮我记一下吗？', archived: true},
    {voice: '不是说让你记一下，我是想看看库里有没有。'},
    {voice: '我说的「帮我收起来」是什么意思？'},
    {voice: '她刚才说，帮我收起来。你听懂了吗？'},
    {voice: '保存的文件在哪儿？'},
    {voice: '帮我查一下 https://example.com/spoken 和资源库里的文章有什么关系。'},
    {text: '可以介绍一下「https://example.com/mentioned」这个链接吗？', archived: true},
    {text: '这张图片不收进去', image: true},
    {voice: '帮我把这条语音收起来，不用，还是别保存了。'},
  ];
  const store = createStashRuntime({baseDir: join(folder, 'stash'), clipboard: makeClipboard()});
  const resources = new ResourceCollectionService({
    stash: () => store, projects: () => [], attach() {}, analyze: async () => ({ok: false}),
  });
  const credentials = makeMemoryCredentials();
  credentials.set('resources.wechat.ilink:wechat-1', 'token');
  writeFileSync(path, JSON.stringify({connected: true, ilinkBotId: 'bot', ilinkUserId: 'owner'}));
  const runs: Array<{text: string; quotedText?: string; resourceIds: string[]; archived: boolean}> = [];
  const requests: string[] = [];
  const media = {aes_key: Buffer.alloc(16).toString('base64'), full_url: 'https://example.com/private'};
  const service = new WechatIlinkService({
    folder, credentials, stash: () => store, resources: () => resources,
    monitorRetryDelayMs: 2,
    replyToTurn: async turn => {
      runs.push(turn);
      return '回复 ' + turn.messageId;
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      requests.push(url);
      if (url.endsWith('/getupdates')) {
        if (JSON.parse(String(init?.body)).get_updates_buf) {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('stop')), {once: true});
          });
        }
        return Response.json({get_updates_buf: 'next', msgs: cases.map((entry, index) => ({
          from_user_id: 'owner', message_id: String(index), context_token: 'ctx', message_type: MessageType.USER,
          item_list: entry.voice
            ? [{type: MessageItemType.VOICE, voice_item: {text: entry.voice, ...(entry.archived ? {} : {media})}}]
            : [{type: MessageItemType.TEXT, text_item: {text: entry.text},
                ...(entry.quote ? {ref_msg: {title: entry.quote}} : {})},
              ...(entry.image ? [{type: MessageItemType.IMAGE, image_item: {media}}] : [])],
        }))});
      }
      return Response.json({ret: 0});
    },
  });
  try {
    service.startIfConnected();
    for (let i = 0; i < 150 && runs.length < cases.length; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(requests.filter(url => url.startsWith('https://example.com/')), []);
    assert.deepEqual(runs.map(turn => turn.text), cases.map(entry => entry.voice ?? entry.text));
    assert.deepEqual(runs.map(turn => turn.quotedText), cases.map(entry => entry.quote));
    assert.deepEqual(runs.map(turn => turn.archived), cases.map(entry => Boolean(entry.archived)));
    assert.deepEqual(runs.map(turn => turn.resourceIds.length), cases.map(entry => entry.voice && entry.archived ? 1 : 0));
    const saved = resources.query({platform: 'wechat'});
    assert.equal(saved.filteredCount, 6);
    assert.ok(saved.items.some(item => item.text?.includes(cases[1].text ?? '')));
  } finally {
    service.stop();
    rmSync(folder, {recursive: true, force: true});
  }
});

test('offline QR encoder produces valid matrix and data URL without external network', () => {
  const url =
    'https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=a996b34022118411c8ea401154ee4aee&bot_type=3';
  const matrix = encodeQrMatrix(url);
  assert.ok(matrix.length >= 29, `expected version >= 3 matrix, got ${matrix.length}`);
  assert.equal(matrix.length, matrix[0].length);
  // Top-left 7x7 finder pattern must have dark border and dark 3x3 center.
  assert.equal(matrix[0][0], true);
  assert.equal(matrix[0][6], true);
  assert.equal(matrix[6][0], true);
  assert.equal(matrix[1][1], false);
  assert.equal(matrix[3][3], true);

  // A scanner reads the 15 format bits in this order to identify the mask.
  const n = matrix.length;
  const first = [
    ...matrix.slice(0, 6).map(row => row[8]),
    matrix[7][8], matrix[8][8], matrix[8][7],
    ...matrix[8].slice(0, 6).reverse(),
  ];
  const second = [
    ...matrix[8].slice(-8).reverse(),
    ...matrix.slice(n - 7).map(row => row[8]),
  ];
  const word = first.reduce((bits, dark, i) => bits | (Number(dark) << i), 0);
  assert.ok([0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0].includes(word));
  assert.deepEqual(second, first);

  const svgUrl = renderQrSvgDataUrl(url);
  assert.ok(svgUrl.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(!svgUrl.includes('http://') && !svgUrl.includes('https://'));
});

test('iLink JSON lossless uint64 parsing and AES-128-ECB key decoding/decryption', () => {
  const raw =
    '{"ret":0,"msgs":[{"message_id":9007199254740995123,"item_list":[{"msg_id":12345678901234567890,"type":1,"text_item":{"text":"message_id: 42"}}]}]}';
  const parsed = parseIlinkJson<{
    ret: number;
    msgs: Array<{
      message_id: string;
      item_list: Array<{msg_id: string; text_item: {text: string}}>;
    }>;
  }>(raw);
  assert.equal(parsed.msgs[0].message_id, '9007199254740995123');
  assert.equal(parsed.msgs[0].item_list[0].msg_id, '12345678901234567890');
  assert.equal(parsed.msgs[0].item_list[0].text_item.text, 'message_id: 42');

  const key = randomBytes(16);
  const cipher = encryptAes128Ecb(TINY_PNG, key);
  // Format 1: base64(raw 16 bytes)
  const keyB64Raw = key.toString('base64');
  assert.deepEqual(parseIlinkAesKey(keyB64Raw), key);
  assert.deepEqual(decryptIlinkAesEcb(cipher, parseIlinkAesKey(keyB64Raw)), TINY_PNG);
  // Format 2: base64(32-char hex string)
  const keyB64Hex = Buffer.from(key.toString('hex'), 'ascii').toString('base64');
  assert.deepEqual(parseIlinkAesKey(keyB64Hex), key);
  // Format 3: image_item.aeskey (raw 32-char hex)
  assert.deepEqual(parseIlinkAesKey('', key.toString('hex')), key);
});

test('iLink QR login flow handles wait -> scaned -> scaned_but_redirect -> confirmed and expired', async () => {
  const requests: Array<{url: string; method: string; headers: Record<string, string>}> = [];
  const statuses = [
    {status: 'wait'},
    {status: 'scaned'},
    {status: 'scaned_but_redirect', redirect_host: 'hk-ilink.weixin.qq.com'},
    {
      status: 'confirmed',
      bot_token: 'secret-bot-token-xyz',
      ilink_bot_id: 'bot_123@im.bot',
      ilink_user_id: 'user_abc@im.wechat',
      baseurl: 'https://hk-ilink.weixin.qq.com',
    },
  ];
  let statusIdx = 0;

  const client = new WeixinIlinkClient({
    fetchImpl: async (input, init) => {
      const url = String(input);
      const headers = Object.fromEntries(
        new Headers(init?.headers).entries(),
      );
      requests.push({url, method: init?.method || 'GET', headers});
      if (url.includes('/ilink/bot/get_bot_qrcode')) {
        return new Response(
          JSON.stringify({
            qrcode: 'qr_token_1',
            qrcode_img_content: 'https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=qr_token_1&bot_type=3',
            ret: 0,
          }),
          {status: 200, headers: {'Content-Type': 'application/octet-stream'}},
        );
      }
      if (url.includes('/ilink/bot/get_qrcode_status')) {
        const next = statuses[Math.min(statusIdx++, statuses.length - 1)];
        return new Response(JSON.stringify(next), {status: 200});
      }
      throw new Error(`Unexpected URL ${url}`);
    },
  });

  const qr = await client.getBotQrCode('3');
  assert.equal(qr.qrcode, 'qr_token_1');
  assert.equal(requests[0].headers['ilink-app-id'], 'bot');

  const s1 = await client.getQrCodeStatus(qr.qrcode);
  assert.equal(s1.status, 'wait');
  const s2 = await client.getQrCodeStatus(qr.qrcode);
  assert.equal(s2.status, 'scaned');
  const s3 = await client.getQrCodeStatus(qr.qrcode);
  assert.equal(s3.status, 'scaned_but_redirect');
  assert.equal(s3.redirect_host, 'hk-ilink.weixin.qq.com');
  const s4 = await client.getQrCodeStatus(qr.qrcode, {
    baseUrl: `https://${s3.redirect_host}`,
  });
  assert.equal(s4.status, 'confirmed');
  assert.equal(s4.bot_token, 'secret-bot-token-xyz');
  assert.ok(requests.at(-1)!.url.startsWith('https://hk-ilink.weixin.qq.com/'));
});

test('parseMpWeixinArticle extracts title, author, publish time, text, images and detects verification', () => {
  const url = 'https://mp.weixin.qq.com/s/testArticle123';
  assert.equal(postPlatform(url), 'wechat');
  assert.equal(socialPostIdentity(url), 'wechat:testArticle123');
  assert.equal(
    socialPostIdentity('https://mp.weixin.qq.com/s?__biz=MzA1&mid=2650&idx=1&sn=abcd&scene=21'),
    'wechat:MzA1_2650_1',
  );

  const html = `<!doctype html><html><head>
    <meta property="og:title" content="Agent Harness 架构深水区 &amp; 实践" />
    <meta property="og:article:author" content="架构笔记" />
  </head><body>
    <h1 id="activity-name">Agent Harness 架构深水区 &amp; 实践</h1>
    <a id="js_name">架构笔记</a>
    <script>var ct = "1732800000"; var nickname = "架构笔记";</script>
    <div id="js_content">
      <p>第一段核心观点：交互预编译决定首轮信噪比。</p>
      <section><p>第二段细节：保持确定性状态在模型之外。</p></section>
      <p><img data-src="https://mmbiz.qpic.cn/mmbiz_png/abc123/640?wx_fmt=png" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" /></p>
      <style>.hidden{display:none}</style>
      <script>console.log("noise")</script>
    </div>
  </body></html>`;

  const post = parseMpWeixinArticle(url, html);
  assert.equal(post.platform, 'wechat');
  assert.equal(post.title, 'Agent Harness 架构深水区 & 实践');
  assert.equal(post.author.name, '架构笔记');
  assert.equal(post.publishedAt, 1732800000 * 1000);
  assert.match(post.text, /第一段核心观点：交互预编译决定首轮信噪比/);
  assert.match(post.text, /第二段细节：保持确定性状态在模型之外/);
  assert.ok(!post.text.includes('console.log'));
  assert.equal(post.media.length, 1);
  assert.equal(
    post.media[0].url,
    'https://mmbiz.qpic.cn/mmbiz_png/abc123/640?wx_fmt=png',
  );

  const captchaHtml =
    '<html><title>验证</title><body><div class="wappoc_appmsgcaptcha">环境异常，请完成安全验证后继续访问</div></body></html>';
  assert.throws(() => parseMpWeixinArticle(url, captchaHtml), /verification_required/);
});

test('WechatIlinkService handles QR login, persistent cursor/dedup, text, encrypted image/file, voice, mp article + Referer download, and ack reply', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'mp-ilink-data-'));
  const stashDir = mkdtempSync(join(tmpdir(), 'mp-ilink-stash-'));
  try {
    const stash = createStashRuntime({baseDir: stashDir, clipboard: makeClipboard()});
    const credentials = makeMemoryCredentials();

    const imageKey = randomBytes(16);
    const encryptedPng = encryptAes128Ecb(TINY_PNG, imageKey);
    const fileKey = randomBytes(16);
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    const encryptedPdf = encryptAes128Ecb(pdfBytes, fileKey);
    const voiceKey = randomBytes(16);
    const wavBytes = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ');
    const encryptedVoice = encryptAes128Ecb(wavBytes, voiceKey);
    const mpImageReferers: string[] = [];
    const sentReplies: Array<{to: string; text: string; contextToken?: string}> = [];
    const getUpdatesCursors: string[] = [];

    let pollBatch = 0;
    const inboundBatches: Array<GetUpdatesResp & {msgs: NonNullable<GetUpdatesResp['msgs']>}> = [
      // Batch 1: text thought + encrypted image + bot echo (must be ignored)
      {
        ret: 0,
        get_updates_buf: 'cursor_v1',
        msgs: [
          {
            message_id: '1001',
            from_user_id: 'user_1@im.wechat',
            message_type: MessageType.USER,
            create_time_ms: 1732800001000,
            context_token: 'ctx_text_1',
            item_list: [
              {type: MessageItemType.TEXT, text_item: {text: '闪念：明天重构 FrameLease 缓存'}},
            ],
          },
          {
            message_id: '1002',
            from_user_id: 'user_1@im.wechat',
            message_type: MessageType.USER,
            create_time_ms: 1732800002000,
            context_token: 'ctx_img_2',
            item_list: [
              {
                type: MessageItemType.IMAGE,
                image_item: {
                  aeskey: imageKey.toString('hex'),
                  media: {
                    encrypt_query_param: 'enc_img_1',
                    aes_key: imageKey.toString('base64'),
                  },
                },
              },
            ],
          },
          {
            message_id: '1003_bot',
            from_user_id: 'bot@im.bot',
            message_type: MessageType.BOT,
            item_list: [{type: MessageItemType.TEXT, text_item: {text: 'bot echo'}}],
          },
        ],
      },
      // Batch 2: duplicate 1001 + encrypted file + voice transcription + mp.weixin.qq.com article
      {
        ret: 0,
        get_updates_buf: 'cursor_v2',
        msgs: [
          {
            message_id: '1001',
            from_user_id: 'user_1@im.wechat',
            message_type: MessageType.USER,
            create_time_ms: 1732800001000,
            context_token: 'ctx_text_1',
            item_list: [
              {type: MessageItemType.TEXT, text_item: {text: '闪念：明天重构 FrameLease 缓存'}},
            ],
          },
          {
            message_id: '1004',
            from_user_id: 'user_1@im.wechat',
            message_type: MessageType.USER,
            create_time_ms: 1732800004000,
            context_token: 'ctx_file_4',
            item_list: [
              {
                type: MessageItemType.FILE,
                file_item: {
                  file_name: 'design-spec.pdf',
                  media: {
                    encrypt_query_param: 'enc_file_1',
                    aes_key: Buffer.from(fileKey.toString('hex'), 'ascii').toString('base64'),
                  },
                },
              },
            ],
          },
          {
            message_id: '1005',
            from_user_id: 'user_1@im.wechat',
            message_type: MessageType.USER,
            create_time_ms: 1732800005000,
            context_token: 'ctx_voice_5',
            item_list: [
              {
                type: MessageItemType.VOICE,
                voice_item: {
                  text: '记一下这条语音笔记：把 iLink 凭证放进 credentialStore',
                  media: {
                    encrypt_query_param: 'enc_voice_1',
                    aes_key: Buffer.from(voiceKey.toString('hex'), 'ascii').toString('base64'),
                  },
                },
              },
            ],
          },
          {
            message_id: '1006',
            from_user_id: 'user_1@im.wechat',
            message_type: MessageType.USER,
            create_time_ms: 1732800006000,
            context_token: 'ctx_mp_6',
            item_list: [
              {
                type: MessageItemType.TEXT,
                text_item: {text: '推荐精读 https://mp.weixin.qq.com/s/realArticle99'},
              },
            ],
          },
        ],
      },
    ];

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/ilink/bot/get_bot_qrcode')) {
        return new Response(
          JSON.stringify({
            qrcode: 'qr_live_1',
            qrcode_img_content: 'https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=qr_live_1&bot_type=3',
          }),
          {status: 200},
        );
      }
      if (url.includes('/ilink/bot/get_qrcode_status')) {
        return new Response(
          JSON.stringify({
            status: 'confirmed',
            bot_token: 'ilink-secret-token-001',
            ilink_bot_id: 'bot_999@im.bot',
            ilink_user_id: 'user_1@im.wechat',
            baseurl: ILINK_DEFAULT_BASE_URL,
          }),
          {status: 200},
        );
      }
      if (url.includes('/ilink/bot/getupdates')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as {get_updates_buf?: string};
        getUpdatesCursors.push(parsed.get_updates_buf || '');
        if (pollBatch < inboundBatches.length) {
          return new Response(JSON.stringify(inboundBatches[pollBatch++]), {status: 200});
        }
        // Hold until aborted
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})),
            {once: true},
          );
        });
      }
      if (url.includes('/ilink/bot/sendmessage')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          msg?: {
            to_user_id?: string;
            context_token?: string;
            item_list?: Array<{text_item?: {text?: string}}>;
          };
        };
        sentReplies.push({
          to: body.msg?.to_user_id || '',
          contextToken: body.msg?.context_token,
          text: body.msg?.item_list?.[0]?.text_item?.text || '',
        });
        return new Response(JSON.stringify({ret: 0, message_id: 'ack_1'}), {status: 200});
      }
      if (url.includes('/ilink/bot/getconfig')) {
        return new Response(JSON.stringify({ret: 0, typing_ticket: 'ticket_1'}), {status: 200});
      }
      if (url.includes('/ilink/bot/sendtyping') || url.includes('/ilink/bot/msg/notify')) {
        return new Response(JSON.stringify({ret: 0}), {status: 200});
      }
      if (url.includes('enc_img_1')) {
        return new Response(new Uint8Array(encryptedPng), {status: 200});
      }
      if (url.includes('enc_file_1')) {
        return new Response(new Uint8Array(encryptedPdf), {status: 200});
      }
      if (url.includes('enc_voice_1')) {
        return new Response(new Uint8Array(encryptedVoice), {status: 200});
      }
      if (url === 'https://mp.weixin.qq.com/s/realArticle99') {
        return new Response(
          `<html><body>
            <h1 id="activity-name">微信深度好文标题</h1>
            <a id="js_name">深度公众号</a>
            <script>var ct="1732800000";</script>
            <div id="js_content">
              <p>这是公众号正文内容，测试完整抓包。</p>
              <img data-src="https://mmbiz.qpic.cn/mmbiz_png/wxpic1/640?wx_fmt=png" />
            </div>
          </body></html>`,
          {status: 200, headers: {'Content-Type': 'text/html; charset=utf-8'}},
        );
      }
      if (url.startsWith('https://mmbiz.qpic.cn/')) {
        const headers = new Headers(init?.headers);
        mpImageReferers.push(headers.get('referer') || init?.referrer || '');
        return new Response(new Uint8Array(TINY_PNG), {
          status: 200,
          headers: {'Content-Type': 'image/png'},
        });
      }
      throw new Error(`Unhandled fetch ${url}`);
    };

    const collectionService = new ResourceCollectionService({
      stash: () => stash,
      projects: () => [],
      attach() {},
      analyze: async () => ({ok: false}),
      capturePost: async (url) => {
        const res = await fetchMock(url, {
          headers: {Referer: 'https://mp.weixin.qq.com/'},
        });
        return parseMpWeixinArticle(url, await res.text());
      },
      fetchMedia: (url, init) => fetchMock(url, init),
    });

    const [imageMessage] = inboundBatches[0].msgs.splice(1, 1);
    inboundBatches[1].msgs.unshift(imageMessage);
    imageMessage.item_list!.push({...imageMessage.item_list![0]});
    inboundBatches[0].msgs.push({
      ...inboundBatches[0].msgs[0], from_user_id: 'other-user', message_id: 'foreign',
    });
    const turns: Array<{text: string; resourceIds: string[]}> = [];
    let releaseModel!: () => void;
    const modelGate = new Promise<void>(resolve => {releaseModel = resolve;});
    const wechat = new WechatIlinkService({
      replyToTurn: async turn => {
        turns.push(turn);
        if (turn.messageId === '1001') {
          await modelGate;
        }
        return '模型回复 ' + turn.messageId;
      },
      folder: dataDir,
      credentials,
      stash: () => stash,
      resources: () => collectionService,
      fetchImpl: fetchMock,
      qrPollIntervalMs: 5,
      monitorRetryDelayMs: 5,
    });

    const started = await wechat.startLogin();
    assert.equal(started.status, 'qr_ready');
    assert.ok(started.qrCodeDataUrl?.startsWith('data:image/svg+xml'));

    const collectDeadline = Date.now() + 1500;
    while (Date.now() < collectDeadline && wechat.snapshot().ingestedCount < 6) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const collectedWhileModelBusy = wechat.snapshot().ingestedCount;
    const blockedModelCalls = turns.length;
    const sendsWhileBusy = sentReplies.length;
    if (collectedWhileModelBusy !== 6 || blockedModelCalls !== 1 || sendsWhileBusy !== 0) {
      wechat.stop();
    }
    releaseModel();
    assert.equal(collectedWhileModelBusy, 6, 'two pages archived while first model turn is still blocked');
    assert.equal(blockedModelCalls, 1);
    assert.equal(sendsWhileBusy, 0);

    // Wait for QR confirmation and both getupdates batches to ingest
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && sentReplies.length < 5) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    wechat.stop();

    const snap = wechat.snapshot();
    assert.equal(snap.connected, true);
    assert.equal(snap.status, 'connected');
    assert.equal(snap.ilinkBotId, 'bot_999@im.bot');
    assert.equal(snap.ingestedCount, 6);

    // Token MUST live in CredentialStore, NEVER in plaintext state JSON
    assert.equal(
      credentials.get('resources.wechat.ilink:wechat-1'),
      'ilink-secret-token-001',
    );
    const stateRaw = readFileSync(join(dataDir, 'wechat-ilink-state.json'), 'utf8');
    assert.ok(!stateRaw.includes('ilink-secret-token-001'));
    assert.ok(stateRaw.includes('cursor_v2'));

    // Cursors advanced properly
    assert.equal(getUpdatesCursors[0], '');
    assert.equal(getUpdatesCursors[1], 'cursor_v1');
    assert.equal(getUpdatesCursors[2], 'cursor_v2');

    // All 5 non-duplicate items saved cleanly into stash under platform 'wechat'
    const queried = collectionService.query({platform: 'wechat'});
    assert.equal(queried.filteredCount, 6);
    assert.equal(queried.platformCounts.wechat, 6);

    // Verify image decrypted to PNG bytes
    const imgItem = queried.items.find(i =>
      collectionService.post(i.id).media.some(m => m.kind === 'image' && m.localPath),
    );
    assert.ok(imgItem, 'expected decrypted image post');
    const imgPost = collectionService.post(imgItem!.id);
    if (imgPost.title !== '微信深度好文标题') {
      assert.deepEqual(
        readFileSync(join(stashDir, imgPost.media[0].localPath!)),
        TINY_PNG,
      );
    }

    // Verify PDF decrypted with real filename
    const pdfItem = queried.items.find(i => i.relPath.endsWith('.pdf'));
    assert.ok(pdfItem, 'expected decrypted PDF file in stash');
    assert.deepEqual(readFileSync(join(stashDir, pdfItem!.relPath)), pdfBytes);

    // Verify voice transcription saved
    const voiceItem = queried.items.find(i =>
      (i.text || '').includes('把 iLink 凭证放进 credentialStore'),
    );
    assert.ok(voiceItem, 'expected voice transcription saved');

    // Verify mp.weixin.qq.com article & Referer image download
    const mpItem = queried.items.find(i => i.collection?.title === '微信深度好文标题');
    assert.ok(mpItem, 'expected mp.weixin.qq.com article captured');
    const mpPost = collectionService.post(mpItem!.id);
    assert.equal(mpPost.author.name, '深度公众号');
    assert.ok(mpPost.media[0].localPath);
    assert.ok(
      mpImageReferers.some(r => r.includes('mp.weixin.qq.com')),
      'expected Referer header for mmbiz.qpic.cn download',
    );

    // Verify confirmation replies carried matching context_token
    assert.equal(sentReplies.length, 5);
    assert.equal(turns.length, 5);
    // A saved chat message is already the user's input, not a second attachment.
    assert.deepEqual(turns.map(turn => turn.resourceIds.length), [0, 2, 1, 1, 1]);
    assert.ok(sentReplies.some(r => r.contextToken === 'ctx_text_1'));
    assert.ok(sentReplies.some(r => r.contextToken === 'ctx_mp_6' && r.text.includes('模型回复 1006')));

    // Verify cursor survives restart without re-ingesting
    const restarted = new WechatIlinkService({
      folder: dataDir,
      credentials,
      stash: () => stash,
      resources: () => collectionService,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.includes('/ilink/bot/getupdates')) {
          const parsed = JSON.parse(String(init?.body || '{}')) as {get_updates_buf?: string};
          assert.equal(parsed.get_updates_buf, 'cursor_v2');
          return new Response(
            JSON.stringify({ret: 0, errcode: -14, errmsg: 'session timeout'}),
            {status: 200},
          );
        }
        return new Response(JSON.stringify({ret: 0}), {status: 200});
      },
      monitorRetryDelayMs: 5,
    });
    assert.equal(restarted.snapshot().connected, true);
    restarted.startIfConnected();
    await new Promise(resolve => setTimeout(resolve, 60));
    restarted.stop();
    assert.equal(restarted.snapshot().status, 'auth_required');

    // Disconnect wipes token and resets connection
    await restarted.disconnect();
    assert.equal(credentials.get('resources.wechat.ilink:wechat-1'), null);
    assert.equal(restarted.snapshot().connected, false);
    assert.equal(restarted.snapshot().status, 'disconnected');
  } finally {
    rmSync(dataDir, {recursive: true, force: true});
    rmSync(stashDir, {recursive: true, force: true});
  }
});
