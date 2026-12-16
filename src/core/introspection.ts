// FangCode · 自省层（读取运行时真实状态：UI 树 / 令牌 / 审计 / 热力图）
import { useApp } from './store';

export interface UiNode {
  ui: string;
  tag: string;
  role?: string;
  rect: { x: number; y: number; w: number; h: number };
  text?: string;
  children: UiNode[];
}

function roundRect(r: DOMRect) {
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
}

/** 从真实 DOM 读取界面布局树：带 data-ui 属性的节点构成层级 */
export function buildUiTree(): UiNode | null {
  const root = document.querySelector('[data-ui="root"]');
  if (!root) return null;
  let count = 0;
  const walk = (el: Element, depth: number): UiNode[] => {
    const out: UiNode[] = [];
    for (const child of Array.from(el.children)) {
      if (count > 260) break;
      const ui = child.getAttribute('data-ui');
      if (ui) {
        count++;
        const r = child.getBoundingClientRect();
        const node: UiNode = {
          ui, tag: child.tagName.toLowerCase(),
          role: child.getAttribute('role') ?? undefined,
          rect: roundRect(r),
          text: (child.textContent ?? '').trim().slice(0, 40) || undefined,
          children: depth < 4 ? walk(child, depth + 1) : [],
        };
        out.push(node);
      } else {
        out.push(...walk(child, depth));
      }
    }
    return out;
  };
  const rootRect = root.getBoundingClientRect();
  return { ui: 'root', tag: 'div', rect: roundRect(rootRect), children: walk(root, 0) };
}

/** 读取运行时真实令牌（浏览器计算值） */
export function snapshotTokens(): Record<string, string> {
  const cs = getComputedStyle(document.documentElement);
  const names = ['--g-000', '--g-050', '--g-100', '--g-200', '--g-300', '--g-400', '--g-500', '--g-600', '--g-700', '--g-800', '--g-850', '--g-900', '--signal', '--warn', '--error', '--r-1', '--r-2', '--r-3', '--fs-12', '--fs-14', '--d-1', '--d-2', '--d-3', '--d-4', '--ease-out'];
  const out: Record<string, string> = {};
  for (const n of names) out[n] = cs.getPropertyValue(n).trim();
  return out;
}

/** 改动热力图：文件 × 行区间（来自审计日志中的真实编辑记录） */
export interface ChangeHeat { file: string; buckets: { from: number; to: number; count: number }[]; total: number }

export function computeChangeHeat(bucketSize = 20): ChangeHeat[] {
  const audit = useApp.getState().audit.filter((a) => a.file && a.lineStart !== undefined);
  const map = new Map<string, Map<number, number>>();
  for (const a of audit) {
    const f = a.file!;
    if (!map.has(f)) map.set(f, new Map());
    const m = map.get(f)!;
    const start = a.lineStart ?? 1, end = a.lineEnd ?? start;
    const b1 = Math.floor((start - 1) / bucketSize), b2 = Math.floor((end - 1) / bucketSize);
    for (let b = b1; b <= b2; b++) m.set(b, (m.get(b) ?? 0) + 1);
  }
  const files = Array.from(new Set([...Object.keys(useApp.getState().vaultFiles), ...map.keys()]));
  return files.map((file) => {
    const m = map.get(file) ?? new Map<number, number>();
    const lines = (useApp.getState().vaultFiles[file] ?? '').split('\n').length;
    const maxBucket = Math.max(0, Math.floor((lines - 1) / bucketSize));
    const buckets: ChangeHeat['buckets'] = [];
    for (let b = 0; b <= Math.max(maxBucket, ...Array.from(m.keys()), 0); b++) {
      buckets.push({ from: b * bucketSize + 1, to: (b + 1) * bucketSize, count: m.get(b) ?? 0 });
    }
    const total = Array.from(m.values()).reduce((a, b) => a + b, 0);
    return { file: file.replace(/^.*\//, ''), buckets, total };
  }).filter((h) => h.total > 0 || h.buckets.length > 0);
}

/** 用量热力图：日期 × 模型/场景 */
export interface UsageDay { date: string; cells: { key: string; tokens: number; cost: number }[] }

export function computeUsageHeat(days = 14): { days: UsageDay[]; keys: string[]; max: number } {
  const audit = useApp.getState().audit.filter((a) => a.tokensIn !== undefined || a.tokensOut !== undefined);
  const today = new Date();
  const dateList: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    dateList.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  const keys = Array.from(new Set(audit.map((a) => a.model ?? '未知')));
  if (!keys.length) keys.push('暂无用量');
  const grid = new Map<string, Map<string, { tokens: number; cost: number }>>();
  for (const d of dateList) grid.set(d, new Map());
  let max = 1;
  for (const a of audit) {
    const d = new Date(a.ts);
    const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const g = grid.get(ds);
    if (!g) continue;
    const key = a.model ?? '未知';
    const cur = g.get(key) ?? { tokens: 0, cost: 0 };
    cur.tokens += (a.tokensIn ?? 0) + (a.tokensOut ?? 0);
    cur.cost += a.cost ?? 0;
    g.set(key, cur);
    if (cur.tokens > max) max = cur.tokens;
  }
  return {
    keys,
    max,
    days: dateList.map((date) => ({ date, cells: keys.map((key) => ({ key, ...(grid.get(date)?.get(key) ?? { tokens: 0, cost: 0 }) })) })),
  };
}

/** 频次归一化 → 灰度青阶（冷区 g-800，热区沿 signal 加深，不用红黄绿） */
export function heatColor(count: number, max: number): string {
  if (!count) return '#e6eaef';
  const t = Math.min(1, count / Math.max(1, max));
  const steps = ['#d7e2e5', '#bcd2d8', '#8fb8c1', '#5f97a3', '#3f7d8c', '#2f6573', '#234f5a'];
  return steps[Math.min(steps.length - 1, Math.floor(t * steps.length))];
}

/** 供应商默认头像兜底：本地内联几何 SVG，非人物 */
export function geometricAvatarDataUri(color = '#3f7d8c'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="46" fill="#e6eaef" stroke="#c2c8d0" stroke-width="1.5"/><circle cx="48" cy="40" r="13" fill="none" stroke="#5b6670" stroke-width="2"/><path d="M26 72 Q48 54 70 72" fill="none" stroke="#5b6670" stroke-width="2" stroke-linecap="round"/><circle cx="48" cy="40" r="4" fill="${color}"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}