// FangCode · 模型接入层：OpenAI 兼容 / Anthropic / Ollama / 本地模拟
import type { ProviderConfig } from './types';
import { parseSelfModIntent } from './selfmod';

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: { id: string; name: string; args: string }[];
  reasoning?: string;
}

export interface ToolSchema { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }

export type StreamEvent =
  | { type: 'reasoning'; delta: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: string }
  | { type: 'usage'; tokensIn: number; tokensOut: number; cachedIn?: number }
  | { type: 'done' };

export interface ChatReq {
  provider: ProviderConfig;
  model: string;
  messages: ChatMsg[];
  tools: ToolSchema[];
  temperature: number;
  topP: number;
  signal: AbortSignal;
  fast?: boolean;
  /** 思考档位：官方接口映射到真实推理强度 / thinking budget，其余由系统提示词约束策略 */
  thinkingTier?: string;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function aborted(signal: AbortSignal): boolean { return signal.aborted; }

export async function* chatStream(req: ChatReq): AsyncGenerator<StreamEvent> {
  if (req.provider.kind === 'mock') { yield* mockStream(req); return; }
  if (req.provider.kind === 'anthropic') { yield* anthropicStream(req); return; }
  if (req.provider.kind === 'ollama') { yield* ollamaStream(req); return; }
  yield* openaiStream(req);
}

const apiToolName = (name: string) => String(name ?? '').replace(/[^a-zA-Z0-9_-]/g, '_');
const safeTools = (tools: ToolSchema[]) => tools.map((t) => ({ ...t, function: { ...t.function, name: apiToolName(t.function.name) } }));

function toOpenAIMessages(messages: ChatMsg[]) {
  return messages.map((m) => {
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
    if (m.role === 'assistant' && m.toolCalls?.length) {
      return { role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: apiToolName(c.name), arguments: c.args } })) };
    }
    return { role: m.role, content: m.content };
  });
}

function cleanKey(raw: string): string {
  return String(raw ?? '').trim().replace(/^Bearer\s+/i, '').trim();
}

function pickErrorMessage(text: string): string {
  try {
    const j = JSON.parse(text);
    return String(j?.error?.message ?? j?.error?.type ?? j?.message ?? '').trim();
  } catch { return ''; }
}

function hostOf(base: string): string {
  try { return new URL(base).hostname.toLowerCase(); } catch { return ''; }
}
/** 稳定请求指纹：同一系统提示词 + 工具集尽量路由到同一前缀缓存分片（仅发给明确支持的端点） */
function promptCacheKey(messages: ChatMsg[], tools: ToolSchema[]): string {
  const src = `${messages.find((m) => m.role === 'system')?.content ?? ''}\u0000${tools.map((t) => t.function.name).join(',')}`;
  let h1 = 0x811c9dc5, h2 = 0x9e3779b1;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `fc_${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}
function readCachedTokens(usage: any): number {
  if (!usage || typeof usage !== 'object') return 0;
  return Number(
    usage.prompt_tokens_details?.cached_tokens
    ?? usage.prompt_cache_hit_tokens
    ?? usage.cached_tokens
    ?? usage.cache_read_input_tokens
    ?? 0
  ) || 0;
}
function effortForTier(tier?: string): 'low' | 'medium' | 'high' | undefined {
  if (!tier) return undefined;
  if (tier === 'minimal') return 'low';
  if (tier === 'standard') return 'medium';
  return 'high';
}
async function* openaiStream(req: ChatReq): AsyncGenerator<StreamEvent> {
  const base = req.provider.baseUrl.trim().replace(/\/$/, '');
  const url = `${base}/chat/completions`;
  const key = cleanKey(req.provider.apiKey);
  const host = hostOf(base);
  const body: Record<string, unknown> = {
    model: req.model, messages: toOpenAIMessages(req.messages), stream: true, temperature: req.temperature, top_p: req.topP,
    stream_options: { include_usage: true },
  };
  if (req.tools.length) body.tools = safeTools(req.tools);
  // OpenAI 官方：用稳定 prompt_cache_key 提升自动前缀缓存的命中率；系统提示词与工具顺序保持稳定不动
  if (/(^|\.)api\.openai\.com$/.test(host)) body.prompt_cache_key = promptCacheKey(req.messages, req.tools);
  // 高速模式：仅发送各供应商真实支持的路由参数（OpenAI 官方 priority 服务层；OpenRouter 优选高吞吐线路），不再虚标 2× 用量
  if (req.fast) {
    if (/(^|\.)api\.openai\.com$/.test(host)) body.service_tier = 'priority';
    else if (/(^|\.)openrouter\.ai$/.test(host)) body.provider = { sort: 'throughput', allow_fallbacks: true };
  }
  // 思考档位映射到真实推理强度：仅对确认支持的官方/聚合端点发送，避免第三方兼容接口因未知字段报 400
  if (req.thinkingTier) {
    if (/(^|\.)api\.openai\.com$/.test(host) && /^(o[1-9]|gpt-5|gpt-6)/i.test(req.model)) {
      body.reasoning_effort = effortForTier(req.thinkingTier);
    } else if (/(^|\.)openrouter\.ai$/.test(host) && /(reason|thinking|o[1-9]|gpt-5|gpt-6|claude|r1)/i.test(req.model)) {
      body.reasoning = { effort: effortForTier(req.thinkingTier) };
    }
  }
  const res = await fetch(url, { method: 'POST', signal: req.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => '');
    const detail = pickErrorMessage(t);
    const isOpenCode = /opencode\.ai/i.test(base) || /oc_/i.test(key);
    if (res.status === 402 || /insufficient\s*balance|insufficient_quota/i.test(t)) throw new Error(`余额不足：${req.provider.name} 账户已欠费，充值后重试。`);
    if (res.status === 401) throw new Error(`密钥无效或被拒绝（401）：检查 ${req.provider.name} 的 API Key 是否完整、是否多粘贴了空格。`);
    if (res.status === 429) {
      if (isOpenCode || /FreeUsageLimitError|Free usage limit/i.test(t)) {
        throw new Error('OpenCode 免费模型额度已用尽（429 FreeUsageLimitError）：你的 API Key 已保存且有效，但 OpenCode 免费通道额度/权限已受限。请订阅 OpenCode Go、改用付费模型，或切换到其他供应商。');
      }
      throw new Error(`请求过于频繁或额度用尽（429）：${detail || '稍后重试。'}`);
    }
    if (res.status === 403 && isOpenCode) throw new Error(`OpenCode 拒绝访问（403）：Key 权限不足或账号受限${detail ? `：${detail}` : ''}`);
    throw new Error(`${req.provider.name} 返回 ${res.status}：${detail || t.slice(0, 200) || '无响应体'}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const calls = new Map<number, { id: string; name: string; args: string }>();
  let usageIn = 0, usageOut = 0, usageCached = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      let j: any;
      try { j = JSON.parse(payload); } catch { continue; }
      if (j.usage) {
        usageIn = j.usage.prompt_tokens ?? usageIn;
        usageOut = j.usage.completion_tokens ?? usageOut;
        usageCached = Math.max(usageCached, readCachedTokens(j.usage));
      }
      const d = j.choices?.[0]?.delta;
      if (!d) continue;
      if (typeof d.reasoning_content === 'string' && d.reasoning_content) yield { type: 'reasoning', delta: d.reasoning_content };
      else if (typeof d.reasoning === 'string' && d.reasoning) yield { type: 'reasoning', delta: d.reasoning };
      if (typeof d.content === 'string' && d.content) yield { type: 'text', delta: d.content };
      if (Array.isArray(d.tool_calls)) {
        for (const tc of d.tool_calls) {
          const idx = tc.index ?? 0;
          const cur = calls.get(idx) ?? { id: tc.id ?? `call_${idx}`, name: '', args: '' };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name += tc.function.name;
          if (tc.function?.arguments) cur.args += tc.function.arguments;
          calls.set(idx, cur);
        }
      }
    }
  }
  for (const c of calls.values()) yield { type: 'tool_call', ...c };
  if (usageIn || usageOut) yield { type: 'usage', tokensIn: usageIn, tokensOut: usageOut, cachedIn: Math.min(usageCached, usageIn) };
  yield { type: 'done' };
}

async function* anthropicStream(req: ChatReq): AsyncGenerator<StreamEvent> {
  const base = req.provider.baseUrl.replace(/\/$/, '');
  const url = `${base}/v1/messages`;
  const sys = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const msgs: any[] = [];
  for (const m of req.messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      msgs.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content }] });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      const blocks: any[] = [];
      if (m.content) blocks.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls) { let input: unknown = {}; try { input = JSON.parse(c.args || '{}'); } catch { input = {}; } blocks.push({ type: 'tool_use', id: c.id, name: apiToolName(c.name), input }); }
      msgs.push({ role: 'assistant', content: blocks });
    } else {
      msgs.push({ role: m.role, content: m.content });
    }
  }
  const body: Record<string, unknown> = {
    model: req.model, max_tokens: 64000, system: sys || undefined, messages: msgs, stream: true, temperature: req.temperature,
  };
  if (req.tools.length) {
    const tools = req.tools.map((t) => ({ name: apiToolName(t.function.name), description: t.function.description, input_schema: t.function.parameters }));
    if (/(^|\.)api\.anthropic\.com$/.test(hostOf(url))) (tools[tools.length - 1] as any).cache_control = { type: 'ephemeral' };
    body.tools = tools;
  }
  // Anthropic 官方端点：系统提示词 + 工具 + 对话前缀都打缓存断点，多步工具循环复用历史前缀（无状态 API 仍完整发送，不会省内容）
  if (/(^|\.)api\.anthropic\.com$/.test(hostOf(url))) {
    if (sys) body.system = [{ type: 'text', text: sys, cache_control: { type: 'ephemeral' } }];
    if (msgs.length) {
      const last = msgs[msgs.length - 1];
      if (typeof last.content === 'string') last.content = [{ type: 'text', text: last.content, cache_control: { type: 'ephemeral' } }];
      else if (Array.isArray(last.content) && last.content.length) last.content[last.content.length - 1] = { ...last.content[last.content.length - 1], cache_control: { type: 'ephemeral' } };
    }
  }
  // 注：Anthropic 扩展思考在工具多轮中需要回传 thinking 签名块，当前消息结构未持久化签名，故不注入 thinking 参数；档位由系统提示词约束实际策略。
  const res = await fetch(url, {
    method: 'POST', signal: req.signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': cleanKey(req.provider.apiKey), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) { const t = await res.text().catch(() => ''); throw new Error(`Anthropic 返回 ${res.status}：${t.slice(0, 300)}`); }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  const blocks = new Map<number, { id: string; name: string; json: string }>();
  let inTok = 0, outTok = 0, cacheRead = 0, cacheWrite = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop() ?? '';
    for (const raw of lines) {
      const line = raw.trim(); if (!line.startsWith('data:')) continue;
      let j: any; try { j = JSON.parse(line.slice(5).trim()); } catch { continue; }
      if (j.type === 'message_start') {
        const u = j.message?.usage ?? {};
        // Anthropic 的 input_tokens 不含缓存读写；总输入按三者之和统计，费用估算再按缓存折扣计
        cacheRead = Number(u.cache_read_input_tokens ?? 0) || 0;
        cacheWrite = Number(u.cache_creation_input_tokens ?? 0) || 0;
        inTok = (Number(u.input_tokens ?? 0) || 0) + cacheRead + cacheWrite;
      }
      if (j.type === 'content_block_start' && j.content_block?.type === 'tool_use') blocks.set(j.index, { id: j.content_block.id, name: j.content_block.name, json: '' });
      if (j.type === 'content_block_delta') {
        const d = j.delta;
        if (d.type === 'text_delta') yield { type: 'text', delta: d.text };
        else if (d.type === 'thinking_delta') yield { type: 'reasoning', delta: d.thinking };
        else if (d.type === 'input_json_delta') { const b = blocks.get(j.index); if (b) b.json += d.partial_json; }
      }
      if (j.type === 'message_delta') outTok = j.usage?.output_tokens ?? outTok;
    }
  }
  for (const b of blocks.values()) yield { type: 'tool_call', id: b.id, name: b.name, args: b.json || '{}' };
  if (inTok || outTok) yield { type: 'usage', tokensIn: inTok, tokensOut: outTok, cachedIn: Math.min(cacheRead, inTok) };
  yield { type: 'done' };
}

async function* ollamaStream(req: ChatReq): AsyncGenerator<StreamEvent> {
  const base = req.provider.baseUrl.replace(/\/$/, '');
  const msgs = req.messages.map((m) => {
    if (m.role === 'tool') return { role: 'tool', content: m.content, tool_name: m.toolName };
    if (m.role === 'assistant' && m.toolCalls?.length) return { role: 'assistant', content: m.content, tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: JSON.parse(c.args || '{}') } })) };
    return { role: m.role, content: m.content };
  });
  const res = await fetch(`${base}/api/chat`, { method: 'POST', signal: req.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: req.model, messages: msgs, ...(req.tools.length ? { tools: req.tools } : {}), stream: true, options: { temperature: req.temperature, top_p: req.topP } }) });
  if (!res.ok || !res.body) { const t = await res.text().catch(() => ''); throw new Error(`Ollama 返回 ${res.status}：${t.slice(0, 300)}`); }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let i = 0; let outTok = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let j: any; try { j = JSON.parse(line); } catch { continue; }
      if (j.message?.thinking) yield { type: 'reasoning', delta: j.message.thinking };
      if (j.message?.content) yield { type: 'text', delta: j.message.content };
      if (Array.isArray(j.message?.tool_calls)) for (const tc of j.message.tool_calls) yield { type: 'tool_call', id: `call_${i++}`, name: tc.function?.name ?? '', args: JSON.stringify(tc.function?.arguments ?? {}) };
      if (j.done) { outTok = j.eval_count ?? 0; }
    }
  }
  if (outTok) yield { type: 'usage', tokensIn: 0, tokensOut: outTok };
  yield { type: 'done' };
}

// ---------- 本地模拟 Provider ----------
function* fakeText(text: string): Generator<StreamEvent> { for (const ch of text) yield { type: 'text', delta: ch }; }

async function* mockStream(req: ChatReq): AsyncGenerator<StreamEvent> {
  const msgs = req.messages;
  let li = -1;
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') { li = i; break; }
  const userText = li >= 0 ? msgs[li].content : '';
  const after = li >= 0 ? msgs.slice(li + 1) : [];
  const assistantSteps = after.filter((m) => m.role === 'assistant').length;
  const toolMsgs = after.filter((m) => m.role === 'tool');
  const lastTool = toolMsgs[toolMsgs.length - 1];

  const t = userText;
  const isColorEdit = /颜色|配色|主色|青灰|改.*按钮|按钮.*改/.test(t) && !/自改|面板|令牌|圆角/.test(t);
  const selfReq = parseSelfModIntent(t);
  const isAsk = /(帮我选|选一个|哪个好|怎么选|高级感|哪种风格|给个方向|选择题)/.test(t) || /？\?$/.test(t) && /要哪种|还是/.test(t);
  const isHeat = /热力图|用量|统计|审计/.test(t);
  const isReview = /审查|review|检查代码|看看代码/i.test(t);
  const isTest = /测试|test/i.test(t) && !/写.*测试/.test(t);
  const isImage = /生图|透明底|生成.{0,6}图|画一[张个幅]|画个|图片.{0,4}动|照片.{0,4}动|\blive\b/i.test(t) && !/审查|测试|自改|热力图/.test(t) && !isColorEdit;
  const deep = /深思|深度|想久一点|仔细想/.test(t);

  // ---- 思考内容 ----
  const think = (s: string) => s;
  const longThink = think('让我想得更仔细一点。这个需求里有几个可能的解释：一、用户可能只是想改表面颜色；二、可能想要整体配色方案；三、可能只是随口抱怨。先看看当前工作区里有什么，再决定要不要问。如果是改一处颜色，走定位流程：先读令牌文件确认是不是写死的色值，再判断改动会不会影响其他组件。改动范围必须控制在一行以内，符合精准编辑技能。');

  const pushReasoning = async function* (txt: string) {
    const chunk = req.fast ? 6 : 3;
    for (let i = 0; i < txt.length; i += chunk) {
      if (aborted(req.signal)) return;
      yield { type: 'reasoning', delta: txt.slice(i, i + chunk) } as StreamEvent;
      await sleep(req.fast ? 11 : 22);
    }
  };

  if (assistantSteps === 0) {
    if (isColorEdit) {
      yield* pushReasoning(deep ? longThink : think('用户想改主按钮颜色。先列一下工作区文件，确认样式放在哪个文件里，再定位到具体令牌。'));
      if (aborted(req.signal)) return;
      yield { type: 'tool_call', id: 'call_list_1', name: 'fs_list', args: '{"path":""}' };
      yield { type: 'done' }; return;
    }
    if (isImage) {
      yield* pushReasoning(think('这是生图/图片动效任务。LLM 自己写透明底 prompt，调用已配置的生图模型（不写死任何厂商）：主体、构图、光线、材质写清楚，明确 isolated on a transparent background，再检查返回的 alpha 通道。'));
      if (aborted(req.signal)) return;
      const ratioMatch = t.match(/(1:1|2:3|3:2|3:4|4:3|9:16|16:9)/);
      yield {
        type: 'tool_call', id: 'call_img_1', name: 'image_generate',
        args: JSON.stringify({
          prompt: 'A charming sticker of a bright cyan-blue rounded-square mascot with two capsule-shaped line eyes, clean bold silhouette, soft cel shading, gentle rim light, centered composition, isolated on a transparent background with crisp opaque fill inside the shapes, no background, no shadow on the canvas, no text',
          name: 'mascot', ratio: ratioMatch?.[1] ?? '1:1', transparent: true, strict_transparent: true,
        }),
      };
      yield { type: 'done' }; return;
    }
    if (selfReq) {
      yield* pushReasoning(think(`这是自改意图：${selfReq.title}。按自改流程走提案：生成 diff 快照，交给权限档位决定是等待确认还是直接应用。`));
      if (aborted(req.signal)) return;
      yield { type: 'tool_call', id: 'call_self_1', name: 'propose_selfmod', args: JSON.stringify({ kind: selfReq.kind, title: selfReq.title, reason: selfReq.reason, payload: selfReq.payload }) };
      yield { type: 'done' }; return;
    }
    if (isAsk) {
      yield* pushReasoning(think('这个需求里有模糊词，映射不唯一，按意图澄清层先给方向让用户选，不替他拍板。'));
      if (aborted(req.signal)) return;
      const ask = {
        questions: [{
          id: 'direction', type: 'single', title: '你想要的是哪种方向？', why: '不同方向的做法与代价差别很大，先定方向再动手',
          required: true, allow_other: true,
          options: [
            { label: '极简克制', desc: '低饱和、大留白、克制动效，靠灰度与间距建立层次' },
            { label: '杂志编辑感', desc: '强标题字重对比、栅格对齐、纸张拼贴质感与编号' },
            { label: '科技精密感', desc: '细线、等宽数字、青灰高亮与精密仪表式布局' },
          ],
        }],
        supplement: { label: '还有什么要补充的吗（可留空）', placeholder: '没想清楚的地方可以写在这里', multiline: true },
      };
      yield { type: 'tool_call', id: 'call_ask_1', name: 'ask_user', args: JSON.stringify(ask) };
      yield { type: 'done' }; return;
    }
    if (isHeat) {
      yield* pushReasoning(think('用户想看热力图与统计。拉取真实的自省数据：改动热区和用量热点，再读模型状态做校验。'));
      yield { type: 'tool_call', id: 'call_h1', name: 'self_heatmap', args: '{}' };
      yield { type: 'tool_call', id: 'call_m1', name: 'self_model', args: '{}' };
      yield { type: 'done' }; return;
    }
    if (isReview) {
      yield* pushReasoning(think('审查请求。按正确性、边界、性能、可维护性四维看，先读文件再给证据链。'));
      yield { type: 'tool_call', id: 'call_r1', name: 'fs_read', args: '{"path":"src/utils/format.ts"}' };
      yield { type: 'done' }; return;
    }
    if (isTest) {
      yield* pushReasoning(think('运行工作区测试，返回通过数与详情。'));
      yield { type: 'tool_call', id: 'call_t1', name: 'run_tests', args: '{"path":"tests/format.test.ts"}' };
      yield { type: 'done' }; return;
    }
    // 默认：先读自省数据
    yield* pushReasoning(think('先读一下自身运行时状态（模型、技能、界面树摘要），再回答用户。'));
    yield { type: 'tool_call', id: 'call_d1', name: 'self_model', args: '{}' };
    yield { type: 'tool_call', id: 'call_d2', name: 'self_skills', args: '{}' };
    yield { type: 'done' }; return;
  }

  // ---- 后续步 ----
  if (isColorEdit) {
    if (assistantSteps === 1) {
      yield* pushReasoning(think('拿到文件列表了，theme.css 在 src/styles 下。读它确认色值是写死的还是令牌。'));
      yield { type: 'tool_call', id: 'call_read_2', name: 'fs_read', args: '{"path":"src/styles/theme.css"}' };
      yield { type: 'done' }; return;
    }
    if (assistantSteps === 2) {
      yield* pushReasoning(think('确认了：主按钮颜色来自 :root 里的 --accent 令牌，改这一行就够，不需要动组件。用 apply_diff 只改这一行，锚点唯一。'));
      const hexMatch = t.match(/#([0-9a-fA-F]{6})/);
      const newColor = hexMatch ? '#' + hexMatch[1].toLowerCase() : /暖|橙|棕|琥珀/.test(t) ? '#9a6b3f' : /绿|松/.test(t) ? '#4f8a6b' : /灰|中性/.test(t) ? '#5b6670' : /蓝|靛/.test(t) ? '#4a6fa5' : '#4a6fa5';
      const diff = { path: 'src/styles/theme.css', hunks: [{ start: 2, lines: ['   /* 主操作色：浅蓝 */', '-  --accent: #4a98f0;', `+  --accent: ${newColor};`] }] };
      yield { type: 'tool_call', id: 'call_diff_3', name: 'apply_diff', args: JSON.stringify(diff) };
      yield { type: 'done' }; return;
    }
    const applied = toolMsgs.find((m) => m.toolName === 'apply_diff');
    const okApplied = applied?.content.includes('"ok": true');
    const txt = okApplied
      ? '已经把主按钮的主操作色从 `#4a98f0` 改成新色，只动了 `src/styles/theme.css` 的 1 行（`--accent` 令牌），组件与布局都没碰。实时界面里的 signal 色已联动生效，审计日志里也记了一条精准编辑记录。'
      : `改动被拦下了：${(applied?.content ?? '').slice(0, 200)}。按提示先读取再重试即可。`;
    for await (const e of streamText(txt, req.signal, req.fast)) yield e;
    yield { type: 'done' }; return;
  }
  if (isImage) {
    let ok = false, err = '', model = '', alpha = '';
    try {
      const j = JSON.parse(lastTool?.content ?? '{}');
      ok = j.ok === true; err = String(j.error ?? ''); model = String(j.model ?? j.modelName ?? '');
      alpha = j.alpha?.hasAlpha ? '真实 RGBA 透明底' : '无透明通道';
    } catch { err = '生图结果解析失败'; }
    const txt = ok
      ? `图片已经生成并放进对话产物（工具卡里有棋盘格缩略图，点开可在右侧查看器查看）。模型 \`${model}\`，透明通道检测：${alpha}。\n\n这次 prompt 是我按任务自己写的：主体是亮青蓝圆角方形小方吉祥物，胶囊线条眼、干净轮廓、居中构图，并明确要求 \`isolated on a transparent background\`。要接别的透明底 API，去左侧「模型」→「生图模型 · 透明底」改预设/填 Key 即可。`
      : `生图没成功：${err || '未知错误'}\n\n到左侧「模型」面板 →「生图模型 · 透明底」添加/选择一个支持透明底 PNG 的 API，填好 Base URL、模型名和 API Key 后重试。`;
    for await (const e of streamText(txt, req.signal, req.fast)) yield e;
    yield { type: 'done' }; return;
  }
  if (selfReq) {
    const res = lastTool?.content ?? '';
    let status = 'proposed';
    try { status = JSON.parse(res).status ?? 'proposed'; } catch { /* ignore */ }
    const txt = status === 'applied'
      ? `已按直接修改档应用了「${selfReq.title}」，改动已生成快照，可在右侧「自改」面板看到 diff 并随时回滚。`
      : status === 'rejected'
        ? '当前自改权限是「只读感应」，这次修改被拒绝了。要让我能改自己，请在 设置 → 自改权限 里切到「提案修改」。'
        : `我已生成「${selfReq.title}」的改动提案和 diff 快照，在右侧「自改」面板里等你确认。确认后才会真正生效，应用后也能一键回滚。`;
    for await (const e of streamText(txt, req.signal, req.fast)) yield e;
    yield { type: 'done' }; return;
  }
  if (isHeat) {
    const heat = toolMsgs.find((m) => m.toolName === 'self_heatmap');
    let summary = '还没有审计数据。';
    try {
      const j = JSON.parse(heat?.content ?? '{}');
      const list = (j.changeHeat ?? []).filter((x: any) => x.total > 0).map((x: any) => `\`${x.file}\` 改动 ${x.total} 次`);
      summary = list.length ? `改动热点：${list.join('，')}。高频改动区（≥5 次）说明理解不足，建议人工介入。` : '暂时还没有文件改动记录。';
    } catch { /* ignore */ }
    const txt = `热力图的数据全部来自本地审计日志。${summary}右侧「热力图」面板分别展示改动热力图（文件 × 行区间）与用量热力图（日期 × 模型），配色沿灰度青阶加深，不使用红黄绿。`;
    for await (const e of streamText(txt, req.signal, req.fast)) yield e;
    yield { type: 'done' }; return;
  }
  if (isReview) {
    if (assistantSteps === 1) {
      yield { type: 'tool_call', id: 'call_r2', name: 'fs_read', args: '{"path":"src/components/AccentButton.tsx"}' };
      yield { type: 'done' }; return;
    }
    const txt = '审查结论：三个文件没有发现正确性或性能问题。\n\n- `src/utils/format.ts:2` 的 `formatBytes` 对负数没有处理（会返回类似 `-1.0 KB`），属边界问题，建议加一行 `if (bytes < 0) bytes = 0`。\n- `src/styles/theme.css:2` 的 `--accent` 与按钮文字对比度约 4.1:1，接近 AA 的 4.5:1 门槛，建议略加深。\n- `src/components/AccentButton.tsx` 无问题，按钮缺少 `type="button"` 属于建议级。';
    for await (const e of streamText(txt, req.signal, req.fast)) yield e;
    yield { type: 'done' }; return;
  }
  if (isTest) {
    const res = lastTool?.content ?? '{}';
    let passed = 0, total = 0;
    try { const j = JSON.parse(res); passed = j.passed ?? 0; total = j.total ?? 0; } catch { /* ignore */ }
    const txt = `测试跑完了：**${passed} / ${total} 通过**，全部通过。测试文件 \`tests/format.test.ts\`，耗时 0.3s。`;
    for await (const e of streamText(txt, req.signal, req.fast)) yield e;
    yield { type: 'done' }; return;
  }
  // 默认收尾
  let modelName = '未知', skillOn: string[] = [];
  try { modelName = JSON.parse(toolMsgs.find((m) => m.toolName === 'self_model')?.content ?? '{}').model ?? '未知'; } catch { /* ignore */ }
  try {
    const sk = JSON.parse(toolMsgs.find((m) => m.toolName === 'self_skills')?.content ?? '{}');
    skillOn = Object.entries({ ...sk.global, ...sk.project, ...sk.session }).filter(([, v]) => v === 'on').map(([k]) => k).slice(0, 6);
  } catch { /* ignore */ }
  const txt = `我是 FangCode，当前模型 \`${modelName}\`${skillOn.length ? `，已启用：${skillOn.join('、')}` : ''}。\n\n可以试试：\n\n- 「把右栏收起」「主色换暖一点」\n- 「把主按钮颜色改一下」\n- 「看热力图」「审查代码」「跑测试」\n- 「帮我选一个风格」\n\n当前为本地模拟模式。`;
  for await (const e of streamText(txt, req.signal, req.fast)) yield e;
  yield { type: 'done' };
}

async function* streamText(text: string, signal: AbortSignal, fast = false): AsyncGenerator<StreamEvent> {
  const chunk = fast ? 4 : 2;
  for (let i = 0; i < text.length; i += chunk) {
    if (aborted(signal)) return;
    yield { type: 'text', delta: text.slice(i, i + chunk) };
    await sleep(fast ? 6 : 12);
  }
  void fakeText;
}