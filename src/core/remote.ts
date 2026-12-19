// FangCode · 桌面端远程桥：通过 Cloudflare 中继把本机状态同步到手机端，并执行手机下发指令
// 对话与小方数据始终只保存在电脑端，中继只做双向消息转发。
import { create } from 'zustand';
import { useApp } from './store';
import { allCatalogModels } from './catalog';
import { switchModel } from './models';
import { sendMessage, stop, answerAsk, dismissAsk } from './engine';
import { useXiaofang } from './xiaofang';
import { useTeam } from './team';
import { useWorkspace } from './workspace';
import { readImageLocal } from './localfs';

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
let syncTimer: number | null = null;
let syncBusy = false;
let syncDirty = false;
let mobileSeen = false;
let rev = 0;
let lastCfg = '';
let unsubApp: (() => void) | null = null;
let unsubXf: (() => void) | null = null;
let unsubTeam: (() => void) | null = null;
let gen = 0;

const IMG_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const imgCache = new Map<string, string>();
let imgCacheBytes = 0;

export function newRemoteRoom(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}
export function normalizeRemoteBase(url: string): string {
  let s = (url || '').trim();
  if (!s) return '';
  if (!/^(https?:|wss?:)/i.test(s)) s = 'https://' + s;
  return s.replace(/\/+$/, '');
}
export function remoteMobileLink(url: string, room: string): string {
  const base = normalizeRemoteBase(url).replace(/^ws/i, 'http');
  if (!base || !room) return '';
  return `${base}/?room=${encodeURIComponent(room)}`;
}

function cfgKey(): string {
  const s = useApp.getState().settings;
  return `${s.remoteEnabled ? '1' : '0'}|${normalizeRemoteBase(s.remoteUrl || '')}|${(s.remoteRoom || '').trim()}`;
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
  const artifacts = st.artifacts.filter((a) => (active ? a.sessionId === active.id || !a.sessionId : true)).slice(-30);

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
  for (const a of artifacts) if (a.kind === 'image' && a.content) srcs.add(a.content);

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
    accessPermission: st.settings.accessPermission,
    runningSessionId: st.runningSessionId,
    asks: st.asks.filter((a) => a.status === 'pending').slice(-8),
    confirmDialog: cd ? { title: cd.title, body: cd.body, okLabel: cd.okLabel || '允许', cancelLabel: cd.cancelLabel || '取消', tone: cd.tone || '' } : null,
    xiaofang: {
      claimed: xf.claimed, badgeId: xf.badgeId, busy: xf.busy, mode: xf.mode, dispatching: xf.dispatching,
      toolNote: xf.toolNote, msgs: xf.msgs, sleeping: xf.sleeping,
    },
    team: (() => {
      const ts = useTeam.getState();
      return {
        activeId: ts.activeTeamId,
        collab: ts.collab,
        teams: ts.teams.map((t) => ({
          id: t.id, name: t.name, emoji: t.emoji, color: t.color, description: t.description, directive: t.directive,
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

async function flushSync() {
  if (!running || !mobileSeen || !ws || ws.readyState !== 1) return;
  if (syncBusy) { syncDirty = true; return; }
  syncBusy = true;
  try {
    const snap = await buildSnapshot();
    if (ws && ws.readyState === 1 && mobileSeen) {
      ws.send(JSON.stringify(snap));
      useRemote.setState({ lastSync: Date.now() });
    }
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
      case 'new_session': st.newSession(); break;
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

function connect() {
  const settings = useApp.getState().settings;
  const base = normalizeRemoteBase(settings.remoteUrl || '');
  const room = (settings.remoteRoom || '').trim();
  if (!settings.remoteEnabled || !base || !room) {
    useRemote.setState({ status: 'off', mobileOnline: false, error: undefined });
    return;
  }
  if (typeof WebSocket === 'undefined') return;
  const myGen = ++gen;
  try { ws?.close(); } catch { /* ignore */ }
  ws = null;
  mobileSeen = false;
  clearTimeout(reconnectTimer ?? undefined);
  reconnectTimer = null;
  useRemote.setState({ status: 'connecting', error: undefined, mobileOnline: false });
  const wsBase = base.replace(/^http/i, 'ws');
  const url = `${wsBase}/ws?room=${encodeURIComponent(room)}&role=pc`;
  let sock: WebSocket;
  try { sock = new WebSocket(url); } catch (e: any) {
    useRemote.setState({ status: 'error', error: String(e?.message ?? e).slice(0, 140) });
    scheduleReconnect(myGen);
    return;
  }
  ws = sock;
  sock.onopen = () => {
    if (myGen !== gen) return;
    useRemote.setState({ status: 'connected', error: undefined });
    sendRaw({ type: 'hello', role: 'pc' });
  };
  sock.onmessage = (ev) => {
    if (myGen !== gen) return;
    let msg: any;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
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
    ws = null; mobileSeen = false;
    useRemote.setState({ mobileOnline: false });
    if (running) {
      useRemote.setState({ status: 'connecting', error: '连接中断，正在重连…' });
      scheduleReconnect(myGen);
    }
  };
  sock.onerror = () => {
    if (myGen !== gen) return;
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
  clearTimeout(reconnectTimer ?? undefined); reconnectTimer = null;
  clearTimeout(syncTimer ?? undefined); syncTimer = null;
  unsubApp?.(); unsubApp = null;
  unsubXf?.(); unsubXf = null;
  unsubTeam?.(); unsubTeam = null;
  try { ws?.close(); } catch { /* ignore */ }
  ws = null; mobileSeen = false; syncBusy = false; syncDirty = false;
  useRemote.setState({ status: 'off', mobileOnline: false, error: undefined });
}
export function startRemoteBridge() {
  if (running) return;
  running = true;
  lastCfg = cfgKey();
  unsubApp = useApp.subscribe((state, prev) => {
    if (state === prev) return;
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
  connect();
}