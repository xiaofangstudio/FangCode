// Android 原生壳桥接：小窗（画中画）、系统通知、震动；浏览器里自动降级
import { Capacitor, registerPlugin } from '@capacitor/core';

type FangPairPlugin = { consume: () => Promise<{ url?: string }> };
let pairPlugin: FangPairPlugin | null = null;
function getPairPlugin(): FangPairPlugin | null {
  if (pairPlugin) return pairPlugin;
  try { pairPlugin = registerPlugin<FangPairPlugin>('FangPair'); } catch { pairPlugin = null; }
  return pairPlugin;
}
type FangNativeBridge = {
  isNative?: () => boolean;
  enterPip?: () => boolean;
  setPipApproval?: (active: boolean, title: string) => void;
  postNotification?: (title: string, body: string) => boolean;
  clearNotification?: () => void;
  requestNotificationPermission?: () => void;
  vibrate?: (ms: number) => void;
  exitPip?: () => void;
  consumePairUrl?: () => string;
  savePair?: (server: string, room: string, token: string) => void;
  loadPair?: () => string;
  clearPair?: () => void;
  saveFile?: (base64: string, mime: string, name: string) => void;
};

declare global {
  interface Window {
    FangNative?: FangNativeBridge;
    __fcPiP?: (action: 'approve' | 'reject') => void;
    __fcBack?: () => boolean;
    __fcPair?: (url: string) => void;
    __fcPairInbox?: string;
  }
}

/** 原生 dispatch 暂存在页面上的配对链接（拿完即清） */
export function takePairInbox(): string {
  try {
    const u = String(window.__fcPairInbox || '');
    if (u) delete window.__fcPairInbox;
    return u;
  } catch { return ''; }
}

export function nativeShell(): FangNativeBridge | null {
  try { return window.FangNative || null; } catch { return null; }
}

export function isNativeShell(): boolean {
  const n = nativeShell();
  try { if (n && n.isNative?.()) return true; } catch { /* fallthrough */ }
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

export function canUsePip(): boolean {
  return isNativeShell();
}

export function enterPip(): boolean {
  const n = nativeShell();
  if (!n) return false;
  try { return !!n.enterPip?.(); } catch { return false; }
}

export function setPipApproval(active: boolean, title = ''): void {
  const n = nativeShell();
  if (!n) return;
  try { n.setPipApproval?.(active, title); } catch { /* ignore */ }
}

export function ensureNotificationPermission(): void {
  const n = nativeShell();
  if (n) {
    try { n.requestNotificationPermission?.(); } catch { /* ignore */ }
    return;
  }
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();
  } catch { /* ignore */ }
}

export function vibrate(pattern: number | number[] = [90, 55, 90]): void {
  const n = nativeShell();
  if (n) {
    try {
      const total = Array.isArray(pattern) ? pattern.reduce((a, b) => a + b, 0) : pattern;
      n.vibrate?.(Math.min(600, total));
      return;
    } catch { /* fallthrough */ }
  }
  try { navigator.vibrate?.(pattern); } catch { /* ignore */ }
}

export function systemNotify(title: string, body: string): boolean {
  const n = nativeShell();
  if (n) {
    try { return !!n.postNotification?.(title, body); } catch { return false; }
  }
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const nt = new Notification(title, { body, tag: 'fangcode-approval', renotify: true } as NotificationOptions);
      nt.onclick = () => { try { window.focus(); nt.close(); } catch { /* ignore */ } };
      return true;
    }
  } catch { /* ignore */ }
  return false;
}

export function clearNotification(): void {
  const n = nativeShell();
  if (n) {
    try { n.clearNotification?.(); } catch { /* ignore */ }
    return;
  }
  try { if (typeof Notification !== 'undefined') { /* browser 无法按 tag 关闭，忽略 */ } } catch { /* ignore */ }
}

export function exitPip(): void {
  const n = nativeShell();
  if (!n) return;
  try { n.exitPip?.(); } catch { /* ignore */ }
}

/** 取出原生壳暂存的扫码/深链配对 URL（取一次即清空）。
 *  优先走 Capacitor 插件 FangPair（WebView 加载前已注册，不会因注入晚而丢失）；
 *  旧 APK 或浏览器环境回退到 raw 桥与页面 inbox。 */
export async function consumePairUrl(): Promise<string> {
  try {
    const plugin = getPairPlugin();
    if (plugin) {
      const r = await plugin.consume();
      const u = String(r?.url || '');
      if (u) return u;
    }
  } catch { /* 回退 raw 桥 */ }
  const inbox = takePairInbox();
  if (inbox) return inbox;
  const n = nativeShell();
  if (!n) return '';
  try { return String(n.consumePairUrl?.() || ''); } catch { return ''; }
}

/** 保存图片 / HTML / 文档到系统下载目录（原生壳返回是否已接管） */
export function saveNativeFileBase64(base64: string, mime: string, name: string): boolean {
  const n = nativeShell();
  if (!n?.saveFile) return false;
  try { n.saveFile(base64, mime || 'application/octet-stream', name || 'fangcode-file'); return true; } catch { return false; }
}

/** 配对绑定信息写入原生持久存储（双保险，WebView 存储被清或版本升级也不会丢） */
export function saveNativePair(server: string, room: string, token: string): void {
  const n = nativeShell();
  if (!n) return;
  try { n.savePair?.(server, room, token); } catch { /* ignore */ }
}

export function loadNativePair(): { server: string; room: string; token: string } | null {
  const n = nativeShell();
  if (!n) return null;
  try {
    const raw = n.loadPair?.() || '';
    if (!raw) return null;
    const o = JSON.parse(raw);
    const room = String(o?.room || '').trim().toUpperCase();
    const token = String(o?.token || '').trim().toLowerCase();
    if (!room || !token) return null;
    return { server: String(o?.server || '').trim(), room, token };
  } catch { return null; }
}

export function clearNativePair(): void {
  const n = nativeShell();
  if (!n) return;
  try { n.clearPair?.(); } catch { /* ignore */ }
}