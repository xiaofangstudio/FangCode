// FangCode · 本地终端状态核心：多标签 / 跨面板不中断 / 历史持久化 / 执行耗时
import { create } from 'zustand';
import { nativeTerminalCd, nativeTerminalExec } from './native';

export interface TermEntry {
  id: string;
  kind: 'cmd' | 'out' | 'err' | 'sys';
  text: string;
  code?: number;
  cwd?: string;
  durMs?: number;
}

export interface TermTab {
  id: string;
  title: string;
  entries: TermEntry[];
  cwd: string;
  history: string[];
  busy: boolean;
  startedAt?: number;
}

const KEY = 'fangcode:terminal:v2';
const OLD_KEY = 'fangcode:terminal:v1';
const MAX_TABS = 6;
const MAX_ENTRIES = 240;
const uid = (p = 't') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const clip = (s: string, max = 60000) => s.length <= max ? s : s.slice(0, max) + `\n…（已截断 ${s.length - max} 字）`;

function freshTab(n: number, cwd = ''): TermTab {
  return { id: uid('tab'), title: `终端 ${n}`, entries: [], cwd, history: [], busy: false };
}

function sanitizeTab(t: any, idx: number): TermTab | null {
  if (!t || typeof t !== 'object' || typeof t.id !== 'string') return null;
  const entries: TermEntry[] = Array.isArray(t.entries) ? t.entries.filter((e: any) => e && typeof e.text === 'string').slice(-120).map((e: any) => ({
    id: String(e.id || uid('e')), kind: ['cmd', 'out', 'err', 'sys'].includes(e.kind) ? e.kind : 'out',
    text: String(e.text).slice(0, 20000), code: typeof e.code === 'number' ? e.code : undefined,
    cwd: e.cwd ? String(e.cwd) : undefined, durMs: typeof e.durMs === 'number' ? e.durMs : undefined,
  })) : [];
  const history = Array.isArray(t.history) ? t.history.map((x: any) => String(x)).filter(Boolean).slice(-120) : [];
  return {
    id: t.id, title: String(t.title || `终端 ${idx + 1}`), entries, cwd: String(t.cwd || ''), history, busy: false,
  };
}

function loadState(): { tabs: TermTab[]; activeId: string } {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const j = JSON.parse(raw);
      const tabs = Array.isArray(j?.tabs) ? j.tabs.map(sanitizeTab).filter(Boolean) as TermTab[] : [];
      if (tabs.length) {
        const activeId = tabs.some((t) => t.id === j.activeId) ? String(j.activeId) : tabs[0].id;
        return { tabs, activeId };
      }
    }
    // 迁移旧版 sessionStorage 单标签记录
    const old = sessionStorage.getItem(OLD_KEY);
    if (old) {
      const j = JSON.parse(old);
      const t = sanitizeTab({ id: uid('tab'), title: '终端 1', entries: j?.entries || [], cwd: j?.cwd || '', history: j?.history || [] }, 0);
      if (t) return { tabs: [{ ...t, title: '终端 1' }], activeId: t.id };
    }
  } catch { /* ignore */ }
  const t = freshTab(1);
  return { tabs: [t], activeId: t.id };
}

const initial = loadState();

function persist(tabs: TermTab[], activeId: string) {
  try {
    const slim = tabs.map((t) => ({
      ...t, busy: false,
      entries: t.entries.slice(-120).map((e) => ({ ...e, text: e.text.length > 20000 ? e.text.slice(0, 20000) : e.text })),
    }));
    localStorage.setItem(KEY, JSON.stringify({ tabs: slim, activeId }));
  } catch { /* ignore */ }
}

interface TerminalState {
  tabs: TermTab[];
  activeId: string;
  setActive: (id: string) => void;
  newTab: (cwd?: string) => string;
  closeTab: (id: string) => void;
  clear: (id: string) => void;
  syncWorkspace: (ws: string) => void;
  resetCwd: (id: string, ws: string) => void;
  run: (id: string, raw: string, fallbackCwd?: string) => Promise<void>;
}

export const useTerminal = create<TerminalState>((set, get) => ({
  tabs: initial.tabs,
  activeId: initial.activeId,

  setActive: (id) => {
    if (!get().tabs.some((t) => t.id === id)) return;
    set({ activeId: id });
    persist(get().tabs, id);
  },

  newTab: (cwd) => {
    const cur = get().tabs;
    if (cur.length >= MAX_TABS) {
      const last = cur[cur.length - 1].id;
      get().setActive(last);
      return last;
    }
    const usedTitles = new Set(cur.map((t) => t.title));
    let n = cur.length + 1;
    while (usedTitles.has(`终端 ${n}`)) n++;
    const t = freshTab(n, cwd ?? (cur.find((x) => x.id === get().activeId)?.cwd || ''));
    const tabs = [...cur, t];
    set({ tabs, activeId: t.id });
    persist(tabs, t.id);
    return t.id;
  },

  closeTab: (id) => {
    let tabs = get().tabs.filter((t) => t.id !== id);
    if (!tabs.length) tabs = [freshTab(1)];
    const activeId = get().activeId === id ? (tabs[Math.min(get().tabs.findIndex((t) => t.id === id), tabs.length - 1)]?.id || tabs[0].id) : get().activeId;
    set({ tabs, activeId });
    persist(tabs, activeId);
  },

  clear: (id) => {
    const tabs = get().tabs.map((t) => t.id === id ? { ...t, entries: [] } : t);
    set({ tabs });
    persist(tabs, get().activeId);
  },

  syncWorkspace: (ws) => {
    if (!ws) return;
    const cur = get().tabs.find((t) => t.id === get().activeId);
    if (cur && !cur.cwd) {
      const tabs = get().tabs.map((t) => t.id === cur.id ? { ...t, cwd: ws } : t);
      set({ tabs });
      persist(tabs, get().activeId);
    }
  },

  resetCwd: (id, ws) => {
    if (!ws) return;
    const tabs = get().tabs.map((t) => t.id === id ? { ...t, cwd: ws } : t);
    set({ tabs });
    persist(tabs, get().activeId);
  },

  run: async (id, raw, fallbackCwd) => {
    const cmd = raw.trim();
    if (!cmd) return;
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab || tab.busy) return;
    const mk = (kind: TermEntry['kind'], text: string, extra: Partial<TermEntry> = {}): TermEntry => ({ id: uid('e'), kind, text, ...extra });
    const push = (items: TermEntry[], patch: Partial<TermTab> = {}) => set((st) => {
      const tabs = st.tabs.map((t) => t.id === id ? { ...t, ...patch, entries: [...t.entries, ...items].slice(-MAX_ENTRIES) } : t);
      persist(tabs, st.activeId);
      return { tabs };
    });
    const patchBase: Partial<TermTab> = {
      history: [...tab.history.filter((x) => x !== cmd), cmd].slice(-120),
      title: /^终端\s*\d+$/.test(tab.title) ? (cmd.length > 18 ? cmd.slice(0, 18) + '…' : cmd) : tab.title,
    };
    const cmdCwd = tab.cwd || fallbackCwd || '';
    push([mk('cmd', cmd, { cwd: cmdCwd })], patchBase);

    if (/^(clear|cls)$/i.test(cmd)) {
      get().clear(id);
      return;
    }
    const cdMatch = cmd.match(/^cd(?:\s+(.*))?$/i);
    if (cdMatch) {
      const target = (cdMatch[1] ?? '').trim();
      try {
        const next = await nativeTerminalCd(cmdCwd || undefined, target);
        if (!get().tabs.some((t) => t.id === id)) return;
        push([mk('sys', `当前目录：${next}`)], { cwd: next });
      } catch (e: any) {
        push([mk('err', String(e?.message ?? e), { code: 1 })]);
      }
      return;
    }

    const startedAt = Date.now();
    set((st) => ({ tabs: st.tabs.map((t) => t.id === id ? { ...t, busy: true, startedAt } : t) }));
    try {
      const r = await nativeTerminalExec(cmd, cmdCwd || undefined);
      if (!get().tabs.some((t) => t.id === id)) return;
      const durMs = Date.now() - startedAt;
      const out = clip((r.stdout ?? '').replace(/\r\n/g, '\n'));
      const err = clip((r.stderr ?? '').replace(/\r\n/g, '\n'));
      const items: TermEntry[] = [];
      if (out.trim()) items.push(mk('out', out, { durMs }));
      if (err.trim()) items.push(mk('err', err, { code: r.code, durMs }));
      if (!out.trim() && !err.trim()) items.push(mk('sys', r.code === 0 ? `完成 · 退出码 0 · ${durMs} ms` : `无输出 · 退出码 ${r.code} · ${durMs} ms`, { code: r.code, durMs }));
      else items.push(mk('sys', r.code === 0 ? `退出码 0 · ${durMs} ms` : `退出码 ${r.code} · ${durMs} ms`, { code: r.code, durMs }));
      push(items, { busy: false });
    } catch (e: any) {
      if (!get().tabs.some((t) => t.id === id)) return;
      push([mk('err', String(e?.message ?? e), { code: 1, durMs: Date.now() - startedAt })], { busy: false });
    }
  },
}));

export function ensureTerminalTab(workspaceRoot: string) {
  const st = useTerminal.getState();
  if (!st.tabs.length) st.newTab(workspaceRoot);
  if (workspaceRoot) st.syncWorkspace(workspaceRoot);
}