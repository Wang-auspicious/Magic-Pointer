'use strict';

(() => {
  type ParagraphBlock = {
    kind: 'paragraph';
    text: string;
    style?: 'heading' | 'title';
    runs?: Array<{
      text: string;
      bold: boolean;
      italic: boolean;
      underline: boolean;
    }>;
  };
  type TableBlock = {kind: 'table'; rows: string[][]};
  type ProjectPreview =
    | {kind: 'text'; text: string; truncated: boolean}
    | {
        kind: 'document';
        blocks: Array<ParagraphBlock | TableBlock>;
        truncated: boolean;
      }
    | {
        kind: 'spreadsheet';
        sheets: Array<{name: string; rows: string[][]; truncated: boolean}>;
        truncated: boolean;
      };

  type WorkspaceTabKind =
    | 'file'
    | 'browser'
    | 'terminal'
    | 'transcript'
    | 'side-chat';

  interface WorkspaceTab {
    id: string;
    kind: WorkspaceTabKind;
    title: string;
    resourceKey: string;
    path?: string;
    url?: string;
    closable: boolean;
    active: boolean;
    openedAt: number;
    lastActivatedAt: number;
  }

  interface WorkspaceTabsState {
    activeId: string;
    tabs: WorkspaceTab[];
  }

  interface WorkspaceTabRequest {
    id?: string;
    kind: WorkspaceTabKind;
    title: string;
    resourceKey: string;
    path?: string;
    url?: string;
    closable?: boolean;
  }

  type WorkspaceCollapseSlot =
    | 'files'
    | 'browser'
    | 'terminal'
    | 'more'
    | 'transcript'
    | 'side-chat';

  interface WorkspacePanelCollapse {
    open: boolean;
    userClosed: boolean;
    resourceKey: string;
  }

  interface WorkspaceCollapseState {
    panels: Record<WorkspaceCollapseSlot, WorkspacePanelCollapse>;
  }

  type WorkspaceCollapseAction =
    | {type: 'open'; slot: WorkspaceCollapseSlot; resourceKey?: string}
    | {type: 'close'; slot: WorkspaceCollapseSlot}
    | {type: 'resource-open'; slot: WorkspaceCollapseSlot; resourceKey: string}
    | {type: 'auto-collapse'; slot: WorkspaceCollapseSlot}
    | {type: 'task-finished'}
    | {type: 'reset'; slot: WorkspaceCollapseSlot};

  interface TranscriptEvent {
    id: string;
    kind: 'input' | 'model' | 'tool' | 'result' | 'error';
    label: string;
    summary?: string;
    status?: 'running' | 'completed' | 'failed' | 'stopped' | 'waiting';
    elapsedMs?: number;
    input?: string;
    output?: string;
  }

  interface TranscriptBrowserPreview {
    title: string;
    url: string;
    description?: string;
    imageUrl?: string;
  }

  interface TranscriptDetail {
    taskId: string;
    parentCallId?: string;
    title: string;
    status: string;
    model?: string;
    effort?: string;
    elapsedMs?: number;
    input: string;
    summary?: string;
    usage?: {inputTokens?: number; outputTokens?: number; totalTokens?: number};
    events: TranscriptEvent[];
    browserPreview?: TranscriptBrowserPreview;
    showFullInput?: boolean;
  }

  interface TranscriptDetailActions {
    onBack?: () => void;
    onClose?: () => void;
    onMaximize?: () => void;
    onOpenBrowser?: (url: string) => void;
    onSideChat?: (text: string) => void;
  }

  function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    return node;
  }

  const WORKSPACE_COLLAPSE_SLOTS: WorkspaceCollapseSlot[] = [
    'files',
    'browser',
    'terminal',
    'more',
    'transcript',
    'side-chat',
  ];

  function workspaceTabResourceKey(request: WorkspaceTabRequest): string {
    const value = String(request.resourceKey || '').trim();
    return value || `${request.kind}:${request.path || request.url || request.title}`;
  }

  function createWorkspaceTabsState(
    tabs: WorkspaceTab[] = [],
    now = Date.now(),
  ): WorkspaceTabsState {
    const normalized: WorkspaceTab[] = [];
    const seen = new Set<string>();
    tabs.forEach((tab, index) => {
      if (!tab || seen.has(tab.resourceKey)) {
        return;
      }
      const id = String(tab.id || `workspace-tab-${index + 1}`);
      const openedAt = Number.isFinite(tab.openedAt) ? tab.openedAt : now;
      const lastActivatedAt = Number.isFinite(tab.lastActivatedAt)
        ? tab.lastActivatedAt
        : openedAt;
      seen.add(tab.resourceKey);
      normalized.push({
        ...tab,
        id,
        title: String(tab.title || tab.resourceKey),
        resourceKey: String(tab.resourceKey),
        closable: tab.closable !== false,
        active: false,
        openedAt,
        lastActivatedAt,
      });
    });
    const active = tabs.find(tab => tab.active && seen.has(tab.resourceKey));
    const activeId = active ? String(active.id) : normalized[0]?.id || '';
    const limited = normalized;
    const limitedActiveId = limited.some(tab => tab.id === activeId)
      ? activeId
      : limited[0]?.id || '';
    limited.forEach(tab => {
      tab.active = tab.id === limitedActiveId;
    });
    return {activeId: limitedActiveId, tabs: limited};
  }

  function openWorkspaceTab(
    state: WorkspaceTabsState,
    request: WorkspaceTabRequest,
    now = Date.now(),
  ): {state: WorkspaceTabsState; tab: WorkspaceTab; reused: boolean} {
    const resourceKey = workspaceTabResourceKey(request);
    const existing = state.tabs.find(tab => tab.resourceKey === resourceKey);
    if (existing) {
      const tabs = state.tabs.map(tab => ({
        ...tab,
        active: tab.id === existing.id,
        lastActivatedAt: tab.id === existing.id ? now : tab.lastActivatedAt,
      }));
      return {
        state: {activeId: existing.id, tabs},
        tab: tabs.find(tab => tab.id === existing.id) as WorkspaceTab,
        reused: true,
      };
    }
    const id = String(
      request.id ||
        `workspace-${request.kind}-${now.toString(36)}-${state.tabs.length + 1}`,
    );
    const tab: WorkspaceTab = {
      id,
      kind: request.kind,
      title: String(request.title || resourceKey),
      resourceKey,
      ...(request.path ? {path: request.path} : {}),
      ...(request.url ? {url: request.url} : {}),
      closable: request.closable !== false,
      active: true,
      openedAt: now,
      lastActivatedAt: now,
    };
    const tabs = state.tabs
      .map(item => ({...item, active: false}))
      .concat(tab);
    return {state: {activeId: tab.id, tabs}, tab, reused: false};
  }

  function activateWorkspaceTab(
    state: WorkspaceTabsState,
    tabId: string,
    now = Date.now(),
  ): WorkspaceTabsState {
    if (!state.tabs.some(tab => tab.id === tabId)) {
      return state;
    }
    return {
      activeId: tabId,
      tabs: state.tabs.map(tab => ({
        ...tab,
        active: tab.id === tabId,
        lastActivatedAt: tab.id === tabId ? now : tab.lastActivatedAt,
      })),
    };
  }

  function closeWorkspaceTab(
    state: WorkspaceTabsState,
    tabId: string,
  ): WorkspaceTabsState {
    const closed = state.tabs.find(tab => tab.id === tabId);
    if (!closed || closed.closable === false) {
      return state;
    }
    const remaining = state.tabs.filter(tab => tab.id !== tabId);
    if (!remaining.length) {
      return {activeId: '', tabs: []};
    }
    const nextActive =
      state.activeId === tabId || !remaining.some(tab => tab.id === state.activeId)
        ? remaining
            .slice()
            .sort((left, right) => right.lastActivatedAt - left.lastActivatedAt)[0]
            .id
        : state.activeId;
    return {
      activeId: nextActive,
      tabs: remaining.map(tab => ({...tab, active: tab.id === nextActive})),
    };
  }

  function serializeWorkspaceTabs(state: WorkspaceTabsState): string {
    return JSON.stringify({
      activeId: state.activeId,
      tabs: state.tabs.map(tab => ({...tab, active: tab.id === state.activeId})),
    });
  }

  function restoreWorkspaceTabs(value: string, now = Date.now()): WorkspaceTabsState {
    try {
      const parsed = JSON.parse(value) as Partial<WorkspaceTabsState>;
      const parsedTabs = Array.isArray(parsed.tabs) ? parsed.tabs : [];
      if (parsed.activeId) {
        parsedTabs.forEach(tab => {
          tab.active = tab.id === parsed.activeId;
        });
      }
      return createWorkspaceTabsState(
        parsedTabs,
        now,
      );
    } catch (_) {
      return createWorkspaceTabsState([], now);
    }
  }

  function defaultWorkspaceCollapseState(): WorkspaceCollapseState {
    const panels = {} as Record<WorkspaceCollapseSlot, WorkspacePanelCollapse>;
    WORKSPACE_COLLAPSE_SLOTS.forEach(slot => {
      panels[slot] = {
        open: slot === 'files',
        userClosed: false,
        resourceKey: '',
      };
    });
    panels.more.open = false;
    panels.terminal.open = false;
    panels.browser.open = false;
    panels.transcript.open = false;
    panels['side-chat'].open = false;
    return {panels};
  }

  function reduceWorkspaceCollapseState(
    state: WorkspaceCollapseState,
    action: WorkspaceCollapseAction,
  ): WorkspaceCollapseState {
    const panel = state.panels[action.type === 'task-finished' ? 'files' : action.slot];
    if (action.type === 'task-finished') {
      const next = {...state, panels: {...state.panels}};
      (['more', 'terminal', 'browser'] as WorkspaceCollapseSlot[]).forEach(
        slot => {
          next.panels[slot] = {...next.panels[slot], open: false};
        },
      );
      return next;
    }
    if (!panel) {
      return state;
    }
    const panels = {...state.panels};
    if (action.type === 'open') {
      panels[action.slot] = {
        ...panel,
        open: true,
        userClosed: false,
        resourceKey: action.resourceKey || panel.resourceKey,
      };
    } else if (action.type === 'close') {
      panels[action.slot] = {...panel, open: false, userClosed: true};
    } else if (action.type === 'resource-open') {
      panels[action.slot] = {
        ...panel,
        resourceKey: action.resourceKey,
        open: panel.userClosed ? false : true,
      };
    } else if (action.type === 'auto-collapse') {
      panels[action.slot] = {...panel, open: false};
    } else if (action.type === 'reset') {
      panels[action.slot] = {
        ...panel,
        open: false,
        userClosed: false,
        resourceKey: '',
      };
    }
    return {...state, panels};
  }

  function serializeWorkspaceCollapseState(state: WorkspaceCollapseState): string {
    return JSON.stringify(state);
  }

  function restoreWorkspaceCollapseState(value: string): WorkspaceCollapseState {
    const fallback = defaultWorkspaceCollapseState();
    try {
      const parsed = JSON.parse(value) as Partial<WorkspaceCollapseState>;
      const panels = {...fallback.panels};
      WORKSPACE_COLLAPSE_SLOTS.forEach(slot => {
        const candidate = parsed.panels?.[slot];
        if (!candidate || typeof candidate !== 'object') {
          return;
        }
        panels[slot] = {
          open: candidate.open === true,
          userClosed: candidate.userClosed === true,
          resourceKey: String(candidate.resourceKey || ''),
        };
      });
      return {panels};
    } catch (_) {
      return fallback;
    }
  }

  function transcriptMeta(detail: TranscriptDetail): string {
    const values = [detail.status];
    if (detail.model) {
      values.push(detail.model);
    }
    if (detail.effort) {
      values.push(detail.effort);
    }
    if (typeof detail.elapsedMs === 'number') {
      values.push(`${(detail.elapsedMs / 1000).toFixed(1)}s`);
    }
    if (detail.usage?.totalTokens) {
      values.push(`${detail.usage.totalTokens.toLocaleString()} tokens`);
    }
    return values.join(' · ');
  }

  function renderTranscriptDetail(
    host: HTMLElement,
    detail: TranscriptDetail,
    actions: TranscriptDetailActions = {},
  ): void {
    const shell = element('section', 'mpw-transcript-detail');
    shell.dataset.taskId = detail.taskId;
    if (detail.parentCallId) {
      shell.dataset.parentCallId = detail.parentCallId;
    }

    const header = element('header', 'mpw-transcript-header');
    const back = element('button', 'mpw-transcript-back');
    back.type = 'button';
    back.textContent = '‹';
    back.setAttribute('aria-label', '返回任务列表');
    back.addEventListener('click', () => actions.onBack?.());
    const heading = element('div', 'mpw-transcript-heading');
    const title = element('strong');
    title.textContent = detail.title;
    const meta = element('small');
    meta.textContent = transcriptMeta(detail);
    heading.append(title, meta);
    const controls = element('div', 'mpw-transcript-controls');
    if (actions.onMaximize) {
      const maximize = element('button');
      maximize.type = 'button';
      maximize.textContent = '↗';
      maximize.title = '展开任务详情';
      maximize.setAttribute('aria-label', '展开任务详情');
      maximize.addEventListener('click', () => actions.onMaximize?.());
      controls.append(maximize);
    }
    const close = element('button');
    close.type = 'button';
    close.textContent = '×';
    close.title = '关闭任务详情';
    close.setAttribute('aria-label', '关闭任务详情');
    close.addEventListener('click', () => actions.onClose?.());
    controls.append(close);
    header.append(back, heading, controls);

    const body = element('div', 'mpw-transcript-body');
    const inputDetails = element('details', 'mpw-transcript-input');
    inputDetails.open = detail.showFullInput === true;
    const inputSummary = element('summary');
    inputSummary.textContent = '任务输入';
    const input = element('pre');
    input.textContent = detail.input || '（没有任务输入）';
    inputDetails.append(inputSummary, input);
    body.append(inputDetails);
    if (detail.summary) {
      const summary = element('p', 'mpw-transcript-summary');
      summary.textContent = detail.summary;
      body.append(summary);
    }
    if (detail.browserPreview) {
      const preview = element('article', 'mpw-transcript-browser');
      if (detail.browserPreview.imageUrl) {
        const image = element('img');
        image.src = detail.browserPreview.imageUrl;
        image.alt = detail.browserPreview.title;
        preview.append(image);
      }
      const previewCopy = element('div', 'mpw-transcript-browser-copy');
      const previewTitle = element('strong');
      previewTitle.textContent = detail.browserPreview.title;
      const previewUrl = element('small');
      previewUrl.textContent = detail.browserPreview.url;
      previewCopy.append(previewTitle, previewUrl);
      if (detail.browserPreview.description) {
        const description = element('p');
        description.textContent = detail.browserPreview.description;
        previewCopy.append(description);
      }
      const open = element('button');
      open.type = 'button';
      open.textContent = '打开';
      open.addEventListener('click', () =>
        actions.onOpenBrowser?.(detail.browserPreview?.url || ''),
      );
      previewCopy.append(open);
      preview.append(previewCopy);
      body.append(preview);
    }

    const events = element('div', 'mpw-transcript-events');
    detail.events.forEach(event => {
      const row = element('article', 'mpw-transcript-event');
      row.dataset.kind = event.kind;
      row.dataset.status = event.status || '';
      const label = element('strong');
      label.textContent = event.label;
      const eventMeta = element('small');
      eventMeta.textContent =
        typeof event.elapsedMs === 'number'
          ? `${(event.elapsedMs / 1000).toFixed(1)}s`
          : event.status || '';
      const eventSummary = element('p');
      eventSummary.textContent = event.summary || '';
      row.append(label, eventMeta, eventSummary);
      if (event.input || event.output) {
        const detailsNode = element('details');
        const summary = element('summary');
        summary.textContent = '查看详细记录';
        detailsNode.append(summary);
        if (event.input) {
          const inputLabel = element('small', 'mpw-transcript-detail-label');
          inputLabel.textContent = '输入';
          const inputText = element('pre');
          inputText.textContent = event.input;
          detailsNode.append(inputLabel, inputText);
        }
        if (event.output) {
          const outputLabel = element('small', 'mpw-transcript-detail-label');
          outputLabel.textContent = '输出';
          const outputText = element('pre');
          outputText.textContent = event.output;
          detailsNode.append(outputLabel, outputText);
        }
        row.append(detailsNode);
      }
      events.append(row);
    });
    body.append(events);
    shell.append(header, body);
    host.replaceChildren(shell);
  }

  function renderWorkspaceTabStrip(
    host: HTMLElement,
    state: WorkspaceTabsState,
    onSelect: (tabId: string) => void,
    onClose: (tabId: string) => void,
  ): void {
    const strip = element('nav', 'mpw-workspace-tabs');
    strip.setAttribute('aria-label', '工作区标签');
    state.tabs.forEach(tab => {
      const item = element('div', 'mpw-workspace-tab');
      item.dataset.tabId = tab.id;
      item.classList.toggle('is-active', tab.id === state.activeId);
      const select = element('button', 'mpw-workspace-tab-select');
      select.type = 'button';
      select.textContent = tab.title;
      select.title = tab.title;
      select.setAttribute('aria-selected', String(tab.id === state.activeId));
      select.addEventListener('click', () => onSelect(tab.id));
      item.append(select);
      if (tab.closable) {
        const close = element('button', 'mpw-workspace-tab-close');
        close.type = 'button';
        close.textContent = '×';
        close.title = `关闭 ${tab.title}`;
        close.setAttribute('aria-label', `关闭 ${tab.title}`);
        close.addEventListener('click', event => {
          event.stopPropagation();
          onClose(tab.id);
        });
        item.append(close);
      }
      strip.append(item);
    });
    host.replaceChildren(strip);
  }

  function renderSideChatAction(
    host: HTMLElement,
    selectedText: string,
    onSideChat: (text: string) => void,
    onReply: (text: string) => void,
  ): void {
    const toolbar = element('div', 'mpw-side-chat-actions');
    toolbar.setAttribute('role', 'toolbar');
    const side = element('button');
    side.type = 'button';
    side.textContent = 'Start a side chat';
    side.addEventListener('click', () => onSideChat(selectedText));
    const reply = element('button');
    reply.type = 'button';
    reply.textContent = 'Reply';
    reply.addEventListener('click', () => onReply(selectedText));
    toolbar.append(side, reply);
    host.replaceChildren(toolbar);
  }

  function table(rows: string[][]): HTMLTableElement {
    const result = element('table', 'mp-preview-table');
    const body = element('tbody');
    rows.forEach((cells, rowIndex) => {
      const row = element('tr');
      const label = element('th');
      label.scope = 'row';
      label.textContent = String(rowIndex + 1);
      row.append(label);
      cells.forEach(value => {
        const cell = element('td');
        cell.textContent = value;
        row.append(cell);
      });
      body.append(row);
    });
    result.append(body);
    return result;
  }

  function renderDocument(
    host: HTMLElement,
    preview: Extract<ProjectPreview, {kind: 'document'}>,
  ): void {
    const page = element('div', 'mp-preview-page');
    preview.blocks.forEach(block => {
      if (block.kind === 'paragraph') {
        const paragraph = element('p');
        if (block.style) {
          paragraph.dataset.style = block.style;
        }
        if (block.runs?.length) {
          block.runs.forEach(run => {
            const span = element('span');
            span.textContent = run.text;
            if (run.bold) {
              span.style.fontWeight = '700';
            }
            if (run.italic) {
              span.style.fontStyle = 'italic';
            }
            if (run.underline) {
              span.style.textDecoration = 'underline';
            }
            paragraph.append(span);
          });
        } else {
          paragraph.textContent = block.text || '\u00a0';
        }
        page.append(paragraph);
      } else {
        const scroll = element('div', 'mp-preview-table-scroll');
        scroll.append(table(block.rows));
        page.append(scroll);
      }
    });
    host.replaceChildren(page);
  }

  function renderSpreadsheet(
    host: HTMLElement,
    preview: Extract<ProjectPreview, {kind: 'spreadsheet'}>,
  ): void {
    const tabs = element('div', 'mp-preview-sheet-tabs');
    tabs.setAttribute('role', 'tablist');
    const content = element('div', 'mp-preview-sheet-content');
    const buttons = preview.sheets.map((sheet, index) => {
      const button = element('button', 'mp-preview-sheet-tab');
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.textContent = sheet.name;
      button.addEventListener('click', () => {
        buttons.forEach((tab, tabIndex) =>
          tab.setAttribute('aria-selected', String(tabIndex === index)),
        );
        const scroll = element('div', 'mp-preview-table-scroll');
        scroll.append(table(sheet.rows));
        if (sheet.truncated) {
          const note = element('p', 'mp-preview-limit');
          note.textContent = '仅显示前 500 行、80 列。';
          scroll.prepend(note);
        }
        content.replaceChildren(scroll);
      });
      tabs.append(button);
      return button;
    });
    host.replaceChildren(tabs, content);
    buttons[0]?.click();
  }

  function renderProjectPreview(
    host: HTMLElement,
    preview: ProjectPreview,
  ): void {
    host.classList.toggle('is-office-preview', preview.kind !== 'text');
    if (preview.kind === 'text') {
      const code = element('pre');
      code.textContent = preview.text;
      host.replaceChildren(code);
    } else if (preview.kind === 'document') {
      renderDocument(host, preview);
    } else {
      renderSpreadsheet(host, preview);
    }
    if (preview.truncated && preview.kind !== 'spreadsheet') {
      const note = element('p', 'mp-preview-limit');
      note.textContent = '预览已截断；在原应用中打开可查看完整文件。';
      host.append(note);
    }
  }

  const api = {
    activateWorkspaceTab,
    closeWorkspaceTab,
    createWorkspaceTabsState,
    defaultWorkspaceCollapseState,
    openWorkspaceTab,
    reduceWorkspaceCollapseState,
    renderProjectPreview,
    renderSideChatAction,
    renderTranscriptDetail,
    renderWorkspaceTabStrip,
    restoreWorkspaceCollapseState,
    restoreWorkspaceTabs,
    serializeWorkspaceCollapseState,
    serializeWorkspaceTabs,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  (
    globalThis as typeof globalThis & {ProjectPreviewView?: typeof api}
  ).ProjectPreviewView = api;
})();
