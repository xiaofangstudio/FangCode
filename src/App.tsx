// FangCode · 应用外壳：启动页、顶栏、图标条、三栏布局（可被 AI 自改）、状态栏、快捷键
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from './core/store';
import { stop } from './core/engine';
import { AppLogo, Icon } from './components/Icon';
import { LeftPanel } from './components/LeftPanel';
import { MainPanel } from './components/MainPanel';
import { RightPanel } from './components/RightPanel';
import { CommandPalette } from './components/CommandPalette';
import { Dialogs } from './components/Dialogs';
import { TooltipLayer } from './components/TooltipLayer';
import { refreshBalance, catalogStaleDays, bootCatalog } from './core/models';
import { bootNative } from './core/nativeBoot';
import { SideDeck } from './components/SideDeck';
import { useWorkspace } from './core/workspace';
import { bootOpenCode } from './core/opencode';
import { syncEnginesFromDisk } from './core/engines';
import { openLocalFolderAsWorkspace } from './core/project';

export { openLocalFolderAsWorkspace } from './core/project';

const G_TOKEN_MAP: Record<string, string> = { g000: '--g-000', g050: '--g-050', g100: '--g-100', g200: '--g-200', g300: '--g-300', g400: '--g-400', g500: '--g-500', g600: '--g-600', g700: '--g-700', g800: '--g-800', g850: '--g-850', g900: '--g-900' };

function applyTokens(t: ReturnType<typeof useApp.getState>['tokens'], dark = false) {
  const r = document.documentElement.style;
  if (dark) {
    for (const v of Object.values(G_TOKEN_MAP)) r.removeProperty(v);
  } else {
    for (const [k, v] of Object.entries(G_TOKEN_MAP)) r.setProperty(v, (t as any)[k]);
  }
  const sig = String(t.signal || '').toLowerCase() === '#4a98f0' && dark ? '#5aa6ff' : t.signal;
  r.setProperty('--signal', sig);
  r.setProperty('--signal-raw', t.signal);
  r.setProperty('--warn', t.warn);
  r.setProperty('--error', t.error);
  r.setProperty('--r-1', `${5 * t.radiusScale}px`);
  r.setProperty('--r-2', `${8 * t.radiusScale}px`);
  r.setProperty('--r-3', `${10 * t.radiusScale}px`);
  r.setProperty('--r-4', `${14 * t.radiusScale}px`);
  r.setProperty('--sp-1', `${4 * t.density}px`); r.setProperty('--sp-2', `${8 * t.density}px`); r.setProperty('--sp-3', `${12 * t.density}px`); r.setProperty('--sp-4', `${16 * t.density}px`); r.setProperty('--sp-5', `${20 * t.density}px`);
  r.setProperty('--fs-12', `${12 * t.fontScale}px`); r.setProperty('--fs-13', `${13 * t.fontScale}px`); r.setProperty('--fs-14', `${14 * t.fontScale}px`); r.setProperty('--fs-16', `${16 * t.fontScale}px`); r.setProperty('--fs-20', `${20 * t.fontScale}px`); r.setProperty('--fs-26', `${26 * t.fontScale}px`);
  r.setProperty('--d-1', `${120 * t.motionMs}ms`); r.setProperty('--d-2', `${200 * t.motionMs}ms`); r.setProperty('--d-3', `${320 * t.motionMs}ms`); r.setProperty('--d-4', `${480 * t.motionMs}ms`);
  r.setProperty('--glass-blur', `blur(${t.glassBlur}px) saturate(1.1)`);
}

function Splash() {
  return (
    <div className="splash" data-ui="splash">
      <div className="splash-inner">
        <AppLogo size={56} animated />
        <div className="splash-name">FangCode</div>
        <div className="splash-sub">小方工作室 · AI Agent 运行时</div>
      </div>
    </div>
  );
}

function TopBar() {
  const layout = useApp((s) => s.layout);
  const themeMode = useApp((s) => s.settings.themeMode ?? 'light');
  const [sysDark, setSysDark] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const h = () => setSysDark(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  const dark = themeMode === 'dark' || (themeMode === 'system' && sysDark);
  const sessionTitle = useApp((s) => s.sessions.find((x) => x.id === s.activeSessionId)?.title ?? '');
  const running = useApp((s) => s.runningSessionId !== null);
  const deckOpen = useWorkspace((s) => s.deckOpen);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const menuAct = (fn: () => void) => { setMoreOpen(false); fn(); };
  return (
    <header className="topbar" data-ui="topbar">
      <div className="brand"><AppLogo size={20} /><span>FangCode</span></div>
      {sessionTitle && <><span className="topbar-sep">/</span><span className="topbar-title">{sessionTitle}</span></>}
      <span className="grow" />
      {running && <span className="chip signal"><span className="status-dot" style={{ width: 6, height: 6 }} />运行中</span>}
      <button className="tb-icon" data-tip={dark ? '切换到浅色模式' : '切换到深色模式'} aria-label="切换明暗主题" data-ui="theme-toggle" onClick={() => useApp.getState().setSettings({ themeMode: dark ? 'light' : 'dark' })}><Icon name={dark ? 'sun' : 'moon'} size={16} /></button>
      <button className={`tb-icon ${deckOpen ? 'on' : ''}`} data-tip="侧边页：查看器 / 无限画布" aria-label="侧边页" data-ui="deck-toggle" onClick={() => useWorkspace.getState().toggleDeck()}><Icon name="layers" size={16} /></button>
      <div className="tb-more" ref={moreRef}>
        <button className={`tb-icon ${moreOpen ? 'on' : ''}`} data-tip="更多" aria-label="更多" data-ui="topbar-more" onClick={() => setMoreOpen(!moreOpen)}><Icon name="more-horizontal" size={16} /></button>
        {moreOpen && (
          <div className="popover tb-menu" data-ui="topbar-menu">
            <button className="menu-item" onClick={() => menuAct(() => useApp.getState().setLayout({ rightVisible: !layout.rightVisible }))}><Icon name="columns" size={14} /><span className="grow">{layout.rightVisible ? '收起右栏' : '展开右栏'}</span><span className="faint">自省 · 自改 · 审计 · 产物</span></button>
            <button className="menu-item" onClick={() => menuAct(() => void openLocalFolderAsWorkspace())} data-ui="menu-open-folder"><Icon name="folder" size={14} /><span className="grow">{useApp.getState().workspaceRoot ? '切换本地文件夹…' : '打开本地文件夹…'}</span><span className="faint">作为工作区</span></button>
            <button className="menu-item" onClick={() => menuAct(() => useApp.setState({ rolePreview: { open: true } }))}><Icon name="eye" size={14} /><span className="grow">角色与系统提示词</span></button>
            <button className="menu-item" onClick={() => menuAct(() => useApp.getState().setCommandOpen(true))}><Icon name="command" size={14} /><span className="grow">命令面板</span><kbd>Ctrl K</kbd></button>
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => menuAct(() => useApp.getState().setLayout({ railVisible: !layout.railVisible }))}><Icon name="menu" size={14} /><span className="grow">{layout.railVisible ? '隐藏图标栏' : '显示图标栏'}</span></button>
          </div>
        )}
      </div>
    </header>
  );
}

const RAIL_ITEMS: { id: 'sessions' | 'models' | 'skills' | 'agents' | 'engines' | 'heatmap' | 'glossary' | 'assets'; icon: string; label: string }[] = [
  { id: 'sessions', icon: 'chat', label: '会话' },
  { id: 'models', icon: 'model', label: '模型' },
  { id: 'engines', icon: 'sparkles', label: '引擎' },
  { id: 'skills', icon: 'skills', label: '技能' },
  { id: 'agents', icon: 'agents', label: '集群' },
  { id: 'heatmap', icon: 'heatmap', label: '热力图' },
  { id: 'glossary', icon: 'glossary', label: '术语库' },
  { id: 'assets', icon: 'assets', label: 'AI 人格' },
];

function Rail() {
  const panel = useApp((s) => s.activePanel);
  const layout = useApp((s) => s.layout);
  const leftOnRight = layout.leftOnRight;
  return (
    <nav className="rail" data-ui="rail" aria-label="主导航">
      <button className="rail-new" data-ui="new-session" data-tip="新建任务（Ctrl+N）" aria-label="新建任务" onClick={() => { useApp.getState().newSession(); useApp.getState().setPanel('sessions'); useApp.getState().setLayout({ leftVisible: true }); window.setTimeout(() => window.dispatchEvent(new Event('fc:composer-focus')), 60); }}><Icon name="plus" size={18} sw={2.2} /></button>
      {!leftOnRight && RAIL_ITEMS.map((it) => (
        <button key={it.id} className={`rail-btn ${panel === it.id && layout.leftVisible ? 'active' : ''}`} data-tip={it.label} aria-label={it.label}
          onClick={() => { if (panel === it.id && layout.leftVisible) useApp.getState().setLayout({ leftVisible: false }); else { useApp.getState().setPanel(it.id); useApp.getState().setLayout({ leftVisible: true }); } }}>
          <span className="rail-ind" /><Icon name={it.icon} size={18} />
        </button>
      ))}
      <button className={`rail-btn ${panel === 'settings' && layout.leftVisible ? 'active' : ''}`} data-tip="设置" aria-label="设置" onClick={() => { useApp.getState().setPanel('settings'); useApp.getState().setLayout({ leftVisible: true }); }}><span className="rail-ind" /><Icon name="settings" size={18} /></button>
    </nav>
  );
}

function Resizer({ side, onDrag }: { side: 'left' | 'right'; onDrag: (w: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);
  const s = useApp.getState();
  const onDown = (e: React.PointerEvent) => {
    const cur = useApp.getState();
    start.current = { x: e.clientX, w: side === 'left' ? cur.layout.leftWidth : cur.layout.rightWidth };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    const leftOnRight = useApp.getState().layout.leftOnRight;
    let w = start.current.w + (side === 'left' ? (leftOnRight ? -dx : dx) : (leftOnRight ? dx : -dx));
    if (side === 'left') w = Math.max(170, Math.min(480, w)); else w = Math.max(220, Math.min(560, w));
    onDrag(Math.round(w));
  };
  const onUp = () => { start.current = null; setDragging(false); };
  void s;
  return <div className={`resizer ${dragging ? 'dragging' : ''}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} data-ui={`resizer-${side}`} title="拖拽调整宽度（AI 也能改）" />;
}

function StatusBar() {
  const model = useApp((s) => s.activeModel);
  const balance = useApp((s) => s.balance);
  const sessions = useApp((s) => s.sessions);
  const activeId = useApp((s) => s.activeSessionId);
  const running = useApp((s) => s.runningSessionId !== null);
  const sess = sessions.find((x) => x.id === activeId);
  const tokens = sess?.messages.reduce((n, m) => n + (m.tokens?.in ?? 0) + (m.tokens?.out ?? 0), 0) ?? 0;
  const stale = catalogStaleDays();
  return (
    <footer className="statusbar" data-ui="statusbar">
      <span className="status-item"><span className={`status-dot ${running ? '' : 'idle'}`} /><b>{model}</b></span>
      <span className="sep" />
      <span className="status-item">token <b>{tokens.toLocaleString('zh-CN')}</b></span>
      <span className="sep" />
      <span className="status-item" data-ui="status-balance">余额 <b>{balance.state === 'ok' ? balance.amount : balance.state === 'loading' ? '读取中…' : balance.state === 'error' ? '读取失败' : '不可读'}</b></span>
      <span className="grow" />
      {stale > 0 && <span className="status-item" style={{ color: 'var(--warn)' }}>模型目录过期 {stale} 天</span>}
    </footer>
  );
}

export default function App() {
  const tokens = useApp((s) => s.tokens);
  const layout = useApp((s) => s.layout);
  const settings = useApp((s) => s.settings);
  const [booted, setBooted] = useState(false);
  const [sysDark, setSysDark] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const themeMode = settings.themeMode ?? 'light';
  const resolvedTheme: 'light' | 'dark' = themeMode === 'system' ? (sysDark ? 'dark' : 'light') : themeMode === 'dark' ? 'dark' : 'light';

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const h = () => setSysDark(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.colorScheme = resolvedTheme;
    applyTokens(tokens, resolvedTheme === 'dark');
  }, [tokens, resolvedTheme]);

  useEffect(() => {
    try {
      if (!localStorage.getItem('fangcode:v3-ui')) {
        localStorage.setItem('fangcode:v3-ui', '1');
        useApp.getState().setLayout({ rightVisible: false });
        useApp.getState().setSettings({ thinkingVariant: 'codex' });
      }
      if (String(useApp.getState().tokens.signal).toLowerCase() === '#3f7d8c') useApp.getState().setTokens({ signal: '#4a98f0' });
    } catch { /* ignore */ }
    const t1 = window.setTimeout(() => { setBooted(true); useApp.setState({ booted: true }); }, 860);
    void refreshBalance();
    bootCatalog();
    bootOpenCode();
    void syncEnginesFromDisk();
    void bootNative().then(() => refreshBalance());
    return () => window.clearTimeout(t1);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useApp.getState().setCommandOpen(!useApp.getState().commandOpen);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        useApp.getState().newSession();
        window.setTimeout(() => window.dispatchEvent(new Event('fc:composer-focus')), 60);
        return;
      }
      if (e.key === 'Escape') {
        if (useApp.getState().commandOpen) { useApp.getState().setCommandOpen(false); return; }
        if (useApp.getState().runningSessionId) stop();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const setLeftW = useCallback((w: number) => useApp.getState().setLayout({ leftWidth: w }), []);
  const setRightW = useCallback((w: number) => useApp.getState().setLayout({ rightWidth: w }), []);

  const leftEl = layout.leftVisible ? (
    <React.Fragment key="left">
      <aside className="panel panel-left" style={{ width: layout.leftWidth }} data-ui="left-panel"><LeftPanel /></aside>
      <Resizer side="left" onDrag={setLeftW} />
    </React.Fragment>
  ) : null;
  const rightEl = layout.rightVisible ? (
    <React.Fragment key="right">
      <Resizer side="right" onDrag={setRightW} />
      <aside className="panel panel-right" style={{ width: layout.rightWidth }} data-ui="right-panel"><RightPanel /></aside>
    </React.Fragment>
  ) : null;

  const order: ('left' | 'main' | 'right')[] = layout.leftOnRight ? ['main', 'left', 'right'] : ['left', 'main', 'right'];

  return (
    <div className="app" data-motion={settings.motionLevel} data-ui="root">
      {!booted && <Splash />}
      <TopBar />
      <div className="shell">
        {layout.railVisible && <Rail />}
        <div className="body">
          {order.filter((k) => layout.panelOrder.includes(k) || true).map((k) => {
            if (k === 'left') return leftEl;
            if (k === 'right') return layout.rightVisible ? rightEl : null;
            return <MainPanel key="main" />;
          })}
          <SideDeck />
        </div>
      </div>
      {layout.statusBarVisible && <StatusBar />}
      <CommandPalette />
      <Dialogs />
      <TooltipLayer />
    </div>
  );
}