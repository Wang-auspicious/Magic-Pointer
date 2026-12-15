import {existsSync, mkdirSync} from 'node:fs';
import {readFile, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {projectPath} from './project_inspector';
import type {CollectedResource} from './resource_collection_contract';

export interface SummaryInput {
  title: string;
  text: string;
}

export interface LibraryDocument extends SummaryInput {
  id: string;
  file: string;
  summary: string;
  media: string;
  imported: number;
  excerpt: string;
}

export function cleanSummary(raw: string): string {
  const plain = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\s*(?:#{1,6}\s*|[-*>+•]\s+|\d+[.)、]\s+)/gmu, '')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/[*`]|__|~~|<\/?[a-z][^>]*>/gi, '')
    .replace(/^(?:内容)?摘要\s*[：:]\s*/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(plain).slice(0, 300).join('');
}

const filename = 'library-search.sqlite';

export function indexedDocuments(folder: string): Map<string, LibraryDocument> {
  const file = join(folder, filename);
  if (!existsSync(file)) {
    return new Map();
  }
  const db = new DatabaseSync(file, {readOnly: true});
  try {
    const rows = db
      .prepare('SELECT * FROM documents')
      .all() as unknown as LibraryDocument[];
    return new Map(rows.map(row => [row.id, row]));
  } finally {
    db.close();
  }
}

export function indexable(entry: CollectedResource): boolean {
  const c = entry.collection;
  return Boolean(
    c &&
    !c.trashedAt &&
    c.state !== 'ignored' &&
    (c.captureStatus === 'saved' || c.captureStatus === 'partial') &&
    (c.postPath || c.sourceExcerpt),
  );
}

export function sameSource(
  row: LibraryDocument,
  entry: CollectedResource,
): boolean {
  const c = entry.collection;
  return Boolean(
    c &&
    row.file === c.postPath &&
    row.excerpt === c.sourceExcerpt &&
    row.title === c.title,
  );
}

export class LibraryIndex {
  private readonly db: DatabaseSync;
  private readonly documents: Map<string, LibraryDocument>;
  constructor(readonly folder: string) {
    mkdirSync(folder, {recursive: true});
    this.db = new DatabaseSync(join(folder, filename));
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;',
    );
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, file TEXT, title TEXT, excerpt TEXT, text TEXT, media TEXT, imported INTEGER, summary TEXT)',
    );
    this.documents = indexedDocuments(folder);
  }

  summary(id: string): string {
    return this.documents.get(id)?.summary || '';
  }

  get(id: string): LibraryDocument | undefined {
    return this.documents.get(id);
  }

  prune(ids: Set<string>): void {
    const remove = this.db.prepare('DELETE FROM documents WHERE id=?');
    for (const id of this.documents.keys()) {
      if (!ids.has(id)) {
        remove.run(id);
        this.documents.delete(id);
      }
    }
  }

  async index(entry: CollectedResource): Promise<LibraryDocument | undefined> {
    const c = entry.collection!;
    const existing = this.get(entry.id);
    if (existing && sameSource(existing, entry)) {
      return existing;
    }
    let text = c.sourceExcerpt;
    let media = '';
    let imported = 0;
    if (c.postPath) {
      const path = projectPath(this.folder, c.postPath);
      const [raw, info] = await Promise.all([
        readFile(path, 'utf8'),
        stat(path),
      ]);
      const post = JSON.parse(raw);
      text = String(post.text || text || '');
      media = [
        ...new Set<string>(
          (post.media || []).map((m: {kind: string}) => m.kind),
        ),
      ].join(' ');
      imported = info.birthtimeMs;
    }
    const row: LibraryDocument = {
      id: entry.id,
      file: c.postPath,
      title: c.title,
      excerpt: c.sourceExcerpt,
      text,
      media,
      imported,
      summary: '',
    };
    this.db
      .prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?,?,?,?,?,?)')
      .run(row.id, row.file, row.title, row.excerpt, text, media, imported, '');
    this.documents.set(entry.id, row);
    return row;
  }

  save(row: LibraryDocument, summary: string): boolean {
    if (!summary || this.get(row.id) !== row) {
      return false;
    }
    this.db
      .prepare('UPDATE documents SET summary=? WHERE id=?')
      .run(summary, row.id);
    row.summary = summary;
    return true;
  }

  close(): void {
    this.db.close();
  }
}

export type Summarize = (
  input: SummaryInput[],
  signal: AbortSignal,
) => Promise<string[]>;

export class LibrarySummaries {
  private running?: Promise<void>;
  private readonly controller = new AbortController();
  private changed = false;
  private pending: LibraryDocument[] = [];
  private failures = 0;
  private error = '';
  constructor(
    private readonly index: LibraryIndex,
    private readonly list: () => CollectedResource[],
    private readonly summarize: Summarize,
    private readonly notify: (
      rows: Array<{id: string; summary: string}>,
    ) => void = () => {},
  ) {}

  status() {
    const entries = this.list().filter(indexable);
    return {
      total: entries.length,
      done: entries.filter(e => this.index.summary(e.id)).length,
      running: Boolean(this.running),
      error: this.error,
    };
  }

  stop(): void {
    this.controller.abort();
  }

  run(): Promise<void> {
    this.changed = true;
    if (!this.running) {
      this.failures = 0;
      this.error = '';
      this.running = this.process().finally(() => {
        this.running = undefined;
      });
    }
    return this.running;
  }

  private async prepare(): Promise<void> {
    this.changed = false;
    const entries = this.list();
    this.index.prune(new Set(entries.map(e => e.id)));
    const sorted = entries
      .filter(indexable)
      .sort((a, b) => b.capturedAt - a.capturedAt);
    this.pending = [];
    for (
      let i = 0;
      i < sorted.length && !this.controller.signal.aborted;
      i += 24
    ) {
      const docs = await Promise.all(
        sorted.slice(i, i + 24).map(e =>
          this.index.index(e).catch(() => {
            this.error = 'archive_unreadable';
            return undefined;
          }),
        ),
      );
      for (const row of docs) {
        if (row && !row.summary && (row.title.trim() || row.text.trim())) {
          this.pending.push(row);
        }
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }

  private async process(): Promise<void> {
    while (
      !this.controller.signal.aborted &&
      (this.changed || this.pending.length)
    ) {
      if (this.changed) {
        await this.prepare();
      }
      if (this.failures >= 3 || this.controller.signal.aborted) {
        return;
      }
      const consume = async () => {
        while (
          this.pending.length &&
          !this.changed &&
          this.failures < 3 &&
          !this.controller.signal.aborted
        ) {
          await this.batch(this.pending.splice(0, 8));
        }
      };
      await Promise.all(Array.from({length: 4}, consume));
    }
  }

  private async batch(rows: LibraryDocument[]): Promise<void> {
    const signal = this.controller.signal;
    if (signal.aborted || this.failures >= 3) {
      return;
    }
    try {
      const values = await this.summarize(
        rows.map(({title, text}) => ({title, text})),
        signal,
      );
      if (
        values.length !== rows.length ||
        values.some(value => !cleanSummary(value))
      ) {
        throw new Error('summary_incomplete');
      }
      if (this.failures < 3) {
        this.failures = 0;
      }
      if (signal.aborted) {
        return;
      }
      const current = new Map(this.list().map(e => [e.id, e]));
      const updates = [];
      for (const [i, row] of rows.entries()) {
        const entry = current.get(row.id);
        const summary = cleanSummary(values[i] || '');
        if (
          entry &&
          indexable(entry) &&
          sameSource(row, entry) &&
          this.index.save(row, summary)
        ) {
          updates.push({id: row.id, summary});
        }
      }
      if (updates.length) {
        this.notify(updates);
      }
      if (updates.length !== rows.length) {
        this.error = 'summary_incomplete';
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      if (
        error instanceof SyntaxError ||
        /summary_incomplete|summary_length/.test(String(error))
      ) {
        if (rows.length > 1) {
          const middle = Math.ceil(rows.length / 2);
          await this.batch(rows.slice(0, middle));
          await this.batch(rows.slice(middle));
        } else {
          this.error = 'summary_incomplete';
        }
        return;
      }
      this.error = /429|rate limit/i.test(String(error))
        ? 'rate_limit'
        : 'model_unavailable';
      this.failures += this.error === 'rate_limit' ? 3 : 1;
    }
  }
}
