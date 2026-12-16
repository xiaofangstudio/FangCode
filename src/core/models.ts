// FangCode · 模型切换、余额直读、免费模型聚合
import { useApp } from './store';
import { PROVIDER_PRESETS, fetchOpenRouterFree, SNAPSHOT_MODELS } from './catalog';
import { contextOfModel } from './catalog';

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
  const ctx = contextOfModel(model);
  useApp.getState().pushAudit({ kind: 'session', actor: '用户', summary: `切换模型 → ${model}（上下文窗口 ${ctx.toLocaleString()} tok）` });
  useApp.getState().toast(`已切换到 ${model}，上下文已按新模型窗口重算（${ctx.toLocaleString()} tok），会话保留`, 'ok');
  // 切换模型时路由自动重算提示
  if (s.settings.multimodalPolicy === 'auto') {
    const caps = SNAPSHOT_MODELS.find((m) => m.id === model)?.capabilities ?? [];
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