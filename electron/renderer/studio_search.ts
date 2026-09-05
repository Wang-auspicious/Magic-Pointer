'use strict';

type StudioSearchKind = 'conversation' | 'project' | 'command' | 'skill' | 'route';

interface StudioSearchItem {
  kind: StudioSearchKind;
  key: string;
  label: string;
  detail: string;
  keywords: string[];
  target: any;
  updatedAt?: number;
}

interface StudioSearchInput {
  conversations?: readonly any[];
  projects?: readonly any[];
  commands?: readonly any[];
  skills?: readonly any[];
  routes?: readonly any[];
}

function buildStudioSearchIndex(input: StudioSearchInput): StudioSearchItem[] {
  const items: StudioSearchItem[] = [];

  // Conversations (cap 500)
  const convs = Array.isArray(input.conversations) ? input.conversations.slice(0, 500) : [];
  for (const c of convs) {
    if (!c) continue;
    const id = String(c.id || '');
    items.push({
      kind: 'conversation',
      key: `conversation:${id}`,
      label: String(c.title || id),
      detail: String(c.subtitle || c.workspaceRoot || ''),
      keywords: [String(c.workspaceRoot || '')].filter(Boolean),
      target: c,
      updatedAt: Number(c.updatedAt || c.createdAt || 0),
    });
  }

  // Projects (cap 100)
  const projs = Array.isArray(input.projects) ? input.projects.slice(0, 100) : [];
  for (const p of projs) {
    if (!p) continue;
    const root = String(p.root || '');
    items.push({
      kind: 'project',
      key: `project:${root}`,
      label: String(p.name || root),
      detail: root,
      keywords: [root],
      target: p,
      updatedAt: Number(p.lastOpenedAt || p.addedAt || 0),
    });
  }

  // Commands (cap 200)
  const cmds = Array.isArray(input.commands) ? input.commands.slice(0, 200) : [];
  for (const cmd of cmds) {
    if (!cmd) continue;
    const name = String(cmd.name || '');
    items.push({
      kind: 'command',
      key: `command:${name}`,
      label: `/${name}`,
      detail: String(cmd.description || ''),
      keywords: [name, String(cmd.description || '')],
      target: cmd,
    });
  }

  // Skills (cap 200)
  const sks = Array.isArray(input.skills) ? input.skills.slice(0, 200) : [];
  for (const s of sks) {
    if (!s) continue;
    const name = String(s.name || '');
    items.push({
      kind: 'skill',
      key: `skill:${name}`,
      label: name,
      detail: String(s.description || ''),
      keywords: [name, String(s.description || '')],
      target: s,
    });
  }

  // Routes (fixed)
  const rts = Array.isArray(input.routes) ? input.routes : [];
  for (const r of rts) {
    if (!r) continue;
    const id = String(r.id || '');
    items.push({
      kind: 'route',
      key: `route:${id}`,
      label: String(r.label || id),
      detail: String(r.description || ''),
      keywords: Array.isArray(r.keywords) ? r.keywords.map(String) : [],
      target: r,
    });
  }

  return items;
}

function searchStudioIndex(
  index: readonly StudioSearchItem[],
  query: string,
  limit: number = 20,
): StudioSearchItem[] {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return [];

  const matched: Array<{ item: StudioSearchItem; score: number }> = [];

  for (const item of index) {
    const labelLower = item.label.toLowerCase();
    const detailLower = item.detail.toLowerCase();
    const keywordsLower = item.keywords.map(k => k.toLowerCase());

    let score = Infinity;

    if (labelLower === needle || labelLower === `/${needle}`) {
      score = 0;
    } else if (labelLower.startsWith(needle) || labelLower.startsWith(`/${needle}`)) {
      score = 1;
    } else {
      const allTokens = [
        ...labelLower.split(/[\s/\\._-]+/),
        ...detailLower.split(/[\s/\\._-]+/),
        ...keywordsLower.flatMap(k => k.split(/[\s/\\._-]+/)),
      ].filter(Boolean);

      if (allTokens.some(t => t.startsWith(needle))) {
        score = 2;
      } else if (
        labelLower.includes(needle)
        || detailLower.includes(needle)
        || keywordsLower.some(k => k.includes(needle))
      ) {
        score = 3;
      }
    }

    if (score < Infinity) {
      matched.push({ item, score });
    }
  }

  matched.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    const timeA = a.item.updatedAt || 0;
    const timeB = b.item.updatedAt || 0;
    if (timeA !== timeB) return timeB - timeA;
    return a.item.label.localeCompare(b.item.label);
  });

  return matched.slice(0, Math.max(1, limit)).map(m => m.item);
}

const StudioSearchModule = { buildStudioSearchIndex, searchStudioIndex };
if (typeof module !== 'undefined' && module.exports) module.exports = StudioSearchModule;
if (typeof globalThis !== 'undefined') {
  (globalThis as typeof globalThis & { StudioSearch?: typeof StudioSearchModule }).StudioSearch = StudioSearchModule;
}
