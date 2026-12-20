// FangCode · 核心类型定义

export type Role = 'user' | 'assistant' | 'system' | 'tool';

export interface ToolCall {
  id: string;
  name: string;
  args: string; // JSON 字符串
  result?: string;
  status: 'pending' | 'running' | 'ok' | 'error' | 'blocked';
  startedAt?: number;
  endedAt?: number;
}

export interface ThinkingState {
  active: boolean;
  text: string;
  tokens: number;
  startedAt: number;
  endedAt?: number;
  truncatedBy?: 'token' | 'time' | 'user' | null;
  summary?: string;
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  thinking?: ThinkingState;
  toolCalls?: ToolCall[];
  createdAt: number;
  /** 本条回复全部完成的时间戳（毫秒） */
  completedAt?: number;
  /** 本轮从开始到完成的耗时（毫秒） */
  durationMs?: number;
  model?: string;
  providerId?: string;
  tokens?: { in: number; out: number };
  error?: string;
  /** 集群成员缩进树 */
  children?: Message[];
  /** 来源：主 Agent / 集群成员 */
  agentName?: string;
  /** 本条回复命中的引擎 */
  engines?: { id: string; name: string }[];
}

export interface AgentTodo { id: string; text: string; status: 'pending' | 'in_progress' | 'done'; }

export interface Session {
  id: string;
  title: string;
  project: string;
  /** 该会话绑定的工作区根目录；切换会话时恢复到对应工作区 */
  workspaceRoot?: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  pinned?: boolean;
  harnessId?: string;
  projectOverride?: string;
  sessionOverride?: string;
  usage?: { tokensIn: number; tokensOut: number; cost: number };
  /** 上下文压缩：已归并进摘要的消息数 / 摘要内容 / 时间 */
  contextSummary?: string;
  contextCompactedCount?: number;
  contextCompactedAt?: number;
  contextCompactedTokens?: number;
  /** Agent 任务清单（todo_write 维护） */
  todos?: AgentTodo[];
}

export type ProviderKind = 'openai' | 'anthropic' | 'ollama' | 'mock';

export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
}

export type ImageProtocol = 'openai-images' | 'gemini' | 'custom-json';

/** 生图模型配置：接入任意能返回透明底 PNG 的图片生成 API */
export interface ImageModelConfig {
  id: string;
  name: string;
  protocol: ImageProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 额外 JSON 请求字段，合并进请求体（如厂商要求的 transparent / output_format 参数） */
  extraJson?: string;
  enabled: boolean;
}

export interface CatalogModel {
  id: string;
  providerId: string;
  name: string;
  context: number;
  capabilities: ('vision' | 'audio_in' | 'video_in' | 'pdf_in' | 'tools' | 'reasoning' | 'free')[];
  free?: boolean;
  limitNote?: string;
  staleDays?: number;
}

export interface SkillDef {
  id: string;
  name: string;
  category: 'code' | 'writing' | 'life' | 'motion';
  desc: string;
  positions: ('inject' | 'wrap' | 'post')[];
  tokenCost: number;
  conflicts: string[];
  defaultOn: boolean;
  inject?: string;
  builtin?: boolean;
  /** 用户输入命中这些关键词时自动临时启用（显式关掉则尊重用户） */
  triggers?: string[];
}

export interface AuditEntry {
  id: string;
  ts: number;
  kind: 'tool' | 'selfmod' | 'skill' | 'thinking' | 'session' | 'agent' | 'media';
  actor: string;
  summary: string;
  detail?: string;
  file?: string;
  lineStart?: number;
  lineEnd?: number;
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  cost?: number;
  approved?: boolean;
}

export interface SelfModSnapshot {
  id: string;
  ts: number;
  title: string;
  kind: 'layout' | 'tokens' | 'icon' | 'prompt' | 'kernel' | 'plugin' | 'tool' | 'skill';
  before: unknown;
  after: unknown;
  diff: string;
  applied: boolean;
  rolledBack?: boolean;
  actor: string;
  requiresConfirm?: boolean;
}

export interface TokenSet {
  g000: string; g050: string; g100: string; g200: string; g300: string;
  g400: string; g500: string; g600: string; g700: string; g800: string;
  g850: string; g900: string; signal: string; warn: string; error: string;
  radiusScale: number; density: number; fontScale: number; motionMs: number;
  glassBlur: number;
}

export interface LayoutState {
  leftVisible: boolean;
  rightVisible: boolean;
  leftWidth: number;
  rightWidth: number;
  leftOnRight: boolean;
  railVisible: boolean;
  statusBarVisible: boolean;
  panelOrder: ('left' | 'main' | 'right')[];
}

export interface Settings {
  harnessId: string;
  temperature: number;
  topP: number;
  maxContext: number;
  compressThreshold: number;
  toolTimeout: number;
  retryMax: number;
  concurrency: number;
  streamFps: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  introspectLevel: 'readonly' | 'propose' | 'direct';
  selfModPermission: 'readonly' | 'propose' | 'direct';
  thinkingTier: 'minimal' | 'standard' | 'deep' | 'unlimited' | 'max' | 'ultra';
  autoTier: boolean;
  thinkingVariant: 'claude' | 'codex' | 'star' | 'dots' | 'wave' | 'breath' | 'ring';
  motionLevel: 'full' | 'lite' | 'off';
  /** 启动即进入全屏（F11 状态）：全屏播放开场动画并保持全屏，左侧栏出现 × 关闭软件 */
  fullscreenLaunch?: boolean;
  subAgentMaxAlive: number;
  subAgentMaxTotal: number;
  subAgentDepth: number;
  subAgentBudgetPct: number;
  multiRunN: number;
  clusterMax: number;
  clusterActivePerTurn: number;
  /** 集群跨厂商调用：ask = 先确认；allow-all = 全部允许，但较贵厂商仍需确认 */
  clusterCrossVendor: 'ask' | 'allow-all';
  engineEnabled: boolean;
  themeMode: 'light' | 'dark' | 'system';
  /** 输入坞底栏访问权限：只读 / 询问后修改 / 完全访问 */
  accessPermission: 'readonly' | 'ask' | 'full';
  fastMode: boolean;
  multimodalPolicy: 'auto' | 'direct' | 'toolchain';
  personaEnabled: boolean;
  personaStrength: 'light' | 'medium' | 'strong';
  personaVendor: string;
  personaImport: { name: string; avatar?: string; persona: string } | null;
  /** 小方怎么称呼用户，默认「老大」 */
  userAddress?: string;
  /** 小方的内置人格：lively / warm / cool / cheeky / custom */
  xiaofangPersona?: string;
  /** 自定义小方人格提示词（xiaofangPersona=custom 时生效） */
  xiaofangPersonaPrompt?: string;
  cheapMode: boolean;
  heatmapGranularity: 'day' | 'week' | 'month';
  voiceLocalOnly: boolean;
  maxAttachCount: number;
  maxAttachGB: number;
  textMaxMB: number;
  logVerbose: boolean;
  /** 保存位置：Agent 记忆与缓存目录（留空 = 应用数据目录/agent） */
  agentMemoryDir?: string;
  /** 保存位置：提示词目录（留空 = 应用数据目录/prompts） */
  promptDir?: string;
  /** 默认工作区：产物默认写入这里，手动切换工作区后以当前选中工作区为准 */
  defaultWorkspace?: string;
  /** 手机端远程连接：固定 Cloudflare 中继 + 配对房间码 + 一次性配对凭据（对话始终保存在本机） */
  remoteEnabled?: boolean;
  remoteUrl?: string;
  remoteRoom?: string;
  remoteToken?: string;
}

export interface QueueTask {
  id: string;
  content: string;
  model: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'paused';
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  error?: string;
  /** 这条排队消息属于哪个会话；缺省表示当前会话 */
  sessionId?: string;
}

/** Agent 自建的定时任务（本地持久化，应用运行时到点触发） */
export interface ScheduledTask {
  id: string;
  title: string;
  prompt: string;
  sessionId: string;
  dueAt: number;
  repeat: 'none' | 'hourly' | 'daily' | 'weekly' | 'weekday';
  enabled: boolean;
  runs: number;
  createdAt: number;
  lastRunAt?: number;
  createdBy?: string;
}

export interface AskOption { label: string; desc: string; }
export interface AskQuestion {
  id: string;
  type: 'single' | 'multi' | 'text';
  title: string;
  why: string;
  required: boolean;
  allow_other: boolean;
  options?: AskOption[];
}
export interface AskPayload {
  questions: AskQuestion[];
  supplement?: { label: string; placeholder: string; multiline: boolean };
}
export interface AskRecord {
  id: string;
  payload: AskPayload;
  answers?: { [qid: string]: string | string[] };
  supplementAnswer?: string;
  status: 'pending' | 'answered' | 'dismissed';
  ts: number;
}

export interface AgentMember {
  id: string;
  name: string;
  role: string;
  prompt: string;
  model: string;
  tools: string[];
  budgetPerTask: number;
  budgetPerDay: number;
  trigger: 'auto' | 'manual';
  status: 'idle' | 'working' | 'waiting';
  spentToday: number;
  avatarHue?: number;
}

export interface PlaceholderItem {
  path: string;
  kind: string;
  usage: string;
  plan: string;
  owner: string;
  ts: number;
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind: string;
  ext: string;
  warning?: string;
  executable?: boolean;
  content?: string;
  preview?: string;
  summary?: string;
  /** 本机路径（从侧边页 / 画布拖入时保留，便于 Agent 直接引用） */
  path?: string;
}

export interface ToolRecord {
  id: string;
  name: string;
  ts: number;
  durationMs: number;
  status: 'ok' | 'error' | 'blocked';
  inputPath?: string;
  outputPath?: string;
  bytes?: number;
}
