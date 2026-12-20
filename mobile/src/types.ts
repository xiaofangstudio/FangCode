export interface ToolCall { id: string; name: string; args: string; result?: string; status: 'pending' | 'running' | 'ok' | 'error' | 'blocked'; startedAt?: number; endedAt?: number }
export interface ThinkingState { active: boolean; text: string; tokens: number; startedAt: number; endedAt?: number; summary?: string }
export interface Message {
  id: string; role: 'user' | 'assistant' | 'system' | 'tool' | string; content: string; thinking?: ThinkingState; toolCalls?: ToolCall[];
  createdAt: number; completedAt?: number; durationMs?: number; model?: string; providerId?: string; error?: string; agentName?: string;
}
export interface SessionMeta { id: string; title: string; project: string; updatedAt: number; pinned: boolean; messageCount: number; running: boolean }
export interface SessionFull { id: string; title: string; project: string; updatedAt: number; messages: Message[]; todos?: { id: string; text: string; status: string }[]; contextSummary?: string }
export interface ArtifactItem { id: string; kind: string; title: string; ts: number; content?: string; pinned?: boolean; sessionId?: string; mime?: string; width?: number; height?: number }
export interface RuntimeSnapshot {
  active: boolean;
  stage: 'idle' | 'preparing' | 'thinking' | 'tool' | 'replying' | 'waiting' | 'done' | string;
  label: string;
  detail: string;
  model?: string;
  startedAt?: number;
  updatedAt?: number;
  elapsedMs?: number;
  tokensOut?: number;
  tokensPerSec?: number;
  toolCount?: number;
  code?: { files: number; added: number; removed: number; changes?: { path: string; added: number; removed: number }[] };
  kind?: string;
}
export interface BalanceSnapshot { state: 'idle' | 'loading' | 'ok' | 'unreadable' | 'error' | string; amount?: string; detail?: string }
export interface AskOption { label: string; desc: string }
export interface AskQuestion { id: string; type: 'single' | 'multi' | 'text'; title: string; why: string; required: boolean; allow_other: boolean; options?: AskOption[] }
export interface AskRecord { id: string; payload: { questions: AskQuestion[]; supplement?: { label: string; placeholder: string; multiline: boolean } }; answers?: Record<string, string | string[]>; status: 'pending' | 'answered' | 'dismissed'; ts: number }
export interface ModelInfo { id: string; name: string; providerId: string; context: number; capabilities: string[]; free?: boolean }
export interface MobileTeamMember {
  id: string; name: string; role: string;
  avatar: { kind: 'icon' | 'image'; value: string; color: string };
  skills: string[]; model: string;
}
export interface MobileTeam {
  id: string; name: string; icon: string; color: string; description: string; directive: string;
  members: MobileTeamMember[];
}

export interface MobileTeamJob {
  id: string; memberName: string; memberAvatar: { kind: 'icon' | 'image'; value: string; color: string };
  task: string; status: 'working' | 'done' | 'error'; result?: string; ts: number; endedAt?: number;
}

export interface Snapshot {
  type: 'state'; rev: number; ts: number;
  sessions: SessionMeta[];
  activeSessionId: string;
  activeSession: SessionFull | null;
  artifacts: ArtifactItem[];
  images: Record<string, string>;
  providers: { id: string; name: string; enabled: boolean }[];
  models: ModelInfo[];
  activeProviderId: string;
  activeModel: string;
  thinkingTier: 'minimal' | 'standard' | 'deep' | 'unlimited' | 'max' | 'ultra';
  autoTier: boolean;
  fastMode?: boolean;
  accessPermission: 'readonly' | 'ask' | 'full';
  runningSessionId: string | null;
  runtime?: RuntimeSnapshot;
  balance?: BalanceSnapshot;
  asks: AskRecord[];
  confirmDialog: { title: string; body: string; okLabel: string; cancelLabel: string; tone?: string } | null;
  xiaofang: {
    claimed: boolean; badgeId: string; busy: boolean; mode: string; dispatching: boolean; toolNote: string; sleeping: boolean;
    msgs: { id: string; role: 'user' | 'assistant'; content: string; ts: number }[];
    ctxMeta?: { summary: string; compacted: number };
  };
  team?: { activeId: string; collab?: boolean; teams: MobileTeam[]; jobs?: MobileTeamJob[] };
  skills?: { id: string; name: string; desc: string; category: string; defaultOn?: boolean }[];
}

export interface LocalAttachment { id: string; name: string; size: number; dataUrl: string }