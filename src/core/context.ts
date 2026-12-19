// FangCode · 上下文压缩：把较早的消息归并成结构化摘要，保留近期原文；省 token 但不丢目标、结论与文件线索
import type { Message, Session } from './types';

export const MAX_SEND_CONTEXT_TOKENS = 12000;
const SUMMARY_MAX_CHARS = 3600;

export interface ContextMeta {
  summary: string;
  compactedCount: number;
  compactedAt?: number;
  compactedTokens?: number;
}

/** 单次请求实际携带的会话上下文预算：跟随模型窗口与压缩阈值，但封顶 12k token 以控制成本 */
export function sessionContextBudget(settings: { maxContext: number; compressThreshold: number }): number {
  const fromWindow = Math.floor(Math.max(1, settings.maxContext) * Math.min(1, Math.max(0.1, settings.compressThreshold)));
  return Math.max(2500, Math.min(MAX_SEND_CONTEXT_TOKENS, fromWindow));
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

export interface SummarySource { role: string; content: string; error?: string; toolCalls?: { name: string; args: string; status?: string }[]; }

/** 把一批旧消息压成结构化摘要；不调用模型，零额外 API 成本 */
export function summarizeOlder(messages: SummarySource[], previous?: string): string {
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
  if (!previous?.trim()) return capSummary(delta);
  const prev = previous.trim();
  const prevKept = prev.length > 1000 ? prev.slice(prev.length - 1000) : prev;
  return capSummary(`${prevKept}\n${delta}`);
}

function capSummary(s: string): string {
  if (s.length <= SUMMARY_MAX_CHARS) return s;
  const lines = s.split('\n');
  const kept: string[] = [];
  let used = 26;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (used + lines[i].length + 1 > SUMMARY_MAX_CHARS) break;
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
}

/** 压缩会话旧消息：保留最近原文（约预算 38%），其余归并进摘要；自动与手动共用 */
export function compactSessionMessages(session: Session, settings: { maxContext: number; compressThreshold: number }, opts?: { force?: boolean }): CompactResult {
  const covered = Math.min(session.messages.length, Math.max(0, session.contextCompactedCount ?? 0));
  const beforeTokens = effectiveContextTokens(session);
  const budget = sessionContextBudget(settings);
  const trigger = Math.floor(budget * 0.8);
  const keepTokens = Math.max(1100, Math.floor(budget * 0.36));
  const candidates = session.messages.slice(covered);
  const unchanged: CompactResult = { changed: false, summary: session.contextSummary ?? '', compactedCount: covered, count: 0, savedChars: 0, beforeTokens, afterTokens: beforeTokens };
  if (candidates.length <= 3) return unchanged;
  if (!opts?.force && beforeTokens < trigger) return unchanged;

  // 从末尾向前保留近期消息；至少保留最后 2 条，避免把当前问题压没
  let keepFrom = candidates.length;
  let keptTok = 0;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const t = estimateUnitTokens([candidates[i]]);
    if (candidates.length - i > 2 && keptTok + t > keepTokens) break;
    keptTok += t;
    keepFrom = i;
  }
  if (keepFrom <= 0) return unchanged;
  const older = candidates.slice(0, keepFrom);
  const summary = summarizeOlder(older, session.contextSummary);
  const afterChars = summary.length + candidates.slice(keepFrom).reduce((n, m) => n + messageChars(m), 0);
  const afterTokens = estimateTokensFromChars(afterChars);
  return {
    changed: true,
    summary,
    compactedCount: covered + older.length,
    count: older.length,
    savedChars: Math.max(0, (beforeTokens - afterTokens) * 1.6),
    beforeTokens,
    afterTokens,
  };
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