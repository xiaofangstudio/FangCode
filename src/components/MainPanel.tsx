// FangCode · 主区：会话流、思考状态、工具卡片、提问卡片、输入区
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useApp, uid } from '../core/store';
import { sendMessage, stop, isRunning, resolveSkills, regenerate, deleteTurn, deleteMessage, rewindTo, insertQueueNow, sendWithInterrupt } from '../core/engine';
import { DotField } from './DotField';
import { DayHeatmap } from './DayHeatmap';
import { fmtDue } from '../core/scheduler';
import { SKILLS, SKILL_MAP } from '../core/skills';
import { SNAPSHOT_MODELS, allCatalogModels, detectVendor, VENDORS } from '../core/catalog';
import { PERSONA_PACKS, neutralAvatarSvg } from '../core/persona';
import { switchModel } from '../core/models';
import { pickOpenCodeModel, refreshOpenCodeModels, isOpenCodeStale, OPENCODE_PROVIDER_ID } from '../core/opencode';
import { ingestFiles, attachFromDragPayload } from '../core/attachments';
import { readDragPayload } from '../core/workspace';
import { baseName } from '../core/localfs';
import { openLocalFolderAsWorkspace, leaveWorkspaceProject } from '../core/project';
import { FileChip, extractFilePaths } from './FileChip';
import { AppLogo, Icon } from './Icon';
import { Markdown } from './Markdown';
import { ThinkingLive, ThinkingDone, VARIANT_LABELS } from './Thinking';
import { ToolCard } from './ToolCard';
import { AskCard } from './AskCard';
import { appConfirm } from './Dialogs';
import { XiaofangPanel } from './XiaofangPanel';
import { TeamHub } from './TeamHub';
import { compactSessionMessagesAI, effectiveContextTokens, sessionContextBudget } from '../core/context';
import { startBestVoice, type VoiceStop } from '../core/voice';
import { advanceDictationAnchor, anchorFromTextarea, composeDictation, joinSpoken, type CaretRange, type DictationAnchor } from '../core/dictation';

const SUGGESTIONS = ['把主按钮颜色改一下', '把右栏收起来', '看热力图', '帮我选一个风格', '审查一下代码', '跑一下测试'];

export function LLMHeader({ mode = 'inline' }: { mode?: 'dock' | 'inline' | 'effort' }) {
  const isDock = mode === 'dock';
  const isEffort = mode === 'effort';
  const activeModel = useApp((s) => s.activeModel);
  const activeProviderId = useApp((s) => s.activeProviderId);
  const providers = useApp((s) => s.providers);
  const freeModels = useApp((s) => s.freeModels);
  const openModels = useApp((s) => s.opencodeModels);
  const openState = useApp((s) => s.opencodeState);
  const openError = useApp((s) => s.opencodeError);
  const catalogAt = useApp((s) => s.catalogSnapshotAt);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const o = () => setOpen(true);
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    window.addEventListener('fc:model-picker', o);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); window.removeEventListener('fc:model-picker', o); };
  }, []);
  useEffect(() => { if (!open) setQuery(''); }, [open]);
  const toggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next && isOpenCodeStale()) void refreshOpenCodeModels(false);
  };
  const provider = providers.find((p) => p.id === activeProviderId);
  const openProvider = providers.find((p) => p.id === OPENCODE_PROVIDER_ID);
  const hasOpenKey = !!openProvider?.apiKey;
  const catalogModels = allCatalogModels();
  const activeModelLabel = openModels.find((m) => m.id === activeModel)?.name ?? catalogModels.find((m) => m.id === activeModel)?.name ?? activeModel;
  const openFree = openModels.filter((m) => m.free);
  const openPaid = openModels.filter((m) => !m.free);
  const grouped = useMemo(() => {
    const map = new Map<string, typeof SNAPSHOT_MODELS>();
    for (const m of allCatalogModels()) { if (!map.has(m.provider)) map.set(m.provider, []); map.get(m.provider)!.push(m); }
    return Array.from(map.entries());
  }, [catalogAt]);
  const q = query.trim().toLowerCase();
  const hit = (name: string, id: string, extra = '') => !q || `${name} ${id} ${extra}`.toLowerCase().includes(q);
  const providerName = (pid: string) => providers.find((p) => p.id === pid)?.name ?? ({ openrouter: 'OpenRouter 免费', opencode: 'OpenCode', google: 'Google Gemini', volc: '火山引擎（豆包）' } as Record<string, string>)[pid] ?? pid;
  const searchHits: { key: string; id: string; name: string; pid: string; pname: string; context: number; free?: boolean; source: 'opencode' | 'catalog' | 'openrouter' }[] = [];
  if (q) {
    const seen = new Set<string>();
    const add = (h: typeof searchHits[number]) => { if (!seen.has(h.key)) { seen.add(h.key); searchHits.push(h); } };
    for (const m of openModels) if (hit(m.name, m.id, 'opencode')) add({ key: `oc:${m.id}`, id: m.id, name: m.name, pid: 'opencode', pname: 'OpenCode', context: m.context, free: m.free, source: 'opencode' });
    for (const [pid, list] of grouped) for (const m of list) if (hit(m.name, m.id, providerName(pid))) add({ key: `cat:${pid}:${m.id}`, id: m.id, name: m.name, pid, pname: providerName(pid), context: m.context, free: m.free, source: 'catalog' });
    for (const m of freeModels) if (hit(m.name, m.id, 'openrouter')) add({ key: `or:${m.id}`, id: m.id, name: m.name, pid: 'openrouter', pname: 'OpenRouter 免费', context: m.context, free: true, source: 'openrouter' });
  }
  const chooseHit = (h: typeof searchHits[number]) => {
    if (h.source === 'opencode') pickOpenCodeModel(h.id);
    else switchModel(h.pid, h.id);
    setOpen(false);
  };
  return (
    <div ref={boxRef} className={isEffort ? 'model-dock-effort' : isDock ? 'model-dock' : 'model-dock-inline'} style={isEffort ? undefined : { position: 'relative' }}>
      {isEffort ? (
        <button type="button" className={`effort-model-btn ${open ? 'open' : ''}`} onClick={toggleOpen} data-tip={`选择模型 · 当前 ${activeModelLabel}`} data-ui="effort-model-picker" aria-haspopup="menu" aria-expanded={open}>
          <span className="effort-model-name">{activeModelLabel}</span>
          <Icon name="chevron-right" size={14} sw={1.8} />
        </button>
      ) : isDock ? (
        <button className={`cx-pill model-pill ${open ? 'open' : ''}`} onClick={toggleOpen} data-tip={`切换模型 · 当前 ${activeModelLabel}`} data-ui="model-switch">
          <Icon name="model" size={13} />
          <span className="model-pill-name">{activeModelLabel}</span>
          <Icon name="chevron-down" size={12} className="cx-caret" />
        </button>
      ) : (
        <button className="btn small" onClick={toggleOpen} data-tip="切换模型（会话保留）" data-ui="model-switch">
          <Icon name="model" size={14} />
          <span style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis' }}>{activeModelLabel}</span>
          <span className="faint">{provider?.kind === 'mock' ? '模拟' : ''}</span>
          <Icon name="chevron-down" size={12} />
        </button>
      )}
      {open && (
        <div className={`popover model-pop ${isEffort ? 'model-pop-effort' : isDock ? 'model-pop-dock' : 'model-pop-top'}`} data-ui="model-popover">
          <div className="model-pop-head">
            <div className="model-pop-row">
              <span className="model-pop-title">切换模型</span>
              <span className="model-pop-sub">点一下即切换 · 会话保留</span>
            </div>
            <div className="model-search-box">
              <Icon name="search" size={13} />
              <input className="model-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索模型 / 供应商 / ID…" spellCheck={false} autoFocus={isDock || isEffort} />
              {query && <button className="model-search-clear" onClick={() => setQuery('')} aria-label="清空搜索"><Icon name="x" size={11} /></button>}
            </div>
          </div>
          <div className="model-pop-body">
            {q ? (
              <>
                <div className="section-label" style={{ margin: '4px 2px 4px' }}>搜索结果 · {searchHits.length}</div>
                {searchHits.length === 0 && <div className="faint" style={{ fontSize: 11.5, padding: '8px 4px' }}>没有匹配的模型，试试模型名或供应商名。</div>}
                {searchHits.slice(0, 60).map((h) => (
                  <button key={h.key} className="menu-item" onClick={() => chooseHit(h)} data-ui="model-search-row">
                    <span className="grow">{h.name}</span>
                    <span className="model-row-prov">{h.pname}</span>
                    {h.free && <span className="tag signal">免费</span>}
                    {activeModel === h.id && <Icon name="check" size={13} />}
                  </button>
                ))}
              </>
            ) : (
              <>
                <div className="row" style={{ justifyContent: 'space-between', margin: '2px 2px 4px' }}>
                  <span className="section-label" style={{ margin: 0 }}>OpenCode · 直连 {openFree.length > 0 && <span className="tag signal" style={{ marginLeft: 4 }}>{openFree.length} 个免费</span>}</span>
                  <span className="row" style={{ gap: 4 }}>
                    {!hasOpenKey && <button className="btn small primary" data-ui="opencode-auth" onClick={() => { useApp.getState().setPanel('models'); setOpen(false); }}>授权</button>}
                    <button className="btn small ghost" data-tip="刷新目录" onClick={() => void refreshOpenCodeModels(true)} disabled={openState === 'loading'}><Icon name="refresh" size={12} /></button>
                  </span>
                </div>
                {openState === 'loading' && openModels.length === 0 && <div className="faint" style={{ fontSize: 11, padding: '4px 2px' }}>正在拉取 OpenCode 模型目录…</div>}
                {openState === 'error' && <div className="tag warn" style={{ whiteSpace: 'normal', height: 'auto', padding: '4px 6px', marginBottom: 4 }}>目录拉取失败：{openError ?? '网络不可达'}</div>}
                {openFree.map((m) => (
                  <button key={m.id} className="menu-item" onClick={() => { pickOpenCodeModel(m.id); setOpen(false); }} data-ui="opencode-model">
                    <span className="grow">{m.name}</span>
                    {m.context > 0 && <span className="faint" style={{ fontSize: 11 }}>{Math.round(m.context / 1000) + 'k'}</span>}
                    <span className="tag signal">免费</span>
                    {activeModel === m.id && <Icon name="check" size={13} />}
                  </button>
                ))}
                {openPaid.length > 0 && (
                  <details style={{ marginTop: 2 }}>
                    <summary className="faint" style={{ fontSize: 11, cursor: 'pointer', padding: '4px 2px' }}>付费模型（{openPaid.length}）</summary>
                    {openPaid.map((m) => (
                      <button key={m.id} className="menu-item" onClick={() => { pickOpenCodeModel(m.id); setOpen(false); }}>
                        <span className="grow">{m.name}</span>
                        {m.context > 0 && <span className="faint" style={{ fontSize: 11 }}>{Math.round(m.context / 1000) + 'k'}</span>}
                        {activeModel === m.id && <Icon name="check" size={13} />}
                      </button>
                    ))}
                  </details>
                )}
                {!hasOpenKey && openFree.length > 0 && (
                  <div className="faint" style={{ fontSize: 11, padding: '4px 2px 6px', lineHeight: 1.5 }}>首次选免费模型会跳到模型面板，点“去 OpenCode 授权”登录后把 Key 粘到 OpenCode 供应商即可。</div>
                )}
                <div className="menu-sep" />
                {grouped.map(([pid, list]) => (
                  <div key={pid}>
                    <div className="section-label" style={{ margin: '8px 2px 4px' }}>{providerName(pid)}</div>
                    {list.map((m) => (
                      <button key={m.id} className="menu-item" onClick={() => { switchModel(pid, m.id); setOpen(false); }}>
                        <span className="grow">{m.name}</span>
                        <span className="faint" style={{ fontSize: 11 }}>{(m.context / 1000) + 'k'}</span>
                        {m.free && <span className="tag signal">免费</span>}
                        {activeModel === m.id && <Icon name="check" size={13} />}
                      </button>
                    ))}
                  </div>
                ))}
                {freeModels.length > 0 && (
                  <div>
                    <div className="section-label" style={{ margin: '8px 2px 4px' }}>OpenRouter 免费（已拉取）</div>
                    {freeModels.slice(0, 12).map((m) => (
                      <button key={m.id} className="menu-item" onClick={() => { switchModel('openrouter', m.id); setOpen(false); }}>
                        <span className="grow">{m.name}</span>
                        <span className="tag signal">免费</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="menu-sep" />
                <button className="menu-item" onClick={() => { useApp.getState().setPanel('models'); setOpen(false); }}>
                  <Icon name="model" size={14} />打开模型面板（目录 / 免费聚合 / 供应商）
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Ultra 档金色热力图：有机热斑 + 空洞（非网格），整片沿同一方向从左向右缓慢漂移，不随机跳点 */
function UltraHeat({ active }: { active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!active) return;
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const STOPS: [number, number, number, number][] = [
      [0, 46, 28, 10],
      [0.18, 96, 54, 10],
      [0.4, 166, 94, 12],
      [0.6, 228, 144, 24],
      [0.8, 255, 198, 62],
      [1, 255, 246, 202],
    ];
    const heat = (v: number): [number, number, number] => {
      let i = 1; while (i < STOPS.length - 1 && v > STOPS[i][0]) i++;
      const a = STOPS[i - 1], b = STOPS[i];
      const k = Math.max(0, Math.min(1, (v - a[0]) / Math.max(0.0001, b[0] - a[0])));
      return [
        Math.round(a[1] + (b[1] - a[1]) * k),
        Math.round(a[2] + (b[2] - a[2]) * k),
        Math.round(a[3] + (b[3] - a[3]) * k),
      ];
    };
    // 固定种子热斑：每个热斑是一条有宽度/高度的椭圆热源，错开相位、统一向右漂移；中间自然留有空的暗区
    const blobs: { lane: number; rx: number; ry: number; amp: number; phase: number; wob: number; wph: number; v: number }[] = [
      { lane: 0.36, rx: 0.090, ry: 0.42, amp: 1.08, phase: 0.02, wob: 0.10, wph: 0.4, v: 1.0 },
      { lane: 0.72, rx: 0.074, ry: 0.34, amp: 0.84, phase: 0.12, wob: 0.08, wph: 1.7, v: 0.96 },
      { lane: 0.20, rx: 0.058, ry: 0.27, amp: 0.66, phase: 0.24, wob: 0.12, wph: 2.6, v: 1.04 },
      { lane: 0.58, rx: 0.108, ry: 0.46, amp: 1.04, phase: 0.36, wob: 0.14, wph: 0.9, v: 0.98 },
      { lane: 0.82, rx: 0.064, ry: 0.30, amp: 0.76, phase: 0.47, wob: 0.09, wph: 3.4, v: 1.02 },
      { lane: 0.38, rx: 0.052, ry: 0.24, amp: 0.58, phase: 0.58, wob: 0.15, wph: 1.1, v: 0.94 },
      { lane: 0.62, rx: 0.086, ry: 0.38, amp: 0.92, phase: 0.69, wob: 0.11, wph: 2.2, v: 1.0 },
      { lane: 0.24, rx: 0.070, ry: 0.32, amp: 0.78, phase: 0.80, wob: 0.13, wph: 4.1, v: 0.97 },
      { lane: 0.76, rx: 0.098, ry: 0.40, amp: 0.98, phase: 0.90, wob: 0.09, wph: 0.6, v: 1.03 },
    ];
    let img: ImageData | null = null;
    const smooth = (a: number, b: number, x: number) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
    const paint = (timeMs: number) => {
      const rect = cv.getBoundingClientRect();
      // 低分辨率场（半尺寸 / 2px 采样）再让 CSS 平滑放大：廉价但足够柔和的连续热图
      const W = Math.max(72, Math.round(rect.width / 2)), H = Math.max(14, Math.round(rect.height / 2));
      if (rect.width < 8 || rect.height < 8) return;
      if (cv.width !== W || cv.height !== H || !img) { cv.width = W; cv.height = H; img = ctx.createImageData(W, H); }
      const data = img.data;
      const t = reduce ? 0 : timeMs / 1000;
      for (let j = 0; j < H; j++) {
        const ny = (j + 0.5) / H;
        for (let i = 0; i < W; i++) {
          const nx = (i + 0.5) / W;
          // 轻度域扭曲：让热斑轮廓不是规整椭圆
          const wx = nx + 0.030 * Math.sin(ny * 7.3 + 1.2) + 0.016 * Math.sin(ny * 13.1 + t * 0.22);
          const wy = ny + 0.085 * Math.sin(nx * 8.2 + t * 0.18) + 0.035 * Math.sin(nx * 17.0 - 0.7);
          let f = 0;
          for (let b = 0; b < blobs.length; b++) {
            const bl = blobs[b];
            let p = bl.phase + t * 0.05 * bl.v;
            p -= Math.floor(p);
            const bx = -0.16 + 1.32 * p;
            const dx = (wx - bx) / bl.rx;
            if (dx > 2.4 || dx < -2.4) continue;
            const lane = bl.lane + bl.wob * Math.sin(p * 6.283 + bl.wph);
            const dy = (wy - lane) / bl.ry;
            f += bl.amp * Math.exp(-(dx * dx + dy * dy));
          }
          // 边缘淡入淡出，热斑从左边进入、从右边离开，无跳点
          f *= smooth(0, 0.10, nx) * smooth(0, 0.10, 1 - nx);
          // 连续扰动：热脊把相邻热斑连成不规则岛，并留出暗空洞
          f += 0.10 * Math.sin(nx * 21 - ny * 6 + t * 0.4) * Math.sin(ny * 9 + 1.3) * smooth(0.08, 0.25, nx) * smooth(0.08, 0.25, 1 - nx);
          let v = (f - 0.30) / 0.86;
          v = v <= 0 ? 0 : v >= 1 ? 1 : v;
          v = v * v * (3 - 2 * v);
          const [r, g, bl2] = heat(v);
          const k = (j * W + i) * 4;
          data[k] = r; data[k + 1] = g; data[k + 2] = bl2; data[k + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    };
    paint(performance.now());
    if (reduce) return;
    const timer = window.setInterval(() => paint(performance.now()), 50);
    return () => window.clearInterval(timer);
  }, [active]);
  return <canvas ref={ref} className="ultra-heat-canvas" aria-hidden="true" />;
}

const CtxMeter = React.memo(function CtxMeter({ budget, trigger, onCompress }: { budget: number; trigger: number; onCompress: () => void }) {
  const ctxUsed = useApp((s) => {
    const sess = s.sessions.find((x) => x.id === s.activeSessionId);
    return sess ? effectiveContextTokens(sess) : 0;
  });
  const ctxCompacted = useApp((s) => s.sessions.find((x) => x.id === s.activeSessionId)?.contextCompactedCount ?? 0);
  const ctxPct = Math.max(0, Math.min(999, Math.round((ctxUsed / Math.max(1, budget)) * 100)));
  return (
    <div
      className={`ctx-meter ${ctxPct >= 100 ? 'over' : ctxPct >= 80 ? 'warn' : ''}`}
      data-ui="ctx-meter"
      role="button"
      tabIndex={0}
      onClick={() => void onCompress()}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void onCompress(); } }}
      data-tip={`上下文已用约 ${ctxUsed.toLocaleString()} / ${budget.toLocaleString()} tok（${ctxPct}%）· 剩余约 ${Math.max(0, budget - ctxUsed).toLocaleString()} tok · 达到 ${trigger.toLocaleString()} tok（${Math.round((trigger / Math.max(1, budget)) * 100)}%）自动用 /compress 总结为一句话${ctxCompacted ? ` · 已压缩 ${ctxCompacted} 条旧消息` : ''} · 点击立即压缩`}
      aria-label={`上下文占用 ${ctxPct}%，点击立即压缩`}
    >
      <span className="ctx-ring" style={{ ['--p' as any]: `${Math.min(100, ctxPct)}%` }} />
      <span className="ctx-label">ctx {ctxPct}%</span>
    </div>
  );
});

function ComposerImpl() {
  const [text, setText] = useState('');
  const taRef = useRef<HTMLTextAreaElement>(null);
  const histRef = useRef<{ idx: number; draft: string }>({ idx: -1, draft: '' });
  const sentHistory = () => {
    const st = useApp.getState();
    const sess = st.sessions.find((x) => x.id === st.activeSessionId);
    if (!sess) return [];
    return sess.messages.filter((m) => m.role === 'user' && m.content && m.content.trim()).map((m) => m.content);
  };
  const running = useApp((s) => s.runningSessionId !== null);
  const attachments = useApp((s) => s.attachments);
  const queue = useApp((s) => s.queue);
  const schedules = useApp((s) => s.schedules);
  const activeSessionId = useApp((s) => s.activeSessionId);
  const queued = queue.filter((q) => q.status === 'queued' && (q.sessionId ?? activeSessionId) === activeSessionId);
  const mySchedules = schedules.filter((t) => t.enabled && (!t.sessionId || t.sessionId === activeSessionId));
  const settings = useApp((s) => s.settings);
  const skills = useApp((s) => s.skillGlobal);
  const skillProject = useApp((s) => s.skillProject[s.project]);
  const skillSession = useApp((s) => s.skillSession[s.activeSessionId]);
  const activeSkills = useMemo(() => { void skills; void skillProject; void skillSession; return resolveSkills(); }, [skills, skillProject, skillSession]);
  const [skillPop, setSkillPop] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const effortRef = useRef<HTMLDivElement>(null);
  const workspaceRoot = useApp((s) => s.workspaceRoot);
  const projectName = useApp((s) => s.project);
  const accessPermission = useApp((s) => s.settings.accessPermission);
  const ctxBudget = sessionContextBudget(settings);
  const ctxTrigger = Math.floor(ctxBudget * Math.min(0.95, Math.max(0.3, Number(settings.compressThreshold) || 0.8)));
  const compressingRef = useRef(false);
  const compressNow = async () => {
    if (isRunning()) { useApp.getState().toast('正在执行，先停止再压缩', 'warn'); return; }
    if (compressingRef.current) return;
    const st = useApp.getState();
    const sess = st.sessions.find((x) => x.id === st.activeSessionId);
    if (!sess) return;
    compressingRef.current = true;
    try {
      st.toast('正在执行 /compress：AI 正在把过往对话总结为一句话…', 'info');
      const r = await compactSessionMessagesAI(sess, st.settings, { force: true, quiet: true });
      if (!r.changed) { st.toast('当前消息还少，无需压缩', 'info'); return; }
      st.updateSession(sess.id, { contextSummary: r.summary, contextCompactedCount: r.compactedCount, contextCompactedAt: Date.now(), contextCompactedTokens: r.afterTokens });
      st.pushAudit({ kind: 'session', actor: '用户', summary: `手动 /compress${r.usedAI ? ' AI ' : ''}压缩上下文：${r.count} 条旧消息→一句话摘要（约 ${r.beforeTokens}→${r.afterTokens} tok）` });
      st.toast(`已${r.usedAI ? '用 AI ' : '用本地规则'}把 ${r.count} 条旧消息总结为一句话：约 ${r.beforeTokens.toLocaleString()} → ${r.afterTokens.toLocaleString()} tok`, 'ok');
    } finally {
      compressingRef.current = false;
    }
  };
  const [accessOpen, setAccessOpen] = useState(false);
  const accessRef = useRef<HTMLDivElement>(null);
  const [projBusy, setProjBusy] = useState(false);
  const ACCESS_OPTS = [
    { id: 'readonly', label: '只读访问', desc: '只能读取文件和内置技能资源；禁止写入、执行命令和自改', icon: 'lock' },
    { id: 'ask', label: '询问后修改', desc: '每次写入文件、执行命令、释放技能或自改前弹窗确认', icon: 'shield' },
    { id: 'full', label: '完全访问', desc: '直接写入项目、执行白名单命令与释放内置技能文件，不再逐次确认', icon: 'unlock' },
  ] as const;
  const currentAccess = ACCESS_OPTS.find((x) => x.id === accessPermission) ?? ACCESS_OPTS[1];
  const chooseProject = async () => {
    if (projBusy) return;
    setProjBusy(true);
    try { await openLocalFolderAsWorkspace(); } finally { setProjBusy(false); }
  };
  const effortTrackRef = useRef<HTMLDivElement>(null);
  const effortDragging = useRef(false);
  const [dragPct, setDragPct] = useState<number | null>(null);
  const [effortDraggingUi, setEffortDraggingUi] = useState(false);
  const [slashIdx, setSlashIdx] = useState(0);
  const vaultFiles = useApp((s) => s.vaultFiles);
  const [mentionIdx, setMentionIdx] = useState(0);
  const mentionMatch = /(?:^|\s)@([^\s@]*)$/.exec(text);
  const mentionList = mentionMatch && !running ? Object.keys(vaultFiles).filter((p) => p.toLowerCase().includes(mentionMatch[1].toLowerCase())).slice(0, 8) : [];
  const applyMention = (path: string) => {
    setText((t) => t.replace(/(?:^|\s)@[^\s@]*$/, (m) => (m.startsWith(' ') ? ' ' : '') + '@' + path + ' '));
    setMentionIdx(0);
    requestAnimationFrame(() => taRef.current?.focus());
  };
  const slashMatch = /^\/(\S*)$/.exec(text);
  const CMDS: [string, string, string, () => void][] = [
    ['new', '新会话', 'Ctrl N', () => useApp.getState().newSession()],
    ['clear', '清空当前会话', '', () => { if (isRunning()) { useApp.getState().toast('正在执行，先停止再清空', 'warn'); return; } const s = useApp.getState(); s.updateSession(s.activeSessionId, { messages: [], todos: [], contextSummary: undefined, contextCompactedCount: 0, contextCompactedAt: undefined, contextCompactedTokens: undefined }); }],
    ['model', '切换模型', '', () => { setEffortOpen(true); window.setTimeout(() => window.dispatchEvent(new Event('fc:model-picker')), 80); }],
    ['settings', '打开设置', '', () => { const s = useApp.getState(); s.setPanel('settings'); s.setLayout({ leftVisible: true }); }],
    ['stop', '停止当前任务', 'Esc', () => stop()],
    ['compress', '压缩上下文：AI 把过往对话自动总结为一句话', '', () => { void compressNow(); }],
  ];
  const slashList = slashMatch ? CMDS.filter(([id]) => id.startsWith(slashMatch[1].toLowerCase())) : [];
  const runCmd = (id: string, fn: () => void) => { setText(''); setSlashIdx(0); fn(); void id; };
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (effortRef.current && !effortRef.current.contains(e.target as Node)) setEffortOpen(false);
      if (accessRef.current && !accessRef.current.contains(e.target as Node)) setAccessOpen(false);
    };
    const fill = (e: Event) => {
      const t = (e as CustomEvent).detail?.text ?? '';
      setText(t);
      requestAnimationFrame(() => {
        const el = taRef.current; if (!el) return;
        el.focus(); el.setSelectionRange(t.length, t.length);
      });
    };
    const focus = () => requestAnimationFrame(() => taRef.current?.focus());
    document.addEventListener('mousedown', h);
    window.addEventListener('fc:composer-fill', fill);
    window.addEventListener('fc:composer-focus', focus);
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('fc:composer-fill', fill); window.removeEventListener('fc:composer-focus', focus); };
  }, []);
  const TIERS = [['minimal', '轻度'], ['standard', '中'], ['deep', '高'], ['unlimited', '极高'], ['max', '最高'], ['ultra', 'Ultra']] as const;
  const tierIdx = Math.max(0, TIERS.findIndex((t) => t[0] === settings.thinkingTier));
  const setTier = (id: typeof TIERS[number][0]) => {
    useApp.getState().setSettings({ thinkingTier: id, autoTier: false });
  };
  const isUltra = settings.thinkingTier === 'ultra';
  const effortPct = tierIdx / (TIERS.length - 1);
  const shownPct = dragPct ?? effortPct;
  const effortPos = `calc(16px + (100% - 32px) * ${shownPct})`;
  // 填充/高光要铺到拇指外缘，否则最右端（或最左端）会露出一截未填充的轨道
  const effortFill = `calc(32px + (100% - 32px) * ${shownPct})`;
  const effortPctFromX = (clientX: number): number => {
    const el = effortTrackRef.current; if (!el) return effortPct;
    const r = el.getBoundingClientRect();
    const pad = 16;
    const usable = Math.max(1, r.width - pad * 2);
    return Math.max(0, Math.min(1, (clientX - r.left - pad) / usable));
  };
  const effortApplyX = (clientX: number) => {
    const pct = effortPctFromX(clientX);
    setDragPct(pct);
    const id = TIERS[Math.round(pct * (TIERS.length - 1))][0];
    if (id !== settings.thinkingTier) setTier(id);
  };
  const endEffortDrag = (e: React.PointerEvent) => {
    if (!effortDragging.current) return;
    effortDragging.current = false;
    setEffortDraggingUi(false);
    setDragPct(null);
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  const effortKey = (e: React.KeyboardEvent) => {
    setDragPct(null);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); if (tierIdx > 0) setTier(TIERS[tierIdx - 1][0]); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); if (tierIdx < TIERS.length - 1) setTier(TIERS[tierIdx + 1][0]); }
    else if (e.key === 'Home') { e.preventDefault(); setTier(TIERS[0][0]); }
    else if (e.key === 'End') { e.preventDefault(); setTier(TIERS[TIERS.length - 1][0]); }
  };
    const skillList = SKILLS.filter((k) => activeSkills.has(k.id));
  const totalCost = skillList.reduce((n, k) => n + k.tokenCost, 0);
  const fileRef = useRef<HTMLInputElement>(null);
  // 输入框高度：默认随内容自适应；只有手动拖过手柄才抬高下限（不跨重启持久化，避免旧固定高度卡住自动拉长）
  const inputCap = () => Math.max(132, Math.min(360, Math.round(window.innerHeight * 0.42)));
  const [inputH, setInputH] = useState<number>(0);
  const resizeRef = useRef<{ sy: number; sh: number } | null>(null);
  const [payloadOver, setPayloadOver] = useState(false);
  const [listening, setListening] = useState(false);
  const listeningRef = useRef(false);
  const voiceAnchorRef = useRef<DictationAnchor | null>(null);
  const voiceFinalRef = useRef('');
  const voiceSegRef = useRef('');
  const voiceSessionRef = useRef(0);
  const nativeVoiceStopRef = useRef<VoiceStop | null>(null);
  const stopVoiceFnRef = useRef<() => void>(() => {});
  const holdTimerRef = useRef<number | null>(null);
  const holdActiveRef = useRef(false);
  const caretRef = useRef<CaretRange | null>(null);
  useEffect(() => () => {
    voiceSessionRef.current += 1;
    listeningRef.current = false;
    if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
    holdActiveRef.current = false;
    try { nativeVoiceStopRef.current?.cancel?.(); } catch { /* ignore */ }
    nativeVoiceStopRef.current = null;
  }, []);
  useEffect(() => {
    // 长按空格在输入框外松开也要能截断采集
    const onWinKeyUp = (e: KeyboardEvent) => {
      if ((e.code !== 'Space' && e.key !== ' ') || !holdActiveRef.current) return;
      holdActiveRef.current = false;
      stopVoiceFnRef.current();
    };
    window.addEventListener('keyup', onWinKeyUp);
    return () => window.removeEventListener('keyup', onWinKeyUp);
  }, []);
  // 清掉旧版持久化的固定高度，避免历史拖拽值把输入框卡死在一行
  useEffect(() => { try { localStorage.removeItem('fangcode:input-h'); } catch { /* ignore */ } }, []);

  // 多行自适应拉长 + 到上限后内部滚动；拉长时对话区同步上移并贴住底部，避免最新文字被挡
  useLayoutEffect(() => {
    const el = taRef.current;
    if (!el) return;
    const conv = document.querySelector('.conv') as HTMLElement | null;
    const wasNearBottom = !!conv && conv.scrollHeight - conv.scrollTop - conv.clientHeight < 120;
    const cap = inputCap();
    const floor = inputH > 0 ? Math.min(inputH, cap) : 28;
    el.style.height = 'auto';
    const contentH = Math.max(28, el.scrollHeight);
    const next = Math.min(cap, Math.max(floor, contentH));
    el.style.height = `${next}px`;
    el.style.overflowY = contentH > next + 1 ? 'auto' : 'hidden';
    if (conv && wasNearBottom) {
      const raf = requestAnimationFrame(() => {
        const c = document.querySelector('.conv') as HTMLElement | null;
        if (c) c.scrollTop = c.scrollHeight;
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [text, inputH]);

  const gripDown = (e: React.PointerEvent) => {
    resizeRef.current = { sy: e.clientY, sh: inputH || taRef.current?.offsetHeight || 30 };
    setInputH(resizeRef.current.sh);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const gripMove = (e: React.PointerEvent) => {
    const d = resizeRef.current;
    if (!d) return;
    const h = Math.max(28, Math.min(inputCap(), d.sh + (d.sy - e.clientY)));
    setInputH(h);
  };
  const gripUp = () => { resizeRef.current = null; };
  const resetInputH = () => setInputH(0);

  const onComposerDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types ?? []);
    if (types.includes('Files') || types.includes('application/x-fangcode-item') || types.includes('text/plain')) {
      e.preventDefault();
      e.stopPropagation();
      if (!payloadOver) setPayloadOver(true);
    }
  };
  const onComposerDrop = async (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setPayloadOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) { await addFiles(files); return; }
    const p = readDragPayload(e.dataTransfer);
    if (!p) return;
    try {
      const att = await attachFromDragPayload(p);
      useApp.setState({ attachments: [...useApp.getState().attachments, att] });
      useApp.getState().toast(`已加入附件：${att.name}`, 'ok');
    } catch (err) {
      useApp.getState().toast(err instanceof Error ? err.message : '无法读取拖入的内容', 'warn');
    }
  };

  const submit = (mode: 'auto' | 'interrupt' = 'auto') => {
    const t = text.trim();
    histRef.current = { idx: -1, draft: '' };
    if (listeningRef.current || nativeVoiceStopRef.current) cancelVoice();
    if (running) {
      if (!t) return;
      // 运行中回车 = 排队（逐条发送）；Alt+Enter = 立刻插队
      if (mode === 'interrupt') {
        setText('');
        void sendWithInterrupt(t);
        useApp.getState().toast('已打断当前任务，立刻发送这条', 'info');
        return;
      }
      useApp.getState().enqueue(t, useApp.getState().activeModel, useApp.getState().activeSessionId);
      setText('');
      useApp.getState().toast(`已排队第 ${useApp.getState().queue.filter((q) => q.status === 'queued').length} 条，当前任务结束后逐条发送`, 'ok');
      return;
    }
    if (!t && !attachments.length) return;
    setText('');
    void sendMessage(text);
  };

  const addFiles = async (files: File[]) => {
    const s = useApp.getState();
    const res = await ingestFiles(files, s.attachments.length, { maxCount: s.settings.maxAttachCount, maxTotalGB: s.settings.maxAttachGB, textMaxMB: s.settings.textMaxMB });
    if (res.items.length) useApp.setState({ attachments: [...useApp.getState().attachments, ...res.items] });
    res.errors.forEach((e) => useApp.getState().toast(e, 'warn'));
  };

  const stopVoice = () => {
    // 软停：只截断麦克风采集，保留 anchor 和会话，等最后一段 final 识别完再落进输入框
    listeningRef.current = false;
    if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
    const stop = nativeVoiceStopRef.current;
    if (stop) { try { stop(); } catch { /* ignore */ } }
    setListening(false);
  };
  stopVoiceFnRef.current = stopVoice;

  const cancelVoice = () => {
    // 硬取消：发消息/切走时直接丢弃未完成的识别，避免迟到文本插进已清空的输入框
    listeningRef.current = false;
    if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
    holdActiveRef.current = false;
    voiceSessionRef.current += 1;
    const stop = nativeVoiceStopRef.current;
    nativeVoiceStopRef.current = null;
    try { stop?.cancel?.(); } catch { /* ignore */ }
    voiceAnchorRef.current = null;
    setListening(false);
  };

  const rememberCaret = () => {
    const el = taRef.current;
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    caretRef.current = { start, end: el.selectionEnd ?? start };
  };

  const insertSpaceAtCaret = (el: HTMLTextAreaElement) => {
    const s = el.selectionStart ?? el.value.length;
    const t = el.selectionEnd ?? s;
    const next = el.value.slice(0, s) + ' ' + el.value.slice(t);
    const pos = s + 1;
    setText(next);
    setSlashIdx(0);
    setMentionIdx(0);
    caretRef.current = { start: pos, end: pos };
    requestAnimationFrame(() => {
      const n = taRef.current;
      if (!n) return;
      n.focus();
      n.setSelectionRange(pos, pos);
    });
  };

  const applyVoiceText = () => {
    const anchor = voiceAnchorRef.current;
    if (!anchor) return;
    const spoken = joinSpoken(voiceFinalRef.current, voiceSegRef.current);
    if (!spoken) return;
    const { text: next, caret } = composeDictation(anchor, spoken);
    setText(next);
    const place = () => {
      const el = taRef.current;
      if (!el) return;
      if (el.value !== next) { window.setTimeout(place, 16); return; }
      el.focus();
      el.setSelectionRange(caret, caret);
      caretRef.current = { start: caret, end: caret };
    };
    requestAnimationFrame(place);
  };

  const voice = async () => {
    if (listeningRef.current) { stopVoice(); return; }
    // 上一次软停后还在等 final：先硬取消旧会话，避免两段结果串台
    if (nativeVoiceStopRef.current) {
      try { nativeVoiceStopRef.current.cancel?.(); } catch { /* ignore */ }
      nativeVoiceStopRef.current = null;
      voiceAnchorRef.current = null;
    }
    const session = ++voiceSessionRef.current;
    const el = taRef.current;
    const current = el?.value ?? text;
    const anchor = anchorFromTextarea(el, current, caretRef.current);
    const selStart = anchor.before.length;
    const selEnd = current.length - anchor.after.length;
    voiceAnchorRef.current = anchor;
    voiceFinalRef.current = '';
    voiceSegRef.current = '';
    // 有光标/选区就从那里开始；从未点过输入框则自动落到末尾
    requestAnimationFrame(() => {
      const t = taRef.current;
      if (!t) return;
      t.focus();
      t.setSelectionRange(selStart, selEnd);
      caretRef.current = { start: selStart, end: selEnd };
    });
    const errText = (msg: string) => {
      if (msg === 'NO_ENGINE') return '系统未安装语音识别语言包：请在 Windows 设置里添加中文语音识别后重试';
      if (msg === 'NO_MIC') return '未找到可用麦克风：请检查麦克风连接与系统权限';
      return `语音识别失败：${msg}`;
    };
    try {
      const lang = navigator.language || 'zh-CN';
      listeningRef.current = true;
      setListening(true);
      const stop = await startBestVoice(lang, (ev) => {
        if (session !== voiceSessionRef.current) return;
        if (ev.type === 'ready') {
          useApp.getState().toast(ev.engine === 'native' ? '在线听写不可用，已换成本机离线识别：再点麦克风或松开空格截断语音' : '已开始听写：再点麦克风或松开空格截断语音，识别完自动填入', 'info');
          return;
        }
        if (ev.type === 'partial') { voiceSegRef.current = ev.text; applyVoiceText(); return; }
        if (ev.type === 'final') {
          const prev = voiceFinalRef.current;
          voiceFinalRef.current = prev ? `${prev} ${ev.text}` : ev.text;
          voiceSegRef.current = '';
          applyVoiceText();
          return;
        }
        if (ev.type === 'error') {
          listeningRef.current = false;
          nativeVoiceStopRef.current = null;
          voiceAnchorRef.current = null;
          setListening(false);
          useApp.getState().toast(errText(ev.message), 'warn');
          return;
        }
        if (ev.type === 'end') {
          listeningRef.current = false;
          nativeVoiceStopRef.current = null;
          voiceAnchorRef.current = null;
          setListening(false);
        }
      });
      if (session !== voiceSessionRef.current) { try { stop.cancel?.(); } catch { /* ignore */ } return; }
      nativeVoiceStopRef.current = stop;
      if (!listeningRef.current) {
        // 启动过程中用户已经点了停止：立即软停，仍等 final
        try { stop(); } catch { /* ignore */ }
      } else {
        setListening(true);
      }
      return;
    } catch (e) {
      if (session !== voiceSessionRef.current) return;
      listeningRef.current = false;
      voiceAnchorRef.current = null;
      setListening(false);
      useApp.getState().toast(`无法启动语音识别：${e instanceof Error ? e.message : String(e)}`, 'warn');
    }
  };

  return (
    <div className={`composer-wrap ${payloadOver ? 'drag-over' : ''}`} data-ui="composer" onDragOver={onComposerDragOver} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { e.stopPropagation(); setPayloadOver(false); } }} onDrop={(e) => void onComposerDrop(e)}>
      {mySchedules.length > 0 && (
        <div className="sched-strip" data-ui="schedule-strip">
          <span className="strip-label"><Icon name="clock" size={12} />定时</span>
          {mySchedules.slice(0, 4).map((t) => (
            <span key={t.id} className={`sched-chip ${t.repeat !== 'none' ? 'repeat' : ''}`} title={`${t.prompt}\n${t.repeat === 'none' ? '一次性' : t.repeat} · 已跑 ${t.runs} 次`}>
              <b>{fmtDue(t.dueAt)}</b>
              <span className="ellipsis">{t.title}</span>
              {t.repeat !== 'none' && <em>{({ hourly: '每小时', daily: '每天', weekly: '每周', weekday: '工作日' } as Record<string, string>)[t.repeat]}</em>}
              <button type="button" className="x" aria-label={`取消定时任务 ${t.title}`} onClick={() => { useApp.getState().removeSchedule(t.id); useApp.getState().toast(`已取消定时任务「${t.title}」`, 'info'); }}><Icon name="x" size={11} /></button>
            </span>
          ))}
          {mySchedules.length > 4 && <span className="faint" style={{ fontSize: 11 }}>+{mySchedules.length - 4}</span>}
        </div>
      )}
      {queued.length > 0 && (
        <div className="queue-strip" data-ui="queue-strip">
          <div className="queue-head">
            <span className="strip-label"><Icon name="list" size={12} />队列</span>
            <span>{queued.length} 条 · 逐条发送</span>
            <span className="grow" />
            <button type="button" className="queue-clear" onClick={() => queued.forEach((q) => useApp.getState().updateQueue(q.id, { status: 'paused' }))}>全部取消</button>
          </div>
          {queued.map((q, i) => (
            <div className="queue-item" key={q.id} data-ui="queue-item">
              <span className="queue-idx">{i + 1}</span>
              <span className="queue-text ellipsis">{q.content.replace(/\n+/g, ' ')}</span>
              <button type="button" className="queue-act now" data-tip="插队：打断当前任务，先发这条" onClick={() => void insertQueueNow(q.id)}><Icon name="zap" size={12} />插队</button>
              <button type="button" className="queue-act" aria-label="移除这条排队" data-tip="从队列移除" onClick={() => useApp.getState().updateQueue(q.id, { status: 'paused' })}><Icon name="x" size={12} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="dock">
        <div className={`composer ${listening ? 'voice-on' : ''}`} data-ui="composer-box">
          {slashList.length > 0 && (
            <div className="slash-pop" data-ui="slash-pop">
              {slashList.map(([id, label, key], i) => (
                <button key={id} className={`slash-item ${i === Math.min(slashIdx, slashList.length - 1) ? 'on' : ''}`} onMouseEnter={() => setSlashIdx(i)} onClick={() => runCmd(id, CMDS.find((c) => c[0] === id)![3])}>
                  <span className="slash-key">/{id}</span>
                  <span className="grow">{label}</span>
                  {key && <kbd>{key}</kbd>}
                </button>
              ))}
            </div>
          )}
          {mentionList.length > 0 && slashList.length === 0 && (
            <div className="slash-pop mention-pop" data-ui="mention-pop">
              <div className="mention-head">引用工作区文件</div>
              {mentionList.map((p, i) => (
                <button key={p} type="button" className={`slash-item ${i === Math.min(mentionIdx, mentionList.length - 1) ? 'on' : ''}`} onMouseEnter={() => setMentionIdx(i)} onMouseDown={(e) => { e.preventDefault(); applyMention(p); }}>
                  <Icon name="file-text" size={13} />
                  <span className="grow ellipsis">{baseName(p)}</span>
                  <span className="mention-dir ellipsis">{p}</span>
                </button>
              ))}
            </div>
          )}
          {attachments.length > 0 && (
            <div className="attach-row">
              {attachments.map((a) => (
                <span key={a.id} className={`attach-chip ${a.executable ? 'exec' : ''}`} title={a.path || a.summary}>
                  {a.preview
                    ? <img className="attach-thumb" src={a.preview} alt="" />
                    : <Icon name={a.executable ? 'shield' : a.kind === '图片' ? 'image' : a.kind === '链接' ? 'link' : a.kind === '安装包 / 程序' || a.kind === '脚本' ? 'package' : 'file'} size={13} />}
                  <span style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                  {a.executable && <span className="tag warn" style={{ height: 16 }}>未运行</span>}
                  <button className="x" onClick={() => useApp.setState({ attachments: useApp.getState().attachments.filter((x) => x.id !== a.id) })}><Icon name="x" size={12} /></button>
                </span>
              ))}
            </div>
          )}
          <div className={`dock-input-wrap ${payloadOver ? 'over' : ''}`}>
            <div className="dock-grip" title="上下拖动调整输入框高度 · 双击恢复自适应" onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp} onPointerCancel={gripUp} onDoubleClick={resetInputH}><span /></div>
            {payloadOver && <div className="dock-drop-hint">松手：加入附件发给 Agent</div>}
          <textarea
            ref={taRef}
            className="dock-input"
            rows={1}
            style={inputH > 0 ? { height: inputH } : undefined}
            value={text}
            placeholder={running ? '正在执行… Enter 排队 · Alt+Enter 插队 · Esc 停止' : '给 FangCode 发消息…'}
            onPaste={(e) => { const files = Array.from(e.clipboardData?.files ?? []); if (files.length) { e.preventDefault(); void addFiles(files); } }}
            onChange={(e) => { setText(e.target.value); setSlashIdx(0); setMentionIdx(0); const s = e.target.selectionStart ?? e.target.value.length; caretRef.current = { start: s, end: e.target.selectionEnd ?? s }; }}
            onFocus={(e) => { const el = e.currentTarget; const s = el.selectionStart ?? el.value.length; caretRef.current = { start: s, end: el.selectionEnd ?? s }; }}
            onSelect={rememberCaret}
            onKeyUp={(e) => {
              if ((e.key === ' ' || e.code === 'Space') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
                if (holdActiveRef.current) {
                  e.preventDefault();
                  holdActiveRef.current = false;
                  stopVoice();
                  return;
                }
                if (holdTimerRef.current !== null) {
                  window.clearTimeout(holdTimerRef.current);
                  holdTimerRef.current = null;
                  e.preventDefault();
                  insertSpaceAtCaret(e.currentTarget);
                  return;
                }
              }
              rememberCaret();
            }}
            onMouseUp={rememberCaret}
            onBlur={() => {
              if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
              if (holdActiveRef.current) { holdActiveRef.current = false; stopVoice(); }
              rememberCaret();
            }}
            onKeyDown={(e) => {
              if ((e.key === ' ' || e.code === 'Space') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
                // 长按空格说话：按下开始计时，超过阈值启动听写；短按仍正常输入空格
                if (holdActiveRef.current) { e.preventDefault(); return; }
                if (listeningRef.current) return;
                if (e.repeat) { e.preventDefault(); return; }
                e.preventDefault();
                if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
                holdTimerRef.current = window.setTimeout(() => {
                  holdTimerRef.current = null;
                  holdActiveRef.current = true;
                  void voice();
                }, 360);
                return;
              }
              if (mentionList.length > 0 && slashList.length === 0) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIdx((i) => (i + 1) % mentionList.length); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIdx((i) => (i - 1 + mentionList.length) % mentionList.length); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyMention(mentionList[Math.min(mentionIdx, mentionList.length - 1)]); return; }
                if (e.key === 'Escape') { e.preventDefault(); setText((t) => t.replace(/(?:^|\s)@[^\s@]*$/, '')); return; }
              }
              if (slashList.length > 0) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSlashIdx((i) => (i + 1) % slashList.length); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setSlashIdx((i) => (i - 1 + slashList.length) % slashList.length); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); const c = slashList[Math.min(slashIdx, slashList.length - 1)]; runCmd(c[0], c[3]); return; }
                if (e.key === 'Escape') { e.preventDefault(); setText(''); return; }
              }
              if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing && mentionList.length === 0 && slashList.length === 0) {
                const el = e.currentTarget;
                const hist = sentHistory();
                if (hist.length) {
                  const cur = histRef.current;
                  if (e.key === 'ArrowUp' && (!text.includes('\n') || (el.selectionStart === 0 && el.selectionEnd === 0))) {
                    e.preventDefault();
                    if (cur.idx === -1) cur.draft = text;
                    cur.idx = cur.idx === -1 ? hist.length - 1 : Math.max(0, cur.idx - 1);
                    setText(hist[cur.idx]);
                    requestAnimationFrame(() => { const n = taRef.current; if (n) { const p = n.value.length; n.setSelectionRange(p, p); } });
                    return;
                  }
                  if (e.key === 'ArrowDown' && el.selectionStart === el.value.length && el.selectionEnd === el.value.length && cur.idx !== -1) {
                    e.preventDefault();
                    if (cur.idx >= hist.length - 1) { cur.idx = -1; setText(cur.draft); cur.draft = ''; } else { cur.idx += 1; setText(hist[cur.idx]); }
                    requestAnimationFrame(() => { const n = taRef.current; if (n) { const p = n.value.length; n.setSelectionRange(p, p); } });
                    return;
                  }
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(e.altKey ? 'interrupt' : 'auto'); }
              if (e.key === 'Escape' && running) { e.preventDefault(); stop(); }
            }}
          />
          </div>
          <div className="dock-bar">
            <div className="cx-effort" ref={effortRef}>
              <button className={`cx-pill effort-pill ${effortOpen ? 'open' : ''}`} onClick={() => setEffortOpen(!effortOpen)} data-tip="思考档位、模型与高速模式" data-ui="effort-btn">
                <span>思考 · {TIERS[tierIdx][1]}</span>
                {settings.fastMode && <span className="effort-fast-on" data-tip="高速模式已开启"><Icon name="zap" size={11} />高速</span>}
                <Icon name="chevron-down" size={11} className="cx-caret" />
              </button>
              {effortOpen && (
                <div className={`effort-pop effort-card ${isUltra ? 'is-ultra' : ''} ${settings.fastMode ? 'is-fast' : ''}`} data-ui="effort-pop" role="dialog" aria-label="思考档位">
                  <div className="effort-top">
                    <button
                      type="button"
                      className={`effort-fast-btn ${settings.fastMode ? 'on' : ''}`}
                      data-ui="fast-btn"
                      data-tip={settings.fastMode ? '高速模式已开启：OpenAI 官方 / OpenRouter 走真实加速线路，其余减少铺垫 · 点击关闭' : '高速模式：OpenAI 官方 / OpenRouter 走真实加速线路，其余减少铺垫'}
                      aria-label="高速模式"
                      aria-pressed={!!settings.fastMode}
                      onClick={() => {
                        const next = !settings.fastMode;
                        useApp.getState().setSettings({ fastMode: next });
                        useApp.getState().toast(next ? '高速模式已开启：官方端点走加速线路，用量按实际记录' : '高速模式已关闭', next ? 'ok' : 'info');
                      }}
                    >
                      <Icon name="zap" size={16} sw={1.9} />
                    </button>
                    <button
                      type="button"
                      className="effort-level-btn"
                      data-ui="effort-level-pill"
                      data-tip="点击切换下一档"
                      onClick={() => { setDragPct(null); setTier(TIERS[(tierIdx + 1) % TIERS.length][0]); }}
                    >
                      <span key={settings.thinkingTier} className="effort-level-text">{TIERS[tierIdx][1]}</span>
                      <Icon name="chevron-right" size={13} sw={1.9} />
                    </button>
                    <button type="button" className="effort-reset" data-ui="effort-reset" data-tip="重置为中" aria-label="重置为中" onClick={() => { setDragPct(null); setTier('standard'); }}>
                      <Icon name="refresh" size={16} sw={1.9} />
                    </button>
                  </div>
                  <div className="effort-model-row">
                    <LLMHeader mode="effort" />
                  </div>
                  <div
                    className={`effort-slider ${effortDraggingUi ? 'dragging' : ''}`}
                    data-ui="effort-slider"
                    role="slider"
                    tabIndex={0}
                    aria-label="思考强度"
                    aria-valuemin={0}
                    aria-valuemax={TIERS.length - 1}
                    aria-valuenow={tierIdx}
                    aria-valuetext={TIERS[tierIdx][1]}
                    onPointerDown={(e) => {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      effortDragging.current = true;
                      setEffortDraggingUi(true);
                      effortApplyX(e.clientX);
                    }}
                    onPointerMove={(e) => { if (effortDragging.current) effortApplyX(e.clientX); }}
                    onPointerUp={endEffortDrag}
                    onPointerCancel={endEffortDrag}
                    onKeyDown={effortKey}
                  >
                    <div className="effort-track" ref={effortTrackRef} aria-hidden="true">
                      <div className="effort-rail">
                        <div className="effort-fill" style={{ width: effortFill }}>
                          <span className={`ultra-heat ${isUltra ? 'on' : ''}`}>
                            <UltraHeat active={isUltra} />
                          </span>
                        </div>
                        <div className="effort-fill-shine" style={{ width: effortFill }} />
                      </div>
                      {TIERS.map(([id, label], i) => {
                        const p = i / (TIERS.length - 1);
                        return (
                          <span
                            key={id}
                            className={`effort-dot ${i <= tierIdx ? 'in' : ''} ${i === tierIdx ? 'cur' : ''}`}
                            style={{ left: `calc(16px + (100% - 32px) * ${p})` }}
                            data-label={label}
                          />
                        );
                      })}
                      <span className="effort-thumb" style={{ left: effortPos }} />
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="access-wrap skill-wrap">
              <button type="button" className={`cx-pill skill-capsule ${skillPop ? 'open' : ''}`} onClick={() => setSkillPop(!skillPop)} data-tip="已启用技能" data-ui="skill-capsule" aria-haspopup="dialog" aria-expanded={skillPop}>
                <Icon name="skills" size={13} /><span>技能</span><span className="cx-num">{skillList.length}</span>
              </button>
              {skillPop && (
                <div className="popover dock-pop" data-ui="skill-pop" role="dialog" aria-label="已启用技能">
                  <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                    <span className="card-title">已启用技能</span>
                    <button className="btn small ghost icon" onClick={() => setSkillPop(false)} aria-label="关闭"><Icon name="x" size={12} /></button>
                  </div>
                  {skillList.length === 0 && <span className="faint" style={{ fontSize: 12 }}>没有启用技能</span>}
                  {skillList.map((k) => (
                    <div key={k.id} style={{ marginBottom: 10 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <b style={{ color: 'var(--flat-ink)', fontSize: 12.5 }}>{k.name}</b>
                        <span className="tag">{k.positions.map((p) => ({ inject: '注入', wrap: '工具包装', post: '后置审查' }[p])).join(' · ')}</span>
                        <span className="faint" style={{ fontSize: 11 }}>+{k.tokenCost} tok</span>
                      </div>
                      <div className="faint selectable" style={{ marginTop: 3, fontSize: 12, lineHeight: 1.55 }}>{useApp.getState().promptOverrides[`skill:${k.id}`] ?? k.inject}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="access-wrap" ref={accessRef}>
              <button
                type="button"
                className={`cx-pill access-pill ${accessPermission} ${accessOpen ? 'open' : ''}`}
                data-ui="access-btn"
                data-tip="访问权限：只读 / 询问后修改 / 完全访问"
                aria-haspopup="menu"
                aria-expanded={accessOpen}
                onClick={() => setAccessOpen((v) => !v)}
              >
                <Icon name={currentAccess.icon} size={12} />
                <span>{currentAccess.label}</span>
                <Icon name="chevron-down" size={10} className="cx-caret" />
              </button>
              {accessOpen && (
                <div className="popover access-pop" data-ui="access-pop" role="menu" aria-label="访问权限">
                  <div className="access-pop-head"><b>访问权限</b><span>控制 AI 能否写入项目与执行命令</span></div>
                  {ACCESS_OPTS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`access-opt ${accessPermission === opt.id ? 'on' : ''}`}
                      data-ui={`access-opt-${opt.id}`}
                      onClick={() => {
                        useApp.getState().setSettings({ accessPermission: opt.id });
                        setAccessOpen(false);
                        useApp.getState().toast(opt.id === 'readonly' ? '访问权限：只读访问（禁止写入与执行命令）' : opt.id === 'ask' ? '访问权限：询问后修改（每次写入或执行命令前确认）' : '访问权限：完全访问（写入与白名单命令直接执行）', opt.id === 'full' ? 'warn' : 'info');
                      }}
                    >
                      <span className="access-opt-icon"><Icon name={opt.icon} size={14} /></span>
                      <span className="access-opt-text"><b>{opt.label}</b><small>{opt.desc}</small></span>
                      {accessPermission === opt.id && <Icon name="check" size={13} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <CtxMeter budget={ctxBudget} trigger={ctxTrigger} onCompress={() => void compressNow()} />
            <span className="grow" />
            {listening && (
              <span className="voice-live" data-ui="voice-live" aria-live="polite">
                <span className="voice-bars" aria-hidden="true"><i /><i /><i /></span>听写中
              </span>
            )}
            {text.length > 0 && <span className="composer-count">{text.length}</span>}
            <button className="dock-icon" onClick={() => fileRef.current?.click()} data-tip="添加附件"><Icon name="paperclip" size={15} /></button>
            <button className={`dock-icon voice-btn ${listening ? 'listening' : ''}`} onClick={voice} data-tip={listening ? '停止听写' : '语音输入'} data-ui="voice-btn" aria-label={listening ? '停止语音输入' : '语音输入'} aria-pressed={listening}><Icon name="mic" size={15} /></button>
            <button className={`dock-send ${running ? 'stop' : ''}`} onClick={() => (running ? stop() : submit())} disabled={!running && !text.trim() && !attachments.length} data-tip={running ? '停止（Esc）· 想排队按 Enter，Alt+Enter 插队' : '发送（Enter）'} data-ui="send-btn" aria-label={running ? '停止' : '发送'}>
              <Icon name={running ? 'stop' : 'send'} size={15} />
            </button>
          </div>
          <input ref={fileRef} type="file" multiple style={{ display: 'none' }} onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        </div>
      </div>
      <div className="scope-bar" data-ui="scope-bar">
        <div className="scope-tabs">
          <button
            type="button"
            className={`scope-tab ${!workspaceRoot ? 'on' : ''}`}
            data-ui="scope-this-pc"
            data-tip="不绑定项目文件夹，直接在这台电脑上工作"
            onClick={() => { if (workspaceRoot) leaveWorkspaceProject(); }}
          >
            <Icon name="monitor" size={14} /><span>此计算机</span>
          </button>
          <button
            type="button"
            className={`scope-tab ${workspaceRoot ? 'on' : ''}`}
            data-ui="scope-pick-project"
            data-tip={workspaceRoot ? `当前项目：${workspaceRoot} · 点击切换项目` : '选择一个项目文件夹作为工作区'}
            onClick={() => void chooseProject()}
          >
            <Icon name="folder" size={14} /><span className="ellipsis scope-project-name">{workspaceRoot ? `项目 · ${projectName || baseName(workspaceRoot)}` : projBusy ? '选择中…' : '选择项目'}</span>
          </button>
          {workspaceRoot && (
            <button type="button" className="scope-new" data-ui="scope-new-session" data-tip="在此工作区新建对话" aria-label="在此工作区新建对话" onClick={() => { useApp.getState().newSession(); window.setTimeout(() => window.dispatchEvent(new Event('fc:composer-focus')), 60); }}>
              <Icon name="plus" size={12} />
            </button>
          )}
          {workspaceRoot && (
            <button type="button" className="scope-clear" data-ui="scope-clear" data-tip="退出项目，回到此计算机" aria-label="退出项目" onClick={() => leaveWorkspaceProject()}>
              <Icon name="x" size={12} />
            </button>
          )}
        </div>
        {workspaceRoot && <span className="scope-path ellipsis" title={workspaceRoot}>{workspaceRoot}</span>}
      </div>
      {/* 运行中扫光条：固定在输入坞最底部（作用域条下面、状态栏白线上面），常驻挂载做侧向滑入滑出 */}
      <div className={`run-line ${running ? 'on' : ''}`} data-ui="run-line" aria-hidden="true"><span /></div>
      <input type="hidden" value={uid('')} readOnly />
    </div>
  );
}
const Composer = React.memo(ComposerImpl);

const UI_BOOT_TS = Date.now();
const MessageView = React.memo(function MessageView({ sessionId, msg, isLast, running, continuation, openActivity, onToggleActivity }: { sessionId: string; msg: any; isLast: boolean; running: boolean; continuation?: boolean; openActivity?: string | null; onToggleActivity?: (key: string) => void }) {
  // 启动/切会话时恢复的历史消息不播放入场动画：否则几十条消息同时提升合成层，启动瞬间多吃几百 MB 内存
  const restored = !(isLast && running) && ((msg.createdAt ?? 0) < UI_BOOT_TS - 5000);
  const { variant, vaultFiles, activeModel, activeProviderId, providers, personaEnabled } = useApp(useShallow((s) => ({
    variant: s.settings.thinkingVariant,
    vaultFiles: s.vaultFiles,
    activeModel: s.activeModel,
    activeProviderId: s.activeProviderId,
    providers: s.providers,
    personaEnabled: s.settings.personaEnabled,
  })));
  // AI 人格开启：头像与名称跟随本条回复所用模型/API 的厂商；关闭：统一换成中性的小方头像
  const msgModel = msg.model ?? activeModel;
  const msgProviderId = msg.providerId ?? activeProviderId;
  const msgProvider = providers.find((p) => p.id === msgProviderId);
  const vendor = detectVendor(msgModel, msgProvider?.name ?? '', msgProviderId);
  const vendorPack = PERSONA_PACKS[vendor] ?? PERSONA_PACKS.custom;
  const pack = personaEnabled ? vendorPack : PERSONA_PACKS.custom;
  const vendorLabel = VENDORS.find((v) => v.id === vendor)?.name ?? '自定义端点';
  const name = msg.agentName ?? 'FangCode';
  const doneAt = msg.completedAt ?? msg.thinking?.endedAt;
  const durMs = msg.durationMs ?? (doneAt ? Math.max(0, doneAt - msg.createdAt) : undefined);
  const fmtDur = (ms: number) => ms < 1000 ? `${Math.max(1, Math.round(ms))} 毫秒` : ms < 60000 ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.floor(ms / 60000)} 分 ${Math.round((ms % 60000) / 1000)} 秒`;
  const fmtClock = (ts: number) => `${new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}（${new Date(ts).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })}）`;
  const replyTip = [
    msg.thinking?.active
      ? '本轮正在生成…'
      : durMs !== undefined
        ? `本轮耗时 ${fmtDur(durMs)}`
        : '本轮耗时：未记录',
    doneAt ? `完成时间 ${fmtClock(doneAt)}` : '完成时间：未记录',
    msg.tokens ? `本轮 Token ${msg.tokens.in + msg.tokens.out}（输入 ${msg.tokens.in} · 输出 ${msg.tokens.out}）` : '本轮 Token：未记录',
    `模型 ${msgModel}${msgProvider?.name ? ` · ${msgProvider.name}` : ''}`,
    msg.thinking?.text ? `思考 ${msg.thinking.tokens ?? 0} tok · ${msg.thinking.endedAt ? fmtDur(Math.max(0, msg.thinking.endedAt - msg.thinking.startedAt)) : '进行中'}` : '',
    msg.toolCalls?.length ? `工具调用 ${msg.toolCalls.length} 次` : '',
  ].filter(Boolean).join('\n');
  if (msg.role === 'user') {
    return (
      <div className={`msg msg-user${restored ? ' restored' : ''}`} data-ui="msg-user">
        <div className="row" style={{ gap: 6 }}>
          <span className="faint" style={{ fontSize: 11 }}>{new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
          <span className="faint" style={{ fontSize: 11 }}>你</span>
        </div>
        <div className="bubble" data-select-scope="message" data-scope-name="消息内容">{msg.content}</div>
        {!running && (
          <div className="msg-actions" data-ui="msg-actions-user">
            <button className="msg-act" onClick={() => void copyPlain(msg.content)}><Icon name="copy" size={12} />复制</button>
            <button className="msg-act" onClick={() => rewindTo(sessionId, msg.id)} data-tip="回退到这里，清空之后的对话并删除这段时间的产物"><Icon name="undo" size={12} />回退</button>
            <button className="msg-act danger" onClick={() => deleteTurn(sessionId, msg.id)} data-tip="删除这一轮对话，已生成的产物保留"><Icon name="trash" size={12} />删除</button>
          </div>
        )}
      </div>
    );
  }
  const streaming = isLast && running;
  const msgFiles = !streaming && msg.content ? extractFilePaths(msg.content, vaultFiles) : [];
  return (
    <div className={`msg msg-assistant ${continuation ? 'continuation' : ''}${restored ? ' restored' : ''}`} data-ui="msg-assistant" data-tip={replyTip}>
      {!continuation && (
        <div className="msg-head">
          <span className="msg-avatar persona-avatar" data-ui="msg-persona-avatar" data-tip={personaEnabled ? `${vendorLabel} · 固定人格「${pack.name}」` : '中性小方头像 · AI 人格已关闭'}>
            {pack.avatarFile ? (
              <img
                src={pack.avatarFile}
                alt={pack.name}
                onError={(e) => { const el = e.currentTarget; el.style.display = 'none'; el.insertAdjacentHTML('afterend', `<span class="persona-fallback">${neutralAvatarSvg()}</span>`); }}
              />
            ) : <span className="persona-fallback" dangerouslySetInnerHTML={{ __html: neutralAvatarSvg() }} />}
          </span>
          <span style={{ fontWeight: 600, color: 'var(--g-100)' }}>{name}</span>
          {msg.model && <span className="msg-model-sub" data-ui="msg-model-tag" data-tip={`本条回复：${msg.model}${msgProvider?.name ? ` · ${msgProvider.name}` : ''}`}>{msg.model}</span>}
          {msg.tokens && <span className="tag">{msg.tokens.in + msg.tokens.out} tok</span>}
          {msg.thinking?.truncatedBy && msg.thinking.truncatedBy !== 'user' && <span className="tag warn">思考被截断</span>}
          {msg.engines?.map((e: { id: string; name: string }) => (
            <span key={e.id} className="tag signal" data-ui="engine-chip" data-tip="本回复命中了 FangCode 引擎"><Icon name="sparkles" size={11} />{e.name}</span>
          ))}
        </div>
      )}
      {msg.thinking && msg.thinking.active && (
        <div className="think"><ThinkingLive thinking={msg.thinking} variant={variant} vendor={vendor} open={openActivity === `think:${msg.id}`} onToggle={() => onToggleActivity?.(`think:${msg.id}`)} /></div>
      )}
      {msg.thinking && !msg.thinking.active && (
        <ThinkingDone thinking={msg.thinking} variant={variant} open={openActivity === `think:${msg.id}`} onToggle={() => onToggleActivity?.(`think:${msg.id}`)} />
      )}
      {msg.toolCalls?.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          {msg.toolCalls.map((c: any) => {
            const key = `tool:${msg.id}:${c.id}`;
            return <ToolCard key={c.id} call={c} open={openActivity === key} onToggle={() => onToggleActivity?.(key)} />;
          })}
        </div>
      )}
      {msg.content && <Markdown text={msg.content} streaming={streaming && !msg.error} />}
      {msgFiles.length > 0 && (
        <div className="msg-files" data-ui="msg-files">
          {msgFiles.map((f) => <FileChip key={f.source} path={f.source} sub={f.vault ? '工作区文件' : '本机文件'} />)}
        </div>
      )}
      {streaming && !msg.content && !msg.thinking?.active && <span className="cursor-blink" style={{ marginLeft: 34 }} />}
      {msg.error && <div className="msg-error" style={{ marginLeft: 34 }}>{msg.error}</div>}
      {(msg.content || msg.error) && (
        <div className="msg-actions" data-ui="msg-actions-assistant">
          <button className="msg-act" onClick={() => void copyPlain(msg.content || '')}><Icon name="copy" size={12} />复制</button>
          {isLast && !running && <button className="msg-act" onClick={() => void regenerate(sessionId)}><Icon name="refresh" size={12} />重做</button>}
          {!running && <button className="msg-act danger" onClick={() => deleteMessage(sessionId, msg.id)}><Icon name="trash" size={12} />删除</button>}
        </div>
      )}
    </div>
  );
}, (prev, next) => {
  if (prev.sessionId !== next.sessionId || prev.msg !== next.msg || prev.isLast !== next.isLast || prev.continuation !== next.continuation || prev.onToggleActivity !== next.onToggleActivity) return false;
  // running 只影响流式中的最后一条和用户消息的操作按钮，历史助手消息不因运行态切换重渲染
  if ((next.isLast || next.msg?.role === 'user') && prev.running !== next.running) return false;
  // openActivity 是全局键（think:<id> / tool:<id>:<tid>），只比较与本条消息相关的折叠状态
  const mine = (k: string | null | undefined, id: string): string | null => {
    if (!k || !id) return null;
    return k === `think:${id}` || k.startsWith(`tool:${id}:`) ? k : null;
  };
  return mine(prev.openActivity, prev.msg?.id) === mine(next.openActivity, next.msg?.id);
});

async function copyPlain(t: string): Promise<void> {
  if (!t) return;
  try { await navigator.clipboard.writeText(t); }
  catch {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* ignore */ } ta.remove();
  }
  useApp.getState().toast('已复制', 'ok');
}

export function MainPanel() {
  const session = useApp((s) => s.sessions.find((x) => x.id === s.activeSessionId) ?? s.sessions[0]);
  const runningSessionId = useApp((s) => s.runningSessionId);
  const running = runningSessionId !== null;
  const asks = useApp((s) => s.asks);
  const convRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [ctxCardOpen, setCtxCardOpen] = useState(false);
  const settings = useApp((s) => s.settings);
  const tokens = useApp((s) => s.tokens);
  const xiaofangOpen = useApp((s) => s.xiaofangOpen);
  const activePanel = useApp((s) => s.activePanel);
  const [openActivity, setOpenActivity] = useState<string | null>(null);
  const autoOpenedRef = useRef<string | null>(null);
  const followRef = useRef(true);
  // 自动贴底期间短暂忽略 scroll 事件，避免布局抖动/滚动锚定把「跟随中」误判成用户手动上滚
  const autoScrollGuardRef = useRef(0);
  const pinRafRef = useRef(0);

  const lastUserTs = useMemo(() => {
    const u = [...session.messages].reverse().find((m) => m.role === 'user');
    return u?.createdAt ?? 0;
  }, [session.messages]);
  const sessionAsks = asks.filter((a) => a.ts >= lastUserTs && a.ts > 0);

  const askKey = sessionAsks.map((a) => a.id).join(',');
  const lastMsg = session.messages[session.messages.length - 1];
  const isRunningThis = running && runningSessionId === session.id;
  // 当前真正在进行中的活动：正在思考的块 / 正在执行（或待执行）的工具卡
  const liveActivity = useMemo(() => {
    if (!isRunningThis) return null;
    for (let i = session.messages.length - 1; i >= 0; i--) {
      const m = session.messages[i];
      if (m.role !== 'assistant') continue;
      if (m.thinking?.active) return `think:${m.id}`;
      const tools = m.toolCalls ?? [];
      const tRun = tools.find((t) => t.status === 'running');
      if (tRun) return `tool:${m.id}:${tRun.id}`;
      const tPending = tools.find((t) => t.status === 'pending');
      if (tPending) return `tool:${m.id}:${tPending.id}`;
    }
    return null;
  }, [session.messages, isRunningThis]);

  // 新步骤出现时自动展开当前步骤；上一步自动收起，整个对话同一时间只保留一个展开框
  useEffect(() => {
    if (liveActivity) {
      autoOpenedRef.current = liveActivity;
      setOpenActivity((prev) => (prev === liveActivity ? prev : liveActivity));
      return;
    }
    const autoKey = autoOpenedRef.current;
    autoOpenedRef.current = null;
    if (autoKey) setOpenActivity((prev) => (prev === autoKey ? null : prev));
  }, [liveActivity]);

  const toggleActivity = useCallback((key: string) => {
    autoOpenedRef.current = null;
    setOpenActivity((prev) => (prev === key ? null : key));
  }, []);

  const pinConvBottom = useCallback(() => {
    const el = convRef.current;
    if (!el) return;
    autoScrollGuardRef.current = performance.now() + 180;
    const prev = el.style.scrollBehavior;
    el.style.scrollBehavior = 'auto';
    el.scrollTop = el.scrollHeight;
    el.style.scrollBehavior = prev;
  }, []);

  // 立即落底 + 下一帧再落一次（Markdown/字体/图片布局稳定后仍停在真正的底部）
  const scrollConvToBottom = useCallback(() => {
    pinConvBottom();
    if (pinRafRef.current) cancelAnimationFrame(pinRafRef.current);
    pinRafRef.current = requestAnimationFrame(() => {
      pinRafRef.current = 0;
      if (followRef.current) pinConvBottom();
    });
  }, [pinConvBottom]);

  useEffect(() => () => {
    if (pinRafRef.current) cancelAnimationFrame(pinRafRef.current);
  }, []);

  // 会话切换：重置为跟随底部并立刻落底
  useLayoutEffect(() => {
    followRef.current = true;
    autoOpenedRef.current = null;
    setOpenActivity(null);
    scrollConvToBottom();
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => {
      if (followRef.current) scrollConvToBottom();
    }));
    return () => cancelAnimationFrame(raf);
  }, [session.id, scrollConvToBottom]);

  // 贴底跟随：用户手动上滚则暂停，滚回底部自动恢复；内容/展开/窗口高度变化都跟随
  useEffect(() => {
    const el = convRef.current;
    if (!el) return;
    const onScroll = () => {
      // 程序触发的贴底滚动或伴随内容增长的布局滚动不算用户上滚
      if (performance.now() < autoScrollGuardRef.current) return;
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      followRef.current = dist <= 28;
    };
    const releaseGuard = () => { autoScrollGuardRef.current = 0; };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', releaseGuard, { passive: true });
    el.addEventListener('touchmove', releaseGuard, { passive: true });
    el.addEventListener('pointerdown', releaseGuard, { passive: true });
    el.addEventListener('keydown', releaseGuard);
    const inner = el.querySelector('.conv-inner');
    const ro = new ResizeObserver(() => {
      if (followRef.current) scrollConvToBottom();
    });
    if (inner) ro.observe(inner);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', releaseGuard);
      el.removeEventListener('touchmove', releaseGuard);
      el.removeEventListener('pointerdown', releaseGuard);
      el.removeEventListener('keydown', releaseGuard);
      ro.disconnect();
    };
  }, [session.id, scrollConvToBottom]);

  // 把悬浮输入坞的实际高度同步给对话流底部安全区；输入框拉高/收起附件时贴底状态同步跟上
  useEffect(() => {
    const el = convRef.current;
    const main = el?.closest('.main') as HTMLElement | null;
    const wrap = main?.querySelector('.composer-wrap') as HTMLElement | null;
    if (!el || !main || !wrap) return;
    const syncDock = () => {
      const h = Math.ceil(wrap.getBoundingClientRect().height);
      if (h > 0 && main.style.getPropertyValue('--conv-dock-h') !== `${h}px`) {
        main.style.setProperty('--conv-dock-h', `${h}px`);
      }
      if (followRef.current) {
        requestAnimationFrame(() => { if (followRef.current) pinConvBottom(); });
      }
    };
    syncDock();
    const ro = new ResizeObserver(syncDock);
    ro.observe(wrap);
    return () => {
      ro.disconnect();
      main.style.removeProperty('--conv-dock-h');
    };
  }, [session.id, pinConvBottom]);

  // 发送新消息时强制回到底部继续跟随
  useEffect(() => {
    if (lastMsg?.role === 'user') followRef.current = true;
    if (followRef.current) scrollConvToBottom();
  }, [session.id, session.messages.length, lastMsg?.content?.length, lastMsg?.thinking?.text?.length, lastMsg?.toolCalls?.length, running, askKey, openActivity, scrollConvToBottom]);

  const drop = async (e: React.DragEvent) => {
    e.preventDefault(); setDragging(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (!files.length) return;
    const s = useApp.getState();
    const res = await ingestFiles(files, s.attachments.length, { maxCount: s.settings.maxAttachCount, maxTotalGB: s.settings.maxAttachGB, textMaxMB: s.settings.textMaxMB });
    if (res.items.length) useApp.setState({ attachments: [...useApp.getState().attachments, ...res.items] });
    res.errors.forEach((er) => useApp.getState().toast(er, 'warn'));
    if (res.items.length) useApp.getState().toast(`已加入 ${res.items.length} 个附件（自动识别类型）`, 'ok');
  };

  const suggest = (t: string) => {
    const ev = new KeyboardEvent('keydown', { key: 'v' });
    void ev;
    // 直接把建议词送入发送
    void sendMessage(t);
  };

  const QUICK: readonly [string, string][] = [
    ['把主按钮颜色改一下', 'palette'],
    ['看热力图', 'heatmap'],
    ['审查一下代码', 'search'],
    ['跑一下测试', 'terminal'],
  ];
  const lastAsstId = [...session.messages].reverse().find((m) => m.role === 'assistant')?.id;

  if (xiaofangOpen) return <XiaofangPanel />;
  if (activePanel === 'team') return <TeamHub />;

  return (
    <main className="main" data-ui="main" onDragOver={(e) => { e.preventDefault(); if (!dragging) setDragging(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }} onDrop={(e) => void drop(e)}>
      {dragging && <div className="drop-veil">松开鼠标加入附件</div>}
      <DotField />
      <div className="conv-clip" data-ui="conv-clip">
      <div className="conv" ref={convRef} data-ui="conv" data-select-scope="chat" data-scope-name="对话内容">
        <div className="conv-inner" key={session.id} data-ui="conv-inner">
          {session.contextSummary && (
            <div className={`ctx-summary-card ${ctxCardOpen ? 'open' : ''}`} data-ui="ctx-summary-card">
              <button className="ctx-summary-head" onClick={() => setCtxCardOpen((o) => !o)}>
                <Icon name="layers" size={13} />
                <span>上下文已压缩 · 前 {session.contextCompactedCount ?? 0} 条消息已由 /compress 总结为一句话{session.contextCompactedTokens ? ` · 约 ${session.contextCompactedTokens} tok` : ''}</span>
                <em>{ctxCardOpen ? '收起' : '查看摘要'}</em>
                <Icon name="chevron-down" size={12} />
              </button>
              {ctxCardOpen && <pre className="ctx-summary-body">{session.contextSummary}</pre>}
            </div>
          )}
          {session.todos && session.todos.length > 0 && (
            <div className="todo-card" data-ui="todo-card">
              <div className="todo-head"><Icon name="check" size={12} /><b>任务清单</b><span>{session.todos.filter((t) => t.status === 'done').length}/{session.todos.length}</span></div>
              {session.todos.map((t) => <div key={t.id} className={`todo-item ${t.status}`}><i aria-hidden="true" />{t.text}</div>)}
            </div>
          )}
          {session.messages.length === 0 && (
            <div className="empty" data-ui="empty-state">
              <div className="empty-core">
                <div className="hero-tile"><AppLogo size={58} /></div>
                <div className="empty-title">有什么可以帮你的？</div>
                <div className="empty-sub">FangCode 可以读写工作区、运行命令、直接改界面</div>
                <div className="empty-quick-head"><span>今天该做些什么</span><span>点击直接开始</span></div>
                <div className="suggest-grid">
                  {QUICK.map(([sg, ic], i) => (
                    <button key={sg} className="suggest-card" onClick={() => suggest(sg)} style={{ animationDelay: `${i * 40}ms` }}>
                      <span className="suggest-ic"><Icon name={ic} size={15} /></span>
                      <span className="ellipsis">{sg}</span>
                      <Icon name="arrow-up-right" size={13} />
                    </button>
                  ))}
                </div>
                <div className="empty-daily" data-ui="empty-daily"><DayHeatmap weeks={18} hero dock /></div>
              </div>
            </div>
          )}
          {session.messages.map((m, i) => (
            <MessageView key={m.id} sessionId={session.id} msg={m} isLast={m.id === lastAsstId} running={isRunningThis} continuation={i > 0 && session.messages[i - 1].role === 'assistant' && m.role === 'assistant'} openActivity={openActivity} onToggleActivity={toggleActivity} />
          ))}
          {sessionAsks.map((a) => <AskCard key={a.id} ask={a} />)}
        </div>
      </div>
      </div>
      <Composer />
      {settings.cheapMode && <div className="chip warn" style={{ position: 'absolute', right: 12, top: 50, zIndex: 5 }}>省钱模式：强制工具链</div>}
    </main>
  );
}

export { VARIANT_LABELS };
export const __appConfirm = appConfirm;

