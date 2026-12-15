import {closeSync, openSync, readSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';

export function libraryProjectDescription(project: {root: string; description?: string}): string {
  if (project.description?.trim()) {
    return project.description.trim();
  }
  if (!isAbsolute(project.root)) {
    return '';
  }
  let file: number | undefined;
  try {
    file = openSync(join(project.root, 'README.md'), 'r');
    const buffer = Buffer.alloc(8192);
    const size = readSync(file, buffer, 0, buffer.length, 0);
    return buffer.toString('utf8', 0, size).split(/\r?\n\s*\r?\n/u)
      .map(paragraph => paragraph.trim())
      .find(paragraph => paragraph.length >= 20 &&
        !/^(?:#|<|\[|!|\x60|[-*]\s|https?:)/u.test(paragraph))?.slice(0, 600) || '';
  } catch {
    return '';
  } finally {
    if (file !== undefined) {
      closeSync(file);
    }
  }
}
