// FangCode · 富成果视图：图表 / Markdown / 网页 / SVG / 表格 / 代码 / 图片，统一在侧边栏和创作台渲染
import React, { useMemo, useState } from 'react';
import { useApp, type ArtifactItem } from '../core/store';
import { normalizeChartSpec, type ChartSpec } from '../core/artifacts';
import { Markdown } from './Markdown';
import { Icon } from './Icon';

const PALETTE = ['#4a98f0', '#00b8a9', '#f5a623', '#ef6f6c', '#8b7cf6', '#2bb3e0', '#7ac74f', '#e67e22'];
// 上次会话恢复出来的重型 HTML 预览（WebGL/Canvas/大脚本）默认休眠，点击后再真正挂 iframe，避免开机白吃几百 MB
const APP_OPEN_TS = Date.now();
const WOKEN_HEAVY = new Set<string>();
const isHeavyHtml = (content: string) => content.length > 28000 || /<canvas|webgl|three(?:\.min)?\.js|requestAnimationFrame|ShaderMaterial/i.test(content);
const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * exp;
};
const fmtNum = (n: number) => Math.abs(n) >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + '万' : Math.abs(n) >= 100 ? Math.round(n).toLocaleString('zh-CN') : (+n.toFixed(2)).toString();

function ChartView({ spec }: { spec: ChartSpec }) {
  const { type, labels, series, unit } = spec;
  const multi = series.length > 1;
  if (type === 'pie' || type === 'donut') {
    const vals = series[0]?.data ?? [];
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = 150, cy = 150, r = 112, ir = type === 'donut' ? 62 : 0;
    const arc = (a0: number, a1: number) => {
      const p = (a: number, rr: number) => [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const [x0, y0] = p(a0, r), [x1, y1] = p(a1, r);
      if (ir > 0) {
        const [ix1, iy1] = p(a1, ir), [ix0, iy0] = p(a0, ir);
        return `M${x0},${y0} A${r},${r} 0 ${large} 1 ${x1},${y1} L${ix1},${iy1} A${ir},${ir} 0 ${large} 0 ${ix0},${iy0} Z`;
      }
      return `M${cx},${cy} L${x0},${y0} A${r},${r} 0 ${large} 1 ${x1},${y1} Z`;
    };
    let ang = -Math.PI / 2;
    const segs = vals.map((v, i) => {
      const a0 = ang;
      const a1 = ang + (Math.max(0, v) / total) * Math.PI * 2;
      ang = a1;
      return { v, a0, a1, color: PALETTE[i % PALETTE.length], label: labels[i] ?? String(i + 1) };
    });
    return (
      <div className="chart-pie-wrap">
        <svg viewBox="0 0 300 300" className="chart-svg" role="img" aria-label={spec.title}>
          {segs.map((s, i) => s.a1 - s.a0 > 0.0001 ? <path key={i} d={arc(s.a0, s.a1)} fill={s.color} stroke="#fff" strokeWidth="2" /> : null)}
          {type === 'donut' && <text x={cx} y={cy - 2} textAnchor="middle" className="chart-donut-total">{fmtNum(total)}{unit || ''}</text>}
          {type === 'donut' && <text x={cx} y={cy + 16} textAnchor="middle" className="chart-donut-sub">总计</text>}
        </svg>
        <div className="chart-legend col">
          {segs.map((s, i) => (
            <div key={i} className="chart-leg-row"><span className="chart-dot" style={{ background: s.color }} /><span className="ellipsis">{s.label}</span><b>{fmtNum(s.v)}{unit || ''}</b><em>{((s.v / total) * 100).toFixed(1)}%</em></div>
          ))}
        </div>
      </div>
    );
  }

  const W = 620, H = 320;
  const pad = { l: type === 'hbar' ? 104 : 46, r: 18, t: 16, b: 42 };
  const maxV = niceMax(Math.max(0, ...series.flatMap((s) => s.data)));
  const minV = Math.min(0, ...series.flatMap((s) => s.data));
  const span = (maxV - minV) || 1;
  const cw = W - pad.l - pad.r, ch = H - pad.t - pad.b;
  const n = labels.length;
  const yOf = (v: number) => pad.t + ch - ((v - minV) / span) * ch;

  if (type === 'hbar') {
    const rowH = Math.max(26, Math.min(44, 230 / Math.max(1, n)));
    const hh = pad.t + n * rowH + 28;
    const maxAbs = Math.max(...series[0].data.map((v) => Math.abs(v)), 1);
    return (
      <svg viewBox={`0 0 ${W} ${hh}`} className="chart-svg" role="img" aria-label={spec.title}>
        {labels.map((lb, i) => {
          const y = pad.t + i * rowH + rowH * 0.5;
          const bw = (Math.max(0, series[0].data[i]) / maxAbs) * (W - pad.l - 58);
          return (
            <g key={i}>
              <text x={pad.l - 8} y={y + 4} textAnchor="end" className="chart-axis-lb">{lb.length > 7 ? lb.slice(0, 7) + '…' : lb}</text>
              <rect x={pad.l} y={y - rowH * 0.28} width={W - pad.l - pad.r} height={rowH * 0.56} rx="5" fill="var(--g-850)" />
              <rect x={pad.l} y={y - rowH * 0.28} width={Math.max(2, bw)} height={rowH * 0.56} rx="5" fill={PALETTE[i % PALETTE.length]} />
              <text x={pad.l + Math.max(4, bw) + 6} y={y + 4} className="chart-val">{fmtNum(series[0].data[i])}{unit || ''}</text>
            </g>
          );
        })}
      </svg>
    );
  }

  const groupW = cw / Math.max(1, n);
  const barW = multi ? Math.max(4, (groupW * 0.66) / series.length) : Math.max(6, Math.min(44, groupW * 0.56));
  const grid = [0, 0.25, 0.5, 0.75, 1];
  const xOf = (i: number) => pad.l + groupW * (i + 0.5);
  const labelEvery = n > 12 ? Math.ceil(n / 8) : 1;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label={spec.title}>
      {grid.map((g, i) => {
        const val = minV + span * (1 - g);
        const y = yOf(val);
        return <g key={i}><line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="var(--g-850)" strokeWidth="1" /><text x={pad.l - 7} y={y + 4} textAnchor="end" className="chart-axis-lb">{fmtNum(val)}</text></g>;
      })}
      {/* 柱状图 */}
      {type === 'bar' && series.map((s, si) => s.data.map((v, i) => {
        const groupLeft = pad.l + groupW * i + (groupW - barW * series.length) / 2;
        const x = groupLeft + si * barW;
        const y0 = yOf(Math.max(0, v)), y1 = yOf(Math.min(0, v));
        return <rect key={`${si}-${i}`} x={x + 1} y={y0} width={Math.max(2, barW - 2)} height={Math.max(1, y1 - y0)} rx="4" fill={PALETTE[si % PALETTE.length]} opacity={0.9} />;
      }))}
      {/* 折线 / 面积 / 散点 */}
      {(type === 'line' || type === 'area' || type === 'scatter') && series.map((s, si) => {
        const pts = s.data.map((v, i) => `${xOf(i)},${yOf(v)}`).join(' ');
        const color = PALETTE[si % PALETTE.length];
        return (
          <g key={si}>
            {type === 'area' && <polygon points={`${xOf(0)},${yOf(Math.max(0, minV))} ${pts} ${xOf(n - 1)},${yOf(Math.max(0, minV))}`} fill={color} opacity="0.16" />}
            {type !== 'scatter' && <polyline points={pts} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
            {s.data.map((v, i) => <circle key={i} cx={xOf(i)} cy={yOf(v)} r={type === 'scatter' ? 5 : 3.2} fill={type === 'scatter' ? color : '#fff'} stroke={color} strokeWidth="2" />)}
          </g>
        );
      })}
      {labels.map((lb, i) => (i % labelEvery === 0 || n <= 8) ? (
        <text key={i} x={xOf(i)} y={H - pad.b + 18} textAnchor="middle" className="chart-axis-lb">{lb.length > 6 ? lb.slice(0, 6) + '…' : lb}</text>
      ) : null)}
      {unit && <text x={W - pad.r} y={pad.t - 2} textAnchor="end" className="chart-axis-lb">单位：{unit}</text>}
    </svg>
  );
}

function parseTable(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== '')).slice(0, 300);
}

function TableView({ rows }: { rows: string[][] }) {
  if (!rows.length) return <div className="v-empty">没有表格数据</div>;
  const [head, ...body] = rows;
  return (
    <div className="art-table-wrap">
      <table className="art-table">
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{body.map((r, ri) => <tr key={ri}>{head.map((_, ci) => <td key={ci}>{r[ci] ?? ''}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function safeFileName(title: string, ext: string): string {
  const base = (title || 'artifact').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'artifact';
  return /\.[a-z0-9]{2,6}$/i.test(base) ? base : `${base}.${ext}`;
}

function downloadArtifact(art: ArtifactItem): void {
  const content = art.content || '';
  const kind = art.kind;
  const extMap: Record<string, [string, string]> = {
    html: ['.html', 'text/html;charset=utf-8'], svg: ['.svg', 'image/svg+xml;charset=utf-8'],
    markdown: ['.md', 'text/markdown;charset=utf-8'], csv: ['.csv', 'text/csv;charset=utf-8'],
    table: ['.csv', 'text/csv;charset=utf-8'], json: ['.json', 'application/json;charset=utf-8'],
    chart: ['.json', 'application/json;charset=utf-8'], code: ['.txt', 'text/plain;charset=utf-8'],
    text: ['.txt', 'text/plain;charset=utf-8'], image: ['.png', 'image/png'],
    video: ['.mp4', 'video/mp4'], audio: ['.mp3', 'audio/mpeg'],
  };
  const [ext, mime] = extMap[kind] ?? ['.txt', 'text/plain;charset=utf-8'];
  const name = safeFileName(art.title, ext);
  try {
    if ((kind === 'image' || kind === 'video' || kind === 'audio') && /^(data:|blob:|https?:)/i.test(content)) {
      const a = document.createElement('a');
      a.href = content; a.download = name; a.rel = 'noopener'; a.click();
      return;
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch {
    useApp.getState().toast('下载失败，请复制内容后保存', 'warn');
  }
}

export function ArtifactView({ artifact, compact = false }: { artifact: ArtifactItem; compact?: boolean }) {
  const [tab, setTab] = useState<'preview' | 'source'>('preview');
  const [, wakeTick] = useState(0);
  const content = artifact.content ?? '';
  const kind = artifact.kind;
  const heavyRestored = kind === 'html' && artifact.ts < APP_OPEN_TS - 1000 && isHeavyHtml(content) && !WOKEN_HEAVY.has(artifact.id);
  const wakeHeavy = () => { WOKEN_HEAVY.add(artifact.id); wakeTick((x) => x + 1); };
  const sleepBox = (
    <div className="v-empty art-sleep" data-ui="artifact-sleep">
      <Icon name="layers" size={22} />
      <p>{artifact.title}</p>
      <small>已休眠，未占用运行内存</small>
      <button className="btn small primary" data-ui="artifact-wake" onClick={wakeHeavy}>加载预览</button>
    </div>
  );

  const chart = useMemo(() => {
    if (kind !== 'chart') return null;
    try { return normalizeChartSpec(JSON.parse(content), artifact.title); } catch { return normalizeChartSpec({ data: [] }, artifact.title); }
  }, [kind, content, artifact.title]);
  const rows = useMemo(() => kind === 'table' || kind === 'csv' ? parseTable(content) : [], [kind, content]);

  if (compact) {
    return (
      <div className="art-premium" data-ui="artifact-preview">
        {kind === 'chart' && chart ? <ChartView spec={chart} /> : kind === 'markdown' ? <div className="art-md"><Markdown text={content} /></div>
          : heavyRestored ? sleepBox
          : kind === 'html' || kind === 'svg' ? <iframe className="art-html" sandbox="allow-scripts" srcDoc={kind === 'svg' ? `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;background:#fff">${content}</body></html>` : content} title={artifact.title} />
            : kind === 'table' || kind === 'csv' ? <TableView rows={rows} /> : kind === 'image' ? <img className="preview-img" src={content} alt={artifact.title} />
            : kind === 'video' ? <video className="preview-img" src={content} controls preload="metadata" playsInline />
              : kind === 'audio' ? <audio style={{ width: '100%' }} src={content} controls preload="metadata" />
                : <pre className="tool-io">{content.slice(0, 4000)}</pre>}
      </div>
    );
  }

  const svgDoc = kind === 'svg' ? `<!doctype html><html><head><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#fff}svg{max-width:96%;max-height:96%}</style></head><body>${content}</body></html>` : content;
  const codeLike = kind === 'code' || kind === 'json' || kind === 'text';
  const source = kind === 'chart' ? JSON.stringify(chart, null, 2) : content;
  return (
    <div className="art-view" data-ui="artifact-view" data-kind={kind}>
      <div className="art-head">
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <b className="art-title ellipsis">{artifact.title}</b>
          <span className="art-kind">{kind === 'chart' && chart ? `${chart.type} · ${chart.labels.length} 项` : kind}</span>
        </div>
        <span className="grow" />
        {(kind === 'markdown' || kind === 'html' || kind === 'svg' || kind === 'code' || kind === 'json' || kind === 'chart') && (
          <div className="seg art-seg">
            <button className={tab === 'preview' ? 'on' : ''} onClick={() => setTab('preview')}>预览</button>
            <button className={tab === 'source' ? 'on' : ''} onClick={() => setTab('source')}>源</button>
          </div>
        )}
        <button className="btn small icon ghost" data-tip="复制内容" onClick={() => { void navigator.clipboard?.writeText(content); }}><Icon name="copy" size={12} /></button>
        <button className="btn small icon ghost" data-tip="下载产物" data-ui="artifact-download" onClick={() => downloadArtifact(artifact)}><Icon name="download" size={13} /></button>
      </div>
      <div className="art-body">
        {tab === 'source' ? <pre className="tool-io art-src">{source.slice(0, 30000)}</pre> : (
          kind === 'chart' && chart ? (
            <div className="art-chart">
              <div className="art-chart-head"><b>{chart.title}</b>{chart.subtitle && <span>{chart.subtitle}</span>}</div>
              <ChartView spec={chart} />
              {chart.series.length > 1 && <div className="chart-series-legend">{chart.series.map((s, i) => <span key={i}><i style={{ background: PALETTE[i % PALETTE.length] }} />{s.name}</span>)}</div>}
            </div>
          ) : kind === 'markdown' ? <div className="art-md"><Markdown text={content} /></div>
            : heavyRestored ? sleepBox
            : kind === 'html' || kind === 'svg' ? <iframe className="art-html" sandbox="allow-scripts" srcDoc={svgDoc} title={artifact.title} />
              : kind === 'table' || kind === 'csv' ? <TableView rows={rows} />
                : kind === 'image' ? <div className="v-image"><img className="v-img" src={content} alt={artifact.title} /></div>
                  : kind === 'video' ? <div className="v-media"><video className="v-img" src={content} controls preload="metadata" playsInline /></div>
                    : kind === 'audio' ? <div className="v-media v-audio"><Icon name="music" size={28} /><b>{artifact.title}</b><audio src={content} controls preload="metadata" /></div>
                      : codeLike ? <pre className="tool-io art-src">{content.slice(0, 30000)}</pre>
                    : <div className="art-md"><Markdown text={content} /></div>
        )}
      </div>
    </div>
  );
}
