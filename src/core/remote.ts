// FangCode · 桌面端远程桥：通过 Cloudflare 中继把本机状态同步到手机端，并执行手机下发指令
// 对话与小方数据始终只保存在电脑端，中继只做双向消息转发。
import { create } from 'zustand';
import { useApp } from './store';
import { allCatalogModels } from './catalog';
import { switchModel, refreshBalance } from './models';
import { sendMessage, stop, answerAsk, dismissAsk } from './engine';
import { compactSessionMessagesAI } from './context';
import { useXiaofang } from './xiaofang';
import { useTeam } from './team';
import { SKILLS } from './skills';
import { useWorkspace } from './workspace';
import { readImageLocal } from './localfs';
import { getRuntimeSnapshot, useRuntime } from './runtime';

export type RemoteStatus = 'off' | 'connecting' | 'connected' | 'error';
interface RemoteUiState {
  status: RemoteStatus;
  error?: string;
  mobileOnline: boolean;
  lastSync: number;
}
export const useRemote = create<RemoteUiState>(() => ({ status: 'off', mobileOnline: false, lastSync: 0 }));

let ws: WebSocket | null = null;
let running = false;
let reconnectTimer: number | null = null;
let pingTimer: number | null = null;
let lastSeen = 0;
let syncTimer: number | null = null;
let syncBusy = false;
let syncDirty = false;
let mobileSeen = false;
let rev = 0;
let lastCfg = '';
let unsubApp: (() => void) | null = null;
let unsubXf: (() => void) | null = null;
let unsubTeam: (() => void) | null = null;
let unsubRuntime: (() => void) | null = null;
let gen = 0;
let wakeHooked = false;
const REMOTE_PERSIST_KEY = 'fc:remote:binding:v1';

const IMG_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const imgCache = new Map<string, string>();
let imgCacheBytes = 0;

/** 固定中继地址：部署在 Cloudflare 的 fc.fanggame.company；临时本地调试可用 localStorage fc:relay:override 覆盖 */
export const DEFAULT_RELAY_URL = 'https://fc.fanggame.company';
const RELAY_OVERRIDE_KEY = 'fc:relay:override';

export function relayBase(): string {
  let override = '';
  try { override = localStorage.getItem(RELAY_OVERRIDE_KEY) || ''; } catch { /* ignore */ }
  return normalizeRemoteBase(override || DEFAULT_RELAY_URL) || DEFAULT_RELAY_URL;
}

/** 配对绑定独立持久化：不依赖主设置存盘时机，关软件/重启电脑/版本升级都保持绑定 */
interface RemoteBinding { enabled: boolean; url: string; room: string; token: string }
function readRemoteBinding(): RemoteBinding | null {
  try {
    const raw = localStorage.getItem(REMOTE_PERSIST_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    const room = String(o?.room || '').trim().toUpperCase();
    const token = String(o?.token || '').trim().toLowerCase();
    if (!room || !token) return null;
    return { enabled: o?.enabled !== false, url: String(o?.url || ''), room, token };
  } catch { return null; }
}
function writeRemoteBinding(settings: { remoteEnabled?: boolean; remoteUrl?: string; remoteRoom?: string; remoteToken?: string }): void {
  const room = String(settings.remoteRoom || '').trim().toUpperCase();
  const token = String(settings.remoteToken || '').trim().toLowerCase();
  try {
    if (!room || !token) return;
    const data: RemoteBinding = { enabled: !!settings.remoteEnabled, url: String(settings.remoteUrl || relayBase()), room, token };
    localStorage.setItem(REMOTE_PERSIST_KEY, JSON.stringify(data));
  } catch { /* ignore */ }
}
/** 启动时从独立存档恢复绑定；主设置被清空/换版本也能自动接回 */
function hydrateRemoteBinding(): void {
  const saved = readRemoteBinding();
  if (!saved) return;
  const s = useApp.getState().settings;
  const same = !!s.remoteEnabled === saved.enabled && String(s.remoteRoom || '').trim().toUpperCase() === saved.room && String(s.remoteToken || '').trim().toLowerCase() === saved.token;
  if (!same) useApp.getState().setSettings({ remoteEnabled: saved.enabled, remoteUrl: saved.url || relayBase(), remoteRoom: saved.room, remoteToken: saved.token });
}

export function newRemoteRoom(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}
export function newRemoteToken(): string {
  try {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    let s = '';
    for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }
}
export function normalizeRemoteBase(url: string): string {
  let s = (url || '').trim();
  if (!s) return '';
  if (!/^(https?:|wss?:)/i.test(s)) s = 'https://' + s;
  return s.replace(/\/+$/, '');
}
/** 手机浏览器打开 / 分享用的链接（带配对凭据） */
export function remoteMobileLink(room: string, token: string): string {
  const base = relayBase().replace(/^ws/i, 'http');
  if (!room || !token) return '';
  return `${base}/?room=${encodeURIComponent(room)}&token=${encodeURIComponent(token)}`;
}
/** 扫码二维码内容：扫码系统识别为链接，Android 已校验 App Link 直接唤起 App，否则回退手机浏览器打开同一配对页 */
export function remotePairQr(room: string, token: string): string {
  const link = remoteMobileLink(room, token);
  if (!link) return '';
  let override = '';
  try { override = localStorage.getItem(RELAY_OVERRIDE_KEY) || ''; } catch { /* ignore */ }
  return override ? `${link}&server=${encodeURIComponent(relayBase())}` : link;
}

function cfgKey(): string {
  const s = useApp.getState().settings;
  return `${s.remoteEnabled ? '1' : '0'}|${relayBase()}|${(s.remoteRoom || '').trim()}|${(s.remoteToken || '').trim()}`;
}

function consoleLog(..._a: any[]) { /* 静默，避免远程同步污染控制台 */ }
function reportErr(e: any) { consoleLog(e); }

async function resolveImage(src: string, workspaceRoot: string): Promise<string | undefined> {
  if (!src || /^(data:|blob:|https?:)/i.test(src)) return undefined;
  if (imgCache.has(src)) return imgCache.get(src);
  let out: string | undefined;
  try { out = await readImageLocal(src); } catch { /* try workspace relative */ }
  if (!out && workspaceRoot && !/^[A-Za-z]:[\\/]|^\//.test(src)) {
    try {
      const sep = workspaceRoot.includes('\\') ? '\\' : '/';
      out = await readImageLocal(workspaceRoot.replace(/[\\/]+$/, '') + sep + src.replace(/^[\\/]+/, ''));
    } catch { /* ignore */ }
  }
  if (out && /^data:/i.test(out) && out.length <= 8_000_000 && imgCacheBytes + out.length <= 24_000_000) {
    imgCache.set(src, out);
    imgCacheBytes += out.length;
    if (imgCache.size > 48) {
      const first = imgCache.keys().next().value;
      if (first !== undefined) {
        const old = imgCache.get(first) || '';
        imgCacheBytes -= old.length;
        imgCache.delete(first);
      }
    }
  }
  return out;
}

async function buildSnapshot(): Promise<any> {
  const st = useApp.getState();
  const xf = useXiaofang.getState();
  const active = st.sessions.find((s) => s.id === st.activeSessionId) ?? null;
  const workspaceRoot = active?.workspaceRoot || st.workspaceRoot || '';
  const artifacts = st.artifacts.filter((a) => (active ? a.sessionId === active.id || !a.sessionId : true)).slice(-80);

  // 收集会话/小方里的 markdown 图片与图片产物的本地路径，转成内联 data URL 供手机直接渲染
  const srcs = new Set<string>();
  const collect = (text?: string) => {
    if (!text) return;
    IMG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = IMG_RE.exec(text))) srcs.add(m[1]);
  };
  if (active) for (const m of active.messages) collect(m.content);
  for (const m of xf.msgs) collect(m.content);
  for (const a of artifacts) if ((a.kind === 'image' || a.kind === 'video' || a.kind === 'audio') && a.content) srcs.add(a.content);

  const images: Record<string, string> = {};
  const list = [...srcs].slice(0, 40);
  await Promise.all(list.map(async (src) => {
    const u = await resolveImage(src, workspaceRoot);
    if (u) images[src] = u;
  }));

  const models = allCatalogModels().map((m) => ({
    id: m.id, name: m.name, providerId: m.provider, context: m.context, capabilities: m.capabilities, free: !!m.free,
  }));
  const cd = st.confirmDialog;

  return {
    type: 'state',
    rev: ++rev,
    ts: Date.now(),
    sessions: st.sessions.map((s) => ({
      id: s.id, title: s.title, project: s.project, updatedAt: s.updatedAt, pinned: !!s.pinned,
      messageCount: s.messages.length, running: st.runningSessionId === s.id,
    })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
    activeSessionId: st.activeSessionId,
    activeSession: active ? {
      id: active.id, title: active.title, project: active.project, updatedAt: active.updatedAt,
      messages: active.messages, todos: active.todos ?? [], contextSummary: active.contextSummary ?? '',
    } : null,
    artifacts,
    images,
    providers: st.providers.map((p) => ({ id: p.id, name: p.name, enabled: !!p.enabled })),
    models,
    activeProviderId: st.activeProviderId,
    activeModel: st.activeModel,
    thinkingTier: st.settings.thinkingTier,
    autoTier: !!st.settings.autoTier,
    fastMode: !!(st.settings as any).fastMode,
    accessPermission: st.settings.accessPermission,
    runningSessionId: st.runningSessionId,
    runtime: getRuntimeSnapshot(st),
    balance: st.balance ? { state: st.balance.state, amount: st.balance.amount || '', detail: st.balance.detail || '' } : { state: 'idle', amount: '', detail: '' },
    asks: st.asks.filter((a) => a.status === 'pending').slice(-8),
    confirmDialog: cd ? { title: cd.title, body: cd.body, okLabel: cd.okLabel || '允许', cancelLabel: cd.cancelLabel || '取消', tone: cd.tone || '' } : null,
    xiaofang: {
      claimed: xf.claimed, badgeId: xf.badgeId, busy: xf.busy, mode: xf.mode, dispatching: xf.dispatching,
      toolNote: xf.toolNote, msgs: xf.msgs, sleeping: xf.sleeping, ctxMeta: xf.ctxMeta,
    },
    skills: SKILLS.map((k) => ({ id: k.id, name: k.name, desc: k.desc, category: k.category, defaultOn: !!k.defaultOn })),
    team: (() => {
      const ts = useTeam.getState();
      return {
        activeId: ts.activeTeamId,
        collab: ts.collab,
        teams: ts.teams.map((t) => ({
          id: t.id, name: t.name, icon: t.icon, color: t.color, description: t.description, directive: t.directive,
          members: t.members.map((m) => ({ id: m.id, name: m.name, role: m.role, avatar: m.avatar, skills: m.skills, model: m.model || '' })),
        })),
        jobs: ts.jobs.filter((j) => j.teamId === ts.activeTeamId).slice(-8).map((j) => ({
          id: j.id, memberName: j.memberName, memberAvatar: j.memberAvatar, task: j.task.slice(0, 160),
          status: j.status, result: j.result ? j.result.slice(0, 600) : undefined, ts: j.ts, endedAt: j.endedAt,
        })),
      };
    })(),
  };
}

function sendRaw(obj: any) {
  try {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  } catch (e) { reportErr(e); }
}

function scheduleSync(delay = 140) {
  if (!running || !mobileSeen) return;
  if (syncTimer !== null) return;
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    void flushSync();
  }, delay);
}

/** 大快照瘦身：限制消息/产物/内联图片体积，避免手机端因超大 WebSocket 消息断开或一直转圈 */
function compactSnapshot(snap: any): any {
  const cap = (v: any, max: number) => typeof v === 'string' && v.length > max
    ? `${v.slice(0, max)}\n…（内容过大，手机端已截断，请在电脑端查看完整内容）` : v;
  const trimMsgs = (msgs: any[], count: number, max: number) => (Array.isArray(msgs) ? msgs : []).slice(-count)
    .map((m) => ({ ...m, content: cap(m?.content, max) }));
  const active = snap.activeSession ? { ...snap.activeSession, messages: trimMsgs(snap.activeSession.messages, 70, 12000) } : null;
  const xiaofang = snap.xiaofang ? { ...snap.xiaofang, msgs: trimMsgs(snap.xiaofang.msgs, 70, 12000) } : snap.xiaofang;
  // 对话正文里通过本地链接（artifact://id）引用的产物必须保留，即使不在最近列表里
  const refIds = new Set<string>();
  const ART_RE = /artifact:\/\/([A-Za-z0-9_-]+)/g;
  const collectRefs = (text?: string) => {
    if (!text) return;
    ART_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = ART_RE.exec(text))) refIds.add(m[1]);
  };
  if (active) for (const m of active.messages) collectRefs(m.content);
  for (const m of (xiaofang?.msgs || [])) collectRefs(m.content);
  const allArtifacts = Array.isArray(snap.artifacts) ? snap.artifacts : [];
  const picked = allArtifacts.filter((a: any) => refIds.has(a.id));
  const pickedIds = new Set(picked.map((a: any) => a.id));
  const rest = allArtifacts.filter((a: any) => !pickedIds.has(a.id)).slice(-10);
  const artifacts = [...picked, ...rest].slice(-24).map((a: any) => {
    if ((a?.kind === 'video' || a?.kind === 'audio') && typeof a.content === 'string' && a.content.length > 3_000_000) return { ...a, content: '' };
    if (a?.kind === 'image' && typeof a.content === 'string' && a.content.length > 450_000) return { ...a, content: '' };
    if (a?.kind === 'video' || a?.kind === 'audio') return { ...a, content: cap(a?.content, 3_000_000) };
    return { ...a, content: cap(a?.content, 24000) };
  });
  const images: Record<string, string> = {};
  let budget = 1_500_000;
  for (const [k, v] of Object.entries(snap.images || {})) {
    if (typeof v !== 'string' || v.length > 420_000 || v.length > budget) continue;
    images[k] = v; budget -= v.length;
    if (Object.keys(images).length >= 16) break;
  }
  return { ...snap, activeSession: active, xiaofang, artifacts, images };
}

function sendSnapshot(snap: any) {
  if (!ws || ws.readyState !== 1 || !mobileSeen) return;
  let text = JSON.stringify(snap);
  if (text.length > 2_500_000) text = JSON.stringify(compactSnapshot(snap));
  if (text.length > 7_000_000) {
    const compact = compactSnapshot(snap);
    compact.images = {};
    text = JSON.stringify(compact);
  }
  ws.send(text);
  useRemote.setState({ lastSync: Date.now() });
}

async function flushSync() {
  if (!running || !mobileSeen || !ws || ws.readyState !== 1) return;
  if (syncBusy) { syncDirty = true; return; }
  syncBusy = true;
  try {
    const snap = await buildSnapshot();
    sendSnapshot(snap);
  } catch (e) { reportErr(e); }
  finally {
    syncBusy = false;
    if (syncDirty) { syncDirty = false; scheduleSync(80); }
  }
}

function b64Attachment(p: any): any | null {
  const data = String(p?.dataUrl || '');
  const m = data.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  if (m[2].length > 12_000_000) return null;
  const mime = m[1];
  const ext = mime.includes('/') ? mime.split('/')[1].replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'png' : 'png';
  const size = Math.floor(m[2].length * 0.75);
  const name = String(p?.name || `手机图片.${ext}`).slice(0, 80);
  return {
    id: 'att_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name, size, kind: 'image', ext, preview: data, summary: `图片 ${(size / 1024).toFixed(1)}KB`,
  };
}

async function handleCmd(id: string, action: string, p: any) {
  const st = useApp.getState();
  let ok = true; let error = '';
  try {
    switch (action) {
      case 'send_message': {
        const text = String(p?.text ?? '').trim();
        const sid = p?.sessionId ? String(p.sessionId) : st.activeSessionId;
        const atts: any[] = [];
        if (Array.isArray(p?.attachments)) {
          for (const raw of p.attachments.slice(0, 6)) {
            const a = b64Attachment(raw);
            if (a) atts.push(a);
          }
        }
        if (atts.length) useApp.setState({ attachments: [...useApp.getState().attachments, ...atts] });
        if (!text && !atts.length) { ok = false; error = '消息为空'; break; }
        if (st.runningSessionId !== null) { ok = false; error = '电脑端正有任务运行中'; break; }
        const consume = atts.length > 0;
        void sendMessage(text || '请看这张图片', { sessionId: sid, consumeAttachments: consume }).catch((e: any) => {
          useApp.getState().toast(`手机端发消息失败：${String(e?.message ?? e).slice(0, 100)}`, 'warn');
        });
        break;
      }
      case 'stop': stop(); break;
      case 'refresh_balance': void refreshBalance().catch(reportErr); break;
      case 'new_session': st.newSession(); break;
      case 'compress_context': {
        if (st.runningSessionId !== null) { ok = false; error = '正在执行，先停止再压缩'; break; }
        const sess = st.sessions.find((x) => x.id === st.activeSessionId);
        if (!sess) { ok = false; error = '没有当前会话'; break; }
        const before = sess.contextCompactedCount || 0;
        void compactSessionMessagesAI(sess, st.settings, { force: true, quiet: true }).then((r) => {
          if (!r.changed) { useApp.getState().toast('当前消息还少，无需压缩', 'info'); return; }
          useApp.getState().updateSession(sess.id, {
            contextSummary: r.summary, contextCompactedCount: r.compactedCount,
            contextCompactedAt: Date.now(), contextCompactedTokens: r.afterTokens,
          });
          useApp.getState().pushAudit({ kind: 'session', actor: '用户', summary: `手动 /compact${r.usedAI ? ' AI ' : ''}压缩上下文：${r.count} 条旧消息→摘要（约 ${r.beforeTokens}→${r.afterTokens} tok）` });
          useApp.getState().toast(`已压缩上下文：${Math.max(0, r.compactedCount - before)} 条旧消息总结为摘要`, 'ok');
          scheduleSync(80);
        }).catch((e: any) => {
          useApp.getState().toast(`压缩上下文失败：${String(e?.message ?? e).slice(0, 100)}`, 'warn');
        });
        break;
      }
      case 'reset_context': {
        st.updateSession(st.activeSessionId, { contextSummary: undefined, contextCompactedCount: 0, contextCompactedAt: undefined, contextCompactedTokens: undefined });
        st.toast('已重置当前会话上下文摘要', 'ok');
        break;
      }
      case 'clear_context': {
        if (st.runningSessionId !== null) { ok = false; error = '正在执行，先停止再清空'; break; }
        st.updateSession(st.activeSessionId, { messages: [], todos: [], contextSummary: undefined, contextCompactedCount: 0, contextCompactedAt: undefined, contextCompactedTokens: undefined });
        st.toast('已清空当前会话', 'ok');
        break;
      }
      case 'select_session': if (p?.id) st.selectSession(String(p.id)); break;
      case 'delete_session': if (p?.id) st.deleteSession(String(p.id)); break;
      case 'rename_session': if (p?.id) st.renameSession(String(p.id), String(p?.title || '新会话').slice(0, 60)); break;
      case 'set_model': {
        const model = String(p?.model || '');
        if (!model) { ok = false; error = '缺少模型'; break; }
        const cat = allCatalogModels().find((m) => m.id === model);
        const providerId = String(p?.providerId || cat?.provider || st.activeProviderId);
        switchModel(providerId, model);
        break;
      }
      case 'set_thinking': {
        const patch: any = {};
        if (p?.thinkingTier) patch.thinkingTier = p.thinkingTier;
        if (typeof p?.autoTier === 'boolean') patch.autoTier = p.autoTier;
        st.setSettings(patch);
        break;
      }
      case 'set_fast': st.setSettings({ fastMode: !!p?.fastMode } as any); break;
      case 'set_access': if (p?.accessPermission) st.setSettings({ accessPermission: p.accessPermission }); break;
      case 'answer_ask':
        if (!p?.askId) { ok = false; error = '缺少 askId'; break; }
        void answerAsk(String(p.askId), p.answers || {}, String(p.supplement || '')).catch(reportErr);
        break;
      case 'dismiss_ask': if (p?.askId) dismissAsk(String(p.askId)); break;
      case 'confirm': {
        const d = st.confirmDialog;
        if (d) {
          st.setConfirm(null);
          if (p?.ok) d.onOk(); else d.onCancel?.();
        }
        break;
      }
      case 'open_artifact': {
        const art = st.artifacts.find((a) => a.id === String(p?.id || ''));
        if (art) {
          useWorkspace.getState().openArtifact(art.id, { title: art.title });
          st.setPanel('sessions');
        }
        break;
      }
      case 'xiaofang_send': {
        const text = String(p?.text ?? '').trim();
        const x = useXiaofang.getState();
        if (!text) { ok = false; error = '消息为空'; break; }
        if (x.claimed) void x.send(text);
        else { x.claim(); window.setTimeout(() => { void useXiaofang.getState().send(text); }, 200); }
        break;
      }
      case 'xiaofang_stop': useXiaofang.getState().stop(); break;
      case 'xiaofang_new_chat': useXiaofang.getState().newChat(); break;
      case 'xiaofang_compact': useXiaofang.getState().compactNow(); break;
      case 'xiaofang_reset_context': useXiaofang.getState().resetContext(); break;
      case 'xiaofang_claim': useXiaofang.getState().claim(); break;
      case 'set_team': {
        const id = String(p?.id || '');
        if (!id || !useTeam.getState().teams.some((t) => t.id === id)) { ok = false; error = '团队不存在'; break; }
        useTeam.getState().setActiveTeam(id);
        break;
      }
      case 'set_collab': useTeam.getState().setCollab(p?.on !== false); break;
      default: ok = false; error = `未知指令：${action}`;
    }
  } catch (e: any) { ok = false; error = String(e?.message ?? e).slice(0, 200); }
  sendRaw({ type: 'ack', id, ok, error });
  scheduleSync(60);
}

function clearPing() {
  if (pingTimer !== null) { window.clearInterval(pingTimer); pingTimer = null; }
}

function connect() {
  const settings = useApp.getState().settings;
  const base = relayBase();
  const room = (settings.remoteRoom || '').trim().toUpperCase();
  let token = (settings.remoteToken || '').trim().toLowerCase();
  writeRemoteBinding(settings);
  if (!settings.remoteEnabled) {
    clearPing();
    useRemote.setState({ status: 'off', mobileOnline: false, error: undefined });
    return;
  }
  // 旧版设置迁移：补齐一次性配对凭据并固定到默认中继地址
  if (!room || !token) {
    const nextRoom = room || newRemoteRoom();
    const nextToken = token || newRemoteToken();
    useApp.getState().setSettings({ remoteRoom: nextRoom, remoteToken: nextToken, remoteUrl: base });
    writeRemoteBinding({ ...useApp.getState().settings, remoteRoom: nextRoom, remoteToken: nextToken, remoteUrl: base });
    return;
  }
  if (typeof WebSocket === 'undefined') return;
  const myGen = ++gen;
  try { ws?.close(); } catch { /* ignore */ }
  ws = null;
  mobileSeen = false;
  clearTimeout(reconnectTimer ?? undefined);
  reconnectTimer = null;
  clearPing();
  useRemote.setState({ status: 'connecting', error: undefined, mobileOnline: false });
  const wsBase = base.replace(/^http/i, 'ws');
  const url = `${wsBase}/ws?room=${encodeURIComponent(room)}&token=${encodeURIComponent(token)}&role=pc`;
  let sock: WebSocket;
  try { sock = new WebSocket(url); } catch (e: any) {
    useRemote.setState({ status: 'error', error: String(e?.message ?? e).slice(0, 140) });
    scheduleReconnect(myGen);
    return;
  }
  ws = sock;
  let authDead = false;
  lastSeen = Date.now();
  const markAlive = () => { lastSeen = Date.now(); };
  sock.onopen = () => {
    if (myGen !== gen) return;
    markAlive();
    useRemote.setState({ status: 'connected', error: undefined });
    sendRaw({ type: 'hello', role: 'pc' });
    clearPing();
    pingTimer = window.setInterval(() => {
      if (myGen !== gen || !ws || ws.readyState !== 1) { clearPing(); return; }
      // 45 秒没有任何回包（中继每 18 秒回 pong）→ 判定假死，主动重连
      if (Date.now() - lastSeen > 45000) {
        try { ws.close(); } catch { /* ignore */ }
        return;
      }
      try { ws.send(JSON.stringify({ type: 'ping', ts: Date.now() })); } catch { /* ignore */ }
    }, 18000);
  };
  sock.onmessage = (ev) => {
    if (myGen !== gen) return;
    markAlive();
    let msg: any;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'auth_error') {
      authDead = true;
      useRemote.setState({ status: 'error', error: String(msg.message || '配对凭据失效，请在电脑端重置配对') });
      try { sock.close(); } catch { /* ignore */ }
      return;
    }
    if (msg.type === 'hello') {
      if (msg.role === 'mobile') {
        mobileSeen = true;
        useRemote.setState({ mobileOnline: true });
        void flushSync();
      }
      return;
    }
    if (msg.type === 'peer') {
      if (msg.role === 'mobile') {
        mobileSeen = !!msg.online;
        useRemote.setState({ mobileOnline: !!msg.online });
        if (msg.online) void flushSync();
      }
      return;
    }
    if (msg.type === 'request_state') { mobileSeen = true; useRemote.setState({ mobileOnline: true }); void flushSync(); return; }
    if (msg.type === 'cmd') { void handleCmd(String(msg.id || ''), String(msg.action || ''), msg.payload || {}); return; }
  };
  sock.onclose = () => {
    if (myGen !== gen) return;
    clearPing();
    ws = null; mobileSeen = false;
    useRemote.setState({ mobileOnline: false });
    if (authDead) return;
    if (running) {
      useRemote.setState({ status: 'connecting', error: '连接中断，正在重连…' });
      scheduleReconnect(myGen);
    }
  };
  sock.onerror = () => {
    if (myGen !== gen || authDead) return;
    useRemote.setState({ status: 'error', error: '无法连接中继服务器，请检查地址与网络' });
  };
}

function scheduleReconnect(myGen: number) {
  if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (running && myGen === gen) connect();
  }, 2500);
}

export function restartRemoteBridge() {
  stopRemoteBridge();
  startRemoteBridge();
}
export function stopRemoteBridge() {
  running = false;
  gen += 1;
  clearPing();
  clearTimeout(reconnectTimer ?? undefined); reconnectTimer = null;
  clearTimeout(syncTimer ?? undefined); syncTimer = null;
  unsubApp?.(); unsubApp = null;
  unsubXf?.(); unsubXf = null;
  unsubTeam?.(); unsubTeam = null;
  unsubRuntime?.(); unsubRuntime = null;
  try { ws?.close(); } catch { /* ignore */ }
  ws = null; mobileSeen = false; syncBusy = false; syncDirty = false;
  useRemote.setState({ status: 'off', mobileOnline: false, error: undefined });
}
export function startRemoteBridge() {
  if (running) return;
  running = true;
  hydrateRemoteBinding();
  lastCfg = cfgKey();
  if (!wakeHooked && typeof window !== 'undefined') {
    wakeHooked = true;
    const wake = () => {
      if (!running) return;
      const s = useApp.getState().settings;
      if (!s.remoteEnabled) return;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        clearTimeout(reconnectTimer ?? undefined); reconnectTimer = null;
        connect();
      } else if (ws.readyState === WebSocket.OPEN && useRemote.getState().status !== 'connected') {
        useRemote.setState({ status: 'connected' });
      }
    };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  }
  unsubApp = useApp.subscribe((state, prev) => {
    if (state === prev) return;
    if (state.settings !== prev.settings) writeRemoteBinding(state.settings);
    const key = cfgKey();
    if (key !== lastCfg) {
      lastCfg = key;
      connect();
      return;
    }
    const relevant = state.sessions !== prev.sessions || state.activeSessionId !== prev.activeSessionId || state.activeModel !== prev.activeModel
      || state.settings !== prev.settings || state.runningSessionId !== prev.runningSessionId || state.asks !== prev.asks
      || state.confirmDialog !== prev.confirmDialog || state.artifacts !== prev.artifacts || state.providers !== prev.providers;
    if (relevant) scheduleSync();
  });
  unsubXf = useXiaofang.subscribe((state, prev) => {
    if (state === prev) return;
    if (state.msgs !== prev.msgs || state.busy !== prev.busy || state.claimed !== prev.claimed || state.mode !== prev.mode || state.toolNote !== prev.toolNote) scheduleSync();
  });
  unsubTeam = useTeam.subscribe((state, prev) => {
    if (state === prev) return;
    if (state.activeTeamId !== prev.activeTeamId || state.teams !== prev.teams || state.collab !== prev.collab || state.jobs !== prev.jobs) scheduleSync();
  });
  unsubRuntime = useRuntime.subscribe((state, prev) => {
    if (state === prev) return;
    if (state.stage !== prev.stage || state.label !== prev.label || state.detail !== prev.detail || state.active !== prev.active
      || state.tokensOut !== prev.tokensOut || state.tokensPerSec !== prev.tokensPerSec
      || state.files !== prev.files || state.added !== prev.added || state.removed !== prev.removed) scheduleSync();
  });
  connect();
}