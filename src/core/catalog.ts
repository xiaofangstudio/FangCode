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
  { id: 'qwen', name: '通义千问', kind: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyHint: 'sk-…', balance: 'unreadable' },
  { id: 'kimi', name: '月之暗面 Kimi', kind: 'openai', baseUrl: 'https://api.moonshot.cn/v1', keyHint: 'sk-…', balance: 'readable' },
  { id: 'zhipu', name: '智谱 GLM', kind: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyHint: '…', balance: 'unreadable' },
  { id: 'volc', name: '火山引擎（方舟）', kind: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', keyHint: '…', balance: 'unreadable' },
  { id: 'ollama', name: 'Ollama 本地', kind: 'ollama', baseUrl: 'http://localhost:11434', keyHint: '无需密钥', balance: 'unreadable' },
];

export const VENDORS = [
  { id: 'openai', name: 'OpenAI / GPT', match: ['openai', 'gpt', 'o1', 'o3', 'o4'] },
  { id: 'anthropic', name: 'Anthropic / Claude', match: ['anthropic', 'claude'] },
  { id: 'deepseek', name: 'DeepSeek', match: ['deepseek'] },
  { id: 'google', name: 'Google / Gemini', match: ['google', 'gemini'] },
  { id: 'xai', name: 'xAI / Grok', match: ['xai', 'grok'] },
  { id: 'qwen', name: '阿里 / 通义千问', match: ['qwen', '通义', 'dashscope'] },
  { id: 'kimi', name: '月之暗面 / Kimi', match: ['kimi', 'moonshot'] },
  { id: 'zhipu', name: '智谱 / GLM', match: ['glm', 'zhipu', '智谱'] },
  { id: 'doubao', name: '字节 / 豆包', match: ['doubao', 'volc', '火山', '豆包'] },
  { id: 'custom', name: '自定义端点', match: [] },
] as const;

export type VendorId = typeof VENDORS[number]['id'];

export function detectVendor(model: string, providerName: string, providerId: string): VendorId {
  const hay = `${model} ${providerName} ${providerId}`.toLowerCase();
  for (const v of VENDORS) for (const m of v.match) if (hay.includes(m)) return v.id;
  return 'custom';
}

/** 内置模型目录本地快照（2026-12-10 快照） */
export const CATALOG_SNAPSHOT_DATE = '2026-12-10';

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
  { id: 'deepseek-chat', name: 'DeepSeek V3', provider: 'deepseek', context: 64000, capabilities: ['tools', 'vision'] },
  { id: 'deepseek-reasoner', name: 'DeepSeek R1', provider: 'deepseek', context: 64000, capabilities: ['tools', 'reasoning'] },
  { id: 'gpt-4o', name: 'GPT-4o', provider: 'openai', context: 128000, capabilities: ['tools', 'vision', 'audio_in'] },
  { id: 'gpt-4o-mini', name: 'GPT-4o mini', provider: 'openai', context: 128000, capabilities: ['tools', 'vision'] },
  { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4', provider: 'anthropic', context: 200000, capabilities: ['tools', 'vision', 'pdf_in'] },
  { id: 'qwen-plus', name: '通义千问 Plus', provider: 'qwen', context: 128000, capabilities: ['tools', 'vision'] },
  { id: 'qwen-turbo', name: '通义千问 Turbo', provider: 'qwen', context: 128000, capabilities: ['tools'] },
  { id: 'qwen-max', name: '通义千问 Max', provider: 'qwen', context: 32000, capabilities: ['tools'] },
  { id: 'moonshot-v1-128k', name: 'Kimi 128K', provider: 'kimi', context: 128000, capabilities: ['tools'] },
  { id: 'glm-4-plus', name: '智谱 GLM-4 Plus', provider: 'zhipu', context: 128000, capabilities: ['tools', 'vision'] },
  { id: 'glm-4-flash', name: '智谱 GLM-4 Flash', provider: 'zhipu', context: 128000, capabilities: ['tools'], free: true, limitNote: '官方免费模型，有并发限制' },
  { id: 'doubao-1-5-pro-32k', name: '豆包 1.5 Pro', provider: 'volc', context: 32000, capabilities: ['tools', 'vision'] },
  { id: 'llama3.1:8b', name: 'Ollama · Llama 3.1 8B', provider: 'ollama', context: 128000, capabilities: ['tools'] },
  { id: 'mock-fang', name: 'Fang 模拟（离线全链路）', provider: 'mock', context: 64000, capabilities: ['tools', 'reasoning', 'vision', 'free'], free: true, limitNote: '本地模拟，不消耗任何额度' },
];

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

/** 估算费用（元/千 token，粗略占位系数；仅作成本预估展示） */
export const PRICE_HINTS: Record<string, { in: number; out: number }> = {
  'deepseek-chat': { in: 0.002, out: 0.008 },
  'deepseek-reasoner': { in: 0.004, out: 0.016 },
  'gpt-4o': { in: 0.018, out: 0.072 },
  'gpt-4o-mini': { in: 0.001, out: 0.004 },
  'claude-sonnet-4-20250514': { in: 0.022, out: 0.108 },
};

export function estimateCost(model: string, tokensIn: number, tokensOut: number): number {
  const p = PRICE_HINTS[model] ?? { in: 0.002, out: 0.006 };
  return (tokensIn / 1000) * p.in + (tokensOut / 1000) * p.out;
}

export function contextOfModel(model: string): number {
  return SNAPSHOT_MODELS.find((m) => m.id === model)?.context ?? 64000;
}