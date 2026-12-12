declare global {
  interface MagicPointerTaskInput {
    inputId: string;
    taskId: string;
    target: 'next-step' | 'next-turn';
    instruction: string;
    referenceUpdates: Array<{
      operation: 'add' | 'correct' | 'remove';
      binding: Record<string, unknown>;
    }>;
    sourceIds: string[];
    timeline: Array<{
      eventId: string;
      kind: 'utterance' | 'point';
      startMs: number;
      endMs: number;
      text?: string;
      referenceId?: string;
    }>;
    capturedAtMs: number;
  }

  interface MagicPointerTaskSource {
    sourceId: string;
    taskId: string;
    kind: 'file' | 'document' | 'chat' | 'web' | 'figma' | 'capture';
    title: string;
    identity: Record<string, unknown>;
    revision: Record<string, unknown>;
    capabilities: string[];
    origin: 'user-attached' | 'user-pointed' | 'task-discovered' | 'project';
    parentSourceId: string | null;
  }

  interface MagicPointerTaskReference {
    referenceId: string;
    label: string;
    sourceId: string;
    locator: Record<string, unknown>;
    role: 'target' | 'source' | 'reference' | 'exclude' | 'unresolved';
    capturedAtMs: number;
    ordinal: number;
    active: boolean;
    frameLeaseId?: string | null;
  }

  interface MagicPointerTaskContext {
    permissionMode?: string;
    effort?: string;
    taskId: string;
    sources: MagicPointerTaskSource[];
    references: MagicPointerTaskReference[];
    referenceRevision: number;
  }

  interface MagicPointerObject {
    app?: string;
    label?: string;
    windowTitle?: string;
    [key: string]: unknown;
  }

  interface MagicPointerModelUsage {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
    contextTokens?: number;
    contextWindow?: number;
    contextEstimated?: number;
    lastOutputTokens?: number;
    systemTokensEstimate?: number;
    memoryTokensEstimate?: number;
    skillTokensEstimate?: number;
    toolSchemaTokensEstimate?: number;
    mcpToolTokensEstimate?: number;
    messageTokensEstimate?: number;
    toolResultTokensEstimate?: number;
    autocompactBufferTokens?: number;
    estimatedCostUsd?: number;
    pricedRequests?: number;
    turnsReported?: number;
    memoryFiles?: Array<{name: string; path: string; tokens: number}>;
    mcpTools?: Array<{name: string; serverName: string; tokens: number}>;
    skills?: Array<{name: string; tokens: number}>;
    [key: string]: unknown;
  }

  interface MagicPointerTurn {
    request?: Record<string, unknown>;
    at?: number;
    question?: string;
    answer?: string;
    thinking?: string;
    liveProgress?: MagicPointerLiveProgress;
    outcome?: string;
    interrupted?: boolean;
    failed?: boolean;
    trace?: Array<string | {label: string; note?: string}>;
    facts?: Array<{label?: string; value?: string; tone?: string}>;
    artifacts?: MagicPointerArtifact[];
    events?: Array<Record<string, unknown>>;
    activities?: Array<Record<string, unknown>>;
    trajectory?: Array<Record<string, unknown>>;
    receipts?: Array<Record<string, unknown>>;
    modelUsage?: MagicPointerModelUsage;
    modelId?: string;
    timingMs?: number;
    usedBackend?: string;
    pendingInput?: {
      artifactId?: string;
      artifactRevision?: number;
      plan?: string;
      actionPreview?: string;
      action?: {tool?: string; arguments?: Record<string, unknown>};
      requestId?: string;
      question?: string;
      options?: string[];
      modeRaise?: 'auto';
      questions?: Array<{
        header?: string;
        question: string;
        options: Array<{label: string; description?: string}>;
        multiSelect?: boolean;
      }>;
      kind?: string;
      tool?: string;
      prefix?: string;
    };
    [key: string]: unknown;
  }

  interface MagicPointerInputResponse {
    conversationId: string;
    requestId: string;
    response: {
      decision?: 'once' | 'grant' | 'deny';
      actionArguments?: {
        from_ms: number;
        to_ms: number;
        conversation_ids: string[];
        limit?: number;
      };
      answers?: Record<string, string | string[]>;
    };
    requestToken?: string;
    permissionPreset?: string;
    effort?: string;
  }

  interface ProjectsMaAvailableModel {
    model: string;
    label: string;
    provider?: string;
    profileId?: string;
    active?: boolean;
  }

  interface ProjectsMaModelContext {
    defaultModel: string;
    coordinatorModel?: string;
    coordinatorEffort?: string;
    workerModel?: string;
    workerEffort?: string;
    availableModels: ProjectsMaAvailableModel[];
  }

  interface ProjectsMaActiveRun {
    running: boolean;
    startedAt?: number;
    answer?: string;
    thinking?: string;
    trajectory?: Array<Record<string, unknown>>;
    stopped?: boolean;
    error?: string;
    retryNotice?: string;
    queuedCount?: number;
  }

  interface ProjectsMaThreadMessage {
    id: string;
    threadId?: string;
    author: 'user' | 'coordinator' | 'worker' | 'system';
    text: string;
    timestamp: number;
    sessionId?: string;
    viewerMentioned?: boolean;
    routeFromOverview?: boolean;
  }

  interface ProjectsMaEvent {
    projectId?: string;
    threadId?: string;
    type?: string;
    running?: boolean;
    startedAt?: number;
    answer?: string;
    thinking?: string;
    trajectory?: Array<Record<string, unknown>>;
    retryNotice?: string;
    queuedCount?: number;
    ok?: boolean;
    error?: string;
    stopped?: boolean;
    [key: string]: any;
  }

  interface ProjectsMaOverviewState {
    project: Record<string, any>;
    threads: Array<Record<string, any> & {messages?: ProjectsMaThreadMessage[]}>;
    timeline: Array<Record<string, any>>;
    decisions: Array<Record<string, any>>;
    artifacts: Array<Record<string, any>>;
    recap?: Record<string, any> | null;
    statusPageHtml?: string;
    sections?: Record<string, any>;
    files?: Array<Record<string, any>>;
    memory?: Record<string, any>;
    workers?: Array<Record<string, any>>;
    activeRun?: ProjectsMaActiveRun | null;
    activeRuns?: Record<string, ProjectsMaActiveRun>;
    userName?: string;
    modelContext?: ProjectsMaModelContext;
    [key: string]: any;
  }

  interface MagicPointerLiveProgress {
    answer?: string;
    thinking?: string;
    records?: Array<Record<string, unknown>>;
    requestId?: string;
    agentSessionId?: string;
    trajectory?: Array<Record<string, unknown>>;
  }

  interface MagicPointerConversationChange {
    id?: string;
    turnIndex?: number;
    liveProgress?: MagicPointerLiveProgress;
  }

  interface MagicPointerLiveTurn {
    update(snapshot: MagicPointerLiveProgress): void;
    finish(turn: Record<string, unknown>): void;
  }

  interface MagicPointerArtifact {
    artifactId?: string;
    revision?: number;
    content?: string;
    kind?: string;
    state?: string;
    acceptedRevision?: number | null;
    patchPayload?: Record<string, unknown> | null;
    name?: string;
    src?: string;
    summary?: string;
    w?: number;
    h?: number;
    [key: string]: unknown;
  }

  interface MagicPointerLearnAnchor {
    kind: 'term' | 'card' | 'math' | 'selection';
    label: string;
    snippet: string;
    gloss?: string;
    priority?: string;
    blockIndex?: number;
  }

  interface MagicPointerLearnLemmaRef {
    branchId: string;
    title: string;
    summary: string;
  }

  type MagicPointerLearnMasteryStatus =
    | 'unseen'
    | 'explored'
    | 'questioned'
    | 'verified'
    | 'gap';

  interface MagicPointerLearnMasteryEntry {
    nodeId: string;
    title?: string;
    status: MagicPointerLearnMasteryStatus;
    updatedAt: number;
    note?: string;
    attempts?: number;
  }

  interface MagicPointerLearnBranch {
    id: string;
    parentBranchId: string | null;
    parentTurnIndex: number;
    anchor: MagicPointerLearnAnchor;
    kind?: 'ask' | 'quiz' | 'feynman' | 'inquiry' | 'socratic';
    surface?: 'side' | 'inline';
    title: string;
    agentSessionId: string;
    forkMessageCount?: number;
    turns: MagicPointerTurn[];
    collapsed?: boolean;
    insightSummary?: string;
    docked?: boolean;
    mountedToParent?: boolean;
    mountNote?: string;
    mountedAt?: number;
    createdAt: number;
    updatedAt: number;
  }

  interface MagicPointerLearnUserHighlight {
    id: string;
    branchId: string | null;
    turnIndex: number;
    quote: string;
    createdAt: number;
  }

  interface MagicPointerLearnProgress {
    requestId?: string;
    conversationId?: string;
    branchId?: string;
    turnIndex?: number;
    answer?: string;
    thinking?: string;
    record?: Record<string, unknown>;
  }

  interface MagicPointerConversationInfo {
    workMode?: 'learn' | 'design' | 'code' | 'work' | 'project_coordinator';
    id: string;
    projectId?: string;
    title?: string;
    subtitle?: string;
    objectKey?: string;
    updatedAt?: number;
    agentSessionId?: string;
    taskContext?: MagicPointerTaskContext;
    hasPendingWork?: boolean;
    lastOutcome?: string;
    lastFailed?: boolean;
    lastPendingInputKind?: string;
    workspaceRoot?: string;
    additionalFolders?: string[];
    modelSelection?: MagicPointerModelSelection;
    object?: MagicPointerObject | null;
    [key: string]: unknown;
  }

  interface MagicPointerConversation extends MagicPointerConversationInfo {
    turns?: MagicPointerTurn[];
    branches?: MagicPointerLearnBranch[];
    userHighlights?: MagicPointerLearnUserHighlight[];
    learnMastery?: Record<string, MagicPointerLearnMasteryEntry>;
    learnDigest?: {markdown: string; updatedAt: number; filePath?: string};
  }

  interface MagicPointerConversationSummary
    extends MagicPointerConversationInfo {
    turns?: number;
  }

  interface MagicPointerConversationProgress {
    requestId?: string;
    conversationId?: string;
    title?: string;
    turnIndex?: number;
    record?: Record<string, unknown>;
  }

  interface MagicPointerConversationSend {
    branch?: string;
    worktree?: boolean;
    workMode?: 'learn' | 'design' | 'code' | 'work' | 'project_coordinator';
    designCanvasSlug?: string;
    designViewContextXml?: string;
    designAnnotationsXml?: string;
    conversationId?: string | null;
    projectId?: string;
    modelSelection?: MagicPointerModelSelection;
    question: string;
    attachments?: string[];
    taskInput?: MagicPointerTaskInput;
    permissionPreset?: string;
    requestId?: string;
    workspaceRoot?: string;
    additionalFolders?: string[];
    executionWorkspaceRoot?: string;
    effort?: string;
    permissionGrant?: string;
    permissionDeny?: string;
    permissionGrantOnce?: string;
    coachMode?: boolean;
    computerUseMode?: 'autopilot' | 'coach' | null;
    guidedTourSteps?: Array<{
      label?: string;
      caption?: string;
      x?: number;
      y?: number;
      screen?: number;
    }>;
    selectionSessionToken?: string;
  }

  type MagicPointerProjectMaterialRef = import('../project_context').ProjectMaterialRef;

  type MagicPointerProjectPreview =
    | {kind: 'image' | 'pdf'; url: string; name: string; truncated: false}
    | {kind: 'text'; text: string; truncated: boolean}
    | {
        kind: 'document';
        blocks: Array<
          {kind: 'paragraph'; text: string} | {kind: 'table'; rows: string[][]}
        >;
        truncated: boolean;
      }
    | {
        kind: 'spreadsheet';
        sheets: Array<{name: string; rows: string[][]; truncated: boolean}>;
        truncated: boolean;
      };

  interface MagicPointerProjectFileResponse {
    ok?: boolean;
    error?: string;
    kind?: MagicPointerProjectPreview['kind'];
    url?: string;
    name?: string;
    text?: string;
    blocks?: Array<
      {kind: 'paragraph'; text: string} | {kind: 'table'; rows: string[][]}
    >;
    sheets?: Array<{name: string; rows: string[][]; truncated: boolean}>;
    truncated?: boolean;
  }

  type MagicPointerTerminalEvent =
    | {type: 'output'; stream: 'stdout' | 'stderr'; text: string}
    | {type: 'exit'; code: number | null};

  var ProjectPreviewView: {
    renderProjectPreview(
      host: HTMLElement,
      preview: MagicPointerProjectPreview,
    ): void;
    renderWorkspaceResourceTabs?(
      host: HTMLElement,
      state: {
        activeId: string;
        tabs: Array<{
          id: string;
          kind: string;
          title: string;
          resourceKey: string;
          active: boolean;
          closable: boolean;
        }>;
      },
      onSelect: (tabId: string) => void,
      onClose: (tabId: string) => void,
    ): void;
  };

  interface MagicPointerProject {
    environments?: Array<import('../project_context').ProjectRunEnvironment>;
    defaultEnvironmentId?: string;
    id?: string;
    root: string;
    name: string;
    addedAt?: number;
    lastOpenedAt?: number;
    updatedAt?: number;
    description?: string;
    instructions?: string;
    sharedFiles?: string[];
    documents?: Array<import('../project_context').ProjectDocument>;
    starred?: boolean;
    archived?: boolean;
  }

  type MagicPointerProjectTextInput =
    import('../project_context').ProjectTextInput;

  type MagicPointerProjectPatch = Pick<
    Partial<MagicPointerProject>,
    | 'environments'
    | 'defaultEnvironmentId'
    | 'name'
    | 'description'
    | 'instructions'
    | 'sharedFiles'
    | 'starred'
    | 'archived'
  >;

  interface MagicPointerProjectUpdate {
    ok: boolean;
    project?: MagicPointerProject;
    error?: string;
  }

  interface MagicPointerHomeStatsSlice {
    sessions: number;
    messages: number;
    totalTokens: number;
    activeDays: number;
    currentStreak: number;
    longestStreak: number;
    peakHour: number | null;
    favoriteModel: string | null;
    heatmap: Array<{date: string; messages: number; future: boolean}>;
    daily: Array<{
      date: string;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      messages: number;
    }>;
    models: Array<{
      modelId: string;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      turns: number;
      share: number;
    }>;
  }

  interface MagicPointerHomeStats extends MagicPointerHomeStatsSlice {
    ranges: {
      all: MagicPointerHomeStatsSlice;
      '30d': MagicPointerHomeStatsSlice;
      '7d': MagicPointerHomeStatsSlice;
    };
  }

  interface MagicPointerCard {
    id: string;
    kind: string;
    state: string;
    progress: number | null;
    title: string;
    subtitle: string;
    steps: unknown[];
    stage: string;
    actions: unknown[];
    source: MagicPointerObject | null;
    startedAt: number | null;
    runningLabel?: string;
    error?: string;
    answer?: string;
    [key: string]: unknown;
  }

  interface MagicPointerCardModel {
    normalizeCard(
      raw: Record<string, unknown>,
      options?: {id?: string; seed?: unknown},
    ): MagicPointerCard;
    applyPatch(
      card: MagicPointerCard,
      patch: Record<string, unknown>,
    ): MagicPointerCard;
    runningLabel(card: MagicPointerCard): string;
    isSettled(card: MagicPointerCard): boolean;
    phaseStep(record: {
      phase?: unknown;
      fields?: unknown;
      ms?: number;
    }): unknown;
  }
  const CardModel: MagicPointerCardModel;

  const renderCard: (card: unknown, options?: {density?: string}) => Element;
  const renderFoldedProcess: (steps?: unknown[]) => Element | null;
  const cardElapsedText: (card: MagicPointerCard, now: number) => string;

  interface MagicPointerChatViewApi {
    deletedFileNode(text: string): Element;
    fileDiffNode(presentation: {
      kind: 'file_diff';
      beforeText: string;
      afterText: string;
    }): Element;
    fileUndoQuestion(turn: MagicPointerTurn): string | undefined;
    toolRowModel(
      name: string,
      argsRaw: string,
      result?: {text?: string; isError?: boolean; interrupted?: boolean},
      callId?: string,
      runningOutput?: string | null,
    ): {
      title: string;
      summary: string;
      name: string;
      argsRaw: string;
      variant: string;
      state: string;
      body: string | null;
      output: string | null;
      errorSummary: string | null;
      callId: string;
    };
    toolRowNode(
      model: ReturnType<MagicPointerChatViewApi['toolRowModel']>,
      scope?: string,
    ): HTMLElement;
    userNode(
      question: string,
      timeMs?: number,
      branch?: {conversationId: string; turnIndex: number},
    ): Element;
    assistantTurnNode(
      turn: Record<string, unknown>,
      scope?: string,
      options?: {taskPanel?: boolean},
    ): Element[];
    turnStatusNode(label: string): Element;
    turnErrorNode(
      message: string,
      code?: string,
      tone?: 'error' | 'warning',
    ): Element;
    bindDelegation(scope?: Element): void;
    liveActivityNode(record: Record<string, unknown>): Element;
    createLiveTurn(
      host: HTMLElement,
      scope?: string,
      options?: {
        taskPanel?: boolean;
        smooth?: boolean;
        workMode?: 'learn' | 'work' | 'code';
      },
    ): MagicPointerLiveTurn;
    createConversationView(
      flow: HTMLElement,
      options?: {workMode?: 'learn' | 'work' | 'code'},
    ): {
      update(conversation: MagicPointerConversation): void;
    };
    thinkNode(reasoning: string, running?: boolean): Element;
    permissionAnswerNode(answer: {decision?: string; rule?: string}): Element;
    formatRunMeta(ms: number, tokens: number | null): string;
  }
  const ChatView: MagicPointerChatViewApi;

  const ChatMarkdown: {
    render(markdown: unknown): Element;
  };
  interface MagicPointerConversationControlApi {
    createTranscript(): {
      answer: string;
      thinking: string;
      trajectory: Array<Record<string, unknown>>;
    };
    appendTranscript(
      transcript: ReturnType<
        MagicPointerConversationControlApi['createTranscript']
      >,
      record: unknown,
    ): boolean;
    SESSION_READY_PHASE: string;
    ANSWER_CHUNK_PHASE: string;
    PLAN_PHASE: string;
    sessionIdFromRecord(record: unknown): string | null;
    decodeChunkBlob(fields: Record<string, string>): string;
    failedDraftValue(current: unknown, submitted: unknown): string;
    callConversationAction(
      action: () => Promise<{ok?: boolean; error?: string}>,
    ): Promise<{ok: boolean; error: string}>;
    planStepsFromRecord(
      record: unknown,
    ): {steps: Array<{content: string; status: string}>} | null;
    permissionGrantRule(tool: unknown, prefix?: unknown): string;
    sanitizePermissionRule(value: unknown): string;
  }
  const ConversationControl: MagicPointerConversationControlApi;

  const SlashTrigger: {
    detectSlashToken(textBeforeCaret: string): string | null;
  };
  const ChatIcons: {
    node(name: string, size?: number): Element;
  };
  const ChatDiffRows: typeof import('./chat_diff_rows');
  const ChatFileIcons: typeof import('./chat_file_icons');
  const ChatToolSummary: typeof import('./chat_tool_summary');
  const WorkflowCard: typeof import('./workflow_card');
  const StudioWorkflowPanel: typeof import('./studio_workflow_panel');

  interface MagicPointerLiveCardsApi {
    track(card: MagicPointerCard): MagicPointerCard;
    patch(
      cardId: string,
      patch: Record<string, unknown>,
    ): MagicPointerCard | null;
    get(cardId: string): MagicPointerCard | null;
    reset(): void;
  }
  const LiveCards: MagicPointerLiveCardsApi;

  interface MagicPointerArtifactEditorState {
    applied: boolean;
    patchError: string;
    undoAvailable: boolean;
    selectionGeneration: number;
    conversationId: string;
    artifactId: string;
    revision: number;
    content: string;
    savedContent: string;
    kind: string;
    title?: string;
    language?: string;
    filename?: string;
    patchPayload: Record<string, unknown> | null;
    acceptedRevision: number | null;
    dirty: boolean;
    status: string;
    error: string;
    applyResult: Record<string, unknown> | null;
    preview: {
      revision: number;
      content: string;
      kind: string;
      patchPayload: Record<string, unknown> | null;
    } | null;
  }
  interface MagicPointerArtifactEditorController {
    select(
      conversationId: string,
      artifactId: string,
    ): Promise<Record<string, any>>;
    updateContent(content: unknown): void;
    updatePatchPayload(payload: Record<string, unknown>): void;
    setPatchError(error: string): void;
    save(): Promise<Record<string, any>>;
    accept(): Promise<Record<string, any>>;
    apply(): Promise<Record<string, any>>;
    undo(confirmed: boolean): Promise<Record<string, any>>;
    versions(): Array<{revision: number; author: string}>;
    previewVersion(revision: number): Promise<Record<string, any>>;
    restoreVersion(revision: number): Promise<Record<string, any>>;
    clear(): void;
    state(): MagicPointerArtifactEditorState;
  }
  const ArtifactEditor: {
    createArtifactEditor(client: {
      read(payload: Record<string, unknown>): Promise<Record<string, any>>;
      edit(payload: Record<string, unknown>): Promise<Record<string, any>>;
      accept(payload: Record<string, unknown>): Promise<Record<string, any>>;
      apply(payload: Record<string, unknown>): Promise<Record<string, any>>;
      undo?(payload: Record<string, unknown>): Promise<Record<string, any>>;
      restore?(payload: Record<string, unknown>): Promise<Record<string, any>>;
    }): MagicPointerArtifactEditorController;
    retargetFigmaPatch(
      patchPayload: Record<string, unknown>,
      operationIndex: number,
      selectedNode: Record<string, unknown>,
    ): Record<string, any>;
  };

  interface MagicPointerAttachment {
    name?: string;
    src?: string;
    text?: string;
    icon?: string;
    [key: string]: unknown;
  }
  interface MagicPointerComposerOptions {
    placeholder?: string;
    density?: string;
    onSubmit?: (payload: {
      text: string;
      attachments: MagicPointerAttachment[];
    }) => boolean | void | Promise<boolean | void>;
    onStop?: (() => boolean | void | Promise<boolean | void>) | null;
    onSteer?:
      ((text: string) => boolean | void | Promise<boolean | void>) | null;
    onScissor?: (() => void) | null;
    allowAttachments?: boolean;
    meta?: Array<{
      id?: string;
      title?: string;
      label?: string;
      dot?: string;
      icon?: string;
    }>;
    onMeta?: (id: string, btn: HTMLElement) => void;
    onSuggestionUse?: ((text: string) => void) | null;
    onSuggestionDismiss?: (() => void) | null;
  }
  interface MagicPointerComposerInstance {
    el: HTMLElement;
    focus(): void;
    setPlaceholder(text: string): void;
    setSuggestion(text: string): void;
    clearSuggestion(): void;
    suggestion(): string;
    attach(item: MagicPointerAttachment): void;
    setAttachments(list: MagicPointerAttachment[]): void;
    attachments(): MagicPointerAttachment[];
    running(on: boolean): void;
    state(): string;
    setMeta(id: string, label: string): void;
  }
  const Composer: {
    create(options?: MagicPointerComposerOptions): MagicPointerComposerInstance;
    safeThumb(value: unknown): string;
    decideSubmission(
      state: 'idle' | 'running',
      value: unknown,
      attachments: MagicPointerAttachment[],
    ): Record<string, unknown>;
    shouldRestoreFocus(active: unknown, composerInput: unknown): boolean;
    isTextAttachmentName(name: unknown): boolean;
    textAttachmentWithinLimit(size: unknown): boolean;
    attachmentSubmissionSnapshot<T extends {id: number}>(
      entries: T[],
      cutoff: number,
    ): T[];
    pendingReadsThrough(
      pending: Map<number, Promise<void>>,
      cutoff: number,
    ): Array<Promise<void>>;
    remainingAttachmentEntries<T extends {id: number}>(
      current: T[],
      submitted: T[],
    ): T[];
    createInFlightGate(): {
      tryEnter(): boolean;
      leave(): void;
      active(): boolean;
    };
    callAcknowledged(
      callback: () => boolean | void | Promise<boolean | void>,
    ): Promise<boolean>;
  };

  interface MagicPointerStashItem {
    id?: string;
    desc?: string;
    absPath?: string;
    capturedAt?: number;
    locator?: Record<string, unknown> | null;
    originalArtifactPath?: string;
    sourceId?: string;
    sourceTimeMs?: number;
    text?: string;
    media?: string;
    summary?: string;
    userCategory?: string;
    [key: string]: unknown;
  }
  interface MagicPointerStashBurst {
    id?: string;
    app?: string;
    kind?: string;
    capturedAt?: number;
    items?: MagicPointerStashItem[];
    [key: string]: unknown;
  }
  interface MagicPointerStashEntry {
    id?: string;
    title: string;
    app: string;
    icon: string;
    time: string;
    kind: string;
    items: Array<{
      t: string;
      w?: number;
      h?: number;
      desc?: string;
      src?: string;
      text?: string;
      media?: string;
      summary?: string;
      id?: string;
      capturedAt?: number;
      locator?: Record<string, unknown> | null;
      originalArtifactPath?: string;
      sourceId?: string;
      sourceTimeMs?: number;
      userCategory?: string;
    }>;
  }
  interface MagicPointerModelEntry {
    id: string;
    profileId?: string;
    vision?: boolean;
    contextWindow?: number;
  }
  interface MagicPointerModelGroup {
    id: string;
    name: string;
    provider?: string;
    profileId?: string;
    error?: string;
    models: MagicPointerModelEntry[];
  }
  interface MagicPointerSlashEntry {
    name: string;
    description: string;
    whenToUse?: string;
    source?: string;
    path?: string;
    modifiedAt?: number;
  }
  interface MagicPointerSlashDirectory {
    ok?: boolean;
    commands?: MagicPointerSlashEntry[];
    skills?: MagicPointerSlashEntry[];
    errors?: string[];
  }
  interface MagicPointerModelCatalog {
    current?: string;
    currentProfileId?: string;
    provider?: string;
    source?: string;
    error?: string;
    groups?: MagicPointerModelGroup[];
  }

  interface MagicPointerModelSelection {
    model: string;
    profileId?: string;
  }

  interface MagicPointerModelSelectionResult {
    ok?: boolean;
    selection?: MagicPointerModelSelection;
    error?: string;
  }

  type MagicPointerPermissionPreset =
    import('../permission_mode').PermissionPreset;

  type MagicPointerPermissionSelectionResult =
    import('../permission_mode').PermissionSelectionResult;

  interface MagicPointerQuotaRow {
    id: string;
    label: string;
    value: string;
    percent: number | null;
    detail: string;
  }

  interface MagicPointerQuotaReport {
    stale?: boolean;
    adapter: string | null;
    label: string;
    rows: MagicPointerQuotaRow[];
    error: string;
    source: string;
    fetchedAt: number;
  }

  interface MagicPointerQuotaResult {
    report: MagicPointerQuotaReport | null;
    error: string;
  }

  interface MagicPointerUpdateState {
    state: string;
    checkedAt?: number;
    version?: string;
    progress?: number;
    message?: string;
  }

  interface MagicPointerTimelineDay {
    key?: string;
    at?: number;
    items?: unknown[];
  }

  interface MagicPointerDashboardApi {
    resources: import('../resource_collection_api').ResourceCollectionApi;
    modules?: {
      list(payload: {conversationId: string}): Promise<import('../runtime/module_contract').ModuleWorkspaceSnapshot>;
      invoke(payload: Omit<import('../runtime/module_contract').ModuleActionRequest, 'sessionId'> & {conversationId: string}): Promise<import('../runtime/module_contract').ModuleActionResult>;
    };
    desktopPerception?: {
      status(): Promise<DesktopPerceptionStatus>;
      activate(): Promise<{ok: boolean; error?: string; state?: string}>;
      setPaused(paused: boolean): Promise<{ok: boolean; error?: string}>;
      onChanged(callback: (status: DesktopPerceptionStatus) => void): () => void;
      onCaptured?(callback: (payload: Record<string, unknown>) => void): () => void;
    };
    guidedTour?: {
      point(payload: {
        x: number;
        y: number;
        normalized?: boolean;
        screen?: number;
        label?: string;
        caption?: string;
        ttlMs?: number;
      }): Promise<{ok: boolean; x?: number; y?: number; error?: string}>;
      clear(): Promise<{ok: boolean}>;
    };
    cuOverlay?: {
      startAutopilot?(payload: {
        windowTitle?: string;
        actionLabel?: string;
        steps?: Array<Record<string, unknown>>;
      }): Promise<Record<string, unknown>>;
      autopilotUpdate?(payload: {
        windowTitle?: string;
        actionLabel?: string;
        stepIndex?: number;
      }): Promise<Record<string, unknown>>;
      teachStart?(steps: Array<Record<string, unknown>>): Promise<Record<string, unknown>>;
      recordStart?(title?: string): Promise<Record<string, unknown>>;
      recordStep?(payload?: {label?: string; windowTitle?: string}): Promise<Record<string, unknown>>;
      recordFinish?(): Promise<Record<string, unknown>>;
      stop?(): Promise<Record<string, unknown>>;
      action?(action: string): Promise<Record<string, unknown>>;
      onState?(cb: (state: Record<string, unknown>) => void): void;
      onEvent?(cb: (event: Record<string, unknown>) => void): void;
    };
    cuDesktop?: {
      status?(): Promise<Record<string, any>>;
      open?(payload?: {width?: number; height?: number}): Promise<Record<string, any>>;
      close?(): Promise<Record<string, any>>;
      launch?(payload: {app: string; args?: string; cwd?: string}): Promise<Record<string, any>>;
      pause?(paused: boolean): Promise<Record<string, any>>;
      humanInput?(payload: Record<string, unknown>): Promise<Record<string, any>>;
      setStreamVisible?(visible: boolean): Promise<Record<string, any>>;
      snapshot?(): Promise<Record<string, any>>;
      agentAct?(payload: Record<string, unknown>): Promise<Record<string, any>>;
      onFrame?(cb: (frame: Record<string, any>) => void): () => void;
      onState?(cb: (state: Record<string, any>) => void): () => void;
      onCursor?(cb: (cursors: Record<string, any>) => void): () => void;
      onOpenViewport?(cb: (reason: unknown) => void): () => void;
    };
    vault?: {
      overview(): Promise<Record<string, unknown>>;
      selectDir(): Promise<Record<string, unknown>>;
      manage(action: 'activate' | 'detach' | 'refresh', id?: string): Promise<Record<string, unknown>>;
      search(query: string, id?: string): Promise<Array<{entryId: string; excerpt: string}>>;
      open(id: string): Promise<boolean>;
      onChanged(callback: () => void): () => void;
      readNote(relativePath: string): Promise<Record<string, unknown>>;
      saveNote(payload: {
        vaultId?: string;
        title: string;
        folder?: string;
        tags?: string[];
        source?: string;
        body: string;
      }): Promise<Record<string, unknown>>;
      toggleTodo(payload: {
        vaultId: string;
        expectedText: string;
        filePath: string;
        lineIndex: number;
        done: boolean;
      }): Promise<Record<string, unknown>>;
    };
    learn?: {
      listCourses(): Promise<Record<string, any>>;
      getCourse(payload?: {
        courseId?: string;
        activate?: boolean;
      }): Promise<Record<string, any>>;
      annotate(payload: {
        courseId?: string;
        mark?: Record<string, unknown>;
        type?: string;
        fb?: string;
        quote?: string;
        section?: string;
        note?: string;
      }): Promise<Record<string, any>>;
      promoteLemma(payload: {
        courseId?: string;
        title?: string;
        quote?: string;
        insight?: string;
        section?: string;
      }): Promise<Record<string, any>>;
      recordCheckin(payload: {
        courseId?: string;
        question?: string;
        selectedIndex?: number | null;
        selectedLabel?: string;
        unsure?: boolean;
        reasoningNote?: string;
        nodeId?: string;
      }): Promise<Record<string, any>>;
      getGraph(payload?: {courseId?: string}): Promise<Record<string, any>>;
      runDream(payload?: {courseId?: string}): Promise<Record<string, any>>;
    };
    personalActivity?: {
      read(date?: string): Promise<Record<string, any>>;
      configure(patch: Record<string, any>): Promise<Record<string, any>>;
      generate(date: string): Promise<Record<string, any>>;
      pickRoot(): Promise<Record<string, any>>;
      openSource(payload: Record<string, any>): Promise<Record<string, any>>;
      clear(): Promise<Record<string, any>>;
    };
    undoAction?(
      payload: Record<string, unknown>,
    ): Promise<Record<string, unknown>>;
    setTheme?(theme: unknown): void;
    saveFabricSettings?(settings: unknown): Promise<unknown>;
    getFabricSettings?(): Promise<Record<string, unknown>>;
    connectModel?(input: import('../model_connection').ModelConnectionInput): Promise<import('../model_connection').ModelConnectionResponse>;
    testModelConnection?(input: import('../model_connection').ModelConnectionInput): Promise<import('../model_connection').ModelConnectionResponse>;
    listModelConnectionModels?(input: import('../model_connection').ModelConnectionInput): Promise<{ok: boolean; models?: Array<{id: string; name?: string}>; error?: string}>;
    modelsCatalog?(options?: {refresh?: boolean}): Promise<{
      ok?: boolean;
      catalog?: MagicPointerModelCatalog;
      error?: string;
    }>;
    slashDirectory?(): Promise<
      MagicPointerSlashDirectory | {ok?: boolean; error?: string}
    >;
    selectModel?(
      model: unknown,
      profileId?: string,
    ): Promise<{ok?: boolean; model?: string; error?: string}>;
    modelQuota?(options?: {
      force?: unknown;
      selection?: MagicPointerModelSelection;
    }): Promise<{
      ok?: boolean;
      quota?: MagicPointerQuotaReport;
      error?: string;
    }>;
    projects?: {
      create(input: {
        name: string;
        description?: string;
      }): Promise<MagicPointerProjectUpdate>;
      startTerminal(
        projectRoot: string,
        relativePath?: string,
      ): Promise<{ok?: boolean; error?: string}>;
      writeTerminal(input: string): Promise<{ok?: boolean; error?: string}>;
      stopTerminal(): Promise<{ok?: boolean; error?: string}>;
      onTerminalEvent(
        callback: (event: MagicPointerTerminalEvent) => void,
      ): void;
      list(): Promise<MagicPointerProject[]>;
      update(
        root: string,
        patch: MagicPointerProjectPatch,
      ): Promise<MagicPointerProjectUpdate>;
      open(): Promise<{
        ok?: boolean;
        canceled?: boolean;
        project?: MagicPointerProject;
        error?: string;
      }>;
      pickFiles(
        projectRoot: string,
        kind?: 'files' | 'folder',
      ): Promise<{
        ok?: boolean;
        canceled?: boolean;
        paths?: string[];
        error?: string;
      }>;
      addDocuments(
        projectId: string,
        paths: string[],
      ): Promise<MagicPointerProjectUpdate>;
      addText(
        projectId: string,
        input: MagicPointerProjectTextInput,
      ): Promise<MagicPointerProjectUpdate>;
      removeDocument(
        projectId: string,
        documentId: string,
      ): Promise<MagicPointerProjectUpdate>;
      readMaterial(
        projectId: string,
        reference: MagicPointerProjectMaterialRef,
      ): Promise<MagicPointerProjectFileResponse>;
      openMaterial(
        projectId: string,
        reference: MagicPointerProjectMaterialRef,
      ): Promise<{ok: boolean; error?: string}>;
      tree(
        projectRoot: string,
        relativePath?: string,
      ): Promise<{
        ok?: boolean;
        entries?: Array<{
          name: string;
          path: string;
          kind: 'directory' | 'file';
        }>;
        error?: string;
      }>;
      prepareDeletedFile(
        projectRoot: string,
        relativePath: string,
        base: 'head' | 'index',
      ): Promise<{ok: boolean; previewPath?: string; error?: string}>;
      readFile(
        projectRoot: string,
        relativePath: string,
      ): Promise<MagicPointerProjectFileResponse>;
      openPath(
        projectRoot: string,
        relativePath: string,
      ): Promise<{ok?: boolean; error?: string}>;
      openUrl(url: string): Promise<{ok?: boolean; error?: string}>;
      environment(
        projectRoot: string,
        conversationId?: string | null,
      ): Promise<MagicPointerProjectEnvironment>;
      worktree?(payload: {
        action: 'create' | 'remove' | 'checkout';
        projectRoot: string;
        conversationId?: string;
        path?: string;
        baseBranch?: string;
        previousBranch?: string;
      }): Promise<{
        ok?: boolean;
        path?: string;
        branch?: string;
        error?: string;
      }>;
      contextMenu(
        projectRoot: string,
        relativePath: string,
        kind: 'directory' | 'file',
      ): Promise<{
        ok?: boolean;
        action?: string;
        absolutePath?: string;
        error?: string;
      }>;
    };
    browserView?: {
      open(
        url: string,
        bounds: {x: number; y: number; width: number; height: number},
        projectRoot?: string,
        relativePath?: string,
        resourceKey?: string,
      ): Promise<{
        ok?: boolean;
        key?: string;
        state?: MagicPointerBrowserViewState;
        backend?: string;
        url?: string;
        title?: string;
        error?: string;
      }>;
      resize(bounds: {
        x: number;
        y: number;
        width: number;
        height: number;
      }): Promise<{ok?: boolean; error?: string}>;
      command(
        command:
          | 'back'
          | 'forward'
          | 'reload'
          | 'stop'
          | 'external'
          | 'close'
          | 'close-tab'
          | 'activate'
          | 'hide',
        key?: string,
      ): Promise<{
        ok?: boolean;
        state?: MagicPointerBrowserViewState;
        error?: string;
      }>;
      onState(callback: (state: MagicPointerBrowserViewState) => void): void;
    };
    windowControls?: {
      command(command: string): Promise<{
        ok?: boolean;
        version?: string;
        electron?: string;
        chrome?: string;
        error?: string;
      }>;
    };
    updates?: {
      status(): Promise<MagicPointerUpdateState>;
      check(): Promise<{ok?: boolean; reason?: string}>;
      onStatus(callback: (state: MagicPointerUpdateState) => void): void;
    };
    conversations: {
      subagents?(payload: {conversationId: string}): Promise<{
        ok?: boolean;
        tasks?: Array<Record<string, any>>;
        error?: string;
      }>;
      respondSubagent?(
        payload: Record<string, unknown>,
      ): Promise<Record<string, any>>;
      stopSubagent?(payload: {
        conversationId: string;
        subagentId: string;
      }): Promise<{
        ok?: boolean;
        error?: string;
        sessionId?: string;
        turn?: number;
      }>;
      stopWorkflow?(payload: {
        conversationId: string;
        runId: string;
      }): Promise<{ok?: boolean; error?: string}>;
      respond?(
        payload: MagicPointerInputResponse,
      ): Promise<Record<string, any>>;
      recovery?(payload: Record<string, unknown>): Promise<Record<string, any>>;
      list(): Promise<MagicPointerConversationSummary[]>;
      stats?(): Promise<MagicPointerHomeStats | null>;
      get(id: unknown): Promise<MagicPointerConversation | undefined>;
      branch?(payload: {id?: unknown; turnIndex?: unknown}): Promise<{
        ok?: boolean;
        conversation?: MagicPointerConversation;
        error?: string;
      }>;
      send(payload: MagicPointerConversationSend): Promise<Record<string, any>>;
      pickWorkspace?(): Promise<{
        ok?: boolean;
        canceled?: boolean;
        path?: string;
        error?: string;
      }>;
      export?(id: unknown): Promise<{
        ok?: boolean;
        canceled?: boolean;
        path?: string;
        error?: string;
      }>;
      rename?(payload: {
        id?: unknown;
        title?: unknown;
      }): Promise<{ok?: boolean; title?: string; error?: string}>;
      delete?(id: unknown): Promise<{ok?: boolean; error?: string}>;
      setProject?(
        id: string,
        root: string,
      ): Promise<{
        ok?: boolean;
        conversation?: MagicPointerConversation;
        error?: string;
      }>;
      setModel?(
        id: string,
        selection: MagicPointerModelSelection,
      ): Promise<MagicPointerModelSelectionResult>;
      setPermission?(
        id: string,
        preset: MagicPointerPermissionPreset,
      ): Promise<MagicPointerPermissionSelectionResult>;
      suggest?(payload: {
        turns?: unknown;
        object?: unknown;
      }): Promise<{ok?: boolean; suggestion?: string; error?: string}>;
      stop?(
        requestId: unknown,
      ): Promise<{ok?: boolean; sessionId?: string; error?: string}>;
      steer?(payload: {
        agentSessionId?: unknown;
        text?: unknown;
        taskInput?: MagicPointerTaskInput;
        sources?: Array<Record<string, unknown>>;
      }): Promise<{
        ok?: boolean;
        inputId?: string;
        status?: string;
        error?: string;
      }>;
      timeline(): Promise<MagicPointerTimelineDay[]>;
      eventSummaries?(
        payload: Record<string, unknown>,
      ): Promise<Record<string, any>>;
      memories(): Promise<unknown[]>;
      artifacts(): Promise<unknown[]>;
      onTurn?(cb: (change?: MagicPointerConversationChange) => void): void;
      onProgress?(
        cb: (payload: MagicPointerConversationProgress) => void,
      ): void;
      learnSend?(payload: Record<string, unknown>): Promise<Record<string, any>>;
      learnStop?(payload: {
        branchId?: string;
        requestId?: string;
      }): Promise<Record<string, any>>;
      learnPatch?(payload: Record<string, unknown>): Promise<Record<string, any>>;
      onLearnProgress?(
        cb: (payload: MagicPointerLearnProgress) => void,
      ): void;
    };
    contextTrackers?: {
      list(): Promise<Record<string, any>>;
      create(payload: Record<string, unknown>): Promise<Record<string, any>>;
      update(payload: Record<string, unknown>): Promise<Record<string, any>>;
      runNow(trackerId: string): Promise<Record<string, any>>;
      onChanged?(callback: () => void): void;
      setEnabled(
        trackerId: string,
        enabled: boolean,
      ): Promise<Record<string, any>>;
      remove(trackerId: string): Promise<Record<string, any>>;
      material(payload: Record<string, unknown>): Promise<Record<string, any>>;
    };
    extensions?: {
      inventory(): Promise<Record<string, any>>;
      setEnabled(id: string, enabled: boolean): Promise<Record<string, any>>;
    };
    artifacts?: {
      undo?(payload: {
        conversationId: string;
        artifactId: string;
        revision: number;
        confirmed: boolean;
      }): Promise<Record<string, any>>;
      read(payload: {
        conversationId: string;
        artifactId?: string;
        revision?: number;
      }): Promise<Record<string, any>>;
      restore(payload: {
        conversationId: string;
        artifactId: string;
        revision: number;
        expectedRevision: number;
      }): Promise<Record<string, any>>;
      edit(payload: {
        conversationId: string;
        artifactId: string;
        expectedRevision: number;
        content: string;
        patchPayload?: Record<string, unknown> | null;
      }): Promise<Record<string, any>>;
      accept(payload: {
        conversationId: string;
        artifactId: string;
        revision: number;
      }): Promise<Record<string, any>>;
      apply(payload: {
        conversationId: string;
        artifactId: string;
        revision: number;
      }): Promise<Record<string, any>>;
    };
    figma?: {
      pair(conversationId: string): Promise<Record<string, any>>;
      status(conversationId: string): Promise<Record<string, any>>;
      disconnect(
        conversationId: string,
        documentSessionId: string,
      ): Promise<Record<string, any>>;
      inspectSelection(
        conversationId: string,
        documentSessionId?: string,
      ): Promise<Record<string, any>>;
      exportPreview(
        conversationId: string,
        documentSessionId: string,
        nodeId: string,
      ): Promise<Record<string, any>>;
    };
    dashboard?: {
      trace(payload: {snapshotId: string; traceId: string; offset?: number}): Promise<Record<string, any>>;
      exportCsv(payload: {snapshotId: string; traceId: string}): Promise<Record<string, any>>;
      list(): Promise<Array<Record<string, any>>>;
      open(dashboardId: string): Promise<Record<string, any>>;
      exportHtml(payload: {
        title: string;
        html: string;
        css: string;
      }): Promise<Record<string, any>>;
      runSql?(payload: {
        dashboardId: string;
        chartId: string;
        sql: string;
      }): Promise<Record<string, any>>;
      exportInteractiveHtml?(payload: {
        dashboardId: string;
        title?: string;
      }): Promise<Record<string, any>>;
      exportChartCsv?(payload: {
        dashboardId: string;
        chartId: string;
      }): Promise<Record<string, any>>;
      remix?(payload: {
        dashboardId: string;
        format: string;
      }): Promise<Record<string, any>>;
      createSample?(): Promise<Record<string, any>>;
    };
    design?: {
      list(): Promise<Record<string, any>>;
      read(slug: string): Promise<Record<string, any>>;
      init(payload: {
        slug?: string;
        title: string;
        pages?: Array<{id: string; name: string}>;
      }): Promise<Record<string, any>>;
      upsertBoard(payload: {
        slug: string;
        file: string;
        html: string;
        title?: string;
        w?: number;
        h?: number;
        x?: number;
        y?: number;
        page?: string;
      }): Promise<Record<string, any>>;
      saveFile(payload: {
        slug: string;
        file: string;
        content: string;
      }): Promise<Record<string, any>>;
      importAsset(payload: {
        slug: string;
        sourcePath?: string;
      }): Promise<Record<string, any>>;
      check(slug: string): Promise<Record<string, any>>;
      generateBrand(payload: {
        slug: string;
        seed: Record<string, unknown>;
        install?: boolean;
      }): Promise<Record<string, any>>;
      export(payload: {
        slug: string;
        format: string;
        boardFile?: string;
      }): Promise<Record<string, any>>;
      onChanged?(cb: (payload?: Record<string, any>) => void): () => void;
    };
    projectsMa?: {
      getOverviewState(payload: {
        projectId: string;
        projectRoot?: string;
      }): Promise<{
        ok?: boolean;
        state?: ProjectsMaOverviewState;
        error?: string;
        [key: string]: any;
      }>;
      getSidebarBadges(): Promise<Record<string, any>>;
      sendGoal(payload: {
        projectId: string;
        projectRoot?: string;
        text: string;
      }): Promise<Record<string, any>>;
      startThread(payload: {
        projectId: string;
        projectRoot?: string;
        title?: string;
        prompt: string;
        useWorktree?: boolean;
      }): Promise<Record<string, any>>;
      messageThread(payload: {
        projectId: string;
        threadId: string;
        text: string;
      }): Promise<Record<string, any>>;
      resolveThread(payload: {
        projectId: string;
        threadId: string;
        resolved: boolean;
      }): Promise<Record<string, any>>;
      remindThread(payload: {
        projectId: string;
        threadId: string;
        remindAt: number;
      }): Promise<Record<string, any>>;
      answerDecision(payload: {
        projectId: string;
        decisionId: string;
        optionIndex: number;
      }): Promise<Record<string, any>>;
      withdrawDecision(payload: {
        projectId: string;
        decisionId: string;
      }): Promise<Record<string, any>>;
      readFile(payload: {
        projectId: string;
        path: string;
      }): Promise<Record<string, any>>;
      writeFile(payload: {
        projectId: string;
        path: string;
        content: string;
        overwrite?: boolean;
        keepBoth?: boolean;
      }): Promise<Record<string, any>>;
      deleteFile(payload: {
        projectId: string;
        path: string;
      }): Promise<Record<string, any>>;
      readMemory(payload: {
        projectId: string;
        path?: string;
      }): Promise<Record<string, any>>;
      writeMemory(payload: {
        projectId: string;
        path: string;
        content: string;
        expectedSha256: string;
      }): Promise<Record<string, any>>;
      updateSections(payload: {
        projectId: string;
        hiddenIds?: string[];
        order?: string[];
        expectedVersion: number;
      }): Promise<Record<string, any>>;
      dismissRecap(payload: {projectId: string}): Promise<Record<string, any>>;
      togglePinArtifact(payload: {
        projectId: string;
        artifactId: string;
        pinned: boolean;
      }): Promise<Record<string, any>>;
      inspectDiff(payload: {
        projectId: string;
        threadId: string;
      }): Promise<Record<string, any>>;
      mergeWorktree(payload: {
        projectId: string;
        threadId: string;
      }): Promise<Record<string, any>>;
      discardThread(payload: {
        projectId: string;
        threadId: string;
      }): Promise<Record<string, any>>;
      updateConfig(payload: {
        projectId: string;
        projectRoot?: string;
        patch?: Record<string, unknown>;
        config?: Record<string, unknown>;
      }): Promise<Record<string, any>>;
      stopRun?(payload: {
        projectId: string;
        threadId?: string;
      }): Promise<Record<string, any>>;
      onEvent?(cb: (payload?: ProjectsMaEvent) => void): () => void;
    };
    stash: {
      list(): Promise<MagicPointerStashBurst[]>;
      addNote?(payload: Record<string, unknown>): Promise<Record<string, any>>;
      addFiles?(): Promise<Record<string, any>>;
      search?(
        payload: Record<string, unknown>,
      ): Promise<MagicPointerStashItem[]>;
      open?(id: unknown): Promise<Record<string, any>>;
      updateCategory?(
        id: unknown,
        category: unknown,
      ): Promise<Record<string, any>>;
      remove?(id: unknown): Promise<Record<string, any>>;
      describe?(src: unknown): Promise<{ok?: boolean; summary?: string}>;
      onEntry?(cb: () => void): void;
    };
    onShow?(cb: (payload: Record<string, unknown>) => void): void;
    onCardPatch?(cb: (payload: MagicPointerCardPatchPayload) => void): void;
  }

  interface MagicPointerCardPatchPayload {
    cardId?: string;
    patch?: Record<string, unknown>;
    [key: string]: unknown;
  }

  interface MagicPointerPanelApi {
    hide(): void;
    resize(payload: Record<string, unknown>): void;
    submitSelectionCommand(payload: Record<string, unknown>): void;
    executeAction(payload: Record<string, unknown>): void;
    showContextualResult(payload: Record<string, unknown>): void;
    onShow(cb: (payload: MagicPointerPanelShowPayload) => void): void;
    onHide(cb: () => void): void;
    onResult(cb: (payload: MagicPointerPanelResultPayload) => void): void;
  }
  interface MagicPointerPanelShowPayload {
    selectionSessionToken?: string;
    panelLayoutNonce?: string;
    captureSummary?: MagicPointerCaptureSummary;
    captureEligibility?: MagicPointerCaptureEligibility;
    defaultInputMode?: string;
    sessionExpiresAt?: number;
    [key: string]: unknown;
  }
  interface MagicPointerCaptureSummary {
    label?: string;
    [key: string]: unknown;
  }
  interface MagicPointerCaptureEligibility {
    commandReady?: boolean;
    message?: string;
    autoDismissMs?: unknown;
    [key: string]: unknown;
  }
  interface MagicPointerPanelResultPayload {
    ok?: boolean | null;
    status?: string;
    error?: string;
    selectionSessionToken?: string;
    [key: string]: unknown;
  }

  interface MagicPointerCompanionApi {
    pin?(pinned: boolean): void;
    expand?(): void;
    hide?(): void;
    onCardPatch?(cb: (payload: MagicPointerCardPatchPayload) => void): void;
  }

  interface MagicPointerOnboardingApi {
    start(): void;
    cancel(): void;
    continue(): void;
    onShow(cb: (payload: MagicPointerOnboardingShowPayload) => void): void;
    onPreflightEvent(cb: (payload: MagicPointerPreflightEvent) => void): void;
  }
  interface MagicPointerOnboardingShowPayload {
    screen?: string;
    [key: string]: unknown;
  }
  interface MagicPointerPreflightEvent {
    type?: string;
    stages?: Array<{id: string; title?: string}>;
    id?: string;
    state?: string;
    title?: string;
    evidence?: string;
    percent?: number;
    ready?: boolean;
    error?: string;
    [key: string]: unknown;
  }
  interface MagicPointerOnboardingStage {
    id?: string;
    title?: string;
    state?: string;
    evidence?: string;
    [key: string]: unknown;
  }

  interface MagicPointerDataApi {
    subagents(payload: {conversationId: string}): Promise<{
      ok?: boolean;
      tasks?: Array<Record<string, any>>;
      error?: string;
    }>;
    respondSubagent(
      payload: Record<string, unknown>,
    ): Promise<Record<string, any>>;
    isLive(): boolean;
    projects(): Promise<MagicPointerProject[]>;
    createProject(input: {
      name: string;
      description?: string;
    }): Promise<MagicPointerProjectUpdate>;
    dashboardList(): Promise<Array<Record<string, any>>>;
    dashboardOpen(dashboardId: string): Promise<Record<string, any>>;
    dashboardTrace(payload: {snapshotId: string; traceId: string; offset?: number}): Promise<Record<string, any>>;
    dashboardExportCsv(payload: {snapshotId: string; traceId: string}): Promise<Record<string, any>>;
    dashboardExportHtml(payload: {
      title: string;
      html: string;
      css: string;
    }): Promise<Record<string, any>>;
    dashboardRunSql(payload: {
      dashboardId: string;
      chartId: string;
      sql: string;
    }): Promise<Record<string, any>>;
    dashboardExportInteractive(payload: {
      dashboardId: string;
      title?: string;
    }): Promise<Record<string, any>>;
    dashboardExportChartCsv(payload: {
      dashboardId: string;
      chartId: string;
    }): Promise<Record<string, any>>;
    dashboardRemix(payload: {
      dashboardId: string;
      format: string;
    }): Promise<Record<string, any>>;
    dashboardCreateSample(): Promise<Record<string, any>>;
    designList(): Promise<Record<string, any>>;
    designRead(slug: string): Promise<Record<string, any>>;
    designInit(payload: {
      slug?: string;
      title: string;
      pages?: Array<{id: string; name: string}>;
    }): Promise<Record<string, any>>;
    designUpsertBoard(payload: {
      slug: string;
      file: string;
      html: string;
      title?: string;
      w?: number;
      h?: number;
      x?: number;
      y?: number;
      page?: string;
    }): Promise<Record<string, any>>;
    designSaveFile(payload: {
      slug: string;
      file: string;
      content: string;
    }): Promise<Record<string, any>>;
    designImportAsset(payload: {
      slug: string;
      sourcePath?: string;
    }): Promise<Record<string, any>>;
    designCheck(slug: string): Promise<Record<string, any>>;
    designGenerateBrand(payload: {
      slug: string;
      seed: Record<string, unknown>;
      install?: boolean;
    }): Promise<Record<string, any>>;
    designExport(payload: {
      slug: string;
      format: string;
      boardFile?: string;
    }): Promise<Record<string, any>>;
    onDesignChanged(cb: (payload?: Record<string, any>) => void): () => void;
    projectsMaGetOverviewState(payload: {
      projectId: string;
      projectRoot?: string;
    }): Promise<{
      ok?: boolean;
      state?: ProjectsMaOverviewState;
      error?: string;
      [key: string]: any;
    }>;
    projectsMaSidebarBadges(): Promise<Record<string, any>>;
    projectsMaSendGoal(payload: {
      projectId: string;
      projectRoot?: string;
      text: string;
    }): Promise<Record<string, any>>;
    projectsMaStartThread(payload: {
      projectId: string;
      projectRoot?: string;
      title?: string;
      prompt: string;
      useWorktree?: boolean;
    }): Promise<Record<string, any>>;
    projectsMaMessageThread(payload: {
      projectId: string;
      threadId: string;
      text: string;
    }): Promise<Record<string, any>>;
    projectsMaResolveThread(payload: {
      projectId: string;
      threadId: string;
      resolved: boolean;
    }): Promise<Record<string, any>>;
    projectsMaRemindThread(payload: {
      projectId: string;
      threadId: string;
      remindAt: number;
    }): Promise<Record<string, any>>;
    projectsMaAnswerDecision(payload: {
      projectId: string;
      decisionId: string;
      optionIndex: number;
    }): Promise<Record<string, any>>;
    projectsMaWithdrawDecision(payload: {
      projectId: string;
      decisionId: string;
    }): Promise<Record<string, any>>;
    projectsMaReadFile(payload: {
      projectId: string;
      path: string;
    }): Promise<Record<string, any>>;
    projectsMaWriteFile(payload: {
      projectId: string;
      path: string;
      content: string;
      overwrite?: boolean;
      keepBoth?: boolean;
    }): Promise<Record<string, any>>;
    projectsMaDeleteFile(payload: {
      projectId: string;
      path: string;
    }): Promise<Record<string, any>>;
    projectsMaReadMemory(payload: {
      projectId: string;
      path?: string;
    }): Promise<Record<string, any>>;
    projectsMaWriteMemory(payload: {
      projectId: string;
      path: string;
      content: string;
      expectedSha256: string;
    }): Promise<Record<string, any>>;
    projectsMaUpdateSections(payload: {
      projectId: string;
      hiddenIds?: string[];
      order?: string[];
      expectedVersion: number;
    }): Promise<Record<string, any>>;
    projectsMaDismissRecap(payload: {
      projectId: string;
    }): Promise<Record<string, any>>;
    projectsMaTogglePinArtifact(payload: {
      projectId: string;
      artifactId: string;
      pinned: boolean;
    }): Promise<Record<string, any>>;
    projectsMaInspectDiff(payload: {
      projectId: string;
      threadId: string;
    }): Promise<Record<string, any>>;
    projectsMaMergeWorktree(payload: {
      projectId: string;
      threadId: string;
    }): Promise<Record<string, any>>;
    projectsMaDiscardThread(payload: {
      projectId: string;
      threadId: string;
    }): Promise<Record<string, any>>;
    projectsMaUpdateConfig(payload: {
      projectId: string;
      projectRoot?: string;
      patch?: Record<string, unknown>;
      config?: Record<string, unknown>;
    }): Promise<Record<string, any>>;
    projectsMaStopRun(payload: {
      projectId: string;
      threadId?: string;
    }): Promise<Record<string, any>>;
    onProjectsMaEvent(cb: (payload?: ProjectsMaEvent) => void): () => void;
    updateProject(
      root: string,
      patch: MagicPointerProjectPatch,
    ): Promise<MagicPointerProjectUpdate>;
    openProject(): Promise<{
      ok?: boolean;
      canceled?: boolean;
      project?: MagicPointerProject;
      error?: string;
    }>;
    pickProjectFiles(
      projectRoot: string,
      kind?: 'files' | 'folder',
    ): Promise<{
      ok?: boolean;
      canceled?: boolean;
      paths?: string[];
      error?: string;
    }>;
    addProjectDocuments(
      projectId: string,
      paths: string[],
    ): Promise<MagicPointerProjectUpdate>;
    addProjectText(
      projectId: string,
      input: MagicPointerProjectTextInput,
    ): Promise<MagicPointerProjectUpdate>;
    removeProjectDocument(
      projectId: string,
      documentId: string,
    ): Promise<MagicPointerProjectUpdate>;
    readProjectMaterial(
      projectId: string,
      reference: MagicPointerProjectMaterialRef,
    ): Promise<MagicPointerProjectFileResponse>;
    openProjectMaterial(
      projectId: string,
      reference: MagicPointerProjectMaterialRef,
    ): Promise<{ok: boolean; error?: string}>;
    projectTree(
      projectRoot: string,
      relativePath?: string,
    ): Promise<{
      ok?: boolean;
      entries?: Array<{name: string; path: string; kind: 'directory' | 'file'}>;
      error?: string;
    }>;
    prepareDeletedProjectFile(
      projectRoot: string,
      relativePath: string,
      base: 'head' | 'index',
    ): Promise<{ok: boolean; previewPath?: string; error?: string}>;
    readProjectFile(
      projectRoot: string,
      relativePath: string,
    ): Promise<MagicPointerProjectFileResponse>;
    startProjectTerminal(
      projectRoot: string,
      relativePath?: string,
    ): Promise<{ok?: boolean; error?: string}>;
    writeProjectTerminal(
      input: string,
    ): Promise<{ok?: boolean; error?: string}>;
    stopProjectTerminal(): Promise<{ok?: boolean; error?: string}>;
    onProjectTerminalEvent(
      callback: (event: MagicPointerTerminalEvent) => void,
    ): void;
    openProjectPath(
      projectRoot: string,
      relativePath: string,
    ): Promise<{ok?: boolean; error?: string}>;
    openProjectUrl(url: string): Promise<{ok?: boolean; error?: string}>;
    projectEnvironment(
      projectRoot: string,
      conversationId?: string | null,
    ): Promise<MagicPointerProjectEnvironment>;
    projectWorktree(payload: {
      action: 'create' | 'remove' | 'checkout';
      projectRoot: string;
      conversationId?: string;
      path?: string;
      baseBranch?: string;
      previousBranch?: string;
    }): Promise<{ok?: boolean; path?: string; branch?: string; error?: string}>;
    showProjectContextMenu(
      projectRoot: string,
      relativePath: string,
      kind: 'directory' | 'file',
    ): Promise<{
      ok?: boolean;
      action?: string;
      absolutePath?: string;
      error?: string;
    }>;
    openBrowserView(
      url: string,
      bounds: {x: number; y: number; width: number; height: number},
      projectRoot?: string,
      relativePath?: string,
      resourceKey?: string,
    ): Promise<{
      ok?: boolean;
      key?: string;
      state?: MagicPointerBrowserViewState;
      backend?: string;
      url?: string;
      title?: string;
      error?: string;
    }>;
    resizeBrowserView(bounds: {
      x: number;
      y: number;
      width: number;
      height: number;
    }): Promise<{ok?: boolean; error?: string}>;
    browserViewCommand(
      command:
        | 'back'
        | 'forward'
        | 'reload'
        | 'stop'
        | 'external'
        | 'close'
        | 'close-tab'
        | 'activate'
        | 'hide',
      key?: string,
    ): Promise<{
      ok?: boolean;
      state?: MagicPointerBrowserViewState;
      error?: string;
    }>;
    onBrowserViewState(
      callback: (state: MagicPointerBrowserViewState) => void,
    ): void;
    windowCommand(command: string): Promise<{
      ok?: boolean;
      version?: string;
      electron?: string;
      chrome?: string;
      error?: string;
    }>;
    updateStatus(): Promise<MagicPointerUpdateState>;
    checkForUpdates(): Promise<{ok?: boolean; reason?: string}>;
    onUpdateStatus(callback: (state: MagicPointerUpdateState) => void): void;
    conversations(): Promise<MagicPointerConversationSummary[]>;
    conversationStats(): Promise<MagicPointerHomeStats | null>;
    conversation(id: string): Promise<MagicPointerConversation | undefined>;
    branchConversation(
      id: string,
      turnIndex: number,
    ): Promise<{
      ok?: boolean;
      conversation?: MagicPointerConversation;
      error?: string;
    }>;
    learnSend(payload: {
      conversationId: string;
      branchId?: string;
      parentBranchId?: string | null;
      parentTurnIndex?: number;
      surface?: 'side' | 'inline';
      anchor?: MagicPointerLearnAnchor;
      kind?: MagicPointerLearnBranch['kind'];
      question: string;
      lemmaRefs?: MagicPointerLearnLemmaRef[];
      requestId?: string;
      effort?: string;
    }): Promise<Record<string, any>>;
    learnStop(payload: {
      branchId?: string;
      requestId?: string;
    }): Promise<Record<string, any>>;
    learnPatch(payload: Record<string, unknown>): Promise<Record<string, any>>;
    onLearnProgress(cb: (payload: MagicPointerLearnProgress) => void): void;
    sendConversation(
      request: MagicPointerConversationSend,
    ): Promise<Record<string, any>>;
    respondConversation(
      payload: MagicPointerInputResponse,
    ): Promise<Record<string, any>>;
    stopSubagent(payload: {
      conversationId: string;
      subagentId: string;
    }): Promise<{
      ok?: boolean;
      error?: string;
      sessionId?: string;
      turn?: number;
    }>;
    stopWorkflow(payload: {
      conversationId: string;
      runId: string;
    }): Promise<{ok?: boolean; error?: string}>;
    pickWorkspace(): Promise<{
      ok?: boolean;
      canceled?: boolean;
      path?: string;
      error?: string;
    }>;
    exportConversation(id: string): Promise<{
      ok?: boolean;
      canceled?: boolean;
      path?: string;
      error?: string;
    }>;
    renameConversation(
      id: string,
      title: string,
    ): Promise<{ok?: boolean; title?: string; error?: string}>;
    deleteConversation(id: string): Promise<{ok?: boolean; error?: string}>;
    setConversationProject(
      id: string,
      root: string,
    ): Promise<{
      ok?: boolean;
      conversation?: MagicPointerConversation;
      error?: string;
    }>;
    setConversationModel(
      id: string,
      selection: MagicPointerModelSelection,
    ): Promise<MagicPointerModelSelectionResult>;
    setConversationPermission(
      id: string,
      preset: MagicPointerPermissionPreset,
    ): Promise<MagicPointerPermissionSelectionResult>;
    suggestNextPrompt(turns: unknown, object?: unknown): Promise<string>;
    stopConversation(
      requestId: string,
    ): Promise<{ok?: boolean; sessionId?: string; error?: string}>;
    steerConversation(
      agentSessionId: string,
      input: string | MagicPointerTaskInput,
      sources?: Array<Record<string, unknown>>,
    ): Promise<{
      ok?: boolean;
      inputId?: string;
      status?: string;
      error?: string;
    }>;
    onConversationProgress(
      callback: (payload: MagicPointerConversationProgress) => void,
    ): void;
    models(refresh?: boolean): Promise<MagicPointerModelCatalog | null>;
    slashDirectory(): Promise<MagicPointerSlashDirectory | null>;
    selectModel(
      model: string,
      profileId?: string,
    ): Promise<{ok?: boolean; model?: string; error?: string}>;
    modelQuota(options?: {
      force?: boolean;
      selection?: MagicPointerModelSelection;
    }): Promise<MagicPointerQuotaResult>;
    timeline(): Promise<MagicPointerTimelineDay[]>;
    memories(): Promise<unknown[]>;
    artifacts(): Promise<unknown[]>;
    readArtifact(
      conversationId: string,
      artifactId: string,
      revision?: number,
    ): Promise<Record<string, any>>;
    restoreArtifact(
      conversationId: string,
      artifactId: string,
      revision: number,
      expectedRevision: number,
    ): Promise<Record<string, any>>;
    trackMaterial(
      payload: Record<string, unknown>,
    ): Promise<Record<string, any>>;
    editArtifact(payload: {
      conversationId: string;
      artifactId: string;
      expectedRevision: number;
      content: string;
      patchPayload?: Record<string, unknown> | null;
    }): Promise<Record<string, any>>;
    acceptArtifact(
      conversationId: string,
      artifactId: string,
      revision: number,
    ): Promise<Record<string, any>>;
    applyArtifact(
      conversationId: string,
      artifactId: string,
      revision: number,
    ): Promise<Record<string, any>>;
    undoArtifact(
      conversationId: string,
      artifactId: string,
      revision: number,
      confirmed: boolean,
    ): Promise<Record<string, any>>;
    recovery(payload: Record<string, unknown>): Promise<Record<string, any>>;
    pairFigma(conversationId: string): Promise<Record<string, any>>;
    figmaStatus(conversationId: string): Promise<Record<string, any>>;
    disconnectFigma(
      conversationId: string,
      documentSessionId: string,
    ): Promise<Record<string, any>>;
    inspectFigmaSelection(
      conversationId: string,
      documentSessionId?: string,
    ): Promise<Record<string, any>>;
    exportFigmaPreview(
      conversationId: string,
      documentSessionId: string,
      nodeId: string,
    ): Promise<Record<string, any>>;
    stash(): Promise<MagicPointerStashEntry[]>;
    searchStash(
      query?: string,
      category?: string,
    ): Promise<MagicPointerStashEntry[]>;
    addStashNote(text: string, category?: string): Promise<Record<string, any>>;
    addStashFiles(): Promise<Record<string, any>>;
    openStashEntry(id: string): Promise<Record<string, any>>;
    updateStashCategory(
      id: string,
      category: string,
    ): Promise<Record<string, any>>;
    removeStashEntry(id: string): Promise<Record<string, any>>;
    describeStashImage(src: string): Promise<string | null | undefined>;
    learn: {
      listCourses(): Promise<Record<string, any>>;
      getCourse(payload?: {
        courseId?: string;
        activate?: boolean;
      }): Promise<Record<string, any>>;
      annotate(payload: {
        courseId?: string;
        mark?: Record<string, unknown>;
        type?: string;
        fb?: string;
        quote?: string;
        section?: string;
        note?: string;
      }): Promise<Record<string, any>>;
      promoteLemma(payload: {
        courseId?: string;
        title?: string;
        quote?: string;
        insight?: string;
        section?: string;
      }): Promise<Record<string, any>>;
      recordCheckin(payload: {
        courseId?: string;
        question: string;
        selectedIndex?: number | null;
        selectedLabel: string;
        unsure?: boolean;
        reasoningNote?: string;
        nodeId?: string;
      }): Promise<Record<string, any>>;
      getGraph(payload?: {courseId?: string}): Promise<Record<string, any>>;
      runDream(payload?: {courseId?: string}): Promise<Record<string, any>>;
    };
    onChange(callback: (change?: MagicPointerConversationChange) => void): void;
  }
  const Data: MagicPointerDataApi;

  interface MagicPointerProjectEnvironment {
    ok?: boolean;
    root?: string;
    name?: string;
    isGit?: boolean;
    branch?: string;
    branches?: string[];
    upstream?: string;
    ahead?: number;
    behind?: number;
    changedFiles?: number;
    fileChanges?: Array<{
      path: string;
      status: string;
      staged: boolean;
      deletionBase?: 'head' | 'index';
    }>;
    addedLines?: number;
    deletedLines?: number;
    remoteUrl?: string;
    pullRequestUrl?: string;
    sources?: string[];
    error?: string;
  }

  interface MagicPointerBrowserViewState {
    url?: string;
    title?: string;
    loading?: boolean;
    canGoBack?: boolean;
    canGoForward?: boolean;
    error?: string;
    activeKey?: string;
    tabs?: Array<{
      id: string;
      key: string;
      kind: 'file' | 'browser';
      title: string;
      url: string;
      root?: string;
      relativePath?: string;
      active: boolean;
    }>;
  }

  interface MagicPointerOverlayApi {
    readFileDiff(reference: {beforePath: string | null; afterPath: string}): Promise<
      {ok: true; presentation: {kind: 'file_diff'; beforeText: string; afterText: string}} |
      {ok: false; error: string}
    >;
    ready(): void;
    gestureReady(token: unknown): void;
    hide(): void;
    done(payload: unknown): void;
    gestureStarted(token: unknown): void;
    gestureStroke(token: unknown, index: unknown): void;
    onShow(cb: (payload: Record<string, unknown>) => void): void;
    onHide(cb: () => void): void;
    onCursor(cb: (payload: Record<string, unknown>) => void): void;
    onAgentCursor(cb: (payload: Record<string, unknown>) => void): void;
    onGuidePoint(cb: (payload: Record<string, unknown>) => void): void;
    onElementGhosts(cb: (payload: Record<string, unknown>) => void): void;
    guideFinished(): void;
    onGestureInput(cb: (payload: Record<string, unknown>) => void): void;
    onGestureSubmit(cb: (payload: Record<string, unknown>) => void): void;
    syncHitRegions?(): void;
  }

  interface MagicPointerGestureCaptureApi {
    chainFinalizeDelay(options?: {
      deadlineAt?: unknown;
      idleMs?: unknown;
      now?: unknown;
    }): number;
    pointerContinuesGestureChain(
      previous: unknown,
      next: unknown,
      minimumDistance?: unknown,
    ): boolean;
    summarizeGesture(
      rawPoints: unknown,
      rawStrokes?: unknown,
      thresholds?: unknown,
    ): Record<string, unknown>;
  }
  var GestureCapture: MagicPointerGestureCaptureApi;

  interface MagicPointerSweepSample {
    x: number;
    y: number;
    progress: number;
  }
  interface MagicPointerSweepBounds {
    left: number;
    right: number;
    top: number;
    bottom: number;
  }
  interface MagicPointerSweepPath {
    mode: string;
    samples: MagicPointerSweepSample[];
    bodyHalfWidth: number;
    edgeFeather: number;
    tailSoftnessBoost: number;
    tailFloorOpacity: number;
    bounds: MagicPointerSweepBounds;
  }
  interface MagicPointerSweepProfile {
    color: readonly number[];
    opacity: number;
    edgeFeather: number;
  }
  interface MagicPointerSweepRenderer {
    resize(width: number, height: number, dpr?: number): void;
    clear(): void;
    render(entries: unknown, width?: number): void;
  }
  interface MagicPointerSweepVisualApi {
    SWEEP_STYLE: Record<string, unknown>;
    VERTEX_SHADER_SOURCE: string;
    FRAGMENT_SHADER_SOURCE: string;
    createSweepPathCache(): unknown;
    buildSdfPath(
      points: unknown,
      requestedWidth?: number,
      cache?: unknown,
    ): MagicPointerSweepPath | null;
    sweepProfile(progress: number): MagicPointerSweepProfile;
    buildSweepGeometry(
      points: unknown,
      requestedWidth?: number,
    ): MagicPointerSweepPath | null;
    buildSweepSegments(points: unknown, requestedWidth?: number): unknown[];
    buildSweepRibbon(
      points: unknown,
      requestedWidth?: number,
    ): MagicPointerSweepPath | null;
    SweepRenderer: new (canvas: HTMLCanvasElement) => MagicPointerSweepRenderer;
  }
  var MagicSweepVisual: MagicPointerSweepVisualApi;

  interface Window {
    magicPointer: MagicPointerOverlayApi;
    magicPointerDashboard: MagicPointerDashboardApi;
    magicPointerPanel: MagicPointerPanelApi;
    magicPointerCompanion?: MagicPointerCompanionApi;
    magicPointerOnboarding: MagicPointerOnboardingApi;
    magicPointerStage: MagicPointerStageApi;
  }

  function formatTime(ms: number | null | undefined): string;
  function dayLabel(ms: number | undefined): string;
  function renderSettings(): void;

  interface MagicPointerStageApi {
    respondInput?(
      payload: Omit<MagicPointerInputResponse, 'conversationId'> & {
        selectionSessionToken: string;
      },
    ): Promise<Record<string, any>>;
    listHistorySources?(): Promise<Array<{id: string; title?: string}>>;
    onConversationProgress?(
      callback: (payload: {
        requestId: string;
        conversationId?: string;
        turnIndex?: number;
        record: any;
      }) => void,
    ): (() => void) | void;
    openArtifact?(payload: {
      selectionSessionToken: string;
      artifactId: string;
    }): Promise<Record<string, any>>;
    openTask?(payload: {
      selectionSessionToken: string;
      fallbackToStudio?: boolean;
    }): Promise<{
      ok: boolean;
      error?: string;
      conversationId?: string | null;
    }>;
    saveToLearnNote?(payload: {
      selectionSessionToken?: string | null;
      quote?: string;
      note?: string;
      section?: string;
      saveToVault?: boolean;
    }): Promise<{
      ok: boolean;
      courseId?: string;
      courseTitle?: string;
      vaultPath?: string;
      error?: string;
    }>;
    handoffToLearn?(payload: {
      selectionSessionToken?: string | null;
      quote?: string;
      note?: string;
      section?: string;
      question?: string;
    }): Promise<{
      ok: boolean;
      courseId?: string;
      courseTitle?: string;
      error?: string;
    }>;
    ready(): void;
    reportState(payload: unknown): void;
    hidden(): void;
    dismiss(): void;
    retryActivation?(): void;
    triggerTourSteps?(steps: unknown[]): Promise<any>;
    submitSelectionCommand(payload: unknown): void;
    steerSelectionCommand(payload: unknown): Promise<any>;
    stopSelectionCommand(payload: unknown): Promise<any>;
    executeAction(payload: unknown): void;
    undoAction?(
      payload: Record<string, unknown>,
    ): Promise<Record<string, unknown>>;
    contextAction(payload: unknown): void;
    insertResultText(payload: unknown): void;
    expandPassage(payload: unknown): Promise<any>;
    pickElement(payload: unknown): Promise<any>;
    listAgentSessions(selectionSessionToken: unknown): Promise<any>;
    dispatchAgentPrompt(payload: unknown): Promise<any>;
    setMouseCapture(enabled: unknown, options?: unknown): void;
    onShow(cb: (payload: Record<string, unknown>) => void): void;
    onUpdate(cb: (payload: Record<string, unknown>) => void): void;
    onCardPatch(cb: (payload: MagicPointerCardPatchPayload) => void): void;
    onHide(cb: () => void): void;
    onPointerInput(cb: (payload: Record<string, unknown>) => void): void;
    onModelHealth(cb: (payload: Record<string, unknown>) => void): void;
  }

  var StageState: any;
  var StageAnchor: any;
  var StageSurfacePolicy: any;
  var StudioShell: any;
  var PersonalActivityView: any;
  var MagicPointerStageHitPolicy: any;
  var AnswerShapePolicy: any;
  var CaptureProofPolicy: any;
  var StageStretchPolicy: any;
  var StagePickPolicy: any;
  var StageTurnStream: any;
  var TaskSources: any;
  var TaskInputTransport: any;
  var StageChipsPolicy: any;
  var ClarificationChips: any;
}

/* exported Data, formatTime, dayLabel */

const bridge = (): MagicPointerDashboardApi | null =>
  window.magicPointerDashboard || null;
const hasBridge = () => Boolean(bridge()?.conversations);

// classic-script 全局 API，被 overlay/stage/settings 等以 global 方式消费。
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const Data: MagicPointerDataApi = {
  isLive: hasBridge,

  async projects(): Promise<MagicPointerProject[]> {
    if (!hasBridge()) {
      return [];
    }
    const projects = await bridge()!.projects?.list?.();
    return Array.isArray(projects) ? projects : [];
  },

  async updateProject(root: string, patch: MagicPointerProjectPatch) {
    const projects = bridge()?.projects;
    if (!projects?.update) {
      return {ok: false, error: 'Project settings are unavailable.'};
    }
    return projects.update(root, patch);
  },
  async addProjectDocuments(projectId: string, paths: string[]) {
    const projects = bridge()?.projects;
    return projects?.addDocuments
      ? projects.addDocuments(projectId, paths)
      : {ok: false, error: 'Project uploads are unavailable.'};
  },
  async addProjectText(projectId: string, input: MagicPointerProjectTextInput) {
    const projects = bridge()?.projects;
    return projects?.addText
      ? projects.addText(projectId, input)
      : {ok: false, error: 'Project text content is unavailable.'};
  },
  async removeProjectDocument(projectId: string, documentId: string) {
    const projects = bridge()?.projects;
    return projects?.removeDocument
      ? projects.removeDocument(projectId, documentId)
      : {ok: false, error: 'Project files are unavailable.'};
  },
  async readProjectMaterial(projectId: string, reference: MagicPointerProjectMaterialRef) {
    const projects = bridge()?.projects;
    return projects?.readMaterial
      ? projects.readMaterial(projectId, reference)
      : {ok: false, error: 'Project file preview is unavailable.'};
  },
  async openProjectMaterial(projectId: string, reference: MagicPointerProjectMaterialRef) {
    const projects = bridge()?.projects;
    return projects?.openMaterial
      ? projects.openMaterial(projectId, reference)
      : {ok: false, error: 'Project file opening is unavailable.'};
  },

  async createProject(input: {name: string; description?: string}) {
    const projects = bridge()?.projects;
    if (!projects?.create) {
      return {ok: false, error: 'Project creation is unavailable.'};
    }
    return projects.create(input);
  },

  async dashboardList(): Promise<Array<Record<string, any>>> {
    const dashboard = bridge()?.dashboard;
    if (!dashboard?.list) {
      return [];
    }
    const items = await dashboard.list();
    return Array.isArray(items) ? items : [];
  },

  async dashboardOpen(dashboardId: string): Promise<Record<string, any>> {
    const dashboard = bridge()?.dashboard;
    if (!dashboard?.open) {
      return {ok: false, error: 'Dashboards are unavailable.'};
    }
    return dashboard.open(dashboardId);
  },
  async dashboardTrace(payload) {
    const dashboard = bridge()?.dashboard;
    return dashboard?.trace ? dashboard.trace(payload) : {ok: false, error: 'Dashboard sources are unavailable.'};
  },
  async dashboardExportCsv(payload) {
    const dashboard = bridge()?.dashboard;
    return dashboard?.exportCsv ? dashboard.exportCsv(payload) : {ok: false, error: 'Dashboard export is unavailable.'};
  },

  async dashboardExportHtml(payload: {
    title: string;
    html: string;
    css: string;
  }): Promise<Record<string, any>> {
    const dashboard = bridge()?.dashboard;
    if (!dashboard?.exportHtml) {
      return {ok: false, error: 'Dashboard export is unavailable.'};
    }
    return dashboard.exportHtml(payload);
  },

  async openProject(): Promise<{
    ok?: boolean;
    canceled?: boolean;
    project?: MagicPointerProject;
    error?: string;
  }> {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.open) {
      return {ok: false, error: '打开项目通道不可用。'};
    }
    return projects.open();
  },

  async pickProjectFiles(
    projectRoot: string,
    kind: 'files' | 'folder' = 'files',
  ): Promise<{
    ok?: boolean;
    canceled?: boolean;
    paths?: string[];
    error?: string;
  }> {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.pickFiles) {
      return {ok: false, error: '附件通道不可用。'};
    }
    return projects.pickFiles(projectRoot, kind);
  },

  async projectTree(projectRoot: string, relativePath = '') {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.tree) {
      return {ok: false, error: '文件树通道不可用。'};
    }
    return projects.tree(projectRoot, relativePath);
  },

  async prepareDeletedProjectFile(
    projectRoot: string,
    relativePath: string,
    base: 'head' | 'index',
  ) {
    const projects = bridge()?.projects;
    return projects?.prepareDeletedFile
      ? projects.prepareDeletedFile(projectRoot, relativePath, base)
      : {ok: false, error: '文件读取通道不可用。'};
  },

  async readProjectFile(projectRoot: string, relativePath: string) {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.readFile) {
      return {ok: false, error: '文件读取通道不可用。'};
    }
    return projects.readFile(projectRoot, relativePath);
  },

  async startProjectTerminal(projectRoot: string, relativePath = '') {
    const projects = bridge()?.projects;
    return projects?.startTerminal
      ? projects.startTerminal(projectRoot, relativePath)
      : {ok: false, error: '终端不可用。'};
  },

  async writeProjectTerminal(input: string) {
    const projects = bridge()?.projects;
    return projects?.writeTerminal
      ? projects.writeTerminal(input)
      : {ok: false, error: '终端不可用。'};
  },

  async stopProjectTerminal() {
    const projects = bridge()?.projects;
    return projects?.stopTerminal
      ? projects.stopTerminal()
      : {ok: false, error: '终端不可用。'};
  },

  onProjectTerminalEvent(callback: (event: MagicPointerTerminalEvent) => void) {
    bridge()?.projects?.onTerminalEvent?.(callback);
  },

  async openProjectPath(projectRoot: string, relativePath: string) {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.openPath) {
      return {ok: false, error: '文件打开通道不可用。'};
    }
    return projects.openPath(projectRoot, relativePath);
  },

  async openProjectUrl(url: string) {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.openUrl) {
      return {ok: false, error: '浏览器通道不可用。'};
    }
    return projects.openUrl(url);
  },

  async projectEnvironment(
    projectRoot: string,
    conversationId?: string | null,
  ) {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.environment) {
      return {ok: false, error: '项目环境通道不可用。'};
    }
    return projects.environment(projectRoot, conversationId);
  },

  async projectWorktree(payload: {
    action: 'create' | 'remove' | 'checkout';
    projectRoot: string;
    conversationId?: string;
    path?: string;
    baseBranch?: string;
    previousBranch?: string;
  }) {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.worktree) {
      return {ok: false, error: 'worktree 通道不可用。'};
    }
    return projects.worktree(payload);
  },

  async showProjectContextMenu(
    projectRoot: string,
    relativePath: string,
    kind: 'directory' | 'file',
  ) {
    const projects = bridge()?.projects;
    if (!hasBridge() || !projects?.contextMenu) {
      return {ok: false, error: '文件操作菜单不可用。'};
    }
    return projects.contextMenu(projectRoot, relativePath, kind);
  },

  async openBrowserView(
    url: string,
    bounds: {x: number; y: number; width: number; height: number},
    projectRoot?: string,
    relativePath?: string,
    resourceKey?: string,
  ) {
    const browserView = bridge()?.browserView;
    if (!hasBridge() || !browserView?.open) {
      return {ok: false, error: '内置浏览器不可用。'};
    }
    return browserView.open(
      url,
      bounds,
      projectRoot,
      relativePath,
      resourceKey,
    );
  },

  async resizeBrowserView(bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) {
    const browserView = bridge()?.browserView;
    if (!hasBridge() || !browserView?.resize) {
      return {ok: false, error: '内置浏览器不可用。'};
    }
    return browserView.resize(bounds);
  },

  async browserViewCommand(
    command:
      | 'back'
      | 'forward'
      | 'reload'
      | 'stop'
      | 'external'
      | 'close'
      | 'close-tab'
      | 'activate'
      | 'hide',
    key = '',
  ) {
    const browserView = bridge()?.browserView;
    if (!hasBridge() || !browserView?.command) {
      return {ok: false, error: '内置浏览器不可用。'};
    }
    return browserView.command(command, key);
  },

  onBrowserViewState(callback: (state: MagicPointerBrowserViewState) => void) {
    bridge()?.browserView?.onState?.(callback);
  },

  async windowCommand(command: string) {
    const controls = bridge()?.windowControls;
    if (!hasBridge() || !controls?.command) {
      return {ok: false, error: '窗口命令通道不可用。'};
    }
    return controls.command(command);
  },

  async updateStatus(): Promise<MagicPointerUpdateState> {
    const updates = bridge()?.updates;
    if (!hasBridge() || !updates?.status) {
      return {state: 'unsupported'};
    }
    try {
      const state = await updates.status();
      return state && typeof state === 'object'
        ? state
        : {state: 'unsupported'};
    } catch {
      return {state: 'error', message: '暂时无法读取更新状态。'};
    }
  },

  async checkForUpdates(): Promise<{ok?: boolean; reason?: string}> {
    const updates = bridge()?.updates;
    if (!hasBridge() || !updates?.check) {
      return {ok: false, reason: 'update_channel_unavailable'};
    }
    try {
      return await updates.check();
    } catch {
      return {ok: false, reason: 'update_check_failed'};
    }
  },

  onUpdateStatus(callback: (state: MagicPointerUpdateState) => void): void {
    bridge()?.updates?.onStatus?.(callback);
  },

  async conversations(): Promise<MagicPointerConversationSummary[]> {
    if (!hasBridge()) {
      return [];
    }
    const list = await bridge()!.conversations.list();
    return Array.isArray(list) ? list : [];
  },

  async conversationStats(): Promise<MagicPointerHomeStats | null> {
    if (!hasBridge() || !bridge()!.conversations.stats) {
      return null;
    }
    try {
      return await bridge()!.conversations.stats!();
    } catch {
      return null;
    }
  },

  async conversation(
    id: string,
  ): Promise<MagicPointerConversation | undefined> {
    if (!hasBridge()) {
      return undefined;
    }
    return bridge()!.conversations.get(id);
  },

  async branchConversation(
    id: string,
    turnIndex: number,
  ): Promise<{
    ok?: boolean;
    conversation?: MagicPointerConversation;
    error?: string;
  }> {
    if (!hasBridge() || !bridge()!.conversations.branch) {
      return {ok: false, error: '分支通道不可用。'};
    }
    return bridge()!.conversations.branch!({id, turnIndex});
  },

  async learnSend(payload: {
    conversationId: string;
    branchId?: string;
    parentBranchId?: string | null;
    parentTurnIndex?: number;
    surface?: 'side' | 'inline';
    anchor?: MagicPointerLearnAnchor;
    kind?: MagicPointerLearnBranch['kind'];
    question: string;
    lemmaRefs?: MagicPointerLearnLemmaRef[];
    requestId?: string;
    effort?: string;
  }): Promise<Record<string, any>> {
    if (!hasBridge() || !bridge()!.conversations.learnSend) {
      return {ok: false, error: '分支追问通道不可用。'};
    }
    return bridge()!.conversations.learnSend!({
      ...payload,
      effort: payload.effort || 'high',
    });
  },

  async learnStop(payload: {
    branchId?: string;
    requestId?: string;
  }): Promise<Record<string, any>> {
    if (!hasBridge() || !bridge()!.conversations.learnStop) {
      return {ok: false, error: '分支停止通道不可用。'};
    }
    return bridge()!.conversations.learnStop!(payload);
  },

  async learnPatch(
    payload: Record<string, unknown>,
  ): Promise<Record<string, any>> {
    if (!hasBridge() || !bridge()!.conversations.learnPatch) {
      return {ok: false, error: '分支保存通道不可用。'};
    }
    return bridge()!.conversations.learnPatch!(payload);
  },

  onLearnProgress(cb: (payload: MagicPointerLearnProgress) => void) {
    bridge()?.conversations?.onLearnProgress?.(cb);
  },

  async sendConversation(
    request: MagicPointerConversationSend,
  ): Promise<Record<string, any>> {
    if (!hasBridge()) {
      return {ok: false, error: '请在 Magic Pointer 应用里发送。'};
    }
    return bridge()!.conversations.send({
      ...request,
      attachments: request.attachments || [],
      effort: request.effort || 'high',
    });
  },

  async pickWorkspace(): Promise<{
    ok?: boolean;
    canceled?: boolean;
    path?: string;
    error?: string;
  }> {
    if (!hasBridge() || !bridge()!.conversations.pickWorkspace) {
      return {ok: false, error: '选择工作区通道不可用。'};
    }
    return bridge()!.conversations.pickWorkspace!();
  },

  async exportConversation(id: string): Promise<{
    ok?: boolean;
    canceled?: boolean;
    path?: string;
    error?: string;
  }> {
    if (!hasBridge() || !bridge()!.conversations.export) {
      return {ok: false, error: '导出通道不可用。'};
    }
    return bridge()!.conversations.export!(id);
  },

  async renameConversation(
    id: string,
    title: string,
  ): Promise<{ok?: boolean; title?: string; error?: string}> {
    if (!hasBridge() || !bridge()!.conversations.rename) {
      return {ok: false, error: '重命名通道不可用。'};
    }
    return bridge()!.conversations.rename!({id, title});
  },

  async deleteConversation(
    id: string,
  ): Promise<{ok?: boolean; error?: string}> {
    if (!hasBridge() || !bridge()!.conversations.delete) {
      return {ok: false, error: '删除通道不可用。'};
    }
    const result = await bridge()!.conversations.delete!(id);
    if (result.ok === true) {
      globalThis.OpenUIHost?.clearConversation(id);
    }
    return result;
  },

  async respondConversation(
    payload: MagicPointerInputResponse,
  ): Promise<Record<string, any>> {
    const respond = bridge()?.conversations?.respond;
    return respond
      ? respond(payload)
      : {ok: false, accepted: false, error: '任务回答通道不可用。'};
  },
  async stopSubagent(payload: {
    conversationId: string;
    subagentId: string;
  }): Promise<{
    ok?: boolean;
    error?: string;
    sessionId?: string;
    turn?: number;
  }> {
    const stop = bridge()?.conversations?.stopSubagent;
    return stop ? stop(payload) : {ok: false, error: '子任务停止通道不可用。'};
  },
  async stopWorkflow(payload: {
    conversationId: string;
    runId: string;
  }): Promise<{ok?: boolean; error?: string}> {
    const stop = bridge()?.conversations?.stopWorkflow;
    return stop ? stop(payload) : {ok: false, error: '工作流停止通道不可用。'};
  },
  async subagents(payload: {conversationId: string}): Promise<{
    ok?: boolean;
    tasks?: Array<Record<string, any>>;
    error?: string;
  }> {
    const read = bridge()?.conversations?.subagents;
    return read ? read(payload) : {ok: true, tasks: []};
  },
  async respondSubagent(
    payload: Record<string, unknown>,
  ): Promise<Record<string, any>> {
    const respond = bridge()?.conversations?.respondSubagent;
    return respond
      ? respond(payload)
      : {ok: false, error: '子任务审批通道不可用。'};
  },
  async setConversationProject(
    id: string,
    root: string,
  ): Promise<{
    ok?: boolean;
    conversation?: MagicPointerConversation;
    error?: string;
  }> {
    const api = bridge()?.conversations;
    if (!api?.setProject) {
      return {ok: false, error: '项目切换通道不可用。'};
    }
    return api.setProject(id, root);
  },
  async setConversationModel(
    id: string,
    selection: MagicPointerModelSelection,
  ): Promise<MagicPointerModelSelectionResult> {
    const select = bridge()?.conversations?.setModel;
    if (!select) {
      return {ok: false, error: 'Conversation model selection is unavailable.'};
    }
    try {
      return await select(id, selection);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async setConversationPermission(
    id: string,
    preset: MagicPointerPermissionPreset,
  ): Promise<MagicPointerPermissionSelectionResult> {
    const select = bridge()?.conversations?.setPermission;
    if (!select) {
      return {
        ok: false,
        error: 'Conversation permission selection is unavailable.',
      };
    }
    try {
      return await select(id, preset);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async suggestNextPrompt(
    turns: unknown,
    object: unknown = {},
  ): Promise<string> {
    if (!hasBridge() || !bridge()!.conversations.suggest) {
      return '';
    }
    try {
      const result = await bridge()!.conversations.suggest!({turns, object});
      return result?.ok === true ? String(result.suggestion || '') : '';
    } catch {
      return '';
    }
  },

  async stopConversation(
    requestId: string,
  ): Promise<{ok?: boolean; sessionId?: string; error?: string}> {
    if (!hasBridge()) {
      return {ok: false, error: '停止通道不可用。'};
    }
    return bridge()!.conversations.stop!(requestId);
  },

  async steerConversation(
    agentSessionId: string,
    input: string | MagicPointerTaskInput,
    sources: Array<Record<string, unknown>> = [],
  ): Promise<{
    ok?: boolean;
    inputId?: string;
    status?: string;
    error?: string;
  }> {
    if (!hasBridge()) {
      return {ok: false, error: '插话通道不可用。'};
    }
    return bridge()!.conversations.steer!({
      agentSessionId,
      ...(typeof input === 'string'
        ? {text: input}
        : {taskInput: input, sources}),
    });
  },

  onConversationProgress(
    callback: (payload: MagicPointerConversationProgress) => void,
  ): void {
    bridge()?.conversations?.onProgress?.(callback);
  },

  async models(refresh = false): Promise<MagicPointerModelCatalog | null> {
    if (!hasBridge()) {
      return null;
    }
    try {
      const response = await bridge()!.modelsCatalog?.({refresh});
      return response?.ok ? (response.catalog ?? null) : null;
    } catch {
      return null;
    }
  },

  async slashDirectory(): Promise<MagicPointerSlashDirectory | null> {
    if (!hasBridge()) {
      return null;
    }
    try {
      const response = (await bridge()!.slashDirectory?.()) as
        MagicPointerSlashDirectory | {ok?: boolean; error?: string} | undefined;
      if (!response || (response as {ok?: boolean}).ok === false) {
        return null;
      }
      return response as MagicPointerSlashDirectory;
    } catch {
      return null;
    }
  },

  async selectModel(
    model: string,
    profileId?: string,
  ): Promise<{ok?: boolean; model?: string; error?: string}> {
    if (!hasBridge()) {
      return {ok: false, error: '请在 Magic Pointer 应用里切换。'};
    }
    try {
      return (
        (await bridge()!.selectModel?.(model, profileId)) || {
          ok: false,
          error: '模型切换通道不可用。',
        }
      );
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async modelQuota(
    options: {force?: boolean; selection?: MagicPointerModelSelection} = {},
  ): Promise<MagicPointerQuotaResult> {
    if (!hasBridge()) {
      return {report: null, error: '配额通道不可用。'};
    }
    try {
      const response = await bridge()!.modelQuota?.({
        force: options.force === true,
        selection: options.selection,
      });
      if (!response?.ok) {
        return {
          report: null,
          error: String(response?.error || '配额读取失败。'),
        };
      }
      return {report: response.quota ?? null, error: ''};
    } catch (error) {
      return {
        report: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async timeline(): Promise<MagicPointerTimelineDay[]> {
    if (!hasBridge()) {
      return [];
    }
    const days = await bridge()!.conversations.timeline();
    return Array.isArray(days) ? days : [];
  },

  async memories(): Promise<unknown[]> {
    if (!hasBridge()) {
      return [];
    }
    const list = await bridge()!.conversations.memories();
    return Array.isArray(list) ? list : [];
  },

  async artifacts(): Promise<unknown[]> {
    if (!hasBridge()) {
      return [];
    }
    const list = await bridge()!.conversations.artifacts();
    return Array.isArray(list) ? list : [];
  },

  async trackMaterial(
    payload: Record<string, unknown>,
  ): Promise<Record<string, any>> {
    const trackers = bridge()?.contextTrackers;
    if (!trackers) {
      return {ok: false, error: '材料关注通道不可用。'};
    }
    return trackers.material(payload);
  },

  async readArtifact(
    conversationId: string,
    artifactId: string,
    revision?: number,
  ): Promise<Record<string, any>> {
    const artifacts = bridge()?.artifacts;
    if (!hasBridge() || !artifacts?.read) {
      return {ok: false, error: '产物读取通道不可用。'};
    }
    return artifacts.read({conversationId, artifactId, revision});
  },
  async restoreArtifact(
    conversationId,
    artifactId,
    revision,
    expectedRevision,
  ) {
    const restore = bridge()?.artifacts?.restore;
    return restore
      ? restore({conversationId, artifactId, revision, expectedRevision})
      : {ok: false, error: 'Artifact restore is unavailable.'};
  },
  async undoArtifact(
    conversationId: string,
    artifactId: string,
    revision: number,
    confirmed: boolean,
  ): Promise<Record<string, any>> {
    const undo = bridge()?.artifacts?.undo;
    return undo
      ? undo({conversationId, artifactId, revision, confirmed})
      : {ok: false, error: '撤销通道不可用。'};
  },
  async recovery(
    payload: Record<string, unknown>,
  ): Promise<Record<string, any>> {
    const recovery = bridge()?.conversations?.recovery;
    return recovery
      ? recovery(payload)
      : {ok: false, error: '恢复通道不可用。'};
  },

  async editArtifact(payload): Promise<Record<string, any>> {
    const artifacts = bridge()?.artifacts;
    if (!hasBridge() || !artifacts?.edit) {
      return {ok: false, error: '产物编辑通道不可用。'};
    }
    return artifacts.edit(payload);
  },

  async acceptArtifact(
    conversationId: string,
    artifactId: string,
    revision: number,
  ): Promise<Record<string, any>> {
    const artifacts = bridge()?.artifacts;
    if (!hasBridge() || !artifacts?.accept) {
      return {ok: false, error: '产物批准通道不可用。'};
    }
    return artifacts.accept({conversationId, artifactId, revision});
  },

  async applyArtifact(
    conversationId: string,
    artifactId: string,
    revision: number,
  ): Promise<Record<string, any>> {
    const artifacts = bridge()?.artifacts;
    if (!hasBridge() || !artifacts?.apply) {
      return {ok: false, error: '产物应用通道不可用。'};
    }
    return artifacts.apply({conversationId, artifactId, revision});
  },

  async pairFigma(conversationId: string): Promise<Record<string, any>> {
    const figma = bridge()?.figma;
    if (!hasBridge() || !figma?.pair) {
      return {ok: false, error: 'Figma 配对通道不可用。'};
    }
    return figma.pair(conversationId);
  },

  async figmaStatus(conversationId: string): Promise<Record<string, any>> {
    const figma = bridge()?.figma;
    if (!hasBridge() || !figma?.status) {
      return {ok: false, error: 'Figma 状态通道不可用。'};
    }
    return figma.status(conversationId);
  },

  async disconnectFigma(
    conversationId: string,
    documentSessionId: string,
  ): Promise<Record<string, any>> {
    const figma = bridge()?.figma;
    if (!hasBridge() || !figma?.disconnect) {
      return {ok: false, error: 'Figma 断开通道不可用。'};
    }
    return figma.disconnect(conversationId, documentSessionId);
  },

  async inspectFigmaSelection(
    conversationId: string,
    documentSessionId?: string,
  ): Promise<Record<string, any>> {
    const figma = bridge()?.figma;
    if (!hasBridge() || !figma?.inspectSelection) {
      return {ok: false, error: 'Figma 选区读取通道不可用。'};
    }
    return figma.inspectSelection(conversationId, documentSessionId);
  },

  async exportFigmaPreview(
    conversationId: string,
    documentSessionId: string,
    nodeId: string,
  ): Promise<Record<string, any>> {
    const figma = bridge()?.figma;
    if (!hasBridge() || !figma?.exportPreview) {
      return {ok: false, error: 'Figma 节点预览通道不可用。'};
    }
    return figma.exportPreview(conversationId, documentSessionId, nodeId);
  },

  async stash(): Promise<MagicPointerStashEntry[]> {
    if (!bridge()?.stash) {
      return [];
    }
    const bursts = await bridge()!.stash.list();
    if (!Array.isArray(bursts) || !bursts.length) {
      return [];
    }
    return bursts.map((b: MagicPointerStashBurst) => ({
      id: b.id,
      title: b.items![0]?.desc || b.app || '一组',
      app: b.app || '',
      icon: 'ic-window',
      time: formatTime(b.capturedAt),
      kind: b.kind || '素材',
      items: b.items!.map(e => ({
        t: e.media === 'text' ? 'note' : 'shot',
        w: 180,
        h: 120,
        desc: e.desc,
        src: e.absPath,
        text: e.text || '',
        media: e.media || 'image',
        summary: e.summary || '',
        id: e.id,
        capturedAt: e.capturedAt,
        locator: e.locator,
        originalArtifactPath: e.originalArtifactPath,
        sourceId: e.sourceId,
        sourceTimeMs: e.sourceTimeMs,
        userCategory: e.userCategory,
      })),
    }));
  },

  async searchStash(
    query = '',
    category = '',
  ): Promise<MagicPointerStashEntry[]> {
    const stash = bridge()?.stash;
    if (!hasBridge() || !stash?.search) {
      return [];
    }
    const entries = await stash.search({query, category, limit: 200});
    if (!Array.isArray(entries)) {
      return [];
    }
    return entries.map((entry, index) => ({
      id: String(entry.id || `search-${index}`),
      title: String(
        entry.desc || entry.summary || entry.originalArtifactPath || '收藏材料',
      ),
      app: String(entry.app || ''),
      icon: 'ic-window',
      time: formatTime(entry.capturedAt),
      kind: String(entry.userCategory || entry.kind || '素材'),
      items: [
        {
          t: entry.media === 'text' ? 'note' : 'shot',
          w: 180,
          h: 120,
          desc: entry.desc,
          src: entry.absPath,
          text: entry.text || '',
          media: entry.media || 'file',
          summary: entry.summary || '',
          id: entry.id,
          capturedAt: entry.capturedAt,
          locator: entry.locator,
          originalArtifactPath: entry.originalArtifactPath,
          sourceId: entry.sourceId,
          sourceTimeMs: entry.sourceTimeMs,
          userCategory: entry.userCategory,
        },
      ],
    }));
  },

  async addStashNote(
    text: string,
    category = '笔记',
  ): Promise<Record<string, any>> {
    const stash = bridge()?.stash;
    if (!hasBridge() || !stash?.addNote) {
      return {ok: false, error: '收藏通道不可用。'};
    }
    return stash.addNote({text, summary: text, userCategory: category});
  },

  async addStashFiles(): Promise<Record<string, any>> {
    const stash = bridge()?.stash;
    if (!hasBridge() || !stash?.addFiles) {
      return {ok: false, error: '收藏通道不可用。'};
    }
    return stash.addFiles();
  },

  async openStashEntry(id: string): Promise<Record<string, any>> {
    const stash = bridge()?.stash;
    if (!hasBridge() || !stash?.open) {
      return {ok: false, error: '来源打开通道不可用。'};
    }
    return stash.open(id);
  },

  async updateStashCategory(
    id: string,
    category: string,
  ): Promise<Record<string, any>> {
    const stash = bridge()?.stash;
    if (!hasBridge() || !stash?.updateCategory) {
      return {ok: false, error: '分类修改通道不可用。'};
    }
    return stash.updateCategory(id, category);
  },

  async removeStashEntry(id: string): Promise<Record<string, any>> {
    const stash = bridge()?.stash;
    if (!hasBridge() || !stash?.remove) {
      return {ok: false, error: '收藏删除通道不可用。'};
    }
    return stash.remove(id);
  },

  async describeStashImage(src: string): Promise<string | null | undefined> {
    if (!bridge()?.stash?.describe) {
      return null;
    }
    try {
      const result = await bridge()!.stash.describe!(src);
      return result?.ok ? result.summary : null;
    } catch (_error) {
      return null;
    }
  },

  async dashboardRunSql(payload: {
    dashboardId: string;
    chartId: string;
    sql: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.dashboard?.runSql;
    if (!fn) {
      return {ok: false, error: 'Dashboard SQL bridge unavailable.'};
    }
    return fn(payload);
  },

  async dashboardExportInteractive(payload: {
    dashboardId: string;
    title?: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.dashboard?.exportInteractiveHtml;
    if (!fn) {
      return {ok: false, error: 'Dashboard interactive export unavailable.'};
    }
    return fn(payload);
  },

  async dashboardExportChartCsv(payload: {
    dashboardId: string;
    chartId: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.dashboard?.exportChartCsv;
    if (!fn) {
      return {ok: false, error: 'Dashboard chart CSV export unavailable.'};
    }
    return fn(payload);
  },

  async dashboardRemix(payload: {
    dashboardId: string;
    format: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.dashboard?.remix;
    if (!fn) {
      return {ok: false, error: 'Dashboard remix unavailable.'};
    }
    return fn(payload);
  },

  async dashboardCreateSample(): Promise<Record<string, any>> {
    const fn = bridge()?.dashboard?.createSample;
    if (!fn) {
      return {ok: false, error: 'Dashboard sample bridge unavailable.'};
    }
    return fn();
  },

  async designList(): Promise<Record<string, any>> {
    const fn = bridge()?.design?.list;
    if (!fn) {
      return {ok: true, canvases: []};
    }
    return fn();
  },

  async designRead(slug: string): Promise<Record<string, any>> {
    const fn = bridge()?.design?.read;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(slug);
  },

  async designInit(payload: {
    slug?: string;
    title: string;
    pages?: Array<{id: string; name: string}>;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.design?.init;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(payload);
  },

  async designUpsertBoard(payload: {
    slug: string;
    file: string;
    html: string;
    title?: string;
    w?: number;
    h?: number;
    x?: number;
    y?: number;
    page?: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.design?.upsertBoard;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(payload);
  },

  async designSaveFile(payload: {
    slug: string;
    file: string;
    content: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.design?.saveFile;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(payload);
  },

  async designImportAsset(payload: {
    slug: string;
    sourcePath?: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.design?.importAsset;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(payload);
  },

  async designCheck(slug: string): Promise<Record<string, any>> {
    const fn = bridge()?.design?.check;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(slug);
  },

  async designGenerateBrand(payload: {
    slug: string;
    seed: Record<string, unknown>;
    install?: boolean;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.design?.generateBrand;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(payload);
  },

  async designExport(payload: {
    slug: string;
    format: string;
    boardFile?: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.design?.export;
    if (!fn) {
      return {ok: false, error: 'Design bridge unavailable.'};
    }
    return fn(payload);
  },

  onDesignChanged(cb: (payload?: Record<string, any>) => void): () => void {
    const fn = bridge()?.design?.onChanged;
    if (!fn) {
      return () => {};
    }
    return fn(cb);
  },

  async projectsMaGetOverviewState(payload: {
    projectId: string;
    projectRoot?: string;
  }): Promise<{
    ok?: boolean;
    state?: ProjectsMaOverviewState;
    error?: string;
    [key: string]: any;
  }> {
    const fn = bridge()?.projectsMa?.getOverviewState;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaSidebarBadges(): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.getSidebarBadges;
    if (!fn) {
      return {ok: true, badges: {}};
    }
    return fn();
  },

  async projectsMaSendGoal(payload: {
    projectId: string;
    projectRoot?: string;
    text: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.sendGoal;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaStartThread(payload: {
    projectId: string;
    projectRoot?: string;
    title?: string;
    prompt: string;
    useWorktree?: boolean;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.startThread;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaMessageThread(payload: {
    projectId: string;
    threadId: string;
    text: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.messageThread;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaResolveThread(payload: {
    projectId: string;
    threadId: string;
    resolved: boolean;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.resolveThread;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaRemindThread(payload: {
    projectId: string;
    threadId: string;
    remindAt: number;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.remindThread;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaAnswerDecision(payload: {
    projectId: string;
    decisionId: string;
    optionIndex: number;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.answerDecision;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaWithdrawDecision(payload: {
    projectId: string;
    decisionId: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.withdrawDecision;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaReadFile(payload: {
    projectId: string;
    path: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.readFile;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaWriteFile(payload: {
    projectId: string;
    path: string;
    content: string;
    overwrite?: boolean;
    keepBoth?: boolean;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.writeFile;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaDeleteFile(payload: {
    projectId: string;
    path: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.deleteFile;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaReadMemory(payload: {
    projectId: string;
    path?: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.readMemory;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaWriteMemory(payload: {
    projectId: string;
    path: string;
    content: string;
    expectedSha256: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.writeMemory;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaUpdateSections(payload: {
    projectId: string;
    hiddenIds?: string[];
    order?: string[];
    expectedVersion: number;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.updateSections;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaDismissRecap(payload: {
    projectId: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.dismissRecap;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaTogglePinArtifact(payload: {
    projectId: string;
    artifactId: string;
    pinned: boolean;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.togglePinArtifact;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaInspectDiff(payload: {
    projectId: string;
    threadId: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.inspectDiff;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaMergeWorktree(payload: {
    projectId: string;
    threadId: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.mergeWorktree;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaDiscardThread(payload: {
    projectId: string;
    threadId: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.discardThread;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaUpdateConfig(payload: {
    projectId: string;
    projectRoot?: string;
    patch?: Record<string, unknown>;
    config?: Record<string, unknown>;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.updateConfig;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  async projectsMaStopRun(payload: {
    projectId: string;
    threadId?: string;
  }): Promise<Record<string, any>> {
    const fn = bridge()?.projectsMa?.stopRun;
    if (!fn) {
      return {ok: false, error: 'Projects multi-agent bridge unavailable.'};
    }
    return fn(payload);
  },

  onProjectsMaEvent(cb: (payload?: ProjectsMaEvent) => void): () => void {
    const fn = bridge()?.projectsMa?.onEvent;
    if (!fn) {
      return () => {};
    }
    return fn(cb);
  },

  learn: {
    async listCourses(): Promise<Record<string, any>> {
      const fn = bridge()?.learn?.listCourses;
      if (!fn) {
        return {ok: false, courses: [], activeCourseId: '', activeCourse: null};
      }
      return fn();
    },
    async getCourse(payload?: {
      courseId?: string;
      activate?: boolean;
    }): Promise<Record<string, any>> {
      const fn = bridge()?.learn?.getCourse;
      if (!fn) {
        return {ok: false, course: null};
      }
      return fn(payload || {});
    },
    async annotate(payload: {
      courseId?: string;
      mark?: Record<string, unknown>;
      type?: string;
      fb?: string;
      quote?: string;
      section?: string;
      note?: string;
    }): Promise<Record<string, any>> {
      const fn = bridge()?.learn?.annotate;
      if (!fn) {
        return {ok: false, course: null};
      }
      return fn(payload);
    },
    async promoteLemma(payload: {
      courseId?: string;
      title?: string;
      quote?: string;
      insight?: string;
      section?: string;
    }): Promise<Record<string, any>> {
      const fn = bridge()?.learn?.promoteLemma;
      if (!fn) {
        return {ok: false, course: null};
      }
      return fn(payload);
    },
    async recordCheckin(payload: {
      courseId?: string;
      question: string;
      selectedIndex?: number | null;
      selectedLabel: string;
      unsure?: boolean;
      reasoningNote?: string;
      nodeId?: string;
    }): Promise<Record<string, any>> {
      const fn = bridge()?.learn?.recordCheckin;
      if (!fn) {
        return {ok: false, course: null};
      }
      return fn(payload);
    },
    async getGraph(payload?: {courseId?: string}): Promise<Record<string, any>> {
      const fn = bridge()?.learn?.getGraph;
      if (!fn) {
        return {ok: false, graph: null};
      }
      return fn(payload || {});
    },
    async runDream(payload?: {courseId?: string}): Promise<Record<string, any>> {
      const fn = bridge()?.learn?.runDream;
      if (!fn) {
        return {ok: false, dream: null, course: null};
      }
      return fn(payload || {});
    },
  },

  onChange(callback: (change?: MagicPointerConversationChange) => void) {
    bridge()?.conversations?.onTurn?.(change => callback(change));
    bridge()?.stash?.onEntry?.(() => callback());
  },
};

function formatTime(ms: number | null | undefined): string {
  if (!ms) {
    return '';
  }
  const d = new Date(ms);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (sameDay) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const y = new Date(today.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) {
    return '昨天';
  }
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return '今天';
  }
  const y = new Date(today.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) {
    return '昨天';
  }
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
