import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export type GitProject = {
  root: string;
  name: string;
  branch: string;
  branches: string[];
  checkedAt: number;
};

type CacheEntry = GitProject | {root: string; checkedAt: number; error: string};

const cache = new Map<string, CacheEntry>();
const normalize = (root: string) => path.resolve(root).replace(/[\\/]+$/, '').toLocaleLowerCase();

async function git(root: string, args: string[]): Promise<string> {
  const result = await execFileAsync('git.exe', ['-C', root, ...args], {
    windowsHide: true,
    timeout: 1800,
    maxBuffer: 128 * 1024,
  });
  return String(result.stdout || '').trim();
}

export async function inspectGitProject(root: string): Promise<GitProject | null> {
  const resolved = path.resolve(root);
  const key = normalize(resolved);
  const existing = cache.get(key);
  if (existing) {
    return 'error' in existing ? null : existing;
  }
  try {
    const [repo, branch, branchesText] = await Promise.all([
      git(resolved, ['rev-parse', '--show-toplevel']),
      git(resolved, ['branch', '--show-current']),
      git(resolved, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']),
    ]);
    if (!repo) {
      throw new Error('not_git_repository');
    }
    const canonical = path.resolve(repo);
    const value: GitProject = {
      root: canonical,
      name: path.basename(canonical) || canonical,
      branch: branch || '(detached)',
      branches: branchesText.split(/\r?\n/).map(item => item.trim()).filter(Boolean),
      checkedAt: Date.now(),
    };
    cache.set(normalize(canonical), value);
    cache.set(key, value);
    return value;
  } catch (error) {
    cache.set(key, {
      root: resolved,
      checkedAt: Date.now(),
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export async function preloadGitProjects(
  roots: readonly string[],
): Promise<GitProject[]> {
  const values = await Promise.all(roots.map(root => inspectGitProject(root)));
  return values
    .filter((value): value is GitProject => Boolean(value))
    .filter((value, index, all) => all.findIndex(item => normalize(item.root) === normalize(value.root)) === index)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function cachedGitProjects(): GitProject[] {
  return [...cache.values()]
    .filter((value): value is GitProject => !('error' in value))
    .filter((value, index, all) => all.findIndex(item => normalize(item.root) === normalize(value.root)) === index);
}

export function clearGitProjectCache(root?: string): void {
  if (!root) {
    cache.clear();
    return;
  }
  cache.delete(normalize(root));
}
