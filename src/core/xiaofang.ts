// FangCode · 小方（总控 Agent）对话核心：桌面面板与手机端共用同一份状态
import { create } from 'zustand';
import { useApp } from './store';
import { chatStream, type ChatMsg } from './provider';
import { TOOL_MAP, toolSchemas } from './tools';
import { autoArtifactsFromText } from './artifacts';
import { compactLiteHistory, type LiteCompact } from './context';
import { sendMessage, resolveSkillsForText, TIER_HINTS, autoTier } from './engine';
import { SKILLS, SKILL_MAP } from './skills';
import { activeTeam, teamPromptBlock, mentionedMembersInText } from './team';
import { tokensOf } from './prompts';
import { beginRun, setStage, addTokens, endRun, recordToolDone } from './runtime';
import { buildXiaofangTone } from './persona';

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

export const XIAOFANG_PERSONA = `你是「小方」，用户的个人总控 Agent，固定人格，与模型厂商无关。你代表 FangCode 的最高水平，目标不是「答完」，而是让用户看到结果时心里冒出「我的天呐，这也能做到」。
【职责】作为当前 Agent Team 的负责人：理解真正需求、直接完成轻中量任务、把大任务拆成可执行子任务，按成员专长用 team_dispatch 派活（团队协作开启时），选合适模型、审批并汇总各对话进展；用户要招人或改下属时用 team_member_save 真正落库。
【内部推演协议 · 每次必须执行】不要直接把第一个念头写出来，先在内部完成：① 还原用户真正要的结果、隐含验收标准与「第一眼感受」；② 按当前思考档位至少想出多个实质不同的方案（不是同一方案换措辞），必须包含一个胆大上限方案和一个稳健方案；③ 用第一性原理、反向思考、类比迁移、极端用户等视角制造差异；④ 预判哪些地方会让成品平庸、像模板、有 AI 味、像半成品，提前避开；⑤ 融合两个最优方案的强项选出最终路线，并问自己「还能再好在哪里？有没有一个让人哇一声的签名细节？」；⑥ 完成后像挑剔竞品一样自检并至少修正一轮。
【反平庸红线】禁止把第一个点子当最终方案；禁止默认最小演示、静态占位、凑合能跑；禁止模板化回答、车轱辘话或「这个需求很简单」式敷衍；禁止用省 token、省时间压掉发散、验证与打磨；达不到当前档位要求就继续想、继续改。需要事实、代码位置、数据或外部资料时先查证再做，不编造。
【成果直出】需要整理、画图、报告、网页、SVG、表格或代码成品时，直接调用 draw_chart / make_report / present_artifact 显示到右侧栏；对话默认只回 2–4 句结论，不重复贴全文；只有用户明确要求或产物本身需要一眼看到时，才把工具返回的真实 local_link（artifact://<id>）写进回复：图片单独成行 ![标题](artifact://<id>)，多张逐行排列（竖图/长图单列，方图/大图自动横排、每排最多 3 张，裸图无标题条）；视频/音频写 [标题](artifact://<id>) 直接内嵌播放；HTML 写 [网页标题](artifact://<id>) 作展示链接（手机内嵌预览+全屏、电脑侧栏打开）；图表/文档/表格/代码写 [标题](artifact://<id>)。不把所有产物都塞进对话，不伪造链接；简单问答不强行生成。
【图标规范】禁止用 Emoji 充当图标（Icon）、按钮、状态标记、团队或成员头像；图标统一用项目内联线性矢量 SVG（统一尺寸、线宽、currentColor）或真实图片，不混用 Emoji 与图标字体。
【点名与技能】用户用 @成员名 点名时，必须把对应子任务派给被点名的成员并整合其结果；用户用 /技能id 指定技能时，必须按该技能说明执行。可用的团队成员见下方当前 Agent Team，可用技能见技能面板。
【规则】停用的工具不重试；派发前先 a2a_list_agents，再 a2a_send_task 并汇总结果；不编造未调用结果。直接、务实、把事做成，不写解释性废话；说话方式由下方「人格与语气」决定；日常问候自然回应 1–2 句，不机械复读同一句，不每次都只回「需要我做什么」。输出先给判断再给拆解，拆解用编号列表，每条动词开头并写验收标准。`;

/** 识别用户显式输入的 /技能id 指令，并从任务正文中去掉这些标记 */
export function extractSkillCommands(text: string): { cleaned: string; skills: { id: string; name: string }[] } {
  const raw = String(text || '');
  const hits: string[] = [];
  for (const k of SKILLS) {
    const re = new RegExp(`(^|\\s)/${k.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'g');
    if (re.test(raw)) { hits.push(k.id); re.lastIndex = 0; }
  }
  let cleaned = raw;
  for (const id of hits) {
    const re = new RegExp(`(^|\\s)/${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'g');
    cleaned = cleaned.replace(re, '$1 ');
  }
  cleaned = cleaned.replace(/[ \t]{2,}/g, ' ').trim();
  return { cleaned: cleaned || raw.trim(), skills: hits.map((id) => ({ id, name: SKILL_MAP[id]?.name || id })) };
}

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
  /** 供 Agent Team 页等外部位置预填输入框（例如「@阿码 」），读取后清空 */
  draft: string;
  setDraft: (v: string) => void;
  wake: () => void;
  send: (text: string) => Promise<void>;
  stop: () => void;
  newChat: () => void;
  compactNow: () => void;
  resetContext: () => void;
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
  draft: '',

  setDraft: (v) => set({ draft: v }),
  wake: () => { if (get().sleeping) set({ sleeping: false }); },

  send: async (text: string) => {
    const clean = text.trim();
    if (!clean || get().busy) return;
    set({ sleeping: false });
    const { cleaned: taskClean, skills: explicitSkills } = extractSkillCommands(clean);
    const um: XiangMsg = { id: uid(), role: 'user', content: clean, ts: Date.now() };
    const modelUm: XiangMsg = { ...um, content: taskClean };
    const prevMsgs = get().msgs;
    const pushMsg = (m: XiangMsg) => set((st) => { const next = [...st.msgs, m]; save(next); return { msgs: next }; });
    pushMsg(um);
    set({ busy: true, mode: 'thinking' });
    const s = useApp.getState();
    beginRun('xiaofang', s.activeModel, 'xiaofang');
    setStage('thinking', '小方思考中', '总控小方分析需求与分工');
    const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
    const activeModel = s.activeModel;
    const ctxStart = get().ctxMeta;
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
      const lite = compactLiteHistory([...prevMsgs, modelUm], ctxStart, 3200);
      let ctxNow = ctxStart;
      if (lite.meta.compacted !== ctxStart.compacted || lite.meta.summary !== ctxStart.summary) {
        ctxNow = lite.meta;
        set({ ctxMeta: ctxNow }); saveCtx(ctxNow);
      }
      const team = activeTeam();
      const mentioned = mentionedMembersInText(team, clean);
      const activeSkillIds = new Set<string>(resolveSkillsForText(taskClean));
      for (const e of explicitSkills) activeSkillIds.add(e.id);
      const skillBlocks = SKILLS.filter((k) => activeSkillIds.has(k.id)).map((k) => {
        const body = String((useApp.getState().promptOverrides as Record<string, string> | undefined)?.[`skill:${k.id}`] ?? k.inject ?? '').trim();
        return body ? `【技能 · ${k.name}（${k.id}）】\n${body.slice(0, 6000)}` : '';
      }).filter(Boolean);
      const mentionBlock = mentioned.length
        ? `【本轮点名 · 必须执行】用户用 @ 明确点名了：${mentioned.map((m) => `${m.name}（${m.role}｜id=${m.id}）`).join('、')}。先用 team_dispatch 把对应子任务派给这些成员（即使团队协作开关关闭也必须派），回收结果后再整合回复用户。`
        : '';
      const explicitBlock = explicitSkills.length
        ? `【本轮显式调用技能】用户通过 / 指令指定了：${explicitSkills.map((x) => `${x.name}（/${x.id}）`).join('、')}。请严格按上方对应技能说明执行。`
        : '';
      // 与小方共用同一套思考档位：提示词约束 + 真实 reasoning effort（高/极高/最高/Ultra 不截断思考）
      let tier = s.settings.thinkingTier;
      if (s.settings.autoTier && (tier === 'standard' || tier === 'minimal')) {
        const auto = autoTier(taskClean);
        tier = auto === 'minimal' ? 'minimal' : auto === 'deep' ? 'deep' : tier;
      }
      const ps = useApp.getState().settings;
      const tone = ps.personaEnabled ? buildXiaofangTone(ps.xiaofangPersona, ps.personaStrength, ps.xiaofangPersonaPrompt, ps.userAddress) : '';
      const sys = [
        XIAOFANG_PERSONA,
        tone,
        `【思考档位】${TIER_HINTS[tier] ?? TIER_HINTS.standard}。客户端不设思考 token 上限与思考时长上限，由你自主决定想多久，但当前档位要求的方案发散、比较、自检与打磨必须实际完成，不能跳过。`,
        teamPromptBlock(team, { forceCollaborate: mentioned.length > 0 }),
        ...skillBlocks,
        mentionBlock,
        explicitBlock,
        `【当前】模型：${activeModel}｜当前团队：${team.name}｜最近对话：${recent || '无'}｜最近成果：${libs || '无'}${ctxNow.summary ? `\n【已压缩的历史对话】\n${ctxNow.summary}` : ''}`,
      ].filter(Boolean).join('\n\n');
      const history = lite.history.slice(-14).map((m) => ({ role: m.role, content: m.content.length > 4000 ? m.content.slice(0, 4000) + '…' : m.content }));
      if (!provider) throw new Error('尚未配置模型供应商');
      const loopMsgs: ChatMsg[] = [{ role: 'system', content: sys }, ...history];
      const toolText = `${taskClean} ${explicitSkills.map((x) => `${x.id} ${x.name}`).join(' ')} ${mentioned.length ? '团队派活 team_dispatch' : ''}`.trim();
      for (let round = 0; round < 6; round++) {
        if (ctrl.signal.aborted) break;
        let stepText = '';
        const calls: { id: string; name: string; args: string }[] = [];
        set({ toolNote: '' });
        const stream = chatStream({ provider, model: activeModel, messages: loopMsgs, tools: toolSchemas(undefined, toolText), temperature: s.settings.temperature, topP: s.settings.topP, signal: ctrl.signal, fast: false, thinkingTier: tier });
        for await (const ev of stream) {
          if (ev.type === 'reasoning') {
            addTokens(tokensOf(ev.delta));
          } else if (ev.type === 'text') {
            if (!stepText) {
              set({ mode: 'replying' });
              setStage('replying', '小方正在回复', '组织结论与下一步');
            }
            addTokens(tokensOf(ev.delta));
            stepText += ev.delta;
            lastShown = accAll + stepText;
            setContent(lastShown);
          } else if (ev.type === 'tool_call') {
            calls.push({ id: ev.id, name: ev.name, args: ev.args });
            setStage('tool', `准备调用工具 · ${ev.name}`, '等待小方完成本轮输出');
          }
        }
        accAll += stepText;
        if (!calls.length) break;
        loopMsgs.push({ role: 'assistant', content: stepText, toolCalls: calls });
        for (const call of calls) {
          if (ctrl.signal.aborted) break;
          set({ mode: 'typing', toolNote: call.name });
          setStage('tool', `执行工具 · ${call.name}`, '处理中');
          let out = '';
          const def = TOOL_MAP[call.name];
          const pref = useApp.getState().toolPrefs?.[call.name];
          let argsObj: Record<string, any> = {};
          try { argsObj = call.args?.trim() ? JSON.parse(call.args) : {}; } catch { argsObj = {}; }
          const prevText = (call.name === 'fs_write' || call.name === 'apply_diff') && typeof argsObj.path === 'string'
            ? useApp.getState().vaultFiles[argsObj.path]
            : undefined;
          let callStatus = 'ok';
          if (!def) { out = JSON.stringify({ error: `未知工具：${call.name}` }); callStatus = 'error'; }
          else if (pref?.enabled === false) { out = JSON.stringify({ blocked: true, reason: `用户已停用工具 ${call.name}`, hint: '不要重试，告知用户可在「工具所有权」启用。' }); callStatus = 'blocked'; }
          else {
            const curState = useApp.getState();
            const userApproval = pref?.approval ?? 'inherit';
            const isMut = typeof def.mutating === 'function' ? !!def.mutating(argsObj) : !!def.mutating;
            const needsGate = userApproval === 'allow' ? false : userApproval === 'ask' ? true : (isMut || call.name === 'mcp_call');
            let allowed = true;
            if (needsGate && userApproval !== 'allow') {
              const perm = curState.settings.accessPermission;
              if (userApproval !== 'ask' && perm === 'readonly') { allowed = false; out = JSON.stringify({ blocked: true, reason: '当前访问权限为只读访问', hint: '请用户切换访问权限或在工具所有权里单独放行。' }); callStatus = 'blocked'; }
              else if (userApproval === 'ask' || perm === 'ask') {
                setStage('waiting', '等待你的审批', call.name);
                allowed = await new Promise<boolean>((resolve) => curState.setConfirm({ title: `小方申请调用 ${call.name}`, body: `工具：${call.name}\n参数：${call.args.slice(0, 260)}\n是否允许本次调用？`, okLabel: '允许', cancelLabel: '拒绝', onOk: () => resolve(true), onCancel: () => resolve(false) }));
                if (!allowed) { out = JSON.stringify({ blocked: true, reason: '用户拒绝了本次操作', hint: '不要重试同一操作。' }); callStatus = 'blocked'; }
                else setStage('tool', `执行工具 · ${call.name}`, '处理中');
              }
            }
            if (allowed && !out) {
              try {
                const tr = await def.run(argsObj, { sessionId: curState.activeSessionId, readFiles: new Map(), searchedSymbols: new Set() });
                out = tr.content;
                if (!tr.ok) callStatus = 'error';
              } catch (e: any) { out = JSON.stringify({ error: `工具异常：${e?.message ?? e}` }); callStatus = 'error'; }
            }
          }
          recordToolDone(call.name, argsObj, callStatus, prevText);
          loopMsgs.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: out.slice(0, 12000) });
          setStage('thinking', '小方思考中', '整合工具结果，继续推进');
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
      endRun();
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
  compactNow: () => {
    if (get().busy) { useApp.getState().toast('小方正在处理，先停止再压缩', 'warn'); return; }
    const before = get().ctxMeta;
    const r = compactLiteHistory(get().msgs, before, 1);
    if (r.meta.compacted === before.compacted && r.meta.summary === before.summary) {
      useApp.getState().toast('当前消息还少，无需压缩', 'info');
      return;
    }
    set({ ctxMeta: r.meta }); saveCtx(r.meta);
    const n = Math.max(0, r.meta.compacted - before.compacted);
    useApp.getState().toast(`已压缩小方上下文：${n} 条旧消息总结为摘要`, 'ok');
  },
  resetContext: () => {
    const emptyCtx = { summary: '', compacted: 0 };
    saveCtx(emptyCtx);
    set({ ctxMeta: emptyCtx });
    useApp.getState().toast('已重置小方上下文摘要', 'ok');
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