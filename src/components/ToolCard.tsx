// FangCode · 工具调用卡片（可折叠入参出参；apply_diff 渲染 Diff 块并支持逐块撤回）
import React, { useEffect, useMemo, useState } from 'react';
import type { ToolCall } from '../core/types';
import { useApp } from '../core/store';
import { Icon } from './Icon';
import { TOOL_MAP } from '../core/tools';

function summarize(name: string, args: string): string {
  try {
    const a = JSON.parse(args || '{}');
    if (a.path) return String(a.path);
    if (a.output_path) return String(a.output_path);
    if (a.name) return String(a.name);
    if (a.prompt) return String(a.prompt).slice(0, 60);
    if (a.query) return String(a.query);
    if (a.title) return String(a.title);
    if (a.kind) return String(a.kind);
    if (a.term) return String(a.term);
    if (a.url) return String(a.url).slice(0, 40);
  } catch { /* ignore */ }
  return args ? args.slice(0, 48) : '';
}

function DiffView({ call }: { call: ToolCall }) {
  const [reverted, setReverted] = useState(false);
  let args: any = {};
  try { args = JSON.parse(call.args || '{}'); } catch { /* ignore */ }
  const hunks: { start: number; lines: string[] }[] = Array.isArray(args.hunks) ? args.hunks : [];
  const rows: { no: number; sign: string; text: string; cls: string }[] = [];
  let delay = 0;
  for (const h of hunks) {
    let no = h.start ?? 1;
    for (const raw of h.lines ?? []) {
      const sign = raw[0];
      const text = raw.slice(1);
      const cls = sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx';
      rows.push({ no: sign === '+' ? no : no, sign: sign === ' ' ? ' ' : sign, text, cls });
      if (sign !== '+') no++;
      delay++;
    }
  }
  const revert = () => {
    const reversed = hunks.map((h) => ({ start: h.start, lines: h.lines.map((l) => (l.startsWith('+') ? '-' + l.slice(1) : l.startsWith('-') ? '+' + l.slice(1) : l)) }));
    const r = TOOL_MAP['apply_diff'].run({ path: args.path, hunks: reversed }, { sessionId: 'revert', readFiles: new Map(), searchedSymbols: new Set() }) as { ok?: boolean; content?: string; summary?: string };
    if (!r || !r.ok) {
      let msg = r?.summary || r?.content || '未知错误';
      try { const j = JSON.parse(r?.content || '{}'); msg = String(j.error ?? j.message ?? msg); } catch { /* keep */ }
      useApp.getState().toast(`撤回失败：${String(msg).slice(0, 120)}`, 'error');
      return;
    }
    setReverted(true);
    useApp.getState().toast(`已撤回对 ${args.path} 的改动`, 'ok');
    useApp.getState().pushAudit({ kind: 'selfmod', actor: '用户', summary: `撤回精准编辑 ${args.path}`, file: args.path, approved: true });
  };
  return (
    <div className="diff-block" data-ui="diff-block">
      {rows.map((r, i) => (
        <div key={i} className={`diff-line ${r.cls}`} style={{ animationDelay: `${i * 40}ms`, opacity: reverted && r.cls === 'add' ? 0.4 : 1, textDecoration: reverted && r.cls === 'add' ? 'line-through' : 'none' }}>
          <span className="ln">{r.no}</span><span className="sign">{r.sign}</span><span>{r.text}</span>
        </div>
      ))}
      {call.status === 'ok' && (
        <div className="diff-actions">
          <button className="btn small" onClick={revert} disabled={reverted}><Icon name="undo" size={13} />{reverted ? '已撤回' : '撤回此块'}</button>
          <span className="faint" style={{ fontSize: 11, alignSelf: 'center' }}>共 {rows.filter((r) => r.cls !== 'ctx').length} 行增删 · 精准编辑只改这一处</span>
        </div>
      )}
    </div>
  );
}

export function ToolCard({ call, open, onToggle }: { call: ToolCall; open: boolean; onToggle: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const live = call.status === 'running';
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [live]);
  const artifacts = useApp((s) => s.artifacts);
  if (call.name === 'ask_user') return null;
  const statusCls = call.status === 'ok' ? 'ok' : call.status === 'error' ? 'error' : call.status === 'blocked' ? 'blocked' : call.status === 'running' ? 'running' : '';
  const statusLabel = call.status === 'ok' ? '成功' : call.status === 'error' ? '失败' : call.status === 'blocked' ? '被技能拦截' : call.status === 'running' ? '执行中' : '待执行';
  const isDiff = call.name === 'apply_diff';
  let parsedResult: any = null;
  try { parsedResult = JSON.parse(call.result ?? 'null'); } catch { /* 纯文本结果 */ }
  const dur = call.startedAt && call.endedAt ? `${call.endedAt - call.startedAt}ms` : call.status === 'running' && call.startedAt ? `${((now - call.startedAt) / 1000).toFixed(1)}s` : '';
  const reason = call.status === 'blocked' && parsedResult ? `${parsedResult.reason} ${parsedResult.hint ?? ''}` : null;
  const imgArt = call.name === 'image_generate' && call.status === 'ok' && parsedResult?.artifactId
    ? artifacts.find((a) => a.id === parsedResult.artifactId) : null;
  const openArtifact = () => {
    if (!imgArt) return;
    const st = useApp.getState();
    st.setRightTab('artifacts');
    st.setLayout({ rightVisible: true });
  };

  const prettyArgs = useMemo(() => { try { return JSON.stringify(JSON.parse(call.args || '{}'), null, 2); } catch { return call.args; } }, [call.args]);

  return (
    <div className="tool-card" data-ui="tool-card">
      <div className="tool-head" onClick={onToggle} role="button" aria-expanded={open}>
        {call.status === 'ok' ? <Icon name="check" size={14} sw={2} className="tool-check" style={{ color: 'var(--signal)' }} />
          : call.status === 'error' ? <Icon name="x" size={14} sw={2} style={{ color: 'var(--error)' }} />
            : call.status === 'blocked' ? <Icon name="shield" size={14} style={{ color: 'var(--warn)' }} />
              : <span className={`tool-dot ${statusCls}`} />}
        <span className="tool-name">{call.name}</span>
        <span className="tool-summary">{reason ?? summarize(call.name, call.args)}</span>
        {call.status === 'blocked' && <span className="tag warn">被拦截</span>}
        {dur && <span className="faint" style={{ fontSize: 11 }}>{dur}</span>}
        <Icon name="chevron-right" size={14} className={`tool-chev ${open ? 'open' : ''}`} />
      </div>
      {open && isDiff && hunksOf(call) && <div style={{ padding: '0 10px 10px' }}><DiffView call={call} /></div>}
      {imgArt?.content && (
        <div className="tool-img-wrap" data-ui="tool-image-preview">
          <img className="tool-img" src={imgArt.content} alt={imgArt.title} title="点击在右侧查看器打开" onClick={openArtifact} />
          <div className="tool-img-meta">
            <span>{parsedResult.width}×{parsedResult.height}</span>
            <span>{parsedResult.alpha?.hasAlpha ? 'RGBA 透明底' : '无透明通道'}</span>
            {parsedResult.saved && parsedResult.path ? <span className="ellipsis" data-tip={parsedResult.path}>{String(parsedResult.path).split(/[\\/]/).slice(-2).join('/')}</span> : <span>仅对话产物</span>}
          </div>
        </div>
      )}
      {call.status === 'blocked' && !open && reason && <div style={{ padding: '0 12px 8px', fontSize: 12, color: 'var(--warn)' }}>{reason}</div>}
      {open && (
        <div className="tool-body">
          <div>
            <div className="tool-io-label">入参 · {statusLabel}</div>
            <pre className="tool-io">{prettyArgs}</pre>
          </div>
          {call.result !== undefined && !isDiff && (
            <div>
              <div className="tool-io-label">出参</div>
              <pre className={`tool-io ${call.status === 'error' ? 'err' : ''}`}>{prettyResult(call.result)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function hunksOf(call: ToolCall): boolean {
  try { return Array.isArray(JSON.parse(call.args || '{}').hunks); } catch { return false; }
}
function prettyResult(s: string): string {
  try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; }
}