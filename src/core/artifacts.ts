// FangCode · 成果（Artifact）总线：AI 生成图表/文档/看板后直接进侧边栏，无需在对话里再点一次
import { useApp, type ArtifactItem } from './store';
import { useWorkspace } from './workspace';

export interface ChartSeries { name: string; data: number[] }
export interface ChartSpec { type: string; title: string; subtitle?: string; labels: string[]; series: ChartSeries[]; unit?: string }

const CHART_TYPES: Record<string, string> = {
  bar: 'bar', column: 'bar', hbar: 'hbar', horizontal: 'hbar', line: 'line', area: 'area', pie: 'pie', donut: 'donut', doughnut: 'donut', scatter: 'scatter',
  柱状图: 'bar', 条形图: 'hbar', 横条图: 'hbar', 横向条形图: 'hbar', 折线图: 'line', 面积图: 'area', 饼图: 'pie', 环形图: 'donut', 圆环图: 'donut', 散点图: 'scatter',
}
const num = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '').replace(/[,，\s%¥$￥]/g, '');
  const m = s.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
};

export function normalizeChartSpec(input: any, fallbackTitle = '数据图表'): ChartSpec {
  let raw = input;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = { data: [] }; } }
  raw = raw && typeof raw === 'object' ? raw : {};
  const type = CHART_TYPES[String(raw.type || raw.chart_type || raw.chartType || 'bar').toLowerCase()] || CHART_TYPES[String(raw.type || '').replace(/\s/g, '')] || 'bar';
  const title = String(raw.title || raw.name || fallbackTitle);
  const subtitle = raw.subtitle ? String(raw.subtitle) : undefined;
  const unit = raw.unit ? String(raw.unit) : undefined;
  let labels: string[] = Array.isArray(raw.labels) ? raw.labels.map((x: unknown) => String(x)) : Array.isArray(raw.x) ? raw.x.map((x: unknown) => String(x)) : [];
  let series: ChartSeries[] = [];
  const rawSeries = raw.series ?? raw.datasets ?? raw.values;
  if (Array.isArray(rawSeries)) {
    if (rawSeries.length && (typeof rawSeries[0] === 'number' || typeof rawSeries[0] === 'string')) {
      series = [{ name: String(raw.name || raw.legend || '数值'), data: rawSeries.map(num) }];
    } else {
      series = rawSeries.map((s: any, i: number) => ({
        name: String(s?.name ?? s?.label ?? `系列 ${i + 1}`),
        data: (Array.isArray(s?.data) ? s.data : Array.isArray(s?.values) ? s.values : Array.isArray(s) ? s : []).map(num),
      })).filter((s: ChartSeries) => s.data.length);
    }
  }
  const flat = raw.data ?? raw.items ?? raw.rows;
  if (!series.length && Array.isArray(flat) && flat.length) {
    if (typeof flat[0] === 'object' && flat[0] !== null) {
      const first = flat[0] as Record<string, unknown>;
      const labelKey = ['label', 'name', 'x', 'category', 'key', '月份', '日期', '项目', '类别'].find((k) => k in first) ?? Object.keys(first).find((k) => Number.isNaN(Number(first[k]))) ?? Object.keys(first)[0];
      const valueKey = ['value', 'y', 'count', 'amount', 'total', '数值', '数量', '金额'].find((k) => k in first) ?? Object.keys(first).find((k) => k !== labelKey) ?? 'value';
      labels = flat.map((r: any) => String(r?.[labelKey] ?? ''));
      series = [{ name: String(raw.name || valueKey || '数值'), data: flat.map((r: any) => num(r?.[valueKey])) }];
      // 若对象里有多列数值，放进多系列
      const extraKeys = Object.keys(first).filter((k) => k !== labelKey && k !== valueKey && flat.slice(0, 5).every((r: any) => typeof r?.[k] === 'number'));
      for (const k of extraKeys) series.push({ name: k, data: flat.map((r: any) => num(r?.[k])) });
    } else if (Array.isArray(flat[0])) {
      labels = flat.map((r: any) => String(r?.[0] ?? ''));
      series = [{ name: String(raw.name || '数值'), data: flat.map((r: any) => num(r?.[1])) }];
    } else {
      labels = flat.map((_: unknown, i: number) => String(i + 1));
      series = [{ name: String(raw.name || '数值'), data: flat.map(num) }];
    }
  }
  if (!labels.length && series.length) labels = series[0].data.map((_: number, i: number) => String(i + 1));
  if (!series.length) series = [{ name: '数值', data: labels.map(() => 0) }];
  const maxLen = Math.max(...series.map((s) => s.data.length), labels.length);
  labels = Array.from({ length: maxLen }, (_, i) => labels[i] ?? String(i + 1));
  series = series.map((s) => ({ name: s.name, data: Array.from({ length: maxLen }, (_, i) => s.data[i] ?? 0) }));
  return { type, title, subtitle, labels, series, unit };
}

export function chartKindLabel(type: string): string {
  return ({ bar: '柱状图', hbar: '条形图', line: '折线图', area: '面积图', pie: '饼图', donut: '环形图', scatter: '散点图' } as Record<string, string>)[type] ?? '图表';
}

const kindLabels: Record<string, string> = { chart: '图表', markdown: '文档', html: '网页', svg: '矢量图', table: '表格', csv: 'CSV', code: '代码', json: 'JSON', image: '图片' };
export const artifactKindLabel = (kind: string) => kindLabels[kind] ?? kind;

export function pushArtifact(kind: string, title: string, content: string, opts: { sessionId?: string; mime?: string; autoOpen?: boolean; width?: number; height?: number } = {}): string {
  const id = 'ar_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const s = useApp.getState();
  const item: ArtifactItem = { id, kind, title: title || artifactKindLabel(kind), ts: Date.now(), content, sessionId: opts.sessionId ?? s.activeSessionId, mime: opts.mime, width: opts.width, height: opts.height };
  useApp.setState({ artifacts: [item, ...s.artifacts].slice(0, 80) });
  if (opts.autoOpen) {
    try { useWorkspace.getState().openArtifact(id, { title: item.title }); } catch { /* ignore */ }
  }
  return id;
}

export function artifactLocalLink(id: string): string {
  return `artifact://${id}`;
}

/** 解析对话里的本地产物链接：artifact://id / artifact:id / fc-artifact://id */
export function artifactIdFromHref(href: string): string {
  const h = String(href || '').trim();
  const m = h.match(/^(?:artifact|fc-artifact):\/\/?([A-Za-z0-9_-]+)/i) || h.match(/^artifact:([A-Za-z0-9_-]+)/i);
  return m ? m[1] : '';
}

export function isArtifactHref(href: string): boolean {
  return !!artifactIdFromHref(href);
}

/** 方形图 / 大横图进入最多 3 列的横排图组；竖图、长图保持单列 */
export function isGalleryTile(w: number, h: number): boolean {
  if (!w || !h || w <= 0 || h <= 0) return false;
  const ratio = w / h;
  const square = ratio >= 0.78 && ratio <= 1.28;
  const largeLandscape = ratio > 1.28 && w >= 1000;
  return square || largeLandscape;
}

export function findArtifact(id: string): ArtifactItem | undefined {
  return useApp.getState().artifacts.find((a) => a.id === id);
}

/** 把 Markdown 表格 / ```chart 代码块自动升级成侧边栏成果，模型没调工具也能直接出图表 */
export function autoArtifactsFromText(text: string, sessionId?: string): string[] {
  if (!text || text.length < 12) return [];
  const ids: string[] = [];
  // 1) 显式 ```chart 块（JSON 或 YAML 风格键值）
  const chartRe = /```(?:chart|chart-json|json-chart)\s*\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null = 0 as any;
  while ((m = chartRe.exec(text))) {
    let spec: any = null;
    try { spec = JSON.parse(m[1]); } catch {
      try { spec = Function(`"use strict";return (${m[1]})`)(); } catch { spec = null; }
    }
    if (spec) {
      const norm = normalizeChartSpec(spec, '整理图表');
      ids.push(pushArtifact('chart', `${norm.title} · ${chartKindLabel(norm.type)}`, JSON.stringify(norm), { sessionId, autoOpen: true }));
    }
  }
  if (ids.length) return ids;
  // 2) Markdown 表格 → 自动挑第一列文本 + 第一列数值画柱状图
  const lines = text.split(/\r?\n/);
  let heading = '数据整理';
  for (let i = 0; i < lines.length - 2; i++) {
    const ln = lines[i].trim();
    if (/^#{1,4}\s+/.test(ln)) heading = ln.replace(/^#{1,4}\s+/, '').slice(0, 24);
    if (/^\|?\s*:?-{2,}:?\s*\|/.test(lines[i + 1] || '') && ln.includes('|')) {
      const split = (s: string) => s.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((x) => x.trim());
      const head = split(ln);
      const rows: string[][] = [];
      for (let j = i + 2; j < lines.length && lines[j].includes('|'); j++) rows.push(split(lines[j]));
      if (rows.length >= 2 && head.length >= 2) {
        const numCol = head.findIndex((_, ci) => rows.every((r) => /^-?[\d,.]+\s*%?$/.test((r[ci] ?? '').replace(/[¥￥$]/g, ''))));
        if (numCol >= 0) {
          const labCol = head.findIndex((_, ci) => ci !== numCol);
          const spec = normalizeChartSpec({ type: rows.length > 8 ? 'hbar' : 'bar', title: heading, labels: rows.map((r) => r[labCol] ?? ''), series: [{ name: head[numCol] || '数值', data: rows.map((r) => num(r[numCol])) }] });
          ids.push(pushArtifact('chart', `${spec.title} · ${chartKindLabel(spec.type)}`, JSON.stringify(spec), { sessionId, autoOpen: true }));
          break;
        }
      }
    }
  }
  return ids;
}
