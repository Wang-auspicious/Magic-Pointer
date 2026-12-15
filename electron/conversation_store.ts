'use strict';

import type {Stats} from 'node:fs';
import {createProjectStore} from './project_store';
import {handoffReceipts} from './resource_handoff';
import {settleCompactions} from './compaction_status';
import {normalizeAdditionalFolders} from './workspace_folders';
import type {PermissionMode} from './permission_mode';
import {
  normalizeModelSelection,
  type ConversationModelSelection,
} from './conversation_model';

const fs = require('node:fs');
const path = require('node:path');
const {projectStudioHomeStats} = require('./studio_home_stats');

const MAX_CONVERSATIONS = 500;
const TITLE_MAX = 28;
const CUSTOM_TITLE_MAX = 60;

interface ReferencedObject {
  app?: string;
  windowTitle?: string;
  elementPath?: string;
  label?: string;
  [key: string]: unknown;
}

type Artifact = Record<string, unknown>;

interface TurnEntry {
  request?: Record<string, unknown>;
  handoffsAcceptedAt?: number;
  runtimeTurn?: number;
  id: string;
  at: number;
  startedAt: number;
  completedAt?: number;
  question: string;
  answer: string;
  trace: unknown[];
  facts: unknown[];
  artifacts: Artifact[];
  outcome: string;
  interrupted?: boolean;
  failed?: boolean;
  error?: string;
  events?: unknown[];
  thinking?: string;
  activities: unknown[];
  trajectory: unknown[];
  receipts: unknown[];
  modelUsage: Record<string, number>;
  modelId?: string;
  timingMs?: number;
  usedBackend?: string;
  evidence?: TurnEvidence;
  permissionAnswer?: {decision: 'once' | 'grant' | 'deny'; rule: string};
  pendingInput?: TurnPendingInput;
}

export interface TurnEvidence {
  capturePath?: string;
  annotatedPath?: string;
  label?: string;
  contentDigest?: string;
}

export interface TurnPendingInput {
  artifactId?: string;
  artifactRevision?: number;
  actionPreview?: string;
  plan?: string;
  requestId?: string;
  questions?: Array<{
    question: string;
    header?: string;
    multiSelect?: boolean;
    options: Array<{label: string; description?: string; preview?: string}>;
  }>;
  question?: string;
  options?: string[];
  kind?: string;
  tool?: string;
  prefix?: string;
}

export interface LearnAnchor {
  kind: 'term' | 'card' | 'math' | 'selection';
  label: string;
  snippet: string;
  gloss?: string;
  priority?: string;
  blockIndex?: number;
}

function sanitizeLearnAnchor(raw: unknown): LearnAnchor {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const kindRaw = String(src.kind || 'selection');
  const kind: LearnAnchor['kind'] = ['term', 'card', 'math', 'selection'].includes(
    kindRaw,
  )
    ? (kindRaw as LearnAnchor['kind'])
    : 'selection';
  const label = String(src.label || '').trim().slice(0, 200) || '卡点追问';
  const snippet = String(src.snippet || label).trim().slice(0, 1200);
  const gloss = String(src.gloss || '').trim().slice(0, 300) || undefined;
  const priority = String(src.priority || '').trim().slice(0, 24) || undefined;
  const rawBlockIndex = src.blockIndex;
  const blockIndex =
    typeof rawBlockIndex === 'number' &&
    Number.isSafeInteger(rawBlockIndex) &&
    rawBlockIndex >= 0
      ? rawBlockIndex === 0
        ? 0
        : rawBlockIndex
      : undefined;
  return {
    kind,
    label,
    snippet,
    ...(gloss ? {gloss} : {}),
    ...(priority ? {priority} : {}),
    ...(blockIndex !== undefined ? {blockIndex} : {}),
  };
}

export interface LearnLemmaRef {
  branchId: string;
  title: string;
  summary: string;
}

export type LearnMasteryStatus =
  | 'unseen'
  | 'explored'
  | 'questioned'
  | 'verified'
  | 'gap';

export interface LearnMasteryEntry {
  nodeId: string;
  title?: string;
  status: LearnMasteryStatus;
  updatedAt: number;
  note?: string;
  attempts?: number;
}

export interface LearnBranch {
  id: string;
  parentBranchId: string | null;
  parentTurnIndex: number;
  anchor: LearnAnchor;
  kind?: 'ask' | 'quiz' | 'feynman' | 'inquiry' | 'socratic';
  surface?: 'side' | 'inline';
  title: string;
  agentSessionId: string;
  forkMessageCount?: number;
  turns: TurnEntry[];
  collapsed?: boolean;
  insightSummary?: string;
  docked?: boolean;
  mountedToParent?: boolean;
  mountNote?: string;
  mountedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface LearnUserHighlight {
  id: string;
  branchId: string | null;
  turnIndex: number;
  quote: string;
  createdAt: number;
}

export type WorkMode = 'learn' | 'work' | 'code';

function normalizeWorkMode(value: unknown): WorkMode {
  if (value === 'learn') {
    return 'learn';
  }
  if (value === 'work') {
    return 'work';
  }
  return 'code';
}

interface Conversation {
  workMode?: WorkMode;
  studyHome?: boolean;
  id: string;
  objectKey: string;
  title: string;
  titleCustom?: boolean;
  subtitle: string;
  object: ReferencedObject;
  createdAt: number;
  updatedAt: number;
  closed: boolean;
  turns?: TurnEntry[];
  branches?: LearnBranch[];
  userHighlights?: LearnUserHighlight[];
  learnMastery?: Record<string, LearnMasteryEntry>;
  learnDigest?: {markdown: string; updatedAt: number; filePath?: string};
  workspaceRoot?: string;
  additionalFolders?: string[];
  modelSelection?: ConversationModelSelection;
  projectId?: string;
  agentSessionId?: string;
  hasPendingWork?: boolean;
  resumePending?: boolean;
  permissionGrants?: string[];
  permissionDenials?: string[];
  taskContext?: Record<string, unknown>;
}

interface TurnInput {
  workMode?: WorkMode;
  request?: Record<string, unknown>;
  runtimeTurn?: unknown;
  capturedAt?: number;
  conversationId?: string;
  newConversation?: boolean;
  question?: unknown;
  answer?: unknown;
  object?: ReferencedObject;
  trace?: unknown;
  facts?: unknown;
  artifacts?: unknown;
  outcome?: unknown;
  failed?: unknown;
  error?: unknown;
  events?: unknown;
  thinking?: unknown;
  activities?: unknown;
  trajectory?: unknown;
  receipts?: unknown;
  modelUsage?: unknown;
  modelId?: unknown;
  timingMs?: unknown;
  usedBackend?: unknown;
  workspaceRoot?: unknown;
  additionalFolders?: unknown;
  modelSelection?: unknown;
  projectId?: unknown;
  agentSessionId?: unknown;
  hasPendingWork?: unknown;
  permissionGrant?: unknown;
  permissionDeny?: unknown;
  permissionGrantOnce?: unknown;
  evidence?: unknown;
  pendingInput?: unknown;
  taskContext?: unknown;
}

interface ConversationStoreOptions {
  baseDir: string;
  onProjectsChanged?: () => void;
  now?: () => number;
  deferPersist?: boolean;
  persistDebounceMs?: number;
  onPersistError?: (error: unknown, context: string) => void;
}

const CONVERSATION_PERSIST_DEBOUNCE_MS = 1000;

const MAX_PERSIST_FAILURE_REPORTS = 5;
const PERSIST_FAILURE_REPORT_INTERVAL_MS = 60_000;

const ASYNC_WRITE_RETRY_BUDGET = 3;

function isTurnSettled(outcome: unknown): boolean {
  const value = String(outcome || '')
    .trim()
    .toLocaleLowerCase();
  if (!value) {
    return false;
  }
  return !['进行中', 'running', 'in_progress', 'pending', 'waiting'].includes(
    value,
  );
}

const TRANSIENT_ELEMENT_RE = /^(selection|snapshot|obj)-[a-f0-9]{8,}$/i;

function stableElementPath(elementPath: unknown): string {
  const raw = String(elementPath || '').trim();
  if (!raw) {
    return '';
  }
  if (TRANSIENT_ELEMENT_RE.test(raw)) {
    return '';
  }
  return raw;
}

function objectKey(object: ReferencedObject = {}): string {
  const parts = [
    object.app || '',
    object.windowTitle || '',
    stableElementPath(object.elementPath),
  ];
  const filled = parts.filter(Boolean);
  return filled.length ? filled.join('|') : 'unknown';
}

const VAPID_QUESTION_RE =
  /^(你好|您好|嗨|在吗|在不在|你是谁|你叫什么|hello|hi|hey|这是什么|这是啥|这啥|那是什么|这啥意思|这啥字|啥意思|什么意思)$/i;

function isSubstantiveQuestion(title: unknown = ''): boolean {
  const t = String(title).trim();
  if (!t) {
    return false;
  }
  if (VAPID_QUESTION_RE.test(t)) {
    return false;
  }
  if (t.length <= 2 && /^[这那它啥谁]/.test(t)) {
    return false;
  }
  return true;
}

function titleFrom(question: unknown = ''): string {
  const raw = String(question || '');
  let clean = raw
    .replace(/<quoted_reply\b[^>]*>[\s\S]*?<\/quoted_reply>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) {
    const commentMatch = /<quoted_reply\b[^>]*\bcomment="([^"]+)"/i.exec(raw);
    if (commentMatch) {
      clean = commentMatch[1]
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
  if (!clean) {
    return '未命名';
  }

  let t = clean;
  const firstSentence = t.split(/[。！？!?\n]/)[0]?.trim() || '';
  if (firstSentence.length >= 4) {
    t = firstSentence;
  }
  t = t.replace(/([？?。！!]+)$/, '').trim();
  for (const tail of [
    '到底需要掌握什么',
    '需要掌握什么',
    '到底是咋回事',
    '到底怎么回事',
    '是什么意思',
    '是啥意思',
    '是干什么的',
    '是怎么回事',
    '怎么办',
    '咋办',
    '在干嘛',
    '在做什么',
    '怎么用',
    '怎么做',
    '咋样',
    '为什么',
  ]) {
    if (t.endsWith(tail)) {
      t = t.slice(0, -tail.length).trim();
      break;
    }
    const bare = t.replace(/[啊呀呢吗吧]+$/u, '').trim();
    if (bare.endsWith(tail)) {
      t = bare.slice(0, -tail.length).trim();
      break;
    }
  }
  t = t.replace(/[啊呀呢吗吧]+$/u, '').trim();
  t = t.replace(/^(?:请问一下|麻烦帮我|请帮我|帮我|能不能|可以|解释一下|介绍一下|讲一下|说一下|问一下|请问|我想问|为什么|怎么|如何|请|麻烦)/, '');
  t = t.replace(/^(?:这个|这段|这行|这里|那边)/, '');
  t = t.trim();
  if (!t) {
    t = clean;
  }

  const cjkCount = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  const maxLen = cjkCount >= 4 ? 18 : TITLE_MAX;
  if (t.length > maxLen) {
    const cut = t.search(/[，。；,;:：]/);
    if (cut > 0 && cut < maxLen) {
      t = t.slice(0, cut).trim();
    }
  }
  if (t.length > maxLen) {
    t = `${t.slice(0, maxLen - 1)}…`;
  }
  return t;
}

function subtitleFrom(object: ReferencedObject = {}): string {
  const bits = [object.app, object.label || object.windowTitle].filter(Boolean);
  return bits.join(' · ');
}

function createConversationStore(
  {
    baseDir,
    now = () => Date.now(),
    deferPersist = false,
    persistDebounceMs = CONVERSATION_PERSIST_DEBOUNCE_MS,
    onProjectsChanged,
    onPersistError = () => {},
  }: ConversationStoreOptions = {
    baseDir: '',
  },
) {
  const file = path.join(baseDir, 'conversations.json');
  const indexFile = path.join(baseDir, 'conversations.index.json');
  const projectStore = createProjectStore({baseDir, now, onChange: onProjectsChanged});
  let items: Conversation[] | null = null;
  let dirty = false;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  interface ConversationIndexCache {
    version: 1;
    sourceSize: number;
    sourceMtimeMs: number;
    summaries: Array<ReturnType<typeof summarizeConversation>>;
    projectSources: Array<{
      workspaceRoot?: string;
      projectId?: string;
      createdAt: number;
      updatedAt: number;
    }>;
    statsInputs: Array<{
      id: string;
      createdAt: number;
      updatedAt: number;
      turns: Array<{
        at?: unknown;
        modelId?: unknown;
        question: string;
        answer: string;
        modelUsage?: Record<string, number>;
      }>;
    }>;
  }
  let indexCache: ConversationIndexCache | null = null;

  function summarizeConversation(c: Conversation) {
    return {
      id: c.id,
      workMode: c.workMode || 'code',
      studyHome: c.studyHome === true,
      title: c.title,
      subtitle: c.subtitle,
      object: c.object,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      workspaceRoot: c.workspaceRoot || '',
      additionalFolders: [...(c.additionalFolders || [])],
      modelSelection: c.modelSelection ? {...c.modelSelection} : undefined,
      projectId:
        c.projectId ?? projectStore.get(c.workspaceRoot || '')?.id ?? '',
      agentSessionId: c.agentSessionId || '',
      hasPendingWork: c.hasPendingWork === true,
      lastOutcome: c.turns?.at(-1)?.outcome || '',
      lastFailed: c.turns?.at(-1)?.failed === true,
      lastPendingInputKind: c.turns?.at(-1)?.pendingInput?.kind || '',
      taskContext: sanitizeTaskContext(c.taskContext),
      permissionGrants: Array.isArray(c.permissionGrants)
        ? c.permissionGrants
        : [],
      permissionDenials: Array.isArray(c.permissionDenials)
        ? c.permissionDenials
        : [],
      turns: (c.turns || []).length,
      outcomes: [
        ...new Set((c.turns || []).map(t => t.outcome).filter(Boolean)),
      ],
    };
  }

  function buildIndexPayload(
    conversations: Conversation[],
    stat: Stats,
  ): ConversationIndexCache {
    return {
      version: 1,
      sourceSize: stat.size,
      sourceMtimeMs: stat.mtimeMs,
      summaries: conversations.map(summarizeConversation),
      projectSources: conversations.map(c => ({
        workspaceRoot: c.workspaceRoot,
        projectId: c.projectId,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      })),
      statsInputs: conversations.map(c => ({
        id: c.id,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        turns: (c.turns || []).map(t => ({
          at: t.at,
          modelId: t.modelId,
          question: String(t.question ?? '').trim() ? '1' : '',
          answer: String(t.answer ?? '').trim() ? '1' : '',
          ...(t.modelUsage ? {modelUsage: t.modelUsage} : {}),
        })),
      })),
    };
  }

  function tryWriteIndex(conversations: Conversation[]): void {
    try {
      const stat = fs.statSync(file);
      const next = buildIndexPayload(conversations, stat);
      indexCache = next;
      const tmp = `${indexFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next), 'utf8');
      fs.renameSync(tmp, indexFile);
    } catch {
      // Sidecar index is best-effort acceleration only.
    }
  }

  function tryLoadIndex(): ConversationIndexCache | null {
    if (items !== null) {
      return null;
    }
    try {
      const sourceStat = fs.statSync(file);
      if (
        indexCache &&
        indexCache.sourceSize === sourceStat.size &&
        Math.abs(indexCache.sourceMtimeMs - sourceStat.mtimeMs) < 1
      ) {
        return indexCache;
      }
      const raw = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      if (
        raw &&
        raw.version === 1 &&
        raw.sourceSize === sourceStat.size &&
        Math.abs(Number(raw.sourceMtimeMs) - sourceStat.mtimeMs) < 1 &&
        Array.isArray(raw.summaries) &&
        Array.isArray(raw.projectSources) &&
        Array.isArray(raw.statsInputs)
      ) {
        indexCache = raw as ConversationIndexCache;
        return indexCache;
      }
    } catch {
      return null;
    }
    return null;
  }

  let failureReports = 0;
  let lastFailureReportAt = 0;

  function reportPersistFailure(error: unknown, context: string): void {
    if (failureReports >= MAX_PERSIST_FAILURE_REPORTS) {
      return;
    }
    const at = now();
    if (
      failureReports > 0 &&
      at - lastFailureReportAt < PERSIST_FAILURE_REPORT_INTERVAL_MS
    ) {
      return;
    }
    failureReports += 1;
    lastFailureReportAt = at;
    try {
      onPersistError(error, context);
    } catch (_) {
      // The reporter must not be able to break persistence.
    }
  }

  interface SerializedConversation {
    ref: Conversation;
    json: string;
    updatedAt: number;
    turnCount: number;
    title: string;
  }
  const serializedConversations = new Map<string, SerializedConversation>();
  const dirtyConversations = new WeakSet<object>();

  function markDirty(conversation: Conversation | null | undefined): void {
    if (conversation && typeof conversation === 'object') {
      dirtyConversations.add(conversation);
    }
  }

  function serializeConversations(): string {
    const conversations = items || [];
    const live = new Set<string>();
    const parts: string[] = [];
    for (const conversation of conversations) {
      const id = String(conversation.id);
      live.add(id);
      const cached = serializedConversations.get(id);
      const turnCount = (conversation.turns || []).length;
      if (
        cached &&
        cached.ref === conversation &&
        !dirtyConversations.has(conversation) &&
        cached.updatedAt === Number(conversation.updatedAt) &&
        cached.turnCount === turnCount &&
        cached.title === String(conversation.title || '')
      ) {
        parts.push(cached.json);
        continue;
      }
      const json = JSON.stringify(conversation);
      serializedConversations.set(id, {
        ref: conversation,
        json,
        updatedAt: Number(conversation.updatedAt),
        turnCount,
        title: String(conversation.title || ''),
      });
      dirtyConversations.delete(conversation);
      parts.push(json);
    }
    for (const id of [...serializedConversations.keys()]) {
      if (!live.has(id)) {
        serializedConversations.delete(id);
      }
    }
    return `[${parts.join(',')}]`;
  }

  function load(): Conversation[] {
    if (items) {
      return items;
    }
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
      items = Array.isArray(parsed) ? (parsed as Conversation[]) : [];
      for (const conversation of items) {
        if (conversation.titleCustom || conversation.title !== '未命名') {
          continue;
        }
        const question = (conversation.turns || []).find(turn =>
          String(turn.question || '').trim() &&
          isSubstantiveQuestion(turn.question) && !permissionAnswerOf(turn),
        )?.question;
        if (question) {
          conversation.title = titleFrom(question);
        }
      }
      if (!fs.existsSync(indexFile) && fs.existsSync(file)) {
        tryWriteIndex(items);
      }
    } catch {
      items = [];
    }
    return items;
  }

  let syncWriteCount = 0;
  let asyncWritePending = false;
  let asyncRetryBudget = ASYNC_WRITE_RETRY_BUDGET;

  function writeNow(): void {
    const payload = serializeConversations();
    fs.mkdirSync(baseDir, {recursive: true});
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, file);
    syncWriteCount += 1;
    if (items) {
      tryWriteIndex(items);
    }
  }

  function writeNowAsync(): void {
    if (asyncWritePending) {
      return;
    }
    dirty = false;
    asyncWritePending = true;
    const startedAtSyncWrite = syncWriteCount;
    let payload: string;
    try {
      payload = serializeConversations();
    } catch (error) {
      asyncWritePending = false;
      dirty = true;
      reportPersistFailure(error, 'serialize');
      return;
    }
    const tmp = `${file}.tmp.async`;
    const finish = (error: unknown): void => {
      asyncWritePending = false;
      if (!error) {
        asyncRetryBudget = ASYNC_WRITE_RETRY_BUDGET;
        if (dirty) {
          writeNowAsync();
        }
        return;
      }
      dirty = true;
      reportPersistFailure(error, 'background-write');
      if (persistTimer === null && asyncRetryBudget > 0) {
        asyncRetryBudget -= 1;
        persistTimer = setTimeout(() => {
          persistTimer = null;
          if (!dirty) {
            return;
          }
          writeNowAsync();
        }, persistDebounceMs);
        if (
          typeof persistTimer === 'object' &&
          persistTimer !== null &&
          'unref' in persistTimer
        ) {
          (persistTimer as unknown as {unref(): void}).unref();
        }
      }
    };
    fs.mkdir(
      baseDir,
      {recursive: true},
      (mkdirError: NodeJS.ErrnoException | null) => {
        if (mkdirError) {
          finish(mkdirError);
          return;
        }
        fs.writeFile(
          tmp,
          payload,
          'utf8',
          (writeError: NodeJS.ErrnoException | null) => {
            if (writeError) {
              finish(writeError);
              return;
            }
            if (syncWriteCount !== startedAtSyncWrite) {
              finish(null);
              return;
            }
            fs.rename(
              tmp,
              file,
              (renameError: NodeJS.ErrnoException | null) => {
                if (renameError) {
                  finish(renameError);
                  return;
                }
                // A synchronous mutation may commit while this rename is in
                // the filesystem queue. Restore the newer in-memory snapshot.
                if (syncWriteCount !== startedAtSyncWrite) {
                  try {
                    writeNow();
                    dirty = false;
                  } catch (error) {
                    finish(error);
                    return;
                  }
                } else if (items) {
                  tryWriteIndex(items);
                }
                finish(null);
              },
            );
          },
        );
      },
    );
  }

  function persist(): void {
    if (!deferPersist) {
      dirty = true;
      try {
        writeNow();
        dirty = false;
      } catch (error) {
        reportPersistFailure(error, 'persist');
      }
      return;
    }
    dirty = true;
    asyncRetryBudget = ASYNC_WRITE_RETRY_BUDGET;
    if (persistTimer !== null) {
      return;
    }
    persistTimer = setTimeout(() => {
      persistTimer = null;
      if (!dirty) {
        return;
      }
      writeNowAsync();
    }, persistDebounceMs);
    if (
      typeof persistTimer === 'object' &&
      persistTimer !== null &&
      'unref' in persistTimer
    ) {
      (persistTimer as unknown as {unref(): void}).unref();
    }
  }

  function flush(): void {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (!dirty && !asyncWritePending) {
      return;
    }
    dirty = false;
    try {
      writeNow();
    } catch (error) {
      dirty = true;
      reportPersistFailure(error, 'flush');
    }
  }

  function listProjects() {
    const cached = tryLoadIndex();
    if (cached) {
      return projectStore.list(cached.projectSources);
    }
    return projectStore.list(load());
  }

  function getProject(key: string) {
    listProjects();
    return projectStore.get(key);
  }

  function openStudyHome(key: string) {
    const project = getProject(key);
    if (!project || project.archived) {
      return {ok: false, error: '请先选择一个未归档的课程。'};
    }
    const records = load();
    const found = records.find(row => row.studyHome && row.projectId === project.id);
    if (found) {
      return {ok: true, id: found.id};
    }
    const at = now();
    const home: Conversation = {
      id: 'study-' + require('node:crypto').randomUUID(),
      projectId: project.id,
      workspaceRoot: project.root || undefined,
      objectKey: 'study:' + project.id,
      title: project.name + ' · 学习主线',
      titleCustom: true,
      subtitle: project.name,
      object: {},
      createdAt: at,
      updatedAt: at,
      closed: false,
      turns: [],
      workMode: 'learn',
      studyHome: true,
    };
    records.unshift(home);
    markDirty(home);
    persist();
    return {ok: true, id: home.id};
  }

  function permissionAnswerOf(
    turn: TurnInput,
  ): {decision: 'once' | 'grant' | 'deny'; rule: string} | undefined {
    const grant = String(turn.permissionGrant || '').trim();
    const deny = String(turn.permissionDeny || '').trim();
    const once = String(turn.permissionGrantOnce || '').trim();
    if (deny) {
      return {decision: 'deny', rule: deny};
    }
    if (grant) {
      return {decision: 'grant', rule: grant};
    }
    if (once) {
      return {decision: 'once', rule: once};
    }
    return undefined;
  }

  function appendTurn(turn: TurnInput = {}): Conversation {
    const modelSelection = normalizeModelSelection(turn.modelSelection);
    const conversations = load();
    const hasProjectSelection = typeof turn.projectId === 'string';
    const projectId = String(turn.projectId || '').trim();
    const project = projectId
      ? getProject(projectId)
      : hasProjectSelection
        ? undefined
        : projectStore.register(turn.workspaceRoot);
    if (projectId && !project) {
      throw new Error('Project not found.');
    }
    const at = turn.capturedAt || now();
    const key = objectKey(turn.object || {});
    const explicit = turn.conversationId
      ? conversations.find(
          conversation => conversation.id === turn.conversationId,
        )
      : null;
    const target =
      turn.newConversation === true
        ? null
        : explicit ||
          conversations.find(
            conversation =>
              conversation.objectKey === key && !conversation.closed,
          );

    const entry: TurnEntry = {
      ...(turn.request ? {request: structuredClone(turn.request)} : {}),
      id: `t${at}`,
      at,
      startedAt: at,
      ...(isTurnSettled(turn.outcome) ? {completedAt: at} : {}),
      ...(permissionAnswerOf(turn)
        ? {permissionAnswer: permissionAnswerOf(turn)}
        : {}),
      question: String(turn.question || ''),
      answer: String(turn.answer || ''),
      trace: Array.isArray(turn.trace) ? turn.trace.slice(0, 24) : [],
      facts: Array.isArray(turn.facts) ? turn.facts.slice(0, 24) : [],
      artifacts: Array.isArray(turn.artifacts)
        ? (turn.artifacts.slice(0, 12) as Artifact[])
        : [],
      outcome: String(turn.outcome || ''),
      ...(typeof turn.failed === 'boolean' ? {failed: turn.failed} : {}),
      ...(turn.error ? {error: String(turn.error)} : {}),
      events: Array.isArray(turn.events) ? turn.events.slice(0, 48) : [],
      thinking: turn.thinking !== undefined ? String(turn.thinking) : undefined,
      activities: Array.isArray(turn.activities)
        ? turn.activities.slice(0, 96)
        : [],
      trajectory: Array.isArray(turn.trajectory) ? turn.trajectory.slice() : [],
      receipts: Array.isArray(turn.receipts) ? turn.receipts.slice(0, 48) : [],
      modelUsage:
        turn.modelUsage &&
        typeof turn.modelUsage === 'object' &&
        !Array.isArray(turn.modelUsage)
          ? Object.fromEntries(
              Object.entries(turn.modelUsage as Record<string, unknown>)
                .filter(([, value]) => Number.isFinite(Number(value)))
                .map(([key, value]) => [key, Number(value)]),
            )
          : {},
      modelId: String(turn.modelId || '').trim() || undefined,
      runtimeTurn:
        Number.isInteger(Number(turn.runtimeTurn)) &&
        Number(turn.runtimeTurn) > 0
          ? Number(turn.runtimeTurn)
          : undefined,
      timingMs: Number.isFinite(Number(turn.timingMs))
        ? Number(turn.timingMs)
        : undefined,
      usedBackend:
        turn.usedBackend !== undefined ? String(turn.usedBackend) : undefined,
      evidence: sanitizeEvidence(turn.evidence),
      pendingInput: sanitizePendingInput(turn.pendingInput),
    };
    if (isTurnSettled(entry.outcome)) {
      settleCompactions(
        entry.trajectory,
        entry.failed || entry.outcome === '失败' ? 'failed' : 'cancelled',
        at,
      );
    }

    if (target) {
      if (!Array.isArray(target.turns)) {
        target.turns = [];
      }
      target.turns.push(entry);
      delete target.resumePending;
      if (modelSelection) {
        target.modelSelection = modelSelection;
      }
      if (project || hasProjectSelection) {
        target.projectId = project?.id || '';
      }
      const workspaceRoot = String(
        turn.workspaceRoot || project?.root || '',
      ).trim();
      if (workspaceRoot) {
        target.workspaceRoot = workspaceRoot;
      }
      if (Array.isArray(turn.additionalFolders)) {
        target.additionalFolders = normalizeAdditionalFolders(
          target.workspaceRoot || '',
          turn.additionalFolders,
        );
      }
      const agentSessionId = String(turn.agentSessionId || '').trim();
      if (agentSessionId) {
        target.agentSessionId = agentSessionId;
      }
      if (typeof turn.hasPendingWork === 'boolean') {
        target.hasPendingWork = turn.hasPendingWork;
      }
      const taskContext = sanitizeTaskContext(turn.taskContext);
      if (taskContext) {
        target.taskContext = taskContext;
      }
      if (
        !target.titleCustom &&
        (target.title === '未命名' || !isSubstantiveQuestion(target.title)) &&
        !permissionAnswerOf(turn) &&
        String(turn.question || '').trim()
      ) {
        target.title = titleFrom(turn.question);
      }
      const grant = String(turn.permissionGrant || '').trim();
      if (grant) {
        target.permissionGrants = target.permissionGrants || [];
        if (!target.permissionGrants.includes(grant)) {
          target.permissionGrants.push(grant);
        }
      }
      const deny = String(turn.permissionDeny || '').trim();
      if (deny) {
        target.permissionDenials = target.permissionDenials || [];
        if (!target.permissionDenials.includes(deny)) {
          target.permissionDenials.push(deny);
        }
      }
      target.updatedAt = at;
      conversations.splice(conversations.indexOf(target), 1);
      conversations.unshift(target);
      markDirty(target);
      persist();
      return target;
    }

    const created: Conversation = {
      id: `c${at}`,
      objectKey: key,
      title: titleFrom(turn.question),
      subtitle: subtitleFrom(turn.object || {}),
      object: turn.object || {},
      createdAt: at,
      updatedAt: at,
      closed: false,
      turns: [entry],
      workMode: normalizeWorkMode(turn.workMode),
      projectId: project?.id || (hasProjectSelection ? '' : undefined),
      modelSelection,
      workspaceRoot:
        String(turn.workspaceRoot || project?.root || '').trim() || undefined,
      additionalFolders: normalizeAdditionalFolders(
        String(turn.workspaceRoot || project?.root || '').trim(),
        turn.additionalFolders,
      ),
      agentSessionId: String(turn.agentSessionId || '').trim() || undefined,
      hasPendingWork:
        typeof turn.hasPendingWork === 'boolean' ? turn.hasPendingWork : false,
      ...(sanitizeTaskContext(turn.taskContext)
        ? {taskContext: sanitizeTaskContext(turn.taskContext)}
        : {}),
      ...(String(turn.permissionGrant || '').trim()
        ? {permissionGrants: [String(turn.permissionGrant).trim()]}
        : {}),
      ...(String(turn.permissionDeny || '').trim()
        ? {permissionDenials: [String(turn.permissionDeny).trim()]}
        : {}),
    };
    conversations.unshift(created);
    markDirty(created);
    persist();
    return created;
  }

  function sanitizeEvidence(value: unknown): TurnEntry['evidence'] {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    const raw = value as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const key of [
      'capturePath',
      'annotatedPath',
      'label',
      'contentDigest',
    ] as const) {
      const text = String(raw[key] ?? '').trim();
      if (text) {
        out[key] = text.slice(0, key === 'contentDigest' ? 1600 : 500);
      }
    }
    return Object.keys(out).length ? out : undefined;
  }

  function sanitizePendingInput(value: unknown): TurnEntry['pendingInput'] {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    const raw = value as Record<string, unknown>;
    const question = String(raw.question ?? '').trim();
    const options = Array.isArray(raw.options)
      ? raw.options.map(o => String(o)).filter(Boolean)
      : [];
    const kind = String(raw.kind ?? '').trim();
    if (!question && !options.length && !kind) {
      return undefined;
    }
    return {
      question,
      options,
      requestId: String(raw.requestId || '').trim() || undefined,
      ...(Array.isArray(raw.questions)
        ? {
            questions: raw.questions.slice(0, 4).map((item: any) => ({
              question: String(item.question || ''),
              header: String(item.header || ''),
              multiSelect: item.multiSelect === true,
              options: Array.isArray(item.options)
                ? item.options.slice(0, 4).map((option: any) => ({
                    label: String(option.label || option || ''),
                    description: String(option.description || ''),
                    ...(option.preview
                      ? {preview: String(option.preview).slice(0, 16000)}
                      : {}),
                  }))
                : [],
            })),
          }
        : {}),
      kind: kind || undefined,
      ...(kind === 'artifact'
        ? {
            artifactId: String(raw.artifactId || ''),
            artifactRevision: Number(raw.artifactRevision),
          }
        : {}),
      ...(kind === 'plan'
        ? {plan: String(raw.plan || '').slice(0, 32000)}
        : {}),
      tool: String(raw.tool ?? '').trim() || undefined,
      prefix:
        String(raw.prefix ?? '')
          .trim()
          .slice(0, 160) || undefined,
      actionPreview:
        typeof raw.actionPreview === 'string' ? raw.actionPreview : undefined,
    };
  }

  function updateTurn(input: {
    handoffsAcceptedAt?: number;
    completedAt?: unknown;
    runtimeTurn?: unknown;
    conversationId?: unknown;
    turnIndex?: unknown;
    agentSessionId?: unknown;
    hasPendingWork?: unknown;
    resumePending?: boolean;
    answer?: unknown;
    taskContext?: unknown;
    outcome?: unknown;
    interrupted?: unknown;
    failed?: unknown;
    error?: unknown;
    events?: unknown;
    activities?: unknown;
    trajectory?: unknown;
    receipts?: unknown;
    artifacts?: unknown;
    modelUsage?: unknown;
    usedBackend?: unknown;
    timingMs?: unknown;
    thinking?: unknown;
    evidence?: unknown;
    pendingInput?: unknown;
  }): {ok: boolean; conversation?: Conversation} {
    const conversations = load();
    const target = String(input.conversationId || '').trim()
      ? conversations.find(
          conversation =>
            conversation.id === String(input.conversationId).trim(),
        )
      : null;
    if (!target || !Array.isArray(target.turns) || target.turns.length === 0) {
      return {ok: false};
    }
    const index = Number.isInteger(Number(input.turnIndex))
      ? Math.max(0, Math.min(target.turns.length - 1, Number(input.turnIndex)))
      : target.turns.length - 1;
    const turn = target.turns[index];
    if (!turn) {
      return {ok: false};
    }
    if (
      typeof input.handoffsAcceptedAt === 'number' &&
      input.handoffsAcceptedAt > 0
    ) {
      turn.handoffsAcceptedAt = input.handoffsAcceptedAt;
    }
    if (input.agentSessionId !== undefined) {
      target.agentSessionId = String(input.agentSessionId || '');
    }
    if (
      Number.isInteger(Number(input.runtimeTurn)) &&
      Number(input.runtimeTurn) > 0
    ) {
      turn.runtimeTurn = Number(input.runtimeTurn);
    }
    if (typeof input.hasPendingWork === 'boolean') {
      target.hasPendingWork = input.hasPendingWork;
    }
    if (
      typeof input.resumePending === 'boolean' &&
      index === target.turns.length - 1
    ) {
      if (input.resumePending) {
        target.resumePending = true;
      } else {
        delete target.resumePending;
      }
    }
    const taskContext = sanitizeTaskContext(input.taskContext);
    if (taskContext) {
      target.taskContext = taskContext;
    }
    if (input.answer !== undefined) {
      turn.answer = String(input.answer || '').slice(0, 200000);
    }
    if (input.outcome !== undefined) {
      turn.outcome = String(input.outcome || '').slice(0, 40);
    }
    if (typeof input.interrupted === 'boolean') {
      turn.interrupted = input.interrupted;
    }
    if (typeof input.failed === 'boolean') {
      turn.failed = input.failed;
    }
    if (input.error !== undefined) {
      turn.error = String(input.error || '');
    }
    if (Array.isArray(input.events)) {
      turn.events = input.events.slice(0, 48);
    }
    if (Array.isArray(input.activities)) {
      turn.activities = input.activities.slice(0, 96);
    }
    if (Array.isArray(input.trajectory)) {
      turn.trajectory = input.trajectory.slice();
    }
    if (Array.isArray(input.receipts)) {
      turn.receipts = input.receipts.slice(0, 48);
    }
    if (Array.isArray(input.artifacts)) {
      turn.artifacts = input.artifacts.slice(0, 12);
    }
    if (
      input.modelUsage &&
      typeof input.modelUsage === 'object' &&
      !Array.isArray(input.modelUsage)
    ) {
      turn.modelUsage = Object.fromEntries(
        Object.entries(input.modelUsage as Record<string, unknown>)
          .filter(([, value]) => Number.isFinite(Number(value)))
          .map(([key, value]) => [key, Number(value)]),
      );
    }
    if (input.usedBackend !== undefined) {
      turn.usedBackend = String(input.usedBackend || '');
    }
    if (input.thinking !== undefined) {
      turn.thinking = String(input.thinking || '');
    }
    if (input.evidence !== undefined) {
      turn.evidence = sanitizeEvidence(input.evidence);
    }
    if (input.pendingInput !== undefined) {
      turn.pendingInput = sanitizePendingInput(input.pendingInput);
    }
    if (Number.isFinite(Number(input.timingMs))) {
      turn.timingMs = Number(input.timingMs);
    }
    const updatedAt = now();
    if (!Number.isFinite(Number(turn.startedAt))) {
      turn.startedAt = Number(turn.at) || updatedAt;
    }
    turn.at = turn.startedAt;
    if (input.outcome !== undefined) {
      if (isTurnSettled(turn.outcome)) {
        settleCompactions(
          turn.trajectory,
          turn.failed || turn.outcome === '失败' ? 'failed' : 'cancelled',
          updatedAt,
        );
        if (input.completedAt === null) {
          delete turn.completedAt;
        } else {
          turn.completedAt = Number.isFinite(Number(input.completedAt))
            ? Number(input.completedAt)
            : updatedAt;
        }
      } else {
        delete turn.completedAt;
      }
    }
    target.updatedAt = updatedAt;
    markDirty(target);
    persist();
    return {ok: true, conversation: target};
  }

  function recordPermissionDecision(input: {
    conversationId?: unknown;
    grant?: unknown;
    deny?: unknown;
  }): {ok: boolean; conversation?: Conversation; error?: string} {
    const conversations = load();
    const target = conversations.find(
      conversation =>
        conversation.id === String(input.conversationId || '').trim(),
    );
    const grant = String(input.grant || '').trim();
    const deny = String(input.deny || '').trim();
    if (!target || (!grant && !deny)) {
      return {ok: false};
    }
    const turns = target.turns || [];
    const lastTurn = turns.at(-1);
    return commitMetadata(
      target,
      {
        ...(grant
          ? {
              permissionGrants: [
                ...new Set([...(target.permissionGrants || []), grant]),
              ],
            }
          : {}),
        ...(deny
          ? {
              permissionDenials: [
                ...new Set([...(target.permissionDenials || []), deny]),
              ],
            }
          : {}),
        ...(lastTurn?.pendingInput?.kind === 'permission'
          ? {
              turns: [
                ...turns.slice(0, -1),
                {...lastTurn, pendingInput: undefined},
              ],
            }
          : {}),
        updatedAt: now(),
      },
      'permission-decision',
    );
  }

  function recoverInterruptedTurns(): void {
    let changed = false;
    for (const conversation of load()) {
      let recovered = false;
      const turns = conversation.turns || [];
      for (const [index, turn] of turns.entries()) {
        if (turn.outcome !== '进行中') {
          continue;
        }
        turn.outcome = '可恢复';
        settleCompactions(turn.trajectory, 'cancelled', now());
        turn.failed = true;
        turn.error =
          '上次客户端会话已中断，可以继续此任务。此前操作结果需恢复后核实。';
        if (index === turns.length - 1) {
          conversation.hasPendingWork = true;
          if (conversation.agentSessionId) {
            conversation.resumePending = true;
          }
        }
        recovered = true;
      }
      for (const branch of conversation.branches || []) {
        for (const turn of branch.turns || []) {
          if (turn.outcome !== '进行中') {
            continue;
          }
          turn.outcome = '已中断';
          turn.failed = true;
          turn.error = '上次会话已中断，可在此分支继续追问。';
          recovered = true;
        }
      }
      if (recovered) {
        markDirty(conversation);
        changed = true;
      }
    }
    if (changed) {
      persist();
    }
  }

  function pendingResumeIds(): string[] {
    return load()
      .filter(conversation => conversation.resumePending)
      .map(conversation => conversation.id);
  }

  function list(limit = Number.POSITIVE_INFINITY) {
    const cached = tryLoadIndex();
    if (cached) {
      projectStore.list(cached.projectSources);
      return cached.summaries.slice(0, limit).map(summary => ({
        ...summary,
        additionalFolders: [...summary.additionalFolders],
        modelSelection: summary.modelSelection
          ? {...summary.modelSelection}
          : undefined,
        projectId:
          summary.projectId ||
          projectStore.get(summary.workspaceRoot || '')?.id ||
          '',
      }));
    }
    const conversations = load();
    projectStore.list(conversations);
    return conversations.slice(0, limit).map(summarizeConversation);
  }

  function get(id: unknown): Conversation | null {
    return load().find(conversation => conversation.id === id) || null;
  }

  function branch(
    id: unknown,
    turnIndex: unknown,
    runtime?: {agentSessionId: string; taskContext?: unknown},
  ): Conversation | null {
    const conversations = load();
    const source = conversations.find(conversation => conversation.id === id);
    const index = Number(turnIndex);
    const sourceTurns = source?.turns || [];
    if (
      !source ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= sourceTurns.length
    ) {
      return null;
    }

    const at = now();
    const titleSuffix = ' · 分支';
    const baseTitle = String(source.title || '未命名');
    const titleLimit = source.titleCustom ? CUSTOM_TITLE_MAX : TITLE_MAX;
    const title = `${baseTitle.slice(0, Math.max(1, titleLimit - titleSuffix.length))}${titleSuffix}`;
    const created: Conversation = {
      id: `c${at}`,
      objectKey: source.objectKey,
      title,
      titleCustom: true,
      subtitle: source.subtitle,
      object: structuredClone(source.object || {}),
      createdAt: at,
      updatedAt: at,
      closed: false,
      turns: structuredClone(sourceTurns.slice(0, index + 1)),
      workMode: source.workMode || 'code',
      workspaceRoot: source.workspaceRoot,
      additionalFolders: [...(source.additionalFolders || [])],
      modelSelection: source.modelSelection
        ? {...source.modelSelection}
        : undefined,
      projectId: source.projectId ?? getProject(source.workspaceRoot || '')?.id,
      ...(runtime
        ? {
            agentSessionId: runtime.agentSessionId,
            taskContext: sanitizeTaskContext(runtime.taskContext),
          }
        : {}),
      hasPendingWork: false,
      permissionGrants: structuredClone(source.permissionGrants || []),
      permissionDenials: structuredClone(source.permissionDenials || []),
    };
    const wasDirty = dirty;
    conversations.unshift(created);
    markDirty(created);
    try {
      writeNow();
      dirty = false;
    } catch (error) {
      conversations.shift();
      serializedConversations.delete(created.id);
      dirty = wasDirty;
      reportPersistFailure(error, 'branch');
      throw error;
    }
    return created;
  }

  function timeline(limit = 60) {
    const days = new Map<
      string,
      {key: string; at: number; items: ReturnType<typeof list>}
    >();
    for (const c of list(limit)) {
      const d = new Date(c.updatedAt);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      if (!days.has(key)) {
        days.set(key, {key, at: c.updatedAt, items: []});
      }
      days.get(key)?.items.push(c);
    }
    return [...days.values()];
  }

  function memories(minTouches = 2) {
    const conversations = load();
    const byObject = new Map<
      string,
      {
        key: string;
        object: ReferencedObject;
        subtitle: string;
        touches: number;
        lastAt: number;
        questions: string[];
      }
    >();
    for (const c of conversations) {
      const m = byObject.get(c.objectKey) || {
        key: c.objectKey,
        object: c.object,
        subtitle: c.subtitle,
        touches: 0,
        lastAt: 0,
        questions: [],
      };
      m.touches += (c.turns || []).length;
      m.lastAt = Math.max(m.lastAt, c.updatedAt);
      m.questions.push(c.title);
      byObject.set(c.objectKey, m);
    }
    return [...byObject.values()]
      .filter(m => m.touches >= minTouches)
      .filter(m => m.questions.some(q => isSubstantiveQuestion(q)))
      .sort((a, b) => b.lastAt - a.lastAt);
  }

  function artifacts(limit = 80) {
    const conversations = load();
    const out: Array<
      Artifact & {at: number; conversationId: string; from: string}
    > = [];
    for (const c of conversations) {
      for (const t of c.turns || []) {
        for (const a of t.artifacts || []) {
          out.push({
            ...a,
            at: Number(t.completedAt || t.startedAt || t.at),
            conversationId: c.id,
            from: c.title,
          });
        }
      }
    }
    return out.sort((x, y) => y.at - x.at).slice(0, limit);
  }

  function stats(at = now()) {
    const cached = tryLoadIndex();
    if (cached) {
      return projectStudioHomeStats(cached.statsInputs, at);
    }
    return projectStudioHomeStats(load(), at);
  }

  function sanitizeTaskContext(
    value: unknown,
  ): Record<string, unknown> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    const data = value as Record<string, unknown>;
    const taskId = String(data.taskId || '').trim();
    const revision = Number(data.referenceRevision);
    if (!taskId || !Number.isInteger(revision) || revision < 0) {
      return undefined;
    }
    return {
      taskId,
      referenceRevision: revision,
      ...(typeof data.permissionMode === 'string'
        ? {permissionMode: data.permissionMode}
        : {}),
      ...(typeof data.effort === 'string' ? {effort: data.effort} : {}),
      sources: Array.isArray(data.sources) ? structuredClone(data.sources) : [],
      references: Array.isArray(data.references)
        ? structuredClone(data.references)
        : [],
    };
  }

  function eventSummaries(
    options: {
      fromMs?: unknown;
      toMs?: unknown;
      conversationIds?: unknown;
      limit?: unknown;
    } = {},
  ) {
    const fromMs = Math.max(0, Number(options.fromMs) || 0);
    const toMs = Math.max(fromMs, Number(options.toMs) || now());
    const requested = new Set(
      (Array.isArray(options.conversationIds) ? options.conversationIds : [])
        .map(value => String(value || '').trim())
        .filter(Boolean)
        .slice(0, 500),
    );
    const limit = Math.max(0, Math.min(500, Number(options.limit) || 200));
    const events: Array<Record<string, unknown>> = [];
    const includedConversations = new Set<string>();
    for (const conversation of load()) {
      if (requested.size && !requested.has(conversation.id)) {
        continue;
      }
      for (const turn of conversation.turns || []) {
        const startedAt = Number(turn.startedAt || turn.at || 0);
        const completedAt = Number.isFinite(Number(turn.completedAt))
          ? Number(turn.completedAt)
          : isTurnSettled(turn.outcome)
            ? Number(turn.at || 0)
            : null;
        const observedAt = completedAt || startedAt;
        if (observedAt < fromMs || observedAt > toMs) {
          continue;
        }
        includedConversations.add(conversation.id);
        events.push({
          conversationId: conversation.id,
          conversationTitle: conversation.title,
          turnId: turn.id,
          startedAt,
          completedAt,
          question: String(turn.question || '').slice(0, 4000),
          answer: String(turn.answer || '').slice(0, 12000),
          outcome: String(turn.outcome || '').slice(0, 100),
          source: structuredClone(conversation.object || {}),
          events: structuredClone((turn.events || []).slice(0, 48)),
          receipts: structuredClone((turn.receipts || []).slice(0, 48)),
          artifacts: structuredClone((turn.artifacts || []).slice(0, 24)),
          evidence: turn.evidence ? structuredClone(turn.evidence) : null,
        });
      }
    }
    events.sort(
      (left, right) =>
        Number(right.completedAt || right.startedAt) -
        Number(left.completedAt || left.startedAt),
    );
    const selected = events.slice(0, limit);
    return {
      fromMs,
      toMs,
      conversationIds: [...requested],
      materialAvailable: selected.length > 0,
      events: selected,
      coverage: {
        includedConversations: includedConversations.size,
        includedTurns: selected.length,
        complete: events.length <= limit,
        message: selected.length
          ? `已纳入 ${selected.length} 条真实任务记录。`
          : '所选时间和任务范围没有纳入本次材料；不要补造全天活动。',
      },
    };
  }

  function clear(): void {
    items = [];
    persist();
  }

  function commitMetadata(
    target: Conversation,
    patch: Partial<Conversation>,
    context: string,
  ): {ok: boolean; conversation?: Conversation; error?: string} {
    const previous = {...target};
    const wasDirty = dirty;
    Object.assign(target, patch);
    markDirty(target);
    try {
      // Explicit user settings need a durable result, even while token updates
      // are being coalesced by the deferred transcript writer.
      writeNow();
      dirty = false;
      return {ok: true, conversation: target};
    } catch (error) {
      for (const key of Object.keys(patch) as Array<keyof Conversation>) {
        if (Object.hasOwn(previous, key)) {
          Object.assign(target, {[key]: previous[key]});
        } else {
          delete target[key];
        }
      }
      markDirty(target);
      dirty = wasDirty;
      reportPersistFailure(error, context);
      return {ok: false, error: 'store_failed'};
    }
  }

  function setAutoTitle(
    id: unknown,
    title: unknown,
  ): {ok: boolean; conversation?: Conversation; error?: string} {
    const clean = String(title || '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 36);
    if (!clean) {
      return {ok: false};
    }
    const target = load().find(conversation => conversation.id === id);
    if (!target || target.titleCustom) {
      return {ok: false};
    }
    return commitMetadata(target, {title: clean}, 'auto-title');
  }

  function rename(
    id: unknown,
    title: unknown,
  ): {ok: boolean; conversation?: Conversation; error?: string} {
    const clean = String(title || '')
      .trim()
      .slice(0, CUSTOM_TITLE_MAX);
    if (!clean) {
      return {ok: false};
    }
    const conversations = load();
    const target = conversations.find(conversation => conversation.id === id);
    if (!target) {
      return {ok: false};
    }
    return commitMetadata(target, {title: clean, titleCustom: true}, 'rename');
  }

  function remove(id: unknown): {ok: boolean; error?: string} {
    const conversations = load();
    const next = conversations.filter(conversation => conversation.id !== id);
    if (next.length === conversations.length) {
      return {ok: false};
    }
    const wasDirty = dirty;
    items = next;
    try {
      writeNow();
      dirty = false;
    } catch (error) {
      items = conversations;
      dirty = wasDirty;
      reportPersistFailure(error, 'remove');
      return {ok: false, error: 'store_failed'};
    }
    return {ok: true};
  }

  function setProject(
    id: unknown,
    projectKey: unknown,
  ): {ok: boolean; conversation?: Conversation; error?: string} {
    const target = load().find(conversation => conversation.id === id);
    if (!target) {
      return {ok: false};
    }
    const key = String(projectKey || '').trim();
    const project = key ? getProject(key) : undefined;
    if (key && !project) {
      return {ok: false};
    }
    return commitMetadata(
      target,
      {
        projectId: project?.id || '',
        ...(project?.id !== target.projectId ? {studyHome: false} : {}),
        ...(project?.root
          ? {
              workspaceRoot: project.root,
              additionalFolders: normalizeAdditionalFolders(
                project.root,
                target.additionalFolders,
              ),
            }
          : {}),
        updatedAt: now(),
      },
      'set-project',
    );
  }

  function setWorkspace(
    id: string,
    root: string,
  ): {ok: boolean; conversation?: Conversation; error?: string} {
    const target = load().find(conversation => conversation.id === id);
    if (!target) {
      return {ok: false};
    }
    return commitMetadata(
      target,
      {
        workspaceRoot: root || undefined,
        additionalFolders: root
          ? normalizeAdditionalFolders(root, target.additionalFolders)
          : [],
      },
      'set-workspace',
    );
  }

  function setModel(
    id: string,
    selection: ConversationModelSelection,
  ): {ok: boolean; conversation?: Conversation; error?: string} {
    const target = load().find(conversation => conversation.id === id);
    if (!target) {
      return {ok: false};
    }
    return commitMetadata(
      target,
      {modelSelection: normalizeModelSelection(selection)},
      'set-model',
    );
  }

  function setPermissionMode(
    id: string,
    sessionId: string,
    mode: PermissionMode,
  ): {ok: boolean; persisted?: boolean; conversation?: Conversation} {
    const target = get(id);
    if (!target) {
      return {ok: false};
    }
    target.agentSessionId = sessionId;
    target.taskContext = {
      referenceRevision: 0,
      sources: [],
      references: [],
      ...target.taskContext,
      taskId: sessionId,
      permissionMode: mode,
    };
    markDirty(target);
    // The Session journal owns the mode. Keep this read projection current even
    // if its index file cannot be saved; never undo an applied Session mode.
    try {
      writeNow();
      dirty = false;
      return {ok: true, persisted: true, conversation: target};
    } catch (error) {
      dirty = true;
      reportPersistFailure(error, 'permission-mode-projection');
      return {ok: true, persisted: false, conversation: target};
    }
  }

  function deriveInsightSummary(answer: string): string {
    const cleaned = String(answer || '')
      .replace(/:::card[^\n]*\n?/g, '')
      .replace(/:::\s*$/gm, '')
      .replace(/\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g, '$1')
      .replace(/==([^=\n]+)==/g, '$1')
      .replace(/\$\$[\s\S]*?\$\$/g, '[公式]')
      .replace(/^[#>*\-\d.)\s]+/gm, '')
      .trim();
    const firstLine = cleaned.split(/\r?\n/).find(line => line.trim()) || '';
    return firstLine.trim().slice(0, 96);
  }

  function appendBranchTurn(input: {
    conversationId: string;
    branchId?: string;
    parentBranchId?: string | null;
    parentTurnIndex?: number;
    anchor?: unknown;
    kind?: LearnBranch['kind'];
    surface?: LearnBranch['surface'];
    title?: string;
    agentSessionId: string;
    forkMessageCount?: number;
    question: string;
    answer?: string;
    outcome?: string;
    capturedAt?: number;
    request?: Record<string, unknown>;
    modelId?: string;
  }): {
    conversation: Conversation;
    branch: LearnBranch;
    turnIndex: number;
  } | null {
    const target = get(input.conversationId);
    if (!target) {
      return null;
    }
    const at = Number.isFinite(Number(input.capturedAt))
      ? Number(input.capturedAt)
      : now();
    if (!Array.isArray(target.branches)) {
      target.branches = [];
    }
    let branch = input.branchId
      ? target.branches.find(item => item.id === input.branchId)
      : undefined;
    if (!branch) {
      const anchor = sanitizeLearnAnchor(input.anchor);
      const id =
        String(input.branchId || '').trim() ||
        `br-${at}-${Math.random().toString(36).slice(2, 8)}`;
      branch = {
        id,
        parentBranchId: input.parentBranchId ? String(input.parentBranchId) : null,
        parentTurnIndex: Math.max(0, Math.floor(Number(input.parentTurnIndex) || 0)),
        anchor,
        ...(input.kind ? {kind: input.kind} : {}),
        ...(input.surface ? {surface: input.surface} : {}),
        title: String(input.title || anchor.label).trim().slice(0, 120) || anchor.label,
        agentSessionId: String(input.agentSessionId || '').trim(),
        ...(Number.isInteger(input.forkMessageCount) &&
        Number(input.forkMessageCount) > 0
          ? {forkMessageCount: Number(input.forkMessageCount)}
          : {}),
        turns: [],
        collapsed: false,
        docked: false,
        createdAt: at,
        updatedAt: at,
      };
      target.branches.push(branch);
    } else if (input.agentSessionId) {
      branch.agentSessionId = String(input.agentSessionId);
    }
    const entry: TurnEntry = {
      id: `t-${at}-${Math.random().toString(36).slice(2, 6)}`,
      at,
      startedAt: at,
      question: String(input.question || ''),
      answer: String(input.answer || ''),
      outcome: String(input.outcome || '进行中'),
      failed: false,
      error: '',
      trace: [],
      facts: [],
      artifacts: [],
      events: [],
      activities: [],
      trajectory: [],
      receipts: [],
      thinking: '',
      modelUsage: {},
      ...(input.request ? {request: input.request} : {}),
      ...(input.modelId ? {modelId: String(input.modelId)} : {}),
    };
    branch.turns.push(entry);
    branch.updatedAt = at;
    target.updatedAt = at;
    markDirty(target);
    persist();
    return {
      conversation: target,
      branch,
      turnIndex: branch.turns.length - 1,
    };
  }

  function updateBranchTurn(input: {
    conversationId: string;
    branchId: string;
    turnIndex: number;
    answer?: unknown;
    thinking?: unknown;
    outcome?: unknown;
    interrupted?: unknown;
    failed?: unknown;
    error?: unknown;
    runtimeTurn?: unknown;
    timingMs?: unknown;
    usedBackend?: unknown;
    modelUsage?: unknown;
    trajectory?: unknown;
    activities?: unknown;
    events?: unknown;
    receipts?: unknown;
    forkMessageCount?: unknown;
  }): Conversation | null {
    const target = get(input.conversationId);
    const branch = target?.branches?.find(item => item.id === input.branchId);
    const turn = branch?.turns?.[input.turnIndex];
    if (!target || !branch || !turn) {
      return null;
    }
    const updatedAt = now();
    if (input.answer !== undefined) {
      turn.answer = String(input.answer || '').slice(0, 200000);
      if (input.turnIndex === 0 && !branch.insightSummary && turn.answer.trim()) {
        branch.insightSummary = deriveInsightSummary(turn.answer);
      }
    }
    if (input.thinking !== undefined) {
      turn.thinking = String(input.thinking || '');
    }
    if (input.outcome !== undefined) {
      turn.outcome = String(input.outcome || '').slice(0, 40);
      if (isTurnSettled(turn.outcome)) {
        turn.completedAt = updatedAt;
      }
    }
    if (typeof input.interrupted === 'boolean') {
      turn.interrupted = input.interrupted;
    }
    if (typeof input.failed === 'boolean') {
      turn.failed = input.failed;
    }
    if (input.error !== undefined) {
      turn.error = String(input.error || '');
    }
    if (
      Number.isInteger(Number(input.runtimeTurn)) &&
      Number(input.runtimeTurn) > 0
    ) {
      turn.runtimeTurn = Number(input.runtimeTurn);
    }
    if (
      Number.isInteger(Number(input.forkMessageCount)) &&
      Number(input.forkMessageCount) > 0
    ) {
      branch.forkMessageCount = Number(input.forkMessageCount);
    }
    if (Number.isFinite(Number(input.timingMs))) {
      turn.timingMs = Number(input.timingMs);
    }
    if (input.usedBackend !== undefined) {
      turn.usedBackend = String(input.usedBackend || '');
    }
    if (
      input.modelUsage &&
      typeof input.modelUsage === 'object' &&
      !Array.isArray(input.modelUsage)
    ) {
      turn.modelUsage = Object.fromEntries(
        Object.entries(input.modelUsage as Record<string, unknown>)
          .filter(([, value]) => Number.isFinite(Number(value)))
          .map(([key, value]) => [key, Number(value)]),
      );
    }
    if (Array.isArray(input.trajectory)) {
      turn.trajectory = input.trajectory.slice();
    }
    if (Array.isArray(input.activities)) {
      turn.activities = input.activities.slice(0, 96);
    }
    if (Array.isArray(input.events)) {
      turn.events = input.events.slice(0, 48);
    }
    if (Array.isArray(input.receipts)) {
      turn.receipts = input.receipts.slice(0, 48);
    }
    branch.updatedAt = updatedAt;
    target.updatedAt = updatedAt;
    markDirty(target);
    persist();
    return target;
  }

  function updateBranchMeta(
    id: string,
    branchId: string,
    patch: {
      collapsed?: boolean;
      docked?: boolean;
      mountedToParent?: boolean;
      mountNote?: string;
      title?: string;
      insightSummary?: string;
      priority?: string;
    },
  ): {ok: boolean; conversation?: Conversation; branch?: LearnBranch} {
    const target = get(id);
    const branch = target?.branches?.find(item => item.id === branchId);
    if (!target || !branch) {
      return {ok: false};
    }
    if (typeof patch.collapsed === 'boolean') {
      branch.collapsed = patch.collapsed;
    }
    if (typeof patch.docked === 'boolean') {
      branch.docked = patch.docked;
    }
    if (typeof patch.mountedToParent === 'boolean') {
      branch.mountedToParent = patch.mountedToParent;
      if (patch.mountedToParent) {
        branch.mountedAt = now();
      } else {
        delete branch.mountedAt;
      }
    }
    if (typeof patch.mountNote === 'string') {
      const cleanNote = patch.mountNote.trim().slice(0, 280);
      if (cleanNote) {
        branch.mountNote = cleanNote;
      } else {
        delete branch.mountNote;
      }
    }
    if (typeof patch.title === 'string' && patch.title.trim()) {
      branch.title = patch.title.trim().slice(0, 120);
    }
    if (typeof patch.insightSummary === 'string') {
      branch.insightSummary = patch.insightSummary.trim().slice(0, 160);
    }
    if (typeof patch.priority === 'string') {
      const cleanPriority = patch.priority.trim().slice(0, 24);
      if (cleanPriority) {
        branch.anchor.priority = cleanPriority;
      } else {
        delete branch.anchor.priority;
      }
    }
    branch.updatedAt = now();
    target.updatedAt = branch.updatedAt;
    markDirty(target);
    persist();
    return {ok: true, conversation: target, branch};
  }

  function toggleUserHighlight(
    id: string,
    input: {
      highlightId?: string;
      branchId?: string | null;
      turnIndex: number;
      quote: string;
    },
  ): {ok: boolean; added?: boolean; conversation?: Conversation} {
    const target = get(id);
    const quote = String(input.quote || '').trim().slice(0, 600);
    if (!target || (!quote && !input.highlightId)) {
      return {ok: false};
    }
    if (!Array.isArray(target.userHighlights)) {
      target.userHighlights = [];
    }
    const branchId = input.branchId ? String(input.branchId) : null;
    const turnIndex = Math.max(0, Math.floor(Number(input.turnIndex) || 0));
    const existingIdx = target.userHighlights.findIndex(item =>
      input.highlightId
        ? item.id === input.highlightId
        : item.branchId === branchId &&
          item.turnIndex === turnIndex &&
          item.quote === quote,
    );
    let added = false;
    if (existingIdx >= 0) {
      target.userHighlights.splice(existingIdx, 1);
    } else if (quote) {
      target.userHighlights.push({
        id: `hl-${now()}-${Math.random().toString(36).slice(2, 7)}`,
        branchId,
        turnIndex,
        quote,
        createdAt: now(),
      });
      added = true;
    }
    target.updatedAt = now();
    markDirty(target);
    persist();
    return {ok: true, added, conversation: target};
  }

  function setLearnMastery(
    id: string,
    input: {
      nodeId: string;
      title?: string;
      status: LearnMasteryStatus;
      note?: string;
    },
  ): {ok: boolean; entry?: LearnMasteryEntry; conversation?: Conversation} {
    const target = get(id);
    const nodeId = String(input.nodeId || '').trim().slice(0, 120);
    if (!target || !nodeId) {
      return {ok: false};
    }
    const statusRaw = String(input.status || '').trim();
    const validStatuses: ReadonlySet<LearnMasteryStatus> = new Set([
      'unseen',
      'explored',
      'questioned',
      'verified',
      'gap',
    ]);
    if (!validStatuses.has(statusRaw as LearnMasteryStatus)) {
      return {ok: false};
    }
    if (!target.learnMastery || typeof target.learnMastery !== 'object') {
      target.learnMastery = {};
    }
    const prev = target.learnMastery[nodeId];
    const at = now();
    const entry: LearnMasteryEntry = {
      nodeId,
      ...(input.title
        ? {title: String(input.title).trim().slice(0, 140)}
        : prev?.title
          ? {title: prev.title}
          : {}),
      status: statusRaw as LearnMasteryStatus,
      updatedAt: at,
      ...(typeof input.note === 'string' && input.note.trim()
        ? {note: input.note.trim().slice(0, 600)}
        : {}),
      attempts: Number(prev?.attempts || 0) + 1,
    };
    target.learnMastery[nodeId] = entry;
    target.updatedAt = at;
    markDirty(target);
    persist();
    return {ok: true, entry, conversation: target};
  }

  function saveLearnDigest(
    id: string,
    input: {markdown: string; filePath?: string},
  ): {
    ok: boolean;
    digest?: {markdown: string; updatedAt: number; filePath?: string};
    conversation?: Conversation;
  } {
    const target = get(id);
    const markdown = String(input.markdown || '').trim().slice(0, 120_000);
    if (!target || !markdown) {
      return {ok: false};
    }
    const at = now();
    const digest = {
      markdown,
      updatedAt: at,
      ...(input.filePath ? {filePath: String(input.filePath).trim()} : {}),
    };
    target.learnDigest = digest;
    target.updatedAt = at;
    markDirty(target);
    persist();
    return {ok: true, digest, conversation: target};
  }

  function ancestorTurnsForBranch(
    conversation: Conversation,
    branch: LearnBranch,
  ): TurnEntry[] {
    const chain: LearnBranch[] = [];
    const byId = new Map(
      (conversation.branches || []).map(item => [item.id, item] as const),
    );
    let cursor: LearnBranch | undefined = branch;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      chain.unshift(cursor);
      cursor = cursor.parentBranchId
        ? byId.get(cursor.parentBranchId)
        : undefined;
    }
    const rootBoundary = chain[0]?.parentTurnIndex ?? 0;
    const out: TurnEntry[] = structuredClone(
      (conversation.turns || []).slice(0, rootBoundary + 1),
    );
    for (let i = 0; i < chain.length - 1; i++) {
      const ancestor = chain[i]!;
      const nextChild = chain[i + 1]!;
      out.push(
        ...structuredClone(
          ancestor.turns.slice(0, nextChild.parentTurnIndex + 1),
        ),
      );
    }
    return out;
  }

  function promoteBranch(
    id: string,
    branchId: string,
    runtime?: {agentSessionId?: string; taskContext?: unknown},
  ): Conversation | null {
    const conversations = load();
    const source = conversations.find(item => item.id === id);
    const branch = source?.branches?.find(item => item.id === branchId);
    if (!source || !branch) {
      return null;
    }
    const at = now();
    const ancestorTurns = ancestorTurnsForBranch(source, branch);
    const mergedTurns = [
      ...ancestorTurns,
      ...structuredClone(branch.turns || []),
    ];
    // Re-parent any child sub-branches that lived under this branch so its subtree stays intact!
    const descendants = new Set<string>();
    const collect = (parentId: string) => {
      for (const candidate of source.branches || []) {
        if (candidate.parentBranchId === parentId && !descendants.has(candidate.id)) {
          descendants.add(candidate.id);
          collect(candidate.id);
        }
      }
    };
    collect(branch.id);
    const turnOffset = ancestorTurns.length;
    const carriedBranches = (source.branches || [])
      .filter(candidate => descendants.has(candidate.id))
      .map(candidate => {
        const cloned = structuredClone(candidate);
        if (cloned.parentBranchId === branch.id) {
          cloned.parentBranchId = null;
          cloned.parentTurnIndex += turnOffset;
        }
        return cloned;
      });
    const created: Conversation = {
      id: `c${at}`,
      objectKey: source.objectKey,
      title: `${branch.title}`.slice(0, CUSTOM_TITLE_MAX),
      titleCustom: true,
      subtitle: source.subtitle,
      object: structuredClone(source.object || {}),
      createdAt: at,
      updatedAt: at,
      closed: false,
      turns: mergedTurns,
      ...(carriedBranches.length ? {branches: carriedBranches} : {}),
      workMode: source.workMode || 'learn',
      workspaceRoot: source.workspaceRoot,
      additionalFolders: [...(source.additionalFolders || [])],
      modelSelection: source.modelSelection
        ? {...source.modelSelection}
        : undefined,
      projectId: source.projectId ?? getProject(source.workspaceRoot || '')?.id,
      agentSessionId: runtime?.agentSessionId || branch.agentSessionId,
      ...(runtime?.taskContext
        ? {taskContext: sanitizeTaskContext(runtime.taskContext)}
        : source.taskContext
          ? {taskContext: sanitizeTaskContext(source.taskContext)}
          : {}),
      hasPendingWork: false,
      permissionGrants: structuredClone(source.permissionGrants || []),
      permissionDenials: structuredClone(source.permissionDenials || []),
    };
    conversations.unshift(created);
    markDirty(created);
    writeNow();
    dirty = false;
    return created;
  }

  return {
    appendTurn,
    updateTurn,
    appendBranchTurn,
    updateBranchTurn,
    updateBranchMeta,
    toggleUserHighlight,
    setLearnMastery,
    saveLearnDigest,
    promoteBranch,
    ancestorTurnsForBranch,
    recordPermissionDecision,
    recoverInterruptedTurns,
    pendingResumeIds,
    list,
    get,
    branch,
    rename,
    setAutoTitle,
    remove,
    setProject,
    setWorkspace,
    setModel,
    setPermissionMode,
    timeline,
    memories,
    artifacts,
    eventSummaries,
    stats,
    clear,
    registerProject: projectStore.register,
    openStudyHome,
    createProject: projectStore.create,
    handoffReceipts: (projectId: string) => handoffReceipts(load(), projectId),
    getProject,
    listProjects,
    updateProject: projectStore.update,
    addProjectDocuments: projectStore.addDocuments,
    addProjectText: projectStore.addTextDocument,
    removeProjectDocument: projectStore.removeDocument,
    objectKey,
    flush,
  };
}

export {
  MAX_CONVERSATIONS,
  createConversationStore,
  isSubstantiveQuestion,
  objectKey,
  sanitizeLearnAnchor,
  subtitleFrom,
  titleFrom,
};
