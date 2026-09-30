'use strict';

import type {BrowserTabIdentity} from './browser_view_policy';

interface BrowserViewEntry<TView> {
  tab: BrowserTabIdentity;
  view: TView;
  active: boolean;
  visible: boolean;
  lastActivatedAt: number;
}

interface BrowserViewRegistryOptions {
  maxEntries?: number;
  now?: () => number;
}

interface BrowserViewOpenResult<TView> {
  entry: BrowserViewEntry<TView>;
  reused: boolean;
  evicted?: BrowserViewEntry<TView>;
}

/**
 * Owns the identity-to-WebContentsView mapping without owning Electron
 * windows. Main can provide a WebContentsView factory and destroy callback;
 * renderer tab state and browser view lifetime then use the same canonical
 * document key instead of replacing the previous page in a singleton slot.
 */
class BrowserViewRegistry<TView> {
  private readonly entries = new Map<string, BrowserViewEntry<TView>>();

  private readonly maxEntries: number;

  private readonly now: () => number;

  private activeKey = '';

  constructor(options: BrowserViewRegistryOptions = {}) {
    const configuredLimit = Number(options.maxEntries);
    this.maxEntries = Number.isFinite(configuredLimit)
      ? Math.max(1, Math.floor(configuredLimit))
      : Number.POSITIVE_INFINITY;
    this.now = options.now || Date.now;
  }

  get active(): BrowserViewEntry<TView> | undefined {
    return this.activeKey ? this.entries.get(this.activeKey) : undefined;
  }

  get size(): number {
    return this.entries.size;
  }

  open(
    tab: BrowserTabIdentity,
    create: () => TView,
  ): BrowserViewOpenResult<TView> {
    const existing = this.entries.get(tab.key);
    if (existing) {
      this.activate(tab.key);
      return {entry: existing, reused: true};
    }
    const entry: BrowserViewEntry<TView> = {
      tab,
      view: create(),
      active: true,
      visible: true,
      lastActivatedAt: this.now(),
    };
    this.entries.forEach(value => {
      value.active = false;
      value.visible = false;
    });
    this.entries.set(tab.key, entry);
    this.activeKey = tab.key;
    let evicted: BrowserViewEntry<TView> | undefined;
    while (this.entries.size > this.maxEntries) {
      const candidate = [...this.entries.values()]
        .filter(value => value.tab.key !== this.activeKey)
        .sort((left, right) => left.lastActivatedAt - right.lastActivatedAt)[0];
      if (!candidate) {
        break;
      }
      this.entries.delete(candidate.tab.key);
      evicted = candidate;
      break;
    }
    return {entry, reused: false, ...(evicted ? {evicted} : {})};
  }

  activate(key: string): BrowserViewEntry<TView> | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    this.entries.forEach(value => {
      value.active = value.tab.key === key;
      value.visible = value.tab.key === key;
    });
    entry.lastActivatedAt = this.now();
    this.activeKey = key;
    return entry;
  }

  hide(key = this.activeKey): void {
    const entry = this.entries.get(key);
    if (entry) {
      entry.visible = false;
    }
  }

  close(
    key: string,
    destroy: (view: TView) => void,
  ): BrowserViewEntry<TView> | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    this.entries.delete(key);
    destroy(entry.view);
    if (this.activeKey === key) {
      const next = [...this.entries.values()].sort(
        (left, right) => right.lastActivatedAt - left.lastActivatedAt,
      )[0];
      this.activeKey = next?.tab.key || '';
      if (next) {
        this.activate(next.tab.key);
      }
    }
    return entry;
  }

  closeAll(destroy: (view: TView) => void): void {
    for (const entry of this.entries.values()) {
      destroy(entry.view);
    }
    this.entries.clear();
    this.activeKey = '';
  }

  snapshot(): Array<BrowserViewEntry<TView>> {
    return [...this.entries.values()].map(entry => ({...entry, tab: {...entry.tab}}));
  }
}

export {BrowserViewRegistry};
export type {
  BrowserViewEntry,
  BrowserViewOpenResult,
  BrowserViewRegistryOptions,
};
