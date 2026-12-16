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
  model?: string;
  providerId?: string;
  tokens?: { in: number; out: number };
  error?: string;
  /** 子 Agent 缩进树 */
  children?: Message[];
  /** 来源：主 Agent / 子 Agent / 集群成员 */
  agentName?: string;
}

export interface Session {
  id: string;
  title: string;
  project: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  pinned?: boolean;
  harnessId?: string;
  projectOverride?: string;
  sessionOverride?: string;
  usage?: { tokensIn: number; tokensOut: number; cost: number };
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
  category: 'code' | 'writing' | 'life';
  desc: string;
  positions: ('inject' | 'wrap' | 'post')[];
  tokenCost: number;
  conflicts: string[];
  defaultOn: boolean;
  inject?: string;
  builtin?: boolean;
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
  thinkingTier: 'minimal' | 'standard' | 'deep' | 'unlimited';
  thinkingTokenLimit: number;
  thinkingTimeLimitSec: number;
  autoTier: boolean;
  thinkingVariant: 'codex' | 'star' | 'dots' | 'wave' | 'breath' | 'ring';
  motionLevel: 'full' | 'lite' | 'off';
  subAgentMaxAlive: number;
  subAgentMaxTotal: number;
  subAgentDepth: number;
  subAgentBudgetPct: number;
  multiRunN: number;
  clusterMax: number;
  clusterActivePerTurn: number;
  multimodalPolicy: 'auto' | 'direct' | 'toolchain';
  personaEnabled: boolean;
  personaStrength: 'light' | 'medium' | 'strong';
  personaVendor: string;
  personaImport: { name: string; avatar?: string; persona: string } | null;
  cheapMode: boolean;
  heatmapGranularity: 'day' | 'week' | 'month';
  voiceLocalOnly: boolean;
  maxAttachCount: number;
  maxAttachGB: number;
  textMaxMB: number;
  logVerbose: boolean;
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