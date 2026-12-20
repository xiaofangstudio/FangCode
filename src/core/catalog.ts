// FangCode · 模型目录、内置快照与免费模型聚合

export interface ProviderPreset {
  id: string;
  name: string;
  kind: 'openai' | 'anthropic' | 'ollama' | 'mock';
  baseUrl: string;
  keyHint: string;
  balance: 'readable' | 'unreadable' | 'mock';
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'mock', name: '本地模拟', kind: 'mock', baseUrl: '', keyHint: '无需密钥，全链路模拟数据', balance: 'mock' },
  { id: 'deepseek', name: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com', keyHint: 'sk-…', balance: 'readable' },
  { id: 'openai', name: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', keyHint: 'sk-…', balance: 'unreadable' },
  { id: 'anthropic', name: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', keyHint: 'sk-ant-…', balance: 'unreadable' },
  { id: 'google', name: 'Google Gemini', kind: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyHint: 'AIza…', balance: 'unreadable' },
  { id: 'qwen', name: '通义千问', kind: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyHint: 'sk-…', balance: 'unreadable' },
  { id: 'kimi', name: '月之暗面 Kimi', kind: 'openai', baseUrl: 'https://api.moonshot.cn/v1', keyHint: 'sk-…', balance: 'readable' },
  { id: 'zhipu', name: '智谱 GLM', kind: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyHint: '…', balance: 'unreadable' },
  { id: 'volc', name: '火山引擎（方舟）', kind: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', keyHint: '…', balance: 'unreadable' },
  { id: 'xai', name: 'xAI Grok', kind: 'openai', baseUrl: 'https://api.x.ai/v1', keyHint: 'xai-…', balance: 'unreadable' },
  { id: 'ollama', name: 'Ollama 本地', kind: 'ollama', baseUrl: 'http://localhost:11434', keyHint: '无需密钥', balance: 'unreadable' },
];

export const VENDORS = [
  { id: 'openai', name: 'OpenAI / GPT', match: ['openai', 'gpt-', 'gpt6', 'o1', 'o3', 'o4'] },
  { id: 'anthropic', name: 'Anthropic / Claude', match: ['anthropic', 'claude'] },
  { id: 'deepseek', name: 'DeepSeek', match: ['deepseek'] },
  { id: 'google', name: 'Google / Gemini', match: ['google', 'gemini'] },
  { id: 'xai', name: 'xAI / Grok', match: ['xai', 'grok'] },
  { id: 'qwen', name: '阿里 / 通义千问', match: ['qwen', '通义', 'dashscope'] },
  { id: 'kimi', name: '月之暗面 / Kimi', match: ['kimi', 'moonshot'] },
  { id: 'zhipu', name: '智谱 / GLM', match: ['glm', 'zhipu', '智谱'] },
  { id: 'doubao', name: '字节 / 豆包', match: ['doubao', 'seed-', 'volc', '火山', '豆包'] },
  { id: 'custom', name: '自定义端点', match: [] },
] as const;

export type VendorId = typeof VENDORS[number]['id'];

/** 直连厂商的 provider id → 固定人格；聚合器（opencode/openrouter/custom）不在此表，按模型名判断 */
const DIRECT_VENDOR_BY_PROVIDER: Record<string, VendorId> = {
  openai: 'openai', anthropic: 'anthropic', deepseek: 'deepseek', google: 'google', gemini: 'google',
  xai: 'xai', qwen: 'qwen', dashscope: 'qwen', kimi: 'kimi', moonshot: 'kimi', zhipu: 'zhipu',
  doubao: 'doubao', volc: 'doubao', bytedance: 'doubao',
};
const AGGREGATOR_PROVIDER_IDS = new Set(['opencode', 'openrouter', 'mock', 'ollama']);

export function detectVendor(model: string, providerName: string, providerId: string): VendorId {
  // 1) 直连厂商优先：即使切换供应商时旧模型名还没同步，也显示当前厂商的固定人格
  const pid = String(providerId || '').toLowerCase();
  const direct = DIRECT_VENDOR_BY_PROVIDER[pid];
  if (direct) return direct;
  // 2) 非聚合器的自定义供应商：按供应商名称识别厂商（用户填的 API 是哪家就显示哪家人格）
  const nameHay = String(providerName || '').toLowerCase();
  if (pid && !AGGREGATOR_PROVIDER_IDS.has(pid)) {
    for (const v of VENDORS) for (const m of v.match) if (nameHay.includes(m)) return v.id;
  }
  // 3) 聚合器（opencode/openrouter 等）按实际模型名/ID 识别
  const modelHay = String(model || '').toLowerCase();
  for (const v of VENDORS) for (const m of v.match) if (modelHay.includes(m)) return v.id;
  // 4) 兜底再看供应商名
  for (const v of VENDORS) for (const m of v.match) if (nameHay.includes(m)) return v.id;
  return 'custom';
}

/** 内置模型目录快照；启动后每日自动从 OpenRouter 公开目录同步新模型 */
export const CATALOG_SNAPSHOT_DATE = '2026-12-17';

export interface SnapshotModel {
  id: string;
  name: string;
  provider: string; // provider id
  context: number;
  capabilities: string[];
  free?: boolean;
  limitNote?: string;
}

export const SNAPSHOT_MODELS: SnapshotModel[] = [
  { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', provider: 'deepseek', context: 1000000, capabilities: ['tools', 'vision', 'reasoning'] },
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', provider: 'deepseek', context: 1000000, capabilities: ['tools', 'reasoning'] },
  { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', provider: 'openai', context: 1050000, capabilities: ['tools', 'vision', 'reasoning', 'audio_in'] },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', provider: 'openai', context: 1050000, capabilities: ['tools', 'vision', 'reasoning'] },
  { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', provider: 'anthropic', context: 1000000, capabilities: ['tools', 'vision', 'reasoning', 'pdf_in'] },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', context: 1000000, capabilities: ['tools', 'vision', 'reasoning', 'pdf_in'] },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'anthropic', context: 1000000, capabilities: ['tools', 'vision', 'pdf_in'] },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', provider: 'google', context: 1000000, capabilities: ['tools', 'vision', 'reasoning', 'audio_in'] },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', provider: 'google', context: 1000000, capabilities: ['tools', 'vision', 'reasoning', 'audio_in'] },
  { id: 'qwen4-max', name: '通义千问 Qwen4 Max', provider: 'qwen', context: 1000000, capabilities: ['tools', 'vision', 'reasoning'] },
  { id: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro', provider: 'kimi', context: 1000000, capabilities: ['tools', 'reasoning'] },
  { id: 'glm-5.4', name: '智谱 GLM-5.4', provider: 'zhipu', context: 1000000, capabilities: ['tools', 'vision', 'reasoning'] },
  { id: 'glm-5.3-flash', name: '智谱 GLM-5.3 Flash', provider: 'zhipu', context: 1000000, capabilities: ['tools', 'vision'] },
  { id: 'doubao-seed-2.1-pro', name: '豆包 Seed 2.1 Pro', provider: 'volc', context: 1000000, capabilities: ['tools', 'vision', 'reasoning'] },
  { id: 'doubao-seed-2.1-lite', name: '豆包 Seed 2.1 Lite', provider: 'volc', context: 1000000, capabilities: ['tools', 'vision'] },
  { id: 'qwen3.5:8b', name: 'Ollama · Qwen3.5 8B', provider: 'ollama', context: 128000, capabilities: ['tools'] },
  { id: 'mock-fang', name: 'Fang 模拟（离线全链路）', provider: 'mock', context: 64000, capabilities: ['tools', 'reasoning', 'vision', 'free'], free: true, limitNote: '本地模拟，不消耗任何额度' },
];

/** 运行时联网同步到的模型（不覆盖内置精选目录） */
let runtimeCatalog: SnapshotModel[] = [];

export function setRuntimeCatalog(list: SnapshotModel[]): void {
  const seen = new Set<string>();
  runtimeCatalog = [];
  for (const m of list) {
    if (!m?.id || seen.has(m.id)) continue;
    seen.add(m.id);
    runtimeCatalog.push(m);
  }
}

export function getRuntimeCatalog(): SnapshotModel[] {
  return runtimeCatalog;
}

export function allCatalogModels(): SnapshotModel[] {
  const seen = new Set(SNAPSHOT_MODELS.map((m) => m.id));
  return [...SNAPSHOT_MODELS, ...runtimeCatalog.filter((m) => !seen.has(m.id))];
}

/** OpenRouter 免费模型拉取（公开接口） */
export interface FreeModel {
  id: string;
  name: string;
  context: number;
  limitNote: string;
}

export async function fetchOpenRouterFree(signal?: AbortSignal): Promise<FreeModel[]> {
  const res = await fetch('https://openrouter.ai/api/v1/models', { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const list: any[] = Array.isArray(data?.data) ? data.data : [];
  return list
    .filter((m) => {
      const p = m.pricing ?? {};
      const prompt = Number(p.prompt ?? 1);
      const completion = Number(p.completion ?? 1);
      return prompt === 0 && completion === 0;
    })
    .map((m) => ({
      id: String(m.id),
      name: String(m.name ?? m.id),
      context: Number(m.context_length ?? 0),
      limitNote: `免费 · 上下文 ${Number(m.context_length ?? 0).toLocaleString()} tok · 速率限制见平台`,
    }))
    .sort((a, b) => b.context - a.context)
    .slice(0, 40);
}

/** 估算费用（元/千 token，按 2026-12 公开价换算的粗略系数；仅作成本预估展示） */
export const PRICE_HINTS: Record<string, { in: number; out: number }> = {
  'deepseek-flash': { in: 0.002, out: 0.008 },
  'deepseek-v4-pro': { in: 0.009, out: 0.027 },
  'gpt-6.3-astra': { in: 0.058, out: 0.288 },
  'gpt-6.2-sol': { in: 0.014, out: 0.072 },
  'claude-fable-5-2': { in: 0.058, out: 0.288 },
  'claude-opus-5-5': { in: 0.058, out: 0.288 },
  'claude-sonnet-5-5': { in: 0.022, out: 0.108 },
  'gemini-4-neon': { in: 0.022, out: 0.108 },
  'gemini-4-carbon': { in: 0.014, out: 0.072 },
  'glm-5.4': { in: 0.006, out: 0.022 },
};

export function estimateCost(model: string, tokensIn: number, tokensOut: number, cachedIn = 0): number {
  const p = PRICE_HINTS[model] ?? { in: 0.004, out: 0.012 };
  // 缓存命中 input 只按折扣价估算（DeepSeek/Anthropic 约 1 折，OpenAI 约 2.5–5 折）；未命中部分照常计费
  const hit = Math.max(0, Math.min(tokensIn, cachedIn));
  const fresh = Math.max(0, tokensIn - hit);
  return ((fresh + hit * 0.2) / 1000) * p.in + (tokensOut / 1000) * p.out;
}

export function contextOfModel(model: string): number {
  return SNAPSHOT_MODELS.find((m) => m.id === model)?.context
    ?? runtimeCatalog.find((m) => m.id === model)?.context
    ?? 128000;
}