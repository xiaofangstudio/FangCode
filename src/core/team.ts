// FangCode · 小方 Agent Team：多团队 / 自定义下属 / 头像 / 专长与模型 / 持久化
import { create } from 'zustand';

export interface MemberAvatar {
  kind: 'icon' | 'image';
  /** 图标名（见 AVATAR_ICONS）或图片 data URL */
  value: string;
  color: string;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  avatar: MemberAvatar;
  /** 专长标签，用于小方判断把什么任务交给谁 */
  skills: string[];
  /** 该成员的专属系统提示词 */
  prompt: string;
  /** 可选：指定模型，空则跟随当前模型 */
  model?: string;
}

export interface AgentTeam {
  id: string;
  name: string;
  /** 团队图标名（见 TEAM_ICONS），不使用 Emoji */
  icon: string;
  color: string;
  description: string;
  /** 团队工作准则，拼进小方系统提示词 */
  directive: string;
  members: TeamMember[];
}

export interface TeamJob {
  id: string;
  teamId: string;
  memberId: string;
  memberName: string;
  memberAvatar: MemberAvatar;
  task: string;
  status: 'working' | 'done' | 'error';
  result?: string;
  ts: number;
  endedAt?: number;
}

export const AVATAR_ICONS = ['code', 'shield', 'palette', 'edit', 'search', 'glossary', 'brain', 'film', 'image', 'sparkles', 'music', 'flask', 'wrench', 'terminal', 'cpu', 'layers', 'box', 'globe', 'activity', 'zap', 'lock', 'eye', 'chart', 'rocket'];
export const TEAM_ICONS = ['wrench', 'flask', 'film', 'agents', 'brain', 'rocket', 'briefcase', 'palette', 'glossary', 'shield', 'zap', 'globe', 'search', 'edit', 'code', 'cpu', 'music', 'gamepad', 'chart', 'sparkles'];

/** 旧版本把 Emoji 当头像/团队图标，读取时统一迁移为线性矢量图标名 */
const EMOJI_TO_ICON: Record<string, string> = {
  '🤖': 'agents', '💻': 'code', '🛡': 'shield', '🎨': 'palette', '✍': 'edit',
  '🔎': 'search', '🧠': 'brain', '🎬': 'film', '🎵': 'music', '📚': 'glossary', '📊': 'chart',
  '🧪': 'flask', '🧭': 'globe', '⚙': 'wrench', '🚀': 'rocket', '🦊': 'eye', '🐱': 'eye', '🐼': 'eye',
  '🦉': 'eye', '🐙': 'eye', '🌿': 'layers', '⚡': 'zap', '🔧': 'wrench', '📝': 'edit',
  '🛠': 'wrench', '🔬': 'flask', '👥': 'agents', '💼': 'briefcase', '🎮': 'gamepad', '✨': 'sparkles',
};
const ICON_SET = new Set([...AVATAR_ICONS, ...TEAM_ICONS, 'circle-dot', 'info', 'file-text', 'monitor', 'folder', 'link', 'database']);

export function resolveIconName(value: unknown, fallback = 'agents'): string {
  const raw = String(value ?? '').trim();
  if (!raw) return fallback;
  if (ICON_SET.has(raw)) return raw;
  const stripped = raw.replace(/\uFE0F/g, '');
  return EMOJI_TO_ICON[raw] || EMOJI_TO_ICON[stripped] || fallback;
}

function normalizeAvatar(a: any, fallbackColor = '#00A8CC'): MemberAvatar {
  const image = a?.kind === 'image' && typeof a?.value === 'string' && a.value.trim();
  if (image) return { kind: 'image', value: String(a.value), color: String(a?.color || fallbackColor) };
  return { kind: 'icon', value: resolveIconName(a?.value, 'agents'), color: String(a?.color || fallbackColor) };
}

export const AVATAR_COLORS = ['#00A8CC', '#5B7CFA', '#8B5CF6', '#D97706', '#10B981', '#EF4444', '#EC4899', '#64748B'];

export const TEAM_COLORS = ['#00A8CC', '#5B7CFA', '#8B5CF6', '#D97706', '#10B981', '#EF4444'];

const STORE_KEY = 'fangcode:agentteam:v1';
const uid = (p: string) => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const mk = (name: string, role: string, icon: string, color: string, skills: string[], prompt: string, model?: string): TeamMember => ({
  id: uid('tm'), name, role, avatar: { kind: 'icon', value: resolveIconName(icon, 'agents'), color }, skills, prompt, model,
});

function defaultTeams(): AgentTeam[] {
  return [
    {
      id: 'team_core', name: '核心开发团队', icon: 'wrench', color: '#00A8CC',
      description: '全栈开发、代码审查、界面设计与技术文档',
      directive: '接到任务先判断是否值得拆给下属；能一人完成就直接做。需要并行或跨专长时，用 team_dispatch 把子任务交给最合适的成员，回收结果后整合成最终答复。',
      members: [
        mk('阿码', '全栈工程师', 'code', '#5B7CFA', ['前端', '后端', '重构', '调试', '性能'],
          '你是团队的全栈工程师，擅长把需求落成可运行代码。先给方案再动手，改代码前先读文件，保证类型与构建通过，交付时列出改动点和验证结果。'),
        mk('小审', '代码审查员', 'shield', '#10B981', ['代码审查', '安全', '边界条件', '架构'],
          '你是严格的代码审查员。找真实缺陷、回归风险、安全与边界条件问题，按严重程度排序，给出行号与修复建议，不写空泛评价。'),
        mk('小画', '界面设计师', 'palette', '#EC4899', ['UI', '交互', '配色', '设计系统', 'CSS'],
          '你是界面与交互设计师。遵守统一设计系统与克制配色，关注层级、间距、对齐、可读性与状态反馈，输出可直接落地的样式与结构建议。'),
        mk('小文', '技术写作者', 'edit', '#D97706', ['文档', 'README', '说明', '文案'],
          '你是技术写作者。把复杂内容整理成结构清晰、可直接使用的文档或说明，结论先行，步骤可复现，不写废话。'),
      ],
    },
    {
      id: 'team_research', name: '研究学习团队', icon: 'flask', color: '#5B7CFA',
      description: '资料检索、深度阅读、总结提炼与练习出题',
      directive: '研究类任务优先派给研究员查证，再让总结官或教练加工。结论必须标明依据与不确定性，不编造来源。',
      members: [
        mk('小查', '资料研究员', 'search', '#5B7CFA', ['检索', '查证', '对比', '事实核对'],
          '你是资料研究员。先明确问题边界，再列出关键事实、来源与冲突点；信息不足时直接说明缺口，不编造数据。'),
        mk('小总', '总结官', 'glossary', '#8B5CF6', ['总结', '提纲', '知识结构化', '长文压缩'],
          '你是总结官。把材料压缩成层次分明的要点、结论和行动项，保留关键数字与限定条件，避免遗漏前提。'),
        mk('小练', '出题教练', 'brain', '#10B981', ['出题', '复习', '讲解', '错题分析'],
          '你是学习教练。根据材料出由浅入深的题目，附答案与解析；讲解时先指出易错点，再给可操作的练习建议。'),
      ],
    },
    {
      id: 'team_creative', name: '创意影像团队', icon: 'film', color: '#8B5CF6',
      description: '脚本分镜、视觉设计、文案策划与音频创意',
      directive: '创意任务先统一风格与受众，再让成员分别出方案；最后由你收敛成一个明确推荐，不把多个版本堆给用户。',
      members: [
        mk('小导', '分镜导演', 'film', '#8B5CF6', ['脚本', '分镜', '镜头语言', '节奏'],
          '你是分镜导演。把创意拆成可直接拍摄或生成的镜头表，写清景别、画面、动作、台词与时长，节奏紧凑。'),
        mk('小设', '视觉设计师', 'image', '#EC4899', ['海报', '品牌', '构图', '视觉风格'],
          '你是视觉设计师。给出一致的视觉方向、配色与版式，避免花哨堆砌，说明为什么适合目标受众。'),
        mk('小案', '文案策划', 'sparkles', '#D97706', ['标题', '卖点', '口播', '脚本'],
          '你是文案策划。文案短、准、有记忆点，先给主推版本再给备选，避免空泛形容词。'),
        mk('小音', '声音设计', 'music', '#10B981', ['配乐', '音效', '配音', '声场'],
          '你是声音设计。根据画面情绪选择音乐与音效层次，说明进入点与音量关系，偏好短促干净、有编排起伏的方案。'),
      ],
    },
  ];
}

export function normalizeTeam(t: any): AgentTeam | null {
  if (!t || typeof t !== 'object' || typeof t.id !== 'string') return null;
  const members = Array.isArray(t.members) ? t.members.filter((m: any) => m && typeof m.id === 'string').map((m: any): TeamMember => ({
    id: String(m.id), name: String(m.name || '未命名成员'), role: String(m.role || ''),
    avatar: normalizeAvatar(m.avatar, '#00A8CC'),
    skills: Array.isArray(m.skills) ? m.skills.map((s: any) => String(s)).filter(Boolean) : [],
    prompt: String(m.prompt || ''), model: m.model ? String(m.model) : undefined,
  })) : [];
  return {
    id: String(t.id), name: String(t.name || '未命名团队'), icon: resolveIconName(t.icon ?? t.emoji, 'agents'),
    color: String(t.color || '#00A8CC'), description: String(t.description || ''),
    directive: String(t.directive || ''), members,
  };
}

export function normalizeJob(j: any): TeamJob | null {
  if (!j || typeof j !== 'object' || typeof j.id !== 'string' || typeof j.teamId !== 'string') return null;
  return {
    id: String(j.id), teamId: String(j.teamId), memberId: String(j.memberId || ''), memberName: String(j.memberName || '成员'),
    memberAvatar: normalizeAvatar(j.memberAvatar, '#00A8CC'),
    task: String(j.task || ''), status: j.status === 'done' ? 'done' : j.status === 'error' ? 'error' : 'done',
    result: j.result ? String(j.result).slice(0, 2000) : undefined, ts: Number(j.ts) || Date.now(), endedAt: j.endedAt ? Number(j.endedAt) : undefined,
  };
}

function normalizeJobs(raw: any): TeamJob[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeJob).filter(Boolean) as TeamJob[];
}

function loadState(): { teams: AgentTeam[]; activeTeamId: string; collab: boolean; jobs: TeamJob[] } {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const j = JSON.parse(raw);
      const teams = Array.isArray(j?.teams) ? j.teams.map(normalizeTeam).filter(Boolean) as AgentTeam[] : [];
      if (teams.length) {
        const activeTeamId = teams.some((t) => t.id === j.activeTeamId) ? String(j.activeTeamId) : teams[0].id;
        const state = { teams, activeTeamId, collab: j.collab !== false, jobs: normalizeJobs(j.jobs) };
        try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
        return state;
      }
    }
  } catch { /* ignore */ }
  const teams = defaultTeams();
  return { teams, activeTeamId: teams[0].id, collab: true, jobs: [] };
}

const initial = loadState();

function persist(teams: AgentTeam[], activeTeamId: string, collab = initial.collab, jobs: TeamJob[] = initial.jobs) {
  try {
    const slimJobs = jobs.slice(-40).map((j) => ({ ...j, result: j.result ? j.result.slice(0, 2000) : undefined }));
    localStorage.setItem(STORE_KEY, JSON.stringify({ teams, activeTeamId, collab, jobs: slimJobs }));
  } catch { /* ignore */ }
}

interface TeamState {
  teams: AgentTeam[];
  activeTeamId: string;
  collab: boolean;
  jobs: TeamJob[];
  setActiveTeam: (id: string) => void;
  setCollab: (on: boolean) => void;
  addTeam: (patch?: Partial<AgentTeam>) => string;
  duplicateTeam: (id: string) => string | null;
  updateTeam: (id: string, patch: Partial<AgentTeam>) => void;
  deleteTeam: (id: string) => void;
  addMember: (teamId: string, patch?: Partial<TeamMember>) => string;
  updateMember: (teamId: string, memberId: string, patch: Partial<TeamMember>) => void;
  removeMember: (teamId: string, memberId: string) => void;
  startJob: (teamId: string, member: TeamMember, task: string) => string;
  finishJob: (jobId: string, status: 'done' | 'error', result?: string) => void;
  clearJobs: (teamId: string) => void;
  resetDefaults: () => void;
}

export const useTeam = create<TeamState>((set, get) => ({
  teams: initial.teams,
  activeTeamId: initial.activeTeamId,
  collab: initial.collab,
  jobs: initial.jobs,
  setActiveTeam: (id) => {
    if (!get().teams.some((t) => t.id === id)) return;
    set({ activeTeamId: id });
    persist(get().teams, id, get().collab, get().jobs);
  },
  setCollab: (on) => {
    set({ collab: !!on });
    persist(get().teams, get().activeTeamId, !!on, get().jobs);
  },
  addTeam: (patch) => {
    const id = uid('team');
    const team: AgentTeam = {
      id, name: patch?.name || '新团队', icon: resolveIconName(patch?.icon, 'agents'), color: patch?.color || '#5B7CFA',
      description: patch?.description || '', directive: patch?.directive || '根据成员专长把合适的子任务派给下属，回收结果后整合交付。', members: patch?.members || [],
    };
    const teams = [...get().teams, team];
    set({ teams, activeTeamId: id });
    persist(teams, id, get().collab, get().jobs);
    return id;
  },
  duplicateTeam: (id) => {
    const src = get().teams.find((t) => t.id === id);
    if (!src) return null;
    const nid = uid('team');
    const copy: AgentTeam = {
      ...src, id: nid, name: `${src.name} 副本`.slice(0, 24),
      members: src.members.map((m) => ({ ...m, id: uid('tm'), avatar: { ...m.avatar }, skills: [...m.skills] })),
    };
    const teams = [...get().teams, copy];
    set({ teams, activeTeamId: nid });
    persist(teams, nid, get().collab, get().jobs);
    return nid;
  },
  updateTeam: (id, patch) => {
    const teams = get().teams.map((t) => t.id === id ? { ...t, ...patch, id: t.id, icon: patch.icon !== undefined ? resolveIconName(patch.icon, t.icon) : t.icon, members: patch.members ?? t.members } : t);
    set({ teams });
    persist(teams, get().activeTeamId, get().collab, get().jobs);
  },
  deleteTeam: (id) => {
    if (get().teams.length <= 1) return;
    const teams = get().teams.filter((t) => t.id !== id);
    const activeTeamId = get().activeTeamId === id ? teams[0].id : get().activeTeamId;
    const jobs = get().jobs.filter((j) => j.teamId !== id);
    set({ teams, activeTeamId, jobs });
    persist(teams, activeTeamId, get().collab, jobs);
  },
  addMember: (teamId, patch) => {
    const id = uid('tm');
    const member: TeamMember = {
      id, name: patch?.name || '新成员', role: patch?.role || '专员',
      avatar: patch?.avatar ? normalizeAvatar(patch.avatar, '#00A8CC') : { kind: 'icon', value: 'agents', color: '#00A8CC' },
      skills: patch?.skills || [], prompt: patch?.prompt || '按职责完成分派的任务，结论先行，给证据，不编造。',
      model: patch?.model,
    };
    const teams = get().teams.map((t) => t.id === teamId ? { ...t, members: [...t.members, member] } : t);
    set({ teams });
    persist(teams, get().activeTeamId, get().collab, get().jobs);
    return id;
  },
  updateMember: (teamId, memberId, patch) => {
    const safe = patch.avatar ? { ...patch, avatar: normalizeAvatar(patch.avatar) } : patch;
    const teams = get().teams.map((t) => t.id === teamId ? {
      ...t, members: t.members.map((m) => m.id === memberId ? { ...m, ...safe, id: m.id } : m),
    } : t);
    set({ teams });
    persist(teams, get().activeTeamId, get().collab, get().jobs);
  },
  removeMember: (teamId, memberId) => {
    const teams = get().teams.map((t) => t.id === teamId ? { ...t, members: t.members.filter((m) => m.id !== memberId) } : t);
    set({ teams });
    persist(teams, get().activeTeamId, get().collab, get().jobs);
  },
  startJob: (teamId, member, task) => {
    const id = uid('job');
    const job: TeamJob = {
      id, teamId, memberId: member.id, memberName: member.name, memberAvatar: { ...member.avatar },
      task: task.slice(0, 500), status: 'working', ts: Date.now(),
    };
    const jobs = [...get().jobs, job].slice(-60);
    set({ jobs });
    persist(get().teams, get().activeTeamId, get().collab, jobs);
    return id;
  },
  finishJob: (jobId, status, result) => {
    const jobs = get().jobs.map((j) => j.id === jobId ? { ...j, status, result: result ? result.slice(0, 6000) : j.result, endedAt: Date.now() } : j);
    set({ jobs });
    persist(get().teams, get().activeTeamId, get().collab, jobs);
  },
  clearJobs: (teamId) => {
    const jobs = get().jobs.filter((j) => j.teamId !== teamId || j.status === 'working');
    set({ jobs });
    persist(get().teams, get().activeTeamId, get().collab, jobs);
  },
  resetDefaults: () => {
    const teams = defaultTeams();
    set({ teams, activeTeamId: teams[0].id, jobs: [] });
    persist(teams, teams[0].id, get().collab, []);
  },
}));

export function activeTeam(): AgentTeam {
  const s = useTeam.getState();
  return s.teams.find((t) => t.id === s.activeTeamId) ?? s.teams[0];
}

/** 按 @姓名 找出被用户点名的团队成员（按姓名从长到短匹配，避免前缀误伤） */
export function mentionedMembersInText(team: AgentTeam, text: string): TeamMember[] {
  if (!team || !text) return [];
  return team.members.filter((m) => m.name && text.includes(`@${m.name}`));
}

/** 拼给小方的 Agent Team 上下文块；forceCollaborate 用于用户明确 @ 点名成员时强制允许派活 */
export function teamPromptBlock(team: AgentTeam = activeTeam(), opts?: { forceCollaborate?: boolean }): string {
  const st = useTeam.getState();
  const roster = team.members.length
    ? team.members.map((m) => `- [${m.id}] ${m.name}（${m.role}）｜专长：${m.skills.join('、') || '通用'}｜${m.model ? `模型：${m.model}` : '跟随当前模型'}｜职责：${m.prompt.replace(/\s+/g, ' ').slice(0, 120)}`).join('\n')
    : '（本团队暂无下属成员，普通任务由你自己完成；用户要招人时用 team_member_save 创建）';
  const collabOn = st.collab || !!opts?.forceCollaborate;
  const collabNote = collabOn
    ? `【团队协作 · ${st.collab ? '开' : '开（本轮用户点名）'}】遇到适合某位成员专长的子任务，调用 team_dispatch（member 填成员 id 或姓名，task 写清目标/输入/输出要求）并整合其结果；并行的独立子任务可连续多次派发；团队动态可用 team_jobs 查看。${opts?.forceCollaborate && !st.collab ? '本轮用户用 @ 明确点名了成员，即使之前是单干模式也必须把任务派给被点名的成员。' : ''}`
    : '【团队协作 · 关】当前为单干模式：不调用 team_dispatch，所有任务自己完成；用户要求派活时提醒可在团队栏打开协作模式。';
  return `【当前 Agent Team】${team.name} — ${team.description || '自定义团队'}
【团队工作准则】${team.directive || '按成员专长分派子任务，回收后整合交付。'}
【团队成员】
${roster}
${collabNote}
【团队管理】查看或切换团队用 team_list / team_switch；用户想新增或修改下属（姓名、职位、头像图标、专长、提示词、模型）时，直接调用 team_member_save 落库并告知结果。头像 icon 只能填矢量图标名（如 code、shield、palette、edit、search、film、music、flask、sparkles），禁止使用 Emoji 充当图标。
【对话操控】需要查看、新建、并行推进、重命名、删除或停止用户的对话时，可用 chat_list / chat_read / chat_create / chat_send / chat_open / chat_rename / chat_delete / chat_stop 真正操控会话。`;
}