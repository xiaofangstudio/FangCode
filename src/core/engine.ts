// FangCode · 编排核心：流式 → 思考双闸 → 工具调用（技能拦截）→ 结果回填 → 再流
import { useApp, uid } from './store';
import { BASE_BLOCKS, SCENE_BLOCKS, SCENES, assemblePrompt, tokensOf, LIBRARY } from './prompts';
import { SKILLS, SKILL_MAP, createSkillCtx, runSkillWrappers, runPostChecks } from './skills';
import { buildPersonaPrompt, PERSONA_PACKS } from './persona';
import { chatStream, type ChatMsg } from './provider';
import { TOOL_MAP, toolSchemas } from './tools';
import { estimateCost, detectVendor } from './catalog';
import type { Message, Session, ToolCall } from './types';

let abortCtl: AbortController | null = null;
let abortReason: 'user' | 'token' | 'time' | 'timeout' | null = null;
let gateTimer: number | undefined;

export function isRunning(): boolean { return abortCtl !== null; }

export function stopGeneration(reason: 'user' | 'token' | 'time' | 'timeout' = 'user'): void {
  abortReason = reason;
  abortCtl?.abort();
}

export function resolveSkills(): Set<string> {
  const s = useApp.getState();
  const out = new Set<string>();
  for (const k of SKILLS) if (k.defaultOn) out.add(k.id);
  const apply = (map: Record<string, 'on' | 'off'> | undefined) => {
    if (!map) return;
    for (const [id, v] of Object.entries(map)) { if (v === 'on') out.add(id); else out.delete(id); }
  };
  apply(s.skillGlobal);
  apply(s.skillProject[s.project]);
  apply(s.skillSession[s.activeSessionId]);
  return out;
}

/** 按任务自动选档：改动 <20 行 → 极简；提到架构/设计 → 深度 */
export function autoTier(text: string): 'minimal' | 'standard' | 'deep' {
  if (/架构|设计|重构|系统性|方案对比|深入|为什么/.test(text)) return 'deep';
  if (text.length < 24 && /改|换|删|加|查/.test(text)) return 'minimal';
  return 'standard';
}

export function tierTokenLimit(tier: string): number {
  return tier === 'minimal' ? 512 : tier === 'standard' ? 2000 : tier === 'deep' ? 8000 : 0;
}

function selectSceneBlocks(text: string): string[] {
  let best: string[] = ['code-locate', 'code-frontend'];
  let bestScore = 0;
  for (const sc of SCENES) {
    const score = sc.keywords.reduce((n, k) => n + (text.toLowerCase().includes(k) ? 1 : 0), 0);
    if (score > bestScore) { bestScore = score; best = sc.blocks; }
  }
  return best;
}

/** 组装系统提示词（四层拼装：全局 → 场景 → 技能注入 → 项目 / 会话覆盖） */
export function buildSystemPrompt(userText: string, session: Session): { text: string; sections: ReturnType<typeof assemblePrompt>['sections']; blockIds: string[]; sceneName: string } {
  const s = useApp.getState();
  const activeSkills = resolveSkills();
  const skillInjections = SKILLS.filter((k) => activeSkills.has(k.id)).map((k) => ({ id: k.id, name: k.name, text: s.promptOverrides[`skill:${k.id}`] ?? k.inject ?? '' })).filter((x) => x.text.trim());
  const sceneBlocks = selectSceneBlocks(userText);
  const blockIds = [...BASE_BLOCKS.map((b) => b.id), ...sceneBlocks];
  const matchedScene = SCENES.find((sc) => sc.blocks[0] === sceneBlocks[0])?.name ?? '通用';
  // 提示词库按场景自动选装（ui/ 相关），上限 6000 token
  const libItems = LIBRARY.filter((l) => (sceneBlocks.includes('code-frontend') || sceneBlocks.includes('code-locate') ? l.category === 'ui' || l.category === 'meta' : l.category === 'meta'));
  let libBudget = 2200;
  const libText: string[] = [];
  for (const it of libItems) {
    const tok = tokensOf(it.body) + 10;
    if (libBudget - tok < 0) break;
    libBudget -= tok;
    libText.push(`### ${it.title}\n${it.body}`);
  }
  let persona = '';
  if (s.settings.personaEnabled) {
    const vendor = s.settings.personaVendor !== 'custom' ? s.settings.personaVendor : detectVendor(s.activeModel, s.providers.find((p) => p.id === s.activeProviderId)?.name ?? '', s.activeProviderId);
    persona = buildPersonaPrompt(s.settings.personaImport?.persona ? 'custom' : vendor, s.settings.personaStrength);
    if (s.settings.personaImport?.persona) persona += `\n自定义人格：${s.settings.personaImport.persona}`;
    if (packExists(vendor) === false) persona = buildPersonaPrompt('custom', s.settings.personaStrength);
  }
  const overridden = blockIds.map((id) => s.promptOverrides[id] ?? [...BASE_BLOCKS, ...SCENE_BLOCKS].find((b) => b.id === id)?.body ?? '');
  const sceneId = SCENES.find((sc) => sc.blocks[0] === sceneBlocks[0])?.id;
  const assembled = assemblePrompt({
    blockIds: [],
    sceneId,
    skillInjections,
    projectPrompt: session.projectOverride,
    sessionPrompt: session.sessionOverride,
    persona,
    extra: libText.length ? `【规格库·按场景选装】\n${libText.join('\n\n')}` : undefined,
  });
  // 覆盖后的板块正文替换默认正文
  let idx = 0;
  for (const sec of assembled.sections) {
    if (sec.layer === 'base' && idx < overridden.length) { sec.body = overridden[idx]; idx++; }
  }
  assembled.text = assembled.sections.map((x) => `## ${x.title}\n${x.body}`).join('\n\n');
  return { text: assembled.text, sections: assembled.sections, blockIds, sceneName: matchedScene };
}

function packExists(v: string) { return Boolean(PERSONA_PACKS[v]); }

function sessionToChatMsgs(session: Session, system: string): ChatMsg[] {
  const msgs: ChatMsg[] = [{ role: 'system', content: system }];
  for (const m of session.messages) {
    if (m.role === 'user') msgs.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      if (m.error && !m.content && !m.toolCalls?.length) continue;
      if (m.toolCalls?.length) {
        msgs.push({ role: 'assistant', content: m.content || '', toolCalls: m.toolCalls.map((c) => ({ id: c.id, name: c.name, args: c.args })) });
        for (const c of m.toolCalls) {
          if (c.result !== undefined) msgs.push({ role: 'tool', content: c.result, toolCallId: c.id, toolName: c.name });
        }
      } else if (m.content) msgs.push({ role: 'assistant', content: m.content });
    }
  }
  return msgs;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 主循环：发送一条用户消息并跑到结束 */
export async function sendMessage(text: string, opts?: { silent?: boolean }): Promise<void> {
  const s = useApp.getState();
  if (s.runningSessionId) { s.toast('当前有任务在跑，请等它结束或先点停止', 'warn'); return; }
  const sid = s.activeSessionId;
  const cleanText = text.trim();
  if (!cleanText) return;
  const attachmentNote = s.attachments.length ? `\n\n【附件】\n${s.attachments.map((a) => `- ${a.name}（${a.kind}，${a.size} 字节）${a.path ? ' · 路径 ' + a.path : ''}${a.executable ? ' · 可执行文件，未运行' : ''}${a.content ? '\n' + a.content.slice(0, 2000) : ''}`).join('\n')}` : '';
  const userMsg: Message = { id: uid('m_'), role: 'user', content: cleanText + attachmentNote, createdAt: Date.now() };
  useApp.getState().pushMessage(sid, userMsg);
  // 自动标题 + 清除附件
  const sess = useApp.getState().sessions.find((x) => x.id === sid);
  if (sess && sess.title === '新会话' && sess.messages.length <= 1) useApp.getState().renameSession(sid, cleanText.slice(0, 18) || '新会话');
  if (s.attachments.length) useApp.setState({ attachments: [] });
  await runLoop(sid);
  void opts;
}

async function runLoop(sid: string): Promise<void> {
  const store = useApp.getState();
  const controller = new AbortController();
  abortCtl = controller; abortReason = null;
  useApp.setState({ runningSessionId: sid });

  const skillCtx = createSkillCtx();
  try {
    for (let step = 0; step < 8; step++) {
      const s = useApp.getState();
      const session = s.sessions.find((x) => x.id === sid);
      if (!session) break;
      const lastUser = [...session.messages].reverse().find((m) => m.role === 'user');
      const userText = lastUser?.content ?? '';
      const sys = buildSystemPrompt(userText, session);
      const chatMsgs = sessionToChatMsgs(session, sys.text);
      const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
      const activeSkills = resolveSkills();
      skillCtx.skillOn = (id) => activeSkills.has(id);

      // 思考档位与闸值
      let tier = s.settings.thinkingTier;
      if (s.settings.autoTier) { const auto = autoTier(userText); tier = auto === 'minimal' && s.settings.thinkingTier !== 'unlimited' ? 'minimal' : auto === 'deep' ? 'deep' : s.settings.thinkingTier; }
      const tokenLimit = tierTokenLimit(tier) || s.settings.thinkingTokenLimit;
      const timeLimitMs = s.settings.thinkingTimeLimitSec * 1000;

      const asstId = uid('m_');
      const startedAt = Date.now();
      const asst: Message = {
        id: asstId, role: 'assistant', content: '', createdAt: startedAt, model: s.activeModel, providerId: s.activeProviderId,
        thinking: { active: true, text: '', tokens: 0, startedAt, truncatedBy: null },
        toolCalls: [],
      };
      s.pushMessage(sid, asst);

      const toolCalls: ToolCall[] = [];
      let textAcc = '';
      const patch = (p: Partial<Message>) => useApp.getState().updateMessage(sid, asstId, p);
      const thinkState = asst.thinking!;
      let tokensIn = 0, tokensOut = 0;

      // 时长闸 + token 闸（先到先停）
      let gateFired = false;
      if (gateTimer) window.clearInterval(gateTimer);
      gateTimer = window.setInterval(() => {
        const cur = useApp.getState().sessions.find((x) => x.id === sid)?.messages.find((m) => m.id === asstId);
        if (!cur?.thinking?.active) return;
        if (timeLimitMs > 0 && Date.now() - thinkState.startedAt >= timeLimitMs) {
          gateFired = true; stopGeneration('time');
        }
      }, 200);

      try {
        const stream = chatStream({
          provider, model: s.activeModel, messages: chatMsgs, tools: toolSchemas(),
          temperature: s.settings.temperature, topP: s.settings.topP, signal: controller.signal,
        });
        for await (const ev of stream) {
          if (ev.type === 'reasoning') {
            if (thinkState.active) {
              thinkState.text += ev.delta;
              thinkState.tokens = Math.max(thinkState.tokens, tokensOf(thinkState.text));
              if (tokenLimit > 0 && thinkState.tokens > tokenLimit && !gateFired) { gateFired = true; stopGeneration('token'); break; }
              patch({ thinking: { ...thinkState } });
            }
          } else if (ev.type === 'text') {
            if (thinkState.active) {
              thinkState.active = false; thinkState.endedAt = Date.now();
              thinkState.summary = thinkState.text.trim().slice(0, 140) + (thinkState.text.trim().length > 140 ? '…' : '');
            }
            textAcc += ev.delta;
            patch({ content: textAcc, thinking: { ...thinkState } });
          } else if (ev.type === 'tool_call') {
            if (thinkState.active) {
              thinkState.active = false; thinkState.endedAt = Date.now();
              thinkState.summary = thinkState.text.trim().slice(0, 140);
            }
            toolCalls.push({ id: ev.id, name: ev.name, args: ev.args, status: 'pending' });
            patch({ toolCalls: [...toolCalls], thinking: { ...thinkState } });
          } else if (ev.type === 'usage') {
            tokensIn = ev.tokensIn; tokensOut = ev.tokensOut;
          }
        }
      } catch (err: any) {
        const isAbort = controller.signal.aborted;
        if (!isAbort) {
          if (thinkState.active) { thinkState.active = false; thinkState.endedAt = Date.now(); thinkState.summary = thinkState.text.trim().slice(0, 140); }
          const reason = err?.message || String(err);
          const msg = reason.includes('Failed to fetch') || reason.includes('NetworkError')
            ? '连不上供应商：请检查 Base URL、网络，以及供应商是否允许浏览器跨域调用。错在哪：fetch 失败。怎么办：确认地址后重试，或先切回「本地模拟」。'
            : /^(余额不足|密钥无效|请求过于频繁)/.test(reason) ? reason : `调用失败：${reason}`;
          patch({ content: textAcc, error: msg, thinking: { ...thinkState } });
          useApp.getState().pushAudit({ kind: 'tool', actor: 'FangCode', summary: `模型调用失败：${reason.slice(0, 120)}` });
          break;
        }
      } finally {
        if (gateTimer) { window.clearInterval(gateTimer); gateTimer = undefined; }
      }

      // 收尾思考状态
      const wasActive = thinkState.active;
      if (wasActive) { thinkState.active = false; thinkState.endedAt = Date.now(); }
      if (controller.signal.aborted && abortReason) {
        thinkState.truncatedBy = abortReason;
        const kept = thinkState.text.trim();
        thinkState.summary = (kept ? kept.slice(-160) : '尚未产生思考内容') + `\n（因${abortReason === 'token' ? '思考 token 上限' : abortReason === 'time' ? '思考时长上限' : abortReason === 'user' ? '用户叫停' : '超时'}截断，已保留上述已得结论摘要）`;
        useApp.getState().pushAudit({ kind: 'thinking', actor: 'FangCode', summary: `思考被${abortReason === 'token' ? 'token 闸' : abortReason === 'time' ? '时长闸' : abortReason === 'user' ? '用户' : '超时'}截断（${thinkState.tokens} tok / ${((Date.now() - thinkState.startedAt) / 1000).toFixed(1)}s）`, model: s.activeModel, tokensIn: 0, tokensOut: tokensIn + tokensOut });
      }

      // 估算 token 与费用
      if (!tokensIn) tokensIn = chatMsgs.reduce((n, m) => n + tokensOf(m.content ?? ''), 0);
      if (!tokensOut) tokensOut = tokensOf(textAcc) + (thinkState.tokens || 0);
      const cost = estimateCost(s.activeModel, tokensIn, tokensOut);

      // 执行工具
      if (toolCalls.length && !controller.signal.aborted) {
        const curStore = useApp.getState();
        for (const tc of toolCalls) {
          const started = Date.now();
          tc.status = 'running'; tc.startedAt = started;
          patch({ toolCalls: [...toolCalls], thinking: { ...thinkState } });
          const def = TOOL_MAP[tc.name];
          let argsObj: Record<string, any> = {};
          let resultStr = '';
          let status: ToolCall['status'] = 'ok';
          if (!def) {
            resultStr = JSON.stringify({ error: `未知工具：${tc.name}。可用工具：${Object.keys(TOOL_MAP).join('、')}` });
            status = 'error';
          } else {
            try { argsObj = tc.args?.trim() ? JSON.parse(tc.args) : {}; }
            catch { argsObj = {}; resultStr = JSON.stringify({ error: '参数不是合法 JSON。正确格式示例：' + (def.example ?? '{}') }); status = 'error'; }
            if (status === 'ok') {
              // 技能包装拦截
              const guard = runSkillWrappers(tc.name, argsObj, skillCtx);
              if (guard.block) {
                status = 'blocked';
                resultStr = JSON.stringify({ blocked: true, reason: guard.reason, hint: guard.hint });
              } else {
                try {
                  const r = await def.run(argsObj, { sessionId: sid, readFiles: skillCtx.readFiles, searchedSymbols: skillCtx.searchedSymbols });
                  resultStr = r.content;
                  if (!r.ok) status = 'error';
                  runPostChecks(tc.name, argsObj, resultStr, skillCtx);
                  if (tc.name === 'ask_user' && r.ok) { status = 'ok'; }
                } catch (e: any) {
                  status = 'error';
                  resultStr = JSON.stringify({ error: `工具执行异常：${e?.message ?? e}。怎么办：检查参数或换用其他工具。` });
                }
              }
            }
          }
          tc.result = resultStr;
          tc.status = status; tc.endedAt = Date.now();
          curStore.pushAudit({
            kind: tc.name === 'propose_selfmod' ? 'selfmod' : 'tool', actor: 'AI',
            summary: `${tc.name} · ${status}${status === 'blocked' ? '（技能拦截）' : ''}`, detail: resultStr.slice(0, 400),
            file: typeof argsObj.path === 'string' ? argsObj.path : undefined,
          });
          useApp.setState({ toolRecords: [...useApp.getState().toolRecords.slice(-299), { id: uid('tr_'), name: tc.name, ts: started, durationMs: Date.now() - started, status: status === 'ok' ? 'ok' : status === 'blocked' ? 'blocked' : 'error' }] });
          patch({ toolCalls: [...toolCalls], thinking: { ...thinkState } });
        }
      }

      patch({ content: textAcc, thinking: { ...thinkState }, toolCalls, tokens: { in: tokensIn, out: tokensOut } });

      // 用量审计（热力图数据源）
      if (tokensIn || tokensOut) {
        useApp.getState().pushAudit({ kind: 'session', actor: 'FangCode', summary: `一轮对话 · ${s.activeModel}`, model: s.activeModel, tokensIn, tokensOut, cost });
      }

      // 提问卡片挂起：停止循环，等用户回答后回灌
      const pendAsk = useApp.getState().pendingAskId;
      if (pendAsk && toolCalls.some((c) => c.name === 'ask_user' && c.status === 'ok')) break;

      if (controller.signal.aborted) {
        // 用户叫停 / 闸截断：保留已产出内容，结束
        break;
      }
      if (!toolCalls.length) break;
      await sleep(60);
    }
  } finally {
    abortCtl = null;
    useApp.setState({ runningSessionId: null });
    // 队列继续
    void processQueue();
  }
}

/** 叫停：保留已得摘要，可选让模型直接给出的部分继续保留 */
export function stop(): void { stopGeneration('user'); }

/** 提问卡片回答后回灌 */
export async function answerAsk(askId: string, answers: Record<string, string | string[]>, supplement: string): Promise<void> {
  const s = useApp.getState();
  const ask = s.asks.find((a) => a.id === askId);
  if (!ask) return;
  useApp.setState({ asks: s.asks.map((a) => a.id === askId ? { ...a, status: 'answered', answers, supplementAnswer: supplement } : a), pendingAskId: null });
  const lines = ask.payload.questions.map((q) => {
    const a = answers[q.id];
    const ans = Array.isArray(a) ? a.join('、') : (a ?? '（未答）');
    return `- ${q.title} → ${ans}`;
  });
  const summary = `【对提问卡片的回答】\n${lines.join('\n')}${supplement.trim() ? `\n补充：${supplement.trim()}` : ''}`;
  // 强制动作：先复述选定方向与关键约束，再开始动手
  const restate = `收到，先复述确认：${lines.map((l) => l.replace(/^- /, '')).join('；')}。${supplement.trim() ? `补充约束：${supplement.trim()}。` : ''}我将按这个方向继续，不再自行更改。`;
  const sid = s.activeSessionId;
  useApp.getState().pushMessage(sid, { id: uid('m_'), role: 'assistant', content: restate, createdAt: Date.now(), model: s.activeModel, providerId: s.activeProviderId });
  useApp.getState().pushMessage(sid, { id: uid('m_'), role: 'user', content: summary, createdAt: Date.now() });
  await runLoop(sid);
}

export function dismissAsk(askId: string): void {
  const s = useApp.getState();
  useApp.setState({ asks: s.asks.map((a) => a.id === askId ? { ...a, status: 'dismissed' } : a), pendingAskId: null });
}

// ---------- 任务队列 ----------
let queueBusy = false;
export async function processQueue(): Promise<void> {
  if (queueBusy) return;
  queueBusy = true;
  try {
    for (;;) {
      const s = useApp.getState();
      if (s.runningSessionId) { await sleep(400); continue; }
      const next = s.queue.find((q) => q.status === 'queued');
      if (!next) break;
      s.updateQueue(next.id, { status: 'running', startedAt: Date.now() });
      const prevModel = s.activeModel, prevProvider = s.activeProviderId;
      if (next.model && next.model !== s.activeModel) {
        const p = s.providers.find((x) => x.id === (next.model === 'mock-fang' ? 'mock' : s.activeProviderId));
        if (p) useApp.getState().setActiveModel(p.id, next.model);
      }
      try {
        await sendMessage(next.content);
        const cur = useApp.getState().queue.find((q) => q.id === next.id);
        const failed = cur && useApp.getState().sessions.find((x) => x.id === useApp.getState().activeSessionId)?.messages.slice(-1)[0]?.error;
        useApp.getState().updateQueue(next.id, { status: failed ? 'failed' : 'done', endedAt: Date.now(), error: failed || undefined });
      } catch (e: any) {
        useApp.getState().updateQueue(next.id, { status: 'failed', endedAt: Date.now(), error: String(e?.message ?? e) });
      }
      useApp.getState().setActiveModel(prevProvider, prevModel);
    }
  } finally { queueBusy = false; }
}

// ---------- 子 Agent ----------
export async function spawnSubAgents(prompt: string): Promise<void> {
  const s = useApp.getState();
  const maxAlive = s.settings.subAgentMaxAlive;
  const running = s.subAgents.filter((a) => a.status === 'running').length;
  const used = s.subAgents.length;
  if (running >= maxAlive) { s.toast(`子 Agent 并发已满（${running}/${maxAlive}），派生请求已排队`, 'warn'); return; }
  if (used >= s.settings.subAgentMaxTotal) { s.toast(`单父会话累计派生已达上限（${s.settings.subAgentMaxTotal}），拒绝派生`, 'error'); return; }
  const budget = Math.round(s.settings.subAgentBudgetPct);
  const tasks = [
    { name: '探索-A', role: '查工作区结构与关键文件' },
    { name: '探索-B', role: '查审计日志与改动热点' },
  ].slice(0, Math.max(1, maxAlive - running));
  s.pushAudit({ kind: 'agent', actor: 'FangCode', summary: `派生子 Agent：${tasks.map((t) => t.name).join('、')}（预算为父预算 ${budget}%）` });
  for (const t of tasks) {
    s.pushSubAgent({ id: uid('sa_'), name: t.name, role: t.role, status: 'running', tokens: 0, startedAt: Date.now() });
  }
  for (const t of tasks) {
    const id = useApp.getState().subAgents.find((a) => a.name === t.name && a.status === 'running')?.id;
    if (!id) continue;
    await sleep(1400 + Math.random() * 800);
    const st = useApp.getState();
    const files = Object.keys(st.vaultFiles).length;
    const edits = st.audit.filter((a) => a.file).length;
    const result = t.name === '探索-A'
      ? `工作区共 ${files} 个文件：${Object.keys(st.vaultFiles).join('、')}。样式令牌集中在 src/styles/theme.css，组件在 src/components/AccentButton.tsx。`
      : `审计日志共 ${st.audit.length} 条，其中文件改动 ${edits} 条。热点集中在 theme.css 与 format.ts。`;
    st.updateSubAgent(id, { status: 'done', result, tokens: 900 + Math.round(Math.random() * 600) });
    useApp.getState().pushAudit({ kind: 'agent', actor: t.name, summary: `子 Agent 回收：${t.role}`, model: st.activeModel, tokensIn: 420, tokensOut: 380 });
  }
  useApp.getState().toast('子 Agent 已回收，结论摘要见「多智能体」面板', 'ok');
  void prompt;
}

// ---------- 多模型并跑 ----------
export async function runMultiModels(prompt: string, models: string[]): Promise<{ model: string; text: string; error?: string }[]> {
  const s = useApp.getState();
  const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
  const sys = buildSystemPrompt(prompt, s.sessions[0]);
  const results = await Promise.all(models.map(async (model) => {
    let text = '';
    try {
      const ac = new AbortController();
      const stream = chatStream({ provider, model: model === 'mock-fang' || provider.kind === 'mock' ? model : model, messages: [{ role: 'system', content: sys.text }, { role: 'user', content: prompt }], tools: [], temperature: s.settings.temperature, topP: s.settings.topP, signal: ac.signal });
      for await (const ev of stream) if (ev.type === 'text') text += ev.delta;
      return { model, text };
    } catch (e: any) { return { model, text: '', error: String(e?.message ?? e) }; }
  }));
  useApp.getState().pushAudit({ kind: 'session', actor: 'FangCode', summary: `多模型并跑 ${models.length} 路`, model: models[0], tokensIn: 300, tokensOut: results.reduce((n, r) => n + tokensOf(r.text), 0), cost: 0 });
  return results;
}

// ---------- 集群成员执行 ----------
export async function runClusterMember(memberId: string, task: string): Promise<void> {
  const s = useApp.getState();
  const m = s.agents.find((a) => a.id === memberId);
  if (!m) return;
  const activeCount = s.agents.filter((a) => a.status === 'working').length;
  if (activeCount >= s.settings.clusterActivePerTurn) { s.toast(`单轮同时活跃成员已达上限（${s.settings.clusterActivePerTurn}）`, 'warn'); return; }
  if (m.spentToday + 1200 > m.budgetPerDay) { s.toast(`成员「${m.name}」今日预算已用尽`, 'warn'); return; }
  useApp.getState().setAgents(useApp.getState().agents.map((a) => a.id === memberId ? { ...a, status: 'working' } : a));
  await sleep(1200);
  const st = useApp.getState();
  const files = Object.keys(st.vaultFiles);
  let result = '';
  if (m.id === 'a-review') result = `审查建议：\n1) format.ts 的 formatBytes 未处理负数输入（边界）。\n2) theme.css 的 --accent 对比度 4.1:1，略低于 AA 4.5:1。\n3) 其余未见正确性问题。`;
  else if (m.id === 'a-test') result = `已检查 tests/format.test.ts：3 条用例覆盖 B/KB/MB，建议补 0 字节与负数两条边界。`;
  else if (m.id === 'a-doc') result = `文档建议：README 增加「如何运行」小节，列出 npm install 与 npm run dev。`;
  else result = `数据整理：工作区共 ${files.length} 个文件，样式令牌 4 个，未发现异常数值。`;
  useApp.getState().setAgents(useApp.getState().agents.map((a) => a.id === memberId ? { ...a, status: 'idle', spentToday: a.spentToday + 1200 } : a));
  useApp.getState().pushAudit({ kind: 'agent', actor: m.name, summary: `集群成员执行：${task.slice(0, 40)}`, detail: result, model: m.model, tokensIn: 400, tokensOut: 500 });
  // 统一汇总成一条回复（总 Agent 汇总）
  const sid = useApp.getState().activeSessionId;
  useApp.getState().pushMessage(sid, { id: uid('m_'), role: 'assistant', content: `**@${m.name}** ${result}`, createdAt: Date.now(), model: m.model, agentName: m.name });
}

export function updateModelForProvider(): void { /* 占位：由 UI 调用 setActiveModel */ }