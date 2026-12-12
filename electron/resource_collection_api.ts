import type {
  CollectedResource,
  ResourceCollection,
  ProjectInboxEntry,
  HandoffReceipt,
  HandoffState,
  RelatedResource,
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

export interface ResourceResponse {
  ok: boolean;
  focus?: string;
  error?: string;
  items?: Array<
    CollectedResource & {
      previewUrl?: string;
      relevanceReason?: string;
      learningBridge?: ResourceLearningMeta;
    }
  >;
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
  | 'save-to-vault'
  | 'add-vault-todo'
  | 'distill'
  | 'browser-open'
  | 'capture'
  | 'capture-source'
  | 'read-post'
  | 'browser-command'
  | 'browser-state'
  | 'history-start'
  | 'history-pause'
  | 'bookmark-configure'
  | 'x-connect'
  | 'x-configure'
  | 'x-sync';
export type CollectionBrowserCommand =
  'back' | 'forward' | 'reload' | 'stop' | 'resize' | 'hide';
export interface ResourceRequest {
  limit?: number;
  sort?: 'time' | 'importance';
  focus?: string;
  sourceAccount?: string;
  historyList?: HistoryList;
  restore?: boolean;
  command?: CollectionBrowserCommand;
  material?: 'original' | 'paper' | 'handoff';
  handoffState?: HandoffState;
  snoozedUntil?: number;
  id?: string;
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
  request(
    action: ResourceAction,
    input?: ResourceRequest,
  ): Promise<ResourceResponse>;
}
