// FangCode · 侧边页：多标签查看器（localhost / 代码 / Markdown / 图片 / 任意文件）+ 无限画布
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { useWorkspace, readDragPayload, setDragPayload, type CanvasItem, type ViewerTab } from '../core/workspace';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import { ArtifactView } from './ArtifactView';
import { FileChip, FileIconBadge, useLocalImage } from './FileChip';
import { attachFromDragPayload } from '../core/attachments';
import { readTextLocal, readImageLocal, statLocal, openExternal, revealPath, pickLocalFile, fileMeta, baseName, fmtBytes, extOfPath, IMAGE_EXT, TEXT_EXT, type LocalStat } from '../core/localfs';

/* ---------------- 代码高亮（轻量） ---------------- */
const HL_RE = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/.*$|#.*$|<!--.*?-->|\b\d+(?:\.\d+)?\b)/g;
function hlLine(line: string): React.ReactNode {
  const out: React.ReactNode[] = [];
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = HL_RE.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const tok = m[0];
    const cls = /^["'`]/.test(tok) ? 'hl-str' : /^(\/\/|#|<!--)/.test(tok) ? 'hl-com' : 'hl-num';
    out.push(<span key={i++} className={cls}>{tok}</span>);
    last = m.index + tok.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

function CodeView({ text }: { text: string }) {
  const lines = useMemo(() => text.replace(/\r\n/g, '\n').split('\n'), [text]);
  if (lines.length > 4000) {
    return <pre className="code-view plain"><code>{lines.slice(0, 4000).join('\n')}</code></pre>;
  }
  return (
    <div className="code-view">
      {lines.map((ln, i) => (
        <div key={i} className="code-line">
          <span className="code-no">{i + 1}</span>
          <span className="code-tx">{hlLine(ln)}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------- 查看器 ---------------- */
function kindIcon(tab: ViewerTab): string {
  if (tab.kind === 'url') return 'globe';
  if (tab.kind === 'image') return 'image';
  if (tab.kind === 'markdown') return 'file-text';
  if (tab.kind === 'text') return 'code';
  return fileMeta(tab.source).icon;
}

function friendlyError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/not found|os error 2|No such file|无法读取/.test(m)) return '找不到这个文件或路径不存在';
  if (/invoke|不在桌面外壳|unknown command/i.test(m)) return '需要桌面版 FangCode 才能读取本机文件';
  return m.replace(/^Error:\s*/, '');
}

function ViewerTabContent({ tab, reloadKey }: { tab: ViewerTab; reloadKey: number }) {
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mdView, setMdView] = useState<'preview' | 'source'>('preview');
  const [zoom, setZoom] = useState(1);
  const [stat, setStat] = useState<LocalStat | null>(null);
  const vaultVer = useApp((s) => s.vaultFiles);
  const img = useLocalImage(tab.kind === 'image' ? tab.source : undefined, `${reloadKey}:${tab.source}`);
  const art = useApp((s) => tab.kind === 'artifact' && tab.source.startsWith('artifact:') ? s.artifacts.find((a) => a.id === tab.source.slice(9)) : undefined);

  useEffect(() => {
    let alive = true;
    setErr(null); setText(null); setStat(null);
    if (tab.kind === 'text' || tab.kind === 'markdown') {
      setLoading(true);
      readTextLocal(tab.source).then((t) => { if (alive) { setText(t); setLoading(false); } }).catch((e) => { if (alive) { setErr(friendlyError(e)); setLoading(false); } });
    } else if (tab.kind === 'file') {
      statLocal(tab.source).then((st) => { if (alive) setStat(st); }).catch(() => { /* ignore */ });
    }
    return () => { alive = false; };
  }, [tab.id, tab.source, tab.kind, reloadKey, vaultVer]);

  if (tab.kind === 'artifact') {
    if (!art) return <div className="v-empty"><Icon name="sparkles" size={22} /><p>成果已删除或不存在</p></div>;
    return <ArtifactView artifact={art} />;
  }
  if (tab.kind === 'url') {
    return (
      <div className="v-url">
        <iframe key={reloadKey} className="v-frame" src={tab.source} title={tab.title} allow="clipboard-read; clipboard-write; fullscreen" />
      </div>
    );
  }
  if (tab.kind === 'image') {
    return (
      <div className="v-image">
        <div className="v-zoom">
          <button className="v-tool" onClick={() => setZoom((z) => Math.max(0.25, +(z - 0.25).toFixed(2)))} aria-label="缩小"><Icon name="minus" size={13} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button className="v-tool" onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))} aria-label="放大"><Icon name="plus" size={13} /></button>
          <button className="v-tool" onClick={() => setZoom(1)}>适应</button>
        </div>
        {img.err ? <div className="v-empty"><Icon name="alert-circle" size={22} /><p>读不到这张图片</p><small>{tab.source}</small></div>
          : img.url ? <img className="v-img" src={img.url} alt={tab.title} style={{ transform: `scale(${zoom})` }} /> : <div className="v-empty"><span className="spinner" />读取中…</div>}
      </div>
    );
  }
  if (tab.kind === 'text' || tab.kind === 'markdown') {
    if (loading) return <div className="v-empty"><span className="spinner" />读取中…</div>;
    if (err) return <div className="v-empty"><Icon name="alert-circle" size={22} /><p>{err}</p><small>{tab.source}</small></div>;
    if (tab.kind === 'markdown') {
      return (
        <div className="v-md-wrap">
          <div className="v-md-seg">
            <button className={mdView === 'preview' ? 'on' : ''} onClick={() => setMdView('preview')}>预览</button>
            <button className={mdView === 'source' ? 'on' : ''} onClick={() => setMdView('source')}>源码</button>
          </div>
          {mdView === 'preview'
            ? <div className="v-md"><Markdown text={text ?? ''} /></div>
            : <CodeView text={text ?? ''} />}
        </div>
      );
    }
    return <div className="v-code"><CodeView text={text ?? ''} /></div>;
  }
  const meta = fileMeta(tab.source);
  const missing = stat && !stat.exists;
  return (
    <div className="v-empty v-filehero">
      <FileIconBadge path={tab.source} size={64} />
      <p className="v-filehero-name">{meta.label}{meta.ext ? ` · .${meta.ext}` : ''}</p>
      <small className="v-filehero-path">{tab.source}</small>
      {missing && <small style={{ color: 'var(--error)' }}>路径不存在或无法访问</small>}
      {stat?.exists && <small>{fmtBytes(stat.size)}{stat.modified ? ' · 修改于 ' + new Date(stat.modified).toLocaleString('zh-CN') : ''}</small>}
      <div className="v-filehero-actions">
        <button className="btn small" onClick={() => { void openExternal(tab.source).catch((e) => useApp.getState().toast(friendlyError(e), 'warn')); }}><Icon name="external" size={13} />用默认程序打开</button>
        <button className="btn small" onClick={() => { void revealPath(tab.source).then(() => undefined).catch((e) => useApp.getState().toast(friendlyError(e), 'warn')); }}><Icon name="folder" size={13} />在文件夹中显示</button>
      </div>
    </div>
  );
}

function OpenMenu({ onClose }: { onClose: () => void }) {
  const openViewer = useWorkspace((s) => s.openViewer);
  const vaultFiles = useApp((s) => s.vaultFiles);
  const files = useMemo(() => Object.keys(vaultFiles).slice(0, 40), [vaultFiles]);
  const [addr, setAddr] = useState('');
  const [picking, setPicking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const go = (s: string) => {
    const t = s.trim();
    if (!t) return;
    openViewer(t);
    setAddr('');
    onClose();
  };
  const pick = async () => {
    setPicking(true);
    try {
      const p = await pickLocalFile();
      if (p) go(p);
    } catch (e) {
      useApp.getState().toast(friendlyError(e), 'warn');
    } finally { setPicking(false); }
  };
  return (
    <div className="open-menu" data-ui="open-menu">
      <div className="open-addr">
        <Icon name="globe" size={14} />
        <input ref={inputRef} className="field" value={addr} placeholder="localhost:5173 或 D:\文件路径" onChange={(e) => setAddr(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') go(addr); if (e.key === 'Escape') onClose(); }} />
        <button className="btn small primary" onClick={() => go(addr)}>打开</button>
      </div>
      <div className="open-row">
        <button className="open-action" onClick={() => void pick()} disabled={picking}><Icon name="file-plus" size={14} />{picking ? '等待选择…' : '打开本机文件…'}</button>
        <button className="open-action" onClick={() => go('localhost:5173')}><Icon name="globe" size={14} />localhost:5173</button>
      </div>
      <div className="open-sec">工作区文件</div>
      <div className="open-files">
        {files.map((p) => (
          <button key={p} className="open-file" onClick={() => go(p)}>
            <FileIconBadge path={p} size={22} />
            <span className="ellipsis">{p}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ViewerPane() {
  const tabs = useWorkspace((s) => s.tabs);
  const activeId = useWorkspace((s) => s.activeId);
  const setActive = useWorkspace((s) => s.setActive);
  const closeTab = useWorkspace((s) => s.closeTab);
  const openViewer = useWorkspace((s) => s.openViewer);
  const vaultFiles = useApp((s) => s.vaultFiles);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const tab = tabs.find((t) => t.id === activeId) ?? null;
  const menuWrap = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!activeId) return;
    tabsRef.current?.querySelector<HTMLElement>('.vtab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs.length]);
  useEffect(() => {
    if (!menuOpen) return;
    const h = (e: MouseEvent) => { if (menuWrap.current && !menuWrap.current.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [menuOpen]);

  // 没有任何标签时，给几个工作区文件作为快捷入口
  const quick = Object.keys(vaultFiles).slice(0, 4);

  const copyPath = () => {
    if (!tab) return;
    void navigator.clipboard?.writeText(tab.source).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }).catch(() => useApp.getState().toast('复制失败', 'warn'));
  };
  const isFileKind = tab && tab.kind !== 'url';

  return (
    <div className="viewer" data-ui="viewer">
      <div className="v-tabs">
        <div className="v-tabs-scroll" ref={tabsRef} onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
          {tabs.map((t) => (
            <button key={t.id} className={`vtab ${t.id === activeId ? 'on' : ''}`} onClick={() => setActive(t.id)} title={t.source}>
              <Icon name={kindIcon(t)} size={13} />
              <span className="ellipsis">{t.title}</span>
              <span className="vtab-x" role="button" aria-label="关闭" onClick={(e) => { e.stopPropagation(); closeTab(t.id); }}><Icon name="x" size={11} /></span>
            </button>
          ))}
        </div>
        <div className="v-tabs-act" ref={menuWrap}>
          <button className={`v-tool ${menuOpen ? 'on' : ''}`} data-tip="打开网址 / 本机文件 / 工作区文件" data-ui="open-new" onClick={() => setMenuOpen((v) => !v)}><Icon name="plus" size={15} /></button>
          {menuOpen && <OpenMenu onClose={() => setMenuOpen(false)} />}
        </div>
      </div>
      {tab && (
        <div className="v-bar">
          {tab.kind === 'url'
            ? <div className="v-addr"><Icon name="lock" size={12} /><span className="ellipsis">{tab.source}</span></div>
            : <div className="v-addr"><Icon name="file-text" size={12} /><span className="ellipsis">{tab.source}</span></div>}
          <button className="v-tool" data-tip="重新读取" onClick={() => setReloadKey((k) => k + 1)}><Icon name="refresh" size={13} /></button>
          {tab.kind === 'url' && <button className="v-tool" data-tip="在系统浏览器打开" onClick={() => void openExternal(tab.source).catch((e) => useApp.getState().toast(friendlyError(e), 'warn'))}><Icon name="external" size={13} /></button>}
          {isFileKind && <button className="v-tool" data-tip={copied ? '已复制' : '复制路径'} onClick={copyPath}><Icon name={copied ? 'check' : 'copy'} size={13} /></button>}
          {isFileKind && <button className="v-tool" data-tip="用默认程序打开" onClick={() => void openExternal(tab.source).catch((e) => useApp.getState().toast(friendlyError(e), 'warn'))}><Icon name="external" size={13} /></button>}
        </div>
      )}
      <div className="v-body">
        {tab ? <ViewerTabContent tab={tab} reloadKey={reloadKey} />
          : (
            <div className="v-empty v-welcome">
              <div className="v-welcome-ic"><Icon name="layers" size={24} /></div>
              <p>侧边页</p>
              <small>网址、代码、Markdown、图片、安装包，输入路径或点右上角 + 打开</small>
              <div className="v-quick">
                {quick.map((p) => (
                  <button key={p} className="v-quick-item" onClick={() => openViewer(p)}>
                    <FileIconBadge path={p} size={26} />
                    <span className="ellipsis">{p}</span>
                    <Icon name="chevron-right" size={13} />
                  </button>
                ))}
                <button className="v-quick-item" onClick={() => openViewer('localhost:5173')}>
                  <span className="fbadge fb-url" style={{ width: 26, height: 26 }}><Icon name="globe" size={13} /></span>
                  <span className="ellipsis">localhost:5173</span>
                  <Icon name="chevron-right" size={13} />
                </button>
              </div>
            </div>
          )}
      </div>
      {tab?.kind === 'url' && <div className="v-foot">页面空白多半是对方禁止内嵌，点地址栏右侧外链用浏览器打开</div>}
    </div>
  );
}

/* ---------------- 无限画布 ---------------- */
function CanvasCard({ item, zoom }: { item: CanvasItem; zoom: number }) {
  const openViewer = useWorkspace((s) => s.openViewer);
  const moveCanvas = useWorkspace((s) => s.moveCanvas);
  const removeCanvas = useWorkspace((s) => s.removeCanvas);
  const updateCanvas = useWorkspace((s) => s.updateCanvas);
  const [noteEdit, setNoteEdit] = useState(false);
  const [noteDraft, setNoteDraft] = useState(item.content ?? '');
  const dragRef = useRef<{ sx: number; sy: number; ix: number; iy: number } | null>(null);
  const img = useLocalImage(item.kind === 'image' ? item.source : undefined, item.source);
  const meta = item.kind === 'file' && item.source ? fileMeta(item.source) : null;
  const commitNote = () => {
    const text = noteDraft.trim();
    updateCanvas(item.id, { content: text, title: text ? text.split('\n')[0].slice(0, 18) : item.title });
    setNoteEdit(false);
  };

  const sendToAgent = async () => {
    const payload = item.kind === 'url'
      ? { kind: 'url' as const, title: item.title, source: item.source }
      : item.kind === 'note'
        ? { kind: 'note' as const, title: item.title, content: item.content ?? '' }
        : { kind: (item.kind === 'image' ? 'image' : 'file') as 'image' | 'file', title: item.title, source: item.source };
    const att = await attachFromDragPayload(payload);
    useApp.setState({ attachments: [...useApp.getState().attachments, att] });
    useApp.getState().toast(`已加入输入框：${att.name}`, 'ok');
  };

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, .cv-grip, textarea, input')) return;
    e.stopPropagation();
    dragRef.current = { sx: e.clientX, sy: e.clientY, ix: item.x, iy: item.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    moveCanvas(item.id, Math.round(d.ix + (e.clientX - d.sx) / zoom), Math.round(d.iy + (e.clientY - d.sy) / zoom));
  };
  const onUp = () => { dragRef.current = null; };

  const payload = item.kind === 'url'
    ? { kind: 'url' as const, title: item.title, source: item.source }
    : item.kind === 'note'
      ? { kind: 'note' as const, title: item.title, content: item.content ?? '' }
      : { kind: (item.kind === 'image' ? 'image' : 'file') as 'image' | 'file', title: item.title, source: item.source };

  return (
    <div className={`cv-item cv-${item.kind}`} style={{ left: item.x, top: item.y }} data-canvas-id={item.id}>
      <div className="cv-card" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="cv-preview" onDoubleClick={() => { if (item.source) openViewer(item.source, { title: item.title }); else if (item.kind === 'note') { setNoteDraft(item.content ?? ''); setNoteEdit(true); } }}>
          {item.kind === 'image'
            ? (img.url ? <img src={img.url} alt={item.title} draggable={false} /> : <div className="cv-ph"><Icon name="image" size={22} /></div>)
            : item.kind === 'url'
              ? <div className="cv-ph cv-urlph"><Icon name="globe" size={22} /><span className="ellipsis">{item.title}</span></div>
              : item.kind === 'note'
                ? (noteEdit
                  ? <textarea className="cv-note-edit" autoFocus value={noteDraft} placeholder="写下想法或提示词…" onChange={(e) => setNoteDraft(e.target.value)} onBlur={commitNote} onKeyDown={(e) => { if (e.key === 'Escape') { setNoteEdit(false); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commitNote(); } }} />
                  : <div className="cv-note">{item.content || item.title}</div>)
                : <div className="cv-ph cv-fileph"><FileIconBadge path={item.source || item.title} size={38} /><span className="ellipsis">{meta?.label ?? '文件'}</span></div>}
        </div>
        <div className="cv-meta">
          <span className="cv-title ellipsis" title={item.source || item.title}>{item.title}</span>
          <button className="cv-x" onClick={() => removeCanvas(item.id)} aria-label="移出画布"><Icon name="x" size={11} /></button>
        </div>
        <div className="cv-actions">
          {item.source && <button className="cv-act" data-tip="在侧边页查看" onClick={() => openViewer(item.source!, { title: item.title })}><Icon name="eye" size={13} /></button>}
          <button className="cv-act" data-tip="加入输入框发给 Agent" onClick={() => void sendToAgent()}><Icon name="send" size={13} /></button>
          <span className="grow" />
          <span className="cv-grip" draggable title="拖到输入框或文件卡" onDragStart={(e) => setDragPayload(e, payload)}><Icon name="grip" size={13} /></span>
        </div>
      </div>
    </div>
  );
}

function CanvasPane() {
  const items = useWorkspace((s) => s.canvasItems);
  const zoom = useWorkspace((s) => s.canvasZoom);
  const panX = useWorkspace((s) => s.canvasPanX);
  const panY = useWorkspace((s) => s.canvasPanY);
  const addCanvas = useWorkspace((s) => s.addCanvas);
  const clearCanvas = useWorkspace((s) => s.clearCanvas);
  const setCanvasView = useWorkspace((s) => s.setCanvasView);
  const openViewer = useWorkspace((s) => s.openViewer);
  const vaultFiles = useApp((s) => s.vaultFiles);
  const vpRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ sx: number; sy: number; px: number; py: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const toWorld = (clientX: number, clientY: number) => {
    const r = vpRef.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return { x: Math.round((clientX - r.left - panX) / zoom), y: Math.round((clientY - r.top - panY) / zoom) };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.cv-item')) return;
    panRef.current = { sx: e.clientX, sy: e.clientY, px: panX, py: panY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = panRef.current;
    if (d) setCanvasView({ panX: d.px + (e.clientX - d.sx), panY: d.py + (e.clientY - d.sy) });
  };
  const onPointerUp = () => { panRef.current = null; };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const r = vpRef.current?.getBoundingClientRect();
    if (!r) return;
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const next = Math.max(0.35, Math.min(2, +(zoom * (e.deltaY < 0 ? 1.1 : 0.9)).toFixed(3)));
    const wx = (cx - panX) / zoom, wy = (cy - panY) / zoom;
    setCanvasView({ zoom: next, panX: cx - wx * next, panY: cy - wy * next });
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    const pos = toWorld(e.clientX, e.clientY);
    const cx = Math.max(12, pos.x - 106), cy = Math.max(12, pos.y - 56);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) {
      files.forEach((f, i) => {
        const ext = extOfPath(f.name);
        if (IMAGE_EXT.includes(ext)) addCanvas({ kind: 'image', title: f.name, source: URL.createObjectURL(f), x: cx + i * 26, y: cy + i * 26 });
        else if (TEXT_EXT.includes(ext)) { void f.slice(0, 256 * 1024).text().then((t) => addCanvas({ kind: 'file', title: f.name, source: f.name, content: t, x: cx + i * 26, y: cy + i * 26 })); }
        else addCanvas({ kind: 'file', title: f.name, source: f.name, x: cx + i * 26, y: cy + i * 26 });
      });
      return;
    }
    const p = readDragPayload(e.dataTransfer);
    if (!p) return;
    const kind: CanvasItem['kind'] = p.kind === 'url' ? 'url' : p.kind === 'note' ? 'note' : (p.kind === 'image' || (p.source && IMAGE_EXT.includes(extOfPath(p.source)))) ? 'image' : 'file';
    addCanvas({ kind, title: p.title, source: p.source, content: p.content, x: cx, y: cy });
  };

  const addSample = (kind: 'note' | 'file' | 'url') => {
    const r = vpRef.current?.getBoundingClientRect();
    const pos = toWorld((r?.left ?? 0) + (r?.width ?? 300) / 2 - 80, (r?.top ?? 0) + (r?.height ?? 300) / 2 - 60);
    if (kind === 'note') addCanvas({ kind: 'note', title: '便签', content: '便签：把想法或提示词先放这里，再拖给 Agent', ...pos });
    else if (kind === 'url') addCanvas({ kind: 'url', title: 'localhost:5173', source: 'http://localhost:5173', ...pos });
    else { const p0 = Object.keys(vaultFiles)[1] || Object.keys(vaultFiles)[0]; if (p0) addCanvas({ kind: 'file', title: baseName(p0), source: p0, ...pos }); }
  };

  return (
    <div className="canvas-pane" data-ui="canvas-pane">
      <div className="cv-toolbar">
        <button className="v-tool" data-tip="缩小" onClick={() => setCanvasView({ zoom: +(zoom * 0.9).toFixed(3) })}><Icon name="minus" size={13} /></button>
        <span className="cv-zoom">{Math.round(zoom * 100)}%</span>
        <button className="v-tool" data-tip="放大" onClick={() => setCanvasView({ zoom: +(zoom * 1.1).toFixed(3) })}><Icon name="plus" size={13} /></button>
        <button className="v-tool" data-tip="回到原点" onClick={() => setCanvasView({ zoom: 1, panX: 0, panY: 0 })}><Icon name="maximize" size={13} /></button>
        <span className="grow" />
        <button className="v-tool" data-tip="加一张便签" onClick={() => addSample('note')}><Icon name="file-plus" size={13} /></button>
        <button className="v-tool" data-tip="加一个链接卡片" onClick={() => addSample('url')}><Icon name="link" size={13} /></button>
        <button className="v-tool" data-tip="清空画布" onClick={() => { if (items.length) clearCanvas(); }}><Icon name="trash" size={13} /></button>
      </div>
      <div
        ref={vpRef}
        className={`cv-viewport ${dragOver ? 'over' : ''}`}
        data-ui="canvas-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
        onDrop={onDrop}
      >
        <div className="cv-world" style={{ transform: `translate(${panX}px, ${panY}px) scale(${zoom})` }}>
          {items.map((it) => <CanvasCard key={it.id} item={it} zoom={zoom} />)}
        </div>
        {items.length === 0 && (
          <div className="cv-hint" data-ui="canvas-hint">
            <div className="cv-hint-ic"><Icon name="box" size={26} /></div>
            <p>无限画布</p>
            <small>把回复里的文件卡、侧边页标签或图片拖进来；卡片右侧的握柄可以再拖回输入框</small>
            <div className="cv-hint-btns">
              {Object.keys(vaultFiles).slice(0, 2).map((p) => (
                <button key={p} className="btn small" onClick={() => addCanvas({ kind: 'file', title: baseName(p), source: p, x: 46 + items.length * 24, y: 46 })}><Icon name="plus" size={12} />{p}</button>
              ))}
              <button className="btn small" onClick={() => addSample('url')}><Icon name="globe" size={12} />localhost:5173</button>
            </div>
          </div>
        )}
        {dragOver && <div className="cv-drop-veil">松手放到画布</div>}
      </div>
      <div className="v-foot">拖动空白平移 · 滚轮缩放 · 双击便签编辑 · 卡片发给 Agent</div>
    </div>
  );
}

/* ---------------- 外壳 ---------------- */
const MAIN_MIN_WIDTH = 420; // 右侧查看器无论多宽，都不能把中间对话区挤到无法输入

export function SideDeck() {
  const open = useWorkspace((s) => s.deckOpen);
  const width = useWorkspace((s) => s.deckWidth);
  const mode = useWorkspace((s) => s.deckMode);
  const tabs = useWorkspace((s) => s.tabs);
  const count = useWorkspace((s) => s.canvasItems.length);
  const maximized = useWorkspace((s) => s.deckMaximized);
  const peek = useWorkspace((s) => s.deckPeek);
  const layout = useApp((s) => s.layout);
  const maxed = maximized && !peek;
  const setMode = useWorkspace((s) => s.setDeckMode);
  const closeDeck = useWorkspace((s) => s.closeDeck);
  const drag = useRef<{ sx: number; sw: number; snapped: boolean } | null>(null);
  const deckMetrics = () => {
    const body = document.querySelector('.body') as HTMLElement | null;
    const lay = useApp.getState().layout;
    const left = !lay.leftOnRight && lay.leftVisible ? lay.leftWidth : 0;
    const right = (lay.leftOnRight && lay.leftVisible ? lay.leftWidth : 0) + (lay.rightVisible ? lay.rightWidth : 0);
    const avail = Math.max(0, (body?.clientWidth ?? window.innerWidth) - left - right);
    return { avail, maxW: Math.max(320, avail - MAIN_MIN_WIDTH) };
  };
  const snapThreshold = () => {
    const { avail, maxW } = deckMetrics();
    return Math.max(320, Math.min(Math.round(avail * 0.72), maxW));
  };

  // 窗口变窄 / 开关侧栏时同步收窄查看器，避免对话区被挤成一条竖线；放大窗口后可再手动拉宽
  useEffect(() => {
    if (!open) return;
    const clampDeck = () => {
      const body = document.querySelector('.body') as HTMLElement | null;
      if (!body) return;
      const left = !layout.leftOnRight && layout.leftVisible ? layout.leftWidth : 0;
      const right = (layout.leftOnRight && layout.leftVisible ? layout.leftWidth : 0) + (layout.rightVisible ? layout.rightWidth : 0);
      const avail = Math.max(0, body.clientWidth - left - right);
      const maxW = Math.max(320, avail - MAIN_MIN_WIDTH);
      const ws = useWorkspace.getState();
      if (ws.deckWidth > maxW) ws.setDeckWidth(maxW);
    };
    clampDeck();
    window.addEventListener('resize', clampDeck);
    const body = document.querySelector('.body');
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(clampDeck) : null;
    if (body && ro) ro.observe(body);
    return () => { window.removeEventListener('resize', clampDeck); ro?.disconnect(); };
  }, [open, layout.leftOnRight, layout.leftVisible, layout.leftWidth, layout.rightVisible, layout.rightWidth]);

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const ws = useWorkspace.getState();
    const th = snapThreshold();
    const isMax = ws.deckMaximized && !ws.deckPeek;
    const shown = Math.min(ws.deckWidth, deckMetrics().maxW);
    drag.current = { sx: e.clientX, sw: isMax ? th : shown, snapped: isMax };
    document.body.classList.add('fc-resizing');
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const ws = useWorkspace.getState();
    const th = snapThreshold();
    const isMax = ws.deckMaximized && !ws.deckPeek;
    const w = d.sw + (d.sx - e.clientX);
    if (isMax) {
      // 最大化时往右拖 resizer：缩到阈值以下就脱离最大化，侧边栏回到普通可调宽度
      if (w < th * 0.94) {
        const next = Math.max(320, Math.min(deckMetrics().maxW, Math.round(w)));
        ws.setDeckMaximized(false);
        ws.setDeckWidth(next);
        drag.current = { sx: e.clientX, sw: next, snapped: false };
      }
      return;
    }
    if (!d.snapped && w >= th) {
      // 往左拖过阈值：自动吸附成最大化全屏，触发对话缩卡→圆点动画；继续拖动还能拉回
      ws.setDeckMaximized(true);
      ws.setDeckWidth(th);
      drag.current = { sx: e.clientX, sw: th, snapped: true };
      return;
    }
    ws.setDeckWidth(Math.max(320, Math.min(deckMetrics().maxW, w)));
  };
  const onUp = () => { drag.current = null; document.body.classList.remove('fc-resizing'); };

  if (!open) return null;
  return (
    <aside className={`panel deck${maxed ? ' is-max' : ''}${peek && maximized ? ' is-peek' : ''}`} style={maxed ? undefined : { width }} data-ui="side-deck" data-maximized={maxed ? '1' : '0'}>
      <div className="deck-resizer" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} data-ui="deck-resizer" />
      <div className="deck-head">
        <div className="deck-seg">
          <button className={mode === 'viewer' ? 'on' : ''} onClick={() => setMode('viewer')} data-ui="deck-tab-viewer"><Icon name="layers" size={14} />查看器{tabs.length > 0 && <span className="deck-n">{tabs.length}</span>}</button>
          <button className={mode === 'canvas' ? 'on' : ''} onClick={() => setMode('canvas')} data-ui="deck-tab-canvas"><Icon name="box" size={14} />画布{count > 0 && <span className="deck-n">{count}</span>}</button>
        </div>
        <span className="grow" />
        <button
          className={`v-tool ${maxed || (maximized && peek) ? 'on' : ''}`}
          data-tip={peek && maximized ? '回到最大化' : maxed ? '还原侧边栏' : '最大化侧边栏（占满对话区）'}
          aria-label={peek && maximized ? '回到最大化' : maxed ? '还原侧边栏' : '最大化侧边栏'}
          data-ui="deck-maximize"
          onClick={() => {
            const ws = useWorkspace.getState();
            // 对话展开（peek）期间仍处于最大化模式：点这里应直接回到最大化，而不是退出最大化
            if (ws.deckMaximized && ws.deckPeek) { ws.setDeckPeek(false); return; }
            ws.toggleDeckMaximized();
          }}
        ><Icon name={maxed ? 'minimize' : 'maximize'} size={14} /></button>
        <button className="v-tool" data-tip="收起侧边页" aria-label="收起侧边页" onClick={closeDeck}><Icon name="chevron-right" size={15} /></button>
      </div>
      {mode === 'viewer' ? <ViewerPane /> : <CanvasPane />}
    </aside>
  );
}
