'use strict';

export interface StudioHomeHeatmapDay {
  date: string;
  messages: number;
  tokens: number;
}

export interface StudioHomeStats {
  sessions: number;
  messages: number;
  totalTokens: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
  peakHour: number;
  favoriteModel: string;
  heatmap: StudioHomeHeatmapDay[];
}

const DAYS = 182;
const DAY_MS = 86_400_000;

const finite = (value: unknown): number =>
  Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

const localDateKey = (at: number): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function projectStudioHomeStats(
  conversations: readonly any[],
  nowMs: number = Date.now(),
): StudioHomeStats {
  const list = Array.isArray(conversations) ? conversations : [];
  let totalMessages = 0;
  let totalTokens = 0;

  const modelStats = new Map<string, { id: string; tokens: number; turns: number }>();
  const hourCounts = new Array<number>(24).fill(0);
  const dayBuckets = new Map<string, { messages: number; tokens: number }>();

  for (const conv of list) {
    const turns = Array.isArray(conv?.turns) ? conv.turns : [];
    for (const turn of turns) {
      if (!turn || typeof turn !== 'object') continue;
      let msgs = 0;
      if (String(turn.question ?? '').trim()) msgs += 1;
      if (String(turn.answer ?? '').trim()) msgs += 1;
      totalMessages += msgs;

      const usage = turn.modelUsage;
      let turnTokens = 0;
      if (usage && typeof usage === 'object') {
        if (Number.isFinite(Number(usage.totalTokens))) {
          turnTokens = finite(usage.totalTokens);
        } else {
          turnTokens = finite(usage.inputTokens) + finite(usage.outputTokens) + finite(usage.cacheWriteTokens ?? usage.cache_creation_input_tokens);
        }
      }
      totalTokens += turnTokens;

      const modelId = String(turn.usedBackend || turn.model || usage?.model || '').trim();
      if (modelId) {
        let m = modelStats.get(modelId);
        if (!m) {
          m = { id: modelId, tokens: 0, turns: 0 };
          modelStats.set(modelId, m);
        }
        m.tokens += turnTokens;
        m.turns += 1;
      }

      const turnTime = Number(turn.capturedAt || turn.createdAt || conv.updatedAt || conv.createdAt || nowMs);
      if (Number.isFinite(turnTime)) {
        const hour = new Date(turnTime).getHours();
        if (hour >= 0 && hour < 24) hourCounts[hour] += 1;
        const key = localDateKey(turnTime);
        const day = dayBuckets.get(key) || { messages: 0, tokens: 0 };
        day.messages += msgs;
        day.tokens += turnTokens;
        dayBuckets.set(key, day);
      }
    }
  }

  // Favorite model: by summed tokens, then turn count, then lexical id
  let favoriteModel = '';
  const sortedModels = [...modelStats.values()].sort((a, b) => {
    if (b.tokens !== a.tokens) return b.tokens - a.tokens;
    if (b.turns !== a.turns) return b.turns - a.turns;
    return a.id.localeCompare(b.id);
  });
  if (sortedModels.length > 0) {
    favoriteModel = sortedModels[0].id;
  }

  // Peak hour
  let peakHour = 0;
  let maxHourCount = -1;
  for (let h = 0; h < 24; h++) {
    if (hourCounts[h] > maxHourCount) {
      maxHourCount = hourCounts[h];
      peakHour = h;
    }
  }

  // Heatmap for last 182 days ending today
  const nowDate = new Date(nowMs);
  nowDate.setHours(12, 0, 0, 0);
  const anchorTime = nowDate.getTime();

  const heatmap: StudioHomeHeatmapDay[] = [];
  for (let i = 0; i < DAYS; i++) {
    const dayTime = anchorTime - (DAYS - 1 - i) * DAY_MS;
    const key = localDateKey(dayTime);
    const bucket = dayBuckets.get(key) || { messages: 0, tokens: 0 };
    heatmap.push({
      date: key,
      messages: bucket.messages,
      tokens: bucket.tokens,
    });
  }

  // Active days, current streak, longest streak
  let activeDays = 0;
  for (const day of heatmap) {
    if (day.messages > 0 || day.tokens > 0) activeDays += 1;
  }

  let currentStreak = 0;
  for (let i = heatmap.length - 1; i >= 0; i--) {
    if (heatmap[i].messages > 0 || heatmap[i].tokens > 0) {
      currentStreak += 1;
    } else {
      break;
    }
  }

  let longestStreak = 0;
  let curRun = 0;
  for (const day of heatmap) {
    if (day.messages > 0 || day.tokens > 0) {
      curRun += 1;
      if (curRun > longestStreak) longestStreak = curRun;
    } else {
      curRun = 0;
    }
  }

  return {
    sessions: list.length,
    messages: totalMessages,
    totalTokens,
    activeDays,
    currentStreak,
    longestStreak,
    peakHour,
    favoriteModel,
    heatmap,
  };
}

const StudioHomeStatsModule = { projectStudioHomeStats };
if (typeof module !== 'undefined' && module.exports) module.exports = StudioHomeStatsModule;
if (typeof globalThis !== 'undefined') {
  (globalThis as typeof globalThis & { StudioHomeStats?: typeof StudioHomeStatsModule }).StudioHomeStats = StudioHomeStatsModule;
}
