import {mkdirSync, rmSync, statSync} from 'node:fs';
import {rename, stat} from 'node:fs/promises';
import {basename, dirname, extname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import sharp from 'sharp';
import {readProjectPreview, type ProjectFilePreview} from './project_inspector';
import type {CollectedResource} from './resource_collection_contract';

export type ResourcePreview =
  | ProjectFilePreview
  | {
      kind: 'video';
      url: string;
      name: string;
      truncated: false;
    }
  | {
      kind: 'audio';
      url: string;
      name: string;
      truncated: false;
    };

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.avif',
  '.ico',
  '.svg',
]);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.aac',
  '.flac',
  '.opus',
]);

export function resourceThumbnailUrl(
  baseDir: string,
  item: CollectedResource,
): string | undefined {
  if (item.collection?.thumbnailPath) {
    return pathToFileURL(resolve(baseDir, item.collection.thumbnailPath)).href;
  }
  return IMAGE_EXTENSIONS.has(extname(item.relPath).toLowerCase())
    ? pathToFileURL(resolve(baseDir, item.relPath)).href
    : undefined;
}

export async function readResourcePreview(
  filePath: string,
): Promise<ResourcePreview> {
  const extension = extname(filePath).toLowerCase();
  if (VIDEO_EXTENSIONS.has(extension) || AUDIO_EXTENSIONS.has(extension)) {
    if (!(await stat(filePath)).isFile()) {
      throw new Error('Choose a file to preview.');
    }
    return {
      kind: VIDEO_EXTENSIONS.has(extension) ? 'video' : 'audio',
      url: pathToFileURL(filePath).href,
      name: basename(filePath),
      truncated: false,
    };
  }
  return readProjectPreview(dirname(filePath), basename(filePath));
}

const CACHEABLE_THUMB_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
  '.avif',
]);

export interface ThumbnailCache {
  resolveUrl(stashBaseDir: string, item: CollectedResource): string | undefined;
  warm(stashBaseDir: string, items: readonly CollectedResource[]): Promise<void>;
  evict(id: string): void;
}

function safeThumbName(id: string): string {
  const cleaned = String(id || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_');
  return `${cleaned || 'item'}.webp`;
}

function sourceImagePath(
  stashBaseDir: string,
  item: CollectedResource,
): string | undefined {
  const rel = item.collection?.thumbnailPath || item.relPath;
  if (!rel) {
    return undefined;
  }
  const ext = extname(rel).toLowerCase();
  if (!CACHEABLE_THUMB_EXTENSIONS.has(ext)) {
    return undefined;
  }
  return resolve(stashBaseDir, rel);
}

export function createThumbnailCache(cacheDir: string): ThumbnailCache {
  const readyUrls = new Map<string, string>();
  const inflight = new Map<string, Promise<void>>();
  let dirReady = false;

  function ensureCacheDir(): void {
    if (!dirReady) {
      mkdirSync(cacheDir, {recursive: true});
      dirReady = true;
    }
  }

  function cacheFileFor(item: CollectedResource): string {
    return join(cacheDir, safeThumbName(item.id));
  }

  function resolveUrl(
    stashBaseDir: string,
    item: CollectedResource,
  ): string | undefined {
    const cached = readyUrls.get(item.id);
    if (cached) {
      return cached;
    }
    const srcPath = sourceImagePath(stashBaseDir, item);
    if (srcPath) {
      const target = cacheFileFor(item);
      try {
        const targetStat = statSync(target);
        if (targetStat.isFile() && targetStat.size > 0) {
          const href = pathToFileURL(target).href;
          readyUrls.set(item.id, href);
          return href;
        }
      } catch {
        // Not cached yet; fall through to original URL while warm() generates it.
      }
    }
    return resourceThumbnailUrl(stashBaseDir, item);
  }

  async function generateOne(
    stashBaseDir: string,
    item: CollectedResource,
  ): Promise<void> {
    if (readyUrls.has(item.id)) {
      return;
    }
    const srcPath = sourceImagePath(stashBaseDir, item);
    if (!srcPath) {
      return;
    }
    const target = cacheFileFor(item);
    try {
      const targetStat = statSync(target);
      if (targetStat.isFile() && targetStat.size > 0) {
        readyUrls.set(item.id, pathToFileURL(target).href);
        return;
      }
    } catch {
      // Cache miss.
    }
    const pending = inflight.get(item.id);
    if (pending) {
      return pending;
    }
    const task = (async () => {
      try {
        ensureCacheDir();
        const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
        await sharp(srcPath)
          .rotate()
          .resize({width: 480, withoutEnlargement: true})
          .webp({quality: 78})
          .toFile(tmp);
        await rename(tmp, target);
        readyUrls.set(item.id, pathToFileURL(target).href);
      } catch {
        // Broken/unsupported image falls back cleanly to original URL.
      } finally {
        inflight.delete(item.id);
      }
    })();
    inflight.set(item.id, task);
    return task;
  }

  async function warm(
    stashBaseDir: string,
    items: readonly CollectedResource[],
  ): Promise<void> {
    const queue = items.slice(0, 60);
    const concurrency = 4;
    let cursor = 0;
    const workers = Array.from({length: Math.min(concurrency, queue.length)}, async () => {
      while (cursor < queue.length) {
        const next = queue[cursor];
        cursor += 1;
        await generateOne(stashBaseDir, next);
      }
    });
    await Promise.all(workers);
  }

  function evict(id: string): void {
    const key = String(id || '').trim();
    if (!key) {
      return;
    }
    readyUrls.delete(key);
    try {
      rmSync(join(cacheDir, safeThumbName(key)), {force: true});
    } catch {
      // Missing thumbnail file is safe to ignore.
    }
  }

  return {resolveUrl, warm, evict};
}
