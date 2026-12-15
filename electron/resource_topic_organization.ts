import {basename} from 'node:path';
import type {ResourceCollection} from './resource_collection_contract';
import type {
  CollectedResource,
  ResourceProjectSuggestion,
} from './resource_collection_contract';

export interface OrganizationProject {
  id: string;
  name: string;
  root: string;
  description?: string;
  goal?: string;
  instructions?: string;
  sharedFiles?: string[];
  documents?: Array<{name: string}>;
  recentWork?: string[];
  archived?: boolean;
  paused?: boolean;
}

// These tags are assigned by the importer and describe the capture channel.
const captureTags = new Set(['X 喜欢', 'X 书签', '微信图片']);

export function resourceTopics(collection: ResourceCollection): Set<string> {
  return new Set([...(collection.tags || []), ...(collection.autoTags || [])]
    .filter(tag => tag && !captureTags.has(tag)));
}

// These aliases join common bilingual subjects. Repeated names from the
// library and vocabulary from current projects provide open-ended subjects.
const subjects = [
  {
    name: 'Agent 技能',
    pattern:
      /\b(?:agent skills?|skill\.md|skill library|skill registry)\b|技能库|智能体技能|技能编排/i,
    task: '选一项重复操作，对照文章列出触发条件、所需输入和输出，再用一个以往的任务试跑。',
  },
  {
    name: 'Agent 运行时',
    pattern:
      /\b(?:agent harness|agent runtime|agent loop|tool calling|context engineering)\b|智能体运行时|上下文工程|工具调用/i,
    task: '选一条现有会话回放，对照文中做法，检查工具选择与中断后的继续执行。',
  },
  {
    name: 'AI 编程',
    pattern:
      /\b(?:claude code|coding agents?|code review|agentic coding)\b|代码审查|代码评审|编程智能体|编码智能体/i,
    task: '选一个边界清楚的代码改动，对照资料中的方法记录生成结果、评审发现和返工情况。',
  },
  {
    name: '交互设计',
    pattern:
      /交互设计|交互动效|界面动效|交互原型|interaction design|microinteractions?|motion design/i,
    task: '选择项目中一次真实交互，按资料做出可操作的原型，检查操作反馈与不同状态的转换。',
  },
  {
    name: '计算机视觉',
    pattern:
      /计算机视觉|图像分割|目标检测|computer vision|object detection|image segmentation|\bopencv\b/i,
    task: '选一张项目已经标注的图像，复现资料中的处理步骤，比较输出与标注的偏差。',
  },
  {
    name: '设计系统',
    pattern:
      /设计系统|组件库|设计令牌|design systems?|design tokens?|component librar(?:y|ies)|figma/i,
    task: '选一个已有组件，对照资料中的做法做一版变体，比较视觉状态与一致性。',
  },
  {
    name: '数据可视化',
    pattern:
      /数据可视化|可视化图表|数据图表|交互图表|图表库|data visu[a-z]+|\b(?:d3\.js|vega-lite|echarts)\b/i,
    task: '用项目中的一组数据复现文中的表达方式，比较图形编码和原有视图的可读性。',
  },
  {
    name: '软件工厂',
    pattern:
      /软件工厂|软件交付流水线|交付流水线|持续交付|software factor(?:y|ies)|continuous delivery|ci\s*\/\s*cd/i,
    task: '从现有交付流程选一个步骤，用同一输入比较采用这项做法前后的结果与人工检查点。',
  },
  {
    name: '多智能体协作',
    pattern:
      /多智能体|多代理协作|智能体编排|multi[- ]?agents?|agent orchestration/i,
    task: '挑一项已有任务，对照资料拆分角色和交接条件，记录哪一步需要人工确认。',
  },
  {
    name: '检索增强生成',
    pattern: /检索增强|检索增广|retrieval[- ]augmented|\bRAG\b/i,
    task: '用一个已知答案的问题比较检索结果，检查资料中的做法是否改善原文引用。',
  },
  {
    name: '光学字符识别',
    pattern: /文字识别|光学字符识别|\bOCR\b/i,
    task: '选一份有标准答案的图像样本，对照资料的方法比较识别差异。',
  },
];

const genericTerms = new Set(
  (
    '继续 全部 ' +
    '最后 最先 最早 不知道 是不是 有没有 有意思 有趣 最好的 最棒的 神器 一下 试一下 看一下 看看 怎么样 真的 确实 感觉 竟然 非常 其实 工作 东西 大家 很多 一些 这次 今天 昨天 明天 ' +
    'the and from with about that your this into using what how why best new for are all can out get not you our its has will have one more than via com www http https github ' +
    'AI agent agents 智能体 工具 产品 项目 软件 开发 学习 研究 数据 技术 实现 分析 方案 应用 模型 设计 系统 使用 介绍 教程 示例 文件 资料 文章 收藏 笔记 代码 内容 资源 实践 功能 平台 ' +
    '一个 我们 自己 这个 如何 为什么 什么 有关 进行 可能 已经 最新 全新 发布 分享 推荐 终于 所有 首次 直接 完整 通过 方法 帮助 可以 没有 发现 需要 支持 解决 带来 起来 做到 能够 打开 看到 这些 以及 其他 一起 最近 以后 之前 现在 关于 相关 微信 公众号 小红书 待读'
  )
    .toLowerCase()
    .split(/\s+/),
);
const segmenter = new Intl.Segmenter('zh', {granularity: 'word'});
const namedTools =
  /^(?:claude|anthropic|openai|codex|react|vue|svelte|figma|rust|python|typescript|notion|obsidian|blender|unity|gemini|deepseek|pytorch|numpy|docker|kubernetes|slurm|postgresql|sqlite|hermes|kimi|mcp|jsx|tailwind|framer|gsap|svg|webgl|webgpu)$/i;
const technicalNoun =
  /(?:器|模型|系统|网络|算法|芯片|引擎|组件|框架|传感|识别|标定|分割|检测|建模|渲染|图谱|协议|数据集|可视化|机器人|工作流|智能体|医学|疾病|能源|生态|材料|实验)$/u;

function distinctive(term: string): boolean {
  return (
    namedTools.test(term) ||
    technicalNoun.test(term) ||
    (/[a-zA-Z]/.test(term) &&
      /[A-Z].*[A-Z]|[a-z][A-Z]|[a-zA-Z]\d|\d[a-zA-Z]/.test(term))
  );
}

function plain(raw = ''): string {
  return raw
    .replace(/^\s*---\r?\n[\s\S]*?\r?\n---/u, '')
    .replace(/!\[\[[^\]]*\]\]|https?:\/\/[^\s)\]]+|<[^>]+>/giu, ' ')
    .replace(
      /^(?:作者名称|公众号名称|发布时间|source|author|saved|tags|url|id)[:：].*$/gimu,
      '',
    )
    .trim();
}

function terms(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const {segment, isWordLike} of segmenter.segment(text)) {
    const key = segment.toLowerCase();
    if (
      isWordLike &&
      segment.length >= 2 &&
      segment.length <= 35 &&
      /\p{L}/u.test(segment) &&
      !genericTerms.has(key)
    ) {
      result.set(key, segment);
    }
  }
  return result;
}

function mentions(text: string, term: string): boolean {
  if (/\p{Script=Han}/u.test(term)) {
    return text.includes(term);
  }
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?:^|[^a-z0-9])' + escaped + '(?![a-z0-9])', 'i').test(
    text,
  );
}

function prepareProject(project: OrganizationProject) {
  const projectText = [
    project.name,
    project.goal,
    project.description,
    project.instructions?.slice(0, 1200),
    ...(project.documents || []).slice(0, 12).map(doc => basename(doc.name)),
    ...(project.sharedFiles || []).slice(0, 12).map(file => basename(file)),
  ]
    .filter(Boolean)
    .join(' ');
  const recentTitles = (project.recentWork || []).slice(0, 8);
  const recent = recentTitles.join(' ');
  return {
    project,
    words: terms(projectText),
    subjects: subjects.filter(s => s.pattern.test(projectText)),
    recentWords: terms(recent),
    recentSubjects: subjects.filter(s => s.pattern.test(recent)),
    focus: [project.goal, ...recentTitles, project.description].filter(
      (s): s is string => Boolean(s),
    ),
  };
}

export async function buildResourceOrganization(
  entries: CollectedResource[],
  projects: OrganizationProject[],
) {
  const library = entries.filter(
    entry => entry.collection && !entry.collection.trashedAt,
  );
  const currentProjects = projects
    .filter(p => !p.archived && !p.paused)
    .map(prepareProject);
  const titleFrequency = new Map<string, number>();
  const canonicalNames = new Map<string, string>();
  const documents = [];
  for (const entry of library) {
    if (documents.length % 48 === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    const c = entry.collection!;
    const title = plain(c.title || entry.desc).slice(0, 240);
    const note = plain(c.note).slice(0, 500);
    const tags = (c.tags || []).filter(tag => !captureTags.has(tag));
    const headline = [title, note, ...tags].filter(Boolean).join(' ');
    const words = terms(headline);
    for (const [key, spelling] of words) {
      titleFrequency.set(key, (titleFrequency.get(key) || 0) + 1);
      if (!canonicalNames.has(key)) {
        canonicalNames.set(key, spelling);
      }
    }
    const body = plain(c.summary || c.sourceExcerpt || entry.text).slice(
      0,
      2000,
    );
    documents.push({entry, title, words, headline, body});
  }
  const result = [];
  for (const {entry, title, words, headline, body} of documents) {
    if (result.length % 48 === 0) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    const namedSubjects = subjects.filter(
      s => s.pattern.test(headline) || s.pattern.test(body.slice(0, 450)),
    );
    const dynamic = [...words.keys()]
      .filter(key => {
        const count = titleFrequency.get(key) || 0;
        return (
          (distinctive(words.get(key)!) ||
            (/^\p{Script=Han}{3,8}$/u.test(key) && !key.endsWith('们'))) &&
          count >= 2 &&
          count <= Math.max(8, library.length * 0.2)
        );
      })
      .sort(
        (a, b) =>
          titleFrequency.get(b)! - titleFrequency.get(a)! ||
          b.length - a.length,
      );
    const autoTags = new Set(namedSubjects.map(s => s.name));
    const projectSuggestions: ResourceProjectSuggestion[] = [];
    const passages = [body, headline]
      .flatMap(text => text.split(/[\n。！？]+|(?<=[.!?])\s+/u))
      .map(line => line.trim())
      .filter(Boolean);
    for (const {
      project,
      words: projectWords,
      subjects: projectSubjects,
      recentWords,
      recentSubjects,
      focus,
    } of currentProjects) {
      const subject =
        namedSubjects.find(s => projectSubjects.includes(s)) ||
        namedSubjects.find(s => recentSubjects.includes(s));
      const common = [...words.keys()].filter(
        key =>
          projectWords.has(key) &&
          (distinctive(words.get(key)!) ||
            (/\p{Script=Han}/u.test(key) && key.length >= 2)) &&
          (titleFrequency.get(key) || 0) <= Math.max(8, library.length * 0.2),
      );
      const recentCommon = [...words.keys()].filter(
        key =>
          recentWords.has(key) &&
          (distinctive(words.get(key)!) ||
            (/\p{Script=Han}/u.test(key) && key.length >= 2)) &&
          (titleFrequency.get(key) || 0) <= Math.max(8, library.length * 0.1),
      );
      if (recentCommon.length >= 2) {
        common.push(...recentCommon.filter(key => !common.includes(key)));
      }
      const specific = common.find(key => distinctive(words.get(key)!));
      const projectNamed =
        project.name.length >= 3 &&
        mentions(headline + '\n' + body, project.name);
      if (!subject && !projectNamed && !specific && common.length < 2) {
        continue;
      }
      const topic =
        subject?.name ||
        (projectNamed
          ? project.name
          : canonicalNames.get(specific || common[0])!);
      const inContext = (line: string) =>
        Boolean(
          subject?.pattern.test(line) ||
          mentions(line, topic) ||
          common.some(key => mentions(line, key)),
        );
      const evidence =
        passages.find(
          line => !headline.includes(line) && line.length > 12 && inContext(line),
        ) ||
        passages.find(line => !headline.includes(line) && line.length > 18);
      if (!evidence) {
        // A named project or technical subject is meaningful in a title alone.
        // Incidental overlap with a project chat needs independent body evidence.
        if (projectNamed || subject || specific) {
          autoTags.add(topic);
        }
        continue;
      }
      autoTags.add(topic);
      const target = focus.find(inContext)?.slice(0, 72);
      const example = (evidence || title).replace(/^#+\s*/u, '').slice(0, 78);
      const firstStep =
        subject?.task ||
        '选一个项目已有案例，复现这项做法，记录输入、结果和适用条件。';
      projectSuggestions.push({
        projectId: project.id,
        projectName: project.name,
        topic,
        evidence: evidence.slice(0, 180),
        match: projectNamed ? 'named' : target ? 'focus' : 'topic',
        proposal: `在「${project.name}」${target ? `的“${target}”中` : '中'}验证《${title.slice(0, 60)}》的${topic}用法。资料提到“${example}”。${firstStep}`,
      });
    }
    for (const key of dynamic) {
      if (autoTags.size >= 3) {
        break;
      }
      const tag = canonicalNames.get(key)!;
      if (
        !namedSubjects.some(s => s.pattern.test(tag)) &&
        !entry.collection!.tags.includes(tag)
      ) {
        autoTags.add(tag);
      }
    }
    result.push({
      id: entry.id,
      revision: entry.collection!.revision,
      autoTags: [...autoTags],
      projectSuggestions,
    });
  }
  return result;
}
