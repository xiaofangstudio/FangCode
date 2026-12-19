// FangCode · 右栏：自省（真实运行时读数）/ 自改（提案→diff→应用→回滚）/ 审计 / 产物
import React, { useMemo, useState } from 'react';
import { useApp } from '../core/store';
import { TOOL_MAP } from '../core/tools';
import { applySnapshot, rollbackSnapshot, proposeSelfMod } from '../core/selfmod';
import { Icon } from './Icon';
import { ArtifactView } from './ArtifactView';
import { useWorkspace } from '../core/workspace';

function IntrospectTab() {
  const [out, setOut] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const model = useApp((s) => s.activeModel);
  const balance = useApp((s) => s.balance);
  const settings = useApp((s) => s.settings);
  const auditCount = useApp((s) => s.audit.length);
  const tools = ['self_model', 'self_balance', 'self_tools', 'self_settings', 'self_ui_tree', 'self_tokens', 'self_icons', 'self_plugins', 'self_skills', 'self_agents', 'self_heatmap'];
  const labels: Record<string, string> = { 'self_model': '模型', 'self_balance': '余额', 'self_tools': '工具', 'self_settings': '设置', 'self_ui_tree': '界面树', 'self_tokens': '令牌', 'self_icons': '图标', 'self_plugins': '插件', 'self_skills': '技能', 'self_agents': '集群', 'self_heatmap': '热力图' };
  const run = async (name: string) => {
    setBusy(name);
    const def = TOOL_MAP[name];
    const r = await def.run({}, { sessionId: 'introspect', readFiles: new Map(), searchedSymbols: new Set() });
    let content = r.content;
    try { content = JSON.stringify(JSON.parse(content), null, 2); } catch { /* keep */ }
    setOut((p) => ({ ...p, [name]: content.length > 6000 ? content.slice(0, 6000) + '\n…（截断）' : content }));
    setBusy(null);
    useApp.getState().pushAudit({ kind: 'tool', actor: '用户', summary: `自省读取 ${name}` });
  };
  return (
    <div className="col" style={{ gap: 8 }} data-ui="introspect-tab">
      <div className="card">
        <div className="card-title"><Icon name="circle-dot" size={14} />运行时实时读数</div>
        <div className="kv"><span className="k">模型</span><span className="v">{model}</span></div>
        <div className="kv"><span className="k">余额</span><span className="v">{balance.state === 'ok' ? balance.amount : balance.state === 'loading' ? '读取中…' : '不可读'}</span></div>
        <div className="kv"><span className="k">自省级别</span><span className="v">{{ readonly: '只读感应', propose: '提案修改', direct: '直接修改' }[settings.introspectLevel]}</span></div>
        <div className="kv"><span className="k">自改权限</span><span className="v">{{ readonly: '只读感应', propose: '提案修改', direct: '直接修改' }[settings.selfModPermission]}</span></div>
        <div className="kv"><span className="k">本地审计</span><span className="v">{auditCount} 条</span></div>
      </div>
      <div className="faint" style={{ fontSize: 11 }}>点一下读取：</div>
      <div className="row wrap" style={{ gap: 4 }}>
        {tools.map((t) => (
          <button key={t} className="chip" onClick={() => void run(t)} disabled={busy === t}>
            <Icon name={busy === t ? 'refresh' : 'eye'} size={11} />{labels[t]}
          </button>
        ))}
      </div>
      {Object.entries(out).map(([k, v]) => (
        <div key={k}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 3 }}>
            <span className="card-title" style={{ fontSize: 12 }}>{k}</span>
            <button className="btn small ghost" onClick={() => navigator.clipboard?.writeText(v).then(() => useApp.getState().toast('已复制到剪贴板', 'ok')).catch(() => useApp.getState().toast('剪贴板不可用', 'warn'))}><Icon name="copy" size={12} />复制</button>
          </div>
          <pre className="tool-io" style={{ maxHeight: 200 }}>{v}</pre>
        </div>
      ))}
      {Object.keys(out).length === 0 && <div className="empty"><Icon name="eye" size={26} /><div>尚未读取</div></div>}
    </div>
  );
}

function SelfModTab() {
  const snapshots = useApp((s) => s.snapshots);
  const perm = useApp((s) => s.settings.selfModPermission);
  const [open, setOpen] = useState<string | null>(null);
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const pending = snapshots.filter((s) => !s.applied && !s.rolledBack && !rejected.has(s.id));
  const runPreset = (req: Parameters<typeof proposeSelfMod>[0]) => {
    const r = proposeSelfMod(req, '用户');
    useApp.getState().toast(r.message, r.ok ? (r.status === 'applied' ? 'ok' : 'info') : 'warn');
  };

  return (
    <div className="col" style={{ gap: 8 }} data-ui="selfmod-tab">
      <div className="card">
        <div className="card-title"><Icon name="shield" size={14} />自改权限</div>
        <div className="seg" style={{ marginTop: 6, width: '100%' }}>
          {([['readonly', '只读感应'], ['propose', '提案修改'], ['direct', '直接修改']] as const).map(([v, l]) => (
            <button key={v} className={perm === v ? 'on' : ''} style={{ flex: 1 }} onClick={() => useApp.getState().setSettings({ selfModPermission: v })}>{l}</button>
          ))}
        </div>
        <div className="faint" style={{ fontSize: 11, marginTop: 5 }}>每次修改生成 diff 快照，可逐条回滚；内核级改动需二次确认。</div>
      </div>
      <div className="row wrap" style={{ gap: 4 }}>
        <button className="btn small" onClick={() => { const l = useApp.getState().layout; runPreset({ kind: 'layout', title: l.rightVisible ? '收起右栏' : '展开右栏', payload: { rightVisible: !l.rightVisible } }); }}>{useApp.getState().layout.rightVisible ? '收起右栏' : '展开右栏'}</button>
        <button className="btn small" onClick={() => { const l = useApp.getState().layout; runPreset({ kind: 'layout', title: l.leftVisible ? '收起左栏' : '展开左栏', payload: { leftVisible: !l.leftVisible } }); }}>{useApp.getState().layout.leftVisible ? '收起左栏' : '展开左栏'}</button>
        <button className="btn small" onClick={() => runPreset({ kind: 'tokens', title: '主色加深一档', payload: { signal: '#2f6573' } })}>主色加深</button>
        <button className="btn small" onClick={() => runPreset({ kind: 'tokens', title: '主色改暖', payload: { signal: '#9a6b3f' } })}>主色改暖</button>
      </div>

      {snapshots.length === 0 && <div className="empty"><Icon name="palette" size={26} /><div>还没有自改提案</div></div>}
      {snapshots.map((s) => {
        const isRejected = rejected.has(s.id);
        const status = isRejected ? '已拒绝' : s.rolledBack ? '已回滚' : s.applied ? '已应用' : '待确认';
        const cls = isRejected || s.rolledBack ? '' : s.applied ? 'ok' : 'warn';
        return (
          <div key={s.id} className={`card ${!s.applied && !isRejected ? 'float' : ''}`} style={{ padding: 10 }} data-ui="selfmod-card">
            <div className="row" style={{ gap: 6 }}>
              <span className="tag">{({ layout: '布局', tokens: '样式', icon: '图标', prompt: '提示词', kernel: '内核', plugin: '插件', tool: '工具', skill: '技能' } as any)[s.kind] ?? s.kind}</span>
              <b style={{ fontSize: 12.5, color: 'var(--g-050)' }} className="grow">{s.title}</b>
              <span className={`tag ${cls}`}>{status}</span>
            </div>
            <div className="faint" style={{ fontSize: 11, marginTop: 3 }}>{s.actor} · {new Date(s.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} {s.requiresConfirm ? ' · 需二次确认' : ''}</div>
            <button className="btn small ghost" style={{ marginTop: 4, paddingLeft: 0 }} onClick={() => setOpen(open === s.id ? null : s.id)}><Icon name={open === s.id ? 'chevron-down' : 'chevron-right'} size={12} />{open === s.id ? '收起 diff' : '查看 diff'}</button>
            {open === s.id && (
              <div className="diff-block" style={{ marginTop: 4, maxHeight: 220, overflow: 'auto' }}>
                {s.diff.split('\n').map((l, i) => (
                  <div key={i} className={`diff-line ${l.startsWith('+ ') ? 'add' : l.startsWith('- ') ? 'del' : ''}`} style={{ animationDelay: `${Math.min(i, 30) * 40}ms` }}><span>{l}</span></div>
                ))}
              </div>
            )}
            {!s.applied && !isRejected && !s.rolledBack && (
              <div className="row" style={{ marginTop: 6 }}>
                <button className="btn small primary" onClick={() => { const need = s.requiresConfirm; const doApply = () => { if (applySnapshot(s.id)) { useApp.getState().toast(`已应用：${s.title}`, 'ok'); } }; if (need) { useApp.getState().setConfirm({ title: '二次确认：内核级改动', body: `即将应用「${s.title}」。这会改动内核参数，需要你确认。应用后可在本面板一键回滚。`, onOk: doApply }); } else doApply(); }}><Icon name="check" size={12} />应用</button>
                <button className="btn small" onClick={() => { setRejected((p) => new Set(p).add(s.id)); useApp.getState().pushAudit({ kind: 'selfmod', actor: '用户', summary: `拒绝自改：${s.title}`, approved: false }); }}>拒绝</button>
              </div>
            )}
            {s.applied && !s.rolledBack && (
              <div className="row" style={{ marginTop: 6 }}>
                <button className="btn small" onClick={() => { if (rollbackSnapshot(s.id)) useApp.getState().toast(`已回滚：${s.title}`, 'ok'); }}><Icon name="rotate-ccw" size={12} />回滚</button>
              </div>
            )}
            {s.rolledBack && <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>已回滚到修改前状态</div>}
          </div>
        );
      })}
      {pending.length > 1 && <div className="faint" style={{ fontSize: 11 }}>共 {pending.length} 项待确认</div>}
    </div>
  );
}

function AuditTab() {
  const audit = useApp((s) => s.audit);
  const [filter, setFilter] = useState<string>('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const list = useMemo(() => [...audit].reverse().filter((a) => !filter || a.kind === filter), [audit, filter]);
  const kinds: [string, string][] = [['', '全部'], ['tool', '工具'], ['selfmod', '自改'], ['skill', '技能'], ['thinking', '思考'], ['agent', '智能体'], ['session', '会话']];
  const exportAudit = () => {
    const blob = new Blob([JSON.stringify(audit, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'fangcode-audit.json'; a.click();
    useApp.getState().toast('审计日志已导出（仅本地）', 'ok');
  };
  return (
    <div className="col" style={{ gap: 6 }} data-ui="audit-tab">
      <div className="row wrap" style={{ gap: 4 }}>
        {kinds.map(([k, l]) => <button key={k} className={`chip ${filter === k ? 'signal' : ''}`} onClick={() => setFilter(k)}>{l}</button>)}
        <span className="grow" />
        <button className="btn small" onClick={exportAudit}><Icon name="download" size={12} />导出</button>
      </div>
      <div className="faint" style={{ fontSize: 11 }}>共 {list.length} 条</div>
      <div className="timeline">
        {list.slice(0, 120).map((a) => (
          <div key={a.id} className={`tl-item ${a.approved === false ? 'error' : a.kind === 'selfmod' ? 'ok' : ''}`} onClick={() => setExpanded(expanded === a.id ? null : a.id)}>
            <span className="tl-dot" />
            <span className="tl-time">{new Date(a.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
            <div className="grow">
              <div className="tl-body">{a.summary}</div>
              {a.model && <div className="faint" style={{ fontSize: 10.5 }}>{a.model} · {(a.tokensIn ?? 0) + (a.tokensOut ?? 0)} tok{a.cost ? ` · ¥${a.cost.toFixed(4)}` : ''}</div>}
              {expanded === a.id && a.detail && <pre className="tool-io" style={{ marginTop: 4 }}>{a.detail}</pre>}
            </div>
          </div>
        ))}
      </div>
      {list.length === 0 && <div className="empty"><Icon name="list" size={26} /><div>暂无审计记录</div></div>}
    </div>
  );
}

function ArtifactsTab() {
  const artifacts = useApp((s) => s.artifacts);
  const [sel, setSel] = useState<string | null>(null);
  const cur = artifacts.find((a) => a.id === sel) ?? null;
  const pinned = artifacts.filter((a) => a.pinned);
  const rest = artifacts.filter((a) => !a.pinned);
  const item = (a: typeof artifacts[number]) => (
    <div key={a.id} className={`artifact-item ${a.pinned ? 'pinned' : ''} ${sel === a.id ? 'active' : ''}`} onClick={() => { setSel(a.id); useWorkspace.getState().openArtifact(a.id, { title: a.title }); }} data-tip="点击在右侧栏打开">
      <Icon name={a.kind === 'chart' ? 'layers' : a.kind === 'image' ? 'image' : a.kind === 'html' || a.kind === 'svg' ? 'globe' : a.kind === 'table' || a.kind === 'csv' ? 'box' : a.kind === 'code' || a.kind === 'json' ? 'code' : 'file-text'} size={14} />
      <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.title}</span>
      <button className="btn small icon ghost" style={{ height: 20, width: 20 }} data-tip={a.pinned ? '取消钉住' : '钉住'} onClick={(e) => { e.stopPropagation(); useApp.setState({ artifacts: useApp.getState().artifacts.map((x) => x.id === a.id ? { ...x, pinned: !x.pinned } : x) }); }}><Icon name="pin" size={12} /></button>
    </div>
  );
  return (
    <div className="col" style={{ gap: 6 }} data-ui="artifacts-tab">
      {artifacts.length === 0 && <div className="empty"><Icon name="box" size={26} /><div>还没有产物</div></div>}
      {pinned.length > 0 && <><div className="section-label">已钉住</div>{pinned.map(item)}<div className="divider" /></>}
      {rest.map(item)}
      {cur && (
        <div className="card sunken" style={{ padding: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}><b style={{ fontSize: 12 }}>{cur.title}</b><span className="tag">{cur.kind}</span></div>
          <div style={{ maxHeight: 320, overflow: 'auto', marginTop: 6 }}><ArtifactView artifact={cur} compact /></div>
        </div>
      )}
    </div>
  );
}

export function RightPanel() {
  const tab = useApp((s) => s.rightTab);
  const tabs: [typeof tab, string, string][] = [['introspect', '自省', 'eye'], ['selfmod', '自改', 'palette'], ['audit', '审计', 'list'], ['artifacts', '产物', 'box']];
  const snapCount = useApp((s) => s.snapshots.filter((x) => !x.applied && !x.rolledBack).length);
  return (
    <>
      <div className="panel-head" data-ui="right-panel-head">
        <div className="tabs" style={{ flex: 1 }}>
          {tabs.map(([id, label, ic]) => (
            <button key={id} className={`tab ${tab === id ? 'on' : ''}`} onClick={() => useApp.getState().setRightTab(id)}>
              <Icon name={ic} size={12} />{label}{id === 'selfmod' && snapCount > 0 && <span className="count-badge sig">{snapCount}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="panel-scroll">
        {tab === 'introspect' && <IntrospectTab />}
        {tab === 'selfmod' && <SelfModTab />}
        {tab === 'audit' && <AuditTab />}
        {tab === 'artifacts' && <ArtifactsTab />}
      </div>
    </>
  );
}