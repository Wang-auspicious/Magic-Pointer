import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  autoPromoteDeliverableArtifact,
  projectArtifacts,
  type ContextSessionLike,
} from '../electron/runtime/artifacts';

const ROOT = process.cwd();
const ChatMarkdown = require('../electron/renderer/chat_markdown') as typeof import('../electron/renderer/chat_markdown');
const ChatView = require('../electron/renderer/chat_view') as typeof import('../electron/renderer/chat_view');

type FakeNode = {
  tagName?: string;
  className?: string;
  attrs?: Record<string, string>;
  textContent?: string;
  children?: Array<FakeNode | string>;
};

function findNodes(
  node: FakeNode | string | null | undefined,
  predicate: (n: FakeNode) => boolean,
  out: FakeNode[] = [],
): FakeNode[] {
  if (!node || typeof node === 'string') {
    return out;
  }
  if (predicate(node)) {
    out.push(node);
  }
  for (const child of node.children || []) {
    findNodes(child, predicate, out);
  }
  return out;
}

function attrOf(node: FakeNode, name: string): string {
  return String(node.attrs?.[name] ?? '');
}

function collectText(node: FakeNode | string | null | undefined): string {
  if (!node) {
    return '';
  }
  if (typeof node === 'string') {
    return node;
  }
  return (node.children || []).map(collectText).join('') || node.textContent || '';
}

test('chat_markdown turns bare filenames, Windows paths with spaces, and relative links into clickable blue open-file links', () => {
  const md = [
    '清单放在项目根目录了：`MP-resource-library-UI.md`',
    '本地文件：`cvpr2027-verified-top5.html`',
    '每条记录在 `D:\\MagicPointerData\\stash\\posts` 下的 `post.json`，完整路径 `D:\\Desktop\\Magic Pointer\\MP-resource-library-UI.md`。',
    '源码位置 `electron/main.ts:120-140`，参考文档 [UI 清单](MP-resource-library-UI.md)。',
    '不要误判网址 `https://code.claude.com/docs`、域名 `code.claude.com`、版本号 `v1.0.68` 或代码 `const x = 1`。',
  ].join('\n\n');

  const tree = ChatMarkdown.render(md) as unknown as FakeNode;
  const openFileNodes = findNodes(
    tree,
    n => attrOf(n, 'data-mp-chat-act') === 'open-file',
  );
  const paths = openFileNodes.map(n => attrOf(n, 'data-file-path'));

  assert.ok(paths.includes('MP-resource-library-UI.md'), `expected MP-resource-library-UI.md in ${JSON.stringify(paths)}`);
  assert.ok(paths.includes('cvpr2027-verified-top5.html'), `expected cvpr2027-verified-top5.html in ${JSON.stringify(paths)}`);
  assert.ok(paths.includes('post.json'), `expected post.json in ${JSON.stringify(paths)}`);
  assert.ok(
    paths.includes('D:\\Desktop\\Magic Pointer\\MP-resource-library-UI.md'),
    `expected Windows path with spaces in ${JSON.stringify(paths)}`,
  );
  assert.ok(
    paths.includes('electron/main.ts'),
    `expected line suffix stripped to electron/main.ts in ${JSON.stringify(paths)}`,
  );

  // Must NOT turn directories, URLs, domains, versions, or code statements into open-file links
  assert.ok(!paths.some(p => p.includes('stash\\posts')), 'directory without file ext must not be open-file link');
  assert.ok(!paths.some(p => p.includes('code.claude.com')), 'domain/URL must not be open-file link');
  assert.ok(!paths.some(p => p.includes('v1.0.68')), 'version string must not be open-file link');
  assert.ok(!paths.some(p => p.includes('const x')), 'code statement must not be open-file link');

  // Must retain mp-chat-file-pill class + data-mp-file-ref for backwards parity
  const mdCodeNode = openFileNodes.find(
    n => attrOf(n, 'data-file-path') === 'MP-resource-library-UI.md' && n.tagName?.toLowerCase() === 'code',
  );
  assert.ok(mdCodeNode, 'backtick filename should keep code tag');
  assert.match(attrOf(mdCodeNode, 'class'), /mp-chat-file-pill/);
  assert.equal(attrOf(mdCodeNode, 'data-mp-file-ref'), 'MP-resource-library-UI.md');
});

test('autoPromoteDeliverableArtifact promotes standalone created .md/.html deliverables and ignores temp/meta/code files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-auto-artifact-'));
  try {
    const startedMs = Date.now() - 1000;
    const reportPath = path.join(tmpDir, 'MP-resource-library-UI.md');
    fs.writeFileSync(
      reportPath,
      '# MagicPointer 前端 UI 资源清单\n\n' + '- 精选条目说明与视觉动效分析\n'.repeat(25),
      'utf8',
    );
    const tmpFile = path.join(tmpDir, '.tmp-review.md');
    fs.writeFileSync(tmpFile, '# temp\n' + 'x'.repeat(500), 'utf8');
    const codeFile = path.join(tmpDir, 'helper.ts');
    fs.writeFileSync(codeFile, 'export const a = 1;\n'.repeat(50), 'utf8');

    const session: ContextSessionLike = {
      id: 'sess-1',
      events: [],
      openTurn: 1,
      async append(type, data) {
        const ev = {
          seq: this.events.length + 1,
          ts: Date.now(),
          type,
          turn: 1,
          data,
        };
        this.events.push(ev);
        return ev;
      },
    };

    const promoted = await autoPromoteDeliverableArtifact(session, {
      cwd: tmpDir,
      startedMs,
      answer: '清单放在项目根目录了：`MP-resource-library-UI.md`',
      touchedPaths: [tmpFile, codeFile, reportPath],
    });
    assert.ok(promoted, 'expected standalone deliverable report to auto-promote');
    assert.equal(promoted.title, 'MagicPointer 前端 UI 资源清单');
    assert.equal(promoted.kind, 'markdown');
    assert.equal(promoted.filename, 'MP-resource-library-UI.md');
    assert.equal(projectArtifacts(session.events).length, 1);

    // Must not promote temp or code files when only those exist
    const session2: ContextSessionLike = {
      id: 'sess-2',
      events: [],
      openTurn: 1,
      async append(type, data) {
        const ev = {seq: this.events.length + 1, ts: Date.now(), type, turn: 1, data};
        this.events.push(ev);
        return ev;
      },
    };
    const skipped = await autoPromoteDeliverableArtifact(session2, {
      cwd: tmpDir,
      startedMs,
      answer: 'Updated helper.ts and cleaned .tmp-review.md',
      touchedPaths: [tmpFile, codeFile],
    });
    assert.equal(skipped, null);
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('chat_view renders 1:1 Claude artifact card + blue artifact pill above prose for promoted artifacts and legacy deliverable turns', () => {
  const turnWithArtifact = ChatView.assistantTurnNode({
    conversationId: 'conv-1',
    turnIndex: 0,
    answer: '本地文件：`cvpr2027-verified-top5.html`\n\n核验结果，简报：',
    artifacts: [
      {
        artifactId: 'art-cvpr-1',
        title: 'CVPR 2027 选题核验',
        kind: 'html',
        filename: 'cvpr2027-verified-top5.html',
      },
    ],
    trajectory: [
      {
        kind: 'tool',
        name: 'Write',
        text: JSON.stringify({file_path: 'cvpr2027-verified-top5.html'}),
        result: JSON.stringify({
          ok: true,
          created: true,
          filePath: 'cvpr2027-verified-top5.html',
          diffStat: {added: 900, removed: 0},
        }),
        callId: 'c1',
      },
    ],
  }) as unknown as FakeNode[];

  const root = turnWithArtifact[0];
  const compactCards = findNodes(root, n => attrOf(n, 'class').includes('mp-artifact-inline-pill'));
  assert.ok(compactCards.length >= 1, 'expected compact white Artifact card (Box 2)');
  assert.match(collectText(compactCards[0]), /CVPR 2027 选题核验/);

  const blueArtifactPills = findNodes(
    root,
    n => attrOf(n, 'class').includes('mp-chat-artifact-link') && attrOf(n, 'data-artifact-id') === 'art-cvpr-1',
  );
  assert.ok(blueArtifactPills.length >= 1, 'expected blue inline Artifact pill (Box 3)');

  const fileLinks = findNodes(
    root,
    n => attrOf(n, 'data-mp-chat-act') === 'open-file' && attrOf(n, 'data-file-path') === 'cvpr2027-verified-top5.html',
  );
  assert.ok(fileLinks.length >= 1, 'expected blue underlined local file link (Box 4)');

  // Legacy turn without turn.artifacts (like screenshot 2 with MP-resource-library-UI.md)
  const legacyTurn = ChatView.assistantTurnNode({
    conversationId: 'conv-2',
    turnIndex: 0,
    answer: '清单放在项目根目录了：`MP-resource-library-UI.md`\n\n我查了整个库，共有 2394 条。',
    request: {executionWorkspaceRoot: 'D:\\Desktop\\Magic Pointer'},
    trajectory: [
      {
        kind: 'tool',
        name: 'Read',
        text: JSON.stringify({file_path: 'D:\\Desktop\\Magic Pointer\\MP-resource-library-UI.md'}),
        result: '# MagicPointer 前端 UI 资源清单\n...',
        callId: 'r1',
      },
    ],
  }) as unknown as FakeNode[];
  const legacyRoot = legacyTurn[0];
  const legacyCards = findNodes(
    legacyRoot,
    n => attrOf(n, 'class').includes('mp-artifact-inline-pill') && attrOf(n, 'data-mp-chat-act') === 'open-file',
  );
  assert.ok(legacyCards.length >= 1, 'legacy deliverable turn should still show compact white card');
  assert.match(collectText(legacyCards[0]), /MP-resource-library-UI\.md/);
});

test('CSS and Studio right-pane preview support 1:1 Claude styling and live HTML/Markdown rendering', () => {
  const css = fs.readFileSync(
    path.join(ROOT, 'electron/renderer/chat_styles.css'),
    'utf8',
  );
  assert.match(
    css,
    /\.mp-chat-artifact-link\[data-artifact-id\][\s\S]*?background:\s*color-mix\(/,
    'Artifact inline link must have soft blue tinted pill background (Box 3)',
  );
  assert.match(
    css,
    /\.mp-chat-markdown\s+:not\(pre\)\s*>\s*code\.mp-chat-file-pill[\s\S]*?background:\s*transparent/,
    'File link in prose must NOT have reddish/gray code box background (Box 4)',
  );
  assert.match(
    css,
    /\.mp-artifact-inline-pill[\s\S]*?justify-content:\s*space-between/,
    'Compact white Artifact card must align chevron cleanly to the right edge (Box 2)',
  );

  const studio = fs.readFileSync(
    path.join(ROOT, 'electron/renderer/studio.ts'),
    'utf8',
  );
  assert.match(studio, /selectedProjectFileHtml/, 'Studio right pane must render HTML files live with Code toggle');
  assert.match(studio, /mp-preview-html/, 'Studio right pane must mount sandboxed HTML preview iframe');
});
