import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ResourcePostStore} from '../electron/resource_post_store';
import {rankVideoStreams, type ResourcePost} from '../electron/resource_post';
import {postFromDouyinDetail} from '../electron/collection_social_history';

const post: ResourcePost = {
  platform: 'xiaohongshu',
  id: 'abc123',
  url: 'https://www.xiaohongshu.com/explore/abc123?xsec_token=access',
  title: 'A retained reference',
  text: 'Full original text',
  author: {name: 'Author'},
  capturedAt: 1,
  media: [
    {kind: 'image', url: 'https://cdn.example/first.png'},
    {kind: 'video', url: 'https://cdn.example/clip.mp4'},
  ],
  links: [],
  coverage: 'Full note; no comments',
  usedBackend: 'fixture.page',
  timingMs: 8,
};

test('post capture survives reopening with original media and retries only missing assets', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-post-store-'));
  const requests: string[] = [];
  let fail = true;
  const fetchAsset = async (url: string) => {
    requests.push(url);
    if (url.endsWith('.mp4') && fail) {
      return new Response('Unavailable', {status: 503});
    }
    return new Response(
      Buffer.from(url.endsWith('.png') ? [137, 80, 78, 71] : [0, 0, 0, 24]),
      {
        headers: {
          'content-type': url.endsWith('.png') ? 'image/png' : 'video/mp4',
        },
      },
    );
  };
  const store = new ResourcePostStore(folder, fetchAsset);
  const first = await store.save('resource-1', structuredClone(post));
  assert.match(first.post.media[1].error!, /503/);
  assert.ok(first.post.media[0].localPath);
  const reopened = new ResourcePostStore(folder, fetchAsset);
  const retained = reopened.read(first.path);
  assert.equal(retained.text, post.text);
  assert.equal(retained.author.name, 'Author');
  assert.deepEqual(
    readFileSync(join(folder, retained.media[0].localPath!)),
    Buffer.from([137, 80, 78, 71]),
  );
  fail = false;
  const second = await reopened.save('resource-1', retained);
  assert.ok(second.post.media.every(asset => asset.localPath && !asset.error));
  assert.equal(requests.filter(url => url.endsWith('.png')).length, 1);
  assert.equal(requests.filter(url => url.endsWith('.mp4')).length, 2);
  assert.match(
    readFileSync(join(folder, second.textPath), 'utf8'),
    /Full original text/,
  );
});

test('an HTTP 200 login page is not retained as an image', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-post-login-'));
  const store = new ResourcePostStore(
    folder,
    async () =>
      new Response('<html>Sign in</html>', {
        headers: {'content-type': 'text/html'},
      }),
  );
  const saved = await store.save('resource-2', {
    ...structuredClone(post),
    media: [post.media[0]],
  });
  assert.equal(saved.post.media[0].localPath, undefined);
  assert.match(saved.post.media[0].error!, /media|content/i);
  assert.equal(saved.post.text, post.text);
});

test('video downloads keep the post referrer without forbidden Referer headers and retry CDN mirrors', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-video-mirror-'));
  const requests: string[] = [];
  const store = new ResourcePostStore(folder, async (url, init) => {
    assert.equal(init?.referrer, post.url);
    assert.equal(
      new Headers(init?.headers).has('referer'),
      false,
      'must not set forbidden Referer request header which triggers Chromium ERR_BLOCKED_BY_CLIENT',
    );
    requests.push(url);
    return url.includes('backup')
      ? new Response(Buffer.from([0, 0, 0, 24]), {headers: {'content-type': 'video/mp4'}})
      : new Response(null, {status: 403});
  });
  const master = post.media[1].url;
  const backup = 'https://backup.example/clip.mp4';
  const result = await store.save('video', {
    ...post,
    media: [{...post.media[1], fallbackUrls: [backup]}],
  });
  assert.deepEqual(requests, [master, backup]);
  assert.ok(result.post.media[0].localPath);
});

test('the source manifest is registered before a media download can be interrupted', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-post-interruption-'));
  let registered = '';
  const store = new ResourcePostStore(folder, async () => {
    assert.ok(
      registered,
      'the resource must already point to its durable original',
    );
    assert.equal(store.read(registered).text, post.text);
    return new Response('', {status: 503});
  });
  await store.save('resource-3', structuredClone(post), saved => {
    registered = saved.path;
  });
  assert.ok(registered);
});

test('an interrupted video transfer is retried before marking it missing', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-video-transfer-'));
  const bytes = Uint8Array.of(0, 0, 0, 24);
  let attempts = 0;
  const store = new ResourcePostStore(folder, async () => {
    attempts++;
    const body = attempts === 1
      ? new ReadableStream({
        start(controller) {
          controller.error(new Error('net::ERR_CONTENT_LENGTH_MISMATCH'));
        },
      })
      : bytes;
    return new Response(body, {headers: {'content-type': 'video/mp4'}});
  });
  const saved = await store.save('video', {...post, media: [post.media[1]]});
  assert.equal(attempts, 2);
  assert.deepEqual(readFileSync(join(folder, saved.post.media[0].localPath!)), Buffer.from(bytes));
});

test('media download accepts binary/octet-stream and retries transient 502 before falling back', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-video-binary-'));
  const bytes = Uint8Array.of(0, 0, 0, 24);
  let attempts = 0;
  const store = new ResourcePostStore(folder, async () => {
    attempts++;
    if (attempts === 1) {
      return new Response('Bad Gateway', {status: 502});
    }
    return new Response(bytes, {headers: {'content-type': 'binary/octet-stream'}});
  });
  const saved = await store.save('video-bin', {...post, media: [post.media[1]]});
  assert.equal(attempts, 2);
  assert.ok(saved.post.media[0].localPath?.endsWith('.mp4'));
});

test('Douyin photo-note audio/mp4 tracks attached under video media save cleanly as .m4a', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-video-audio-track-'));
  const bytes = Uint8Array.of(0, 0, 0, 32);
  const store = new ResourcePostStore(
    folder,
    async () => new Response(bytes, {headers: {'content-type': 'audio/mp4'}}),
  );
  const saved = await store.save('douyin-audio', {...post, media: [post.media[1]]});
  assert.ok(saved.post.media[0].localPath?.endsWith('.m4a'));
  assert.equal(saved.post.media[0].error, undefined);
});

test('ResourcePostStore reports streaming byte progress with content-length totals', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-post-progress-'));
  const payload = Buffer.alloc(4096, 7);
  const events: Array<{loadedBytes: number; totalBytes: number; deltaBytes: number}> = [];
  const store = new ResourcePostStore(
    folder,
    async () =>
      new Response(payload, {
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(payload.length),
        },
      }),
  );
  await store.save('progress-1', {...post, media: [post.media[1]]}, undefined, ev => {
    events.push({
      loadedBytes: ev.loadedBytes,
      totalBytes: ev.totalBytes,
      deltaBytes: ev.deltaBytes,
    });
  });
  assert.ok(events.length >= 2);
  assert.equal(events.at(-1)!.loadedBytes, payload.length);
  assert.equal(events.at(-1)!.totalBytes, payload.length);
  assert.equal(
    events.reduce((sum, ev) => sum + ev.deltaBytes, 0),
    payload.length,
  );
});

test('rankVideoStreams prioritizes H.264 (cs=0) over HEVC (cs=2) and ByteVC2 (cs=5/bvc2) despite lower bitrate', () => {
  const ranked = rankVideoStreams([
    {
      width: 1280,
      height: 720,
      bitrate: 166000,
      url: 'https://v26-web.douyinvod.com/v1/?br=166&cs=5&ds=3&mime_type=video_mp4',
    },
    {
      width: 1280,
      height: 720,
      bitrate: 250000,
      url: 'https://v26-web.douyinvod.com/v2/?br=250&cs=2&ds=3&mime_type=video_mp4',
    },
    {
      width: 1280,
      height: 720,
      bitrate: 539000,
      url: 'https://v26-web.douyinvod.com/v3/?br=539&cs=0&ds=3&mime_type=video_mp4',
    },
  ]);
  assert.match(ranked[0].url || '', /cs=0/);
  assert.match(ranked[1].url || '', /cs=2/);
  assert.match(ranked[2].url || '', /cs=5/);
});

test('postFromDouyinDetail excludes proprietary ByteVC2 (cs=5/bvc2) streams and picks standard H.264 first', () => {
  const parsed = postFromDouyinDetail('https://www.douyin.com/video/7691629441033751858', {
    aweme_detail: {
      aweme_id: '7691629441033751858',
      desc: '分享vibecoding 5个常用的交互效果',
      author: {nickname: '蓝戈', unique_id: '30576888641'},
      video: {
        width: 1280,
        height: 720,
        bit_rate: [
          {
            bit_rate: 166000,
            is_bytevc1: 2,
            gear_name: 'normal_720_0_bytevc2',
            play_addr: {
              width: 1280,
              height: 720,
              url_list: ['https://v26-web.douyinvod.com/bvc2/?cs=5&ds=3&mime_type=video_mp4'],
            },
          },
          {
            bit_rate: 250000,
            is_bytevc1: 1,
            gear_name: 'normal_720_0_bytevc1',
            play_addr: {
              width: 1280,
              height: 720,
              url_list: ['https://v26-web.douyinvod.com/hevc/?cs=2&ds=3&mime_type=video_mp4'],
            },
          },
          {
            bit_rate: 539000,
            is_bytevc1: 0,
            gear_name: 'normal_720_0',
            play_addr: {
              width: 1280,
              height: 720,
              url_list: ['https://v26-web.douyinvod.com/h264/?cs=0&ds=3&mime_type=video_mp4'],
            },
          },
        ],
      },
    },
  });
  assert.ok(parsed);
  const video = parsed!.media.find(m => m.kind === 'video');
  assert.ok(video);
  assert.equal(video!.url, 'https://v26-web.douyinvod.com/h264/?cs=0&ds=3&mime_type=video_mp4');
  assert.ok(!(video!.fallbackUrls || []).some(u => u.includes('cs=5')));
});

test('ResourcePostStore rejects proprietary bvc2 MP4 bytes and falls back to H.264 fallbackUrl', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mp-video-bvc2-guard-'));
  const fakeBvc2 = Buffer.concat([
    Buffer.from('000000206674797069736f6d0000020069736f6d69736f32', 'hex'),
    Buffer.from('....moov....trak....stsd....bvc2....mp4a....', 'latin1'),
  ]);
  const fakeAvc1 = Buffer.concat([
    Buffer.from('000000206674797069736f6d0000020069736f6d69736f32', 'hex'),
    Buffer.from('....moov....trak....stsd....avc1....mp4a....', 'latin1'),
  ]);
  const fetched: string[] = [];
  const store = new ResourcePostStore(folder, async url => {
    fetched.push(url);
    const body = url.includes('bad-bvc2') ? fakeBvc2 : fakeAvc1;
    return new Response(body, {headers: {'content-type': 'video/mp4'}});
  });
  const saved = await store.save('douyin-bvc2', {
    ...post,
    platform: 'douyin',
    media: [
      {
        kind: 'video',
        url: 'https://v26-web.douyinvod.com/bad-bvc2.mp4',
        fallbackUrls: ['https://v26-web.douyinvod.com/good-avc1.mp4'],
      },
    ],
  });
  assert.deepEqual(fetched, [
    'https://v26-web.douyinvod.com/bad-bvc2.mp4',
    'https://v26-web.douyinvod.com/good-avc1.mp4',
  ]);
  const onDisk = readFileSync(join(folder, saved.post.media[0].localPath!));
  assert.ok(onDisk.includes(Buffer.from('avc1', 'latin1')));
  assert.ok(!onDisk.includes(Buffer.from('bvc2', 'latin1')));
});
