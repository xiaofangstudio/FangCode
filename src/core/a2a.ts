// FangCode · A2A（Agent2Agent）协议层：AgentCard 发现 / JSON-RPC 2.0 message/send · tasks/get · tasks/cancel / 任务与消息持久化
// 本地 all-in-process transport（小方 ↔ 集群成员 ↔ 外部 Agent），同时可按标准 A2A JSON-RPC 对接外部端点
import { useApp, uid, type A2ATaskView, type A2AMessageView } from './store';
import { runModelOnce, resolveProviderForModel } from './engine';

export interface A2APart { type: 'text' | 'data' | 'file'; text?: string; data?: unknown; mimeType?: string; url?: string }
export interface A2AMessage { kind: 'message'; role: 'user' | 'agent'; messageId: string; parts: A2APart[]; taskId?: string; contextId?: string }
export interface A2AArtifact { artifactId: string; name?: string; parts: A2APart[] }
export interface A2ATask {
  kind: 'task'; id: string; contextId: string; status: { state: 'submitted' | 'working' | 'completed' | 'failed' | 'canceled'; message?: A2AMessage; timestamp?: string };
  artifacts?: A2AArtifact[]; history?: A2AMessage[]; metadata?: Record<string, unknown>;
}
export interface AgentSkill { id: string; name: string; description: string; tags?: string[]; examples?: string[]; inputModes?: string[]; outputModes?: string[] }
export interface AgentCard {
  name: string; description: string; url: string; provider?: { organization: string; url?: string }; version: string;
  capabilities: { streaming?: boolean; pushNotifications?: boolean; stateTransitionHistory?: boolean };
  defaultInputModes: string[]; defaultOutputModes: string[];
  skills: AgentSkill[];
  /** 本地扩展：决定用哪种执行器 */
  x_fangcode?: { kind: 'main' | 'member' | 'external'; memberId?: string };
}

const AGENT_STORE_KEY = 'fangcode:a2a:agents';
const RPC_VERSION = '0.3.0';

function readExternal(): AgentCard[] {
  try { const raw = JSON.parse(localStorage.getItem(AGENT_STORE_KEY) || '[]'); return Array.isArray(raw) ? raw : []; } catch { return []; }
}
function writeExternal(list: AgentCard[]) {
  try { localStorage.setItem(AGENT_STORE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  try { window.dispatchEvent(new Event('fangcode:a2a:agents')); } catch { /* ignore */ }
}

export function registerExternalAgent(card: AgentCard): void {
  const list = readExternal().filter((a) => a.url !== card.url);
  writeExternal([...list, { ...card, x_fangcode: { kind: 'external' } }]);
}
export function removeExternalAgent(url: string): void { writeExternal(readExternal().filter((a) => a.url !== url)); }
export function importAgentCardJSON(text: string): AgentCard {
  const raw = JSON.parse(text);
  if (!raw || typeof raw.url !== 'string' || typeof raw.name !== 'string') throw new Error('不是合法 AgentCard：至少需要 name 与 url');
  const card: AgentCard = {
    name: String(raw.name), description: String(raw.description || ''), url: String(raw.url),
    provider: raw.provider, version: String(raw.version || '1.0.0'),
    capabilities: { streaming: !!raw.capabilities?.streaming, pushNotifications: !!raw.capabilities?.pushNotifications, stateTransitionHistory: true },
    defaultInputModes: raw.defaultInputModes || ['text/plain', 'text/markdown', 'application/json'],
    defaultOutputModes: raw.defaultOutputModes || ['text/plain', 'text/markdown', 'application/json'],
    skills: Array.isArray(raw.skills) ? raw.skills.map((s: any) => ({ id: String(s.id || s.name || 'chat'), name: String(s.name || s.id || '对话'), description: String(s.description || ''), tags: s.tags, examples: s.examples, inputModes: s.inputModes, outputModes: s.outputModes })) : [],
    x_fangcode: { kind: 'external' },
  };
  registerExternalAgent(card);
  return card;
}

/** 生成并返回本机所有 Agent 的 A2A AgentCard（发现入口） */
export function listAgentCards(): AgentCard[] {
  const s = useApp.getState();
  const main: AgentCard = {
    name: '小方 · FangCode 总控 Agent', description: 'FangCode 桌面工作台总控 Agent：理解任务、调用工具、生成图表/文档/网页成果并直接展示在侧边栏。',
    url: 'a2a://local/xiaofang', provider: { organization: '小方工作室' }, version: RPC_VERSION,
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: true },
    defaultInputModes: ['text/plain', 'text/markdown', 'application/json'], defaultOutputModes: ['text/plain', 'text/markdown', 'application/json'],
    skills: [
      { id: 'chat', name: '总控对话', description: '任务规划、工具编排与结果汇总', tags: ['agent', 'orchestration'], examples: ['帮我整理这份数据并画成图'] },
      { id: 'artifact', name: '成果生成', description: '生成图表 / Markdown / HTML / SVG / 表格并直接进侧边栏', tags: ['chart', 'report'] },
      { id: 'code', name: '代码与文件', description: '读写工作区文件、运行命令、审查代码', tags: ['code', 'files'] },
    ],
    x_fangcode: { kind: 'main' },
  };
  const members: AgentCard[] = (s.agents ?? []).map((m) => ({
    name: m.name, description: `${m.role}（预算 ${m.budgetPerTask}/任务）`, url: `a2a://local/member/${m.id}`, provider: { organization: '小方工作室 · 集群成员' }, version: RPC_VERSION,
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: true },
    defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain', 'text/markdown'],
    skills: [{ id: 'role', name: m.role || '成员职责', description: m.prompt.slice(0, 160) || m.role }],
    x_fangcode: { kind: 'member', memberId: m.id },
  }));
  return [main, ...members, ...readExternal()];
}

export function findAgentCard(idOrUrl: string): AgentCard | undefined {
  return listAgentCards().find((c) => c.url === idOrUrl || c.url.endsWith('/' + idOrUrl) || c.name === idOrUrl || (c.x_fangcode?.memberId === idOrUrl));
}

const runtimeTasks = new Map<string, { task: A2ATask; abort: AbortController; resolve?: (t: A2ATask) => void }>();

function pushMessageView(m: A2AMessage, from: string, to: string) {
  const v: A2AMessageView = { id: m.messageId, from, to, role: m.role, parts: m.parts.filter((p) => p.type === 'text').map((p) => ({ type: 'text', text: p.text || '' })), taskId: m.taskId, ts: Date.now() };
  useApp.getState().pushA2AMessage(v);
}

function toTextView(parts: A2APart[] = []): string {
  return parts.map((p) => p.type === 'text' ? p.text || '' : p.type === 'data' ? JSON.stringify(p.data) : p.url || '').join('\n').trim();
}

async function executeForCard(card: AgentCard, prompt: string, signal?: AbortSignal): Promise<{ text: string; tokensIn: number; tokensOut: number }> {
  const s = useApp.getState();
  const mainModel = s.activeModel;
  if (card.x_fangcode?.kind === 'external') {
    // 标准 A2A JSON-RPC 调用外部端点
    const body = { jsonrpc: '2.0', id: uid('rpc_'), method: 'message/send', params: { message: { kind: 'message', role: 'user', messageId: uid('am_'), parts: [{ type: 'text', text: prompt }] } } };
    const res = await fetch(card.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`外部 Agent 返回 HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(json.error.message || '外部 Agent 返回错误');
    const r = json.result;
    if (r?.kind === 'message') return { text: toTextView(r.parts), tokensIn: 0, tokensOut: 0 };
    if (r?.kind === 'task') return { text: (r.artifacts || []).flatMap((a: A2AArtifact) => a.parts).map((p: A2APart) => p.text || '').join('\n') || toTextView(r.status?.message?.parts), tokensIn: 0, tokensOut: 0 };
    return { text: JSON.stringify(r).slice(0, 4000), tokensIn: 0, tokensOut: 0 };
  }
  const provider = s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers[0];
  if (card.x_fangcode?.kind === 'member' && card.x_fangcode.memberId) {
    const m = s.agents.find((a) => a.id === card.x_fangcode!.memberId);
    if (!m) throw new Error('目标成员已不存在');
    const model = m.model || mainModel;
    const mp = resolveProviderForModel(model) ?? provider;
    const system = [m.prompt, `你是 FangCode 集群成员「${m.name}」（${m.role}）。只依据任务与上下文作答，结论先行，给证据，不要编造。通过 A2A 收到任务。`].filter(Boolean).join('\n\n');
    return await runModelOnce(mp, model, system, prompt, signal);
  }
  const system = '你是 FangCode 的总控 Agent「小方」，正在通过 A2A（Agent2Agent）协议接收其他 Agent 派发的任务。直接、完整交付任务结果：结论先行、结构清晰、可执行；这份结果会作为 A2A 产物返回给发起方。';
  return await runModelOnce(provider, mainModel, system, prompt, signal);
}

export interface A2ASendParams { message: { kind?: 'message'; role?: 'user'; messageId?: string; parts: A2APart[]; contextId?: string }; configuration?: { blocking?: boolean }; metadata?: { to?: string; skill?: string; from?: string } }
export interface JsonRpcReq { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any }

let rpcHandler: ((b: JsonRpcReq) => Promise<any>) | null = null;

/** JSON-RPC 2.0 入口：所有 A2A 方法都走这里（也供未来 HTTP 桥/外部调用复用） */
export async function handleA2ARpc(body: JsonRpcReq): Promise<{ jsonrpc: '2.0'; id: any; result?: any; error?: { code: number; message: string } }> {
  const reply = (result: any) => ({ jsonrpc: '2.0' as const, id: body.id ?? null, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0' as const, id: body.id ?? null, error: { code, message } });
  try {
    if (body.method === 'agent/getCard') {
      const id = String((body.params ?? {}).agentId ?? 'xiaofang');
      const card = findAgentCard(id);
      return card ? reply(card) : err(-32001, `找不到 Agent：${id}`);
    }
    if (body.method === 'message/send') {
      const params = (body.params ?? {}) as A2ASendParams;
      const to = String(params.metadata?.to ?? 'xiaofang');
      const card = findAgentCard(to);
      if (!card) return err(-32001, `找不到目标 Agent：${to}`);
      return reply(await sendToCard(card, params.message, { blocking: params.configuration?.blocking !== false, skill: params.metadata?.skill, from: params.metadata?.from }));
    }
    if (body.method === 'tasks/get') {
      const id = String(body.params?.id ?? '');
      const rt = runtimeTasks.get(id);
      const view = useApp.getState().a2aTasks.find((t) => t.id === id);
      if (!rt && !view) return err(-32002, `找不到任务：${id}`);
      return reply(rt?.task ?? hydrateTask(view!));
    }
    if (body.method === 'tasks/cancel') {
      const id = String(body.params?.id ?? '');
      const rt = runtimeTasks.get(id);
      if (rt) { rt.abort.abort(); rt.task.status = { state: 'canceled', timestamp: new Date().toISOString() }; rt.resolve?.(rt.task); }
      useApp.getState().updateA2ATask(id, { state: 'canceled' });
      return reply({ id, state: 'canceled' });
    }
    return err(-32601, `不支持的 A2A 方法：${body.method}`);
  } catch (e: any) {
    return err(-32603, String(e?.message ?? e).slice(0, 300));
  }
}

function hydrateTask(v: A2ATaskView): A2ATask {
  return { kind: 'task', id: v.id, contextId: v.id, status: { state: v.state as any, timestamp: new Date(v.updatedAt).toISOString() }, history: [{ kind: 'message', role: 'user', messageId: uid('am_'), parts: [{ type: 'text', text: v.prompt }], taskId: v.id }], metadata: { from: v.from, to: v.to, skill: v.skill, tokens: v.tokens } };
}

export async function sendToCard(card: AgentCard, message: A2ASendParams['message'], opts: { blocking?: boolean; skill?: string; from?: string } = {}): Promise<A2ATask | A2AMessage> {
  const prompt = toTextView(message.parts);
  if (!prompt) throw new Error('消息内容为空');
  const id = uid('task_');
  const contextId = message.contextId || uid('ctx_');
  const from = opts.from || 'xiaofang';
  const blocking = opts.blocking !== false;
  const userMsg: A2AMessage = { kind: 'message', role: 'user', messageId: message.messageId || uid('am_'), parts: message.parts, taskId: id, contextId };
  const task: A2ATask = { kind: 'task', id, contextId, status: { state: 'submitted', timestamp: new Date().toISOString() }, history: [userMsg], metadata: { from, to: card.url, skill: opts.skill } };
  const abort = new AbortController();
  runtimeTasks.set(id, { task, abort });
  const view: A2ATaskView = { id, from, to: card.name, state: 'submitted', skill: opts.skill, prompt, createdAt: Date.now(), updatedAt: Date.now() };
  useApp.getState().pushA2ATask(view);
  pushMessageView(userMsg, from, card.name);
  const run = (async () => {
    task.status = { state: 'working', timestamp: new Date().toISOString() };
    useApp.getState().updateA2ATask(id, { state: 'working' });
    try {
      const r = await executeForCard(card, opts.skill ? `【技能：${opts.skill}】\n${prompt}` : prompt, abort.signal);
      if (abort.signal.aborted) return task;
      const text = r.text.trim() || '（返回为空）';
      const agentMsg: A2AMessage = { kind: 'message', role: 'agent', messageId: uid('am_'), parts: [{ type: 'text', text }], taskId: id, contextId };
      task.status = { state: 'completed', message: agentMsg, timestamp: new Date().toISOString() };
      task.artifacts = [{ artifactId: uid('a2art_'), name: `${card.name} 产物`, parts: [{ type: 'text', text }] }];
      task.history = [...(task.history || []), agentMsg];
      const tokens = (r.tokensIn || 0) + (r.tokensOut || 0);
      useApp.getState().updateA2ATask(id, { state: 'completed', result: text, tokens });
      pushMessageView(agentMsg, card.name, from);
      useApp.getState().pushAudit({ kind: 'agent', actor: 'A2A', summary: `任务完成：${card.name} · ${prompt.slice(0, 36)}`, detail: text.slice(0, 300) });
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 300);
      if (!abort.signal.aborted) {
        task.status = { state: 'failed', timestamp: new Date().toISOString() };
        task.history = [...(task.history || []), { kind: 'message', role: 'agent', messageId: uid('am_'), parts: [{ type: 'text', text: `执行失败：${msg}` }], taskId: id, contextId }];
        useApp.getState().updateA2ATask(id, { state: 'failed', error: msg });
      }
    }
    return task;
  })();
  runtimeTasks.set(id, { task, abort, resolve: () => { /* noop */ } });
  if (blocking) return await run;
  return task;
}

/** 客户端封装：向指定 Agent 发送 A2A 任务或消息（返回任务对象，结果异步更新到任务列表） */
export async function sendA2ATask(target: string, text: string, opts: { skill?: string; blocking?: boolean; from?: string } = {}): Promise<A2ATask | A2AMessage> {
  const card = findAgentCard(target);
  if (!card) throw new Error(`找不到目标 Agent：${target}`);
  return await sendToCard(card, { role: 'user', messageId: uid('am_'), parts: [{ type: 'text', text }] }, { blocking: opts.blocking !== false, skill: opts.skill, from: opts.from || 'xiaofang' });
}

/** 供「发送并等待」使用：发起任务并在完成后返回最终文本 */
export async function askAgent(target: string, text: string, skill?: string): Promise<string> {
  const r = await sendA2ATask(target, text, { skill, blocking: true });
  if ((r as A2AMessage).kind === 'message') return toTextView((r as A2AMessage).parts);
  const t = r as A2ATask;
  return t.artifacts?.[0]?.parts?.map((p) => p.text || '').join('\n') || toTextView(t.status?.message?.parts) || (t.status?.state === 'failed' ? '执行失败' : '');
}

/** 供工具/外部桥调用：保证 JSON-RPC 入口已注册 */
export function getA2ARpcHandler() {
  if (!rpcHandler) rpcHandler = handleA2ARpc as any;
  return rpcHandler!;
}

export function getTaskView(id: string): A2ATaskView | undefined { return useApp.getState().a2aTasks.find((t) => t.id === id); }
