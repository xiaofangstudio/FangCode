// FangCode · 编排核心：流式 → 思考双闸 → 工具调用（技能拦截）→ 结果回填 → 再流
import { useApp, uid, type AppState } from './store';
import { BASE_BLOCKS, SCENE_BLOCKS, SCENES, assemblePrompt, tokensOf, LIBRARY } from './prompts';
import { SKILLS, SKILL_MAP, createSkillCtx, runSkillWrappers, runPostChecks } from './skills';
import { buildPersonaPrompt } from './persona';
import { chatStream, type ChatMsg } from './provider';
import { TOOL_MAP, toolSchemas } from './tools';
import { estimateCost, detectVendor, SNAPSHOT_MODELS, allCatalogModels, VENDORS } from './catalog';
import { matchEngines, buildEnginePrompt, type EngineHit } from './engines';
import { openCodeModelInfo, ensureOpenCodeProvider } from './opencode';
import type { Message, ProviderConfig, Session, ToolCall } from './types';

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

/** 当前会话生效的技能集合（会话 > 项目 > 全局 > 默认），并按用户本轮输入自动临时启用带 triggers 的内置技能 */
export function resolveSkillsForText(userText = '', s: AppState = useApp.getState()): Set<string> {
  const out = new Set<string>();
  for (const k of SKILLS) if (k.defaultOn) out.add(k.id);
  const apply = (map: Record<string, 'on' | 'off'> | undefined) => {
    if (!map) return;
    for (const [id, v] of Object.entries(map)) { if (v === 'on') out.add(id); else out.delete(id); }
  };
  apply(s.skillGlobal);
  apply(s.skillProject[s.project]);
  apply(s.skillSession[s.activeSessionId]);
  const low = userText.toLowerCase();
  if (low.trim()) {
    for (const k of SKILLS) {
      if (!k.triggers?.length || out.has(k.id)) continue;
      if (!k.triggers.some((t) => low.includes(t.toLowerCase()))) continue;
      const explicitOff = s.skillSession[s.activeSessionId]?.[k.id] === 'off' || s.skillProject[s.project]?.[k.id] === 'off' || s.skillGlobal[k.id] === 'off';
      if (!explicitOff) out.add(k.id);
    }
  }
  return out;
}

/** 需要访问权限确认的工具（会改动项目文件、执行命令或改动应用自身） */
const MUTATING_TOOLS = new Set(['fs_write', 'apply_diff', 'shell_exec', 'propose_selfmod', 'engine_create', 'clipboard_write', 'skill_extract']);

function waitAccessConfirm(tool: string, args: Record<string, any>): Promise<boolean> {
  return new Promise((resolve) => {
    const preview = tool === 'fs_write' || tool === 'apply_diff' ? String(args.path ?? '')
      : tool === 'shell_exec' ? String(args.cmd ?? '')
      : tool === 'propose_selfmod' ? String(args.title ?? '')
      : tool === 'skill_extract' ? `释放内置技能 ${String(args.skill ?? '')} 到 .fangcode/skills/`
      : tool === 'engine_create' ? `写入引擎 ${String(args.id ?? args.name ?? '')}`
      : tool === 'image_generate' ? `生图 ${String(args.name ?? 'image')} → 写入项目 ${String(args.output_path ?? '')}`
      : '';
    useApp.getState().setConfirm({
      title: `访问权限请求：${tool}`,
      body: `当前访问权限为「询问后修改」。\nAI 请求执行「${tool}」${preview ? `：\n${preview}` : ''}\n\n允许本次操作吗？取消后本次工具调用会被拦截，AI 不会重试。`,
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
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
export function buildSystemPrompt(userText: string, session: Session, vendorOverride?: string): { text: string; sections: ReturnType<typeof assemblePrompt>['sections']; blockIds: string[]; sceneName: string } {
  const s = useApp.getState();
  const activeSkills = resolveSkillsForText(userText, s);
  const skillInjections = SKILLS.filter((k) => activeSkills.has(k.id)).map((k) => ({ id: k.id, name: k.name, text: s.promptOverrides[`skill:${k.id}`] ?? k.inject ?? '' })).filter((x) => x.text.trim());
  const sceneBlocks = selectSceneBlocks(userText);
  const blockIds = [...BASE_BLOCKS.map((b) => b.id), ...sceneBlocks];
  const matchedScene = SCENES.find((sc) => sc.blocks[0] === sceneBlocks[0])?.name ?? '通用';
  // 提示词库按场景自动选装（ui/ 相关），上限 6000 token
  const libItems = LIBRARY.filter((l) => (sceneBlocks.includes('code-frontend') || sceneBlocks.includes('code-locate') ? l.category === 'ui' || l.category === 'meta' : l.category === 'meta'));
  let libBudget = 2600;
  const libText: string[] = [];
  for (const it of libItems) {
    const tok = tokensOf(it.body) + 10;
    if (libBudget - tok < 0) break;
    libBudget -= tok;
    libText.push(`### ${it.title}\n${it.body}`);
  }
  // AI 人格固定跟随本条回复所用 API / 模型所属厂商，不再全局共用一套人格
  const activeProvider = s.providers.find((p) => p.id === s.activeProviderId);
  const replyVendor = vendorOverride || detectVendor(s.activeModel, activeProvider?.name ?? '', s.activeProviderId);
  const persona = buildPersonaPrompt(replyVendor, 'medium');
  const overridden = blockIds.map((id) => s.promptOverrides[id] ?? [...BASE_BLOCKS, ...SCENE_BLOCKS].find((b) => b.id === id)?.body ?? '');
  const sceneId = SCENES.find((sc) => sc.blocks[0] === sceneBlocks[0])?.id;
  const assembled = assemblePrompt({
    blockIds,
    sceneId,
    skillInjections,
    projectPrompt: session.projectOverride,
    sessionPrompt: session.sessionOverride,
    persona,
    extra: libText.length ? `【规格库·按场景选装】\n${libText.join('\n\n')}` : undefined,
  });
  // 覆盖后的板块正文替换默认正文（顺序与 blockIds 一致，base/scene 板块均生效）
  let idx = 0;
  for (const sec of assembled.sections) {
    if ((sec.layer === 'base' || sec.layer === 'scene') && idx < overridden.length) { sec.body = overridden[idx]; sec.tokens = tokensOf(sec.body); idx++; }
  }
  assembled.text = assembled.sections.map((x) => `## ${x.title}\n${x.body}`).join('\n\n');
  // 引擎命中：按用户这句话匹配 .eng，并把扩展提示词 + 示例代码注入系统提示词
  if (s.settings.engineEnabled) {
    const hits = matchEngines(userText, 2);
    const engText = buildEnginePrompt(hits);
    if (engText) assembled.text += `\n\n${engText}`;
  }
  return { text: assembled.text, sections: assembled.sections, blockIds, sceneName: matchedScene };
}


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
  if (sess && sess.title === '新会话' && sess.messages.length <= 1) useApp.getState().renameSession(sid, cleanText.length > 20 ? `${cleanText.slice(0, 20)}…` : cleanText || '新会话');
  if (s.attachments.length) useApp.setState({ attachments: [] });
  await runLoop(sid);
  void opts;
}

/** 重新生成：删掉最后一条用户消息之后的所有回复，再跑一轮 */
export async function regenerate(sid: string): Promise<void> {
  if (isRunning()) { useApp.getState().toast('正在执行，先停止再重试', 'warn'); return; }
  const s = useApp.getState();
  const sess = s.sessions.find((x) => x.id === sid);
  if (!sess) return;
  let i = sess.messages.length - 1;
  while (i >= 0 && sess.messages[i].role !== 'user') i--;
  if (i < 0) return;
  const kept = sess.messages.slice(0, i + 1);
  useApp.setState({ sessions: s.sessions.map((x) => x.id === sid ? { ...x, messages: kept, updatedAt: Date.now() } : x) });
  await runLoop(sid);
}

/** 编辑重发：截断到指定用户消息之前，返回去掉附件注记的原文 */
export function rewindForEdit(sid: string, msgId: string): string {
  if (isRunning()) { useApp.getState().toast('正在执行，先停止再编辑', 'warn'); return ''; }
  const s = useApp.getState();
  const sess = s.sessions.find((x) => x.id === sid);
  if (!sess) return '';
  const idx = sess.messages.findIndex((m) => m.id === msgId);
  if (idx < 0) return '';
  const m = sess.messages[idx];
  const kept = sess.messages.slice(0, idx);
  useApp.setState({ sessions: s.sessions.map((x) => x.id === sid ? { ...x, messages: kept, updatedAt: Date.now() } : x) });
  const cut = m.content.indexOf('\n\n【附件】');
  return cut >= 0 ? m.content.slice(0, cut) : m.content;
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
      const fast = !!s.settings.fastMode;
      const sysText = fast ? `${sys.text}\n\n【高速模式已开启】优先直接给结论、压缩思考与铺垫；客户端按 2× 速度流式呈现，用量按 2× 记录。` : sys.text;
      const chatMsgs = sessionToChatMsgs(session, sysText);
      const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
      const activeSkills = resolveSkillsForText(userText, s);
      skillCtx.skillOn = (id) => activeSkills.has(id);

      // 思考档位与闸值
      let tier = s.settings.thinkingTier;
      const isUncappedTier = (t: string) => t === 'unlimited' || t === 'max' || t === 'ultra';
      if (s.settings.autoTier) { const auto = autoTier(userText); tier = auto === 'minimal' && !isUncappedTier(s.settings.thinkingTier) ? 'minimal' : auto === 'deep' ? 'deep' : s.settings.thinkingTier; }
      const tokenLimit = isUncappedTier(tier) ? 0 : (tierTokenLimit(tier) || s.settings.thinkingTokenLimit);
      const timeLimitMs = s.settings.thinkingTimeLimitSec * 1000;

      const asstId = uid('m_');
      const startedAt = Date.now();
      const stepHits: EngineHit[] = step === 0 && s.settings.engineEnabled ? matchEngines(userText, 2) : [];
      if (stepHits.length) {
        useApp.getState().pushAudit({ kind: 'session', actor: 'FangCode', summary: `引擎命中：${stepHits.map((h) => h.engine.name).join('、')}`, detail: stepHits.map((h) => `${h.engine.id}（${h.hits.join('、')}）`).join('；') });
      }
      const asst: Message = {
        id: asstId, role: 'assistant', content: '', createdAt: startedAt, model: s.activeModel, providerId: s.activeProviderId,
        thinking: { active: true, text: '', tokens: 0, startedAt, truncatedBy: null },
        toolCalls: [],
        engines: stepHits.length ? stepHits.map((h) => ({ id: h.engine.id, name: h.engine.name })) : undefined,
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
          temperature: s.settings.temperature, topP: s.settings.topP, signal: controller.signal, fast,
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
      const cost = estimateCost(s.activeModel, tokensIn, tokensOut) * (fast ? 2 : 1);
      if (fast) { tokensIn *= 2; tokensOut *= 2; }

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
            const needsConfirm = MUTATING_TOOLS.has(tc.name) || (tc.name === 'image_generate' && !!argsObj.output_path);
            if (status === 'ok' && needsConfirm) {
                const perm = useApp.getState().settings.accessPermission;
                if (perm === 'readonly') {
                  status = 'blocked';
                  resultStr = JSON.stringify({ blocked: true, reason: '当前访问权限为「只读访问」，禁止写入文件、执行命令或释放技能文件。', hint: '请用户在输入坞底栏把访问权限切到「询问后修改」或「完全访问」后再试。' });
                } else if (perm === 'ask') {
                  const allowed = await waitAccessConfirm(tc.name, argsObj);
                  if (!allowed || controller.signal.aborted) {
                    status = 'blocked';
                    resultStr = JSON.stringify({ blocked: true, reason: '用户拒绝了本次操作（访问权限：询问后修改）。', hint: '不要重试同一操作；说明需要什么权限并等待用户调整访问权限。' });
                  }
                }
              }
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
        useApp.getState().pushAudit({ kind: 'session', actor: 'FangCode', summary: `一轮对话 · ${s.activeModel}${fast ? ' · 高速 2×' : ''}`, model: s.activeModel, tokensIn, tokensOut, cost });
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

// ---------- 真实模型调用辅助（子 Agent / 多模型 / 集群成员共用） ----------
function resolveProviderForModel(model: string): ProviderConfig | undefined {
  const s = useApp.getState();
  if (model === 'mock-fang') return s.providers.find((p) => p.kind === 'mock') ?? s.providers.find((p) => p.id === 'mock') ?? s.providers[0];
  if (openCodeModelInfo(model)) {
    ensureOpenCodeProvider();
    return useApp.getState().providers.find((p) => p.id === 'opencode');
  }
  const snap = allCatalogModels().find((m) => m.id === model);
  if (snap) {
    const p = s.providers.find((x) => x.id === snap.provider);
    if (p) return p;
    if (snap.provider === 'mock') return s.providers.find((x) => x.kind === 'mock');
  }
  return s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
}

async function runModelOnce(provider: ProviderConfig | undefined, model: string, system: string, user: string, signal?: AbortSignal): Promise<{ text: string; tokensIn: number; tokensOut: number }> {
  if (!provider) throw new Error('没有可用供应商，请先在模型面板配置');
  let text = '';
  let tokensIn = 0, tokensOut = 0;
  const stream = chatStream({
    provider, model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    tools: [], temperature: useApp.getState().settings.temperature, topP: useApp.getState().settings.topP, signal: signal ?? new AbortController().signal,
  });
  for await (const ev of stream) {
    if (ev.type === 'text') text += ev.delta;
    else if (ev.type === 'reasoning' && !text) text += ev.delta; // 部分推理模型只吐 reasoning
    else if (ev.type === 'usage') { tokensIn = ev.tokensIn; tokensOut = ev.tokensOut; }
  }
  if (!tokensIn) tokensIn = tokensOf(system + user);
  if (!tokensOut) tokensOut = tokensOf(text);
  return { text, tokensIn, tokensOut };
}

function workspaceDigest(limit = 2600): string {
  const files = useApp.getState().vaultFiles;
  const names = Object.keys(files);
  let out = `工作区文件（${names.length}）：${names.join('、')}`;
  let budget = limit;
  for (const n of names.slice(0, 6)) {
    if (budget <= 0) break;
    const body = files[n] ?? '';
    const cut = body.slice(0, Math.min(700, budget));
    out += `\n\n--- ${n} ---\n${cut}`;
    budget -= cut.length;
  }
  return out;
}

// ---------- 集群 · 探索成员 ----------
export async function spawnSubAgents(prompt: string): Promise<void> {
  const s = useApp.getState();
  const maxAlive = s.settings.subAgentMaxAlive;
  const running = s.subAgents.filter((a) => a.status === 'running').length;
  const used = s.subAgents.length;
  if (running >= maxAlive) { s.toast(`集群成员并发已满（${running}/${maxAlive}），派发请求已排队`, 'warn'); return; }
  if (used >= s.settings.subAgentMaxTotal) { s.toast(`单父会话累计派发已达上限（${s.settings.subAgentMaxTotal}），拒绝派发`, 'error'); return; }
  const budget = Math.round(s.settings.subAgentBudgetPct);
  const tasks = [
    { name: '探索-A', role: '梳理工作区结构与关键文件，找出与任务最相关的 3 个文件并给出结论' },
    { name: '探索-B', role: '审查代码与审计线索，列出最多 3 条有证据的风险或改进点' },
  ].slice(0, Math.max(1, maxAlive - running)).map((t) => ({ ...t, id: uid('sa_') }));
  s.pushAudit({ kind: 'agent', actor: 'FangCode', summary: `派发集群探索成员：${tasks.map((t) => t.name).join('、')}（预算为父预算 ${budget}%）` });
  for (const t of tasks) {
    useApp.getState().pushSubAgent({ id: t.id, name: t.name, role: t.role, status: 'running', tokens: 0, startedAt: Date.now() });
  }
  const digest = workspaceDigest();
  await Promise.all(tasks.map(async (t) => {
    const cur = useApp.getState();
    const model = cur.activeModel;
    const provider = resolveProviderForModel(model);
    const system = `你是 FangCode 集群成员「${t.name}」，职责：${t.role}。只依据给定工作区上下文与父任务作答，给结论和证据（文件/条目），不确定就直说，不要编造未出现的内容。`;
    const user = `父任务：${prompt || '梳理当前工作区'}\n\n${digest}`;
    try {
      const r = await runModelOnce(provider, model, system, user);
      if (!r.text.trim()) throw new Error('模型返回为空');
      useApp.getState().updateSubAgent(t.id, { status: 'done', result: r.text.trim(), tokens: r.tokensIn + r.tokensOut });
      useApp.getState().pushAudit({ kind: 'agent', actor: t.name, summary: `集群成员回收：${t.role}`, model, tokensIn: r.tokensIn, tokensOut: r.tokensOut, cost: estimateCost(model, r.tokensIn, r.tokensOut) });
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 200);
      useApp.getState().updateSubAgent(t.id, { status: 'failed', result: `执行失败：${msg}` });
      useApp.getState().pushAudit({ kind: 'agent', actor: t.name, summary: `集群成员失败：${t.role}`, detail: msg, model });
    }
  }));
  const done = useApp.getState().subAgents.filter((a) => tasks.some((t) => t.id === a.id) && a.status === 'done').length;
  useApp.getState().toast(done ? `集群成员已回收 ${done}/${tasks.length}，结论见「集群」` : '集群成员全部失败，原因见「集群」', done ? 'ok' : 'warn');
}

// ---------- 多模型并跑 ----------
export async function runMultiModels(prompt: string, models: string[]): Promise<{ model: string; text: string; error?: string }[]> {
  const s = useApp.getState();
  const session = s.sessions.find((x) => x.id === s.activeSessionId) ?? s.sessions[0];
  const activeSys = buildSystemPrompt(prompt, session);
  const results = await Promise.all(models.map(async (model) => {
    try {
      const provider = resolveProviderForModel(model);
      const sys = model === s.activeModel ? activeSys : buildSystemPrompt(prompt, session, detectVendor(model, provider?.name ?? '', provider?.id ?? ''));
      const r = await runModelOnce(provider, model, sys.text, prompt);
      if (!r.text.trim()) throw new Error('模型返回为空');
      return { model, text: r.text.trim() };
    } catch (e: any) { return { model, text: '', error: String(e?.message ?? e).slice(0, 160) }; }
  }));
  const tokensOut = results.reduce((n, r) => n + tokensOf(r.text), 0);
  useApp.getState().pushAudit({ kind: 'session', actor: 'FangCode', summary: `多模型并跑 ${models.length} 路（成功 ${results.filter((r) => !r.error).length}）`, model: models[0], tokensIn: tokensOf(activeSys.text + prompt) * models.length, tokensOut, cost: 0 });
  return results;
}

// ---------- 集群成员执行（真实调用成员模型，支持跨厂商申请与确认） ----------
const EXPENSIVE_VENDORS = new Set(['openai', 'anthropic', 'google', 'xai']);

export async function runClusterMember(memberId: string, task: string): Promise<void> {
  const s = useApp.getState();
  const m = s.agents.find((a) => a.id === memberId);
  if (!m) return;
  if (m.status === 'working') { s.toast(`成员「${m.name}」正在执行`, 'warn'); return; }
  const activeCount = s.agents.filter((a) => a.status === 'working').length;
  if (activeCount >= s.settings.clusterActivePerTurn) { s.toast(`单轮同时活跃成员已达上限（${s.settings.clusterActivePerTurn}）`, 'warn'); return; }
  if (m.spentToday >= m.budgetPerDay) { s.toast(`成员「${m.name}」今日预算已用尽（${m.spentToday}/${m.budgetPerDay}）`, 'warn'); return; }

  const model = m.model || useApp.getState().activeModel;
  const provider = resolveProviderForModel(model);
  const activeProvider = useApp.getState().providers.find((p) => p.id === useApp.getState().activeProviderId);
  const memberVendor = detectVendor(model, provider?.name ?? '', provider?.id ?? '');
  const activeVendor = detectVendor(useApp.getState().activeModel, activeProvider?.name ?? '', useApp.getState().activeProviderId);
  const crossVendor = memberVendor !== activeVendor;
  // 跨厂商：默认先问；选了“全部允许”后，较贵厂商（OpenAI/Anthropic/Google/xAI）仍然确认一次
  const mustAsk = crossVendor && (useApp.getState().settings.clusterCrossVendor !== 'allow-all' || EXPENSIVE_VENDORS.has(memberVendor));

  const doRun = async () => {
    const cur = useApp.getState();
    const member = cur.agents.find((a) => a.id === memberId);
    if (!member || member.status === 'working') return;
    useApp.getState().setAgents(useApp.getState().agents.map((a) => a.id === memberId ? { ...a, status: 'working' } : a));
    const system = [
      buildPersonaPrompt(memberVendor, 'medium'),
      m.prompt,
      `你是 FangCode 集群成员「${m.name}」（${m.role}）。只依据给定工作区上下文与任务作答，结论先行，给证据，不要编造。`,
    ].filter(Boolean).join('\n\n');
    const user = `任务：${task}\n\n${workspaceDigest()}`;
    const sid = useApp.getState().activeSessionId;
    try {
      const r = await runModelOnce(provider, model, system, user);
      if (!r.text.trim()) throw new Error('模型返回为空');
      const total = r.tokensIn + r.tokensOut;
      useApp.getState().setAgents(useApp.getState().agents.map((a) => a.id === memberId ? { ...a, status: 'idle', spentToday: a.spentToday + total } : a));
      useApp.getState().pushAudit({ kind: 'agent', actor: m.name, summary: `集群成员执行：${task.slice(0, 40)}`, detail: r.text.slice(0, 400), model, tokensIn: r.tokensIn, tokensOut: r.tokensOut, cost: estimateCost(model, r.tokensIn, r.tokensOut) });
      useApp.getState().pushMessage(sid, { id: uid('m_'), role: 'assistant', content: `**@${m.name}**\n\n${r.text.trim()}`, createdAt: Date.now(), model, providerId: provider?.id, agentName: m.name, tokens: { in: r.tokensIn, out: r.tokensOut } });
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 240);
      useApp.getState().setAgents(useApp.getState().agents.map((a) => a.id === memberId ? { ...a, status: 'idle' } : a));
      useApp.getState().pushAudit({ kind: 'agent', actor: m.name, summary: `集群成员失败：${task.slice(0, 40)}`, detail: msg, model });
      useApp.getState().pushMessage(sid, { id: uid('m_'), role: 'assistant', content: '', createdAt: Date.now(), model, providerId: provider?.id, agentName: m.name, error: `@${m.name} 执行失败：${msg}` });
      useApp.getState().toast(`成员「${m.name}」执行失败：${msg}`, 'error');
    }
  };

  if (mustAsk) {
    const vendorLabel = VENDORS.find((v) => v.id === memberVendor)?.name ?? memberVendor;
    const activeVendorLabel = VENDORS.find((v) => v.id === activeVendor)?.name ?? activeVendor;
    const modelLabel = allCatalogModels().find((x) => x.id === model)?.name ?? model;
    const allowAll = useApp.getState().settings.clusterCrossVendor === 'allow-all';
    useApp.getState().setConfirm({
      title: `集群申请调用 ${vendorLabel}`,
      body: `集群成员「${m.name}」申请调用 ${vendorLabel} 的 ${modelLabel}（${model}）。\n当前主模型属于 ${activeVendorLabel}，本次属于跨厂商调用，可能产生额外费用。\n${allowAll ? '你已选「全部允许」，但该厂商可能较贵，仍需确认一次。' : '是否允许本次调用？'}`,
      onOk: () => { void doRun(); },
    });
    return;
  }
  await doRun();
}