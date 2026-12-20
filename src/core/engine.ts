// FangCode · 编排核心：流式 → 自主思考（不设时间/token 硬闸）→ 工具调用（技能拦截）→ 结果回填 → 再流
import { useApp, uid, type AppState } from './store';
import { BASE_BLOCKS, SCENE_BLOCKS, SCENES, assemblePrompt, tokensOf, LIBRARY, type LibraryItem } from './prompts';
import { compactSessionMessagesAI, sessionContextBudget } from './context';
import { SKILLS, SKILL_MAP, createSkillCtx, runSkillWrappers, runPostChecks } from './skills';
import { buildPersonaPrompt } from './persona';
import { chatStream, type ChatMsg } from './provider';
import { TOOL_MAP, toolSchemas } from './tools';
import { connectorTools } from './connectors';
import { estimateCost, detectVendor, SNAPSHOT_MODELS, allCatalogModels, VENDORS } from './catalog';
import { matchEngines, buildEnginePrompt, type EngineHit } from './engines';
import { openCodeModelInfo, ensureOpenCodeProvider } from './opencode';
import { autoArtifactsFromText } from './artifacts';
import { beginRun, setStage, addTokens, endRun, recordToolDone } from './runtime';
import { getPluginPromptAppend } from './plugins';
import type { Message, ProviderConfig, Session, ToolCall } from './types';

let abortCtl: AbortController | null = null;
let abortReason: 'user' | 'timeout' | null = null;

// 规格库检索文本只做一次小写化，避免每个 Agent 步骤重复拼接与转换大段正文
const LIB_HAY = new Map(LIBRARY.map((it) => [it.id, `${it.id} ${it.title} ${it.body}`.toLowerCase()]));

export function isRunning(): boolean { return abortCtl !== null; }

export function stopGeneration(reason: 'user' | 'timeout' = 'user'): void {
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
const MUTATING_TOOLS = new Set(['fs_write', 'apply_diff', 'shell_exec', 'propose_selfmod', 'plugin_save', 'engine_create', 'clipboard_write', 'skill_extract']);

/** 给手机/状态栏展示的一行工具进度说明 */
function toolStageDetail(name: string, args: Record<string, any>): string {
  const pick = args?.path ?? args?.query ?? args?.url ?? args?.title ?? args?.cmd ?? args?.prompt ?? args?.name ?? args?.kind ?? '';
  const s = String(pick || '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, 48) : `调用 ${name}`;
}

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
  if (/架构|设计|重构|系统性|方案对比|深入|为什么|惊艳|完善|重做|彻底|全量|动画|动效|提示词|优化|改进|升级|开发|实现|做一个|帮我做|写一套|全部|重构/.test(text)) return 'deep';
  if (text.length < 24 && /改|换|删|加|查/.test(text)) return 'minimal';
  return 'standard';
}

/** 档位直接决定思考与执行策略，档位越高探索的方案越多、自检越严格 */
export const TIER_HINTS: Record<string, string> = {
  minimal: '轻度：质量下限与最高档完全相同——必须真实完成、验证并交付完整成品。内部至少想 2 个不同解法选更好的；只确认最关键约束，不因「轻」而省略根因定位、关键验证或明显打磨。',
  standard: '中：质量下限不降。先还原真正目标与 3–5 条隐藏验收标准，至少列出 3 个思路/结构/风格实质不同的方案（含胆大上限与稳健方案），按成品上限与可行性选更优路线；补齐边界、空态、错误态与细节，完成后真实验证并修正明显问题。',
  deep: '高：至少列出 4 个思路/结构/风格/交互实质不同的方案（含一个胆大上限方案和一个稳健方案），逐项比较成品上限、可行性与风险，吸收两个方案的强项定路线；实现中补齐用户没说但决定档次的细节，完成后从正确性、视觉、动效、性能与可维护性完整自检并修正。',
  unlimited: '极高：至少从 6 个不同视角/方案探索（含最大上限方案、稳健方案、反向方案、类比迁移方案），对抗式挑出所有会让成品平庸、像 AI 或出戏的问题；选成品上限最高且能落地的路线，完成后像挑剔竞品一样逐项自检并继续迭代。',
  max: '最高：至少发散出 8 个实质不同方案并融合两个最优强项；把「让用户第一眼惊艳」放在首位，先盘点能力、工具与成熟方案能达到的最高成品上限，再倒推路线；不因保守或省事砍效果，不交模板稿、演示稿或静态占位；完成后逐项对照同场景顶尖成品打磨到没有明显短板。',
  ultra: 'Ultra：至少 8 个跨维度方案起步，做多轮「实现—挑刺—重构/打磨」迭代，以让用户说出「我的天呐」为唯一验收标准；最大化利用工具、环境与时间，主动创造签名记忆点，打磨真实感、交互手感、动效连贯、文案与边界状态；自己不满意就继续迭代，绝不退回最小演示或能跑就停。',
};

function selectSceneBlocks(text: string): string[] {
  let best: string[] = [];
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
  // 有场景优先补场景：命中场景时完整带上该场景的全部工作流板块，再按需补规格库
  const sceneBlocks = selectSceneBlocks(userText).slice(0, 3);
  const blockIds = [...BASE_BLOCKS.map((b) => b.id), ...sceneBlocks];
  const matchedScene = SCENES.find((sc) => sc.blocks[0] === sceneBlocks[0])?.name ?? '通用';
  // 提示词库按需选装：meta 常驻；FangCode UI 规格与 intent/code/work/life/feature/assets 条目按本句关键词打分选装，控制 token
  const wsRoot = String(s.workspaceRoot || '').replace(/[\\/]+$/, '');
  const isFangCodeRepo = /(^|[\\/])fangcode$/i.test(wsRoot);
  const uiRelevant = /界面|样式|按钮|颜色|主题|布局|图标|字号|面板|弹窗|卡片|顶栏|底栏|输入坞|状态栏|工具|思考|语音|技能|模型选择|侧边栏|侧栏|小方|上下文|压缩|摘要|任务清单|todo|成果|图表|创作工作台|a2a|协作|所有权|权限|mcp|引擎|热力图|术语|素材|提示词|设置|git|对话|页面|视觉|交互|动画|插件|plugin|\.plu/i.test(userText);
  const libText: string[] = [];
  const clean = userText.toLowerCase();
  const grams = Array.from({ length: Math.max(0, clean.length - 1) }, (_, i) => clean.slice(i, i + 2)).filter((g) => /[\u4e00-\u9fa5a-z0-9]{2}/.test(g));
  const scoreOf = (it: { id: string; title: string; body: string }) => {
    const hay = LIB_HAY.get(it.id) ?? `${it.id} ${it.title} ${it.body}`.toLowerCase();
    let score = 0;
    for (const g of grams) if (hay.includes(g)) score++;
    if (it.id === 'ui-shell' || it.id === 'ui-theme' || it.id === 'base-composer') score += 2;
    return score;
  };
  const pushItems = (items: typeof LIBRARY, budget: number) => {
    let left = budget;
    const sorted = items.every((it) => it.category === 'meta') ? items : [...items].sort((a, b) => scoreOf(b) - scoreOf(a));
    for (const it of sorted) {
      const tok = tokensOf(it.body) + 10;
      if (left - tok < 0) continue;
      left -= tok;
      libText.push(`### ${it.title}\n${it.body}`);
    }
  };
  const metaItems = LIBRARY.filter((l) => l.category === 'meta');
  pushItems(metaItems, 700);
  if ((isFangCodeRepo || !wsRoot) && uiRelevant) pushItems(LIBRARY.filter((l) => l.category === 'ui').sort((a, b) => scoreOf(b) - scoreOf(a)), 2400);
  const catRules: [LibraryItem['category'], RegExp, number][] = [
    ['intent', /需求|模糊|确认|提问|选择|纠结|方案|成本/i, 420],
    ['code', /代码|bug|报错|修复|函数|实现|重构|测试|调试|性能|依赖|编译|构建|接口|类型/i, 620],
    ['work', /报告|汇报|计划|排期|方案|对比|需求|邮件|通知|总结|整理/i, 360],
    ['life', /写|文章|小说|文案|旅行|行程|健康|学习|选购|买|规划/i, 360],
    ['assets', /素材|字体|图标|音效|音乐|视频|版权|许可|来源|作者|credits/i, 520],
    ['feature', /上下文|压缩|摘要|成果|图表|报告|a2a|协作|工具所有权|todo|任务清单|思考|队列|附件|引擎|harness|技能|插件|plugin|\.plu/i, 620],
  ];
  for (const [cat, re, budget] of catRules) {
    if (!re.test(userText)) continue;
    const items = LIBRARY.filter((l) => l.category === cat).sort((a, b) => scoreOf(b) - scoreOf(a));
    pushItems(items, budget);
  }
  // AI 人格固定跟随本条回复所用 API / 模型所属厂商，不再全局共用一套人格
  const activeProvider = s.providers.find((p) => p.id === s.activeProviderId);
  const replyVendor = vendorOverride || detectVendor(s.activeModel, activeProvider?.name ?? '', s.activeProviderId);
  const persona = s.settings.personaEnabled ? buildPersonaPrompt(replyVendor, s.settings.personaStrength, {
    style: s.settings.xiaofangPersona,
    customPrompt: s.settings.xiaofangPersonaPrompt,
    userAddress: s.settings.userAddress,
  }) : '';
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
  // 插件扩展：启动时加载且启用的 .plu 插件按优先级追加到系统提示词末尾
  const pluginText = getPluginPromptAppend();
  if (pluginText) assembled.text += `\n\n${pluginText}`;
  assembled.text += `\n\n## 交付前硬检查（逐项过，不输出过程）\n- 我是否真的读到了关键文件/数据/页面，并实际运行了构建、测试、预览或截图？没有验证的部分必须如实说明，不宣称完成。\n- 是否至少做过一轮「用挑剔用户视角找短板 → 修正 → 复验」？明显平庸、像模板、像 AI、半成品的地方是否已修掉？\n- 改动是否只影响目标范围；公共层改动是否同步了全部同类调用点与场景？\n- 界面是否检查了层级、对齐、留白、对比度、长文本、空态/加载/错误态、亮暗主题、桌面与窄屏，且无横向溢出、遮挡、裁切、原生丑控件？\n- 动画是否克制、跟手、只动合成层、可被 reduced-motion 关闭，且不会让元素突然消失或跳动？\n- 文案是否短、准、有信息量，没有 Emoji 图标、空洞口号、假数据或模板腔？\n- 工具是否只调用必要次数、没有重复读取/失败重试/编造结果，关键结论有证据？\n- 最终回复是否只给结论、关键依据、改动路径、验证结果与剩余风险，没有过程流水账？`;
  return { text: assembled.text, sections: assembled.sections, blockIds, sceneName: matchedScene };
}


function sessionToChatMsgs(session: Session, system: string, settings?: { maxContext: number; compressThreshold: number }): ChatMsg[] {
  const out: ChatMsg[] = [{ role: 'system', content: system }];
  if (session.contextSummary?.trim()) out.push({ role: 'system', content: `【已压缩的历史上下文】\n${session.contextSummary.trim()}` });
  const budget = (settings ? sessionContextBudget(settings) : 262144) + 4000;
  // 单条消息/工具结果的上限随上下文预算放大，避免大窗口模型仍被 4 万字小截断卡住
  const perMsgChars = Math.max(40000, Math.min(1_600_000, Math.floor(budget * 1.6 * 0.45)));
  const clamp = (s: string, max = perMsgChars) => (s.length > max ? `${s.slice(0, max)}\n…[已截断 ${s.length - max} 字]` : s);
  const covered = Math.min(session.messages.length, Math.max(0, session.contextCompactedCount ?? 0));
  // 以「轮」为单位保留上下文：带工具调用的 assistant 与它的所有 tool 结果必须同进同出，避免孤立的 tool 消息导致接口报错
  const units: ChatMsg[][] = [];
  for (const m of session.messages.slice(covered)) {
    if (m.role === 'user') units.push([{ role: 'user', content: clamp(m.content) }]);
    else if (m.role === 'assistant') {
      if (m.error && !m.content && !m.toolCalls?.length) continue;
      if (m.toolCalls?.length) {
        const unit: ChatMsg[] = [{ role: 'assistant', content: m.content || '', toolCalls: m.toolCalls.map((c) => ({ id: c.id, name: c.name, args: c.args })) }];
        for (const c of m.toolCalls) {
          if (c.result !== undefined) unit.push({ role: 'tool', content: clamp(c.result), toolCallId: c.id, toolName: c.name });
        }
        units.push(unit);
      } else if (m.content) units.push([{ role: 'assistant', content: clamp(m.content) }]);
    }
  }
  // 安全阀：正常已在 runLoop 前完成摘要压缩；这里仅在单轮极端超长时兜底，近期工具结论完整保留
  const kept: ChatMsg[][] = [];
  let used = 0;
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    const cost = u.reduce((n, x) => n + Math.ceil((x.content.length + (x.toolCalls?.reduce((s, c) => s + c.name.length + c.args.length + 16, 0) ?? 0)) / 1.6) + 6, 0);
    if (kept.length && used + cost > budget) break;
    kept.unshift(u);
    used += cost;
  }
  if (kept.length < units.length) out.push({ role: 'system', content: '【超长内容兜底】更早的若干轮次未随本次请求发送；如确需旧细节请按需读取文件或重新检索。' });
  for (const u of kept) out.push(...u);
  if (!out.some((m) => m.role === 'user')) {
    for (let i = units.length - 1; i >= 0; i--) if (units[i][0].role === 'user') { out.push(...units[i]); break; }
  }
  return out;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 主循环：发送一条用户消息并跑到结束 */
export async function sendMessage(text: string, opts?: { silent?: boolean; sessionId?: string; consumeAttachments?: boolean }): Promise<void> {
  const s = useApp.getState();
  if (s.runningSessionId) { s.toast('当前有任务在跑，请等它结束或先点停止', 'warn'); return; }
  const sid = opts?.sessionId ?? s.activeSessionId;
  const takeAtt = opts?.consumeAttachments !== false;
  const cleanText = text.trim();
  if (!cleanText) return;
  const attachmentNote = takeAtt && s.attachments.length ? `\n\n【附件】\n${s.attachments.map((a) => `- ${a.name}（${a.kind}，${a.size} 字节）${a.path ? ' · 路径 ' + a.path : ''}${a.executable ? ' · 可执行文件，未运行' : ''}${a.content ? '\n' + a.content.slice(0, 2000) : ''}`).join('\n')}` : '';
  const userMsg: Message = { id: uid('m_'), role: 'user', content: cleanText + attachmentNote, createdAt: Date.now() };
  useApp.getState().pushMessage(sid, userMsg);
  // 自动标题 + 清除附件
  const sess = useApp.getState().sessions.find((x) => x.id === sid);
  if (sess && sess.title === '新会话' && sess.messages.length <= 1) useApp.getState().renameSession(sid, cleanText.length > 20 ? `${cleanText.slice(0, 20)}…` : cleanText || '新会话');
  if (takeAtt && s.attachments.length) useApp.setState({ attachments: [] });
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

/** 删除某条用户消息对应的整轮：用户这条 + 紧随其后的 AI 回复，产物保留 */
export function deleteTurn(sid: string, msgId: string): void {
  if (isRunning()) { useApp.getState().toast('正在执行，先停止再删除', 'warn'); return; }
  const s = useApp.getState();
  const sess = s.sessions.find((x) => x.id === sid);
  if (!sess) return;
  const idx = sess.messages.findIndex((m) => m.id === msgId);
  if (idx < 0) return;
  let end = idx + 1;
  while (end < sess.messages.length && sess.messages[end].role !== 'user') end++;
  const kept = [...sess.messages.slice(0, idx), ...sess.messages.slice(end)];
  useApp.setState({ sessions: s.sessions.map((x) => x.id === sid ? { ...x, messages: kept, updatedAt: Date.now() } : x) });
  s.toast('已删除这一轮对话 · 产物已保留', 'ok');
}

/** 删除单条消息（AI 回复），不动其它内容 */
export function deleteMessage(sid: string, msgId: string): void {
  if (isRunning()) { useApp.getState().toast('正在执行，先停止再删除', 'warn'); return; }
  const s = useApp.getState();
  const sess = s.sessions.find((x) => x.id === sid);
  if (!sess) return;
  const kept = sess.messages.filter((m) => m.id !== msgId);
  if (kept.length === sess.messages.length) return;
  useApp.setState({ sessions: s.sessions.map((x) => x.id === sid ? { ...x, messages: kept, updatedAt: Date.now() } : x) });
  s.toast('已删除这条回复', 'ok');
}

/** 回退到某条用户消息之前：清空该轮及之后的全部对话，并回收这段时间产生的产物（二次确认） */
export function rewindTo(sid: string, msgId: string): void {
  if (isRunning()) { useApp.getState().toast('正在执行，先停止再回退', 'warn'); return; }
  const s = useApp.getState();
  const sess = s.sessions.find((x) => x.id === sid);
  if (!sess) return;
  const idx = sess.messages.findIndex((m) => m.id === msgId);
  if (idx < 0) return;
  const cutTs = sess.messages[idx].createdAt;
  const turns = sess.messages.length - idx;
  const droppedArtifacts = s.artifacts.filter((a) => (a.sessionId ?? sid) === sid && a.ts >= cutTs);
  s.setConfirm({
    title: '回退到这条之前？',
    body: `这条消息之后的 ${turns} 条对话会被清空，这段时间生成的 ${droppedArtifacts.length} 个产物（图片 / 文档 / 预览）会被一并删除。文件系统里已经写出的工作区文件不会自动还原。`,
    okLabel: '回退并删除产物',
    tone: 'danger',
    onOk: () => {
      const st = useApp.getState();
      const kept = sess.messages.slice(0, idx);
      st.setState({
        sessions: st.sessions.map((x) => x.id === sid ? { ...x, messages: kept, updatedAt: Date.now() } : x),
        artifacts: st.artifacts.filter((a) => !droppedArtifacts.some((d) => d.id === a.id)),
      });
      st.toast(`已回退 · 清理 ${droppedArtifacts.length} 个产物`, 'ok');
      const raw = sess.messages[idx].content;
      const cut = raw.indexOf('\n\n【附件】');
      window.dispatchEvent(new CustomEvent('fc:composer-fill', { detail: { text: cut >= 0 ? raw.slice(0, cut) : raw } }));
    },
  });
}

async function runLoop(sid: string): Promise<void> {
  const store = useApp.getState();
  const controller = new AbortController();
  abortCtl = controller; abortReason = null;
  useApp.setState({ runningSessionId: sid });
  beginRun(sid, useApp.getState().activeModel, 'chat');

  const skillCtx = createSkillCtx();
  const artCountAtStart = useApp.getState().artifacts.length;
  try {
    for (let step = 0; ; step++) {
      const s = useApp.getState();
      let session = s.sessions.find((x) => x.id === sid);
      if (!session) break;
      setStage('preparing', '整理上下文', step === 0 ? '读取会话与压缩旧消息' : '整合工具结果，准备下一步');
      // 自动上下文压缩：达到阈值时由当前模型生成紧凑摘要（失败回退本地摘要），保留近期原文与工具结论
      const compacted = await compactSessionMessagesAI(session, s.settings, { signal: controller.signal });
      if (controller.signal.aborted) break;
      if (compacted.changed) {
        const patch = { contextSummary: compacted.summary, contextCompactedCount: compacted.compactedCount, contextCompactedAt: Date.now(), contextCompactedTokens: compacted.afterTokens };
        useApp.getState().updateSession(sid, patch);
        session = { ...session, ...patch };
        useApp.getState().pushAudit({ kind: 'session', actor: 'FangCode', summary: `${compacted.usedAI ? 'AI ' : ''}上下文压缩：${compacted.count} 条旧消息归并为摘要（约 ${compacted.beforeTokens}→${compacted.afterTokens} tok）` });
      }
      const lastUser = [...session.messages].reverse().find((m) => m.role === 'user');
      const userText = lastUser?.content ?? '';
      const fast = !!s.settings.fastMode;
      // 思考档位只作为深度提示，不截断 token、不设时长上限
      let tier = s.settings.thinkingTier;
      if (s.settings.autoTier && (tier === 'standard' || tier === 'minimal')) {
        const auto = autoTier(userText);
        tier = auto === 'minimal' ? 'minimal' : auto === 'deep' ? 'deep' : tier;
      }
      const sys = buildSystemPrompt(userText, session);
      const sysText = `${sys.text}\n\n【思考档位】${TIER_HINTS[tier] ?? TIER_HINTS.standard}。客户端不设思考 token 上限、也不设思考时长上限，由你自主判断何时结束思考，但档位要求的多方案比较与自检必须实际完成。${fast ? '\n\n【高速模式已开启】优先直接给结论、减少无效铺垫，不降低任务完成度与当前档位要求。' : ''}`;
      const chatMsgs = sessionToChatMsgs(session, sysText, s.settings);
      const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
      const activeSkills = resolveSkillsForText(userText, s);
      skillCtx.skillOn = (id) => activeSkills.has(id);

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
      let tokensIn = 0, tokensOut = 0, cachedIn = 0;
      // 流式增量按 50ms 合批刷新界面：避免每个 token 都触发 React 全树重渲染与选择器扫描
      let streamPatchTimer: number | null = null;
      let lastStreamFlush = 0;
      const cancelStreamPatch = () => { if (streamPatchTimer !== null) { window.clearTimeout(streamPatchTimer); streamPatchTimer = null; } };
      const flushStreamPatch = () => {
        cancelStreamPatch();
        lastStreamFlush = Date.now();
        patch({ content: textAcc, thinking: { ...thinkState } });
      };
      const scheduleStreamPatch = () => {
        if (streamPatchTimer !== null) return;
        const wait = 50 - (Date.now() - lastStreamFlush);
        if (wait <= 0) flushStreamPatch();
        else streamPatchTimer = window.setTimeout(flushStreamPatch, wait);
      };

      try {
        setStage('thinking', '思考中', step === 0 ? '分析需求并规划步骤' : '结合工具结果继续推演');
        const stream = chatStream({
          provider, model: s.activeModel, messages: chatMsgs, tools: [...toolSchemas(undefined, userText), ...connectorTools().map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description.length > 78 ? t.description.slice(0, 76) + '…' : t.description, parameters: { type: 'object', properties: t.params.properties, required: t.params.required ?? [] } } }))],
          temperature: s.settings.temperature, topP: s.settings.topP, signal: controller.signal, fast, thinkingTier: tier,
        });
        for await (const ev of stream) {
          if (ev.type === 'reasoning') {
            if (thinkState.active) {
              thinkState.text += ev.delta;
              thinkState.tokens = Math.max(thinkState.tokens, tokensOf(thinkState.text));
              addTokens(tokensOf(ev.delta));
              scheduleStreamPatch();
            }
          } else if (ev.type === 'text') {
            if (thinkState.active) {
              thinkState.active = false; thinkState.endedAt = Date.now();
              thinkState.summary = thinkState.text.trim().slice(0, 140) + (thinkState.text.trim().length > 140 ? '…' : '');
              setStage('replying', '正在输出回复', '组织最终答复');
            }
            textAcc += ev.delta;
            addTokens(tokensOf(ev.delta));
            scheduleStreamPatch();
          } else if (ev.type === 'tool_call') {
            if (thinkState.active) {
              thinkState.active = false; thinkState.endedAt = Date.now();
              thinkState.summary = thinkState.text.trim().slice(0, 140);
            }
            toolCalls.push({ id: ev.id, name: ev.name, args: ev.args, status: 'pending' });
            setStage('tool', `准备调用工具 · ${ev.name}`, '等待模型完成本轮输出');
            cancelStreamPatch();
            lastStreamFlush = Date.now();
            patch({ content: textAcc, toolCalls: [...toolCalls], thinking: { ...thinkState } });
          } else if (ev.type === 'usage') {
            tokensIn = ev.tokensIn; tokensOut = ev.tokensOut;
            cachedIn = Math.max(0, Math.min(tokensIn, ev.cachedIn ?? 0));
          }
        }
      } catch (err: any) {
        const isAbort = controller.signal.aborted;
        if (!isAbort) {
          cancelStreamPatch();
          if (thinkState.active) { thinkState.active = false; thinkState.endedAt = Date.now(); thinkState.summary = thinkState.text.trim().slice(0, 140); }
          const reason = err?.message || String(err);
          const msg = reason.includes('Failed to fetch') || reason.includes('NetworkError')
            ? '连不上供应商：请检查 Base URL、网络，以及供应商是否允许浏览器跨域调用。错在哪：fetch 失败。怎么办：确认地址后重试，或先切回「本地模拟」。'
            : /^(余额不足|密钥无效|请求过于频繁)/.test(reason) ? reason : `调用失败：${reason}`;
          patch({ content: textAcc, error: msg, thinking: { ...thinkState }, completedAt: Date.now(), durationMs: Date.now() - startedAt });
          useApp.getState().pushAudit({ kind: 'tool', actor: 'FangCode', summary: `模型调用失败：${reason.slice(0, 120)}` });
          break;
        }
      }

      cancelStreamPatch();
      // 收尾思考状态
      const wasActive = thinkState.active;
      if (wasActive) { thinkState.active = false; thinkState.endedAt = Date.now(); }
      if (controller.signal.aborted && abortReason) {
        thinkState.truncatedBy = abortReason === 'user' ? 'user' : null;
        const kept = thinkState.text.trim();
        thinkState.summary = (kept ? kept.slice(-160) : '尚未产生思考内容') + `\n（${abortReason === 'user' ? '用户叫停' : '连接中断'}，已保留上述已得结论摘要）`;
        useApp.getState().pushAudit({ kind: 'thinking', actor: 'FangCode', summary: `思考被${abortReason === 'user' ? '用户' : '连接中断'}叫停（${thinkState.tokens} tok / ${((Date.now() - thinkState.startedAt) / 1000).toFixed(1)}s）`, model: s.activeModel, tokensIn: 0, tokensOut: tokensIn + tokensOut });
      }

      // 估算 token 与费用
      if (!tokensIn) tokensIn = chatMsgs.reduce((n, m) => n + tokensOf(m.content ?? ''), 0);
      if (!tokensOut) tokensOut = tokensOf(textAcc) + (thinkState.tokens || 0);
      // 高速模式只在供应商真实支持时加速（OpenAI priority / OpenRouter 高吞吐 / 本地模拟 2×）；不再虚标 token 与费用
      const cost = estimateCost(s.activeModel, tokensIn, tokensOut, cachedIn);

      // 执行工具
      if (toolCalls.length && !controller.signal.aborted) {
        patch({ content: textAcc, thinking: { ...thinkState } });
        const curStore = useApp.getState();
        for (const tc of toolCalls) {
          const started = Date.now();
          tc.status = 'running'; tc.startedAt = started;
          patch({ toolCalls: [...toolCalls], thinking: { ...thinkState } });
          const def = TOOL_MAP[tc.name] ?? TOOL_MAP[tc.name.replace(/[^a-zA-Z0-9_-]/g, '_')] ?? connectorTools().find((t) => t.name === tc.name);
          let argsObj: Record<string, any> = {};
          let resultStr = '';
          let status: ToolCall['status'] = 'ok';
          setStage('tool', `执行工具 · ${tc.name}`, '正在准备参数');
          if (!def) {
            resultStr = JSON.stringify({ error: `未知工具：${tc.name}。可用工具：${Object.keys(TOOL_MAP).join('、')}` });
            status = 'error';
          } else {
            try { argsObj = tc.args?.trim() ? JSON.parse(tc.args) : {}; }
            catch { argsObj = {}; resultStr = JSON.stringify({ error: '参数不是合法 JSON。正确格式示例：' + (def.example ?? '{}') }); status = 'error'; }
            setStage('tool', `执行工具 · ${tc.name}`, toolStageDetail(tc.name, argsObj));
            const prevText = (tc.name === 'fs_write' || tc.name === 'apply_diff') && typeof argsObj.path === 'string'
              ? useApp.getState().vaultFiles[argsObj.path]
              : undefined;
            const defMut = typeof (def as any)?.mutating === 'function' ? !!(def as any).mutating(argsObj) : !!(def as any)?.mutating;
            const userPref = useApp.getState().toolPrefs?.[tc.name];
            const userApproval = userPref?.approval ?? 'inherit';
            const needsConfirm = userApproval === 'allow' ? false : userApproval === 'ask' ? true : (MUTATING_TOOLS.has(tc.name) || defMut || tc.name === 'mcp_call' || (tc.name === 'image_generate' && !!argsObj.output_path));
            if (userPref?.enabled === false) {
              status = 'blocked';
              resultStr = JSON.stringify({ blocked: true, reason: `用户已在「工具所有权」面板停用了工具 ${tc.name}。`, hint: '不要重试；告知用户该工具已停用，可在左侧工具栏重新启用。' });
            } else if (status === 'ok' && needsConfirm) {
                const perm = useApp.getState().settings.accessPermission;
                if (userApproval === 'allow') {
                  // 用户对该工具单独放行：跳过全局权限闸
                } else if (userApproval !== 'ask' && perm === 'readonly') {
                  status = 'blocked';
                  resultStr = JSON.stringify({ blocked: true, reason: '当前访问权限为「只读访问」，禁止写入文件、执行命令或释放技能文件。', hint: '请用户在输入坞底栏把访问权限切到「询问后修改」或「完全访问」，或在「工具所有权」里单独放行该工具。' });
                } else if (userApproval === 'ask' || perm === 'ask') {
                  setStage('waiting', '等待你的审批', tc.name);
                  const allowed = await waitAccessConfirm(tc.name, argsObj);
                  if (!allowed || controller.signal.aborted) {
                    status = 'blocked';
                    resultStr = JSON.stringify({ blocked: true, reason: '用户拒绝了本次操作。', hint: '不要重试同一操作；说明需要什么权限并等待用户调整访问权限或工具授权。' });
                  } else {
                    setStage('tool', `执行工具 · ${tc.name}`, toolStageDetail(tc.name, argsObj));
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
            recordToolDone(tc.name, argsObj, status, prevText);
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

      patch({ content: textAcc, thinking: { ...thinkState }, toolCalls, tokens: { in: tokensIn, out: tokensOut }, completedAt: Date.now(), durationMs: Date.now() - startedAt });

      // 用量审计（热力图数据源）
      if (tokensIn || tokensOut) {
        const hitPct = tokensIn > 0 && cachedIn > 0 ? ` · 缓存命中 ${Math.round((cachedIn / tokensIn) * 100)}%` : '';
        useApp.getState().pushAudit({ kind: 'session', actor: 'FangCode', summary: `一轮对话 · ${s.activeModel}${fast ? ' · 高速模式' : ''}${hitPct}`, model: s.activeModel, tokensIn, tokensOut, cost });
      }

      // 提问卡片挂起：停止循环，等用户回答后回灌
      const pendAsk = useApp.getState().pendingAskId;
      if (pendAsk && toolCalls.some((c) => c.name === 'ask_user' && c.status === 'ok')) {
        setStage('waiting', '等待你回答问题', '需要你补充信息才能继续');
        break;
      }

      if (controller.signal.aborted) {
        // 用户叫停 / 闸截断：保留已产出内容，结束
        break;
      }
      if (!toolCalls.length) {
        // 模型没显式调成果工具时，把 Markdown 表格 / chart 代码块自动升级为侧栏成果
        if (textAcc.trim() && useApp.getState().artifacts.length === artCountAtStart) {
          try { autoArtifactsFromText(textAcc, sid); } catch { /* ignore */ }
        }
        break;
      }
      await sleep(60);
    }
  } finally {
    endRun();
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
/** 只保留待发/在跑的，加最近 12 条已完成，避免队列无限增长 */
function pruneQueue(): void {
  const all = useApp.getState().queue;
  const doneIds = new Set(all.filter((q) => q.status === 'done' || q.status === 'failed').slice(-12).map((q) => q.id));
  useApp.setState({ queue: all.filter((q) => q.status === 'queued' || q.status === 'running' || doneIds.has(q.id)) });
}

let queueBusy = false;
/** 插队/打断期间先冻住队列消费，避免旧循环结束的瞬间队列抢先发下一条 */
let interruptBusy = false;
export async function processQueue(): Promise<void> {
  if (queueBusy) return;
  queueBusy = true;
  try {
    for (;;) {
      const s = useApp.getState();
      if (interruptBusy) { await sleep(300); continue; }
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
        await sendMessage(next.content, { sessionId: next.sessionId, consumeAttachments: false });
        const cur = useApp.getState().queue.find((q) => q.id === next.id);
        const failed = cur && useApp.getState().sessions.find((x) => x.id === (next.sessionId ?? useApp.getState().activeSessionId))?.messages.slice(-1)[0]?.error;
        useApp.getState().updateQueue(next.id, { status: failed ? 'failed' : 'done', endedAt: Date.now(), error: failed || undefined });
      } catch (e: any) {
        useApp.getState().updateQueue(next.id, { status: 'failed', endedAt: Date.now(), error: String(e?.message ?? e) });
      }
      useApp.getState().setActiveModel(prevProvider, prevModel);
      pruneQueue();
    }
  } finally { queueBusy = false; }
}

/** 打断当前任务并立刻发这条（插队）：等旧循环释放后再起新的一轮 */
export async function sendWithInterrupt(text: string, sessionId?: string): Promise<void> {
  const sid = sessionId ?? useApp.getState().activeSessionId;
  interruptBusy = true;
  try {
    if (useApp.getState().runningSessionId) {
      stop();
      for (let i = 0; i < 400 && useApp.getState().runningSessionId; i++) await sleep(50);
    }
    await sendMessage(text, { sessionId: sid });
  } finally {
    interruptBusy = false;
    void processQueue();
  }
}

/** 队列里某条「插队」：终止当前任务，优先把它发出去，其余仍按顺序排后面 */
export async function insertQueueNow(id: string): Promise<void> {
  const q = useApp.getState().queue.find((x) => x.id === id);
  if (!q || q.status !== 'queued') return;
  useApp.getState().updateQueue(id, { status: 'running', startedAt: Date.now() });
  interruptBusy = true;
  try {
    if (useApp.getState().runningSessionId) {
      stop();
      for (let i = 0; i < 400 && useApp.getState().runningSessionId; i++) await sleep(50);
    }
    await sendMessage(q.content, { sessionId: q.sessionId, consumeAttachments: false });
    const last = useApp.getState().sessions.find((x) => x.id === (q.sessionId ?? useApp.getState().activeSessionId))?.messages.slice(-1)[0];
    useApp.getState().updateQueue(id, { status: last?.error ? 'failed' : 'done', endedAt: Date.now(), error: last?.error || undefined });
  } catch (e: any) {
    useApp.getState().updateQueue(id, { status: 'failed', endedAt: Date.now(), error: String(e?.message ?? e) });
  } finally {
    interruptBusy = false;
    pruneQueue();
    void processQueue();
  }
}

// ---------- 真实模型调用辅助（子 Agent / 多模型 / 集群成员共用） ----------
export function resolveProviderForModel(model: string): ProviderConfig | undefined {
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

export async function runModelOnce(provider: ProviderConfig | undefined, model: string, system: string, user: string, signal?: AbortSignal): Promise<{ text: string; tokensIn: number; tokensOut: number }> {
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