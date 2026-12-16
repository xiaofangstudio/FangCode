// FangCode · 自改造层：提案 → diff 预览 → 应用（二次确认）→ 回滚 → 审计
import { useApp, uid, DEFAULT_TOKENS, DEFAULT_LAYOUT } from './store';
import type { LayoutState, SelfModSnapshot, Settings, TokenSet } from './types';
import { SCENE_BLOCKS, BASE_BLOCKS, LIBRARY } from './prompts';

/** 简单 LCS 行级 diff，生成带 +/- 前缀的文本 */
export function unifiedDiff(before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length * b.length > 400000) {
    return a.map((l) => `- ${l}`).join('\n') + '\n' + b.map((l) => `+ ${l}`).join('\n');
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: string[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push(`  ${a[i]}`); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(`- ${a[i]}`); i++; }
    else { out.push(`+ ${b[j]}`); j++; }
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out.join('\n');
}

const pretty = (v: unknown) => JSON.stringify(v, null, 2);

export interface SelfModRequest {
  kind: SelfModSnapshot['kind'];
  title: string;
  reason?: string;
  payload: Record<string, unknown>;
}

export interface SelfModResult {
  ok: boolean;
  status: 'applied' | 'proposed' | 'rejected' | 'needs-confirm';
  snapshot?: SelfModSnapshot;
  message: string;
}

function computeChange(req: SelfModRequest): { before: unknown; after: unknown } {
  const s = useApp.getState();
  switch (req.kind) {
    case 'layout':
      return { before: s.layout, after: { ...s.layout, ...(req.payload as Partial<LayoutState>) } };
    case 'tokens':
      return { before: s.tokens, after: { ...s.tokens, ...(req.payload as Partial<TokenSet>) } };
    case 'icon':
      return { before: { icon: req.payload.name, svg: s.iconOverrides[String(req.payload.name)] ?? null }, after: { icon: req.payload.name, svg: req.payload.svg } };
    case 'prompt': {
      const id = String(req.payload.id ?? '');
      const old = s.promptOverrides[id] ?? [...BASE_BLOCKS, ...SCENE_BLOCKS].find((b) => b.id === id)?.body ?? LIBRARY.find((l) => l.id === id)?.body ?? '';
      return { before: { id, text: old }, after: { id, text: String(req.payload.text ?? '') } };
    }
    case 'kernel':
      return { before: s.settings, after: { ...s.settings, ...(req.payload as Partial<Settings>) } };
    case 'skill':
      return { before: { id: req.payload.id, text: s.promptOverrides[`skill:${req.payload.id}`] ?? null }, after: { id: req.payload.id, text: String(req.payload.text ?? '') } };
    case 'plugin':
      return { before: { plugins: s.audit.filter((a) => a.kind === 'selfmod' && a.summary.startsWith('插件')).map((a) => a.summary) }, after: { plugins: [String(req.payload.name ?? '')] } };
    case 'tool':
      return { before: { tool: req.payload.name, enabled: true }, after: { tool: req.payload.name, enabled: Boolean(req.payload.enabled) } };
    default:
      return { before: null, after: req.payload };
  }
}

export function applySnapshot(id: string): boolean {
  const s = useApp.getState();
  const snap = s.snapshots.find((x) => x.id === id);
  if (!snap || snap.applied || snap.rolledBack) return false;
  const a = snap.after as any;
  switch (snap.kind) {
    case 'layout': s.setLayout(a); break;
    case 'tokens': s.setTokens(a); break;
    case 'icon': if (a?.icon && a?.svg) useApp.setState({ iconOverrides: { ...s.iconOverrides, [a.icon]: a.svg } }); break;
    case 'prompt': useApp.setState({ promptOverrides: { ...s.promptOverrides, [String(a.id)]: String(a.text) } }); break;
    case 'kernel': s.setSettings(a); break;
    case 'skill': useApp.setState({ promptOverrides: { ...s.promptOverrides, [`skill:${a.id}`]: String(a.text) } }); break;
    default: break;
  }
  s.patchSelfMod({ ...snap, applied: true });
  s.pushAudit({ kind: 'selfmod', actor: 'FangCode', summary: `应用自改：${snap.title}`, detail: snap.diff, approved: true });
  return true;
}

export function rollbackSnapshot(id: string): boolean {
  const s = useApp.getState();
  const snap = s.snapshots.find((x) => x.id === id);
  if (!snap || !snap.applied || snap.rolledBack) return false;
  const b = snap.before as any;
  switch (snap.kind) {
    case 'layout': s.setLayout(b); break;
    case 'tokens': s.setTokens(b); break;
    case 'icon':
      if (snap.before && (snap.before as any).svg) useApp.setState({ iconOverrides: { ...s.iconOverrides, [(snap.before as any).icon]: (snap.before as any).svg } });
      else { const next = { ...s.iconOverrides }; delete next[(snap.after as any).icon]; useApp.setState({ iconOverrides: next }); }
      break;
    case 'prompt': useApp.setState({ promptOverrides: { ...s.promptOverrides, [String(b.id)]: String(b.text) } }); break;
    case 'kernel': s.setSettings(b); break;
    default: break;
  }
  s.patchSelfMod({ ...snap, rolledBack: true });
  s.pushAudit({ kind: 'selfmod', actor: 'FangCode', summary: `回滚自改：${snap.title}`, approved: true });
  return true;
}

export function proposeSelfMod(req: SelfModRequest, actor = 'AI'): SelfModResult {
  const s = useApp.getState();
  const perm = s.settings.selfModPermission;
  if (perm === 'readonly') {
    s.pushAudit({ kind: 'selfmod', actor, summary: `被拒绝（只读感应）：${req.title}`, approved: false });
    return { ok: false, status: 'rejected', message: '当前自改权限为「只读感应」，修改被拒绝。请用户在设置里切到「提案修改」或「直接修改」。' };
  }
  const { before, after } = computeChange(req);
  const diff = unifiedDiff(pretty(before), pretty(after));
  const snapshot: SelfModSnapshot = {
    id: uid('sm_'), ts: Date.now(), title: req.title, kind: req.kind, before, after, diff,
    applied: false, actor, requiresConfirm: req.kind === 'kernel' || req.kind === 'plugin',
  };
  useApp.setState({ snapshots: [snapshot, ...s.snapshots].slice(0, 80) });
  s.pushAudit({ kind: 'selfmod', actor, summary: `提案自改：${req.title}`, detail: req.reason });

  const needConfirm = snapshot.requiresConfirm;
  if (perm === 'propose' || needConfirm) {
    if (perm === 'direct' && needConfirm) {
      // 直接修改档下，内核/插件仍需二次确认
      useApp.setState({ selfModPending: snapshot });
      s.setRightTab('selfmod');
      s.toast('内核级改动需要二次确认，请在右侧「自改」面板确认', 'warn');
      return { ok: true, status: 'needs-confirm', snapshot, message: '内核级/插件改动已生成 diff 快照，等待用户在「自改」面板二次确认后生效。' };
    }
    useApp.setState({ selfModPending: snapshot });
    s.setRightTab('selfmod');
    s.toast('AI 提交了一项自改提案，等待你确认', 'info');
    return { ok: true, status: 'proposed', snapshot, message: `已生成自改提案「${req.title}」（快照 ${snapshot.id}），diff 预览已展示在右侧「自改」面板，需用户确认后应用。` };
  }
  // direct
  applySnapshot(snapshot.id);
  s.toast(`自改已应用：${req.title}`, 'ok');
  return { ok: true, status: 'applied', snapshot: { ...snapshot, applied: true }, message: `自改已直接应用：${req.title}（快照 ${snapshot.id}，可随时回滚）。` };
}

export function resetTokens(): void {
  const s = useApp.getState();
  proposeSelfMod({ kind: 'tokens', title: '重置全部外观令牌', reason: '恢复默认灰度与尺寸', payload: DEFAULT_TOKENS as unknown as Record<string, unknown> }, '用户');
}

export function resetLayout(): void {
  proposeSelfMod({ kind: 'layout', title: '重置布局', reason: '恢复默认三栏', payload: DEFAULT_LAYOUT as unknown as Record<string, unknown> }, '用户');
}

/** 解析并应用 AI 给出的自然语言自改意图（供 mock 与工具共用） */
export function parseSelfModIntent(text: string): SelfModRequest | null {
  const t = text;
  const low = t.toLowerCase();
  const layout: Record<string, unknown> = {};
  if (/(隐藏|收起|收起来|关掉|关闭|藏起来).*(左栏|左侧栏|左侧面板|会话栏|左面板)/.test(t) || /(左栏|左侧栏|左侧面板|会话栏|左面板).{0,8}(隐藏|收起|收起来|关掉|关闭|藏起来)/.test(t)) layout.leftVisible = false;
  if (/(显示|展开|打开).*(左栏|左侧栏|左侧面板|会话栏|左面板)/.test(t) || /(左栏|左侧栏|左侧面板|会话栏|左面板).{0,6}(打开|展开|显示|放出来)/.test(t)) layout.leftVisible = true;
  if (/(隐藏|收起|收起来|关掉|关闭|藏起来).*(右栏|右侧栏|右侧面板|右面板)/.test(t) || /(右栏|右侧栏|右侧面板|右面板).{0,8}(隐藏|收起|收起来|关掉|关闭|藏起来)/.test(t)) layout.rightVisible = false;
  if (/(显示|展开|打开).*(右栏|右侧栏|右侧面板|右面板)/.test(t) || /(右栏|右侧栏|右侧面板|右面板).{0,6}(打开|展开|显示|放出来)/.test(t)) layout.rightVisible = true;
  if (/(隐藏|收起|收起来|关掉|关闭).*(图标条|侧边条|导航条|rail)/i.test(t) || /(图标条|侧边条|导航条|rail).{0,8}(隐藏|收起|收起来|关掉|关闭)/i.test(t)) layout.railVisible = false;
  if (/(隐藏|收起|收起来|关掉|关闭).*(状态栏)/.test(t) || /(状态栏).{0,8}(隐藏|收起|收起来|关掉|关闭)/.test(t)) layout.statusBarVisible = false;
  if (/(左栏|左侧栏).{0,6}(放右|移到右|换到右|挪到右)/.test(t)) layout.leftOnRight = true;
  if (/(左栏|左侧栏).{0,6}(放左|回到左|换回左)/.test(t)) layout.leftOnRight = false;
  const mw = t.match(/(左栏|左侧栏).{0,8}(\d{3})\s*(px|像素)?/);
  if (mw) layout.leftWidth = Math.max(160, Math.min(520, Number(mw[2])));
  const mw2 = t.match(/(右栏|右侧栏).{0,8}(\d{3})\s*(px|像素)?/);
  if (mw2) layout.rightWidth = Math.max(200, Math.min(560, Number(mw2[2])));
  if (Object.keys(layout).length) return { kind: 'layout', title: '调整界面布局', reason: t.slice(0, 80), payload: layout };

  const tok: Record<string, unknown> = {};
  if (/(圆角|radius).*(大|圆)/.test(t)) tok.radiusScale = 1.5;
  if (/(圆角|radius).*(小|方|正)/.test(t)) tok.radiusScale = 0.5;
  if (/(字号|字体|文字).*(大)/.test(t)) tok.fontScale = 1.15;
  if (/(字号|字体|文字).*(小)/.test(t)) tok.fontScale = 0.9;
  if (/(紧凑|密集|密度)/.test(t)) tok.density = 0.85;
  if (/(宽松|舒展)/.test(t)) tok.density = 1.2;
  if (/(动效|动画).*(慢)/.test(t)) tok.motionMs = 1.6;
  if (/(动效|动画).*(快|短)/.test(t)) tok.motionMs = 0.6;
  const mc = t.match(/#([0-9a-fA-F]{6})/);
  if (mc && /(主色|青|signal|强调色|accent)/i.test(t)) tok.signal = '#' + mc[1].toLowerCase();
  else if (/(主色|强调色|signal|accent).*(暖|橙|棕|琥珀)/i.test(t)) tok.signal = '#9a6b3f';
  else if (/(主色|强调色|signal|accent).*(蓝|靛)/i.test(t)) tok.signal = '#4a6fa5';
  else if (/(主色|强调色|signal|accent).*(灰|中性|去色)/i.test(t)) tok.signal = '#5b6670';
  else if (/(主色|强调色|signal|accent).*(绿|松)/i.test(t)) tok.signal = '#4f8a6b';
  if (Object.keys(tok).length) return { kind: 'tokens', title: '调整外观令牌', reason: t.slice(0, 80), payload: tok };

  if (/(深色|暗色|夜间模式|dark)/i.test(t) && /(切|换|开)/.test(t)) {
    return { kind: 'tokens', title: '尝试切换深色令牌（灰度反转实验）', reason: '用户要求深色', payload: { g000: '#f3f5f7', g050: '#eef1f4', g100: '#e6eaef', g200: '#d8dde3', g300: '#c2c8d0', g400: '#9aa3ae', g500: '#7d8892', g600: '#5b6670', g700: '#3f4851', g800: '#2b333b', g850: '#1b2026', g900: '#14181c' } };
  }
  return null;
}