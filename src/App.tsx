// FangCode · 应用外壳：启动页、顶栏、图标条、三栏布局（可被 AI 自改）、状态栏、快捷键
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from './core/store';
import { stop } from './core/engine';
import { AppLogo, Icon } from './components/Icon';
import { SplashIntro, SPLASH_MS } from './components/SplashIntro';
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
import { startScheduler } from './core/scheduler';
import { applyFullscreen, closeFullscreenFlow, syncFullscreen, toggleFullscreen } from './core/fullscreen';
import { bootPlugins, registerPluginDropHandlers } from './core/plugins';
import { nativeAppMemory } from './core/native';
import { startRemoteBridge, stopRemoteBridge, useRemote } from './core/remote';
import { RemotePairDialog } from './components/RemotePair';
import { useRuntime } from './core/runtime';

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

function TopBar({ onOpenRemote }: { onOpenRemote: () => void }) {
  const layout = useApp((s) => s.layout);
  const remote = useRemote();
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
  const fsOn = useApp((s) => s.fsOn);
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
      <button className={`tb-icon tb-remote${remote.status === 'connected' ? ' on' : ''}${remote.mobileOnline ? ' mobile-on' : ''}`} data-tip={remote.mobileOnline ? '手机端在线 · 点击查看配对' : '手机端配对（扫码连接手机）'} aria-label="手机端配对" data-ui="topbar-remote" onClick={onOpenRemote}><Icon name="smartphone" size={16} /><span className="tb-remote-dot" /></button>
      <button className="tb-icon" data-tip={dark ? '切换到浅色模式' : '切换到深色模式'} aria-label="切换明暗主题" data-ui="theme-toggle" onClick={() => useApp.getState().setSettings({ themeMode: dark ? 'light' : 'dark' })}><Icon name={dark ? 'sun' : 'moon'} size={16} /></button>
      <button className={`tb-icon ${deckOpen ? 'on' : ''}`} data-tip="侧边页：查看器 / 无限画布" aria-label="侧边页" data-ui="deck-toggle" onClick={() => useWorkspace.getState().toggleDeck()}><Icon name="layers" size={16} /></button>
      <div className="tb-more" ref={moreRef}>
        <button className={`tb-icon ${moreOpen ? 'on' : ''}`} data-tip="更多" aria-label="更多" data-ui="topbar-more" onClick={() => setMoreOpen(!moreOpen)}><Icon name="more-horizontal" size={16} /></button>
        {moreOpen && (
          <div className="popover tb-menu" data-ui="topbar-menu">
            <button className="menu-item" onClick={() => menuAct(() => toggleFullscreen())} data-ui="menu-fullscreen"><Icon name={fsOn ? 'minimize' : 'maximize'} size={14} /><span className="grow">{fsOn ? '退出全屏' : '进入全屏'}</span><kbd>F11</kbd></button>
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

const RAIL_ITEMS: { id: 'sessions' | 'models' | 'skills' | 'agents' | 'engines' | 'heatmap' | 'glossary' | 'mcp' | 'git' | 'xiaofang' | 'team' | 'studio' | 'a2a' | 'tools' | 'terminal'; icon: string; label: string }[] = [
  { id: 'xiaofang', icon: 'circle-dot', label: '小方' },
  { id: 'team', icon: 'briefcase', label: 'Agent Team' },
  { id: 'sessions', icon: 'chat', label: '会话' },
  { id: 'terminal', icon: 'terminal2', label: '终端' },
  { id: 'studio', icon: 'palette', label: '创作工作台' },
  { id: 'a2a', icon: 'globe', label: 'A2A 协作' },
  { id: 'tools', icon: 'shield', label: '工具所有权' },
  { id: 'git', icon: 'git-branch', label: 'Git 树' },
  { id: 'mcp', icon: 'terminal2', label: 'MCP' },
  { id: 'models', icon: 'model', label: '模型' },
  { id: 'engines', icon: 'sparkles', label: '引擎' },
  { id: 'skills', icon: 'skills', label: '技能' },
  { id: 'agents', icon: 'agents', label: '集群' },
  { id: 'heatmap', icon: 'heatmap', label: '热力图' },
  { id: 'glossary', icon: 'glossary', label: '术语库' },
];

function Rail() {
  const panel = useApp((s) => s.activePanel);
  const layout = useApp((s) => s.layout);
  const xfOpen = useApp((s) => s.xiaofangOpen);
  const leftOnRight = layout.leftOnRight;
  return (
    <nav className="rail" data-ui="rail" aria-label="主导航">
      <button className="rail-new" data-ui="new-session" data-tip="新建任务（Ctrl+N）" aria-label="新建任务" onClick={() => { useApp.getState().newSession(); useApp.getState().setPanel('sessions'); useApp.getState().setLayout({ leftVisible: true }); window.setTimeout(() => window.dispatchEvent(new Event('fc:composer-focus')), 60); }}><Icon name="plus" size={18} sw={2.2} /></button>
      {!leftOnRight && RAIL_ITEMS.map((it) => {
        const active = it.id === 'xiaofang' ? xfOpen : it.id === 'team' ? (panel === 'team' && !xfOpen) : (panel === it.id && layout.leftVisible && !xfOpen);
        return (
        <button key={it.id} className={`rail-btn ${active ? 'active' : ''}`} data-tip={it.label} aria-label={it.label} data-ui={`rail-${it.id}`}
          onClick={() => {
            const st = useApp.getState();
            if (it.id === 'xiaofang') {
              // 再点一次当前已展开的小方就退出小方页
              st.setXiaofangOpen(!st.xiaofangOpen);
              return;
            }
            if (it.id === 'team') {
              // Agent Team 独立工作台：直接占满主区，不挤压左栏
              st.setXiaofangOpen(false);
              st.setPanel('team');
              st.setLayout({ leftVisible: false });
              return;
            }
            const same = !st.xiaofangOpen && st.activePanel === it.id && st.layout.leftVisible;
            st.setXiaofangOpen(false);
            if (same) st.setLayout({ leftVisible: false });
            else { st.setPanel(it.id); st.setLayout({ leftVisible: true }); }
          }}>
          <span className="rail-ind" /><Icon name={it.icon} size={18} />
        </button>
        );
      })}
      <button className={`rail-btn ${panel === 'settings' && layout.leftVisible && !xfOpen ? 'active' : ''}`} data-tip={panel === 'settings' && layout.leftVisible && !xfOpen ? '收起设置' : '设置'} aria-label="设置" onClick={() => {
        const st = useApp.getState();
        const same = !st.xiaofangOpen && st.activePanel === 'settings' && st.layout.leftVisible;
        st.setXiaofangOpen(false);
        if (same) st.setLayout({ leftVisible: false });
        else { st.setPanel('settings'); st.setLayout({ leftVisible: true }); }
      }}><span className="rail-ind" /><Icon name="settings" size={18} /></button>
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
    // 拖拽调整宽度时关掉面板宽度过渡，避免跟手迟滞
    document.body.classList.add('fc-resizing');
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
  const onUp = () => { start.current = null; setDragging(false); document.body.classList.remove('fc-resizing'); };
  void s;
  return <div className={`resizer ${dragging ? 'dragging' : ''}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} data-ui={`resizer-${side}`} title="拖拽调整宽度（AI 也能改）" />;
}

function fmtMem(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(bytes >= 100 * 1024 ** 2 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

/** 当前对话消息正文、思考、工具参数/结果与摘要的真实字符串占用（JS 字符串按 UTF-16 每字符 2 字节） */
function currentConversationBytes(): number {
  const s = useApp.getState();
  const sess = s.sessions.find((x) => x.id === s.activeSessionId) ?? s.sessions[0];
  if (!sess) return 0;
  let chars = sess.contextSummary?.length ?? 0;
  for (const m of sess.messages) {
    chars += (m.content?.length ?? 0) + (m.thinking?.text?.length ?? 0) + (m.error?.length ?? 0);
    for (const tc of m.toolCalls ?? []) chars += (tc.name?.length ?? 0) + (tc.args?.length ?? 0) + (tc.result?.length ?? 0);
  }
  for (const t of sess.todos ?? []) chars += t.text?.length ?? 0;
  return chars * 2;
}

function MemoryStatus() {
  const [total, setTotal] = useState<number | null>(null);
  const [conv, setConv] = useState(0);
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      if (document.hidden) return;
      const mem = await nativeAppMemory();
      if (stopped) return;
      if (mem) setTotal(mem.totalBytes);
      setConv(currentConversationBytes());
    };
    void tick();
    const id = window.setInterval(() => { void tick(); }, 2000);
    return () => { stopped = true; window.clearInterval(id); };
  }, []);
  return (
    <>
      <span className="sep" />
      <span className="status-item" data-ui="status-mem">总内存 <b>{total === null ? '—' : fmtMem(total)}</b></span>
      <span className="sep" />
      <span className="status-item" data-ui="status-conv-mem">对话内存 <b>{fmtMem(conv)}</b></span>
    </>
  );
}

function StatusBar() {
  const model = useApp((s) => s.activeModel);
  const balance = useApp((s) => s.balance);
  const running = useApp((s) => s.runningSessionId !== null);
  const queued = useApp((s) => s.queue.filter((q) => q.status === 'queued').length);
  // 直接选 token 总数：流式输出时仅总 token 变化才重渲染，不再每次状态更新都全量扫描消息
  const tokens = useApp((s) => {
    const sess = s.sessions.find((x) => x.id === s.activeSessionId);
    return sess ? sess.messages.reduce((n, m) => n + (m.tokens?.in ?? 0) + (m.tokens?.out ?? 0), 0) : 0;
  });
  const stale = catalogStaleDays();
  const rt = useRuntime();
  return (
    <footer className="statusbar" data-ui="statusbar">
      <span className="status-item"><span className={`status-dot ${running ? '' : 'idle'}`} /><b>{model}</b></span>
      <span className="sep" />
      <span className="status-item">token <b>{tokens.toLocaleString('zh-CN')}</b></span>
      {rt.active && (
        <>
          <span className="sep" />
          <span className="status-item" data-ui="status-stage" title={rt.detail}>
            <span className="status-stage-dot" />{rt.label}{rt.detail ? ` · ${rt.detail}` : ''}
          </span>
          <span className="sep" />
          <span className="status-item" data-ui="status-tps"><Icon name="zap" size={11} /> <b>{rt.tokensPerSec.toFixed(1)}</b> tok/s</span>
          {(rt.files > 0 || rt.added > 0 || rt.removed > 0) && (
            <>
              <span className="sep" />
              <span className="status-item" data-ui="status-code">改动 <b>+{rt.added} -{rt.removed}</b> · {rt.files} 文件</span>
            </>
          )}
        </>
      )}
      {queued > 0 && <><span className="sep" /><span className="status-item" data-ui="status-queue">队列 <b>{queued}</b></span></>}
      <span className="sep" />
      <span className="status-item" data-ui="status-balance">余额 <b>{balance.state === 'ok' ? balance.amount : balance.state === 'loading' ? '读取中…' : balance.state === 'error' ? '读取失败' : '不可读'}</b></span>
      <span className="grow" />
      {stale > 0 && <span className="status-item" style={{ color: 'var(--warn)' }}>模型目录过期 {stale} 天</span>}
      <MemoryStatus />
    </footer>
  );
}

export default function App() {
  const tokens = useApp((s) => s.tokens);
  const layout = useApp((s) => s.layout);
  const settings = useApp((s) => s.settings);
  const [booted, setBooted] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [sysDark, setSysDark] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const themeMode = settings.themeMode ?? 'light';
  const resolvedTheme: 'light' | 'dark' = themeMode === 'system' ? (sysDark ? 'dark' : 'light') : themeMode === 'dark' ? 'dark' : 'light';
  const deckOpen = useWorkspace((s) => s.deckOpen);
  const deckMaximized = useWorkspace((s) => s.deckMaximized);
  const deckPeek = useWorkspace((s) => s.deckPeek);
  const chatCollapsed = deckOpen && deckMaximized && !deckPeek;
  // 对话区展开时直接缩成右下/左下角的 36px 圆形按钮：不经过「小卡片」中间态，也不把整块复杂 DOM 缩成缩略图。
  const [chatMorph, setChatMorph] = useState<{ sx: number; sy: number } | null>(null);
  const mainSlotRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!chatCollapsed) { setChatMorph(null); return; }
    const el = mainSlotRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(1, el.offsetWidth);
      const h = Math.max(1, el.offsetHeight);
      setChatMorph({ sx: 36 / w, sy: 36 / h });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [chatCollapsed]);

  // 点击小圆点展开对话后，鼠标离开对话区/侧边栏/浮层一段时间，再次自动最大化侧边栏
  useEffect(() => {
    if (!deckPeek) return;
    let timer = 0;
    const keepOpen = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el?.closest?.('.main-slot, .deck, .popover, .tb-menu, .modal, .dialog, .effort-pop, .open-menu, [role="dialog"]');
    };
    const onMove = (e: PointerEvent) => {
      if (keepOpen(e.target)) { if (timer) { window.clearTimeout(timer); timer = 0; } return; }
      if (!timer) timer = window.setTimeout(() => { timer = 0; if (useWorkspace.getState().deckPeek) useWorkspace.getState().setDeckPeek(false); }, 420);
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    return () => { document.removeEventListener('pointermove', onMove); if (timer) window.clearTimeout(timer); };
  }, [deckPeek]);

  useEffect(() => {
    startRemoteBridge();
    return () => stopRemoteBridge();
  }, []);

  useEffect(() => {
    const onOpenRemote = () => setRemoteOpen(true);
    window.addEventListener('fc:open-remote', onOpenRemote);
    return () => window.removeEventListener('fc:open-remote', onOpenRemote);
  }, []);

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
    const motion = useApp.getState().settings.motionLevel;
    // 启动即加载插件目录里的 .plu（按 priority 优先应用），并监听 .plu 拖入导入
    void bootPlugins();
    const stopPluginDrop = registerPluginDropHandlers();
    // 启动全屏：开启后开场动画直接以全屏（F11 状态）播放，进入主界面后保持全屏
    if (useApp.getState().settings.fullscreenLaunch) void applyFullscreen(true);
    const onFsSync = () => { void syncFullscreen(); };
    window.addEventListener('focus', onFsSync);
    document.addEventListener('fullscreenchange', onFsSync);
    // 开场动画：冷启动完整播放一次；半小时内再次启动、点击或按任意键直接进入主界面（不再每次苦等 5.6 秒）
    let seenAt = 0;
    try { seenAt = Number(localStorage.getItem('fc_splash_seen_at') || 0); localStorage.setItem('fc_splash_seen_at', String(Date.now())); } catch { /* ignore */ }
    const quick = motion !== 'off' && Date.now() - seenAt < 30 * 60 * 1000;
    const fullMs = quick ? 460 : SPLASH_MS;
    const bootAt = motion === 'off' ? 260 : motion === 'lite' ? 760 : fullMs - 320;
    const goneAt = motion === 'off' ? 280 : motion === 'lite' ? 800 : fullMs;
    let finished = false;
    const finishSplash = () => {
      if (finished) return;
      finished = true;
      setBooted(true);
      useApp.setState({ booted: true, splashDone: true });
      setShowSplash(false);
      window.removeEventListener('pointerdown', finishSplash, true);
      window.removeEventListener('keydown', finishSplash, true);
    };
    window.addEventListener('pointerdown', finishSplash, true);
    window.addEventListener('keydown', finishSplash, true);
    const t1 = window.setTimeout(() => { setBooted(true); useApp.setState({ booted: true }); }, bootAt);
    const t2 = window.setTimeout(finishSplash, goneAt);
    void refreshBalance();
    bootCatalog();
    bootOpenCode();
    void syncEnginesFromDisk();
    void bootNative().then(() => refreshBalance());
    const stopScheduler = startScheduler();
    return () => {
      window.removeEventListener('focus', onFsSync);
      document.removeEventListener('fullscreenchange', onFsSync);
      window.removeEventListener('pointerdown', finishSplash, true);
      window.removeEventListener('keydown', finishSplash, true);
      stopPluginDrop();
      window.clearTimeout(t1); window.clearTimeout(t2); stopScheduler();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useApp.getState().setCommandOpen(!useApp.getState().commandOpen);
      }
      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
        return;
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

  const fsOn = useApp((s) => s.fsOn);
  const leftEl = (
    <aside className={`panel panel-left ${layout.leftVisible ? '' : 'collapsed'}${fsOn ? ' fs-on' : ''}`} style={{ width: layout.leftVisible ? layout.leftWidth : 0 }} data-ui="left-panel" aria-hidden={!layout.leftVisible}><LeftPanel /></aside>
  );
  const rightEl = (
    <aside className={`panel panel-right ${layout.rightVisible ? '' : 'collapsed'}`} style={{ width: layout.rightVisible ? layout.rightWidth : 0 }} data-ui="right-panel" aria-hidden={!layout.rightVisible}><RightPanel /></aside>
  );

  const order: ('left' | 'main' | 'right')[] = layout.leftOnRight ? ['main', 'left', 'right'] : ['left', 'main', 'right'];
  const deckLeft = !layout.leftOnRight && layout.leftVisible ? layout.leftWidth : 0;
  const deckRight = (layout.leftOnRight && layout.leftVisible ? layout.leftWidth : 0) + (layout.rightVisible ? layout.rightWidth : 0);
  const bodyVars = { '--deck-left': `${deckLeft}px`, '--deck-right': `${deckRight}px` } as React.CSSProperties;
  const chatMorphing = chatCollapsed && !!chatMorph;
  const mainStyle = chatMorphing
    ? ({ '--chat-dot-sx': String(chatMorph!.sx), '--chat-dot-sy': String(chatMorph!.sy) } as React.CSSProperties)
    : undefined;

  return (
    <div className={`app${booted ? '' : ' is-booting'}${fsOn && !layout.leftVisible ? ' fs-float' : ''}`} data-motion={settings.motionLevel} data-ui="root">
      {showSplash && <SplashIntro dark={resolvedTheme === 'dark'} />}
      <TopBar onOpenRemote={() => setRemoteOpen(true)} />
      {fsOn && !layout.leftVisible && (
        <div className="fs-close-fab" data-ui="fullscreen-bar-float">
          <button className="fs-close-btn" data-ui="fullscreen-close" data-tip="关闭软件" aria-label="关闭软件" onClick={closeFullscreenFlow}><Icon name="x" size={15} sw={2.2} /></button>
        </div>
      )}
      <div className="shell">
        {layout.railVisible && <Rail />}
        <div className="body" style={bodyVars}>
          {order.map((k) => {
            if (k === 'left') return <React.Fragment key="left">{leftEl}{layout.leftVisible && <Resizer side="left" onDrag={setLeftW} />}</React.Fragment>;
            if (k === 'right') return <React.Fragment key="right">{layout.rightVisible && <Resizer side="right" onDrag={setRightW} />}{rightEl}</React.Fragment>;
            return (
              <div key="main" ref={mainSlotRef} className={`main-slot${chatMorphing ? ' chat-collapsing' : ''}`} style={mainStyle}>
                <MainPanel />
              </div>
            );
          })}
          <SideDeck />
          {chatCollapsed && (
            <button className="deck-chat-dot" data-ui="deck-chat-dot" data-tip="点击展开对话" aria-label="点击展开对话" onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); useWorkspace.getState().setDeckPeek(true); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); useWorkspace.getState().setDeckPeek(true); } }}>
              <Icon name="chat" size={15} />
            </button>
          )}
        </div>
      </div>
      {layout.statusBarVisible && <StatusBar />}
      <CommandPalette />
      <Dialogs />
      {remoteOpen && <RemotePairDialog onClose={() => setRemoteOpen(false)} />}
      <TooltipLayer />
    </div>
  );
}