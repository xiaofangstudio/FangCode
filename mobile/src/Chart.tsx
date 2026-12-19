import React from 'react';

export interface ChartSeries { name: string; values: number[] }
export interface ChartSpec { type: string; title: string; subtitle?: string; labels: string[]; series: ChartSeries[] }

export function parseChart(content: string, title: string): ChartSpec {
  let raw: any = {};
  try { raw = JSON.parse(content || '{}'); } catch { raw = {}; }
  const type = String(raw.type || raw.chartType || 'bar').toLowerCase();
  let labels: string[] = Array.isArray(raw.labels) ? raw.labels.map(String) : [];
  let series: ChartSeries[] = [];
  if (Array.isArray(raw.series) && raw.series.length) {
    series = raw.series.map((s: any, i: number) => ({
      name: String(s.name ?? s.label ?? `系列 ${i + 1}`),
      values: (Array.isArray(s.values) ? s.values : Array.isArray(s.data) ? s.data : []).map((v: any) => Number(v) || 0),
    }));
  } else if (Array.isArray(raw.data)) {
    if (raw.data.length && typeof raw.data[0] === 'object' && raw.data[0] !== null) {
      if (raw.x || raw.xKey || raw.nameKey) {
        const xk = raw.xKey || raw.nameKey || 'name';
        const yk = raw.yKey || raw.valueKey || 'value';
        labels = raw.data.map((d: any) => String(d[xk] ?? d.name ?? d.label ?? ''));
        series = [{ name: String(raw.name || '数值'), values: raw.data.map((d: any) => Number(d[yk] ?? d.value ?? 0) || 0) }];
      } else {
        const keys = Object.keys(raw.data[0]).filter((k) => typeof raw.data[0][k] === 'number');
        labels = raw.data.map((d: any, i: number) => String(d.label ?? d.name ?? i + 1));
        if (keys.length <= 1) {
          series = [{ name: String(raw.name || keys[0] || '数值'), values: raw.data.map((d: any) => Number(d[keys[0]] ?? Object.values(d).find((v) => typeof v === 'number') ?? 0) || 0) }];
        } else {
          series = keys.map((key) => ({ name: key, values: raw.data.map((d: any) => Number(d[key]) || 0) }));
        }
      }
    } else {
      const values = raw.data.map((v: any) => Number(v) || 0);
      labels = Array.isArray(raw.labels) && raw.labels.length ? labels : values.map((_: number, i: number) => String(i + 1));
      series = [{ name: String(raw.name || '数值'), values }];
    }
  }
  if (!labels.length && series.length) labels = series[0].values.map((_, i) => String(i + 1));
  return { type, title: String(raw.title || title || '图表'), subtitle: raw.subtitle ? String(raw.subtitle) : undefined, labels, series };
}

const COLORS = ['var(--ch-1)', 'var(--ch-2)', 'var(--ch-3)', 'var(--ch-4)'];

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return m * p;
}
function shortNum(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e8) return (v / 1e8).toFixed(1) + '亿';
  if (a >= 1e4) return (v / 1e4).toFixed(1) + '万';
  if (a >= 1000) return (v / 1000).toFixed(1) + 'k';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export const ChartView = React.memo(function ChartView({ spec, large = false }: { spec: ChartSpec; large?: boolean }) {
  const W = 340, H = large ? 260 : 200;
  const P = { l: 38, r: 12, t: 12, b: 30 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const { labels, series, type } = spec;
  const n = Math.max(labels.length, 1);
  const isPie = type === 'pie' || type === 'donut' || type === 'ring';
  if (!series.length) return <div className="ch-empty">暂无图表数据</div>;
  if (isPie) {
    const vals = series[0].values.map((v) => Math.max(0, v));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = W / 2, cy = H / 2, r = Math.min(W, H) * 0.34;
    const inner = type === 'donut' || type === 'ring' ? r * 0.55 : 0;
    let ang = -Math.PI / 2;
    const arcs = vals.map((v, i) => {
      const a = (v / total) * Math.PI * 2;
      const x1 = cx + Math.cos(ang) * r, y1 = cy + Math.sin(ang) * r;
      const x2 = cx + Math.cos(ang + a) * r, y2 = cy + Math.sin(ang + a) * r;
      const x3 = cx + Math.cos(ang + a) * inner, y3 = cy + Math.sin(ang + a) * inner;
      const x4 = cx + Math.cos(ang) * inner, y4 = cy + Math.sin(ang) * inner;
      const largeArc = a > Math.PI ? 1 : 0;
      const d = inner > 0
        ? `M${x1},${y1} A${r},${r} 0 ${largeArc} 1 ${x2},${y2} L${x3},${y3} A${inner},${inner} 0 ${largeArc} 0 ${x4},${y4} Z`
        : `M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${largeArc} 1 ${x2},${y2} Z`;
      ang += a;
      return <path key={i} d={d} fill={COLORS[i % COLORS.length]} stroke="var(--bg)" strokeWidth="1" />;
    });
    return (
      <div className="ch-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="ch-svg" role="img" aria-label={spec.title}>{arcs}</svg>
        <div className="ch-legend">{labels.map((l, i) => <span key={i}><i style={{ background: COLORS[i % COLORS.length] }} />{l} · {shortNum(series[0].values[i] || 0)}</span>)}</div>
      </div>
    );
  }
  const maxV = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const minV = Math.min(0, ...series.flatMap((s) => s.values));
  const span = maxV - minV || 1;
  const y = (v: number) => P.t + ih - ((v - minV) / span) * ih;
  const xC = (i: number) => P.l + (i + 0.5) * (iw / n);
  const step = Math.max(1, Math.ceil(n / 7));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => minV + span * f);
  const grid = ticks.map((v, i) => (
    <g key={i}>
      <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="ch-grid-line" />
      <text x={P.l - 5} y={y(v) + 3} textAnchor="end" className="ch-axis">{shortNum(v)}</text>
    </g>
  ));
  const xLabels = labels.map((l, i) => (i % step === 0 ? <text key={i} x={xC(i)} y={H - 10} textAnchor="middle" className="ch-axis">{l.length > 5 ? l.slice(0, 5) + '…' : l}</text> : null));
  let body: React.ReactNode = null;
  if (type === 'line' || type === 'area') {
    body = series.map((s, si) => {
      const pts = s.values.map((v, i) => `${xC(i)},${y(v)}`).join(' ');
      const areaPts = `${P.l},${y(Math.max(minV, 0))} ${s.values.map((v, i) => `${xC(i)},${y(v)}`).join(' ')} ${P.l + iw},${y(Math.max(minV, 0))}`;
      return (
        <g key={si}>
          {type === 'area' && <polygon points={areaPts} fill={COLORS[si % COLORS.length]} opacity={si === 0 ? 0.18 : 0.1} />}
          <polyline points={pts} fill="none" stroke={COLORS[si % COLORS.length]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {s.values.length <= 24 && s.values.map((v, i) => <circle key={i} cx={xC(i)} cy={y(v)} r="2.4" fill={COLORS[si % COLORS.length]} />)}
        </g>
      );
    });
  } else if (type === 'hbar') {
    const bw = Math.max(4, Math.min(12, ih / n / (series.length + 0.6)));
    body = series.map((s, si) => s.values.map((v, i) => {
      const y0 = P.t + (i + 0.5) * (ih / n) - (bw * series.length) / 2 + si * bw;
      const len = Math.max(0, ((v - minV) / span) * iw);
      return <rect key={`${si}-${i}`} x={P.l} y={y0} width={len} height={Math.max(2, bw - 2)} rx="2" fill={COLORS[si % COLORS.length]} />;
    }));
  } else if (type === 'scatter') {
    body = series.map((s, si) => s.values.map((v, i) => <circle key={`${si}-${i}`} cx={xC(i)} cy={y(v)} r="3.2" fill={COLORS[si % COLORS.length]} />));
  } else {
    const bw = Math.max(3, Math.min(22, (iw / n) * 0.7 / series.length));
    body = series.map((s, si) => s.values.map((v, i) => {
      const cx = xC(i) - (bw * series.length) / 2 + si * bw;
      const top = Math.min(y(v), y(maxV));
      const h = Math.max(1, Math.abs(y(0) - y(v)));
      return <rect key={`${si}-${i}`} x={cx} y={Number.isFinite(top) ? top : y(maxV)} width={Math.max(2, bw - 1)} height={h} rx="2" fill={COLORS[si % COLORS.length]} />;
    }));
  }
  return (
    <div className="ch-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="ch-svg" role="img" aria-label={spec.title}>
        {grid}{xLabels}{body}
      </svg>
      {series.length > 1 && <div className="ch-legend">{series.map((s, i) => <span key={i}><i style={{ background: COLORS[i % COLORS.length] }} />{s.name}</span>)}</div>}
    </div>
  );
});