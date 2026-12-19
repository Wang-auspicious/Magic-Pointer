import {readFile, stat} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {projectPath} from './project_inspector';
import type {CollectedResource} from './resource_collection_contract';
import {ToolRegistry} from './runtime/tools';
import {
  indexedDocuments,
  sameSource,
  type LibraryDocument,
} from './library_index';

interface LibraryService {
  list(): CollectedResource[];
  post(id: string): {
    text: string;
    coverage: string;
    links?: string[];
    media?: Array<{kind: string}>;
  };
}

export interface LibrarySource extends LibraryService {
  document?(entry: CollectedResource): LibraryDocument | undefined;
  importedAt(entry: CollectedResource): Promise<number | null>;
  searchBody?(entry: CollectedResource): Promise<string>;
}

export function localResourceLibrary(
  service: LibraryService,
  baseDir: string,
): LibrarySource {
  let index: Map<string, LibraryDocument> | undefined;
  const document = (entry: CollectedResource) => {
    index ??= indexedDocuments(baseDir);
    const row = index.get(entry.id);
    return row && sameSource(row, entry) ? row : undefined;
  };
  const bodies = new Map<string, string>();
  return {
    document,
    list: () => service.list(),
    post: id => service.post(id),
    searchBody: async entry => {
      const saved = document(entry);
      if (saved) {
        return saved.text;
      }
      const file = entry.collection?.postPath;
      if (!file) {
        return '';
      }
      const cached = bodies.get(file);
      if (cached !== undefined) {
        return cached;
      }
      const content = JSON.parse(
        await readFile(projectPath(baseDir, file), 'utf8'),
      );
      const body = String(content.text || '');
      bodies.set(file, body);
      return body;
    },
    importedAt: async entry => {
      const saved = document(entry);
      if (saved?.imported) {
        return saved.imported;
      }
      const file = entry.collection?.postPath || entry.relPath;
      try {
        const info = await stat(projectPath(baseDir, file));
        return info.birthtimeMs > 0 ? info.birthtimeMs : null;
      } catch {
        return null;
      }
    },
  };
}

/** The desktop worker sees a read-only snapshot from the same local Library as the UI. */
export function storedResourceLibrary(baseDir: string): LibrarySource {
  let byId: Map<string, CollectedResource> | undefined;
  function entries(): Map<string, CollectedResource> {
    if (!byId) {
      let rows: CollectedResource[] = [];
      try {
        rows = JSON.parse(
          readFileSync(path.join(baseDir, 'index.json'), 'utf8'),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw error;
        }
      }
      byId = new Map(
        rows
          .filter(row => row.collection && !row.collection.trashedAt)
          .map(row => [row.id, row]),
      );
    }
    return byId;
  }
  return localResourceLibrary(
    {
      list: () => [...entries().values()],
      post: id => {
        const postPath = entries().get(id)?.collection?.postPath;
        if (!postPath) {
          throw new Error('未找到这条活动收藏的归档。');
        }
        return JSON.parse(readFileSync(projectPath(baseDir, postPath), 'utf8'));
      },
    },
    baseDir,
  );
}

function localDay(time: number): string {
  const date = new Date(time);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function libraryQueryTerms(input: unknown): string[] {
  const keywords = String(input ?? '')
    .toLowerCase()
    .replace(
      /(?:去|在|从)?(?:我的|我们(?:的)?)?(?:图书馆|资料库|资源库|收藏夹|library|resources)(?:里|中)?/giu,
      ' ',
    )
    .replace(
      /(?:帮我|给我|找一下|搜一下|找找|找出|搜搜|搜索|查询|寻找|跟我|有关的|相关的|关于|的资料|的文章|的收藏)/gu,
      ' ',
    )
    .replace(
      /(?:\s+(?:and|for|the|my)\s+)|(?<=[\p{Script=Han}])(?:和|与)(?=[\p{Script=Han}])/gu,
      ' ',
    );
  return [
    ...new Set(
      keywords
        .replace(
          /([\p{Script=Han}])(?=[a-z0-9])|([a-z0-9])(?=[\p{Script=Han}])/gu,
          '$& ',
        )
        .match(
          /[\p{Script=Han}a-z0-9]+(?:[|.+#_-][\p{Script=Han}a-z0-9+#]+)*/gu,
        ) || [],
    ),
  ].filter(
    term =>
      !/^(去|找|搜|里|的|请|一下|资料|收藏|文章|相关|find|the|my|and)$/u.test(
        term,
      ),
  );
}

const bilingualTerms = [
  ['光标', '指针', '鼠标指针', 'cursor', 'pointer'],
  [
    '重建',
    '复刻',
    '还原',
    '复现',
    'rebuild',
    'reconstruct',
    'recreate',
    'replicate',
  ],
  ['网页', '网站', 'website', 'webpage'],
  ['组件库', 'component library', 'component libraries'],
  ['软件工厂', 'software factory'],
  ['可视化', 'visualization', 'visualisation'],
  ['动效', '动画', 'animation', 'motion'],
  ['摘要', '总结', 'summary', 'summarize'],
  ['智能体', 'agent', 'agents'],
  ['记忆', 'memory', 'memories'],
  ['检索', '搜索', 'retrieval', 'search'],
  ['记忆', '记住', 'memory', 'memories'],
  ['长期记忆', '长时记忆', '长期记住', 'long-term memory', 'long term memory'],
  [
    '调参',
    '超参数',
    '参数调优',
    '调优',
    '超参',
    '涨点',
    'hyperparameter',
    'tuning',
  ],
  ['精度', '准确率', 'accuracy', 'precision'],
  ['卡住', '卡在', '卡基线', '停滞', '不动', 'plateau'],
  ['面试', 'interview'],
  ['被拒', '拒信', 'rejection'],
  ['鼠标', 'mouse'],
  ['大模型', '语言模型', 'llm', 'llms'],
  ['设计系统', 'design system'],
  ['开源', 'open source', 'open-source'],
  ['训练', 'training', 'train'],
  ['成本', 'cost', 'costs'],
  ['插件', '扩展', 'extension', 'plugin'],
];

const compoundPattern = new RegExp(
  bilingualTerms
    .flat()
    .filter(word => /^\p{Script=Han}+$/u.test(word))
    .sort((a, b) => b.length - a.length)
    .join('|'),
  'gu',
);
const segmenter = new Intl.Segmenter('zh', {granularity: 'word'});

function recallTerms(query: string): string[] {
  const terms = libraryQueryTerms(
    query
      .replace(
        /我记得|我之前|前阵子|以前|之前|大概|有一个|有个|那个|那篇|那条|那种|好像|似乎|收藏过|收藏的|叫什么|帮忙|找回|相关内容|印象中|能不能|跟着|可以|关于|一下子|帖子/gu,
        ' ',
      )
      .replace(compoundPattern, ' $& '),
  );
  const result = new Set<string>();
  for (const term of terms) {
    if (
      !/^\p{Script=Han}{4,}$/u.test(term) ||
      bilingualTerms.some(group => group.includes(term))
    ) {
      result.add(term);
      continue;
    }
    for (const word of segmenter.segment(term)) {
      if (word.isWordLike && word.segment.length > 1) {
        result.add(word.segment);
      }
    }
  }
  return [...result]
    .filter(
      word =>
        !/^(一个|一种|用|让|后|却|感觉|不错|信息|内容|有点|提到|说的|看到|看过|能把|用的|有人|当时|刚才|什么|这个|就是|如何|怎么|还有|可以|里面|东西|之前|那个|工具|能|个|过|在|我|有|了|上|吗|是|到|看|来|帮|一下|分享|介绍|讲的|用来)$/u.test(
          word,
        ),
    )
    .slice(0, 18);
}

interface SearchHit {
  id: string;
  title: string;
  snippet: string;
  url?: string;
  platform: string;
  matchedTerms: string[];
}

export async function findInLibrary(
  source: LibrarySource,
  raw: string,
  signal: AbortSignal,
) {
  const platform = /小红书|抖音|微信公众号|微信|推特/i.exec(raw)?.[0];
  const query = platform ? raw.replace(platform, ' ') : raw;
  const clues = recallTerms(query);
  if (!raw.trim() || (!clues.length && !platform)) {
    return {
      answer: '在 /找 后输入你记得的线索，例如「/找 拖动鼠标复刻网页的工具」。',
      ids: [],
    };
  }
  const result = (await libraryToolRegistry(source)
    .get('library_search')!
    .execute(
      {
        query,
        platform,
        limit: 8,
        dateField: 'saved',
        fuzzy: true,
      },
      {signal, tool_call_id: 'find'},
    )) as {total: number; items: SearchHit[]; nearMatches?: SearchHit[]};
  const hits = result.items.length ? result.items : result.nearMatches || [];
  if (!hits.length) {
    return {
      answer: '收藏中暂时没有匹配项。可以换个说法，或补充平台、作者、工具名。',
      ids: [],
    };
  }
  const heading = result.total
    ? '找到 ' + result.total + ' 条收藏，按相关性排列。'
    : '以下收藏符合部分线索，供你核对。';
  const answer = [
    heading,
    ...hits.map((hit, i) => {
      const title = /^https?:/i.test(hit.title) ? hit.snippet : hit.title;
      const name = (title || '收藏').replace(/[\r\n[\]]/g, ' ').slice(0, 80);
      const url =
        hit.platform === 'xiaohongshu' ? hit.url?.split('?')[0] : hit.url;
      const link =
        url && /^https?:\/\//i.test(url)
          ? '[' + name + '](' + url.replace(/\)/g, '%29') + ')'
          : name;
      const label =
        (
          {
            douyin: '抖音',
            xiaohongshu: '小红书',
            x: 'X',
            wechat: '微信',
          } as Record<string, string>
        )[hit.platform] ||
        hit.platform ||
        '本地';
      return (
        i +
        1 +
        '. ' +
        link +
        ' · ' +
        label +
        '\n' +
        (hit.snippet || '').replace(/\s+/g, ' ').slice(0, 200)
      );
    }),
  ].join('\n\n');
  return {answer, ids: hits.map(hit => hit.id)};
}

export function resolveLibraryNavigation(
  instruction: string,
  history: readonly {question?: string; answer?: string}[],
  source: LibrarySource,
) {
  const request = instruction.trim();
  if (!/(?:打开|跳转到?|进入|调出|点开|展示|给我看|^\/打开|\bopen\b)/i.test(request) ||
      /(?:不要|别|不准|不用|无法|不能|没法|怎么|怎样|如何|为什么|能否|能不能|打不开|don't|how to)/i.test(request) ||
      /(?:删除|编辑|发给|发送|总结|下载|导出|修改|转发|同步|取消收藏)/.test(request) ||
      !/(?:资源[库页]|收藏|图书馆|library|\/打开|帖子详情|MP的资源)/i.test(request)) {
    return null;
  }
  const command = (answer: string, resourceId?: string) => ({
    answer, command: {type: 'resources', ...(resourceId ? {resourceId} : {})},
  });
  if (/^(?:请|帮我|麻烦|直接|computer\s*use|cu|\s)*(?:打开|进入|调出|跳转到|open)\s*(?:(?:LH|Learning harness|MP|Magic Pointer)的?\s*)?(?:资源库|资源页|收藏夹|library)[。！.! ]*$/i.test(request)) {
    return command('已定位到资源库。');
  }
  const rows = source.list().filter(row => !row.collection?.trashedAt);
  const title = (row: typeof rows[number]) => String(row.collection?.title || row.desc || '').trim();
  const normalize = (value: string) => value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  const choices = (hits: typeof rows) => ({
    answer: '有多篇相关收藏，请用「/打开 标题」指定一篇。\n\n' +
      hits.slice(0, 6).map(row => '- ' + title(row)).join('\n'),
    command: {type: 'library-candidates'},
  });
  function resolve(text: string, direct: boolean) {
    const mentions = [...text.matchAll(/[《「“【]([^》」”】\n]{2,100})[》」”】]/g)].map(match => normalize(match[1]));
    const query = normalize(text.replace(/^\/打开\s*/, ''));
    const linked = rows.filter(row =>
      (row.id.length >= 8 && text.includes(row.id)) ||
      (row.collection?.url && text.includes(row.collection.url)));
    const exact = rows.filter(row => {
      const key = normalize(title(row));
      return key && (mentions.includes(key) || (direct && query === key));
    });
    const partial = rows.filter(row => {
      const key = normalize(title(row));
      return key.length >= 3 && (query.includes(key) ||
        mentions.some(phrase => phrase.length >= 3 && key.includes(phrase)));
    });
    const hits = linked.length ? linked : mentions.length > 1 ? partial : exact.length ? exact : partial;
    if (!hits.length) return null;
    return hits.length === 1 ? command('已找到《' + title(hits[0]) + '》。', hits[0].id) : choices(hits);
  }
  const explicit = resolve(request, true);
  if (explicit) return explicit;
  if (/(?:上面|刚才|前面|这[个篇条]|那[个篇条]|提到|之前|刚刚|that post)/i.test(request)) {
    for (const turn of history.slice(-10).reverse()) {
      for (const portion of [turn.answer, turn.question]) {
        const found = portion && resolve(portion, false);
        if (found) return found;
      }
    }
  }
  if (!/(?:上面|刚才|前面|这[个篇条]|那[个篇条]|提到|\/打开|帖子详情|[《「“])/i.test(request)) return null;
  return {answer:'没有定位到唯一的收藏。请用「/打开 标题」指定，或用「/找 关键词」检索。',command:{type:'library-candidates'}};
}

export function libraryToolRegistry(source: LibrarySource): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register({
    name: 'library_search',
    effect: 'read',
    used_backend: 'resource_library',
    description:
      'Search my saved MP Library / Resources / 资料库 / 图书馆 / 收藏夹. 用户要找自己收藏过的资料时先用此工具。query 写主题关键词，在标题、摘要、别名、作者、标签、项目和归档正文中匹配。用户只记得零散线索时传 fuzzy=true 自动分词，nearMatches 是候选，须用原文核对，按相关性排序。返回匹配总数、来源、链接及 ID，用 library_read 阅读。来源账号 obsidian、旧助手、笔记同步助手指同一导入来源。平台 wechat 表示微信。day 用本机日期 YYYY-MM-DD 或 today/yesterday/day_before_yesterday。默认按本机归档文件创建日（导入），saved 按原始收藏日。limit 仅限制返回条数。',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: {
        sourceAccount: {type: 'string'},
        platform: {
          fuzzy: {
            type: 'boolean',
            description: '按自然语言提取记忆线索，并返回部分匹配候选。',
          },
          type: 'string',
          description:
            'x、xiaohongshu、wechat 等；查多个平台用 x|xiaohongshu。',
        },
        query: {
          type: 'string',
          description:
            '用少量区分度高的关键词；同义词和翻译用 | 组合，例如：组件|component 界面|interface。空格分隔的各组须同时匹配。',
        },
        mediaKind: {
          type: 'string',
          enum: ['video', 'image', 'audio'],
          description: '只匹配归档中确实包含该种媒体的收藏。',
        },
        day: {
          type: 'string',
          pattern:
            '^(today|yesterday|day_before_yesterday|[0-9]{4}-[0-9]{2}-[0-9]{2})$',
        },
        dateField: {type: 'string', enum: ['imported', 'saved']},
        limit: {type: 'integer', minimum: 1, maximum: 50},
        offset: {type: 'integer', minimum: 0},
      },
    },
    execute: async (args, context) => {
      const matches = (text: string, key: string) =>
        String(text || '')
          .toLowerCase()
          .includes(
            String(args[key] ?? '')
              .trim()
              .toLowerCase(),
          );
      const now = new Date();
      if (args.day === 'yesterday') {
        now.setDate(now.getDate() - 1);
      }
      if (args.day === 'day_before_yesterday') {
        now.setDate(now.getDate() - 2);
      }
      const day = ['today', 'yesterday', 'day_before_yesterday'].includes(
        String(args.day),
      )
        ? localDay(+now)
        : args.day;
      const terms = args.fuzzy
        ? recallTerms(String(args.query || ''))
        : libraryQueryTerms(args.query);
      const groups = terms.map(term => {
        const words = term.split('|');
        const aliases = bilingualTerms.filter(set =>
          words.some(word => set.includes(word)),
        );
        return {term, synonyms: [...new Set([...words, ...aliases.flat()])]};
      });
      const platforms = String(args.platform || '')
        .toLowerCase()
        .split(/[|,/，、]/u)
        .map(
          value =>
            ({
              小红书: 'xiaohongshu',
              微信公众号: 'wechat',
              抖音: 'douyin',
              推特: 'x',
              微信: 'wechat',
              twitter: 'x',
            })[value.trim()] || value.trim(),
        )
        .filter(Boolean);
      let unknownDateCount = 0;
      let earliestSaved = Infinity;
      let latestSaved = -Infinity;
      async function inspect(entry: CollectedResource) {
        context.signal.throwIfAborted();
        const c = entry.collection;
        if (!c || c.trashedAt) {
          return;
        }
        const accounts =
          c.sourceAccount === '笔记同步助手'
            ? c.sourceAccount + ' Obsidian 旧助手 奥C店'
            : c.sourceAccount;
        if (
          !matches(accounts, 'sourceAccount') ||
          (platforms.length > 0 &&
            !platforms.includes(String(c.platform).toLowerCase()))
        ) {
          return;
        }
        // Metadata can prove a match without reopening a potentially large article.
        const title = String(c.title || entry.desc || '').toLowerCase();
        const tags = [
          ...(c.tags || []),
          ...(c.autoTags || []),
          ...(c.projectSuggestions || []).flatMap(p => [
            p.projectName,
            p.topic,
          ]),
        ];
        const labels = tags.join(' ').toLowerCase();
        const document = source.document?.(entry);
        const digest = document?.summary || '';
        const normalizedDigest = digest.toLowerCase();
        const excerpt = [
          c.authorName,
          c.sourceExcerpt,
          c.note,
          c.summary,
          entry.text,
        ]
          .join(' ')
          .toLowerCase();
        let relevance = 0;
        let proof = '';
        const matchedTerms: string[] = [];
        let normalizedBody = '';
        if (terms.length) {
          let body: string | undefined;
          for (const {term, synonyms} of groups) {
            if (synonyms.some(s => title.includes(s))) {
              relevance += 9;
            } else if (synonyms.some(s => labels.includes(s))) {
              relevance += 7;
            } else if (synonyms.some(s => normalizedDigest.includes(s))) {
              relevance += 6;
            } else if (synonyms.some(s => excerpt.includes(s))) {
              relevance += 3;
            } else if (c.postPath) {
              if (body === undefined) {
                try {
                  body =
                    document?.text ??
                    (source.searchBody
                      ? await source.searchBody(entry)
                      : source.post(entry.id).text || '');
                } catch {
                  body = '';
                }
                normalizedBody = body.toLowerCase();
              }
              const found = synonyms.find(s => normalizedBody.includes(s));
              if (!found) {
                continue;
              }
              const at = normalizedBody.indexOf(found);
              relevance += 1;
              proof ||= body.slice(Math.max(0, at - 40), at + 110);
            } else {
              continue;
            }
            matchedTerms.push(term);
          }
          if (matchedTerms.length === 0) {
            return;
          }
        }
        if (args.mediaKind) {
          if (!c.postPath) {
            return;
          }
          try {
            if (
              !(document
                ? document.media.split(' ').includes(String(args.mediaKind))
                : source
                    .post(entry.id)
                    .media?.some(m => m.kind === args.mediaKind))
            ) {
              return;
            }
          } catch {
            return;
          }
        }
        const time =
          args.dateField === 'saved'
            ? entry.capturedAt
            : await source.importedAt(entry);
        let exact = matchedTerms.length === terms.length;
        if (args.fuzzy && matchedTerms.length > 1) {
          const context = [
            title,
            labels,
            normalizedDigest,
            c.authorName,
            c.note,
            c.summary,
          ]
            .join(' ')
            .toLowerCase();
          const outside = groups.filter(
            group =>
              matchedTerms.includes(group.term) &&
              !group.synonyms.some(word => context.includes(word)),
          );
          if (outside.length > 1) {
            const text =
              normalizedBody || document?.text.toLowerCase() || excerpt;
            let together = false;
            for (let start = 0; start < text.length; start += 240) {
              const span = text.slice(start, start + 480);
              if (
                outside.every(group =>
                  group.synonyms.some(word => span.includes(word)),
                )
              ) {
                together = true;
                break;
              }
            }
            if (!together) {
              exact = false;
              relevance /= 4;
            }
          }
        }
        if (exact && !time) {
          unknownDateCount++;
        }
        if (day && (!time || localDay(time) !== day)) {
          return;
        }
        if (exact && entry.capturedAt > 0) {
          earliestSaved = Math.min(earliestSaved, entry.capturedAt);
          latestSaved = Math.max(latestSaved, entry.capturedAt);
        }
        return {
          exact,
          id: entry.id,
          title: c.title || entry.desc,
          sourceAccount: c.sourceAccount,
          platform: c.platform,
          author: c.authorName,
          url: c.url || undefined,
          tags: c.tags,
          autoTags: c.autoTags,
          projects: c.projectSuggestions?.map(p => p.projectName),
          snippet:
            digest ||
            proof ||
            String(c.summary || c.sourceExcerpt || '').slice(0, 180),
          relevance,
          matchedTerms,
          savedDay: localDay(entry.capturedAt),
          matchedDay: time ? localDay(time) : null,
          time: time || 0,
        };
      }
      const entries = source.list();
      const rows: Array<NonNullable<Awaited<ReturnType<typeof inspect>>>> = [];
      const partial: typeof rows = [];
      for (let i = 0; i < entries.length; i += 16) {
        const page = await Promise.all(entries.slice(i, i + 16).map(inspect));
        for (const row of page) {
          if (row) {
            if (row.exact) {
              rows.push(row);
            } else {
              partial.push(row);
            }
          }
        }
      }
      rows.sort(
        (a, b) =>
          b.relevance - a.relevance ||
          b.time - a.time ||
          a.id.localeCompare(b.id),
      );
      const offset = Number(args.offset ?? 0);
      return {
        total: rows.length,
        matchedTerms: terms,
        ...(rows.length === 0 && partial.length
          ? {
              nearMatches: partial
                .sort(
                  (a, b) =>
                    (args.fuzzy ? b.relevance - a.relevance : 0) ||
                    b.matchedTerms.length - a.matchedTerms.length ||
                    b.relevance - a.relevance ||
                    b.time - a.time,
                )
                .slice(0, args.fuzzy ? 8 : 5)
                .map(({id, title, platform, url, snippet, matchedTerms}) => ({
                  id,
                  title,
                  platform,
                  url,
                  snippet,
                  matchedTerms,
                })),
              note: '这些候选只符合部分线索，不计入 total。用 library_read 核对再回答；资料不足时说明还缺哪条证据。',
            }
          : {}),
        savedDays: Number.isFinite(earliestSaved)
          ? {first: localDay(earliestSaved), last: localDay(latestSaved)}
          : null,
        day,
        dateField: args.dateField ?? 'imported',
        unknownDateCount,
        items: rows
          .slice(offset, offset + Number(args.limit ?? 15))
          .map(({time: _time, exact: _exact, ...fields}) => fields),
      };
    },
  });
  registry.register({
    name: 'library_read',
    effect: 'read',
    used_backend: 'resource_library',
    description:
      '以 library_search 返回的 ID 阅读当前活动收藏的离线文章正文；长文用 nextOffset 继续。',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: {type: 'string'},
        offset: {type: 'integer', minimum: 0},
      },
    },
    execute: args => {
      const entry = source
        .list()
        .find(
          row =>
            row.id === args.id && row.collection && !row.collection.trashedAt,
        );
      if (!entry?.collection) {
        throw new Error('未找到这条活动收藏。');
      }
      const c = entry.collection;
      const body = c.postPath
        ? source.post(entry.id)
        : {
            text: c.sourceExcerpt || entry.text || '',
            coverage: c.coverage || '仅有收藏摘录',
          };
      const offset = Number(args.offset ?? 0);
      const end = offset + 8000;
      return {
        id: entry.id,
        title: c.title,
        url: c.url || undefined,
        summary: source.document?.(entry)?.summary || c.summary || '',
        links: body.links || [],
        mediaKinds: [...new Set((body.media || []).map(media => media.kind))],
        tags: c.tags,
        autoTags: c.autoTags,
        projectSuggestions: c.projectSuggestions,
        text: body.text.slice(offset, end),
        coverage: body.coverage,
        nextOffset: end < body.text.length ? end : null,
      };
    },
  });
  return registry;
}
