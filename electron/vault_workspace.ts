import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {readdir, readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {
  parseVaultDocument,
  readVaultNote,
  searchVaultOverview,
  vaultDirectory,
  vaultOverview,
  type VaultDocument,
  type VaultOverview,
} from './knowledge_vault';

export interface VaultBinding {
  id: string;
  dir: string;
  name: string;
}

interface VaultSnapshot {
  binding: VaultBinding;
  overview: VaultOverview;
  docs: Map<string, VaultDocument>;
  unreadable: number;
}

function normalized(dir: string) {
  const key = path.resolve(dir);
  return process.platform === 'win32' ? key.toLowerCase() : key;
}

function contains(dir: string, file: string) {
  const rel = path.relative(dir, file);
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith('..' + path.sep) &&
    !path.isAbsolute(rel)
  );
}

function binding(dir: string, id: string): VaultBinding {
  return {id, dir: path.resolve(dir), name: path.basename(dir) || dir};
}

export function vaultEntryId(id: string, relative: string) {
  return 'vault:' + id + ':' + relative;
}

export function obsidianLink(vault: VaultBinding, relative: string) {
  return (
    'obsidian://open?vault=' +
    encodeURIComponent(vault.name) +
    '&file=' +
    encodeURIComponent(relative)
  );
}

export class VaultWorkspace {
  private readonly config: string;
  private readonly indexFile: string;
  private roots: VaultBinding[];
  private activeId: string;
  private snapshots?: VaultSnapshot[];
  private loading?: Promise<void>;
  private generation = 0;
  constructor(
    private readonly userData: string,
    fallback?: string,
  ) {
    this.config = path.join(userData, 'vault-config.json');
    this.indexFile = path.join(userData, 'vault-notes.sqlite');
    const saved = fs.existsSync(this.config)
      ? JSON.parse(fs.readFileSync(this.config, 'utf8'))
      : {};
    const dir = String(
      saved.vaultDir || fallback || path.join(userData, 'knowledge-vault'),
    );
    this.roots =
      Array.isArray(saved.vaults) && saved.vaults.length
        ? saved.vaults.map((v: VaultBinding) => binding(v.dir, v.id))
        : [binding(dir, 'primary')];
    this.activeId =
      this.roots.find(v => normalized(v.dir) === normalized(dir))?.id ||
      this.roots[0].id;
  }

  vaults(): VaultBinding[] {
    return this.roots.map(v => ({...v}));
  }

  active(): VaultBinding {
    return this.resolve(this.activeId);
  }

  resolve(id: string): VaultBinding {
    const root = this.roots.find(v => v.id === id);
    if (!root) {
      throw new Error('vault_not_bound');
    }
    return root;
  }

  destination(id?: string): VaultBinding {
    const root = this.resolve(id || this.activeId);
    if (!fs.existsSync(root.dir)) {
      if (root.dir === path.join(this.userData, 'knowledge-vault')) {
        fs.mkdirSync(root.dir, {recursive: true});
      } else {
        throw new Error('vault_offline');
      }
    }
    return root;
  }

  private configure(roots: VaultBinding[], active: VaultBinding) {
    fs.mkdirSync(this.userData, {recursive: true});
    const next = this.config + '.tmp';
    fs.writeFileSync(
      next,
      JSON.stringify({vaultDir: active.dir, vaults: roots}, null, 2),
      'utf8',
    );
    fs.renameSync(next, this.config);
    this.roots = roots;
    this.activeId = active.id;
    this.generation++;
    this.snapshots = undefined;
  }

  bind(dir: string) {
    if (!path.isAbsolute(dir) || !fs.statSync(dir).isDirectory()) {
      throw new Error('vault_not_directory');
    }
    const existing = this.roots.find(
      v => normalized(v.dir) === normalized(dir),
    );
    if (existing) {
      return existing;
    }
    if (this.roots.some(v => contains(v.dir, dir) || contains(dir, v.dir))) {
      throw new Error('vault_nested');
    }
    const target = binding(dir, randomUUID());
    this.configure([...this.roots, target], this.active());
    return target;
  }

  activate(id: string) {
    const target = this.destination(id);
    this.configure(this.roots, target);
    return target;
  }

  detach(id: string) {
    if (id === this.activeId) {
      throw new Error('choose_another_destination');
    }
    this.resolve(id);
    this.configure(
      this.roots.filter(v => v.id !== id),
      this.active(),
    );
    if (fs.existsSync(this.indexFile)) {
      const db = this.database();
      try {
        db.prepare('DELETE FROM notes WHERE vault=?').run(id);
      } finally {
        db.close();
      }
    }
  }

  private database() {
    fs.mkdirSync(this.userData, {recursive: true});
    const db = new DatabaseSync(this.indexFile);
    db.exec(
      'PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;',
    );
    db.exec(
      'CREATE TABLE IF NOT EXISTS notes(vault TEXT,root TEXT,file TEXT,size INTEGER,mtime REAL,document TEXT,PRIMARY KEY(vault,file))',
    );
    return db;
  }

  private cached(): VaultSnapshot[] {
    if (this.snapshots) {
      return this.snapshots;
    }
    const db = this.database();
    try {
      const select = db.prepare(
        'SELECT document FROM notes WHERE vault=? AND root=?',
      );
      this.snapshots = this.roots.map(v => {
        const docs = new Map<string, VaultDocument>();
        if (fs.existsSync(v.dir)) {
          for (const row of select.iterate(v.id, v.dir)) {
            const doc = JSON.parse(String(row.document)) as VaultDocument;
            docs.set(doc.note.filePath, doc);
          }
        }
        return {
          binding: v,
          docs,
          unreadable: 0,
          overview: vaultOverview(v.dir, [...docs.values()]),
        };
      });
      return this.snapshots;
    } finally {
      db.close();
    }
  }

  watch(onChange: () => void, onError: (error: Error) => void) {
    const watchers: fs.FSWatcher[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const update = async () => {
      if (this.loading) {
        await this.loading;
      }
      if (!stopped) {
        await this.refresh();
        onChange();
      }
    };
    for (const root of this.roots) {
      if (!fs.existsSync(root.dir)) {
        continue;
      }
      try {
        const watcher = fs.watch(root.dir, {recursive: true}, (event, name) => {
          if (
            name &&
            (!name.split(path.sep).every(vaultDirectory) ||
              (event !== 'rename' && !/\.md$/i.test(name)))
          ) {
            return;
          }
          clearTimeout(timer);
          timer = setTimeout(() => void update().catch(onError), 500);
        });
        watcher.on('error', onError);
        watchers.push(watcher);
      } catch (error) {
        onError(error as Error);
      }
    }
    return () => {
      stopped = true;
      clearTimeout(timer);
      for (const watcher of watchers) {
        watcher.close();
      }
    };
  }

  async ready() {
    if (
      !fs.existsSync(this.indexFile) ||
      this.cached().some(s => s.docs.size === 0 && fs.existsSync(s.binding.dir))
    ) {
      await this.refresh();
    }
    return this;
  }

  async refresh() {
    if (!this.loading) {
      this.loading = this.reconcile().finally(() => {
        this.loading = undefined;
      });
    }
    await this.loading;
    if (!this.snapshots) {
      return this.refreshAfterChange();
    }
    return this.overview();
  }

  private async refreshAfterChange() {
    await this.reconcile();
    return this.overview();
  }

  private async reconcile() {
    const generation = this.generation;
    const db = this.database();
    try {
      const result: VaultSnapshot[] = [];
      const insert = db.prepare(
        'INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?,?)',
      );
      const remove = db.prepare('DELETE FROM notes WHERE vault=? AND file=?');
      for (const root of this.roots) {
        const docs = new Map<string, VaultDocument>();
        const previous = this.snapshots?.find(s => s.binding.id === root.id);
        const old = new Map<string, {size: number; mtime: number}>();
        const changes: Array<{
          file: string;
          size: number;
          mtime: number;
          doc: VaultDocument;
        }> = [];
        let unreadable = 0;
        if (fs.existsSync(root.dir)) {
          for (const row of db
            .prepare(
              'SELECT file,size,mtime FROM notes WHERE vault=? AND root=?',
            )
            .iterate(root.id, root.dir)) {
            old.set(String(row.file), {
              size: Number(row.size),
              mtime: Number(row.mtime),
            });
          }
          const reuse = db.prepare(
            'SELECT document FROM notes WHERE vault=? AND file=?',
          );
          const folders = [root.dir];
          const files: string[] = [];
          while (folders.length) {
            const dir = folders.pop()!;
            try {
              for (const item of await readdir(dir, {withFileTypes: true})) {
                const file = path.join(dir, item.name);
                if (item.isDirectory() && vaultDirectory(item.name)) {
                  folders.push(file);
                } else if (item.isFile() && /\.md$/i.test(item.name)) {
                  files.push(file);
                }
              }
            } catch {
              unreadable++;
            }
          }
          for (let offset = 0; offset < files.length; offset += 24) {
            if (generation !== this.generation) {
              return;
            }
            await Promise.all(
              files.slice(offset, offset + 24).map(async file => {
                try {
                  const {size, mtimeMs: mtime} = await stat(file);
                  const known = old.get(file);
                  old.delete(file);
                  if (known?.mtime === mtime && known.size === size) {
                    const doc =
                      previous?.docs.get(file) ||
                      JSON.parse(String(reuse.get(root.id, file)?.document));
                    docs.set(file, doc);
                    return;
                  }
                  const doc = parseVaultDocument(
                    root.dir,
                    file,
                    await readFile(file, 'utf8'),
                    mtime,
                  );
                  changes.push({file, size, mtime, doc});
                  docs.set(file, doc);
                } catch {
                  unreadable++;
                }
              }),
            );
          }
          if (generation !== this.generation) {
            return;
          }
          db.exec('BEGIN');
          try {
            for (const {file, size, mtime, doc} of changes) {
              insert.run(
                root.id,
                root.dir,
                file,
                size,
                mtime,
                JSON.stringify(doc),
              );
            }
            for (const file of old.keys()) {
              remove.run(root.id, file);
            }
            db.exec('COMMIT');
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        }
        result.push({
          binding: root,
          docs,
          unreadable,
          overview: vaultOverview(root.dir, [...docs.values()]),
        });
      }
      if (generation === this.generation) {
        this.snapshots = result;
      }
    } finally {
      db.close();
    }
  }

  overview() {
    const snapshots = this.cached();
    return {
      vaultDir: this.active().dir,
      activeId: this.activeId,
      vaults: snapshots.map(s => ({
        ...s.binding,
        count: s.docs.size,
        available: fs.existsSync(s.binding.dir),
        unreadable: s.unreadable,
      })),
      notes: snapshots
        .flatMap(s =>
          s.overview.notes.map(note => ({
            ...note,
            vaultId: s.binding.id,
            vaultName: s.binding.name,
          })),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
      todos: snapshots.flatMap(s =>
        s.overview.todos.map(todo => ({
          ...todo,
          vaultId: s.binding.id,
          vaultName: s.binding.name,
        })),
      ),
    };
  }

  overviews(): VaultOverview[] {
    return this.cached().map(s => s.overview);
  }

  search(query: string, limit = 12, vaultId?: string) {
    const updated = new Map<string, number>();
    if (!query.trim()) {
      for (const note of this.overview().notes) {
        updated.set(
          vaultEntryId(note.vaultId, note.relativePath),
          note.updatedAt,
        );
      }
    }
    return this.cached()
      .filter(s => !vaultId || s.binding.id === vaultId)
      .flatMap(s =>
        searchVaultOverview(
          s.overview,
          query,
          limit,
          n => s.docs.get(n.filePath)?.body || '',
        ).map(hit => ({
          ...hit,
          entryId: vaultEntryId(s.binding.id, hit.relativePath),
          vaultId: s.binding.id,
          vaultName: s.binding.name,
          uri: obsidianLink(s.binding, hit.relativePath),
        })),
      )
      .sort((a, b) =>
        updated.size
          ? updated.get(b.entryId)! - updated.get(a.entryId)!
          : b.score - a.score || a.title.localeCompare(b.title),
      )
      .slice(0, limit);
  }

  read(id: string): ReturnType<typeof readVaultNote> & {
    vaultId: string;
    vaultName: string;
    entryId: string;
    uri: string;
  } {
    const named = /^vault:\/\/([^/]+)\/(.+)$/u.exec(id);
    if (named) {
      const candidates = this.roots.filter(root => root.name === named[1]);
      if (candidates.length !== 1) {
        throw new Error(
          candidates.length ? 'vault_name_ambiguous' : 'vault_not_bound',
        );
      }
      id = vaultEntryId(candidates[0].id, named[2]);
    }
    const match = /^vault:([^:]+):(.+)$/u.exec(id);
    const raw = match ? match[2] : id.replace(/^vault:/, '');
    const root = match
      ? this.resolve(match[1])
      : path.isAbsolute(raw)
        ? this.roots.find(v => contains(v.dir, raw))
        : this.active();
    if (!root) {
      return {
        ok: false,
        error: 'vault_not_bound',
        content: undefined,
        backlinks: undefined,
        entryId: '',
        uri: '',
        vaultId: '',
        vaultName: '',
      };
    }
    const snapshot = this.cached().find(s => s.binding.id === root.id)!;
    const note = readVaultNote(root.dir, raw, snapshot.overview);
    return {
      ...note,
      vaultId: root.id,
      vaultName: root.name,
      entryId: vaultEntryId(root.id, note.relativePath || raw),
      uri: obsidianLink(root, note.relativePath || raw),
    };
  }
}
