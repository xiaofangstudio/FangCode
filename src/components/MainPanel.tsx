// FangCode · 主区：会话流、思考状态、工具卡片、提问卡片、输入区
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, uid } from '../core/store';
import { sendMessage, stop, isRunning, resolveSkills, tierTokenLimit } from '../core/engine';
import { SKILLS, SKILL_MAP } from '../core/skills';
import { SNAPSHOT_MODELS } from '../core/catalog';
import { switchModel } from '../core/models';
import { ingestFiles, attachFromDragPayload } from '../core/attachments';
import { readDragPayload } from '../core/workspace';
import { FileChip, extractFilePaths } from './FileChip';
import { AppLogo, Icon } from './Icon';
import { Markdown } from './Markdown';
import { ThinkingLive, ThinkingDone, VARIANT_LABELS } from './Thinking';
import { ToolCard } from './ToolCard';
import { AskCard } from './AskCard';
import { appConfirm } from './Dialogs';

const SUGGESTIONS = ['把主按钮颜色改一下', '把右栏收起来', '看热力图', '帮我选一个风格', '审查一下代码', '跑一下测试'];

export function LLMHeader() {
  const activeModel = useApp((s) => s.activeModel);
  const activeProviderId = useApp((s) => s.activeProviderId);
  const providers = useApp((s) => s.providers);
  const freeModels = useApp((s) => s.freeModels);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    const o = () => setOpen(true);
    document.addEventListener('mousedown', h);
    window.addEventListener('fc:model-picker', o);
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('fc:model-picker', o); };
  }, []);
  const provider = providers.find((p) => p.id === activeProviderId);
  const grouped = useMemo(() => {
    const map = new Map<string, typeof SNAPSHOT_MODELS>();
    for (const m of SNAPSHOT_MODELS) { if (!map.has(m.provider)) map.set(m.provider, []); map.get(m.provider)!.push(m); }
    return Array.from(map.entries());
  }, []);
  return (
    <div ref={boxRef} style={{ position: 'relative' }}>
      <button className="btn small" onClick={() => setOpen(!open)} data-tip="切换模型（会话保留）" data-ui="model-switch">
        <Icon name="model" size={14} />
        <span style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis' }}>{activeModel}</span>
        <span className="faint">{provider?.kind === 'mock' ? '模拟' : ''}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      {open && (
        <div className="popover" style={{ top: 38, right: 0, width: 320, maxHeight: 420, overflowY: 'auto' }}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
            <span className="card-title">切换模型</span>
            <span className="faint" style={{ fontSize: 11 }}>点一下即切换，会话保留</span>
          </div>
          {grouped.map(([pid, list]) => {
            const pname = providers.find((p) => p.id === pid)?.name ?? ({ openrouter: 'OpenRouter 免费' } as Record<string, string>)[pid] ?? pid;
            return (
              <div key={pid}>
                <div className="section-label" style={{ margin: '8px 2px 4px' }}>{pname}</div>
                {list.map((m) => (
                  <button key={m.id} className="menu-item" onClick={() => { switchModel(pid, m.id); setOpen(false); }}>
                    <span className="grow">{m.name}</span>
                    <span className="faint" style={{ fontSize: 11 }}>{(m.context / 1000) + 'k'}</span>
                    {m.free && <span className="tag signal">免费</span>}
                    {activeModel === m.id && <Icon name="check" size={13} />}
                  </button>
                ))}
              </div>
            );
          })}
          {freeModels.length > 0 && (
            <div>
              <div className="section-label" style={{ margin: '8px 2px 4px' }}>OpenRouter 免费（已拉取）</div>
              {freeModels.slice(0, 12).map((m) => (
                <button key={m.id} className="menu-item" onClick={() => { switchModel('openrouter', m.id); setOpen(false); }}>
                  <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
                  <span className="tag signal">免费</span>
                </button>
              ))}
            </div>
          )}
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => { useApp.getState().setPanel('models'); setOpen(false); }}>
            <Icon name="model" size={14} />打开模型面板（目录 / 免费聚合 / 供应商）
          </button>
        </div>
      )}
    </div>
  );
}

export function Composer() {
  const [text, setText] = useState('');
  const taRef = useRef<HTMLTextAreaElement>(null);
  const running = useApp((s) => s.runningSessionId !== null);
  const attachments = useApp((s) => s.attachments);
  const settings = useApp((s) => s.settings);
  const skills = useApp((s) => s.skillGlobal);
  const skillProject = useApp((s) => s.skillProject[s.project]);
  const skillSession = useApp((s) => s.skillSession[s.activeSessionId]);
  const activeSkills = useMemo(() => { void skills; void skillProject; void skillSession; return resolveSkills(); }, [skills, skillProject, skillSession]);
  const [skillPop, setSkillPop] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const effortRef = useRef<HTMLDivElement>(null);
  const [slashIdx, setSlashIdx] = useState(0);
  const slashMatch = /^\/(\S*)$/.exec(text);
  const CMDS: [string, string, string, () => void][] = [
    ['new', '新会话', 'Ctrl N', () => useApp.getState().newSession()],
    ['clear', '清空当前会话', '', () => { if (isRunning()) { useApp.getState().toast('正在执行，先停止再清空', 'warn'); return; } const s = useApp.getState(); s.updateSession(s.activeSessionId, { messages: [] }); }],
    ['model', '切换模型', '', () => window.dispatchEvent(new Event('fc:model-picker'))],
    ['settings', '打开设置', '', () => { const s = useApp.getState(); s.setPanel('settings'); s.setLayout({ leftVisible: true }); }],
    ['stop', '停止当前任务', 'Esc', () => stop()],
  ];
  const slashList = slashMatch ? CMDS.filter(([id]) => id.startsWith(slashMatch[1].toLowerCase())) : [];
  const runCmd = (id: string, fn: () => void) => { setText(''); setSlashIdx(0); fn(); void id; };
  useEffect(() => {
    const h = (e: MouseEvent) => { if (effortRef.current && !effortRef.current.contains(e.target as Node)) setEffortOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const TIERS = [['minimal', '极简'], ['standard', '标准'], ['deep', '深度'], ['unlimited', '不限']] as const;
  const tierIdx = Math.max(0, TIERS.findIndex((t) => t[0] === settings.thinkingTier));
  const TIER_DESC = ['最快，几乎不思考', '日常默认', '多花时间推理', '不设上限'] as const;
  const setTier = (id: typeof TIERS[number][0]) => { useApp.getState().setSettings({ thinkingTier: id, thinkingTokenLimit: tierTokenLimit(id) || settings.thinkingTokenLimit }); };
  const skillList = SKILLS.filter((k) => activeSkills.has(k.id));
  const totalCost = skillList.reduce((n, k) => n + k.tokenCost, 0);
  const fileRef = useRef<HTMLInputElement>(null);
  const [inputH, setInputH] = useState<number>(() => { try { return Number(localStorage.getItem('fangcode:input-h') || 0) || 0; } catch { return 0; } });
  const resizeRef = useRef<{ sy: number; sh: number } | null>(null);
  const [payloadOver, setPayloadOver] = useState(false);
  useEffect(() => { try { localStorage.setItem('fangcode:input-h', String(inputH)); } catch { /* ignore */ } }, [inputH]);

  const gripDown = (e: React.PointerEvent) => {
    resizeRef.current = { sy: e.clientY, sh: inputH || taRef.current?.offsetHeight || 30 };
    setInputH(resizeRef.current.sh);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const gripMove = (e: React.PointerEvent) => {
    const d = resizeRef.current;
    if (!d) return;
    const h = Math.max(28, Math.min(Math.round(window.innerHeight * 0.55), d.sh + (d.sy - e.clientY)));
    setInputH(h);
  };
  const gripUp = () => { resizeRef.current = null; };
  const resetInputH = () => {
    setInputH(0);
    requestAnimationFrame(() => { const el = taRef.current; if (el) { el.style.height = 'auto'; el.style.height = Math.min(360, el.scrollHeight) + 'px'; } });
  };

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

  const submit = () => {
    if (running) { stop(); return; }
    if (!text.trim() && !attachments.length) return;
    const t = text;
    setText('');
    void sendMessage(t);
  };

  const addFiles = async (files: File[]) => {
    const s = useApp.getState();
    const res = await ingestFiles(files, s.attachments.length, { maxCount: s.settings.maxAttachCount, maxTotalGB: s.settings.maxAttachGB, textMaxMB: s.settings.textMaxMB });
    if (res.items.length) useApp.setState({ attachments: [...useApp.getState().attachments, ...res.items] });
    res.errors.forEach((e) => useApp.getState().toast(e, 'warn'));
  };

  const voice = () => {
    const SR = (window as any).webkitSpeechRecognition || (window as any).SpeechRecognition;
    if (!SR) { useApp.getState().toast('当前运行时没有本地语音识别接口（需 Tauri 外壳的 whisper.cpp）；可先手动输入，或切换到在线识别方案', 'warn'); return; }
    const rec = new SR(); rec.lang = 'zh-CN'; rec.interimResults = true; rec.continuous = false;
    rec.onresult = (ev: any) => { let t = ''; for (let i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript; setText((p) => (p ? p + ' ' : '') + t); };
    rec.onerror = () => useApp.getState().toast('语音识别失败：检查麦克风权限后重试', 'warn');
    rec.start();
    useApp.getState().toast('开始收音（转写文本直接进输入框，不自动发送）', 'info');
  };

  return (
    <div className={`composer-wrap ${payloadOver ? 'drag-over' : ''}`} data-ui="composer" onDragOver={onComposerDragOver} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { e.stopPropagation(); setPayloadOver(false); } }} onDrop={(e) => void onComposerDrop(e)}>
      {skillPop && (
        <div className="popover dock-pop" style={{ width: 420, maxHeight: 300, overflowY: 'auto' }}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <span className="card-title">已启用技能</span>
            <button className="btn small ghost icon" onClick={() => setSkillPop(false)}><Icon name="x" size={12} /></button>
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
      <div className="dock">
        <div className="composer">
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
            placeholder={running ? '正在执行… Esc 停止，或继续输入下一条' : '给 FangCode 发消息…'}
            onChange={(e) => { setText(e.target.value); setSlashIdx(0); const el = e.target; if (!inputH) { el.style.height = 'auto'; el.style.height = Math.min(360, el.scrollHeight) + 'px'; } }}
            onKeyDown={(e) => {
              if (slashList.length > 0) {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSlashIdx((i) => (i + 1) % slashList.length); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setSlashIdx((i) => (i - 1 + slashList.length) % slashList.length); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); const c = slashList[Math.min(slashIdx, slashList.length - 1)]; runCmd(c[0], c[3]); return; }
                if (e.key === 'Escape') { e.preventDefault(); setText(''); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
              if (e.key === 'Escape' && running) { e.preventDefault(); stop(); }
            }}
          />
          </div>
          <div className="dock-bar">
            <div className="cx-effort" ref={effortRef}>
              <button className={`cx-pill ${effortOpen ? 'open' : ''}`} onClick={() => setEffortOpen(!effortOpen)} data-tip="思考档位" data-ui="effort-btn">
                <span>思考 · {TIERS[tierIdx][1]}</span>
                <Icon name="chevron-down" size={11} />
              </button>
              {effortOpen && (
                <div className="effort-pop" data-ui="effort-pop" role="radiogroup" aria-label="思考档位">
                  <div className="effort-head"><span>思考强度</span></div>
                  <div className="effort-list">
                    {TIERS.map(([id, label], i) => {
                      const on = settings.thinkingTier === id;
                      return (
                        <button key={id} type="button" role="radio" aria-checked={on} className={`effort-item ${on ? 'on' : ''}`} onClick={() => setTier(id)}>
                          <span className="effort-bars" aria-hidden="true">
                            {[0, 1, 2].map((b) => <i key={b} className={b <= i ? 'lit' : ''} style={{ height: 5 + b * 4 }} />)}
                          </span>
                          <span className="effort-name">{label}</span>
                          <span className="effort-desc">{TIER_DESC[i]}</span>
                          {on && <Icon name="check" size={13} />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="effort-meta">token {settings.thinkingTokenLimit > 0 ? `${settings.thinkingTokenLimit / 1000}k` : '不限'} · 时长 {settings.thinkingTimeLimitSec}s</div>
                </div>
              )}
            </div>
            <button className={`cx-pill ${skillPop ? 'open' : ''}`} onClick={() => setSkillPop(!skillPop)} data-tip="已启用技能" data-ui="skill-capsule">
              <Icon name="skills" size={13} /><span>技能</span><span className="cx-num">{skillList.length}</span>
            </button>
            <span className="grow" />
            {text.length > 0 && <span className="composer-count">{text.length}</span>}
            <button className="dock-icon" onClick={() => fileRef.current?.click()} data-tip="添加附件"><Icon name="paperclip" size={15} /></button>
            <button className="dock-icon" onClick={voice} data-tip="语音输入"><Icon name="mic" size={15} /></button>
            <button className={`dock-send ${running ? 'stop' : ''}`} onClick={submit} disabled={!running && !text.trim() && !attachments.length} data-tip={running ? '停止（Esc）' : '发送（Enter）'} data-ui="send-btn" aria-label={running ? '停止' : '发送'}>
              <Icon name={running ? 'stop' : 'send'} size={15} />
            </button>
          </div>
          <input ref={fileRef} type="file" multiple style={{ display: 'none' }} onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        </div>
      </div>
      <input type="hidden" value={uid('')} readOnly />
    </div>
  );
}

function MessageView({ sessionId, msg, isLast, running }: { sessionId: string; msg: any; isLast: boolean; running: boolean }) {
  const variant = useApp((s) => s.settings.thinkingVariant);
  const gateSec = useApp((s) => s.settings.thinkingTimeLimitSec);
  const vaultFiles = useApp((s) => s.vaultFiles);
  const personaOn = useApp((s) => s.settings.personaEnabled);
  const vendor = useApp((s) => s.settings.personaVendor);
  const name = msg.agentName ?? 'FangCode';
  if (msg.role === 'user') {
    return (
      <div className="msg msg-user" data-ui="msg-user">
        <div className="row" style={{ gap: 6 }}>
          <span className="faint" style={{ fontSize: 11 }}>{new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
          <span className="faint" style={{ fontSize: 11 }}>你</span>
        </div>
        <div className="bubble">{msg.content}</div>
      </div>
    );
  }
  const streaming = isLast && running;
  const msgFiles = !streaming && msg.content ? extractFilePaths(msg.content, vaultFiles) : [];
  return (
    <div className="msg msg-assistant" data-ui="msg-assistant">
      <div className="msg-head">
        <span className="msg-avatar">{personaOn && vendor !== 'custom' ? '娘' : 'F'}</span>
        <span style={{ fontWeight: 600, color: 'var(--g-100)' }}>{name}</span>
        <span className="tag">{msg.model ?? ''}</span>
        {msg.tokens && <span className="tag">{msg.tokens.in + msg.tokens.out} tok</span>}
        {msg.thinking?.truncatedBy && msg.thinking.truncatedBy !== 'user' && <span className="tag warn">思考被截断</span>}
      </div>
      {msg.thinking && msg.thinking.active && (
        <div className="think"><ThinkingLive thinking={msg.thinking} variant={variant} gateSec={gateSec} /></div>
      )}
      {msg.thinking && !msg.thinking.active && (
        <ThinkingDone thinking={msg.thinking} variant={variant} gateSec={gateSec} />
      )}
      {msg.toolCalls?.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          {msg.toolCalls.map((c: any) => <ToolCard key={c.id} call={c} />)}
        </div>
      )}
      {msg.content && <Markdown text={msg.content} streaming={streaming && !msg.error} />}
      {msgFiles.length > 0 && (
        <div className="msg-files" data-ui="msg-files">
          {msgFiles.map((f) => <FileChip key={f.source} path={f.source} sub={f.vault ? '工作区文件' : '本机文件'} />)}
        </div>
      )}
      {streaming && !msg.content && !msg.thinking?.active && <span className="cursor-blink" style={{ marginLeft: 30 }} />}
      {msg.error && <div className="msg-error" style={{ marginLeft: 30 }}>{msg.error}</div>}
    </div>
  );
}

export function MainPanel() {
  const session = useApp((s) => s.sessions.find((x) => x.id === s.activeSessionId) ?? s.sessions[0]);
  const running = useApp((s) => s.runningSessionId !== null);
  const asks = useApp((s) => s.asks);
  const convRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const settings = useApp((s) => s.settings);
  const tokens = useApp((s) => s.tokens);

  const lastUserTs = useMemo(() => {
    const u = [...session.messages].reverse().find((m) => m.role === 'user');
    return u?.createdAt ?? 0;
  }, [session.messages]);
  const sessionAsks = asks.filter((a) => a.ts >= lastUserTs && a.ts > 0);

  useEffect(() => {
    const el = convRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 240;
    if (nearBottom || running) el.scrollTop = el.scrollHeight;
  }, [session.messages.length, session.messages[session.messages.length - 1]?.content?.length, session.messages[session.messages.length - 1]?.toolCalls?.length, running, sessionAsks.length]);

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
  const isRunningThis = running && useApp.getState().runningSessionId === session.id;

  return (
    <main className="main" data-ui="main" onDragOver={(e) => { e.preventDefault(); if (!dragging) setDragging(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }} onDrop={(e) => void drop(e)}>
      {dragging && <div className="drop-veil">松开鼠标加入附件</div>}
      <div className="conv" ref={convRef} data-ui="conv">
        <div className="conv-inner">
          {session.messages.length === 0 && (
            <div className="empty" data-ui="empty-state">
              <div className="hero-tile"><AppLogo size={58} /></div>
              <div className="empty-title">有什么可以帮你的？</div>
              <div className="empty-sub">FangCode 可以读写工作区、运行命令、直接改界面</div>
              <div className="suggest-grid">
                {QUICK.map(([sg, ic], i) => (
                  <button key={sg} className="suggest-card" onClick={() => suggest(sg)} style={{ animationDelay: `${i * 40}ms` }}>
                    <span className="suggest-ic"><Icon name={ic} size={15} /></span>
                    <span className="ellipsis">{sg}</span>
                    <Icon name="arrow-up-right" size={13} />
                  </button>
                ))}
              </div>
            </div>
          )}
          {session.messages.map((m) => (
            <MessageView key={m.id} sessionId={session.id} msg={m} isLast={m.id === lastAsstId} running={isRunningThis} />
          ))}
          {sessionAsks.map((a) => <AskCard key={a.id} ask={a} />)}
        </div>
      </div>
      <Composer />
      {settings.cheapMode && <div className="chip warn" style={{ position: 'absolute', right: 12, top: 50, zIndex: 5 }}>省钱模式：强制工具链</div>}
    </main>
  );
}

export { VARIANT_LABELS };
export const __appConfirm = appConfirm;