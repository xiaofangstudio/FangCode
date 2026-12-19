// FangCode · 侧边栏 Git 全可视化提交树（矩形节点 + 分色泳道 + 贝塞尔连线 + 折叠/动画）
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { nativeInvoke, isTauri } from '../core/native';
import { appConfirm } from './Dialogs';
import { Icon } from './Icon';

interface GitCommit { hash: string; short: string; author: string; time: number; subject: string; refs: string; lane: number; row: number; parents: string[] }
interface GitEdge { from: string; to: string; fromLane: number; toLane: number; fromRow: number }
interface GitData { ok: boolean; branch: string; commits: GitCommit[]; edges: GitEdge[]; changes: string[]; lanes: number; error?: string }

const ROW_H = 46;
const LANE_W = 18;
const PALETTE = ['#4f9cf9', '#f07d4f', '#43c59e', '#c07cf5', '#e9b949', '#e2638c', '#56b6c2', '#9aa7b8'];

function splitRefs(refs: string): { name: string; kind: 'head' | 'branch' | 'tag' | 'remote' }[] {
  return refs.split(',').map((x) => x.trim()).filter(Boolean).map((r) => {
    const head = r.startsWith('HEAD -> ');
    const name = head ? r.replace('HEAD -> ', '') : r;
    const kind = head ? 'head' : r.startsWith('tag:') ? 'tag' : r.includes('/') ? 'remote' : 'branch';
    return { name: kind === 'tag' ? name.replace('tag: ', '') : name, kind };
  });
}

export function GitPanel() {
  const root = useApp((s) => s.workspaceRoot);
  const [data, setData] = useState<GitData | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ rev: string; text: string; error?: string } | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [flip, setFlip] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!root) { setData(null); return; }
    if (!isTauri()) { setData({ ok: false, branch: '', commits: [], edges: [], changes: [], lanes: 0, error: 'Git 树需要在桌面版中读取本地仓库' }); return; }
    setLoading(true);
    try {
      const r = await nativeInvoke<GitData>('git_graph', { repo: root, limit: 240 });
      setData((prev) => {
        // 新提交滑入：记录提交数变化以触发动画
        if (prev?.commits?.[0]?.hash && r.commits?.[0]?.hash && prev.commits[0].hash !== r.commits[0].hash) setFlip((n) => n + 1);
        return r;
      });
    } catch (e: any) {
      setData({ ok: false, branch: '', commits: [], edges: [], changes: [], lanes: 0, error: String(e?.message ?? e) });
    } finally { setLoading(false); }
  }, [root]);

  useEffect(() => { void load(); }, [load]);

  const commits = data?.commits ?? [];
  const rowOf = useMemo(() => Object.fromEntries(commits.map((c) => [c.hash, c.row])), [commits]);
  const rowMap = useMemo(() => Object.fromEntries(commits.map((c) => [c.row, c])), [commits]);
  const lanes = Math.max(1, data?.lanes ?? 1);
  const graphW = lanes * LANE_W + 18;
  const activeHash = hover ?? selected;
  const related = useMemo(() => {
    if (!activeHash || !data) return new Set<string>();
    const set = new Set<string>([activeHash]);
    for (const e of data.edges) { if (e.from === activeHash || e.to === activeHash) { set.add(e.from); set.add(e.to); } }
    return set;
  }, [activeHash, data]);

  const showDiff = async (hash: string) => {
    setSelected(hash);
    setDiff({ rev: hash, text: '读取中…' });
    try {
      const r = await nativeInvoke<any>('git_show', { repo: root, rev: hash });
      setDiff({ rev: hash, text: r?.text || '', error: r?.error || undefined });
    } catch (e: any) { setDiff({ rev: hash, text: '', error: String(e?.message ?? e) }); }
  };

  const act = (action: string, rev: string, label: string, danger = false) => {
    const run = async () => {
      try {
        const r = await nativeInvoke<any>('git_action', { repo: root, action, rev });
        if (r?.ok) { useApp.getState().toast(`${label} 成功`, 'ok'); void load(); }
        else useApp.getState().toast(`${label} 失败：${String(r?.stderr || r?.stdout || '').slice(0, 140)}`, 'warn');
      } catch (e: any) { useApp.getState().toast(`${label} 失败：${String(e?.message ?? e).slice(0, 140)}`, 'warn'); }
    };
    if (danger) appConfirm(label, '该操作会改写当前工作区状态，确认继续？', run); else void run();
  };

  return (
    <div className="col git-panel" data-ui="git-panel">
      {!root && <div className="faint git-empty">先在顶部「更多 → 打开本地文件夹」选择一个 Git 仓库。</div>}
      {root && (
        <>
          <div className="git-head">
            <div className="row" style={{ gap: 6, minWidth: 0, flex: 1 }}>
              <Icon name="git-branch" size={13} />
              <b className="ellipsis" data-tip={data?.branch || ''}>{data?.branch || 'Git'}</b>
              <span className="tag">{commits.length}</span>
            </div>
            <button className={`btn small ghost icon ${loading ? 'loading' : ''}`} data-tip="刷新提交树" onClick={() => void load()}><Icon name="refresh" size={12} /></button>
          </div>

          <div className="git-changes" data-ui="git-changes">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="card-title" style={{ fontSize: 11.5 }}><Icon name="edit" size={11} />未提交更改</span>
              <span className={`tag ${data?.changes?.length ? 'warn' : 'ok'}`}>{data?.changes?.length ?? 0}</span>
            </div>
            {!!data?.changes?.length && (
              <div className="git-change-list">
                {data.changes.slice(0, 20).map((c, i) => (
                  <div key={i} className="git-change-row" data-tip={c}><span className={`git-st st-${c.trim()[0] === '?' ? 'new' : 'mod'}`}>{c.trim().slice(0, 1)}</span><span className="ellipsis">{c.trim().slice(2)}</span></div>
                ))}
                {data.changes.length > 20 && <div className="faint">还有 {data.changes.length - 20} 项…</div>}
              </div>
            )}
          </div>

          {data && !data.ok && <div className="git-error" data-tip={data.error}>{data.error || '当前文件夹不是 Git 仓库'}</div>}

          {commits.length > 0 && (
            <div className="git-tree" ref={scrollRef} data-ui="git-tree" key={flip}>
              <div className="git-canvas" style={{ width: '100%' }}>
                <svg className="git-links" width={graphW} height={commits.length * ROW_H + 12} viewBox={`0 0 ${graphW} ${commits.length * ROW_H + 12}`}>
                  {data!.edges.map((e, i) => {
                    if (rowOf[e.to] == null) return null;
                    const x1 = e.fromLane * LANE_W + LANE_W / 2 + 6;
                    const y1 = (e.fromRow + 0.5) * ROW_H;
                    const x2 = e.toLane * LANE_W + LANE_W / 2 + 6;
                    const y2 = (rowOf[e.to] + 0.5) * ROW_H;
                    const on = related.has(e.from) && related.has(e.to);
                    const dim = activeHash && !on;
                    const mid = (y1 + y2) / 2;
                    const d = Math.abs(x1 - x2) < 0.5
                      ? `M${x1},${y1} L${x2},${y2}`
                      : `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`;
                    const col = PALETTE[e.fromLane % PALETTE.length];
                    return <path key={i} d={d} fill="none" stroke={col} strokeWidth={on ? 2.8 : 1.7} strokeLinecap="round" opacity={dim ? 0.22 : 1} className={`git-edge ${on ? 'on' : ''}`} />;
                  })}
                </svg>
                <div className="git-rows">
                  {commits.map((c, idx) => {
                    const refs = splitRefs(c.refs);
                    const isSel = selected === c.hash;
                    const dim = activeHash && !related.has(c.hash);
                    const colors = Array.from({ length: lanes }, (_, i) => i);
                    return (
                      <div key={c.hash} className={`git-row ${isSel ? 'sel' : ''} ${dim ? 'dim' : ''}`} style={{ height: ROW_H, animationDelay: `${Math.min(idx, 12) * 18}ms` }}
                        onMouseEnter={() => setHover(c.hash)} onMouseLeave={() => setHover((h) => h === c.hash ? null : h)} onClick={() => void showDiff(c.hash)} data-ui="git-row">
                        <div className="git-graph-cell" style={{ width: graphW }}>
                          <svg width={graphW} height={ROW_H} viewBox={`0 0 ${graphW} ${ROW_H}`}>
                            {lanes > 1 && Array.from({ length: Math.max(0, lanes - 1) }, (_, li) => <line key={li} x1={(li + 1) * LANE_W - LANE_W / 2 + 6} y1={0} x2={(li + 1) * LANE_W - LANE_W / 2 + 6} y2={ROW_H} stroke="var(--line)" strokeDasharray="2 4" opacity={0.35} />)}
                            <rect x={c.lane * LANE_W + 6 - 1} y={ROW_H / 2 - 9} width={13} height={18} rx={4} fill={PALETTE[c.lane % PALETTE.length]} className={`git-node ${activeHash === c.hash ? 'pulse' : ''}`} />
                            {c.parents.length > 1 && <circle cx={c.lane * LANE_W + 12.5} cy={ROW_H / 2} r={3} fill="var(--bg-0)" stroke={PALETTE[c.lane % PALETTE.length]} strokeWidth={1.6} />}
                          </svg>
                        </div>
                        <div className="git-row-body">
                          <div className="git-row-top">
                            <span className="git-subject ellipsis" data-tip={c.subject}>{c.subject}</span>
                            {refs.map((r) => <span key={r.name} className={`git-pill pill-${r.kind}`}>{r.kind === 'head' && <i className="git-head-dot" />}{r.name}</span>)}
                          </div>
                          <div className="git-row-meta">
                            <span className="ellipsis">{c.author}</span>
                            <span className="git-hash">{c.short}</span>
                            <span className="ellipsis">{new Date(c.time * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {selected && (
            <div className="git-diff-panel" data-ui="git-diff">
              <div className="row" style={{ justifyContent: 'space-between', gap: 4 }}>
                <span className="card-title" style={{ fontSize: 11.5 }}>提交 {selected.slice(0, 7)}</span>
                <button className="btn small ghost icon" data-tip="关闭" onClick={() => { setSelected(null); setDiff(null); }}><Icon name="x" size={12} /></button>
              </div>
              <div className="git-actions">
                <button className="btn small" onClick={() => act('checkout', selected, '检出此提交')}>检出</button>
                <button className="btn small" onClick={() => act('cherry-pick', selected, 'Cherry-pick')}>Cherry-pick</button>
                <button className="btn small" onClick={() => act('revert', selected, 'Revert')}>Revert</button>
                <button className="btn small" onClick={() => act('reset-soft', selected, '软重置', true)}>重置(软)</button>
                <button className="btn small danger" onClick={() => act('reset-hard', selected, '硬重置', true)}>硬重置</button>
              </div>
              {diff?.error && <div className="git-error">{diff.error}</div>}
              <pre className="git-diff-text">{diff?.text || '加载中…'}</pre>
            </div>
          )}
        </>
      )}
    </div>
  );
}