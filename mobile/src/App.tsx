import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Snapshot, SessionMeta, ArtifactItem, AskRecord, AskQuestion, LocalAttachment, ModelInfo, Message, MobileTeamMember, RuntimeSnapshot } from './types';
import { Markdown } from './Markdown';
import { ChartView, parseChart, type ChartSpec } from './Chart';
import { canUsePip, clearNativePair, clearNotification, consumePairUrl, ensureNotificationPermission, enterPip, isNativeShell, loadNativePair, saveNativeFileBase64, saveNativePair, setPipApproval, systemNotify, vibrate } from './native';
import { artifactDownloadExt, resolveArtifactImage, safeFileName } from './artifacts';

/* ---------- 小工具 ---------- */
const LS_SERVER = 'fc_m_server';
const LS_ROOM = 'fc_m_room';
const LS_TOKEN = 'fc_m_token';
const LS_OUTBOX = 'fc_m_outbox';
const DEFAULT_RELAY = 'https://fc.fanggame.company';
function relayOverride(): string {
  try { return localStorage.getItem('fc:relay:override') || ''; } catch { return ''; }
}
function wsUrlOf(server: string, room: string, token: string): string {
  let s = server.trim();
  if (!/^(https?:|wss?:)/i.test(s)) s = 'https://' + s;
  s = s.replace(/^http/i, 'ws').replace(/\/+$/, '');
  return `${s}/ws?room=${encodeURIComponent(room.trim().toUpperCase())}&token=${encodeURIComponent(token.trim().toLowerCase())}&role=mobile`;
}
type OutCmd = { type: 'cmd'; id: string; action: string; payload: any };
function loadOutbox(): OutCmd[] {
  try { const a = JSON.parse(localStorage.getItem(LS_OUTBOX) || '[]'); return Array.isArray(a) ? a.filter((x) => x && x.type === 'cmd' && x.id && x.action) : []; } catch { return []; }
}
function saveOutbox(list: OutCmd[]): void {
  try { if (list.length) localStorage.setItem(LS_OUTBOX, JSON.stringify(list.slice(-30))); else localStorage.removeItem(LS_OUTBOX); } catch { /* ignore */ }
}
function parsePairLink(raw: string): { server: string; room: string; token: string } | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const u = new URL(text);
    const room = (u.searchParams.get('room') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const token = (u.searchParams.get('token') || '').trim().toLowerCase().replace(/[^a-f0-9]/g, '');
    const srvParam = (u.searchParams.get('server') || '').trim();
    const server = srvParam || (u.protocol === 'fangcode:' ? '' : u.origin);
    if (!room || !token) return null;
    return { server, room, token };
  } catch { return null; }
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
function fmtElapsed(ms?: number): string {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function dayLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  if (diff > 1 && diff < 7) return `${diff} 天前`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}
function defaultRelayServer(): string {
  const override = relayOverride();
  if (override) return override;
  return DEFAULT_RELAY;
}
const SHORT_MODEL: Record<string, string> = {};
function shortModel(name: string): string {
  if (SHORT_MODEL[name]) return SHORT_MODEL[name];
  let s = name.replace(/\s+/g, ' ').trim();
  if (s.length > 18) s = s.slice(0, 17) + '…';
  return (SHORT_MODEL[name] = s);
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const TIER_LABEL: Record<string, string> = { minimal: '轻度', standard: '中', deep: '高', unlimited: '极高', max: '最高', ultra: 'Ultra' };
const TIERS = ['minimal', 'standard', 'deep', 'unlimited', 'max', 'ultra'] as const;
const ACCESS_LABEL: Record<string, string> = { readonly: '只读', ask: '询问后修改', full: '完全访问' };

/* ---------- 图标（细线 SVG，与桌面版风格一致） ---------- */
function Ico({ d, size = 18 }: { d: string; size?: number }) {
  return <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}
const ICONS = {
  back: 'M15 5l-7 7 7 7',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  send: 'M5 12l14-7-5 14-3-6-6-1z',
  stop: 'M7 7h10v10H7z',
  model: 'M12 3l8 5v8l-8 5-8-5V8z M12 12l8-4M12 12v9M12 12L4 8',
  image: 'M4 5h16v14H4z M8 11a1.5 1.5 0 100-3 1.5 1.5 0 000 3z M4 17l5-5 4 4 3-3 4 4',
  trash: 'M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12',
  edit: 'M4 20h4l10.5-10.5-4-4L4 16z M13.5 6.5l4 4',
  chevron: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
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
  pin: 'M12 17v5 M9 3h6l-1 6 3 3H7l3-3z',
  at: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8',
  slash: 'M16 4L8 20',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  link: 'M10 13a5 5 0 0 0 7.07 0l2-2a5 5 0 0 0-7.07-7.07l-1.1 1.1 M14 11a5 5 0 0 0-7.07 0l-2 2a5 5 0 0 0 7.07 7.07l1.1-1.1',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4',
  power: 'M12 3v9 M6.3 6.3a8 8 0 1 0 11.4 0',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  phone: 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M10 18h4',
  spark: 'M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z M19 16l.7 1.5 1.5.7-1.5.7L19 20.4l-.7-1.5-1.5-.7 1.5-.7z',
  download: 'M12 4v11 M7 11l5 5 5-5 M5 20h14',
  doc: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18',
  music: 'M9 18V5l12-2v13 M9 9l12-2 M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  code: 'M8 6l-5 6 5 6 M16 6l5 6-5 6',
};
/* 手机端基础斜杠命令（在输入 / 或点「命令与技能」时置顶显示） */
const SLASH_COMMANDS: { id: string; name: string; desc: string; icon: string }[] = [
  { id: 'compact', name: '压缩上下文', desc: '保留对话，把旧消息总结为摘要，省上下文', icon: ICONS.layers },
  { id: 'reset', name: '重置上下文', desc: '清空压缩摘要，重新计算上下文', icon: ICONS.refresh },
  { id: 'clear', name: '清空当前对话', desc: '清空当前会话消息与上下文（小方端开启新对话）', icon: ICONS.trash },
  { id: 'new', name: '新建对话', desc: '新开一个对话继续', icon: ICONS.plus },
  { id: 'stop', name: '停止当前任务', desc: '停止电脑端正在执行的任务', icon: ICONS.stop },
  { id: 'model', name: '切换模型 / 思考', desc: '打开模型、思考档位与权限面板', icon: ICONS.model },
];

/* Agent Team 矢量图标（与桌面端 Icon.tsx 同源，禁止用 Emoji 充当图标） */
const TEAM_ICON_D: Record<string, string> = {
  agents: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',
  code: 'M8 8l-4 4 4 4 M16 8l4 4-4 4 M14 5l-4 14',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  palette: 'M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5S14 15 15 15h3a3 3 0 0 0 3-3c0-5-4-9-9-9z M7.5 11h.01 M10 7h.01 M15 7h.01',
  edit: 'M4 20h4l10.5-10.5-4-4L4 16z M13.5 6.5l4 4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-4-4',
  glossary: 'M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z',
  brain: 'M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5 3 3 0 0 0 2 4 3 3 0 0 0 5 1V6a2 2 0 0 0-3-2z M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5 3 3 0 0 1-2 4 3 3 0 0 1-5 1V6a2 2 0 0 1 3-2z',
  film: 'M4 5h16v14H4z M8 5v14 M16 5v14 M4 9h4 M4 15h4 M16 9h4 M16 15h4',
  music: 'M9 18V5l12-2v13 M9 9l12-2 M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  image: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6',
  sparkles: 'M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z M19 15l.8 1.8L21.5 18l-1.7.8L19 20.5l-.8-1.7L16.5 18l1.7-1.2z',
  flask: 'M10 2v7.5a2 2 0 0 1-.2.9L4.7 20.6a1 1 0 0 0 .9 1.4h12.8a1 1 0 0 0 .9-1.4l-5.1-10.2a2 2 0 0 1-.2-.9V2 M8.5 2h7 M7 16h10',
  wrench: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z',
  terminal: 'M4 5h16v14H4z M8 10l3 2-3 2 M13 14h4',
  cpu: 'M6 6h12v12H6z M9 9h6v6H9z M9 2v4 M15 2v4 M9 18v4 M15 18v4 M2 9h4 M2 15h4 M18 9h4 M18 15h4',
  layers: 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5 M3 17l9 5 9-5',
  box: 'M12 3l9 5v8l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v8',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  zap: 'M13 2L4 14h7l-1 8 9-12h-7z',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  chart: 'M4 20V10 M10 20V4 M16 20v-7 M2 20h20',
  rocket: 'M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0 M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5',
  briefcase: 'M3 7h18v13H3z M8 7V4h8v3 M3 12h18',
  gamepad: 'M6 12h4 M8 10v4 M15 13h.01 M18 11h.01 M17.32 5H6.68a4 4 0 0 0-3.98 3.59c-.1.87-.28 2.87-.61 5.25a3 3 0 0 0 5.15 2.4L9 14h6l1.76 2.24a3 3 0 0 0 5.15-2.4c-.33-2.38-.5-4.38-.61-5.25A4 4 0 0 0 17.32 5z',
  'circle-dot': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
};
function TeamGlyph({ name, size = 16 }: { name: string; size?: number }) {
  return <Ico d={TEAM_ICON_D[name] || TEAM_ICON_D.agents} size={size} />;
}

/* ---------- 小方头像（官网小方图片，失败时回退到同造型 CSS 眼睛） ---------- */
function XfAvatar({ busy, size = 36 }: { busy?: boolean; size?: number }) {
  return (
    <span className={`xf-avatar${busy ? ' busy' : ''}`} style={{ width: size, height: size }} aria-hidden>
      <img className="xf-pic" src="/xiaofang-avatar.jpg" alt="" draggable={false} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      <i className="e l" /><i className="e r" />
    </span>
  );
}

/* ---------- 等待页骨架屏（细条列表 + 内容占位，带流光与扫描高亮） ---------- */
function WaitSkeleton() {
  return (
    <div className="wait-skel" aria-hidden>
      <div className="wait-skel-card">
        <div className="wait-skel-rail">
          {Array.from({ length: 9 }).map((_, i) => <i key={i} className={i === 7 ? 'on' : ''} style={{ width: `${[22, 24, 20, 26, 23, 21, 25, 38, 22][i]}px`, animationDelay: `${i * 90}ms` }} />)}
        </div>
        <div className="wait-skel-body">
          <i style={{ width: '46%', height: 12 }} /><i style={{ width: '82%' }} /><i style={{ width: '68%' }} /><i style={{ width: '74%' }} />
          <div className="wait-skel-bubbles"><i /><i /><i /></div>
        </div>
      </div>
    </div>
  );
}

/* ---------- 配对连接页：一按剪贴板配对 / 粘贴即连 / 手动输入折叠 ---------- */
function PairScreen({ initialServer, initialRoom, initialToken, notice, onConnect }: { initialServer: string; initialRoom: string; initialToken: string; notice?: string; onConnect: (server: string, room: string, token: string) => void }) {
  const [room, setRoom] = useState(initialRoom);
  const [token, setToken] = useState(initialToken);
  const [link, setLink] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [err, setErr] = useState(notice || '');
  const [clip, setClip] = useState<{ server: string; room: string; token: string; auto: boolean } | null>(null);
  const [pasting, setPasting] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { if (notice) setErr(notice); }, [notice]);
  const go = (s: string, r: string, t: string) => {
    if (done) return;
    const sv = (s || initialServer || defaultRelayServer()).replace(/\/+$/, '');
    const rv = r.trim().toUpperCase(); const tv = t.trim().toLowerCase();
    if (!rv || !tv) { setErr('缺少配对码或配对凭据，请在电脑端重新生成二维码'); return; }
    setDone(true);
    setErr('');
    vibrate([12, 30, 12]);
    onConnect(sv, rv, tv);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    go(initialServer, room, token);
  };
  const applyLink = (raw: string, auto: boolean) => {
    const p = parsePairLink(raw);
    if (!p) { setErr('没有识别到配对链接，请确认复制的是电脑端「手机连接」里的完整链接'); return; }
    setRoom(p.room); setToken(p.token); setErr('');
    if (auto) go(p.server, p.room, p.token);
  };
  // 打开配对页时悄悄看一眼剪贴板：有配对链接就直接自动连上，不需要再点任何按钮
  useEffect(() => {
    let alive = true;
    let autoTimer = 0;
    const read = async () => {
      try {
        const text = await navigator.clipboard?.readText?.();
        if (!alive || !text) return;
        const p = parsePairLink(text);
        if (!p) return;
        let prev = '';
        try { prev = localStorage.getItem('fc_m_auto_clip') || ''; } catch { /* ignore */ }
        // 同一条旧链接只在用户主动点击时才重连，避免解绑后被旧剪贴板悄悄绑回去
        const auto = text !== prev;
        setClip({ ...p, auto });
        setRoom(p.room); setToken(p.token); setLink(text);
        if (auto) {
          try { localStorage.setItem('fc_m_auto_clip', text); } catch { /* ignore */ }
          autoTimer = window.setTimeout(() => { if (alive) go(p.server, p.room, p.token); }, 520);
        }
      } catch { /* 无权限就等用户点按钮 */ }
    };
    const t = window.setTimeout(() => { void read(); }, 220);
    return () => { alive = false; window.clearTimeout(t); window.clearTimeout(autoTimer); };
  }, []);
  const pasteLink = async () => {
    if (pasting) return;
    setPasting(true); setErr('');
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const p = parsePairLink(text);
        if (p) { setLink(text); setPasting(false); go(p.server, p.room, p.token); return; }
        setErr('剪贴板里不是配对链接，请在电脑端点「复制链接」后再试');
      } else setErr('剪贴板是空的，请在电脑端复制配对链接');
    } catch {
      if (link.trim()) applyLink(link, true);
      else { setManualOpen(true); setErr('系统没有给剪贴板权限，请长按下面的输入框粘贴配对链接'); }
    }
    setPasting(false);
  };
  const parsed = parsePairLink(link);
  return (
    <div className="pair-page" data-ui="mobile-pair">
      <div className="pair-bg" aria-hidden><i /><i /><i /></div>
      <div className="pair-hero">
        <div className="pair-orbit"><i className="pair-ring a" /><i className="pair-ring b" /><XfAvatar size={68} /></div>
        <span className="pair-eyebrow">FANGCODE MOBILE</span>
        <h1>连接你的电脑</h1>
        <p>电脑端点右上角手机图标；手机扫码，或复制链接后打开这里，会自动连上。</p>
      </div>
      <div className="pair-panel">
        {err && <div className="pair-err" data-ui="mobile-pair-err"><span>{err}</span></div>}
        {clip && (
          <button type="button" className={`pair-clip-card${clip.auto ? ' auto' : ''}`} onClick={() => go(clip.server, clip.room, clip.token)} data-ui="mobile-pair-clip">
            <span className="pair-clip-ic"><Ico d={ICONS.link} size={18} /></span>
            <span className="pair-clip-main"><b>已发现电脑配对链接</b><span>配对码 {clip.room} · {clip.auto ? '正在自动连接…' : '点一下连接'}</span></span>
            <span className="pair-clip-go">{clip.auto ? '立即连接' : '连接'}</span>
          </button>
        )}
        <button type="button" className={`pair-big-btn${pasting ? ' busy' : ''}`} onClick={() => void pasteLink()} disabled={pasting} data-ui="mobile-pair-paste">
          <span className="pair-big-ic"><Ico d={pasting ? ICONS.refresh : ICONS.paste} size={20} /></span>
          <span><b>{pasting ? '正在读取剪贴板…' : clip ? '重新读取剪贴板' : '从剪贴板读取并连接'}</b><em>复制电脑端链接后打开这里，一步自动连上</em></span>
          <Ico d={ICONS.chevron} size={17} />
        </button>
        <button type="button" className="pair-manual-toggle" onClick={() => setManualOpen((v) => !v)} aria-expanded={manualOpen} data-ui="mobile-pair-manual-toggle">
          <Ico d={manualOpen ? 'M6 15l6-6 6 6' : ICONS.down} size={14} />扫码没反应？手动粘贴链接 / 输入配对码
        </button>
        {manualOpen && (
          <>
            <form className="pair-link-form" onSubmit={(e) => { e.preventDefault(); applyLink(link, true); }}>
              <div className={`pair-link-field${parsed ? ' ok' : ''}`}>
                <Ico d={ICONS.link} size={16} />
                <input
                  value={link}
                  onChange={(e) => { const v = e.target.value; setLink(v); if (v !== link) setErr(''); }}
                  onPaste={(e) => {
                    const txt = e.clipboardData?.getData('text') || '';
                    const p = parsePairLink(txt);
                    if (p) { e.preventDefault(); setLink(txt); go(p.server, p.room, p.token); }
                  }}
                  placeholder="在这里长按粘贴配对链接"
                  autoCapitalize="off" autoCorrect="off" inputMode="url" aria-label="配对链接"
                />
                {link && <button type="button" className="pair-link-clear" onClick={() => { setLink(''); setErr(''); }} aria-label="清空"><Ico d={ICONS.close} size={13} /></button>}
              </div>
              {link.trim().length > 0 && (
                <button type="submit" className="btn primary wide pair-link-go" disabled={!parsed}>{parsed ? `连接电脑 · ${parsed.room}` : '链接还不完整'}</button>
              )}
            </form>
            <form onSubmit={submit} className="pair-form">
              <label>配对码<input value={room} onChange={(e) => setRoom(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))} placeholder="电脑端显示的 8 位配对码" autoCapitalize="characters" autoCorrect="off" /></label>
              <label>配对凭据<input value={token} onChange={(e) => setToken(e.target.value.toLowerCase().replace(/[^a-f0-9]/g, ''))} placeholder="32 位配对凭据" autoCapitalize="off" autoCorrect="off" inputMode="text" /></label>
              <button type="submit" className="btn primary wide" disabled={!room.trim() || !token.trim()}>连接电脑</button>
            </form>
          </>
        )}
        <div className="pair-trust"><Ico d={ICONS.lock} size={12} /><span>对话与文件只保存在你的电脑，中继仅转发。不解除绑定，就会一直保持连接。</span></div>
      </div>
    </div>
  );
}

/* ---------- 图片 / HTML / 图表 / 文档 全屏查看器 ---------- */
type Viewer =
  | { type: 'image'; title: string; url: string; name?: string }
  | { type: 'video'; title: string; url: string; name?: string }
  | { type: 'audio'; title: string; url: string; name?: string }
  | { type: 'html'; title: string; html: string; name?: string }
  | { type: 'chart'; title: string; spec: ChartSpec; raw?: string; name?: string }
  | { type: 'doc'; title: string; kind: string; content: string; name?: string }
  | null;

function viewerForArtifact(art: ArtifactItem, images: Record<string, string>): Viewer {
  const content = art.content || '';
  if (art.kind === 'image') {
    const url = resolveArtifactImage(art, images);
    return url ? { type: 'image', title: art.title, url, name: safeFileName(art.title, artifactDownloadExt(art) || '.png') } : null;
  }
  if (art.kind === 'video' || art.kind === 'audio') {
    const url = resolveArtifactImage(art, images);
    return url ? { type: art.kind, title: art.title, url, name: safeFileName(art.title, artifactDownloadExt(art)) } : null;
  }
  if (art.kind === 'html' || art.kind === 'svg') {
    const doc = art.kind === 'svg'
      ? `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#fff}svg{max-width:96%;max-height:96%}</style></head><body>${content}</body></html>`
      : content;
    return { type: 'html', title: art.title, html: doc, name: safeFileName(art.title, art.kind === 'svg' ? '.svg' : '.html') };
  }
  if (art.kind === 'chart') {
    return { type: 'chart', title: art.title, spec: parseChart(content, art.title), raw: content, name: safeFileName(art.title, '.json') };
  }
  return { type: 'doc', title: art.title, kind: art.kind, content, name: safeFileName(art.title, artifactDownloadExt(art) || '.txt') };
}

function triggerDownloadHref(href: string, name: string): void {
  try {
    const a = document.createElement('a');
    a.href = href; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
  } catch { /* ignore */ }
}

function downloadBlob(text: string, mime: string, name: string): void {
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    triggerDownloadHref(url, name);
    window.setTimeout(() => URL.revokeObjectURL(url), 1800);
  } catch { /* ignore */ }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const i = dataUrl.indexOf(',');
  const head = dataUrl.slice(0, i);
  const body = dataUrl.slice(i + 1);
  const mime = /^data:([^;,]+)/.exec(head)?.[1] || 'application/octet-stream';
  if (/;base64/i.test(head)) {
    const bin = atob(body);
    const arr = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
    return new Blob([arr], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

async function tryNativeSave(blob: Blob, name: string): Promise<boolean> {
  if (!isNativeShell()) return false;
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
    const i = dataUrl.indexOf(',');
    const mime = /^data:([^;,]+)/.exec(dataUrl.slice(0, i))?.[1] || blob.type || 'application/octet-stream';
    return saveNativeFileBase64(dataUrl.slice(i + 1), mime, name);
  } catch { return false; }
}

async function fetchAsBlob(url: string): Promise<Blob | null> {
  try {
    if (/^data:/i.test(url)) return dataUrlToBlob(url);
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    return await res.blob();
  } catch { return null; }
}

async function downloadViewer(v: NonNullable<Viewer>, toast: (m: string) => void): Promise<void> {
  try {
    if (v.type === 'image' || v.type === 'video' || v.type === 'audio') {
      const name = v.name || safeFileName(v.title, v.type === 'video' ? '.mp4' : v.type === 'audio' ? '.mp3' : '.png');
      const blob = await fetchAsBlob(v.url);
      if (blob && await tryNativeSave(blob, name)) { toast('已保存到系统下载 FangCode 文件夹'); return; }
      triggerDownloadHref(v.url, name);
      return;
    }
    if (v.type === 'html') {
      const name = v.name || safeFileName(v.title, '.html');
      if (await tryNativeSave(new Blob([v.html], { type: 'text/html;charset=utf-8' }), name)) { toast('已保存到系统下载 FangCode 文件夹'); return; }
      downloadBlob(v.html, 'text/html;charset=utf-8', name);
      return;
    }
    if (v.type === 'chart') {
      const name = v.name || safeFileName(v.title, '.json');
      const text = v.raw || JSON.stringify(v.spec, null, 2);
      if (await tryNativeSave(new Blob([text], { type: 'application/json;charset=utf-8' }), name)) { toast('已保存到系统下载 FangCode 文件夹'); return; }
      downloadBlob(text, 'application/json;charset=utf-8', name);
      return;
    }
    const extMap: Record<string, [string, string]> = {
      markdown: ['.md', 'text/markdown;charset=utf-8'], csv: ['.csv', 'text/csv;charset=utf-8'],
      json: ['.json', 'application/json;charset=utf-8'], code: ['.txt', 'text/plain;charset=utf-8'],
      text: ['.txt', 'text/plain;charset=utf-8'], html: ['.html', 'text/html;charset=utf-8'],
      svg: ['.svg', 'image/svg+xml;charset=utf-8'],
    };
    const [ext, mime] = extMap[v.kind] || ['.txt', 'text/plain;charset=utf-8'];
    const name = v.name || safeFileName(v.title, ext);
    if (await tryNativeSave(new Blob([v.content], { type: mime }), name)) { toast('已保存到系统下载 FangCode 文件夹'); return; }
    downloadBlob(v.content, mime, name);
  } catch {
    toast('下载失败，请长按内容保存');
  }
}

function ViewerOverlay({ viewer, onClose, onOpen, images, artifacts, onToast }: {
  viewer: Viewer; onClose: () => void; onOpen: (v: Viewer) => void;
  images?: Record<string, string>; artifacts?: Record<string, ArtifactItem>; onToast?: (m: string) => void;
}) {
  useEffect(() => {
    if (!viewer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [viewer, onClose]);
  if (!viewer) return null;
  const title = viewer.title || (viewer.type === 'image' ? '图片' : viewer.type === 'video' ? '视频' : viewer.type === 'audio' ? '音频' : viewer.type === 'html' ? 'HTML' : viewer.type === 'chart' ? '图表' : '文档');
  return (
    <div className="viewer" role="dialog" aria-modal="true" data-ui="mobile-viewer" data-viewer-type={viewer.type}>
      <div className="viewer-bar">
        <b className="ellipsis">{title}</b>
        <button className="viewer-dl" data-ui="mobile-viewer-download" onClick={() => { void downloadViewer(viewer, (m) => onToast?.(m)); }} aria-label="下载">
          <Ico d={ICONS.download} size={17} /><span>下载</span>
        </button>
        <button className="icon-btn" onClick={onClose} aria-label="关闭全屏">
          <Ico d={ICONS.close} size={20} />
        </button>
      </div>
      <div className={`viewer-body viewer-${viewer.type}`}>
        {viewer.type === 'image' && <img src={viewer.url} alt={viewer.title} />}
        {viewer.type === 'video' && <video className="viewer-video" src={viewer.url} controls playsInline preload="metadata" aria-label={viewer.title} />}
        {viewer.type === 'audio' && (
          <div className="viewer-audio">
            <span className="viewer-audio-ico"><Ico d={ICONS.music} size={26} /></span>
            <b>{viewer.title}</b>
            <audio src={viewer.url} controls preload="metadata" aria-label={viewer.title} />
          </div>
        )}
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
        {viewer.type === 'doc' && (
          viewer.kind === 'markdown'
            ? <div className="viewer-doc-inner md"><Markdown text={viewer.content} images={images} artifacts={artifacts} onOpenImage={(url, t) => onOpen({ type: 'image', title: t, url })} onOpenArtifact={(art) => { const nv = viewerForArtifact(art, images || {}); if (nv) onOpen(nv); }} /></div>
            : <pre className="viewer-doc-inner viewer-doc-pre">{viewer.content.slice(0, 120000)}</pre>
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

function MessageRow({ msg, images, onOpen, artifacts, onOpenArtifact, onCmd, showAsk }: {
  msg: Message; images: Record<string, string>; onOpen: (v: Viewer) => void;
  artifacts?: Record<string, ArtifactItem>; onOpenArtifact?: (art: ArtifactItem) => void;
  onCmd: (a: string, p?: any) => void; showAsk?: boolean;
}) {
  const isUser = msg.role === 'user';
  const [thinkOpen, setThinkOpen] = useState(false);
  const thinkingText = msg.thinking?.text || msg.thinking?.summary || '';
  if (isUser) {
    return (
      <div className="msg msg-user">
        <div className="bubble-user"><Markdown text={msg.content} images={images} artifacts={artifacts} onOpenImage={(url, title) => onOpen({ type: 'image', title, url })} onOpenArtifact={onOpenArtifact} /></div>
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
      {msg.content ? <div className="bubble-asst"><Markdown text={msg.content} images={images} artifacts={artifacts} onOpenImage={(url, title) => onOpen({ type: 'image', title, url })} onOpenArtifact={onOpenArtifact} /></div> : msg.thinking?.active ? <div className="typing-line"><i /><i /><i /></div> : null}
      {msg.error && <div className="msg-error">{msg.error}</div>}
      {showAsk && <InjectedAskCard onCmd={onCmd} />}
    </div>
  );
}

// 占位：外部用 AskCards 内联渲染（避免每个消息组件都订阅）
function InjectedAskCard(_: { onCmd: (a: string, p?: any) => void }) { return null; }

/* ---------- 模型 / 思考 / 权限选择面板 ---------- */
/** 底部面板下拉关闭：按住顶部手柄或标题栏往下拖，松手超过阈值就关闭 */
function useSheetDrag(onClose: () => void) {
  const [drag, setDrag] = useState(0);
  const dragRef = useRef(0);
  const start = useRef<{ y: number; t: number } | null>(null);
  const set = (v: number) => { dragRef.current = v; setDrag(v); };
  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      start.current = { y: e.clientY, t: Date.now() };
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!start.current) return;
      const dy = e.clientY - start.current.y;
      set(Math.max(0, dy));
    },
    onPointerUp: () => {
      const s = start.current; start.current = null;
      const d = dragRef.current;
      set(0);
      if (s && (d > 96 || (d > 36 && Date.now() - s.t < 240))) onClose();
    },
    onPointerCancel: () => { start.current = null; set(0); },
  };
  const style: React.CSSProperties | undefined = drag > 0
    ? { transform: `translate3d(0, ${drag}px, 0)`, transition: 'none', animation: 'none', opacity: Math.max(0.55, 1 - drag / 420) }
    : undefined;
  return { style, handlers };
}

function ModelSheet({ snap, onCmd, onClose }: { snap: Snapshot; onCmd: (a: string, p?: any) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const models = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return snap.models.filter((m) => !kw || m.name.toLowerCase().includes(kw) || m.id.toLowerCase().includes(kw) || m.providerId.toLowerCase().includes(kw)).slice(0, 120);
  }, [snap.models, q]);
  const active = snap.models.find((m) => m.id === snap.activeModel);
  // 思考档位：本地乐观状态 + 松手只发一次命令，拖动/点按即时跟手，不再等电脑快照往返
  const [optTier, setOptTier] = useState<Snapshot['thinkingTier']>(snap.thinkingTier);
  const [optAuto, setOptAuto] = useState(!!snap.autoTier);
  const [optFast, setOptFast] = useState(!!snap.fastMode);
  const [dragPct, setDragPct] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const dragTierRef = useRef<Snapshot['thinkingTier']>(snap.thinkingTier);
  const trackRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!draggingRef.current) setOptTier(snap.thinkingTier); }, [snap.thinkingTier]);
  useEffect(() => { if (!draggingRef.current) setOptAuto(!!snap.autoTier); }, [snap.autoTier]);
  useEffect(() => { setOptFast(!!snap.fastMode); }, [snap.fastMode]);
  const tierIdx = Math.max(0, TIERS.indexOf(optTier as typeof TIERS[number]));
  const shownPct = dragPct ?? tierIdx / (TIERS.length - 1);
  const shownIdx = Math.round(shownPct * (TIERS.length - 1));
  const thumbPos = `calc(16px + (100% - 32px) * ${shownPct})`;
  const fillW = `calc(32px + (100% - 32px) * ${shownPct})`;
  const sendTier = (id: Snapshot['thinkingTier']) => {
    setOptTier(id); setOptAuto(false);
    onCmd('set_thinking', { thinkingTier: id, autoTier: false });
  };
  const pctFromX = (clientX: number): number => {
    const el = trackRef.current; if (!el) return shownPct;
    const r = el.getBoundingClientRect();
    const usable = Math.max(1, r.width - 32);
    return Math.max(0, Math.min(1, (clientX - r.left - 16) / usable));
  };
  const previewX = (clientX: number): Snapshot['thinkingTier'] => {
    const p = pctFromX(clientX);
    const id = TIERS[Math.round(p * (TIERS.length - 1))];
    dragTierRef.current = id;
    setDragPct(p); setOptTier(id);
    return id;
  };
  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    draggingRef.current = true; setDragging(true);
    dragTierRef.current = optTier;
    previewX(e.clientX);
  };
  const moveDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    previewX(e.clientX);
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false; setDragging(false);
    const p = e.type === 'pointercancel' ? null : pctFromX(e.clientX);
    const finalTier = p == null ? dragTierRef.current : TIERS[Math.round(p * (TIERS.length - 1))];
    setDragPct(null);
    setOptTier(finalTier);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (finalTier !== snap.thinkingTier || snap.autoTier) {
      setOptAuto(false);
      onCmd('set_thinking', { thinkingTier: finalTier, autoTier: false });
    }
  };
  const cycleTier = () => {
    const next = TIERS[(tierIdx + 1) % TIERS.length];
    if (dragPct != null) return;
    sendTier(next);
  };
  const toggleAuto = () => {
    const next = !optAuto;
    setOptAuto(next);
    onCmd('set_thinking', { autoTier: next });
  };
  const toggleFast = () => {
    const next = !optFast;
    setOptFast(next);
    onCmd('set_fast', { fastMode: next });
  };
  const focusModels = () => {
    const el = document.getElementById('m-model-search') as HTMLInputElement | null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => el?.focus(), 220);
  };
  return (
    <section className="full-page model-page" data-ui="model-page" role="dialog" aria-label="模型与思考设置">
      <header className="fp-top">
        <button type="button" className="fp-back" onClick={onClose} aria-label="返回"><Ico d={ICONS.back} size={22} /></button>
        <div className="fp-title"><b>模型与思考</b><span>思考强度 · 模型 · 访问权限</span></div>
        <button type="button" className="fp-close" onClick={onClose} aria-label="关闭"><Ico d={ICONS.close} size={18} /></button>
      </header>
      <div className="fp-scroll sheet-scroll">
          <div className="set-block">
            <div className="set-title"><Ico d={ICONS.bolt} size={14} />思考强度 <span className="faint">· 与电脑端同步</span></div>
            <div className={`m-effort${optTier === 'ultra' ? ' is-ultra' : ''}${optFast ? ' is-fast' : ''}`} data-ui="effort-card">
              <div className="m-effort-top">
                <button type="button" className={`m-effort-fast${optFast ? ' on' : ''}`} data-ui="fast-btn" aria-label="高速模式" aria-pressed={optFast} onClick={toggleFast}>
                  <Ico d={ICONS.bolt} size={17} />
                </button>
                <button type="button" className="m-effort-level" data-ui="effort-level-pill" aria-label="切换下一档" onClick={cycleTier}>
                  <span key={optAuto ? 'auto' : optTier} className="m-effort-level-text">{optAuto ? '自动' : TIER_LABEL[optTier]}</span>
                  <Ico d={ICONS.chevron} size={14} />
                </button>
                <button type="button" className="m-effort-reset" data-ui="effort-reset" aria-label="重置为中" onClick={() => sendTier('standard')}>
                  <Ico d={ICONS.refresh} size={16} />
                </button>
              </div>
              <button type="button" className="m-effort-model" onClick={focusModels}>
                <Ico d={ICONS.model} size={13} /><span className="ellipsis">{active?.name || '未选择模型'}</span><Ico d={ICONS.down} size={12} />
              </button>
              <div
                className={`m-effort-slider${dragging ? ' dragging' : ''}`}
                data-ui="effort-slider"
                role="slider"
                aria-label="思考强度"
                aria-valuemin={0}
                aria-valuemax={TIERS.length - 1}
                aria-valuenow={tierIdx}
                aria-valuetext={TIER_LABEL[optTier]}
                onPointerDown={startDrag}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <div className="m-effort-track" ref={trackRef}>
                  <div className="m-effort-rail" aria-hidden="true">
                    <div className="m-effort-fill" style={{ width: fillW }} />
                    <div className="m-effort-shine" style={{ width: fillW }} />
                  </div>
                  {TIERS.map((t, i) => {
                    const p = i / (TIERS.length - 1);
                    return <span key={t} className={`m-effort-dot${i <= shownIdx ? ' in' : ''}${i === shownIdx ? ' cur' : ''}`} style={{ left: `calc(16px + (100% - 32px) * ${p})` }} />;
                  })}
                  <span className="m-effort-thumb" style={{ left: thumbPos }} />
                </div>
              </div>
              <div className="m-effort-foot">
                <button type="button" className={`m-effort-auto${optAuto ? ' on' : ''}`} data-ui="auto-tier" aria-pressed={optAuto} onClick={toggleAuto}>
                  <i /><span>自动档</span>
                </button>
                <span className="m-effort-hint">{optAuto ? '自动档 · 按任务自动分配强度' : optFast ? '高速模式已开启' : optTier === 'ultra' ? 'Ultra · 最高强度深度思考' : '拖动滑块或点按轨道切换档位'}</span>
              </div>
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
            <div className="sheet-search-wrap"><Ico d={ICONS.search} size={15} /><input id="m-model-search" className="sheet-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索模型 / 厂商" /></div>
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
    </section>
  );
}

/* ---------- 连接与设置面板（小窗、重连、解除绑定） ---------- */
function MoreSheet({ server, room, status, pcOnline, onClose, onPip, onRetry, onUnbind }: {
  server: string; room: string; status: 'idle' | 'connecting' | 'online' | 'offline'; pcOnline: boolean;
  onClose: () => void; onPip: () => void; onRetry: () => void; onUnbind: () => void;
}) {
  const [arm, setArm] = useState(false);
  useEffect(() => {
    if (!arm) return;
    const t = window.setTimeout(() => setArm(false), 4000);
    return () => window.clearTimeout(t);
  }, [arm]);
  const live = status === 'online' && pcOnline;
  return (
    <section className="full-page more-page" data-ui="mobile-more" role="dialog" aria-label="连接与设置">
      <header className="fp-top">
        <button type="button" className="fp-back" onClick={onClose} aria-label="返回"><Ico d={ICONS.back} size={22} /></button>
        <div className="fp-title"><b>连接与设置</b><span>配对状态 · 小窗 · 绑定管理</span></div>
        <button type="button" className="fp-close" onClick={onClose} aria-label="关闭"><Ico d={ICONS.close} size={18} /></button>
      </header>
      <div className="fp-scroll more-scroll">
          <div className="more-conn-card">
            <span className={`more-conn-orb ${live ? 'live' : status}`}><Ico d={ICONS.phone} size={19} /></span>
            <div className="more-conn-info">
              <b>{status === 'online' ? (pcOnline ? '电脑在线' : '电脑离线') : status === 'connecting' ? '正在连接中继…' : status === 'offline' ? '连接已断开' : '尚未连接'}</b>
              <span>配对码 {room || '—'} · {live ? '实时同步中' : '消息会自动暂存并补发'}</span>
            </div>
            <span className={`more-live${live ? ' on' : ''}`}><i />{live ? '在线' : '待命'}</span>
          </div>
          <div className="more-list">
            <button type="button" data-ui="mobile-more-pip" onClick={() => { onClose(); window.setTimeout(onPip, 200); }}>
              <span className="more-row-ic"><Ico d={ICONS.pip} size={18} /></span>
              <span className="more-row-txt"><b>小窗悬浮</b><em>切到别的应用时继续看任务进度</em></span>
              <Ico d={ICONS.chevron} size={15} />
            </button>
            <button type="button" data-ui="mobile-more-retry" onClick={() => { onRetry(); onClose(); }}>
              <span className="more-row-ic"><Ico d={ICONS.refresh} size={18} /></span>
              <span className="more-row-txt"><b>重新连接中继</b><em>网络切换或长时间后台后手动唤醒</em></span>
              <Ico d={ICONS.chevron} size={15} />
            </button>
          </div>
          <div className="more-relay"><span>固定中继</span><b className="ellipsis">{server.replace(/^https?:\/\//i, '')}</b></div>
          <div className="more-note"><Ico d={ICONS.lock} size={13} /><p>绑定信息同时保存在手机本地与电脑端。重启手机、重启电脑或中继升级都不会断开，只有点下面才会解除。</p></div>
          <button type="button" className={`more-unbind${arm ? ' arm' : ''}`} data-ui="mobile-unbind" onClick={() => { if (!arm) { setArm(true); vibrate(18); return; } onUnbind(); }}>
            <Ico d={ICONS.power} size={16} /><span>{arm ? '再点一次：确认解除绑定' : '解除绑定'}</span>
          </button>
          <div className="more-foot">FangCode Mobile · 1.0.8</div>
      </div>
    </section>
  );
}

/* ---------- 微信式整页会话列表（点顶栏左侧返回键/标题进入，选中即进入对话） ---------- */
function SessionSheet({ snap, onCmd, onClose, onPick, onNew }: {
  snap: Snapshot; onCmd: (a: string, p?: any) => void; onClose: () => void;
  onPick: (id: string) => void; onNew: () => void;
}) {
  const [q, setQ] = useState('');
  const [manage, setManage] = useState(false);
  const [editing, setEditing] = useState('');
  const [title, setTitle] = useState('');
  const [delId, setDelId] = useState('');
  useEffect(() => {
    if (!delId) return;
    const t = window.setTimeout(() => setDelId(''), 3200);
    return () => window.clearTimeout(t);
  }, [delId]);
  const kw = q.trim().toLowerCase();
  const list = snap.sessions.filter((s) => !kw || (s.title || '').toLowerCase().includes(kw) || (s.project || '').toLowerCase().includes(kw));
  const runningCount = snap.sessions.filter((s) => s.running).length;
  const saveTitle = (id: string) => {
    const v = title.trim();
    if (v) onCmd('rename_session', { id, title: v });
    setEditing('');
  };
  return (
    <section className="conv-page" data-ui="mobile-conv-sheet" aria-label="对话列表">
      <header className="conv-page-top">
        <button type="button" className="conv-page-back" data-ui="mobile-conv-back" onClick={onClose} aria-label="返回当前对话"><Ico d={ICONS.back} size={22} /></button>
        <div className="conv-page-head">
          <b>对话</b>
          <span>{snap.sessions.length} 个{runningCount ? ` · ${runningCount} 个运行中` : ''}</span>
        </div>
        {snap.sessions.length > 0 && (
          <button type="button" className={`conv-page-edit${manage ? ' on' : ''}`} data-ui="mobile-conv-manage"
            onClick={() => { setManage((v) => !v); setEditing(''); setDelId(''); }}>{manage ? '完成' : '编辑'}</button>
        )}
        <button type="button" className="conv-page-new" data-ui="mobile-conv-new" onClick={onNew} aria-label="新建对话"><Ico d={ICONS.plus} size={18} /><span>新建</span></button>
      </header>
      {snap.sessions.length > 2 && (
        <div className="conv-page-search" data-ui="mobile-conv-search">
          <Ico d={ICONS.search} size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索对话标题或项目" aria-label="搜索对话" />
          {q && <button type="button" className="conv-page-clear" onClick={() => setQ('')} aria-label="清空搜索"><Ico d={ICONS.close} size={12} /></button>}
        </div>
      )}
      <div className="conv-page-list">
        {list.map((s, i) => {
          const on = s.id === snap.activeSessionId;
          const isEdit = editing === s.id;
          return (
            <div key={s.id} className={`conv-row${on ? ' on' : ''}${manage ? ' manage' : ''}`} style={{ animationDelay: `${Math.min(i, 10) * 22}ms` }} data-ui="mobile-conv-item"
              onClick={() => {
                if (isEdit) return;
                if (delId) { setDelId(''); return; }
                if (manage) return;
                onPick(s.id);
              }}>
              <span className={`conv-row-av${on ? ' on' : ''}`}>
                <Ico d={ICONS.chat} size={20} />
                {s.running && <i className="conv-row-live" />}
              </span>
              <div className="conv-row-main">
                {isEdit ? (
                  <input className="conv-row-input" autoFocus value={title} onChange={(e) => setTitle(e.target.value.slice(0, 60))}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveTitle(s.id); } else if (e.key === 'Escape') { setEditing(''); } }}
                    onBlur={() => saveTitle(s.id)} placeholder="对话标题" />
                ) : (
                  <div className="conv-row-titleline">
                    {s.pinned && <span className="conv-row-pin">置顶</span>}
                    <span className="conv-row-title ellipsis">{s.title || '新会话'}</span>
                    {on && <span className="conv-row-cur">当前</span>}
                  </div>
                )}
                <div className="conv-row-sub">
                  <span>{fmtTime(s.updatedAt)}</span>
                  <i />
                  <span>{s.messageCount} 条消息</span>
                  {s.project && <><i /><span className="ellipsis">{s.project}</span></>}
                  {s.running && <><i /><span className="run-txt">运行中</span></>}
                </div>
              </div>
              {manage && !isEdit && (
                <div className="conv-row-acts">
                  <button type="button" className="conv-row-act" aria-label={`重命名 ${s.title}`} data-ui="mobile-conv-rename"
                    onClick={(e) => { e.stopPropagation(); setEditing(s.id); setTitle(s.title || ''); setDelId(''); }}><Ico d={ICONS.edit} size={17} /></button>
                  <button type="button" className={`conv-row-act danger${delId === s.id ? ' confirm' : ''}`} aria-label={`删除 ${s.title}`} data-ui="mobile-conv-delete"
                    onClick={(e) => { e.stopPropagation(); if (delId !== s.id) { setDelId(s.id); setEditing(''); return; } setDelId(''); onCmd('delete_session', { id: s.id }); }}>
                    {delId === s.id ? '确认' : <Ico d={ICONS.trash} size={17} />}
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {!list.length && (
          <div className="conv-page-empty">
            <span className="conv-page-empty-ic"><Ico d={ICONS.chat} size={26} /></span>
            <b>{kw ? '没有匹配的对话' : '还没有对话'}</b>
            <span>{kw ? '换个关键词试试' : '点右上角「新建」开始一个对话'}</span>
          </div>
        )}
      </div>
      <div className="conv-page-foot"><Ico d={ICONS.lock} size={11} />对话只保存在电脑端 · 点击任意一条立即进入</div>
    </section>
  );
}

/* ---------- 底部输入坞 ---------- */
function Composer({ mode, value, onChange, onSend, onStop, running, attachments, onPickFiles, onRemove, teamMembers, skills, onRunCommand }: {
  mode: 'chat' | 'xf'; value: string; onChange: (v: string) => void; onSend: () => void; onStop: () => void; running: boolean;
  attachments: LocalAttachment[]; onPickFiles: (files: FileList | null) => void; onRemove: (id: string) => void;
  teamMembers?: MobileTeamMember[]; skills?: NonNullable<Snapshot['skills']>;
  onRunCommand: (id: string) => void;
}) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  // 首屏默认值只取一次，之后 React 不再碰 textarea 的 defaultValue，避免安卓语音输入法组合态被重置
  const initialValueRef = useRef(value);
  const emittedRef = useRef(value);
  const pendingExternalRef = useRef<string | null>(null);
  const [picker, setPicker] = useState<{ kind: 'member' | 'slash'; query: string; start: number; end: number } | null>(null);
  const grow = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(120, Math.max(24, el.scrollHeight)) + 'px';
  };
  // 只做“外部清空/外部赋值”的单向同步：输入中（聚焦或组合态）绝不回写 el.value，
  // 否则安卓语音输入法每来一个中间结果都会被回写重置组合区，导致整句前缀重复叠加。
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    if (value === emittedRef.current) return;
    emittedRef.current = value;
    if (composingRef.current) { pendingExternalRef.current = value; return; }
    // 发送/清空/重置上下文必须立刻反映到输入框；其他外部替换等失焦再落盘
    if (value !== '' && document.activeElement === el) { pendingExternalRef.current = value; return; }
    pendingExternalRef.current = null;
    if (el.value !== value) el.value = value;
    grow(el);
  }, [value]);
  // 被任何原生焦点框缠上时，直接把整条焦点链路的内联 outline 清掉（安卓 WebView 的默认焦点环）
  const killFocusRing = () => {
    const start = taRef.current;
    for (let n: HTMLElement | null = start; n && n !== document.body; n = n.parentElement) {
      n.style.setProperty('outline', 'none', 'important');
      n.style.setProperty('-webkit-focus-ring-color', 'transparent', 'important');
      n.style.setProperty('-webkit-tap-highlight-color', 'transparent', 'important');
    }
  };
  const commitValue = (v: string) => { emittedRef.current = v; onChange(v); };
  useEffect(() => { if (!picker) return; const onDown = (e: PointerEvent) => { const el = e.target as Element | null; if (el?.closest?.('.m-picker, .composer')) return; setPicker(null); }; document.addEventListener('pointerdown', onDown); return () => document.removeEventListener('pointerdown', onDown); }, [picker]);
  useEffect(() => { setPicker(null); }, [mode]);
  const syncPick = (v: string, caret: number) => {
    if (composingRef.current) return;
    const before = v.slice(0, Math.max(0, caret));
    const m = before.match(/(?:^|[\s(（])([@/])([^\s@/]{0,24})$/);
    if (!m || (m[1] === '@' && mode !== 'xf')) { setPicker(null); return; }
    const query = m[2];
    setPicker({ kind: m[1] === '@' ? 'member' : 'slash', query, start: before.length - query.length - 1, end: before.length });
  };
  const pq = picker?.query.trim().toLowerCase() ?? '';
  const members = picker?.kind === 'member' ? (teamMembers || []).filter((m) => !pq || `${m.name} ${m.role} ${m.skills.join(' ')}`.toLowerCase().includes(pq)) : [];
  const cmdList = picker?.kind === 'slash' ? SLASH_COMMANDS.filter((c) => !pq || `${c.id} ${c.name} ${c.desc}`.toLowerCase().includes(pq)) : [];
  const skillList = picker?.kind === 'slash' && mode === 'xf' ? (skills || []).filter((k) => !pq || `${k.id} ${k.name} ${k.desc} ${k.category}`.toLowerCase().includes(pq)) : [];
  const writeInput = (next: string, caret?: number) => {
    const el = taRef.current;
    if (el) { el.value = next; grow(el); }
    commitValue(next);
    if (caret !== undefined) {
      setTimeout(() => {
        const n = taRef.current; if (!n) return;
        n.focus();
        try { n.setSelectionRange(caret, caret); } catch { /* noop */ }
      }, 30);
    }
  };
  const pick = (token: string) => {
    if (!picker) return;
    const cur = taRef.current?.value ?? value;
    const b = cur.slice(0, picker.start); const a = cur.slice(picker.end);
    setPicker(null);
    writeInput(`${b}${token}${a}`, b.length + token.length);
  };
  const runCommand = (id: string) => {
    setPicker(null);
    writeInput('', 0);
    onRunCommand(id);
  };
  const openPick = (kind: 'member' | 'slash') => {
    const el = taRef.current;
    const cur = el?.value ?? value;
    const start = el?.selectionStart ?? cur.length;
    const end = el?.selectionEnd ?? start;
    const ch = kind === 'member' ? '@' : '/';
    const next = `${cur.slice(0, start)}${ch}${cur.slice(end)}`;
    if (el) { el.value = next; grow(el); }
    commitValue(next);
    setPicker({ kind, query: '', start, end: start + 1 });
    setTimeout(() => {
      const n = taRef.current; if (!n) return;
      n.focus();
      try { n.setSelectionRange(start + 1, start + 1); } catch { /* noop */ }
    }, 30);
  };
  const placeholder = mode === 'xf' ? (running ? '小方正在处理…' : '告诉小方做什么…') : (running ? '电脑端正在运行任务…' : '发消息给电脑端…');
  const canSend = !running && (value.trim().length > 0 || attachments.length > 0);
  const send = () => {
    if (!canSend) return;
    setPicker(null);
    onSend();
  };
  const slashTotal = cmdList.length + skillList.length;
  return (
    <div className="composer" data-ui="mobile-composer" onFocusCapture={killFocusRing}>
      {mode === 'chat' && attachments.length > 0 && (
        <div className="attach-row">
          {attachments.map((a) => (
            <div key={a.id} className="attach-thumb">
              <img src={a.dataUrl} alt={a.name} />
              <button type="button" aria-label="移除图片" onClick={() => onRemove(a.id)}><Ico d={ICONS.close} size={11} /></button>
            </div>
          ))}
        </div>
      )}
      {picker && (
        <div className="m-picker" data-ui="mobile-picker">
          <div className="m-picker-head">
            <span className={`m-picker-ic ${picker.kind}`}><Ico d={picker.kind === 'member' ? ICONS.at : ICONS.slash} size={13} /></span>
            <b>{picker.kind === 'member' ? '点名团队成员' : (mode === 'xf' ? '命令与技能' : '命令与上下文')}</b>
            <span>{picker.kind === 'member' ? `${teamMembers?.length || 0} 人` : `${slashTotal} 项`}</span>
            {picker.query && <em>筛选：{picker.query}</em>}
            <span className="grow" />
            <button type="button" className="m-picker-close" onClick={() => setPicker(null)} aria-label="关闭选择器"><Ico d={ICONS.close} size={13} /></button>
          </div>
          <div className="m-picker-list">
            {picker.kind === 'member' ? (
              members.length ? members.map((m) => (
                <button type="button" key={m.id} className="m-picker-item" data-ui="mobile-picker-member" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(`@${m.name} `)}>
                  <span className="xf-team-av" style={{ background: m.avatar.color }}>{m.avatar.kind === 'image' ? <img src={m.avatar.value} alt="" /> : <TeamGlyph name={m.avatar.value} size={15} />}</span>
                  <span className="m-picker-main"><b><span className="m-picker-name ellipsis">@{m.name}</span></b><em>{m.role || '成员'} · {m.skills.length ? m.skills.slice(0, 3).join(' / ') : '通用'}</em></span>
                  <span className="m-picker-go">点名</span>
                </button>
              )) : <div className="m-picker-empty">{teamMembers?.length ? `没有匹配「${picker.query}」的成员` : '当前团队还没有成员，可在电脑端 Agent Team 工作台添加'}</div>
            ) : (
              <>
                {cmdList.length > 0 && (
                  <>
                    <div className="m-picker-sec" data-ui="mobile-picker-sec">基础命令 · 点按立即执行</div>
                    {cmdList.map((c) => (
                      <button type="button" key={c.id} className="m-picker-item cmd" data-ui="mobile-picker-cmd" onMouseDown={(e) => e.preventDefault()} onClick={() => runCommand(c.id)}>
                        <span className="m-picker-ic cmd"><Ico d={c.icon} size={14} /></span>
                        <span className="m-picker-main"><b><span className="m-picker-name ellipsis">{c.name}</span><em className="m-picker-id">/{c.id}</em></b><em>{c.desc}</em></span>
                        <span className="m-picker-go">执行</span>
                      </button>
                    ))}
                  </>
                )}
                {skillList.length > 0 && (
                  <div className="m-picker-sec" data-ui="mobile-picker-sec">技能 · 选中后插入输入框</div>
                )}
                {skillList.map((k) => (
                  <button type="button" key={k.id} className="m-picker-item" data-ui="mobile-picker-skill" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(`/${k.id} `)}>
                    <span className="m-picker-ic skill"><Ico d={ICONS.slash} size={14} /></span>
                    <span className="m-picker-main"><b><span className="m-picker-name ellipsis">{k.name}</span><em className="m-picker-id">/{k.id}</em></b><em>{k.desc}</em></span>
                    <span className="m-picker-go">调用</span>
                  </button>
                ))}
                {!slashTotal && <div className="m-picker-empty">没有匹配「{picker.query}」的命令或技能，试试 compact / reset / clear 或技能名</div>}
              </>
            )}
          </div>
          <div className="m-picker-foot">{picker.kind === 'member' ? '选择后插入输入框，发送时生效；也可以直接继续打字筛选。' : (mode === 'xf' ? '基础命令立即执行；技能选中后插入输入框，发送时生效。' : '基础命令立即执行，也可以直接输入 /compact 等后发送。')}</div>
        </div>
      )}
      {mode === 'chat' ? (
        <div className="composer-tools" data-ui="mobile-composer-tools">
          <button type="button" className="tool-chip" data-ui="mobile-cmd-btn" onClick={() => openPick('slash')}><Ico d={ICONS.slash} size={14} />命令与上下文</button>
          <span className="tool-hint">输入 / 唤起压缩、重置、清空</span>
        </div>
      ) : (
        <div className="composer-tools" data-ui="mobile-composer-tools">
          <button type="button" className="tool-chip" data-ui="mobile-at-btn" onClick={() => openPick('member')}><Ico d={ICONS.at} size={14} />点名成员</button>
          <button type="button" className="tool-chip" data-ui="mobile-skill-btn" onClick={() => openPick('slash')}><Ico d={ICONS.slash} size={14} />命令与技能</button>
          <span className="tool-hint">输入 @ 或 / 唤起</span>
        </div>
      )}
      <div className={`composer-dock${value.trim() ? ' has-text' : ''}${running ? ' is-running' : ''}`}>
        {mode === 'chat' && (
          <>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { onPickFiles(e.target.files); e.target.value = ''; }} />
            <button type="button" className="composer-plus" data-ui="mobile-attach" onClick={() => fileRef.current?.click()} disabled={running} aria-label="发送图片"><Ico d={ICONS.plus} size={20} /></button>
          </>
        )}
        <textarea
          ref={taRef}
          className="composer-input"
          data-ui="mobile-input"
          rows={1}
          defaultValue={initialValueRef.current}
          placeholder={placeholder}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          onFocus={killFocusRing}
          onBlur={(e) => {
            // 失焦时把输入期间暂存的外部值（例如切换对话）补写进来
            const el = e.currentTarget;
            if (pendingExternalRef.current !== null) {
              const v = pendingExternalRef.current; pendingExternalRef.current = null;
              emittedRef.current = v;
              if (el.value !== v) el.value = v;
              grow(el);
            }
          }}
          onCompositionStart={() => { composingRef.current = true; killFocusRing(); }}
          onCompositionEnd={(e) => {
            composingRef.current = false;
            const el = e.currentTarget; grow(el);
            commitValue(el.value);
            syncPick(el.value, el.selectionStart ?? el.value.length);
            if (pendingExternalRef.current !== null) {
              const v = pendingExternalRef.current; pendingExternalRef.current = null;
              emittedRef.current = v;
              el.value = v;
              grow(el);
              onChange(v);
            }
          }}
          onChange={(e) => {
            const el = e.currentTarget;
            grow(el);
            commitValue(el.value);
            if (!composingRef.current) syncPick(el.value, el.selectionStart ?? el.value.length);
          }}
          onClick={(e) => syncPick(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
          onKeyDown={(e) => {
            if (picker && !e.nativeEvent.isComposing) {
              if (e.key === 'Escape') { e.preventDefault(); setPicker(null); return; }
              if (e.key === 'Enter') {
                e.preventDefault();
                if (picker.kind === 'member' && members.length) pick(`@${members[0].name} `);
                else if (picker.kind === 'slash' && cmdList.length) runCommand(cmdList[0].id);
                else if (picker.kind === 'slash' && skillList.length) pick(`/${skillList[0].id} `);
                else { setPicker(null); if (!running && ((taRef.current?.value || '').trim() || attachments.length)) onSend(); }
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!running) send(); }
          }}
          enterKeyHint="send"
          aria-label="消息输入"
        />
        <button type="button" className={`send-btn${running ? ' stop' : ''}`} data-ui="mobile-send" onClick={running ? onStop : send} disabled={!running && !canSend} aria-label={running ? '停止' : '发送'}>
          <Ico d={running ? ICONS.stop : ICONS.send} size={18} />
        </button>
      </div>
    </div>
  );
}

/* ---------- 主应用 ---------- */
function shortChangePath(path: string): string {
  const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 3) return parts.join('/') || String(path || '');
  return '…/' + parts.slice(-3).join('/');
}

/** 对话末尾的代码改动总目录：每个文件加了多少、减了多少，以及总计 */
function ChangesSummary({ code, live }: { code?: RuntimeSnapshot['code']; live?: boolean }) {
  if (!code || !(code.files || code.added || code.removed)) return null;
  const changes = code.changes || [];
  return (
    <section className={`chg-summary${live ? ' live' : ''}`} data-ui="mobile-changes-summary">
      <div className="chg-head">
        <span className="chg-title"><Ico d={ICONS.code} size={13} />代码改动总览</span>
        <span className="chg-total">
          <em className="plus">+{code.added}</em>
          <em className="minus">-{code.removed}</em>
          <i>{code.files} 个文件</i>
        </span>
      </div>
      {changes.length > 0 && (
        <div className="chg-list">
          {changes.map((c) => (
            <div className="chg-row" key={c.path}>
              <span className="chg-path ellipsis" title={c.path}>{shortChangePath(c.path)}</span>
              <span className="chg-num"><em className="plus">+{c.added}</em><em className="minus">-{c.removed}</em></span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default function App() {
  const qs = useMemo(() => new URLSearchParams(location.search), []);
  const stored = useMemo(() => {
    const np = loadNativePair();
    try {
      const room = (localStorage.getItem(LS_ROOM) || '').trim().toUpperCase() || np?.room || '';
      const token = (localStorage.getItem(LS_TOKEN) || '').trim().toLowerCase() || np?.token || '';
      const srv = localStorage.getItem(LS_SERVER) || np?.server || '';
      if (room && token && np && (!localStorage.getItem(LS_ROOM) || !localStorage.getItem(LS_TOKEN))) {
        try { localStorage.setItem(LS_ROOM, room); localStorage.setItem(LS_TOKEN, token); if (srv) localStorage.setItem(LS_SERVER, srv); } catch { /* ignore */ }
      }
      return { server: srv, room, token };
    } catch { return { server: np?.server || '', room: np?.room || '', token: np?.token || '' }; }
  }, []);
  const initialPair = useMemo(() => {
    const r = (qs.get('room') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const t = (qs.get('token') || '').trim().toLowerCase().replace(/[^a-f0-9]/g, '');
    if (!r || !t) return null;
    // 固定中继：不沿用旧版本残留的局域网地址，除非本次链接/本地显式覆盖了 server
    const sv = (qs.get('server') || relayOverride() || DEFAULT_RELAY).replace(/\/+$/, '');
    return { server: sv, room: r, token: t };
  }, [qs]);
  const preferredPair = stored.room && stored.token ? stored : null;
  const [server, setServer] = useState(() => (preferredPair ? (preferredPair.server || relayOverride() || DEFAULT_RELAY) : initialPair?.server || relayOverride() || DEFAULT_RELAY));
  const [room, setRoom] = useState(() => preferredPair?.room || initialPair?.room || '');
  const [token, setToken] = useState(() => preferredPair?.token || initialPair?.token || '');
  const [pairOpen, setPairOpen] = useState(() => !(preferredPair?.room || initialPair?.room) || !(preferredPair?.token || initialPair?.token));
  const [status, setStatus] = useState<'idle' | 'connecting' | 'online' | 'offline'>('idle');
  const [pcOnline, setPcOnline] = useState(false);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [connErr, setConnErr] = useState('');
  const [retryTick, setRetryTick] = useState(0);

  const [mode, setMode] = useState<'chat' | 'xf'>('chat');
  const [moreOpen, setMoreOpen] = useState(false);
  const [convSheet, setConvSheet] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [viewer, setViewer] = useState<Viewer>(null);
  const [input, setInput] = useState('');
  const [xfInput, setXfInput] = useState('');
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [toast, setToast] = useState('');
  const [inPip, setInPip] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const [waitArm, setWaitArm] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const askAreaRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const convBackRef = useRef(false);
  const scrollTick = useRef(0);
  const noticeRef = useRef<{ key: string; ts: number }>({ key: '', ts: 0 });
  const approvalSigRef = useRef('');
  const hasNative = useMemo(() => isNativeShell(), []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3000);
  }, []);

  const artMap = useMemo(() => {
    const m: Record<string, ArtifactItem> = {};
    for (const a of snap?.artifacts || []) m[a.id] = a;
    return m;
  }, [snap?.artifacts]);

  const openArtifact = useCallback((art: ArtifactItem) => {
    const v = viewerForArtifact(art, snap?.images || {});
    if (v) setViewer(v);
    else showToast('这张图片还没同步到手机，稍后再试');
  }, [snap?.images, showToast]);

  const pushApprovalNotice = useCallback((key: string, title: string, body: string) => {
    const now = Date.now();
    if (noticeRef.current.key === key && now - noticeRef.current.ts < 10000) return;
    noticeRef.current = { key, ts: now };
    systemNotify(title, body);
    vibrate([90, 50, 90]);
    showToast(`${title}${body ? `：${body.slice(0, 42)}` : ''}`);
  }, [showToast]);

  const sendCmd = useCallback((action: string, payload: any = {}) => {
    const ws = wsRef.current;
    const cmd: OutCmd = { type: 'cmd', id: uid(), action, payload };
    if (!ws || ws.readyState !== 1) {
      const q = loadOutbox(); q.push(cmd); saveOutbox(q);
      showToast(pcOnline ? '与中继连接已断开，消息已存到手机本地，连上后自动发送' : '电脑或网络离线，消息已存到手机本地，连上后自动发送');
      return false;
    }
    try { ws.send(JSON.stringify(cmd)); return true; }
    catch { const q = loadOutbox(); q.push(cmd); saveOutbox(q); showToast('发送失败，消息已存到手机本地'); return false; }
  }, [pcOnline, showToast]);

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

  // WebSocket 连接（固定中继 + 配对 token；心跳防假死；切后台/断网恢复立即重连；电脑离线时消息自动暂存）
  useEffect(() => {
    if (!server || !room || !token) return;
    let alive = true; let retry = 0; let hb = 0; let sock: WebSocket | null = null; let fatal = false; let waitPcNoticed = false;
    let lastSeen = Date.now();
    const clearHb = () => { if (hb) { window.clearInterval(hb); hb = 0; } };
    const schedule = (ms: number) => { window.clearTimeout(retry); retry = window.setTimeout(connect, ms); };
    const connect = () => {
      if (!alive || fatal) return;
      window.clearTimeout(retry);
      if (sock && (sock.readyState === 0 || sock.readyState === 1)) return;
      setStatus('connecting');
      setConnErr((prev) => (prev && prev.includes('正在等待电脑端') ? prev : ''));
      let s: WebSocket;
      try { s = new WebSocket(wsUrlOf(server, room, token)); }
      catch { setStatus('offline'); setConnErr('中继地址格式不正确'); schedule(3000); return; }
      sock = s;
      lastSeen = Date.now();
      s.onopen = () => {
        if (!alive || sock !== s) { try { s.close(); } catch { /* ignore */ } return; }
        lastSeen = Date.now();
        wsRef.current = s;
        setStatus('online'); setConnErr('');
        try {
          s.send(JSON.stringify({ type: 'hello', role: 'mobile' }));
          s.send(JSON.stringify({ type: 'request_state' }));
          // 补发网络断开期间存在手机本地的指令
          const outbox = loadOutbox();
          if (outbox.length) {
            saveOutbox([]);
            for (const c of outbox) s.send(JSON.stringify(c));
            showToast(`已补发 ${outbox.length} 条离线消息`);
          }
        } catch { /* ignore */ }
        clearHb();
        hb = window.setInterval(() => {
          if (!alive || sock !== s || s.readyState !== 1) return;
          // 45 秒没收到任何回包（中继每 18 秒回 pong）→ 半开连接，主动重连
          if (Date.now() - lastSeen > 46000) { try { s.close(); } catch { /* ignore */ } return; }
          try { s.send(JSON.stringify({ type: 'ping', ts: Date.now() })); } catch { /* ignore */ }
        }, 18000);
      };
      s.onmessage = (ev) => {
        if (!alive || sock !== s) return;
        lastSeen = Date.now();
        let m: any;
        try { m = JSON.parse(String(ev.data)); } catch { return; }
        if (!m || typeof m !== 'object') return;
        if (m.type === 'auth_error') {
          // 电脑端刚开开关、中继握手尚未完成时，中继会返回 pc_not_ready；这是临时状态，自动重试即可
          if (m.code === 'pc_not_ready') {
            setStatus('connecting');
            setConnErr('正在等待电脑端上线，连上后自动完成配对…');
            if (!waitPcNoticed) { waitPcNoticed = true; showToast('等待电脑端上线，连上后自动配对…'); }
            try { s.close(); } catch { /* ignore */ }
            return;
          }
          fatal = true;
          const msg = String(m.message || '配对凭据已失效，请在电脑端重新生成二维码');
          setStatus('offline'); setConnErr(msg); setPairOpen(true); setSnap(null);
          showToast(msg);
          try { s.close(); } catch { /* ignore */ }
          return;
        }
        if (m.type === 'state') { setSnap(m as Snapshot); setPcOnline(true); }
        else if (m.type === 'ready') {
          const pc = !!m.peers?.pc;
          setPcOnline(pc);
          if (m.queued) showToast(`中继里已有 ${m.queued} 条离线消息，电脑上线后会自动执行`);
        } else if (m.type === 'peer' && m.role === 'pc') {
          setPcOnline(!!m.online);
          if (m.online) { try { s.send(JSON.stringify({ type: 'request_state' })); } catch { /* ignore */ } }
        } else if (m.type === 'queued') {
          setPcOnline(false);
          showToast(`电脑离线，消息已暂存中继（第 ${Number(m.queued) || 1} 条），电脑上线后自动执行`);
        } else if (m.type === 'ack' && m.ok === false && m.error) showToast(String(m.error).slice(0, 80));
      };
      s.onerror = () => { if (alive && sock === s && !fatal) { setStatus('offline'); setConnErr('无法连接中继服务器，请检查网络'); } };
      s.onclose = () => {
        if (!alive || sock !== s) return;
        clearHb();
        if (wsRef.current === s) wsRef.current = null;
        sock = null;
        if (fatal) return;
        setStatus('offline');
        setConnErr((prev) => prev || '连接已断开，正在重连…');
        schedule(1800);
      };
    };
    const wake = () => {
      if (!alive || fatal) return;
      if (document.visibilityState === 'hidden') return;
      if (!sock || sock.readyState === 2 || sock.readyState === 3 || Date.now() - lastSeen > 46000) {
        const old = sock; sock = null;
        try { old?.close(); } catch { /* ignore */ }
        clearTimeout(retry);
        connect();
      }
    };
    const onVis = () => { if (document.visibilityState === 'visible') wake(); };
    connect();
    window.addEventListener('online', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false; clearHb(); window.clearTimeout(retry);
      window.removeEventListener('online', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pageshow', wake);
      document.removeEventListener('visibilitychange', onVis);
      const old = sock; sock = null;
      try { old?.close(); } catch { /* ignore */ }
      if (wsRef.current === old) wsRef.current = null;
    };
  }, [server, room, token, retryTick, showToast]);

  // 原生返回键：先关弹层，再从对话回到会话列表，列表上再按一次才退出（微信式返回）
  useEffect(() => {
    window.__fcBack = () => {
      if (convSheet) {
        if (convBackRef.current) { convBackRef.current = false; return false; }
        setConvSheet(false);
        return true;
      }
      if (viewer) { setViewer(null); return true; }
      if (sheet) { setSheet(false); return true; }
      if (moreOpen) { setMoreOpen(false); return true; }
      if (inPip) return false;
      if (mode === 'xf') { setMode('chat'); return true; }
      convBackRef.current = true;
      setConvSheet(true);
      return true;
    };
    return () => { delete window.__fcBack; };
  }, [convSheet, viewer, sheet, moreOpen, inPip, mode]);

  const connectPair = useCallback((s: string, r: string, t: string) => {
    const sv = (s || defaultRelayServer()).replace(/\/+$/, '');
    const rv = r.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const tv = t.trim().toLowerCase().replace(/[^a-f0-9]/g, '');
    if (!rv || !tv) { showToast('配对码或配对凭据不完整，请重新扫码'); return; }
    try {
      localStorage.setItem(LS_SERVER, sv); localStorage.setItem(LS_ROOM, rv); localStorage.setItem(LS_TOKEN, tv);
      localStorage.removeItem(LS_OUTBOX);
    } catch { /* ignore */ }
    saveNativePair(sv, rv, tv);
    try { if (location.search.includes('room=') || location.search.includes('token=')) history.replaceState(null, '', location.pathname + location.hash); } catch { /* ignore */ }
    setServer(sv); setRoom(rv); setToken(tv); setPairOpen(false); setSnap(null); setPcOnline(false); setConnErr(''); setStatus('connecting'); setRetryTick((v) => v + 1);
    showToast('配对成功并已长期绑定，正在连接电脑…');
  }, [showToast]);

  const unbind = useCallback(() => {
    try {
      localStorage.removeItem(LS_SERVER); localStorage.removeItem(LS_ROOM); localStorage.removeItem(LS_TOKEN); localStorage.removeItem(LS_OUTBOX);
    } catch { /* ignore */ }
    clearNativePair();
    setSnap(null); setPcOnline(false); setStatus('idle'); setConnErr(''); setServer(defaultRelayServer()); setRoom(''); setToken(''); setPairOpen(true); setWaitArm(false); setMoreOpen(false);
    showToast('已解除绑定，可重新扫码配对');
  }, [showToast]);

  // 扫码/深链配对：Capacitor FangPair 插件 + raw 桥 + 页面 inbox 三路兜底；冷启动轮询等待原生桥就绪
  useEffect(() => {
    let lastUrl = ''; let lastAt = 0; let consuming = false;
    const apply = (url: string) => {
      const p = parsePairLink(url);
      if (!p || !p.room || !p.token) { setConnErr('配对链接无效或缺少凭据，请在电脑端重新生成二维码'); showToast('配对链接无效'); return; }
      const now = Date.now();
      if (url === lastUrl && now - lastAt < 4000) return; // 原生直派 + 轮询/恢复可能拿到同一条，去重
      lastUrl = url; lastAt = now;
      connectPair(p.server || defaultRelayServer(), p.room, p.token);
    };
    window.__fcPair = apply;
    // 已有绑定优先用已保存的凭据，避免旧的扫码链接在重启时覆盖新绑定；只有首次配对才用启动链接
    if (initialPair && !(stored.room && stored.token)) connectPair(initialPair.server, initialPair.room, initialPair.token);
    const drain = async () => {
      if (consuming) return;
      consuming = true;
      try { const u = await consumePairUrl(); if (u) apply(u); }
      finally { consuming = false; }
    };
    void drain();
    // 冷启动时 WebView 里 React 可能比原生插件/桥更早执行，前 15 秒持续拉取，避免扫码打开后停在配对页
    const poll = window.setInterval(() => { void drain(); }, 300);
    const stopPoll = window.setTimeout(() => window.clearInterval(poll), 15000);
    const onWake = () => { if (document.visibilityState === 'visible') void drain(); };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      delete window.__fcPair;
      window.clearInterval(poll);
      window.clearTimeout(stopPoll);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [connectPair, initialPair, stored]);

  // 扫码/深链冷启动轮询

  // 自动贴底 + 离开底部时浮现「回到底部」按钮
  const onScroll = () => {
    const el = scrollRef.current; if (!el) return;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = far < 90;
    const next = far > 260;
    setShowJump((prev) => (prev === next ? prev : next));
  };
  const scrollToBottom = () => {
    const el = scrollRef.current; if (!el) return;
    stickRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setShowJump(false);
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
    setConvSheet(false);
    setMoreOpen(false);
    stickRef.current = true;
    window.setTimeout(() => {
      const el = askAreaRef.current;
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 180);
  };

  useEffect(() => {
    if (!stickRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const id = window.setTimeout(() => { el.scrollTop = el.scrollHeight; setShowJump(false); }, 20);
    return () => window.clearTimeout(id);
  }, [mode, snap?.activeSessionId, lastMsgCount, lastMsgLen, lastXfCount, lastXfLen, running, xfBusy, snap?.asks.length, snap?.confirmDialog]);

  // 切会话/切模式时回到最新处
  useEffect(() => {
    stickRef.current = true;
    setShowJump(false);
    const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight;
  }, [snap?.activeSessionId, mode]);

  const runSlashCommand = useCallback((id: string) => {
    if (mode === 'xf') {
      if (id === 'model') { setSheet(true); return; }
      if (id === 'stop') { sendCmd('xiaofang_stop'); showToast('已请求停止小方'); return; }
      if (xfBusy && (id === 'compact' || id === 'reset' || id === 'clear' || id === 'new')) { showToast('小方正在处理，先停止再操作'); return; }
      if (id === 'compact') { if (sendCmd('xiaofang_compact')) showToast('正在压缩小方上下文…'); return; }
      if (id === 'reset') { if (sendCmd('xiaofang_reset_context')) showToast('正在重置小方上下文…'); return; }
      if (id === 'clear' || id === 'new') {
        if (sendCmd('xiaofang_new_chat')) { stickRef.current = true; showToast(id === 'clear' ? '已清空小方对话' : '已新建小方对话'); }
        return;
      }
      return;
    }
    if (id === 'model') { setSheet(true); return; }
    if (id === 'stop') { sendCmd('stop'); showToast('已请求停止电脑端任务'); return; }
    if (running && id !== 'reset') { showToast('电脑端正有任务运行中，先停止再操作'); return; }
    if (id === 'compact') { if (sendCmd('compress_context')) showToast('正在压缩上下文…'); return; }
    if (id === 'reset') { if (sendCmd('reset_context')) showToast('正在重置上下文摘要…'); return; }
    if (id === 'clear') { if (sendCmd('clear_context')) showToast('已清空当前对话'); return; }
    if (id === 'new') { if (sendCmd('new_session')) { stickRef.current = true; showToast('已新建对话'); } return; }
  }, [mode, xfBusy, running, sendCmd, showToast]);
  const runSlashText = (raw: string): boolean => {
    const m = /^\/([a-zA-Z][\w-]*)(?:\s+[\s\S]*)?$/.exec(raw.trim());
    if (!m) return false;
    const id = m[1].toLowerCase();
    if (!SLASH_COMMANDS.some((c) => c.id === id)) return false;
    runSlashCommand(id);
    return true;
  };
  const sendChat = () => {
    const text = input.trim();
    if (runSlashText(text)) { setInput(''); return; }
    if (running || (!text && !attachments.length)) return;
    const payloadAtts = attachments.map((a) => ({ name: a.name, dataUrl: a.dataUrl }));
    if (sendCmd('send_message', { text, sessionId: snap?.activeSessionId, attachments: payloadAtts })) {
      setInput(''); setAttachments([]); stickRef.current = true;
    }
  };
  const sendXf = () => {
    const text = xfInput.trim();
    if (runSlashText(text)) { setXfInput(''); return; }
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

const handlePip = () => {
    if (enterPip()) showToast('已进入小窗，可继续刷别的应用');
    else showToast(canUsePip() ? '当前系统版本不支持小窗' : '小窗仅支持安卓客户端，电脑浏览器预览不可用');
  };
  useEffect(() => {
    if (!waitArm) return;
    const t = window.setTimeout(() => setWaitArm(false), 4000);
    return () => window.clearTimeout(t);
  }, [waitArm]);

  if (pairOpen) return <PairScreen initialServer={server} initialRoom={room} initialToken={token} notice={connErr} onConnect={connectPair} />;

  // 连接中且没有快照：显示轻量等待页（电脑离线时中继仍在线，消息会暂存）
  if (!snap) {
    const waitingPc = status === 'online' && !pcOnline;
    const title = waitingPc ? '已连上中继，等待电脑上线' : status === 'online' ? '已连接，正在读取电脑端数据' : status === 'offline' ? '暂时连不上中继' : '正在连接电脑端…';
    const desc = status === 'offline'
      ? (connErr || '无法连接中继服务器，请检查手机网络')
      : waitingPc
        ? '电脑关机或离线时，现在发的消息会暂存到中继（最长 24 小时），电脑开机后自动补发并执行；对话记录始终保存在电脑端。'
        : '通过固定中继 fc.fanggame.company 连接，仅转发不存储对话';
    return (
      <div className="wait-page" data-ui="mobile-wait">
        <div className="wait-orbit" aria-hidden>
          <i className="wait-ring r1" /><i className="wait-ring r2" /><i className="wait-ring r3" />
          <XfAvatar size={58} busy={status !== 'online'} />
        </div>
        <b className="wait-title">{title}</b>
        <span className="wait-desc">{desc}</span>
        {status === 'online' && (
          <div className="wait-pill"><span className="wait-pill-dot" />{waitingPc ? '中继已连接 · 电脑上线后自动同步' : '中继已连接 · 正在读取电脑端数据'}</div>
        )}
        <WaitSkeleton />
        <button type="button" className="btn primary wait-retry" onClick={() => { setWaitArm(false); setRetryTick((v) => v + 1); }}><Ico d={ICONS.refresh} size={15} />立即重试</button>
        <button type="button" className={`text-btn wait-unbind${waitArm ? ' armed' : ''}`} data-ui="mobile-wait-unbind"
          onClick={() => { if (!waitArm) { setWaitArm(true); return; } unbind(); }}>
          {waitArm ? '再点一次：确认解除绑定' : '一直连不上？解除绑定'}
        </button>
        <div className="wait-foot"><Ico d={ICONS.lock} size={11} />配对码 {room ? room.slice(0, 4) + ' ·· ' + room.slice(-3) : '—'}</div>
      </div>
    );
  }

  const active = snap.activeSession;
  const msgs = active?.messages || [];
  const artifacts = snap.artifacts || [];
  const runtime = snap.runtime;
  const balance = snap.balance;
  const rtActive = !!runtime?.active;
  const rtStageLabel = runtime?.label || (running || xfBusy ? '电脑端运行中' : '待命中');
  const rtDetail = runtime?.detail || '';
  const runtimeLabel = rtActive ? rtStageLabel : (running || xfBusy ? '电脑端运行中' : '电脑端待命');
  const runtimeDetail = rtActive
    ? (rtDetail || '实时同步电脑端进度')
    : (running || xfBusy ? '正在执行任务，阶段会实时更新' : '阶段、速度与改动实时同步');
  const balanceText = balance?.state === 'ok' ? (balance.amount || '—')
    : balance?.state === 'loading' ? '读取中…'
      : balance?.state === 'error' ? '读取失败'
        : balance?.state === 'unreadable' ? '不可读' : '—';
  const tpsText = rtActive ? `${(runtime?.tokensPerSec ?? 0).toFixed(1)} tok/s` : '—';
  const codeStat = runtime?.code || { files: 0, added: 0, removed: 0 };
  const rtElapsed = fmtElapsed(runtime?.elapsedMs);

  const xf = snap.xiaofang;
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
              <span className="pip-tip">轻点小窗，点底部「允许 / 拒绝」审批</span>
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
            <span className="pip-status">{mode === 'xf' ? (rtActive ? runtimeLabel : xfStatus) : rtActive ? runtimeLabel : running ? '电脑端正在运行…' : '待命中'}</span>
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
        <button className="icon-btn top-icon" data-ui="mobile-menu" onClick={() => { convBackRef.current = false; setConvSheet(true); }} aria-label="打开对话列表"><Ico d={ICONS.back} size={22} /></button>
        <div className="top-main">
          <button className={`top-title top-title-btn${mode === 'chat' ? ' can-switch' : ''}`} data-ui="mobile-conv-switch"
            onClick={() => { convBackRef.current = false; setConvSheet(true); }}
            aria-label={mode === 'chat' ? '返回对话列表' : '打开对话列表'}>
            <b className="ellipsis"><span className="top-title-text ellipsis">{activeTitle}</span>{mode === 'chat' && <Ico d={ICONS.down} size={13} />}</b>
          </button>
          <div className="top-status">
            <span className={`conn ${status}${status === 'online' && !pcOnline ? ' wait' : ''}`}><i />{status === 'online' ? (pcOnline ? '电脑在线 · 实时同步' : '电脑离线 · 消息暂存') : status === 'connecting' ? '正在连接…' : '连接已断开'}</span>
            <div className="top-metrics" data-ui="mobile-metrics">
              <button type="button" className="tm tm-bal" data-ui="mobile-metric-balance" title={`余额 ${balanceText} · 点击刷新`} aria-label="刷新余额"
                onClick={() => { if (sendCmd('refresh_balance')) showToast('正在刷新余额…'); }}>{balanceText}</button>
              <i className="tm-sep" aria-hidden />
              <span className="tm" data-ui="mobile-metric-tps" title={`输出速度 ${tpsText}`}>{rtActive ? `${(runtime?.tokensPerSec ?? 0).toFixed(1)} tok/s` : '—'}</span>
              <i className="tm-sep" aria-hidden />
              <span className="tm tm-code" data-ui="mobile-metric-code" title={`代码改动 +${codeStat.added} -${codeStat.removed} · ${codeStat.files} 个文件`}><em className="plus">+{codeStat.added}</em><em className="minus">-{codeStat.removed}</em></span>
            </div>
          </div>
        </div>
        <button className={`top-act bell${approvalCount ? ' has' : ''}`} data-ui="mobile-bell" onClick={() => { if (approvalCount) jumpToApproval(); else showToast('暂时没有待审批事项'); }} aria-label="审批通知">
          <Ico d={ICONS.bell} size={19} />
          {approvalCount > 0 && <i className="badge">{approvalCount}</i>}
        </button>
        <button className="top-act" data-ui="mobile-more-btn" onClick={() => setMoreOpen(true)} aria-label="连接与设置"><Ico d={ICONS.more} size={22} /></button>
      </header>
      <div className="tabbar">
        <div className="tabs segmented" data-mode={mode}>
          <i className="tabs-thumb" aria-hidden />
          <button className={mode === 'chat' ? 'on' : ''} onClick={() => { if (mode !== 'chat') { setMode('chat'); stickRef.current = true; vibrate(8); } }}><Ico d={ICONS.chat} size={14} />对话</button>
          <button className={mode === 'xf' ? 'on' : ''} onClick={() => { if (mode !== 'xf') { setMode('xf'); stickRef.current = true; vibrate(8); } }}><XfAvatar size={15} busy={xfBusy} />小方</button>
        </div>
        <button className="opt-pill" data-ui="mobile-model" onClick={() => setSheet(true)} aria-label="模型、思考与权限设置">
          <Ico d={ICONS.model} size={13} />
          <span className="opt-model ellipsis">{shortModel(modelName)}</span>
          <i className="opt-sep" />
          <span className="opt-tier">{snap.autoTier ? '自动' : TIER_LABEL[snap.thinkingTier] || snap.thinkingTier}</span>
        </button>
      </div>
      {(status !== 'online' || !pcOnline) && (
        <div className={`net-ribbon ${status !== 'online' ? 'bad' : 'warn'}`} data-ui="mobile-net-ribbon">
          <span className="net-ribbon-dot" />
          <div className="net-ribbon-txt">
            <b>{status === 'online' ? '电脑当前离线' : status === 'connecting' ? '正在重新连接中继…' : '与中继的连接已断开'}</b>
            <span className="ellipsis">{status === 'online' ? '现在发的消息会暂存中继，电脑上线后自动执行' : '消息会存在手机本地，连上后自动补发'}</span>
          </div>
          <button type="button" onClick={() => setRetryTick((v) => v + 1)}>重连</button>
        </div>
      )}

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

      {(rtActive || running || xfBusy) && (
        <div className="run-strip on" data-ui="mobile-runtime" data-stage={runtime?.stage || (running || xfBusy ? 'thinking' : 'idle')}>
          <span className="rt-pulse" aria-hidden><i /></span>
          <b className="run-strip-label ellipsis">{runtimeLabel}</b>
          {runtimeDetail && <span className="run-strip-detail ellipsis">{runtimeDetail}</span>}
          {rtActive && rtElapsed && <span className="rt-elapsed" data-ui="mobile-runtime-elapsed">{rtElapsed}</span>}
        </div>
      )}

      <main className={`main-scroll mode-${mode}`} ref={scrollRef} onScroll={onScroll} data-ui="mobile-scroll">
        <div className="main-inner" key={mode}>
        {mode === 'chat' ? (
          <div className="chat-list">
            {!active && (
              <div className="empty-state">
                <div className="empty-art"><XfAvatar size={46} /></div>
                <b>还没有对话</b>
                <span>新建一个对话，手机发消息，电脑端负责执行。</span>
                <button className="btn primary" onClick={() => sendCmd('new_session')}><Ico d={ICONS.plus} size={15} />新建对话</button>
              </div>
            )}
            {active && msgs.length === 0 && (
              <div className="empty-state">
                <div className="empty-art"><XfAvatar size={46} /></div>
                <b>{active.title || '新对话'}</b>
                <span>在手机上发消息，任务在电脑端执行；图片、图表和 HTML 会直接显示在对话里。</span>
              </div>
            )}
            {active?.contextSummary && (
              <details className="ctx-card" data-ui="mobile-ctx-card">
                <summary><span className="ctx-card-ic"><Ico d={ICONS.layers} size={14} /></span><b>上下文已压缩</b><span className="ctx-card-sub ellipsis">旧消息已总结为摘要 · 点开查看</span><Ico d={ICONS.chevron} size={14} /></summary>
                <pre>{active.contextSummary}</pre>
              </details>
            )}
            {active && msgs.map((m, i) => (
              <React.Fragment key={m.id}>
                {(i === 0 || !sameDay(msgs[i - 1].createdAt, m.createdAt)) && <div className="day-divider"><span>{dayLabel(m.createdAt)}</span></div>}
                <div className="msg-enter" style={{ animationDelay: `${Math.min(i, 9) * 28}ms` }}>
                  <MessageRow msg={m} images={snap.images || {}} onOpen={setViewer} artifacts={artMap} onOpenArtifact={openArtifact} onCmd={sendCmd} />
                </div>
              </React.Fragment>
            ))}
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
            <ChangesSummary code={runtime?.code} live={rtActive} />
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
                      <span className="xf-team-icon" style={{ background: curTeam.color }}><TeamGlyph name={curTeam.icon} size={17} /></span>
                      <div className="xf-team-info">
                        <b className="ellipsis">{curTeam.name}</b>
                        <span className="ellipsis">{curTeam.members.length} 名成员{workingNames.size ? ` · ${workingNames.size} 人干活中` : ' · 待命中'}</span>
                      </div>
                      <select className="xf-team-select" value={curTeam.id} onChange={(e) => sendCmd('set_team', { id: e.target.value })} aria-label="切换 Agent Team">
                        {tm!.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </div>
                    {curTeam.members.length > 0 && (
                      <div className="xf-team-roster">
                        {curTeam.members.map((m) => (
                          <button key={m.id} className={`xf-team-chip${workingNames.has(m.name) ? ' working' : ''}`} onClick={() => { setXfInput((v) => `${v}${v && !/\s$/.test(v) ? ' ' : ''}@${m.name} `); showToast(`已 @${m.name}`); }} aria-label={`提及 ${m.name}`}>
                            <span className="xf-team-av" style={{ background: m.avatar.color }}>{m.avatar.kind === 'image' ? <img src={m.avatar.value} alt="" /> : <TeamGlyph name={m.avatar.value} size={14} />}</span>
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
                                  <span className="xf-team-av" style={{ background: j.memberAvatar?.color || '#00A8CC' }}>{j.memberAvatar?.kind === 'image' ? <img src={j.memberAvatar.value} alt="" /> : <TeamGlyph name={j.memberAvatar?.value || 'agents'} size={13} />}</span>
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
                {xf.ctxMeta?.summary && (
                  <details className="ctx-card" data-ui="mobile-ctx-card">
                    <summary><span className="ctx-card-ic"><Ico d={ICONS.layers} size={14} /></span><b>小方上下文已压缩</b><span className="ctx-card-sub ellipsis">{xf.ctxMeta.compacted || 0} 条旧消息已总结 · 点开查看</span><Ico d={ICONS.chevron} size={14} /></summary>
                    <pre>{xf.ctxMeta.summary}</pre>
                  </details>
                )}
                {xf.msgs.length === 0 && (
                  <>
                    <div className="empty-state compact"><span>告诉小方你要做什么，任务会在电脑端执行。</span></div>
                    <div className="quick-prompts">
                      {xfQuick.map((t) => <button key={t} className="quick-prompt" onClick={() => quickSend(t)}>{t}</button>)}
                    </div>
                  </>
                )}
                {xf.msgs.map((m, i) => (
                  <React.Fragment key={m.id}>
                    {(i === 0 || !sameDay(xf.msgs[i - 1].ts, m.ts)) && <div className="day-divider"><span>{dayLabel(m.ts)}</span></div>}
                    <div className="msg-enter" style={{ animationDelay: `${Math.min(i, 9) * 28}ms` }}>
                    {m.role === 'user' ? (
                      <div className="msg msg-user"><div className="bubble-user"><Markdown text={m.content} images={snap.images || {}} artifacts={artMap} onOpenImage={(url, title) => setViewer({ type: 'image', title, url })} onOpenArtifact={openArtifact} /></div><div className="msg-time">{fmtTime(m.ts)}</div></div>
                    ) : (
                      <div className="msg msg-asst">
                        <div className="msg-head"><XfAvatar size={20} busy={xfBusy} /><b>小方</b><span className="grow" /><span className="msg-time">{fmtTime(m.ts)}</span></div>
                        {m.content ? <div className="bubble-asst"><Markdown text={m.content} images={snap.images || {}} artifacts={artMap} onOpenImage={(url, title) => setViewer({ type: 'image', title, url })} onOpenArtifact={openArtifact} /></div> : xfBusy ? <div className="typing-line"><i /><i /><i /></div> : null}
                      </div>
                    )}
                    </div>
                  </React.Fragment>
                ))}
                <ChangesSummary code={runtime?.code} live={rtActive} />
              </>
            )}
          </div>
        )}
        </div>
      </main>
      {showJump && (
        <button type="button" className="jump-bottom" onClick={scrollToBottom} aria-label="回到最新消息" data-ui="mobile-jump-bottom">
          <Ico d={ICONS.down} size={18} />
        </button>
      )}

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
          teamMembers={curTeam?.members}
          skills={snap.skills}
          onRunCommand={runSlashCommand}
        />
      )}

      {convSheet && (
        <SessionSheet
          snap={snap}
          onCmd={sendCmd}
          onClose={() => { convBackRef.current = false; setConvSheet(false); }}
          onPick={(id) => {
            if (id !== snap.activeSessionId) sendCmd('select_session', { id });
            setMode('chat');
            convBackRef.current = false;
            setConvSheet(false);
            stickRef.current = true;
          }}
          onNew={() => {
            if (running) { showToast('电脑端正有任务运行中，先停止再新建'); return; }
            sendCmd('new_session');
            setMode('chat');
            convBackRef.current = false;
            setConvSheet(false);
            stickRef.current = true;
            showToast('已新建对话');
          }}
        />
      )}
      {sheet && <ModelSheet snap={snap} onCmd={sendCmd} onClose={() => setSheet(false)} />}
      {moreOpen && <MoreSheet server={server} room={room} status={status} pcOnline={pcOnline} onClose={() => setMoreOpen(false)} onPip={handlePip} onRetry={() => { setRetryTick((v) => v + 1); showToast('正在重新连接中继…'); }} onUnbind={unbind} />}
      <ViewerOverlay viewer={viewer} onClose={() => setViewer(null)} onOpen={setViewer} images={snap.images || {}} artifacts={artMap} onToast={showToast} />
      {toast && <div className="toast" role="status"><span>{toast}</span></div>}
    </div>
  );
}

