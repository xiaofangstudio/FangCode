// FangCode · 多智能体：子 Agent 卡片树 / 多模型并跑差异对比 / Agent 集群卡片墙
import React, { useMemo, useState } from 'react';
import { useApp, uid } from '../core/store';
import { spawnSubAgents, runMultiModels, runClusterMember } from '../core/engine';
import { unifiedDiff } from '../core/selfmod';
import { SNAPSHOT_MODELS, estimateCost } from '../core/catalog';
import { Icon } from './Icon';

function DiffHighlight({ a, b }: { a: string; b: string }) {
  const d = useMemo(() => unifiedDiff(a, b).split('\n'), [a, b]);
  return (
    <pre className="tool-io" style={{ maxHeight: 220 }}>
      {d.map((l, i) => (
        <div key={i} style={{ background: l.startsWith('+') ? 'rgba(63,125,140,.16)' : l.startsWith('-') ? 'rgba(169,74,69,.12)' : 'transparent', color: l.startsWith('+') ? 'var(--signal)' : l.startsWith('-') ? 'var(--error)' : 'inherit', padding: '0 4px' }}>{l}</div>
      ))}
    </pre>
  );
}

export function AgentsPanel() {
  const subAgents = useApp((s) => s.subAgents);
  const agents = useApp((s) => s.agents);
  const settings = useApp((s) => s.settings);
  const activeModel = useApp((s) => s.activeModel);
  const [multiPrompt, setMultiPrompt] = useState('用三句话介绍 FangCode 的自改能力');
  const [multiN, setMultiN] = useState(2);
  const [multiResults, setMultiResults] = useState<{ model: string; text: string; error?: string }[] | null>(null);
  const [multiOpen, setMultiOpen] = useState(false);
  const [clusterTask, setClusterTask] = useState('帮我看一下当前工作区的风险点');
  const [showAdd, setShowAdd] = useState(false);
  const [newMember, setNewMember] = useState({ name: '', role: '', prompt: '' });

  const alive = subAgents.filter((a) => a.status === 'running').length;
  const multiModels = useMemo(() => Array.from(new Set([activeModel, ...SNAPSHOT_MODELS.map((m) => m.id), 'mock-fang'])).slice(0, 6), [activeModel]);

  const runMulti = async () => {
    if (!multiPrompt.trim()) return;
    const models = Array.from(new Set([activeModel, 'mock-fang', 'deepseek-chat', 'gpt-4o-mini'])).slice(0, Math.max(2, Math.min(4, multiN)));
    setMultiOpen(true); setMultiResults(null);
    useApp.getState().toast(`已开始 ${models.length} 路并跑，预估费用约 ¥${(estimateCost(activeModel, 400, 400) * models.length).toFixed(4)}（成本翻倍是明账）`, 'info');
    const r = await runMultiModels(multiPrompt, models);
    setMultiResults(r);
  };

  const addMember = () => {
    if (!newMember.name.trim()) { useApp.getState().toast('先填成员名字', 'warn'); return; }
    if (agents.length >= settings.clusterMax) { useApp.getState().toast(`集群成员已达上限 ${settings.clusterMax}`, 'warn'); return; }
    useApp.getState().setAgents([...agents, { id: uid('a_'), name: newMember.name.trim(), role: newMember.role || '自定义成员', prompt: newMember.prompt || '按职责完成分派任务，结论先行。', model: 'mock-fang', tools: ['fs_read', 'fs_list'], budgetPerTask: 4000, budgetPerDay: 20000, trigger: 'manual', status: 'idle', spentToday: 0 }]);
    setNewMember({ name: '', role: '', prompt: '' }); setShowAdd(false);
    useApp.getState().pushAudit({ kind: 'selfmod', actor: '用户', summary: `新增集群成员：${newMember.name}`, approved: true });
  };

  return (
    <div className="col" style={{ gap: 8 }} data-ui="agents-panel">
      <div className="section-label">子 Agent</div>
      <div className="faint" style={{ fontSize: 11 }}>上限：并发 {alive}/{settings.subAgentMaxAlive} · 累计 {subAgents.length}/{settings.subAgentMaxTotal} · 嵌套深度 {settings.subAgentDepth} · 预算 {settings.subAgentBudgetPct}% </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn small primary" onClick={() => void spawnSubAgents('探索当前工作区')}><Icon name="git-branch" size={13} />派生 2 个探索子 Agent</button>
        <button className="btn small" onClick={() => useApp.getState().clearSubAgents()}>清空回收</button>
      </div>
      {subAgents.length === 0 && <div className="faint" style={{ fontSize: 12 }}>还没有子 Agent</div>}
      <div className="col" style={{ gap: 6 }}>
        {subAgents.map((a) => (
          <div key={a.id} className="agent-card nested" data-ui="subagent-card">
            <div className="agent-head">
              <span className="msg-avatar" style={{ width: 18, height: 18, fontSize: 10 }}>子</span>
              <span>{a.name}</span>
              <span className={`agent-status ${a.status}`}>{a.status === 'running' ? '运行中' : a.status === 'done' ? '已回收' : '失败'}</span>
              <span className="grow" />
              <span className="faint mono" style={{ fontWeight: 400 }}>{a.tokens} tok</span>
            </div>
            <div className="faint" style={{ fontSize: 11, margin: '3px 0 0 24px' }}>{a.role}</div>
            {a.result && <div style={{ fontSize: 12, margin: '4px 0 0 24px', color: 'var(--g-200)' }}>{a.result}</div>}
          </div>
        ))}
      </div>

      <div className="section-label">多模型并跑</div>
      <textarea className="field" rows={2} value={multiPrompt} onChange={(e) => setMultiPrompt(e.target.value)} placeholder="同一任务派给多个模型同时跑…" />
      <div className="row">
        <span className="faint" style={{ fontSize: 11 }}>路数</span>
        <div className="seg">{[2, 3, 4].map((n) => <button key={n} className={multiN === n ? 'on' : ''} onClick={() => setMultiN(n)}>{n}</button>)}</div>
        <span className="grow" />
        <button className="btn small primary" onClick={() => void runMulti()}><Icon name="columns" size={13} />并排跑</button>
      </div>
      <div className="faint" style={{ fontSize: 11 }}>预估 ¥{(estimateCost(activeModel, 400, 400) * multiN).toFixed(4)}</div>
      {multiOpen && (
        <div className="col" style={{ gap: 6 }}>
          {!multiResults && <div className="skeleton" style={{ height: 64 }} />}
          {multiResults?.map((r, i) => (
            <div key={r.model + i} className="card sunken" style={{ padding: 8 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="card-title" style={{ fontSize: 12 }}>{r.model}</span>
                <span className="tag">{r.text ? r.text.length + ' 字' : '无输出'}</span>
              </div>
              {r.error ? <div className="msg-error">{r.error}</div> : i === 0 ? <div className="selectable" style={{ fontSize: 12, whiteSpace: 'pre-wrap', marginTop: 4 }}>{r.text}</div> : (
                <>
                  <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>差异对比（相对第 1 路）</div>
                  <DiffHighlight a={multiResults![0].text} b={r.text} />
                </>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="section-label">Agent 集群 · 上限 {settings.clusterMax} · 单轮 {settings.clusterActivePerTurn}</div>
      <textarea className="field" rows={2} value={clusterTask} onChange={(e) => setClusterTask(e.target.value)} placeholder="给成员分派任务…" />
      <div className="cluster-wall">
        {agents.map((m) => (
          <div key={m.id} className="agent-card" data-ui="cluster-member">
            <div className="row" style={{ gap: 6 }}>
              <span className="avatar-circle" style={{ width: 26, height: 26, fontSize: 11, fontWeight: 700, color: 'var(--g-300)' }}>{m.name.slice(0, 1)}</span>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 4 }}><b style={{ fontSize: 12, color: 'var(--g-050)' }}>{m.name}</b><span className={`agent-status ${m.status}`}>{m.status === 'idle' ? '空闲' : m.status === 'working' ? '处理中' : '待确认'}</span></div>
                <div className="faint" style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.role}</div>
              </div>
            </div>
            <div className="faint" style={{ fontSize: 10.5, marginTop: 4 }}>{m.model} · {m.trigger === 'auto' ? '自动调度' : '仅手动 @'} · {m.spentToday}/{m.budgetPerDay} tok</div>
            <button className="btn small" style={{ marginTop: 6, width: '100%' }} onClick={() => void runClusterMember(m.id, clusterTask)} disabled={m.status === 'working'}><Icon name="play" size={11} />@{m.name} 执行</button>
          </div>
        ))}
      </div>
      <button className="btn small" onClick={() => setShowAdd(!showAdd)}><Icon name="plus" size={12} />新增成员（{agents.length}/{settings.clusterMax}）</button>
      {showAdd && (
        <div className="col" style={{ gap: 5 }}>
          <input className="field" placeholder="名字" value={newMember.name} onChange={(e) => setNewMember({ ...newMember, name: e.target.value })} />
          <input className="field" placeholder="角色一句话（如：前端样式专家）" value={newMember.role} onChange={(e) => setNewMember({ ...newMember, role: e.target.value })} />
          <textarea className="field" rows={2} placeholder="专属提示词（persona + 职责边界 + 输出格式）" value={newMember.prompt} onChange={(e) => setNewMember({ ...newMember, prompt: e.target.value })} />
          <button className="btn small primary" onClick={addMember}>加入集群</button>
        </div>
      )}
    </div>
  );
}