import fs from 'node:fs';
import path from 'node:path';
import type {CollectedResource} from './resource_collection_contract';
import type {ResourcePost} from './resource_post';

export interface MarkdownExportEntry {
  item: CollectedResource;
  post?: ResourcePost | null;
}

function formatDateTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) {
    return '';
  }
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateSlug(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatBytes(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) {
    return '';
  }
  if (n >= 1024 * 1024 * 1024) {
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (n >= 1024 * 1024) {
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (n >= 1024) {
    return `${Math.round(n / 1024)} KB`;
  }
  return `${Math.round(n)} B`;
}

function yamlEscape(value: string): string {
  return `"${String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

function resolvePlatformLabel(
  item: CollectedResource,
  post?: ResourcePost | null,
): string {
  if (post?.platform) {
    return post.platform;
  }
  const url = String(item.collection?.url || '').toLowerCase();
  if (url.includes('x.com') || url.includes('twitter.com')) {
    return 'x';
  }
  if (url.includes('xiaohongshu.com') || url.includes('xhslink.com')) {
    return 'xiaohongshu';
  }
  if (url.includes('douyin.com') || url.includes('iesdouyin.com')) {
    return 'douyin';
  }
  if (
    url.includes('mp.weixin.qq.com') ||
    String(item.collection?.sourceAccount || '').startsWith('wechat-')
  ) {
    return 'wechat';
  }
  return url ? 'web' : 'local';
}

function resolveCanonicalUrl(
  item: CollectedResource,
  post?: ResourcePost | null,
): string {
  const raw = String(post?.url || item.collection?.url || '').trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (/(^|\.)(?:x|twitter)\.com$/i.test(parsed.hostname)) {
        const match = /^\/([^/]+)\/status\/(\d+)/i.exec(parsed.pathname);
        if (match) {
          return `https://x.com/${match[1]}/status/${match[2]}`;
        }
      }
    } catch {
      // Keep raw URL when malformed.
    }
    return raw;
  }
  if (post?.platform === 'x' && /^\d+$/.test(String(post.id || ''))) {
    const handle = String(post.author?.handle || '').replace(/^@+/, '').trim();
    return `https://x.com/${handle || 'i'}/status/${post.id}`;
  }
  return '';
}

function decodeBasicHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function resolveTitle(
  item: CollectedResource,
  post?: ResourcePost | null,
): string {
  const candidates = [
    post?.title,
    item.collection?.title,
    item.desc,
    post?.text,
    item.text,
  ];
  for (const raw of candidates) {
    const line = decodeBasicHtmlEntities(String(raw || ''))
      .replace(/\r/g, '')
      .split('\n')
      .map(s => s.trim())
      .find(Boolean);
    if (line && !/^https?:\/\/\S+$/i.test(line)) {
      return line.slice(0, 120);
    }
  }
  return item.id;
}

function resolveAuthor(
  item: CollectedResource,
  post?: ResourcePost | null,
): string {
  const name = String(post?.author?.name || item.collection?.authorName || '').trim();
  const handle = String(post?.author?.handle || '').trim();
  if (name && handle && !name.toLowerCase().includes(handle.replace(/^@/, '').toLowerCase())) {
    return `${name} (${handle.startsWith('@') ? handle : `@${handle}`})`;
  }
  return name || handle || '';
}

function sanitizeFilenameSegment(raw: string, maxLen: number): string {
  const cleaned = [...String(raw || '')]
    .map(ch => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, maxLen).replace(/-+$/g, '');
}

export function suggestedResourceMarkdownFilename(
  item: CollectedResource,
  post?: ResourcePost | null,
): string {
  const pubTs =
    post?.publishedAt ||
    item.collection?.publishedAt ||
    item.capturedAt ||
    Date.now();
  const datePart = formatDateSlug(pubTs);
  const authorPart = sanitizeFilenameSegment(
    post?.author?.handle?.replace(/^@+/, '') ||
      post?.author?.name ||
      item.collection?.authorName ||
      resolvePlatformLabel(item, post),
    24,
  );
  const titlePart = sanitizeFilenameSegment(resolveTitle(item, post), 48);
  const parts = [datePart, authorPart, titlePart].filter(Boolean);
  return `${parts.join('_') || item.id}.md`;
}

export function formatSingleResourceMarkdown(
  entry: MarkdownExportEntry,
  stashBaseDir: string,
  options: {includeFrontmatter?: boolean} = {},
): string {
  const {item, post} = entry;
  const includeFrontmatter = options.includeFrontmatter !== false;
  const title = resolveTitle(item, post);
  const platform = resolvePlatformLabel(item, post);
  const author = resolveAuthor(item, post);
  const sourceUrl = resolveCanonicalUrl(item, post);
  const publishedAt = formatDateTime(
    post?.publishedAt || item.collection?.publishedAt,
  );
  const capturedAt = formatDateTime(post?.capturedAt || item.capturedAt);
  const topics = [
    ...new Set([
      ...(item.collection?.tags || []),
      ...(item.collection?.autoTags || []),
    ]),
  ].filter(Boolean);
  const body = decodeBasicHtmlEntities(
    String(
      post?.text ||
        item.text ||
        item.collection?.sourceExcerpt ||
        item.collection?.summary ||
        '',
    ),
  )
    .replace(/\r\n/g, '\n')
    .trim();
  const note = String(item.collection?.note || '').trim();

  const lines: string[] = [];
  if (includeFrontmatter) {
    lines.push('---');
    lines.push(`id: ${yamlEscape(item.id)}`);
    lines.push(`title: ${yamlEscape(title)}`);
    lines.push(`platform: ${yamlEscape(platform)}`);
    if (author) {
      lines.push(`author: ${yamlEscape(author)}`);
    }
    if (sourceUrl) {
      lines.push(`source_url: ${yamlEscape(sourceUrl)}`);
    }
    if (publishedAt) {
      lines.push(`published_at: ${yamlEscape(publishedAt)}`);
    }
    if (capturedAt) {
      lines.push(`captured_at: ${yamlEscape(capturedAt)}`);
    }
    if (topics.length) {
      lines.push(`topics: [${topics.map(yamlEscape).join(', ')}]`);
    }
    lines.push('---', '');
  }

  lines.push(`# ${title}`, '');

  const metaBits: string[] = [];
  if (author) {
    metaBits.push(`**Author**: ${author}`);
  }
  metaBits.push(`**Platform**: ${platform}`);
  if (publishedAt) {
    metaBits.push(`**Published**: ${publishedAt}`);
  }
  if (sourceUrl) {
    metaBits.push(`**Source**: ${sourceUrl}`);
  }
  lines.push(`> ${metaBits.join(' · ')}`, '');

  if (body) {
    lines.push(body, '');
  }

  if (note) {
    lines.push('## Notes', '', note, '');
  }

  const localMediaLines: string[] = [];
  if (post?.media?.length) {
    let vidIdx = 0;
    let imgIdx = 0;
    let audIdx = 0;
    let fileIdx = 0;
    for (const m of post.media) {
      if (!m.localPath) {
        continue;
      }
      const abs = path.resolve(stashBaseDir, m.localPath);
      if (!fs.existsSync(abs)) {
        continue;
      }
      const sizeStr = formatBytes(m.bytes || fs.statSync(abs).size);
      const sizeTag = sizeStr ? ` (${sizeStr})` : '';
      if (m.kind === 'video') {
        vidIdx++;
        localMediaLines.push(`- **Video ${vidIdx}**${sizeTag}: \`${abs}\``);
      } else if (m.kind === 'image') {
        imgIdx++;
        localMediaLines.push(`- **Image ${imgIdx}**${sizeTag}: \`${abs}\``);
      } else if (m.kind === 'audio') {
        audIdx++;
        localMediaLines.push(`- **Audio ${audIdx}**${sizeTag}: \`${abs}\``);
      } else {
        fileIdx++;
        localMediaLines.push(`- **File ${fileIdx}**${sizeTag}: \`${abs}\``);
      }
    }
  } else if (item.relPath) {
    const abs = path.resolve(stashBaseDir, item.relPath);
    if (fs.existsSync(abs)) {
      localMediaLines.push(`- **Local file**: \`${abs}\``);
    }
  }
  if (localMediaLines.length) {
    lines.push('## Local Media', '', ...localMediaLines, '');
  }

  const extraLinks = (post?.links || []).filter(
    link => link && link !== sourceUrl && !/^https?:\/\/t\.co\//i.test(link),
  );
  if (extraLinks.length) {
    lines.push(
      '## Referenced Links',
      '',
      ...extraLinks.slice(0, 20).map(link => `- ${link}`),
      '',
    );
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function formatBatchResourceMarkdown(
  entries: readonly MarkdownExportEntry[],
  stashBaseDir: string,
): string {
  if (entries.length === 1) {
    return formatSingleResourceMarkdown(entries[0], stashBaseDir, {
      includeFrontmatter: true,
    });
  }
  const exportedAt = formatDateTime(Date.now());
  const toc = entries.map((entry, idx) => {
    const title = resolveTitle(entry.item, entry.post);
    const author = resolveAuthor(entry.item, entry.post);
    const plat = resolvePlatformLabel(entry.item, entry.post);
    return `${idx + 1}. **${title}** (${[plat, author].filter(Boolean).join(' · ')})`;
  });
  const sections = entries.map(entry =>
    formatSingleResourceMarkdown(entry, stashBaseDir, {
      includeFrontmatter: false,
    }),
  );
  return [
    `# Learning harness Resource Export (${entries.length} items)`,
    '',
    `> Exported at ${exportedAt}`,
    '',
    '## Contents',
    '',
    ...toc,
    '',
    '---',
    '',
    sections.join('\n---\n\n'),
  ].join('\n');
}

export function exportResourcesToFolder(
  entries: readonly MarkdownExportEntry[],
  stashBaseDir: string,
  targetDir: string,
): {dir: string; files: string[]; indexFile: string} {
  fs.mkdirSync(targetDir, {recursive: true});
  const usedNames = new Set<string>();
  const written: Array<{filename: string; title: string; author: string; platform: string; url: string}> = [];

  for (const entry of entries) {
    let filename = suggestedResourceMarkdownFilename(entry.item, entry.post);
    const stem = filename.replace(/\.md$/i, '');
    let suffix = 2;
    while (usedNames.has(filename.toLowerCase())) {
      filename = `${stem}_${suffix}.md`;
      suffix++;
    }
    usedNames.add(filename.toLowerCase());
    const content = formatSingleResourceMarkdown(entry, stashBaseDir, {
      includeFrontmatter: true,
    });
    fs.writeFileSync(path.join(targetDir, filename), content, 'utf8');
    written.push({
      filename,
      title: resolveTitle(entry.item, entry.post),
      author: resolveAuthor(entry.item, entry.post),
      platform: resolvePlatformLabel(entry.item, entry.post),
      url: resolveCanonicalUrl(entry.item, entry.post),
    });
  }

  const indexLines = [
    `# Learning harness Export Index (${written.length} items)`,
    '',
    `> Exported at ${formatDateTime(Date.now())}`,
    '',
    ...written.map(
      (row, idx) =>
        `${idx + 1}. [${row.title}](./${encodeURI(row.filename)}) — ${[row.platform, row.author].filter(Boolean).join(' · ')}${row.url ? ` · ${row.url}` : ''}`,
    ),
    '',
  ];
  const indexFile = path.join(targetDir, 'INDEX.md');
  fs.writeFileSync(indexFile, indexLines.join('\n'), 'utf8');
  return {
    dir: targetDir,
    files: written.map(w => path.join(targetDir, w.filename)),
    indexFile,
  };
}
