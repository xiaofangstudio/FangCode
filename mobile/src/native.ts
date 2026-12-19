// Android 原生壳桥接：小窗（画中画）、系统通知、震动；浏览器里自动降级
type FangNativeBridge = {
  isNative?: () => boolean;
  enterPip?: () => boolean;
  setPipApproval?: (active: boolean, title: string) => void;
  postNotification?: (title: string, body: string) => boolean;
  clearNotification?: () => void;
  requestNotificationPermission?: () => void;
  vibrate?: (ms: number) => void;
  exitPip?: () => void;
};

declare global {
  interface Window {
    FangNative?: FangNativeBridge;
    __fcPiP?: (action: 'approve' | 'reject') => void;
  }
}

export function nativeShell(): FangNativeBridge | null {
  try { return window.FangNative || null; } catch { return null; }
}

export function isNativeShell(): boolean {
  const n = nativeShell();
  try { return !!n && !!n.isNative?.(); } catch { return false; }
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