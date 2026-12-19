import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Snapshot, SessionMeta, ArtifactItem, AskRecord, AskQuestion, LocalAttachment, ModelInfo, Message } from './types';
import { Markdown } from './Markdown';
import { ChartView, parseChart, type ChartSpec } from './Chart';
import { canUsePip, clearNotification, ensureNotificationPermission, enterPip, isNativeShell, setPipApproval, systemNotify, vibrate } from './native';

/* ---------- 小工具 ---------- */
const LS_SERVER = 'fc_m_server';
const LS_ROOM = 'fc_m_room';
function wsUrlOf(server: string, room: string): string {
  let s = server.trim();
  if (!/^(https?:|wss?:)/i.test(s)) s = 'https://' + s;
  s = s.replace(/^http/i, 'ws').replace(/\/+$/, '');
  return `${s}/ws?room=${encodeURIComponent(room.trim().toUpperCase())}&role=mobile`;
}
function fmtTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}
function defaultRelayServer(): string {
  if (isNativeShell()) return '';
  try {
    const h = location.hostname;
    if (!/^https?:$/.test(location.protocol)) return '';
    if (h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0') return '';
    return location.origin;
  } catch { return ''; }
}
const SHORT_MODEL: Record<string, string> = {};
function shortModel(name: string): string {
  if (SHORT_MODEL[name]) return SHORT_MODEL[name];
  let s = name.replace(/\s+/g, ' ').trim();
  if (s.length > 18) s = s.slice(0, 17) + '…';
  return (SHORT_MODEL[name] = s);
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const TIER_LABEL: Record<string, string> = { minimal: '最小', standard: '标准', deep: '深入', unlimited: '无上限', max: '最大', ultra: '极致' };
const TIERS = ['minimal', 'standard', 'deep', 'unlimited', 'max', 'ultra'] as const;
const ACCESS_LABEL: Record<string, string> = { readonly: '只读', ask: '询问后修改', full: '完全访问' };

/* ---------- 图标（细线 SVG，与桌面版风格一致） ---------- */
function Ico({ d, size = 18 }: { d: string; size?: number }) {
  return <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}
const ICONS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  send: 'M5 12l14-7-5 14-3-6-6-1z',
  stop: 'M7 7h10v10H7z',
  model: 'M12 3l8 5v8l-8 5-8-5V8z M12 12l8-4M12 12v9M12 12L4 8',
  image: 'M4 5h16v14H4z M8 11a1.5 1.5 0 100-3 1.5 1.5 0 000 3z M4 17l5-5 4 4 3-3 4 4',
  trash: 'M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12',
  chevron: 'M9 6l6 6-6 6',
  xf: 'M7 7h10v10H7z M9.5 11v2M14.5 11v2',
  refresh: 'M20 12a8 8 0 10-2.3 5.6M20 6v6h-6',
  pip: 'M4 6h16v12H4z M11 12h7v4h-7z',
  bell: 'M6 16V11a6 6 0 1112 0v5l1.5 2h-15L6 16z M10 20a2 2 0 004 0',
  shield: 'M12 3l7 3v5c0 4.5-2.9 7.8-7 10-4.1-2.2-7-5.5-7-10V6l7-3z M9 12l2 2 4-4',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  bolt: 'M13 2L5 13h6l-1 9 8-11h-6l1-9z',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14z M20 20l-3.6-3.6',
  chat: 'M4 5h16v11H9l-5 4V5z',
  layers: 'M12 3l9 5-9 5-9-5 9-5z M3 13l9 5 9-5',
  paste: 'M9 4h6v3H9z M7 6H5v14h14V6h-2 M8 12h8 M8 16h5',
};

/* ---------- 小方像素头像（与桌面版同一造型：亮青蓝方块 + 两只胶囊竖眼） ---------- */
function XfAvatar({ busy, size = 36 }: { busy?: boolean; size?: number }) {
  return (
    <span className={`xf-avatar${busy ? ' busy' : ''}`} style={{ width: size, height: size }} aria-hidden>
      <i className="e l" /><i className="e r" />
    </span>
  );
}

/* ---------- 配对连接页 ---------- */
function PairScreen({ initialServer, initialRoom, onConnect }: { initialServer: string; initialRoom: string; onConnect: (server: string, room: string) => void }) {
  const [server, setServer] = useState(initialServer);
  const [room, setRoom] = useState(initialRoom);
  const [link, setLink] = useState('');
  const [err, setErr] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const s = server.trim(); const r = room.trim().toUpperCase();
    if (!s || !r) { setErr('请填写中继地址和配对码'); return; }
    onConnect(s, r);
  };
  const applyLink = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    try {
      const u = new URL(text);
      const r = (u.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (!r) { setErr('链接里没有配对码（room）'); return; }
      setServer(u.origin); setRoom(r); setErr('');
    } catch { setErr('链接格式不正确'); }
  };
  const pasteLink = async () => {
    setErr('');
    try {
      const text = await navigator.clipboard.readText();
      if (text) { setLink(text); applyLink(text); return; }
    } catch { /* 无剪贴板权限时让用户手动粘贴 */ }
    if (link.trim()) applyLink(link); else setErr('请先把电脑端的手机链接粘贴到上面');
  };
  return (
    <div className="pair-page">
      <div className="pair-card">
        <div className="pair-brand"><XfAvatar size={48} /><div><h1>FangCode 手机端</h1><span>小方工作室 · 随身控制台</span></div></div>
        <p>对话、小方、Agent Team、MCP 与所有文件都留在电脑端执行；手机端只负责查看结果、发消息和处理审批。</p>
        <div className="pair-paste">
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="粘贴电脑端复制的手机链接" autoCapitalize="off" autoCorrect="off" inputMode="url" />
          <button type="button" className="btn" onClick={pasteLink}><Ico d={ICONS.paste} size={15} />解析</button>
        </div>
        <button type="button" className="btn quick-paste" onClick={pasteLink}>从剪贴板粘贴链接</button>
        <div className="pair-or"><i /><span>或者手动填写</span><i /></div>
        <form onSubmit={submit} className="pair-form">
          <label>中继地址<input value={server} onChange={(e) => setServer(e.target.value)} placeholder="https://xxx.workers.dev" autoCapitalize="off" autoCorrect="off" inputMode="url" /></label>
          <label>配对码<input value={room} onChange={(e) => setRoom(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))} placeholder="电脑端设置里显示的 6 位配对码" autoCapitalize="characters" autoCorrect="off" /></label>
          {err && <div className="pair-err">{err}</div>}
          <button type="submit" className="btn primary wide pair-go" disabled={!server.trim() || !room.trim()}>连接电脑</button>
        </form>
        <small>在电脑端「设置 → 手机端」复制手机链接，手机打开或粘贴即可自动配对。</small>
      </div>
    </div>
  );
}

/* ---------- 图片 / HTML / 图表 全屏查看器 ---------- */
type Viewer =
  | { type: 'image'; title: string; url: string }
  | { type: 'html'; title: string; html: string }
  | { type: 'chart'; title: string; spec: ChartSpec }
  | null;

function ViewerOverlay({ viewer, onClose }: { viewer: Viewer; onClose: () => void }) {
  useEffect(() => {
    if (!viewer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [viewer, onClose]);
  if (!viewer) return null;
  return (
    <div className="viewer" role="dialog" aria-modal="true" data-ui="mobile-viewer">
      <div className="viewer-bar">
        <b className="ellipsis">{viewer.title || (viewer.type === 'image' ? '图片' : viewer.type === 'html' ? 'HTML' : '图表')}</b>
        <button className="icon-btn" onClick={onClose} aria-label="关闭全屏">
          <Ico d={ICONS.close} size={20} />
        </button>
      </div>
      <div className={`viewer-body viewer-${viewer.type}`}>
        {viewer.type === 'image' && <img src={viewer.url} alt={viewer.title} />}
        {viewer.type === 'html' && (
          <iframe
            title={viewer.title || 'HTML 预览'}
            srcDoc={viewer.html}
            sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
            allow="fullscreen; autoplay"
          />
        )}
        {viewer.type === 'chart' && (
          <div className="viewer-chart">
            <div className="viewer-chart-head"><b>{viewer.spec.title}</b>{viewer.spec.subtitle && <span>{viewer.spec.subtitle}</span>}</div>
            <ChartView spec={viewer.spec} large />
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- 产物卡片：图表/图片直接显示在对话里，HTML 点开全屏可用 ---------- */
function ArtifactCard({ art, images, onOpen }: { art: ArtifactItem; images: Record<string, string>; onOpen: (v: Viewer) => void }) {
  const content = art.content || '';
  const kind = art.kind;
  const [expanded, setExpanded] = useState(false);
  if (kind === 'chart') {
    const spec = parseChart(content, art.title);
    return (
      <div className="art-card" data-ui="mobile-artifact" data-kind="chart">
        <button className="art-chart-btn" onClick={() => onOpen({ type: 'chart', title: art.title, spec })} aria-label={`全屏查看图表 ${art.title}`}>
          <div className="art-chart-head"><b>{art.title}</b><span>{spec.type} · {spec.labels.length} 项</span></div>
          <ChartView spec={spec} />
        </button>
      </div>
    );
  }
  if (kind === 'html' || kind === 'svg') {
    const doc = kind === 'svg'
      ? `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#fff}svg{max-width:96%;max-height:96%}</style></head><body>${content}</body></html>`
      : content;
    return (
      <div className="art-card art-html-card" data-ui="mobile-artifact" data-kind={kind}>
        <div className="art-html-info">
          <span className="tag">HTML</span>
          <b className="ellipsis">{art.title}</b>
        </div>
        <button className="btn primary" onClick={() => onOpen({ type: 'html', title: art.title, html: doc })}>全屏打开</button>
      </div>
    );
  }
  if (kind === 'image') {
    const src = images[content] || (/^(data:|blob:|https?:)/i.test(content) ? content : '');
    if (!src) return <div className="art-card art-note"><b>{art.title}</b><span>图片未同步</span></div>;
    return (
      <button className="md-img-btn art-img-btn" onClick={() => onOpen({ type: 'image', title: art.title, url: src })} aria-label={`全屏查看 ${art.title}`}>
        <img src={src} alt={art.title} loading="lazy" decoding="async" />
      </button>
    );
  }
  if (kind === 'markdown') {
    return <div className="art-card art-md"><b className="art-title">{art.title}</b><Markdown text={content} images={images} onOpenImage={(url, title) => onOpen({ type: 'image', title, url })} /></div>;
  }
  if (kind === 'json' || kind === 'code' || kind === 'text') {
    const shown = expanded ? content.slice(0, 12000) : content.slice(0, 600);
    return (
      <div className="art-card art-code">
        <b className="art-title">{art.title}</b>
        <pre>{shown}{!expanded && content.length > 600 ? '\n…' : ''}</pre>
        {content.length > 600 && <button className="btn small" onClick={() => setExpanded((v) => !v)}>{expanded ? '收起' : '展开全部'}</button>}
      </div>
    );
  }
  return (
    <div className="art-card art-note">
      <b className="art-title">{art.title}</b>
      <pre className="art-pre">{content.slice(0, 1200)}</pre>
    </div>
  );
}

/* ---------- 审批 / 提问卡片 ---------- */
function AskCardMobile({ ask, onCmd }: { ask: AskRecord; onCmd: (action: string, payload?: any) => void }) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [supplement, setSupplement] = useState('');
  const [sent, setSent] = useState(false);
  const qs = ask.payload?.questions || [];
  const missing = qs.some((q) => {
    if (!q.required) return false;
    const a = answers[q.id];
    return q.type === 'multi' ? !Array.isArray(a) || !a.length : !a || (typeof a === 'string' && !a.trim());
  });
  const pick = (q: AskQuestion, label: string) => {
    if (q.type === 'single') setAnswers((p) => ({ ...p, [q.id]: label }));
    else if (q.type === 'multi') setAnswers((p) => {
      const cur = Array.isArray(p[q.id]) ? [...(p[q.id] as string[])] : [];
      const i = cur.indexOf(label);
      if (i >= 0) cur.splice(i, 1); else cur.push(label);
      return { ...p, [q.id]: cur };
    });
  };
  const submit = () => {
    if (missing || sent) return;
    setSent(true);
    onCmd('answer_ask', { askId: ask.id, answers, supplement: supplement.trim() });
  };
  return (
    <div className="ask-card" data-ui="mobile-ask">
      <div className="ask-head"><span className="tag">需要你确认</span><button className="text-btn" onClick={() => onCmd('dismiss_ask', { askId: ask.id })}>收起</button></div>
      {qs.map((q) => {
        const cur = answers[q.id];
        return (
          <div key={q.id} className="ask-q">
            <div className="ask-title">{q.title}{q.required && <em> *</em>}</div>
            {q.why && <div className="ask-why">{q.why}</div>}
            {q.type === 'text' ? (
              <textarea className="ask-input" rows={2} placeholder="填写回答…" value={typeof cur === 'string' ? cur : ''} onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))} />
            ) : (
              <div className="ask-opts">
                {(q.options || []).map((op) => {
                  const on = q.type === 'multi' ? Array.isArray(cur) && cur.includes(op.label) : cur === op.label;
                  return (
                    <button key={op.label} type="button" className={`ask-opt${on ? ' on' : ''}`} onClick={() => pick(q, op.label)}>
                      <b>{op.label}</b>{op.desc && <span>{op.desc}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      <input className="ask-input" value={supplement} onChange={(e) => setSupplement(e.target.value)} placeholder={ask.payload?.supplement?.placeholder || '补充说明（可选）'} />
      <button className="btn primary wide" disabled={missing || sent} onClick={submit}>{sent ? '已提交' : '提交'}</button>
    </div>
  );
}

function ConfirmCard({ data, onCmd }: { data: NonNullable<Snapshot['confirmDialog']>; onCmd: (action: string, payload?: any) => void }) {
  return (
    <div className={`confirm-card${data.tone === 'danger' ? ' danger' : ''}`} data-ui="mobile-confirm">
      <b>{data.title}</b>
      <pre>{data.body}</pre>
      <div className="confirm-actions">
        <button className="btn" onClick={() => onCmd('confirm', { ok: false })}>{data.cancelLabel || '取消'}</button>
        <button className="btn primary" onClick={() => onCmd('confirm', { ok: true })}>{data.okLabel || '允许'}</button>
      </div>
    </div>
  );
}

/* ---------- 单条消息 ---------- */
function ToolRow({ name, args, result, status }: { name: string; args: string; result?: string; status: string }) {
  return (
    <details className={`tool-row tool-${status}`}>
      <summary><span className="tool-dot" /><b>{name}</b><span className="tool-status">{status === 'running' ? '运行中' : status === 'error' ? '失败' : status === 'blocked' ? '已拦截' : status === 'ok' ? '完成' : '等待'}</span></summary>
      {args && <pre>{args.slice(0, 1200)}</pre>}
      {result && <pre>{result.slice(0, 1800)}{result.length > 1800 ? '\n…' : ''}</pre>}
    </details>
  );
}

function MessageRow({ msg, images, onOpen, artifacts, onCmd, showAsk }: { msg: Message; images: Record<string, string>; onOpen: (v: Viewer) => void; artifacts: ArtifactItem[]; onCmd: (a: string, p?: any) => void; showAsk?: boolean }) {
  const isUser = msg.role === 'user';
  const [thinkOpen, setThinkOpen] = useState(false);
  const thinkingText = msg.thinking?.text || msg.thinking?.summary || '';
  if (isUser) {
    return (
      <div className="msg msg-user">
        <div className="bubble-user"><Markdown text={msg.content} images={images} onOpenImage={(url, title) => onOpen({ type: 'image', title, url })} /></div>
        <div className="msg-time">{fmtTime(msg.createdAt)}</div>
      </div>
    );
  }
  if (msg.role !== 'assistant') return null;
  return (
    <div className="msg msg-asst">
      <div className="msg-head">
        <XfAvatar size={20} busy={!!msg.thinking?.active} />
        <b>{msg.agentName || '小方'}</b>
        {msg.model && <span className="msg-model ellipsis">{shortModel(msg.model)}</span>}
        <span className="grow" />
        <span className="msg-time">{fmtTime(msg.createdAt)}</span>
      </div>
      {thinkingText && (
        <div className="think-box">
          <button className="think-toggle" onClick={() => setThinkOpen((v) => !v)}>
            <span>{msg.thinking?.active ? '正在思考…' : '思考过程'}{msg.thinking?.tokens ? ` · ${msg.thinking.tokens} tok` : ''}</span>
            <Ico d={thinkOpen ? 'M6 15l6-6 6 6' : ICONS.chevron} size={14} />
          </button>
          {thinkOpen && <pre className="think-text">{thinkingText.slice(0, 6000)}</pre>}
        </div>
      )}
      {!!msg.toolCalls?.length && (
        <div className="tool-list">
          {msg.toolCalls.map((tc) => <ToolRow key={tc.id} name={tc.name} args={tc.args} result={tc.result} status={tc.status} />)}
        </div>
      )}
      {msg.content ? <div className="bubble-asst"><Markdown text={msg.content} images={images} onOpenImage={(url, title) => onOpen({ type: 'image', title, url })} /></div> : msg.thinking?.active ? <div className="typing-line"><i /><i /><i /></div> : null}
      {msg.error && <div className="msg-error">{msg.error}</div>}
      {artifacts.map((a) => <ArtifactCard key={a.id} art={a} images={images} onOpen={onOpen} />)}
      {showAsk && <InjectedAskCard onCmd={onCmd} />}
    </div>
  );
}

// 占位：外部用 AskCards 内联渲染（避免每个消息组件都订阅）
function InjectedAskCard(_: { onCmd: (a: string, p?: any) => void }) { return null; }

/* ---------- 模型 / 思考 / 权限选择面板 ---------- */
function ModelSheet({ snap, onCmd, onClose }: { snap: Snapshot; onCmd: (a: string, p?: any) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const models = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return snap.models.filter((m) => !kw || m.name.toLowerCase().includes(kw) || m.id.toLowerCase().includes(kw) || m.providerId.toLowerCase().includes(kw)).slice(0, 120);
  }, [snap.models, q]);
  const active = snap.models.find((m) => m.id === snap.activeModel);
  return (
    <div className="sheet-mask" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="模型与思考设置">
        <div className="sheet-grip" />
        <div className="sheet-head"><b>模型与生成设置</b><button className="icon-btn" onClick={onClose} aria-label="关闭"><Ico d={ICONS.close} size={18} /></button></div>
        <div className="sheet-scroll">
          <div className="set-block">
            <div className="set-title"><Ico d={ICONS.bolt} size={14} />思考强度 <span className="faint">· 当前 {snap.autoTier ? '自动档' : TIER_LABEL[snap.thinkingTier] || snap.thinkingTier}</span></div>
            <div className="chip-row">
              {TIERS.map((t) => <button key={t} className={`chip chip-lg${snap.thinkingTier === t && !snap.autoTier ? ' on' : ''}`} onClick={() => onCmd('set_thinking', { thinkingTier: t })}>{TIER_LABEL[t]}</button>)}
              <button className={`chip chip-lg${snap.autoTier ? ' on' : ''}`} onClick={() => onCmd('set_thinking', { autoTier: !snap.autoTier })}>自动档 {snap.autoTier ? '开' : '关'}</button>
            </div>
          </div>
          <div className="set-block">
            <div className="set-title"><Ico d={ICONS.shield} size={14} />审批与访问权限</div>
            <div className="access-grid">
              {(['readonly', 'ask', 'full'] as const).map((p) => (
                <button key={p} className={`access-card${snap.accessPermission === p ? ' on' : ''}`} onClick={() => onCmd('set_access', { accessPermission: p })}>
                  <b>{ACCESS_LABEL[p]}</b>
                  <span>{p === 'readonly' ? '只看不改' : p === 'ask' ? '改动前先问你' : '自动执行不打断'}</span>
                </button>
              ))}
            </div>
            <div className="hint-line">「询问后修改」时，需要确认的操作会发通知到手机，并在对话顶部显示同意 / 拒绝。</div>
          </div>
          <div className="set-block">
            <div className="set-title"><Ico d={ICONS.model} size={14} />切换模型 {active && <span className="faint ellipsis">· 当前 {active.name}</span>}</div>
            <div className="sheet-search-wrap"><Ico d={ICONS.search} size={15} /><input className="sheet-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索模型 / 厂商" /></div>
            <div className="model-list">
              {models.map((m) => {
                const on = m.id === snap.activeModel && m.providerId === snap.activeProviderId;
                return (
                  <button key={`${m.providerId}:${m.id}`} className={`model-item${on ? ' on' : ''}`} onClick={() => { onCmd('set_model', { model: m.id, providerId: m.providerId }); onClose(); }}>
                    <span className="model-radio">{on && <Ico d={ICONS.check} size={13} />}</span>
                    <span className="model-info"><b>{m.name}</b><span>{m.providerId} · {m.context >= 1000 ? `${Math.round(m.context / 1000)}K 上下文` : `${m.context} 上下文`}{m.free ? ' · 免费' : ''}</span></span>
                    {m.free && <span className="tag free">免费</span>}
                  </button>
                );
              })}
              {!models.length && <div className="empty-line">没有匹配的模型</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- 会话抽屉（手机端没有常驻侧边栏） ---------- */
function SessionDrawer({ snap, onCmd, onClose }: { snap: Snapshot; onCmd: (a: string, p?: any) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [delId, setDelId] = useState('');
  useEffect(() => {
    if (!delId) return;
    const t = window.setTimeout(() => setDelId(''), 3200);
    return () => window.clearTimeout(t);
  }, [delId]);
  const kw = q.trim().toLowerCase();
  const list = snap.sessions.filter((s) => !kw || (s.title || '').toLowerCase().includes(kw) || (s.project || '').toLowerCase().includes(kw));
  const del = (s: SessionMeta) => {
    if (delId !== s.id) { setDelId(s.id); return; }
    setDelId('');
    onCmd('delete_session', { id: s.id });
  };
  const runningCount = snap.sessions.filter((s) => s.running).length;
  return (
    <div className="drawer-mask" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} data-ui="mobile-sessions">
        <div className="drawer-head">
          <div><b>对话</b><span>{snap.sessions.length} 个{runningCount ? ` · ${runningCount} 个运行中` : ''}</span></div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭会话列表"><Ico d={ICONS.close} size={18} /></button>
        </div>
        <button className="btn primary wide drawer-new" onClick={() => { onCmd('new_session'); onClose(); }}><Ico d={ICONS.plus} size={16} />新对话</button>
        {snap.sessions.length > 6 && (
          <div className="drawer-search"><Ico d={ICONS.search} size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索对话" /></div>
        )}
        <div className="drawer-list">
          {list.map((s) => (
            <div key={s.id} className={`sess-item${s.id === snap.activeSessionId ? ' on' : ''}`} onClick={() => { if (delId) { setDelId(''); return; } onCmd('select_session', { id: s.id }); onClose(); }}>
              <span className={`sess-dot${s.running ? ' run' : ''}`} />
              <div className="sess-main">
                <b className="ellipsis">{s.pinned ? '📌 ' : ''}{s.title || '新会话'}</b>
                <span>{fmtTime(s.updatedAt)} · {s.messageCount} 条{s.running ? ' · 运行中' : ''}</span>
              </div>
              <button className={`sess-del${delId === s.id ? ' confirm' : ''}`} aria-label={`删除 ${s.title}`} onClick={(e) => { e.stopPropagation(); del(s); }}>{delId === s.id ? '确认删除' : <Ico d={ICONS.trash} size={16} />}</button>
            </div>
          ))}
          {!list.length && <div className="empty-line">{kw ? '没有匹配的对话' : '还没有对话，点上面新建一个'}</div>}
        </div>
        <div className="drawer-foot">对话只保存在电脑端 · 手机端不落地存储</div>
      </aside>
    </div>
  );
}

/* ---------- 底部输入坞 ---------- */
function Composer({ mode, value, onChange, onSend, onStop, running, attachments, onPickFiles, onRemove }: {
  mode: 'chat' | 'xf'; value: string; onChange: (v: string) => void; onSend: () => void; onStop: () => void; running: boolean;
  attachments: LocalAttachment[]; onPickFiles: (files: FileList | null) => void; onRemove: (id: string) => void;
}) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(120, Math.max(24, el.scrollHeight)) + 'px';
  }, [value]);
  const placeholder = mode === 'xf' ? (running ? '小方正在处理…' : '告诉小方你要做什么…') : (running ? '电脑端正在运行任务…' : '发消息给电脑端…');
  const canSend = !running && (value.trim().length > 0 || attachments.length > 0);
  const send = () => { if (canSend) onSend(); };
  return (
    <div className="composer" data-ui="mobile-composer">
      {mode === 'chat' && attachments.length > 0 && (
        <div className="attach-row">
          {attachments.map((a) => (
            <div key={a.id} className="attach-thumb">
              <img src={a.dataUrl} alt={a.name} />
              <button aria-label="移除图片" onClick={() => onRemove(a.id)}><Ico d={ICONS.close} size={11} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="composer-row">
        {mode === 'chat' && (
          <>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { onPickFiles(e.target.files); e.target.value = ''; }} />
            <button className="composer-plus" onClick={() => fileRef.current?.click()} disabled={running} aria-label="发送图片"><Ico d={ICONS.plus} size={20} /></button>
          </>
        )}
        {mode === 'xf' && <XfAvatar size={32} busy={running} />}
        <div className="composer-input-wrap">
          <textarea
            ref={taRef}
            className="composer-input"
            data-ui="mobile-input"
            rows={1}
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!running) send(); }
            }}
            enterKeyHint="send"
            aria-label="消息输入"
          />
        </div>
        <button className={`send-btn${running ? ' stop' : ''}`} data-ui="mobile-send" onClick={running ? onStop : send} disabled={!running && !canSend} aria-label={running ? '停止' : '发送'}>
          <Ico d={running ? ICONS.stop : ICONS.send} size={18} />
        </button>
      </div>
    </div>
  );
}

/* ---------- 主应用 ---------- */
export default function App() {
  const qs = useMemo(() => new URLSearchParams(location.search), []);
  const [server, setServer] = useState(() => qs.get('server') || (() => { try { return localStorage.getItem(LS_SERVER) || ''; } catch { return ''; } })() || defaultRelayServer());
  const [room, setRoom] = useState(() => (qs.get('room') || (() => { try { return localStorage.getItem(LS_ROOM) || ''; } catch { return ''; } })() || '').trim().toUpperCase());
  const [pairOpen, setPairOpen] = useState(() => {
    const hasRoom = !!(qs.get('room') || (() => { try { return localStorage.getItem(LS_ROOM) || ''; } catch { return ''; } })());
    const hasServer = !!(qs.get('server') || (() => { try { return localStorage.getItem(LS_SERVER) || ''; } catch { return ''; } })() || defaultRelayServer());
    return !hasRoom || !hasServer;
  });
  const [status, setStatus] = useState<'idle' | 'connecting' | 'online' | 'offline'>('idle');
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [connErr, setConnErr] = useState('');
  const [retryTick, setRetryTick] = useState(0);

  const [mode, setMode] = useState<'chat' | 'xf'>('chat');
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [viewer, setViewer] = useState<Viewer>(null);
  const [input, setInput] = useState('');
  const [xfInput, setXfInput] = useState('');
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [toast, setToast] = useState('');
  const [inPip, setInPip] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const askAreaRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const scrollTick = useRef(0);
  const noticeRef = useRef<{ key: string; ts: number }>({ key: '', ts: 0 });
  const approvalSigRef = useRef('');
  const hasNative = useMemo(() => isNativeShell(), []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3000);
  }, []);

  const pushApprovalNotice = useCallback((key: string, title: string, body: string) => {
    const now = Date.now();
    if (noticeRef.current.key === key && now - noticeRef.current.ts < 10000) return;
    noticeRef.current = { key, ts: now };
    systemNotify(title, body);
    vibrate([90, 50, 90]);
    showToast(`🔔 ${title}${body ? `：${body.slice(0, 42)}` : ''}`);
  }, [showToast]);

  const sendCmd = useCallback((action: string, payload: any = {}) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== 1) { showToast('未连接到电脑端，请检查网络'); return false; }
    try { ws.send(JSON.stringify({ type: 'cmd', id: uid(), action, payload })); return true; }
    catch { showToast('发送失败'); return false; }
  }, [showToast]);

  // 原生壳：请求通知权限、监听小窗切换、处理小窗里的允许/拒绝按钮
  useEffect(() => {
    ensureNotificationPermission();
    const onPip = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      setInPip(!!detail.inPip);
    };
    window.addEventListener('fc-pip', onPip);
    window.__fcPiP = (action: 'approve' | 'reject') => {
      sendCmd('confirm', { ok: action === 'approve' });
      showToast(action === 'approve' ? '已允许' : '已拒绝');
    };
    return () => { window.removeEventListener('fc-pip', onPip); delete window.__fcPiP; };
  }, [sendCmd, showToast]);

  // WebSocket 连接（断线自动重连）
  useEffect(() => {
    if (!server || !room) return;
    let alive = true; let retry = 0; let sock: WebSocket | null = null;
    const connect = () => {
      if (!alive) return;
      setStatus('connecting'); setConnErr('');
      try { sock = new WebSocket(wsUrlOf(server, room)); }
      catch (e: any) { setStatus('offline'); setConnErr('地址格式不正确'); retry = window.setTimeout(connect, 3000); return; }
      sock.onopen = () => {
        if (!alive) { sock?.close(); return; }
        wsRef.current = sock;
        setStatus('online'); setConnErr('');
        try {
          sock!.send(JSON.stringify({ type: 'hello', role: 'mobile' }));
          sock!.send(JSON.stringify({ type: 'request_state' }));
        } catch { /* ignore */ }
      };
      sock.onmessage = (ev) => {
        if (!alive) return;
        let m: any;
        try { m = JSON.parse(String(ev.data)); } catch { return; }
        if (!m || typeof m !== 'object') return;
        if (m.type === 'state') setSnap(m as Snapshot);
        else if (m.type === 'ack' && m.ok === false && m.error) showToast(String(m.error).slice(0, 80));
      };
      sock.onerror = () => { if (alive) { setStatus('offline'); setConnErr('无法连接中继服务器'); } };
      sock.onclose = () => {
        if (!alive) return;
        if (wsRef.current === sock) wsRef.current = null;
        setStatus('offline');
        if (!connErr) setConnErr('连接已断开，正在重连…');
        retry = window.setTimeout(connect, 2500);
      };
    };
    connect();
    return () => { alive = false; window.clearTimeout(retry); try { sock?.close(); } catch { /* ignore */ } if (wsRef.current === sock) wsRef.current = null; };
  }, [server, room, retryTick, showToast]);

  const connectPair = (s: string, r: string) => {
    const sv = s.replace(/\/+$/, '');
    const rv = r.trim().toUpperCase();
    try { localStorage.setItem(LS_SERVER, sv); localStorage.setItem(LS_ROOM, rv); } catch { /* ignore */ }
    setServer(sv); setRoom(rv); setPairOpen(false); setSnap(null); setRetryTick((v) => v + 1);
  };

  // 自动贴底
  const onScroll = () => {
    const el = scrollRef.current; if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };
  const lastMsgLen = snap?.activeSession?.messages.at(-1)?.content.length ?? 0;
  const lastMsgCount = snap?.activeSession?.messages.length ?? 0;
  const lastXfLen = snap?.xiaofang.msgs.at(-1)?.content.length ?? 0;
  const lastXfCount = snap?.xiaofang.msgs.length ?? 0;
  const running = !!snap?.runningSessionId;
  const xfBusy = !!snap?.xiaofang.busy || !!snap?.xiaofang.dispatching;
  const confirmDlg = snap?.confirmDialog || null;
  const pendingAsks = snap?.asks || [];
  const approvalCount = (confirmDlg ? 1 : 0) + pendingAsks.length;
  const approvalSig = confirmDlg
    ? `c:${confirmDlg.title}:${confirmDlg.body.slice(0, 80)}`
    : pendingAsks.map((a) => `a:${a.id}`).join(',');

  // 新审批 → 发系统通知 + 震动 + 顶部提示条
  useEffect(() => {
    if (!snap) return;
    if (!approvalSig) {
      if (approvalSigRef.current) clearNotification();
      approvalSigRef.current = '';
      setPipApproval(false);
      return;
    }
    const firstAsk = pendingAsks[0];
    const askTitle = firstAsk?.payload?.questions?.[0]?.title || '小方在等你回答问题';
    const title = confirmDlg ? '小方需要你审批' : '小方有问题要问你';
    const body = confirmDlg ? `${confirmDlg.title}${confirmDlg.body ? ` · ${confirmDlg.body.slice(0, 100)}` : ''}` : askTitle;
    if (approvalSigRef.current !== approvalSig) {
      approvalSigRef.current = approvalSig;
      pushApprovalNotice(approvalSig, title, body);
    }
    setPipApproval(true, confirmDlg ? confirmDlg.title : askTitle);
  }, [approvalSig, inPip, snap, confirmDlg, pendingAsks, pushApprovalNotice]);

  useEffect(() => {
    if (confirmDlg) setPipApproval(true, confirmDlg.title);
    else if (approvalSig) setPipApproval(true, pendingAsks[0]?.payload?.questions?.[0]?.title || '需要你回答');
    else setPipApproval(false);
  }, [approvalSig, confirmDlg, pendingAsks]);

  const jumpToApproval = () => {
    setMode('chat');
    setDrawer(false);
    window.setTimeout(() => {
      const el = askAreaRef.current;
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
  };

  useEffect(() => {
    if (!stickRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const id = window.setTimeout(() => { el.scrollTop = el.scrollHeight; }, 20);
    return () => window.clearTimeout(id);
  }, [mode, snap?.activeSessionId, lastMsgCount, lastMsgLen, lastXfCount, lastXfLen, running, xfBusy, snap?.asks.length, snap?.confirmDialog]);

  // 切会话时回到最新处
  useEffect(() => {
    stickRef.current = true;
    const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight;
  }, [snap?.activeSessionId]);

  const sendChat = () => {
    const text = input.trim();
    if (running || (!text && !attachments.length)) return;
    const payloadAtts = attachments.map((a) => ({ name: a.name, dataUrl: a.dataUrl }));
    if (sendCmd('send_message', { text, sessionId: snap?.activeSessionId, attachments: payloadAtts })) {
      setInput(''); setAttachments([]); stickRef.current = true;
    }
  };
  const sendXf = () => {
    const text = xfInput.trim();
    if (xfBusy || !text) return;
    if (sendCmd('xiaofang_send', { text })) { setXfInput(''); stickRef.current = true; }
  };
  const quickSend = (text: string) => {
    if (mode === 'xf') {
      if (xfBusy) return;
      if (sendCmd('xiaofang_send', { text })) stickRef.current = true;
    } else {
      if (running) return;
      if (sendCmd('send_message', { text, sessionId: snap?.activeSessionId })) stickRef.current = true;
    }
  };
  const openPip = () => {
    if (enterPip()) showToast('已进入小窗，可继续刷别的应用');
    else showToast(canUsePip() ? '当前系统版本不支持小窗' : '小窗仅支持安卓客户端，电脑浏览器预览不可用');
  };
  const stopAll = () => {
    if (mode === 'xf') sendCmd('xiaofang_stop');
    else sendCmd('stop');
  };
  const pickFiles = (files: FileList | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files).slice(0, Math.max(0, 4 - attachments.length));
    for (const f of list) {
      if (!f.type.startsWith('image/')) { showToast('手机端目前只支持发送图片'); continue; }
      if (f.size > 6 * 1024 * 1024) { showToast(`图片过大（${(f.size / 1024 / 1024).toFixed(1)}MB，上限 6MB）`); continue; }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl.startsWith('data:image/')) return;
        setAttachments((p) => [...p, { id: uid(), name: f.name || '图片', size: f.size, dataUrl }].slice(0, 4));
      };
      reader.readAsDataURL(f);
    }
  };

if (pairOpen) return <PairScreen initialServer={server} initialRoom={room} onConnect={connectPair} />;

  // 连接中且没有快照：显示轻量等待页
  if (!snap) {
    return (
      <div className="wait-page">
        <XfAvatar size={48} busy={status === 'connecting'} />
        <b>{status === 'online' ? '已连接，正在读取电脑端数据…' : '正在连接电脑端…'}</b>
        <span>{status === 'offline' ? (connErr || '电脑端未上线或配对码不正确') : '通过 Cloudflare 中继连接，仅转发不存储'}</span>
        <div className="row gap8">
          <button className="btn" onClick={() => setRetryTick((v) => v + 1)}><Ico d={ICONS.refresh} size={15} />重试</button>
          <button className="btn" onClick={() => setPairOpen(true)}>修改配对</button>
        </div>
      </div>
    );
  }

  const active = snap.activeSession;
  const msgs = active?.messages || [];
  const artifacts = snap.artifacts || [];
  const usedArt = new Set<string>();

  const renderArtifactsFor = (msg: Message, idx: number) => {
    if (msg.role !== 'assistant') return [];
    const start = msg.createdAt;
    const nextTs = msgs[idx + 1]?.createdAt;
    const list = artifacts.filter((a) => a.ts >= start && (nextTs === undefined || a.ts < nextTs));
    list.forEach((a) => usedArt.add(a.id));
    return list;
  };
  const leftoverArtifacts = artifacts.filter((a) => !usedArt.has(a.id) && !msgs.some((m) => m.createdAt <= a.ts));

  const xf = snap.xiaofang;
  const xfArtifacts = xf.msgs.length ? artifacts.filter((a) => a.ts >= xf.msgs[0].ts).slice(-8) : [];
  const xfStatus = xf.dispatching || xf.mode === 'typing' ? (xf.toolNote ? `正在调用 ${xf.toolNote}…` : '正在敲键盘写代码…') : xf.mode === 'thinking' ? '正在思考…' : xf.mode === 'replying' ? '正在回复…' : xf.mode === 'happy' ? '想到办法了！' : xf.sleeping ? '打盹中…' : '待命中';
  const activeTitle = mode === 'xf' ? '小方' : (active?.title || '对话');
  const modelName = snap.models.find((m) => m.id === snap.activeModel)?.name || snap.activeModel || '模型';
  const firstAsk = pendingAsks[0];
  const approvalTitle = confirmDlg ? confirmDlg.title : (firstAsk?.payload?.questions?.[0]?.title || '小方在等你回答问题');
  const approvalDetail = confirmDlg ? confirmDlg.body : '需要你补充信息后小方才能继续';

  // 小窗（画中画）极简界面
  if (inPip) {
    const latestRaw = mode === 'xf' ? (xf.msgs.at(-1)?.content || '') : (msgs.at(-1)?.content || '');
    const latest = latestRaw.replace(/```[\s\S]*?```/g, ' [代码] ').replace(/[#*`>_~]/g, '').replace(/\s+/g, ' ').trim().slice(-150);
    return (
      <div className="pip-app" data-ui="mobile-pip">
        <div className="pip-head">
          {mode === 'xf' ? <XfAvatar size={24} busy={xfBusy} /> : <span className="pip-chat-dot" />}
          <b className="ellipsis">{activeTitle}</b>
          <span className={`pip-live${(running || xfBusy) ? ' on' : ''}`} />
        </div>
        {confirmDlg ? (
          <div className="pip-approval">
            <b className="ellipsis">{confirmDlg.title}</b>
            {hasNative ? (
              <span className="pip-tip">轻点小窗，点底部 ✓ / ✕ 审批</span>
            ) : (
              <div className="pip-actions">
                <button className="pip-no" onClick={() => sendCmd('confirm', { ok: false })}>{confirmDlg.cancelLabel || '拒绝'}</button>
                <button className="pip-yes" onClick={() => sendCmd('confirm', { ok: true })}>{confirmDlg.okLabel || '允许'}</button>
              </div>
            )}
          </div>
        ) : pendingAsks.length ? (
          <div className="pip-approval">
            <b className="ellipsis">{approvalTitle}</b>
            <span>小方等你回答</span>
          </div>
        ) : (
          <div className="pip-body">
            <span className="pip-status">{mode === 'xf' ? xfStatus : running ? '电脑端正在运行…' : '待命中'}</span>
            <p>{latest || (mode === 'xf' ? '告诉小方你要做什么' : '点开回复消息')}</p>
          </div>
        )}
      </div>
    );
  }

  const chatQuick = ['帮我看看当前项目状态', '解释一下最近改了什么', '继续完成上次的任务'];
  const xfQuick = ['整理一下当前对话进度', '看看团队现在在干嘛', '帮我拆解下一步任务'];
  const tm = snap.team;
  const curTeam = tm?.teams.find((t) => t.id === tm.activeId) ?? tm?.teams[0];
  const teamJobs = tm?.jobs || [];
  const workingNames = new Set(teamJobs.filter((j) => j.status === 'working').map((j) => j.memberName));

  return (
    <div className="app" data-mode={mode}>
      <header className="topbar">
        <button className="icon-btn" data-ui="mobile-menu" onClick={() => setDrawer(true)} aria-label="打开对话列表"><Ico d={ICONS.menu} size={21} /></button>
        <div className="top-title">
          <b className="ellipsis">{activeTitle}</b>
          <span className={`conn ${status}`}><i />{status === 'online' ? '电脑在线' : status === 'connecting' ? '连接中…' : '离线'}</span>
        </div>
        <button className="top-act" data-ui="mobile-pip-btn" onClick={openPip} aria-label="小窗"><Ico d={ICONS.pip} size={19} /></button>
        <button className={`top-act bell${approvalCount ? ' has' : ''}`} data-ui="mobile-bell" onClick={() => { if (approvalCount) jumpToApproval(); else showToast('暂时没有待审批事项'); }} aria-label="审批通知">
          <Ico d={ICONS.bell} size={19} />
          {approvalCount > 0 && <i className="badge">{approvalCount}</i>}
        </button>
      </header>
      <div className="tabbar">
        <div className="tabs">
          <button className={mode === 'chat' ? 'on' : ''} onClick={() => { setMode('chat'); stickRef.current = true; }}><Ico d={ICONS.chat} size={14} />对话</button>
          <button className={mode === 'xf' ? 'on' : ''} onClick={() => { setMode('xf'); stickRef.current = true; }}><XfAvatar size={15} busy={xfBusy} />小方</button>
        </div>
        <button className="opt-pill" data-ui="mobile-model" onClick={() => setSheet(true)} aria-label="模型、思考与权限设置">
          <Ico d={ICONS.model} size={12} />
          <span>{shortModel(modelName)}</span>
          <i />
          <span className="opt-tier">{snap.autoTier ? '自动' : TIER_LABEL[snap.thinkingTier] || snap.thinkingTier}</span>
        </button>
        {status !== 'online' && <button className="offline-pill" onClick={() => setRetryTick((v) => v + 1)}>离线 · 重连</button>}
      </div>

      {approvalCount > 0 && (
        <div className="approval-bar" data-ui="mobile-approval-bar">
          <span className="approval-badge"><Ico d={ICONS.shield} size={16} /></span>
          <button className="approval-copy" onClick={jumpToApproval}>
            <b className="ellipsis">{approvalTitle}</b>
            <span className="ellipsis">{approvalDetail}</span>
          </button>
          {confirmDlg ? (
            <div className="approval-actions">
              <button className="abtn no" onClick={() => sendCmd('confirm', { ok: false })}>{confirmDlg.cancelLabel || '拒绝'}</button>
              <button className="abtn yes" onClick={() => sendCmd('confirm', { ok: true })}>{confirmDlg.okLabel || '允许'}</button>
            </div>
          ) : (
            <button className="abtn yes" onClick={jumpToApproval}>去回答</button>
          )}
        </div>
      )}

      <main className="main-scroll" ref={scrollRef} onScroll={onScroll} data-ui="mobile-scroll">
        {mode === 'chat' ? (
          <div className="chat-list">
            {!active && (
              <div className="empty-state">
                <XfAvatar size={46} />
                <b>还没有对话</b>
                <span>新建一个对话，手机发消息，电脑端负责执行。</span>
                <button className="btn primary" onClick={() => sendCmd('new_session')}><Ico d={ICONS.plus} size={15} />新建对话</button>
              </div>
            )}
            {active && msgs.length === 0 && (
              <div className="empty-state">
                <XfAvatar size={46} />
                <b>{active.title || '新对话'}</b>
                <span>在手机上发消息，任务在电脑端执行；图片、图表和 HTML 会直接显示在对话里。</span>
              </div>
            )}
            {active && msgs.map((m, i) => (
              <MessageRow key={m.id} msg={m} images={snap.images || {}} onOpen={setViewer} artifacts={renderArtifactsFor(m, i)} onCmd={sendCmd} />
            ))}
            {!!leftoverArtifacts.length && (
              <div className="msg msg-asst">
                <div className="msg-head"><XfAvatar size={20} /><b>成果</b></div>
                {leftoverArtifacts.map((a) => <ArtifactCard key={a.id} art={a} images={snap.images || {}} onOpen={setViewer} />)}
              </div>
            )}
            {(!active || msgs.length === 0) && (
              <div className="quick-prompts">
                {chatQuick.map((t) => <button key={t} className="quick-prompt" onClick={() => quickSend(t)}>{t}</button>)}
              </div>
            )}
            {(!!pendingAsks.length || confirmDlg) && (
              <div className="approval-zone" ref={askAreaRef}>
                {pendingAsks.map((a) => <AskCardMobile key={a.id} ask={a} onCmd={sendCmd} />)}
                {confirmDlg && <ConfirmCard data={confirmDlg} onCmd={sendCmd} />}
              </div>
            )}
            {running && <div className="run-banner"><span className="run-dot" />电脑端正在运行任务，结果会实时同步过来…</div>}
          </div>
        ) : (
          <div className="chat-list xf-list">
            {!xf.claimed ? (
              <div className="xf-claim">
                <XfAvatar size={64} />
                <b>认领小方</b>
                <span>小方是你的总控 Agent：整理需求、拆活派发、选模型、盯审批、汇总进展。认领后手机与电脑共用同一段小方对话。</span>
                <button className="btn primary" onClick={() => sendCmd('xiaofang_claim')}>认领小方 · 盖工牌</button>
              </div>
            ) : (
              <>
                <div className="xf-hero">
                  <XfAvatar size={42} busy={xfBusy} />
                  <div className="xf-hero-info">
                    <b>小方 <span className="tag">总控 Agent</span><small>NO. {xf.badgeId}</small></b>
                    <span>{xfStatus}</span>
                  </div>
                  <button className="btn small" disabled={xfBusy} onClick={() => sendCmd('xiaofang_new_chat')}>新对话</button>
                </div>
                {curTeam && (
                  <div className="xf-team" data-ui="mobile-team">
                    <div className="xf-team-head">
                      <span className="xf-team-emoji" style={{ background: curTeam.color }}>{curTeam.emoji}</span>
                      <div className="xf-team-info">
                        <b className="ellipsis">{curTeam.name}</b>
                        <span className="ellipsis">{curTeam.members.length} 名成员{workingNames.size ? ` · ${workingNames.size} 人干活中` : ' · 待命中'}</span>
                      </div>
                      <select className="xf-team-select" value={curTeam.id} onChange={(e) => sendCmd('set_team', { id: e.target.value })} aria-label="切换 Agent Team">
                        {tm!.teams.map((t) => <option key={t.id} value={t.id}>{t.emoji} {t.name}</option>)}
                      </select>
                    </div>
                    {curTeam.members.length > 0 && (
                      <div className="xf-team-roster">
                        {curTeam.members.map((m) => (
                          <button key={m.id} className={`xf-team-chip${workingNames.has(m.name) ? ' working' : ''}`} onClick={() => { setXfInput((v) => `${v}${v && !/\s$/.test(v) ? ' ' : ''}@${m.name} `); showToast(`已 @${m.name}`); }} aria-label={`提及 ${m.name}`}>
                            <span className="xf-team-av" style={{ background: m.avatar.color }}>{m.avatar.kind === 'image' ? <img src={m.avatar.value} alt="" /> : m.avatar.value}</span>
                            <span>{m.name}</span>
                            {workingNames.has(m.name) && <i className="working-dot" />}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="xf-team-actions">
                      <button className={`xf-team-collab${tm!.collab !== false ? ' on' : ''}`} onClick={() => sendCmd('set_collab', { on: !(tm!.collab !== false) })} aria-pressed={tm!.collab !== false}>团队协作 · {tm!.collab !== false ? '开' : '关'}</button>
                      <button className="xf-team-expand" onClick={() => setTeamOpen((v) => !v)} aria-expanded={teamOpen}>
                        {teamOpen ? '收起' : `协作动态${teamJobs.length ? ` ${teamJobs.length}` : ''}`} <Ico d={teamOpen ? 'M6 15l6-6 6 6' : ICONS.chevron} size={13} />
                      </button>
                    </div>
                    {teamOpen && (
                      <div className="xf-team-more">
                        <p className="xf-team-desc">{curTeam.description || curTeam.directive || '自定义团队'}</p>
                        {!!teamJobs.length ? (
                          <div className="xf-team-jobs">
                            {[...teamJobs].reverse().slice(0, 6).map((j) => (
                              <details key={j.id} className={`xf-team-job ${j.status}`}>
                                <summary>
                                  <span className="xf-team-av" style={{ background: j.memberAvatar?.color || '#00A8CC' }}>{j.memberAvatar?.kind === 'image' ? <img src={j.memberAvatar.value} alt="" /> : (j.memberAvatar?.value || '🤖')}</span>
                                  <span className="xf-team-job-line"><b>{j.memberName}</b><em>{j.status === 'working' ? '处理中…' : j.status === 'done' ? '完成' : '失败'}</em><span className="ellipsis">{j.task}</span></span>
                                </summary>
                                <p>{j.status === 'working' ? '任务在电脑端执行中，完成后结果会出现在这里。' : (j.result || '（无结果）')}</p>
                              </details>
                            ))}
                          </div>
                        ) : <div className="xf-team-empty">还没有派活记录，让小方或电脑端派个任务试试。</div>}
                      </div>
                    )}
                  </div>
                )}
                {xf.msgs.length === 0 && (
                  <>
                    <div className="empty-state compact"><span>告诉小方你要做什么，任务会在电脑端执行。</span></div>
                    <div className="quick-prompts">
                      {xfQuick.map((t) => <button key={t} className="quick-prompt" onClick={() => quickSend(t)}>{t}</button>)}
                    </div>
                  </>
                )}
                {xf.msgs.map((m) => (
                  m.role === 'user' ? (
                    <div key={m.id} className="msg msg-user"><div className="bubble-user"><Markdown text={m.content} images={snap.images || {}} onOpenImage={(url, title) => setViewer({ type: 'image', title, url })} /></div><div className="msg-time">{fmtTime(m.ts)}</div></div>
                  ) : (
                    <div key={m.id} className="msg msg-asst">
                      <div className="msg-head"><XfAvatar size={20} busy={xfBusy} /><b>小方</b><span className="grow" /><span className="msg-time">{fmtTime(m.ts)}</span></div>
                      {m.content ? <div className="bubble-asst"><Markdown text={m.content} images={snap.images || {}} onOpenImage={(url, title) => setViewer({ type: 'image', title, url })} /></div> : xfBusy ? <div className="typing-line"><i /><i /><i /></div> : null}
                    </div>
                  )
                ))}
                {!!xfArtifacts.length && (
                  <div className="msg msg-asst">
                    <div className="msg-head"><XfAvatar size={20} /><b>成果</b></div>
                    {xfArtifacts.map((a) => <ArtifactCard key={a.id} art={a} images={snap.images || {}} onOpen={setViewer} />)}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>

      {mode === 'xf' && !xf.claimed ? null : (
        <Composer
          mode={mode}
          value={mode === 'xf' ? xfInput : input}
          onChange={mode === 'xf' ? setXfInput : setInput}
          onSend={mode === 'xf' ? sendXf : sendChat}
          onStop={stopAll}
          running={mode === 'xf' ? xfBusy : running}
          attachments={attachments}
          onPickFiles={pickFiles}
          onRemove={(id) => setAttachments((p) => p.filter((a) => a.id !== id))}
        />
      )}

      {drawer && <SessionDrawer snap={snap} onCmd={sendCmd} onClose={() => setDrawer(false)} />}
      {sheet && <ModelSheet snap={snap} onCmd={sendCmd} onClose={() => setSheet(false)} />}
      <ViewerOverlay viewer={viewer} onClose={() => setViewer(null)} />
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
