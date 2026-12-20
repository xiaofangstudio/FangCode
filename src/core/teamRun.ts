// FangCode · Agent Team 成员执行：统一走这里，记录团队协作动态（working/done/error）
import { useApp } from './store';
import { runModelOnce, resolveProviderForModel } from './engine';
import { useTeam, type AgentTeam, type TeamMember } from './team';

export interface MemberRunResult {
  jobId: string;
  text: string;
  member: TeamMember;
  model: string;
  durMs: number;
}

export async function runMemberTask(team: AgentTeam, member: TeamMember, task: string, context?: string): Promise<MemberRunResult> {
  const started = Date.now();
  const jobId = useTeam.getState().startJob(team.id, member, task);
  try {
    const s = useApp.getState();
    const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
    const model = member.model || s.activeModel;
    const mp = resolveProviderForModel(model) ?? provider;
    if (!mp) throw new Error('尚未配置模型供应商');
    const system = [
      member.prompt,
      `你是「${team.name}」的成员「${member.name}」（${member.role}）。专长：${member.skills.join('、') || '通用'}。由团队负责人小方派发子任务。`,
      team.directive ? `团队工作准则：${team.directive}` : '',
      '交付要求：直接给可用结果，结论先行、结构清晰；涉及事实或代码改动时写清依据；不编造未验证的内容。', '图标规范：禁止用 Emoji 充当图标、按钮、状态标记或头像；界面图标统一用内联线性矢量 SVG 或真实图片。',
    ].filter(Boolean).join('\n\n');
    const prompt = `${task.trim()}${context ? `\n\n【上下文】\n${context.slice(0, 6000)}` : ''}`;
    const r = await runModelOnce(mp, model, system, prompt);
    const text = String(r?.text || '').trim().slice(0, 12000);
    const finalText = text || '（成员没有返回内容）';
    useTeam.getState().finishJob(jobId, text ? 'done' : 'error', finalText);
    return { jobId, text: finalText, member, model, durMs: Date.now() - started };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    useTeam.getState().finishJob(jobId, 'error', msg);
    throw new Error(`成员 ${member.name} 执行失败：${msg}`);
  }
}