// FangCode · 双热力图（改动：文件 × 行区间；用量：日期 × 模型/场景）
import React, { useMemo, useState } from 'react';
import { useApp } from '../core/store';
import { computeChangeHeat, computeUsageHeat, heatColor } from '../core/introspection';
import { Icon } from './Icon';

export function HeatmapView({ compact = false }: { compact?: boolean }) {
  const [tab, setTab] = useState<'change' | 'usage'>('change');
  const audit = useApp((s) => s.audit);
  const vault = useApp((s) => s.vaultFiles);
  const heat = useMemo(() => computeChangeHeat(), [audit, vault]);
  const usage = useMemo(() => computeUsageHeat(), [audit]);
  const maxChange = Math.max(1, ...heat.flatMap((h) => h.buckets.map((b) => b.count)));

  const exportCsv = () => {
    let csv = '';
    if (tab === 'change') {
      csv = 'file,from,to,count\n' + heat.flatMap((h) => h.buckets.map((b) => `"${h.path}",${b.from},${b.to},${b.count}`)).join('\n');
    } else {
      csv = 'date,model,tokens,cost\n' + usage.days.flatMap((d) => d.cells.map((c) => `${d.date},"${c.key}",${c.tokens},${c.cost.toFixed(4)}`)).join('\n');
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = tab === 'change' ? 'fangcode-change-heat.csv' : 'fangcode-usage-heat.csv'; a.click();
    useApp.getState().toast('已导出 CSV', 'ok');
  };

  return (
    <div className="col" style={{ gap: 8 }} data-ui="heatmap">
      <div className="tabs">
        <button className={`tab ${tab === 'change' ? 'on' : ''}`} onClick={() => setTab('change')}>改动热力图</button>
        <button className={`tab ${tab === 'usage' ? 'on' : ''}`} onClick={() => setTab('usage')}>用量热力图</button>
      </div>
      {tab === 'change' && (
        <>
          <div className="faint" style={{ fontSize: 11 }}>文件 × 行区间（每格 20 行），颜色越深改动越多</div>
          {heat.length === 0 && <div className="empty"><Icon name="heatmap" size={26} /><div>还没有改动记录</div></div>}
          <div className="heat-grid">
            {heat.map((h) => {
              const hot = h.buckets.some((b) => b.count >= 5);
              return (
                <div key={h.path}>
                  <div className="row" style={{ justifyContent: 'space-between', marginBottom: 2 }}>
                    <span className="heat-label" data-tip={h.path}>{h.file}</span>
                    <span className="faint" style={{ fontSize: 11 }}>{h.total} 次{hot && <span className="tag warn" style={{ marginLeft: 6 }}>建议人工介入</span>}</span>
                  </div>
                  <div className="heat-row">
                    {h.buckets.slice(0, compact ? 14 : 24).map((b, i) => (
                      <div key={i} className="heat-cell" data-tip={`${h.path} · 第 ${b.from}–${b.to} 行 · 改动 ${b.count} 次`} style={{ background: heatColor(b.count, maxChange), minHeight: 14 }} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="heat-legend">
            <span>冷</span>{[0, 0.15, 0.35, 0.55, 0.75, 1].map((t, i) => <i key={i} style={{ background: heatColor(Math.round(t * maxChange) || 0, maxChange) }} />)}<span>热（主题色）</span>
          </div>
        </>
      )}
      {tab === 'usage' && (
        <>
          <div className="faint" style={{ fontSize: 11 }}>日期 × 模型，格值 = token 与预估成本</div>
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead><tr><th>日期</th>{usage.keys.map((k) => <th key={k} className="num">{k}</th>)}</tr></thead>
              <tbody>
                {usage.days.map((d) => (
                  <tr key={d.date}>
                    <td className="mono">{d.date.slice(5)}</td>
                    {d.cells.map((c) => (
                      <td key={c.key} className="num" data-tip={`${c.tokens} tok · ¥${c.cost.toFixed(4)}`} style={{ background: heatColor(c.tokens, usage.max), color: c.tokens > usage.max * 0.45 ? '#ffffff' : 'var(--flat-ink-2)', borderRadius: 4 }}>
                        {c.tokens ? c.tokens.toLocaleString('zh-CN') : '·'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="heat-legend"><span>少</span>{[0, 0.2, 0.45, 0.7, 1].map((t, i) => <i key={i} style={{ background: heatColor(Math.round(t * usage.max) || 0, usage.max) }} />)}<span>多（token）</span></div>
        </>
      )}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn small" onClick={exportCsv}><Icon name="download" size={13} />导出 CSV</button>
      </div>
    </div>
  );
}