// FangCode · 引擎面板：.eng 引擎开关、导入、查看提示词与示例
import React, { useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { allEngines, useEngines, ENGINE_CATEGORY_LABEL, normalizeEngine, engToFileObj, type EngineDef } from '../core/engines';
import { Icon } from './Icon';
import { appConfirm } from './Dialogs';

export function EnginesPanel() {
  const custom = useEngines((s) => s.custom);
  const disabled = useEngines((s) => s.disabled);
  const diskSynced = useEngines((s) => s.diskSynced);
  const engineEnabled = useApp((s) => s.settings.engineEnabled);
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const engines = useMemo(() => {
    void custom;
    const kw = q.trim().toLowerCase();
    return allEngines().filter((e) => !kw || `${e.name} ${e.desc} ${e.keywords.join(' ')} ${e.id}`.toLowerCase().includes(kw));
  }, [custom, q]);

  const importFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const o = JSON.parse(String(reader.result));
        if (!o?.id || !o?.name || !o?.prompt) throw new Error('缺少 id / name / prompt');
        const norm = normalizeEngine({ ...o, builtin: false, updatedAt: Date.now() });
        useEngines.getState().addEngine(norm, true);
        useApp.getState().toast(`已导入引擎：${norm.name}`, 'ok');
        setOpenId(norm.id);
      } catch (e: any) {
        useApp.getState().toast(`引擎文件无效：${String(e?.message ?? e).slice(0, 50)}`, 'error');
      }
    };
    reader.readAsText(file);
  };

  const exportOne = (e: EngineDef) => {
    const blob = new Blob([JSON.stringify(engToFileObj(e), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${e.id}.eng`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1200);
  };

  const removeOne = (e: EngineDef) => {
    appConfirm('删除引擎', `确定删除自定义引擎「${e.name}」？软件目录 engines/${e.id}.eng 也会一并删除。`, () => {
      useEngines.getState().removeEngine(e.id);
      useApp.getState().toast(`已删除引擎：${e.name}`, 'ok');
    });
  };

  return (
    <div className="col" style={{ gap: 8 }} data-ui="engines-panel">
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="card-title"><Icon name="sparkles" size={14} />引擎库</span>
          <button className={`switch ${engineEnabled ? 'on' : ''}`} data-ui="engine-master" onClick={() => useApp.getState().setSettings({ engineEnabled: !engineEnabled })} role="switch" aria-checked={engineEnabled}><i /></button>
        </div>
        <div className="faint" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.6 }}>
          提到关键词或描述相似时，AI 自动翻开命中引擎，把扩展提示词和示例代码带进这次回答。新增引擎由 AI 写入软件目录 engines/。
        </div>
        <div className="row" style={{ marginTop: 8, gap: 6 }}>
          <button className="btn small primary" onClick={() => fileRef.current?.click()} data-ui="engine-import"><Icon name="plus" size={12} />导入 .eng</button>
          <input ref={fileRef} type="file" accept=".eng,application/json" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
          <span className="faint" style={{ fontSize: 11 }}>内置 {allEngines().filter((e) => e.builtin).length} · 自定义 {custom.length}{diskSynced ? ' · 已同步目录' : ''}</span>
        </div>
        {!engineEnabled && <div className="tag warn" style={{ marginTop: 8, height: 'auto', padding: '4px 6px', whiteSpace: 'normal' }}>引擎总开关已关：AI 不会命中任何引擎</div>}
      </div>

      <input className="field" placeholder="搜索引擎名称、关键词…" value={q} onChange={(e) => setQ(e.target.value)} data-ui="engine-search" />

      {engines.map((e) => {
        const on = !disabled.includes(e.id);
        const expanded = openId === e.id;
        return (
          <div key={e.id} className={`card engine-card ${on && engineEnabled ? '' : 'off'}`} data-ui="engine-item" data-engine-id={e.id}>
            <div className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
              <button className="grow engine-head" onClick={() => setOpenId(expanded ? null : e.id)} style={{ textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', minWidth: 0 }}>
                <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 13, color: 'var(--g-050)' }}>{e.name}</b>
                  <span className="tag">{ENGINE_CATEGORY_LABEL[e.category ?? 'other'] ?? '其他'}</span>
                  {e.builtin ? <span className="tag">内置</span> : <span className="tag signal">自定义</span>}
                </span>
                <span className="faint engine-desc">{e.desc}</span>
              </button>
              <button className={`switch ${on ? 'on' : ''}`} data-tip={on ? '停用该引擎' : '启用该引擎'} onClick={() => useEngines.getState().toggleEngine(e.id)} role="switch" aria-checked={on}><i /></button>
            </div>
            <div className="engine-kws">
              {e.keywords.slice(0, 8).map((k) => <span key={k} className="engine-kw">{k}</span>)}
              {e.keywords.length > 8 && <span className="faint" style={{ fontSize: 10.5 }}>+{e.keywords.length - 8}</span>}
            </div>
            {expanded && (
              <div className="engine-detail" data-ui="engine-detail">
                <div className="section-label" style={{ margin: '8px 0 4px' }}>扩展提示词</div>
                <div className="engine-prompt">{e.prompt}</div>
                {e.examples.map((ex, i) => (
                  <div key={i}>
                    <div className="row" style={{ justifyContent: 'space-between', margin: '10px 0 4px' }}>
                      <span className="section-label" style={{ margin: 0 }}>示例 · {ex.title}</span>
                      <button className="btn small ghost" onClick={() => { void navigator.clipboard.writeText(ex.code); useApp.getState().toast('示例代码已复制', 'ok'); }}><Icon name="copy" size={11} />复制</button>
                    </div>
                    <pre className="engine-code"><code>{ex.code}</code></pre>
                  </div>
                ))}
                {!e.examples.length && <div className="faint" style={{ fontSize: 11.5, marginTop: 6 }}>没有示例代码，只有提示词。</div>}
                <div className="row" style={{ marginTop: 10, gap: 6 }}>
                  <button className="btn small" onClick={() => exportOne(e)}><Icon name="download" size={12} />导出 .eng</button>
                  {!e.builtin && <button className="btn small danger" onClick={() => removeOne(e)}><Icon name="trash" size={12} />删除</button>}
                </div>
              </div>
            )}
          </div>
        );
      })}
      {!engines.length && <div className="faint" style={{ fontSize: 12, padding: 8 }}>{q ? '没有匹配的引擎' : '引擎库为空'}</div>}
    </div>
  );
}