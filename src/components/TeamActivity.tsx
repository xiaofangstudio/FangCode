// FangCode · Agent Team 协作动态与手动派活（接近实时团队工作台）
import React, { useEffect, useState } from 'react';
import { useTeam, type AgentTeam } from '../core/team';
import { runMemberTask } from '../core/teamRun';
import { MemberAvatarView } from './TeamManager';
import { Icon } from './Icon';

export function TeamActivity({ teamId }: { teamId: string }) {
  const jobs = useTeam((s) => s.jobs);
  const clearJobs = useTeam((s) => s.clearJobs);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = jobs.filter((j) => j.teamId === teamId);
  if (!list.length) return null;
  const working = list.filter((j) => j.status === 'working');
  // 正在跑的置顶，其余按时间倒序
  const sorted = [...working, ...list.filter((j) => j.status !== 'working').sort((a, b) => b.ts - a.ts)].slice(0, 6);
  const hasFinished = list.some((j) => j.status !== 'working');
  return (
    <div className="xja-card" data-ui="team-activity">
      <div className="xja-head">
        <Icon name="activity" size={12} />
        <b>团队协作</b>
        {working.length > 0
          ? <span className="xja-live"><span className="xja-pulse" />{working.length} 位成员正在干活</span>
          : <span className="faint">{list.length} 条记录</span>}
        {hasFinished && (
          <button className="btn small ghost xja-clear" onClick={() => clearJobs(teamId)} data-tip="清除已完成记录" aria-label="清除已完成记录"><Icon name="trash" size={11} /></button>
        )}
      </div>
      <div className="xja-list">
        {sorted.map((j) => {
          const open = openId === j.id;
          const dur = j.endedAt ? Math.max(0.1, (j.endedAt - j.ts) / 1000) : 0;
          return (
            <div key={j.id} className={`xja-item ${j.status} ${open ? 'open' : ''}`} data-ui="team-job">
              <button className="xja-row" onClick={() => { if (j.status !== 'working') setOpenId(open ? null : j.id); }} data-ui="team-job-toggle">
                <span className="xja-av">
                  <MemberAvatarView avatar={j.memberAvatar} size={24} />
                  {j.status === 'working' && <i className="xja-av-spin" />}
                </span>
                <span className="xja-main">
                  <span className="xja-line">
                    <b>{j.memberName}</b>
                    {j.status === 'working' && <em className="xja-status work">处理中<i /><i /><i /></em>}
                    {j.status === 'done' && <em className="xja-status ok">完成 · {dur.toFixed(1)}s</em>}
                    {j.status === 'error' && <em className="xja-status err">失败</em>}
                  </span>
                  <span className="xja-task ellipsis">{j.task}</span>
                </span>
                {j.status !== 'working' && <Icon name="chevron-down" size={12} />}
              </button>
              {open && j.status !== 'working' && (
                <pre className={`xja-result ${j.status === 'error' ? 'err' : ''}`} data-ui="team-job-result">{j.result || '（无结果）'}</pre>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TeamAssignDialog({ team, onClose, defaultMemberId }: { team: AgentTeam; onClose: () => void; defaultMemberId?: string }) {
  const [memberId, setMemberId] = useState(defaultMemberId || team.members[0]?.id || '');
  const [task, setTask] = useState('');
  const [phase, setPhase] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [result, setResult] = useState('');
  const [err, setErr] = useState('');
  const member = team.members.find((m) => m.id === memberId) ?? team.members[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && phase !== 'working') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, phase]);

  const submit = async () => {
    if (!member || phase === 'working') return;
    const text = task.trim();
    if (!text) return;
    setPhase('working'); setErr(''); setResult('');
    try {
      const r = await runMemberTask(team, member, text);
      setResult(r.text);
      setPhase('done');
    } catch (e: any) {
      setErr(String(e?.message ?? e));
      setPhase('error');
    }
  };

  return (
    <div className="xft-overlay" data-ui="team-assign" onMouseDown={(e) => { if (e.target === e.currentTarget && phase !== 'working') onClose(); }}>
      <div className="xft-modal xja-assign-modal" role="dialog" aria-modal="true" aria-label="派活给团队成员">
        <div className="xft-head">
          <div className="xft-title"><Icon name="send" size={14} /><b>派活</b><span className="faint xft-title-team"><Icon name={team.icon} size={11} sw={1.6} />{team.name}</span></div>
          <button className="btn small ghost" onClick={onClose} disabled={phase === 'working'} aria-label="关闭" data-ui="team-assign-close"><Icon name="x" size={13} /></button>
        </div>
        <div className="xja-assign-body">
          {!team.members.length ? (
            <div className="xft-empty">当前团队还没有下属成员，先点「管理」添加成员、选头像并写明专长。</div>
          ) : (
            <>
              <div className="xja-assign-label">派给谁</div>
              <div className="xja-members">
                {team.members.map((m) => (
                  <button key={m.id} className={`xja-member-pick ${member?.id === m.id ? 'on' : ''}`} disabled={phase === 'working'} onClick={() => setMemberId(m.id)} data-ui="team-assign-member">
                    <MemberAvatarView avatar={m.avatar} size={28} />
                    <span className="xja-mp-info"><b>{m.name}</b><em className="ellipsis">{m.role}</em></span>
                  </button>
                ))}
              </div>
              {member && (
                <div className="xja-assign-skills">
                  {member.skills.length ? member.skills.map((s) => <span key={s} className="xft-tag-pill">{s}</span>) : <span className="faint">通用</span>}
                  <span className="xft-model-tag">{member.model || '跟随当前模型'}</span>
                </div>
              )}
              <div className="xja-assign-label">任务内容</div>
              <textarea
                className="field xja-assign-task"
                rows={3}
                value={task}
                disabled={phase === 'working'}
                onChange={(e) => setTask(e.target.value.slice(0, 4000))}
                placeholder={`告诉「${member?.name || '成员'}」要做什么：目标、输入材料、期望输出格式`}
                data-ui="team-assign-task"
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }}
              />
              {phase === 'working' && (
                <div className="xja-assign-status"><span className="xja-pulse" />{member?.name} 正在处理任务，完成后结果会显示在这里，并记入团队协作动态…</div>
              )}
              {(phase === 'done' || phase === 'error') && (
                <div className="xja-assign-result-wrap">
                  <div className={`xja-assign-status ${phase === 'error' ? 'err' : 'ok'}`}>
                    <Icon name={phase === 'error' ? 'alert' : 'check'} size={12} />{phase === 'error' ? '执行失败' : `${member?.name} 已完成`}
                  </div>
                  <pre className={`xja-result ${phase === 'error' ? 'err' : ''}`} data-ui="team-assign-result">{phase === 'error' ? err : result}</pre>
                </div>
              )}
              <div className="xja-assign-actions">
                {phase === 'done' || phase === 'error' ? (
                  <>
                    <button className="btn small ghost" onClick={() => { setPhase('idle'); setTask(''); setResult(''); setErr(''); }}>再派一个</button>
                    <button className="btn small primary" onClick={onClose} data-ui="team-assign-done">收起</button>
                  </>
                ) : (
                  <>
                    <span className="faint xja-hint">Ctrl+Enter 快速派发</span>
                    <button className="btn small primary" disabled={phase === 'working' || !task.trim() || !member} onClick={() => void submit()} data-ui="team-assign-run">
                      {phase === 'working' ? '执行中…' : '派发任务'}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}