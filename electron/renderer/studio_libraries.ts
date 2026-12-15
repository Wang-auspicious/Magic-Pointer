'use strict';

(() => {
  type Row = ConversationActivityInput &
    ProjectMembership & {
      id: string;
      title?: string;
      createdAt?: number;
      updatedAt?: number;
      workspaceRoot?: string;
      taskContext?: any;
      agentSessionId?: string;
      turns?: number | any[];
    };
  type SessionPreference = {
    pinned?: boolean;
    archived?: boolean;
    group?: string;
    seenAt?: number;
    order?: number;
  };
  interface RoutineRun {
    ok: boolean;
    status: 'completed' | 'failed' | 'waiting' | 'incomplete';
    startedAtMs: number;
    finishedAtMs: number;
    triggerKind: string;
    conversationId?: string;
    error?: string;
    artifacts?: Array<{artifactId: string; name: string; revision: number}>;
  }
  interface RoutineRecord {
    trackerId: string;
    task: string;
    sourceIds: string[];
    folderRoot: string;
    enabled: boolean;
    running: boolean;
    outputType: 'draft' | 'report';
    nextRunAtMs: number | null;
    trigger: {
      kind: 'schedule';
      startAtMs: number;
      calendar?: string;
      everyMs?: number;
    };
    lastRun: RoutineRun | null;
    runHistory: RoutineRun[];
  }
  type Filters = {
    type: string;
    status: string;
    days: string;
    group: string;
    sort: string;
  };
  type Preferences = {
    filters: Filters;
    sessions: Record<string, SessionPreference>;
    hiddenNavigation: string[];
    sidebar: SidebarView;
    sections: string[];
  };
  interface SidebarView {
    group: 'date' | 'state' | 'folder' | 'environment' | 'none';
    sort: 'activity' | 'created' | 'name';
    ascending: boolean;
    metadata: boolean;
    emptyGroups: boolean;
  }
  const defaultSidebar: SidebarView = {
    group: 'folder',
    sort: 'activity',
    ascending: false,
    metadata: false,
    emptyGroups: false,
  };
  const STORAGE_KEY = 'mp:library-preferences';
  const defaults: Filters = {
    type: 'all',
    status: 'active',
    days: 'all',
    group: 'project',
    sort: 'activity',
  };
  function loadPreferences(): Preferences {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return {
        filters: {...defaults, ...stored.filters},
        sessions: stored.sessions || {},
        hiddenNavigation: stored.hiddenNavigation || [],
        sidebar: {...defaultSidebar, ...stored.sidebar},
        sections: stored.sections || [],
      };
    } catch {
      return {
        filters: {...defaults},
        sessions: {},
        hiddenNavigation: [],
        sidebar: {...defaultSidebar},
        sections: [],
      };
    }
  }
  const preferences = loadPreferences();
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      /* readonly browser storage */
    }
  }
  function setFilter(key: keyof Filters, value: string) {
    preferences.filters[key] = value;
    save();
  }
  function setSidebarOption<K extends keyof SidebarView>(
    key: K,
    value: SidebarView[K],
  ): void {
    preferences.sidebar[key] = value;
    save();
  }
  function addSidebarSection(name: string): void {
    const value = name.trim();
    if (value && !preferences.sections.includes(value)) {
      preferences.sections.push(value);
      save();
    }
  }
  function sessionPreference(id: string): SessionPreference {
    return preferences.sessions[id] || {};
  }
  function sessionUnread(row: {id: string; updatedAt?: number}): boolean {
    const seenAt = sessionPreference(row.id).seenAt;
    return (
      seenAt !== undefined &&
      (seenAt === 0 || seenAt < Number(row.updatedAt || 0))
    );
  }
  function sessionGroups(): string[] {
    const names = new Set<string>(preferences.sections);
    for (const value of Object.values(preferences.sessions)) {
      const group = String(value.group || '').trim();
      if (group) {
        names.add(group);
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }
  function setSessionGroup(id: string, group: string) {
    setSessionPreference(id, {group});
  }
  function setSessionPreference(id: string, patch: SessionPreference) {
    preferences.sessions[id] = {...sessionPreference(id), ...patch};
    save();
  }
  function movePinned(
    id: string,
    direction: number,
    visibleIds: readonly string[],
  ) {
    const pinned = [...visibleIds];
    const index = pinned.indexOf(id);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= pinned.length) {
      return;
    }
    pinned.splice(index, 1);
    pinned.splice(next, 0, id);
    const visible = new Set(visibleIds);
    const allPinned = Object.entries(preferences.sessions)
      .filter(([, value]) => value.pinned)
      .sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    let cursor = 0;
    allPinned.forEach(([key], order) => {
      // Keep hidden pins in place while applying the displayed order to its slots.
      const target = visible.has(key) ? pinned[cursor++] : key;
      preferences.sessions[target].order = order;
    });
    save();
  }
  function isTask(row: Row) {
    return Boolean(
      row.taskContext?.taskId || row.agentSessionId || row.hasPendingWork,
    );
  }
  function filterRows(rows: readonly Row[], query = '', now = Date.now()) {
    const filters = preferences.filters;
    const cutoff =
      filters.days === 'all' ? 0 : now - Number(filters.days) * 86400000;
    return rows
      .filter(row => {
        const local = sessionPreference(row.id);
        if (
          filters.status !== 'all' &&
          Boolean(local.archived) !== (filters.status === 'archived')
        ) {
          return false;
        }
        if (
          filters.type !== 'all' &&
          isTask(row) !== (filters.type === 'task')
        ) {
          return false;
        }
        return (
          Number(row.updatedAt || 0) >= cutoff &&
          (!query ||
            `${row.title || ''} ${row.workspaceRoot || ''}`
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase()))
        );
      })
      .sort((a, b) =>
        filters.sort === 'name'
          ? String(a.title || '').localeCompare(String(b.title || ''))
          : filters.sort === 'created'
            ? Number(
                b.createdAt ||
                  (Array.isArray(b.turns) ? b.turns[0]?.at : 0) ||
                  0,
              ) -
              Number(
                a.createdAt ||
                  (Array.isArray(a.turns) ? a.turns[0]?.at : 0) ||
                  0,
              )
            : Number(b.updatedAt || 0) - Number(a.updatedAt || 0),
      );
  }
  type Section = {key: string; label: string; items: Row[]; virtual?: boolean};
  function sections(rows: readonly Row[], projectGroups: Section[]) {
    const pinned = rows
      .filter(row => sessionPreference(row.id).pinned)
      .sort(
        (a, b) =>
          (sessionPreference(a.id).order || 0) -
          (sessionPreference(b.id).order || 0),
      );
    const rest = rows.filter(row => !sessionPreference(row.id).pinned);
    const groups: Section[] = pinned.length
      ? [{key: '__pinned__', label: 'Pinned', items: pinned, virtual: true}]
      : [];
    if (preferences.filters.group === 'project') {
      return groups.concat(
        projectGroups.map(group => ({
          ...group,
          items: group.items.filter(row => !sessionPreference(row.id).pinned),
        })),
      );
    }
    const buckets = new Map<string, Row[]>();
    for (const row of rest) {
      const local = sessionPreference(row.id);
      const label =
        preferences.filters.group === 'custom'
          ? local.group || 'Ungrouped'
          : preferences.filters.group === 'type'
            ? isTask(row)
              ? 'Tasks'
              : 'Chats'
            : preferences.filters.group === 'unread'
              ? sessionUnread(row)
                ? 'Unread'
                : 'Read'
              : preferences.filters.group === 'state'
                ? ConversationState.label(ConversationState.derive(row))
                : preferences.filters.group === 'date'
                  ? new Date(Number(row.updatedAt || 0)).toLocaleDateString(
                      undefined,
                      {month: 'short', day: 'numeric'},
                    )
                  : 'Chats and tasks';
      if (!buckets.has(label)) {
        buckets.set(label, []);
      }
      buckets.get(label)!.push(row);
    }
    return groups.concat(
      [...buckets].map(([label, items]) => ({
        key: `__group__${label}`,
        label,
        items,
        virtual: true,
      })),
    );
  }
  function sidebarRows(rows: readonly Row[]): Row[] {
    const view = preferences.sidebar;
    return rows
      .filter(row => !sessionPreference(row.id).archived)
      .sort((a, b) => {
        const comparison =
          view.sort === 'name'
            ? String(a.title || '').localeCompare(String(b.title || ''))
            : Number(
                view.sort === 'created' ? a.createdAt || 0 : a.updatedAt || 0,
              ) -
              Number(
                view.sort === 'created' ? b.createdAt || 0 : b.updatedAt || 0,
              );
        return (
          (view.ascending ? comparison : -comparison) ||
          a.id.localeCompare(b.id)
        );
      });
  }
  function sidebarSections(
    rows: readonly Row[],
    projectGroups: Section[],
  ): Section[] {
    const pinned = rows
      .filter(row => sessionPreference(row.id).pinned)
      .sort(
        (a, b) =>
          (sessionPreference(a.id).order || 0) -
          (sessionPreference(b.id).order || 0),
      );
    const groups: Section[] = pinned.length
      ? [{key: '__pinned__', label: 'Pinned', items: pinned, virtual: true}]
      : [];
    const rest = rows.filter(row => !sessionPreference(row.id).pinned);
    for (const label of sessionGroups()) {
      const items = rest.filter(row => sessionPreference(row.id).group === label);
      if (items.length || preferences.sidebar.emptyGroups) {
        groups.push({
          key: `__custom__${label}`,
          label,
          items,
          virtual: true,
        });
      }
    }
    const automatic = rest.filter(row => !sessionPreference(row.id).group);
    if (preferences.sidebar.group === 'folder') {
      const ids = new Set(automatic.map(row => row.id));
      return groups.concat(
        projectGroups
          .map(group => ({
            ...group,
            items: group.items.filter(row => ids.has(row.id)),
          }))
          .filter(
            group => group.items.length || preferences.sidebar.emptyGroups,
          ),
      );
    }
    const buckets = new Map<string, Row[]>();
    for (const row of automatic) {
      const label =
        preferences.sidebar.group === 'date'
          ? new Date(Number(row.updatedAt || 0)).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            })
          : preferences.sidebar.group === 'state'
            ? ConversationState.label(ConversationState.derive(row))
            : preferences.sidebar.group === 'environment'
              ? 'Local'
              : 'Sessions';
      if (!buckets.has(label)) {
        buckets.set(label, []);
      }
      buckets.get(label)!.push(row);
    }
    return groups.concat(
      [...buckets].map(([label, items]) => ({
        key: `__sidebar__${preferences.sidebar.group}:${label}`,
        label,
        items,
        virtual: true,
      })),
    );
  }
  function groupMenuMarkup(): string {
    const view = preferences.sidebar;
    function choice(
      key: keyof SidebarView,
      value: string,
      label: string,
    ): string {
      const selected = String(view[key]) === value;
      return `<button type="button" role="menuitemradio" tabindex="-1" aria-checked="${selected}" data-sidebar-option="${key}" data-value="${value}"><span>${label}</span>${selected ? glyph('check') : ''}</button>`;
    }
    function parent(label: string, current: string, content: string): string {
      return `<div class="mp-library-menu-group"><button type="button" class="mp-library-menu-parent" role="menuitem" aria-haspopup="menu" aria-expanded="false" tabindex="-1">${label}<span>${current}${glyph('chevron-section', 'small')}</span></button><div class="mp-library-submenu" role="menu" aria-label="${label}" hidden>${content}</div></div>`;
    }
    const groups = [
      ['date', 'Date'],
      ['state', 'Status'],
      ['folder', 'Folder'],
      ['environment', 'Environment'],
      ['none', 'None'],
    ];
    const sorts = [
      ['activity', 'Last updated'],
      ['created', 'Date created'],
      ['name', 'Name'],
    ];
    const changed = Object.keys(defaultSidebar).some(
      key =>
        view[key as keyof SidebarView] !==
        defaultSidebar[key as keyof SidebarView],
    );
    return (
      parent(
        'Group by',
        groups.find(([value]) => value === view.group)?.[1] || '',
        groups
          .map(
            ([value, label]) =>
              `${value === 'none' ? '<hr />' : ''}${choice('group', value, label)}`,
          )
          .join(''),
      ) +
      parent(
        'Sort by',
        sorts.find(([value]) => value === view.sort)?.[1] || '',
        sorts.map(([value, label]) => choice('sort', value, label)).join('') +
          '<hr />' +
          choice('ascending', 'false', 'Descending') +
          choice('ascending', 'true', 'Ascending'),
      ) +
      parent(
        'Show',
        '',
        (['metadata', 'emptyGroups'] as const)
          .map(
            (key, index) =>
              `<button type="button" role="menuitemcheckbox" tabindex="-1" aria-checked="${view[key]}" data-sidebar-option="${key}" data-value="${!view[key]}"><span>${index === 0 ? 'Metadata' : 'Empty groups'}</span>${view[key] ? glyph('check') : ''}</button>`,
          )
          .join('<hr />'),
      ) +
      '<hr /><button type="button" role="menuitem" data-sidebar-new-section>New section</button><hr />' +
      `<button type="button" role="menuitem" data-sidebar-reset ${changed ? '' : 'disabled'}>Reset to defaults</button><button type="button" role="menuitem" data-sidebar-view-all>View all</button>`
    );
  }
  function scheduledSources(rows: readonly Row[]) {
    return rows.flatMap(row =>
      (row.taskContext?.sources || [])
        .filter((source: any) => source.identity?.absolutePath)
        .map((source: any) => ({
          conversationId: row.id,
          sourceId: String(source.sourceId),
          absolutePath: String(source.identity.absolutePath),
          label: `${source.title || source.identity.absolutePath} · ${row.title || 'Task'}`,
        })),
    );
  }
  function nextScheduledRun(row: any) {
    if (!row.enabled || row.trigger?.kind !== 'schedule') {
      return Infinity;
    }
    return typeof row.nextRunAtMs === 'number' ? row.nextRunAtMs : Infinity;
  }
  function sortProjects(
    items: MagicPointerProject[],
    rows: readonly Row[],
    sort: string,
  ) {
    const activity = (item: MagicPointerProject) =>
      Math.max(
        Number(item.updatedAt || 0),
        Number(item.lastOpenedAt || 0),
        ...rows
          .filter(row => ProjectScope.contains(item, row))
          .map(row => Number(row.updatedAt || 0)),
      );
    return [...items].sort(
      (a, b) =>
        Number(Boolean(b.starred)) - Number(Boolean(a.starred)) ||
        (sort === 'name'
          ? a.name.localeCompare(b.name)
          : sort === 'created'
            ? Number(b.addedAt || 0) - Number(a.addedAt || 0)
            : activity(b) - activity(a)),
    );
  }
  function sortSkills(items: MagicPointerSlashEntry[], sort: string) {
    return [...items].sort((a, b) =>
      sort === 'edited'
        ? Number(b.modifiedAt || 0) - Number(a.modifiedAt || 0)
        : sort === 'source'
          ? String(a.source || '').localeCompare(String(b.source || '')) ||
            a.name.localeCompare(b.name)
          : a.name.localeCompare(b.name),
    );
  }
  function designRows(items: any[], tab = 'designs', query = '') {
    return items.filter(item => {
      const kind = String(item.kind || '');
      const system = ['design_system', 'design-system'].includes(kind);
      const visual =
        system ||
        ['design', 'image', 'figma', 'figma_patch'].includes(kind) ||
        /\.(?:svg|png|jpe?g|webp|html|fig)$/i.test(String(item.name || ''));
      return (
        visual &&
        (tab === 'systems' ? system : !system) &&
        `${item.name || ''} ${item.summary || ''}`
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase())
      );
    });
  }
  function escape(value: unknown) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }
  function artifactPreviewMarkup(entry: any, content = '') {
    const text = String(content || entry.summary || '');
    const image = text.trim();
    if (
      /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i.test(
        image,
      )
    ) {
      return `<img class="mp-artifact-image-preview" src="${escape(image)}" alt="" loading="lazy" />`;
    }
    if (
      (String(entry.kind) === 'image' ||
        /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(String(entry.name))) &&
      /^(?:[a-z]:[\\/]|file:\/\/\/)[^\r\n]+\.(?:png|jpe?g|gif|webp|bmp)$/i.test(
        image,
      )
    ) {
      const source = /^file:/i.test(image)
        ? image
        : `file:///${image.replaceAll('\\', '/')}`;
      return `<img class="mp-artifact-image-preview" src="${escape(encodeURI(source))}" alt="" loading="lazy" />`;
    }
    if (
      /\.(?:html?|svg)$/i.test(String(entry.name || '')) ||
      /^\s*(?:<!doctype html|<html\b|<svg\b|<main\b)/i.test(text)
    ) {
      const policy =
        "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: file:; font-src data:; form-action 'none'; base-uri 'none'";
      let markup = text;
      if (typeof DOMParser !== 'undefined') {
        const parsed = new DOMParser().parseFromString(text, 'text/html');
        parsed
          .querySelectorAll('script,iframe,object,embed,meta,base,link')
          .forEach(node => node.remove());
        markup = parsed.documentElement.outerHTML;
      }
      const document = `<html><head><meta http-equiv="Content-Security-Policy" content="${policy}"><style>html,body{margin:0;min-height:100%;overflow:hidden}svg{max-width:100%;height:auto}</style></head><body>${markup}</body></html>`;
      return `<iframe class="mp-artifact-html-preview" loading="lazy" title="${escape(entry.name || 'Artifact preview')}" sandbox="" tabindex="-1" srcdoc="${escape(document)}"></iframe>`;
    }
    return `<strong>${escape(entry.name || '')}</strong><span>${escape(text.slice(0, 1800))}</span>`;
  }
  function artifactDateGroups(items: any[], now = Date.now()) {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const buckets = new Map<string, any[]>();
    for (const item of [...items].sort(
      (a, b) => Number(b.at || 0) - Number(a.at || 0),
    )) {
      const date = new Date(Number(item.at || 0));
      date.setHours(0, 0, 0, 0);
      const label = !item.at
        ? 'Earlier'
        : date.getTime() === today.getTime()
          ? 'Today'
          : date.getTime() === today.getTime() - 86400000
            ? 'Yesterday'
            : date.toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              });
      if (!buckets.has(label)) {
        buckets.set(label, []);
      }
      buckets.get(label)!.push(item);
    }
    return [...buckets].map(([label, entries]) => ({label, items: entries}));
  }
  async function applyBulkConversationAction(
    ids: string[],
    action: string,
    remove: (id: string) => Promise<{ok?: boolean; error?: string}>,
  ) {
    const completed: string[] = [];
    const errors: string[] = [];
    for (const id of ids) {
      if (action === 'delete') {
        try {
          const response = await remove(id);
          if (!response.ok) {
            errors.push(response.error || `Unable to delete ${id}`);
            continue;
          }
        } catch (reason) {
          errors.push(
            reason instanceof Error ? reason.message : String(reason),
          );
          continue;
        }
      } else {
        setSessionPreference(id, {archived: action === 'archive'});
      }
      completed.push(id);
    }
    return {completed, errors};
  }
  function glyph(name: string, size = 'small') {
    return (globalThis as any).CdsIcons.html(name, size);
  }
  const pictograms = new Map<string, string>();
  type Preview = {
    html: string;
    timeline?: {
      durationMs: number;
      tracks: Array<{part: string; keyframes: Keyframe[]}>;
    };
  };
  let previews: Record<string, Preview> = {};
  let pictogramsLoading: Promise<void> | null = null;
  function loadPictograms() {
    if (!pictogramsLoading) {
      pictogramsLoading = Promise.all([
        ...['HandBlocks', 'HandShapes', 'ObjectStopwatch'].map(async name => {
          const response = await fetch(`assets/library-previews/${name}.svg`);
          if (response.ok) {
            pictograms.set(name, await response.text());
          }
        }),
        fetch('assets/library-previews/artifact-previews.json').then(
          async response => {
            if (response.ok) {
              previews = await response.json();
            }
          },
        ),
      ])
        .then(() => undefined)
        .catch(() => undefined);
    }
    return pictogramsLoading;
  }
  function pictogram(name: string) {
    return `<span class="mp-library-pictogram" aria-hidden="true">${pictograms.get(name) || ''}</span>`;
  }
  function mountPreviews(root: ParentNode) {
    root
      .querySelectorAll<HTMLElement>('[data-original-preview]')
      .forEach(host => {
        if (host.dataset.previewMounted) {
          return;
        }
        const preview = previews[String(host.dataset.originalPreview)];
        if (!preview) {
          return;
        }
        host.dataset.previewMounted = 'true';
        host.innerHTML = preview.html;
        const button = host.closest('button');
        if (!button || !preview.timeline) {
          return;
        }
        const timeline = preview.timeline;
        let animations: Animation[] | null = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const reduced = () =>
          window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
          document.documentElement.dataset.reduceMotion === 'true';
        function stop() {
          clearTimeout(timer);
          const current = animations;
          animations = null;
          current?.forEach(animation => animation.cancel());
        }
        function play() {
          if (!host.isConnected || reduced()) {
            stop();
            return;
          }
          const current = timeline.tracks.flatMap(track =>
            Array.from(
              host.querySelectorAll<HTMLElement>(
                `[data-preview-part="${track.part}"]`,
              ),
              element =>
                element.animate([...track.keyframes], {
                  duration: timeline.durationMs,
                }),
            ),
          );
          if (!current.length) {
            return;
          }
          animations = current;
          void Promise.all(current.map(animation => animation.finished)).then(
            () => {
              if (animations === current) {
                play();
              }
            },
            () => {
              if (animations === current) {
                animations = null;
              }
            },
          );
        }
        function start() {
          if (!animations && timer === undefined && !reduced()) {
            timer = setTimeout(() => {
              timer = undefined;
              play();
            }, 150);
          }
        }
        button.addEventListener('pointerenter', event => {
          if (event.pointerType !== 'touch') {
            start();
          }
        });
        button.addEventListener('pointerleave', () => {
          if (!button.matches(':focus-visible')) {
            stop();
            timer = undefined;
          }
        });
        button.addEventListener('focus', () => {
          if (button.matches(':focus-visible')) {
            start();
          }
        });
        button.addEventListener('blur', () => {
          if (!button.matches(':hover')) {
            stop();
            timer = undefined;
          }
        });
      });
  }
  function inventoryErrors(inventory: any) {
    return [
      inventory?.plugins?.error ? `Plugins: ${inventory.plugins.error}` : '',
      inventory?.mcp?.error ? `MCP: ${inventory.mcp.error}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function submenuSide(left: number, width: number, viewportWidth: number) {
    return left + width + 190 > viewportWidth - 8 ? 'left' : 'right';
  }
  function chatsHeadingMarkup(
    selecting: boolean,
    searching: boolean,
    query: string,
  ) {
    return `<div class="mp-chats-heading"><h1>${studioLabel("Chats and tasks")}</h1><div class="mp-library-toolbar"><button type="button" data-chat-search-toggle aria-label="${studioLabel('Search chats')}" aria-expanded="${searching}">${glyph('search')}</button><button type="button" data-library-filters aria-label="${studioLabel('Filter chats')}">${glyph('group-sort')}</button><button type="button" data-chat-selection>${selecting ? studioLabel('Done') : studioLabel('Select')}</button><button type="button" class="mp-library-primary" data-library-compose="">${studioLabel("New")}</button></div></div>${searching ? `<label class="mp-library-search mp-chat-search">${glyph('search')}<input type="search" data-library-search placeholder="${studioLabel('Search chats')}" value="${escape(query)}" aria-label="${studioLabel('Search chats')}" /></label>` : ''}`;
  }
  function pluginDirectoryMarkup(plugins: any[], tab: string) {
    return `<div class="${tab === 'yours' ? 'mp-library-list' : 'mp-library-cards'}">${plugins.map(row => `<div class="${tab === 'yours' ? 'mp-library-list-row mp-plugin-row' : 'mp-library-card'}">${glyph('attach-plugins', 'large')}<div><strong>${escape(row.name)}</strong><p>${escape(row.description || '')}</p>${row.error ? `<p class="mp-library-error">${escape(row.error)}</p>` : ''}</div><small>${escape(row.state || row.source || 'Local')}</small></div>`).join('')}</div>`;
  }
  function projectOptionsMarkup(
    projects: MagicPointerProject[],
    currentRoot: string,
    query = '',
  ) {
    const selected = ProjectScope.find(projects, currentRoot);
    const rows = projects.filter(
      project =>
        (!project.archived || project === selected) &&
        `${project.name} ${project.root}`
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase()),
    );
    return `${!query ? `<button type="button" data-project-root="" role="menuitemradio" aria-checked="${!currentRoot}"><span>${studioLabel("No project")}</span>${!currentRoot ? glyph('check') : ''}</button>` : ''}${rows.map(project => `<button type="button" data-project-root="${escape(ProjectScope.key(project))}" role="menuitemradio" aria-checked="${project === selected}"><span>${escape(project.name)}</span>${project === selected ? glyph('check') : ''}</button>`).join('')}${!rows.length ? `<p class="mp-library-note">${query ? studioLabel('No matching projects') : studioLabel('No projects yet')}</p>` : ''}`;
  }
  type FilterOption = [string, string, boolean?];
  const FILTER_OPTIONS: Record<keyof Filters, FilterOption[]> = {
    type: [
      ['all', 'All'],
      ['chat', 'Chat'],
      ['task', 'Task'],
    ],
    status: [
      ['active', 'Active'],
      ['archived', 'Archived'],
      ['all', 'All'],
    ],
    days: [
      ['all', 'All'],
      ['1', '1 day'],
      ['3', '3 days'],
      ['7', '7 days'],
      ['30', '30 days'],
    ],
    group: [
      ['date', 'Date'],
      ['type', 'Type'],
      ['unread', 'Unread'],
      ['state', 'State'],
      ['custom', 'Custom groups'],
      ['project', 'Projects'],
      ['none', 'None', true],
    ],
    sort: [
      ['name', 'Name'],
      ['created', 'Date created'],
      ['activity', 'Last activity'],
    ],
  };
  const FILTER_LABELS: Record<keyof Filters, string> = {
    type: 'Type',
    status: 'Status',
    days: 'Last activity',
    group: 'Group by',
    sort: 'Sort by',
  };
  interface ControllerOptions {
    data: MagicPointerDataApi;
    show(view: string, projectKey?: string): void;
    open?(id: string): void;
    compose(prompt: string): void;
    startProjectChat(project: MagicPointerProject, prompt: string): void;
    studyPanel(project: MagicPointerProject, kind: 'vault' | 'resources' | 'files'): void;
    openProject(): Promise<void>;
    selectProject(root: string, projectId?: string): void;
    projectDraft?(key: string): string;
    onProjectDraftChange?(key: string, text: string): void;
    renameConversation(id: string, title: string): void;
    changeProject(id: string, anchor: HTMLElement): void;
    refreshSidebar(): Promise<void>;
    requestText(
      title: string,
      initial?: string,
      maximum?: number,
    ): Promise<string | null>;
    connectFigma(): void;
    conversationId(): string | null;
  }
  function createController(options: ControllerOptions) {
    let activeView = '';
    let query = '';
    let customizeTab = 'skills';
    let directoryTab = 'yours';
    let selectedSource = 'all';
    let connectorFilter = 'all';
    let designTab = 'designs';
    let designLayout: 'list' | 'grid' = 'list';
    let projectSort = 'activity';
    let scheduleSort = 'next';
    let skillSort = 'name';
    let selectingChats = false;
    let searchingChats = false;
    let searchingProjects = false;
    const selectedChats = new Set<string>();
    let bulkBusy = false;
    let designArtifacts: any[] = [];
    let designCanvases: Array<Record<string, any>> = [];
    const designContents = new Map<string, string>();
    let conversations: Row[] = [];
    let projects: MagicPointerProject[] = [];
    let selectedProjectKey = '';
    const projectSubmissionErrors = new Map<string, string>();
    let renderGeneration = 0;
    let projectStatus: 'active' | 'archived' = 'active';
    let catalog: MagicPointerSlashDirectory | null = null;
    let trackers: RoutineRecord[] = [];
    const pendingTrackers = new Set<string>();
    let error = '';
    let customInventory: {plugins?: any[]; connectors?: any[]} = {};
    let figmaConnected = false;
    const hosts = ['projects', 'scheduled', 'customize', 'chats', 'designs'];
    const root = document.createElement('div');
    root.className = 'mp-library-popover';
    root.hidden = true;
    root.setAttribute('role', 'menu');
    document.body.append(root);
    window.magicPointerDashboard?.contextTrackers?.onChanged?.(() => {
      if (activeView === 'scheduled') {
        void render('scheduled');
      }
    });
    let anchor: HTMLElement | null = null;
    function closeMenu(restoreFocus = false) {
      const containedFocus = root.contains(document.activeElement);
      root.hidden = true;
      anchor?.setAttribute('aria-expanded', 'false');
      if (restoreFocus && containedFocus && anchor?.isConnected) {
        anchor.focus({preventScroll: true});
      }
    }
    function positionMenu(
      button: HTMLElement,
      role = 'menu',
      groupMenu = false,
    ) {
      anchor = button;
      root.setAttribute('role', role);
      root.classList.toggle('is-group-sort', groupMenu);
      const bounds = button.getBoundingClientRect();
      root.hidden = false;
      const width = root.offsetWidth;
      root.style.left = `${Math.max(8, Math.min(groupMenu ? bounds.right - width : bounds.left, window.innerWidth - width - 8))}px`;
      root.style.top = `${Math.max(8, Math.min(bounds.bottom + (groupMenu ? 4 : 6), window.innerHeight - root.offsetHeight - 8))}px`;
      button.setAttribute('aria-expanded', 'true');
      const menuBounds = root.getBoundingClientRect();
      root.dataset.submenuSide = submenuSide(
        menuBounds.left,
        menuBounds.width,
        window.innerWidth,
      );
    }
    function filterParent(group: HTMLElement): HTMLButtonElement | null {
      return group.querySelector<HTMLButtonElement>('.mp-library-menu-parent');
    }
    function openFilterSubmenu(group: HTMLElement, focus = false) {
      const parent = filterParent(group);
      for (const item of root.querySelectorAll<HTMLElement>(
        '.mp-library-menu-group',
      )) {
        const submenu = item.querySelector<HTMLElement>('.mp-library-submenu')!;
        const closingFocusedChild =
          item !== group && submenu.contains(document.activeElement);
        const expanded = item === group;
        filterParent(item)?.setAttribute('aria-expanded', String(expanded));
        submenu.hidden = !expanded;
        if (expanded && parent) {
          MenuAim.track(parent, submenu);
        }
        if (closingFocusedChild) {
          parent?.focus({preventScroll: true});
        }
      }
      if (focus) {
        (
          group.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
          group.querySelector<HTMLButtonElement>('[data-library-filter]')
        )?.focus({preventScroll: true});
      }
    }
    function changed() {
      const focusedAnchor = anchor === document.activeElement ? anchor : null;
      void options.refreshSidebar().then(() => {
        const key = focusedAnchor?.dataset.projectTools;
        if (
          key !== undefined &&
          !focusedAnchor?.isConnected &&
          document.activeElement === document.body
        ) {
          document
            .querySelector<HTMLElement>(
              `[data-project-tools="${CSS.escape(key)}"]`,
            )
            ?.focus({preventScroll: true});
        }
      });
      if (activeView === 'chats') {
        paint();
      }
    }
    function filterMenu(button: HTMLElement) {
      root.innerHTML = (Object.keys(FILTER_LABELS) as Array<keyof Filters>)
        .map(
          (key, index) =>
            `<div class="mp-library-menu-group${index === 3 ? ' has-divider' : ''}"><button type="button" class="mp-library-menu-parent" role="menuitem" aria-haspopup="menu" aria-expanded="false" tabindex="-1">${FILTER_LABELS[key]}<span>${FILTER_OPTIONS[key].find(([value]) => value === preferences.filters[key])?.[1] || ''}${glyph('chevron-section', 'micro')}</span></button><div class="mp-library-submenu" role="menu" aria-label="${FILTER_LABELS[key]}" hidden>${FILTER_OPTIONS[key].map(([value, label, separatorBefore]) => `${separatorBefore ? '<hr />' : ''}<button type="button" role="menuitemradio" tabindex="-1" aria-checked="${preferences.filters[key] === value}" data-library-filter="${key}" data-value="${value}"><span>${label}</span>${preferences.filters[key] === value ? glyph('check') : ''}</button>`).join('')}</div></div>`,
        )
        .join('');
      root.setAttribute('aria-label', 'Filters');
      bindSubmenus(button);
    }
    function groupMenu(button: HTMLElement): void {
      if (
        !root.hidden &&
        anchor === button &&
        root.classList.contains('is-group-sort')
      ) {
        closeMenu(true);
        return;
      }
      root.innerHTML = groupMenuMarkup();
      root.setAttribute('aria-label', 'Group and sort');
      bindSubmenus(button, true);
    }
    function bindSubmenus(button: HTMLElement, groupMenu = false): void {
      positionMenu(button, 'menu', groupMenu);
      for (const group of root.querySelectorAll<HTMLElement>(
        '.mp-library-menu-group',
      )) {
        const parent = filterParent(group);
        parent?.addEventListener('click', () => openFilterSubmenu(group, true));
        const panel = group.querySelector<HTMLElement>('.mp-library-submenu')!;
        group.addEventListener('pointermove', () => {
          if (panel.hidden && !MenuAim.crossing()) {
            openFilterSubmenu(group);
          }
        });
        group.addEventListener('pointerleave', () => {
          MenuAim.onExit(panel, () => {
            if (!group.matches(':hover') && !panel.contains(document.activeElement)) {
              panel.hidden = true;
              parent?.setAttribute('aria-expanded', 'false');
            }
          });
        });
      }
      root.querySelector<HTMLButtonElement>('.mp-library-menu-parent')?.focus({preventScroll: true});
    }
    root.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }
      const target = event.target as HTMLElement;
      const submenu = target.closest<HTMLElement>('.mp-library-submenu');
      if (submenu && ['ArrowLeft', 'Escape'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        submenu.hidden = true;
        const parent = filterParent(submenu.parentElement!);
        parent?.setAttribute('aria-expanded', 'false');
        parent?.focus({preventScroll: true});
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          closeMenu(true);
        }
        return;
      }
      if (event.key === 'Tab') {
        closeMenu(true);
        return;
      }
      const parent = target.closest<HTMLButtonElement>(
        '.mp-library-menu-parent',
      );
      if (parent && event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        openFilterSubmenu(parent.parentElement!, true);
        return;
      }
      const direction =
        event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (!direction && !['Home', 'End'].includes(event.key)) {
        return;
      }
      if (root.getAttribute('role') !== 'menu') {
        return;
      }
      const menu = submenu || root;
      const items = [
        ...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
      ].filter(
        button =>
          button.closest('[role="menu"]') === menu &&
          button.getClientRects().length > 0,
      );
      if (!items.length) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const index = items.indexOf(target as HTMLButtonElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : index < 0
              ? direction > 0
                ? 0
                : items.length - 1
              : (index + direction + items.length) % items.length;
      items[next].focus({preventScroll: true});
    });
    root.addEventListener('click', event => {
      const target = event.target as Element;
      const sidebarOption = target.closest<HTMLElement>(
        '[data-sidebar-option]',
      );
      if (sidebarOption) {
        const key = sidebarOption.dataset.sidebarOption as keyof SidebarView;
        const value = sidebarOption.dataset.value!;
        setSidebarOption(
          key,
          (value === 'true'
            ? true
            : value === 'false'
              ? false
              : value) as SidebarView[typeof key],
        );
        closeMenu(true);
        changed();
        return;
      }
      if (target.closest('[data-sidebar-new-section]')) {
        closeMenu(true);
        void options.requestText('New section', '', 120).then(name => {
          if (name?.trim()) {
            addSidebarSection(name);
            changed();
          }
        });
        return;
      }
      if (target.closest('[data-sidebar-reset]')) {
        preferences.sidebar = {...defaultSidebar};
        save();
        closeMenu(true);
        changed();
        return;
      }
      if (target.closest('[data-sidebar-view-all]')) {
        closeMenu(true);
        options.show('chats');
        return;
      }
      const filter = target.closest<HTMLElement>('[data-library-filter]');
      if (filter) {
        setFilter(
          filter.dataset.libraryFilter as keyof Filters,
          String(filter.dataset.value),
        );
        closeMenu(true);
        changed();
      }
    });
    root.addEventListener('change', event => {
      const input = event.target as HTMLInputElement;
      if (!input.dataset.navVisibility) {
        return;
      }
      const id = input.dataset.navVisibility;
      preferences.hiddenNavigation = preferences.hiddenNavigation.filter(
        value => value !== id,
      );
      if (!input.checked) {
        preferences.hiddenNavigation.push(id);
      }
      save();
      applyNavigation();
    });
    function applyNavigation() {
      document
        .querySelectorAll<HTMLElement>('[data-library-nav]')
        .forEach(button => {
          button.hidden = preferences.hiddenNavigation.includes(
            String(button.dataset.libraryNav),
          );
        });
    }
    function openSidebarEditor(button: HTMLElement) {
      root.innerHTML =
        '<div class="mp-library-menu-heading">Sidebar</div>' +
        ['projects', 'resources', 'artifacts', 'scheduled', 'customize']
          .map(
            id =>
              `<label class="mp-library-nav-option"><input type="checkbox" data-nav-visibility="${id}" ${preferences.hiddenNavigation.includes(id) ? '' : 'checked'} /><span>${id === 'designs' ? 'Design' : id === 'scheduled' ? 'Routines' : id[0].toUpperCase() + id.slice(1)}</span></label>`,
          )
          .join('');
      positionMenu(button, 'dialog');
      root.setAttribute('aria-label', 'Sidebar');
      root
        .querySelector<HTMLInputElement>('[data-nav-visibility]')
        ?.focus({preventScroll: true});
    }
    document.addEventListener('pointerdown', event => {
      if (
        !root.contains(event.target as Node) &&
        !anchor?.contains(event.target as Node) &&
        !(event.target as Element).closest('.mp-project-assignment')
      ) {
        closeMenu();
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !root.hidden) {
        closeMenu(true);
      }
    });
    applyNavigation();
    document
      .getElementById('nav-artifact-create')
      ?.addEventListener('click', () =>
        options.compose('帮我创建一个可编辑产物。先确认目标、内容和参考材料。'),
      );

    function toolbar(extra = '') {
      return `<div class="mp-library-toolbar"><label class="mp-library-search">${glyph('search')}<input type="search" data-library-search placeholder="Search" value="${escape(query)}" aria-label="搜索当前页面" /></label>${extra}</div>`;
    }
    function sortControl(
      domain: string,
      value: string,
      choices: Array<[string, string]>,
    ) {
      const current = choices.find(([key]) => key === value)?.[1] || '';
      return `<details class="mp-library-new-menu mp-library-sort"><summary aria-label="Sort by ${escape(current)}" title="Sort by ${escape(current)}">${glyph('sort')}</summary><div role="menu">${choices.map(([key, label]) => `<button type="button" role="menuitemradio" aria-checked="${key === value}" data-library-sort="${domain}" data-sort-value="${key}"><span>${label}</span>${key === value ? glyph('check') : ''}</button>`).join('')}</div></details>`;
    }
    function empty(mark: string, title: string, note: string, action = '') {
      const illustration =
        mark === 'projects'
          ? pictogram('HandBlocks')
          : mark === 'scheduled'
            ? pictogram('ObjectStopwatch')
            : glyph(mark, 'large');
      return `<div class="mp-library-empty">${illustration}<h2>${title}</h2><p>${escape(note)}</p>${action}</div>`;
    }
    function projectPage() {
      if (
        selectedProjectKey &&
        ProjectScope.find(projects, selectedProjectKey)
      ) {
        return '<div class="mp-project-detail-host"></div>';
      }
      const rows = sortProjects(
        projects.filter(
          project =>
            Boolean(project.archived) === (projectStatus === 'archived') &&
            `${project.name} ${project.description || ''} ${project.root}`
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase()),
        ),
        conversations,
        projectSort,
      );
      const header =
        `<div class="mp-library-head"><div class="mp-project-list-tabs" role="tablist" aria-label="${studioLabel('Project status')}">${(['active', 'archived'] as const).map(status => `<button type="button" role="tab" aria-selected="${status === projectStatus}" data-project-status-filter="${status}">${studioLabel(status === 'active' ? 'Active' : 'Archived')}</button>`).join('')}</div><div class="mp-library-actions">` +
        `<button type="button" data-library-search-toggle aria-label="${studioLabel('Search projects')}" aria-expanded="${searchingProjects}">${glyph('search')}</button>` +
        sortControl('projects', projectSort, [
          ['activity', studioLabel('Last updated')],
          ['created', studioLabel('Date created')],
          ['name', studioLabel('Alphabetical')],
        ]) +
        `<button type="button" class="mp-library-primary" data-library-create-project>${glyph('attach')} ${studioT('course.open')}</button></div></div>` +
        (searchingProjects
          ? `<label class="mp-library-search mp-project-search">${glyph('search')}<input type="search" data-library-search placeholder="${studioLabel('Search projects...')}" value="${escape(query)}" aria-label="${studioLabel('Search projects')}" /></label>`
          : '');
      const body =
        projects.length === 0 && projectStatus === 'active'
          ? empty(
              'projects',
              studioT('course.begin'),
              studioT('course.intro'),
              `<button type="button" class="mp-library-primary" data-library-create-project>${studioT('course.open')}</button>`,
            )
          : rows.length === 0
            ? `<p class="mp-library-nomatch">${query ? getStudioLanguage() === 'zh-CN' ? `找不到“${escape(query)}”` : `No projects matching “${escape(query)}”` : projectStatus === 'archived' ? studioLabel('No archived projects.') : studioLabel('No active projects.')}</p>`
            : `<div class="mp-library-cards">${rows.map(project => `<button type="button" class="mp-library-card" data-library-project="${escape(ProjectScope.key(project))}"><span class="mp-project-card-heading">${glyph('projects', 'large')}${project.starred ? `<span aria-label="Starred" title="Starred">${glyph('pinned-star')}</span>` : ''}</span><strong>${escape(project.name)}</strong><p>${escape(project.description || project.root)}</p><small>${conversations.filter(row => ProjectScope.contains(project, row)).length} ${getStudioLanguage() === 'zh-CN' ? '条对话' : 'conversations'}</small></button>`).join('')}</div>`;
      return header + body;
    }
    const routineSuggestionKeys = [
      ['brief', 'sunrise'],
      ['inbox', 'mailbox'],
      ['meeting', 'calendar'],
      ['review', 'checklist'],
      ['ideas', 'lightbulb'],
      ['monitor', 'binoculars'],
    ];
    function scheduledPreview(index: number) {
      const bar = (width: string) => `<i style="width:${width}"></i>`;
      const content =
        index === 0
          ? `<strong>${studioLabel("Today's brief")}</strong><span class="mp-mini-line"><b class="mp-mini-check">${glyph('check', 'micro')}</b>${bar('80px')}</span><span class="mp-mini-line"><b class="mp-mini-box"></b>${bar('56px')}</span>`
          : index === 1
            ? `<span class="mp-mini-line"><b class="mp-mini-priority"></b><strong>${studioLabel("High priority")}</strong></span>${bar('92%')}${bar('75%')}`
            : index === 2
              ? `<strong>${studioLabel("Product review")}</strong><small>${studioLabel("in 45 min")}</small><span class="mp-mini-people">${Array.from({length: 4}, () => `<b>${glyph('user', 'micro')}</b>`).join('')}</span>`
              : index === 3
                ? `<span class="mp-mini-line"><svg viewBox="0 0 36 36" class="mp-mini-ring"><circle cx="18" cy="18" r="14" fill="none" stroke="var(--mp-rule)" stroke-width="3"/><circle cx="18" cy="18" r="14" fill="none" stroke="var(--mp-focus)" stroke-width="3" stroke-linecap="round" stroke-dasharray="62.832 87.965"/></svg><span><strong>${studioLabel("5 completed")}</strong><small>${studioLabel("2 still open")}</small></span></span>`
                : index === 4
                  ? `<strong>${studioLabel("3 post ideas")}</strong>${['80px', '64px', '56px'].map((width, item) => `<span class="mp-mini-line"><small>${item + 1}.</small>${bar(width)}</span>`).join('')}`
                  : `<strong>${studioLabel("Mentioned on a podcast")}</strong>${bar('64px')}${bar('48px')}`;
      return `<span class="mp-scheduled-preview" aria-hidden="true"><span class="mp-scheduled-preview-card">${content}</span></span>`;
    }
    function scheduledPage() {
      const suggestions = routineSuggestionKeys.map(([key, mark]) => [
        studioT(`routine.${key}_title`),
        studioT(`routine.${key}_prompt`),
        mark,
      ]);
      const rows = trackers
        .filter(
          row =>
            row.trigger?.kind === 'schedule' &&
            String(row.task)
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase()),
        )
        .sort((a, b) =>
          scheduleSort === 'name'
            ? String(a.task).localeCompare(String(b.task))
            : scheduleSort === 'last'
              ? Number(b.lastRun?.startedAtMs || 0) -
                Number(a.lastRun?.startedAtMs || 0)
              : nextScheduledRun(a) - nextScheduledRun(b),
        );
      return (
        toolbar(
          sortControl('scheduled', scheduleSort, [
            ['next', studioT('routine.next')],
            ['name', studioT('routine.name')],
            ['last', studioT('routine.last')],
          ]) +
            `<button type="button" class="mp-library-primary" data-schedule-new>${studioT('routine.new')}</button>`,
        ) +
        (rows.length
          ? `<div class="mp-library-list">${rows.map(routineRow).join('')}</div>`
          : empty(
              'scheduled',
              studioT('routine.empty'),
              studioT('routine.empty_hint'),
            )) +
        `<div class="mp-library-suggestions"><h2>${studioT('routine.suggestions')}</h2><p>${studioT('routine.empty_hint')}</p><div>${suggestions.map(([title, prompt, mark], index) => `<button type="button" data-schedule-prompt="${escape(prompt)}" data-schedule-cadence="${index === 3 ? 'weekly' : 'daily'}"><span class="mp-suggestion-mark">${glyph(mark, 'large')}<span class="mp-suggestion-plus">${glyph('attach', 'large')}</span></span><span><strong>${title}</strong><p>${escape(prompt)}</p><small>${glyph('scheduled', 'micro')}${studioT('routine.materials')}</small></span>${scheduledPreview(index)}</button>`).join('')}</div></div>`
      );
    }

    function routineRow(row: RoutineRecord): string {
      const busy = pendingTrackers.has(row.trackerId) || row.running;
      const attention =
        row.lastRun?.status === 'waiting' ||
        row.lastRun?.status === 'incomplete';
      const cadence = row.trigger.calendar
        ? studioT(`routine.${row.trigger.calendar}`)
        : studioT('routine.interval', {
            minutes: Number(row.trigger.everyMs) / 60_000,
          });
      const next = attention
        ? studioT(`routine.${row.lastRun!.status}`) +
          (row.enabled ? '' : ` · ${studioT('routine.paused')}`)
        : row.enabled
          ? `${studioT('routine.next')}: ${nextScheduledRun(row) <= Date.now() ? studioT('routine.due') : new Date(nextScheduledRun(row)).toLocaleString()}`
          : studioT('routine.paused');
      const history = (row.runHistory || [])
        .map(
          run =>
            `<li><span>${studioT(`routine.${run.status}`)} · ${escape(new Date(run.finishedAtMs).toLocaleString(getStudioLanguage()))}${run.triggerKind === 'manual' ? ` · ${studioT('routine.manual')}` : ''}</span>${run.error ? `<p>${escape(run.error)}</p>` : ''}${run.conversationId ? `<button type="button" data-open="${escape(run.conversationId)}">${studioT('routine.open_result')}</button>` : ''}${run.conversationId ? (run.artifacts || []).map(artifact => `<button type="button" data-artifact-id="${escape(artifact.artifactId)}" data-artifact-conversation="${escape(run.conversationId)}">${studioT('routine.open_artifact')} · ${escape(artifact.name)}</button>`).join('') : ''}</li>`,
        )
        .join('');
      const runAction =
        attention && row.lastRun?.conversationId
          ? `<button type="button" data-open="${escape(row.lastRun.conversationId)}">${studioT('routine.continue')}</button>`
          : `<button type="button" data-tracker-run="${escape(row.trackerId)}" ${busy || attention ? 'disabled' : ''}>${studioT(row.running ? 'routine.running' : 'routine.run_now')}</button>`;
      return `<div class="mp-library-list-row mp-routine-row">${glyph('scheduled', 'large')}<div><strong>${escape(row.task)}</strong><small>${escape(cadence)} · ${escape(next)}${row.running ? ` · ${studioT('routine.running')}` : ''}</small><small>${escape(row.folderRoot || (row.sourceIds || []).map((id: string) => id.replace(/^source:attachment:/, '')).join(', '))}</small>${history ? `<details class="mp-tracker-history"><summary>${studioT('routine.history', {count: row.runHistory.length})}</summary><ul>${history}</ul></details>` : ''}<div class="mp-routine-actions">${runAction}<button type="button" data-tracker-edit="${escape(row.trackerId)}">${studioT('routine.edit')}</button><button type="button" data-tracker-toggle="${escape(row.trackerId)}" data-enabled="${!row.enabled}">${studioT(row.enabled ? 'routine.pause' : 'routine.resume')}</button><button type="button" data-tracker-remove="${escape(row.trackerId)}">${studioT('routine.remove')}</button></div></div></div>`;
    }
    function customizePage() {
      const tabs = ['skills', 'connectors', 'plugins'];
      const top = `<div class="mp-library-tabs mp-library-top-tabs">${tabs.map(tab => `<button type="button" data-customize-tab="${tab}" class="${customizeTab === tab ? 'is-on' : ''}">${studioLabel(tab[0].toUpperCase() + tab.slice(1))}</button>`).join('')}</div>`;
      const directory = `<div class="mp-library-tabs">${['yours', 'discover'].map(tab => `<button type="button" data-directory-tab="${tab}" class="${directoryTab === tab ? 'is-on' : ''}">${tab === 'yours' ? studioLabel('Yours') : studioLabel('Discover')}</button>`).join('')}</div>`;
      if (customizeTab === 'skills') {
        const entries = catalog?.skills || [];
        const sources = [
          ...new Set(entries.map(entry => entry.source || 'Local')),
        ];
        const filtered = sortSkills(
          entries.filter(
            entry =>
              (selectedSource === 'all' ||
                (entry.source || 'Local') === selectedSource) &&
              `${entry.name} ${entry.description} ${entry.source}`
                .toLocaleLowerCase()
                .includes(query.toLocaleLowerCase()),
          ),
          skillSort,
        );
        return (
          top +
          toolbar(
            `<select data-library-source aria-label="技能来源"><option value="all">${studioLabel("All sources")}</option>${sources.map(source => `<option ${selectedSource === source ? studioLabel('selected') : ''} value="${escape(source)}">${escape(source)}</option>`).join('')}</select>` +
              sortControl('skills', skillSort, [
                ['name', studioLabel('Name')],
                ['source', studioLabel('Source')],
                ...(entries.some(entry => entry.modifiedAt)
                  ? [['edited', studioLabel('Last edited')] as [string, string]]
                  : []),
              ]),
          ) +
          directory +
          (directoryTab === 'discover'
            ? '<p class="mp-library-note">选择技能后，对应的快捷命令会填入输入框。</p>'
            : '') +
          (filtered.length
            ? `<div class="${directoryTab === 'discover' ? 'mp-library-cards' : 'mp-library-list'}">${filtered.map(entry => `<button type="button" class="${directoryTab === 'discover' ? 'mp-library-card' : 'mp-library-list-row'}" data-library-skill="${escape(entry.name)}">${glyph('attach-skills', 'large')}<span><strong>${escape(entry.name)}</strong><p>${escape(entry.description || entry.whenToUse || '')}</p><small>${escape(entry.source || 'Local')}${entry.modifiedAt ? ` · ${new Date(entry.modifiedAt).toLocaleDateString()}` : ''}</small></span><span class="mp-library-trailing">${glyph('attach')}</span></button>`).join('')}</div>`
            : empty(
                'attach-skills',
                studioLabel('No matching skills'),
                catalog?.errors?.join(' · ') ||
                  '试试其他来源，或在设置里添加技能。',
              ))
        );
      }
      if (customizeTab === 'connectors') {
        const connectors = [
          {
            id: 'figma',
            name: 'Figma',
            type: studioLabel('Local plugin'),
            status: figmaConnected ? 'connected' : 'not-connected',
            description: '连接本任务的 Figma 插件，读取和编辑设计。',
          },
          ...(customInventory.connectors || []),
        ];
        const filtered = connectors.filter(
          row =>
            `${row.name} ${row.description || ''}`
              .toLocaleLowerCase()
              .includes(query.toLocaleLowerCase()) &&
            (connectorFilter === 'all' ||
              (row.status === 'connected') ===
                (connectorFilter === 'connected')),
        );
        if (directoryTab === 'discover') {
          return (
            top +
            toolbar() +
            directory +
            `<h2 class="mp-library-section-title">${studioLabel("Your custom connectors")}</h2><div class="mp-library-cards mp-connector-discover">${filtered.map(row => `<article class="mp-library-card" data-connector-card="${escape(row.id)}">${glyph('attach-connector', 'large')}<strong>${escape(row.name)}</strong><p>${escape(row.description || (row.type === 'stdio' ? '本机 stdio MCP 配置。' : '本机连接配置。'))}</p><small>${escape(row.type)} · ${escape(studioLabel(row.status))}</small>${row.error ? `<p class="mp-library-error">${escape(row.error)}</p>` : ''}${row.id === 'figma' ? `<button type="button" data-library-connector="figma">${glyph(figmaConnected ? 'check' : 'attach')}${figmaConnected ? studioLabel('Manage') : studioLabel('Connect')}</button>` : ''}</article>`).join('')}</div><p class="mp-library-note">这里只列出本机可用的连接配置，configured 不等于已连接。</p>`
          );
        }
        return (
          top +
          toolbar() +
          directory +
          `<div class="mp-library-tabs">${['all', 'connected', 'not-connected'].map(value => `<button type="button" data-connector-filter="${value}" class="${connectorFilter === value ? 'is-on' : ''}">${{all: studioLabel('All'), connected: studioLabel('Connected'), 'not-connected': studioLabel('Not connected')}[value]}</button>`).join('')}</div><div class="mp-connector-table"><div class="mp-connector-head"><span>${studioLabel("Connector")}</span><span>${studioLabel("Type")}</span><span>${studioLabel("Authorization")}</span><span>${studioLabel("Status")}</span></div>${filtered.map(row => `<div class="mp-connector-row"><span>${glyph('attach-connector', 'large')}<strong>${escape(row.name)}</strong></span><span>${escape(row.type || 'MCP')}</span><span>${studioLabel("Local")}</span>${row.id === 'figma' ? `<button type="button" data-library-connector="figma">${figmaConnected ? studioLabel('Manage') : studioLabel('Connect')}</button>` : `<span class="mp-library-connection-state" title="${escape(row.error || '')}">${escape(studioLabel(row.status))}</span>`}</div>`).join('')}</div><p class="mp-library-note">MCP 的 configured 仅表示本机配置有效；只有本任务实际配对的连接显示为已连接。</p>`
        );
      }
      const plugins = (customInventory.plugins || []).filter(row =>
        `${row.name} ${row.description}`
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase()),
      );
      return (
        top +
        toolbar() +
        directory +
        (plugins.length
          ? pluginDirectoryMarkup(plugins, directoryTab)
          : empty(
              'attach-plugins',
              directoryTab === 'yours'
                ? studioLabel('Local Harness plugins')
                : studioLabel('Discover plugins'),
              '此页读取本机插件目录的配置元数据；当前没有发现插件。配置状态不表示已启用或已批准。',
              `<button type="button" data-library-settings>${studioLabel("Open plugin settings")}</button>`,
            ))
      );
    }
    function chatsPage() {
      const rows = filterRows(conversations, query);
      const selection = selectingChats
        ? `<div class="mp-chat-bulk-toolbar"><label><input type="checkbox" data-chat-select-all ${rows.length && rows.every(row => selectedChats.has(row.id)) ? 'checked' : ''} /> ${studioLabel('Select all')}</label><span>${selectedChats.size} ${studioLabel('selected')}</span>${[
            ['archive', studioLabel('Archive')],
            ['unarchive', studioLabel('Unarchive')],
            ['delete', studioLabel('Delete')],
          ]
            .map(
              ([action, label]) =>
                `<button type="button" data-chat-bulk="${action}" ${!selectedChats.size || bulkBusy ? 'disabled' : ''}>${label}</button>`,
            )
            .join('')}</div>`
        : '';
      return (
        chatsHeadingMarkup(selectingChats, searchingChats, query) +
        selection +
        (rows.length
          ? `<div class="mp-library-list">${rows.map(row => `<div class="mp-library-chat-row">${selectingChats ? `<input type="checkbox" data-chat-select="${escape(row.id)}" aria-label="选择 ${escape(row.title || studioLabel('Untitled'))}" ${selectedChats.has(row.id) ? 'checked' : ''} />` : ''}<button type="button" data-open="${escape(row.id)}"><strong>${escape(row.title || studioLabel('Untitled'))}</strong><small>${new Date(Number(row.updatedAt || 0)).toLocaleDateString()}</small></button><button type="button" data-library-chat-menu="${escape(row.id)}" aria-label="会话操作">${glyph('row-more')}</button></div>`).join('')}</div>`
          : empty(
              'composer-aux1',
              studioLabel('No matching chats or tasks'),
              '修改搜索条件或过滤器，或者开始一个新任务。',
            ))
      );
    }
    function designPage() {
      const rows = designRows(designArtifacts, designTab, query);
      const filteredCanvases = designCanvases.filter(canvas => {
        const needle = query.trim().toLocaleLowerCase();
        if (!needle) {
          return true;
        }
        return `${canvas.title || ''} ${canvas.slug || ''}`
          .toLocaleLowerCase()
          .includes(needle);
      });
      const canvasSection = filteredCanvases.length
        ? `<section class="mp-design-date-group"><h2>Design Canvases</h2><div class="mp-design-group-items">${filteredCanvases
            .map(
              canvas =>
                `<button type="button" class="mp-library-list-row" data-open-design-canvas="${escape(canvas.slug || '')}">${glyph('design', 'large')}<span><strong>${escape(canvas.title || canvas.slug || 'Untitled canvas')}</strong><small>${escape(String(canvas.boardCount ?? 0))} boards</small></span><small>${canvas.updatedAt ? new Date(Number(canvas.updatedAt)).toLocaleDateString() : ''}</small></button>`,
            )
            .join('')}</div></section>`
        : '';
      const list =
        canvasSection +
        (rows.length
          ? `<div class="mp-design-results" data-layout="${designLayout}">${artifactDateGroups(
              rows,
            )
              .map(
                group =>
                  `<section class="mp-design-date-group"><h2>${escape(group.label)}</h2><div class="mp-design-group-items">${group.items.map(item => `<button type="button" class="mp-library-list-row" ${item.artifactId ? `data-artifact-id="${escape(item.artifactId)}" data-artifact-conversation="${escape(item.conversationId)}"` : `data-open="${escape(item.conversationId)}"`}>${designLayout === 'grid' ? `<span class="mp-artifact-preview">${artifactPreviewMarkup(item, designContents.get(`${item.artifactId}:${item.revision || 0}`))}</span>` : glyph(item.kind === 'image' ? 'image' : 'design', 'large')}<span><strong>${escape(item.name || item.summary || 'Untitled design')}</strong><small>${escape(item.from || '')}</small></span><small>${item.at ? new Date(Number(item.at)).toLocaleDateString() : ''}</small></button>`).join('')}</div></section>`,
              )
              .join('')}</div>`
          : filteredCanvases.length
            ? ''
            : '<p class="mp-library-note">还没有符合条件的设计产物。已生成的图像、设计文件和设计系统会显示在这里。</p>');
      return (
        toolbar(
          `<button type="button" data-design-layout aria-label="${designLayout === 'grid' ? 'List view' : 'Grid view'}">${glyph(designLayout === 'grid' ? 'layout-list' : 'layout-grid')}</button>`,
        ) +
        `<div class="mp-library-tabs"><button type="button" data-design-tab="designs" class="${designTab === 'designs' ? 'is-on' : ''}">Designs</button><button type="button" data-design-tab="systems" class="${designTab === 'systems' ? 'is-on' : ''}">Design systems</button></div><div class="mp-library-cards mp-design-templates">${[
          [
            'Slides',
            '帮我制作一份演示文稿，先确认主题、受众和参考材料。',
            'slides',
          ],
          ['Design', '帮我完成一项设计，先确认设计目标和参考材料。', 'design'],
          [
            'Design system',
            '帮我创建一个设计系统，先确认品牌和组件要求。',
            'system',
          ],
        ]
          .map(
            ([title, prompt, mark]) =>
              `<button type="button" class="mp-library-card" data-library-compose="${prompt}"><span class="mp-original-preview" data-original-preview="${mark}" aria-hidden="true"></span><strong>${title}</strong></button>`,
          )
          .join(
            '',
          )}</div>${list}<div class="mp-library-design-links"><button type="button" data-goto="stash">${glyph('attach-screenshot')}Browse captures and references</button><button type="button" data-goto="artifacts">${glyph('artifacts')}Open generated artifacts</button><button type="button" data-library-connector="figma">${glyph('design')}Connect Figma</button></div>`
      );
    }
    async function loadDesignContents() {
      const batch = designRows(designArtifacts, designTab, query).slice(0, 12);
      let cursor = 0;
      const worker = async () => {
        while (cursor < batch.length) {
          const item = batch[cursor++];
          const key = `${item.artifactId}:${item.revision || 0}`;
          if (
            !item.artifactId ||
            !item.conversationId ||
            designContents.has(key)
          ) {
            continue;
          }
          try {
            const result = await options.data.readArtifact(
              item.conversationId,
              item.artifactId,
            );
            designContents.set(
              key,
              result.ok ? String(result.artifact?.content || '') : '',
            );
          } catch {
            designContents.set(key, '');
          }
        }
      };
      await Promise.all(
        Array.from({length: Math.min(2, batch.length)}, () => worker()),
      );
      if (activeView === 'designs' && designLayout === 'grid') {
        paint();
      }
    }
    function mountProjectDetail(
      projectHost: HTMLElement,
      project: MagicPointerProject,
    ) {
        globalThis.ProjectWorkspace.mount(projectHost, project, conversations, {
          data: options.data,
          onPanel: kind => options.studyPanel(project, kind),
          onOpenMain: async () => {
            const result = await options.data.openStudyHome(ProjectScope.key(project));
            if (!result.ok || !result.id) {
              throw new Error(result.error || studioT('course.failed'));
            }
            if (projectHost.isConnected && selectedProjectKey === ProjectScope.key(project) && activeView === 'projects') {
              options.open?.(result.id);
              void options.refreshSidebar();
            }
          },
          draft: options.projectDraft?.(ProjectScope.key(project)),
          submissionError: projectSubmissionErrors.get(
            ProjectScope.key(project),
          ),
          onDraftChange: text => {
            projectSubmissionErrors.delete(ProjectScope.key(project));
            options.onProjectDraftChange?.(ProjectScope.key(project), text);
          },
          onBack: () => {
            options.show('projects');
          },
          onSubmit: prompt => {
            projectSubmissionErrors.delete(ProjectScope.key(project));
            options.startProjectChat(project, prompt);
          },
          onChanged: updated => {
            const oldKey = ProjectScope.key(project);
            const newKey = ProjectScope.key(updated);
            projects = projects.map(item =>
              ProjectScope.key(item) === oldKey ||
              ProjectScope.key(item) === newKey
                ? updated
                : item,
            );
            if (selectedProjectKey === oldKey) {
              selectedProjectKey = newKey;
            }
            void options.refreshSidebar();
          },
        });
    }
    function paint() {
      const host = document.getElementById(`library-${activeView}`);
      if (!host) {
        return;
      }
      host.innerHTML =
        (error
          ? `<p class="mp-library-error" role="status">${escape(error)}</p>`
          : '') +
        (activeView === 'projects'
          ? projectPage()
          : activeView === 'scheduled'
            ? scheduledPage()
            : activeView === 'customize'
              ? customizePage()
              : activeView === 'chats'
                ? chatsPage()
                : designPage());
      mountPreviews(host);
      const projectHost = host.querySelector<HTMLElement>(
        '.mp-project-detail-host',
      );
      const project = ProjectScope.find(projects, selectedProjectKey);
      document
        .querySelector<HTMLElement>('.mp-shell')
        ?.setAttribute(
          'data-project-detail',
          String(Boolean(projectHost && project)),
        );
      if (projectHost && project) {
        mountProjectDetail(projectHost, project);
      }
    }
    async function render(view: string, projectKey?: string) {
      const generation = ++renderGeneration;
      if (view === 'projects' && projectKey !== undefined) {
        selectedProjectKey = projectKey;
      }
      if (!hosts.includes(view)) {
        activeView = '';
        document
          .querySelector<HTMLElement>('.mp-shell')
          ?.removeAttribute('data-project-detail');
        return;
      }
      if (activeView !== view) {
        query = '';
      }
      activeView = view;
      error = '';
      const snapshot = view;
      try {
        const [nextConversations, nextProjects] = await Promise.all([
          options.data.conversations(),
          options.data.projects(),
          loadPictograms(),
        ]);
        if (generation !== renderGeneration || activeView !== snapshot) {
          return;
        }
        conversations = nextConversations;
        projects = nextProjects;
        if (view === 'designs') {
          const [artifactsRes, canvasesRes] = await Promise.all([
            options.data.artifacts(),
            typeof options.data.designList === 'function'
              ? options.data.designList()
              : Promise.resolve({ok: true, canvases: []}),
          ]);
          designArtifacts = artifactsRes;
          designCanvases = Array.isArray(canvasesRes?.canvases)
            ? canvasesRes.canvases
            : [];
          if (designLayout === 'grid') {
            void loadDesignContents();
          }
        }
        if (view === 'customize') {
          catalog = await options.data.slashDirectory();
          const inventory =
            await window.magicPointerDashboard?.extensions?.inventory();
          if (inventory?.ok) {
            customInventory = {
              plugins: (inventory.plugins?.items || []).map((item: any) => ({
                ...item,
                state: item.status,
              })),
              connectors: (inventory.mcp?.servers || []).map((item: any) => ({
                ...item,
                id: `mcp:${item.name}`,
                type: item.transport,
              })),
            };
            error = inventoryErrors(inventory);
          } else if (inventory) {
            error = String(inventory.error || '无法读取扩展目录。');
          }
          const conversationId = options.conversationId();
          const figma = conversationId
            ? await options.data.figmaStatus(conversationId)
            : null;
          figmaConnected = Boolean(figma?.ok && figma?.connections?.length);
        }
        if (view === 'scheduled') {
          const response =
            await window.magicPointerDashboard?.contextTrackers?.list();
          if (!response?.ok) {
            throw new Error(response?.error || '材料关注尚未就绪。');
          }
          trackers = response.trackers || [];
        }
      } catch (reason) {
        error = reason instanceof Error ? reason.message : String(reason);
      }
      if (activeView === snapshot && generation === renderGeneration) {
        paint();
      }
    }
    async function newSchedule(
      prompt = '',
      existing?: RoutineRecord,
      cadence = 'daily',
    ) {
      const sources = scheduledSources(conversations);
      const dialog = document.createElement('div');
      dialog.className = 'mp-library-dialog-mask';
      const initialDate = existing
        ? new Date(existing.trigger.startAtMs)
        : new Date();
      if (!existing) {
        initialDate.setDate(initialDate.getDate() + 1);
        initialDate.setHours(9, 0, 0, 0);
      }
      const pad = (value: number) => String(value).padStart(2, '0');
      const initialStart = `${initialDate.getFullYear()}-${pad(initialDate.getMonth() + 1)}-${pad(initialDate.getDate())}T${pad(initialDate.getHours())}:${pad(initialDate.getMinutes())}`;
      const title = studioT(existing ? 'routine.edit' : 'routine.new');
      const currentSource =
        existing?.folderRoot ||
        existing?.sourceIds
          ?.map((id: string) => id.replace(/^source:attachment:/, ''))
          .join(', ') ||
        '';
      dialog.innerHTML = `<form class="mp-library-dialog mp-routine-dialog" role="dialog" aria-modal="true" aria-label="${title}"><h2>${title}</h2><fieldset><label>${studioT('routine.task')}<textarea name="task" rows="4" maxlength="4000" required>${escape(existing?.task || prompt)}</textarea></label><label>${studioT('routine.source')}${existing ? `<output>${escape(currentSource)}</output>` : '<select name="source"></select>'}</label>${existing ? '' : `<div class="mp-routine-actions"><button type="button" data-schedule-pick="files">${studioT('routine.file')}</button><button type="button" data-schedule-pick="folder">${studioT('routine.folder')}</button></div>`}<label>${studioT('routine.cadence')}<select name="cadence">${['daily', 'weekly', 'monthly'].map(value => `<option value="${value}">${studioT(`routine.${value}`)}</option>`).join('')}${existing && !existing.trigger.calendar ? `<option value="interval">${studioT('routine.interval', {minutes: Number(existing.trigger.everyMs) / 60_000})}</option>` : ''}</select></label><label>${studioT('routine.first_run')}<input type="datetime-local" name="start" value="${initialStart}" required /></label><p data-month-hint hidden>${studioT('routine.month_hint')}</p><label>${studioT('routine.output')}<select name="output"><option value="draft">${studioT('routine.draft')}</option><option value="report">${studioT('routine.report')}</option></select></label></fieldset><p>${studioT('routine.hint')}</p><p class="mp-library-error" role="status"></p><footer><button type="button" data-schedule-cancel>${studioT('routine.cancel')}</button><button type="submit" class="mp-library-primary">${studioT(existing ? 'routine.save' : 'routine.new')}</button></footer></form>`;
      document.body.append(dialog);
      const cadenceField =
        dialog.querySelector<HTMLSelectElement>('[name=cadence]')!;
      const outputField =
        dialog.querySelector<HTMLSelectElement>('[name=output]')!;
      cadenceField.value = existing
        ? existing.trigger.calendar || 'interval'
        : cadence;
      outputField.value = existing?.outputType || 'draft';
      const showMonthHint = () => {
        dialog.querySelector<HTMLElement>('[data-month-hint]')!.hidden =
          cadenceField.value !== 'monthly';
      };
      cadenceField.addEventListener('change', showMonthHint);
      showMonthHint();
      const refreshSources = (selectedIndex = 0) => {
        const select = dialog.querySelector<HTMLSelectElement>('[name=source]');
        if (select) {
          select.innerHTML = sources.length
            ? sources
                .map(
                  (source, index) =>
                    `<option value="${index}">${escape(source.label)}</option>`,
                )
                .join('')
            : `<option value="">${studioT('routine.choose_source')}</option>`;
          select.value = sources.length ? String(selectedIndex) : '';
        }
      };
      refreshSources();
      dialog
        .querySelectorAll<HTMLButtonElement>('[data-schedule-pick]')
        .forEach(button => {
          button.addEventListener('click', async () => {
            button.disabled = true;
            try {
              const picked = await options.data.pickProjectFiles(
                '',
                button.dataset.schedulePick === 'folder' ? 'folder' : 'files',
              );
              if (!dialog.isConnected || picked.canceled) {
                return;
              }
              if (!picked.ok || !picked.paths?.length) {
                throw new Error(
                  picked.error || studioT('routine.choose_source'),
                );
              }
              for (const absolutePath of picked.paths) {
                sources.push({
                  absolutePath,
                  label: absolutePath,
                  sourceId: '',
                  conversationId: '',
                });
              }
              refreshSources(sources.length - picked.paths.length);
              dialog.querySelector('.mp-library-error')!.textContent = '';
            } catch (reason) {
              dialog.querySelector('.mp-library-error')!.textContent = String(
                reason instanceof Error ? reason.message : reason,
              );
            } finally {
              button.disabled = false;
            }
          });
        });
      dialog
        .querySelector('[data-schedule-cancel]')
        ?.addEventListener('click', () => dialog.remove());
      dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          dialog.remove();
        }
      });
      dialog.querySelector('form')!.addEventListener('submit', async event => {
        event.preventDefault();
        const source =
          sources[
            Number(
              dialog.querySelector<HTMLSelectElement>('[name=source]')?.value,
            )
          ];
        const task = (
          dialog.querySelector('[name=task]') as HTMLTextAreaElement
        ).value.trim();
        if (!task) {
          return;
        }
        const submit =
          dialog.querySelector<HTMLButtonElement>('[type=submit]')!;
        submit.disabled = true;
        dialog.querySelector('fieldset')!.disabled = true;
        submit.textContent = studioT('routine.saving');
        try {
          const startValue =
            dialog.querySelector<HTMLInputElement>('[name=start]')!.value;
          const startAtMs =
            existing && startValue === initialStart
              ? existing.trigger.startAtMs
              : new Date(startValue).getTime();
          if (!Number.isFinite(startAtMs)) {
            throw new Error(studioT('routine.invalid_start'));
          }
          if (!existing && !source) {
            throw new Error(studioT('routine.choose_source'));
          }
          const api = window.magicPointerDashboard?.contextTrackers;
          const result = existing
            ? await api?.update({
                trackerId: existing.trackerId,
                task,
                outputType: outputField.value,
                trigger:
                  cadenceField.value === 'interval'
                    ? {...existing.trigger, startAtMs}
                    : {
                        kind: 'schedule',
                        startAtMs,
                        calendar: cadenceField.value,
                      },
              })
            : await api?.create({
                task,
                sourcePath: source.absolutePath,
                cadence: cadenceField.value,
                startAtMs,
                outputType: outputField.value,
              });
          if (!result?.ok) {
            throw new Error(result?.error || studioT('routine.save_failed'));
          }
          dialog.remove();
          if (activeView === 'scheduled') {
            await render('scheduled');
          }
        } catch (reason) {
          dialog.querySelector('.mp-library-error')!.textContent =
            reason instanceof Error ? reason.message : String(reason);
          submit.disabled = false;
          dialog.querySelector('fieldset')!.disabled = false;
          submit.textContent = studioT(
            existing ? 'routine.save' : 'routine.new',
          );
        }
      });
      dialog.querySelector('textarea')?.focus();
    }
    for (const view of hosts) {
      const host = document.getElementById(`library-${view}`);
      host?.addEventListener('input', event => {
        const input = event.target as HTMLInputElement;
        if (!input.matches('[data-library-search]')) {
          return;
        }
        const start = input.selectionStart;
        query = input.value;
        paint();
        const next = host.querySelector<HTMLInputElement>(
          '[data-library-search]',
        );
        next?.focus();
        try {
          next?.setSelectionRange(start, start);
        } catch {
          /* type=search does not support selection in every Chromium build */
        }
      });
      host?.addEventListener('change', event => {
        const select = event.target as HTMLInputElement;
        if (select.matches('[data-library-source]')) {
          selectedSource = select.value;
          paint();
        }
        if (select.dataset.chatSelect) {
          if (select.checked) {
            selectedChats.add(select.dataset.chatSelect);
          } else {
            selectedChats.delete(select.dataset.chatSelect);
          }
          paint();
        }
        if (select.matches('[data-chat-select-all]')) {
          for (const row of filterRows(conversations, query)) {
            if (select.checked) {
              selectedChats.add(row.id);
            } else {
              selectedChats.delete(row.id);
            }
          }
          paint();
        }
      });
      host?.addEventListener('click', event => {
        const target = (event.target as Element).closest<HTMLElement>('button');
        if (!target) {
          return;
        }
        const d = target.dataset;
        if (
          d.projectStatusFilter === 'active' ||
          d.projectStatusFilter === 'archived'
        ) {
          projectStatus = d.projectStatusFilter;
          selectedProjectKey = '';
          paint();
        }
        if (d.librarySort) {
          if (d.librarySort === 'projects') {
            projectSort = String(d.sortValue);
          } else if (d.librarySort === 'scheduled') {
            scheduleSort = String(d.sortValue);
          } else {
            skillSort = String(d.sortValue);
          }
          paint();
        }
        if ('libraryCreateProject' in d) {
          void options.data.openProject().then(result => {
            if (result.ok && result.project) {
              projectStatus = 'active';
              options.show('projects', ProjectScope.key(result.project));
              void options.refreshSidebar();
            } else if (result.error) {
              error = result.error;
              paint();
            }
          });
        }
        if (d.openDesignCanvas) {
          (
            globalThis as typeof globalThis & {
              __mpPendingDesignCanvasSlug?: string;
            }
          ).__mpPendingDesignCanvasSlug = d.openDesignCanvas;
          options.show('design');
        }
        if (d.libraryProject) {
          options.show('projects', d.libraryProject);
        }
        if ('libraryCompose' in d) {
          options.compose(d.libraryCompose || '');
        }
        if (d.librarySkill) {
          options.compose(`/${d.librarySkill} `);
        }
        if (d.customizeTab) {
          customizeTab = d.customizeTab;
          query = '';
          selectedSource = 'all';
          paint();
        }
        if (d.directoryTab) {
          directoryTab = d.directoryTab;
          paint();
        }
        if (d.connectorFilter) {
          connectorFilter = d.connectorFilter;
          paint();
        }
        if (d.designTab) {
          designTab = d.designTab;
          paint();
          if (designLayout === 'grid') {
            void loadDesignContents();
          }
        }
        if ('designLayout' in d) {
          designLayout = designLayout === 'list' ? 'grid' : 'list';
          paint();
          if (designLayout === 'grid') {
            void loadDesignContents();
          }
        }
        if ('chatSelection' in d) {
          selectingChats = !selectingChats;
          if (!selectingChats) {
            selectedChats.clear();
          }
          paint();
        }
        if ('chatSearchToggle' in d) {
          searchingChats = !searchingChats;
          if (!searchingChats) {
            query = '';
          }
          paint();
          if (searchingChats) {
            host
              .querySelector<HTMLInputElement>('[data-library-search]')
              ?.focus();
          }
        }
        if ('librarySearchToggle' in d) {
          searchingProjects = !searchingProjects;
          if (!searchingProjects) {
            query = '';
          }
          paint();
          if (searchingProjects) {
            host
              .querySelector<HTMLInputElement>('[data-library-search]')
              ?.focus();
          }
        }
        if (d.chatBulk && !bulkBusy) {
          bulkBusy = true;
          paint();
          void applyBulkConversationAction([...selectedChats], d.chatBulk, id =>
            options.data.deleteConversation(id),
          ).then(async result => {
            result.completed.forEach(id => selectedChats.delete(id));
            bulkBusy = false;
            await render('chats');
            error = result.errors.join(' · ');
            paint();
            void options.refreshSidebar();
          });
        }
        if (d.libraryConnector) {
          options.connectFigma();
        }
        if ('librarySettings' in d) {
          options.show('settings');
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(
                `[data-settings-page="${d.librarySettings || 'plugins'}"]`,
              )
              ?.click(),
          );
        }
        if ('libraryFilters' in d) {
          filterMenu(target);
        }
        if ('scheduleNew' in d || 'schedulePrompt' in d) {
          void newSchedule(
            d.schedulePrompt || '',
            undefined,
            d.scheduleCadence,
          );
        }
        if (d.trackerEdit) {
          const existing = trackers.find(
            row => row.trackerId === d.trackerEdit,
          );
          if (existing) {
            void newSchedule('', existing);
          }
        }
        if (d.trackerToggle || d.trackerRemove || d.trackerRun) {
          const id = d.trackerToggle || d.trackerRemove || d.trackerRun!;
          if (pendingTrackers.has(id)) {
            return;
          }
          pendingTrackers.add(id);
          paint();
          void (async () => {
            let failure = '';
            try {
              const api = window.magicPointerDashboard?.contextTrackers;
              const response = await (d.trackerRun
                ? api?.runNow(id)
                : d.trackerToggle
                  ? api?.setEnabled(id, d.enabled === 'true')
                  : api?.remove(id));
              if (!response?.ok) {
                failure = response?.error || studioT('routine.run_failed');
              }
            } catch (reason) {
              failure =
                reason instanceof Error ? reason.message : String(reason);
            } finally {
              pendingTrackers.delete(id);
            }
            if (activeView === 'scheduled') {
              await render('scheduled');
              if (failure) {
                error = failure;
                paint();
              }
            }
          })();
        }
        if (d.libraryChatMenu) {
          const row = conversations.find(item => item.id === d.libraryChatMenu);
          if (!row) {
            return;
          }
          const local = sessionPreference(row.id);
          root.innerHTML = `<button type="button" data-chat-action="pin">${local.pinned ? 'Unpin' : 'Pin'}</button><button type="button" data-chat-action="rename">Rename</button><button type="button" data-chat-action="project">Change project</button><button type="button" data-chat-action="archive">${local.archived ? 'Unarchive' : 'Archive'}</button><button type="button" data-chat-action="delete" class="is-danger">Delete</button>`;
          root
            .querySelectorAll<HTMLElement>('[data-chat-action]')
            .forEach(button =>
              button.addEventListener('click', () => {
                const action = button.dataset.chatAction;
                if (action === 'pin') {
                  setSessionPreference(row.id, {pinned: !local.pinned});
                }
                if (action === 'archive') {
                  setSessionPreference(row.id, {archived: !local.archived});
                }
                if (action === 'rename') {
                  options.renameConversation(row.id, row.title || '');
                }
                if (action === 'project') {
                  options.changeProject(row.id, button);
                  return;
                }
                if (action === 'delete') {
                  closeMenu();
                  void options.data
                    .deleteConversation(row.id)
                    .then(async res => {
                      if (!res?.ok) {
                        error = res?.error || 'Could not delete conversation.';
                      }
                      await render('chats');
                      changed();
                    });
                  return;
                }
                closeMenu();
                changed();
              }),
            );
          positionMenu(target);
          requestAnimationFrame(() => {
            root.querySelector<HTMLElement>('button')?.focus({preventScroll: true});
          });
        }
      });
    }
    return {
      render,
      changed,
      filterMenu,
      groupMenu,
      closeMenu,
      openSidebarEditor,
      setProjectSubmissionError(key: string, message: string) {
        projectSubmissionErrors.set(key, message);
      },
      openProject(root: string) {
        options.show('projects', root);
      },
      setInventory(value: typeof customInventory) {
        customInventory = value;
        if (activeView === 'customize') {
          paint();
        }
      },
    };
  }
  const api = {
    preferences,
    filterRows,
    sections,
    sidebarRows,
    sidebarSections,
    setSidebarOption,
    addSidebarSection,
    groupMenuMarkup,
    sessionPreference,
    sessionUnread,
    sessionGroups,
    setSessionGroup,
    setFilter,
    setSessionPreference,
    movePinned,
    scheduledSources,
    nextScheduledRun,
    sortProjects,
    sortSkills,
    designRows,
    artifactPreviewMarkup,
    artifactDateGroups,
    applyBulkConversationAction,
    loadPictograms,
    pictogram,
    mountPreviews,
    inventoryErrors,
    submenuSide,
    chatsHeadingMarkup,
    pluginDirectoryMarkup,
    projectOptionsMarkup,
    createController,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  (globalThis as any).StudioLibraries = api;
})();
