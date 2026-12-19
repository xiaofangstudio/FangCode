// FangCode · 主对话区「小方」总 Agent（认领工牌 / 官方极简 CSS 小方 / 同步状态动画 / 需求整理与派发）
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { allCatalogModels } from '../core/catalog';
import { switchModel } from '../core/models';
import { useWorkspace } from '../core/workspace';
import { useXiaofang, parseXfTasks as parseTasks } from '../core/xiaofang';
import { useTeam } from '../core/team';
import { MemberAvatarView, TeamManager } from './TeamManager';
import { TeamActivity, TeamAssignDialog } from './TeamActivity';
import { hasVoice, startBestVoice, type VoiceStop } from '../core/voice';
import { anchorFromTextarea, composeDictation, joinSpoken, type CaretRange, type DictationAnchor } from '../core/dictation';
import { DotField } from './DotField';
import { Icon } from './Icon';

export { XIAOFANG_PERSONA } from '../core/xiaofang';
type XfPhase = 'idle' | 'thinking' | 'replying' | 'typing' | 'sleeping' | 'happy';

/** 纯 CSS/HTML 小方：按官方头像画法——纯亮青蓝 #00D0F8 方块 + 靠上的两只黑色胶囊竖眼，无渐变无高光；眨眼交给 CSS 定时 */
export function XiaoFangChar({ phase, mini = false }: { phase: XfPhase; mini?: boolean }) {
  return (
    <div className={`xfchar xfchar--${phase} ${mini ? 'xfchar--mini' : ''}`} data-eye={phase === 'sleeping' ? 'sleep' : 'neutral'} aria-hidden>
      <div className="xfchar-thought"><i /><i /><i /></div>
      <div className="xfchar-speech"><i /><i /><i /></div>
      <div className="xfchar-zzz"><span>z</span><span>z</span><span>z</span></div>
      <div className="xfchar-body">
        <div className="xfchar-eyes">
          <span className="xfchar-eye l" /><span className="xfchar-eye r" />
          <svg className="xfchar-arcs" viewBox="0 0 100 100" aria-hidden><path d="M34.1 46 A5.6 6.2 0 0 1 45.3 46" /><path d="M52.7 46 A5.6 6.2 0 0 1 63.9 46" /></svg>
        </div>
      </div>
      <div className="xfchar-laptop">
        <div className="xfchar-lid" />
        <div className="xfchar-keyboard" />
      </div>
      <span className="xfchar-hand l" />
      <span className="xfchar-hand r" />
    </div>
  );
}

/** 横向浅白工牌：金属夹 + 白卡 + 小方照片 + 姓名/职务/编号 + 盖章位 */
function XiaoFangBadge({ id, stamped, small = false }: { id: string; stamped?: boolean; small?: boolean }) {
  return (
    <div className={`xfbadge-h ${stamped ? 'stamped' : ''} ${small ? 'small' : ''}`}>
      <div className="xfbadge-h-clip" />
      <div className="xfbadge-h-card">
        <div className="xfbadge-h-photo"><XiaoFangChar phase="idle" mini /></div>
        <div className="xfbadge-h-info">
          <b>小方</b>
          <span>总控 Agent</span>
          <em>NO. {id}</em>
        </div>
        <div className="xfbadge-h-bar" />
      </div>
      <div className="xfbadge-h-seal">已认领</div>
    </div>
  );
}

export function XiaofangPanel() {
  const { msgs, busy, mode, dispatching, claimed, badgeId, toolNote, ctxMeta, sleeping } = useXiaofang();
  const [input, setInput] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [foldOpen, setFoldOpen] = useState(true);
  const [teamOpen, setTeamOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignMemberId, setAssignMemberId] = useState<string | undefined>(undefined);
  const teams = useTeam((s) => s.teams);
  const activeTeamId = useTeam((s) => s.activeTeamId);
  const setActiveTeam = useTeam((s) => s.setActiveTeam);
  const collab = useTeam((s) => s.collab);
  const setCollab = useTeam((s) => s.setCollab);
  const jobs = useTeam((s) => s.jobs);
  const activeTeam = teams.find((t) => t.id === activeTeamId) ?? teams[0];
  const workingMemberIds = useMemo(() => new Set(jobs.filter((j) => j.teamId === activeTeam?.id && j.status === 'working').map((j) => j.memberId)), [jobs, activeTeam?.id]);
  const [ctxOpen, setCtxOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const listeningRef = useRef(false);
  const voiceAnchorRef = useRef<DictationAnchor | null>(null);
  const voiceFinalRef = useRef('');
  const voicePartialRef = useRef('');
  const voiceStopRef = useRef<VoiceStop | null>(null);
  const voiceSessionRef = useRef(0);
  const stopXfVoiceFnRef = useRef<() => void>(() => {});
  const holdTimerRef = useRef<number | null>(null);
  const holdActiveRef = useRef(false);
  const caretRef = useRef<CaretRange | null>(null);
  const lastAct = useRef(Date.now());
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const providers = useApp((s) => s.providers);
  const activeProviderId = useApp((s) => s.activeProviderId);
  const activeModel = useApp((s) => s.activeModel);
  const sessions = useApp((s) => s.sessions);
  const asks = useApp((s) => s.asks);
  const models = useMemo(() => allCatalogModels().slice(0, 80), []);
  const pendingAsks = asks.filter((a) => a.status === 'pending');
  const runningCount = useApp((s) => s.runningSessionId) ? 1 : 0;

  // 创作台模板 → 填入输入框并聚焦
  useEffect(() => {
    const onPrompt = (e: Event) => { const d = (e as CustomEvent).detail; if (typeof d === 'string') { wake(); setInput(d); caretRef.current = { start: d.length, end: d.length }; window.setTimeout(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(d.length, d.length); }, 40); } };
    window.addEventListener('fc:xiaofang-prompt', onPrompt as EventListener);
    return () => window.removeEventListener('fc:xiaofang-prompt', onPrompt as EventListener);
  }, []);
  // 输入框单行居中、随内容增高（多行时封顶滚动）
  useEffect(() => {
    if (!claimed) return;
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(132, Math.max(32, el.scrollHeight)) + 'px';
  }, [input, claimed]);

  // 等待时打盹睡觉；任何交互唤醒
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!busy && !dispatching && Date.now() - lastAct.current > 14000) useXiaofang.setState({ sleeping: true });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [busy, dispatching]);
  const wake = () => { lastAct.current = Date.now(); useXiaofang.getState().wake(); };
  useEffect(() => () => {
    voiceSessionRef.current += 1;
    listeningRef.current = false;
    if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
    holdActiveRef.current = false;
    try { voiceStopRef.current?.cancel?.(); } catch { /* ignore */ }
    voiceStopRef.current = null;
  }, []);
  useEffect(() => {
    const onWinKeyUp = (e: KeyboardEvent) => {
      if ((e.code !== 'Space' && e.key !== ' ') || !holdActiveRef.current) return;
      holdActiveRef.current = false;
      stopXfVoiceFnRef.current();
    };
    window.addEventListener('keyup', onWinKeyUp);
    return () => window.removeEventListener('keyup', onWinKeyUp);
  }, []);

  const rememberCaret = () => {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    caretRef.current = { start, end: el.selectionEnd ?? start };
  };
  const stopXfVoice = () => {
    // 软停：截断采集但保留 anchor，等最后一段 final 落进输入框
    listeningRef.current = false;
    if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
    const stop = voiceStopRef.current;
    if (stop) { try { stop(); } catch { /* ignore */ } }
    setListening(false);
  };
  stopXfVoiceFnRef.current = stopXfVoice;
  const cancelXfVoice = () => {
    listeningRef.current = false;
    if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
    holdActiveRef.current = false;
    voiceSessionRef.current += 1;
    const stop = voiceStopRef.current;
    voiceStopRef.current = null;
    try { stop?.cancel?.(); } catch { /* ignore */ }
    voiceAnchorRef.current = null;
    setListening(false);
  };
  const insertXfSpace = (el: HTMLTextAreaElement) => {
    const s = el.selectionStart ?? el.value.length;
    const t = el.selectionEnd ?? s;
    const next = el.value.slice(0, s) + ' ' + el.value.slice(t);
    const pos = s + 1;
    wake();
    setInput(next);
    caretRef.current = { start: pos, end: pos };
    requestAnimationFrame(() => {
      const n = inputRef.current;
      if (!n) return;
      n.focus();
      n.setSelectionRange(pos, pos);
      n.style.height = 'auto';
      n.style.height = Math.min(132, Math.max(32, n.scrollHeight)) + 'px';
    });
  };
  const applyXfVoice = () => {
    const anchor = voiceAnchorRef.current;
    if (!anchor) return;
    const spoken = joinSpoken(voiceFinalRef.current, voicePartialRef.current);
    if (!spoken) return;
    const { text: next, caret } = composeDictation(anchor, spoken);
    setInput(next);
    const place = () => {
      const el = inputRef.current;
      if (!el) return;
      if (el.value !== next) { window.setTimeout(place, 16); return; }
      el.focus();
      el.setSelectionRange(caret, caret);
      caretRef.current = { start: caret, end: caret };
    };
    requestAnimationFrame(place);
  };
  const toggleXfVoice = async () => {
    if (listeningRef.current) { stopXfVoice(); return; }
    // 上一段软停后还在等 final：先硬取消，避免两段识别串台
    if (voiceStopRef.current) {
      try { voiceStopRef.current.cancel?.(); } catch { /* ignore */ }
      voiceStopRef.current = null;
      voiceAnchorRef.current = null;
    }
    wake();
    if (!hasVoice()) { useApp.getState().toast('当前环境没有可用的语音识别接口', 'warn'); return; }
    const session = ++voiceSessionRef.current;
    const el = inputRef.current;
    const current = el?.value ?? input;
    const anchor = anchorFromTextarea(el, current, caretRef.current);
    const selStart = anchor.before.length;
    const selEnd = current.length - anchor.after.length;
    voiceAnchorRef.current = anchor;
    voiceFinalRef.current = '';
    voicePartialRef.current = '';
    // 点击麦克风后把光标落到插入点：无光标时在末尾；用户选区/光标则保留在原位
    requestAnimationFrame(() => {
      const t = inputRef.current;
      if (!t) return;
      t.focus();
      t.setSelectionRange(selStart, selEnd);
      caretRef.current = { start: selStart, end: selEnd };
    });
    try {
      listeningRef.current = true;
      setListening(true);
      const stop = await startBestVoice(navigator.language || 'zh-CN', (ev) => {
        if (session !== voiceSessionRef.current) return;
        if (ev.type === 'ready') { useApp.getState().toast(ev.engine === 'native' ? '在线听写不可用，已换成本机离线识别：再点麦克风或松开空格截断语音' : '已开始听写：再点麦克风或松开空格截断语音，识别完自动填入', 'info'); return; }
        if (ev.type === 'partial') { voicePartialRef.current = ev.text; applyXfVoice(); return; }
        if (ev.type === 'final') {
          const prev = voiceFinalRef.current;
          voiceFinalRef.current = prev ? `${prev} ${ev.text}` : ev.text;
          voicePartialRef.current = '';
          applyXfVoice();
          return;
        }
        if (ev.type === 'error') {
          listeningRef.current = false;
          voiceStopRef.current = null;
          voiceAnchorRef.current = null;
          setListening(false);
          const msg = ev.message === 'NO_ENGINE' ? '系统未安装语音识别语言包' : ev.message === 'NO_MIC' ? '未找到可用麦克风，请检查连接与权限' : `语音识别失败：${ev.message}`;
          useApp.getState().toast(msg, 'warn');
          return;
        }
        if (ev.type === 'end') {
          listeningRef.current = false;
          voiceStopRef.current = null;
          voiceAnchorRef.current = null;
          setListening(false);
        }
      });
      if (session !== voiceSessionRef.current) { try { stop.cancel?.(); } catch { /* ignore */ } return; }
      voiceStopRef.current = stop;
      if (!listeningRef.current) {
        // 启动过程中用户已经松手/点了停止：立即软停，仍等 final
        try { stop(); } catch { /* ignore */ }
      } else {
        setListening(true);
      }
    } catch (e) {
      if (session !== voiceSessionRef.current) return;
      listeningRef.current = false;
      voiceAnchorRef.current = null;
      setListening(false);
      useApp.getState().toast(`无法启动语音识别：${e instanceof Error ? e.message : String(e)}`, 'warn');
    }
  };

  const claim = () => {
    if (claiming || claimed) return;
    setClaiming(true); wake();
    window.setTimeout(() => {
      setClaiming(false);
      useXiaofang.getState().claim();
    }, 900);
  };

  const scrollBottom = () => window.setTimeout(() => listRef.current?.scrollTo({ top: 9e9, behavior: 'smooth' }), 30);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    wake();
    if (listeningRef.current || voiceStopRef.current) cancelXfVoice();
    setInput('');
    caretRef.current = { start: 0, end: 0 };
    scrollBottom();
    await useXiaofang.getState().send(text);
    lastAct.current = Date.now();
    scrollBottom();
  };

  const dispatch = async (tasks: string[]) => {
    wake();
    await useXiaofang.getState().dispatch(tasks);
    lastAct.current = Date.now();
    scrollBottom();
  };

  const phase: XfPhase = dispatching || mode === 'typing' ? 'typing' : mode === 'thinking' ? 'thinking' : mode === 'replying' ? 'replying' : sleeping ? 'sleeping' : mode === 'happy' ? 'happy' : 'idle';
  const statusText = phase === 'typing' ? (toolNote ? `正在调用 ${toolNote}…` : '正在敲键盘写代码…') : phase === 'thinking' ? '正在思考…' : phase === 'replying' ? '正在回复…' : phase === 'happy' ? '想到办法了！' : phase === 'sleeping' ? '打盹中…' : '待命中';
  const newChat = () => { if (busy) return; useXiaofang.getState().newChat(); setCtxOpen(false); wake(); };

  // 首次点进来：在主对话区认领小方
  if (!claimed) {
    return (
      <main className="main xf-main" data-ui="xiaofang-claim">
        <DotField />
        <div className="xf-claim-main">
          <div className="xf-claim-stage">
            <div className="xf-claim-glow" />
            <div className="xf-claim-char"><XiaoFangChar phase={claiming ? 'thinking' : 'idle'} /></div>
            <XiaoFangBadge id={badgeId} stamped={claiming} />
          </div>
          <div className="xf-claim-copy">
            <b>认领小方</b>
            <span>给小方盖一张工牌。他是你的总控 Agent：整理需求、拆活派发、选模型、盯审批、汇总进展。</span>
          </div>
          <button className={`btn primary xf-claim-btn ${claiming ? 'stamping' : ''}`} disabled={claiming} onClick={claim} data-ui="xiaofang-claim-btn">
            <Icon name={claiming ? 'check' : 'plus'} size={13} />{claiming ? '已盖章' : '认领小方 · 盖工牌'}
          </button>
        </div>
      </main>
    );
  }

  const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant');
  const lastTasks = lastAssistant ? parseTasks(lastAssistant.content) : [];
  const doneCount = sessions.filter((x) => x.messages.length > 0).length;

  return (
    <main className="main xf-main" data-ui="xiaofang-main">
      <DotField />
      <div className="xf-scroll" ref={listRef}>
        <div className="xf-flow">
          <div className="xf-hero">
            <div className="xf-hero-stage"><XiaoFangChar phase={phase} /></div>
            <div className="xf-hero-side">
              <div className="xf-hero-name"><b>小方</b><span className="xf-hero-tag">{activeTeam ? `${activeTeam.emoji} ${activeTeam.name}` : '总控 Agent'}</span></div>
              <div className="xf-hero-status">{statusText}</div>
              <XiaoFangBadge id={badgeId} small />
            </div>
            <button className={`xf-fold-btn ${foldOpen ? 'open' : ''}`} onClick={() => { wake(); setFoldOpen((o) => !o); }} data-tip={foldOpen ? '收起工作台' : '展开工作台'} data-ui="xf-fold">
              <Icon name="chevron-down" size={15} />
            </button>
          </div>

          <div className={`xf-fold ${foldOpen ? 'open' : ''}`}>
            <div className="xf-fold-inner">
              <div className="xf-card xf-profile">
                <div className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                  <span className="faint">当前模型（小方借用它说话）</span>
                  <select className="field xf-model" value={activeModel} onChange={(e) => { wake(); switchModel(activeProviderId, e.target.value); }} data-tip="选择模型">
                    {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </div>
              </div>

              {activeTeam && (
                <div className="xf-card xft-bar" data-ui="team-bar">
                  <div className="xft-bar-top">
                    <span className="xft-team-emoji" style={{ background: activeTeam.color }}>{activeTeam.emoji}</span>
                    <div className="col xft-bar-info">
                      <select className="field xft-team-select" value={activeTeam.id} onChange={(e) => { wake(); setActiveTeam(e.target.value); }} data-ui="team-switch" data-tip="切换 Agent Team">
                        {teams.map((t) => <option key={t.id} value={t.id}>{t.emoji} {t.name}（{t.members.length} 人）</option>)}
                      </select>
                      <span className="faint ellipsis">{activeTeam.description || '自定义团队'}</span>
                    </div>
                    <button className="btn small ghost" onClick={() => { wake(); setTeamOpen(true); }} data-ui="team-manage"><Icon name="agents" size={12} />管理</button>
                  </div>
                  <div className="xft-roster">
                    {activeTeam.members.length === 0 && <span className="faint xft-roster-empty">还没有下属，点「管理」添加成员、选头像并写明各自专长。</span>}
                    {activeTeam.members.map((m) => (
                      <button key={m.id} className={`xft-member-chip ${workingMemberIds.has(m.id) ? 'working' : ''}`} data-tip={`${m.name} · ${m.role}${m.skills.length ? '｜' + m.skills.join('、') : ''}`} data-ui="team-member-chip"
                        onClick={() => { wake(); setInput((v) => `${v}${v && !/\s$/.test(v) ? ' ' : ''}@${m.name} `); window.setTimeout(() => inputRef.current?.focus(), 30); }}>
                        <MemberAvatarView avatar={m.avatar} size={22} />
                        <span className="ellipsis">{m.name}</span>
                        {workingMemberIds.has(m.id) && <i className="xft-chip-dot" aria-label="正在干活" />}
                      </button>
                    ))}
                  </div>
                  <div className="xft-bar-actions">
                    <button className="btn small ghost xft-act" disabled={!activeTeam.members.length} onClick={() => { wake(); setAssignMemberId(undefined); setAssignOpen(true); }} data-ui="team-assign-open"><Icon name="send" size={11} />派活</button>
                    <button className={`xft-collab ${collab ? 'on' : ''}`} onClick={() => { wake(); setCollab(!collab); }} data-ui="team-collab" data-tip={collab ? '关闭后小方单干，不自动派活' : '打开后小方会按专长自动把子任务派给成员'} aria-pressed={collab}>
                      <span className="xft-sw"><i /></span>{collab ? '团队协作 · 开' : '单干模式'}
                    </button>
                  </div>
                </div>
              )}
              <div className="xf-stats">
                <div className="xf-stat"><b>{sessions.length}</b><span>对话</span></div>
                <div className="xf-stat"><b>{doneCount}</b><span>有内容</span></div>
                <div className="xf-stat"><b>{pendingAsks.length}</b><span>待审批</span></div>
                <div className="xf-stat"><b>{runningCount}</b><span>运行中</span></div>
              </div>
              <div className="xf-quick-links">
                <button className="xf-quick" onClick={() => { useApp.getState().setPanel('studio'); useApp.getState().setLayout({ leftVisible: true }); }}><Icon name="palette" size={12} />创作工作台</button>
                <button className="xf-quick" onClick={() => { useApp.getState().setPanel('a2a'); useApp.getState().setLayout({ leftVisible: true }); }}><Icon name="globe" size={12} />A2A 协作</button>
                <button className="xf-quick" onClick={() => { useApp.getState().setPanel('git'); useApp.getState().setLayout({ leftVisible: true }); }}><Icon name="git-branch" size={12} />Git</button>
                <button className="xf-quick" onClick={() => useWorkspace.getState().openCanvas()}><Icon name="layers" size={12} />无限画布</button>
                <button className="xf-quick" onClick={() => useApp.getState().setLayout({ leftVisible: !useApp.getState().layout.leftVisible })}><Icon name="panel-left" size={12} />侧边栏</button>
                {msgs.length > 0 && !busy && <button className="xf-quick" onClick={newChat} data-ui="xf-newchat"><Icon name="plus" size={12} />新对话</button>}
              </div>
              {pendingAsks.length > 0 && (
                <div className="xf-card xf-asks">
                  <div className="card-title" style={{ fontSize: 11.5 }}><Icon name="alert" size={11} />待审批请求</div>
                  {pendingAsks.slice(0, 4).map((a) => (
                    <div key={a.id} className="xf-ask-row" onClick={() => { useApp.getState().setXiaofangOpen(false); useApp.getState().setPanel('sessions'); }}>
                      <span className="ellipsis">{a.payload.questions[0]?.title || '请求确认'}</span>
                      <span className="tag warn">去处理</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {activeTeam && <TeamActivity teamId={activeTeam.id} />}

          <div className="xf-msgs">
            {ctxMeta.summary && (
              <div className={`xf-ctx-card ${ctxOpen ? 'open' : ''}`} data-ui="xf-ctx-summary">
                <button className="xf-ctx-head" onClick={() => { wake(); setCtxOpen((o) => !o); }}>
                  <Icon name="layers" size={12} />
                  <span>已压缩前 {ctxMeta.compacted} 条消息为上下文摘要</span>
                  <em>{ctxOpen ? '收起' : '查看摘要'}</em>
                </button>
                {ctxOpen && <pre className="xf-ctx-body">{ctxMeta.summary}</pre>}
              </div>
            )}
            {msgs.length === 0 && (
              <div className="xf-hint">
                <b>把需求交给我。</b>
                <span>整理数据直接画图表到侧栏，写文档/网页成品直出，也能拆活派发与 A2A 协作。</span>
                <div className="xf-chips">
                  {['帮我整理这份数据并画成图', '把这批改动拆成几个对话并行做', '汇总各对话当前进展和卡点'].map((t) => <button key={t} className="xf-chip" onClick={() => { wake(); setInput(t); }}>{t}</button>)}
                </div>
              </div>
            )}
            {msgs.map((m) => (
              <div key={m.id} className={`xf-msg ${m.role}`}>
                {m.role === 'assistant' && <div className="xf-msg-av"><XiaoFangChar phase={busy && m.id === msgs[msgs.length - 1]?.id ? phase : 'idle'} mini /></div>}
                <div className="xf-bubble">{m.content || (busy ? '…' : '')}</div>
              </div>
            ))}
          </div>

          {lastTasks.length > 0 && (
            <div className="xf-dispatch-row">
              <button className="btn small primary xf-dispatch" disabled={dispatching} onClick={() => void dispatch(lastTasks)} data-ui="xf-dispatch">
                <Icon name="send" size={11} />{dispatching ? '派发中…' : `派发 ${lastTasks.length} 个子任务`}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="xf-composer-dock">
        <div className={`xf-composer-box ${listening ? 'voice-on' : ''}`} data-ui="xf-composer">
          <div className="xf-mini-wrap" data-tip={statusText}>
            <XiaoFangChar phase={phase} mini />
          </div>
          <div className="xf-composer">
            <textarea ref={inputRef} className="field" rows={1} placeholder={listening ? '正在听写…再点麦克风或松开空格结束' : '告诉小方你要做什么…'} value={input}
              onChange={(e) => { wake(); setInput(e.target.value); const s = e.target.selectionStart ?? e.target.value.length; const t = e.target.selectionEnd ?? s; caretRef.current = { start: s, end: t }; }}
              onFocus={wake}
              onSelect={rememberCaret}
              onKeyUp={(e) => {
                if ((e.key === ' ' || e.code === 'Space') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
                  if (holdActiveRef.current) {
                    e.preventDefault();
                    holdActiveRef.current = false;
                    stopXfVoice();
                    return;
                  }
                  if (holdTimerRef.current !== null) {
                    window.clearTimeout(holdTimerRef.current);
                    holdTimerRef.current = null;
                    e.preventDefault();
                    insertXfSpace(e.currentTarget);
                    return;
                  }
                }
                rememberCaret();
              }}
              onMouseUp={rememberCaret}
              onBlur={() => {
                if (holdTimerRef.current !== null) { window.clearTimeout(holdTimerRef.current); holdTimerRef.current = null; }
                if (holdActiveRef.current) { holdActiveRef.current = false; stopXfVoice(); }
                rememberCaret();
              }}
              onKeyDown={(e) => {
                if ((e.key === ' ' || e.code === 'Space') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
                  // 长按空格说话：短按仍正常输入空格
                  if (holdActiveRef.current) { e.preventDefault(); return; }
                  if (listeningRef.current) return;
                  if (e.repeat) { e.preventDefault(); return; }
                  e.preventDefault();
                  if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
                  holdTimerRef.current = window.setTimeout(() => {
                    holdTimerRef.current = null;
                    holdActiveRef.current = true;
                    void toggleXfVoice();
                  }, 360);
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); }
              }} />
            {listening && (
              <span className="voice-live xf-voice-live" data-ui="xf-voice-live" aria-live="polite">
                <span className="voice-bars" aria-hidden="true"><i /><i /><i /></span>听写中
              </span>
            )}
            <button className={`btn small ghost voice-btn ${listening ? 'listening' : ''}`} style={listening ? { color: 'var(--signal)' } : undefined} onClick={() => void toggleXfVoice()} data-tip={listening ? '停止听写' : '语音输入'} data-ui="xf-voice-btn" aria-label={listening ? '停止听写' : '语音输入'} aria-pressed={listening}><Icon name="mic" size={13} /></button>
            <button className={`btn small ${busy ? 'danger' : 'primary'}`} disabled={!busy && !input.trim()} onClick={() => busy ? useXiaofang.getState().stop() : void send()} data-tip={busy ? '停止生成' : '发送'} data-ui="xf-send-btn" aria-label={busy ? '停止' : '发送'}><Icon name={busy ? 'stop' : 'arrow-right'} size={13} /></button>
          </div>
        </div>
      </div>
      {teamOpen && <TeamManager onClose={() => setTeamOpen(false)} />}
      {assignOpen && activeTeam && <TeamAssignDialog team={activeTeam} defaultMemberId={assignMemberId} onClose={() => setAssignOpen(false)} />}
    </main>
  );
}
