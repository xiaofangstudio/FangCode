// FangCode · 全屏（F11 状态）与关闭流程
// 桌面外壳走 Tauri 主窗口 set_fullscreen / quit_app；浏览器预览降级为 Fullscreen API。
import { useApp } from './store';
import { isTauri, nativeIsFullscreen, nativeQuitApp, nativeSetFullscreen } from './native';
import { stop } from './engine';

/** 进入 / 退出全屏，并同步 store.fsOn */
export async function applyFullscreen(on: boolean): Promise<void> {
  if (isTauri()) {
    let ok = await nativeSetFullscreen(on);
    // 极端情况下原生窗口调用失败（例如 WebView 注入未就绪），再尝试浏览器全屏 API 兜底
    if (!ok && on) {
      try { await document.documentElement.requestFullscreen(); ok = true; } catch { /* ignore */ }
    }
    if (ok) {
      useApp.getState().setFsOn(on);
      // 退出全屏时同步关闭「进入全屏」偏好，避免设置开关还亮着但窗口已退出全屏
      if (!on) useApp.getState().setSettings({ fullscreenLaunch: false });
    }
    return;
  }
  // 先乐观置位：headless / 无用户手势时 requestFullscreen 可能一直 pending，不能卡住 UI
  useApp.getState().setFsOn(on);
  if (!on) useApp.getState().setSettings({ fullscreenLaunch: false });
  try {
    if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    else if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch { /* 浏览器拒绝时仍保持全屏态 UI（关闭条 / 状态），避免开关看起来失效 */ }
}

/** 切换全屏（F11 / 顶栏菜单 / 设置开关共用） */
export function toggleFullscreen(): void {
  void applyFullscreen(!useApp.getState().fsOn);
}

/** 以窗口真实状态校准 fsOn（启动 / 重新聚焦时调用，兼容用户用 F11、ESC 等系统键改变全屏） */
export async function syncFullscreen(): Promise<void> {
  if (isTauri()) {
    const v = await nativeIsFullscreen();
    if (v !== null) useApp.getState().setFsOn(v);
    return;
  }
  useApp.getState().setFsOn(!!document.fullscreenElement);
}

/** 当前是否有正在运行 / 排队中的任务或集群成员 */
export function hasRunningWork(): boolean {
  const s = useApp.getState();
  return s.runningSessionId !== null
    || s.queue.some((q) => q.status === 'running' || q.status === 'queued')
    || s.subAgents.some((a) => a.status === 'running');
}

/** 退出整个软件 */
export async function quitFangCode(): Promise<void> {
  await nativeQuitApp();
}

/** 全屏态点击 ×：无任务直接退出；有任务弹「关闭 / 退出全屏」二选一 */
export function closeFullscreenFlow(): void {
  const st = useApp.getState();
  if (!hasRunningWork()) { void quitFangCode(); return; }
  st.setConfirm({
    title: '关闭 FangCode？',
    body: '当前有任务正在运行。选择「关闭」将终止正在运行的任务并退出软件；也可以选择「退出全屏」继续运行。',
    okLabel: '关闭',
    cancelLabel: '退出全屏',
    tone: 'danger',
    sticky: true,
    onOk: () => {
      try { stop(); } catch { /* ignore */ }
      window.setTimeout(() => { void quitFangCode(); }, 160);
    },
    onCancel: () => { void applyFullscreen(false); },
  });
}