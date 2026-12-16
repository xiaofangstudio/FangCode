// FangCode · 桌面外壳启动引导：从 SQLite 恢复存档、回填 DPAPI 密钥、监听密钥变更
import { useApp } from './store';
import { isTauri, nativeInvoke, nativeKeyGet, nativeKeyStore } from './native';

export async function bootNative(): Promise<void> {
  if (!isTauri()) return;
  // 1) 若 localStorage 没有存档而 SQLite 有，回填
  try {
    const hasLocal = !!localStorage.getItem('fangcode:v2');
    if (!hasLocal) {
      const raw = await nativeInvoke<string | null>('kv_get', { key: 'app_state' });
      if (raw) {
        const data = JSON.parse(raw);
        if (data && typeof data === 'object') useApp.setState(data);
      }
    }
  } catch { /* ignore */ }

  // 2) 回填 DPAPI 密钥（仅当内存里为空）
  const providers = useApp.getState().providers;
  for (const p of providers) {
    if (p.kind === 'mock' || p.apiKey) continue;
    const k = await nativeKeyGet(p.id);
    if (k) useApp.getState().setProvider(p.id, { apiKey: k });
  }

  // 3) 监听密钥变化 → 写入 DPAPI 密钥库
  const last = new Map<string, string>();
  for (const p of useApp.getState().providers) last.set(p.id, p.apiKey || '');
  useApp.subscribe((s) => {
    for (const p of s.providers) {
      const prev = last.get(p.id) ?? '';
      if (p.apiKey && p.apiKey !== prev) { last.set(p.id, p.apiKey); void nativeKeyStore(p.id, p.apiKey); }
      else if (!p.apiKey && prev) { last.set(p.id, ''); }
    }
  });
}