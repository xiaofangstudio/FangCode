// FangCode · 每日 AI 改动热力图（日历式：列 = 周，行 = 周一到周日，颜色 = 当天改动量）
import React, { useMemo } from 'react';
import { useApp } from '../core/store';
import type { AuditEntry } from '../core/types';

export interface DayCell {
  key: string;
  date: Date;
  total: number;   // 当天 AI 动作总数
  edits: number;   // 改到的文件行数（审计里带 file 的记录）
  runs: number;    // 对话轮次
  tokens: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function buildDaySeries(audit: AuditEntry[], days = 147): DayCell[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // 按周一对齐：首格是 (weeks-1) 周前的周一，最后一列是本周（周日可能在未来，渲染成占位）
  const total = Math.ceil(days / 7) * 7;
  const todayDow = (today.getDay() + 6) % 7;
  const start = new Date(today.getTime() - (todayDow + total - 7) * 86400000);
  const cells: DayCell[] = [];
  const index = new Map<string, DayCell>();
  for (let i = 0; i < total; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const c: DayCell = { key: dayKey(d), date: d, total: 0, edits: 0, runs: 0, tokens: 0 };
    cells.push(c);
    index.set(c.key, c);
  }
  const list = Array.isArray(audit) ? audit : [];
  for (const a of list) {
    if (!a || a.kind === 'thinking' || typeof a.ts !== 'number' || !Number.isFinite(a.ts)) continue;
    const c = index.get(dayKey(new Date(a.ts)));
    if (!c) continue;
    c.total += 1;
    c.runs += a.kind === 'session' ? 1 : 0;
    c.edits += a.file ? Math.max(1, (a.lineEnd ?? a.lineStart ?? 1) - (a.lineStart ?? 1) + 1) : 0;
    c.tokens += (a.tokensIn ?? 0) + (a.tokensOut ?? 0);
  }
  return cells;
}

function levelOf(v: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (!v) return 0;
  const t = v / Math.max(1, max);
  if (t <= 0.18) return 1;
  if (t <= 0.4) return 2;
  if (t <= 0.7) return 3;
  return 4;
}

const LEVEL_BG = ['color-mix(in srgb, var(--signal) 8%, var(--flat-3))', 'color-mix(in srgb, var(--signal) 16%, var(--flat-2))', 'color-mix(in srgb, var(--signal) 36%, var(--flat-2))', 'color-mix(in srgb, var(--signal) 60%, var(--flat-2))', 'color-mix(in srgb, var(--signal) 88%, var(--flat-2))'];

function tipOf(c: DayCell): string {
  const d = c.date;
  const head = `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${'一二三四五六日'[(d.getDay() + 6) % 7]}`;
  if (!c.total) return `${head}\n没有改动`;
  return `${head}\n改动 ${c.edits} 行 · ${c.runs} 轮对话 · ${c.total} 次动作\n${(c.tokens / 1000).toFixed(c.tokens >= 10000 ? 0 : 1)}k tokens`;
}

export function DayHeatmap({ weeks = 21, hero = false, dock = false }: { weeks?: number; hero?: boolean; dock?: boolean }) {
  const audit = useApp((s) => s.audit);
  const cells = useMemo(() => buildDaySeries(audit, weeks * 7), [audit, weeks]);
  const max = Math.max(1, ...cells.map((c) => c.total));
  const activeDays = cells.filter((c) => c.total > 0).length;
  const monthLabels: { col: number; label: string }[] = [];
  let lastMonth = -1;
  cells.forEach((c, i) => {
    const col = Math.floor(i / 7);
    if (c.date.getMonth() !== lastMonth && c.date.getDate() <= 7 && col <= weeks - 2) {
      lastMonth = c.date.getMonth();
      monthLabels.push({ col, label: `${c.date.getMonth() + 1}月` });
    }
  });
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const todayKey = dayKey(today0);
  const todayMs = today0.getTime();
  // dock 统计：今日改动 / 连续参与 / 区间累计
  const today = cells.filter((c) => c.date.getTime() <= todayMs).pop() ?? cells[cells.length - 1];
  let streak = 0;
  for (let i = cells.length - 1; i >= 0; i--) {
    if (cells[i].date.getTime() > todayMs) continue;
    if (cells[i].total > 0) streak += 1;
    else break;
  }
  const totalEdits = cells.reduce((s, c) => s + (c.date.getTime() <= todayMs ? c.edits : 0), 0);

  return (
    <div className={`day-heat ${hero ? 'hero' : ''} ${dock ? 'dock' : ''}`} data-ui="day-heat">
      <div className="dh-head">
        <span className="dh-title">每日 AI 改动</span>
        <span className="dh-meta">{activeDays} 天有改动 · 近 {weeks} 周</span>
      </div>
      <div className="dh-body">
        <div className="dh-weekdays" aria-hidden="true"><i>一</i><i /><i>三</i><i /><i>五</i><i /><i>日</i></div>
        <div className="dh-grid-wrap">
          <div className="dh-months" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${weeks}, var(--dh-cell))` }}>
            {monthLabels.map((m) => <span key={`${m.col}-${m.label}`} style={{ gridColumnStart: m.col + 1 }}>{m.label}</span>)}
          </div>
          <div className="dh-grid" style={{ gridTemplateColumns: `repeat(${weeks}, var(--dh-cell))` }}>
            {cells.map((c) => (
              c.date.getTime() > todayMs ? (
                <span key={c.key} className="dh-cell future" aria-hidden="true" />
              ) : (
                <button
                  key={c.key}
                  type="button"
                  className={`dh-cell ${c.key === todayKey ? 'today' : ''}`}
                  style={{ background: LEVEL_BG[levelOf(c.total, max)] }}
                  data-tip={tipOf(c)}
                  aria-label={`${c.key} · ${c.total} 次 AI 改动`}
                />
              )
            ))}
          </div>
        </div>
        {dock && (
          <div className="dh-side" data-ui="day-heat-stats">
            <div className="dh-stat">
              <span className="dh-stat-k">今日改动</span>
              <span className="dh-stat-v">{today.edits}<i>行</i></span>
              <span className="dh-stat-s">{today.runs} 轮对话 · {today.total} 次动作</span>
            </div>
            <div className="dh-stat">
              <span className="dh-stat-k">连续参与</span>
              <span className="dh-stat-v">{streak}<i>天</i></span>
              <span className="dh-stat-s">近 {weeks} 周累计 {totalEdits.toLocaleString('zh-CN')} 行</span>
            </div>
          </div>
        )}
      </div>
      <div className="dh-legend">
        <span>少</span>
        {LEVEL_BG.map((bg, i) => <i key={i} style={{ background: bg }} />)}
        <span>多</span>
        <span className="dh-tip">每格 = 一天，颜色越深改动越多</span>
      </div>
    </div>
  );
}