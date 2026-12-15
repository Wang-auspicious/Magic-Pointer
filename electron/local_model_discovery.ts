import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {ConnectedModelProfile} from './model_connection';
import type {ModelConfig} from './runtime/model';

export type ModelApiMode = NonNullable<ModelConfig['apiMode']>;

export interface ModelProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  apiMode: ModelApiMode;
  defaultModel: string;
  category: 'gateway' | 'subscription' | 'cloud' | 'local';
  keyPlaceholder?: string;
}

export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = [
  {
    id: 'magpie',
    name: 'Magpie Gateway',
    baseUrl: 'http://127.0.0.1:3425/v1',
    apiMode: 'chat-completions',
    defaultModel: 'auto/deepseek-v4.1-flash',
    category: 'gateway',
    keyPlaceholder: 'Optional Magpie gateway token',
  },
  {
    id: 'opencode-go',
    name: 'OpenCode Go',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    apiMode: 'chat-completions',
    defaultModel: 'deepseek-v4.1-flash',
    category: 'subscription',
    keyPlaceholder: 'oc_sk_…',
  },
  {
    id: 'opencode-zen',
    name: 'OpenCode Zen',
    baseUrl: 'https://opencode.ai/zen/v1',
    apiMode: 'chat-completions',
    defaultModel: '',
    category: 'subscription',
    keyPlaceholder: 'oc_sk_…',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiMode: 'chat-completions',
    defaultModel: 'deepseek-chat',
    category: 'cloud',
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiMode: 'chat-completions',
    defaultModel: 'anthropic/claude-sonnet-4.6',
    category: 'cloud',
    keyPlaceholder: 'sk-or-v1-…',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    apiMode: 'responses',
    defaultModel: 'gpt-5.4',
    category: 'cloud',
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    apiMode: 'messages',
    defaultModel: 'claude-sonnet-4-6',
    category: 'cloud',
    keyPlaceholder: 'sk-ant-…',
  },
  {
    id: 'moonshot',
    name: 'Kimi / Moonshot',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiMode: 'chat-completions',
    defaultModel: 'kimi-k2.5',
    category: 'cloud',
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiMode: 'chat-completions',
    defaultModel: 'glm-5-turbo',
    category: 'cloud',
    keyPlaceholder: 'API Key',
  },
  {
    id: 'qwen',
    name: '通义千问 Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiMode: 'chat-completions',
    defaultModel: 'qwen-max',
    category: 'cloud',
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    baseUrl: 'https://api.minimaxi.com/v1',
    apiMode: 'chat-completions',
    defaultModel: 'MiniMax-M2.5',
    category: 'cloud',
    keyPlaceholder: 'API Key',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiMode: 'chat-completions',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    category: 'cloud',
    keyPlaceholder: 'sk-…',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiMode: 'chat-completions',
    defaultModel: 'openai/gpt-oss-120b',
    category: 'cloud',
    keyPlaceholder: 'gsk_…',
  },
  {
    id: 'xai',
    name: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    apiMode: 'chat-completions',
    defaultModel: 'grok-4',
    category: 'cloud',
    keyPlaceholder: 'xai-…',
  },
  {
    id: 'google',
    name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiMode: 'chat-completions',
    defaultModel: 'gemini-2.5-pro',
    category: 'cloud',
    keyPlaceholder: 'AIza…',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiMode: 'local',
    defaultModel: '',
    category: 'local',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    baseUrl: 'http://127.0.0.1:1234/v1',
    apiMode: 'local',
    defaultModel: '',
    category: 'local',
  },
  {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    baseUrl: '',
    apiMode: 'chat-completions',
    defaultModel: '',
    category: 'cloud',
    keyPlaceholder: 'API Key',
  },
];

const PRESET_BY_ID = new Map(MODEL_PROVIDER_PRESETS.map(p => [p.id, p]));

// Mapped from yetone/magpie internal/provider/import_opencode.go openCodePresets
const OPENCODE_PRESET_MAP: Record<string, string> = {
  'opencode-go': 'opencode-go',
  opencode: 'opencode-zen',
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'google',
  deepseek: 'deepseek',
  xai: 'xai',
  moonshotai: 'moonshot',
  'moonshotai-cn': 'moonshot',
  groq: 'groq',
  openrouter: 'openrouter',
  'siliconflow-cn': 'siliconflow',
  zhipuai: 'zhipu',
  alibaba: 'qwen',
  'alibaba-cn': 'qwen',
  minimax: 'minimax',
};

export type DiscoveredStatus = 'new' | 'key_updated' | 'connected';

export interface DiscoveredModelSource {
  sourceRef: string;
  sourceApp: string;
  sourcePath: string;
  displayName: string;
  provider: string;
  baseUrl: string;
  apiMode: ModelApiMode;
  defaultModel: string;
  models: string[];
  keyHint: string;
  requiresKey: boolean;
  liveOnline?: boolean;
  status: DiscoveredStatus;
  existingProfileId?: string;
}

export interface ResolvedLocalModelSource extends Omit<DiscoveredModelSource, 'status'> {
  credential: string;
}

export interface DiscoveryOptions {
  homeDir?: string;
  env?: Record<string, string | undefined>;
  profiles?: ConnectedModelProfile[];
  readCredential?: (ref: string) => string | null;
  probeLocalServers?: boolean;
  fetchImpl?: typeof fetch;
}

export function maskSecret(value: string): string {
  const s = String(value || '').trim();
  if (!s) {
    return '';
  }
  if (s.length <= 8) {
    return '••••';
  }
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
}

export function normalizeBaseUrl(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase();
}

export function isOpenCodeGoUrl(raw: string): boolean {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.hostname.toLowerCase() !== 'opencode.ai') {
      return false;
    }
    const p = u.pathname.replace(/\/+$/, '').toLowerCase();
    return (
      p === '/zen/go' ||
      p === '/zen/go/v1' ||
      p.startsWith('/zen/go/') ||
      p === '/inference/go' ||
      p.startsWith('/inference/go/')
    );
  } catch {
    return false;
  }
}

export function isSameProviderEndpoint(a: string, b: string): boolean {
  const na = normalizeBaseUrl(a);
  const nb = normalizeBaseUrl(b);
  if (!na || !nb) {
    return false;
  }
  if (na === nb) {
    return true;
  }
  if (isOpenCodeGoUrl(na) && isOpenCodeGoUrl(nb)) {
    return true;
  }
  // Treat http://127.0.0.1:PORT and http://localhost:PORT with same path as identical
  try {
    const ua = new URL(na);
    const ub = new URL(nb);
    const localA = ua.hostname === '127.0.0.1' || ua.hostname === 'localhost';
    const localB = ub.hostname === '127.0.0.1' || ub.hostname === 'localhost';
    if (localA && localB && ua.port === ub.port) {
      const pa = ua.pathname.replace(/\/v1$/, '');
      const pb = ub.pathname.replace(/\/v1$/, '');
      return pa === pb;
    }
  } catch {
    // Ignore invalid URLs.
  }
  return false;
}

function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}

function readJsonFile(filePath: string): Record<string, any> | null {
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const parsed = JSON.parse(stripBom(fs.readFileSync(filePath, 'utf8')));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function openCodeAuthFile(homeDir: string, env: Record<string, string | undefined>): string {
  const dataHome = env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share');
  return path.join(dataHome, 'opencode', 'auth.json');
}

function extractLocalGatewayToken(homeDir: string): string {
  // Check Pi models.json magpie entry or Claude Code ANTHROPIC_AUTH_TOKEN pointing at 127.0.0.1:3425
  const piModels = readJsonFile(path.join(homeDir, '.pi', 'agent', 'models.json'));
  const piMagpie = piModels?.providers?.magpie;
  if (piMagpie && typeof piMagpie.apiKey === 'string' && piMagpie.apiKey.trim()) {
    return piMagpie.apiKey.trim();
  }
  const claudeSettings = readJsonFile(path.join(homeDir, '.claude', 'settings.json'));
  const baseUrl = String(claudeSettings?.env?.ANTHROPIC_BASE_URL || '');
  if (/127\.0\.0\.1:3425|localhost:3425/i.test(baseUrl)) {
    const token = String(
      claudeSettings?.env?.ANTHROPIC_AUTH_TOKEN ||
        claudeSettings?.env?.ANTHROPIC_API_KEY ||
        '',
    ).trim();
    if (token) {
      return token;
    }
  }
  return 'magpie';
}

function readRawLocalSourcesSync(
  homeDir: string,
  env: Record<string, string | undefined>,
): ResolvedLocalModelSource[] {
  const out: ResolvedLocalModelSource[] = [];

  // 1. Magpie providers.json (API-key providers already pooled in Magpie)
  const magpiePath = path.join(homeDir, '.config', 'magpie', 'providers.json');
  const magpieJson = readJsonFile(magpiePath);
  const magpieProviders = Array.isArray(magpieJson?.providers)
    ? magpieJson!.providers
    : [];
  for (const entry of magpieProviders) {
    if (!entry || typeof entry !== 'object' || entry.off === true) {
      continue;
    }
    const key = String(entry.key || '').trim();
    const chatUrl = String(entry.chat || entry.responses || '').trim();
    const anthropicUrl = String(entry.anthropic || '').trim();
    const baseUrl = chatUrl || anthropicUrl;
    if (!key || !baseUrl) {
      continue;
    }
    const presetId = String(entry.preset || entry.id || '').trim().toLowerCase();
    const preset = PRESET_BY_ID.get(presetId);
    const apiMode: ModelApiMode = chatUrl
      ? 'chat-completions'
      : anthropicUrl
        ? 'messages'
        : 'chat-completions';
    const models = Array.isArray(entry.models)
      ? entry.models.map((m: unknown) => String(m || '')).filter(Boolean)
      : [];
    out.push({
      sourceRef: `magpie-provider:${String(entry.id || presetId || 'custom')}`,
      sourceApp: 'Magpie',
      sourcePath: magpiePath,
      displayName: String(entry.name || preset?.name || entry.id || 'Magpie Provider'),
      provider: preset?.id || presetId || 'custom',
      baseUrl: baseUrl.replace(/\/+$/, ''),
      apiMode,
      defaultModel: models[0] || preset?.defaultModel || '',
      models,
      keyHint: maskSecret(key),
      requiresKey: true,
      credential: key,
    });
  }

  // 2. OpenCode auth.json (~/.local/share/opencode/auth.json)
  const ocPath = openCodeAuthFile(homeDir, env);
  const ocAuth = readJsonFile(ocPath);
  if (ocAuth) {
    for (const [rawId, entry] of Object.entries(ocAuth)) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const key = String((entry as Record<string, unknown>).key || '').trim();
      const entryType = String((entry as Record<string, unknown>).type || '').toLowerCase();
      if (!key || (entryType && entryType !== 'api' && entryType !== 'api_key')) {
        continue;
      }
      const mappedPresetId = OPENCODE_PRESET_MAP[rawId.toLowerCase()];
      const preset = mappedPresetId ? PRESET_BY_ID.get(mappedPresetId) : undefined;
      if (!preset || !preset.baseUrl) {
        continue;
      }
      out.push({
        sourceRef: `opencode:${rawId.toLowerCase()}`,
        sourceApp: 'OpenCode',
        sourcePath: ocPath,
        displayName: preset.name,
        provider: preset.id,
        baseUrl: preset.baseUrl,
        apiMode: preset.apiMode,
        defaultModel: preset.defaultModel,
        models: preset.defaultModel ? [preset.defaultModel] : [],
        keyHint: maskSecret(key),
        requiresKey: true,
        credential: key,
      });
    }
  }

  // 3. Pi Agent (~/.pi/agent/auth.json & ~/.pi/agent/models.json)
  const piAuthPath = path.join(homeDir, '.pi', 'agent', 'auth.json');
  const piAuth = readJsonFile(piAuthPath);
  if (piAuth) {
    for (const [rawId, entry] of Object.entries(piAuth)) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const key = String((entry as Record<string, unknown>).key || '').trim();
      if (!key) {
        continue;
      }
      const mappedPresetId =
        OPENCODE_PRESET_MAP[rawId.toLowerCase()] || rawId.toLowerCase();
      const preset = PRESET_BY_ID.get(mappedPresetId);
      if (!preset || !preset.baseUrl) {
        continue;
      }
      out.push({
        sourceRef: `pi-auth:${rawId.toLowerCase()}`,
        sourceApp: 'Pi',
        sourcePath: piAuthPath,
        displayName: preset.name,
        provider: preset.id,
        baseUrl: preset.baseUrl,
        apiMode: preset.apiMode,
        defaultModel: preset.defaultModel,
        models: preset.defaultModel ? [preset.defaultModel] : [],
        keyHint: maskSecret(key),
        requiresKey: true,
        credential: key,
      });
    }
  }

  const piModelsPath = path.join(homeDir, '.pi', 'agent', 'models.json');
  const piModels = readJsonFile(piModelsPath);
  if (piModels?.providers && typeof piModels.providers === 'object') {
    for (const [rawId, entry] of Object.entries(piModels.providers)) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const cfg = entry as Record<string, any>;
      const baseUrl = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
      if (!baseUrl) {
        continue;
      }
      const apiRaw = String(cfg.api || '').toLowerCase();
      const apiMode: ModelApiMode = apiRaw.includes('anthropic')
        ? 'messages'
        : apiRaw.includes('responses')
          ? 'responses'
          : 'chat-completions';
      const key = String(cfg.apiKey || '').trim();
      const models = Array.isArray(cfg.models)
        ? cfg.models
            .map((m: unknown) =>
              typeof m === 'string'
                ? m
                : m && typeof m === 'object'
                  ? String((m as Record<string, unknown>).id || '')
                  : '',
            )
            .filter(Boolean)
        : [];
      const isMagpieLocal = /127\.0\.0\.1:3425|localhost:3425/i.test(baseUrl);
      out.push({
        sourceRef: isMagpieLocal ? 'magpie:gateway' : `pi-model:${rawId.toLowerCase()}`,
        sourceApp: isMagpieLocal ? 'Magpie' : 'Pi',
        sourcePath: piModelsPath,
        displayName: isMagpieLocal
          ? 'Magpie Local Gateway'
          : `${rawId} (Pi)`,
        provider: isMagpieLocal ? 'magpie' : rawId.toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'custom',
        baseUrl,
        apiMode,
        defaultModel: models[0] || '',
        models,
        keyHint: key ? maskSecret(key) : 'Local',
        requiresKey: Boolean(key),
        credential: key,
      });
    }
  }

  // 4. Claude Code (~/.claude/settings.json)
  const claudePath = path.join(homeDir, '.claude', 'settings.json');
  const claudeJson = readJsonFile(claudePath);
  const claudeEnv = claudeJson?.env && typeof claudeJson.env === 'object' ? claudeJson.env : null;
  if (claudeEnv) {
    const baseUrl = String(claudeEnv.ANTHROPIC_BASE_URL || '').trim().replace(/\/+$/, '');
    const token = String(
      claudeEnv.ANTHROPIC_AUTH_TOKEN || claudeEnv.ANTHROPIC_API_KEY || '',
    ).trim();
    if (baseUrl && token) {
      const isMagpieLocal = /127\.0\.0\.1:3425|localhost:3425/i.test(baseUrl);
      const modelCandidates = [
        String(claudeEnv.ANTHROPIC_DEFAULT_SONNET_MODEL || '').trim(),
        String(claudeEnv.ANTHROPIC_DEFAULT_OPUS_MODEL || '').trim(),
        String(claudeEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL || '').trim(),
      ].filter(Boolean);
      const defaultModel = modelCandidates[0] || 'claude-sonnet-4-6';
      out.push({
        sourceRef: isMagpieLocal ? 'magpie:gateway' : 'claude-code:settings',
        sourceApp: isMagpieLocal ? 'Magpie' : 'Claude Code',
        sourcePath: claudePath,
        displayName: isMagpieLocal ? 'Magpie Local Gateway' : 'Claude Code',
        provider: isMagpieLocal ? 'magpie' : 'anthropic',
        baseUrl: isMagpieLocal ? `${baseUrl.replace(/\/v1$/, '')}/v1` : baseUrl,
        apiMode: isMagpieLocal ? 'chat-completions' : 'messages',
        defaultModel,
        models: [...new Set(modelCandidates)],
        keyHint: maskSecret(token),
        requiresKey: true,
        credential: token,
      });
    }
  }

  // 5. Codex (~/.codex/auth.json + ~/.codex/config.toml)
  const codexAuthPath = path.join(homeDir, '.codex', 'auth.json');
  const codexCfgPath = path.join(homeDir, '.codex', 'config.toml');
  const codexAuth = readJsonFile(codexAuthPath);
  let codexDefaultModel = 'gpt-5.4';
  if (fs.existsSync(codexCfgPath)) {
    try {
      const toml = stripBom(fs.readFileSync(codexCfgPath, 'utf8'));
      const modelMatch = /^\s*model\s*=\s*"([^"]+)"/m.exec(toml);
      if (modelMatch?.[1]) {
        codexDefaultModel = modelMatch[1].trim();
      }
      // Parse [model_providers.<id>] blocks cleanly
      const sectionRe = /^\s*\[model_providers\.([a-zA-Z0-9_-]+)\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/gm;
      for (const match of toml.matchAll(sectionRe)) {
        const pid = match[1].trim().toLowerCase();
        const block = match[2] || '';
        const urlMatch = /^\s*base_url\s*=\s*"([^"]+)"/m.exec(block);
        const wireMatch = /^\s*wire_api\s*=\s*"([^"]+)"/m.exec(block);
        const envKeyMatch = /^\s*env_key\s*=\s*"([^"]+)"/m.exec(block);
        const baseUrl = urlMatch?.[1]?.trim().replace(/\/+$/, '') || '';
        if (!baseUrl) {
          continue;
        }
        const envKeyName = envKeyMatch?.[1]?.trim() || '';
        const key = (envKeyName && env[envKeyName]?.trim()) || '';
        const wire = String(wireMatch?.[1] || '').toLowerCase();
        const apiMode: ModelApiMode = wire.includes('response')
          ? 'responses'
          : 'chat-completions';
        if (key || /127\.0\.0\.1|localhost/i.test(baseUrl)) {
          out.push({
            sourceRef: `codex:${pid}`,
            sourceApp: 'Codex',
            sourcePath: codexCfgPath,
            displayName: `${pid} (Codex)`,
            provider: pid,
            baseUrl,
            apiMode,
            defaultModel: codexDefaultModel,
            models: codexDefaultModel ? [codexDefaultModel] : [],
            keyHint: key ? maskSecret(key) : 'Local',
            requiresKey: Boolean(key),
            credential: key,
          });
        }
      }
    } catch {
      // Malformed config.toml does not break discovery.
    }
  }
  const codexOpenAiKey = String(codexAuth?.OPENAI_API_KEY || '').trim();
  if (codexOpenAiKey) {
    out.push({
      sourceRef: 'codex:openai',
      sourceApp: 'Codex',
      sourcePath: codexAuthPath,
      displayName: 'OpenAI (Codex)',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiMode: 'responses',
      defaultModel: codexDefaultModel,
      models: [codexDefaultModel],
      keyHint: maskSecret(codexOpenAiKey),
      requiresKey: true,
      credential: codexOpenAiKey,
    });
  }

  // 6. Standard environment variables
  const envDefs: Array<[string, string]> = [
    ['OPENAI_API_KEY', 'openai'],
    ['ANTHROPIC_API_KEY', 'anthropic'],
    ['DEEPSEEK_API_KEY', 'deepseek'],
    ['OPENROUTER_API_KEY', 'openrouter'],
    ['GROQ_API_KEY', 'groq'],
    ['GEMINI_API_KEY', 'google'],
    ['MOONSHOT_API_KEY', 'moonshot'],
    ['ZHIPU_API_KEY', 'zhipu'],
  ];
  for (const [varName, presetId] of envDefs) {
    const val = String(env[varName] || '').trim();
    const preset = PRESET_BY_ID.get(presetId);
    if (!val || !preset || !preset.baseUrl) {
      continue;
    }
    out.push({
      sourceRef: `env:${varName}`,
      sourceApp: 'Environment',
      sourcePath: varName,
      displayName: `${preset.name} (Env)`,
      provider: preset.id,
      baseUrl: preset.baseUrl,
      apiMode: preset.apiMode,
      defaultModel: preset.defaultModel,
      models: preset.defaultModel ? [preset.defaultModel] : [],
      keyHint: maskSecret(val),
      requiresKey: true,
      credential: val,
    });
  }

  return deduplicateResolvedSources(out);
}

function deduplicateResolvedSources(
  items: ResolvedLocalModelSource[],
): ResolvedLocalModelSource[] {
  const byKey = new Map<string, ResolvedLocalModelSource>();
  for (const item of items) {
    const dedupeKey = `${normalizeBaseUrl(item.baseUrl)}::${item.credential}`;
    const existing = byKey.get(dedupeKey);
    if (!existing) {
      byKey.set(dedupeKey, item);
      continue;
    }
    // Prefer direct OpenCode / Magpie gateway over secondary mirror entries, merge models
    const mergedModels = [...new Set([...existing.models, ...item.models])];
    const preferNew =
      (item.sourceRef === 'magpie:gateway' && existing.sourceRef !== 'magpie:gateway') ||
      (item.sourceApp === 'OpenCode' && existing.sourceApp !== 'OpenCode' && existing.sourceRef !== 'magpie:gateway');
    if (preferNew) {
      byKey.set(dedupeKey, {
        ...item,
        models: mergedModels,
        defaultModel: item.defaultModel || existing.defaultModel,
        liveOnline: item.liveOnline ?? existing.liveOnline,
      });
    } else {
      existing.models = mergedModels;
      if (!existing.defaultModel && item.defaultModel) {
        existing.defaultModel = item.defaultModel;
      }
      if (item.liveOnline) {
        existing.liveOnline = true;
      }
    }
  }
  return [...byKey.values()];
}

async function probeLocalServers(
  homeDir: string,
  fetchImpl: typeof fetch,
): Promise<ResolvedLocalModelSource[]> {
  const out: ResolvedLocalModelSource[] = [];
  const probeJson = async (
    url: string,
    headers: Record<string, string> = {},
  ): Promise<Record<string, any> | null> => {
    try {
      const res = await fetchImpl(url, {
        headers,
        signal: AbortSignal.timeout(700),
      });
      if (!res.ok) {
        return null;
      }
      const data = await res.json();
      return data && typeof data === 'object' ? (data as Record<string, any>) : null;
    } catch {
      return null;
    }
  };

  const magpieToken = extractLocalGatewayToken(homeDir);
  const [magpieModels, ollamaTags, lmsModels] = await Promise.all([
    probeJson('http://127.0.0.1:3425/v1/models', {
      Authorization: `Bearer ${magpieToken}`,
    }),
    probeJson('http://127.0.0.1:11434/api/tags'),
    probeJson('http://127.0.0.1:1234/v1/models'),
  ]);

  if (Array.isArray(magpieModels?.data) && magpieModels.data.length > 0) {
    const models = magpieModels.data
      .map((m: Record<string, unknown>) => String(m?.id || '').trim())
      .filter(Boolean);
    out.push({
      sourceRef: 'magpie:gateway',
      sourceApp: 'Magpie',
      sourcePath: 'http://127.0.0.1:3425/v1',
      displayName: 'Magpie Local Gateway',
      provider: 'magpie',
      baseUrl: 'http://127.0.0.1:3425/v1',
      apiMode: 'chat-completions',
      defaultModel:
        models.find((m: string) => /deepseek|claude|gpt|grok/i.test(m)) || models[0] || '',
      models,
      keyHint: maskSecret(magpieToken),
      requiresKey: true,
      liveOnline: true,
      credential: magpieToken,
    });
  }

  if (Array.isArray(ollamaTags?.models) && ollamaTags.models.length > 0) {
    const models = ollamaTags.models
      .map((m: Record<string, unknown>) => String(m?.name || m?.model || '').trim())
      .filter(Boolean);
    out.push({
      sourceRef: 'local:ollama',
      sourceApp: 'Ollama',
      sourcePath: 'http://127.0.0.1:11434/v1',
      displayName: 'Ollama',
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiMode: 'local',
      defaultModel: models[0] || '',
      models,
      keyHint: 'Local',
      requiresKey: false,
      liveOnline: true,
      credential: '',
    });
  }

  if (Array.isArray(lmsModels?.data) && lmsModels.data.length > 0) {
    const models = lmsModels.data
      .map((m: Record<string, unknown>) => String(m?.id || '').trim())
      .filter(Boolean);
    out.push({
      sourceRef: 'local:lmstudio',
      sourceApp: 'LM Studio',
      sourcePath: 'http://127.0.0.1:1234/v1',
      displayName: 'LM Studio',
      provider: 'lmstudio',
      baseUrl: 'http://127.0.0.1:1234/v1',
      apiMode: 'local',
      defaultModel: models[0] || '',
      models,
      keyHint: 'Local',
      requiresKey: false,
      liveOnline: true,
      credential: '',
    });
  }

  return out;
}

async function collectAllResolvedSources(
  options: DiscoveryOptions = {},
): Promise<ResolvedLocalModelSource[]> {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const fileSources = readRawLocalSourcesSync(homeDir, env);
  const liveSources =
    options.probeLocalServers !== false
      ? await probeLocalServers(homeDir, options.fetchImpl || fetch)
      : [];
  // Put live probed servers first so live model lists & online status win deduplication
  return deduplicateResolvedSources([...liveSources, ...fileSources]);
}

export async function discoverLocalModelSources(
  options: DiscoveryOptions = {},
): Promise<DiscoveredModelSource[]> {
  const resolved = await collectAllResolvedSources(options);
  const profiles = options.profiles || [];
  const readCredential = options.readCredential || (() => null);

  return resolved.map(source => {
    const matched =
      profiles.find(p => p.sourceRef && p.sourceRef === source.sourceRef) ||
      profiles.find(p => isSameProviderEndpoint(p.baseUrl, source.baseUrl));

    let status: DiscoveredStatus = 'new';
    let existingProfileId: string | undefined;
    if (matched) {
      existingProfileId = matched.id;
      const savedCred = matched.credentialRef
        ? String(readCredential(matched.credentialRef) || '').trim()
        : '';
      if (!source.requiresKey || savedCred === source.credential) {
        status = 'connected';
      } else {
        status = 'key_updated';
      }
    }

    const {credential: _omit, ...safe} = source;
    void _omit;
    return {
      ...safe,
      status,
      ...(existingProfileId ? {existingProfileId} : {}),
    };
  });
}

export async function resolveLocalSourceByRef(
  sourceRef: string,
  options: DiscoveryOptions = {},
): Promise<ResolvedLocalModelSource | null> {
  const target = String(sourceRef || '').trim();
  if (!target) {
    return null;
  }
  const all = await collectAllResolvedSources(options);
  return all.find(item => item.sourceRef === target) || null;
}

export function resolveLocalSourceByRefSync(
  sourceRef: string,
  options: Pick<DiscoveryOptions, 'homeDir' | 'env'> = {},
): ResolvedLocalModelSource | null {
  const target = String(sourceRef || '').trim();
  if (!target) {
    return null;
  }
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const all = readRawLocalSourcesSync(homeDir, env);
  return all.find(item => item.sourceRef === target) || null;
}

export function findFreshLocalCredentialForEndpoint(
  baseUrl: string,
  currentCredential: string,
  options: Pick<DiscoveryOptions, 'homeDir' | 'env'> = {},
): {credential: string; sourceRef: string; sourceApp: string} | null {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const all = readRawLocalSourcesSync(homeDir, env);
  const current = String(currentCredential || '').trim();
  for (const item of all) {
    if (
      item.credential &&
      item.credential !== current &&
      isSameProviderEndpoint(item.baseUrl, baseUrl)
    ) {
      return {
        credential: item.credential,
        sourceRef: item.sourceRef,
        sourceApp: item.sourceApp,
      };
    }
  }
  return null;
}
