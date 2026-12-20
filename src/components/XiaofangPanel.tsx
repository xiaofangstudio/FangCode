// FangCode · 主对话区「小方」总 Agent（认领工牌 / 官方极简 CSS 小方 / 同步状态动画 / 需求整理与派发）
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { allCatalogModels } from '../core/catalog';
import { switchModel } from '../core/models';
import { useWorkspace } from '../core/workspace';
import { useXiaofang, parseXfTasks as parseTasks } from '../core/xiaofang';
import { useTeam } from '../core/team';
import { MemberAvatarView, TeamIconView, TeamManager } from './TeamManager';
import { TeamActivity, TeamAssignDialog } from './TeamActivity';
import { hasVoice, startBestVoice, type VoiceStop } from '../core/voice';
import { anchorFromTextarea, composeDictation, joinSpoken, type CaretRange, type DictationAnchor } from '../core/dictation';
import { DotField } from './DotField';
import { Icon } from './Icon';
import { SKILLS } from '../core/skills';
import { resolveSkills } from '../core/engine';

export { XIAOFANG_PERSONA } from '../core/xiaofang';
type XfPhase = 'idle' | 'thinking' | 'replying' | 'typing' | 'sleeping' | 'happy';

type PickerKind = 'member' | 'skill';
interface PickerState { kind: PickerKind; query: string; start: number; end: number; index: number }

const SKILL_CAT_LABEL: Record<string, string> = { code: '代码', writing: '写作', life: '生活', motion: '动效' };

/** 识别光标前最后一个 @ 或 / 触发词（必须在开头或空白/左括号后，避免误伤路径和邮箱） */
function triggerAt(value: string, caret: number): { kind: PickerKind; query: string; start: number; end: number } | null {
  const before = value.slice(0, Math.max(0, caret));
  const m = before.match(/(?:^|[\s(（])([@/])([^\s@/]{0,24})$/);
  if (!m) return null;
  const query = m[2];
  return { kind: m[1] === '@' ? 'member' : 'skill', query, start: before.length - query.length - 1, end: before.length };
}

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
  const { msgs, busy, mode, dispatching, claimed, badgeId, toolNote, ctxMeta, sleeping, draft } = useXiaofang();
  const setDraft = useXiaofang((s) => s.setDraft);
  const [input, setInput] = useState('');
  const [picker, setPicker] = useState<PickerState | null>(null);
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
  // Agent Team 工作台 / 手机端等外部预填（如「@阿码 」）→ 填入并聚焦小方输入框
  useEffect(() => {
    if (!draft || !claimed) return;
    useXiaofang.getState().wake();
    setInput(draft);
    setDraft('');
    const pos = draft.length;
    caretRef.current = { start: pos, end: pos };
    const t = triggerAt(draft, pos);
    setPicker(t ? { ...t, index: 0 } : null);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
      el.style.height = 'auto';
      el.style.height = Math.min(132, Math.max(32, el.scrollHeight)) + 'px';
    });
  }, [draft, claimed, setDraft]);
  useEffect(() => {
    if (!claimed) return;
    const onFocus = () => inputRef.current?.focus();
    window.addEventListener('fc:composer-focus', onFocus);
    return () => window.removeEventListener('fc:composer-focus', onFocus);
  }, [claimed]);
  // 点击 @ / 技能弹层外部时收起
  useEffect(() => {
    if (!picker) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.('.xf-picker, .xf-composer-box')) return;
      setPicker(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [picker]);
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
  const resizeComposer = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(132, Math.max(32, el.scrollHeight)) + 'px';
  };
  const updatePickerFromInput = (el: HTMLTextAreaElement) => {
    const t = triggerAt(el.value, el.selectionStart ?? el.value.length);
    setPicker((prev) => {
      if (!t) return null;
      if (prev && prev.kind === t.kind && prev.start === t.start && prev.end === t.end && prev.query === t.query) return prev;
      const sameQuery = !!prev && prev.kind === t.kind && prev.query === t.query;
      return { ...t, index: sameQuery ? prev!.index : 0 };
    });
  };
  const applyInput = (next: string, pos: number, keepPicker = false) => {
    wake();
    setInput(next);
    caretRef.current = { start: pos, end: pos };
    if (!keepPicker) setPicker(null);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
      el.style.height = 'auto';
      el.style.height = Math.min(132, Math.max(32, el.scrollHeight)) + 'px';
    });
  };
  const insertToken = (token: string) => {
    if (!picker) return;
    const before = input.slice(0, picker.start);
    const after = input.slice(picker.end);
    applyInput(`${before}${token}${after}`, before.length + token.length);
  };
  const openPicker = (kind: PickerKind) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? input.length;
    const end = el?.selectionEnd ?? start;
    const ch = kind === 'member' ? '@' : '/';
    const next = `${input.slice(0, start)}${ch}${input.slice(end)}`;
    wake();
    setInput(next);
    caretRef.current = { start: start + 1, end: start + 1 };
    setPicker({ kind, query: '', start, end: start + 1, index: 0 });
    requestAnimationFrame(() => {
      const n = inputRef.current;
      if (!n) return;
      n.focus();
      n.setSelectionRange(start + 1, start + 1);
      n.style.height = 'auto';
      n.style.height = Math.min(132, Math.max(32, n.scrollHeight)) + 'px';
    });
  };
  const q = picker?.query.trim().toLowerCase() ?? '';
  const memberOptions = picker?.kind === 'member' && activeTeam
    ? activeTeam.members.filter((m) => !q || `${m.name} ${m.role} ${m.skills.join(' ')}`.toLowerCase().includes(q))
    : [];
  const skillOptions = picker?.kind === 'skill'
    ? SKILLS.filter((k) => !q || `${k.id} ${k.name} ${k.desc} ${k.category} ${(k.triggers ?? []).join(' ')}`.toLowerCase().includes(q))
    : [];
  const optionCount = picker?.kind === 'member' ? memberOptions.length : skillOptions.length;
  const pickerIndex = picker ? Math.min(picker.index, Math.max(0, optionCount - 1)) : 0;
  const pickCurrent = (idx = pickerIndex) => {
    if (!picker) return;
    if (picker.kind === 'member') {
      const m = memberOptions[idx];
      if (m) insertToken(`@${m.name} `);
    } else {
      const k = skillOptions[idx];
      if (k) insertToken(`/${k.id} `);
    }
  };
  const effectiveSkillIds = useMemo(() => resolveSkills(), [picker?.kind === 'skill' ? q : '', msgs.length]);
  const mentionedNow = activeTeam ? activeTeam.members.filter((m) => m.name && input.includes(`@${m.name}`)) : [];
  const skillsNow = SKILLS.filter((k) => new RegExp(`(^|\\s)/${k.id}(?=\\s|$)`).test(input));
  const removeToken = (token: string) => {
    const next = input.replace(token, '').replace(/[ \t]{2,}/g, ' ').replace(/^\s+/, '');
    applyInput(next, Math.min(next.length, input.indexOf(token)));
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
    setPicker(null);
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
              <div className="xf-hero-name"><b>小方</b><span className="xf-hero-tag">{activeTeam ? <><Icon name={activeTeam.icon} size={10} sw={1.7} />{activeTeam.name}</> : '总控 Agent'}</span></div>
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
                    <span className="xft-team-icon" style={{ background: activeTeam.color }}><Icon name={activeTeam.icon} size={16} sw={1.7} /></span>
                    <div className="col xft-bar-info">
                      <select className="field xft-team-select" value={activeTeam.id} onChange={(e) => { wake(); setActiveTeam(e.target.value); }} data-ui="team-switch" data-tip="切换 Agent Team">
                        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}（{t.members.length} 人）</option>)}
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
                <button className="xf-quick" onClick={() => { useApp.getState().setXiaofangOpen(false); useApp.getState().setPanel('team'); useApp.getState().setLayout({ leftVisible: false }); }} data-ui="xf-quick-team"><Icon name="briefcase" size={12} />Agent Team 工作台</button>
                <button className="xf-quick" onClick={() => window.dispatchEvent(new Event('fc:open-remote'))} data-ui="xf-quick-remote"><Icon name="smartphone" size={12} />手机配对</button>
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

          <div className="xf-msgs" data-select-scope="chat" data-scope-name="对话内容">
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
                <div className="xf-bubble" data-select-scope="message" data-scope-name="消息内容">{m.content || (busy ? '…' : '')}</div>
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
        <div className="xf-compose-wrap">
          {picker && (
            <div className="xf-picker" data-ui="xf-picker" role="listbox" onMouseDown={(e) => e.preventDefault()}>
              <div className="xf-picker-head">
                <div className="xf-picker-title">
                  <span className={`xf-picker-badge ${picker.kind}`}><Icon name={picker.kind === 'member' ? 'at-sign' : 'slash'} size={12} /></span>
                  <b>{picker.kind === 'member' ? '点名团队成员' : '调用技能'}</b>
                  <span>{picker.kind === 'member' ? (activeTeam ? `${activeTeam.name} · ${activeTeam.members.length} 人` : '当前团队') : `已装 ${SKILLS.length} 个技能`}</span>
                </div>
                <em>{picker.query ? `筛选「${picker.query}」` : '↑↓ 选择 · Enter 确认 · Esc 关闭'}</em>
              </div>
              <div className="xf-picker-list">
                {picker.kind === 'member' ? (
                  memberOptions.length ? memberOptions.map((m, i) => (
                    <button key={m.id} type="button" role="option" aria-selected={i === pickerIndex} className={`xf-picker-item ${i === pickerIndex ? 'active' : ''}`} data-ui="xf-picker-member" onMouseMove={() => { if (pickerIndex !== i) setPicker((p) => p ? { ...p, index: i } : p); }} onClick={() => pickCurrent(i)}>
                      <MemberAvatarView avatar={m.avatar} size={28} />
                      <span className="xf-picker-main">
                        <span className="xf-picker-name"><b>@{m.name}</b><em>{m.role || '成员'}</em></span>
                        <span className="xf-picker-sub">{m.skills.length ? m.skills.join(' · ') : '通用'}{m.model ? ` · ${m.model}` : ''}</span>
                      </span>
                      <span className="xf-picker-pick">点名 <Icon name="arrow-right" size={11} /></span>
                    </button>
                  )) : (
                    <div className="xf-picker-empty" data-ui="xf-picker-empty">
                      <Icon name="agents" size={18} />
                      <b>{activeTeam?.members.length ? `没有匹配「${picker.query}」的成员` : '当前团队还没有成员'}</b>
                      <span>可以直接继续打字，或去 Agent Team 工作台招人。</span>
                    </div>
                  )
                ) : (
                  skillOptions.length ? skillOptions.map((k, i) => {
                    const active = effectiveSkillIds.has(k.id);
                    return (
                      <button key={k.id} type="button" role="option" aria-selected={i === pickerIndex} className={`xf-picker-item skill ${i === pickerIndex ? 'active' : ''}`} data-ui="xf-picker-skill" onMouseMove={() => { if (pickerIndex !== i) setPicker((p) => p ? { ...p, index: i } : p); }} onClick={() => pickCurrent(i)}>
                        <span className="xf-picker-badge skill"><Icon name="slash" size={13} /></span>
                        <span className="xf-picker-main">
                          <span className="xf-picker-name"><b>{k.name}</b><em className="xf-picker-id">/{k.id}</em><em className="xf-picker-cat">{SKILL_CAT_LABEL[k.category] || k.category}</em>{!k.defaultOn && <em className="xf-picker-cat off">按需启用</em>}{active && <em className="xf-picker-cat on">已启用</em>}</span>
                          <span className="xf-picker-sub">{k.desc}</span>
                        </span>
                        <span className="xf-picker-pick">调用 <Icon name="arrow-right" size={11} /></span>
                      </button>
                    );
                  }) : (
                    <div className="xf-picker-empty" data-ui="xf-picker-empty">
                      <Icon name="skills" size={18} />
                      <b>没有匹配「{picker.query}」的技能</b>
                      <span>试试技能名、id 或用途关键词；也可以去技能面板查看更多说明。</span>
                    </div>
                  )
                )}
              </div>
              <div className="xf-picker-foot">
                <span>{picker.kind === 'member' ? '插入 @姓名，可与多个成员一起点名；发送时强制派活。' : '插入 /技能id，发送时把技能说明注入小方本轮系统提示词。'}</span>
                {picker.kind === 'member' && (
                  <button type="button" className="btn small ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => { setPicker(null); try { sessionStorage.setItem('fc:team:manage', '1'); } catch { /* ignore */ } useApp.getState().setXiaofangOpen(false); useApp.getState().setPanel('team'); useApp.getState().setLayout({ leftVisible: false }); }}><Icon name="briefcase" size={11} />管理团队</button>
                )}
              </div>
            </div>
          )}
          {(mentionedNow.length > 0 || skillsNow.length > 0) && (
            <div className="xf-token-row" data-ui="xf-token-row">
              {mentionedNow.map((m) => (
                <button key={`m-${m.id}`} type="button" className="xf-token member" onClick={() => removeToken(`@${m.name}`)} data-tip="点击移除点名" data-ui="xf-token-member">
                  <MemberAvatarView avatar={m.avatar} size={15} /><span>@{m.name}</span><Icon name="x" size={10} />
                </button>
              ))}
              {skillsNow.map((k) => (
                <button key={`s-${k.id}`} type="button" className="xf-token skill" onClick={() => removeToken(`/${k.id}`)} data-tip="点击移除技能" data-ui="xf-token-skill">
                  <Icon name="slash" size={11} /><span>{k.name}</span><Icon name="x" size={10} />
                </button>
              ))}
              <span className="xf-token-tip">发送时按点名派活并注入技能</span>
            </div>
          )}
          <div className={`xf-composer-box ${listening ? 'voice-on' : ''}`} data-ui="xf-composer">
            <div className="xf-mini-wrap" data-tip={statusText}>
              <XiaoFangChar phase={phase} mini />
            </div>
            <div className="xf-composer">
              <textarea ref={inputRef} className="field" rows={1} placeholder={listening ? '正在听写…再点麦克风或松开空格结束' : '告诉小方你要做什么… 打 @ 点名成员、/ 调用技能'} value={input}
                onChange={(e) => { wake(); setInput(e.target.value); const s = e.target.selectionStart ?? e.target.value.length; const t = e.target.selectionEnd ?? s; caretRef.current = { start: s, end: t }; updatePickerFromInput(e.target); resizeComposer(); }}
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
                  if (picker && !e.nativeEvent.isComposing) {
                    if (e.key === 'ArrowDown') { e.preventDefault(); if (optionCount > 0) setPicker((p) => p ? { ...p, index: (pickerIndex + 1) % optionCount } : p); return; }
                    if (e.key === 'ArrowUp') { e.preventDefault(); if (optionCount > 0) setPicker((p) => p ? { ...p, index: (pickerIndex - 1 + optionCount) % optionCount } : p); return; }
                    if ((e.key === 'Enter' || e.key === 'Tab') && optionCount > 0) { e.preventDefault(); pickCurrent(); return; }
                    if (e.key === 'Escape') { e.preventDefault(); setPicker(null); return; }
                  }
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
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!picker) void send(); }
                }} />
              {listening && (
                <span className="voice-live xf-voice-live" data-ui="xf-voice-live" aria-live="polite">
                  <span className="voice-bars" aria-hidden="true"><i /><i /><i /></span>听写中
                </span>
              )}
              <button type="button" className="btn small ghost xf-char-btn" onClick={() => openPicker('member')} data-tip="点名团队成员（@）" data-ui="xf-at-btn" aria-label="点名团队成员"><Icon name="at-sign" size={14} /></button>
              <button type="button" className="btn small ghost xf-char-btn" onClick={() => openPicker('skill')} data-tip="调用技能（/）" data-ui="xf-skill-btn" aria-label="调用技能"><Icon name="slash" size={14} /></button>
              <button type="button" className={`btn small ghost voice-btn ${listening ? 'listening' : ''}`} style={listening ? { color: 'var(--signal)' } : undefined} onClick={() => void toggleXfVoice()} data-tip={listening ? '停止听写' : '语音输入'} data-ui="xf-voice-btn" aria-label={listening ? '停止听写' : '语音输入'} aria-pressed={listening}><Icon name="mic" size={13} /></button>
              <button type="button" className={`btn small ${busy ? 'danger' : 'primary'}`} disabled={!busy && !input.trim()} onClick={() => busy ? useXiaofang.getState().stop() : void send()} data-tip={busy ? '停止生成' : '发送'} data-ui="xf-send-btn" aria-label={busy ? '停止' : '发送'}><Icon name={busy ? 'stop' : 'arrow-right'} size={13} /></button>
            </div>
          </div>
        </div>
      </div>
      {teamOpen && <TeamManager onClose={() => setTeamOpen(false)} />}
      {assignOpen && activeTeam && <TeamAssignDialog team={activeTeam} defaultMemberId={assignMemberId} onClose={() => setAssignOpen(false)} />}
    </main>
  );
}
