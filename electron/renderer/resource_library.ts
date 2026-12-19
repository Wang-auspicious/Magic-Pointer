import type {
  CollectedResource,
  ResourceCollection,
  ResourceIntent,
  ResourceState,
} from '../resource_collection_contract';
import type {
  ResourceCollectionApi,
  ResourceResponse,
  ResourceAction,
  ResourceRequest,
  ResourceSortMode,
  SyncProgressSnapshot,
  UnfinishedDownload,
} from '../resource_collection_api';
import type {ResourcePost} from '../resource_post';
import type {ResourceLearningMeta} from '../resource_learning_bridge';

declare global {
  var ResourceLibrary: {
    mount(
      host: HTMLElement,
      api: ResourceCollectionApi,
      options: {
        openTask(id: string): void;
        openCanvas(): void;
        openRightBrowser?(): void;
        startLearnChat?(prompt: string): void;
        openVaultNote?(relativePath?: string): void;
        onVaultUpdated?(): void;
      },
    ): {show(): void; openSaved(id?: string): Promise<void>; hide(): void; refresh(): Promise<void>};
  };
}

(() => {
  type Item = CollectedResource & {
    time?: string;
    previewUrl?: string;
    publishedAt?: number;
    trashedAt?: number;
    authorHandle?: string;
    mediaCount?: number;
    videoCount?: number;
    learningBridge?: ResourceLearningMeta;
  };
  type PlatformFilter =
    | 'all'
    | 'xiaohongshu'
    | 'x'
    | 'douyin'
    | 'wechat'
    | 'web'
    | 'stash';
  type ViewScope = 'all' | 'queued' | 'saved' | 'review';
  const TRASH_RETENTION_MS = 24 * 60 * 60 * 1000;
  const ARM_DELETE_TIMEOUT_MS = 4500;
  const VALID_SORTS: ResourceSortMode[] = [
    'published-desc',
    'published-asc',
    'captured-desc',
    'captured-asc',
    'importance',
    'author-asc',
    'length-desc',
    'media-desc',
  ];

  const PAGE_SIZE = 36;
  const STASH_REFRESH_DEBOUNCE_MS = 900;
  const ACTIVE_POLL_INTERVAL_MS = 4500;

  const esc = (value: unknown): string =>
    String(value ?? '').replace(
      /[&<>"']/g,
      ch =>
        (
          {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
          } as Record<string, string>
        )[ch]!,
    );

  const normalizeCleanTag = (raw: string): string =>
    raw.replace(/\[话题\]/g, '').replace(/#+$/g, '').trim();

  const stripTagSpam = (raw: string): string =>
    String(raw || '')
      .replace(/(?:\s*#[^\s#]{1,32}#?){2,}\s*$/gm, '')
      .replace(/^(?:\s*#[^\s#]{1,32}#?){2,}\s*$/gm, '')
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

  function splitPostParagraphs(raw: string): {
    paragraphs: string[];
    cleanTags: string[];
  } {
    const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
    if (!text) {
      return {paragraphs: [], cleanTags: []};
    }
    const cleanTags: string[] = [];
    const seen = new Set<string>();
    for (const match of text.matchAll(/(?:^|\s)#([^\s#]{1,32}#?)/g)) {
      const tag = normalizeCleanTag(match[1]);
      if (!tag || tag.length < 2) {
        continue;
      }
      const key = tag.toLowerCase();
      if (
        !seen.has(key) &&
        !['每天学习一点点', '学习打卡', '日常', 'ai', 'study'].includes(key)
      ) {
        seen.add(key);
        cleanTags.push(tag);
        if (cleanTags.length >= 4) {
          break;
        }
      }
    }
    const blocks = text
      .split(/\n{2,}|\n/)
      .map(line =>
        line
          .replace(/(?:\s*#[^\s#]{1,32}#?){2,}\s*$/g, '')
          .replace(/^(?:\s*#[^\s#]{1,32}#?\s*)+$/g, '')
          .trim(),
      )
      .filter(Boolean);
    const paragraphs: string[] = [];
    for (const block of blocks) {
      if (/^https?:\/\/\S+$/i.test(block)) {
        paragraphs.push(block);
        continue;
      }
      const hasCjk = /[\u4e00-\u9fa5]/.test(block);
      const minSplitLen = hasCjk ? 60 : 160;
      if (block.length <= minSplitLen) {
        paragraphs.push(block);
        continue;
      }
      const sentences =
        block.match(/[^。！？.!?\n]+[。！？.!?]?/g)?.map(s => s.trim()) || [];
      if (sentences.length < 3 && block.length <= 160) {
        paragraphs.push(block);
        continue;
      }
      const bucketLimit = hasCjk ? 56 : 135;
      let bucket = '';
      for (const s of sentences) {
        if (!s) {
          continue;
        }
        if (bucket && bucket.length + s.length > bucketLimit) {
          paragraphs.push(bucket.trim());
          bucket = s;
        } else {
          bucket = bucket
            ? `${bucket} ${s}`.replace(/([。！？]) /, '$1')
            : s;
        }
      }
      if (bucket.trim()) {
        paragraphs.push(bucket.trim());
      }
    }
    return {paragraphs, cleanTags};
  }

  function platformKeyOf(item: Item): Exclude<PlatformFilter, 'all'> {
    const plat = String(item.collection?.platform || '').toLowerCase();
    if (
      plat === 'xiaohongshu' ||
      plat === 'x' ||
      plat === 'douyin' ||
      plat === 'wechat'
    ) {
      return plat;
    }
    const url = String(item.collection?.url || '').toLowerCase();
    if (url) {
      if (url.includes('xiaohongshu.com') || url.includes('xhslink.com')) {
        return 'xiaohongshu';
      }
      if (url.includes('x.com') || url.includes('twitter.com')) {
        return 'x';
      }
      if (url.includes('douyin.com') || url.includes('iesdouyin.com')) {
        return 'douyin';
      }
      if (url.includes('mp.weixin.qq.com')) {
        return 'wechat';
      }
      if (
        String(item.collection?.sourceAccount || '')
          .toLowerCase()
          .startsWith('wechat-')
      ) {
        return 'wechat';
      }
      return 'web';
    }
    if (
      String(item.collection?.sourceAccount || '')
        .toLowerCase()
        .startsWith('wechat-')
    ) {
      return 'wechat';
    }
    return 'stash';
  }

  function platformGlyph(key: Exclude<PlatformFilter, 'all'>): string {
    if (key !== 'web' && key !== 'stash') {
      return `<img class="rl-plat-svg" src="assets/platforms/${key}.png" alt="" draggable="false" />`;
    }
    if (key === 'web') {
      return '<svg class="rl-plat-svg rl-plat-web" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.8" fill="none" stroke="currentColor" stroke-width="1.45"/><path d="M3.4 10h13.2M10 3.2c1.9 1.8 2.9 4.1 2.9 6.8S11.9 15 10 16.8M10 3.2C8.1 5 7.1 7.3 7.1 10s1 5 2.9 6.8" fill="none" stroke="currentColor" stroke-width="1.35"/></svg>';
    }
    return '<svg class="rl-plat-svg rl-plat-local" viewBox="0 0 20 20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" d="M3.2 5.4a1.6 1.6 0 0 1 1.6-1.6h3.2l1.6 1.7h5.6a1.6 1.6 0 0 1 1.6 1.6v7.5a1.6 1.6 0 0 1-1.6 1.6H4.8a1.6 1.6 0 0 1-1.6-1.6V5.4z"/></svg>';
  }

  function formatIsoDate(ts: number): string {
    if (!Number.isFinite(ts) || ts <= 0) {
      return '';
    }
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function formatCardPublishDate(
    publishedAt: number,
    capturedAt: number,
    isZh: boolean,
  ): string {
    if (Number.isFinite(publishedAt) && publishedAt > 0) {
      return formatIsoDate(publishedAt);
    }
    if (Number.isFinite(capturedAt) && capturedAt > 0) {
      const iso = formatIsoDate(capturedAt);
      return isZh ? `收藏于 ${iso}` : `Saved ${iso}`;
    }
    return '';
  }

  function formatXPostTimestamp(
    publishedAt: number,
    capturedAt: number,
    isZh: boolean,
  ): string {
    const usePublished = Number.isFinite(publishedAt) && publishedAt > 0;
    const ts = usePublished ? publishedAt : capturedAt;
    if (!Number.isFinite(ts) || ts <= 0) {
      return '';
    }
    const d = new Date(ts);
    const timePart = new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
      .format(d)
      .replace(/\s+/g, isZh ? '' : ' ');
    const datePart = isZh
      ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
      : d.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
    const combined = `${timePart} · ${datePart}`;
    return usePublished
      ? combined
      : isZh
        ? `收藏于 ${combined}`
        : `Saved ${combined}`;
  }

  function formatSafeHandle(
    handle: string | undefined,
    platformKey: Exclude<PlatformFilter, 'all'>,
    url: string,
    isZh: boolean,
  ): string {
    const clean = String(handle || '')
      .replace(/^@+/, '')
      .trim();
    const looksOpaque =
      !clean ||
      /^[0-9a-f]{20,}$/i.test(clean) ||
      /^MS4w/i.test(clean) ||
      clean.length > 32;
    if (!looksOpaque) {
      return `@${clean}`;
    }
    if (platformKey === 'xiaohongshu') {
      return isZh ? '小红书 · 笔记' : 'RedNote · Note';
    }
    if (platformKey === 'douyin') {
      return isZh ? '抖音 · 作品' : 'Douyin · Post';
    }
    if (platformKey === 'x') {
      return 'X';
    }
    if (platformKey === 'wechat') {
      return isZh ? '微信 · iLink' : 'WeChat · iLink';
    }
    if (url) {
      try {
        return new URL(url).hostname.replace(/^www\./, '');
      } catch {
        // Ignore malformed URLs.
      }
    }
    return isZh ? '本地收藏' : 'Saved locally';
  }

  function authorInitials(name: string, platformKey: string): string {
    const trimmed = String(name || '')
      .replace(/^@+/, '')
      .trim();
    if (!trimmed) {
      return platformKey === 'x'
        ? 'X'
        : platformKey === 'xiaohongshu'
          ? '红'
          : platformKey === 'douyin'
            ? '抖'
            : platformKey === 'wechat'
              ? '微'
              : 'M';
    }
    if (/[\u4e00-\u9fff]/.test(trimmed[0])) {
      return trimmed[0];
    }
    const parts = trimmed.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return trimmed.slice(0, 2).toUpperCase();
  }

  function formatTrashRemaining(trashedAt: number, isZh: boolean): string {
    if (!Number.isFinite(trashedAt) || trashedAt <= 0) {
      return isZh ? '24 小时后彻底删除' : 'Auto-deleted in 24h';
    }
    const leftMs = Math.max(0, trashedAt + TRASH_RETENTION_MS - Date.now());
    const totalMin = Math.ceil(leftMs / 60_000);
    if (totalMin <= 1) {
      return isZh ? '即将彻底删除' : 'Expiring soon';
    }
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hrs > 0) {
      return isZh
        ? `剩余 ${hrs}小时${mins > 0 ? `${mins}分` : ''} 后彻底删除`
        : `${hrs}h ${mins}m left`;
    }
    return isZh ? `剩余 ${mins} 分钟后彻底删除` : `${mins}m left`;
  }

  function isHeadlineRedundant(title: string, firstParagraph: string): boolean {
    const a = title.replace(/[\s\p{P}…]+/gu, '').toLowerCase();
    const b = firstParagraph.replace(/[\s\p{P}…]+/gu, '').toLowerCase();
    if (!a) {
      return true;
    }
    if (!b) {
      return false;
    }
    return b.startsWith(a) || a.startsWith(b.slice(0, Math.min(b.length, 24)));
  }

  function looksLikeBareUrl(text: string): boolean {
    return /^https?:\/\/\S+$/i.test(text.trim());
  }

  function isLocalMediaUrl(url?: string): boolean {
    return typeof url === 'string' && /^file:/i.test(url.trim());
  }

  function formatMediaSize(bytes?: number): string {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) {
      return '';
    }
    if (n >= 1024 * 1024 * 1024) {
      return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    if (n >= 1024 * 1024) {
      return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (n >= 1024) {
      return `${Math.round(n / 1024)} KB`;
    }
    return `${Math.round(n)} B`;
  }

  function canonicalSourceUrl(
    rawUrl: string,
    post?: ResourcePost | null,
  ): string {
    const candidate = String(post?.url || rawUrl || '').trim();
    if (candidate) {
      try {
        const parsed = new URL(candidate);
        const isXHost = /(^|\.)(?:x|twitter)\.com$/i.test(parsed.hostname);
        if (isXHost) {
          const statusMatch = /^\/([^/]+)\/status\/(\d+)/i.exec(parsed.pathname);
          if (statusMatch) {
            return `https://x.com/${statusMatch[1]}/status/${statusMatch[2]}`;
          }
          if (post?.platform === 'x' && /^\d+$/.test(String(post.id || ''))) {
            const handle = String(post.author?.handle || '')
              .replace(/^@+/, '')
              .trim();
            return `https://x.com/${handle || 'i'}/status/${post.id}`;
          }
        }
        return candidate;
      } catch {
        // Fall through to post-derived URL below.
      }
    }
    if (post?.platform === 'x' && /^\d+$/.test(String(post.id || ''))) {
      const handle = String(post.author?.handle || '')
        .replace(/^@+/, '')
        .trim();
      return `https://x.com/${handle || 'i'}/status/${post.id}`;
    }
    return candidate;
  }

  function inferSourceSlot(rawAccount: string, url: string): string {
    let host: string;
    try {
      host = new URL(url.includes('://') ? url : `https://${url}`).hostname;
    } catch {
      return 'web';
    }
    if (/(^|\.)(x\.com|twitter\.com|t\.co)$/.test(host)) {
      return 'x-1';
    }
    if (/(^|\.)(douyin\.com|iesdouyin\.com)$/.test(host)) {
      return 'douyin-1';
    }
    if (/(^|\.)(xiaohongshu\.com|xhslink\.com)$/.test(host)) {
      return rawAccount === 'xiaohongshu-2' ? rawAccount : 'xiaohongshu-1';
    }
    return 'web';
  }

  function decodeBasicHtmlEntities(raw: string): string {
    return String(raw || '')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&nbsp;/gi, ' ');
  }

  function prepareResourceMarkdown(
    rawText: string,
    stripTrailingTco: boolean,
  ): string {
    const cleaned = decodeBasicHtmlEntities(String(rawText || ''))
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!cleaned) {
      return '';
    }
    const lines = cleaned.split('\n').map(line => {
      const trimmed = line.trim();
      if (stripTrailingTco && /^https?:\/\/t\.co\/\S+$/i.test(trimmed)) {
        return '';
      }
      if (stripTrailingTco) {
        return line.replace(/\s+https?:\/\/t\.co\/\S+\s*$/i, '');
      }
      return line;
    });
    const out: string[] = [];
    for (const line of lines) {
      if (line === '' && out[out.length - 1] === '') {
        continue;
      }
      out.push(line);
    }
    return out.join('\n').trim();
  }

  function renderResourceMarkdownHtml(
    rawText: string,
    stripTrailingTco: boolean,
  ): string {
    const md = prepareResourceMarkdown(rawText, stripTrailingTco);
    if (!md) {
      return '';
    }
    const mdLib = (
      globalThis as typeof globalThis & {
        ChatMarkdown?: {render(text: string): HTMLElement};
      }
    ).ChatMarkdown;
    if (mdLib && typeof mdLib.render === 'function') {
      try {
        const node = mdLib.render(md);
        node.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(anchor => {
          const href = anchor.getAttribute('href') || '';
          if (/^https?:\/\//i.test(href)) {
            anchor.setAttribute('data-rl-url', href);
            anchor.setAttribute('href', '#');
            anchor.classList.add('rl-md-link');
          }
        });
        return node.innerHTML;
      } catch {
        // Fall through to clean paragraph fallback.
      }
    }
    return md
      .split(/\n{2,}/)
      .map(block => {
        const trimmed = block.trim();
        if (!trimmed) {
          return '';
        }
        if (looksLikeBareUrl(trimmed)) {
          return `<p><button type="button" class="rl-inline-link" data-rl-url="${esc(trimmed)}">${esc(trimmed)}</button></p>`;
        }
        return `<p>${esc(trimmed)}</p>`;
      })
      .filter(Boolean)
      .join('');
  }

  function isGenericPlatformTitle(raw: string): boolean {
    const clean = raw.trim().toLowerCase();
    return (
      !clean ||
      looksLikeBareUrl(clean) ||
      clean === '小红书' ||
      clean === 'xiaohongshu' ||
      clean === 'douyin' ||
      clean === '抖音' ||
      clean === 'x' ||
      clean === 'twitter' ||
      /^x\.com|^www\./.test(clean)
    );
  }

  function mount(
    host: HTMLElement,
    api: ResourceCollectionApi,
    options: {
      openTask(id: string): void;
      openCanvas(): void;
      openRightBrowser?(): void;
      startLearnChat?(prompt: string): void;
      openVaultNote?(relativePath?: string): void;
      onVaultUpdated?(): void;
    },
  ) {
    const t = (en: string, zh: string) =>
      document.documentElement.lang.startsWith('zh') ? zh : en;
    const isZh = () => document.documentElement.lang.startsWith('zh');

    let snapshot: ResourceResponse = {ok: true, items: [], projects: []};
    let loadedItems: Item[] = [];
    const cardLookup = new Map<string, Item>();
    let totalCount = 0;
    let libraryLoaded = false;
    let filteredCount = 0;
    let trashCount = 0;
    let hasMore = false;
    let platformCounts: Record<string, number> = {
      all: 0,
      xiaohongshu: 0,
      x: 0,
      douyin: 0,
      wechat: 0,
      web: 0,
      stash: 0,
    };

    let selected = '';
    let selectedItemDetail: Item | null = null;
    let platform: PlatformFilter = 'all';
    let viewScope: ViewScope = 'all';
    let activeGoalId = '';
    let topic = '';
    const savedSortRaw = localStorage.getItem('mp:collection-sort') || 'published-desc';
    let sort: ResourceSortMode =
      savedSortRaw === 'time'
        ? 'published-desc'
        : VALID_SORTS.includes(savedSortRaw as ResourceSortMode)
          ? (savedSortRaw as ResourceSortMode)
          : 'published-desc';
    let focus = '';
    let captureOpen = false;
    const savedToVaultIds = new Set<string>();
    const savedTodoIds = new Set<string>();
    let query = '';
    let searchTimer: ReturnType<typeof setTimeout> | undefined;
    let activeQuerySeq = 0;
    let lastQueryKey = '';
    let lastLibraryVersion: number | undefined;
    let loadingMore = false;
    let libraryScrollTop = 0;
    let loadObserver: IntersectionObserver | null = null;

    let tab: 'library' | 'sources' | 'browser' | 'trash' = 'library';
    let batchMode = false;
    const batchSelected = new Set<string>();
    let lastBatchAnchorId = '';
    let lastExportedPath = '';
    let armedDeleteKey = '';
    let armedDeleteTimer: ReturnType<typeof setTimeout> | undefined;
    let lastTrashedId = '';
    let visible = false;
    let dirty = false;
    let editorRevision = 0;
    let editVersion = 0;
    let saving: Promise<void> | null = null;
    let captureDraft = '';
    let capturing = false;
    let rulesDraft: string | null = null;
    let sourcePending = false;
    let wechatQrHidden = false;
    let sourceFeedback = '';
    let sourceError = false;
    let sourceTimer: ReturnType<typeof setTimeout> | undefined;
    let syncProgressTimer: ReturnType<typeof setTimeout> | undefined;
    let syncProgress: SyncProgressSnapshot | null = null;
    let syncDockDismissedRunId = 0;
    let syncDockExpanded = true;
    let downloadsOpen = false;
    let retryPending = false;
    let lastDownloadPanel: HTMLElement | undefined;
    let lastDownloadMarkup = '';
    let stashRefreshTimer: ReturnType<typeof setTimeout> | undefined;
    const browserAccounts = (api?.browserAccounts || []).map(account => ({
      ...account,
      name: t(account.englishLabel, account.label),
    }));
    const storedAccount = localStorage.getItem('mp:collection-account');
    const initialAccount = browserAccounts.find(account => account.id === storedAccount) || browserAccounts[0];
    let browserSlot: string = initialAccount?.id || '';
    let savedBrowserUrl: string = initialAccount?.url || '';
    const pending = new Set<string>();
    const preview = globalThis.ResourcePreviewView.create();
    let postGeneration = 0;
    let displayedPostId = '';
    let displayedPost: ResourcePost | null = null;
    let loadedPostError = '';
    let noticeTimer: ReturnType<typeof setTimeout> | undefined;
    let browserResizeFrame = 0;
    let lastBrowserKey = '';
    let browserActive = false;

    const browserObserver = new ResizeObserver(() => {
      if (visible && tab === 'browser') {
        cancelAnimationFrame(browserResizeFrame);
        browserResizeFrame = requestAnimationFrame(() => {
          const bounds = browserBounds();
          if (bounds) {
            void api.request('browser-command', {command: 'resize', sourceAccount: browserSlot, bounds});
          }
        });
      }
    });

    window.magicPointerDashboard?.browserView?.onState?.(state => {
      if (!visible || tab !== 'browser' || state.activeKey !== `collection:${browserSlot}`) {
        return;
      }
      if (state.url && (state.url !== 'about:blank' || browserSlot === 'web')) {
        savedBrowserUrl = state.url;
        lastBrowserKey = `${browserSlot}:${savedBrowserUrl}`;
      }
      const input = host.querySelector<HTMLInputElement>(
        '[data-rl-browser] input',
      );
      if (input && document.activeElement !== input) {
        input.value = savedBrowserUrl === 'about:blank' ? '' : savedBrowserUrl;
      }
      const capture = host.querySelector<HTMLButtonElement>('[data-rl-action=capture]');
      if (capture) {
        capture.disabled = savedBrowserUrl === 'about:blank';
      }
      const back = host.querySelector<HTMLButtonElement>(
        '[data-rl-browser-command=back]',
      );
      const forward = host.querySelector<HTMLButtonElement>(
        '[data-rl-browser-command=forward]',
      );
      if (back) {
        back.disabled = !state.canGoBack;
      }
      if (forward) {
        forward.disabled = !state.canGoForward;
      }
    });

    type DetailFields = Partial<ResourceCollection> & {
      url: string;
      title: string;
      note: string;
      summary: string;
      nextStep: string;
      decisionReason: string;
      coverage: string;
      error: string;
      projectId: string;
      sourceAccount: string;
      taskId: string;
      captureError: string;
      intent: ResourceIntent;
      state: ResourceState;
      revision: number;
      tags: string[];
    };
    const details = (item: Item): DetailFields => ({
      url: '',
      title: item.desc || item.text || '',
      note: '',
      summary: '',
      nextStep: '',
      decisionReason: '',
      coverage: '',
      error: '',
      projectId: '',
      sourceAccount: '',
      taskId: '',
      captureError: '',
      intent: 'reference',
      state: 'inbox',
      revision: 0,
      tags: [],
      ...(item.collection || {}),
    });

    const current = (): Item | undefined => {
      if (!selected) {
        return undefined;
      }
      if (selectedItemDetail && selectedItemDetail.id === selected) {
        return selectedItemDetail;
      }
      return cardLookup.get(selected);
    };

    const activeJobs = (): boolean =>
      Boolean(
        snapshot.source?.status === 'syncing' ||
          snapshot.histories?.some(job => job.status === 'running') ||
          loadedItems.some(item => item.collection?.captureStatus === 'loading'),
      );

    function syncReadingChrome(): void {
      const shellEl = host.querySelector<HTMLElement>('.rl-shell');
      if (shellEl) {
        shellEl.classList.toggle(
          'is-reading',
          tab === 'library' && Boolean(selected),
        );
      }
      renderSyncDock();
    }

    function pausePostMedia(release = false): void {
      host.querySelectorAll<HTMLMediaElement>('.rl-detail video, .rl-detail audio').forEach(el => {
        el.pause();
        if (release) {
          el.removeAttribute('src');
          el.load();
        }
      });
    }

    function status(
      message: string,
      error = false,
      actionHtml = '',
      durationMs = 3600,
    ): void {
      const el = host.querySelector<HTMLElement>('[data-rl-status]');
      if (!el) {
        return;
      }
      if (!message) {
        el.innerHTML = '';
        el.hidden = true;
        return;
      }
      el.classList.toggle('is-error', error);
      el.innerHTML = `<span class="rl-toast-msg">${esc(message)}</span>${actionHtml}<button type="button" class="rl-toast-close" data-rl-action="dismiss-toast" aria-label="${esc(t('Close', '关闭'))}">×</button>`;
      el.hidden = false;
      clearTimeout(noticeTimer);
      if (!error) {
        noticeTimer = setTimeout(() => {
          if (el.isConnected) {
            el.innerHTML = '';
            el.hidden = true;
          }
        }, durationMs);
      }
    }

    async function call(
      action: ResourceAction,
      input: ResourceRequest = {},
    ): Promise<ResourceResponse> {
      const result = await api.request(action, input);
      if (!result.ok) {
        throw new Error(result.error || t('Operation failed.', '操作未能完成。'));
      }
      return result;
    }

    function applyQueryResult(
      result: ResourceResponse,
      {append}: {append: boolean},
    ): void {
      snapshot = {
        ...snapshot,
        focus: result.focus ?? snapshot.focus,
        unfinished: result.unfinished ?? snapshot.unfinished,
        learningGoals: result.learningGoals ?? snapshot.learningGoals,
        organization: result.organization ?? snapshot.organization,
        projects: result.projects ?? snapshot.projects,
        source: result.source ?? snapshot.source,
        wechat: result.wechat ?? snapshot.wechat,
        histories: result.histories ?? snapshot.histories,
        accounts: result.accounts ?? snapshot.accounts,
      };
      const incoming = (result.items || []) as Item[];
      if (append) {
        const seen = new Set(loadedItems.map(item => item.id));
        const fresh = incoming.filter(item => !seen.has(item.id));
        loadedItems.push(...fresh);
        for (const item of fresh) {
          cardLookup.set(item.id, item);
        }
        appendCardsToGrid(fresh);
      } else {
        loadedItems = incoming;
        cardLookup.clear();
        for (const item of loadedItems) {
          cardLookup.set(item.id, item);
        }
      }
      totalCount = Number(result.totalCount ?? loadedItems.length);
      filteredCount = Number(result.filteredCount ?? loadedItems.length);
      if (typeof result.trashCount === 'number') {
        trashCount = result.trashCount;
      }
      hasMore = Boolean(result.hasMore);
      if (result.platformCounts) {
        platformCounts = result.platformCounts;
      }
      if (result.syncProgress) {
        applySyncProgress(result.syncProgress, false);
      } else {
        renderDownloads();
      }
      syncTrashBadge();
      if (selected && !dirty && cardLookup.has(selected)) {
        const nextRev = cardLookup.get(selected)!.collection?.revision ?? 0;
        if (nextRev > editorRevision) {
          editorRevision = nextRev;
        }
      }
    }

    function disarmDelete(): void {
      armedDeleteKey = '';
      if (armedDeleteTimer) {
        clearTimeout(armedDeleteTimer);
        armedDeleteTimer = undefined;
      }
      for (const el of host.querySelectorAll<HTMLElement>('.is-armed')) {
        el.classList.remove('is-armed');
        const orig = el.dataset.rlOrigLabel;
        if (orig !== undefined) {
          const span = el.querySelector<HTMLElement>('span');
          if (span) {
            span.textContent = orig;
          } else {
            el.textContent = orig;
          }
          delete el.dataset.rlOrigLabel;
        }
      }
    }

    function confirmTwoClick(
      key: string,
      btn: HTMLElement,
      confirmText: string,
    ): boolean {
      if (armedDeleteKey === key) {
        disarmDelete();
        return true;
      }
      disarmDelete();
      armedDeleteKey = key;
      btn.classList.add('is-armed');
      const span = btn.querySelector<HTMLElement>('span');
      if (span) {
        btn.dataset.rlOrigLabel = span.textContent || '';
        span.textContent = confirmText;
      } else {
        btn.dataset.rlOrigLabel = btn.textContent || '';
        btn.textContent = confirmText;
      }
      armedDeleteTimer = setTimeout(() => {
        disarmDelete();
      }, ARM_DELETE_TIMEOUT_MS);
      return false;
    }

    function syncTrashBadge(): void {
      const badge = host.querySelector<HTMLElement>('[data-rl-trash-count]');
      if (badge) {
        badge.textContent = trashCount > 0 ? String(trashCount) : '';
        badge.hidden = trashCount <= 0;
      }
      const headerCount = host.querySelector<HTMLElement>('[data-rl-header-count]');
      if (headerCount) {
        headerCount.textContent =
          tab === 'trash'
            ? String(trashCount)
            : String(totalCount || loadedItems.length);
      }
    }

    function buildListParams(offset: number): ResourceRequest {
      return {
        sort,
        focus: focus || undefined,
        platform: tab === 'trash' ? 'all' : platform,
        scope: tab === 'trash' ? 'trash' : viewScope,
        goalId: tab === 'trash' ? undefined : activeGoalId || undefined,
        topic: tab === 'library' && topic ? topic : undefined,
        offset,
        limit: PAGE_SIZE,
        compact: true,
      };
    }

    async function refresh(): Promise<void> {
      const seq = ++activeQuerySeq;
      const trimmed = query.trim();
      const action: ResourceAction =
        tab !== 'trash' && trimmed ? 'search' : 'list';
      const params = {
        ...buildListParams(0),
        ...(tab !== 'trash' && trimmed ? {text: trimmed} : {}),
      };
      const key = JSON.stringify(params);
      const result = await call(action, params);
      if (seq !== activeQuerySeq) {
        return;
      }
      if (result.summaryProgress) {
        renderSummaryProgress(result.summaryProgress);
      }
      libraryLoaded = true;
      if (tab === 'library' && !selected && !trimmed && sort !== 'importance' &&
          !activeGoalId && result.libraryVersion !== undefined &&
          lastLibraryVersion === result.libraryVersion && lastQueryKey === key &&
          host.querySelector('.rl-grid')) {
        snapshot.unfinished = result.unfinished;
        if (result.syncProgress) {
          applySyncProgress(result.syncProgress, false);
        }
        attachLoadSentinel();
        scheduleSourceRefresh();
        return;
      }
      lastLibraryVersion = result.libraryVersion;
      lastQueryKey = key;
      applyQueryResult(result, {append: false});
      if (!host.childElementCount) {
        render();
      } else if (tab === 'library') {
        renderControlsBar();
        renderTopics();
        renderList();
        renderBatchBar();
        if (selected && !dirty) {
          renderDetail();
        }
      } else if (tab === 'trash') {
        renderTrash();
      } else if (tab === 'sources') {
        syncSourceView();
      }
      scheduleSourceRefresh();
    }

    async function loadMore(): Promise<void> {
      if (loadingMore || !hasMore || tab !== 'library' || selected || !visible) {
        return;
      }
      loadingMore = true;
      updateLoadMoreFooter();
      const seq = activeQuerySeq;
      const trimmed = query.trim();
      const offset = loadedItems.length;
      try {
        const result = await call(trimmed ? 'search' : 'list', {
          ...buildListParams(offset),
          ...(trimmed ? {text: trimmed} : {}),
        });
        if (seq !== activeQuerySeq) {
          return;
        }
        applyQueryResult(result, {append: true});
      } finally {
        loadingMore = false;
        updateLoadMoreFooter();
      }
    }

    function formatSyncBytes(bytes: number): string {
      const v = Math.max(0, Number(bytes) || 0);
      if (v < 1024) {
        return `${v} B`;
      }
      if (v < 1024 * 1024) {
        return `${(v / 1024).toFixed(1)} KB`;
      }
      if (v < 1024 * 1024 * 1024) {
        return `${(v / (1024 * 1024)).toFixed(1)} MB`;
      }
      return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    function formatSyncSpeed(bytesPerSec: number): string {
      if (!bytesPerSec || bytesPerSec <= 0) {
        return '—';
      }
      return `${formatSyncBytes(bytesPerSec)}/s`;
    }

    function formatSyncEta(seconds: number | null, zh: boolean): string {
      if (seconds === null || seconds < 0) {
        return zh ? '估算中…' : 'Estimating…';
      }
      if (seconds === 0) {
        return zh ? '已完成' : 'Done';
      }
      if (seconds < 60) {
        return zh ? `约 ${seconds} 秒` : `~${seconds}s`;
      }
      const mins = Math.floor(seconds / 60);
      const secs = seconds % 60;
      if (mins < 60) {
        return zh
          ? `约 ${mins} 分 ${secs} 秒`
          : `~${mins}m ${secs}s`;
      }
      const hrs = Math.floor(mins / 60);
      const remMins = mins % 60;
      return zh ? `约 ${hrs} 小时 ${remMins} 分` : `~${hrs}h ${remMins}m`;
    }

    function syncAccountLabel(account: string): string {
      if (account === 'douyin-1') {
        return t('Douyin', '抖音');
      }
      if (account === 'x-1') {
        return 'X';
      }
      if (account === 'xiaohongshu-1') {
        return t('XHS 1', '小红书 1');
      }
      if (account === 'xiaohongshu-2') {
        return t('XHS 2', '小红书 2');
      }
      if (account === 'wechat-1') {
        return t('WeChat', '微信');
      }
      return account || t('Web', '网页');
    }

    function downloadReason(item: UnfinishedDownload): string {
      const message = item.error || '';
      if (item.status === 'loading') {
        return t('Downloading…', '正在下载…');
      }
      if (item.status === 'queued') {
        return syncProgress?.active ? t('Queued', '排队中') : t('Paused · retry to resume', '已暂停，可继续补下载');
      }
      if (item.status === 'auth_required' || /auth_required|verification_required/i.test(message)) {
        return t('Open the source to sign in or verify', '请打开原帖，登录或完成验证');
      }
      if (/post_unavailable/.test(message)) {
        return t('Post unavailable · check the original link', '暂时读不到原帖，请确认链接仍可访问');
      }
      if (/post_loading|timed out|timeout/i.test(message)) {
        return t('Page timed out', '原帖加载超时');
      }
      if (/codec|bvc2/i.test(message)) {
        return t('No playable version found', '暂未找到可播放的编码');
      }
      if (/HTTP (403|404)/i.test(message)) {
        return t('Media link expired or unavailable', '媒体地址过期或不可用');
      }
      if (/local download limit/i.test(message)) {
        return t('File exceeds the download limit', '文件超过下载上限');
      }
      if (/429|rate limit/i.test(message)) {
        return t('Rate limited · try later', '平台限频，请稍后重试');
      }
      if (/did not expose its video/.test(message)) {
        return t('Video missing from source page', '原帖没有提供视频地址');
      }
      if (/ERR_|fetch failed|network|length_mismatch/i.test(message)) {
        return t('Network or transfer interrupted', '网络异常或传输中断');
      }
      return item.status === 'partial'
        ? t('Some media are missing', '部分媒体未保存')
        : t('Download failed', '下载失败');
    }

    function renderDownloads(): void {
      const panel = host.querySelector<HTMLElement>('[data-rl-downloads]');
      if (!panel) {
        return;
      }
      const items = snapshot.unfinished || [];
      panel.hidden = !items.length || Boolean(selected) || (tab !== 'library' && tab !== 'sources');
      if (panel.hidden) {
        return;
      }
      const busy = retryPending || syncProgress?.active;
      const disabled = busy ? 'disabled' : '';
      const rows = downloadsOpen ? items.map(item => {
        const name = item.title.startsWith('http') ? item.url.split('?')[0] : item.title;
        return `<li>
          <span class="rl-sync-row-acct">${esc(syncAccountLabel(item.account))}</span>
          <div><strong>${esc(name)}</strong><span title="${esc(item.error)}">${esc(downloadReason(item))}</span></div>
          <button type="button" class="rl-btn-ghost" data-rl-download-link="${esc(item.id)}">${t('Open source', '打开原帖')}</button>
          <button type="button" class="rl-btn-ghost" data-rl-retry="${esc(item.id)}" ${disabled}>${t('Retry', '重试')}</button>
        </li>`;
      }).join('') : '';
      const markup = `<div class="rl-download-head">
        <button type="button" class="rl-download-toggle" data-rl-download-toggle aria-expanded="${downloadsOpen}">
          ${downloadsOpen ? '▾' : '▸'} ${t('Incomplete downloads', '未完成下载')} (${items.length})
        </button>
        <button type="button" class="rl-btn-ghost" data-rl-retry="" ${disabled}>${t('Retry all', '一键补下载')}</button>
      </div>${rows ? `<ul>${rows}</ul>` : ''}`;
      if (panel === lastDownloadPanel && markup === lastDownloadMarkup) {
        return;
      }
      const scroll = panel.querySelector('ul')?.scrollTop || 0;
      const toggleFocused = document.activeElement === panel.querySelector('[data-rl-download-toggle]');
      panel.innerHTML = markup;
      lastDownloadPanel = panel;
      lastDownloadMarkup = markup;
      if (scroll) {
        panel.querySelector('ul')?.scrollTo(0, scroll);
      }
      if (toggleFocused) {
        panel.querySelector<HTMLElement>('[data-rl-download-toggle]')?.focus({preventScroll: true});
      }
    }

    function applySyncProgress(next: SyncProgressSnapshot, refreshOnFinish = true): void {
      const wasActive = Boolean(syncProgress?.active);
      syncProgress = next;
      if (next.active && next.runId !== syncDockDismissedRunId) {
        syncDockDismissedRunId = 0;
      }
      renderSyncDock();
      scheduleSyncProgressPoll();
      if (refreshOnFinish && wasActive && !next.active && visible) {
        void refresh().catch(() => {});
      }
    }

    function scheduleSyncProgressPoll(): void {
      clearTimeout(syncProgressTimer);
      if (!visible || !syncProgress?.active) {
        return;
      }
      syncProgressTimer = setTimeout(() => {
        syncProgressTimer = undefined;
        if (!visible) {
          return;
        }
        void call('sync-progress', {})
          .then(res => {
            if (res.accounts) {
              snapshot = {...snapshot, accounts: res.accounts};
            }
            if (res.histories) {
              snapshot = {...snapshot, histories: res.histories};
            }
            if (res.unfinished) {
              snapshot.unfinished = res.unfinished;
            }
            if (res.syncProgress) {
              applySyncProgress(res.syncProgress);
            }
            if (tab === 'sources') {
              syncSourceView();
            }
          })
          .catch(() => {
            scheduleSyncProgressPoll();
          });
      }, 1000);
    }

    function renderSyncDock(): void {
      renderDownloads();
      const p = syncProgress;
      const syncBtn = host.querySelector<HTMLButtonElement>('[data-rl-sync-all]');
      if (syncBtn) {
        syncBtn.disabled = Boolean(p?.active) || retryPending;
        if (p?.active) {
          const pct =
            p.totalItems > 0
              ? Math.min(100, Math.round((p.completedItems / p.totalItems) * 100))
              : 0;
          syncBtn.classList.add('is-syncing');
          syncBtn.innerHTML = `<span class="rl-sync-dot"></span><span>${
            p.phase === 'scanning'
              ? t('Scanning…', '扫描增量…')
              : `${t('Syncing', '同步中')} ${p.completedItems}/${p.totalItems || '…'} (${pct}%)`
          }</span>`;
        } else {
          syncBtn.classList.remove('is-syncing');
          syncBtn.textContent = t('Sync', '同步');
        }
      }
      const dock = host.querySelector<HTMLElement>('[data-rl-sync-dock]');
      if (!dock) {
        return;
      }
      const shouldShow =
        Boolean(p) &&
        p!.phase !== 'idle' &&
        (p!.active || p!.runId !== syncDockDismissedRunId) &&
        (tab === 'library' || tab === 'sources') &&
        !selected;
      dock.hidden = !shouldShow;
      if (!shouldShow || !p) {
        dock.innerHTML = '';
        return;
      }
      const zh = isZh();
      const pct =
        p.totalItems > 0
          ? Math.min(100, Math.round((p.completedItems / p.totalItems) * 100))
          : p.active
            ? 0
            : 100;
      const cooldownSec =
        p.cooldownUntil > Date.now()
          ? Math.max(1, Math.ceil((p.cooldownUntil - Date.now()) / 1000))
          : 0;
      const titleText =
        p.phase === 'scanning'
          ? t('Checking incremental updates…', '正在识别本次新增收藏…')
          : p.phase === 'cooldown'
            ? t(
                `Safety cooldown (${cooldownSec}s)`,
                `防风控安全冷却中 · ${cooldownSec}s`,
              )
            : p.phase === 'downloading'
              ? t('Syncing collections', '正在同步与下载媒体')
              : t('Sync complete', '本次同步已完成');
      const incEntries = Object.entries(p.incrementalByAccount || {}).filter(
        ([, count]) => count > 0,
      );
      const incBreakdown = incEntries.length
        ? incEntries
            .map(([acct, count]) => `${syncAccountLabel(acct)} +${count}`)
            .join(' · ')
        : p.scanningAccounts.length
          ? `${t('Checking', '检查中')} ${p.scanningAccounts.map(syncAccountLabel).join(' / ')}`
          : '';
      const activeItem = p.currentItem;
      const activeMedia = activeItem?.activeMedia;
      const activeMediaPct =
        activeMedia && activeMedia.totalBytes > 0
          ? Math.min(
              100,
              Math.round((activeMedia.loadedBytes / activeMedia.totalBytes) * 100),
            )
          : 0;
      const activeMediaKind =
        activeMedia?.kind === 'video'
          ? t('Video', '视频')
          : activeMedia?.kind === 'audio'
            ? t('Audio', '音频')
            : activeMedia?.kind === 'file'
              ? t('File', '文件')
              : t('Image', '图片');
      const activeStageText = activeMedia
        ? `${activeMediaKind} ${activeMedia.mediaIndex}/${activeMedia.mediaTotal || 1} · ${formatSyncBytes(activeMedia.loadedBytes)}${
            activeMedia.totalBytes > 0
              ? ` / ${formatSyncBytes(activeMedia.totalBytes)} (${activeMediaPct}%)`
              : ''
          } · ${formatSyncSpeed(activeMedia.bytesPerSec)}`
        : activeItem?.stage === 'fetching_page'
          ? t('Reading original post…', '正在读取原帖与媒体地址…')
          : t('Saving to local library…', '正在写入本地库…');
      const scroll = dock.querySelector('.rl-sync-list')?.scrollTop || 0;
      const rowsHtml = (syncDockExpanded ? p.items : [])
        .map(item => {
          const icon =
            item.status === 'active'
              ? '<span class="rl-sync-st is-active">●</span>'
              : item.status === 'saved'
                ? '<span class="rl-sync-st is-saved">✓</span>'
                : item.status === 'partial'
                  ? '<span class="rl-sync-st is-partial">◐</span>'
                  : item.status === 'error'
                    ? '<span class="rl-sync-st is-error">✕</span>'
                    : '<span class="rl-sync-st is-queued">○</span>';
          const detailText =
            item.status === 'active'
              ? item.activeMedia
                ? `${formatSyncBytes(item.activeMedia.loadedBytes)}${
                    item.activeMedia.totalBytes > 0
                      ? ` / ${formatSyncBytes(item.activeMedia.totalBytes)}`
                      : ''
                  }`
                : t('In progress', '下载中')
              : item.status === 'queued'
                ? t('Queued', '排队中')
                : item.status === 'error'
                  ? item.error.slice(0, 60) || t('Failed', '失败')
                  : item.status === 'partial' && !item.mediaTotal
                    ? t('Incomplete', '未完成')
                  : `${item.bytes > 0 ? `${formatSyncBytes(item.bytes)} · ` : ''}${
                      item.mediaTotal > 0
                        ? `${item.mediaSaved}/${item.mediaTotal} ${t('media', '媒体')}`
                        : t('Saved', '已保存')
                    }${item.durationMs > 0 ? ` · ${(item.durationMs / 1000).toFixed(1)}s` : ''}`;
          return `<div class="rl-sync-row is-${item.status}">
            ${icon}
            <span class="rl-sync-row-acct">${esc(syncAccountLabel(item.account))}</span>
            <span class="rl-sync-row-title" title="${esc(item.title)}">${esc(item.title)}</span>
            <span class="rl-sync-row-meta" title="${esc(item.error || detailText)}">${esc(detailText)}</span>
          </div>`;
        })
        .join('');

      dock.innerHTML = `<div class="rl-sync-card ${p.active ? 'is-active' : 'is-done'}">
        <div class="rl-sync-head">
          <div class="rl-sync-head-left">
            <span class="rl-sync-indicator ${p.active ? 'is-live' : 'is-done'}"></span>
            <strong>${esc(titleText)}</strong>
            ${p.incrementalTotal ? `<span class="rl-sync-inc-pill">${t('Incremental', '本次增量')} +${p.incrementalTotal}</span>` : ''}
            ${incBreakdown ? `<span class="rl-sync-inc-sub">${esc(incBreakdown)}</span>` : ''}
          </div>
          <div class="rl-sync-head-actions">
            ${
              p.items.length
                ? `<button type="button" class="rl-btn-ghost rl-sync-mini-btn" data-rl-sync-toggle-list>${
                    syncDockExpanded
                      ? t(`Hide items (${p.items.length})`, `收起明细 (${p.items.length})`)
                      : t(`Items (${p.items.length})`, `展开明细 (${p.items.length})`)
                  }</button>`
                : ''
            }
            ${
              p.active
                ? `<button type="button" class="rl-btn-ghost rl-sync-mini-btn rl-danger-text" data-rl-sync-stop>${t('Stop', '停止')}</button>`
                : `<button type="button" class="rl-btn-ghost rl-sync-mini-btn" data-rl-sync-dismiss>${t('Dismiss', '关闭')}</button>`
            }
          </div>
        </div>
        <div class="rl-sync-progress-wrap">
          <div class="rl-sync-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
            <div class="rl-sync-bar-fill ${p.phase === 'scanning' && p.totalItems === 0 ? 'is-indeterminate' : ''}" style="width:${pct}%"></div>
          </div>
          <span class="rl-sync-pct">${p.completedItems} / ${p.totalItems} · ${pct}%</span>
        </div>
        <div class="rl-sync-metrics">
          <div><label>${t('Speed', '下载速度')}</label><strong>${esc(formatSyncSpeed(p.bytesPerSec))}</strong></div>
          <div><label>${t('Throughput', '处理速率')}</label><strong>${p.itemsPerMin > 0 ? `${p.itemsPerMin} ${t('/min', '条/分')}` : '—'}</strong></div>
          <div><label>${t('Downloaded', '已下载')}</label><strong>${esc(formatSyncBytes(p.bytesDownloaded))}</strong></div>
          <div><label>${t('Remaining', '预计剩余')}</label><strong>${esc(formatSyncEta(p.etaSeconds, zh))}</strong></div>
          <div><label>${t('Status', '结果')}</label><strong>${t('OK', '成功')} ${p.savedItems}${p.partialItems ? ` · ${t('Partial', '部分')} ${p.partialItems}` : ''}${p.failedItems ? ` · ${t('Fail', '失败')} ${p.failedItems}` : ''}</strong></div>
        </div>
        ${
          activeItem
            ? `<div class="rl-sync-active-item">
                <div class="rl-sync-active-top">
                  <span class="rl-sync-row-acct">${esc(syncAccountLabel(activeItem.account))}</span>
                  <span class="rl-sync-active-title">${esc(activeItem.title)}</span>
                  <span class="rl-sync-active-stage">${esc(activeStageText)}</span>
                </div>
                <div class="rl-sync-bar is-thin">
                  <div class="rl-sync-bar-fill ${!activeMedia || activeMedia.totalBytes === 0 ? 'is-indeterminate' : ''}" style="width:${activeMediaPct}%"></div>
                </div>
              </div>`
            : ''
        }
        ${
          syncDockExpanded && p.items.length
            ? `<div class="rl-sync-list">${rowsHtml}</div>`
            : ''
        }
      </div>`;
      if (scroll) {
        dock.querySelector('.rl-sync-list')?.scrollTo(0, scroll);
      }
    }

    function scheduleSourceRefresh(): void {
      clearTimeout(sourceTimer);
      if (!visible || selected) {
        return;
      }
      const wechatStatus = snapshot.wechat?.status;
      const wechatQrActive =
        tab === 'sources' &&
        (wechatStatus === 'qr_ready' || wechatStatus === 'scaned');
      if (tab === 'sources' || (activeJobs() && !syncProgress?.active)) {
        const delay = wechatQrActive ? 1500 : ACTIVE_POLL_INTERVAL_MS;
        sourceTimer = setTimeout(() => {
          sourceTimer = undefined;
          if (!visible || selected) {
            return;
          }
          if (wechatQrActive) {
            void call('wechat-status', {})
              .then(res => {
                if (res.wechat) {
                  snapshot = {...snapshot, wechat: res.wechat};
                  syncSourceView();
                }
                scheduleSourceRefresh();
              })
              .catch(() => {
                scheduleSourceRefresh();
              });
            return;
          }
          void refresh().catch(() => {});
        }, delay);
      }
    }

    function resolveTitleAndExcerpt(item: Item): {
      title: string;
      excerpt: string;
      platformKey: Exclude<PlatformFilter, 'all'>;
      isVideo: boolean;
      mediaCount: number;
      author: string;
      publishedAt: number;
      capturedAt: number;
      timeLabel: string;
      needsRetry: boolean;
    } {
      const detail = details(item);
      const pKey = platformKeyOf(item);
      const bridge = item.learningBridge;
      const rawTitle = String(detail.title || item.desc || '').trim();
      const rawExcerpt = stripTagSpam(
        String(
          item.searchSummary ||
            bridge?.lead ||
            detail.summary ||
            detail.sourceExcerpt ||
            item.text ||
            '',
        ),
      );

      let title = isGenericPlatformTitle(rawTitle) ? '' : stripTagSpam(rawTitle);
      if (!title) {
        title =
          rawExcerpt.slice(0, 68) ||
          (pKey === 'x'
            ? t('Saved X post', 'X 帖子摘录')
            : pKey === 'xiaohongshu'
              ? t('Xiaohongshu note', '小红书笔记')
              : pKey === 'douyin'
                ? t('Douyin video', '抖音视频')
                : pKey === 'wechat'
                  ? t('WeChat note', '微信收藏')
                  : item.app || t('Saved reference', '本地资料'));
      }
      let excerpt = '';
      if (rawExcerpt && !title.startsWith(rawExcerpt.slice(0, 18))) {
        excerpt = rawExcerpt;
      } else if (rawExcerpt.length > title.length + 14) {
        excerpt = rawExcerpt.slice(title.length).replace(/^[，。、,.:\s-]+/, '');
      }
      const isVideo =
        (item.videoCount || 0) > 0 ||
        pKey === 'douyin' ||
        /\.(mp4|webm|mov|m4v)(\?|$)/i.test(String(detail.thumbnailPath || item.relPath || ''));
      const mediaCount = Number(item.mediaCount || 0);
      const author = String(detail.authorName || '')
        .replace(/^@+/, '')
        .trim();
      const publishedAt = Number(item.publishedAt || detail.publishedAt || 0);
      const capturedAt = Number(item.capturedAt || 0);
      const timeLabel =
        formatCardPublishDate(publishedAt, capturedAt, isZh()) ||
        String(item.time || '');
      const needsRetry =
        detail.captureStatus === 'error' ||
        detail.captureStatus === 'auth_required';
      return {
        title,
        excerpt,
        platformKey: pKey,
        isVideo,
        mediaCount,
        author,
        publishedAt,
        capturedAt,
        timeLabel,
        needsRetry,
      };
    }

    function platformDisplayLabel(key: Exclude<PlatformFilter, 'all'>): string {
      if (key === 'xiaohongshu') {
        return t('RedNote', '小红书');
      }
      if (key === 'x') {
        return 'X';
      }
      if (key === 'douyin') {
        return t('Douyin', '抖音');
      }
      if (key === 'wechat') {
        return t('WeChat', '微信');
      }
      if (key === 'web') {
        return t('Web', '网页');
      }
      return t('Local', '本地');
    }

    function cardMarkup(item: Item): string {
      const info = resolveTitleAndExcerpt(item);
      const isSelected = selected === item.id;
      const isBatchPicked = batchMode && batchSelected.has(item.id);
      const safePreview =
        item.previewUrl &&
        !/\.(mp4|webm|mov|m4v)$/i.test(item.previewUrl)
          ? item.previewUrl
          : '';
      const rawSnippetSource = decodeBasicHtmlEntities(
        stripTagSpam(
          String(
            item.searchSummary ||
              item.text ||
              details(item).sourceExcerpt ||
              details(item).summary ||
              item.learningBridge?.lead ||
              info.excerpt ||
              info.title ||
              '',
          ),
        ),
      )
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      const coverSnippet = (
        rawSnippetSource || decodeBasicHtmlEntities(info.title)
      ).slice(0, 260);
      const mediaBadgeText = info.isVideo
        ? t('Video', '视频')
        : info.mediaCount > 1
          ? isZh()
            ? `${info.mediaCount}图`
            : `${info.mediaCount}`
          : '';
      const mediaBadge = mediaBadgeText
        ? `<span class="rl-media-badge">${esc(mediaBadgeText)}</span>`
        : '';
      const batchCheck = batchMode
        ? `<span class="rl-card-check ${isBatchPicked ? 'is-checked' : ''}" aria-hidden="true">${
            isBatchPicked
              ? '<svg viewBox="0 0 16 16"><path d="M3.5 8.2l3 3 6-6.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
              : ''
          }</span>`
        : '';
      const cover = safePreview
        ? `<div class="rl-card-cover"><img src="${esc(safePreview)}" loading="lazy" decoding="async" alt="" />${mediaBadge}${batchCheck}</div>`
        : `<div class="rl-card-cover rl-cover-typo"><span class="rl-typo-mark">${platformGlyph(info.platformKey)}</span><p class="rl-typo-quote">${esc(coverSnippet)}</p>${mediaBadge}${batchCheck}</div>`;
      const metaParts = [info.author, info.timeLabel].filter(Boolean);
      const showExcerpt = Boolean(safePreview && (item.searchSummary || info.excerpt));
      const cardActions = batchMode
        ? ''
        : `<button type="button" class="rl-card-icon-btn" data-rl-action="copy-md" data-rl-target-id="${esc(item.id)}" title="${esc(t('Copy Markdown', '复制 Markdown'))}" aria-label="${esc(t('Copy Markdown', '复制 Markdown'))}">
                <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M11 5V3.6A1.1 1.1 0 0 0 9.9 2.5H4.1A1.1 1.1 0 0 0 3 3.6v6.8A1.1 1.1 0 0 0 4.1 11.5H5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
              </button>
              <button type="button" class="rl-card-icon-btn" data-rl-action="export-md" data-rl-target-id="${esc(item.id)}" title="${esc(t('Export .md file', '导出 .md 文件'))}" aria-label="${esc(t('Export .md file', '导出 .md 文件'))}">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.2M5.2 7.2L8 10l2.8-2.8M3 12.2v.6A1.2 1.2 0 0 0 4.2 14h7.6a1.2 1.2 0 0 0 1.2-1.2v-.6" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              <button type="button" class="rl-card-del" data-rl-action="trash" data-rl-target-id="${esc(item.id)}" title="${esc(t('Move to Trash (click twice)', '移入回收站（需点击两次）'))}" aria-label="${esc(t('Delete post', '删除帖子'))}">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 4.4h9.6M6.2 4.4V3.1a.8.8 0 0 1 .8-.8h2a.8.8 0 0 1 .8.8v1.3M4.6 4.4l.6 8.3a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.6-8.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>
                <span></span>
              </button>`;
      return `<article role="button" tabindex="0" class="rl-card ${isSelected ? 'is-selected' : ''} ${batchMode ? 'is-batch-mode' : ''} ${isBatchPicked ? 'is-batch-selected' : ''}" data-rl-id="${esc(item.id)}" aria-pressed="${batchMode ? isBatchPicked : isSelected}">
        ${cover}
        <div class="rl-card-body">
          <h3 class="rl-card-title">${esc(decodeBasicHtmlEntities(info.title))}</h3>
          ${showExcerpt ? `<p class="rl-card-excerpt">${esc(item.searchSummary || decodeBasicHtmlEntities(info.excerpt))}</p>` : ''}
          <div class="rl-card-meta">
            <span class="rl-card-source" title="${esc(platformDisplayLabel(info.platformKey))}">${platformGlyph(info.platformKey)}${metaParts.length ? `<span>${esc(metaParts.join(' · '))}</span>` : ''}</span>
            <span class="rl-card-meta-right">
              ${
                info.needsRetry
                  ? `<span class="rl-dot-warn" title="${esc(t('Capture needs attention', '待重试抓取'))}"></span>`
                  : ''
              }
              ${cardActions}
            </span>
          </div>
        </div>
      </article>`;
    }

    function renderBatchBar(): void {
      const bar = host.querySelector<HTMLElement>('[data-rl-batch-bar]');
      const toggleBtn = host.querySelector<HTMLButtonElement>('[data-rl-batch-toggle]');
      if (toggleBtn) {
        toggleBtn.classList.toggle('is-active', batchMode);
        toggleBtn.setAttribute('aria-pressed', String(batchMode));
        toggleBtn.hidden = tab !== 'library' || Boolean(selected);
        toggleBtn.textContent = batchMode
          ? t('Done', '退出批量')
          : t('Manage', '批量管理');
      }
      if (!bar) {
        return;
      }
      if (!batchMode || tab !== 'library' || selected) {
        bar.hidden = true;
        bar.innerHTML = '';
        return;
      }
      const n = batchSelected.size;
      const allVisibleSelected =
        loadedItems.length > 0 &&
        loadedItems.every(item => batchSelected.has(item.id));
      bar.hidden = false;
      bar.innerHTML = `<div class="rl-batch-inner">
        <div class="rl-batch-left">
          <strong class="rl-batch-count">${
            isZh() ? `已选 ${n} 项` : `${n} selected`
          }</strong>
          <button type="button" class="rl-batch-link" data-rl-batch-act="${allVisibleSelected ? 'clear' : 'select-all'}">${
            allVisibleSelected
              ? t('Clear', '取消全选')
              : t(`Select all (${loadedItems.length})`, `全选当前 (${loadedItems.length})`)
          }</button>
        </div>
        <div class="rl-batch-actions">
          <button type="button" class="rl-btn-ghost" data-rl-batch-act="copy-md" ${n ? '' : 'disabled'}>${t('Copy MD', '复制 MD')}</button>
          <button type="button" class="rl-btn-ghost" data-rl-batch-act="export-file" ${n ? '' : 'disabled'}>${t('Export 1 .md', '合并导出 .md')}</button>
          <button type="button" class="rl-btn-primary" data-rl-batch-act="export-folder" ${n ? '' : 'disabled'}>${t('Export .md folder', '逐条导出 .md')}</button>
          <button type="button" class="rl-btn-ghost rl-danger-text" data-rl-batch-act="trash" ${n ? '' : 'disabled'}><span>${t('Delete', '批量删除')}</span></button>
          <button type="button" class="rl-batch-close" data-rl-batch-act="done" aria-label="${esc(t('Exit batch mode', '退出批量管理'))}">×</button>
        </div>
      </div>`;
    }

    function renderControlsBar(): void {
      const seg = host.querySelector<HTMLElement>('[data-rl-platform-bar]');
      if (!seg) {
        return;
      }
      const platformButtons: Array<{id: PlatformFilter; label: string; count: number}> = [
        {id: 'all', label: t('All', '全部'), count: platformCounts.all || totalCount},
        {
          id: 'xiaohongshu',
          label: t('RedNote', '小红书'),
          count: platformCounts.xiaohongshu || 0,
        },
        {id: 'x', label: 'X', count: platformCounts.x || 0},
        {id: 'douyin', label: t('Douyin', '抖音'), count: platformCounts.douyin || 0},
        {id: 'wechat', label: t('WeChat', '微信'), count: platformCounts.wechat || 0},
      ];
      if ((platformCounts.web || 0) > 0 || platform === 'web') {
        platformButtons.push({
          id: 'web',
          label: t('Web', '网页'),
          count: platformCounts.web || 0,
        });
      }
      if ((platformCounts.stash || 0) > 0 || platform === 'stash') {
        platformButtons.push({
          id: 'stash',
          label: t('Local', '本地'),
          count: platformCounts.stash || 0,
        });
      }
      seg.innerHTML = platformButtons
        .map(b => {
          const inner =
            b.id === 'all'
              ? `<span>${esc(b.label)}</span>`
              : `<span class="rl-seg-icon">${platformGlyph(b.id)}</span>`;
          return `<button type="button" class="rl-seg-btn ${b.id !== 'all' ? 'is-icon-pill' : ''} ${platform === b.id ? 'is-on' : ''}" data-rl-platform="${b.id}" title="${esc(b.label)}" aria-label="${esc(b.label)}" aria-pressed="${platform === b.id}">${inner}${b.count > 0 ? `<small>${b.count}</small>` : ''}</button>`;
        })
        .join('');

      const countPill = host.querySelector<HTMLElement>('[data-rl-header-count]');
      if (countPill) {
        countPill.textContent = String(totalCount || loadedItems.length);
      }
    }

    function renderTopics(): void {
      const strip = host.querySelector<HTMLElement>('[data-rl-topics]');
      if (!strip) {return;}
      const overview = snapshot.organization;
      const options = overview?.topics || [];
      strip.hidden = !options.length && !overview?.unclassifiedCount && !topic;
      if (strip.hidden) {return;}
      const all = [{name: '', label: t('All topics', '全部主题'), count: 0},
        ...options.map(item => ({...item, label: item.name})),
        ...(overview?.unclassifiedCount ? [{name: '__unclassified__', label: t('Unclassified', '待归类'), count: overview.unclassifiedCount}] : []),
      ];
      if (topic && !all.some(option => option.name === topic)) {
        all.push({name: topic, label: topic === '__unclassified__' ? t('Unclassified', '待归类') : topic, count: 0});
      }
      const top = all.slice(0, 6);
      const selected = all.find(option => option.name === topic);
      if (selected && !top.includes(selected)) {top.push(selected);}
      strip.innerHTML = top.map(option =>
        `<button type="button" class="rl-topic-pill" data-rl-topic="${esc(option.name)}" aria-pressed="${topic === option.name}">${esc(option.label)}${option.count ? ` <small>${option.count}</small>` : ''}</button>`
      ).join('') + (all.length > top.length ? `<select class="rl-select" data-rl-topic-select aria-label="${t('Browse topics', '浏览主题')}"><option value="" selected disabled>${t('More topics', '更多主题')}</option>${all.filter(option => !top.includes(option)).map(option => `<option value="${esc(option.name)}">${esc(option.label)} (${option.count})</option>`).join('')}</select>` : '');
    }

    async function chooseTopic(next: string): Promise<void> {
      if (selected) {
        await closeDetail();
        if (selected) {return;}
      }
      topic = next;
      await refresh();
    }

    function renderLibrary(): void {
      const content = host.querySelector<HTMLElement>('.rl-content');
      if (!content) {
        return;
      }
      syncReadingChrome();
      const filterChoices: Array<[ViewScope, string]> = [
        ['all', t('All items', '全部状态')],
        ['saved', t('Saved offline', '已保存')],
        ['queued', t('Needs capture', '待抓取')],
        ['review', t('Organized', '已整理')],
      ];
      content.innerHTML = `<div class="rl-library">
        <div class="rl-controls">
          <div class="rl-segmented" data-rl-platform-bar role="group" aria-label="${t('Platform filter', '平台筛选')}"></div>
          <div class="rl-controls-right">
            <label class="rl-search-wrap">
              <svg class="rl-search-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.7 10.7L14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
              <input class="rl-search" type="search" value="${esc(query)}" placeholder="${t('Search', '搜索')}" aria-label="${t('Search resources', '搜索收藏资料')}" />
            </label>
            <select class="rl-select" data-rl-view-filter aria-label="${t('Status filter', '状态筛选')}">${filterChoices
              .map(
                ([value, label]) =>
                  `<option value="${value}" ${viewScope === value ? 'selected' : ''}>${label}</option>`,
              )
              .join('')}</select>
            <select class="rl-select" data-rl-sort aria-label="${t('Sort order', '排序方式')}">
              <option value="published-desc" ${sort === 'published-desc' || sort === 'time' ? 'selected' : ''}>${t('Published: Newest', '最新发布（从近到早）')}</option>
              <option value="published-asc" ${sort === 'published-asc' ? 'selected' : ''}>${t('Published: Oldest', '最早发布（从早到近）')}</option>
              <option value="captured-desc" ${sort === 'captured-desc' ? 'selected' : ''}>${t('Saved: Recent', '最近收藏')}</option>
              <option value="captured-asc" ${sort === 'captured-asc' ? 'selected' : ''}>${t('Saved: Oldest', '最早收藏')}</option>
              <option value="importance" ${sort === 'importance' ? 'selected' : ''}>${t('Study Relevance', '学习相关')}</option>
              <option value="author-asc" ${sort === 'author-asc' ? 'selected' : ''}>${t('Author (A–Z)', '按作者排列')}</option>
              <option value="length-desc" ${sort === 'length-desc' ? 'selected' : ''}>${t('Longest Posts', '长文优先')}</option>
              <option value="media-desc" ${sort === 'media-desc' ? 'selected' : ''}>${t('Most Media', '多图 / 视频优先')}</option>
            </select>
          </div>
        </div>
        <div class="rl-topics" data-rl-topics role="group" aria-label="${t('Topics', '主题')}" hidden></div>
        <div class="rl-capture-drawer" data-rl-capture-drawer ${captureOpen ? '' : 'hidden'}>
          <form class="rl-capture" data-rl-capture>
            <textarea name="text" rows="1" placeholder="${t('Paste a link or write a note…', '粘贴链接或输入想法…')}" aria-label="${t('Text or link to save', '要保存的文字或链接')}" required>${esc(captureDraft)}</textarea>
            <button type="button" class="rl-btn-ghost" data-rl-action="files">${t('Files…', '选择文件')}</button>
            <button type="submit" class="rl-btn-primary" ${capturing ? 'disabled' : ''}>${t('Save', '保存')}</button>
          </form>
        </div>
        <div class="rl-focus" ${sort === 'importance' ? '' : 'hidden'}>
          <label><span>${t('Focus', '关注主题')}</span><input data-rl-focus value="${esc(focus)}" placeholder="${esc(snapshot.focus || t('Optional keywords…', '可选聚焦关键词…'))}" /></label>
        </div>
        <div class="rl-list" role="region" aria-label="${t('Saved library', '收藏列表')}"></div>
        <div class="rl-detail" ${selected ? '' : 'hidden'}></div>
      </div>`;
      renderControlsBar();
      renderTopics();
      renderList();
      renderBatchBar();
      if (selected) {
        renderDetail();
      }
    }

    function attachLoadSentinel(): void {
      loadObserver?.disconnect();
      const sentinel = host.querySelector<HTMLElement>('[data-rl-sentinel]');
      if (!sentinel || !hasMore || selected || tab !== 'library') {
        return;
      }
      loadObserver = new IntersectionObserver(
        entries => {
          if (entries.some(e => e.isIntersecting)) {
            void loadMore();
          }
        },
        {rootMargin: '420px 0px'},
      );
      loadObserver.observe(sentinel);
    }

    function appendCardsToGrid(fresh: Item[]): void {
      const grid = host.querySelector<HTMLElement>('.rl-grid');
      if (!grid || !fresh.length) {
        return;
      }
      grid.insertAdjacentHTML('beforeend', fresh.map(cardMarkup).join(''));
      attachLoadSentinel();
    }

    function updateLoadMoreFooter(): void {
      const footer = host.querySelector<HTMLElement>('.rl-list-footer');
      if (!footer) {
        return;
      }
      if (!loadedItems.length) {
        footer.innerHTML = '';
        return;
      }
      footer.innerHTML = hasMore
        ? `<div class="rl-sentinel" data-rl-sentinel></div><button type="button" class="rl-load-more" data-rl-action="more" data-rl-more ${loadingMore ? 'disabled' : ''}>${
            loadingMore
              ? t('Loading…', '正在加载…')
              : `${t('Load more', '加载更多')} · ${loadedItems.length} / ${filteredCount}`
          }</button>`
        : `<p class="rl-end-caption">${loadedItems.length} ${t('items', '条')}</p>`;
      attachLoadSentinel();
    }

    function renderList(): void {
      const listHost = host.querySelector<HTMLElement>('.rl-list');
      if (!listHost) {
        return;
      }
      if (selected) {
        listHost.hidden = true;
        loadObserver?.disconnect();
        return;
      }
      listHost.hidden = false;
      if (!loadedItems.length) {
        loadObserver?.disconnect();
        if (!libraryLoaded) {
          listHost.innerHTML = `<p class="rl-end-caption" role="status">${t('Loading saved resources…','正在读取收藏…')}</p>`;
          return;
        }
        listHost.innerHTML =
          query.trim() || platform !== 'all' || viewScope !== 'all' || activeGoalId || topic
            ? `<div class="rl-empty"><h3>${t('No matching resources', '没有匹配的收藏')}</h3><p>${t('Try clearing your search or switching platform filters.', '试试清除搜索词或切换上方平台筛选。')}</p><button type="button" class="rl-btn-ghost" data-rl-action="clear-search">${t('Reset filters', '重置筛选')}</button></div>`
            : `<div class="rl-empty"><h3>${t('Your library is empty', '资源库还是空的')}</h3><p>${t('Save links, social posts, screenshots, or connect accounts in Sources.', '点击右上角“+ 添加”收藏网页与笔记，或在“来源”中同步你的账号。')}</p><button type="button" class="rl-btn-primary" data-rl-tab="sources">${t('Open Sources', '管理来源')}</button></div>`;
        return;
      }
      listHost.innerHTML = `<div class="rl-grid">${loadedItems.map(cardMarkup).join('')}</div><div class="rl-list-footer"></div>`;
      updateLoadMoreFooter();
    }

    async function openSaved(nextId = ''): Promise<void> {
      if (!nextId) {
        await closeDetail();
        if (visible && !dirty && tab !== 'library') {
          tab = 'library';
          render();
          await refresh();
        }
        return;
      }
      disarmDelete();
      if (!(await savePending()) || !visible) {
        return;
      }
      const scroller = host.querySelector<HTMLElement>('.rl-content');
      if (scroller) {
        libraryScrollTop = scroller.scrollTop;
      }
      pausePostMedia(true);
      if (tab !== 'library') {
        tab = 'library';
        render();
      }
      selected = nextId;
      selectedItemDetail = cardLookup.get(nextId) || null;
      dirty = false;
      editVersion = 0;
      editorRevision = selectedItemDetail?.collection?.revision ?? 0;
      displayedPost = null;
      displayedPostId = '';
      loadedPostError = '';
      if (!selectedItemDetail) {
        await loadPost(nextId);
        if (visible && selected === nextId && !selectedItemDetail) {
          await closeDetail();
          status(t('Could not open this saved item.', '没有找到这条收藏的本机资料。'), true);
        }
        return;
      }
      renderDetail();
      host.querySelector<HTMLElement>('.rl-content')?.scrollTo({top: 0});
    }

    async function closeDetail(): Promise<void> {
      if (!(await savePending())) {
        return;
      }
      pausePostMedia(true);
      selected = '';
      selectedItemDetail = null;
      displayedPostId = '';
      displayedPost = null;
      loadedPostError = '';
      dirty = false;
      syncReadingChrome();
      const detailEl = host.querySelector<HTMLElement>('.rl-detail');
      if (detailEl) {
        detailEl.hidden = true;
        detailEl.innerHTML = '';
      }
      renderList();
      renderBatchBar();
      scheduleSourceRefresh();
      const scroller = host.querySelector<HTMLElement>('.rl-content');
      if (scroller) {
        requestAnimationFrame(() => {
          scroller.scrollTop = libraryScrollTop;
        });
      }
    }

    function renderDetail(): void {
      syncReadingChrome();
      const listHost = host.querySelector<HTMLElement>('.rl-list');
      const detailHost = host.querySelector<HTMLElement>('.rl-detail');
      const item = current();
      if (!detailHost || !item) {
        if (detailHost) {
          detailHost.hidden = true;
        }
        if (listHost) {
          listHost.hidden = false;
        }
        return;
      }
      if (listHost) {
        listHost.hidden = true;
      }
      detailHost.hidden = false;

      const info = resolveTitleAndExcerpt(item);
      const d = details(item);
      const bridge = item.learningBridge;
      const vaultDone = savedToVaultIds.has(item.id);
      const todoDone = savedTodoIds.has(item.id);

      const post =
        displayedPost && displayedPostId === item.id ? displayedPost : null;
      const isLoadingPost =
        Boolean(d.postPath) && !post && !loadedPostError;
      if (d.postPath && displayedPostId !== item.id) {
        void loadPost(item.id);
      }

      const rawText = post?.text || item.text || d.sourceExcerpt || d.summary || '';
      const split = splitPostParagraphs(rawText);
      const paragraphs =
        bridge?.paragraphs && bridge.paragraphs.length
          ? bridge.paragraphs
          : split.paragraphs;
      const cleanTags = (
        bridge?.cleanTags && bridge.cleanTags.length
          ? bridge.cleanTags
          : split.cleanTags
      ).slice(0, 6);

      const postTitleCandidate =
        post?.title && !isGenericPlatformTitle(post.title)
          ? stripTagSpam(post.title)
          : info.title;
      const showDistinctTitle =
        Boolean(postTitleCandidate) &&
        !isHeadlineRedundant(postTitleCandidate, paragraphs[0] || '');

      const indexedMedia = post ? post.media.map((m, idx) => ({m, idx})) : [];
      const videoMedia = indexedMedia.filter(
        ({m}) => m.kind === 'video' && isLocalMediaUrl(m.localUrl),
      );
      const missingVideoMedia = indexedMedia.filter(
        ({m}) => m.kind === 'video' && !isLocalMediaUrl(m.localUrl),
      );
      const imageMedia = indexedMedia.filter(
        ({m}) => m.kind === 'image' && isLocalMediaUrl(m.localUrl),
      );
      const audioMedia = indexedMedia.filter(
        ({m}) => m.kind === 'audio' && isLocalMediaUrl(m.localUrl),
      );

      const mediaBlocks: string[] = [];
      if (videoMedia.length) {
        const posterUrl = imageMedia[0]?.m.localUrl || '';
        mediaBlocks.push(
          `<div class="rl-xpost-media-frame">${videoMedia
            .map(({m, idx}) => {
              const sizeLabel = formatMediaSize(m.bytes);
              const metaText = sizeLabel
                ? `${t('Local video', '本地下载版')} · ${sizeLabel}`
                : t('Local video', '本地下载版');
              return `<div class="rl-xpost-video-item">
                <video class="rl-xpost-video" controls playsinline preload="metadata"${posterUrl ? ` poster="${esc(posterUrl)}"` : ''} src="${esc(m.localUrl!)}"></video>
                <div class="rl-xpost-video-bar">
                  <span class="rl-xpost-video-badge">${esc(metaText)}</span>
                  <button type="button" class="rl-xpost-video-open" data-rl-open-media="${idx}">${t('Open file', '打开本地视频')} ↗</button>
                </div>
              </div>`;
            })
            .join('')}</div>`,
        );
      } else if (missingVideoMedia.length) {
        mediaBlocks.push(
          `<div class="rl-xpost-video-missing">
            <div class="rl-xpost-video-missing-copy">
              <strong>${t('Local video not downloaded yet', '视频尚未下载到本地')}</strong>
              <span>${t('Learning harness only plays downloaded local videos rather than web embeds.', '资源库仅播放本地已下载视频，不会直接加载原网页视频流。')}</span>
            </div>
            <button type="button" class="rl-btn-ghost" data-rl-action="capture-source">${t('Download now', '立即下载本地版')}</button>
          </div>`,
        );
      }
      const galleryImages =
        videoMedia.length && imageMedia.length === 1 ? [] : imageMedia;
      if (galleryImages.length) {
        const gridClass =
          galleryImages.length === 1
            ? 'is-single'
            : galleryImages.length === 2
              ? 'is-two'
              : galleryImages.length <= 4
                ? 'is-four'
                : 'is-grid';
        mediaBlocks.push(
          `<div class="rl-xpost-media-frame rl-xpost-gallery ${gridClass}" data-media-count="${galleryImages.length}">${galleryImages
            .map(
              ({m, idx}) =>
                `<button type="button" class="rl-xpost-photo" data-rl-media="${idx}" aria-label="${t('Enlarge image', '查看大图')} ${idx + 1}"><img src="${esc(m.localUrl!)}" loading="lazy" decoding="async" alt="" /></button>`,
            )
            .join('')}</div>`,
        );
      } else if (
        !post &&
        item.previewUrl &&
        !/\.(mp4|webm|mov|m4v)$/i.test(item.previewUrl)
      ) {
        mediaBlocks.push(
          `<div class="rl-xpost-media-frame rl-xpost-gallery is-single"><div class="rl-xpost-photo"><img src="${esc(item.previewUrl)}" decoding="async" alt="" /></div></div>`,
        );
      }
      if (audioMedia.length) {
        mediaBlocks.push(
          `<div class="rl-xpost-audio">${audioMedia
            .map(
              ({m}) =>
                `<audio controls preload="metadata" src="${esc(m.localUrl!)}"></audio>`,
            )
            .join('')}</div>`,
        );
      }
      const hasFileAttachment =
        item.media === 'file' &&
        Boolean(item.relPath) &&
        !imageMedia.length &&
        !videoMedia.length;
      if (hasFileAttachment) {
        const fileLabel = item.relPath.split(/[\\/]/).pop() || d.title || t('Attachment', '本地文件');
        mediaBlocks.push(
          `<div class="rl-xpost-file-card">
            <div class="rl-xpost-file-info">
              <span class="rl-xpost-file-icon" aria-hidden="true">📄</span>
              <div>
                <strong>${esc(d.title || fileLabel)}</strong>
                <span>${esc(fileLabel)}</span>
              </div>
            </div>
            <button type="button" class="rl-btn-ghost" data-rl-action="original">${t('Open file', '打开原件')}</button>
          </div>`,
        );
      }
      const mediaHtml = mediaBlocks.length
        ? `<div class="rl-xpost-media">${mediaBlocks.join('')}</div>`
        : '';

      const hasLocalVisualMedia = videoMedia.length > 0 || imageMedia.length > 0;
      const renderedMdHtml = renderResourceMarkdownHtml(
        rawText,
        info.platformKey === 'x' && hasLocalVisualMedia,
      );
      const proseHtml = isLoadingPost
        ? `<div class="rl-reader-loading" data-rl-post aria-busy="true"><span class="rl-skeleton-line"></span><span class="rl-skeleton-line short"></span><span class="rl-skeleton-line"></span></div>`
        : `<div class="rl-xpost-prose rl-md-prose" data-rl-post>${
            showDistinctTitle
              ? `<h1 class="rl-xpost-title">${esc(postTitleCandidate)}</h1>`
              : ''
          }${
            renderedMdHtml
              ? `<div class="rl-md-content">${renderedMdHtml}</div>`
              : `<p class="rl-reader-empty-note">${esc(
                  loadedPostError ||
                    d.captureError ||
                    t(
                      'No full text captured for this item yet.',
                      '此条收藏暂无正文摘录。',
                    ),
                )}</p>`
          }${
            cleanTags.length
              ? `<div class="rl-xpost-tags">${cleanTags.map(tag => `<span>#${esc(tag)}</span>`).join('')}</div>`
              : ''
          }${
            bridge?.goalMatch
              ? `<div class="rl-reader-goal">${esc(bridge.goalMatch.reason)}</div>`
              : ''
          }</div>`;

      const authorStr =
        String(post?.author?.name || info.author || '').trim() ||
        platformDisplayLabel(info.platformKey);
      const handleStr = formatSafeHandle(
        post?.author?.handle || item.authorHandle,
        info.platformKey,
        d.url,
        isZh(),
      );
      const initials = authorInitials(authorStr, info.platformKey);
      const pubTs = Number(post?.publishedAt || info.publishedAt || 0);
      const capTs = Number(post?.capturedAt || info.capturedAt || 0);
      const fullTimestamp = formatXPostTimestamp(pubTs, capTs, isZh());
      const mediaSummary = videoMedia.length
        ? isZh()
          ? `${videoMedia.length} 个视频`
          : `${videoMedia.length} video`
        : galleryImages.length
          ? isZh()
            ? `${galleryImages.length} 张图片`
            : `${galleryImages.length} photos`
          : '';
      const savedSubNote =
        pubTs > 0 && capTs > 0 && formatIsoDate(pubTs) !== formatIsoDate(capTs)
          ? isZh()
            ? `收藏于 ${formatIsoDate(capTs)}`
            : `Saved ${formatIsoDate(capTs)}`
          : '';
      const timestampParts = [
        fullTimestamp,
        platformDisplayLabel(info.platformKey),
        mediaSummary,
        savedSubNote,
      ].filter(Boolean);

      const exactSourceUrl = canonicalSourceUrl(d.url, post);
      detailHost.innerHTML = `<div class="rl-reader">
        <div class="rl-reader-topbar">
          <div class="rl-reader-topbar-inner">
            <button type="button" class="rl-back-btn" data-rl-action="close">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3.8M7.6 4L3.6 8l4 4" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <span>${t('Post', '帖子')}</span>
            </button>
            <div class="rl-reader-topbar-meta">
              <button type="button" class="rl-pill-btn" data-rl-action="copy-md">${t('Copy MD', '复制 MD')}</button>
              <button type="button" class="rl-pill-btn" data-rl-action="export-md">${t('Export .md', '导出 .md')}</button>
              ${
                exactSourceUrl
                  ? `<button type="button" class="rl-pill-btn" data-rl-action="source">${t('Open Source', '打开原帖')} ↗</button>`
                  : ''
              }
            </div>
          </div>
        </div>
        <article class="rl-reader-body rl-xpost">
          <header class="rl-xpost-author">
            <div class="rl-xpost-avatar" data-platform="${esc(info.platformKey)}" aria-hidden="true">
              <span>${esc(initials)}</span>
              <i class="rl-xpost-avatar-badge">${platformGlyph(info.platformKey)}</i>
            </div>
            <div class="rl-xpost-identity">
              <div class="rl-xpost-name-row">
                <strong class="rl-xpost-name">${esc(authorStr)}</strong>
              </div>
              <div class="rl-xpost-handle">${esc(handleStr)}</div>
            </div>
          </header>
          ${(d.autoTags?.length || d.tags.length) ? `<div class="rl-topics rl-reader-topics" aria-label="${t('Topics', '主题')}">${[...new Set([...d.tags, ...(d.autoTags || [])])].map(tag => `<button type="button" class="rl-topic-pill" data-rl-topic="${esc(tag)}">${esc(tag)}</button>`).join('')}</div>` : ''}
          <section class="rl-search-summary" data-rl-summary ${item.searchSummary ? '' : 'hidden'}>
            <strong>${t('Summary', '摘要')}</strong><p>${esc(item.searchSummary || '')}</p>
          </section>
          ${proseHtml}
          ${mediaHtml}
          <section class="rl-proposals" data-rl-project-proposals hidden></section>
          <footer class="rl-xpost-timestamp">
            <span>${esc(timestampParts.join(' · '))}</span>
          </footer>
          <div class="rl-xpost-actions" role="toolbar" aria-label="${t('Post actions', '帖子操作')}">
            ${
              options.startLearnChat
                ? `<button type="button" class="rl-xpost-action" data-rl-action="learn-distill">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2l1.4 3.4 3.4 1.4-3.4 1.4L8 11.8 6.6 8.4 3.2 7l3.4-1.4L8 2.2Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>
                    <span>${t('Explain with MP', '请 MP 精讲')}</span>
                  </button>`
                : ''
            }
            <button type="button" class="rl-xpost-action ${vaultDone ? 'is-done' : ''}" data-rl-action="save-to-vault">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.8h8v10.6L8 10.6 4 13.4V2.8Z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>
              <span>${vaultDone ? t('Saved in Vault', '已入库') : t('Save to Vault', '存入 Vault')}</span>
            </button>
            <button type="button" class="rl-xpost-action ${todoDone ? 'is-done' : ''}" data-rl-action="add-vault-todo">
              <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M5.6 8.1l1.7 1.7 3.2-3.4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <span>${todoDone ? t('Todo added', '已建待办') : t('Study Todo', '学习待办')}</span>
            </button>
            <button type="button" class="rl-xpost-action" data-rl-action="copy-md">
              <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M11 5V3.6A1.1 1.1 0 0 0 9.9 2.5H4.1A1.1 1.1 0 0 0 3 3.6v6.8A1.1 1.1 0 0 0 4.1 11.5H5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
              <span>${t('Copy MD', '复制 MD')}</span>
            </button>
            <button type="button" class="rl-xpost-action" data-rl-action="export-md">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.2M5.2 7.2L8 10l2.8-2.8M3 12.2v.6A1.2 1.2 0 0 0 4.2 14h7.6a1.2 1.2 0 0 0 1.2-1.2v-.6" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <span>${t('Export .md', '导出 .md')}</span>
            </button>
            <button type="button" class="rl-xpost-action rl-xpost-action-danger" data-rl-action="trash" data-rl-target-id="${esc(item.id)}">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 4.4h9.6M6.2 4.4V3.1a.8.8 0 0 1 .8-.8h2a.8.8 0 0 1 .8.8v1.3M4.6 4.4l.6 8.3a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.6-8.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <span>${t('Delete', '删除')}</span>
            </button>
          </div>
        </article>
      </div>`;
      const proposals = detailHost.querySelector<HTMLElement>('[data-rl-project-proposals]');
      if (proposals) {
        ResourceOrganizationView.render(proposals,
          (d.projectSuggestions || []).map(p => ({...p, resourceId: item.id, title: d.title})), api);
      }
      renderBatchBar();
    }

    async function loadPost(id: string): Promise<void> {
      const gen = ++postGeneration;
      displayedPostId = id;
      displayedPost = null;
      loadedPostError = '';
      try {
        const res = await call('read-post', {id});
        if (gen !== postGeneration || selected !== id) {
          return;
        }
        displayedPost = res.post || null;
        if (res.entry) {
          const prev = cardLookup.get(id) || {};
          selectedItemDetail = {
            ...prev,
            ...res.entry,
            ...(res.learningBridge?.[id]
              ? {learningBridge: res.learningBridge[id]}
              : {}),
          } as Item;
        }
        renderDetail();
      } catch (error) {
        if (gen !== postGeneration || selected !== id) {
          return;
        }
        loadedPostError =
          error instanceof Error ? error.message : String(error);
        renderDetail();
      }
    }

    function renderSources(): void {
      syncReadingChrome();
      const source = snapshot.source;
      const accountRows = browserAccounts.filter(account => account.id !== 'web');
      host.querySelector('.rl-content')!.innerHTML = `<div class="rl-sources">
        <header class="rl-sources-head">
          <div class="rl-sources-head-row">
            <div>
              <h2>${t('Connected Sources', '来源与账号同步')}</h2>
              <p>${t('Sign in locally on this device to mirror bookmarks, articles, and media.', '在本机安全登录后，可定时将你的收藏与离线正文同步到本地目录。')}</p>
            </div>
            <button type="button" class="rl-btn-primary" data-rl-sync-all>${t('Sync all', '一键全部同步')}</button>
          </div>
        </header>
        <section class="rl-wechat-card" data-rl-wechat-card></section>
        <div class="mp-connector-table">
          <div class="mp-connector-head">
            <span>${t('Source', '平台来源')}</span>
            <span>${t('Cadence', '同步频率')}</span>
            <span>${t('Status', '状态')}</span>
            <span>${t('Action', '操作')}</span>
          </div>
          ${accountRows
            .map(
              row => `<div class="mp-connector-row" data-rl-source-row="${row.id}">
                <span><strong>${esc(row.name)}</strong></span>
                <span>${t('Daily', '每天自动')}</span>
                <span data-rl-source-status="${row.id}">${t('Not connected', '未连接')}</span>
                <div class="rl-history-actions">
                  <button type="button" class="rl-btn-ghost" data-rl-connect-account="${row.id}">${t('Open', '登录 / 管理')}</button>
                  <button type="button" class="rl-btn-ghost" data-rl-bookmark-refresh="${row.id}" hidden>${t('Sync now', '立即同步')}</button>
                </div>
              </div>`,
            )
            .join('')}
          <div class="mp-connector-row">
            <span><strong>${t('Clipboard & Files', '本机剪贴板与文件')}</strong></span>
            <span>${t('Local', '实时监听')}</span>
            <span>${t('System settings', '本机权限控制')}</span>
            <button type="button" class="rl-btn-ghost" data-rl-action="settings">${t('Settings', '设置')}</button>
          </div>
        </div>
        <details class="rl-source-disclosure">
          <summary>${t('Sync history & incremental backfill', '同步详情与历史补抓')}</summary>
          <div class="rl-source-history-grid">
            ${accountRows
              .map(
                row =>
                  `<div class="rl-source-history-block"><h4>${esc(row.name)}</h4><div data-rl-history-account="${row.id}" class="rl-history"></div></div>`,
              )
              .join('')}
          </div>
        </details>
        <details class="rl-source-disclosure">
          <summary>${t('X API & automatic organization rules', 'X 开发者 API 与自动整理规则')}</summary>
          <div class="rl-api-panel">
            <p data-rl-source-feedback role="status" aria-live="polite"></p>
            <form data-rl-x>
              <label>${t('User OAuth access token', '用户 OAuth access token')}<input name="token" type="password" autocomplete="off" required placeholder="${t('Stored encrypted on this device', '仅加密保存在本机')}"></label>
              <button type="submit" class="rl-btn-primary">${t('Connect API', '连接官方 API')}</button>
            </form>
            <div class="rl-source-options">
              <label><input type="checkbox" data-rl-x-option="bookmarks" ${source?.bookmarks ? 'checked' : ''}> ${t('Bookmarks', '收藏')}</label>
              <label><input type="checkbox" data-rl-x-option="likes" ${source?.likes ? 'checked' : ''}> ${t('Likes', '点赞')}</label>
              <label><input type="checkbox" data-rl-x-option="enabled" ${source?.enabled ? 'checked' : ''}> ${t('Auto check', '定时检查')}</label>
              <label><input type="checkbox" data-rl-x-option="organize" ${source?.organize ? 'checked' : ''}> ${t('Auto-organize', '自动整理新内容')}</label>
              <button type="button" class="rl-btn-ghost" data-rl-action="sync" ${source?.accountId ? '' : 'disabled'}>${t('Check now', '现在检查')}</button>
            </div>
            <p class="rl-source-result"></p>
            <form data-rl-rules><label>${t('Collection rules', '过滤与整理偏好')}<textarea name="rules" rows="3" placeholder="${t('Keep papers and UI references…', '保留论文与设计参考…')}">${esc(rulesDraft ?? (source?.rules || ''))}</textarea></label><button type="submit" class="rl-btn-primary">${t('Save rules', '保存规则')}</button></form>
          </div>
        </details>
      </div>`;
      syncSourceView();
    }

    function renderWechatCard(): void {
      const card = host.querySelector<HTMLElement>('[data-rl-wechat-card]');
      if (!card) {
        return;
      }
      const wechat = snapshot.wechat;
      const st = wechat?.status || 'disconnected';
      const isQr = (st === 'qr_ready' || st === 'scaned') && !wechatQrHidden;
      const statusBadge =
        st === 'connected'
          ? t('Connected', '已连接')
          : st === 'scaned'
            ? t('Scanned · Confirm on phone', '已扫码 · 请在手机确认')
            : st === 'qr_ready'
              ? t('Waiting for scan', '等待扫码')
              : st === 'auth_required'
                ? t('Re-scan required', '登录已过期')
                : st === 'error'
                  ? t('Attention needed', '连接异常')
                  : t('Not connected', '未连接');
      const shortBotId = wechat?.ilinkBotId
        ? wechat.ilinkBotId.replace(/@im\.bot$/i, '')
        : '';
      const metaText =
        st === 'connected'
          ? `${shortBotId ? `${shortBotId} · ` : ''}${t('Synced', '已收录')} ${wechat?.ingestedCount || 0} ${t('items', '条')}`
          : wechat?.error ||
            t(
              'Send notes, screenshots, voice, files, or WeChat articles directly to your bot chat window.',
              '无需公网服务器与营业执照；扫码后在微信机器人窗口发文字、截图、语音、文件或公众号链接，即可自动收入本地库。',
            );

      card.innerHTML = `<div class="rl-wechat-top">
        <div class="rl-wechat-info">
          <div class="rl-wechat-title-row">
            <span class="rl-wechat-icon">${platformGlyph('wechat')}</span>
            <strong>${t('WeChat (iLink)', '微信（iLink）')}</strong>
            <span class="rl-wechat-pill ${st === 'connected' ? 'is-connected' : st === 'auth_required' || st === 'error' ? 'is-warn' : ''}">${esc(statusBadge)}</span>
          </div>
          <p class="rl-wechat-desc ${wechat?.error && st !== 'connected' ? 'is-error' : ''}">${esc(metaText)}</p>
          ${st === 'connected' && wechat?.error ? `<p class="rl-wechat-desc is-error">${esc(wechat.error)}</p>` : ''}
        </div>
        <div class="rl-wechat-actions">
          ${
            st === 'connected'
              ? `<button type="button" class="rl-btn-ghost rl-danger-text" data-rl-wechat-disconnect>${t('Disconnect', '断开连接')}</button>`
              : `<button type="button" class="rl-btn-primary" data-rl-wechat-connect>${
                  isQr
                    ? t('Refresh QR', '刷新二维码')
                    : t('Connect WeChat (iLink)', '连接微信（iLink）')
                }</button>`
          }
          ${
            isQr
              ? `<button type="button" class="rl-btn-ghost" data-rl-wechat-cancel-qr>${t('Close', '收起')}</button>`
              : ''
          }
        </div>
      </div>
      ${
        isQr && wechat?.qrCodeDataUrl
          ? `<div class="rl-wechat-qr-panel">
              <div class="rl-wechat-qr-pad">
                <img class="rl-wechat-qr-img" src="${esc(wechat.qrCodeDataUrl)}" alt="${esc(t('WeChat iLink QR Code', '微信 iLink 扫码登录二维码'))}" />
              </div>
              <div class="rl-wechat-qr-copy">
                <strong>${
                  st === 'scaned'
                    ? t('Scanned · Confirm on your phone', '已扫码，请在手机微信上点击确认')
                    : t('Scan with WeChat on your phone', '请使用个人微信扫一扫')
                }</strong>
                <span>${t('After confirming on your phone, a dedicated bot chat will appear in WeChat.', '手机点击确认后，微信聊天列表会出现你的专属机器人窗口，发送任何内容即自动入库。')}</span>
              </div>
            </div>`
          : ''
      }`;
    }

    function syncSourceView(): void {
      if (tab !== 'sources') {
        return;
      }
      renderWechatCard();
      host.querySelectorAll<HTMLElement>('[data-rl-source-status]').forEach(cell => {
        const accountId = cell.dataset.rlSourceStatus!;
        const connected = snapshot.accounts?.find(a => a.account === accountId);
        const jobs = (snapshot.histories || []).filter(j => j.account === accountId);
        const savedJob = jobs.find(j => j.list === 'saved');
        const refreshBtn = host.querySelector<HTMLButtonElement>(
          `[data-rl-bookmark-refresh="${accountId}"]`,
        );
        if (refreshBtn) {
          refreshBtn.hidden = !connected || connected.error === 'auth_required';
          refreshBtn.disabled = jobs.some(j => j.status === 'running');
        }
        if (connected && connected.error !== 'auth_required') {
          const count = savedJob ? ` · ${savedJob.retained}` : '';
          const running = jobs.some(j => j.status === 'running')
            ? ` (${t('Syncing', '同步中')})`
            : '';
          const syncErr = connected.error
            ? ` · ${t('Sync issue', '同步异常')}`
            : '';
          cell.textContent = `${connected.name || t('Connected', '已连接')}${count}${running}${syncErr}`;
          cell.title = connected.error || '';
          cell.classList.add('is-connected');
        } else {
          cell.textContent = t('Not connected', '未连接');
          cell.title = connected?.error || '';
          cell.classList.remove('is-connected');
        }
      });

      host.querySelectorAll<HTMLElement>('[data-rl-history-account]').forEach(box => {
        const accountId = box.dataset.rlHistoryAccount!;
        const connected = snapshot.accounts?.find(a => a.account === accountId);
        const jobs = (snapshot.histories || []).filter(j => j.account === accountId);
        const busy = jobs.some(j => j.status === 'running');
        const lists =
          accountId === 'douyin-1'
            ? (['saved'] as const)
            : (['saved', 'liked'] as const);
        const statusText: Record<string, string> = {
          running: t('Syncing…', '正在同步…'),
          paused: t('Paused', '已暂停'),
          complete: t('Up to date', '已最新'),
          auth_required: t('Login required', '需要登录'),
          verification_required: t('Verification needed', '需完成验证'),
          error: t('Error', '同步异常'),
        };
        const autoRow =
          connected && connected.error !== 'auth_required'
            ? `<div class="rl-history-meta"><label><input type="checkbox" data-rl-bookmark-enabled="${accountId}" ${connected.enabled ? 'checked' : ''}> ${t('Daily auto-sync', '每天自动同步')}</label></div>`
            : '';
        box.innerHTML =
          autoRow +
          lists
            .map(list => {
              const job = jobs.find(j => j.list === list);
              return `<div class="rl-history-row">
                <div><strong>${list === 'saved' ? t('Bookmarks', '收藏') : t('Likes', '点赞')}</strong><span>${
                  job
                    ? `${statusText[job.status] || job.status} · ${job.retained}`
                    : t('Not imported', '未导入')
                }</span>${job?.error ? `<small class="rl-error">${esc(job.error)}</small>` : ''}</div>
                <div class="rl-history-actions">
                  <button type="button" class="rl-btn-ghost" data-rl-history="${job?.status === 'running' ? 'pause' : 'start'}" data-account="${accountId}" data-list="${list}" ${busy && job?.status !== 'running' ? 'disabled' : ''}>${
                    job?.status === 'running'
                      ? t('Pause', '暂停')
                      : job
                        ? t('Resume', '继续补抓')
                        : t('Import', '开始导入')
                  }</button>
                  ${
                    job?.url
                      ? `<button type="button" class="rl-btn-ghost" data-rl-history-view="${esc(job.url)}" data-account="${accountId}">${t('Page', '查看页面')} ↗</button>`
                      : ''
                  }
                </div>
              </div>`;
            })
            .join('');
      });

      const feedbackEl = host.querySelector<HTMLElement>(
        '[data-rl-source-feedback]',
      );
      if (feedbackEl) {
        feedbackEl.textContent = sourceFeedback;
        feedbackEl.classList.toggle('is-error', sourceError);
      }
    }

    function sourceNotice(message: string, error = false): void {
      sourceFeedback = message;
      sourceError = error;
      syncSourceView();
    }

    async function sourceRequest(
      action: ResourceAction,
      input: ResourceRequest = {},
    ): Promise<ResourceResponse | null> {
      if (sourcePending) {
        return null;
      }
      sourcePending = true;
      sourceNotice(t('Updating source…', '正在同步设置…'));
      try {
        const res = await call(action, input);
        snapshot = {
          ...snapshot,
          source: res.source ?? snapshot.source,
          wechat: res.wechat ?? snapshot.wechat,
          histories: res.histories ?? snapshot.histories,
          accounts: res.accounts ?? snapshot.accounts,
        };
        sourceNotice(t('Updated.', '已更新。'));
        return res;
      } catch (error) {
        sourceNotice(error instanceof Error ? error.message : String(error), true);
        return null;
      } finally {
        sourcePending = false;
        syncSourceView();
      }
    }

    function browserBounds() {
      const area = host.querySelector<HTMLElement>('[data-rl-browser-host]');
      if (!area) {
        return null;
      }
      const r = area.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) {
        return null;
      }
      return {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    }

    async function browse(url: string, restore = false): Promise<void> {
      const targetUrl = String(url || '').trim() || savedBrowserUrl;
      if (targetUrl) {
        savedBrowserUrl = targetUrl;
      }
      tab = 'browser';
      selected = '';
      const key = `${browserSlot}:${targetUrl}`;
      // Claim the target key before render() so renderBrowser()'s rAF never overrides it with a stale URL.
      lastBrowserKey = key;
      render();
      const bounds = browserBounds();
      if (!bounds) {
        lastBrowserKey = '';
        return;
      }
      browserActive = true;
      await call('browser-open', {
        url: targetUrl,
        sourceAccount: browserSlot,
        restore,
        bounds,
      });
    }

    function renderBrowser(): void {
      syncReadingChrome();
      const slotOpts = browserAccounts
        .map(
          a =>
            `<button type="button" class="rl-seg-btn ${browserSlot === a.id ? 'is-on' : ''}" data-rl-source-account="${a.id}">${esc(a.name)}</button>`,
        )
        .join('');
      host.querySelector('.rl-content')!.innerHTML = `<div class="rl-browser-shell">
        <div class="rl-browser-toolbar">
          <div class="rl-segmented">${slotOpts}</div>
          <form class="rl-browser-bar" data-rl-browser>
            <button type="button" class="rl-icon-btn" data-rl-browser-command="back" aria-label="${t('Back', '后退')}">←</button>
            <button type="button" class="rl-icon-btn" data-rl-browser-command="forward" aria-label="${t('Forward', '前进')}">→</button>
            <button type="button" class="rl-icon-btn" data-rl-browser-command="reload" aria-label="${t('Reload', '刷新')}">↻</button>
            <input name="url" aria-label="URL" placeholder="${t('Enter a URL', '输入网址')}" value="${savedBrowserUrl === 'about:blank' ? '' : esc(savedBrowserUrl)}" required />
            <button type="submit" class="rl-btn-ghost">${t('Go', '前往')}</button>
          </form>
          <button type="button" class="rl-btn-primary" data-rl-action="capture" ${savedBrowserUrl === 'about:blank' ? 'disabled' : ''}>${t('Save page', '收录当前页')}</button>
        </div>
        <div class="rl-browser-host" data-rl-browser-host></div>
      </div>`;
      const area = host.querySelector<HTMLElement>('[data-rl-browser-host]');
      if (area) {
        browserObserver.observe(area);
      }
      if (visible) {
        const key = `${browserSlot}:${savedBrowserUrl}`;
        if (lastBrowserKey !== key) {
          requestAnimationFrame(() => {
            const bounds = browserBounds();
            if (bounds && visible && tab === 'browser' && key !== lastBrowserKey && key === `${browserSlot}:${savedBrowserUrl}`) {
              lastBrowserKey = key;
              browserActive = true;
              void call('browser-open', {
                url: savedBrowserUrl,
                sourceAccount: browserSlot,
                restore: true,
                bounds,
              }).catch(() => {});
            }
          });
        }
      }
    }

    function renderTrash(): void {
      const content = host.querySelector<HTMLElement>('.rl-content');
      if (!content) {
        return;
      }
      syncReadingChrome();
      syncTrashBadge();
      const cardsHtml = loadedItems.length
        ? `<div class="rl-grid">${loadedItems
            .map(item => {
              const info = resolveTitleAndExcerpt(item);
              const trashedAt = Number(
                item.trashedAt || item.collection?.trashedAt || 0,
              );
              const remainingLabel = formatTrashRemaining(trashedAt, isZh());
              const safePreview =
                item.previewUrl &&
                !/\.(mp4|webm|mov|m4v)$/i.test(item.previewUrl)
                  ? item.previewUrl
                  : '';
              const coverSnippet = (info.excerpt || info.title || '').slice(0, 140);
              const cover = safePreview
                ? `<div class="rl-card-cover"><img src="${esc(safePreview)}" loading="lazy" decoding="async" alt="" /></div>`
                : `<div class="rl-card-cover rl-cover-typo"><span class="rl-typo-mark">${platformGlyph(info.platformKey)}</span><p class="rl-typo-quote">${esc(coverSnippet)}</p></div>`;
              const metaParts = [info.author, info.timeLabel].filter(Boolean);
              return `<article class="rl-card rl-trash-card" data-rl-trash-id="${esc(item.id)}">
                ${cover}
                <div class="rl-card-body">
                  <h3 class="rl-card-title">${esc(info.title)}</h3>
                  <div class="rl-card-meta">
                    <span class="rl-card-source" title="${esc(platformDisplayLabel(info.platformKey))}">${platformGlyph(info.platformKey)}${metaParts.length ? `<span>${esc(metaParts.join(' · '))}</span>` : ''}</span>
                  </div>
                  <div class="rl-trash-countdown">${esc(remainingLabel)}</div>
                  <div class="rl-trash-card-actions">
                    <button type="button" class="rl-btn-ghost" data-rl-action="restore" data-rl-target-id="${esc(item.id)}">${t('Restore', '恢复')}</button>
                    <button type="button" class="rl-btn-ghost rl-danger-text" data-rl-action="purge" data-rl-target-id="${esc(item.id)}">${t('Delete forever', '彻底删除')}</button>
                  </div>
                </div>
              </article>`;
            })
            .join('')}</div>`
        : `<div class="rl-empty">
            <h3>${t('Trash is empty', '回收站为空')}</h3>
            <p>${t('Deleted posts stay here for 24 hours before being permanently removed from disk.', '删除的帖子会先移入这里并保留 24 小时，过期后自动从回收站和本地文件中彻底清理。')}</p>
          </div>`;

      content.innerHTML = `<div class="rl-library rl-trash-view">
        <div class="rl-trash-banner">
          <div class="rl-trash-banner-copy">
            <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 4.8v3.6l2.4 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
            <span>${t('Items in Trash are permanently deleted along with local files 24 hours after deletion.', '回收站中的帖子将在删除 24 小时后连同本地后台文件（图片、视频与原帖）彻底删除。')}</span>
          </div>
          ${
            loadedItems.length > 0
              ? `<button type="button" class="rl-btn-ghost rl-danger-text" data-rl-action="empty-trash">${t('Empty Trash', '清空回收站')}</button>`
              : ''
          }
        </div>
        ${cardsHtml}
      </div>`;
    }

    function render(): void {
      const tabs: Array<['library' | 'sources' | 'browser' | 'trash', string]> = [
        ['library', t('Library', '资源库')],
        ['sources', t('Sources', '来源')],
        ['browser', t('Browser', '内置浏览')],
        ['trash', t('Trash', '回收站')],
      ];
      const viewHeading =
        tab === 'library'
          ? t('Library', '资源库')
          : tab === 'sources'
            ? t('Sources', '来源管理')
            : tab === 'trash'
              ? t('Trash', '回收站')
              : t('Web Browser', '内置浏览器');
      host.innerHTML = `<div class="rl-shell ${tab === 'library' && selected ? 'is-reading' : ''}">
        <header class="rl-header">
          <div class="rl-header-title">
            <h1>${viewHeading}</h1>
            <span class="rl-header-count" data-rl-header-count>${tab === 'trash' ? trashCount : totalCount || loadedItems.length}</span>
            <span class="rl-header-count" data-rl-summary-progress hidden></span>
          </div>
          <div class="rl-header-tabs rl-segmented" role="tablist">${tabs
            .map(
              ([id, label]) =>
                `<button type="button" role="tab" class="rl-seg-btn ${tab === id ? 'is-on' : ''}" data-rl-tab="${id}" aria-selected="${tab === id}"><span>${label}</span>${
                  id === 'trash'
                    ? `<small data-rl-trash-count ${trashCount > 0 ? '' : 'hidden'}>${trashCount > 0 ? trashCount : ''}</small>`
                    : ''
                }</button>`,
            )
            .join('')}</div>
          <div class="rl-header-actions">
            <button type="button" class="rl-btn-ghost rl-batch-toggle-btn ${batchMode ? 'is-active' : ''}" data-rl-batch-toggle ${tab !== 'library' || selected ? 'hidden' : ''} aria-pressed="${batchMode}">${batchMode ? t('Done', '退出批量') : t('Manage', '批量管理')}</button>
            <button type="button" class="rl-btn-ghost rl-sync-all-btn" data-rl-sync-all>${t('Sync', '同步')}</button>
            ${
              options.openRightBrowser
                ? `<button type="button" class="rl-btn-ghost" data-rl-open-browser>${t('Side Browser', '侧栏网页')}</button>`
                : ''
            }
            <button type="button" class="rl-btn-ghost" data-rl-action="canvas">${t('Canvas', '画布')}</button>
            <button type="button" class="rl-btn-primary" data-rl-toggle-capture aria-expanded="${captureOpen}">${captureOpen ? t('Done', '收起') : `+ ${t('Add', '添加')}`}</button>
          </div>
        </header>
        <section class="rl-sync-dock" data-rl-sync-dock hidden></section>
        <section class="rl-downloads" data-rl-downloads hidden></section>
        <div class="rl-content"></div>
        <div class="rl-batch-bar" data-rl-batch-bar hidden></div>
        <div class="rl-toast" data-rl-status role="status" aria-live="polite" hidden></div>
      </div>`;
      renderSummaryProgress(snapshot.summaryProgress);
      renderSyncDock();
      renderBatchBar();
      if (tab === 'library') {
        renderLibrary();
      } else if (tab === 'trash') {
        renderTrash();
      } else if (tab === 'sources') {
        renderSources();
      } else {
        renderBrowser();
      }
    }

    async function saveDetail(): Promise<void> {
      if (saving) {
        await saving;
        return;
      }
      const item = current();
      const form = host.querySelector<HTMLFormElement>('[data-rl-edit]');
      if (!item || !form) {
        return;
      }
      const data = new FormData(form);
      const patch = Object.fromEntries(
        ['title', 'projectId', 'intent', 'note', 'summary', 'nextStep'].map(k => [
          k,
          String(data.get(k) || ''),
        ]),
      ) as Partial<ResourceCollection>;
      const version = editVersion;
      saving = (async () => {
        try {
          const result = await call('edit', {
            id: item.id,
            revision: editorRevision,
            patch,
          });
          if (result.entry) {
            const merged = {...item, ...result.entry} as Item;
            cardLookup.set(item.id, merged);
            selectedItemDetail = merged;
            loadedItems = loadedItems.map(r => (r.id === item.id ? merged : r));
          }
          if (form.isConnected && selected === item.id) {
            editorRevision =
              result.entry?.collection?.revision ?? editorRevision;
            dirty = version !== editVersion;
            if (!dirty) {
              renderDetail();
            }
            status(t('Saved.', '已保存。'));
          }
        } catch (error) {
          if (form.isConnected) {
            const reload = host.querySelector<HTMLButtonElement>(
              '[data-rl-action=reload]',
            );
            if (reload) {
              reload.hidden = false;
            }
          }
          throw error;
        }
      })();
      try {
        await saving;
      } finally {
        saving = null;
      }
    }

    async function savePending(): Promise<boolean> {
      if (!dirty) {
        return true;
      }
      try {
        await saveDetail();
        return true;
      } catch (error) {
        status(error instanceof Error ? error.message : String(error), true);
        return false;
      }
    }

    host.addEventListener('input', event => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      if (target.closest('[data-rl-edit]')) {
        dirty = true;
        editVersion++;
        return;
      }
      if (target.matches('[data-rl-capture] textarea')) {
        captureDraft = (target as HTMLTextAreaElement).value;
        return;
      }
      if (target.matches('.rl-search')) {
        query = (target as HTMLInputElement).value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          void refresh().catch(() => {});
        }, 160);
        return;
      }
      if (target.matches('[data-rl-focus]')) {
        focus = (target as HTMLInputElement).value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          void refresh().catch(() => {});
        }, 220);
        return;
      }
      if (target.matches('[data-rl-rules] textarea')) {
        rulesDraft = (target as HTMLTextAreaElement).value;
      }
    });

    host.addEventListener('change', event => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      void (async () => {
        const bookmarkAccount = target.dataset.rlBookmarkEnabled;
        if (bookmarkAccount) {
          const input = target as HTMLInputElement;
          await call('bookmark-configure', {
            sourceAccount: bookmarkAccount,
            enabled: input.checked,
          });
          await refresh();
          return;
        }
        if (target.matches('[data-rl-topic-select]')) {
          await chooseTopic((target as HTMLSelectElement).value);
          return;
        }
        if (target.matches('[data-rl-view-filter]')) {
          viewScope = (target as HTMLSelectElement).value as ViewScope;
          await refresh();
          return;
        }
        if (target.matches('[data-rl-sort]')) {
          sort = (target as HTMLSelectElement).value as ResourceSortMode;
          localStorage.setItem('mp:collection-sort', sort);
          const focusEl = host.querySelector<HTMLElement>('.rl-focus');
          if (focusEl) {
            focusEl.hidden = sort !== 'importance';
          }
          await refresh();
          return;
        }
        if (target.matches('[data-rl-x-option]')) {
          const opt = target as HTMLInputElement;
          const key = opt.dataset.rlXOption!;
          await sourceRequest('x-configure', {[key]: opt.checked});
        }
      })().catch(error =>
        status(error instanceof Error ? error.message : String(error), true),
      );
    });

    host.addEventListener('submit', event => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) {
        return;
      }
      event.preventDefault();
      void (async () => {
        if (form.matches('[data-rl-edit]')) {
          await saveDetail();
          return;
        }
        if (form.matches('[data-rl-browser]')) {
          const url = String(new FormData(form).get('url') || '').trim();
          if (url) {
            if (browserSlot !== 'web') {
              browserSlot = inferSourceSlot(browserSlot, url);
            }
            await browse(url);
          }
          return;
        }
        if (form.matches('[data-rl-rules]')) {
          const rules = String(new FormData(form).get('rules') || '');
          rulesDraft = null;
          await sourceRequest('x-configure', {rules});
          return;
        }
        if (form.matches('[data-rl-x]')) {
          const token = String(new FormData(form).get('token') || '').trim();
          if (!token) {
            return;
          }
          await sourceRequest('x-connect', {token});
          form.reset();
          return;
        }
        if (form.matches('[data-rl-capture]')) {
          if (capturing) {
            return;
          }
          const raw = String(new FormData(form).get('text') || '').trim();
          if (!raw) {
            return;
          }
          capturing = true;
          try {
            await call('add-batch', {text: raw});
            captureDraft = '';
            captureOpen = false;
            status(t('Added to library.', '已收录到资源库。'));
            await refresh();
          } finally {
            capturing = false;
          }
        }
      })().catch(error =>
        status(error instanceof Error ? error.message : String(error), true),
      );
    });

    host.addEventListener('click', event => {
      const target = event.target as HTMLElement | null;
      const topicButton = target?.closest<HTMLElement>('[data-rl-topic]');
      if (topicButton) {
        void chooseTopic(topicButton.dataset.rlTopic || '').catch(error => status(String(error), true));
        return;
      }
      if (!target) {
        return;
      }
      void (async () => {
        const urlBtn = target.closest<HTMLElement>('[data-rl-url]');
        if (urlBtn) {
          event.preventDefault();
          const u = urlBtn.dataset.rlUrl;
          if (u) {
            browserSlot = inferSourceSlot(browserSlot, u);
            await browse(u, false);
          }
          return;
        }

        const openMediaBtn = target.closest<HTMLElement>('[data-rl-open-media]');
        if (openMediaBtn) {
          const item = current();
          const mediaIndex = Number(openMediaBtn.dataset.rlOpenMedia);
          if (item && Number.isInteger(mediaIndex) && mediaIndex >= 0) {
            await call('open-media', {id: item.id, mediaIndex});
          }
          return;
        }

        const mediaBtn = target.closest<HTMLElement>('[data-rl-media]');
        if (mediaBtn && displayedPost) {
          const idx = Number(mediaBtn.dataset.rlMedia);
          const m = displayedPost.media[idx];
          if (m?.localUrl) {
            preview.show({
              title: displayedPost.title || t('Image', '图片'),
              restoreFocus: () => mediaBtn.focus({preventScroll: true}),
              load: async () => ({
                kind: 'image',
                url: m.localUrl!,
                name: `${idx + 1}.jpg`,
                truncated: false,
              }),
            });
          }
          return;
        }

        const tabBtn = target.closest<HTMLElement>('[data-rl-tab]');
        if (tabBtn) {
          if (!(await savePending())) {
            return;
          }
          disarmDelete();
          const nextTab = tabBtn.dataset.rlTab as
            | 'library'
            | 'sources'
            | 'browser'
            | 'trash';
          if (nextTab !== tab) {
            const prevTab = tab;
            if (tab === 'browser') {
              void api.request('browser-command', {command: 'hide'});
            }
            tab = nextTab;
            selected = '';
            if (tab === 'browser') {
              await browse(savedBrowserUrl, true);
              return;
            }
            render();
            if (tab === 'trash' || prevTab === 'trash') {
              await refresh();
            } else {
              scheduleSourceRefresh();
            }
          }
          return;
        }

        const platBtn = target.closest<HTMLElement>('[data-rl-platform]');
        if (platBtn) {
          const nextPlat = platBtn.dataset.rlPlatform as PlatformFilter;
          if (nextPlat !== platform) {
            platform = nextPlat;
            await refresh();
          }
          return;
        }

        const goalBtn = target.closest<HTMLElement>('[data-rl-goal]');
        if (goalBtn) {
          const nextGoal = goalBtn.dataset.rlGoal || '';
          activeGoalId = activeGoalId === nextGoal ? '' : nextGoal;
          await refresh();
          return;
        }

        const toggleCap = target.closest<HTMLElement>('[data-rl-toggle-capture]');
        if (toggleCap) {
          captureOpen = !captureOpen;
          if (tab !== 'library') {
            tab = 'library';
            selected = '';
            render();
          } else {
            const drawer = host.querySelector<HTMLElement>('[data-rl-capture-drawer]');
            if (drawer) {
              drawer.hidden = !captureOpen;
            }
            toggleCap.setAttribute('aria-expanded', String(captureOpen));
            toggleCap.textContent = captureOpen ? t('Done', '收起') : `+ ${t('Add', '添加')}`;
          }
          if (captureOpen) {
            host
              .querySelector<HTMLTextAreaElement>('[data-rl-capture] textarea')
              ?.focus();
          }
          return;
        }

        if (target.closest('[data-rl-open-browser]')) {
          options.openRightBrowser?.();
          return;
        }

        const wechatConnectBtn = target.closest<HTMLElement>(
          '[data-rl-wechat-connect]',
        );
        if (wechatConnectBtn) {
          wechatQrHidden = false;
          wechatConnectBtn.setAttribute('disabled', '');
          try {
            const res = await call('wechat-connect', {});
            if (res.wechat) {
              snapshot = {...snapshot, wechat: res.wechat};
            }
            syncSourceView();
            scheduleSourceRefresh();
          } finally {
            wechatConnectBtn.removeAttribute('disabled');
          }
          return;
        }

        const wechatCancelQrBtn = target.closest<HTMLElement>(
          '[data-rl-wechat-cancel-qr]',
        );
        if (wechatCancelQrBtn) {
          wechatQrHidden = true;
          syncSourceView();
          return;
        }

        const wechatDisconnectBtn = target.closest<HTMLElement>(
          '[data-rl-wechat-disconnect]',
        );
        if (wechatDisconnectBtn) {
          if (
            !confirmTwoClick(
              'wechat-disconnect',
              wechatDisconnectBtn,
              t('Confirm disconnect', '再次点击断开'),
            )
          ) {
            return;
          }
          wechatDisconnectBtn.setAttribute('disabled', '');
          try {
            const res = await call('wechat-disconnect', {});
            if (res.wechat) {
              snapshot = {...snapshot, wechat: res.wechat};
            }
            syncSourceView();
            status(t('WeChat disconnected.', '已断开微信（iLink）连接。'));
          } finally {
            wechatDisconnectBtn.removeAttribute('disabled');
          }
          return;
        }

        const sourceSlotBtn = target.closest<HTMLElement>(
          '[data-rl-source-account]',
        );
        const connectBtn = target.closest<HTMLElement>(
          '[data-rl-connect-account]',
        );
        if (sourceSlotBtn || connectBtn) {
          const id = sourceSlotBtn?.dataset.rlSourceAccount || connectBtn?.dataset.rlConnectAccount;
          const account = browserAccounts.find(item => item.id === id);
          if (account) {
            browserSlot = account.id;
            localStorage.setItem('mp:collection-account', browserSlot);
            await browse(account.url, true);
          }
          return;
        }

        if (target.closest('[data-rl-download-toggle]')) {
          downloadsOpen = !downloadsOpen;
          if (downloadsOpen && syncDockExpanded) {
            syncDockExpanded = false;
          }
          renderSyncDock();
          return;
        }
        const link = target.closest<HTMLElement>('[data-rl-download-link]');
        if (link) {
          const item = snapshot.unfinished?.find(entry => entry.id === link.dataset.rlDownloadLink);
          if (item) {
            browserSlot = inferSourceSlot(item.account, item.url);
            await browse(item.url);
          }
          return;
        }
        const retry = target.closest<HTMLButtonElement>('[data-rl-retry]');
        if (retry) {
          if (retryPending || syncProgress?.active) {
            return;
          }
          retryPending = true;
          renderSyncDock();
          try {
            const res = await call('retry-downloads', {id: retry.dataset.rlRetry || undefined});
            snapshot.unfinished = res.unfinished || [];
            syncDockExpanded = false;
            syncDockDismissedRunId = 0;
            if (res.syncProgress) {
              applySyncProgress(res.syncProgress);
            }
            if (!res.syncProgress?.active) {
              await refresh();
            }
          } finally {
            retryPending = false;
            renderSyncDock();
          }
          return;
        }

        const syncAllBtn = target.closest<HTMLElement>('[data-rl-sync-all]');
        if (syncAllBtn) {
          syncDockDismissedRunId = 0;
          syncDockExpanded = true;
          const res = await call('bookmark-refresh-all', {});
          if (res.accounts) {
            snapshot = {...snapshot, accounts: res.accounts};
          }
          if (res.histories) {
            snapshot = {...snapshot, histories: res.histories};
          }
          if (res.syncProgress) {
            applySyncProgress(res.syncProgress);
          }
          if (tab === 'sources') {
            syncSourceView();
          }
          status(t('Started incremental sync for all connected sources.', '已启动全平台增量同步。'));
          return;
        }

        if (target.closest('[data-rl-sync-stop]')) {
          const res = await call('sync-stop', {});
          if (res.unfinished) {
            snapshot.unfinished = res.unfinished;
          }
          if (res.syncProgress) {
            applySyncProgress(res.syncProgress);
          }
          if (res.histories) {
            snapshot = {...snapshot, histories: res.histories};
          }
          if (tab === 'sources') {
            syncSourceView();
          }
          status(t('Sync paused.', '已停止当前同步。'));
          return;
        }

        if (target.closest('[data-rl-sync-dismiss]')) {
          syncDockDismissedRunId = syncProgress?.runId || 1;
          renderSyncDock();
          return;
        }

        if (target.closest('[data-rl-sync-toggle-list]')) {
          syncDockExpanded = !syncDockExpanded;
          if (syncDockExpanded) {
            downloadsOpen = false;
          }
          renderSyncDock();
          return;
        }

        const bmRefreshBtn = target.closest<HTMLElement>(
          '[data-rl-bookmark-refresh]',
        );
        if (bmRefreshBtn) {
          const accountId = bmRefreshBtn.dataset.rlBookmarkRefresh!;
          bmRefreshBtn.setAttribute('disabled', '');
          syncDockDismissedRunId = 0;
          syncDockExpanded = true;
          try {
            const res = await call('bookmark-refresh', {sourceAccount: accountId});
            if (res.syncProgress) {
              applySyncProgress(res.syncProgress);
            }
            status(t('Sync triggered.', '已触发同步检查。'));
            await refresh();
          } finally {
            bmRefreshBtn.removeAttribute('disabled');
          }
          return;
        }

        const historyBtn = target.closest<HTMLElement>('[data-rl-history]');
        if (historyBtn) {
          const cmd = historyBtn.dataset.rlHistory as 'start' | 'pause';
          const account = historyBtn.dataset.account!;
          const list = historyBtn.dataset.list as 'saved' | 'liked';
          await call(cmd === 'pause' ? 'history-pause' : 'history-start', {
            sourceAccount: account,
            historyList: list,
          });
          await refresh();
          return;
        }

        const historyView = target.closest<HTMLElement>(
          '[data-rl-history-view]',
        );
        if (historyView) {
          browserSlot = historyView.dataset.account || browserSlot;
          await browse(historyView.dataset.rlHistoryView!);
          return;
        }

        const cmdBtn = target.closest<HTMLElement>('[data-rl-browser-command]');
        if (cmdBtn) {
          await call('browser-command', {
            sourceAccount: browserSlot,
            command: cmdBtn.dataset.rlBrowserCommand as
              | 'back'
              | 'forward'
              | 'reload',
          });
          return;
        }

        if (target.closest('[data-rl-batch-toggle]')) {
          batchMode = !batchMode;
          batchSelected.clear();
          lastBatchAnchorId = '';
          disarmDelete();
          renderList();
          renderBatchBar();
          return;
        }

        const batchActBtn = target.closest<HTMLElement>('[data-rl-batch-act]');
        if (batchActBtn) {
          const act = batchActBtn.dataset.rlBatchAct!;
          if (act === 'done') {
            batchMode = false;
            batchSelected.clear();
            lastBatchAnchorId = '';
            disarmDelete();
            renderList();
            renderBatchBar();
            return;
          }
          if (act === 'select-all') {
            for (const row of loadedItems) {
              batchSelected.add(row.id);
            }
            renderList();
            renderBatchBar();
            return;
          }
          if (act === 'clear') {
            batchSelected.clear();
            lastBatchAnchorId = '';
            renderList();
            renderBatchBar();
            return;
          }
          const ids = [...batchSelected];
          if (!ids.length) {
            return;
          }
          if (act === 'copy-md') {
            batchActBtn.setAttribute('disabled', '');
            try {
              const res = await call('export-markdown', {
                ids,
                exportMode: 'clipboard',
              });
              status(
                isZh()
                  ? `已复制 ${res.exportedCount || ids.length} 条资源的 Markdown。`
                  : `Copied Markdown for ${res.exportedCount || ids.length} items.`,
              );
            } finally {
              batchActBtn.removeAttribute('disabled');
            }
            return;
          }
          if (act === 'export-file' || act === 'export-folder') {
            batchActBtn.setAttribute('disabled', '');
            try {
              const res = await call('export-markdown', {
                ids,
                exportMode: act === 'export-folder' ? 'folder' : 'file',
              });
              if (!res.canceled && res.exportPath) {
                lastExportedPath = res.exportPath;
                const actionHtml = `<button type="button" class="rl-inline-undo" data-rl-action="reveal-export">${esc(t('Show file', '打开位置'))}</button>`;
                status(
                  isZh()
                    ? `已导出 ${res.exportedCount || ids.length} 条为 Markdown（路径已复制）。`
                    : `Exported ${res.exportedCount || ids.length} items to Markdown (path copied).`,
                  false,
                  actionHtml,
                  5000,
                );
              }
            } finally {
              batchActBtn.removeAttribute('disabled');
            }
            return;
          }
          if (act === 'trash') {
            if (
              !confirmTwoClick(
                `batch-trash:${ids.length}`,
                batchActBtn,
                isZh() ? `确认删除 ${ids.length} 项` : `Confirm delete (${ids.length})`,
              )
            ) {
              return;
            }
            batchActBtn.setAttribute('disabled', '');
            try {
              const res = await call('batch-trash', {ids});
              if (typeof res.trashCount === 'number') {
                trashCount = res.trashCount;
              }
              batchSelected.clear();
              lastBatchAnchorId = '';
              await refresh();
              status(
                isZh()
                  ? `已将 ${res.exportedCount || ids.length} 项移入回收站。`
                  : `Moved ${res.exportedCount || ids.length} items to Trash.`,
              );
            } finally {
              batchActBtn.removeAttribute('disabled');
            }
            return;
          }
          return;
        }

        const actionBtn = target.closest<HTMLElement>('[data-rl-action]');
        if (actionBtn) {
          const action = actionBtn.dataset.rlAction!;
          if (action === 'dismiss-toast') {
            status('');
            return;
          }
          if (action === 'reveal-export') {
            if (lastExportedPath) {
              await call('reveal-path', {targetPath: lastExportedPath});
            }
            return;
          }
          if (action === 'copy-md' || action === 'export-md') {
            event.stopPropagation();
            const targetId = actionBtn.dataset.rlTargetId || selected;
            if (!targetId) {
              return;
            }
            actionBtn.setAttribute('disabled', '');
            try {
              const res = await call('export-markdown', {
                ids: [targetId],
                exportMode: action === 'copy-md' ? 'clipboard' : 'file',
              });
              if (action === 'copy-md') {
                status(
                  t(
                    'Copied Agent-ready Markdown.',
                    '已复制 Markdown（含原帖链接与本地媒体路径）。',
                  ),
                );
              } else if (!res.canceled && res.exportPath) {
                lastExportedPath = res.exportPath;
                const actionHtml = `<button type="button" class="rl-inline-undo" data-rl-action="reveal-export">${esc(t('Show file', '打开位置'))}</button>`;
                status(
                  t(
                    'Exported .md file (path copied).',
                    '已导出 .md 文件（路径已自动复制）。',
                  ),
                  false,
                  actionHtml,
                  5000,
                );
              }
            } finally {
              actionBtn.removeAttribute('disabled');
            }
            return;
          }
          if (action === 'trash') {
            event.stopPropagation();
            const targetId = actionBtn.dataset.rlTargetId || selected;
            if (!targetId) {
              return;
            }
            const confirmText = actionBtn.classList.contains('rl-card-del')
              ? t('Confirm', '确认删除')
              : t('Click again to delete', '再次点击确认删除');
            if (!confirmTwoClick(`trash:${targetId}`, actionBtn, confirmText)) {
              return;
            }
            if (pending.has(targetId)) {
              return;
            }
            pending.add(targetId);
            try {
              const res = await call('trash', {id: targetId});
              lastTrashedId = targetId;
              if (typeof res.trashCount === 'number') {
                trashCount = res.trashCount;
              }
              if (selected === targetId) {
                selected = '';
                selectedItemDetail = null;
                displayedPost = null;
                displayedPostId = '';
                dirty = false;
              }
              await refresh();
              const undoHtml = `<button type="button" class="rl-inline-undo" data-rl-action="undo-trash">${esc(t('Undo', '撤销'))}</button>`;
              status(
                t('Moved to Trash.', '已移入回收站。'),
                false,
                undoHtml,
                4200,
              );
            } finally {
              pending.delete(targetId);
            }
            return;
          }
          if (action === 'undo-trash') {
            if (!lastTrashedId) {
              return;
            }
            const restoreId = lastTrashedId;
            lastTrashedId = '';
            const res = await call('restore', {id: restoreId});
            if (typeof res.trashCount === 'number') {
              trashCount = res.trashCount;
            }
            await refresh();
            status(t('Restored to Library.', '已恢复至资源库。'));
            return;
          }
          if (action === 'restore') {
            event.stopPropagation();
            const targetId = actionBtn.dataset.rlTargetId || '';
            if (!targetId || pending.has(targetId)) {
              return;
            }
            disarmDelete();
            pending.add(targetId);
            try {
              const res = await call('restore', {id: targetId});
              if (typeof res.trashCount === 'number') {
                trashCount = res.trashCount;
              }
              await refresh();
              status(t('Restored to Library.', '已恢复至资源库。'));
            } finally {
              pending.delete(targetId);
            }
            return;
          }
          if (action === 'purge') {
            event.stopPropagation();
            const targetId = actionBtn.dataset.rlTargetId || '';
            if (!targetId) {
              return;
            }
            if (
              !confirmTwoClick(
                `purge:${targetId}`,
                actionBtn,
                t('Confirm delete forever', '再次点击彻底删除'),
              )
            ) {
              return;
            }
            if (pending.has(targetId)) {
              return;
            }
            pending.add(targetId);
            try {
              const res = await call('purge', {id: targetId});
              if (typeof res.trashCount === 'number') {
                trashCount = res.trashCount;
              }
              await refresh();
              status(
                t(
                  'Permanently deleted post and local files.',
                  '已从回收站及本地文件彻底删除。',
                ),
              );
            } finally {
              pending.delete(targetId);
            }
            return;
          }
          if (action === 'empty-trash') {
            if (
              !confirmTwoClick(
                'empty-trash',
                actionBtn,
                t('Click again to empty', '再次点击确认清空'),
              )
            ) {
              return;
            }
            const res = await call('empty-trash', {});
            if (typeof res.trashCount === 'number') {
              trashCount = res.trashCount;
            }
            await refresh();
            status(
              t(
                'Trash emptied and local files removed.',
                '已清空回收站并彻底删除本地文件。',
              ),
            );
            return;
          }
          if (action === 'more') {
            await loadMore();
            return;
          }
          if (action === 'close') {
            await closeDetail();
            return;
          }
          if (action === 'clear-search') {
            query = '';
            topic = '';
            platform = 'all';
            viewScope = 'all';
            activeGoalId = '';
            await refresh();
            return;
          }
          if (action === 'reload') {
            dirty = false;
            await refresh();
            return;
          }
          if (action === 'files') {
            if (!window.magicPointerDashboard.stash.addFiles) {
              throw new Error('File picker unavailable.');
            }
            await window.magicPointerDashboard.stash.addFiles();
            await refresh();
            return;
          }
          if (action === 'canvas') {
            options.openCanvas();
            return;
          }
          if (action === 'settings') {
            document
              .querySelector<HTMLElement>('[data-account-command="settings"]')
              ?.click();
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>('[data-settings-page="privacy"]')
                ?.click(),
            );
            return;
          }
          if (action === 'open-vault') {
            options.openVaultNote?.();
            return;
          }
          if (action === 'capture') {
            actionBtn.setAttribute('disabled', '');
            try {
              const res = await call('capture', {sourceAccount: browserSlot});
              if (res.entry?.id) {
                selected = res.entry.id;
              }
              status(t('Page saved.', '当前页面已收录。'));
              await refresh();
            } finally {
              actionBtn.removeAttribute('disabled');
            }
            return;
          }
          if (action === 'sync') {
            await sourceRequest('x-sync');
            return;
          }
          const item = current();
          if (!item) {
            return;
          }
          if (action === 'copy-post' && displayedPost) {
            await navigator.clipboard.writeText(
              `${displayedPost.title}\n\n${displayedPost.text}\n\n${displayedPost.url}`,
            );
            status(t('Copied.', '已复制正文。'));
            return;
          }
          if (action === 'capture-source') {
            actionBtn.setAttribute('disabled', '');
            try {
              const result = await call('capture-source', {id: item.id});
              displayedPostId = '';
              await loadPost(item.id);
              const saved = result.entry?.collection?.captureStatus === 'saved';
              status(saved ? t('Saved offline.', '已保存到本地。') :
                t('Still incomplete. See incomplete downloads.', '尚未补齐，请查看未完成下载。'), !saved);
            } finally {
              actionBtn.removeAttribute('disabled');
            }
            return;
          }
          if (action === 'learn-distill') {
            actionBtn.setAttribute('disabled', '');
            try {
              const res = await call('distill', {id: item.id});
              if (res.distilledPrompt && options.startLearnChat) {
                options.startLearnChat(res.distilledPrompt);
              }
            } finally {
              actionBtn.removeAttribute('disabled');
            }
            return;
          }
          if (action === 'save-to-vault') {
            actionBtn.setAttribute('disabled', '');
            try {
              const res = await call('save-to-vault', {id: item.id});
              if (res.ok) {
                savedToVaultIds.add(item.id);
                options.onVaultUpdated?.();
                status(t('Saved to Vault.', '已存入知识库。'));
                renderDetail();
              }
            } finally {
              actionBtn.removeAttribute('disabled');
            }
            return;
          }
          if (action === 'add-vault-todo') {
            actionBtn.setAttribute('disabled', '');
            try {
              const res = await call('add-vault-todo', {id: item.id});
              if (res.ok) {
                savedTodoIds.add(item.id);
                options.onVaultUpdated?.();
                status(t('Study todo added.', '已加入学习待办。'));
                renderDetail();
              }
            } finally {
              actionBtn.removeAttribute('disabled');
            }
            return;
          }
          if (action === 'original') {
            await call('open-original', {id: item.id});
            return;
          }
          if (action === 'source') {
            if (!(await savePending())) {
              return;
            }
            const targetUrl = canonicalSourceUrl(
              details(item).url,
              displayedPost,
            );
            if (!targetUrl) {
              return;
            }
            browserSlot = inferSourceSlot(
              details(item).sourceAccount,
              targetUrl,
            );
            await browse(targetUrl, false);
            return;
          }
          if (action === 'task') {
            options.openTask(details(item).taskId);
            return;
          }
          if (action === 'ignore') {
            if (pending.has(item.id)) {
              return;
            }
            pending.add(item.id);
            try {
              const d = details(item);
              await call('edit', {
                id: item.id,
                revision: d.revision,
                patch: {state: d.state === 'ignored' ? 'inbox' : 'ignored'},
              });
              selected = '';
              selectedItemDetail = null;
              await refresh();
            } finally {
              pending.delete(item.id);
            }
            return;
          }
          if (action === 'process' || action === 'deliver') {
            if (pending.has(item.id)) {
              return;
            }
            pending.add(item.id);
            try {
              if (!(await savePending())) {
                return;
              }
              await call(action, {id: item.id});
              await refresh();
              status(
                action === 'process'
                  ? t('Organized.', '已完成整理。')
                  : t('Added to project.', '已加入项目。'),
              );
            } finally {
              pending.delete(item.id);
              renderDetail();
            }
            return;
          }
        }

        const card = target.closest<HTMLElement>('[data-rl-id]');
        if (card) {
          const selectedText = window.getSelection()?.toString().trim() || '';
          if (selectedText) {
            return;
          }
          const nextId = card.dataset.rlId!;
          if (batchMode) {
            event.preventDefault();
            if (event.shiftKey && lastBatchAnchorId) {
              const fromIdx = loadedItems.findIndex(
                r => r.id === lastBatchAnchorId,
              );
              const toIdx = loadedItems.findIndex(r => r.id === nextId);
              if (fromIdx >= 0 && toIdx >= 0) {
                const start = Math.min(fromIdx, toIdx);
                const end = Math.max(fromIdx, toIdx);
                const shouldSelect = !batchSelected.has(nextId);
                for (let i = start; i <= end; i++) {
                  if (shouldSelect) {
                    batchSelected.add(loadedItems[i].id);
                  } else {
                    batchSelected.delete(loadedItems[i].id);
                  }
                }
                renderList();
                renderBatchBar();
                return;
              }
            }
            if (batchSelected.has(nextId)) {
              batchSelected.delete(nextId);
            } else {
              batchSelected.add(nextId);
            }
            lastBatchAnchorId = nextId;
            renderList();
            renderBatchBar();
            return;
          }
          await openSaved(nextId);
        }
      })().catch(error =>
        status(error instanceof Error ? error.message : String(error), true),
      );
    });

    host.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        if (armedDeleteKey) {
          event.preventDefault();
          disarmDelete();
          return;
        }
        if (batchMode) {
          event.preventDefault();
          batchMode = false;
          batchSelected.clear();
          lastBatchAnchorId = '';
          renderList();
          renderBatchBar();
          return;
        }
        if (selected && tab === 'library') {
          event.preventDefault();
          void closeDetail();
        }
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        const target = event.target as HTMLElement | null;
        if (target?.matches('[data-rl-id]')) {
          event.preventDefault();
          target.click();
        }
      }
    });

    host.addEventListener(
      'error',
      event => {
        const image = event.target;
        if (image instanceof HTMLImageElement && image.matches('.rl-card-cover > img')) {
          const cover = image.closest<HTMLElement>('.rl-card-cover');
          const id = cover?.closest<HTMLElement>('[data-rl-id]')?.dataset.rlId;
          const item = id ? cardLookup.get(id) : undefined;
          if (cover && item) {
            const info = resolveTitleAndExcerpt(item);
            cover.classList.add('rl-cover-typo');
            cover.innerHTML = `<span class="rl-typo-mark">${platformGlyph(info.platformKey)}</span><p>${esc(info.excerpt || info.title)}</p>`;
          }
        }
      },
      true,
    );

    function renderSummaryProgress(progress: ResourceResponse['summaryProgress']): void {
      snapshot.summaryProgress = progress;
      const label = host.querySelector<HTMLElement>('[data-rl-summary-progress]');
      if (!label) {
        return;
      }
      label.hidden = tab !== 'library' || !progress || progress.done === progress.total;
      if (!progress || label.hidden) {
        return;
      }
      const reason = progress.running ? '' : progress.error === 'rate_limit'
        ? t(' · Rate limited', ' · 限频待重试')
        : progress.error === 'archive_unreadable'
          ? t(' · Archive unavailable', ' · 原文不可读')
          : t(' · Retrying later', ' · 等待模型重试');
      label.textContent = t('Summaries ', '摘要 ') + progress.done + '/' + progress.total + reason;
    }

    window.magicPointerDashboard?.stash?.onEntry?.((notice: unknown) => {
      const event = notice as {reason?:string;progress?:ResourceResponse['summaryProgress'];updates?:Array<{id:string;summary:string}>};
      if (event?.reason === 'library-summaries') {
        renderSummaryProgress(event.progress);
        for (const {id,summary} of event.updates || []) {
          const item = cardLookup.get(id);
          if (item) {
            item.searchSummary = summary;
            const card = host.querySelector<HTMLElement>('[data-rl-id="'+CSS.escape(id)+'"]');
            const excerpt = card?.querySelector<HTMLElement>('.rl-card-excerpt, .rl-typo-quote');
            if (excerpt) {
              excerpt.textContent = summary;
            } else if (card) {
              const line = document.createElement('p');
              line.className = 'rl-card-excerpt';
              line.textContent = summary;
              card.querySelector('.rl-card-title')?.after(line);
            }
          }
          if (selected === id) {
            if (selectedItemDetail) {
              selectedItemDetail.searchSummary = summary;
            }
            const section = host.querySelector<HTMLElement>('[data-rl-summary]');
            if (section) {
              section.hidden = false;
              section.querySelector('p')!.textContent = summary;
            }
          }
        }
        return;
      }
      if (!visible || tab !== 'library' || selected || syncProgress?.active) {
        return;
      }
      clearTimeout(stashRefreshTimer);
      stashRefreshTimer = setTimeout(() => {
        stashRefreshTimer = undefined;
        if (visible && tab === 'library' && !selected) {
          void refresh().catch(() => {});
        }
      }, STASH_REFRESH_DEBOUNCE_MS);
    });

    return {
      show() {
        visible = true;
        const navLabel = document.querySelector(
          '#nav-resources .mp-nav-label',
        );
        if (navLabel) {
          navLabel.textContent = t('Resources', '资源');
        }
        if (!host.childElementCount) {
          render();
        } else if (tab === 'browser') {
          renderBrowser();
        }
        void refresh().catch(() => {});
      },
      hide() {
        pausePostMedia(true);
        visible = false;
        activeQuerySeq++;
        clearTimeout(sourceTimer);
        clearTimeout(syncProgressTimer);
        clearTimeout(stashRefreshTimer);
        clearTimeout(searchTimer);
        loadObserver?.disconnect();
        postGeneration++;
        cancelAnimationFrame(browserResizeFrame);
        browserObserver.disconnect();
        if (browserActive) {
          browserActive = false;
          lastBrowserKey = '';
          void api.request('browser-command', {command: 'hide'}).catch(() => {});
        }
        preview.close();
      },
      openSaved,
      refresh,
    };
  }

  globalThis.ResourceLibrary = {mount};
})();
