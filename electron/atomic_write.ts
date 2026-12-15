import {
  copyFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {dirname} from 'node:path';

let tempSeq = 0;
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  try {
    Atomics.wait(sleepBuffer, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback busy wait only if Atomics.wait is disallowed on thread.
    }
  }
}

export function atomicWriteFileSync(
  targetPath: string,
  content: string,
  options?: {
    rename?: typeof renameSync;
    copy?: typeof copyFileSync;
    sleep?: (ms: number) => void;
  },
): void {
  mkdirSync(dirname(targetPath), {recursive: true});
  const tmp = `${targetPath}.${process.pid}.${++tempSeq}.tmp`;
  const doRename = options?.rename ?? renameSync;
  const doCopy = options?.copy ?? copyFileSync;
  const doSleep = options?.sleep ?? sleepSync;
  writeFileSync(tmp, content, 'utf8');
  const delays = [25, 60, 120, 240, 400];
  let lastError: unknown;
  try {
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        doRename(tmp, targetPath);
        return;
      } catch (error) {
        lastError = error;
        const code = (error as NodeJS.ErrnoException)?.code || '';
        const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
        if (!retryable) {
          throw error;
        }
        if (attempt < delays.length) {
          doSleep(delays[attempt]);
        }
      }
    }
    // Final fallback on Windows when an external reader transiently blocks rename.
    doCopy(tmp, targetPath);
    rmSync(tmp, {force: true});
  } catch (error) {
    rmSync(tmp, {force: true});
    throw error ?? lastError;
  }
}
