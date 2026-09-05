import path from 'node:path';

export function resolveConversationWorkspace(
  explicitRoot: unknown,
  threadRoot: unknown,
): string | null {
  const explicit = String(explicitRoot ?? '').trim();
  if (explicit) return explicit;
  const existing = String(threadRoot ?? '').trim();
  return existing || null;
}

export function workspaceCapabilityState(root: unknown) {
  const value = String(root ?? '').trim();
  return value
    ? { bound: true, codingTools: true, label: path.basename(path.normalize(value)) || value }
    : { bound: false, codingTools: false, label: '选择文件夹…' };
}
