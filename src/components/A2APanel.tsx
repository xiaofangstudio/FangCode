// FangCode · A2A 协作面板：AgentCard 发现、派发任务、任务时间线、外部 AgentCard 导入与协议自检
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { listAgentCards, sendA2ATask, importAgentCardJSON, removeExternalAgent, handleA2ARpc, type AgentCard } from '../core/a2a';
import { Icon } from './Icon';

const STATE_LABEL: Record<string, string> = { submitted: '已提交', working: '执行中', completed: '已完成', failed: '失败', canceled: '已取消' };
const fmtTime = (ts: number) => { const d = new Date(ts); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

export function A2APanel() {
  const tasks = useApp((s) => s.a2aTasks);
  const messages = useApp((s) => s.a2aMessages);
  const agents = useApp((s) => s.agents);
  const [tick, setTick] = useState(0);
  const [target, setTarget] = useState('');
  const [skill, setSkill] = useState('');
  const [text, setText] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [cardView, setCardView] = useState<AgentCard | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [showMsg, setShowMsg] = useState(false);
  const [paramShown, setParamShown] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener('fangcode:a2a:agents', on);
    return () => window.removeEventListener('fangcode:a2a:agents', on);
  }, []);
  const cards = useMemo(() => listAgentCards(), [tick, agents]);
  const cur = cards.find((c) => c.url === target) ?? cards[0];
  useEffect(() => { if (!cur && cards.length) setTarget(cards[0].url); }, [cards.length]);
  const activeSkill = cur?.skills.find((s) => s.id === skill) ?? cur?.skills[0];

  const send = async () => {
    const body = text.trim();
    if (!body || !cur) return;
    if (useApp.getState().runningSessionId) { useApp.getState().toast('主对话正在运行，等它结束再派 A2A 任务', 'warn'); return; }
    setText('');
    try {
      await sendA2ATask(cur.url, body, { skill: activeSkill?.id, blocking: false, from: '用户' });
      useApp.getState().toast(`A2A 任务已派给「${cur.name}」`, 'ok');
    } catch (e: any) { useApp.getState().toast(`派发失败：${e?.message ?? e}`, 'error'); }
  };
  const cancel = async (id: string) => { await handleA2ARpc({ jsonrpc: '2.0', id: 'c', method: 'tasks/cancel', params: { id } }); };
  const doImport = () => {
    try { const c = importAgentCardJSON(importText.trim()); setImportText(''); setImportOpen(false); setTarget(c.url); useApp.getState().toast(`已导入外部 Agent：${c.name}`, 'ok'); }
    catch (e: any) { useApp.getState().toast(`导入失败：${e?.message ?? e}`, 'error'); }
  };

  return (
    <div className="a2a-panel" data-ui="a2a-panel">
      <div className="a2a-sec-head"><b>Agent 发现</b><span className="tag">{cards.length} 个</span><span className="grow" /><button className="btn small ghost" onClick={() => setImportOpen((v) => !v)}><Icon name="plus" size={12} />导入 AgentCard</button></div>
      {importOpen && (
        <div className="a2a-import">
          <textarea value={importText} onChange={(e) => setImportText(e.target.value)} placeholder='粘贴标准 A2A AgentCard JSON，例如 {"name":"外部助手","url":"http://127.0.0.1:9999/a2a","skills":[{"id":"chat","name":"对话","description":"..."}]}' rows={4} />
          <div className="row"><button className="btn small primary" disabled={!importText.trim()} onClick={doImport}>注册</button><button className="btn small ghost" onClick={() => setImportOpen(false)}>取消</button><span className="grow" /><span className="tp-note">协议版本 {cards[0]?.version ?? '0.3.0'} · JSON-RPC 2.0</span></div>
        </div>
      )}
      <div className="a2a-cards">
        {cards.map((c) => {
          const kind = c.x_fangcode?.kind ?? 'external';
          const tCount = tasks.filter((t) => t.to === c.name).length;
          return (
            <div key={c.url} className={`a2a-card ${cur?.url === c.url ? 'active' : ''}`} onClick={() => { setTarget(c.url); setSkill(''); }}>
              <div className="a2a-card-top">
                <span className={`a2a-av ${kind}`}><Icon name={kind === 'main' ? 'circle-dot' : kind === 'member' ? 'agents' : 'globe'} size={13} /></span>
                <b className="ellipsis">{c.name}</b>
                <span className={`tag ${kind}`}>{kind === 'main' ? '总控' : kind === 'member' ? '集群成员' : '外部'}</span>
                <span className="grow" />
                {tCount > 0 && <span className="a2a-count">{tCount} 任务</span>}
              </div>
              <div className="a2a-card-desc">{c.description}</div>
              <div className="a2a-card-foot"><code>{c.url}</code><span className="grow" /><button className="btn tiny ghost" data-tip="查看 AgentCard" onClick={(e) => { e.stopPropagation(); setCardView(c); }}>卡片</button>{kind === 'external' && <button className="btn tiny ghost" data-tip="移除" onClick={(e) => { e.stopPropagation(); removeExternalAgent(c.url); setTick((t) => t + 1); }}><Icon name="trash" size={11} /></button>}</div>
            </div>
          );
        })}
      </div>

      <div className="a2a-sec-head" style={{ marginTop: 10 }}><b>派发任务</b><span className="tag">message/send</span></div>
      <div className="a2a-compose">
        <div className="a2a-to"><span>目标</span><b className="ellipsis">{cur?.name ?? '—'}</b><span className="grow" />{cur && cur.skills.length > 0 && <select value={activeSkill?.id ?? ''} onChange={(e) => setSkill(e.target.value)}>{cur.skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</div>
        <textarea ref={taRef} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void send(); } }} placeholder={`给「${cur?.name ?? 'Agent'}」派任务：写清目标、输入与期望输出。Ctrl+Enter 发送`} rows={3} />
        <div className="row"><button className="btn small primary" disabled={!text.trim() || !cur} onClick={() => void send()}><Icon name="send" size={12} />派发（后台执行）</button><span className="grow" /><span className="tp-note">结果自动落到下方任务</span></div>
      </div>

      <div className="a2a-sec-head" style={{ marginTop: 12 }}><b>任务</b><span className="tag">{tasks.length}</span><span className="grow" /><button className="btn tiny ghost" onClick={() => setShowMsg((v) => !v)}>{showMsg ? '隐藏' : '查看'}消息总线 {messages.length}</button>{tasks.length > 0 && <button className="btn tiny ghost" onClick={() => { if (window.confirm('清空全部 A2A 任务与消息记录？')) useApp.getState().clearA2ATasks(); }}>清空</button>}</div>
      {showMsg && (
        <div className="a2a-msgs">
          {messages.slice(-30).map((m) => (
            <div key={m.id} className={`a2a-msg ${m.role}`}><span className="a2a-msg-route">{m.from} → {m.to}</span><span className="a2a-msg-time">{fmtTime(m.ts)}</span><div className="a2a-msg-body">{m.parts.map((p) => p.text).join(' ').slice(0, 400)}</div></div>
          ))}
          {messages.length === 0 && <div className="tp-note">暂无消息</div>}
        </div>
      )}
      <div className="a2a-tasks">
        {tasks.length === 0 && <div className="a2a-empty"><Icon name="agents" size={20} /><span>还没有 A2A 任务。在「小方」里说“让小方和成员协作完成…”或在这里直接派发。</span></div>}
        {tasks.map((t) => (
          <div key={t.id} className={`a2a-task ${t.state} ${sel === t.id ? 'active' : ''}`} onClick={() => setSel(sel === t.id ? null : t.id)}>
            <div className="a2a-task-top">
              <span className={`a2a-state ${t.state}`}><i />{STATE_LABEL[t.state] ?? t.state}</span>
              <span className="a2a-route ellipsis">{t.from} → {t.to}</span>
              <span className="grow" />
              <span className="a2a-time">{fmtTime(t.createdAt)}</span>
              {(t.state === 'submitted' || t.state === 'working') && <button className="btn tiny ghost" data-tip="取消任务" onClick={(e) => { e.stopPropagation(); void cancel(t.id); }}><Icon name="stop" size={10} /></button>}
            </div>
            <div className="a2a-task-prompt">{t.prompt}</div>
            {sel === t.id && (
              <div className="a2a-task-detail" onClick={(e) => e.stopPropagation()}>
                {t.skill && <div className="tp-note">skill: {t.skill}</div>}
                <div className="tp-note">taskId: {t.id}{t.tokens ? ` · ${t.tokens} tokens` : ''}</div>
                {t.state === 'completed' && <div className="a2a-result">{t.result}</div>}
                {t.state === 'failed' && <div className="a2a-error">{t.error || '执行失败'}</div>}
                {(t.state === 'submitted' || t.state === 'working') && <div className="tp-note">等待返回中…结果会自动写入任务。</div>}
                {t.result && <div className="row"><button className="btn tiny ghost" onClick={() => { void navigator.clipboard?.writeText(t.result || ''); useApp.getState().toast('已复制结果', 'ok'); }}><Icon name="copy" size={11} />复制结果</button></div>}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="a2a-proto">
        <button className="a2a-proto-toggle" onClick={() => setParamShown((v) => !v)}><Icon name={paramShown ? 'chevron-down' : 'chevron-right'} size={11} />协议方法：agent/getCard · message/send · tasks/get · tasks/cancel（JSON-RPC 2.0，A2A {cards[0]?.version ?? '0.3.0'}）</button>
        {paramShown && <pre className="tool-io">{`// 示例：向本机总控派发\n{"jsonrpc":"2.0","id":"1","method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"m1","parts":[{"type":"text","text":"帮我整理这份数据"}]},"metadata":{"to":"a2a://local/xiaofang"},"configuration":{"blocking":false}}}\n\n// 查询任务\n{"jsonrpc":"2.0","id":"2","method":"tasks/get","params":{"id":"task_..."}}\n\n// 本机 AgentCard 发现\n{"jsonrpc":"2.0","id":"3","method":"agent/getCard","params":{"agentId":"xiaofang"}}`}</pre>}
      </div>

      {cardView && (
        <div className="a2a-modal" onClick={() => setCardView(null)}>
          <div className="a2a-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="row"><b className="ellipsis">{cardView.name} · AgentCard</b><span className="grow" /><button className="btn small ghost" onClick={() => { void navigator.clipboard?.writeText(JSON.stringify(cardView, null, 2)); useApp.getState().toast('AgentCard 已复制', 'ok'); }}><Icon name="copy" size={12} />复制</button><button className="btn small ghost" onClick={() => setCardView(null)}><Icon name="x" size={12} /></button></div>
            <pre className="tool-io">{JSON.stringify(cardView, null, 2)}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
