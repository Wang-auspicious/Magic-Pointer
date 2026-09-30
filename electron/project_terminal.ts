'use strict';

import fs from 'node:fs';
import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';

type TerminalEvent =
  | {
      type: 'output';
      stream: 'stdout' | 'stderr';
      text: string;
      sessionId?: string;
      sequence?: number;
      timestampMs?: number;
    }
  | {
      type: 'exit';
      code: number | null;
      sessionId?: string;
      sequence?: number;
      timestampMs?: number;
    };

interface ProjectTerminalStatus {
  directory: string;
  running: boolean;
  sessionId: string;
  commandCount: number;
}

function terminalErrorForDirectory(directory: string): Error | null {
  try {
    const stat = fs.statSync(directory);
    if (!stat.isDirectory()) {
      return new Error('terminal_working_directory_not_directory');
    }
    return null;
  } catch (_) {
    return new Error('terminal_working_directory_not_found');
  }
}

class ProjectTerminal {
  private child: ChildProcessWithoutNullStreams | null = null;

  private currentDirectory = '';

  private currentSessionId = '';

  private sequence = 0;

  private commandCount = 0;

  get running(): boolean {
    return this.child !== null;
  }

  get directory(): string {
    return this.currentDirectory;
  }

  get sessionId(): string {
    return this.currentSessionId;
  }

  status(): ProjectTerminalStatus {
    return {
      directory: this.currentDirectory,
      running: this.running,
      sessionId: this.currentSessionId,
      commandCount: this.commandCount,
    };
  }

  start(
    workingDirectory: string,
    onEvent: (event: TerminalEvent) => void,
  ): void {
    const directory = String(workingDirectory || '').trim();
    const directoryError = terminalErrorForDirectory(directory);
    if (directoryError) {
      throw directoryError;
    }
    this.stop();
    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-Command', '-'],
      {
        cwd: directory,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    this.child = child;
    this.currentDirectory = directory;
    this.currentSessionId = `terminal-${Date.now()}-${child.pid || 'pending'}`;
    this.sequence = 0;
    this.commandCount = 0;
    const sessionId = this.currentSessionId;
    let sequence = 0;
    const emit = (event: TerminalEvent): void => {
      const enriched = {
        ...event,
        sessionId,
        sequence: ++sequence,
        timestampMs: Date.now(),
      } as TerminalEvent;
      this.sequence = sequence;
      onEvent(enriched);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdin.write(
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding\n',
    );
    child.stdout.on('data', (text: string) =>
      emit({type: 'output', stream: 'stdout', text}),
    );
    child.stderr.on('data', (text: string) =>
      emit({type: 'output', stream: 'stderr', text}),
    );
    child.on('error', (error: Error) =>
      emit({type: 'output', stream: 'stderr', text: `${error.message}\n`}),
    );
    child.on('close', (code: number | null) => {
      if (this.child === child) {
        this.child = null;
      }
      emit({type: 'exit', code});
    });
  }

  write(input: string): boolean {
    if (!this.child || !this.child.stdin.writable) {
      return false;
    }
    const command = String(input || '').replace(/[\r\n]+$/, '');
    if (!command) {
      return false;
    }
    this.child.stdin.write(`${command}\n`);
    this.commandCount += 1;
    return true;
  }

  stop(): void {
    const child = this.child;
    if (!child) {
      return;
    }
    this.child = null;
    child.stdin.end();
    if (child.pid && process.platform === 'win32') {
      const killer = spawn(
        'taskkill.exe',
        ['/PID', String(child.pid), '/T', '/F'],
        {windowsHide: true, stdio: 'ignore'},
      );
      killer.unref();
    } else {
      child.kill();
    }
  }
}

export {ProjectTerminal};
export type {ProjectTerminalStatus, TerminalEvent};
