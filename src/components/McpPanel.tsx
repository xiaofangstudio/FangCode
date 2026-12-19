// FangCode · 侧边栏 MCP 面板（服务配置 / 启停 / 状态 / 工具列表）
import React, { useState } from 'react';
import { useMcp } from '../core/mcp';
import { useApp } from '../core/store';
import { Icon } from './Icon';

export function McpPanel() {
  const servers = useMcp((s) => s.servers);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [env, setEnv] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [openTools, setOpenTools] = useState<Record<string, boolean>>({});

  const add = () => {
    if (!command.trim()) { useApp.getState().toast('请填写启动命令，如 npx', 'warn'); return; }
    useMcp.getState().add({ name: name || command, command, args, env });
    setName(''); setCommand(''); setArgs(''); setEnv('');
  };

  return (
    <div className="col mcp-panel" style={{ gap: 8 }} data-ui="mcp-panel">
      <div className="card sunken" style={{ padding: 8 }}>
        <div className="card-title" style={{ fontSize: 12 }}><Icon name="plus" size={12} />添加 MCP 服务</div>
        <div className="col" style={{ gap: 5, marginTop: 6 }}>
          <input className="field" placeholder="名称（显示名）" value={name} onChange={(e) => setName(e.target.value)} />
          <input className="field" placeholder="启动命令（npx / node / python / uvx）" value={command} onChange={(e) => setCommand(e.target.value)} spellCheck={false} />
          <input className="field" placeholder="参数（如 -y @modelcontextprotocol/server-filesystem D:\work）" value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
          <textarea className="field" rows={2} placeholder="环境变量（每行 KEY=VALUE）" value={env} onChange={(e) => setEnv(e.target.value)} spellCheck={false} />
          <button className="btn small primary" onClick={add} data-ui="mcp-add"><Icon name="check" size={12} />保存服务</button>
        </div>
      </div>

      {servers.length === 0 && <div className="faint" style={{ fontSize: 11, padding: '6px 2px' }}>还没有 MCP 服务。填写启动命令后保存，例如 npx 加官方 filesystem / github 服务。</div>}

      {servers.map((s) => {
        const running = s.status === 'running';
        const isEdit = editing === s.id;
        return (
          <div key={s.id} className={`card sunken mcp-card ${running ? 'on' : ''}`} data-ui="mcp-card">
            <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
              <div className="row" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                <span className={`mcp-dot ${running ? 'on' : s.status === 'error' ? 'err' : ''}`} />
                <b className="ellipsis" data-tip={s.name}>{s.name}</b>
              </div>
              <div className="row" style={{ gap: 4, flex: 'none' }}>
                <button className={`btn small ${running ? '' : 'primary'}`} data-ui="mcp-toggle" onClick={() => useMcp.getState().setRunning(s.id, !running)}>{running ? '停止' : '启动'}</button>
                <button className="btn small ghost" data-tip="重新探测" onClick={() => void useMcp.getState().probe(s.id)}><Icon name="refresh" size={12} /></button>
                <button className="btn small ghost" data-tip="编辑" onClick={() => setEditing(isEdit ? null : s.id)}><Icon name="edit" size={12} /></button>
                <button className="btn small ghost" data-tip="删除" onClick={() => useMcp.getState().remove(s.id)}><Icon name="trash" size={12} /></button>
              </div>
            </div>
            <div className="mcp-meta">
              <span className={`tag ${running ? 'ok' : s.status === 'error' ? 'warn' : ''}`}>{running ? '运行中' : s.status === 'error' ? '异常' : '已停止'}</span>
              <span className="faint ellipsis" data-tip={`${s.command} ${s.args}`}>{s.command} {s.args}</span>
            </div>
            {s.error && <div className="mcp-err" data-tip={s.error}>{s.error}</div>}
            {running && (
              <button className="mcp-tools-toggle" onClick={() => setOpenTools((o) => ({ ...o, [s.id]: !o[s.id] }))}>
                <Icon name={openTools[s.id] ? 'chevron-down' : 'chevron-right'} size={11} />工具 {s.tools.length} 个
              </button>
            )}
            {running && openTools[s.id] && (
              <div className="mcp-tools">
                {s.tools.map((t) => (
                  <div key={t.name} className="mcp-tool" data-tip={t.description || t.name}>
                    <span className="mcp-tool-dot" /><span className="ellipsis">{t.name}</span>
                  </div>
                ))}
              </div>
            )}
            {isEdit && (
              <div className="col" style={{ gap: 4, marginTop: 6 }}>
                <input className="field" value={s.command} onChange={(e) => useMcp.getState().update(s.id, { command: e.target.value })} placeholder="命令" />
                <input className="field" value={s.args} onChange={(e) => useMcp.getState().update(s.id, { args: e.target.value })} placeholder="参数" />
                <textarea className="field" rows={2} value={s.env} onChange={(e) => useMcp.getState().update(s.id, { env: e.target.value })} placeholder="KEY=VALUE 每行一个" />
              </div>
            )}
          </div>
        );
      })}
      <div className="faint" style={{ fontSize: 10.5, lineHeight: 1.5 }}>启用并启动的服务会通过 mcp_list / mcp_call 提供给 AI；mcp_call 走访问权限体系，只读模式下拦截。</div>
    </div>
  );
}