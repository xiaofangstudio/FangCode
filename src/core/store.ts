// FangCode · 全局状态与持久化
import { create } from 'zustand';
import type {
  AgentMember, AskRecord, Attachment, AuditEntry, LayoutState, Message, ProviderConfig,
  QueueTask, SelfModSnapshot, Session, Settings, TokenSet, ToolRecord,
} from './types';
import { PROVIDER_PRESETS } from './catalog';
import { nativeMirrorSave } from './native';

export const DEFAULT_TOKENS: TokenSet = {
  g000: '#0e1114', g050: '#1b2026', g100: '#2b333b', g200: '#3f4851', g300: '#5b6670',
  g400: '#7d8892', g500: '#9aa3ae', g600: '#c2c8d0', g700: '#d8dde3', g800: '#e6eaef',
  g850: '#eef1f4', g900: '#f3f5f7', signal: '#4a98f0', warn: '#b8863b', error: '#a94a45',
  radiusScale: 1, density: 1, fontScale: 1, motionMs: 1, glassBlur: 20,
};

export const DEFAULT_LAYOUT: LayoutState = {
  leftVisible: true, rightVisible: false, leftWidth: 240, rightWidth: 280,
  leftOnRight: false, railVisible: true, statusBarVisible: true,
  panelOrder: ['left', 'main', 'right'],
};

export const DEFAULT_SETTINGS: Settings = {
  harnessId: '',
  temperature: 0.7, topP: 0.95, maxContext: 64000, compressThreshold: 0.8,
  toolTimeout: 15000, retryMax: 2, concurrency: 1, streamFps: 60,
  logLevel: 'info', introspectLevel: 'propose', selfModPermission: 'propose',
  thinkingTier: 'standard', thinkingTokenLimit: 2000, thinkingTimeLimitSec: 60, autoTier: true,
  thinkingVariant: 'codex', motionLevel: 'full',
  subAgentMaxAlive: 3, subAgentMaxTotal: 12, subAgentDepth: 1, subAgentBudgetPct: 25,
  multiRunN: 2, clusterMax: 8, clusterActivePerTurn: 3,
  multimodalPolicy: 'auto',
  personaEnabled: false, personaStrength: 'medium', personaVendor: 'custom', personaImport: null,
  cheapMode: false, heatmapGranularity: 'day', voiceLocalOnly: true,
  maxAttachCount: 20, maxAttachGB: 2, textMaxMB: 32, logVerbose: false,
};

export interface ToastItem { id: string; msg: string; type: 'info' | 'ok' | 'warn' | 'error'; out?: boolean }

export interface ArtifactItem { id: string; kind: string; title: string; ts: number; content?: string; pinned?: boolean; sessionId?: string }

export interface FreeState { state: 'idle' | 'loading' | 'ok' | 'error'; message?: string; fetchedAt?: number }

export interface BalanceState { state: 'idle' | 'loading' | 'ok' | 'unreadable' | 'error'; amount?: string; detail?: string }

export interface SubAgentView {
  id: string; name: string; role: string; status: 'running' | 'done' | 'failed'; tokens: number; startedAt: number; result?: string; parentId?: string;
}

export interface AppState {
  booted: boolean;
  splashDone: boolean;
  layout: LayoutState;
  tokens: TokenSet;
  iconOverrides: Record<string, string>;
  promptOverrides: Record<string, string>;
  appearanceName: string;
  settings: Settings;
  providers: ProviderConfig[];
  activeProviderId: string;
  activeModel: string;
  freeModels: { id: string; name: string; context: number; limitNote: string }[];
  freeState: FreeState;
  catalogSnapshotAt: string;
  sessions: Session[];
  activeSessionId: string;
  project: string;
  vaultFiles: Record<string, string>;
  skillGlobal: Record<string, 'on' | 'off'>;
  skillProject: Record<string, Record<string, 'on' | 'off'>>;
  skillSession: Record<string, Record<string, 'on' | 'off'>>;
  queue: QueueTask[];
  audit: AuditEntry[];
  snapshots: SelfModSnapshot[];
  toolRecords: ToolRecord[];
  asks: AskRecord[];
  pendingAskId: string | null;
  agents: AgentMember[];
  subAgents: SubAgentView[];
  attachments: Attachment[];
  runningSessionId: string | null;
  activePanel: 'sessions' | 'models' | 'skills' | 'agents' | 'heatmap' | 'settings' | 'glossary' | 'assets';
  rightTab: 'introspect' | 'selfmod' | 'audit' | 'artifacts';
  artifacts: ArtifactItem[];
  toasts: ToastItem[];
  commandOpen: boolean;
  balance: BalanceState;
  selfModPending: SelfModSnapshot | null;
  confirmDialog: { title: string; body: string; onOk: () => void } | null;
  rolePreview: { open: boolean } | null;

  setPanel: (p: AppState['activePanel']) => void;
  setRightTab: (t: AppState['rightTab']) => void;
  setLayout: (p: Partial<LayoutState>) => void;
  setTokens: (p: Partial<TokenSet>) => void;
  setSettings: (p: Partial<Settings>) => void;
  toast: (msg: string, type?: ToastItem['type']) => void;
  removeToast: (id: string) => void;
  pushAudit: (e: Omit<AuditEntry, 'id' | 'ts'> & { ts?: number }) => void;
  newSession: (title?: string) => string;
  selectSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
  deleteSession: (id: string) => void;
  updateSession: (id: string, patch: Partial<Session>) => void;
  updateMessage: (sid: string, mid: string, patch: Partial<Message>) => void;
  pushMessage: (sid: string, msg: Message) => void;
  toggleSkill: (id: string, layer: 'global' | 'project' | 'session', on?: boolean) => void;
  setProvider: (id: string, patch: Partial<ProviderConfig>) => void;
  setActiveModel: (providerId: string, model: string) => void;
  setVaultFile: (path: string, content: string) => void;
  deleteVaultFile: (path: string) => void;
  setBalance: (b: BalanceState) => void;
  setCommandOpen: (o: boolean) => void;
  setConfirm: (d: AppState['confirmDialog']) => void;
  pushSubAgent: (a: SubAgentView) => void;
  updateSubAgent: (id: string, patch: Partial<SubAgentView>) => void;
  clearSubAgents: () => void;
  setAgents: (a: AgentMember[]) => void;
  enqueue: (content: string, model: string) => void;
  updateQueue: (id: string, patch: Partial<QueueTask>) => void;
  patchSelfMod: (s: SelfModSnapshot) => void;
  setState: (p: Partial<AppState>) => void;
}

const STORAGE_KEY = 'fangcode:v2';

const uid = (p = '') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const SEED_VAULT: Record<string, string> = {
  'README.md': `# demo-app\n\n一个小样例工作区，供 FangCode 的文件工具与精准编辑演示使用。\n\n- src/styles/theme.css  主题令牌\n- src/components/AccentButton.tsx 主按钮组件\n- src/utils/format.ts 格式化工具\n- tests/format.test.ts 测试\n`,
  'src/styles/theme.css': `:root {\n  /* 主操作色：浅蓝 */\n  --accent: #4a98f0;\n  --accent-hover: #3b86dd;\n  --surface: #eef1f4;\n  --radius: 10px;\n}\n\n.accent-btn {\n  background: var(--accent);\n  color: #f3f5f7;\n  border-radius: var(--radius);\n  padding: 8px 16px;\n}\n\n.accent-btn:hover {\n  background: var(--accent-hover);\n}\n`,
  'src/components/AccentButton.tsx': `export function AccentButton({ label, onClick }: { label: string; onClick: () => void }) {\n  return (\n    <button className="accent-btn" onClick={onClick}>\n      {label}\n    </button>\n  );\n}\n`,
  'src/utils/format.ts': `export function formatBytes(bytes: number): string {\n  if (bytes < 1024) return bytes + ' B';\n  const kb = bytes / 1024;\n  if (kb < 1024) return kb.toFixed(1) + ' KB';\n  return (kb / 1024).toFixed(2) + ' MB';\n}\n\nexport function formatTokens(n: number): string {\n  return n.toLocaleString('zh-CN');\n}\n`,
  'tests/format.test.ts': `import { formatBytes } from '../src/utils/format';\n\nexport const cases = [\n  { input: 512, expect: '512 B' },\n  { input: 2048, expect: '2.0 KB' },\n  { input: 1048576, expect: '1.00 MB' },\n];\n`,
};

function nowId(): string { return uid('s_'); }

function defaultProviders(): ProviderConfig[] {
  return [
    { id: 'mock', name: '本地模拟', kind: 'mock', baseUrl: '', apiKey: '', enabled: true },
    { id: 'deepseek', name: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com', apiKey: '', enabled: true },
  ];
}

function loadPersisted(): Partial<AppState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch { return {}; }
}

const saved = loadPersisted();
const initialSessionId = saved.activeSessionId && saved.sessions?.some((s: Session) => s.id === saved.activeSessionId)
  ? saved.activeSessionId : (saved.sessions?.[0]?.id ?? nowId());

export const useApp = create<AppState>((set, get) => ({
  booted: false,
  splashDone: false,
  layout: { ...DEFAULT_LAYOUT, ...(saved.layout ?? {}) },
  tokens: { ...DEFAULT_TOKENS, ...(saved.tokens ?? {}) },
  iconOverrides: saved.iconOverrides ?? {},
  promptOverrides: saved.promptOverrides ?? {},
  appearanceName: saved.appearanceName ?? '默认 · 扁平',
  settings: { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) },
  providers: saved.providers?.length ? saved.providers : defaultProviders(),
  activeProviderId: saved.activeProviderId ?? 'mock',
  activeModel: saved.activeModel ?? 'mock-fang',
  freeModels: saved.freeModels ?? [],
  freeState: { state: 'idle' },
  catalogSnapshotAt: saved.catalogSnapshotAt ?? '2026-12-10',
  sessions: saved.sessions?.length ? saved.sessions : [{ id: initialSessionId, title: '新会话', project: '默认项目', createdAt: Date.now(), updatedAt: Date.now(), messages: [] }],
  activeSessionId: initialSessionId,
  project: saved.project ?? '默认项目',
  vaultFiles: saved.vaultFiles ?? SEED_VAULT,
  skillGlobal: saved.skillGlobal ?? {},
  skillProject: saved.skillProject ?? {},
  skillSession: saved.skillSession ?? {},
  queue: saved.queue ?? [],
  audit: saved.audit ?? [],
  snapshots: saved.snapshots ?? [],
  toolRecords: saved.toolRecords ?? [],
  asks: saved.asks ?? [],
  pendingAskId: null,
  agents: saved.agents?.length ? saved.agents : [
    { id: 'a-review', name: '审查员', role: '代码审查与风险检查', prompt: '你是严格的代码审查员。只报有证据的问题，按严重度排序输出。', model: 'mock-fang', tools: ['fs_read', 'fs_list', 'fs_search'], budgetPerTask: 4000, budgetPerDay: 20000, trigger: 'auto', status: 'idle', spentToday: 0 },
    { id: 'a-test', name: '测试员', role: '补测试与复跑验证', prompt: '你是测试工程师。测行为不测实现，覆盖正常路径与至少一个边界。', model: 'mock-fang', tools: ['fs_read', 'fs_write', 'run_tests'], budgetPerTask: 4000, budgetPerDay: 20000, trigger: 'auto', status: 'idle', spentToday: 0 },
    { id: 'a-doc', name: '文档员', role: '把改动写成说明', prompt: '你是文档写手。结论先行，示例必须可运行。', model: 'mock-fang', tools: ['fs_read', 'fs_write'], budgetPerTask: 3000, budgetPerDay: 12000, trigger: 'manual', status: 'idle', spentToday: 0 },
    { id: 'a-data', name: '数据整理员', role: '清洗表格与统计', prompt: '你是数据整理员。输入先校验，幂等可重跑。', model: 'mock-fang', tools: ['fs_read', 'table_convert', 'text_stats'], budgetPerTask: 4000, budgetPerDay: 16000, trigger: 'manual', status: 'idle', spentToday: 0 },
  ],
  subAgents: [],
  attachments: [],
  runningSessionId: null,
  activePanel: 'sessions',
  rightTab: 'introspect',
  artifacts: saved.artifacts ?? [],
  toasts: [],
  commandOpen: false,
  balance: { state: 'idle' },
  selfModPending: null,
  confirmDialog: null,
  rolePreview: null,

  setPanel: (p) => set({ activePanel: p }),
  setRightTab: (t) => set({ rightTab: t }),
  setLayout: (p) => set((s) => ({ layout: { ...s.layout, ...p } })),
  setTokens: (p) => set((s) => ({ tokens: { ...s.tokens, ...p } })),
  setSettings: (p) => set((s) => ({ settings: { ...s.settings, ...p } })),
  toast: (msg, type = 'info') => {
    const id = uid('t_');
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, msg, type }] }));
    setTimeout(() => { set((s) => ({ toasts: s.toasts.map((t) => t.id === id ? { ...t, out: true } : t) })); }, 2600);
    setTimeout(() => { set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })); }, 2950);
  },
  removeToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  pushAudit: (e) => set((s) => ({ audit: [...s.audit.slice(-1999), { id: uid('au_'), ts: e.ts ?? Date.now(), ...e }] })),
  newSession: (title = '新会话') => {
    const id = nowId();
    set((s) => ({
      sessions: [{ id, title, project: s.project, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }, ...s.sessions],
      activeSessionId: id, activePanel: 'sessions',
    }));
    return id;
  },
  selectSession: (id) => set({ activeSessionId: id, activePanel: 'sessions' }),
  renameSession: (id, title) => set((s) => ({ sessions: s.sessions.map((x) => x.id === id ? { ...x, title } : x) })),
  deleteSession: (id) => set((s) => {
    const rest = s.sessions.filter((x) => x.id !== id);
    const sessions = rest.length ? rest : [{ id: nowId(), title: '新会话', project: s.project, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }];
    return { sessions, activeSessionId: s.activeSessionId === id ? sessions[0].id : s.activeSessionId };
  }),
  updateSession: (id, patch) => set((s) => ({ sessions: s.sessions.map((x) => x.id === id ? { ...x, ...patch, updatedAt: Date.now() } : x) })),
  updateMessage: (sid, mid, patch) => set((s) => ({
    sessions: s.sessions.map((x) => x.id === sid ? { ...x, updatedAt: Date.now(), messages: x.messages.map((m) => m.id === mid ? { ...m, ...patch } : m) } : x),
  })),
  pushMessage: (sid, msg) => set((s) => ({
    sessions: s.sessions.map((x) => x.id === sid ? { ...x, updatedAt: Date.now(), messages: [...x.messages, msg] } : x),
  })),
  toggleSkill: (id, layer, on) => set((s) => {
    const current = layer === 'global' ? s.skillGlobal[id] : layer === 'project' ? s.skillProject[s.project]?.[id] : s.skillSession[s.activeSessionId]?.[id];
    const next: 'on' | 'off' = on !== undefined ? (on ? 'on' : 'off') : (current === 'on' ? 'off' : 'on');
    if (layer === 'global') return { skillGlobal: { ...s.skillGlobal, [id]: next } };
    if (layer === 'project') return { skillProject: { ...s.skillProject, [s.project]: { ...(s.skillProject[s.project] ?? {}), [id]: next } } };
    return { skillSession: { ...s.skillSession, [s.activeSessionId]: { ...(s.skillSession[s.activeSessionId] ?? {}), [id]: next } } };
  }),
  setProvider: (id, patch) => set((s) => ({ providers: s.providers.map((p) => p.id === id ? { ...p, ...patch } : p) })),
  setActiveModel: (providerId, model) => set({ activeProviderId: providerId, activeModel: model }),
  setVaultFile: (path, content) => set((s) => ({ vaultFiles: { ...s.vaultFiles, [path]: content } })),
  deleteVaultFile: (path) => set((s) => { const v = { ...s.vaultFiles }; delete v[path]; return { vaultFiles: v }; }),
  setBalance: (b) => set({ balance: b }),
  setCommandOpen: (o) => set({ commandOpen: o }),
  setConfirm: (d) => set({ confirmDialog: d }),
  pushSubAgent: (a) => set((s) => ({ subAgents: [...s.subAgents, a] })),
  updateSubAgent: (id, patch) => set((s) => ({ subAgents: s.subAgents.map((a) => a.id === id ? { ...a, ...patch } : a) })),
  clearSubAgents: () => set({ subAgents: [] }),
  setAgents: (a) => set({ agents: a }),
  enqueue: (content, model) => set((s) => ({ queue: [...s.queue, { id: uid('q_'), content, model, status: 'queued', createdAt: Date.now() }] })),
  updateQueue: (id, patch) => set((s) => ({ queue: s.queue.map((q) => q.id === id ? { ...q, ...patch } : q) })),
  patchSelfMod: (sm) => set((s) => ({ snapshots: s.snapshots.map((x) => x.id === sm.id ? sm : x), selfModPending: s.selfModPending?.id === sm.id ? null : s.selfModPending })),
  setState: (p) => set(p as AppState),
}));

// ---------- 持久化（本地，无遥测） ----------
let saveTimer: number | undefined;
useApp.subscribe((s) => {
  if (!s.booted) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      const data = {
        layout: s.layout, tokens: s.tokens, iconOverrides: s.iconOverrides, promptOverrides: s.promptOverrides, appearanceName: s.appearanceName,
        settings: s.settings, providers: s.providers, activeProviderId: s.activeProviderId, activeModel: s.activeModel,
        freeModels: s.freeModels, catalogSnapshotAt: s.catalogSnapshotAt,
        sessions: s.sessions, activeSessionId: s.activeSessionId, project: s.project, vaultFiles: s.vaultFiles,
        skillGlobal: s.skillGlobal, skillProject: s.skillProject, skillSession: s.skillSession,
        queue: s.queue, audit: s.audit.slice(-800), snapshots: s.snapshots, toolRecords: s.toolRecords.slice(-300),
        asks: s.asks.slice(-100), agents: s.agents, artifacts: s.artifacts,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      nativeMirrorSave(data);
    } catch { /* 配额满时静默跳过持久化，不阻塞交互 */ }
  }, 300);
});

export function activeSession(): Session {
  const s = useApp.getState();
  return s.sessions.find((x) => x.id === s.activeSessionId) ?? s.sessions[0];
}

/** 当前会话生效的技能集合（会话 > 项目 > 全局 > 默认） */
export function effectiveSkills(s: AppState = useApp.getState(), defaults?: Record<string, boolean>): Set<string> {
  const out = new Set<string>();
  const proj = s.skillProject[s.project] ?? {};
  const sess = s.skillSession[s.activeSessionId] ?? {};
  if (defaults) for (const [id, on] of Object.entries(defaults)) if (on) out.add(id);
  for (const [id, v] of Object.entries(s.skillGlobal)) { if (v === 'on') out.add(id); else out.delete(id); }
  for (const [id, v] of Object.entries(proj)) { if (v === 'on') out.add(id); else out.delete(id); }
  for (const [id, v] of Object.entries(sess)) { if (v === 'on') out.add(id); else out.delete(id); }
  return out;
}

export { uid };