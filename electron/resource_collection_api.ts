import type {
  CollectedResource,
  ResourceCollection,
  ProjectInboxEntry,
  HandoffReceipt,
  HandoffState,
  RelatedResource,
  ResourceOrganizationSummary,
  ResourceProjectSuggestion,
} from './resource_collection_contract';
import type {XSourceState} from './resource_x_source';
import type {ResourcePreview} from './resource_preview';
import type {ResourcePost} from './resource_post';
import type {HistoryJob, HistoryList} from './resource_browser_history';
import type {BookmarkAccount} from './resource_bookmark_sync';
import type {
  LearningGoalItem,
  ResourceLearningMeta,
} from './resource_learning_bridge';
import type {WechatIlinkStatusSnapshot} from './resource_wechat_ilink';

export type ResourceSortMode =
  | 'time'
  | 'published-desc'
  | 'published-asc'
  | 'captured-desc'
  | 'captured-asc'
  | 'importance'
  | 'author-asc'
  | 'length-desc'
  | 'media-desc';

export interface SyncActiveMedia {
  mediaIndex: number;
  mediaTotal: number;
  kind: 'image' | 'video' | 'audio' | 'file';
  loadedBytes: number;
  totalBytes: number;
  bytesPerSec: number;
}

export interface SyncProgressItem {
  id: string;
  account: string;
  title: string;
  status: 'queued' | 'active' | 'saved' | 'partial' | 'error';
  stage?: 'fetching_page' | 'downloading_media' | 'saving';
  bytes: number;
  mediaSaved: number;
  mediaTotal: number;
  durationMs: number;
  error: string;
  updatedAt: number;
  activeMedia?: SyncActiveMedia;
}

export interface SyncProgressSnapshot {
  runId: number;
  active: boolean;
  phase: 'idle' | 'scanning' | 'downloading' | 'cooldown' | 'done';
  startedAt: number;
  updatedAt: number;
  scanningAccounts: string[];
  incrementalTotal: number;
  incrementalByAccount: Record<string, number>;
  totalItems: number;
  completedItems: number;
  savedItems: number;
  partialItems: number;
  failedItems: number;
  queuedItems: number;
  bytesDownloaded: number;
  bytesPerSec: number;
  itemsPerMin: number;
  etaSeconds: number | null;
  cooldownUntil: number;
  currentItem: SyncProgressItem | null;
  items: SyncProgressItem[];
}

export interface UnfinishedDownload {
  id: string;
  account: string;
  title: string;
  url: string;
  status: ResourceCollection['captureStatus'];
  error: string;
}

export interface ResourceResponse {
  unfinished?: UnfinishedDownload[];
  summaryProgress?: {done: number; total: number; running: boolean; error: string};
  retryCount?: number;
  libraryVersion?: number;
  ok: boolean;
  syncProgress?: SyncProgressSnapshot;
  organization?: ResourceOrganizationSummary;
  proposals?: ResourceProposal[];
  focus?: string;
  error?: string;
  items?: Array<
    CollectedResource & {
      previewUrl?: string;
      publishedAt?: number;
      trashedAt?: number;
      authorHandle?: string;
      mediaCount?: number;
      videoCount?: number;
      relevanceReason?: string;
      learningBridge?: ResourceLearningMeta;
    }
  >;
  totalCount?: number;
  filteredCount?: number;
  trashCount?: number;
  purgedIds?: string[];
  exportPath?: string;
  exportedCount?: number;
  markdown?: string;
  canceled?: boolean;
  hasMore?: boolean;
  offset?: number;
  platformCounts?: Record<string, number>;
  vaultSaved?: boolean;
  learningGoals?: LearningGoalItem[];
  learningBridge?: Record<string, ResourceLearningMeta>;
  vaultResult?: {
    ok: boolean;
    filePath?: string;
    relativePath?: string;
    appended?: boolean;
    error?: string;
  };
  distilledPrompt?: string;
  entry?: CollectedResource;
  projects?: Array<{id: string; name: string; root: string}>;
  source?: XSourceState;
  wechat?: WechatIlinkStatusSnapshot;
  url?: string;
  title?: string;
  preview?: ResourcePreview;
  handoffs?: ProjectInboxEntry[];
  handoffReceipts?: HandoffReceipt[];
  post?: ResourcePost;
  histories?: Array<Omit<HistoryJob, 'seen'>>;
  accounts?: BookmarkAccount[];
  related?: RelatedResource[];
  browser?: {
    url: string;
    title: string;
    canGoBack: boolean;
    canGoForward: boolean;
    loading: boolean;
  };
}
export interface ResourceProposal extends ResourceProjectSuggestion {
  resourceId: string;
  title: string;
}
export type ResourceAction =
  | 'list'
  | 'search'
  | 'related'
  | 'add'
  | 'add-batch'
  | 'edit'
  | 'process'
  | 'deliver'
  | 'project-inbox'
  | 'handoff-state'
  | 'preview'
  | 'open-original'
  | 'open-media'
  | 'export-markdown'
  | 'batch-trash'
  | 'reveal-path'
  | 'save-to-vault'
  | 'add-vault-todo'
  | 'distill'
  | 'browser-open'
  | 'capture'
  | 'capture-source'
  | 'read-post'
  | 'trash'
  | 'restore'
  | 'purge'
  | 'empty-trash'
  | 'browser-command'
  | 'browser-state'
  | 'history-start'
  | 'history-pause'
  | 'bookmark-configure'
  | 'bookmark-refresh'
  | 'bookmark-refresh-all'
  | 'sync-progress'
  | 'retry-downloads'
  | 'sync-stop'
  | 'x-connect'
  | 'x-configure'
  | 'x-sync'
  | 'wechat-status'
  | 'wechat-connect'
  | 'wechat-disconnect';
export type CollectionBrowserCommand =
  'back' | 'forward' | 'reload' | 'stop' | 'resize' | 'hide';
export interface ResourceRequest {
  topic?: string;
  sort?: ResourceSortMode;
  focus?: string;
  offset?: number;
  limit?: number;
  platform?:
    | 'all'
    | 'xiaohongshu'
    | 'x'
    | 'douyin'
    | 'wechat'
    | 'web'
    | 'stash';
  scope?: 'all' | 'active' | 'queued' | 'saved' | 'review' | 'trash';
  compact?: boolean;
  sourceAccount?: string;
  historyList?: HistoryList;
  restore?: boolean;
  command?: CollectionBrowserCommand;
  material?: 'original' | 'paper' | 'handoff';
  mediaIndex?: number;
  handoffState?: HandoffState;
  snoozedUntil?: number;
  id?: string;
  ids?: string[];
  exportMode?: 'clipboard' | 'file' | 'folder';
  targetPath?: string;
  text?: string;
  todoText?: string;
  goalId?: string;
  url?: string;
  title?: string;
  note?: string;
  projectId?: string;
  patch?: Partial<ResourceCollection>;
  revision?: number;
  bounds?: {x: number; y: number; width: number; height: number};
  token?: string;
  enabled?: boolean;
  likes?: boolean;
  bookmarks?: boolean;
  organize?: boolean;
  rules?: string;
}
export interface ResourceCollectionApi {
  readonly browserAccounts: typeof import('./collection_browser').COLLECTION_ACCOUNTS;
  request(
    action: ResourceAction,
    input?: ResourceRequest,
  ): Promise<ResourceResponse>;
}
