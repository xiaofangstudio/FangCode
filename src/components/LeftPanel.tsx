// FangCode · 左栏：会话 / 模型 / 技能 / 智能体 / 热力图 / 设置 / 术语 / 素材
import React, { useMemo, useState } from 'react';
import { useApp } from '../core/store';
import { SKILLS, SKILL_MAP, conflictPairs } from '../core/skills';
import { SNAPSHOT_MODELS, PROVIDER_PRESETS, VENDORS } from '../core/catalog';
import { switchModel, refreshBalance, pullFreeModels, ensureProvider, catalogStaleDays } from '../core/models';
import { GLOSSARY, GLOSSARY_DOMAINS } from '../core/glossary';
import { PERSONA_PACKS, neutralAvatarSvg } from '../core/persona';
import { detectVendor } from '../core/catalog';
import { Icon } from './Icon';
import { SettingsPanel } from './SettingsPanel';
import { AgentsPanel } from './AgentsPanel';
import { HeatmapView } from './HeatmapView';
import { appConfirm } from './Dialogs';
import { proposeSelfMod } from '../core/selfmod';

function SessionsPanel() {
  const sessions = useApp((s) => s.sessions);
  const activeId = useApp((s) => s.activeSessionId);
  const project = useApp((s) => s.project);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const groups = useMemo(() => {
    const m = new Map<string, typeof sessions>();
    for (const s of sessions) { if (!m.has(s.project)) m.set(s.project, []); m.get(s.project)!.push(s); }
    return Array.from(m.entries());
  }, [sessions]);
  return (
    <div className="col" style={{ gap: 4 }} data-ui="sessions-panel">
      <div className="row" style={{ marginBottom: 4 }}>
        <select className="field" style={{ flex: 1, height: 28 }} value={project} onChange={(e) => useApp.setState({ project: e.target.value })} data-tip="当前项目（技能/提示词覆盖按项目隔离）">
          {Array.from(new Set([...sessions.map((x) => x.project), '默认项目', 'FangCode', 'demo-app'])).map((p) => <option key={p}>{p}</option>)}
        </select>
      </div>
      {groups.map(([proj, list]) => (
        <div key={proj}>
          <div className={`group-label ${collapsed[proj] ? 'collapsed' : ''}`} onClick={() => setCollapsed((p) => ({ ...p, [proj]: !p[proj] }))}>
            <Icon name="chevron-down" size={12} /><Icon name="folder" size={13} /><span className="grow">{proj}</span><span className="faint">{list.length}</span>
          </div>
          {!collapsed[proj] && list.map((s) => (
            <div key={s.id} className={`list-item ${s.id === activeId ? 'active' : ''}`} onClick={() => useApp.getState().selectSession(s.id)} data-ui="session-item">
              <Icon name={s.pinned ? 'pin' : 'chat'} size={14} />
              <span className="ellipsis">{s.title}</span>
              <span className="meta">{new Date(s.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
              <button className="btn small icon ghost" style={{ height: 20, width: 20 }} data-tip="删除会话" onClick={(e) => { e.stopPropagation(); appConfirm('删除会话', `确定删除「${s.title}」吗？此操作不可恢复，会话内的消息和审计记录将一并移除。`, () => { useApp.getState().deleteSession(s.id); useApp.getState().toast('会话已删除', 'ok'); }); }}><Icon name="trash" size={12} /></button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function ModelsPanel() {
  const providers = useApp((s) => s.providers);
  const activeProviderId = useApp((s) => s.activeProviderId);
  const activeModel = useApp((s) => s.activeModel);
  const balance = useApp((s) => s.balance);
  const freeModels = useApp((s) => s.freeModels);
  const freeState = useApp((s) => s.freeState);
  const [adding, setAdding] = useState(false);
  const [newP, setNewP] = useState({ name: '', baseUrl: '', apiKey: '', kind: 'openai' as 'openai' | 'anthropic' | 'ollama' });
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const stale = catalogStaleDays();

  const addProvider = () => {
    if (!newP.name.trim() || !newP.baseUrl.trim()) { useApp.getState().toast('请填写供应商名称与 Base URL', 'warn'); return; }
    const id = 'p_' + Date.now().toString(36);
    useApp.setState({ providers: [...providers, { id, name: newP.name.trim(), baseUrl: newP.baseUrl.trim().replace(/\/$/, ''), apiKey: newP.apiKey.trim(), kind: newP.kind, enabled: true }] });
    setNewP({ name: '', baseUrl: '', apiKey: '', kind: 'openai' }); setAdding(false);
    useApp.getState().toast('已添加自定义供应商', 'ok');
  };

  return (
    <div className="col" style={{ gap: 8 }} data-ui="models-panel">
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="card-title"><Icon name="model" size={14} />当前模型</span>
          <span className="tag signal">{activeModel}</span>
        </div>
        <div className="kv" style={{ marginTop: 6 }}><span className="k">供应商</span><span className="v">{providers.find((p) => p.id === activeProviderId)?.name ?? activeProviderId}</span></div>
        <div className="kv"><span className="k">上下文窗口</span><span className="v">{useApp.getState().settings.maxContext.toLocaleString()} tok</span></div>
        <div className="kv"><span className="k">余额</span><span className="v" style={{ color: /欠费|-/.test(balance.amount ?? '') ? 'var(--error)' : balance.state === 'ok' ? 'var(--signal)' : balance.state === 'error' ? 'var(--error)' : 'var(--g-300)' }}>
          {balance.state === 'loading' ? '读取中…' : balance.state === 'ok' ? balance.amount : balance.state === 'idle' ? '未查询' : '不可读'}
        </span></div>
        {balance.detail && <div className="faint" style={{ fontSize: 11, marginTop: 2 }}>{balance.detail}</div>}
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn small" onClick={() => void refreshBalance()}><Icon name="refresh" size={12} />刷新余额</button>
        </div>
      </div>

      <div className="section-label">供应商</div>
      {providers.map((p) => (
        <div key={p.id} className="card sunken" style={{ padding: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="row" style={{ gap: 6 }}>
              <b style={{ fontSize: 12.5, color: 'var(--g-050)' }}>{p.name}</b>
              <span className="tag">{p.kind}</span>
              {p.id === activeProviderId && <span className="tag signal">使用中</span>}
            </span>
            <span className="row" style={{ gap: 4 }}>
              {p.id !== activeProviderId && <button className="btn small" onClick={() => { const first = SNAPSHOT_MODELS.find((m) => m.provider === p.id); switchModel(p.id, first?.id ?? (p.kind === 'mock' ? 'mock-fang' : activeModel)); }}>设为当前</button>}
              {p.kind !== 'mock' && <button className="btn small ghost" onClick={() => void refreshBalance()} data-tip="读取余额"><Icon name="refresh" size={12} /></button>}
            </span>
          </div>
          {p.kind !== 'mock' && (
            <>
              <div className="row" style={{ marginTop: 6 }}>
                <span className="faint" style={{ width: 48, fontSize: 11 }}>地址</span>
                <input className="field" style={{ height: 26 }} value={p.baseUrl} onChange={(e) => useApp.getState().setProvider(p.id, { baseUrl: e.target.value })} placeholder="https://api.example.com/v1" />
              </div>
              <div className="row" style={{ marginTop: 4 }}>
                <span className="faint" style={{ width: 48, fontSize: 11 }}>密钥</span>
                <input className="field" style={{ height: 26 }} type={showKey[p.id] ? 'text' : 'password'} value={p.apiKey} onChange={(e) => useApp.getState().setProvider(p.id, { apiKey: e.target.value })} placeholder="sk-…" />
                <button className="btn small icon ghost" onClick={() => setShowKey((s) => ({ ...s, [p.id]: !s[p.id] }))}><Icon name={showKey[p.id] ? 'eye-off' : 'eye'} size={13} /></button>
              </div>
            </>
          )}
        </div>
      ))}
      <button className="btn small" onClick={() => setAdding(!adding)}><Icon name="plus" size={12} />添加自定义供应商</button>
      {adding && (
        <div className="col" style={{ gap: 5 }}>
          <input className="field" placeholder="名称（如：我的中转站）" value={newP.name} onChange={(e) => setNewP({ ...newP, name: e.target.value })} />
          <input className="field" placeholder="Base URL（OpenAI 兼容）" value={newP.baseUrl} onChange={(e) => setNewP({ ...newP, baseUrl: e.target.value })} />
          <input className="field" placeholder="API Key" value={newP.apiKey} onChange={(e) => setNewP({ ...newP, apiKey: e.target.value })} />
          <select className="field" value={newP.kind} onChange={(e) => setNewP({ ...newP, kind: e.target.value as any })}><option value="openai">OpenAI 兼容</option><option value="anthropic">Anthropic</option><option value="ollama">Ollama</option></select>
          <button className="btn small primary" onClick={addProvider}>保存供应商</button>
        </div>
      )}

      <div className="section-label">免费模型聚合</div>
      <div className="row">
        <button className="btn small primary" onClick={() => void pullFreeModels()} disabled={freeState.state === 'loading'}><Icon name="download" size={12} />{freeState.state === 'loading' ? '拉取中…' : '一键拉取 OpenRouter 免费模型'}</button>
      </div>
      {freeState.state === 'error' && <div className="tag warn" style={{ whiteSpace: 'normal', height: 'auto', padding: '4px 6px' }}>{freeState.message}</div>}
      {freeState.state === 'ok' && <div className="faint" style={{ fontSize: 11 }}>{freeState.message}</div>}
      {freeModels.slice(0, 10).map((m) => (
        <div key={m.id} className="list-item" onClick={() => { ensureProvider('openrouter'); switchModel('openrouter', m.id); }}>
          <span className="ellipsis">{m.name}</span>
          <span className="tag signal">免费</span>
          <span className="meta">{m.context ? Math.round(m.context / 1000) + 'k' : ''}</span>
        </div>
      ))}
      {freeModels.length > 0 && <div className="faint" style={{ fontSize: 11 }}>限制：{freeModels[0].limitNote}</div>}

      <div className="section-label">内置模型目录 {stale > 0 && <span className="tag warn" style={{ marginLeft: 4 }}>目录过期 {stale} 天</span>}</div>
      <table className="tbl">
        <thead><tr><th>模型</th><th>上下文</th><th>能力</th></tr></thead>
        <tbody>
          {SNAPSHOT_MODELS.map((m) => (
            <tr key={m.id} onClick={() => { ensureProvider(m.provider); switchModel(m.provider, m.id); }} style={{ cursor: 'pointer' }}>
              <td>{m.name}{m.free && <span className="tag signal" style={{ marginLeft: 4 }}>免费</span>}{activeModel === m.id && <Icon name="check" size={12} style={{ marginLeft: 4, verticalAlign: -1, color: 'var(--signal)' }} />}</td>
              <td className="num">{Math.round(m.context / 1000)}k</td>
              <td>{m.capabilities.filter((c) => c !== 'free' && c !== 'reasoning').slice(0, 3).join(' · ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="faint" style={{ fontSize: 11 }}>快照 {useApp.getState().catalogSnapshotAt}</div>
    </div>
  );
}

function SkillsPanel() {
  const [layer, setLayer] = useState<'global' | 'project' | 'session'>('global');
  const project = useApp((s) => s.project);
  const sessionId = useApp((s) => s.activeSessionId);
  const global = useApp((s) => s.skillGlobal);
  const proj = useApp((s) => s.skillProject[s.project]);
  const sess = useApp((s) => s.skillSession[s.activeSessionId]);
  const map = layer === 'global' ? global : layer === 'project' ? (proj ?? {}) : (sess ?? {});
  void project; void sessionId;
  const effective = new Set<string>();
  for (const k of SKILLS) if (k.defaultOn) effective.add(k.id);
  for (const m of [global, proj ?? {}, sess ?? {}]) for (const [id, v] of Object.entries(m)) { if (v === 'on') effective.add(id); else effective.delete(id); }
  const conflicts = conflictPairs(effective);
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <div className="col" style={{ gap: 6 }} data-ui="skills-panel">
      <div className="tabs">
        {([['global', '全局'], ['project', '项目'], ['session', '会话']] as const).map(([l, n]) => <button key={l} className={`tab ${layer === l ? 'on' : ''}`} onClick={() => setLayer(l)}>{n}</button>)}
      </div>
      <div className="faint" style={{ fontSize: 11 }}>全局 → 项目 → 会话 · 生效 {effective.size}</div>
      {conflicts.length > 0 && conflicts.map(([a, b]) => (
        <div key={a.id + b.id} className="tag error" style={{ whiteSpace: 'normal', height: 'auto', padding: '5px 8px', display: 'block' }}>
          <Icon name="alert" size={12} style={{ verticalAlign: -2, marginRight: 4 }} />冲突：「{a.name}」与「{b.name}」互斥，不可同时开启。请关掉其中一个。
        </div>
      ))}
      {SKILLS.map((k) => {
        const raw = map[k.id];
        const on = raw ? raw === 'on' : k.defaultOn;
        const eff = effective.has(k.id);
        return (
          <div key={k.id} className="card" style={{ padding: '8px 10px' }}>
            <div className="row" style={{ gap: 6 }}>
              <span className="grow" style={{ cursor: 'pointer' }} onClick={() => setExpanded(expanded === k.id ? null : k.id)}>
                <b style={{ fontSize: 12.5, color: 'var(--g-050)' }}>{k.name}</b>
                <span className="faint mono" style={{ fontSize: 10.5, marginLeft: 6 }}>{k.id}</span>
              </span>
              <span className="tag">{k.tokenCost} tok</span>
              <button className={`switch ${on ? 'on' : ''}`} onClick={() => useApp.getState().toggleSkill(k.id, layer)} aria-label={`切换 ${k.name}`}><i /></button>
            </div>
            <div className="faint" style={{ fontSize: 11.5, marginTop: 3 }}>{k.desc}</div>
            <div className="row wrap" style={{ gap: 4, marginTop: 5 }}>
              <span className={`tag ${k.category === 'code' ? 'signal' : k.category === 'writing' ? '' : 'warn'}`}>{{ code: '代码', writing: '写作', life: '生活' }[k.category]}</span>
              {k.positions.map((p) => <span key={p} className="tag">{{ inject: '注入', wrap: '工具包装', post: '后置审查' }[p]}</span>)}
              {eff && layer !== 'global' && raw && <span className="tag ok">生效</span>}
              {k.conflicts.length > 0 && <span className="tag">互斥：{k.conflicts.map((c) => SKILL_MAP[c]?.name ?? c).join('、')}</span>}
            </div>
            {expanded === k.id && (
              <div className="tool-io" style={{ marginTop: 6 }}>{useApp.getState().promptOverrides[`skill:${k.id}`] ?? k.inject ?? '（无注入文本）'}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function GlossaryPanel() {
  const [q, setQ] = useState('');
  const [domain, setDomain] = useState<string>('');
  const list = GLOSSARY.filter((t) => (!domain || t.domain === domain) && (!q.trim() || (t.zh + t.en + t.def).toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <div className="col" style={{ gap: 6 }} data-ui="glossary-panel">
      <input className="field" placeholder="搜术语（中文 / 英文 / 定义）" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="seg wrap">
        <button className={domain === '' ? 'on' : ''} onClick={() => setDomain('')}>全部 {GLOSSARY.length}</button>
        {GLOSSARY_DOMAINS.map((d) => <button key={d} className={domain === d ? 'on' : ''} onClick={() => setDomain(d)}>{d} {GLOSSARY.filter((t) => t.domain === d).length}</button>)}
      </div>
      {list.map((t) => (
        <div key={t.zh} className="card" style={{ padding: '8px 10px' }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b style={{ fontSize: 13, color: 'var(--g-050)' }}>{t.zh}</b><span className="faint mono" style={{ fontSize: 11, minWidth: 0 }}>{t.en}</span><span className="tag" style={{ marginLeft: 'auto', flexShrink: 0 }}>{t.domain}</span></div>
          <div style={{ fontSize: 12, marginTop: 3 }}>{t.def}</div>
          <div style={{ fontSize: 11.5, marginTop: 3, color: 'var(--warn)' }}>典型误用：{t.misuse}</div>
          <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>{t.related.map((r) => <span key={r} className="tag">{r}</span>)}</div>
        </div>
      ))}
      {list.length === 0 && <div className="empty">没有匹配的术语</div>}
    </div>
  );
}

function AssetsPanel() {
  const personaOn = useApp((s) => s.settings.personaEnabled);
  const vendor = useApp((s) => s.settings.personaVendor);
  const activeModel = useApp((s) => s.activeModel);
  const activeProviderId = useApp((s) => s.activeProviderId);
  const providers = useApp((s) => s.providers);
  const detected = detectVendor(activeModel, providers.find((p) => p.id === activeProviderId)?.name ?? '', activeProviderId);
  const v = vendor !== 'custom' ? vendor : detected;
  const pack = PERSONA_PACKS[v] ?? PERSONA_PACKS.custom;
  return (
    <div className="col" style={{ gap: 8 }} data-ui="assets-panel">
      <div className="section-label">当前人格形象</div>
      <div className="card">
        <div className="row">
          <span className="avatar-circle big" data-ui="persona-avatar">
            {pack.avatarFile ? <img src={pack.avatarFile} alt={pack.name} style={{ objectPosition: '50% 0%' }} onError={(e) => { const el = e.currentTarget; el.style.display = 'none'; el.insertAdjacentHTML('afterend', `<span style="width:64px;height:64px;display:block">${neutralAvatarSvg()}</span>`); }} /> : <span dangerouslySetInnerHTML={{ __html: neutralAvatarSvg() }} style={{ width: 64, height: 64, display: 'block' }} />}
          </span>
          <div className="col grow" style={{ gap: 3 }}>
            <b style={{ color: 'var(--g-050)' }}>{pack.name}</b>
            <span className="faint" style={{ fontSize: 12 }}>{pack.image}</span>
            <span className="tag" style={{ alignSelf: 'flex-start' }}>{personaOn ? '人格形象已开启 · ' + ({ light: '轻', medium: '中', strong: '强' }[useApp.getState().settings.personaStrength]) : '默认关闭'}</span>
          </div>
        </div>
        <div style={{ fontSize: 12, marginTop: 6 }}>{pack.behavior}</div>
      </div>
      <div className="section-label">切换人格形象（{Object.keys(PERSONA_PACKS).length} 包）</div>
      <div className="row wrap" style={{ gap: 4 }}>
        {Object.values(PERSONA_PACKS).map((p) => (
          <button key={p.vendor} className={`btn small ${vendor === p.vendor ? 'primary' : ''}`} style={{ padding: '0 7px', height: 24, fontSize: 11 }}
            onClick={() => useApp.getState().setSettings({ personaVendor: p.vendor as any })}>
            {p.vendor === 'custom' ? '自定义' : p.name.split(' / ').pop()}
          </button>
        ))}
      </div>
      <div className="section-label">第三方素材登记（CREDITS）</div>
      <div className="card sunken" style={{ fontSize: 12 }}>
        <div className="kv"><span className="k">界面图标</span><span className="v">内联 SVG</span></div>
        <div className="kv"><span className="k">人格头像</span><span className="v">ZipZipPipe《AI 娘化》· CC BY-NC-SA 4.0 · 未修改</span></div>
        <div className="kv"><span className="k">署名</span><span className="v">assets/persona/CREDITS.md</span></div>
      </div>
    </div>
  );
}

export function LeftPanel() {
  const panel = useApp((s) => s.activePanel);
  const titles: Record<string, string> = { sessions: '会话', models: '模型与供应商', skills: '专业技能', agents: '多智能体与集群', heatmap: 'AI 热力图', settings: '设置', glossary: '专业术语库', assets: '人格与素材' };
  return (
    <>
      {panel !== 'sessions' && (
        <div className="panel-head" data-ui="left-panel-head">
          <Icon name={{ sessions: 'chat', models: 'model', skills: 'skills', agents: 'agents', heatmap: 'heatmap', settings: 'settings', glossary: 'glossary', assets: 'assets' }[panel]} size={15} />
          <span className="grow">{titles[panel]}</span>
          <button className="btn small ghost" onClick={() => useApp.getState().setPanel('sessions')} data-tip="回到会话列表"><Icon name="x" size={13} /></button>
        </div>
      )}
      <div className="panel-scroll">
        {panel === 'sessions' && <SessionsPanel />}
        {panel === 'models' && <ModelsPanel />}
        {panel === 'skills' && <SkillsPanel />}
        {panel === 'agents' && <AgentsPanel />}
        {panel === 'heatmap' && <HeatmapView />}
        {panel === 'settings' && <SettingsPanel />}
        {panel === 'glossary' && <GlossaryPanel />}
        {panel === 'assets' && <AssetsPanel />}
      </div>
    </>
  );
}

export { PROVIDER_PRESETS, VENDORS };