// FangCode · Agent 运行态：把电脑端当前阶段、输出速度与代码改动同步给状态栏 / 手机端
import { create } from 'zustand';
import type { Message } from './types';

export type RunStage = 'idle' | 'preparing' | 'thinking' | 'tool' | 'replying' | 'waiting' | 'done';

export interface CodeStats { files: number; added: number; removed: number }
export interface FileChange { path: string; added: number; removed: number }
export interface CodeReport extends CodeStats { changes: FileChange[] }

export interface RuntimeState {
  active: boolean;
  kind: 'chat' | 'xiaofang' | '';
  sessionId: string | null;
  stage: RunStage;
  label: string;
  detail: string;
  model: string;
  startedAt: number;
  stageStartedAt: number;
  updatedAt: number;
  tokensOut: number;
  tokensPerSec: number;
  toolCount: number;
  files: number;
  added: number;
  removed: number;
  paths: string[];
  fileStats: Record<string, { added: number; removed: number }>;
  lastTokenAt: number;
  sampleTokens: number;
  sampleAt: number;
}

export interface RuntimeSnapshot {
  active: boolean;
  stage: RunStage;
  label: string;
  detail: string;
  model: string;
  startedAt: number;
  updatedAt: number;
  elapsedMs: number;
  tokensOut: number;
  tokensPerSec: number;
  toolCount: number;
  code: CodeReport;
  kind: 'chat' | 'xiaofang' | '';
}

const IDLE: RuntimeState = {
  active: false, kind: '', sessionId: null, stage: 'idle', label: '待命中', detail: '', model: '',
  startedAt: 0, stageStartedAt: 0, updatedAt: 0, tokensOut: 0, tokensPerSec: 0, toolCount: 0,
  files: 0, added: 0, removed: 0, paths: [], fileStats: {}, lastTokenAt: 0, sampleTokens: 0, sampleAt: 0,
};

export const useRuntime = create<RuntimeState>(() => ({ ...IDLE }));

let pendingTokens = 0;
let tokenTimer: ReturnType<typeof setTimeout> | null = null;

function flushTokens(): void {
  if (tokenTimer) { clearTimeout(tokenTimer); tokenTimer = null; }
  const add = pendingTokens;
  pendingTokens = 0;
  if (!add) return;
  const now = Date.now();
  useRuntime.setState((st) => {
    if (!st.active) return {};
    const tokensOut = st.tokensOut + add;
    let tokensPerSec = st.tokensPerSec;
    let sampleTokens = st.sampleTokens;
    let sampleAt = st.sampleAt;
    const dt = (now - sampleAt) / 1000;
    if (dt >= 0.45) {
      const inst = Math.max(0, (tokensOut - sampleTokens) / dt);
      tokensPerSec = tokensPerSec > 0 ? tokensPerSec * 0.35 + inst * 0.65 : inst;
      sampleTokens = tokensOut;
      sampleAt = now;
    }
    return { tokensOut, tokensPerSec: +tokensPerSec.toFixed(1), sampleTokens, sampleAt, lastTokenAt: now, updatedAt: now };
  });
}

export function beginRun(sessionId: string, model: string, kind: 'chat' | 'xiaofang'): void {
  if (tokenTimer) { clearTimeout(tokenTimer); tokenTimer = null; }
  pendingTokens = 0;
  const now = Date.now();
  useRuntime.setState({
    ...IDLE, active: true, kind, sessionId, model,
    stage: 'preparing', label: '准备开始', detail: '整理上下文与工具',
    startedAt: now, stageStartedAt: now, updatedAt: now, sampleAt: now,
  });
}

export function setStage(stage: RunStage, label: string, detail = ''): void {
  flushTokens();
  const now = Date.now();
  useRuntime.setState((st) => (st.active
    ? { stage, label, detail, stageStartedAt: now, updatedAt: now }
    : { stage, label, detail, updatedAt: now }));
}

export function addTokens(n: number): void {
  if (!n || n <= 0) return;
  pendingTokens += n;
  if (!tokenTimer) tokenTimer = setTimeout(flushTokens, 100);
}

export function endRun(): void {
  flushTokens();
  const now = Date.now();
  useRuntime.setState({ active: false, stage: 'idle', label: '待命中', detail: '', tokensPerSec: 0, updatedAt: now });
}

/** 从工具参数估算代码改动：apply_diff 按 +/- 行，fs_write 按写入行数与覆盖前行数 */
export function countEdit(name: string, args: any, prevText?: string): { path: string; added: number; removed: number } | null {
  const path = typeof args?.path === 'string' ? args.path : '';
  if (!path) return null;
  if (name === 'apply_diff') {
    let added = 0;
    let removed = 0;
    const hunks = Array.isArray(args?.hunks) ? args.hunks : [];
    for (const h of hunks) {
      const lines = Array.isArray(h?.lines) ? h.lines : [];
      for (const raw of lines) {
        const line = String(raw ?? '');
        if (/^\+\+\+|^---/.test(line)) continue;
        if (line.startsWith('+')) added++;
        else if (line.startsWith('-')) removed++;
      }
    }
    return { path, added, removed };
  }
  if (name === 'fs_write' || name === 'fs_edit') {
    const content = typeof args?.content === 'string' ? args.content : '';
    const newLines = content ? content.split('\n').length : 0;
    const oldLines = prevText ? prevText.split('\n').length : 0;
    return { path, added: newLines, removed: oldLines };
  }
  return null;
}

export function recordToolDone(name: string, args: any, status: string, prevText?: string): void {
  const edit = status === 'ok' ? countEdit(name, args, prevText) : null;
  const now = Date.now();
  useRuntime.setState((st) => {
    if (!st.active) return {};
    const next: Partial<RuntimeState> = { toolCount: st.toolCount + 1, updatedAt: now };
    if (edit && (edit.added || edit.removed)) {
      const paths = st.paths.includes(edit.path) ? st.paths : [...st.paths, edit.path];
      const prev = st.fileStats[edit.path] || { added: 0, removed: 0 };
      next.paths = paths;
      next.files = paths.length;
      next.added = st.added + edit.added;
      next.removed = st.removed + edit.removed;
      next.fileStats = { ...st.fileStats, [edit.path]: { added: prev.added + edit.added, removed: prev.removed + edit.removed } };
    }
    return next;
  });
}

/** 会话历史统计（按文件汇总，空闲时展示当前会话累计改动） */
export function computeCodeStats(messages: Message[] | { role: string; toolCalls?: { name: string; args: string; status: string; startedAt?: number; endedAt?: number }[] }[], sinceTs?: number): CodeReport {
  const map = new Map<string, { added: number; removed: number }>();
  for (const m of messages || []) {
    for (const tc of m?.toolCalls || []) {
      if (tc.status !== 'ok') continue;
      if (sinceTs && (tc.endedAt ?? tc.startedAt ?? 0) < sinceTs) continue;
      let args: any = {};
      try { args = tc.args ? JSON.parse(tc.args) : {}; } catch { args = {}; }
      const edit = countEdit(tc.name, args);
      if (!edit || (!edit.added && !edit.removed)) continue;
      const prev = map.get(edit.path) || { added: 0, removed: 0 };
      map.set(edit.path, { added: prev.added + edit.added, removed: prev.removed + edit.removed });
    }
  }
  const changes: FileChange[] = [...map.entries()].map(([path, v]) => ({ path, ...v }));
  const added = changes.reduce((a, c) => a + c.added, 0);
  const removed = changes.reduce((a, c) => a + c.removed, 0);
  return { files: changes.length, added, removed, changes };
}

/** 生成发给手机端的运行态快照：运行中优先使用实时指标，空闲时回退到当前会话代码统计 */
export function getRuntimeSnapshot(st: {
  runningSessionId: string | null;
  asks?: { status: string }[];
  confirmDialog?: unknown;
  activeSessionId: string | null;
  sessions?: { id: string; messages: Message[] }[];
}): RuntimeSnapshot {
  const rt = useRuntime.getState();
  const now = Date.now();
  const activeSession = st.sessions?.find((s) => s.id === st.activeSessionId) ?? null;
  const running = !!st.runningSessionId;
  const hasAsk = !!st.asks?.some((a) => a.status === 'pending');
  const hasConfirm = !!st.confirmDialog;
  const active = rt.active || running || hasAsk || hasConfirm;
  let stage = rt.stage;
  let label = rt.label;
  let detail = rt.detail;
  if (hasConfirm) { stage = 'waiting'; label = '等待你的审批'; detail = '有操作需要你在手机上确认'; }
  else if (hasAsk) { stage = 'waiting'; label = '等待你回答问题'; detail = '小方需要补充信息才能继续'; }
  else if (!rt.active && running) { stage = 'thinking'; label = '电脑端运行中'; detail = '正在执行任务'; }
  else if (!active) { stage = 'idle'; label = '待命中'; detail = ''; }
  const runningFresh = rt.active && now - rt.lastTokenAt < 1600;
  const tps = runningFresh ? rt.tokensPerSec : 0;
  const code: CodeReport = rt.active && (rt.files > 0 || rt.added > 0 || rt.removed > 0)
    ? {
      files: rt.files, added: rt.added, removed: rt.removed,
      changes: Object.entries(rt.fileStats).map(([path, v]) => ({ path, added: v.added, removed: v.removed })).sort((a, b) => (b.added + b.removed) - (a.added + a.removed)),
    }
    : computeCodeStats(activeSession?.messages ?? []);
  return {
    active,
    stage,
    label,
    detail,
    model: rt.model || '',
    startedAt: rt.active ? rt.startedAt : 0,
    updatedAt: rt.updatedAt,
    elapsedMs: rt.active && rt.startedAt ? Math.max(0, now - rt.startedAt) : 0,
    tokensOut: rt.active ? rt.tokensOut : 0,
    tokensPerSec: tps,
    toolCount: rt.active ? rt.toolCount : 0,
    code,
    kind: rt.active ? rt.kind : '',
  };
}