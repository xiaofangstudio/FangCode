// FangCode · 对话记录一键导出 / 一键导入（全部在本机完成，不上传云端）
// 导出内容：主对话 sessions、产物 artifacts、小方对话、Agent Team 团队与协作动态。
// 导入采用合并方式：同 id 覆盖、新内容追加，不会清空现有本机记录。
import { useApp } from './store';
import { useXiaofang } from './xiaofang';
import { normalizeJob, normalizeTeam, useTeam } from './team';

export const CHAT_BACKUP_FORMAT = 'fangcode-chat-backup';
export const CHAT_BACKUP_VERSION = 1;
const XF_CHAT_KEY = 'fangcode:xiaofang:chat';
const TEAM_KEY = 'fangcode:agentteam:v1';

export interface ChatBackup {
  format: string;
  version: number;
  exportedAt: number;
  app: string;
  sessions: any[];
  artifacts: any[];
  xiaofang: { msgs: any[] };
  teams: any[];
  teamJobs: any[];
  activeTeamId?: string;
  collab?: boolean;
}

export function buildChatBackup(): ChatBackup {
  const st = useApp.getState();
  const xf = useXiaofang.getState();
  const tm = useTeam.getState();
  return {
    format: CHAT_BACKUP_FORMAT,
    version: CHAT_BACKUP_VERSION,
    exportedAt: Date.now(),
    app: 'FangCode',
    sessions: st.sessions,
    artifacts: st.artifacts,
    xiaofang: { msgs: xf.msgs },
    teams: tm.teams,
    teamJobs: tm.jobs,
    activeTeamId: tm.activeTeamId,
    collab: tm.collab,
  };
}

export function exportChatBackupText(): string {
  return JSON.stringify(buildChatBackup());
}

function uniqPush<T>(base: T[], incoming: T[], keyOf: (x: T) => string): T[] {
  const map = new Map<string, T>();
  for (const x of base) { const k = keyOf(x); if (k) map.set(k, x); }
  for (const x of incoming) { const k = keyOf(x); if (k) map.set(k, x); }
  return [...map.values()];
}

export interface ImportResult { sessions: number; artifacts: number; xiaofang: number; teams: number; jobs: number }

export function importChatBackupText(raw: string): ImportResult {
  let data: any;
  try { data = JSON.parse(String(raw || '')); }
  catch { throw new Error('文件不是有效的 JSON 备份'); }
  if (!data || data.format !== CHAT_BACKUP_FORMAT || !Array.isArray(data.sessions)) {
    throw new Error('不是 FangCode 对话备份文件');
  }
  const st = useApp.getState();

  const incomingSessions = data.sessions
    .filter((s: any) => s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.messages))
    .map((s: any) => ({
      ...s,
      id: String(s.id),
      title: String(s.title || '未命名对话'),
      updatedAt: Number(s.updatedAt) || Date.now(),
      createdAt: Number(s.createdAt) || Number(s.updatedAt) || Date.now(),
      messages: s.messages.filter((m: any) => m && typeof m === 'object' && typeof m.role === 'string' && typeof m.content === 'string'),
    }));
  if (!incomingSessions.length) throw new Error('备份里没有可导入的对话');

  const sessions = uniqPush(st.sessions, incomingSessions, (s: any) => s.id)
    .sort((a: any, b: any) => Number(!!b.pinned) - Number(!!a.pinned) || (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  let activeSessionId = st.activeSessionId;
  if (!sessions.some((s: any) => s.id === activeSessionId)) activeSessionId = sessions[0]?.id || '';

  const incomingArtifacts = (Array.isArray(data.artifacts) ? data.artifacts : [])
    .filter((a: any) => a && typeof a === 'object' && typeof a.id === 'string');
  const artifacts = uniqPush(st.artifacts, incomingArtifacts, (a: any) => a.id);

  useApp.setState({ sessions, artifacts, activeSessionId });

  // 小方对话
  const incomingXf = (Array.isArray(data.xiaofang?.msgs) ? data.xiaofang.msgs : [])
    .filter((m: any) => m && typeof m === 'object' && typeof m.id === 'string' && typeof m.content === 'string')
    .map((m: any) => ({ id: String(m.id), role: m.role === 'user' ? 'user' : 'assistant', content: String(m.content), ts: Number(m.ts) || Date.now() }));
  let xfCount = 0;
  if (incomingXf.length) {
    const cur = useXiaofang.getState().msgs;
    const merged = uniqPush(cur, incomingXf, (m: any) => m.id)
      .sort((a: any, b: any) => (Number(a.ts) || 0) - (Number(b.ts) || 0))
      .slice(-200);
    xfCount = incomingXf.length;
    useXiaofang.setState({ msgs: merged });
    try { localStorage.setItem(XF_CHAT_KEY, JSON.stringify(merged)); } catch { /* ignore */ }
  }

  // Agent Team 团队与协作动态
  const tm = useTeam.getState();
  const incomingTeams = (Array.isArray(data.teams) ? data.teams : [])
    .map(normalizeTeam).filter(Boolean) as any[];
  const incomingJobs = (Array.isArray(data.teamJobs) ? data.teamJobs : [])
    .map(normalizeJob).filter(Boolean) as any[];
  let teamsCount = 0; let jobsCount = 0;
  if (incomingTeams.length || incomingJobs.length) {
    const teams = uniqPush(tm.teams, incomingTeams, (t: any) => t.id);
    const activeTeamId = teams.some((t: any) => t.id === data.activeTeamId) ? String(data.activeTeamId) : (tm.activeTeamId && teams.some((t: any) => t.id === tm.activeTeamId) ? tm.activeTeamId : teams[0]?.id || '');
    const jobs = uniqPush(tm.jobs, incomingJobs.map((j: any) => ({ ...j, result: j.result ? String(j.result).slice(0, 2000) : undefined })), (j: any) => j.id).slice(-40);
    const collab = typeof data.collab === 'boolean' ? data.collab : tm.collab;
    teamsCount = incomingTeams.length; jobsCount = incomingJobs.length;
    useTeam.setState({ teams, activeTeamId, jobs, collab });
    try {
      localStorage.setItem(TEAM_KEY, JSON.stringify({
        teams, activeTeamId, collab,
        jobs: jobs.map((j: any) => ({ ...j, result: j.result ? String(j.result).slice(0, 600) : undefined })),
      }));
    } catch { /* ignore */ }
  }

  return { sessions: incomingSessions.length, artifacts: incomingArtifacts.length, xiaofang: xfCount, teams: teamsCount, jobs: jobsCount };
}