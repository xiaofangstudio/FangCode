// FangCode · API 面板「工具与连接器 API」：CLI 探测 / 登录引导 / 凭据本机存储 / 权限开关
import React, { useEffect, useState } from 'react';
import { CONNECTOR_PRESETS, useConnectors } from '../core/connectors';
import { useApp } from '../core/store';
import { Icon } from './Icon';

export function ConnectorsSection() {
  const states = useConnectors((s) => s.states);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [show, setShow] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // 首屏只探测已保存的凭据状态，不主动执行外部命令
    for (const p of CONNECTOR_PRESETS) { void useConnectors.getState().loadToken(p.id).then((t) => { if (t) useConnectors.getState().patch(p.id, { hasToken: true }); }); }
  }, []);

  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); useApp.getState().toast('已复制：' + text, 'ok'); } catch { useApp.getState().toast('复制失败', 'warn'); } };

  return (
    <div className="conn-section" data-ui="connectors-section">
      <button className="section-head-row conn-toggle" onClick={() => setOpen((o) => !o)} data-ui="connectors-toggle" style={{ width: '100%', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
        <div className="section-label"><Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />工具与连接器 API</div>
        <span className="tag">{CONNECTOR_PRESETS.filter((p) => states[p.id]?.cliFound).length}/{CONNECTOR_PRESETS.length} 已装 CLI</span>
      </button>
      {open && CONNECTOR_PRESETS.map((p) => {
        const s = states[p.id];
        if (!s) return null;
        return (
          <div key={p.id} className={`card sunken conn-card ${s.enabled ? '' : 'off'}`} data-ui="connector-card">
            <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
              <div className="row" style={{ gap: 6, minWidth: 0 }}>
                <span className={`conn-dot ${s.cliFound ? 'on' : ''}`} />
                <b className="ellipsis">{p.name}</b>
                <span className={`tag ${s.cliFound ? 'ok' : ''}`}>{s.cliFound ? (s.cliVersion || '已装') : '未检测'}</span>
                {s.hasToken && <span className="tag signal">已存凭据</span>}
              </div>
              <button className="btn small ghost" data-tip="探测本机 CLI" onClick={() => void useConnectors.getState().detect(p.id)}><Icon name="search" size={12} /></button>
            </div>
            <div className="faint conn-desc">{p.desc} · 工具名 {p.tools.map((t) => `${p.id}_${t.suffix}`).join('、')}</div>
            <div className="conn-cmd-row">
              <span className="faint">安装</span>
              <code className="conn-cmd" onClick={() => void copy(p.install)} data-tip="点击复制">{p.install}</code>
            </div>
            <div className="conn-cmd-row">
              <span className="faint">登录</span>
              <code className="conn-cmd" onClick={() => void copy(p.login)} data-tip="点击复制">{p.login}</code>
            </div>
            <div className="conn-token-row">
              <input className="field" style={{ height: 24 }} type={show[p.id] ? 'text' : 'password'} placeholder={`${p.tokenLabel}（本机加密存储）`} value={tokens[p.id] || ''} onChange={(e) => setTokens((t) => ({ ...t, [p.id]: e.target.value }))} spellCheck={false} />
              <button className="btn small icon ghost" data-tip={show[p.id] ? '隐藏' : '显示'} onClick={() => setShow((x) => ({ ...x, [p.id]: !x[p.id] }))}><Icon name={show[p.id] ? 'eye-off' : 'eye'} size={12} /></button>
              <button className="btn small" onClick={async () => { const t = (tokens[p.id] || '').trim(); if (!t) { useApp.getState().toast('先填写 Token', 'warn'); return; } await useConnectors.getState().saveToken(p.id, t); setTokens((x) => ({ ...x, [p.id]: '' })); useApp.getState().toast(`${p.name} 凭据已保存`, 'ok'); }}>保存</button>
              {s.hasToken && <button className="btn small ghost" data-tip="清除凭据" onClick={() => void useConnectors.getState().clearToken(p.id)}><Icon name="trash" size={12} /></button>}
            </div>
            <div className="conn-perm-row">
              <label className="conn-check"><input type="checkbox" checked={s.enabled} onChange={(e) => useConnectors.getState().patch(p.id, { enabled: e.target.checked })} />接入 AI 工具</label>
              <label className="conn-check"><input type="checkbox" checked={s.allowWrite} onChange={(e) => useConnectors.getState().patch(p.id, { allowWrite: e.target.checked })} />允许写操作</label>
            </div>
          </div>
        );
      })}
    </div>
  );
}