// FangCode · 本地终端面板：多标签 / 跨面板不中断 / 历史持久 / 快速命令 / 复制与耗时
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { useTerminal, ensureTerminalTab, type TermTab } from '../core/terminal';
import { Icon } from './Icon';

const QUICK_CMDS = [
  { label: 'ls', cmd: 'ls' },
  { label: 'pwd', cmd: 'pwd' },
  { label: 'git status', cmd: 'git status' },
  { label: 'git log', cmd: 'git log --oneline -8' },
  { label: 'node -v', cmd: 'node -v' },
  { label: 'npm build', cmd: 'npm run build' },
];

const shortCwd = (p: string) => {
  if (!p) return '~';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : p;
};

function transcriptOf(tab: TermTab): string {
  return tab.entries.map((e) => {
    if (e.kind === 'cmd') return `› ${e.text}`;
    return e.text;
  }).join('\n');
}

export function TerminalPanel() {
  const workspaceRoot = useApp((s) => s.workspaceRoot);
  const project = useApp((s) => s.project);
  const tabs = useTerminal((s) => s.tabs);
  const activeId = useTerminal((s) => s.activeId);
  const tab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const [copied, setCopied] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { ensureTerminalTab(workspaceRoot || ''); }, [workspaceRoot]);
  useEffect(() => { setHistIdx(-1); setInput(''); }, [activeId]);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeId, tab?.entries.length, tab?.busy]);

  const cwd = tab?.cwd || workspaceRoot || '';
  const busy = !!tab?.busy;
  const history = useMemo(() => tab?.history ?? [], [tab?.history]);

  const runText = async (raw: string) => {
    if (!tab || tab.busy) return;
    const cmd = raw.trim();
    if (!cmd) return;
    setInput('');
    setHistIdx(-1);
    await useTerminal.getState().run(tab.id, cmd, workspaceRoot || '');
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  const run = () => void runText(input);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); void run(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); if (tab) useTerminal.getState().clear(tab.id); return; }
    if (e.key === 'Tab') {
      const prefix = input.trim();
      const hit = [...history].reverse().find((h) => h.startsWith(prefix) && h !== prefix);
      if (hit) { e.preventDefault(); setInput(hit); }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!history.length) return;
      const next = histIdx < 0 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(next); setInput(history[next] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx < 0) return;
      const next = histIdx + 1;
      if (next >= history.length) { setHistIdx(-1); setInput(''); }
      else { setHistIdx(next); setInput(history[next] ?? ''); }
    }
  };

  const copyAll = async () => {
    if (!tab) return;
    const text = transcriptOf(tab);
    if (!text.trim()) { useApp.getState().toast('没有可复制的输出', 'warn'); return; }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
      useApp.getState().toast('终端输出已复制', 'ok');
    } catch {
      useApp.getState().toast('复制失败，请检查剪贴板权限', 'warn');
    }
  };

  if (!tab) return <div className="term-wrap" data-ui="terminal-panel" />;

  return (
    <div className="term-wrap" data-ui="terminal-panel">
      <div className="term-tabs" role="tablist" aria-label="终端标签">
        {tabs.map((t) => (
          <div key={t.id} role="tab" aria-selected={t.id === activeId} className={`term-tab ${t.id === activeId ? 'on' : ''}`}>
            <button className="term-tab-main" data-ui="terminal-tab" onClick={() => useTerminal.getState().setActive(t.id)} title={t.title}>
              <Icon name="terminal2" size={11} />
              {t.busy && <span className="term-tab-dot" aria-label="运行中" />}
              <span className="ellipsis">{t.title}</span>
            </button>
            {tabs.length > 1 && (
              <button className="term-tab-x" aria-label="关闭标签" onClick={() => { useTerminal.getState().closeTab(t.id); window.setTimeout(() => inputRef.current?.focus(), 30); }}>
                <Icon name="x" size={10} />
              </button>
            )}
          </div>
        ))}
        {tabs.length < 6 && (
          <button className="term-tab-add" data-ui="terminal-new-tab" data-tip="新建终端标签" aria-label="新建终端标签" onClick={() => { useTerminal.getState().newTab(cwd || workspaceRoot || ''); window.setTimeout(() => inputRef.current?.focus(), 30); }}>
            <Icon name="plus" size={12} />
          </button>
        )}
      </div>

      <div className="term-bar">
        <span className="term-cwd-pill" title={cwd || '未选择工作区'}><Icon name="folder" size={11} /><span className="term-cwd ellipsis">{cwd || '未选择工作区（使用默认目录）'}</span></span>
        <button className="btn small ghost" data-ui="terminal-reset-cwd" onClick={() => workspaceRoot && useTerminal.getState().resetCwd(tab.id, workspaceRoot)} disabled={!workspaceRoot || cwd === workspaceRoot} data-tip="回到当前工作区"><Icon name="folder" size={11} />工作区</button>
        <button className="btn small ghost" data-ui="terminal-copy" onClick={() => void copyAll()} data-tip="复制全部终端输出"><Icon name={copied ? 'check' : 'copy'} size={11} />{copied ? '已复制' : '复制'}</button>
        <button className="btn small ghost" data-ui="terminal-clear" onClick={() => useTerminal.getState().clear(tab.id)} data-tip="清空输出（Ctrl+L）"><Icon name="trash" size={11} />清空</button>
      </div>

      <div className="term-quick" aria-label="快速命令">
        {QUICK_CMDS.map((q) => (
          <button key={q.cmd} className="term-quick-chip" disabled={busy} onClick={() => void runText(q.cmd)} title={`运行 ${q.cmd}`} data-ui="terminal-quick">{q.label}</button>
        ))}
      </div>

      <div className="term-out" ref={listRef} data-ui="terminal-output" onClick={() => inputRef.current?.focus()}>
        {tab.entries.length === 0 && (
          <div className="term-welcome">
            <div className="term-welcome-mark"><Icon name="terminal2" size={20} /></div>
            <b>{project || 'FangCode'} · {shortCwd(cwd)}</b>
            <span>本地终端 · 命令直接在当前工作区执行，切换面板也不会中断</span>
            <span className="faint">Enter 执行 · ↑↓ 历史 · Tab 补全 · cd 切换目录 · Ctrl+L 清屏</span>
          </div>
        )}
        {tab.entries.map((it) => (
          <div key={it.id} className={`term-entry term-${it.kind}`}>
            {it.kind === 'cmd' ? (
              <div className="term-cmdline" title={it.cwd || ''}>
                <span className="term-prompt">{shortCwd(it.cwd || cwd)} ›</span><span>{it.text}</span>
              </div>
            ) : (
              <pre>{it.text}</pre>
            )}
          </div>
        ))}
        {busy && (
          <div className="term-entry term-sys term-running">
            <span className="term-spin" />正在执行…
          </div>
        )}
      </div>

      <div className="term-input-row">
        <span className="term-prompt">{shortCwd(cwd)} ›</span>
        <input
          ref={inputRef}
          className="term-input"
          data-ui="terminal-input"
          value={input}
          spellCheck={false}
          autoComplete="off"
          placeholder={busy ? '当前标签正在执行，可先切到其他标签或继续输入…' : '输入命令，Enter 执行'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="终端命令输入"
        />
        <button className="btn small primary" data-ui="terminal-run" onClick={() => void run()} disabled={busy || !input.trim()}>运行</button>
      </div>
    </div>
  );
}