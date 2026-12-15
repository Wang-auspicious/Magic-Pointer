import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import ts from 'typescript';
import {loadCollectionDocument} from '../electron/collection_page_navigation';
import {
  findSocialHistoryScroller,
  postFromDouyinDetail,
  postFromXTweet,
  readDouyinHistoryResponse,
  readSocialHistoryPage,
  readXHistoryResponse,
  SocialHistoryNetwork,
  socialHistoryUrl,
} from '../electron/collection_social_history';
import {atomicWriteFileSync} from '../electron/atomic_write';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseXhsPage, socialPostIdentity} from '../electron/resource_post';
import {
  collectionBrowserPartition,
  resolveCollectionBrowserPartition,
  postFromCollectionPage,
  readXhsAccountIdentity,
  type CollectionPage,
} from '../electron/collection_browser';

test('a readable document does not wait for a stalled video or image', async () => {
  const events = Object.assign(new EventEmitter(), {
    loadURL: async () => {
      queueMicrotask(() => events.emit('dom-ready'));
      return new Promise<void>(() => {});
    },
    stop: () => assert.fail('a usable document should keep loading its media'),
  });
  await loadCollectionDocument(events as unknown as Electron.WebContents, 'https://example.com/', 40);
  assert.equal(events.listenerCount('dom-ready'), 0);
});

test('Douyin sign-in has its own persistent session', () => {
  assert.equal(collectionBrowserPartition('douyin-1'), 'persist:magic-pointer-collection-douyin-1');
  assert.notEqual(collectionBrowserPartition('douyin-1'), collectionBrowserPartition('x-1'));
});

test('the MP X shortcut sign-in also connects collection without moving cookies', async () => {
  const shortcut = 'persist:magic-pointer-browser';
  const dedicated = collectionBrowserPartition('x-1');
  assert.equal(await resolveCollectionBrowserPartition('x-1', async partition => partition === shortcut), shortcut);
  assert.equal(await resolveCollectionBrowserPartition('x-1', async () => true), dedicated);
  assert.equal(await resolveCollectionBrowserPartition('x-1', async () => false), dedicated);
  assert.equal(await resolveCollectionBrowserPartition('xiaohongshu-2', async () => true), collectionBrowserPartition('xiaohongshu-2'));
});

test('signed-in social sources open only the selected account list', () => {
  assert.equal(socialHistoryUrl('x', 'saved', 'me'), 'https://x.com/i/bookmarks');
  assert.equal(socialHistoryUrl('x', 'liked', 'me'), 'https://x.com/me/likes');
  assert.equal(socialHistoryUrl('douyin', 'saved', 'self'), 'https://www.douyin.com/user/self?showTab=favorite_collection');
  const result = postFromCollectionPage(
    {...page('https://www.douyin.com/video/12345'), videos: ['https://cdn.example/video.mp4']},
    'https://www.douyin.com/video/12345?from=collection',
  );
  assert.equal(result.platform, 'douyin');
  assert.equal(result.id, '12345');
  assert.equal(result.media[0].kind, 'video');
});

test('social history skips containers that declare scrolling but cannot advance', () => {
  const outer = {scrollHeight: 2100, clientHeight: 600, overflowY: 'auto'};
  const inner = {parentElement: outer, scrollHeight: 590, clientHeight: 590, overflowY: 'auto'};
  const anchor = {parentElement: inner};
  const getStyle = (element: {overflowY: string}) => ({overflowY: element.overflowY});
  assert.equal(
    runInNewContext(`(${findSocialHistoryScroller.toString()})(anchor)`, {
      anchor, getComputedStyle: getStyle, document: {scrollingElement: null},
    }),
    outer,
  );
});

test('Douyin capture prefers clear 720p streams over oversized 1080p while keeping fallbacks', () => {
  const url = 'https://www.douyin.com/video/12345';
  const media = postFromDouyinDetail(url, {
    aweme_id: '12345',
    desc: 'Original caption',
    author: {nickname: 'Creator'},
    video: {
      bit_rate: [
        {bit_rate: 300000, play_addr: {width: 480, height: 640, url_list: ['https://cdn.example/low.mp4']}},
        {bit_rate: 900000, play_addr: {width: 720, height: 1280, url_list: ['https://cdn.example/720p.mp4', 'https://cdn2.example/720p.mp4']}},
        {bit_rate: 2000000, play_addr: {width: 1080, height: 1920, url_list: ['https://cdn.example/high.mp4']}},
      ],
    },
  });
  assert.equal(media?.text, 'Original caption');
  assert.deepEqual(media?.media[0], {
    kind: 'video', width: 720, height: 1280, url: 'https://cdn.example/720p.mp4',
    fallbackUrls: ['https://cdn2.example/720p.mp4', 'https://cdn.example/low.mp4', 'https://cdn.example/high.mp4'],
  });
  assert.equal(postFromDouyinDetail(url, {aweme_id: '99999'}), null);
});

test('a guest user id is not a signed-in collection account', () => {
  const context = {
    window: {
      __INITIAL_STATE__: {
        user: {
          loggedIn: {_value: false},
          userInfo: {_value: {userId: 'anonymous-id'}},
        },
      },
    },
  };
  const identity = runInNewContext(
    `(${readXhsAccountIdentity.toString()})()`,
    context,
  );
  assert.equal(identity, null);
});

const source = ts.createSourceFile(
  'collection_browser.ts',
  readFileSync('electron/collection_browser.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true,
);
const declaration = source.statements.find(
  node =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'readCollectionPage',
)!;
const script =
  ts.transpile(declaration.getText(source).replace(/^export\s+/, ''), {
    target: ts.ScriptTarget.ES2022,
  }) + ';readCollectionPage()';

test('a note about verification is still a note; a real challenge is a gate', () => {
  const context = {
    URL,
    location: {
      href: 'https://www.xiaohongshu.com/explore/abc123',
      hostname: 'www.xiaohongshu.com',
      pathname: '/explore/abc123',
    },
    window: {
      getSelection: () => null,
      __INITIAL_STATE__: {
        note: {
          noteDetailMap: {
            abc123: {
              note: {
                noteId: 'abc123',
                title: '安全验证界面设计',
                desc: '怎样设计一个验证码输入页面',
              },
            },
          },
        },
      },
    },
    document: {
      title: '安全验证界面设计 - 小红书',
      body: {innerText: '安全验证界面设计'},
      querySelector: () => null,
    },
  };
  const result = runInNewContext(script, context);
  assert.equal(result.error, '');
  assert.match(result.xhsData, /怎样设计/);
  const gated = runInNewContext(script, {
    ...context,
    window: {getSelection: () => null},
    document: {...context.document, title: '小红书 - 安全验证'},
  });
  assert.equal(gated.error, 'verification_required');
  const visibleChallenge = runInNewContext(script, {
    ...context,
    getComputedStyle: () => ({visibility: 'visible'}),
    document: {
      ...context.document,
      querySelector: () => ({
        getClientRects: () => [{width: 300, height: 200}],
      }),
    },
  });
  assert.equal(
    visibleChallenge.error,
    'verification_required',
    'a visible challenge stops capture even when old note data is still present',
  );
  const hiddenChallenge = runInNewContext(script, {
    ...context,
    document: {
      ...context.document,
      querySelector: () => ({getClientRects: () => []}),
    },
  });
  assert.equal(
    hiddenChallenge.error,
    '',
    'an inactive challenge widget does not block a readable note',
  );
});

function page(url: string): CollectionPage {
  return {
    url,
    title: 'A page',
    text: 'Open the app to continue',
    selectedText: '',
    author: '',
    handle: '',
    publishedAt: '',
    images: [],
    videos: [],
    links: [],
    xhsData: '',
    error: '',
    truncated: false,
  };
}

test('a social share landing page or redirected different note cannot be saved as the requested original', () => {
  assert.throws(
    () => postFromCollectionPage(page('https://xhslink.com/o/share')),
    /post_unavailable/,
  );
  const note = {
    ...page('https://www.xiaohongshu.com/explore/abc123'),
    xhsData: JSON.stringify({
      note: {
        noteDetailMap: {
          abc123: {note: {noteId: 'abc123', desc: 'The actual note'}},
        },
      },
    }),
  };
  assert.throws(
    () =>
      postFromCollectionPage(
        note,
        'https://www.xiaohongshu.com/explore/def456',
      ),
    /post_unavailable/,
  );
  assert.equal(
    postFromCollectionPage(note, 'https://xhslink.com/o/share').id,
    'abc123',
  );
});

test('a numeric status path on an ordinary website remains a web page', () => {
  assert.equal(
    postFromCollectionPage(page('https://example.com/status/123456')).platform,
    'web',
  );
});

test('Douyin supports both video and photo-note posts and listcollection responses', () => {
  assert.equal(socialPostIdentity('https://www.douyin.com/note/778899'), 'douyin:778899');
  const notePost = postFromDouyinDetail('https://www.douyin.com/note/778899', {
    aweme_id: '778899',
    aweme_type: 68,
    desc: '图文攻略',
    author: {nickname: '博主'},
    images: [
      {width: 1080, height: 1440, url_list: ['https://cdn1.example/a.webp', 'https://cdn2.example/a.jpg']},
      {
        width: 1080,
        height: 1440,
        url_list: ['https://cdn1.example/b.jpg'],
        video: {play_addr: {url_list: ['https://cdn1.example/live.mp4']}},
      },
    ],
  });
  assert.equal(notePost?.platform, 'douyin');
  assert.equal(notePost?.text, '图文攻略');
  assert.equal(notePost?.media.filter(m => m.kind === 'image').length, 2);
  assert.equal(notePost?.media.filter(m => m.kind === 'video').length, 1);

  const list = readDouyinHistoryResponse({
    has_more: 0,
    aweme_list: [
      {
        aweme_id: '111',
        desc: 'Video one',
        author: {nickname: 'A'},
        video: {play_addr: {width: 1080, height: 1920, url_list: ['https://cdn.example/v1.mp4']}},
      },
      {
        aweme_id: '222',
        aweme_type: 68,
        desc: 'Photo two',
        author: {nickname: 'B'},
        images: [{url_list: ['https://cdn.example/p2.jpg']}],
      },
    ],
  });
  assert.ok(list);
  assert.equal(list.atEnd, true);
  assert.deepEqual(list.links.map(l => l.url), [
    'https://www.douyin.com/video/111',
    'https://www.douyin.com/note/222',
  ]);
  assert.equal(list.posts.get('111')?.media[0].kind, 'video');
  assert.equal(list.posts.get('222')?.media[0].kind, 'image');
});

test('X GraphQL parser extracts long text, articles, quotes, orig photos, and highest-bitrate mp4 videos', () => {
  const tweetNode = {
    rest_id: '9001',
    core: {
      user_results: {
        result: {
          legacy: {name: 'Alice', screen_name: 'alice_dev'},
        },
      },
    },
    note_tweet: {
      note_tweet_results: {
        result: {
          text: 'Full long note tweet body without truncation https://t.co/abc',
          entity_set: {
            urls: [{url: 'https://t.co/abc', expanded_url: 'https://example.com/paper'}],
          },
        },
      },
    },
    article: {
      article_results: {
        result: {
          title: 'Deep Dive Article',
          content_state: {
            blocks: [{text: 'Paragraph one.'}, {text: 'Paragraph two.'}],
          },
        },
      },
    },
    legacy: {
      full_text: 'Truncated... https://t.co/abc',
      created_at: 'Fri Nov 27 12:00:00 +0000 2026',
      extended_entities: {
        media: [
          {
            type: 'photo',
            media_url_https: 'https://pbs.twimg.com/media/photo1.jpg',
            original_info: {width: 2048, height: 1536},
          },
          {
            type: 'video',
            media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/poster.jpg',
            video_info: {
              variants: [
                {content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/v.m3u8'},
                {content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/vid/avc1/720x1280/med.mp4'},
                {content_type: 'video/mp4', bitrate: 2176000, url: 'https://video.twimg.com/vid/avc1/1080x1920/hd.mp4'},
              ],
            },
          },
        ],
      },
    },
    quoted_status_result: {
      result: {
        rest_id: '8000',
        core: {user_results: {result: {legacy: {name: 'Bob', screen_name: 'bob'}}}},
        legacy: {full_text: 'Quoted insight'},
      },
    },
  };
  const post = postFromXTweet('https://x.com/alice_dev/status/9001', tweetNode);
  assert.ok(post);
  assert.match(post.text, /Full long note tweet body without truncation/);
  assert.match(post.text, /https:\/\/example\.com\/paper/);
  assert.match(post.text, /Deep Dive Article/);
  assert.match(post.text, /Paragraph one\./);
  assert.match(post.text, /Quoted insight/);
  const vid = post.media.find(m => m.kind === 'video');
  assert.equal(vid?.url, 'https://video.twimg.com/vid/avc1/720x1280/med.mp4');
  assert.deepEqual(vid?.fallbackUrls, ['https://video.twimg.com/vid/avc1/1080x1920/hd.mp4']);
  const photo = post.media.find(m => m.kind === 'image' && m.url.includes('photo1.jpg'));
  assert.ok(photo?.url.includes('name=orig'));

  const hist = readXHistoryResponse({
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              entries: [
                {content: {itemContent: {tweet_results: {result: tweetNode}}}},
              ],
            },
          ],
        },
      },
    },
  });
  assert.ok(hist);
  assert.equal(hist.links.length, 1);
  assert.equal(hist.links[0].id, '9001');
  assert.equal(hist.posts.get('9001')?.media.some(m => m.kind === 'video'), true);
});

test('Xiaohongshu parser retains lower-tier video fallbacks and livePhoto clips', () => {
  const html = `<script>window.__INITIAL_STATE__=${JSON.stringify({
    note: {
      noteDetailMap: {
        abc123: {
          note: {
            noteId: 'abc123',
            title: 'Live & Video',
            desc: 'Body text',
            user: {nickname: 'U', userId: 'u1'},
            imageList: [
              {
                urlDefault: 'https://sns.example/img1.jpg',
                livePhoto: true,
                stream: {h264: [{masterUrl: 'https://sns.example/live1.mp4'}]},
              },
            ],
            video: {
              media: {
                stream: {
                  h265: [{width: 2160, height: 3840, avgBitrate: 5000, masterUrl: 'https://sns.example/4k.mp4'}],
                  h264: [
                    {width: 1080, height: 1920, avgBitrate: 2500, masterUrl: 'https://sns.example/1080p.mp4'},
                    {width: 720, height: 1280, avgBitrate: 1200, masterUrl: 'https://sns.example/720p.mp4'},
                  ],
                },
              },
            },
          },
        },
      },
    },
  })}</script>`;
  const parsed = parseXhsPage('https://www.xiaohongshu.com/explore/abc123', html);
  const videos = parsed.media.filter(m => m.kind === 'video');
  assert.equal(videos.length, 2);
  const mainVideo = videos.find(v => v.url === 'https://sns.example/720p.mp4');
  assert.deepEqual(mainVideo?.fallbackUrls, [
    'https://sns.example/1080p.mp4',
    'https://sns.example/4k.mp4',
  ]);
  assert.ok(videos.some(v => v.url === 'https://sns.example/live1.mp4'));
});

test('SocialHistoryNetwork initializes blank webContents before attaching debugger', async () => {
  const events: string[] = [];
  let url = '';
  let attached = false;
  const fakeContents = {
    getURL: () => url,
    loadURL: async (next: string) => {
      events.push('load:' + next);
      url = next;
    },
    isDestroyed: () => false,
    debugger: {
      isAttached: () => attached,
      attach: (v: string) => {
        events.push('attach:' + v);
        attached = true;
      },
      detach: () => {
        attached = false;
      },
      on: () => {},
      removeListener: () => {},
      sendCommand: async (method: string) => {
        events.push('cmd:' + method);
        return {};
      },
    },
  };
  const net = new SocialHistoryNetwork(
    fakeContents as unknown as Electron.WebContents,
    'douyin',
  );
  await net.start();
  assert.deepEqual(events, [
    'load:about:blank',
    'attach:1.3',
    'cmd:Network.enable',
  ]);
  net.stop();
});

test('atomicWriteFileSync retries transient Windows EPERM rename failures', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mp-atomic-write-'));
  const target = join(dir, 'index.json');
  let attempts = 0;
  atomicWriteFileSync(target, '{"ok":true}', {
    sleep: () => {},
    rename: (src, dst) => {
      attempts++;
      if (attempts < 3) {
        const err = Object.assign(new Error('EPERM'), {code: 'EPERM'});
        throw err;
      }
      const fs = require('node:fs');
      fs.renameSync(src, dst);
    },
  });
  assert.equal(attempts, 3);
  assert.equal(readFileSync(target, 'utf8'), '{"ok":true}');
});

test('X bookmarks page accepts the redirected /i/history pathname', () => {
  const pageResult = runInNewContext(
    `(${readSocialHistoryPage.toString()})('x', 'saved', () => ({scrollTop: 0, scrollHeight: 500}))`,
    {
      URL,
      location: {href: 'https://x.com/i/history'},
      document: {
        title: 'Bookmarks / X',
        body: {innerText: '', querySelector: () => null, querySelectorAll: () => []},
        querySelector: () => null,
      },
    },
  );
  assert.equal(pageResult.error, '');
});

test('X GraphQL parser extracts unified_card and retweeted video/image media without X Premium', () => {
  const cardPayload = {
    rest_id: '2129000000000000001',
    core: {user_results: {result: {legacy: {name: 'Alice', screen_name: 'alice_dev'}}}},
    legacy: {
      id_str: '2129000000000000001',
      full_text: 'Check out this embedded card video',
      created_at: 'Wed Dec 02 10:00:00 +0000 2026',
    },
    card: {
      legacy: {
        binding_values: [
          {
            key: 'unified_card',
            value: {
              string_value: JSON.stringify({
                media_entities: {
                  '7_1': {
                    type: 'video',
                    media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/card_poster.jpg',
                    video_info: {
                      variants: [
                        {content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/card.m3u8'},
                        {content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/vid/avc1/1280x720/card720.mp4'},
                      ],
                    },
                  },
                },
              }),
            },
          },
        ],
      },
    },
  };
  const post = postFromXTweet('https://x.com/alice_dev/status/2129000000000000001', cardPayload);
  assert.ok(post);
  assert.equal(post.url, 'https://x.com/alice_dev/status/2129000000000000001');
  assert.equal(
    post.media.some(m => m.kind === 'video' && m.url.includes('card720.mp4')),
    true,
  );
  assert.equal(
    post.media.some(m => m.kind === 'image' && m.url.includes('card_poster.jpg')),
    true,
  );
});

test('SocialHistoryNetwork for Douyin saved captures only listcollection/collects and ignores aweme/favorite likes', async () => {
  type Listener = (event: unknown, method: string, params: Record<string, unknown>) => void;
  let listener: Listener | null = null;
  const bodies: Record<string, string> = {
    req_fav: JSON.stringify({
      aweme_list: [{aweme_id: '700111', desc: 'Liked video not in collections'}],
      has_more: 1,
    }),
    req_col: JSON.stringify({
      aweme_list: [{aweme_id: '700222', desc: 'Real bookmarked collection video'}],
      has_more: 0,
    }),
  };
  const fakeContents = {
    getURL: () => 'about:blank',
    isDestroyed: () => false,
    debugger: {
      isAttached: () => false,
      attach: () => {},
      detach: () => {},
      on: (_ev: string, fn: Listener) => {
        listener = fn;
      },
      removeListener: () => {},
      sendCommand: async (method: string, params?: {requestId?: string}) => {
        if (method === 'Network.getResponseBody' && params?.requestId) {
          return {body: bodies[params.requestId], base64Encoded: false};
        }
        return {};
      },
    },
  };
  const net = new SocialHistoryNetwork(
    fakeContents as unknown as Electron.WebContents,
    'douyin',
  );
  await net.start();
  assert.ok(listener);
  listener!(null, 'Network.responseReceived', {
    requestId: 'req_fav',
    response: {
      status: 200,
      url: 'https://www.douyin.com/aweme/v1/web/aweme/favorite/?sec_user_id=abc',
    },
  });
  listener!(null, 'Network.loadingFinished', {requestId: 'req_fav'});
  listener!(null, 'Network.responseReceived', {
    requestId: 'req_col',
    response: {
      status: 200,
      url: 'https://www.douyin.com/aweme/v1/web/aweme/listcollection/?count=10',
    },
  });
  listener!(null, 'Network.loadingFinished', {requestId: 'req_col'});
  await new Promise(resolve => setTimeout(resolve, 20));
  const snap = net.snapshot();
  assert.ok(snap);
  assert.deepEqual(
    snap!.links.map(l => l.id),
    ['700222'],
  );
  net.stop();
});

test('readSocialHistoryPage for Douyin ignores arbitrary page recommendation links outside collection list', () => {
  const randomAnchor = {
    hostname: 'www.douyin.com',
    pathname: '/video/7543120285248113960',
    innerText: '天津河北梆子剧院演出《金铃记》',
    title: '',
  };
  const pageResult = runInNewContext(
    `(${readSocialHistoryPage.toString()})('douyin', 'saved', () => ({scrollTop: 0, scrollHeight: 500}))`,
    {
      URL,
      location: {href: 'https://www.douyin.com/user/self?showTab=favorite_collection'},
      document: {
        title: '抖音',
        body: {
          innerText: '收藏',
          querySelector: () => null,
          querySelectorAll: () => [randomAnchor],
        },
        querySelector: (sel: string) =>
          sel === 'main'
            ? {
                querySelector: () => null,
                querySelectorAll: () => [randomAnchor],
              }
            : null,
      },
    },
  );
  assert.equal(pageResult.error, '');
  assert.deepEqual([...pageResult.links], []);
});
