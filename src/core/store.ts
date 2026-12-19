// FangCode · 全局状态与持久化
import { create } from 'zustand';
import type {
  AgentMember, AskRecord, Attachment, AuditEntry, ImageModelConfig, LayoutState, Message, ProviderConfig,
  QueueTask, ScheduledTask, SelfModSnapshot, Session, Settings, TokenSet, ToolRecord,
} from './types';
import { PROVIDER_PRESETS, CATALOG_SNAPSHOT_DATE } from './catalog';
import { nativeMirrorSave } from './native';

export const DEFAULT_TOKENS: TokenSet = {
  g000: '#0e1114', g050: '#1b2026', g100: '#2b333b', g200: '#3f4851', g300: '#5b6670',
  g400: '#7d8892', g500: '#9aa3ae', g600: '#c2c8d0', g700: '#d8dde3', g800: '#e6eaef',
  g850: '#eef1f4', g900: '#f3f5f7', signal: '#4a98f0', warn: '#b8863b', error: '#a94a45',
  radiusScale: 1, density: 1, fontScale: 1, motionMs: 1, glassBlur: 20,
};

export const DEFAULT_LAYOUT: LayoutState = {
  leftVisible: true, rightVisible: false, leftWidth: 280, rightWidth: 300,
  leftOnRight: false, railVisible: true, statusBarVisible: true,
  panelOrder: ['left', 'main', 'right'],
};

export const DEFAULT_SETTINGS: Settings = {
  harnessId: '',
  temperature: 0.7, topP: 0.95, maxContext: 64000, compressThreshold: 0.8,
  toolTimeout: 15000, retryMax: 2, concurrency: 1, streamFps: 60,
  logLevel: 'info', introspectLevel: 'propose', selfModPermission: 'propose',
  thinkingTier: 'standard', thinkingTokenLimit: 2000, thinkingTimeLimitSec: 60, autoTier: true,
  thinkingVariant: 'claude', motionLevel: 'full', fullscreenLaunch: false,
  subAgentMaxAlive: 3, subAgentMaxTotal: 12, subAgentDepth: 1, subAgentBudgetPct: 25,
  multiRunN: 2, clusterMax: 500, clusterActivePerTurn: 12, clusterCrossVendor: 'ask',
  engineEnabled: true,
  themeMode: 'light',
  accessPermission: 'ask',
  fastMode: false,
  multimodalPolicy: 'auto',
  personaEnabled: true, personaStrength: 'medium', personaVendor: 'custom', personaImport: null,
  cheapMode: false, heatmapGranularity: 'day', voiceLocalOnly: true,
  maxAttachCount: 20, maxAttachGB: 2, textMaxMB: 32, logVerbose: false,
};

export interface ToastItem { id: string; msg: string; type: 'info' | 'ok' | 'warn' | 'error'; out?: boolean }

export interface ArtifactItem { id: string; kind: string; title: string; ts: number; content?: string; pinned?: boolean; sessionId?: string; mime?: string }
export interface ToolPref { enabled: boolean; approval: 'inherit' | 'allow' | 'ask' }
export interface A2ATaskView { id: string; from: string; to: string; state: 'submitted' | 'working' | 'completed' | 'failed' | 'canceled'; skill?: string; prompt: string; result?: string; error?: string; createdAt: number; updatedAt: number; tokens?: number }
export interface A2AMessageView { id: string; from: string; to: string; role: 'user' | 'agent'; parts: { type: 'text'; text: string }[]; taskId?: string; ts: number }

export interface FreeState { state: 'idle' | 'loading' | 'ok' | 'error'; message?: string; fetchedAt?: number }

export interface BalanceState { state: 'idle' | 'loading' | 'ok' | 'unreadable' | 'error'; amount?: string; detail?: string }

export interface SubAgentView {
  id: string; name: string; role: string; status: 'running' | 'done' | 'failed'; tokens: number; startedAt: number; result?: string; parentId?: string;
}

export interface OpenCodeModel { id: string; name: string; context: number; free: boolean; tools: boolean; reasoning: boolean }

export interface AppState {
  opencodeModels: OpenCodeModel[];
  opencodeAt: number;
  opencodeState: 'idle' | 'loading' | 'ok' | 'error';
  opencodeError?: string;
  setOpenCode: (p: { models?: OpenCodeModel[]; at?: number; state?: AppState['opencodeState']; error?: string }) => void;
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
  imageModels: ImageModelConfig[];
  activeImageModelId: string;
  freeModels: { id: string; name: string; context: number; limitNote: string }[];
  freeState: FreeState;
  catalogSnapshotAt: string;
  sessions: Session[];
  activeSessionId: string;
  project: string;
  workspaceRoot: string;
  vaultFiles: Record<string, string>;
  skillGlobal: Record<string, 'on' | 'off'>;
  skillProject: Record<string, Record<string, 'on' | 'off'>>;
  skillSession: Record<string, Record<string, 'on' | 'off'>>;
  queue: QueueTask[];
  schedules: ScheduledTask[];
  audit: AuditEntry[];
  snapshots: SelfModSnapshot[];
  toolRecords: ToolRecord[];
  asks: AskRecord[];
  pendingAskId: string | null;
  agents: AgentMember[];
  subAgents: SubAgentView[];
  attachments: Attachment[];
  runningSessionId: string | null;
  activePanel: 'sessions' | 'models' | 'skills' | 'agents' | 'engines' | 'heatmap' | 'settings' | 'glossary' | 'assets' | 'mcp' | 'git' | 'xiaofang' | 'a2a' | 'tools' | 'studio';
  /** 主区当前是否展示「小方」总 Agent 对话（小方是对话，不是侧边栏面板） */
  xiaofangOpen: boolean;
  setXiaofangOpen: (v: boolean) => void;
  rightTab: 'introspect' | 'selfmod' | 'audit' | 'artifacts';
  artifacts: ArtifactItem[];
  toolPrefs: Record<string, ToolPref>;
  setToolPref: (name: string, patch: Partial<ToolPref>) => void;
  resetToolPrefs: () => void;
  a2aTasks: A2ATaskView[];
  a2aMessages: A2AMessageView[];
  pushA2ATask: (t: A2ATaskView) => void;
  updateA2ATask: (id: string, patch: Partial<A2ATaskView>) => void;
  clearA2ATasks: () => void;
  pushA2AMessage: (m: A2AMessageView) => void;
  toasts: ToastItem[];
  commandOpen: boolean;
  balance: BalanceState;
  selfModPending: SelfModSnapshot | null;
  confirmDialog: { title: string; body: string; onOk: () => void; onCancel?: () => void; okLabel?: string; cancelLabel?: string; tone?: 'danger'; sticky?: boolean } | null;
  rolePreview: { open: boolean } | null;
  /** 当前是否处于全屏（F11）状态；不持久化，仅反映窗口实时状态 */
  fsOn: boolean;
  setFsOn: (v: boolean) => void;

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
  togglePinSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
  deleteSession: (id: string) => void;
  updateSession: (id: string, patch: Partial<Session>) => void;
  updateMessage: (sid: string, mid: string, patch: Partial<Message>) => void;
  pushMessage: (sid: string, msg: Message) => void;
  toggleSkill: (id: string, layer: 'global' | 'project' | 'session', on?: boolean) => void;
  setProvider: (id: string, patch: Partial<ProviderConfig>) => void;
  setActiveModel: (providerId: string, model: string) => void;
  addImageModel: (m: ImageModelConfig) => void;
  setImageModel: (id: string, patch: Partial<ImageModelConfig>) => void;
  removeImageModel: (id: string) => void;
  setActiveImageModel: (id: string) => void;
  setVaultFile: (path: string, content: string) => void;
  deleteVaultFile: (path: string) => void;
  setBalance: (b: BalanceState) => void;
  setCommandOpen: (o: boolean) => void;
  setConfirm: (d: AppState['confirmDialog']) => void;
  pushSubAgent: (a: SubAgentView) => void;
  updateSubAgent: (id: string, patch: Partial<SubAgentView>) => void;
  clearSubAgents: () => void;
  setAgents: (a: AgentMember[]) => void;
  enqueue: (content: string, model: string, sessionId?: string) => void;
  updateQueue: (id: string, patch: Partial<QueueTask>) => void;
  addSchedule: (t: ScheduledTask) => void;
  updateSchedule: (id: string, patch: Partial<ScheduledTask>) => void;
  removeSchedule: (id: string) => void;
  patchSelfMod: (s: SelfModSnapshot) => void;
  setState: (p: Partial<AppState>) => void;
}

const STORAGE_KEY = 'fangcode:v2';

const uid = (p = '') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const SEED_VAULT: Record<string, string> = {
  'README.md': `# demo-app\n\n一个小样例工作区，供 FangCode 的文件工具与精准编辑演示使用。\n\n## 文件\n\n- src/styles/theme.css  主题令牌\n- src/components/AccentButton.tsx 主按钮组件\n- src/utils/format.ts 格式化工具\n- tests/format.test.ts 测试\n\n## 快速开始\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n\n运行测试：\n\n\`\`\`ts\nimport { formatBytes } from './src/utils/format';\nconsole.log(formatBytes(2048)); // 2.0 KB\n\`\`\`\n`,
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

/** 默认生图模型：只放一条可编辑预设，其余厂商通过「添加」预设快速接入 */
export function defaultImageModels(): ImageModelConfig[] {
  return [
    {
      id: 'img-openai', name: 'OpenAI GPT Image', protocol: 'openai-images',
      baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-image-1', extraJson: '', enabled: true,
    },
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
// 旧内置模型已下线：把历史默认模型迁移到当前代际，避免继续指向退役 ID
const MODEL_MIGRATE: Record<string, string> = {
  'deepseek-chat': 'deepseek-flash',
  'deepseek-reasoner': 'deepseek-v4-pro',
  'gpt-4o': 'gpt-6.2-sol',
  'gpt-4o-mini': 'gpt-6.2-sol',
  'claude-sonnet-4-20250514': 'claude-sonnet-5-5',
  'moonshot-v1-128k': 'kimi-k3.1-pro',
  'glm-4-plus': 'glm-5.4',
  'glm-4-flash': 'glm-5.3-flash',
  'doubao-1-5-pro-32k': 'doubao-seed-2.1-pro',
};
const initialSessionId = saved.activeSessionId && saved.sessions?.some((s: Session) => s.id === saved.activeSessionId)
  ? saved.activeSessionId : (saved.sessions?.[0]?.id ?? nowId());

export const useApp = create<AppState>((set, get) => ({
  opencodeModels: [],
  opencodeAt: 0,
  opencodeState: 'idle',
  setOpenCode: (p) => set((s) => ({
    opencodeModels: p.models ?? s.opencodeModels,
    opencodeAt: p.at ?? s.opencodeAt,
    opencodeState: p.state ?? s.opencodeState,
    opencodeError: p.error !== undefined ? p.error : (p.state === 'ok' ? undefined : s.opencodeError),
  })),
  booted: false,
  splashDone: false,
  layout: { ...DEFAULT_LAYOUT, ...(saved.layout ?? {}) },
  tokens: { ...DEFAULT_TOKENS, ...(saved.tokens ?? {}) },
  iconOverrides: saved.iconOverrides ?? {},
  promptOverrides: saved.promptOverrides ?? {},
  appearanceName: saved.appearanceName ?? '默认 · 扁平',
  settings: {
    ...DEFAULT_SETTINGS, ...(saved.settings ?? {}),
    // 旧版集群上限（≤16）一次性升到 500；保留用户主动设过的更大值
    clusterMax: saved.settings?.clusterMax && saved.settings.clusterMax > 16 ? Math.min(500, saved.settings.clusterMax) : 500,
    clusterCrossVendor: saved.settings?.clusterCrossVendor === 'allow-all' ? 'allow-all' : 'ask',
    accessPermission: (['readonly', 'ask', 'full'] as string[]).includes(saved.settings?.accessPermission as string) ? (saved.settings!.accessPermission as 'readonly' | 'ask' | 'full') : 'ask',
    // 旧默认思考动画 codex 升级为 Claude Code 桌面端同款（用户主动选过的其它变体保留）
    thinkingVariant: (!saved.settings?.thinkingVariant || saved.settings.thinkingVariant === 'codex') ? 'claude' : saved.settings.thinkingVariant,
  },
  providers: saved.providers?.length ? saved.providers : defaultProviders(),
  activeProviderId: saved.activeProviderId ?? 'mock',
  activeModel: MODEL_MIGRATE[saved.activeModel ?? ''] ?? saved.activeModel ?? 'mock-fang',
  imageModels: saved.imageModels?.length ? saved.imageModels : defaultImageModels(),
  activeImageModelId: saved.activeImageModelId ?? (saved.imageModels?.[0]?.id ?? 'img-openai'),
  freeModels: saved.freeModels ?? [],
  freeState: { state: 'idle' },
  catalogSnapshotAt: saved.catalogSnapshotAt && saved.catalogSnapshotAt >= CATALOG_SNAPSHOT_DATE ? saved.catalogSnapshotAt : CATALOG_SNAPSHOT_DATE,
  sessions: saved.sessions?.length ? saved.sessions : [{ id: initialSessionId, title: '新会话', project: '默认项目', createdAt: Date.now(), updatedAt: Date.now(), messages: [] }],
  activeSessionId: initialSessionId,
  project: saved.project ?? '默认项目',
  workspaceRoot: saved.workspaceRoot ?? '',
  vaultFiles: saved.vaultFiles ?? SEED_VAULT,
  skillGlobal: saved.skillGlobal ?? {},
  skillProject: saved.skillProject ?? {},
  skillSession: saved.skillSession ?? {},
  queue: (saved.queue ?? []).filter((q: QueueTask) => q.status === 'queued' || q.status === 'running').map((q: QueueTask) => q.status === 'running' ? { ...q, status: 'queued' as const } : q),
  schedules: saved.schedules ?? [],
  audit: Array.isArray(saved.audit) ? saved.audit : [],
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
  toolPrefs: saved.toolPrefs ?? {},
  a2aTasks: saved.a2aTasks ?? [],
  a2aMessages: saved.a2aMessages ?? [],
  toasts: [],
  commandOpen: false,
  balance: { state: 'idle' },
  selfModPending: null,
  confirmDialog: null,
  rolePreview: null,
  fsOn: false,
  setFsOn: (v) => set({ fsOn: v }),

  setPanel: (p) => set({ activePanel: p }),
  xiaofangOpen: false,
  setXiaofangOpen: (v) => set({ xiaofangOpen: v }),
  setRightTab: (t) => set({ rightTab: t }),
  setToolPref: (name, patch) => set((s) => { const cur = s.toolPrefs[name] ?? { enabled: true, approval: 'inherit' as const }; return { toolPrefs: { ...s.toolPrefs, [name]: { ...cur, ...patch } } }; }),
  resetToolPrefs: () => set({ toolPrefs: {} }),
  pushA2ATask: (t) => set((s) => ({ a2aTasks: [t, ...s.a2aTasks].slice(0, 200) })),
  updateA2ATask: (id, patch) => set((s) => ({ a2aTasks: s.a2aTasks.map((t) => t.id === id ? { ...t, ...patch, updatedAt: Date.now() } : t) })),
  clearA2ATasks: () => set({ a2aTasks: [], a2aMessages: [] }),
  pushA2AMessage: (m) => set((s) => ({ a2aMessages: [...s.a2aMessages, m].slice(-400) })),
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
      activeSessionId: id, activePanel: 'sessions', xiaofangOpen: false,
    }));
    return id;
  },
  selectSession: (id) => set((s) => {
    const next = s.sessions.find((x) => x.id === id);
    if (!next) return { activeSessionId: id, activePanel: 'sessions' };
    const projectChanged = next.project !== s.project;
    return { activeSessionId: id, activePanel: 'sessions', xiaofangOpen: false, project: next.project, workspaceRoot: projectChanged ? '' : s.workspaceRoot };
  }),
  togglePinSession: (id) => set((s) => ({ sessions: s.sessions.map((x) => x.id === id ? { ...x, pinned: !x.pinned } : x) })),
  renameSession: (id, title) => set((s) => ({ sessions: s.sessions.map((x) => x.id === id ? { ...x, title } : x) })),
  deleteSession: (id) => set((s) => {
    const rest = s.sessions.filter((x) => x.id !== id);
    const sessions = rest.length ? rest : [{ id: nowId(), title: '新会话', project: s.project, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }];
    let activeSessionId = s.activeSessionId;
    let project = s.project;
    let workspaceRoot = s.workspaceRoot;
    if (s.activeSessionId === id) {
      activeSessionId = sessions[0].id;
      if (sessions[0].project !== project) { project = sessions[0].project; workspaceRoot = ''; }
    }
    return { sessions, activeSessionId, project, workspaceRoot };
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
  addImageModel: (m) => set((s) => ({ imageModels: [...s.imageModels, m], activeImageModelId: s.activeImageModelId || m.id })),
  setImageModel: (id, patch) => set((s) => ({ imageModels: s.imageModels.map((m) => m.id === id ? { ...m, ...patch } : m) })),
  removeImageModel: (id) => set((s) => {
    const imageModels = s.imageModels.filter((m) => m.id !== id);
    const activeImageModelId = s.activeImageModelId === id ? (imageModels[0]?.id ?? '') : s.activeImageModelId;
    return { imageModels, activeImageModelId };
  }),
  setActiveImageModel: (id) => set({ activeImageModelId: id }),
  setVaultFile: (path, content) => {
    set((s) => ({ vaultFiles: { ...s.vaultFiles, [path]: content } }));
    // 已打开本地文件夹为工作区时，同步写回真实磁盘
    const root = get().workspaceRoot;
    if (root) {
      void import('./localfs').then((m) => m.writeWorkspaceFile(root, path, content))
        .catch((e: any) => get().toast(`写回本地文件失败：${String(e?.message ?? e).slice(0, 80)}`, 'error'));
    }
  },
  deleteVaultFile: (path) => set((s) => { const v = { ...s.vaultFiles }; delete v[path]; return { vaultFiles: v }; }),
  setBalance: (b) => set({ balance: b }),
  setCommandOpen: (o) => set({ commandOpen: o }),
  setConfirm: (d) => set({ confirmDialog: d }),
  pushSubAgent: (a) => set((s) => ({ subAgents: [...s.subAgents, a] })),
  updateSubAgent: (id, patch) => set((s) => ({ subAgents: s.subAgents.map((a) => a.id === id ? { ...a, ...patch } : a) })),
  clearSubAgents: () => set({ subAgents: [] }),
  setAgents: (a) => set({ agents: a }),
  enqueue: (content, model, sessionId) => set((s) => ({ queue: [...s.queue, { id: uid('q_'), content, model, sessionId: sessionId ?? s.activeSessionId, status: 'queued', createdAt: Date.now() }] })),
  updateQueue: (id, patch) => set((s) => ({ queue: s.queue.map((q) => q.id === id ? { ...q, ...patch } : q) })),
  addSchedule: (t) => set((s) => ({ schedules: [...s.schedules, t] })),
  updateSchedule: (id, patch) => set((s) => ({ schedules: s.schedules.map((x) => x.id === id ? { ...x, ...patch } : x) })),
  removeSchedule: (id) => set((s) => ({ schedules: s.schedules.filter((x) => x.id !== id) })),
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
        imageModels: s.imageModels, activeImageModelId: s.activeImageModelId,
        freeModels: s.freeModels, catalogSnapshotAt: s.catalogSnapshotAt,
        sessions: s.sessions, activeSessionId: s.activeSessionId, project: s.project, workspaceRoot: s.workspaceRoot, vaultFiles: s.vaultFiles,
        skillGlobal: s.skillGlobal, skillProject: s.skillProject, skillSession: s.skillSession,
        queue: s.queue, schedules: s.schedules, audit: s.audit.slice(-800), snapshots: s.snapshots, toolRecords: s.toolRecords.slice(-300),
        asks: s.asks.slice(-100), agents: s.agents, artifacts: s.artifacts, toolPrefs: s.toolPrefs, a2aTasks: s.a2aTasks.slice(0, 120), a2aMessages: s.a2aMessages.slice(-200),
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
