'use strict';

interface StudioHomeStatsInput {
  sessions?: number;
  messages?: number;
  totalTokens?: number;
  activeDays?: number;
  currentStreak?: number;
  longestStreak?: number;
  peakHour?: number;
  favoriteModel?: string;
  heatmap?: Array<{ date: string; messages: number; tokens: number }>;
}

interface AttentionItem {
  id: string;
  title?: string;
  state?: string;
  updatedAt?: number;
  workspaceRoot?: string;
  subtitle?: string;
  [key: string]: any;
}

const ATTENTION_RANKS: Record<string, number> = {
  awaiting: 0,
  awaiting_approval: 0,
  running: 1,
  busy: 1,
  review: 2,
  resumable: 2,
  ready: 3,
  unread: 3,
  done: 3,
};

function selectAttentionItems(items: readonly AttentionItem[]): AttentionItem[] {
  if (!Array.isArray(items)) return [];
  const valid = items.filter((item) => {
    if (!item || !item.id) return false;
    const state = String(item.state || '').toLowerCase();
    return Object.prototype.hasOwnProperty.call(ATTENTION_RANKS, state);
  });

  return [...valid].sort((a, b) => {
    const rankA = ATTENTION_RANKS[String(a.state || '').toLowerCase()] ?? 99;
    const rankB = ATTENTION_RANKS[String(b.state || '').toLowerCase()] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    const timeA = Number(a.updatedAt || 0);
    const timeB = Number(b.updatedAt || 0);
    return timeB - timeA;
  });
}

function escapeHtml(str: unknown): string {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTokens(tokens: number | undefined): string {
  if (tokens == null || !Number.isFinite(tokens)) return '—';
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `${(tokens / 1_000_000).toFixed(2).replace(/\.00$/, '')}m`;
}

function formatMetric(val: number | undefined): string {
  if (val == null || !Number.isFinite(val)) return '—';
  return String(val);
}

function renderStatsCard(stats?: StudioHomeStatsInput | null): string {
  if (!stats) {
    return `<div class="mp-stats-card mp-stats-empty">
      <div class="mp-stats-muted">暂无历史使用统计</div>
    </div>`;
  }

  const sessions = formatMetric(stats.sessions);
  const messages = formatMetric(stats.messages);
  const totalTokens = formatTokens(stats.totalTokens);
  const activeDays = formatMetric(stats.activeDays);
  const currentStreak = formatMetric(stats.currentStreak);
  const longestStreak = formatMetric(stats.longestStreak);
  const peakHour = stats.peakHour != null && Number.isFinite(stats.peakHour)
    ? `${String(stats.peakHour).padStart(2, '0')}:00`
    : '—';
  const favoriteModel = stats.favoriteModel ? escapeHtml(stats.favoriteModel) : '—';

  const heatmap = Array.isArray(stats.heatmap) ? stats.heatmap : [];
  let heatmapHtml = '';
  if (heatmap.length > 0) {
    const cells = heatmap.map((d) => {
      const count = d.messages || 0;
      const level = count === 0 ? 0 : count < 3 ? 1 : count < 8 ? 2 : count < 15 ? 3 : 4;
      return `<div class="mp-heatmap-cell" data-level="${level}" title="${escapeHtml(d.date)}: ${count} 消息"></div>`;
    }).join('');
    heatmapHtml = `<div class="mp-stats-heatmap" aria-label="活跃度热力图">${cells}</div>`;
  }

  return `<div class="mp-stats-card" id="studio-stats-card">
    <div class="mp-stats-header">
      <div class="mp-stats-title">活跃概览</div>
      <div class="mp-stats-subtitle">最近 26 周记录</div>
    </div>
    <div class="mp-stats-grid">
      <div class="mp-stats-item">
        <div class="mp-stats-value">${sessions}</div>
        <div class="mp-stats-label">会话</div>
      </div>
      <div class="mp-stats-item">
        <div class="mp-stats-value">${messages}</div>
        <div class="mp-stats-label">消息</div>
      </div>
      <div class="mp-stats-item">
        <div class="mp-stats-value">${totalTokens}</div>
        <div class="mp-stats-label">消耗 Tokens</div>
      </div>
      <div class="mp-stats-item">
        <div class="mp-stats-value">${activeDays}</div>
        <div class="mp-stats-label">活跃天数</div>
      </div>
      <div class="mp-stats-item">
        <div class="mp-stats-value">${currentStreak} / ${longestStreak}</div>
        <div class="mp-stats-label">连续天数 (当前/最长)</div>
      </div>
      <div class="mp-stats-item">
        <div class="mp-stats-value">${favoriteModel}</div>
        <div class="mp-stats-label">常用模型</div>
      </div>
      <div class="mp-stats-item">
        <div class="mp-stats-value">${peakHour}</div>
        <div class="mp-stats-label">活跃高峰</div>
      </div>
    </div>
    ${heatmapHtml}
  </div>`;
}

function renderAttentionList(items: readonly AttentionItem[]): string {
  if (!items || items.length === 0) return '';
  const rows = items.map((item) => {
    const id = escapeHtml(item.id);
    const title = escapeHtml(item.title || '未命名会话');
    const state = escapeHtml(item.state || '');
    const subtitle = escapeHtml(item.subtitle || '');
    return `<div class="mp-attention-row" data-id="${id}" role="button" tabindex="0">
      <div class="mp-attention-state" data-state="${state}"></div>
      <div class="mp-attention-body">
        <div class="mp-attention-title">${title}</div>
        ${subtitle ? `<div class="mp-attention-subtitle">${subtitle}</div>` : ''}
      </div>
    </div>`;
  }).join('');

  return `<div class="mp-attention-header">待处理任务</div><div class="mp-attention-list">${rows}</div>`;
}

const StudioHomeModule = {
  selectAttentionItems,
  renderStatsCard,
  renderAttentionList,
  escapeHtml,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = StudioHomeModule;
}
if (typeof globalThis !== 'undefined') {
  (globalThis as typeof globalThis & { StudioHome?: typeof StudioHomeModule }).StudioHome = StudioHomeModule;
}
