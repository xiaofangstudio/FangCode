// FangCode · OpenCode 内置模型目录：免配置拉取、6 小时缓存、内置供应商
import { useApp, type OpenCodeModel } from './store';
import { switchModel } from './models';
import { openExternal } from './localfs';

export const OPENCODE_PROVIDER_ID = 'opencode';
export const OPENCODE_BASE_URL = 'https://opencode.ai/inference/openai/v1';
export const OPENCODE_MODELS_URL = 'https://opencode.ai/zen/v1/models';
export const OPENCODE_AUTH_URL = 'https://opencode.ai/auth';
export const OPENCODE_REFRESH_MS = 6 * 60 * 60 * 1000;
const CACHE_KEY = 'fangcode:opencode-cache-v2';

interface CacheShape { ts: number; models: OpenCodeModel[] }

function loadCache(): CacheShape | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    if (!j || !Array.isArray(j.models)) return null;
    return { ts: Number(j.ts) || 0, models: j.models };
  } catch { return null; }
}

function saveCache(c: CacheShape) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* ignore */ }
}

export function isOpenCodeStale(at = useApp.getState().opencodeAt): boolean {
  return !at || Date.now() - at >= OPENCODE_REFRESH_MS;
}

function parseModel(o: any): OpenCodeModel | null {
  if (!o || !o.id) return null;
  if (o.type && o.type !== 'chat') return null;
  // OpenCode Zen 的模型分属不同协议：只保留 OpenAI 兼容的 chat-completions；
  // responses / messages / systemone 等模型用当前 OpenAI 客户端调用会失败，直接过滤掉。
  const recApi = String(o.recommended_api ?? '').trim();
  if (recApi && recApi !== 'chat-completions') return null;
  const ctx = Number(o.limit?.context ?? o.context_length ?? o.context ?? 0) || 0;
  const inP = Number(o.cost?.text?.input?.price ?? o.pricing?.prompt ?? NaN);
  const outP = Number(o.cost?.text?.output?.price ?? o.pricing?.completion ?? NaN);
  const free = inP === 0 && outP === 0;
  return {
    id: String(o.id),
    name: String(o.name ?? o.id),
    context: ctx,
    free,
    tools: o.capabilities?.tools?.supported !== false,
    reasoning: !!o.capabilities?.reasoning?.supported,
  };
}

/** 拉取 OpenCode 模型目录；未过期且非强制时不请求网络 */
export async function refreshOpenCodeModels(force = false): Promise<void> {
  const st = useApp.getState();
  if (!force) {
    if (st.opencodeModels.length && !isOpenCodeStale(st.opencodeAt)) return;
    if (st.opencodeState === 'loading') return;
  }
  if (!navigator.onLine) {
    if (st.opencodeModels.length) return;
    useApp.getState().setOpenCode({ state: 'error', error: '当前离线，暂无缓存' });
    return;
  }
  useApp.getState().setOpenCode({ state: 'loading', error: undefined });
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(OPENCODE_MODELS_URL, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const list: OpenCodeModel[] = (Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : [])
      .map(parseModel)
      .filter((x: OpenCodeModel | null): x is OpenCodeModel => !!x)
      .sort((a: OpenCodeModel, b: OpenCodeModel) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name));
    if (!list.length) throw new Error('目录为空');
    const ts = Date.now();
    saveCache({ ts, models: list });
    useApp.getState().setOpenCode({ models: list, at: ts, state: 'ok', error: undefined });
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 80);
    const cached = useApp.getState().opencodeModels;
    useApp.getState().setOpenCode({ state: cached.length ? 'ok' : 'error', error: cached.length ? undefined : msg });
  } finally {
    window.clearTimeout(timer);
  }
}

/** 启动时：读缓存 → 补内置供应商 → 过期则后台刷新（每 6 小时自动刷新） */
export function bootOpenCode(): void {
  const cache = loadCache();
  if (cache) useApp.getState().setOpenCode({ models: cache.models, at: cache.ts, state: 'ok' });
  ensureOpenCodeProvider();
  void refreshOpenCodeModels(false);
  window.setInterval(() => {
    if (!document.hidden) void refreshOpenCodeModels(false);
  }, 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshOpenCodeModels(false);
  });
}

export function ensureOpenCodeProvider() {
  const s = useApp.getState();
  const found = s.providers.find((p) => p.id === OPENCODE_PROVIDER_ID);
  if (found) {
    const patch: Partial<{ baseUrl: string; name: string; kind: 'openai' }> = {};
    // 旧的 /zen/v1 统一到模型目录返回的 OpenAI 兼容入口 /inference/openai/v1
    if (!found.baseUrl || /opencode\.ai\/zen(?:\/v1)?\/?$/.test(found.baseUrl)) patch.baseUrl = OPENCODE_BASE_URL;
    if (patch.baseUrl) useApp.getState().setProvider(found.id, patch);
    return found;
  }
  const created = { id: OPENCODE_PROVIDER_ID, name: 'OpenCode', kind: 'openai' as const, baseUrl: OPENCODE_BASE_URL, apiKey: '', enabled: true };
  useApp.setState({ providers: [...s.providers, created] });
  return created;
}

export function openCodeFreeModels(): OpenCodeModel[] {
  return useApp.getState().opencodeModels.filter((m) => m.free);
}

/** 选中 OpenCode 模型；返回 true 表示已有 Key 可直接调用，false 表示需要一次授权 */
export function pickOpenCodeModel(modelId: string): boolean {
  const p = ensureOpenCodeProvider();
  switchModel(OPENCODE_PROVIDER_ID, modelId);
  const key = useApp.getState().providers.find((x) => x.id === OPENCODE_PROVIDER_ID)?.apiKey ?? p?.apiKey ?? '';
  if (!key) {
    useApp.getState().toast('OpenCode 首次使用：点“授权”登录并把 API Key 粘到 OpenCode 供应商，之后点模型即用', 'warn');
    useApp.getState().setPanel('models');
    return false;
  }
  return true;
}

export function openOpenCodeAuth(): void {
  void openExternal(OPENCODE_AUTH_URL);
}

export function openCodeModelInfo(modelId: string): OpenCodeModel | undefined {
  return useApp.getState().opencodeModels.find((m) => m.id === modelId) ?? loadCache()?.models.find((m) => m.id === modelId);
}