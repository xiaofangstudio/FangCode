// FangCode · 模型切换、余额直读、免费模型聚合
import { useApp } from './store';
import { PROVIDER_PRESETS, fetchOpenRouterFree, SNAPSHOT_MODELS, CATALOG_SNAPSHOT_DATE, allCatalogModels, setRuntimeCatalog, type SnapshotModel } from './catalog';
import { contextOfModel } from './catalog';

const CATALOG_SYNC_KEY = 'fangcode:catalog-sync-v1';
const CATALOG_SYNC_MS = 24 * 60 * 60 * 1000;
const OR_PREFIX: Record<string, string> = {
  openai: 'openai', anthropic: 'anthropic', google: 'google', deepseek: 'deepseek', qwen: 'qwen',
  moonshotai: 'kimi', 'z-ai': 'zhipu', zhipu: 'zhipu', 'x-ai': 'xai', xai: 'xai',
  bytedance: 'volc', volcengine: 'volc', 'meta-llama': 'mock',
};
const todayStr = () => new Date().toISOString().slice(0, 10);

interface CatalogCache { ts: number; date: string; models: SnapshotModel[] }

function loadCatalogCache(): CatalogCache | null {
  try {
    const raw = localStorage.getItem(CATALOG_SYNC_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    if (!j || !Array.isArray(j.models)) return null;
    return { ts: Number(j.ts) || 0, date: String(j.date ?? CATALOG_SNAPSHOT_DATE), models: j.models };
  } catch { return null; }
}

function saveCatalogCache(c: CatalogCache): void {
  try { localStorage.setItem(CATALOG_SYNC_KEY, JSON.stringify(c)); } catch { /* ignore */ }
}

/** 从 OpenRouter 公开目录拉最新模型（无需密钥），按厂商归并进运行时目录 */
export async function syncCatalog(force = false, notify = false): Promise<boolean> {
  const s = useApp.getState();
  const cached = loadCatalogCache();
  if (!force && cached && Date.now() - cached.ts < CATALOG_SYNC_MS) return true;
  if (!navigator.onLine) { if (notify) s.toast('当前离线，无法同步模型目录', 'warn'); return false; }
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const rawList: any[] = Array.isArray(j?.data) ? j.data : [];
    const cutoff = Date.now() / 1000 - 400 * 86400;
    const byProvider = new Map<string, SnapshotModel[]>();
    for (const m of rawList) {
      const rid = String(m?.id ?? '');
      const [vendor, ...rest] = rid.split('/');
      const provider = OR_PREFIX[vendor?.toLowerCase()];
      const slug = rest.join('/');
      if (!provider || provider === 'mock' || !slug || slug.includes(':')) continue;
      const created = Number(m?.created ?? 0);
      if (created && created < cutoff) continue;
      const ctx = Number(m?.context_length ?? 0) || 128000;
      const arch = m?.architecture ?? {};
      const outMods: string[] = Array.isArray(arch.output_modalities) ? arch.output_modalities.map((x: any) => String(x).toLowerCase()) : [];
      const modality = String(arch.modality ?? '').toLowerCase();
      // 只收纯文本输出的对话模型，过滤图像/音乐/视频生成模型
      if (outMods.length && !(outMods.length === 1 && outMods[0] === 'text')) continue;
      if (modality && !/->\s*text\s*$/.test(modality)) continue;
      const inP = Number(m?.pricing?.prompt ?? 1);
      const outP = Number(m?.pricing?.completion ?? 1);
      const free = inP === 0 && outP === 0;
      const modal = `${arch.input_modalities ? arch.input_modalities.join(' ') : arch.modality ?? ''}`.toLowerCase();
      const params: string[] = Array.isArray(m?.supported_parameters) ? m.supported_parameters : [];
      const caps = ['tools'];
      if (/image/.test(modal)) caps.push('vision');
      if (/audio/.test(modal)) caps.push('audio_in');
      if (params.includes('reasoning') || /reason|thinking/i.test(String(m?.name ?? ''))) caps.push('reasoning');
      if (free) caps.push('free');
      const item: SnapshotModel = {
        id: slug.trim(),
        name: String(m?.name ?? slug).replace(/\s*\(free\)\s*$/i, '').trim(),
        provider,
        context: ctx,
        capabilities: caps,
        free,
        limitNote: free ? 'OpenRouter 免费通道 · 速率限制见平台' : undefined,
      };
      if (!byProvider.has(provider)) byProvider.set(provider, []);
      const arr = byProvider.get(provider)!;
      if (!arr.some((x) => x.id === item.id)) arr.push({ ...item, _created: created } as any);
    }
    const picked: SnapshotModel[] = [];
    for (const arr of byProvider.values()) {
      arr.sort((a: any, b: any) => (b._created ?? 0) - (a._created ?? 0));
      for (const it of arr.slice(0, 4)) { const { _created, ...clean } = it as any; picked.push(clean); }
    }
    if (!picked.length) throw new Error('目录为空');
    setRuntimeCatalog(picked);
    const ts = Date.now();
    const date = todayStr();
    saveCatalogCache({ ts, date, models: picked });
    useApp.setState({ catalogSnapshotAt: date });
    if (notify) s.toast(`模型目录已同步：内置 ${SNAPSHOT_MODELS.length} + 联网 ${picked.length} 个最新模型`, 'ok');
    return true;
  } catch {
    if (notify) s.toast('模型目录同步失败，已保留当前快照', 'warn');
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/** 启动时：读缓存 → 过期则后台自动同步（每 24 小时一次） */
export function bootCatalog(): void {
  const cached = loadCatalogCache();
  if (cached?.models?.length) {
    setRuntimeCatalog(cached.models);
    if (cached.date > useApp.getState().catalogSnapshotAt) useApp.setState({ catalogSnapshotAt: cached.date });
  }
  void syncCatalog(false, false);
  window.setInterval(() => { if (!document.hidden) void syncCatalog(false, false); }, 60 * 60 * 1000);
}

export function ensureProvider(id: string) {
  const s = useApp.getState();
  const found = s.providers.find((p) => p.id === id);
  if (found) return found;
  let created;
  if (id === 'openrouter') created = { id: 'openrouter', name: 'OpenRouter（免费聚合）', kind: 'openai' as const, baseUrl: 'https://openrouter.ai/api/v1', apiKey: '', enabled: true };
  else {
    const pre = PROVIDER_PRESETS.find((p) => p.id === id);
    if (!pre) return undefined;
    created = { id: pre.id, name: pre.name, kind: pre.kind, baseUrl: pre.baseUrl, apiKey: '', enabled: true };
  }
  useApp.setState({ providers: [...s.providers, created] });
  return created;
}

export function switchModel(providerId: string, model: string) {
  const s = useApp.getState();
  ensureProvider(providerId);
  useApp.getState().setActiveModel(providerId, model);
  const oc = s.opencodeModels.find((m) => m.id === model);
  const ctx = oc?.context || contextOfModel(model);
  const nextMax = Math.min(1_000_000, Math.max(4096, ctx));
  useApp.getState().setSettings({ maxContext: nextMax });
  useApp.getState().pushAudit({ kind: 'session', actor: '用户', summary: `切换模型 → ${model}（上下文窗口 ${nextMax.toLocaleString()} tok）` });
  useApp.getState().toast(`已切换到 ${model}，上下文已按新模型窗口重算（${nextMax.toLocaleString()} tok），会话保留`, 'ok');
  // 切换模型时路由自动重算提示
  if (s.settings.multimodalPolicy === 'auto') {
    const caps = allCatalogModels().find((m) => m.id === model)?.capabilities ?? [];
    const mode = caps.includes('vision') || caps.includes('audio_in') ? '直送模式' : '工具链模式';
    useApp.getState().toast(`多模态路由已重算：${mode}`, 'info');
  }
  void refreshBalance();
}

export async function refreshBalance(): Promise<void> {
  const s = useApp.getState();
  const p = s.providers.find((x) => x.id === s.activeProviderId);
  if (!p) return;
  if (p.kind === 'mock') { s.setBalance({ state: 'ok', amount: '¥ 0.00', detail: '本地模拟不消耗额度' }); return; }
  if (!p.apiKey) { s.setBalance({ state: 'unreadable', detail: '未填密钥' }); return; }
  if (!/deepseek/i.test(p.baseUrl) && !/moonshot/i.test(p.baseUrl)) {
    s.setBalance({ state: 'unreadable', detail: '无余额接口' });
    return;
  }
  s.setBalance({ state: 'loading' });
  try {
    const base = p.baseUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '');
    const url = /deepseek/i.test(base) ? `${base}/user/balance` : `${base}/v1/users/me/balance`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${p.apiKey}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (j.balance_infos?.[0]) {
      const b = j.balance_infos[0];
      const amt = Number(b.total_balance);
      const cur = b.currency === 'CNY' ? '¥' : '$';
      const unavailable = j.is_available === false || amt <= 0;
      s.setBalance({
        state: 'ok',
        amount: `${cur} ${amt.toFixed(2)}${unavailable ? ' · 欠费' : ''}`,
        detail: unavailable ? '余额不足，充值后可调用' : `赠送 ${b.granted_balance} · 充值 ${b.topped_up_balance}`,
      });
    } else if (j.data?.available_balance !== undefined) {
      s.setBalance({ state: 'ok', amount: `¥ ${Number(j.data.available_balance).toFixed(2)}`, detail: '来自供应商余额接口' });
    } else {
      s.setBalance({ state: 'unreadable', detail: '供应商返回了无法识别的余额结构' });
    }
  } catch (e: any) {
    s.setBalance({ state: 'error', detail: `余额读取失败：${String(e?.message ?? e).slice(0, 60)}` });
  }
}

export async function pullFreeModels(): Promise<void> {
  const s = useApp.getState();
  useApp.setState({ freeState: { state: 'loading' } });
  try {
    const list = await fetchOpenRouterFree();
    useApp.setState({ freeModels: list, freeState: { state: 'ok', message: `已拉取 ${list.length} 个免费模型`, fetchedAt: Date.now() } });
    useApp.getState().toast(`已从 OpenRouter 拉取 ${list.length} 个免费模型（自动标注额度限制）`, 'ok');
  } catch (e: any) {
    useApp.setState({ freeState: { state: 'error', message: `平台不可达：${String(e?.message ?? e).slice(0, 60)}。已保留上次快照。` } });
    useApp.getState().toast('免费模型平台不可达，保留上次快照', 'warn');
  }
  void s;
}

export function catalogStaleDays(): number {
  const s = useApp.getState();
  const d = new Date(s.catalogSnapshotAt).getTime();
  if (Number.isNaN(d)) return 0;
  return Math.max(0, Math.floor((Date.now() - d) / 86400000));
}