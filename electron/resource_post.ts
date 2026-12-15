export type ResourcePlatform = 'x' | 'douyin' | 'xiaohongshu' | 'wechat' | 'web';

export interface PostMedia {
  kind: 'image' | 'video' | 'audio';
  fallbackUrls?: string[];
  url: string;
  width?: number;
  height?: number;
  localPath?: string;
  localUrl?: string;
  error?: string;
  bytes?: number;
}

export interface ResourcePost {
  platform: ResourcePlatform;
  id: string;
  url: string;
  title: string;
  text: string;
  author: {name: string; handle?: string; url?: string};
  publishedAt?: number;
  capturedAt: number;
  media: PostMedia[];
  links: string[];
  coverage: string;
  usedBackend: string;
  timingMs: number;
}

export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function parseSharedLinks(input: string): string[] {
  const matches =
    input.match(/https?:\/\/[^\s<>"'，。！？；、（）【】]+/g) || [];
  return [
    ...new Set(
      matches
        .map(value => value.replace(/[),.;!?]+$/, ''))
        .filter(value => {
          try {
            return Boolean(new URL(value).hostname);
          } catch {
            return false;
          }
        }),
    ),
  ];
}

export function postPlatform(url: string): ResourcePlatform {
  const host = new URL(url).hostname.toLowerCase();
  if (
    [
      'x.com',
      'www.x.com',
      'twitter.com',
      'www.twitter.com',
      'mobile.twitter.com',
    ].includes(host)
  ) {
    return 'x';
  }
  if (
    host === 'xiaohongshu.com' ||
    host.endsWith('.xiaohongshu.com') ||
    host === 'xhslink.com' ||
    host.endsWith('.xhslink.com')
  ) {
    return 'xiaohongshu';
  }
  if (host === 'douyin.com' || host.endsWith('.douyin.com')) {
    return 'douyin';
  }
  if (host === 'mp.weixin.qq.com' || host.endsWith('.mp.weixin.qq.com')) {
    return 'wechat';
  }
  return 'web';
}

export function socialPostIdentity(url: string): string {
  const parsed = new URL(url);
  const platform = postPlatform(url);
  const path = parsed.pathname;
  if (platform === 'wechat') {
    const shortId = /\/s\/([A-Za-z0-9_-]+)/.exec(path)?.[1];
    if (shortId) {
      return `wechat:${shortId}`;
    }
    const biz = parsed.searchParams.get('__biz');
    const mid = parsed.searchParams.get('mid');
    const idx = parsed.searchParams.get('idx') || '1';
    if (biz && mid) {
      return `wechat:${biz}_${mid}_${idx}`;
    }
    return url;
  }
  const id =
    platform === 'x'
      ? /\/status\/(\d+)/.exec(path)?.[1]
      : platform === 'xiaohongshu'
        ? /\/(?:explore|search_result|note|discovery\/item|user\/profile\/[^/]+)\/([\da-f]+)(?:\/|$)/i.exec(
            path,
          )?.[1]
        : platform === 'douyin'
          ? /\/(?:video|note)\/(\d+)(?:\/|$)/.exec(path)?.[1]
          : undefined;
  return id ? `${platform}:${id}` : url;
}

// Hydration contains JSON with bare undefined values. Read it as data, never eval.
function hydration(html: string): Record<string, unknown> {
  const marker = /window\.__INITIAL_STATE__\s*=\s*/g.exec(html);
  if (!marker) {
    return {};
  }
  let quoted = false;
  let escaped = false;
  let depth = 0;
  let json = '';
  for (
    let index = marker.index + marker[0].length;
    index < html.length;
    index++
  ) {
    const char = html[index];
    if (quoted) {
      json += char;
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        quoted = false;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === '{' || char === '[') {
      depth++;
    } else if (char === '}' || char === ']') {
      depth--;
    } else if (html.slice(index, index + 9) === 'undefined') {
      json += 'null';
      index += 8;
      continue;
    }
    json += char;
    if (depth === 0 && json.trim()) {
      return object(JSON.parse(json));
    }
  }
  return {};
}

function mediaUrl(value: unknown): string {
  const url = text(value);
  return /^https?:\/\//.test(url) ? url : '';
}

export interface VideoStreamCandidate {
  width?: number;
  height?: number;
  bitrate?: number;
  url?: string;
  codec?: string;
}

/**
 * 0 = standard H.264/AVC1 (universally decodable by Electron, FFmpeg, and Gemini/Antigravity).
 * 1 = HEVC/H.265/AV1 (fallback when H.264 is unavailable).
 * 2 = proprietary ByteVC2 (bvc2 / Douyin cs=5), undecodable by Chromium, FFmpeg, and Gemini API.
 */
export function videoCodecCompatibilityRank(
  candidate: VideoStreamCandidate,
): number {
  const codec = String(candidate.codec || '').toLowerCase();
  const url = String(candidate.url || '').toLowerCase();
  if (
    /bytevc2|bvc2/.test(codec) ||
    /(?:[?&]|^)cs=5(?:&|$)/.test(url) ||
    /bytevc2|bvc2/.test(url)
  ) {
    return 2;
  }
  if (
    /h264|avc/.test(codec) ||
    /(?:[?&]|^)cs=0(?:&|$)/.test(url)
  ) {
    return 0;
  }
  if (
    /hevc|h265|hvc1|hev1|bytevc1|av1|av01/.test(codec) ||
    /(?:[?&]|^)cs=2(?:&|$)/.test(url)
  ) {
    return 1;
  }
  return 0;
}

function effectiveShortEdge(candidate: VideoStreamCandidate): number {
  const w = Number(candidate.width || 0);
  const h = Number(candidate.height || 0);
  if (w > 0 && h > 0) {
    return Math.min(w, h);
  }
  const url = candidate.url || '';
  const match = /\/(\d{3,4})x(\d{3,4})(?:\/|$)/i.exec(url);
  if (match) {
    return Math.min(Number(match[1]), Number(match[2]));
  }
  return 0;
}

/** Prefer standard H.264 720p streams (universally playable & Agent-readable) over HEVC/ByteVC2. */
export function rankVideoStreams<T extends VideoStreamCandidate>(
  candidates: readonly T[],
  targetShortEdge = 720,
): T[] {
  const maxPreferred = targetShortEdge + 40;
  return [...candidates].sort((left, right) => {
    const leftCodec = videoCodecCompatibilityRank(left);
    const rightCodec = videoCodecCompatibilityRank(right);
    if (leftCodec !== rightCodec) {
      return leftCodec - rightCodec;
    }
    const leftEdge = effectiveShortEdge(left);
    const rightEdge = effectiveShortEdge(right);
    const leftHasEdge = leftEdge > 0;
    const rightHasEdge = rightEdge > 0;
    if (leftHasEdge && rightHasEdge) {
      const leftInBudget = leftEdge <= maxPreferred;
      const rightInBudget = rightEdge <= maxPreferred;
      if (leftInBudget !== rightInBudget) {
        return leftInBudget ? -1 : 1;
      }
      if (leftInBudget) {
        // Among <= 720p streams, pick the sharpest (e.g. 720p > 540p > 480p).
        if (rightEdge !== leftEdge) {
          return rightEdge - leftEdge;
        }
      } else if (leftEdge !== rightEdge) {
        // If only > 720p exist, pick the smallest HD tier (1080p before 2K/4K).
        return leftEdge - rightEdge;
      }
      const leftBr = Number(left.bitrate || 0);
      const rightBr = Number(right.bitrate || 0);
      if (leftBr > 0 && rightBr > 0 && leftBr !== rightBr) {
        return leftBr - rightBr;
      }
      return rightBr - leftBr;
    }
    if (leftHasEdge !== rightHasEdge) {
      return leftHasEdge ? -1 : 1;
    }
    const leftBr = Number(left.bitrate || 0);
    const rightBr = Number(right.bitrate || 0);
    const leftInBr = leftBr > 0 && leftBr <= 2500000;
    const rightInBr = rightBr > 0 && rightBr <= 2500000;
    if (leftInBr !== rightInBr) {
      return leftInBr ? -1 : 1;
    }
    if (leftInBr) {
      return rightBr - leftBr;
    }
    if (leftBr > 0 && rightBr > 0 && leftBr !== rightBr) {
      return leftBr - rightBr;
    }
    return rightBr - leftBr;
  });
}

export function parseXhsPage(url: string, html: string): ResourcePost {
  const id =
    /\/(?:explore|search_result|note|discovery\/item|user\/profile\/[^/]+)\/([\da-f]+)(?:\/|$)/i.exec(
      new URL(url).pathname,
    )?.[1];
  if (!id) {
    throw new Error(
      'post_unavailable: A complete Xiaohongshu note link is required.',
    );
  }
  const state = hydration(html);
  const note = object(
    object(object(object(state.note).noteDetailMap)[id]).note,
  );
  if (
    (!text(note.desc) && !text(note.title)) ||
    (note.noteId && note.noteId !== id)
  ) {
    if (/安全验证|验证码|captcha/i.test(html)) {
      throw new Error(
        'verification_required: Complete the verification in your browser. Collection has stopped.',
      );
    }
    if (/请登录|登录后|login required/i.test(html)) {
      throw new Error(
        'auth_required: Sign in to Xiaohongshu in the collection browser.',
      );
    }
    throw new Error(
      'post_unavailable: The requested note was not exposed by this page.',
    );
  }
  const user = object(note.user);
  const media: PostMedia[] = [];
  for (const raw of Array.isArray(note.imageList) ? note.imageList : []) {
    const image = object(raw);
    const imageUrl = mediaUrl(image.urlDefault) || mediaUrl(image.urlPre);
    if (imageUrl) {
      media.push({
        kind: 'image',
        url: imageUrl,
        width: Number(image.width) || undefined,
        height: Number(image.height) || undefined,
      });
    }
    if (image.livePhoto) {
      const liveStreams = object(image.stream);
      const liveCandidates = rankVideoStreams(
        Object.entries(liveStreams)
          .flatMap(([codecKey, value]) =>
            (Array.isArray(value) ? value : []).map(item => ({
              raw: object(item),
              codec: codecKey,
            })),
          )
          .filter(entry => mediaUrl(entry.raw.masterUrl))
          .map(entry => ({
            raw: entry.raw,
            codec: entry.codec,
            width: Number(entry.raw.width) || undefined,
            height: Number(entry.raw.height) || undefined,
            bitrate: Number(entry.raw.avgBitrate || entry.raw.bitrate || 0),
            url: mediaUrl(entry.raw.masterUrl),
          })),
      );
      const liveUrls = [
        ...new Set(
          liveCandidates
            .flatMap(candidate => [
              candidate.url,
              ...(Array.isArray(candidate.raw.backupUrls)
                ? candidate.raw.backupUrls.map(mediaUrl)
                : []),
            ])
            .filter(Boolean),
        ),
      ];
      if (liveUrls.length) {
        media.push({
          kind: 'video',
          url: liveUrls[0],
          ...(liveUrls.length > 1 ? {fallbackUrls: liveUrls.slice(1)} : {}),
          width: Number(image.width) || undefined,
          height: Number(image.height) || undefined,
        });
      }
    }
  }
  const streams = object(object(object(note.video).media).stream);
  const candidates = Object.entries(streams)
    .flatMap(([codecKey, value]) =>
      (Array.isArray(value) ? value : []).map(item => ({
        raw: object(item),
        codec: codecKey,
      })),
    )
    .filter(entry => mediaUrl(entry.raw.masterUrl))
    .map(entry => ({
      raw: entry.raw,
      codec: entry.codec,
      width: Number(entry.raw.width) || undefined,
      height: Number(entry.raw.height) || undefined,
      bitrate: Number(entry.raw.avgBitrate || entry.raw.bitrate || 0),
      url: mediaUrl(entry.raw.masterUrl),
    }));
  const rankedVideos = rankVideoStreams(candidates);
  const video = rankedVideos[0];
  if (video) {
    const urls = [
      ...new Set(
        rankedVideos
          .flatMap(candidate => [
            candidate.url,
            ...(Array.isArray(candidate.raw.backupUrls)
              ? candidate.raw.backupUrls.map(mediaUrl)
              : []),
          ])
          .filter(Boolean),
      ),
    ];
    media.push({
      kind: 'video',
      url: urls[0],
      ...(urls.length > 1 ? {fallbackUrls: urls.slice(1)} : {}),
      width: video.width,
      height: video.height,
    });
  }
  return {
    platform: 'xiaohongshu',
    id,
    url,
    title: text(note.title) || text(note.desc).slice(0, 100),
    text: text(note.desc),
    author: {
      name: text(user.nickname),
      handle: text(user.userId),
      url: user.userId
        ? `https://www.xiaohongshu.com/user/profile/${encodeURIComponent(String(user.userId))}`
        : undefined,
    },
    publishedAt: Number(note.time) || undefined,
    capturedAt: Date.now(),
    media,
    links: parseSharedLinks(text(note.desc)),
    coverage:
      'Full note text and ordered media exposed by this page. Comments and unavailable attachments are not included. Media are the available web representations.',
    usedBackend: 'xiaohongshu.page_hydration',
    timingMs: 0,
  };
}

export function parseXPost(url: string, raw: unknown): ResourcePost {
  const value = object(raw);
  const id = /\/status\/(\d+)/.exec(new URL(url).pathname)?.[1];
  if (!id) {
    throw new Error('post_unavailable: An individual X post link is required.');
  }
  const body =
    text(value.description) || text(value.full_text) || text(value.text);
  if (!body) {
    throw new Error('post_unavailable: X did not expose post text.');
  }
  const entries = Array.isArray(value.entries) ? value.entries : [value];
  const media: PostMedia[] = [];
  for (const entry of entries.map(object)) {
    const formats = Array.isArray(entry.formats)
      ? entry.formats.map(object)
      : [];
    const best = formats
      .filter(
        format =>
          mediaUrl(format.url) &&
          format.vcodec !== 'none' &&
          /\.mp4(?:\?|$)/.test(String(format.url)),
      )
      .at(-1);
    const videoUrl = mediaUrl(entry.url) || mediaUrl(best?.url);
    if (videoUrl && /\.(?:mp4|webm)(?:\?|$)/i.test(videoUrl)) {
      media.push({
        kind: 'video',
        url: videoUrl,
        width: Number(entry.width || best?.width) || undefined,
        height: Number(entry.height || best?.height) || undefined,
      });
    }
  }
  for (const entry of Array.isArray(value.images) ? value.images : []) {
    const image = typeof entry === 'string' ? entry : object(entry).url;
    if (mediaUrl(image)) {
      media.push({kind: 'image', url: String(image)});
    }
  }
  return {
    platform: 'x',
    id,
    url,
    title: body.slice(0, 100),
    text: body,
    author: {
      name: text(value.uploader) || text(value.author),
      handle: text(value.uploader_id),
    },
    publishedAt: Number(value.timestamp)
      ? Number(value.timestamp) * 1000
      : undefined,
    capturedAt: Date.now(),
    media,
    links: parseSharedLinks(body),
    coverage:
      'Post text and available media returned by the source. Replies and linked articles are not included.',
    usedBackend: 'yt-dlp.metadata',
    timingMs: 0,
  };
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    );
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractElementInnerHtmlById(html: string, id: string): string {
  const openRe = new RegExp(
    `<([a-z0-9]+)\\b[^>]*\\bid=["']${id}["'][^>]*>`,
    'i',
  );
  const match = openRe.exec(html);
  if (!match) {
    return '';
  }
  const tagName = match[1].toLowerCase();
  const start = match.index + match[0].length;
  const tagTokenRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
  tagTokenRe.lastIndex = start;
  let depth = 1;
  let next: RegExpExecArray | null;
  while ((next = tagTokenRe.exec(html)) !== null) {
    if (next[1]) {
      depth--;
      if (depth === 0) {
        return html.slice(start, next.index);
      }
    } else if (!next[0].endsWith('/>')) {
      depth++;
    }
  }
  return html.slice(start);
}

function extractMetaContent(html: string, propertyName: string): string {
  const re = new RegExp(
    `<meta\\b[^>]*(?:property|name)=["']${propertyName}["'][^>]*content=["']([^"']*)["'][^>]*>|<meta\\b[^>]*content=["']([^"']*)["'][^>]*(?:property|name)=["']${propertyName}["'][^>]*>`,
    'i',
  );
  const match = re.exec(html);
  return match ? decodeHtmlEntities((match[1] || match[2] || '').trim()) : '';
}

function extractJsStringVar(html: string, varName: string): string {
  const re = new RegExp(
    `\\b(?:var|let|const)\\s+${varName}\\s*=\\s*["']([^"']*)["']`,
    'i',
  );
  const match = re.exec(html);
  return match ? decodeHtmlEntities(match[1].trim()) : '';
}

function cleanWeixinArticleText(contentHtml: string): string {
  const stripped = contentHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const withBreaks = stripped
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|section|div|h[1-6]|li|blockquote|pre|tr)>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '• ');
  const plain = decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, ''));
  return plain
    .split(/\r?\n/)
    .map(line => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseMpWeixinArticle(url: string, html: string): ResourcePost {
  if (
    /wappoc_appmsgcaptcha|secitptpage|环境异常|请完成安全验证|访问过于频繁/i.test(
      html,
    )
  ) {
    throw new Error(
      'verification_required: WeChat Official Account requested human verification. Open the link in the MP Browser to verify.',
    );
  }
  if (
    /该内容已被发布者删除|此内容因违规无法查看|内容已被删除|The content has been deleted/i.test(
      html,
    )
  ) {
    throw new Error(
      'post_unavailable: This WeChat Official Account article is no longer available.',
    );
  }

  const contentHtml = extractElementInnerHtmlById(html, 'js_content');
  const title =
    stripTags(extractElementInnerHtmlById(html, 'activity-name')) ||
    extractMetaContent(html, 'og:title') ||
    extractJsStringVar(html, 'msg_title');
  const authorName =
    stripTags(extractElementInnerHtmlById(html, 'js_name')) ||
    extractJsStringVar(html, 'nickname') ||
    extractMetaContent(html, 'og:article:author');
  const ctMatch =
    /\bvar\s+ct\s*=\s*["']?(\d{9,12})["']?/i.exec(html) ||
    /\bcreate_time\s*[:=]\s*["']?(\d{9,12})["']?/i.exec(html);
  const publishedAt = ctMatch ? Number(ctMatch[1]) * 1000 : undefined;

  const textBody = cleanWeixinArticleText(contentHtml);
  if (!title && !textBody) {
    throw new Error(
      'post_unavailable: WeChat Official Account page did not expose article content.',
    );
  }

  const imageUrls: string[] = [];
  const seenImages = new Set<string>();
  const imgScope = contentHtml || html;
  const imgTagRe = /<img\b[^>]*>/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgTagRe.exec(imgScope)) !== null) {
    const tag = imgMatch[0];
    const dataSrc = /\bdata-src=["']([^"']+)["']/i.exec(tag)?.[1] || '';
    const src = /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1] || '';
    const candidate = decodeHtmlEntities((dataSrc || src).trim());
    if (
      !/^https?:\/\//i.test(candidate) ||
      candidate.includes('res.wx.qq.com/') ||
      seenImages.has(candidate)
    ) {
      continue;
    }
    seenImages.add(candidate);
    imageUrls.push(candidate);
  }

  const coverUrl =
    extractJsStringVar(html, 'msg_cdn_url') ||
    extractMetaContent(html, 'og:image');
  if (
    imageUrls.length === 0 &&
    /^https?:\/\//i.test(coverUrl) &&
    !coverUrl.includes('res.wx.qq.com/')
  ) {
    imageUrls.push(coverUrl);
  }

  const linkUrls = new Set<string>(parseSharedLinks(textBody));
  const anchorRe = /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>/gi;
  let anchorMatch: RegExpExecArray | null;
  while ((anchorMatch = anchorRe.exec(imgScope)) !== null) {
    linkUrls.add(decodeHtmlEntities(anchorMatch[1].trim()));
  }

  return {
    platform: 'wechat',
    id: socialPostIdentity(url),
    url,
    title: title || textBody.slice(0, 80) || url,
    text: textBody || title,
    author: {
      name: authorName || '微信公众号',
    },
    ...(publishedAt ? {publishedAt} : {}),
    capturedAt: Date.now(),
    media: imageUrls.map(imgUrl => ({kind: 'image' as const, url: imgUrl})),
    links: [...linkUrls],
    coverage:
      'WeChat Official Account article text and embedded images captured directly.',
    usedBackend: 'wechat.mp_article',
    timingMs: 0,
  };
}

export async function fetchMpWeixinArticle(
  url: string,
  fetchFn: typeof fetch,
): Promise<ResourcePost> {
  const started = performance.now();
  const res = await fetchFn(url, {
    method: 'GET',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: 'https://mp.weixin.qq.com/',
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    throw new Error(`mp.weixin.qq.com returned HTTP ${res.status}.`);
  }
  const html = await res.text();
  const post = parseMpWeixinArticle(url, html);
  post.timingMs = performance.now() - started;
  return post;
}
