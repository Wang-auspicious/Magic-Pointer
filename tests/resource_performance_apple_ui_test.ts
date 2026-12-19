import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import test from 'node:test';
import sharp from 'sharp';
import {createConversationStore} from '../electron/conversation_store';
import {ResourceCollectionService} from '../electron/resource_collection_service';
import {
  buildLearningGoalContext,
  rankResourcesForLearning,
} from '../electron/resource_learning_bridge';
import type {CollectedResource} from '../electron/resource_collection_contract';
import * as resourcePreview from '../electron/resource_preview';

const {createStashRuntime} = require('../electron/stash_runtime');

const ROOT = path.resolve(__dirname, '..');

function makeClipboard() {
  return {
    availableFormats: () => [],
    readText: () => '',
    readImage: () => ({isEmpty: () => true}),
    write: () => {},
  };
}

function syntheticResources(count: number): CollectedResource[] {
  const now = Date.now();
  return Array.from({length: count}, (_, i) => {
    const platform =
      i % 3 === 0 ? 'xiaohongshu' : i % 3 === 1 ? 'x' : 'douyin';
    const topic =
      i % 17 === 0
        ? 'Attention RoPE transformer relative position encoding'
        : 'UI layout notes';
    return {
      id: `res_${i}`,
      t: 'note',
      kind: '灵感',
      title: `${topic} #${i}`,
      text: `${topic} paragraph one.\nSecond sentence explaining geometry and practice steps.\n#transformer #ai #notes`,
      at: now - i * 60_000,
      time: '今天',
      app: 'Browser',
      relPath: `2026-11/res_${i}.txt`,
      absPath: path.join(os.tmpdir(), `res_${i}.txt`),
      collection: {
        url: `https://example.com/${platform}/${i}`,
        platform,
        authorName: `Author ${i % 25}`,
        sourceExcerpt: `${topic} summary snippet ${i}`,
        captureStatus: 'saved',
        intent: i % 11 === 0 ? 'learn' : 'reference',
        state: 'saved',
        revision: 1,
        tags: ['transformer', 'notes'],
      },
    } as unknown as CollectedResource;
  });
}

test('StashRuntime provides O(1) get(id), rawEntries(), and incrementing version() without burst grouping', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-stash-perf-'));
  try {
    const entries = Array.from({length: 1200}, (_, i) => ({
      id: `item-${i}`,
      t: 'text',
      kind: '灵感',
      media: 'text',
      title: `Item ${i}`,
      text: `Body text ${i}`,
      relPath: `2026-11/item-${i}.txt`,
      at: 1_770_000_000_000 + i,
      fingerprint: `fp-${i}`,
      collection: {
        url: `https://example.com/${i}`,
        platform: i % 2 === 0 ? 'x' : 'xiaohongshu',
        captureStatus: 'saved',
        revision: 1,
      },
    }));
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(entries));
    const stash = createStashRuntime({
      baseDir: dir,
      clipboard: makeClipboard(),
    });
    assert.equal(
      typeof stash.rawEntries,
      'function',
      'StashRuntime must expose rawEntries() bypassing burst grouping',
    );
    assert.equal(
      typeof stash.version,
      'function',
      'StashRuntime must expose monotonically increasing version()',
    );
    const v0 = stash.version();
    const raw = stash.rawEntries();
    assert.equal(raw.length, 1200);
    assert.ok(raw[0].absPath.endsWith(`item-0.txt`));

    const started = performance.now();
    for (let i = 0; i < 1200; i += 1) {
      const hit = stash.get(`item-${i}`);
      assert.equal(hit?.id, `item-${i}`);
    }
    const lookupMs = performance.now() - started;
    assert.ok(
      lookupMs < 35,
      `1,200 get(id) calls should be O(1) (<35ms), took ${lookupMs.toFixed(1)}ms`,
    );

    stash.updateResource('item-10', {note: 'updated'});
    assert.ok(
      stash.version() > v0,
      'updateResource must advance stash.version()',
    );
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('rankResourcesForLearning scores 2,600 items in linear O(N) time (<250ms)', () => {
  const items = syntheticResources(2600);
  const ctx = buildLearningGoalContext({
    threads: [{title: 'Attention RoPE transformer relative position'}],
    vault: {notes: [{title: 'RoPE Geometry', slug: 'rope', tags: ['transformer']}]},
  });
  const started = performance.now();
  const ranked = rankResourcesForLearning(items, ctx);
  const elapsedMs = performance.now() - started;
  assert.equal(ranked.length, 2600);
  assert.ok(
    elapsedMs < 250,
    `rankResourcesForLearning(2600) must finish under 250ms, took ${elapsedMs.toFixed(1)}ms`,
  );
  assert.ok(
    ranked[0].collection?.title?.includes('Attention') ||
      ranked[0].collection?.sourceExcerpt?.includes('Attention'),
    'relevant Attention/RoPE items must rank first',
  );
});

test('ResourceCollectionService query() filters, sorts, paginates, computes platformCounts, and avoids disk storm on repeat search', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-res-query-'));
  try {
    const stash = createStashRuntime({
      baseDir: dir,
      clipboard: makeClipboard(),
    });
    const postDir = path.join(dir, 'posts', 'item-needle');
    fs.mkdirSync(postDir, {recursive: true});
    fs.writeFileSync(
      path.join(postDir, 'original.txt'),
      'Unique offline post body mentioning quantum_lattice_signature.',
    );

    const seed = [
      {
        id: 'item-needle',
        t: 'text',
        kind: '灵感',
        media: 'text',
        title: 'Quantum note',
        text: 'Short preview',
        relPath: '2026-11/item-needle.txt',
        at: 1_770_000_010_000,
        fingerprint: 'fp-needle',
        collection: {
          url: 'https://www.xiaohongshu.com/explore/1',
          platform: 'xiaohongshu',
          postTextPath: 'posts/item-needle/original.txt',
          captureStatus: 'saved',
          revision: 1,
        },
      },
      ...Array.from({length: 80}, (_, i) => ({
        id: `item-${i}`,
        t: 'text',
        kind: '灵感',
        media: 'text',
        title: `Reference ${i}`,
        text: `Summary line ${i}`,
        relPath: `2026-11/item-${i}.txt`,
        at: 1_770_000_000_000 + i * 100,
        fingerprint: `fp-${i}`,
        collection: {
          url: i % 2 === 0 ? `https://x.com/u/status/${i}` : `https://www.douyin.com/video/${i}`,
          platform: i % 2 === 0 ? 'x' : 'douyin',
          captureStatus: i % 5 === 0 ? 'queued' : 'saved',
          revision: 1,
        },
      })),
    ];
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(seed));

    const service = new ResourceCollectionService({
      stash: () => stash,
      projects: () => [],
      attach() {},
      analyze: async () => ({ok: false}),
      capturePost: async () => {
        throw new Error('unexpected capture');
      },
      fetchMedia: async () => new Response(''),
    });

    assert.equal(
      typeof (service as unknown as {query?: unknown}).query,
      'function',
      'ResourceCollectionService must expose query()',
    );
    const firstPage = (
      service as unknown as {
        query: (opts: Record<string, unknown>) => {
          items: CollectedResource[];
          totalCount: number;
          filteredCount: number;
          hasMore: boolean;
          platformCounts: Record<string, number>;
        };
      }
    ).query({platform: 'x', offset: 0, limit: 15});
    assert.equal(firstPage.totalCount, 81);
    assert.equal(firstPage.filteredCount, 40);
    assert.equal(firstPage.items.length, 15);
    assert.equal(firstPage.hasMore, true);
    assert.equal(firstPage.platformCounts.xiaohongshu, 1);
    assert.equal(firstPage.platformCounts.x, 40);
    assert.equal(firstPage.platformCounts.douyin, 40);

    const searchPage = (
      service as unknown as {
        query: (opts: Record<string, unknown>) => {
          items: CollectedResource[];
          filteredCount: number;
        };
      }
    ).query({query: 'quantum_lattice_signature', offset: 0, limit: 20});
    assert.equal(searchPage.filteredCount, 1);
    assert.equal(searchPage.items[0].id, 'item-needle');

    let reads = 0;
    const origReadFileSync = fs.readFileSync;
    const patchedRead = ((filePath: fs.PathOrFileDescriptor, options?: unknown) => {
      if (String(filePath).includes('original.txt')) {
        reads += 1;
      }
      return origReadFileSync.call(fs, filePath, options as never);
    }) as typeof fs.readFileSync;
    fs.readFileSync = patchedRead;
    try {
      const repeatHits = service.search('quantum_lattice_signature');
      assert.equal(repeatHits.length, 1);
      assert.equal(
        reads,
        0,
        'unchanged stash search must hit in-memory text index without repeating disk readFileSync',
      );
    } finally {
      fs.readFileSync = origReadFileSync;
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('ConversationStore serves list(), stats(), and listProjects() from sidecar index cache without reading huge conversations.json on cold start', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-conv-index-'));
  try {
    const store1 = createConversationStore({baseDir: dir, now: () => 1_770_000_000_000});
    const conv = store1.appendTurn({
      newConversation: true,
      question: 'Design system review',
      answer: 'A'.repeat(20_000),
      modelId: 'claude-sonnet',
      modelUsage: {inputTokens: 120, outputTokens: 340},
      workspaceRoot: 'D:/work/demo',
    });
    store1.flush();

    const indexPath = path.join(dir, 'conversations.index.json');
    assert.ok(
      fs.existsSync(indexPath),
      'ConversationStore must maintain conversations.index.json sidecar cache',
    );

    const store2 = createConversationStore({baseDir: dir, now: () => 1_770_000_005_000});
    let fullReads = 0;
    const origRead = fs.readFileSync;
    fs.readFileSync = ((target: fs.PathOrFileDescriptor, opts?: unknown) => {
      if (path.basename(String(target)) === 'conversations.json') {
        fullReads += 1;
      }
      return origRead.call(fs, target, opts as never);
    }) as typeof fs.readFileSync;
    try {
      const listed = store2.list();
      const computedStats = store2.stats();
      const projects = store2.listProjects();
      assert.equal(listed.length, 1);
      assert.equal(listed[0].id, conv.id);
      assert.equal(computedStats.messages, 2);
      assert.equal(computedStats.totalTokens, 460);
      assert.equal(projects.length, 1);
      assert.equal(
        fullReads,
        0,
        'cold list()/stats()/listProjects() must read conversations.index.json without synchronously parsing full conversations.json',
      );
    } finally {
      fs.readFileSync = origRead;
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('resource_preview exposes non-mutating ThumbnailCache resizing images into a separate cacheDir', async () => {
  const stashDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-thumb-src-'));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-thumb-cache-'));
  try {
    const postDir = path.join(stashDir, 'posts', 'p1');
    fs.mkdirSync(postDir, {recursive: true});
    const bigPng = path.join(postDir, 'cover.png');
    await sharp({
      create: {
        width: 1200,
        height: 900,
        channels: 3,
        background: {r: 80, g: 120, b: 200},
      },
    })
      .png()
      .toFile(bigPng);

    const createThumbnailCache = (
      resourcePreview as unknown as {
        createThumbnailCache?: (dir: string) => {
          resolveUrl: (stashBaseDir: string, item: Record<string, unknown>) => string;
          warm: (stashBaseDir: string, items: Array<Record<string, unknown>>) => Promise<void>;
        };
      }
    ).createThumbnailCache;
    assert.equal(
      typeof createThumbnailCache,
      'function',
      'resource_preview must export createThumbnailCache',
    );
    const cache = createThumbnailCache!(cacheDir);
    const item = {
      id: 'p1',
      relPath: '2026-11/p1.txt',
      collection: {thumbnailPath: 'posts/p1/cover.png'},
    };
    await cache.warm(stashDir, [item]);
    const url = cache.resolveUrl(stashDir, item);
    assert.match(url, /\.webp$/i, 'warmed thumbnail must resolve to cached .webp');
    assert.ok(
      fs.readdirSync(postDir).length === 1,
      'ThumbnailCache must never write files inside the user stash directory',
    );
  } finally {
    fs.rmSync(stashDir, {recursive: true, force: true});
    fs.rmSync(cacheDir, {recursive: true, force: true});
  }
});

test('studio.ts gates refreshStashSummaries to active stash view and main.ts defers idle stash/x source initialization', () => {
  const studio = fs.readFileSync(path.join(ROOT, 'electron/renderer/studio.ts'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');

  const refreshFn = studio.slice(
    studio.indexOf('function refreshStashSummaries('),
    studio.indexOf('function refreshStashSummaries(') + 600,
  );
  assert.match(
    refreshFn,
    /shell\??\.dataset\.view\s*!==\s*'stash'/,
    'refreshStashSummaries must return early when stash view is not active',
  );

  const readyBlockStart = main.indexOf('app.whenReady().then(');
  const readyBlockEnd = main.indexOf('\n  });', readyBlockStart);
  assert.ok(readyBlockStart >= 0 && readyBlockEnd > readyBlockStart);
  const readyBlock = main.slice(readyBlockStart, readyBlockEnd);
  assert.match(
    readyBlock,
    /if\s*\([\s\S]{0,160}stash\?\.clipboard[\s\S]{0,160}initializeStashRuntime\(\)/,
    'startup should only start stash runtime when continuous capture is enabled',
  );
  assert.doesNotMatch(
    readyBlock,
    /xResourceSource\(\);/,
    'startup must not eagerly load xResourceSource()',
  );
});

test('Resources UI implements Apple minimalist hierarchy, paginated loading, lazy decoding, idle-safe refresh, and centered Reader', () => {
  const rlTs = fs.readFileSync(path.join(ROOT, 'electron/renderer/resource_library.ts'), 'utf8');
  const rlCss = fs.readFileSync(path.join(ROOT, 'electron/renderer/resource_library.css'), 'utf8');

  // Required compatibility assertions
  assert.doesNotMatch(rlTs, /data-rl-goal-strip/);
  assert.match(rlTs, /save-to-vault/);
  assert.match(rlTs, /add-vault-todo/);
  assert.match(rlTs, /data-rl-toggle-capture/);
  assert.match(rlTs, /mp-connector-table/);
  assert.doesNotMatch(rlTs, /A little less scattered|rl-intent-badge/);

  // Performance & pagination contracts
  assert.match(rlTs, /offset|hasMore|filteredCount/, 'UI must consume paginated backend query DTO');
  assert.match(rlTs, /loading="lazy"[^>]*decoding="async"|decoding="async"[^>]*loading="lazy"/, 'Card thumbnails must use lazy loading and async decoding');
  assert.match(rlTs, /insertAdjacentHTML|append\(/, 'Load-more pagination must append incrementally without nuking loaded cards');
  assert.doesNotMatch(rlTs, /<video[^>]*rl-card/i, 'Library cards must never mount inline <video> decoders');

  // Apple Minimalist CSS contracts
  assert.match(rlCss, /grid-template-columns:\s*repeat\(auto-fill/);
  assert.match(rlCss, /\.rl-shell\.is-reading/);
  assert.match(rlCss, /content-visibility:\s*auto/, 'Resource cards must use content-visibility: auto for smooth long scrolling');
  assert.match(rlCss, /\.rl-segmented\b/, 'Resources must provide Apple-style segmented controls');
  assert.match(rlCss, /\.rl-reader-body\b[\s\S]*max-width:\s*(640|660|680|700|720)px/, 'Reader column must use comfortable centered reading width');
  assert.match(rlCss, /--mp-/, 'Resources CSS must theme cleanly via shared --mp-* tokens for Light/Dark modes');

  // Publish dates, multi-sort options, and unified X-style post detail contracts
  for (const mode of [
    'published-desc',
    'published-asc',
    'captured-desc',
    'captured-asc',
    'importance',
    'author-asc',
    'length-desc',
    'media-desc',
  ]) {
    assert.ok(
      rlTs.includes(`value="${mode}"`),
      `Sort selector must expose "${mode}" option`,
    );
  }
  assert.match(rlTs, /rl-xpost-author/, 'Unified post reader must render X-style author header');
  assert.match(rlTs, /rl-xpost-avatar/, 'Unified post reader must render circular author avatar');
  assert.match(rlTs, /rl-xpost-timestamp/, 'Unified post reader must render X-style footer publish timestamp');
  assert.match(rlTs, /rl-xpost-actions/, 'Unified post reader must render X-style horizontal action bar');
  // Body prose must appear BEFORE media in the X-style post layout
  const detailFn = rlTs.slice(rlTs.indexOf('function renderDetail('), rlTs.indexOf('async function loadPost('));
  const proseIdx = detailFn.indexOf('${proseHtml}');
  const mediaIdx = detailFn.indexOf('${mediaHtml}');
  assert.ok(
    proseIdx > 0 && mediaIdx > proseIdx,
    'Unified X-style reader must place post body text above media attachments',
  );

  // Two-click delete & Trash UI contracts
  assert.match(rlTs, /data-rl-tab="trash"|'trash'/, 'Resources UI must expose Trash tab');
  assert.match(rlTs, /armedDeleteKey/, 'Delete actions must require two-click armed confirmation');
  assert.match(rlTs, /data-rl-action="trash"/, 'UI must expose move-to-trash action');
  assert.match(rlTs, /data-rl-action="restore"/, 'Trash view must expose restore action');
  assert.match(rlTs, /data-rl-action="purge"/, 'Trash view must expose permanent purge action');
  assert.match(rlTs, /24/, 'Trash UI must communicate 24-hour auto-deletion policy');
});

test('ResourceCollectionService Trash lifecycle: soft delete retains files, restore recovers, and 24h expiry purges entry + all local files + thumbnail cache', async () => {
  const stashDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-trash-stash-'));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-trash-cache-'));
  const thumbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-trash-thumbs-'));
  const metaCachePath = path.join(cacheDir, 'resource-post-meta.index.json');
  let clock = Date.UTC(2026, 10, 28, 12, 0, 0);
  try {
    const thumbCache = (
      resourcePreview as unknown as {
        createThumbnailCache: (dir: string) => {
          resolveUrl: (base: string, item: Record<string, unknown>) => string;
          warm: (base: string, items: Array<Record<string, unknown>>) => Promise<void>;
          evict?: (id: string) => void;
        };
      }
    ).createThumbnailCache(thumbDir);

    const makeFixture = async (id: string) => {
      const relDir = path.join(stashDir, '2026-11');
      const postDir = path.join(stashDir, 'posts', id);
      fs.mkdirSync(relDir, {recursive: true});
      fs.mkdirSync(postDir, {recursive: true});
      const relPath = `2026-11/${id}.txt`;
      fs.writeFileSync(path.join(stashDir, relPath), `Raw archive text ${id}`);
      const coverPath = `posts/${id}/cover.png`;
      await sharp({
        create: {width: 400, height: 300, channels: 3, background: {r: 50, g: 90, b: 140}},
      })
        .png()
        .toFile(path.join(stashDir, coverPath));
      const videoPath = `posts/${id}/video.mp4`;
      fs.writeFileSync(path.join(stashDir, videoPath), Buffer.from('fake-mp4-bytes'));
      const postPath = `posts/${id}/post.json`;
      const textPath = `posts/${id}/original.txt`;
      fs.writeFileSync(path.join(stashDir, textPath), `Original body ${id}`);
      fs.writeFileSync(
        path.join(stashDir, postPath),
        JSON.stringify({
          platform: 'x',
          id,
          url: `https://x.com/tester/status/${id}`,
          title: `Post ${id}`,
          text: `Body ${id}`,
          author: {name: 'Tester', handle: 'tester'},
          publishedAt: clock - 3600_000,
          capturedAt: clock,
          media: [
            {kind: 'image', url: 'https://example.com/c.png', localPath: coverPath},
            {kind: 'video', url: 'https://example.com/v.mp4', localPath: videoPath},
          ],
          links: [],
          coverage: 'full',
          usedBackend: 'test',
          timingMs: 1,
        }),
      );
      return {
        id,
        t: 'text',
        kind: '灵感',
        media: 'text',
        text: `Body ${id}`,
        relPath,
        at: clock,
        fingerprint: `fp-${id}`,
        collection: {
          url: `https://x.com/tester/status/${id}`,
          platform: 'x',
          authorName: 'Tester',
          postPath,
          postTextPath: textPath,
          thumbnailPath: coverPath,
          captureStatus: 'saved',
          revision: 1,
        },
      };
    };

    const seed = [
      await makeFixture('keep-1'),
      await makeFixture('restore-1'),
      await makeFixture('expire-1'),
      await makeFixture('manual-purge-1'),
    ];
    fs.writeFileSync(path.join(stashDir, 'index.json'), JSON.stringify(seed));

    const stash = createStashRuntime({
      baseDir: stashDir,
      onEntry() {},
      onStatus() {},
    });
    const service = new ResourceCollectionService({
      metaCachePath,
      now: () => clock,
      onPurge: id => thumbCache.evict?.(id),
      stash: () => stash,
      projects: () => [],
      attach() {},
      analyze: async () => ({ok: false}),
      capturePost: async () => {
        throw new Error('unexpected capture');
      },
      fetchMedia: async () => new Response(''),
    } as never);

    await (service as unknown as {ensurePostMeta(): Promise<void>}).ensurePostMeta();
    await thumbCache.warm(stashDir, service.list() as unknown as Array<Record<string, unknown>>);
    assert.equal(fs.readdirSync(thumbDir).length, 4, 'All 4 thumbnails should be warmed');

    // 1. Move 3 items to Trash — local files must stay intact, items hidden from normal Library
    const svc = service as unknown as {
      trash(id: string): CollectedResource;
      restore(id: string): CollectedResource;
      purge(id: string): {ok: boolean; id: string};
      purgeExpiredTrash(nowMs?: number): string[];
      query(opts?: Record<string, unknown>): {
        items: CollectedResource[];
        totalCount: number;
        trashCount: number;
      };
    };

    svc.trash('restore-1');
    svc.trash('expire-1');
    svc.trash('manual-purge-1');

    const libAfterTrash = svc.query({});
    assert.deepEqual(libAfterTrash.items.map(i => i.id), ['keep-1']);
    assert.equal(libAfterTrash.totalCount, 1);
    assert.equal(libAfterTrash.trashCount, 3);
    assert.equal(service.search('restore-1').length, 0, 'Trashed items must be excluded from search');
    assert.ok(fs.existsSync(path.join(stashDir, 'posts', 'expire-1', 'video.mp4')), 'Soft delete must keep local files');

    const trashView = svc.query({scope: 'trash'});
    assert.equal(trashView.items.length, 3);
    assert.equal(trashView.trashCount, 3);

    // 2. Restore restore-1 — returns cleanly to Library with files untouched
    svc.restore('restore-1');
    const libAfterRestore = svc.query({});
    assert.equal(libAfterRestore.totalCount, 2);
    assert.equal(libAfterRestore.trashCount, 2);
    assert.ok(fs.existsSync(path.join(stashDir, 'posts', 'restore-1', 'video.mp4')));

    // 3. Manual permanent purge of manual-purge-1 removes index entry + relPath + posts dir + thumb
    const purgedManual = svc.purge('manual-purge-1');
    assert.equal(purgedManual.ok, true);
    assert.equal(stash.get('manual-purge-1'), null);
    assert.equal(fs.existsSync(path.join(stashDir, 'posts', 'manual-purge-1')), false);
    assert.equal(fs.existsSync(path.join(stashDir, '2026-11', 'manual-purge-1.txt')), false);

    // 4. Advance clock 23h 59m — expire-1 must STILL be recoverable
    clock += 24 * 60 * 60 * 1000 - 60_000;
    assert.deepEqual(svc.purgeExpiredTrash(), []);
    assert.ok(fs.existsSync(path.join(stashDir, 'posts', 'expire-1', 'video.mp4')));
    assert.equal(svc.query({scope: 'trash'}).items.length, 1);

    // 5. Advance clock past 24h (+2m) — expire-1 must be permanently purged from index, disk, meta cache, and thumbs
    clock += 120_000;
    const afterExpiry = svc.query({scope: 'trash'});
    assert.equal(afterExpiry.items.length, 0, 'Expired trash item must auto-purge after 24h');
    assert.equal(afterExpiry.trashCount, 0);
    assert.equal(stash.get('expire-1'), null, 'Expired item must be removed from stash index');
    assert.equal(fs.existsSync(path.join(stashDir, 'posts', 'expire-1')), false, 'posts/<id> directory and media must be deleted');
    assert.equal(fs.existsSync(path.join(stashDir, '2026-11', 'expire-1.txt')), false, 'relPath artifact file must be deleted');
    assert.equal(fs.readdirSync(thumbDir).length, 2, 'Purged items must also evict their cached thumbnails');

    // Non-trashed items remain completely untouched!
    assert.ok(fs.existsSync(path.join(stashDir, 'posts', 'keep-1', 'video.mp4')));
    assert.ok(fs.existsSync(path.join(stashDir, 'posts', 'restore-1', 'video.mp4')));
  } finally {
    fs.rmSync(stashDir, {recursive: true, force: true});
    fs.rmSync(cacheDir, {recursive: true, force: true});
    fs.rmSync(thumbDir, {recursive: true, force: true});
  }
});

test('ResourceCollectionService builds sidecar post-meta index for publishedAt and supports multi-mode sorting with zero repeat disk reads', async () => {
  const stashDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-postmeta-stash-'));
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-postmeta-cache-'));
  const metaCachePath = path.join(cacheDir, 'resource-post-meta.index.json');
  try {
    const mkPost = (
      id: string,
      opts: {
        platform: string;
        author: string;
        handle: string;
        publishedAt: number;
        capturedAt: number;
        text: string;
        mediaCount: number;
      },
    ) => {
      const pDir = path.join(stashDir, 'posts', id);
      fs.mkdirSync(pDir, {recursive: true});
      const postPath = `posts/${id}/post.json`;
      fs.writeFileSync(
        path.join(stashDir, postPath),
        JSON.stringify({
          platform: opts.platform,
          id,
          url: `https://x.com/${opts.handle}/status/${id}`,
          title: opts.text.slice(0, 40),
          text: opts.text,
          author: {name: opts.author, handle: opts.handle},
          publishedAt: opts.publishedAt,
          capturedAt: opts.capturedAt,
          media: Array.from({length: opts.mediaCount}, (_, k) => ({
            kind: k === 0 && opts.platform === 'douyin' ? 'video' : 'image',
            url: `https://example.com/${id}/${k}.jpg`,
            localPath: `posts/${id}/${k}.jpg`,
          })),
          links: [],
          coverage: 'full',
          usedBackend: 'test',
          timingMs: 1,
        }),
      );
      return {
        id,
        t: 'text',
        kind: '灵感',
        media: 'text',
        text: opts.text.slice(0, 50),
        relPath: `2026-11/${id}.txt`,
        at: opts.capturedAt,
        fingerprint: `fp-${id}`,
        collection: {
          url: `https://x.com/${opts.handle}/status/${id}`,
          platform: opts.platform,
          authorName: opts.author,
          postPath,
          captureStatus: 'saved',
          revision: 1,
        },
      };
    };

    const seed = [
      mkPost('p-old', {
        platform: 'xiaohongshu',
        author: 'Zara',
        handle: 'zara',
        publishedAt: Date.UTC(2022, 0, 10, 8, 0),
        capturedAt: Date.UTC(2026, 10, 28, 12, 0),
        text: 'Long deep technical essay '.repeat(30),
        mediaCount: 1,
      }),
      mkPost('p-mid', {
        platform: 'douyin',
        author: 'Alice',
        handle: 'alice',
        publishedAt: Date.UTC(2024, 5, 15, 14, 30),
        capturedAt: Date.UTC(2026, 10, 28, 10, 0),
        text: 'Medium video clip note',
        mediaCount: 5,
      }),
      mkPost('p-new', {
        platform: 'x',
        author: 'Bob',
        handle: 'bob_dev',
        publishedAt: Date.UTC(2026, 10, 27, 11, 24),
        capturedAt: Date.UTC(2026, 10, 28, 8, 0),
        text: 'Fresh tweet today',
        mediaCount: 2,
      }),
      {
        id: 'p-undated',
        t: 'text',
        kind: '灵感',
        media: 'text',
        text: 'Local undated note',
        relPath: '2026-11/p-undated.txt',
        at: Date.UTC(2026, 10, 28, 13, 0),
        fingerprint: 'fp-undated',
      },
    ];
    fs.writeFileSync(path.join(stashDir, 'index.json'), JSON.stringify(seed));

    const stash1 = createStashRuntime({
      baseDir: stashDir,
      onEntry() {},
      onStatus() {},
    });
    const service1 = new ResourceCollectionService({
      metaCachePath,
      stash: () => stash1,
      projects: () => [],
      attach() {},
      analyze: async () => ({ok: false}),
      capturePost: async () => {
        throw new Error('unexpected capture');
      },
      fetchMedia: async () => new Response(''),
    } as never);

    await (service1 as unknown as {ensurePostMeta(): Promise<void>}).ensurePostMeta();
    assert.ok(fs.existsSync(metaCachePath), 'Sidecar resource-post-meta.index.json must be written outside stashDir');

    const pubDesc = service1.query({sort: 'published-desc' as never});
    assert.deepEqual(
      pubDesc.items.map(i => i.id),
      ['p-new', 'p-mid', 'p-old', 'p-undated'],
      'published-desc must order newest published first and place undated entries after',
    );
    const pubAsc = service1.query({sort: 'published-asc' as never});
    assert.deepEqual(
      pubAsc.items.map(i => i.id),
      ['p-old', 'p-mid', 'p-new', 'p-undated'],
      'published-asc must order oldest published first and keep undated entries at end',
    );
    const capDesc = service1.query({sort: 'captured-desc' as never});
    assert.deepEqual(
      capDesc.items.map(i => i.id),
      ['p-undated', 'p-old', 'p-mid', 'p-new'],
      'captured-desc must order by saved/capturedAt descending',
    );
    const capAsc = service1.query({sort: 'captured-asc' as never});
    assert.deepEqual(
      capAsc.items.map(i => i.id),
      ['p-new', 'p-mid', 'p-old', 'p-undated'],
      'captured-asc must order by saved/capturedAt ascending',
    );
    const byAuthor = service1.query({sort: 'author-asc' as never});
    assert.deepEqual(
      byAuthor.items.map(i => i.id),
      ['p-mid', 'p-new', 'p-old', 'p-undated'],
      'author-asc must sort alphabetically by author name with anonymous last',
    );
    const byLength = service1.query({sort: 'length-desc' as never});
    assert.equal(byLength.items[0].id, 'p-old', 'length-desc must rank longest post first');
    const byMedia = service1.query({sort: 'media-desc' as never});
    assert.equal(byMedia.items[0].id, 'p-mid', 'media-desc must rank highest media count first');

    // Cold reconstruction reads sidecar index with ZERO post.json disk reads
    const stash2 = createStashRuntime({
      baseDir: stashDir,
      onEntry() {},
      onStatus() {},
    });
    const service2 = new ResourceCollectionService({
      metaCachePath,
      stash: () => stash2,
      projects: () => [],
      attach() {},
      analyze: async () => ({ok: false}),
      capturePost: async () => {
        throw new Error('unexpected capture');
      },
      fetchMedia: async () => new Response(''),
    } as never);
    let postJsonReads = 0;
    const origReadSync = fs.readFileSync;
    fs.readFileSync = ((target: fs.PathOrFileDescriptor, opts?: unknown) => {
      if (String(target).endsWith('post.json')) {
        postJsonReads += 1;
      }
      return origReadSync.call(fs, target, opts as never);
    }) as typeof fs.readFileSync;
    try {
      await (service2 as unknown as {ensurePostMeta(): Promise<void>}).ensurePostMeta();
      const coldResult = service2.query({sort: 'published-asc' as never});
      assert.deepEqual(
        coldResult.items.map(i => i.id),
        ['p-old', 'p-mid', 'p-new', 'p-undated'],
      );
      assert.equal(postJsonReads, 0, 'Cold query with warm sidecar index must not read post.json files');
    } finally {
      fs.readFileSync = origReadSync;
    }
  } finally {
    fs.rmSync(stashDir, {recursive: true, force: true});
    fs.rmSync(cacheDir, {recursive: true, force: true});
  }
});

test('Resources UI allows native text selection/copy, local-only video playback via CSP, and exact Open Source navigation', async () => {
  const studioHtml = fs.readFileSync(
    path.resolve('electron/renderer/studio.html'),
    'utf8',
  );
  assert.match(
    studioHtml,
    /media-src\s+'self'\s+file:\s+blob:\s+data:/,
    'studio.html CSP must allow file: local video playback while blocking remote http/https media',
  );
  assert.doesNotMatch(
    studioHtml,
    /media-src[^;]*https?:/,
    'studio.html CSP media-src must not permit remote web video streaming',
  );

  const rlCss = fs.readFileSync(
    path.resolve('electron/renderer/resource_library.css'),
    'utf8',
  );
  assert.match(
    rlCss,
    /\.rl-reader-body[\s\S]*?user-select:\s*text/,
    'Resource reader body must allow native text selection',
  );
  assert.match(
    rlCss,
    /\.rl-xpost-prose[\s\S]*?\.rl-card-title[\s\S]*?user-select:\s*text/,
    'Resource post prose and card text must allow native text selection',
  );

  const rlTs = fs.readFileSync(
    path.resolve('electron/renderer/resource_library.ts'),
    'utf8',
  );
  assert.match(
    rlTs,
    /function isLocalMediaUrl[\s\S]*?\^file:/,
    'Resource detail must strictly require file: local URLs for video playback',
  );
  assert.match(
    rlTs,
    /savedBrowserUrl\s*=\s*targetUrl;[\s\S]*?lastBrowserKey\s*=\s*key;[\s\S]*?render\(\);/,
    'browse() must update savedBrowserUrl and lastBrowserKey before render() so Open Source never races back to X homepage',
  );
  assert.match(
    rlTs,
    /window\.getSelection\(\)\?\.toString\(\)\.trim\(\)/,
    'Card click handler must not open a card while user is selecting text to copy',
  );

  const {attachChatImageMenu} = await import('../electron/chat_image_menu');
  const popups: Array<Array<{label?: string; role?: string}>> = [];
  let ctxListener: ((event: unknown, params: Record<string, unknown>) => void) | null =
    null;
  const fakeWindow = {
    webContents: {
      on(event: string, fn: (e: unknown, p: Record<string, unknown>) => void) {
        if (event === 'context-menu') {
          ctxListener = fn;
        }
      },
      copyImageAt() {},
    },
  };
  attachChatImageMenu(
    fakeWindow as never,
    {
      buildFromTemplate(template: Array<{label?: string; role?: string}>) {
        return {
          popup() {
            popups.push(template);
          },
        };
      },
    } as never,
  );
  assert.ok(ctxListener);
  ctxListener!({}, {mediaType: 'none', hasImageContents: false, selectionText: 'hello world', isEditable: false});
  assert.equal(popups.length, 1);
  assert.equal(popups[0].some(item => item.role === 'copy'), true);
});

test('Resource Markdown export generates Agent-ready single/batch .md files and folder INDEX.md with local media paths', async () => {
  const {
    formatSingleResourceMarkdown,
    formatBatchResourceMarkdown,
    exportResourcesToFolder,
    suggestedResourceMarkdownFilename,
  } = await import('../electron/resource_markdown_export');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-md-export-'));
  const exportDir = path.join(dir, 'exported');
  try {
    const mediaDir = path.join(dir, 'posts', 'p1');
    fs.mkdirSync(mediaDir, {recursive: true});
    const vidFile = path.join(mediaDir, '1.mp4');
    const imgFile = path.join(mediaDir, '2.jpg');
    fs.writeFileSync(vidFile, Buffer.alloc(2048, 1));
    fs.writeFileSync(imgFile, Buffer.alloc(1024, 2));

    const entry1 = {
      item: {
        id: 'p1',
        capturedAt: Date.parse('2026-12-02T10:00:00Z'),
        time: '10:00',
        app: 'X',
        media: 'text',
        desc: 'Multi-agent Kanban design',
        text: 'Body text',
        collection: {
          title: 'Multi-agent Kanban design',
          url: 'https://x.com/flohoeller/status/2126623827136500184',
          authorName: 'Flo',
          tags: ['UI', 'Agent'],
        },
      } as CollectedResource,
      post: {
        platform: 'x' as const,
        id: '2126623827136500184',
        url: 'https://x.com/flohoeller/status/2126623827136500184',
        title: 'Multi-agent Kanban design',
        text: '## Swimlanes\n\nAgent Run / Handoffs screen',
        author: {name: 'Flo', handle: '@flohoeller'},
        publishedAt: Date.parse('2026-11-28T09:00:00Z'),
        capturedAt: Date.parse('2026-12-02T10:00:00Z'),
        media: [
          {kind: 'video' as const, url: 'https://video.twimg.com/1.mp4', localPath: 'posts/p1/1.mp4', bytes: 2048},
          {kind: 'image' as const, url: 'https://pbs.twimg.com/2.jpg', localPath: 'posts/p1/2.jpg', bytes: 1024},
        ],
        links: ['https://example.com/spec'],
        coverage: 'Full',
        usedBackend: 'mp.embedded_browser.x',
        timingMs: 10,
      },
    };
    const entry2 = {
      item: {
        id: 'p2',
        capturedAt: Date.parse('2026-12-02T11:00:00Z'),
        time: '11:00',
        app: 'RedNote',
        media: 'text',
        desc: '设计系统笔记',
        text: '思源宋体与衬线排版笔记',
        collection: {
          title: '设计系统笔记',
          url: 'https://www.xiaohongshu.com/explore/abc123',
          authorName: '设计师小王',
        },
      } as CollectedResource,
      post: null,
    };

    const single = formatSingleResourceMarkdown(entry1, dir);
    assert.match(single, /^---\n[\s\S]*source_url: "https:\/\/x\.com\/flohoeller\/status\/2126623827136500184"/);
    assert.match(single, /## Swimlanes/);
    assert.match(single, /## Local Media/);
    assert.ok(single.includes(vidFile), 'Single MD must include absolute local video path');
    assert.ok(single.includes(imgFile), 'Single MD must include absolute local image path');
    assert.match(suggestedResourceMarkdownFilename(entry1.item, entry1.post), /^2026-11-28_flohoeller_.*\.md$/);

    const batch = formatBatchResourceMarkdown([entry1, entry2], dir);
    assert.match(batch, /# Learning harness Resource Export \(2 items\)/);
    assert.match(batch, /## Contents/);
    assert.match(batch, /Multi-agent Kanban design/);
    assert.match(batch, /设计系统笔记/);

    const folderRes = exportResourcesToFolder([entry1, entry2], dir, exportDir);
    assert.equal(folderRes.files.length, 2);
    assert.ok(fs.existsSync(folderRes.indexFile));
    const indexMd = fs.readFileSync(folderRes.indexFile, 'utf8');
    assert.match(indexMd, /Multi-agent Kanban design/);
    assert.match(indexMd, /设计系统笔记/);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('Resources redesign removes Study Focus & Reader drawer, uses authentic icons, serif typography, MD rendering, and batch export', async () => {
  const rlTs = fs.readFileSync(
    path.resolve('electron/renderer/resource_library.ts'),
    'utf8',
  );
  const rlCss = fs.readFileSync(
    path.resolve('electron/renderer/resource_library.css'),
    'utf8',
  );
  assert.doesNotMatch(rlTs, /data-rl-goal-strip/, 'Study Focus bar must be removed');
  assert.doesNotMatch(rlTs, /rl-reader-drawer/, 'Bottom Notes/project drawer in Reader must be removed');
  assert.ok(rlTs.includes('src="assets/platforms/${key}.png"'), 'Brand images must render independently of SVG stroke styles');
  for (const platform of ['xiaohongshu', 'x', 'douyin', 'wechat']) {
    const icon = await sharp(path.join(ROOT, 'electron/renderer/assets/platforms', platform + '.png')).metadata();
    assert.equal(icon.format, 'png');
    assert.ok(icon.width >= 32 && icon.height >= 32, platform + ' must cover a 16px icon at double density');
  }
  assert.match(rlTs, /rl-typo-quote/, 'Text-only cards must render middle snippet quote');
  assert.match(rlTs, /renderResourceMarkdownHtml/, 'Reader must render Markdown prose');
  assert.match(rlTs, /data-rl-batch-toggle/, 'Library must expose Batch Management toggle');
  assert.match(rlTs, /data-rl-batch-bar/, 'Library must expose floating Batch Export bar');
  assert.match(
    rlCss,
    /--rl-font-serif:[\s\S]*"Anthropic Serif"[\s\S]*"Noto Serif SC"/,
    'Resources CSS must use Anthropic Serif + Noto Serif SC (思源宋体)',
  );
});
