import type {
  HistoryLink,
  HistoryList,
  HistoryPage,
} from './resource_browser_history';
import {
  object,
  parseSharedLinks,
  rankVideoStreams,
  type PostMedia,
  type ResourcePost,
} from './resource_post';

export type CollectionSocialPlatform = 'x' | 'douyin';

export function socialHistoryUrl(
  platform: CollectionSocialPlatform,
  list: HistoryList,
  ownerId: string,
): string {
  if (platform === 'douyin') {
    return 'https://www.douyin.com/user/self?showTab=favorite_collection';
  }
  return list === 'saved'
    ? 'https://x.com/i/bookmarks'
    : `https://x.com/${encodeURIComponent(ownerId)}/likes`;
}

// Both readers are serialized into the authenticated website renderer.
export function readSocialAccount(
  platform: CollectionSocialPlatform,
): {id: string; name: string} | null {
  if (platform === 'x') {
    if (!/^(?:www\.)?(?:x|twitter)\.com$/.test(location.hostname)) {
      return null;
    }
    const profile = document.querySelector<HTMLAnchorElement>(
      '[data-testid="AppTabBar_Profile_Link"]',
    );
    const fromLink = profile?.pathname.match(/^\/([a-z\d_]+)\/?$/i)?.[1];
    if (fromLink) {
      return {id: fromLink, name: '@' + fromLink};
    }
    const switcher = document.querySelector(
      '[data-testid="SideNav_AccountSwitcher_Button"]',
    )?.textContent;
    const fromSwitcher = switcher?.match(/@([a-z\d_]{1,30})/i)?.[1];
    if (fromSwitcher) {
      return {id: fromSwitcher, name: '@' + fromSwitcher};
    }
    const state = (
      window as unknown as {
        __INITIAL_STATE__?: {
          entities?: {users?: {entities?: Record<string, {screen_name?: string}>}};
          session?: {user_id?: string};
        };
      }
    ).__INITIAL_STATE__;
    const uid = state?.session?.user_id;
    const screenName = uid
      ? state?.entities?.users?.entities?.[uid]?.screen_name
      : undefined;
    if (screenName) {
      return {id: screenName, name: '@' + screenName};
    }
    for (const script of document.querySelectorAll('script')) {
      const match = /"screen_name"\s*:\s*"([a-z\d_]{1,30})"/i.exec(
        script.textContent || '',
      );
      if (match?.[1]) {
        return {id: match[1], name: '@' + match[1]};
      }
    }
    return null;
  }
  if (!/(^|\.)douyin\.com$/.test(location.hostname)) {
    return null;
  }
  const account = document.querySelector<HTMLAnchorElement>(
    'a[href*="/user/self"]',
  );
  const name =
    account?.querySelector('img')?.alt ||
    document.querySelector('[data-e2e="user-title"]')?.textContent?.trim();
  return {id: 'self', name: name || '抖音'};
}

export function readSocialHistoryPage(
  platform: CollectionSocialPlatform,
  list: HistoryList,
  findScroller: typeof findSocialHistoryScroller,
): HistoryPage {
  const root =
    document.querySelector<HTMLElement>(
      platform === 'x' ? '[data-testid="primaryColumn"]' : 'main, [role="main"]',
    ) || document.body;
  const body = root?.innerText || '';
  const url = new URL(location.href);
  const first = root?.querySelector(
    platform === 'x'
      ? 'article[data-testid="tweet"]'
      : 'a[href*="/video/"], a[href*="/note/"], [data-e2e="user-post-list"] li, [data-e2e="scroll-list"] li',
  );
  const scroller = findScroller(first || null);
  const result: HistoryPage = {
    url: url.href,
    links: [],
    atEnd: false,
    error: '',
    coverage: 'Items exposed by the signed-in website list.',
    position: (scroller?.scrollTop || 0) + (scroller?.scrollHeight || 0),
  };
  const challenge = document.querySelector(
    'iframe[src*="captcha"], [class*="captcha-container"]',
  );
  if (
    /安全验证|人机验证|verify you are human/i.test(document.title) ||
    (challenge && challenge.getClientRects().length > 0)
  ) {
    return {...result, error: 'verification_required'};
  }
  if (
    /\/login|\/i\/flow\//.test(url.pathname) ||
    /登录后查看|登录后可查看|请先登录/i.test(body)
  ) {
    return {...result, error: 'auth_required'};
  }
  const matchesList =
    platform === 'x'
      ? /(^|\.)(?:x|twitter)\.com$/.test(url.hostname) &&
        (list === 'saved'
          ? url.pathname === '/i/bookmarks' ||
            url.pathname === '/i/history' ||
            url.pathname.startsWith('/i/history/bookmarks')
          : url.pathname.endsWith('/likes'))
      : /(^|\.)douyin\.com$/.test(url.hostname) &&
        url.pathname.startsWith('/user/') &&
        url.searchParams.get('showTab') === 'favorite_collection';
  if (!root || !matchesList) {
    return {
      ...result,
      error: 'The website did not open the requested account list.',
    };
  }
  const links = new Map<string, HistoryPage['links'][number]>();
  if (platform === 'x') {
    for (const article of root.querySelectorAll('article[data-testid="tweet"]')) {
      const anchor = article.querySelector<HTMLTimeElement>('time')?.closest('a');
      const id = anchor?.pathname.match(/\/status\/(\d+)\/?$/)?.[1];
      if (anchor && id) {
        links.set(id, {
          id,
          url: anchor.href,
          title:
            article
              .querySelector('[data-testid="tweetText"]')
              ?.textContent?.trim()
              .slice(0, 160) || '',
        });
      }
    }
  } else {
    // Douyin's profile page renders unrelated sitewide recommendation/hot video
    // anchors outside the collection tabpanel; never scrape global video links
    // from `main`/`body`. Only read inside an explicit collection container when
    // present, and rely on authenticated `aweme/listcollection` network responses.
    const collectionRoot = document.querySelector(
      '[data-e2e="user-favorite-collection-list"], [data-e2e="favorite-collection-list"]',
    );
    if (collectionRoot) {
      for (const anchor of collectionRoot.querySelectorAll<HTMLAnchorElement>(
        'a[href*="/video/"], a[href*="/note/"]',
      )) {
        const match = anchor.pathname.match(/\/(video|note)\/(\d+)\/?$/);
        if (match && /(^|\.)douyin\.com$/.test(anchor.hostname)) {
          const [, kind, id] = match;
          links.set(id, {
            id,
            url: `https://www.douyin.com/${kind}/${id}`,
            title: (anchor.innerText || anchor.title || '').trim().slice(0, 160),
          });
        }
      }
    }
  }
  result.links = [...links.values()];
  result.atEnd = body.split('\n').some(line =>
    /^(?:No Bookmarks yet|You haven’t bookmarked any posts yet|没有更多(?:了)?|已经到底(?:了)?|暂时没有更多了|暂无收藏|还没有收藏)[.!。！~～]?$/.test(
      line.trim(),
    ),
  );
  return result;
}

export function findSocialHistoryScroller(first: Element | null): Element | null {
  for (
    let candidate = first?.parentElement;
    candidate;
    candidate = candidate.parentElement
  ) {
    if (
      candidate.scrollHeight > candidate.clientHeight + 2 &&
      /(auto|scroll)/.test(getComputedStyle(candidate).overflowY)
    ) {
      return candidate;
    }
  }
  if (!first && typeof document !== 'undefined' && document.querySelectorAll) {
    let best: Element | null = null;
    let bestSpan = 0;
    for (const el of document.querySelectorAll<HTMLElement>(
      'main, [role="main"], [data-e2e="scroll-list"], div',
    )) {
      const span = el.scrollHeight - el.clientHeight;
      if (
        span > 80 &&
        span > bestSpan &&
        /(auto|scroll)/.test(getComputedStyle(el).overflowY)
      ) {
        best = el;
        bestSpan = span;
      }
    }
    if (best) {
      return best;
    }
  }
  return document.scrollingElement;
}

export function advanceSocialHistoryPage(
  platform: CollectionSocialPlatform,
  findScroller: typeof findSocialHistoryScroller,
): void {
  const first = document.querySelector(
    platform === 'x'
      ? '[data-testid="primaryColumn"] article[data-testid="tweet"]'
      : 'main a[href*="/video/"], main a[href*="/note/"], [role="main"] a[href*="/video/"], [data-e2e="user-post-list"] li',
  );
  const page = findScroller(first || null);
  const minStep = Math.max(
    900,
    (page?.clientHeight || window.innerHeight || 720) * 1.4,
  );
  const toBottom = page
    ? Math.max(minStep, page.scrollHeight - page.clientHeight - page.scrollTop + 400)
    : minStep;
  const step = Math.min(toBottom, 16000);
  page?.scrollBy({top: step, behavior: 'instant'});
  if (page !== document.scrollingElement) {
    window.scrollBy({top: step, behavior: 'instant'});
  }
}

export function readDouyinDocumentData(): unknown[] {
  const page = window as typeof window & {
    _ROUTER_DATA?: unknown;
    __pace_f?: Array<[number, string]>;
  };
  const data: unknown[] = [page._ROUTER_DATA];
  const render = document.getElementById('RENDER_DATA')?.textContent;
  const flight = Array.isArray(page.__pace_f)
    ? page.__pace_f.flatMap(chunk =>
        typeof chunk?.[1] === 'string' ? chunk[1].split('\n') : [],
      )
    : [];
  for (const value of [render, ...flight]) {
    if (!value || !/aweme|videoDetail/i.test(value) || value.length > 2000000) {
      continue;
    }
    try {
      const json = value.trim().replace(/^[\da-f]+:/i, '');
      data.push(
        JSON.parse(json.startsWith('%') ? decodeURIComponent(json) : json),
      );
    } catch {
      // Flight may contain references as well as complete JSON records.
    }
  }
  return data;
}

function normalizeHttpUrl(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    return '';
  }
  const normalized = raw.startsWith('//') ? 'https:' + raw : raw;
  return /^https?:\/\//i.test(normalized) ? normalized : '';
}

function extractUrlList(container: unknown): string[] {
  if (Array.isArray(container)) {
    return [
      ...new Set(
        container
          .map(item =>
            typeof item === 'string'
              ? normalizeHttpUrl(item)
              : normalizeHttpUrl(object(item).src),
          )
          .filter(Boolean),
      ),
    ];
  }
  const address = object(container);
  const list = address.url_list || address.urlList || address.UrlList;
  return Array.isArray(list) ? extractUrlList(list) : [];
}

function inferDouyinStreamCodec(
  variant: Record<string, unknown>,
  address: Record<string, unknown>,
  urls: readonly string[],
): string {
  const gearName = String(
    variant.gear_name || variant.gearName || variant.format || '',
  ).toLowerCase();
  const fileCs = String(address.file_cs || address.fileCs || '').toLowerCase();
  const bytevcFlag = Number(
    variant.is_bytevc1 ?? variant.isBytevc1 ?? variant.is_h265 ?? -1,
  );
  const joinedUrls = urls.join(' ').toLowerCase();
  if (
    bytevcFlag === 2 ||
    /bytevc2|bvc2/.test(gearName) ||
    /bytevc2|bvc2/.test(fileCs) ||
    /[?&]cs=5(?:&|$)/.test(joinedUrls)
  ) {
    return 'bytevc2';
  }
  if (
    bytevcFlag === 1 ||
    /bytevc1|h265|hevc|hvc1/.test(gearName) ||
    /bytevc1|h265|hevc|hvc1/.test(fileCs) ||
    /[?&]cs=2(?:&|$)/.test(joinedUrls)
  ) {
    return 'hevc';
  }
  if (
    bytevcFlag === 0 ||
    /h264|avc/.test(gearName) ||
    /h264|avc/.test(fileCs) ||
    /[?&]cs=0(?:&|$)/.test(joinedUrls)
  ) {
    return 'h264';
  }
  return '';
}

function extractDouyinVideoMedia(videoObj: unknown): PostMedia | null {
  const video = object(videoObj);
  const variants = video.bit_rate || video.bitRateList || video.bitrateInfo;
  const formats: Array<{
    address: unknown;
    bitrate: number;
    codec: string;
  }> = (Array.isArray(variants) ? variants.map(object) : []).map(variant => {
    const address = variant.play_addr || variant.playAddr || variant.PlayAddr;
    const urls = extractUrlList(address);
    return {
      address,
      bitrate: Number(variant.bit_rate || variant.bitRate || variant.BitRate) || 0,
      codec: inferDouyinStreamCodec(variant, object(address), urls),
    };
  });
  if (video.play_addr_h264) {
    formats.push({
      address: video.play_addr_h264,
      bitrate: 0,
      codec: 'h264',
    });
  }
  const fallbackAddr =
    video.play_addr || video.playAddr || video.download_addr;
  if (fallbackAddr) {
    const fallbackUrls = extractUrlList(fallbackAddr);
    formats.push({
      address: fallbackAddr,
      bitrate: 0,
      codec: inferDouyinStreamCodec({}, object(fallbackAddr), fallbackUrls),
    });
  }
  const rawCandidates = formats.flatMap(format => {
    const address = object(format.address);
    const urls = extractUrlList(format.address);
    return urls.length
      ? [
          {
            urls,
            url: urls[0],
            bitrate: format.bitrate,
            codec: format.codec,
            width:
              Number(address.width || address.Width || video.width) ||
              undefined,
            height:
              Number(address.height || address.Height || video.height) ||
              undefined,
          },
        ]
      : [];
  });
  const nonProprietary = rawCandidates.filter(c => c.codec !== 'bytevc2');
  const usable = rankVideoStreams(
    nonProprietary.length ? nonProprietary : rawCandidates,
  );
  const best = usable[0];
  if (!best) {
    return null;
  }
  const allUrls = [...new Set(usable.flatMap(item => item.urls))];
  return {
    kind: 'video',
    url: allUrls[0],
    width: best.width,
    height: best.height,
    ...(allUrls.length > 1 ? {fallbackUrls: allUrls.slice(1)} : {}),
  };
}

export function postFromDouyinDetail(
  url: string,
  value: unknown,
): ResourcePost | null {
  const match = new URL(url).pathname.match(/\/(video|note)\/(\d+)\/?$/);
  const id = match?.[2];
  if (!id) {
    return null;
  }
  const nodes = [value];
  let detail: Record<string, unknown> = {};
  for (let seen = 0; nodes.length && seen < 50000; seen++) {
    const node = nodes.pop();
    if (Array.isArray(node)) {
      nodes.push(...node);
      continue;
    }
    const candidate = object(node);
    const candidateId = String(candidate.aweme_id || candidate.awemeId || '');
    if (
      candidateId === id &&
      (candidate.video ||
        (Array.isArray(candidate.images) && candidate.images.length > 0))
    ) {
      detail = candidate;
      break;
    }
    nodes.push(
      ...Object.values(candidate).filter(
        child => child && typeof child === 'object',
      ),
    );
  }
  if (!Object.keys(detail).length) {
    return null;
  }
  const media: PostMedia[] = [];
  const rawImages = Array.isArray(detail.images) ? detail.images : [];
  if (rawImages.length > 0) {
    for (const raw of rawImages) {
      const image = object(raw);
      const urls = extractUrlList(image);
      if (urls.length) {
        // Prefer non-webp or last clean URL when available, keep all as fallbacks.
        const preferred = [...urls].sort(
          (a, b) => Number(/\.webp(?:\?|$)/i.test(a)) - Number(/\.webp(?:\?|$)/i.test(b)),
        );
        media.push({
          kind: 'image',
          url: preferred[0],
          width: Number(image.width) || undefined,
          height: Number(image.height) || undefined,
          ...(preferred.length > 1 ? {fallbackUrls: preferred.slice(1)} : {}),
        });
      }
      if (image.video) {
        const liveClip = extractDouyinVideoMedia(image.video);
        if (liveClip) {
          media.push(liveClip);
        }
      }
    }
  } else {
    const videoMedia = extractDouyinVideoMedia(detail.video);
    if (videoMedia) {
      media.push(videoMedia);
    }
    const video = object(detail.video);
    const coverUrls = extractUrlList(
      video.origin_cover || video.cover || video.dynamic_cover,
    );
    if (coverUrls.length) {
      media.push({
        kind: 'image',
        url: coverUrls[0],
        ...(coverUrls.length > 1 ? {fallbackUrls: coverUrls.slice(1)} : {}),
      });
    }
  }
  if (!media.length) {
    return null;
  }
  const caption = String(detail.desc || detail.description || '').trim();
  const author = object(detail.author);
  const createTime = Number(detail.create_time || detail.createTime || 0);
  const canonicalUrl =
    rawImages.length > 0
      ? `https://www.douyin.com/note/${id}`
      : `https://www.douyin.com/video/${id}`;
  return {
    platform: 'douyin',
    id,
    url: canonicalUrl,
    title: caption.slice(0, 100) || (rawImages.length > 0 ? '抖音图文' : '抖音视频'),
    text: caption,
    author: {
      name: String(author.nickname || author.nickName || ''),
      handle: String(author.unique_id || author.short_id || author.sec_uid || ''),
    },
    publishedAt: createTime > 0 ? createTime * 1000 : undefined,
    capturedAt: Date.now(),
    media,
    links: parseSharedLinks(caption),
    coverage:
      rawImages.length > 0
        ? 'Original caption and full image/live-photo media exposed by Douyin.'
        : 'Original caption and highest-ranked video file exposed by Douyin.',
    usedBackend: 'mp.embedded_browser.douyin',
    timingMs: 0,
  };
}

export function readDouyinHistoryResponse(
  value: unknown,
): {links: HistoryLink[]; posts: Map<string, ResourcePost>; atEnd: boolean} | null {
  const payload = object(value);
  const list =
    payload.aweme_list ||
    payload.awemeList ||
    object(payload.data).aweme_list ||
    object(payload.data).awemeList;
  if (!Array.isArray(list)) {
    return null;
  }
  const links: HistoryLink[] = [];
  const posts = new Map<string, ResourcePost>();
  for (const raw of list) {
    const item = object(raw);
    const id = String(item.aweme_id || item.awemeId || '').trim();
    if (!id) {
      continue;
    }
    const isNote =
      Number(item.aweme_type) === 68 ||
      (Array.isArray(item.images) && item.images.length > 0);
    const url = `https://www.douyin.com/${isNote ? 'note' : 'video'}/${id}`;
    const title = String(item.desc || item.description || '')
      .trim()
      .slice(0, 160);
    links.push({id, url, title});
    const parsed = postFromDouyinDetail(url, item);
    if (parsed) {
      posts.set(id, parsed);
    }
  }
  const hasMore =
    payload.has_more ??
    payload.hasMore ??
    object(payload.data).has_more ??
    object(payload.data).hasMore;
  return {
    links,
    posts,
    atEnd: hasMore === 0 || hasMore === false,
  };
}

function unwrapXTweetNode(raw: unknown): Record<string, unknown> {
  let node = object(raw);
  if (node.__typename === 'TweetWithVisibilityResults' && node.tweet) {
    node = object(node.tweet);
  }
  return node;
}

function expandTcoLinks(
  rawText: string,
  entities: unknown[],
): {text: string; expandedLinks: string[]} {
  let out = rawText;
  const expandedLinks: string[] = [];
  for (const entity of entities) {
    const item = object(entity);
    const shortUrl = typeof item.url === 'string' ? item.url : '';
    const expanded = normalizeHttpUrl(item.expanded_url);
    if (expanded) {
      expandedLinks.push(expanded);
      if (shortUrl && out.includes(shortUrl)) {
        out = out.split(shortUrl).join(expanded);
      }
    }
  }
  return {text: out, expandedLinks};
}

function extractXMedia(legacy: Record<string, unknown>): PostMedia[] {
  const extended = object(legacy.extended_entities);
  const entities = object(legacy.entities);
  const rawList = Array.isArray(extended.media)
    ? extended.media
    : Array.isArray(entities.media)
      ? entities.media
      : [];
  const media: PostMedia[] = [];
  const seen = new Set<string>();
  for (const raw of rawList) {
    const item = object(raw);
    const type = String(item.type || '');
    const posterUrl = normalizeHttpUrl(item.media_url_https || item.media_url);
    const origInfo = object(item.original_info);
    const width = Number(origInfo.width) || undefined;
    const height = Number(origInfo.height) || undefined;
    if (type === 'photo' && posterUrl) {
      const origUrl = posterUrl.includes('?')
        ? posterUrl
        : `${posterUrl}?name=orig`;
      if (!seen.has(origUrl)) {
        seen.add(origUrl);
        media.push({
          kind: 'image',
          url: origUrl,
          width,
          height,
          ...(origUrl !== posterUrl ? {fallbackUrls: [posterUrl]} : {}),
        });
      }
    } else if (type === 'video' || type === 'animated_gif') {
      const variants = Array.isArray(object(item.video_info).variants)
        ? (object(item.video_info).variants as unknown[]).map(object)
        : [];
      const mp4Candidates = rankVideoStreams(
        variants
          .filter(
            variant =>
              String(variant.content_type || '').toLowerCase() === 'video/mp4' &&
              normalizeHttpUrl(variant.url),
          )
          .map(variant => ({
            url: normalizeHttpUrl(variant.url),
            bitrate: Number(variant.bitrate) || 0,
          })),
      );
      const uniqueMp4s = [...new Set(mp4Candidates.map(v => v.url))];
      if (uniqueMp4s.length && !seen.has(uniqueMp4s[0])) {
        seen.add(uniqueMp4s[0]);
        media.push({
          kind: 'video',
          url: uniqueMp4s[0],
          width,
          height,
          ...(uniqueMp4s.length > 1 ? {fallbackUrls: uniqueMp4s.slice(1)} : {}),
        });
      }
      if (posterUrl && !seen.has(posterUrl)) {
        seen.add(posterUrl);
        media.push({kind: 'image', url: posterUrl, width, height});
      }
    }
  }
  return media;
}

function extractXCardMedia(node: Record<string, unknown>): PostMedia[] {
  const cardLegacy = object(object(node.card).legacy);
  const bindings = Array.isArray(cardLegacy.binding_values)
    ? (cardLegacy.binding_values as unknown[])
    : [];
  const media: PostMedia[] = [];
  const seen = new Set<string>();
  for (const entry of bindings) {
    const item = object(entry);
    if (item.key !== 'unified_card') {
      continue;
    }
    const rawJson = object(item.value).string_value;
    if (typeof rawJson !== 'string' || !rawJson.trim()) {
      continue;
    }
    try {
      const parsed = object(JSON.parse(rawJson));
      const entities = object(parsed.media_entities);
      for (const m of extractXMedia({extended_entities: {media: Object.values(entities)}})) {
        if (!seen.has(m.url)) {
          seen.add(m.url);
          media.push(m);
        }
      }
    } catch {
      // Ignore malformed unified_card JSON.
    }
  }
  return media;
}

function extractXArticle(
  node: Record<string, unknown>,
): {title: string; text: string; media: PostMedia[]} | null {
  const article = object(object(node.article).article_results).result;
  const art = object(article);
  if (!Object.keys(art).length) {
    return null;
  }
  const title = String(art.title || '').trim();
  const contentState = object(art.content_state);
  const blocks = Array.isArray(contentState.blocks)
    ? (contentState.blocks as unknown[])
        .map(block => String(object(block).text || '').trim())
        .filter(Boolean)
    : [];
  const plain = blocks.length
    ? blocks.join('\n\n')
    : String(art.preview_text || '').trim();
  const media: PostMedia[] = [];
  const coverInfo = object(object(art.cover_media).media_info);
  const coverUrl = normalizeHttpUrl(coverInfo.original_img_url);
  if (coverUrl) {
    media.push({kind: 'image', url: coverUrl});
  }
  const mediaEntities = Array.isArray(art.media_entities)
    ? (art.media_entities as unknown[])
    : [];
  for (const entry of mediaEntities) {
    const info = object(object(entry).media_info);
    const imgUrl = normalizeHttpUrl(info.original_img_url);
    if (imgUrl && imgUrl !== coverUrl) {
      media.push({kind: 'image', url: imgUrl});
    }
  }
  if (!title && !plain && !media.length) {
    return null;
  }
  return {title, text: plain, media};
}

export function postFromXTweet(
  url: string,
  value: unknown,
): ResourcePost | null {
  const targetId = /\/status\/(\d+)/.exec(new URL(url).pathname)?.[1];
  const nodes: unknown[] = [value];
  let matched: Record<string, unknown> | null = null;
  for (let seen = 0; nodes.length && seen < 50000; seen++) {
    const raw = nodes.pop();
    if (Array.isArray(raw)) {
      nodes.push(...raw);
      continue;
    }
    const candidate = unwrapXTweetNode(raw);
    const restId = String(candidate.rest_id || object(candidate.legacy).id_str || '');
    if (
      restId &&
      (!targetId || restId === targetId) &&
      (Object.keys(object(candidate.legacy)).length > 0 ||
        Object.keys(object(candidate.note_tweet)).length > 0)
    ) {
      matched = candidate;
      break;
    }
    for (const child of Object.values(candidate)) {
      if (child && typeof child === 'object') {
        nodes.push(child);
      }
    }
  }
  if (!matched) {
    return null;
  }
  const id = String(matched.rest_id || object(matched.legacy).id_str || targetId || '');
  if (!id) {
    return null;
  }
  const legacy = object(matched.legacy);
  const userResult = object(object(object(matched.core).user_results).result);
  const userLegacy = object(userResult.legacy);
  const userCore = object(userResult.core);
  const handle = String(userLegacy.screen_name || userCore.screen_name || '');
  const authorName = String(userLegacy.name || userCore.name || handle);

  const noteResult = object(object(matched.note_tweet).note_tweet_results).result;
  const noteObj = object(noteResult);
  const noteText = typeof noteObj.text === 'string' ? noteObj.text : '';
  const rawBody = noteText || String(legacy.full_text || '');
  const urlEntities = [
    ...(Array.isArray(object(noteObj.entity_set).urls)
      ? (object(noteObj.entity_set).urls as unknown[])
      : []),
    ...(Array.isArray(object(legacy.entities).urls)
      ? (object(legacy.entities).urls as unknown[])
      : []),
  ];
  const expanded = expandTcoLinks(rawBody, urlEntities);
  const parts: string[] = [];
  if (expanded.text.trim()) {
    parts.push(expanded.text.trim());
  }

  const media: PostMedia[] = [...extractXMedia(legacy)];
  for (const m of extractXCardMedia(matched)) {
    if (!media.some(existing => existing.url === m.url)) {
      media.push(m);
    }
  }
  if (!media.length) {
    const retweetRaw = object(legacy.retweeted_status_result).result;
    const retweet = retweetRaw ? unwrapXTweetNode(retweetRaw) : null;
    if (retweet && retweet.legacy) {
      for (const m of [
        ...extractXMedia(object(retweet.legacy)),
        ...extractXCardMedia(retweet),
      ]) {
        if (!media.some(existing => existing.url === m.url)) {
          media.push(m);
        }
      }
    }
  }
  const article = extractXArticle(matched);
  if (article) {
    if (article.title) {
      parts.push(`# ${article.title}`);
    }
    if (article.text) {
      parts.push(article.text);
    }
    for (const m of article.media) {
      if (!media.some(existing => existing.url === m.url)) {
        media.push(m);
      }
    }
  }

  const quotedRaw = object(matched.quoted_status_result).result;
  const quoted = quotedRaw ? unwrapXTweetNode(quotedRaw) : null;
  if (quoted && (quoted.rest_id || quoted.legacy)) {
    const qLegacy = object(quoted.legacy);
    const qNote = object(object(object(quoted.note_tweet).note_tweet_results).result);
    const qUser = object(object(object(object(quoted.core).user_results).result).legacy);
    const qText = String(qNote.text || qLegacy.full_text || '').trim();
    if (qText) {
      const qAuthor = qUser.screen_name
        ? `@${String(qUser.screen_name)}`
        : String(qUser.name || 'Quoted post');
      parts.push(`> ${qAuthor}: ${qText}`);
    }
    for (const m of extractXMedia(qLegacy)) {
      if (!media.some(existing => existing.url === m.url)) {
        media.push(m);
      }
    }
  }

  const finalText = parts.join('\n\n').trim();
  if (!finalText && !media.length) {
    return null;
  }
  const canonicalUrl = handle
    ? `https://x.com/${handle}/status/${id}`
    : `https://x.com/i/web/status/${id}`;
  const publishedAt = Date.parse(String(legacy.created_at || '')) || undefined;
  return {
    platform: 'x',
    id,
    url: canonicalUrl,
    title: (article?.title || finalText).replace(/\s+/g, ' ').slice(0, 120) || 'X Post',
    text: finalText,
    author: {
      name: authorName,
      handle: handle ? '@' + handle : undefined,
      url: handle ? `https://x.com/${handle}` : undefined,
    },
    publishedAt,
    capturedAt: Date.now(),
    media,
    links: [...new Set([...expanded.expandedLinks, ...parseSharedLinks(finalText)])],
    coverage:
      'Full post text (including long notes, articles, quotes) and highest-quality photos/videos exposed by X.',
    usedBackend: 'mp.embedded_browser.x',
    timingMs: 0,
  };
}

export function readXHistoryResponse(
  value: unknown,
): {links: HistoryLink[]; posts: Map<string, ResourcePost>; atEnd: boolean} | null {
  const links: HistoryLink[] = [];
  const posts = new Map<string, ResourcePost>();
  const seenIds = new Set<string>();
  const nodes: unknown[] = [value];
  let foundTimeline = false;
  for (let visited = 0; nodes.length && visited < 80000; visited++) {
    const current = nodes.pop();
    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i--) {
        nodes.push(current[i]);
      }
      continue;
    }
    const obj = object(current);
    if (!Object.keys(obj).length) {
      continue;
    }
    if (obj.bookmark_timeline_v2 || obj.timeline_v2 || obj.instructions) {
      foundTimeline = true;
    }
    const tweetResults = object(obj.tweet_results).result;
    if (tweetResults && typeof tweetResults === 'object') {
      const tweet = unwrapXTweetNode(tweetResults);
      const id = String(tweet.rest_id || object(tweet.legacy).id_str || '');
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        const userLegacy = object(
          object(object(object(tweet.core).user_results).result).legacy,
        );
        const handle = String(userLegacy.screen_name || 'i');
        const url = `https://x.com/${handle}/status/${id}`;
        const parsed = postFromXTweet(url, tweet);
        if (parsed) {
          posts.set(id, parsed);
          links.push({id, url: parsed.url, title: parsed.title});
        }
      }
      continue;
    }
    for (const child of Object.values(obj)) {
      if (child && typeof child === 'object') {
        nodes.push(child);
      }
    }
  }
  if (!foundTimeline && !links.length) {
    return null;
  }
  return {links, posts, atEnd: false};
}

/** Observes normal signed-in list requests for X and Douyin without custom API signing. */
export class SocialHistoryNetwork {
  private readonly requests = new Set<string>();
  private readonly links = new Map<string, HistoryLink>();
  private readonly posts = new Map<string, ResourcePost>();
  private atEnd = false;
  private hasResponse = false;
  private attached = false;

  constructor(
    private readonly contents: Electron.WebContents,
    private readonly platform: CollectionSocialPlatform,
  ) {}

  async start(): Promise<void> {
    if (!this.contents.getURL()) {
      await this.contents.loadURL('about:blank');
    }
    if (this.contents.debugger.isAttached()) {
      return;
    }
    this.contents.debugger.attach('1.3');
    this.attached = true;
    this.contents.debugger.on('message', this.onMessage);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.contents.debugger.sendCommand('Network.enable'),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('Network.enable timed out.')),
            8000,
          );
        }),
      ]);
    } catch (error) {
      this.stop();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  snapshot(): {
    links: HistoryLink[];
    posts: Map<string, ResourcePost>;
    atEnd: boolean;
  } | null {
    if (!this.hasResponse) {
      return null;
    }
    return {
      links: [...this.links.values()],
      posts: new Map(this.posts),
      atEnd: this.atEnd,
    };
  }

  stop(): void {
    if (this.attached && !this.contents.isDestroyed()) {
      this.contents.debugger.removeListener('message', this.onMessage);
      if (this.contents.debugger.isAttached()) {
        this.contents.debugger.detach();
      }
    }
  }

  private matchesEndpoint(rawUrl: string): boolean {
    try {
      const endpoint = new URL(rawUrl);
      if (this.platform === 'douyin') {
        // Strictly match Douyin bookmarked collections (`listcollection` /
        // `collects/video/list`), never `aweme/favorite` (which is Likes / 喜欢).
        return (
          /(^|\.)douyin\.com$/.test(endpoint.hostname) &&
          /\/aweme\/(?:v1|v2)\/web\/(?:aweme\/listcollection|collects\/video\/list)/i.test(
            endpoint.pathname,
          )
        );
      }
      return (
        /(^|\.)(?:x|twitter)\.com$/.test(endpoint.hostname) &&
        /\/i\/api\/graphql\/[^/]+\/[a-z0-9_]*(?:Bookmark|Like|History)[a-z0-9_]*/i.test(
          endpoint.pathname,
        )
      );
    } catch {
      return false;
    }
  }

  private readonly onMessage = (
    _event: Electron.Event,
    method: string,
    payload: Record<string, unknown>,
  ): void => {
    const id = String(payload.requestId);
    if (method === 'Network.responseReceived') {
      const response = payload.response as {url: string; status: number};
      if (response.status === 200 && this.matchesEndpoint(response.url)) {
        this.requests.add(id);
      }
    } else if (method === 'Network.loadingFinished' && this.requests.delete(id)) {
      void this.contents.debugger
        .sendCommand('Network.getResponseBody', {requestId: id})
        .then(response => {
          const body = response.base64Encoded
            ? Buffer.from(response.body, 'base64').toString('utf8')
            : response.body;
          const parsed =
            this.platform === 'douyin'
              ? readDouyinHistoryResponse(JSON.parse(body))
              : readXHistoryResponse(JSON.parse(body));
          if (parsed) {
            this.hasResponse = true;
            for (const link of parsed.links) {
              this.links.set(link.id, link);
            }
            for (const [postId, post] of parsed.posts.entries()) {
              this.posts.set(postId, post);
            }
            if (parsed.atEnd) {
              this.atEnd = true;
            }
          }
        })
        .catch(() => {
          // DOM reading remains available if Chromium discards a response body.
        });
    }
  };
}

// Listen to the normal page request. The browser owns request signing and login.
export async function observeDouyinPost(
  contents: Electron.WebContents,
  url: string,
): Promise<{snapshot(): ResourcePost | null; stop(): void}> {
  if (!contents.getURL()) {
    await contents.loadURL('about:blank');
  }
  const network = contents.debugger;
  const requests = new Set<string>();
  let post: ResourcePost | null = null;
  const onMessage = (
    _event: Electron.Event,
    method: string,
    payload: Record<string, unknown>,
  ): void => {
    const id = String(payload.requestId);
    if (method === 'Network.responseReceived') {
      const response = payload.response as {url: string; status: number};
      try {
        const endpoint = new URL(response.url);
        if (
          response.status === 200 &&
          /(^|\.)douyin\.com$/.test(endpoint.hostname) &&
          /\/aweme\/detail\/?$/i.test(endpoint.pathname)
        ) {
          requests.add(id);
        }
      } catch {
        // Ignore malformed URLs.
      }
    } else if (method === 'Network.loadingFinished' && requests.delete(id)) {
      void network
        .sendCommand('Network.getResponseBody', {requestId: id})
        .then(response => {
          const body = response.base64Encoded
            ? Buffer.from(response.body, 'base64').toString('utf8')
            : response.body;
          post = postFromDouyinDetail(url, JSON.parse(body)) || post;
        })
        .catch(() => {
          // The player or document can still expose the video.
        });
    }
  };
  const stop = () => {
    network.removeListener('message', onMessage);
    if (!contents.isDestroyed() && network.isAttached()) {
      network.detach();
    }
  };
  network.attach('1.3');
  network.on('message', onMessage);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      network.sendCommand('Network.enable'),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('Network.enable timed out.')),
          8000,
        );
      }),
    ]);
  } catch (error) {
    stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return {snapshot: () => post, stop};
}

export async function observeXPost(
  contents: Electron.WebContents,
  url: string,
): Promise<{snapshot(): ResourcePost | null; stop(): void}> {
  if (!contents.getURL()) {
    await contents.loadURL('about:blank');
  }
  const network = contents.debugger;
  const requests = new Set<string>();
  let post: ResourcePost | null = null;
  const onMessage = (
    _event: Electron.Event,
    method: string,
    payload: Record<string, unknown>,
  ): void => {
    const id = String(payload.requestId);
    if (method === 'Network.responseReceived') {
      const response = payload.response as {url: string; status: number};
      try {
        const endpoint = new URL(response.url);
        if (
          response.status === 200 &&
          /(^|\.)(?:x|twitter)\.com$/.test(endpoint.hostname) &&
          /\/i\/api\/graphql\/[^/]+\/(?:TweetDetail|TweetResultByRestId)/i.test(
            endpoint.pathname,
          )
        ) {
          requests.add(id);
        }
      } catch {
        // Ignore malformed URLs.
      }
    } else if (method === 'Network.loadingFinished' && requests.delete(id)) {
      void network
        .sendCommand('Network.getResponseBody', {requestId: id})
        .then(response => {
          const body = response.base64Encoded
            ? Buffer.from(response.body, 'base64').toString('utf8')
            : response.body;
          post = postFromXTweet(url, JSON.parse(body)) || post;
        })
        .catch(() => {
          // DOM reading remains available as fallback.
        });
    }
  };
  const stop = () => {
    network.removeListener('message', onMessage);
    if (!contents.isDestroyed() && network.isAttached()) {
      network.detach();
    }
  };
  network.attach('1.3');
  network.on('message', onMessage);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      network.sendCommand('Network.enable'),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('Network.enable timed out.')),
          8000,
        );
      }),
    ]);
  } catch (error) {
    stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return {snapshot: () => post, stop};
}
