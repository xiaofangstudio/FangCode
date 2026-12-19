// FangCode · 上下文压缩：优先由当前模型生成紧凑结构化摘要，失败时回退本地摘要；只保留最近少量原文
import type { Message, Session, ProviderConfig } from './types';
import { useApp } from './store';
import { chatStream, type ChatMsg } from './provider';

/** 单次请求实际携带的会话上下文预算 = 用户设置的最大上下文完整窗口（不再乘压缩阈值、封顶 12k 或任何暗缩） */
export function sessionContextBudget(settings: { maxContext: number; compressThreshold: number }): number {
  return Math.max(4096, Math.min(1_000_000, Number(settings.maxContext) || 262144));
}

/** 自动压缩触发线：完整上下文窗口 × 压缩阈值（默认 80%） */
export function sessionCompressTrigger(settings: { maxContext: number; compressThreshold: number }): number {
  const ratio = Math.min(0.95, Math.max(0.3, Number(settings.compressThreshold) || 0.8));
  return Math.max(2500, Math.floor(sessionContextBudget(settings) * ratio));
}

const SUMMARY_MAX_CHARS = 3600;

/** 压缩后的摘要上限：窗口约 0.4%（一句话超紧凑摘要），最大 4000 字 */
function summaryLimitChars(settings: { maxContext: number }): number {
  const win = Math.max(4096, Math.min(1_000_000, Number(settings.maxContext) || 262144));
  return Math.min(4000, Math.max(600, Math.round(win * 0.004 * 1.6)));
}

export interface ContextMeta {
  summary: string;
  compactedCount: number;
  compactedAt?: number;
  compactedTokens?: number;
}

export function estimateTokensFromChars(chars: number): number {
  return Math.ceil(Math.max(0, chars) / 1.6);
}

function messageChars(m: Message): number {
  const tools = (m.toolCalls ?? []).reduce((n, c) => n + c.name.length + c.args.length + (c.result?.length ?? 0) + 20, 0);
  return m.content.length + tools;
}

/** 当前实际送进模型的消息估算：已压缩部分算摘要，之后算原文 */
export function effectiveContextChars(session: Session): number {
  const covered = Math.min(session.messages.length, Math.max(0, session.contextCompactedCount ?? 0));
  const rest = session.messages.slice(covered).reduce((n, m) => n + messageChars(m), 0);
  return (session.contextSummary?.length ?? 0) + rest;
}

export function effectiveContextTokens(session: Session): number {
  return Math.max(estimateTokensFromChars(effectiveContextChars(session)), Math.ceil((session.contextSummary?.length ?? 0) / 1.6));
}

function cleanText(s: string, max: number): string {
  let t = String(s || '')
    .replace(/```[\s\S]*?```/g, ' [代码段] ')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!t) return '';
  const lines = t.split('\n').map((x) => x.trim()).filter(Boolean);
  // 合并成一句/一段，避免摘要本身膨胀
  t = lines.join('；');
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

export interface SummarySource { role: string; content: string; error?: string; toolCalls?: { name: string; args: string; status?: string; result?: string }[]; }

/** 本地规则摘要：零 API 调用，作为 AI 摘要失败/无密钥时的回退 */
export function summarizeOlder(messages: SummarySource[], previous?: string, limitChars = SUMMARY_MAX_CHARS): string {
  const goals: string[] = [];
  const conclusions: string[] = [];
  const actions: string[] = [];
  const issues: string[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      const c = cleanText(m.content, 110);
      if (c && !goals.includes(c)) goals.push(c);
    } else if (m.role === 'assistant') {
      if (m.error) { const e = cleanText(m.error, 90); if (e) issues.push(`报错：${e}`); }
      const c = cleanText(m.content, 150);
      if (c) conclusions.push(c);
    }
    for (const c of m.toolCalls ?? []) {
      let detail = '';
      try { const a = JSON.parse(c.args || '{}'); detail = a.path ?? a.file ?? a.command ?? a.query ?? a.name ?? ''; } catch { /* ignore */ }
      const d = String(detail).replace(/\s+/g, ' ').slice(0, 46);
      actions.push(d ? `${c.name}(${d})` : c.name);
      if (c.status === 'error' || c.status === 'blocked') issues.push(`工具 ${c.name}：${c.status}`);
    }
    if (m.role === 'user' && /待办|下一步|TODO|不要|必须|记住|保留|验收|不能/.test(m.content)) {
      const line = cleanText(m.content, 100);
      if (line) issues.push(line);
    }
  }
  const uniqTail = <T,>(arr: T[], n: number) => Array.from(new Set(arr)).slice(-n);
  const parts: string[] = [];
  const g = uniqTail(goals, 5);
  if (g.length) parts.push(`用户目标与要求：\n${g.map((x) => `- ${x}`).join('\n')}`);
  const c = uniqTail(conclusions, 6);
  if (c.length) parts.push(`已完成与关键结论：\n${c.map((x) => `- ${x}`).join('\n')}`);
  const a = uniqTail(actions, 12);
  if (a.length) parts.push(`文件与工具操作：\n${a.map((x) => `- ${x}`).join('\n')}`);
  const i = uniqTail(issues, 4);
  if (i.length) parts.push(`未决与注意事项：\n${i.map((x) => `- ${x}`).join('\n')}`);
  const delta = parts.join('\n');
  if (!previous?.trim()) return capSummary(delta, limitChars);
  const prev = previous.trim();
  const prevKept = prev.length > Math.floor(limitChars * 0.35) ? prev.slice(prev.length - Math.floor(limitChars * 0.35)) : prev;
  return capSummary(`${prevKept}\n${delta}`, limitChars);
}

function capSummary(s: string, limitChars = SUMMARY_MAX_CHARS): string {
  if (s.length <= limitChars) return s;
  const lines = s.split('\n');
  const kept: string[] = [];
  let used = 26;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (used + lines[i].length + 1 > limitChars) break;
    kept.unshift(lines[i]);
    used += lines[i].length + 1;
  }
  return `…（更早摘要已折叠）\n${kept.join('\n')}`;
}

function estimateUnitTokens(msgs: Message[]): number {
  return msgs.reduce((n, m) => n + estimateTokensFromChars(messageChars(m)) + 4, 0);
}

export interface CompactResult {
  changed: boolean;
  summary: string;
  compactedCount: number;
  count: number;
  savedChars: number;
  beforeTokens: number;
  afterTokens: number;
  /** 本次摘要是否由模型生成（false = 本地规则回退） */
  usedAI?: boolean;
}

interface CompactPlan {
  covered: number;
  beforeTokens: number;
  older: Message[];
  kept: Message[];
  keepFrom: number;
  candidates: Message[];
  limitChars: number;
}

function planCompaction(session: Session, settings: { maxContext: number; compressThreshold: number }, force?: boolean): CompactPlan | null {
  const covered = Math.min(session.messages.length, Math.max(0, session.contextCompactedCount ?? 0));
  const beforeTokens = effectiveContextTokens(session);
  const budget = sessionContextBudget(settings);
  const trigger = sessionCompressTrigger(settings);
  const candidates = session.messages.slice(covered);
  if (candidates.length <= 3) return null;
  if (!force && beforeTokens < trigger) return null;
  // 压缩后只保留最近一小段原文（约预算的 3%，至少最后 2 条），其余全部进摘要；目标从 98% 压到很低
  const keepTokens = Math.max(600, Math.floor(budget * 0.03));
  let keepFrom = candidates.length;
  let keptTok = 0;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const t = estimateUnitTokens([candidates[i]]);
    if (candidates.length - i > 2 && keptTok + t > keepTokens) break;
    keptTok += t;
    keepFrom = i;
  }
  // 保留段从 user 消息开始，避免切出孤立的 assistant/tool 续段；若一路退到开头则改为保留最后一条用户消息
  while (keepFrom > 0 && candidates[keepFrom] && candidates[keepFrom].role !== 'user') keepFrom--;
  if (keepFrom <= 0) {
    const lastUser = candidates.map((m) => m.role).lastIndexOf('user');
    if (lastUser > 0) keepFrom = lastUser;
    else return null;
  }
  const older = candidates.slice(0, keepFrom);
  if (!older.length) return null;
  return { covered, beforeTokens, older, kept: candidates.slice(keepFrom), keepFrom, candidates, limitChars: summaryLimitChars(settings) };
}

function resultFromPlan(plan: CompactPlan, summary: string, usedAI: boolean): CompactResult {
  const finalSummary = capSummary(summary.trim(), plan.limitChars);
  const afterChars = finalSummary.length + plan.kept.reduce((n, m) => n + messageChars(m), 0);
  const afterTokens = estimateTokensFromChars(afterChars);
  return {
    changed: true,
    summary: finalSummary,
    compactedCount: plan.covered + plan.older.length,
    count: plan.older.length,
    savedChars: Math.max(0, (plan.beforeTokens - afterTokens) * 1.6),
    beforeTokens: plan.beforeTokens,
    afterTokens,
    usedAI,
  };
}

/** 同步本地压缩（不调用模型；保留给离线/无密钥/回退场景） */
export function compactSessionMessages(session: Session, settings: { maxContext: number; compressThreshold: number }, opts?: { force?: boolean }): CompactResult {
  const covered = Math.min(session.messages.length, Math.max(0, session.contextCompactedCount ?? 0));
  const beforeTokens = effectiveContextTokens(session);
  const unchanged: CompactResult = { changed: false, summary: session.contextSummary ?? '', compactedCount: covered, count: 0, savedChars: 0, beforeTokens, afterTokens: beforeTokens };
  const plan = planCompaction(session, settings, opts?.force);
  if (!plan) return unchanged;
  const summary = summarizeOlder(plan.older, session.contextSummary, plan.limitChars);
  return resultFromPlan(plan, summary, false);
}

function clipMid(s: string, max: number): string {
  const t = String(s ?? '');
  if (t.length <= max) return t;
  const head = Math.floor(max * 0.62);
  const tail = Math.max(0, max - head - 24);
  return `${t.slice(0, head)}\n…[中略 ${t.length - head - tail} 字]…\n${t.slice(t.length - tail)}`;
}

function buildTranscript(messages: Message[], previous?: string, perMsg = 7000): string {
  const parts: string[] = [];
  if (previous?.trim()) parts.push(`【已有摘要（需要合并更新）】\n${previous.trim()}`);
  for (const m of messages) {
    if (m.role === 'user') {
      parts.push(`【用户】${clipMid(m.content, perMsg)}`);
    } else if (m.role === 'assistant') {
      if (m.content?.trim()) parts.push(`【助手】${clipMid(m.content, perMsg)}`);
      for (const c of m.toolCalls ?? []) {
        parts.push(`【工具 ${c.name} · ${c.status ?? ''}】\n参数：${clipMid(c.args, 2400)}\n结果：${clipMid(c.result ?? '', 5000)}`);
      }
    }
  }
  return parts.join('\n\n');
}

function splitChunks(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf('\n\n', maxChars);
    if (cut < Math.floor(maxChars * 0.55)) cut = rest.lastIndexOf('\n', maxChars);
    if (cut < Math.floor(maxChars * 0.55)) cut = maxChars;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) chunks.push(rest);
  return chunks;
}

const COMPRESS_COMMAND = '/compress';

const COMPRESS_SYSTEM = (limitChars: number) => `你是 FangCode 的上下文压缩 Skill，对应斜杠命令 ${COMPRESS_COMMAND}。
任务：通读用户给出的全部过往对话，自动总结成【一句话】超紧凑摘要；只输出这一句话，不寒暄、不解释、不列清单、不换行。
用一句中文长句（可用分号串联多个要点）保留：用户目标与明确要求/禁止项；已确认的决定与结论；修改或生成的文件路径与关键符号名；工具关键结果与报错；未决问题与下一步。
删除寒暄、重复表述、失败试探和冗长日志。严格不超过 ${limitChars} 字。`;

async function aiSummarizeOnce(provider: ProviderConfig, model: string, runningSummary: string, chunk: string, limitChars: number, signal: AbortSignal, timeoutMs = 40000): Promise<string> {
  const input = `${runningSummary.trim() ? `【已有的一句话摘要（合并更新）】\n${clipMid(runningSummary.trim(), Math.min(8000, Math.max(limitChars * 2, limitChars)))}\n\n` : ''}【过往全部对话】\n${chunk}\n\n${COMPRESS_COMMAND} 请自动总结以上所有对话，压缩成一句话。`;
  const msgs: ChatMsg[] = [
    { role: 'system', content: COMPRESS_SYSTEM(limitChars) },
    { role: 'user', content: input },
  ];
  // 压缩是辅助流程，不能把主任务无限挂住：单次超时/外部中止都立即退出并回退本地摘要
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  if (signal.aborted) ctl.abort(); else signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ctl.abort(), Math.max(1500, timeoutMs));
  let out = '';
  try {
    const stream = chatStream({ provider, model, messages: msgs, tools: [], temperature: 0.2, topP: 0.9, signal: ctl.signal, fast: false, thinkingTier: 'minimal' });
    for await (const ev of stream) {
      if (ctl.signal.aborted) break;
      if (ev.type === 'text') out += ev.delta;
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
  if (signal.aborted) throw new Error('aborted');
  if (ctl.signal.aborted) throw new Error('compress timeout');
  return out.trim();
}

/** AI 压缩：调用当前模型生成紧凑摘要（必要时分段续压），失败回退本地摘要；98% 占用可压到个位数 */
export async function compactSessionMessagesAI(
  session: Session,
  settings: { maxContext: number; compressThreshold: number },
  opts?: { force?: boolean; signal?: AbortSignal; quiet?: boolean },
): Promise<CompactResult> {
  const covered = Math.min(session.messages.length, Math.max(0, session.contextCompactedCount ?? 0));
  const beforeTokens = effectiveContextTokens(session);
  const unchanged: CompactResult = { changed: false, summary: session.contextSummary ?? '', compactedCount: covered, count: 0, savedChars: 0, beforeTokens, afterTokens: beforeTokens };
  const plan = planCompaction(session, settings, opts?.force);
  if (!plan) return unchanged;

  const st = useApp.getState();
  const provider = st.providers.find((p) => p.id === st.activeProviderId) ?? st.providers[0];
  const model = st.activeModel;
  const isLocalEndpoint = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i.test(String(provider?.baseUrl || ''));
  const canUseAI = !!provider && provider.kind !== 'mock' && (provider.kind === 'ollama' || !!String(provider.apiKey || '').trim() || isLocalEndpoint);

  if (!canUseAI) {
    const summary = summarizeOlder(plan.older, session.contextSummary, plan.limitChars);
    return resultFromPlan(plan, summary, false);
  }

  if (!opts?.quiet) useApp.getState().toast(`上下文占用较高，自动执行 ${COMPRESS_COMMAND}：AI 正在把 ${plan.older.length} 条旧消息总结为一句话…`, 'info');
  const signal = opts?.signal ?? new AbortController().signal;
  const transcript = buildTranscript(plan.older, session.contextSummary);
  // 按模型窗口切块；单次摘要输入不超过窗口约 35%，避免压缩请求本身超限
  const win = Math.max(4096, Math.min(1_000_000, Number(settings.maxContext) || 262144));
  // 尽量一次请求搞定整段过往对话（约窗口 84% 输入），实在过长才分段续压
  const chunkChars = Math.min(520000, Math.max(48000, Math.round(win * 1.35)));
  const chunks = splitChunks(transcript, chunkChars);
  let summary = '';
  let usedAI = false;
  const startedAt = Date.now();
  const totalBudgetMs = 60000;
  try {
    let running = session.contextSummary ?? '';
    for (let ci = 0; ci < chunks.length; ci++) {
      if (signal.aborted) throw new Error('aborted');
      const left = totalBudgetMs - (Date.now() - startedAt);
      if (left <= 2000) throw new Error('compress budget exceeded');
      const part = await aiSummarizeOnce(provider, model, running, chunks[ci], plan.limitChars, signal, Math.min(40000, left));
      if (!part) throw new Error('empty summary');
      running = part;
      summary = part;
      usedAI = true;
    }
    if (!summary.trim()) throw new Error('empty summary');
    // 斜杠压缩要求一句话：AI 若仍换行，用分号合并成单句
    summary = summary.replace(/\s*\n+\s*/g, '；').replace(/；{2,}/g, '；').trim();
  } catch {
    // 模型调用失败/被叫停：用本地规则摘要兜底，保证不卡死也不丢压缩
    summary = summarizeOlder(plan.older, session.contextSummary, plan.limitChars);
    usedAI = false;
  }
  return resultFromPlan(plan, summary, usedAI);
}

/** 从存储读/写压缩元信息（用于小方独立聊天记录） */
export interface LiteCompact { summary: string; compacted: number; }
export function compactLiteHistory<T extends { role: string; content: string }>(list: T[], meta: LiteCompact, tokenBudget = 3200): { meta: LiteCompact; history: T[] } {
  const before = meta.summary.length + list.slice(meta.compacted).reduce((n, m) => n + m.content.length, 0);
  if (estimateTokensFromChars(before) < Math.floor(tokenBudget * 0.8) || list.length - meta.compacted <= 4) {
    return { meta, history: list.slice(meta.compacted) };
  }
  const keep = 4;
  const cutoff = Math.max(meta.compacted, list.length - keep);
  const older = list.slice(meta.compacted, cutoff);
  if (!older.length) return { meta, history: list.slice(meta.compacted) };
  const summary = summarizeOlder(older, meta.summary);
  const next = { summary, compacted: cutoff };
  return { meta: next, history: list.slice(cutoff) };
}