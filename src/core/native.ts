// FangCode · 桌面外壳桥（Tauri 2）：SQLite 账本 / DPAPI 密钥 / 状态镜像
// 纯浏览器环境下所有函数降级为空操作。

type TauriGlobal = { core?: { invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };

export function tauriCore(): TauriGlobal['core'] | null {
  if (typeof window === 'undefined') return null;
  const t = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
  return t?.core?.invoke ? t.core : null;
}

export function isTauri(): boolean {
  return tauriCore() !== null;
}

export async function nativeInvoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = tauriCore();
  if (!core) throw new Error('不在桌面外壳中');
  return core.invoke<T>(cmd, args ?? {});
}

let saveTimer: number | undefined;
let pendingJson = '';
let saving = false;

/** 状态镜像到 SQLite（900ms 去抖；失败静默，不阻塞界面） */
export function nativeMirrorSave(payload: unknown): void {
  if (!isTauri()) return;
  const p = payload as { providers?: { apiKey?: string }[] };
  const safe = p && Array.isArray(p.providers)
    ? { ...p, providers: p.providers.map((x) => ({ ...x, apiKey: '' })) }
    : payload;
  pendingJson = JSON.stringify(safe);
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { void flushMirror(); }, 900);
}

async function flushMirror(): Promise<void> {
  if (saving || !pendingJson || !isTauri()) return;
  saving = true;
  const json = pendingJson;
  pendingJson = '';
  try { await nativeInvoke('state_sync', { json }); } catch { /* 下次保存重试 */ }
  saving = false;
  if (pendingJson) { saveTimer = window.setTimeout(() => { void flushMirror(); }, 400); }
}

/** 密钥写入 DPAPI 密钥库 */
export async function nativeKeyStore(provider: string, key: string): Promise<void> {
  if (!isTauri() || !key) return;
  try { await nativeInvoke('key_store', { provider, key }); } catch { /* ignore */ }
}

export async function nativeKeyGet(provider: string): Promise<string | null> {
  if (!isTauri()) return null;
  try { return (await nativeInvoke<string | null>('key_get', { provider })) ?? null; } catch { return null; }
}

export async function nativeAppInfo(): Promise<Record<string, unknown> | null> {
  if (!isTauri()) return null;
  try { return await nativeInvoke<Record<string, unknown>>('app_info'); } catch { return null; }
}

/** 真实内存：主进程 + 子进程（WebView2 等）工作集，单位字节 */
export interface AppMemorySnapshot {
  totalBytes: number;
  selfBytes: number;
  webviewBytes: number;
  processCount: number;
  systemTotalBytes: number;
  systemAvailableBytes: number;
}
export async function nativeAppMemory(): Promise<AppMemorySnapshot | null> {
  if (!isTauri()) return null;
  try {
    const r = await nativeInvoke<AppMemorySnapshot>('app_memory');
    return r && typeof r.totalBytes === 'number' ? r : null;
  } catch { return null; }
}

/** 保存用户数据文件到指定目录（kind: agent=记忆/缓存, prompt=提示词）；留空目录使用应用数据目录默认子目录 */
export async function nativeSaveAppFile(kind: 'agent' | 'prompt', dir: string, name: string, data: string): Promise<string | null> {
  if (!isTauri()) return null;
  try { return await nativeInvoke<string>('save_app_file', { kind, dir, name, data }); } catch { return null; }
}

/** 设置主窗口全屏（F11 状态） */
export async function nativeSetFullscreen(on: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  try { await nativeInvoke('set_fullscreen', { on }); return true; } catch { return false; }
}

/** 查询主窗口当前是否全屏 */
export async function nativeIsFullscreen(): Promise<boolean | null> {
  if (!isTauri()) return null;
  try { return await nativeInvoke<boolean>('is_fullscreen'); } catch { return null; }
}

/** 直接退出整个软件进程 */
export async function nativeQuitApp(): Promise<void> {
  if (isTauri()) {
    try { await nativeInvoke('quit_app'); return; } catch { /* fallthrough */ }
  }
  try { window.close(); } catch { /* ignore */ }
}

/** 导出对话记录：桌面版弹「另存为」，浏览器预览退回下载 */
export async function nativeSaveExportFile(name: string, data: string): Promise<string | null> {
  if (isTauri()) return (await nativeInvoke<string | null>('save_export_file', { name, data })) ?? null;
  try {
    const blob = new Blob([data], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name || 'FangCode-chat-export.json';
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    return name || 'FangCode-chat-export.json';
  } catch { return null; }
}

export async function nativeHeatmap(): Promise<{ usage: { date: string; model: string; tokens: number; cost: number; calls: number }[]; edits: { summary: string; count: number; lastTs: number }[] } | null> {
  if (!isTauri()) return null;
  try { return await nativeInvoke('heatmap_query'); } catch { return null; }
}

export interface TerminalResult { code: number; stdout: string; stderr: string; cwd: string }
export async function nativeTerminalExec(cmd: string, cwd?: string): Promise<TerminalResult> {
  if (!isTauri()) throw new Error('终端仅桌面版可用');
  return await nativeInvoke<TerminalResult>('terminal_exec', { cmd, cwd: cwd || null });
}
export async function nativeTerminalCd(cwd: string | undefined, target: string): Promise<string> {
  if (!isTauri()) throw new Error('终端仅桌面版可用');
  return await nativeInvoke<string>('terminal_cd', { cwd: cwd || null, target });
}