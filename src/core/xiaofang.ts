// FangCode · 小方（总控 Agent）对话核心：桌面面板与手机端共用同一份状态
import { create } from 'zustand';
import { useApp } from './store';
import { chatStream, type ChatMsg } from './provider';
import { TOOL_MAP, toolSchemas } from './tools';
import { autoArtifactsFromText } from './artifacts';
import { compactLiteHistory, type LiteCompact } from './context';
import { sendMessage } from './engine';
import { activeTeam, teamPromptBlock } from './team';

export interface XiangMsg { id: string; role: 'user' | 'assistant'; content: string; ts: number }
export type XfPhase = 'none' | 'thinking' | 'replying' | 'typing' | 'happy';

const CHAT_KEY = 'fangcode:xiaofang:chat';
const CTX_KEY = 'fangcode:xiaofang:ctx';
const CLAIM_KEY = 'fangcode:xiaofang:claimed';
const BADGE_KEY = 'fangcode:xiaofang:badgeId';
const uid = () => 'xm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const load = (): XiangMsg[] => { try { const r = localStorage.getItem(CHAT_KEY); const a = r ? JSON.parse(r) : []; return Array.isArray(a) ? a : []; } catch { return []; } };
const save = (list: XiangMsg[]) => { try { localStorage.setItem(CHAT_KEY, JSON.stringify(list.slice(-200))); } catch { /* ignore */ } };
const loadCtx = (): LiteCompact => { try { const r = localStorage.getItem(CTX_KEY); const j = r ? JSON.parse(r) : null; if (j && typeof j.summary === 'string') return { summary: j.summary, compacted: Math.max(0, Number(j.compacted) || 0) }; } catch { /* ignore */ } return { summary: '', compacted: 0 }; };
const saveCtx = (m: LiteCompact) => { try { localStorage.setItem(CTX_KEY, JSON.stringify(m)); } catch { /* ignore */ } };

export const XIAOFANG_PERSONA = `你是「小方」，用户的个人总控 Agent，固定人格，与模型厂商无关。
【职责】作为当前 Agent Team 的负责人：理解需求、直接完成轻中量任务、把大任务拆成可执行子任务，按成员专长用 team_dispatch 派活（团队协作开启时），选合适模型、审批并汇总各对话进展；用户要招人或改下属时用 team_member_save 真正落库。
【成果直出】需要整理、画图、报告、网页、SVG、表格或代码成品时，直接调用 draw_chart / make_report / present_artifact 显示到右侧栏；对话只回 2–4 句结论，不重复贴全文，不让用户二次点击；简单问答不强行生成。
【规则】停用的工具不重试；派发前先 a2a_list_agents，再 a2a_send_task 并汇总结果；不编造未调用结果。沉稳、直接、务实，不卖萌、不客套、不写解释性废话；日常问候自然回应 1–2 句，不机械复读同一句，不每次都只回「需要我做什么」。输出先给判断再给拆解，拆解用编号列表，每条动词开头并写验收标准。`;

export function parseXfTasks(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  for (const l of lines) {
    const m = l.match(/^(?:→|-\s*任务[:：]|\d+[.、)]\s*)(.+)$/);
    if (m && m[1].trim().length > 4) out.push(m[1].replace(/^\*\*|\*\*$/g, '').trim());
  }
  return out.slice(0, 6);
}

interface XfState {
  msgs: XiangMsg[];
  busy: boolean;
  mode: XfPhase;
  dispatching: boolean;
  claimed: boolean;
  badgeId: string;
  toolNote: string;
  ctxMeta: LiteCompact;
  sleeping: boolean;
  wake: () => void;
  send: (text: string) => Promise<void>;
  stop: () => void;
  newChat: () => void;
  claim: () => void;
  dispatch: (tasks: string[]) => Promise<void>;
}

let abortCtl: AbortController | null = null;

export const useXiaofang = create<XfState>((set, get) => ({
  msgs: load(),
  busy: false,
  mode: 'none',
  dispatching: false,
  claimed: (() => { try { return typeof localStorage !== 'undefined' && localStorage.getItem(CLAIM_KEY) === '1'; } catch { return false; } })(),
  badgeId: (() => { try { return localStorage.getItem(BADGE_KEY) || 'XF-001'; } catch { return 'XF-001'; } })(),
  toolNote: '',
  ctxMeta: loadCtx(),
  sleeping: false,

  wake: () => { if (get().sleeping) set({ sleeping: false }); },

  send: async (text: string) => {
    const clean = text.trim();
    if (!clean || get().busy) return;
    set({ sleeping: false });
    const um: XiangMsg = { id: uid(), role: 'user', content: clean, ts: Date.now() };
    const pushMsg = (m: XiangMsg) => set((st) => { const next = [...st.msgs, m]; save(next); return { msgs: next }; });
    pushMsg(um);
    set({ busy: true, mode: 'thinking' });
    const s = useApp.getState();
    const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
    const activeModel = s.activeModel;
    const ctxStart = get().ctxMeta;
    const historyMsgs = get().msgs;
    const aid = uid();
    pushMsg({ id: aid, role: 'assistant', content: '', ts: Date.now() });
    const artBefore = useApp.getState().artifacts.length;
    let solved = false;
    let accAll = '';
    let lastShown = '';
    const ctrl = new AbortController();
    abortCtl = ctrl;
    const setContent = (c: string) => set((st) => { const next = st.msgs.map((m) => m.id === aid ? { ...m, content: c } : m); save(next); return { msgs: next }; });
    try {
      const recent = s.sessions.slice(-6).map((x) => x.title).join('、');
      const libs = useApp.getState().artifacts.slice(0, 4).map((a) => `${a.kind}:${a.title}`).join('、');
      const lite = compactLiteHistory([...historyMsgs, um], ctxStart, 3200);
      let ctxNow = ctxStart;
      if (lite.meta.compacted !== ctxStart.compacted || lite.meta.summary !== ctxStart.summary) {
        ctxNow = lite.meta;
        set({ ctxMeta: ctxNow }); saveCtx(ctxNow);
      }
      const team = activeTeam();
      const sys = `${XIAOFANG_PERSONA}\n${teamPromptBlock(team)}\n【当前】模型：${activeModel}｜当前团队：${team.name}｜最近对话：${recent || '无'}｜最近成果：${libs || '无'}${ctxNow.summary ? `\n【已压缩的历史对话】\n${ctxNow.summary}` : ''}`;
      const history = lite.history.slice(-14).map((m) => ({ role: m.role, content: m.content.length > 4000 ? m.content.slice(0, 4000) + '…' : m.content }));
      if (!provider) throw new Error('尚未配置模型供应商');
      const loopMsgs: ChatMsg[] = [{ role: 'system', content: sys }, ...history];
      for (let round = 0; round < 6; round++) {
        if (ctrl.signal.aborted) break;
        let stepText = '';
        const calls: { id: string; name: string; args: string }[] = [];
        set({ toolNote: '' });
        const stream = chatStream({ provider, model: activeModel, messages: loopMsgs, tools: toolSchemas(undefined, clean), temperature: s.settings.temperature, topP: s.settings.topP, signal: ctrl.signal, fast: false });
        for await (const ev of stream) {
          if (ev.type === 'text') {
            if (!stepText) set({ mode: 'replying' });
            stepText += ev.delta;
            lastShown = accAll + stepText;
            setContent(lastShown);
          } else if (ev.type === 'tool_call') {
            calls.push({ id: ev.id, name: ev.name, args: ev.args });
          }
        }
        accAll += stepText;
        if (!calls.length) break;
        loopMsgs.push({ role: 'assistant', content: stepText, toolCalls: calls });
        for (const call of calls) {
          if (ctrl.signal.aborted) break;
          set({ mode: 'typing', toolNote: call.name });
          let out = '';
          const def = TOOL_MAP[call.name];
          const pref = useApp.getState().toolPrefs?.[call.name];
          let argsObj: Record<string, any> = {};
          try { argsObj = call.args?.trim() ? JSON.parse(call.args) : {}; } catch { argsObj = {}; }
          if (!def) out = JSON.stringify({ error: `未知工具：${call.name}` });
          else if (pref?.enabled === false) out = JSON.stringify({ blocked: true, reason: `用户已停用工具 ${call.name}`, hint: '不要重试，告知用户可在「工具所有权」启用。' });
          else {
            const curState = useApp.getState();
            const userApproval = pref?.approval ?? 'inherit';
            const isMut = typeof def.mutating === 'function' ? !!def.mutating(argsObj) : !!def.mutating;
            const needsGate = userApproval === 'allow' ? false : userApproval === 'ask' ? true : (isMut || call.name === 'mcp_call');
            let allowed = true;
            if (needsGate && userApproval !== 'allow') {
              const perm = curState.settings.accessPermission;
              if (userApproval !== 'ask' && perm === 'readonly') { allowed = false; out = JSON.stringify({ blocked: true, reason: '当前访问权限为只读访问', hint: '请用户切换访问权限或在工具所有权里单独放行。' }); }
              else if (userApproval === 'ask' || perm === 'ask') {
                allowed = await new Promise<boolean>((resolve) => curState.setConfirm({ title: `小方申请调用 ${call.name}`, body: `工具：${call.name}\n参数：${call.args.slice(0, 260)}\n是否允许本次调用？`, okLabel: '允许', cancelLabel: '拒绝', onOk: () => resolve(true), onCancel: () => resolve(false) }));
                if (!allowed) out = JSON.stringify({ blocked: true, reason: '用户拒绝了本次操作', hint: '不要重试同一操作。' });
              }
            }
            if (allowed && !out) {
              try {
                out = (await def.run(argsObj, { sessionId: curState.activeSessionId, readFiles: new Map(), searchedSymbols: new Set() })).content;
              } catch (e: any) { out = JSON.stringify({ error: `工具异常：${e?.message ?? e}` }); }
            }
          }
          loopMsgs.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: out.slice(0, 12000) });
        }
        set({ mode: 'thinking' });
      }
      const created = useApp.getState().artifacts.length > artBefore;
      if (ctrl.signal.aborted) {
        const kept = accAll || lastShown;
        if (!kept.trim() && !created) { accAll = '已停止。'; setContent(accAll); }
        else { accAll = kept; setContent(kept); }
        solved = !!accAll.trim();
      } else {
        if (accAll.trim()) setContent(accAll);
        else if (created) { accAll = '已生成并显示在右侧栏。'; setContent(accAll); }
        else accAll = '（模型没有返回内容，检查当前供应商配置后重试）';
        if (!accAll.trim() || accAll.includes('模型没有返回内容')) { setContent(accAll); }
        else solved = true;
        if (solved && !created && useApp.getState().artifacts.length === artBefore) {
          try { autoArtifactsFromText(accAll, useApp.getState().activeSessionId); } catch { /* ignore */ }
        }
      }
    } catch (e: any) {
      if (ctrl.signal.aborted) {
        const kept = accAll || lastShown;
        if (!kept.trim()) setContent('已停止。');
        else { accAll = kept; solved = true; }
      } else {
        set((st) => { const next = st.msgs.map((m) => m.id === aid ? { ...m, content: `调用失败：${String(e?.message ?? e).slice(0, 180)}` } : m); save(next); return { msgs: next }; });
      }
    } finally {
      if (abortCtl === ctrl) abortCtl = null;
      set({ busy: false, toolNote: '', mode: solved ? 'happy' : 'none' });
      if (solved) window.setTimeout(() => { if (get().mode === 'happy') set({ mode: 'none' }); }, 2600);
    }
  },

  stop: () => { try { abortCtl?.abort(); } catch { /* ignore */ } },
  newChat: () => {
    if (get().busy) return;
    save([]);
    const emptyCtx = { summary: '', compacted: 0 };
    saveCtx(emptyCtx);
    set({ msgs: [], ctxMeta: emptyCtx, toolNote: '', sleeping: false });
    useApp.getState().toast('已开始新对话', 'ok');
  },
  claim: () => {
    if (get().claimed) return;
    const nextId = 'XF-' + String(Math.floor(100 + Math.random() * 900));
    set({ badgeId: nextId, claimed: true });
    try { localStorage.setItem(CLAIM_KEY, '1'); localStorage.setItem(BADGE_KEY, nextId); } catch { /* ignore */ }
    window.setTimeout(() => useApp.getState().toast('小方已领取工牌，开始工作', 'ok'), 500);
  },
  dispatch: async (tasks: string[]) => {
    if (!tasks.length || get().dispatching) return;
    set({ dispatching: true, mode: 'typing', sleeping: false });
    try {
      for (const t of tasks.slice(0, 4)) {
        const title = t.slice(0, 22);
        const nid = useApp.getState().newSession(title);
        useApp.getState().setPanel('sessions');
        await sendMessage(t, { sessionId: nid });
      }
      useApp.getState().toast(`已派发 ${Math.min(tasks.length, 4)} 个对话任务`, 'ok');
    } catch (e: any) { useApp.getState().toast(`派发失败：${String(e?.message ?? e).slice(0, 120)}`, 'warn'); }
    finally { set({ dispatching: false, mode: 'none' }); }
  },
}));

export function xiaofangPhaseState(): 'idle' | 'thinking' | 'replying' | 'typing' | 'happy' | 'sleeping' {
  const s = useXiaofang.getState();
  if (s.dispatching || s.mode === 'typing') return 'typing';
  if (s.mode === 'thinking') return 'thinking';
  if (s.mode === 'replying') return 'replying';
  if (s.sleeping) return 'sleeping';
  if (s.mode === 'happy') return 'happy';
  return 'idle';
}