// FangCode · 工具所有权：所有工具的启用/停用与逐工具授权完全归用户
import React, { useMemo, useState } from 'react';
import { useApp } from '../core/store';
import { TOOLS } from '../core/tools';
import { Icon } from './Icon';

const CAT_LABEL: Record<string, string> = { fs: '文件', self: '自省', selfmod: '自改', text: '文本与成果', media: '多模态', system: '系统', ask: '提问', browser: '浏览器', cu: '桌面操控', skill: '技能', engine: '引擎', connector: '连接器与 A2A' };
const CAT_ORDER = ['fs', 'text', 'media', 'system', 'browser', 'cu', 'connector', 'skill', 'engine', 'self', 'selfmod', 'ask'];

export function ToolsPanel() {
  const prefs = useApp((s) => s.toolPrefs);
  const records = useApp((s) => s.toolRecords);
  const setToolPref = useApp((s) => s.setToolPref);
  const resetToolPrefs = useApp((s) => s.resetToolPrefs);
  const toast = useApp((s) => s.toast);
  const [q, setQ] = useState('');
  const [openCat, setOpenCat] = useState<Record<string, boolean>>({});

  const usage = useMemo(() => {
    const m: Record<string, { n: number; err: number; ms: number; last: number }> = {};
    for (const r of records) { const u = (m[r.name] ||= { n: 0, err: 0, ms: 0, last: 0 }); u.n++; if (r.status !== 'ok') u.err++; u.ms += r.durationMs || 0; u.last = Math.max(u.last, r.ts); }
    return m;
  }, [records]);

  const enabledCount = TOOLS.filter((t) => prefs[t.name]?.enabled !== false).length;
  const allowCount = TOOLS.filter((t) => prefs[t.name]?.approval === 'allow').length;
  const askCount = TOOLS.filter((t) => prefs[t.name]?.approval === 'ask').length;
  const disabledCount = TOOLS.length - enabledCount;
  const query = q.trim().toLowerCase();
  const cats = CAT_ORDER.filter((c) => TOOLS.some((t) => t.category === c && (!query || t.name.toLowerCase().includes(query) || t.description.toLowerCase().includes(query))));

  return (
    <div className="tp-panel" data-ui="tools-panel">
      <div className="tp-hero">
        <div className="tp-hero-row"><b>工具所有权</b><span className="tag">共 {TOOLS.length} 个</span><span className="grow" /><button className="btn small ghost" onClick={() => { resetToolPrefs(); toast('已恢复全部工具默认授权', 'ok'); }}><Icon name="refresh" size={12} />恢复默认</button></div>
        <div className="tp-stats">
          <span><b>{enabledCount}</b> 启用</span><span className="bad">{disabledCount} 停用</span><span className="ok">{allowCount} 单独放行</span><span className="warn">{askCount} 每次询问</span>
        </div>
        <div className="tp-note">停用的工具不会提供给小方；「单独放行」跳过全局只读/询问闸；「每次询问」即使完全访问也会先问。</div>
      </div>
      <div className="tp-search"><Icon name="search" size={13} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索工具名或用途…" /></div>
      {cats.length === 0 && <div className="v-empty">没有匹配的工具</div>}
      {cats.map((cat) => {
        const list = TOOLS.filter((t) => t.category === cat && (!query || t.name.toLowerCase().includes(query) || t.description.toLowerCase().includes(query)));
        const open = query ? true : openCat[cat] !== false;
        const off = list.filter((t) => prefs[t.name]?.enabled === false).length;
        return (
          <div className="tp-cat" key={cat}>
            <button className="tp-cat-head" onClick={() => setOpenCat((o) => ({ ...o, [cat]: !open }))}>
              <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
              <b>{CAT_LABEL[cat] ?? cat}</b><span className="tag">{list.length}</span>{off > 0 && <span className="tag bad">{off} 停用</span>}
            </button>
            {open && list.map((t) => {
              const p = prefs[t.name] ?? { enabled: true, approval: 'inherit' as const };
              const u = usage[t.name];
              return (
                <div className={`tp-row ${p.enabled === false ? 'off' : ''}`} key={t.name}>
                  <div className="tp-row-main">
                    <div className="tp-row-top">
                      <code className="tp-name">{t.name}</code>
                      {typeof t.mutating !== 'undefined' && (t.mutating ? <span className="tag warn">会修改</span> : null)}
                      {u && <span className="tp-used" data-tip={`最近使用 ${new Date(u.last).toLocaleString('zh-CN')}`}>{u.n} 次{u.err ? ` · 失败 ${u.err}` : ''}</span>}
                      <span className="grow" />
                      <button className={`tp-switch ${p.enabled !== false ? 'on' : ''}`} role="switch" aria-checked={p.enabled !== false} data-tip={p.enabled !== false ? '点击停用' : '点击启用'} onClick={() => setToolPref(t.name, { enabled: p.enabled === false })}><i /></button>
                    </div>
                    <div className="tp-desc">{t.description}</div>
                    <div className="tp-approval">
                      {(['inherit', 'allow', 'ask'] as const).map((v) => (
                        <button key={v} className={`tp-appr ${p.approval === v ? 'on' : ''} ${v}`} disabled={p.enabled === false} onClick={() => setToolPref(t.name, { approval: v })}>
                          {v === 'inherit' ? '继承全局' : v === 'allow' ? '单独放行' : '每次询问'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
