// FangCode · 创作工作台：所有 AI 成果统一陈列 / 模板一键开工 / 无限画布入口
import React, { useMemo, useState } from 'react';
import { useApp } from '../core/store';
import { useWorkspace } from '../core/workspace';
import { artifactKindLabel, chartKindLabel, normalizeChartSpec } from '../core/artifacts';
import { ArtifactView } from './ArtifactView';
import { Icon } from './Icon';

const KIND_FILTERS: { id: string; label: string; kinds: string[] }[] = [
  { id: 'all', label: '全部', kinds: [] },
  { id: 'chart', label: '图表', kinds: ['chart'] },
  { id: 'doc', label: '文档', kinds: ['markdown', 'text'] },
  { id: 'web', label: '网页 / SVG', kinds: ['html', 'svg'] },
  { id: 'table', label: '表格', kinds: ['table', 'csv'] },
  { id: 'code', label: '代码', kinds: ['code', 'json'] },
  { id: 'image', label: '图片', kinds: ['image', 'contact_sheet'] },
];
const TEMPLATES: { id: string; icon: string; title: string; desc: string; prompt: string; tint: string }[] = [
  { id: 'chart', icon: 'layers', title: '数据分析图表', desc: '把数字/表格直接画成柱状、折线、饼图并显示在侧栏', prompt: '帮我把下面这份数据整理一下，用 draw_chart 画成合适的图表直接显示在侧边栏，对话里只给关键结论：\n', tint: 'blue' },
  { id: 'report', icon: 'file-text', title: '报告 / 周报', desc: '一键生成结构化 Markdown 文档，右侧栏直接阅读', prompt: '用 make_report 帮我写一份结构完整的', tint: 'green' },
  { id: 'landing', icon: 'globe', title: '网页原型', desc: '生成可直接预览的单文件 HTML 页面并自动打开', prompt: '用 present_artifact 生成一个可直接预览的单文件 HTML 页面（kind=html），主题：', tint: 'violet' },
  { id: 'svg', icon: 'palette', title: 'SVG 矢量图', desc: '图标、插画、信息图直接出矢量源码并预览', prompt: '用 present_artifact 生成一个干净的 SVG 矢量图（kind=svg），内容：', tint: 'amber' },
  { id: 'table', icon: 'box', title: '表格整理', desc: '零散信息整理成表格，支持排序查看', prompt: '帮我把下面的信息整理成 CSV 表格，用 present_artifact（kind=csv）展示在侧边栏：\n', tint: 'cyan' },
  { id: 'code', icon: 'terminal2', title: '代码样板', desc: '生成可复制的代码文件并带语法高亮预览', prompt: '用 present_artifact（kind=code）给我一份可直接复制的代码，需求：', tint: 'rose' },
];
const fmtDate = (ts: number) => { const d = new Date(ts); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`; };

function launchPrompt(text: string) {
  const s = useApp.getState();
  s.setXiaofangOpen(true);
  s.setPanel('sessions');
  window.setTimeout(() => window.dispatchEvent(new CustomEvent('fc:xiaofang-prompt', { detail: text })), 80);
}

export function StudioPanel() {
  const artifacts = useApp((s) => s.artifacts);
  const canvasItems = useWorkspace((s) => s.canvasItems);
  const [tab, setTab] = useState<'works' | 'templates' | 'canvas'>('works');
  const [filter, setFilter] = useState('all');

  const counts = useMemo(() => {
    const by: Record<string, number> = {};
    for (const a of artifacts) by[a.kind] = (by[a.kind] || 0) + 1;
    return by;
  }, [artifacts]);
  const shown = artifacts.filter((a) => { const f = KIND_FILTERS.find((x) => x.id === filter); return !f || f.id === 'all' || f.kinds.includes(a.kind); });
  const chartCount = artifacts.filter((a) => a.kind === 'chart').length;

  const openArt = (id: string, title: string) => { useWorkspace.getState().openArtifact(id, { title }); };
  const delArt = (id: string) => { useApp.setState({ artifacts: useApp.getState().artifacts.filter((a) => a.id !== id) }); useApp.getState().toast('已删除成果', 'ok'); };
  const pinArt = (id: string) => { useApp.setState({ artifacts: useApp.getState().artifacts.map((a) => a.id === id ? { ...a, pinned: !a.pinned } : a) }); };

  return (
    <div className="studio-panel" data-ui="studio-panel">
      <div className="studio-hero">
        <div className="studio-hero-glow" />
        <div className="studio-hero-top"><span className="studio-logo"><Icon name="palette" size={16} /></span><div className="col" style={{ gap: 1 }}><b>创作工作台</b><span>图表 · 文档 · 网页 · 矢量 · 表格 · 画布</span></div></div>
        <div className="studio-stats">
          <div><b>{artifacts.length}</b><span>全部成果</span></div><div><b>{chartCount}</b><span>图表</span></div><div><b>{(counts.markdown || 0) + (counts.html || 0) + (counts.svg || 0)}</b><span>文档 / 视觉</span></div><div><b>{canvasItems.length}</b><span>画布元素</span></div>
        </div>
        <div className="studio-actions">
          <button className="btn small primary" onClick={() => { useWorkspace.getState().openCanvas(); useApp.getState().toast('已打开无限画布', 'ok'); }}><Icon name="columns" size={12} />打开无限画布</button>
          <button className="btn small" onClick={() => launchPrompt('帮我整理一下：')}><Icon name="sparkles" size={12} />和小方一起创作</button>
        </div>
      </div>

      <div className="studio-tabs">
        {([['works', '全部成果', 'box'], ['templates', '模板开工', 'sparkles'], ['canvas', '画布', 'columns']] as const).map(([id, label, ic]) => (
          <button key={id} className={`studio-tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id as any)}><Icon name={ic} size={12} />{label}</button>
        ))}
      </div>

      {tab === 'works' && (
        <>
          <div className="studio-filters">
            {KIND_FILTERS.map((f) => (
              <button key={f.id} className={`studio-chip ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)}>
                {f.label}{f.id !== 'all' && <em>{artifacts.filter((a) => f.kinds.includes(a.kind)).length}</em>}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <div className="studio-empty">
              <span className="studio-empty-ic"><Icon name="palette" size={22} /></span>
              <b>{artifacts.length === 0 ? '还没有成果' : '这个分类下暂无成果'}</b>
              <p>在「小方」里说「帮我整理一下」或「画一张图」，成果会直接出现在这里和右侧栏，无需再点。</p>
              <button className="btn small primary" onClick={() => setTab('templates')}><Icon name="sparkles" size={12} />从模板开工</button>
            </div>
          ) : (
            <div className="studio-grid">
              {shown.map((a) => {
                let typeTag = '';
                if (a.kind === 'chart') { try { const sp = normalizeChartSpec(JSON.parse(a.content || '{}'), a.title); typeTag = chartKindLabel(sp.type); } catch { typeTag = '图表'; } }
                const previewKind = a.kind === 'image' ? 'img' : a.kind === 'chart' ? 'chart' : (a.kind === 'markdown' || a.kind === 'html' || a.kind === 'svg' || a.kind === 'table' || a.kind === 'csv') ? 'rich' : 'code';
                return (
                  <div key={a.id} className={`studio-card ${a.pinned ? 'pinned' : ''}`} onClick={() => openArt(a.id, a.title)}>
                    <div className={`studio-thumb ${previewKind}`}>
                      {previewKind === 'rich' || previewKind === 'chart' ? <div className="studio-thumb-inner"><ArtifactView artifact={a} compact /></div>
                        : previewKind === 'img' ? <img src={a.content} alt={a.title} /> : <pre>{a.content?.slice(0, 220) || '（空）'}</pre>}
                      <div className="studio-thumb-badge">{typeTag || artifactKindLabel(a.kind)}</div>
                      <div className="studio-thumb-actions">
                        <button className="studio-act" data-tip={a.pinned ? '取消钉住' : '钉住'} onClick={(e) => { e.stopPropagation(); pinArt(a.id); }}><Icon name="pin" size={11} /></button>
                        <button className="studio-act" data-tip="在侧栏打开" onClick={(e) => { e.stopPropagation(); openArt(a.id, a.title); }}><Icon name="external" size={11} /></button>
                        <button className="studio-act danger" data-tip="删除" onClick={(e) => { e.stopPropagation(); delArt(a.id); }}><Icon name="trash" size={11} /></button>
                      </div>
                    </div>
                    <div className="studio-meta"><b className="ellipsis">{a.title}</b><span>{fmtDate(a.ts)}</span></div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'templates' && (
        <div className="studio-tpls">
          {TEMPLATES.map((t) => (
            <button key={t.id} className={`studio-tpl ${t.tint}`} onClick={() => launchPrompt(t.prompt)}>
              <span className="studio-tpl-ic"><Icon name={t.icon} size={15} /></span>
              <span className="col" style={{ gap: 2, textAlign: 'left', minWidth: 0 }}><b>{t.title}</b><span>{t.desc}</span></span>
              <Icon name="chevron-right" size={13} />
            </button>
          ))}
        </div>
      )}

      {tab === 'canvas' && (
        <div className="studio-canvas">
          <div className="studio-canvas-head"><div className="col" style={{ gap: 2 }}><b>无限画布</b><span>把成果、图片、文件拖到同一张画布上自由排布</span></div><button className="btn small primary" onClick={() => { useWorkspace.getState().openCanvas(); }}><Icon name="columns" size={12} />进入画布</button></div>
          {canvasItems.length === 0 ? (
            <div className="studio-empty"><span className="studio-empty-ic"><Icon name="columns" size={22} /></span><b>画布还是空的</b><p>打开无限画布后，把左侧成果或附件拖进去即可开始拼板创作。</p></div>
          ) : (
            <div className="studio-canvas-grid">
              {canvasItems.map((it) => (
                <div key={it.id} className="studio-canvas-item" onClick={() => useWorkspace.getState().openCanvas()}>
                  {it.kind === 'image' ? <img src={it.source} alt={it.title} /> : <span className="studio-canvas-ic"><Icon name={it.kind === 'note' ? 'file-text' : 'box'} size={16} /></span>}
                  <b className="ellipsis">{it.title || it.kind}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
