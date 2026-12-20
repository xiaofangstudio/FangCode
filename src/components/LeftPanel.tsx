// FangCode · 左栏：会话 / 模型 / 技能 / 智能体 / 热力图 / 设置 / 术语 / 素材
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { SKILLS, SKILL_MAP, conflictPairs } from '../core/skills';
import { SNAPSHOT_MODELS, PROVIDER_PRESETS, VENDORS, allCatalogModels, contextOfModel } from '../core/catalog';
import { switchModel, refreshBalance, pullFreeModels, ensureProvider, catalogStaleDays, syncCatalog } from '../core/models';
import { GLOSSARY, GLOSSARY_DOMAINS } from '../core/glossary';
import { PERSONA_PACKS, neutralAvatarSvg } from '../core/persona';
import { detectVendor } from '../core/catalog';
import { Icon } from './Icon';
import { SettingsPanel } from './SettingsPanel';
import { AgentsPanel } from './AgentsPanel';
import { EnginesPanel } from './EnginesPanel';
import { pickOpenCodeModel, refreshOpenCodeModels, openOpenCodeAuth, OPENCODE_PROVIDER_ID, isOpenCodeStale } from '../core/opencode';
import { HeatmapView } from './HeatmapView';
import { appConfirm } from './Dialogs';
import { proposeSelfMod } from '../core/selfmod';
import { IMAGE_PRESETS, imageProtocolLabel, type ImagePreset } from '../core/imagegen';
import type { ImageModelConfig, ImageProtocol } from '../core/types';
import { closeFullscreenFlow } from '../core/fullscreen';
import { McpPanel } from './McpPanel';
import { GitPanel } from './GitPanel';
import { XiaofangPanel } from './XiaofangPanel';
import { ConnectorsSection } from './ConnectorsSection';
import { A2APanel } from './A2APanel';
import { ToolsPanel } from './ToolsPanel';
import { StudioPanel } from './StudioPanel';
import { TerminalPanel } from './TerminalPanel';

function SessionsPanel() {
  // 只订阅会改变会话列表展示的字段摘要：流式输出只改消息与 updatedAt，不再让整个会话列表每帧重排重绘
  const listKey = useApp((s) => s.sessions.map((x) => `${x.id}\u0001${x.title}\u0001${x.pinned ? 1 : 0}\u0001${x.project}\u0001${s.runningSessionId === x.id ? 0 : x.updatedAt}`).join('\u0002'));
  const sessions = useMemo(() => useApp.getState().sessions, [listKey]);
  const activeId = useApp((s) => s.activeSessionId);
  const project = useApp((s) => s.project);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const [projFilter, setProjFilter] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const allProjects = useMemo(() => Array.from(new Set(sessions.map((x) => x.project))), [sessions]);
  const groups = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const m = new Map<string, typeof sessions>();
    for (const s of sessions) {
      if (projFilter && s.project !== projFilter) continue;
      if (kw && !`${s.title} ${s.project}`.toLowerCase().includes(kw)) continue;
      if (!m.has(s.project)) m.set(s.project, []);
      m.get(s.project)!.push(s);
    }
    const arr = Array.from(m.entries());
    for (const [, list] of arr) list.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
    arr.sort(([, la], [, lb]) => {
      const ap = la.some((x) => x.pinned) ? 1 : 0;
      const bp = lb.some((x) => x.pinned) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return Math.max(...la.map((x) => x.updatedAt)) - Math.max(...lb.map((x) => x.updatedAt));
    });
    return arr;
  }, [sessions, q, projFilter]);
  const startRename = (s: { id: string; title: string }) => { setEditing(s.id); setDraft(s.title); };
  const commitRename = (id: string) => { const t = draft.trim(); if (t) useApp.getState().renameSession(id, t); setEditing(null); setDraft(''); };
  const single = groups.length === 1 && !q.trim() && !projFilter;
  const list = (sessions_: typeof sessions) => sessions_.map((s) => (
    <div key={s.id} className={`list-item sess-item ${s.id === activeId ? 'active' : ''}`} onClick={() => { if (editing !== s.id) useApp.getState().selectSession(s.id); }} data-ui="session-item">
      <Icon name={s.pinned ? 'pin' : 'chat'} size={14} />
      {editing === s.id ? (
        <input
          className="sess-rename" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onClick={(e) => e.stopPropagation()}
          onBlur={() => commitRename(s.id)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitRename(s.id); } else if (e.key === 'Escape') { setEditing(null); } }}
        />
      ) : (
        <span className="ellipsis" onDoubleClick={(e) => { e.stopPropagation(); startRename(s); }} title="双击重命名">{s.title}</span>
      )}
      {editing !== s.id && (
        <>
          <span className="meta sess-time">{!q.trim() && new Date(s.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
          <button className={`item-act ${s.pinned ? 'on' : ''}`} data-tip={s.pinned ? '取消置顶' : '置顶会话'} data-ui="session-pin" onClick={(e) => { e.stopPropagation(); useApp.getState().togglePinSession(s.id); }}><Icon name="pin" size={12} /></button>
          <button className="item-act" data-tip="重命名" onClick={(e) => { e.stopPropagation(); startRename(s); }}><Icon name="edit" size={12} /></button>
          <button className="item-act danger" data-tip="删除会话" onClick={(e) => { e.stopPropagation(); appConfirm('删除会话', `确定删除「${s.title}」吗？此操作不可恢复，会话内的消息和审计记录将一并移除。`, () => { useApp.getState().deleteSession(s.id); useApp.getState().toast('会话已删除', 'ok'); }); }}><Icon name="trash" size={12} /></button>
        </>
      )}
    </div>
  ));
  return (
    <div className="col" style={{ gap: 4 }} data-ui="sessions-panel">
      <div className="sess-search">
        <Icon name="search" size={13} />
        <input placeholder="搜索会话" value={q} onChange={(e) => setQ(e.target.value)} data-ui="sess-search" />
        {q && <button onClick={() => setQ('')} aria-label="清除搜索"><Icon name="x" size={12} /></button>}
      </div>
      <div className="row" style={{ marginBottom: 4 }}>
        <select className="field" style={{ flex: 1, height: 28 }} value={projFilter} onChange={(e) => setProjFilter(e.target.value)} data-ui="sessions-project-filter" data-tip="按项目筛选会话（不改变当前工作区项目）">
          <option value="">全部项目</option>
          {Array.from(new Set([...allProjects, ...(projFilter ? [projFilter] : []), project])).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      {groups.length === 0 && <div className="empty" style={{ padding: '18px 8px', fontSize: 12 }}>没有匹配的会话</div>}
      {single ? list(groups[0][1]) : groups.map(([proj, list_]) => (
        <div key={proj}>
          <div className={`group-label ${collapsed[proj] ? 'collapsed' : ''}`} onClick={() => setCollapsed((p) => ({ ...p, [proj]: !p[proj] }))}>
            <Icon name="chevron-down" size={12} /><Icon name="folder" size={13} /><span className="grow">{proj}</span><span className="faint">{list_.length}</span>
          </div>
          {!collapsed[proj] && list(list_)}
        </div>
      ))}
    </div>
  );
}

function GuideBox({ title, steps, ui, open = false }: { title?: string; steps: string[]; ui: string; open?: boolean }) {
  const [opened, setOpened] = useState(open);
  return (
    <details className="guide-box" data-ui={ui} open={opened} onToggle={(e) => setOpened((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <Icon name="list" size={12} />
        <span className="guide-title">操作索引</span>
        {title && <span className="guide-sub">{title}</span>}
        <Icon name="chevron-down" size={12} />
      </summary>
      <ol className="guide-steps">
        {steps.map((s, i) => <li key={i}><span className="guide-no">{i + 1}</span><span>{s}</span></li>)}
      </ol>
    </details>
  );
}

const OPENCODE_STEPS = [
  '点「刷新目录」拉取模型：自动从 opencode.ai 读取并缓存 6 小时，无需配置。',
  '点「去 OpenCode 授权」在浏览器登录，复制页面里的 API Key。',
  '在下方「OpenCode」供应商的密钥框粘贴 Key，点「保存连接」（只需一次）。',
  '回到模型列表点任一模型即用；若提示「免费额度已用尽 429」，说明 Key 已生效但 OpenCode 免费通道受限，需订阅 Go 或换付费/其他供应商。',
];
const FREE_STEPS = [
  '准备 OpenRouter 免费 Key：到 openrouter.ai/keys 注册并创建（下方 OpenRouter 供应商已自动出现）。',
  '把 Key 粘进 OpenRouter 供应商的密钥框，点「保存连接」。',
  '点「一键拉取 OpenRouter 免费模型」刷新列表（公开目录，不消耗额度）。',
  '点击模型即可切换；免费额度限制见列表底部，超限会提示 429。',
];
const API_STEPS = [
  '准备 Base URL（OpenAI 兼容一般以 /v1 结尾）、API Key 和接口类型。',
  '点「添加自定义供应商」，填名称、Base URL、Key 并选择类型（OpenAI 兼容 / Anthropic / Ollama）。',
  '点「保存供应商」写入本地；之后在供应商卡片里改地址或密钥后点「保存连接」。',
  '点「设为当前」或在内置模型目录点模型开始对话；刷新余额可顺带测试连接。',
];

const compactCtx = (n: number): string => n >= 1000000 ? `${(n / 1000000).toFixed(n % 1000000 ? 2 : 0)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);

const IMG_PROTOCOLS: ImageProtocol[] = ['openai-images', 'gemini', 'custom-json'];
const IMG_PROTOCOLS_LABEL: Record<ImageProtocol, string> = {
  'openai-images': 'OpenAI Images 兼容',
  'gemini': 'Gemini 原生 generateContent',
  'custom-json': '自定义 JSON 接口',
};

function ImageModelsSection() {
  const models = useApp((s) => s.imageModels);
  const activeId = useApp((s) => s.activeImageModelId);
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const setModel = (id: string, patch: Partial<ImageModelConfig>) => useApp.getState().setImageModel(id, patch);
  const addPreset = (p: ImagePreset) => {
    const existing = models.find((m) => m.protocol === p.protocol && m.baseUrl.replace(/\/+$/, '') === p.baseUrl.replace(/\/+$/, ''));
    if (existing) {
      useApp.getState().setActiveImageModel(existing.id);
      useApp.getState().toast(`已存在「${existing.name}」，已切换为当前生图模型`, 'ok');
      return;
    }
    const id = `img-${p.key}-${Date.now().toString(36).slice(-4)}`;
    useApp.getState().addImageModel({
      id, name: p.name, protocol: p.protocol, baseUrl: p.baseUrl, apiKey: '', model: p.model,
      extraJson: p.extraJson ?? '', enabled: true,
    });
    useApp.getState().setActiveImageModel(id);
    useApp.getState().toast(`已添加生图预设：${p.name}，填好密钥后即可生图`, 'ok');
  };
  const removeModel = (m: ImageModelConfig) => {
    appConfirm('删除生图模型', `确定删除「${m.name}」的配置吗？密钥与额外参数会一并删除。`, () => {
      useApp.getState().removeImageModel(m.id);
      useApp.getState().toast(`已删除生图模型：${m.name}`, 'ok');
    });
  };
  return (
    <div className="img-models" data-ui="image-models-section">
      <div className="section-head-row">
        <div className="section-label">生图模型 · 透明底 API</div>
        <span className="tag">image_generate</span>
      </div>
      <div className="img-model-intro">遇到生图或图片动效任务时，LLM 会自己写提示词并调用这里的模型；默认要求透明底 PNG，返回后自动检测真实 alpha 通道。</div>
      <div className="img-preset-row" data-ui="image-model-presets">
        <span className="img-preset-label">添加预设</span>
        {IMAGE_PRESETS.map((p) => (
          <button key={p.key} type="button" className="btn small img-preset-btn" data-ui={`image-preset-${p.key}`} data-tip={p.desc} onClick={() => addPreset(p)}>
            <Icon name="plus" size={11} />{p.name}
          </button>
        ))}
      </div>
      {models.length === 0 && <div className="img-model-empty">还没有生图模型，点上面任意预设添加一个。</div>}
      {models.map((m) => {
        const active = m.id === activeId;
        return (
          <div key={m.id} className={`card sunken img-model-card${active ? ' active' : ''}`} data-ui="image-model-card" data-model-id={m.id}>
            <div className="prov-head">
              <div className="prov-id">
                <b className="prov-name" data-tip={m.name}>{m.name || '未命名生图模型'}</b>
                <span className="tag">{imageProtocolLabel(m.protocol)}</span>
                {active && <span className="tag signal">生图模型</span>}
              </div>
              <div className="prov-actions">
                {!active && <button type="button" className="btn small" data-ui="image-model-use" onClick={() => { useApp.getState().setActiveImageModel(m.id); useApp.getState().toast(`已切换生图模型：${m.name}`, 'ok'); }}>设为生图模型</button>}
                <button type="button" className="btn small icon" data-ui="image-model-remove" data-tip="删除这个生图模型配置" aria-label="删除生图模型" onClick={() => removeModel(m)}><Icon name="trash" size={12} /></button>
              </div>
            </div>
            <div className="img-model-field"><span>名称</span><input className="field" data-ui="image-model-name" value={m.name} placeholder="显示名称" onChange={(e) => setModel(m.id, { name: e.target.value })} /></div>
            <div className="img-model-field"><span>协议</span>
              <select className="field" data-ui="image-model-protocol" value={m.protocol} onChange={(e) => setModel(m.id, { protocol: e.target.value as ImageProtocol })}>
                {IMG_PROTOCOLS.map((p) => <option key={p} value={p}>{IMG_PROTOCOLS_LABEL[p]}</option>)}
              </select>
            </div>
            <div className="img-model-field"><span>模型</span><input className="field" data-ui="image-model-model" value={m.model} placeholder="gpt-image-1 / gemini-2.5-flash-image" onChange={(e) => setModel(m.id, { model: e.target.value })} /></div>
            <div className="img-model-field"><span>地址</span><input className="field" data-ui="image-model-base" value={m.baseUrl} placeholder="https://api.openai.com/v1" spellCheck={false} onChange={(e) => setModel(m.id, { baseUrl: e.target.value })} /></div>
            <div className="img-model-field"><span>密钥</span>
              <input className="field" data-ui="image-model-key" type={showKey[m.id] ? 'text' : 'password'} value={m.apiKey} placeholder={m.protocol === 'custom-json' ? '可选（Bearer）' : 'API Key'} autoComplete="off" spellCheck={false} onChange={(e) => setModel(m.id, { apiKey: e.target.value })} />
              <button type="button" className="btn small icon" data-ui="image-model-key-toggle" data-tip={showKey[m.id] ? '隐藏密钥' : '显示密钥'} aria-label="显示或隐藏密钥" onClick={() => setShowKey((s) => ({ ...s, [m.id]: !s[m.id] }))}><Icon name={showKey[m.id] ? 'eye-off' : 'eye'} size={12} /></button>
            </div>
            <details className="img-extra">
              <summary>额外 JSON 参数（透明底字段）</summary>
              <textarea className="field" data-ui="image-model-extra" rows={2} value={m.extraJson ?? ''} placeholder='{"transparent":true}' spellCheck={false} onChange={(e) => setModel(m.id, { extraJson: e.target.value })} />
              <div className="img-model-hint">合并进请求体并覆盖默认字段（不填默认 background=transparent / output_format=png，Gemini 用 responseMimeType=image/png）。支持工程字段：_omit 数组（如 ["n","background"]）删除不兼容默认字段；_headers 对象（如 {'{"x-api-key":"..."}'}）追加或覆盖请求头；其它键原样进请求体。</div>
            </details>
            {active && <div className="img-model-hint active-hint">当前生图模型：LLM 调 image_generate 时默认走它{!m.apiKey && m.protocol !== 'custom-json' ? ' · 还缺 API Key' : ''}</div>}
          </div>
        );
      })}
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
  const openModels = useApp((s) => s.opencodeModels);
  const openState = useApp((s) => s.opencodeState);
  const openError = useApp((s) => s.opencodeError);
  const [adding, setAdding] = useState(false);
  const [newP, setNewP] = useState({ name: '', baseUrl: '', apiKey: '', kind: 'openai' as 'openai' | 'anthropic' | 'ollama' });
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, { baseUrl: string; apiKey: string }>>({});
  const [savedId, setSavedId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const snapshotAt = useApp((s) => s.catalogSnapshotAt);
  const catalogModels = allCatalogModels();
  const runtimeCount = catalogModels.length - SNAPSHOT_MODELS.length;
  const stale = catalogStaleDays();
  const activeProvName = providers.find((p) => p.id === activeProviderId)?.name ?? activeProviderId;
  const openProv = providers.find((p) => p.id === OPENCODE_PROVIDER_ID);
  const openFreeCount = openModels.filter((m) => m.free).length;
  const maxContext = useApp((s) => s.settings.maxContext);
  const fastMode = useApp((s) => s.settings.fastMode);
  const modelCtx = openModels.find((m) => m.id === activeModel)?.context || contextOfModel(activeModel);

  useEffect(() => { ensureProvider('openrouter'); }, []);

  const addProvider = () => {
    if (!newP.name.trim() || !newP.baseUrl.trim()) { useApp.getState().toast('请填写供应商名称与 Base URL', 'warn'); return; }
    const id = 'p_' + Date.now().toString(36);
    useApp.setState({ providers: [...providers, { id, name: newP.name.trim(), baseUrl: newP.baseUrl.trim().replace(/\/$/, ''), apiKey: newP.apiKey.trim(), kind: newP.kind, enabled: true }] });
    setNewP({ name: '', baseUrl: '', apiKey: '', kind: 'openai' }); setAdding(false);
    useApp.getState().toast('已添加自定义供应商并保存', 'ok');
  };
  const draftOf = (p: { id: string; baseUrl: string; apiKey: string }) => drafts[p.id] ?? { baseUrl: p.baseUrl, apiKey: p.apiKey };
  const setDraft = (p: { id: string; baseUrl: string; apiKey: string }, patch: Partial<{ baseUrl: string; apiKey: string }>) => {
    setDrafts((s) => ({ ...s, [p.id]: { ...(s[p.id] ?? { baseUrl: p.baseUrl, apiKey: p.apiKey }), ...patch } }));
  };
  const isDirty = (p: { id: string; baseUrl: string; apiKey: string }) => { const d = drafts[p.id]; return !!d && (d.baseUrl !== p.baseUrl || d.apiKey !== p.apiKey); };
  const saveProvider = (p: { id: string; name: string; baseUrl: string; apiKey: string }) => {
    const d = draftOf(p);
    const baseUrl = d.baseUrl.trim().replace(/\/$/, '');
    const apiKey = d.apiKey.trim();
    useApp.getState().setProvider(p.id, { baseUrl, apiKey });
    setDrafts((s) => { const n = { ...s }; delete n[p.id]; return n; });
    setSavedId(p.id);
    window.setTimeout(() => setSavedId((cur) => (cur === p.id ? null : cur)), 1800);
    useApp.getState().toast(`已保存 ${p.name} 的 API 连接`, 'ok');
  };
  const chooseFree = (m: typeof freeModels[number]) => {
    ensureProvider('openrouter');
    const key = useApp.getState().providers.find((x) => x.id === 'openrouter')?.apiKey ?? '';
    if (!key) { useApp.getState().toast('先填写 OpenRouter API Key 并点「保存连接」', 'warn'); return; }
    switchModel('openrouter', m.id);
  };

  return (
    <div className="col models-panel" style={{ gap: 8 }} data-ui="models-panel">
      <div className="card cur-model-card">
        <div className="row" style={{ justifyContent: 'space-between', minWidth: 0 }}>
          <span className="card-title"><Icon name="model" size={14} />当前模型</span>
          <span className="tag signal cur-model-tag" data-tip={activeModel}>{activeModel}</span>
        </div>
        <div className="kv" style={{ marginTop: 6 }}><span className="k">供应商</span><span className="v ellipsis" data-tip={activeProvName}>{activeProvName}</span></div>
        <div className="kv" data-ui="models-context"><span className="k">上下文窗口</span><span className="v" data-tip={`当前上限 ${maxContext.toLocaleString()} tok · 模型窗口 ${modelCtx.toLocaleString()} tok`}>{compactCtx(maxContext)} / {compactCtx(modelCtx)} tok</span></div>
        <div className="kv"><span className="k">余额</span><span className="v" style={{ color: /欠费|-/.test(balance.amount ?? '') ? 'var(--error)' : balance.state === 'ok' ? 'var(--signal)' : balance.state === 'error' ? 'var(--error)' : 'var(--g-300)' }}>
          {balance.state === 'loading' ? '读取中…' : balance.state === 'ok' ? balance.amount : balance.state === 'idle' ? '未查询' : '不可读'}
        </span></div>
        {balance.detail && <div className="faint prov-detail" data-tip={balance.detail}>{balance.detail}</div>}
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn small" onClick={() => void refreshBalance()} data-ui="refresh-balance"><Icon name="refresh" size={12} />刷新余额</button>
          {fastMode && <span className="tag signal fast-on-tag"><Icon name="zap" size={10} />高速</span>}
        </div>
      </div>

      <ImageModelsSection />

      <ConnectorsSection />

      <div className="section-label">连接自己的 API / 供应商</div>
      <GuideBox title="自定义供应商" steps={API_STEPS} ui="provider-guide" open={false} />
      {providers.map((p) => {
        const d = draftOf(p);
        const dirty = isDirty(p);
        return (
          <div key={p.id} className="card sunken prov-card" style={{ padding: 8 }} data-ui="provider-card">
            <div className="prov-head">
              <div className="prov-id">
                <b className="prov-name" data-tip={p.name}>{p.name}</b>
                <span className="tag">{p.kind}</span>
                {p.id === activeProviderId && <span className="tag signal">使用中</span>}
              </div>
              <div className="prov-actions">
                {p.id !== activeProviderId && (
                  <button
                    className="btn small"
                    data-tip={`设为当前供应商：${p.name}`}
                    onClick={() => {
                      const fallback = p.id === OPENCODE_PROVIDER_ID
                        ? (openModels.find((m) => m.free) ?? openModels[0])?.id
                        : p.id === 'openrouter' ? freeModels[0]?.id : undefined;
                      const first = catalogModels.find((m) => m.provider === p.id) ?? (fallback ? { id: fallback } : undefined);
                      const target = p.kind === 'mock' ? 'mock-fang' : (first?.id ?? activeModel);
                      switchModel(p.id, target);
                    }}
                  >使用</button>
                )}
                {p.kind !== 'mock' && <button className="btn small ghost" onClick={() => void refreshBalance()} data-tip="读取余额"><Icon name="refresh" size={12} /></button>}
              </div>
            </div>
            {p.kind !== 'mock' && (
              <>
                <label className="prov-field">
                  <span>地址</span>
                  <input className="field" style={{ height: 26 }} value={d.baseUrl} data-tip={d.baseUrl} onChange={(e) => setDraft(p, { baseUrl: e.target.value })} placeholder="https://api.example.com/v1" spellCheck={false} />
                </label>
                <label className="prov-field">
                  <span>密钥</span>
                  <input className="field" style={{ height: 26 }} type={showKey[p.id] ? 'text' : 'password'} value={d.apiKey} onChange={(e) => setDraft(p, { apiKey: e.target.value })} placeholder={p.id === OPENCODE_PROVIDER_ID ? '粘贴 OpenCode API Key' : p.id === 'openrouter' ? '粘贴 OpenRouter API Key' : 'sk-…'} spellCheck={false} />
                  <button className="btn small icon ghost" data-tip={showKey[p.id] ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey((s) => ({ ...s, [p.id]: !s[p.id] }))}><Icon name={showKey[p.id] ? 'eye-off' : 'eye'} size={13} /></button>
                </label>
                <div className="prov-save-row">
                  <button className={`btn small ${dirty || savedId === p.id ? 'primary' : ''} ${savedId === p.id ? 'saved' : ''}`} data-ui={`save-provider-${p.id}`} disabled={!dirty && savedId !== p.id} onClick={() => saveProvider({ ...p, baseUrl: d.baseUrl, apiKey: d.apiKey })}>
                    {savedId === p.id ? <><Icon name="check" size={12} />已保存</> : '保存连接'}
                  </button>
                  {dirty ? <span className="prov-hint warn">有未保存修改</span> : (p.apiKey ? <span className="prov-hint ok">API Key 已保存</span> : <span className="prov-hint">尚未填写密钥</span>)}
                </div>
              </>
            )}
          </div>
        );
      })}
      <button className="btn small" onClick={() => setAdding(!adding)} data-ui="add-provider"><Icon name="plus" size={12} />添加自定义供应商</button>
      {adding && (
        <div className="card sunken col add-provider-form" style={{ gap: 5, padding: 8 }}>
          <input className="field" placeholder="名称（如：我的中转站）" value={newP.name} onChange={(e) => setNewP({ ...newP, name: e.target.value })} />
          <input className="field" placeholder="Base URL（OpenAI 兼容）" value={newP.baseUrl} onChange={(e) => setNewP({ ...newP, baseUrl: e.target.value })} spellCheck={false} />
          <input className="field" placeholder="API Key" type="password" value={newP.apiKey} onChange={(e) => setNewP({ ...newP, apiKey: e.target.value })} spellCheck={false} />
          <select className="field" value={newP.kind} onChange={(e) => setNewP({ ...newP, kind: e.target.value as any })}><option value="openai">OpenAI 兼容</option><option value="anthropic">Anthropic</option><option value="ollama">Ollama</option></select>
          <div className="row" style={{ gap: 4 }}>
            <button className="btn small primary" onClick={addProvider}><Icon name="check" size={12} />保存供应商</button>
            <button className="btn small ghost" onClick={() => setAdding(false)}>取消</button>
          </div>
        </div>
      )}

      <div className="section-label">OpenCode 内置目录 {isOpenCodeStale() && openModels.length > 0 && <span className="tag warn" style={{ marginLeft: 4 }}>缓存超过 6 小时</span>}</div>
      <div className="card sunken model-card" style={{ padding: 8 }} data-ui="opencode-card">
        <div className="model-card-head">
          <div className="model-card-title">
            <b className="prov-name">OpenCode Zen</b>
            {openFreeCount > 0 && <span className="tag signal">{openFreeCount} 个免费</span>}
            {openProv?.apiKey ? <span className="tag ok">已授权</span> : <span className="tag warn">待授权</span>}
          </div>
          <div className="model-card-actions">
            <button className="btn small primary" onClick={openOpenCodeAuth} data-ui="opencode-auth-btn">去 OpenCode 授权</button>
            <button className={`btn small ${openState === 'loading' ? 'loading' : ''}`} onClick={() => void refreshOpenCodeModels(true)} disabled={openState === 'loading'} data-ui="opencode-refresh"><Icon name="refresh" size={12} />{openState === 'loading' ? '刷新中' : '刷新目录'}</button>
          </div>
        </div>
        <GuideBox title="OpenCode 免费模型" steps={OPENCODE_STEPS} ui="opencode-guide" />
        {openState === 'error' && <div className="tag warn wrap-tag" style={{ marginTop: 6 }}>拉取失败：{openError ?? '网络不可达'}</div>}
        {openModels.filter((m) => m.free).slice(0, 6).map((m) => (
          <div key={m.id} className="list-item" onClick={() => pickOpenCodeModel(m.id)} data-ui="opencode-row" data-tip={m.name}>
            <span className="ellipsis">{m.name}</span>
            <span className="tag signal">免费</span>
            <span className="meta">{m.context ? Math.round(m.context / 1000) + 'k' : ''}</span>
          </div>
        ))}
        {openModels.length === 0 && openState === 'loading' && <div className="faint" style={{ fontSize: 11, marginTop: 6 }}>正在拉取模型目录…</div>}
        {openModels.length === 0 && openState !== 'loading' && <div className="faint" style={{ fontSize: 11, marginTop: 6 }}>目录为空，点「刷新目录」重试。</div>}
      </div>

      <div className="section-label">免费模型聚合</div>
      <div className="card sunken model-card" style={{ padding: 8 }} data-ui="free-card">
        <div className="model-card-head">
          <div className="model-card-title">
            <b className="prov-name">OpenRouter 免费聚合</b>
            <span className="tag">免配置目录</span>
          </div>
          <div className="model-card-actions">
            <button className={`btn small primary ${freeState.state === 'loading' ? 'loading' : ''}`} onClick={() => void pullFreeModels()} disabled={freeState.state === 'loading'} data-ui="free-pull"><Icon name="download" size={12} />{freeState.state === 'loading' ? '拉取中…' : '一键拉取免费模型'}</button>
          </div>
        </div>
        <GuideBox title="OpenRouter 免费模型" steps={FREE_STEPS} ui="free-guide" />
        {freeState.state === 'error' && <div className="tag warn wrap-tag">{freeState.message}</div>}
        {freeState.state === 'ok' && <div className="faint" style={{ fontSize: 11, marginBottom: 4 }}>{freeState.message}</div>}
        {freeModels.slice(0, 10).map((m) => (
          <div key={m.id} className="list-item" onClick={() => chooseFree(m)} data-ui="free-row" data-tip={m.name}>
            <span className="ellipsis">{m.name}</span>
            <span className="tag signal">免费</span>
            <span className="meta">{m.context ? Math.round(m.context / 1000) + 'k' : ''}</span>
          </div>
        ))}
        {freeModels.length > 0 && <div className="faint free-limit">限制：{freeModels[0].limitNote}</div>}
      </div>

      <div className="section-head-row">
        <div className="section-label">内置模型目录 {stale > 0 && <span className="tag warn" style={{ marginLeft: 4 }}>待同步 {stale} 天</span>}</div>
        <button
          className={`btn small ghost icon ${syncing ? 'loading' : ''}`}
          data-ui="catalog-sync"
          data-tip="联网同步最新模型目录（每天自动刷新）"
          disabled={syncing}
          onClick={async () => { setSyncing(true); await syncCatalog(true, true); setSyncing(false); }}
        ><Icon name="refresh" size={12} /></button>
      </div>
      <div className="catalog-list" data-ui="catalog-list">
        {catalogModels.map((m) => (
          <div key={m.id} className={`list-item catalog-row ${activeModel === m.id ? 'active' : ''}`} data-tip={`${m.name} · ${m.provider} · ${m.capabilities.filter((c) => c !== 'free' && c !== 'reasoning').slice(0, 3).join(' · ')}`} onClick={() => { ensureProvider(m.provider); switchModel(m.provider, m.id); }}>
            <span className="ellipsis">{m.name}</span>
            {m.free && <span className="tag signal">免费</span>}
            <span className="meta">{m.context >= 1000000 ? (m.context / 1000000).toFixed(m.context % 1000000 ? 1 : 0) + 'M' : Math.round(m.context / 1000) + 'k'}</span>
            {activeModel === m.id && <Icon name="check" size={12} style={{ flex: 'none', color: 'var(--signal)' }} />}
          </div>
        ))}
      </div>
      <div className="faint catalog-foot">快照 {snapshotAt} · 内置 {SNAPSHOT_MODELS.length} 个{runtimeCount > 0 ? ` + 联网 ${runtimeCount} 个` : ''} · 每日自动同步</div>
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
          <div key={k.id} className="card" style={{ padding: '8px 10px', minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              <span className="grow" style={{ cursor: 'pointer' }} onClick={() => setExpanded(expanded === k.id ? null : k.id)}>
                <b style={{ fontSize: 12.5, color: 'var(--g-050)' }}>{k.name}</b>
                <span className="faint mono" style={{ fontSize: 10.5, marginLeft: 6 }}>{k.id}</span>
              </span>
              <span className="tag">{k.tokenCost} tok</span>
              <button className={`switch ${on ? 'on' : ''}`} onClick={() => useApp.getState().toggleSkill(k.id, layer)} aria-label={`切换 ${k.name}`}><i /></button>
            </div>
            <div className="faint" style={{ fontSize: 11.5, marginTop: 3, overflowWrap: 'anywhere' }}>{k.desc}</div>
            <div className="row wrap" style={{ gap: 4, marginTop: 5 }}>
              <span className={`tag ${k.category === 'code' ? 'signal' : k.category === 'writing' ? '' : k.category === 'motion' ? 'ok' : 'warn'}`}>{{ code: '代码', writing: '写作', life: '生活', motion: '动效' }[k.category]}</span>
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
  const activeModel = useApp((s) => s.activeModel);
  const activeProviderId = useApp((s) => s.activeProviderId);
  const providers = useApp((s) => s.providers);
  const provider = providers.find((p) => p.id === activeProviderId);
  const detected = detectVendor(activeModel, provider?.name ?? '', activeProviderId);
  const pack = PERSONA_PACKS[detected] ?? PERSONA_PACKS.custom;
  const avatar = (p: typeof pack, size = 64) => (
    p.avatarFile
      ? <img src={p.avatarFile} alt={p.name} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 0%', display: 'block' }} onError={(e) => { const el = e.currentTarget; el.style.display = 'none'; el.insertAdjacentHTML('afterend', `<span style="width:${size}px;height:${size}px;display:block">${neutralAvatarSvg()}</span>`); }} />
      : <span style={{ width: '100%', height: '100%', display: 'block' }} dangerouslySetInnerHTML={{ __html: neutralAvatarSvg() }} />
  );
  return (
    <div className="col" style={{ gap: 8 }} data-ui="assets-panel">
      <div className="section-label">当前回复的 AI 人格（自动识别）</div>
      <div className="card">
        <div className="row">
          <span className="avatar-circle big persona-avatar" data-ui="persona-avatar">
            {avatar(pack)}
          </span>
          <div className="col grow" style={{ gap: 3, minWidth: 0 }}>
            <b style={{ color: 'var(--g-050)' }}>{pack.name}</b>
            <span className="faint ellipsis" style={{ fontSize: 11.5 }}>API · {provider?.name ?? activeProviderId}</span>
            <span className="faint mono ellipsis" style={{ fontSize: 10.5 }}>{activeModel}</span>
            <span className="tag signal" style={{ alignSelf: 'flex-start' }}>固定人格</span>
          </div>
        </div>
        <div style={{ fontSize: 12, marginTop: 6, lineHeight: 1.55 }}>{pack.persona}；{pack.behavior}</div>
      </div>
      <div className="faint" style={{ fontSize: 11.5, lineHeight: 1.55 }}>
        人格不是全局共用的：每条回复按它所用 API / 模型所属厂商自动匹配固定头像与人格；集群成员按各自所选模型的厂商显示。
      </div>
      <div className="section-label">厂商人格一览（固定 · 不可全局切换）</div>
      <div className="col" style={{ gap: 5 }}>
        {Object.values(PERSONA_PACKS).filter((p) => p.vendor !== 'custom').map((p) => (
          <div key={p.vendor} className={`persona-card ${p.vendor === detected ? 'cur' : ''}`} data-ui="persona-card" data-vendor={p.vendor}>
            <span className="avatar-circle persona-avatar" style={{ width: 30, height: 30, flex: 'none' }}>{avatar(p, 30)}</span>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 4 }}>
                <b style={{ fontSize: 12, color: 'var(--flat-ink)' }}>{p.name}</b>
                {p.vendor === detected && <span className="tag signal" style={{ height: 16, fontSize: 9.5 }}>当前</span>}
              </div>
              <div className="faint ellipsis" style={{ fontSize: 10.5 }}>{p.persona}</div>
            </div>
          </div>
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
  const fsOn = useApp((s) => s.fsOn);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [panel]);
  const titles: Record<string, string> = { sessions: '会话', models: '模型与供应商', skills: '专业技能', agents: '集群', engines: '引擎', heatmap: 'AI 热力图', settings: '设置', glossary: '专业术语库', assets: 'AI 人格', mcp: 'MCP 服务', git: 'Git 提交树', xiaofang: '小方', team: 'Agent Team', a2a: 'A2A 协作', tools: '工具所有权', studio: '创作工作台', terminal: '终端' };
  const onCloseFullscreen = closeFullscreenFlow;
  return (
    <>
      {fsOn && (
        <div className="fs-close-bar" data-ui="fullscreen-bar">
          <span className="fs-close-tip">全屏</span>
          <button className="fs-close-btn" data-ui="fullscreen-close" data-tip="关闭软件" aria-label="关闭软件" onClick={onCloseFullscreen}><Icon name="x" size={15} sw={2.2} /></button>
        </div>
      )}
      {panel !== 'sessions' && (
        <div className="panel-head" data-ui="left-panel-head">
          <Icon name={{ sessions: 'chat', models: 'model', skills: 'skills', agents: 'agents', engines: 'sparkles', heatmap: 'heatmap', settings: 'settings', glossary: 'glossary', assets: 'assets', mcp: 'terminal2', git: 'git-branch', xiaofang: 'circle-dot', team: 'briefcase', a2a: 'globe', tools: 'shield', studio: 'palette', terminal: 'terminal2' }[panel]} size={15} />
          <span className="grow">{titles[panel]}</span>
          <button className="btn small ghost" onClick={() => useApp.getState().setPanel('sessions')} data-tip="回到会话列表"><Icon name="x" size={13} /></button>
        </div>
      )}
      <div className="panel-scroll" ref={scrollRef}>
        {panel === 'sessions' && <SessionsPanel />}
        {panel === 'models' && <ModelsPanel />}
        {panel === 'skills' && <SkillsPanel />}
        {panel === 'agents' && <AgentsPanel />}
        {panel === 'engines' && <EnginesPanel />}
        {panel === 'heatmap' && <HeatmapView />}
        {panel === 'settings' && <SettingsPanel />}
        {panel === 'glossary' && <GlossaryPanel />}
        {panel === 'assets' && <AssetsPanel />}
        {panel === 'mcp' && <McpPanel />}
        {panel === 'git' && <GitPanel />}
        {panel === 'xiaofang' && <XiaofangPanel />}
        {panel === 'a2a' && <A2APanel />}
        {panel === 'tools' && <ToolsPanel />}
        {panel === 'studio' && <StudioPanel />}
        {panel === 'terminal' && <TerminalPanel />}
        {panel === 'team' && (
          <div className="col" style={{ gap: 8 }} data-ui="team-side-hint">
            <div className="faint" style={{ fontSize: 11.5, lineHeight: 1.6 }}>Agent Team 已在主区域打开为独立工作台：团队名册、集群并跑、协作动态和管理入口都在那里。</div>
            <button className="btn small primary" onClick={() => { useApp.getState().setLayout({ leftVisible: false }); }}><Icon name="briefcase" size={12} />回到 Agent Team 工作台</button>
          </div>
        )}
      </div>
    </>
  );
}

export { PROVIDER_PRESETS, VENDORS };