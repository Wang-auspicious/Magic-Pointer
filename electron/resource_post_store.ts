import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {join, relative, resolve, sep} from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {atomicWriteFileSync} from './atomic_write';
import {projectPath} from './project_inspector';
import type {PostMedia, ResourcePost} from './resource_post';

export interface MediaDownloadProgress {
  mediaIndex: number;
  mediaTotal: number;
  kind: PostMedia['kind'];
  loadedBytes: number;
  totalBytes: number;
  deltaBytes: number;
}

/**
 * Detects proprietary MP4 video sample entries (ByteDance ByteVC2 `bvc2`) that
 * cannot be decoded by Chromium/Electron, standard FFmpeg, or Gemini/Antigravity.
 */
export function detectUnsupportedMp4Codec(filePath: string): string | null {
  try {
    const stat = statSync(filePath);
    if (!stat.size) {
      return null;
    }
    const windowBytes = 256 * 1024;
    const headLen = Math.min(stat.size, windowBytes);
    const tailLen = stat.size > windowBytes ? Math.min(stat.size - headLen, windowBytes) : 0;
    const fd = openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(headLen);
      readSync(fd, head, 0, headLen, 0);
      let combined = head;
      if (tailLen > 0) {
        const tail = Buffer.alloc(tailLen);
        readSync(fd, tail, 0, tailLen, stat.size - tailLen);
        combined = Buffer.concat([head, tail]);
      }
      const hasStandard =
        combined.includes(Buffer.from('avc1', 'latin1')) ||
        combined.includes(Buffer.from('hvc1', 'latin1')) ||
        combined.includes(Buffer.from('hev1', 'latin1')) ||
        combined.includes(Buffer.from('av01', 'latin1'));
      if (!hasStandard && combined.includes(Buffer.from('bvc2', 'latin1'))) {
        return 'bvc2';
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
  return null;
}

export function removeResourcePost(folder: string, resourceId: string): void {
  const root = resolve(folder, 'posts');
  const directory = resolve(root, resourceId);
  if (!directory.startsWith(root + sep)) {
    throw new Error('Invalid post directory.');
  }
  rmSync(directory, {recursive: true, force: true});
}

export class ResourcePostStore {
  constructor(
    private readonly folder: string,
    private readonly fetchAsset: (
      url: string,
      init?: RequestInit,
    ) => Promise<Response>,
  ) {}

  read(path: string): ResourcePost {
    return JSON.parse(
      readFileSync(projectPath(this.folder, path), 'utf8'),
    ) as ResourcePost;
  }

  async save(
    resourceId: string,
    post: ResourcePost,
    onRetained?: (saved: {path: string; textPath: string}) => void,
    onProgress?: (event: MediaDownloadProgress) => void,
  ): Promise<{path: string; textPath: string; post: ResourcePost}> {
    const directory = projectPath(this.folder, join('posts', resourceId));
    mkdirSync(directory, {recursive: true});
    const file = join(directory, 'post.json');
    const textFile = join(directory, 'original.txt');
    const persist = () => {
      atomicWriteFileSync(file, JSON.stringify(post));
    };
    persist();
    writeFileSync(
      textFile,
      [
        post.title,
        post.author.name,
        post.url,
        post.text,
        ...post.links,
        `Capture coverage: ${post.coverage}`,
      ].join('\n\n'),
      'utf8',
    );
    onRetained?.({
      path: relative(this.folder, file),
      textPath: relative(this.folder, textFile),
    });
    const mediaTotal = post.media.length;
    for (const [index, media] of post.media.entries()) {
      const existingFile = media.localPath
        ? projectPath(this.folder, media.localPath)
        : '';
      if (
        existingFile &&
        existsSync(existingFile) &&
        statSync(existingFile).size > 0 &&
        !(
          existingFile.toLowerCase().endsWith('.mp4') &&
          detectUnsupportedMp4Codec(existingFile)
        )
      ) {
        continue;
      }
      try {
        await this.downloadMedia(
          media,
          post.url,
          directory,
          index,
          mediaTotal,
          onProgress,
        );
        delete media.error;
      } catch (error) {
        media.error = error instanceof Error ? error.message : String(error);
        delete media.localPath;
        delete media.bytes;
      }
      persist();
    }
    return {
      path: relative(this.folder, file),
      textPath: relative(this.folder, textFile),
      post,
    };
  }

  private async downloadMedia(
    media: PostMedia,
    referrer: string,
    directory: string,
    index: number,
    mediaTotal: number,
    onProgress?: (event: MediaDownloadProgress) => void,
  ): Promise<void> {
    const {url, fallbackUrls = []} = media;
    const candidates = new Set([url, ...fallbackUrls]);
    let failure: unknown;
    for (const candidate of candidates) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await this.download(
            media,
            candidate,
            referrer,
            directory,
            index,
            mediaTotal,
            onProgress,
          );
          return;
        } catch (error) {
          failure = error;
          const retryable =
            /ERR_CONTENT_LENGTH_MISMATCH|HTTP 50[24]|ECONNRESET|ERR_CONNECTION_RESET|ETIMEDOUT|fetch failed/i.test(
              String(error),
            );
          if (!retryable) {
            break;
          }
          if (attempt === 0) {
            await new Promise(resolve => setTimeout(resolve, 400));
          }
        }
      }
    }
    throw failure;
  }

  private async download(
    media: PostMedia,
    url: string,
    referrer: string,
    directory: string,
    index: number,
    mediaTotal: number,
    onProgress?: (event: MediaDownloadProgress) => void,
  ): Promise<void> {
    const response = await this.fetchAsset(url, {
      referrer,
      signal: AbortSignal.timeout(media.kind === 'video' ? 900000 : 30000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Media download HTTP ${response.status}.`);
    }
    const mime = (response.headers.get('content-type') || '')
      .split(';')[0]
      .toLowerCase();
    if (
      !response.body ||
      !(
        mime.startsWith(media.kind + '/') ||
        (media.kind === 'video' && mime.startsWith('audio/') &&
          !/^https?:\/\/(?:[^/]+\.)?douyin\.com\/video\//i.test(referrer)) ||
        mime === 'application/octet-stream' ||
        mime === 'binary/octet-stream'
      )
    ) {
      await response.body?.cancel();
      throw new Error(`Unexpected media content type: ${mime || 'missing'}.`);
    }
    const extensions: Record<string, string> = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'image/avif': '.avif',
      'video/mp4': '.mp4',
      'video/webm': '.webm',
      'audio/mpeg': '.mp3',
      'audio/mp4': '.m4a',
      'audio/aac': '.aac',
      'audio/wav': '.wav',
      'audio/x-wav': '.wav',
      'audio/ogg': '.ogg',
    };
    const extension =
      extensions[mime] ||
      (media.kind === 'video'
        ? '.mp4'
        : media.kind === 'audio'
          ? '.mp3'
          : '.jpg');
    const file = join(directory, `${index + 1}${extension}`);
    const totalBytes = Math.max(
      0,
      Number(response.headers.get('content-length') || 0) || 0,
    );
    let bytes = 0;
    let reportedBytes = 0;
    let lastEmitAt = 0;
    const limit = (media.kind === 'video' ? 2048 : 64) * 1024 * 1024;
    if (totalBytes > limit) {
      await response.body.cancel();
      throw new Error(`Media exceeds the ${limit / 1024 / 1024} MiB local download limit.`);
    }
    const emitProgress = (force = false) => {
      if (!onProgress) {
        return;
      }
      const now = Date.now();
      if (!force && now - lastEmitAt < 150) {
        return;
      }
      const deltaBytes = bytes - reportedBytes;
      reportedBytes = bytes;
      lastEmitAt = now;
      onProgress({
        mediaIndex: index + 1,
        mediaTotal,
        kind: media.kind,
        loadedBytes: bytes,
        totalBytes,
        deltaBytes,
      });
    };
    emitProgress(true);
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        emitProgress(false);
        callback(
          bytes > limit
            ? new Error(
                `Media exceeds the ${limit / 1024 / 1024} MiB local download limit.`,
              )
            : null,
          chunk,
        );
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(
          response.body as import('node:stream/web').ReadableStream,
        ),
        meter,
        createWriteStream(file + '.part'),
      );
      if (!bytes) {
        throw new Error('The media response contained no file data.');
      }
      if (totalBytes && bytes !== totalBytes && !response.headers.get('content-encoding')) {
        throw new Error('ERR_CONTENT_LENGTH_MISMATCH');
      }
      if (extension === '.mp4') {
        const unsupported = detectUnsupportedMp4Codec(file + '.part');
        if (unsupported) {
          throw new Error(
            `unsupported_video_codec:${unsupported}`,
          );
        }
      }
      emitProgress(true);
      renameSync(file + '.part', file);
    } catch (error) {
      rmSync(file + '.part', {force: true});
      throw error;
    }
    media.localPath = relative(this.folder, file);
    media.bytes = bytes;
  }
}
