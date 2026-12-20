// FangCode · Agent Team 独立工作台：名册 / 一键点名 / 集群并跑 / 协作动态 / 团队管理
import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../core/store';
import { useTeam, type TeamMember } from '../core/team';
import { useXiaofang } from '../core/xiaofang';
import { runMemberTask } from '../core/teamRun';
import { MemberAvatarView, TeamIconView, TeamManager } from './TeamManager';
import { TeamActivity, TeamAssignDialog } from './TeamActivity';
import { Icon } from './Icon';

interface ParallelResult {
  memberId: string;
  name: string;
  avatar: TeamMember['avatar'];
  status: 'working' | 'done' | 'error';
  text: string;
}

export function TeamHub() {
  const teams = useTeam((s) => s.teams);
  const activeTeamId = useTeam((s) => s.activeTeamId);
  const setActiveTeam = useTeam((s) => s.setActiveTeam);
  const collab = useTeam((s) => s.collab);
  const setCollab = useTeam((s) => s.setCollab);
  const jobs = useTeam((s) => s.jobs);
  const active = teams.find((t) => t.id === activeTeamId) ?? teams[0];
  const [manageOpen, setManageOpen] = useState(() => {
    // 从小方「管理团队」入口进入时直接落在管理页（不是弹窗）
    try {
      if (sessionStorage.getItem('fc:team:manage') === '1') { sessionStorage.removeItem('fc:team:manage'); return true; }
    } catch { /* ignore */ }
    return false;
  });
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignMemberId, setAssignMemberId] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(active?.members.map((m) => m.id) ?? []));
  const [task, setTask] = useState('');
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<ParallelResult[]>([]);

  // 切换团队时重置并跑状态；成员列表变化时剔除已删除成员
  const memberIds = active?.members.map((m) => m.id).join(',') ?? '';
  useEffect(() => {
    setSelected(new Set(active?.members.map((m) => m.id) ?? []));
    setResults([]);
    setTask('');
  }, [active?.id]);
  useEffect(() => {
    const ids = new Set(active?.members.map((m) => m.id) ?? []);
    setSelected((prev) => new Set([...prev].filter((id) => ids.has(id))));
  }, [memberIds]);

  const teamJobs = useMemo(() => jobs.filter((j) => j.teamId === active?.id), [jobs, active?.id]);
  const workingIds = useMemo(() => new Set(teamJobs.filter((j) => j.status === 'working').map((j) => j.memberId)), [teamJobs]);
  if (!active) return null;
  if (manageOpen) return <TeamManager page onClose={() => setManageOpen(false)} />;

  const mention = (m: TeamMember) => {
    useXiaofang.getState().setDraft(`@${m.name} `);
    useApp.getState().setXiaofangOpen(true);
    window.setTimeout(() => window.dispatchEvent(new Event('fc:composer-focus')), 80);
  };

  const togglePick = (id: string) => {
    if (running) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const picked = active.members.filter((m) => selected.has(m.id));

  const runParallel = async () => {
    const text = task.trim();
    if (!text || !picked.length || running) return;
    setRunning(true);
    setResults(picked.map((m) => ({ memberId: m.id, name: m.name, avatar: m.avatar, status: 'working', text: '' })));
    const settled = await Promise.allSettled(picked.map((m) => runMemberTask(active, m, text)));
    setResults(settled.map((s, i) => {
      const m = picked[i];
      return s.status === 'fulfilled'
        ? { memberId: m.id, name: m.name, avatar: m.avatar, status: 'done', text: s.value.text }
        : { memberId: m.id, name: m.name, avatar: m.avatar, status: 'error', text: String((s.reason as any)?.message ?? s.reason ?? '执行失败') };
    }));
    setRunning(false);
    useApp.getState().toast(`集群并跑完成：${picked.length} 位成员已返回结果`, 'ok');
  };

  const doneCount = results.filter((r) => r.status === 'done').length;

  return (
    <main className="main tmh-main" data-ui="team-hub">
      <div className="tmh-scroll">
        <div className="tmh-wrap">
          <div className="tmh-top">
            <div className="tmh-tabs" data-ui="team-hub-tabs">
              {teams.map((t) => (
                <button key={t.id} className={`tmh-tab ${t.id === active.id ? 'on' : ''}`} onClick={() => setActiveTeam(t.id)} data-ui="team-hub-tab">
                  <TeamIconView team={t} size={24} />
                  <span><b>{t.name}</b><em>{t.members.length} 人</em></span>
                </button>
              ))}
            </div>
            <div className="tmh-actions">
              <button className="btn small" onClick={() => setManageOpen(true)} data-ui="team-hub-manage"><Icon name="edit" size={12} />管理团队</button>
              <button className="btn small primary" onClick={() => { useApp.getState().setXiaofangOpen(true); }} data-ui="team-hub-xiaofang"><Icon name="circle-dot" size={12} />打开小方</button>
              <button className="btn small ghost" onClick={() => window.dispatchEvent(new Event('fc:open-remote'))} data-ui="team-hub-remote"><Icon name="smartphone" size={12} />手机配对</button>
            </div>
          </div>

          <section className="tmh-hero" data-ui="team-hub-hero">
            <div className="tmh-hero-main">
              <TeamIconView team={active} size={46} />
              <div className="tmh-hero-info">
                <div className="tmh-hero-title"><h2>{active.name}</h2><span className="tag">{active.members.length} 名成员</span>{workingIds.size > 0 && <span className="tag ok tmh-live"><i />{workingIds.size} 人干活中</span>}</div>
                <p>{active.description || '自定义团队'}</p>
                {active.directive && <p className="tmh-directive">{active.directive}</p>}
              </div>
            </div>
            <div className="tmh-hero-side">
              <div className="tmh-stat"><b>{active.members.length}</b><span>成员</span></div>
              <div className="tmh-stat"><b>{workingIds.size}</b><span>干活中</span></div>
              <div className="tmh-stat"><b>{teamJobs.length}</b><span>协作记录</span></div>
              <button className={`xft-collab tmh-collab ${collab ? 'on' : ''}`} onClick={() => setCollab(!collab)} aria-pressed={collab} data-ui="team-hub-collab">
                <span className="xft-sw"><i /></span>{collab ? '团队协作 · 开' : '单干模式'}
              </button>
            </div>
          </section>

          <section className="tmh-section" data-ui="team-hub-roster">
            <div className="tmh-sec-head">
              <div className="tmh-sec-title"><Icon name="agents" size={14} /><b>团队成员</b><span>在小方输入框打 @ 或点「点名」可直接叫某位成员；点「派活」单独下任务。</span></div>
              <div className="tmh-sec-actions">
                <button className="btn small" onClick={() => { setAssignMemberId(undefined); setAssignOpen(true); }} disabled={!active.members.length} data-ui="team-hub-assign"><Icon name="send" size={11} />派活</button>
                <button className="btn small" onClick={() => setManageOpen(true)}><Icon name="plus" size={12} />添加 / 编辑成员</button>
              </div>
            </div>
            {active.members.length === 0 ? (
              <div className="xft-empty tmh-empty">
                当前团队还没有成员。点「添加 / 编辑成员」招人：设置头像图标、职位、专长、职责提示词与可选模型。
                <div><button className="btn small primary" onClick={() => setManageOpen(true)}><Icon name="plus" size={12} />添加成员</button></div>
              </div>
            ) : (
              <div className="tmh-members">
                {active.members.map((m) => {
                  const working = workingIds.has(m.id);
                  return (
                    <div key={m.id} className={`tmh-member ${working ? 'working' : ''}`} data-ui="team-hub-member">
                      <div className="tmh-member-head">
                        <span className="tmh-member-av">
                          <MemberAvatarView avatar={m.avatar} size={38} />
                          {working && <i className="tmh-av-live" />}
                        </span>
                        <div className="tmh-member-id">
                          <b>{m.name}</b>
                          <span>{m.role || '成员'}</span>
                        </div>
                        <span className={`tag ${working ? 'ok' : ''}`}>{working ? '干活中' : '待命'}</span>
                      </div>
                      <div className="xft-tags tmh-member-tags">
                        {m.skills.length ? m.skills.slice(0, 6).map((s) => <em key={s}>{s}</em>) : <em>通用</em>}
                        <span className="xft-model-tag">{m.model || '跟随当前模型'}</span>
                      </div>
                      <div className="tmh-member-actions">
                        <button className="btn small" onClick={() => mention(m)} data-ui="team-hub-mention"><Icon name="at-sign" size={12} />点名</button>
                        <button className="btn small primary" onClick={() => { setAssignMemberId(m.id); setAssignOpen(true); }} data-ui="team-hub-member-assign"><Icon name="send" size={11} />派活</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="tmh-section tmh-cluster" data-ui="team-hub-cluster">
            <div className="tmh-sec-head">
              <div className="tmh-sec-title"><Icon name="git-branch" size={14} /><b>集群并跑</b><span>同一项任务同时派给多位成员各自独立完成，结果并排对比，全部记入协作动态。</span></div>
            </div>
            {active.members.length === 0 ? (
              <div className="xft-empty">先给团队招人，再开启集群并跑。</div>
            ) : (
              <>
                <div className="tmh-pick-row">
                  <span className="faint">参与成员</span>
                  {active.members.map((m) => (
                    <button key={m.id} className={`tmh-pick ${selected.has(m.id) ? 'on' : ''}`} onClick={() => togglePick(m.id)} disabled={running} aria-pressed={selected.has(m.id)} data-ui="team-hub-pick">
                      <MemberAvatarView avatar={m.avatar} size={20} />{m.name}
                    </button>
                  ))}
                  <span className="grow" />
                  <span className="faint">已选 {picked.length} 人</span>
                </div>
                <div className="tmh-task-row">
                  <textarea className="field tmh-task" rows={2} value={task} disabled={running} onChange={(e) => setTask(e.target.value.slice(0, 4000))} placeholder="写下要并跑的任务：目标、输入材料、期望输出格式…" data-ui="team-hub-task" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void runParallel(); } }} />
                  <button className="btn primary tmh-run" disabled={running || !task.trim() || !picked.length} onClick={() => void runParallel()} data-ui="team-hub-run">
                    <Icon name={running ? 'activity' : 'git-branch'} size={13} />{running ? `并跑中 ${doneCount}/${picked.length}` : `并跑 ${picked.length || ''} 人`}
                  </button>
                </div>
                {results.length > 0 && (
                  <div className="tmh-results" data-ui="team-hub-results">
                    {results.map((r) => (
                      <div key={r.memberId} className={`tmh-result ${r.status}`} data-ui="team-hub-result">
                        <div className="tmh-result-head">
                          <MemberAvatarView avatar={r.avatar} size={24} />
                          <b>{r.name}</b>
                          {r.status === 'working' ? <em className="xja-status work">处理中<i /><i /><i /></em> : r.status === 'done' ? <em className="xja-status ok">完成</em> : <em className="xja-status err">失败</em>}
                        </div>
                        {r.status === 'working'
                          ? <div className="skeleton" style={{ height: 64 }} />
                          : <pre className={`tmh-result-text ${r.status === 'error' ? 'err' : ''}`}>{r.text || '（无结果）'}</pre>}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>

          <section className="tmh-section" data-ui="team-hub-activity">
            <div className="tmh-sec-head">
              <div className="tmh-sec-title"><Icon name="activity" size={14} /><b>协作动态</b><span>团队成员最近的工作记录与结果。</span></div>
            </div>
            {teamJobs.length ? <TeamActivity teamId={active.id} /> : <div className="xft-empty">还没有协作动态。让成员在这种工作台或小方里接个活试试。</div>}
          </section>
        </div>
      </div>
      {assignOpen && <TeamAssignDialog team={active} defaultMemberId={assignMemberId} onClose={() => setAssignOpen(false)} />}
    </main>
  );
}