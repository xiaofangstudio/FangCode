// FangCode · MCP 服务管理（本地持久化 + Tauri 侧 stdio 探测/调用）
import { create } from 'zustand';
import { nativeInvoke, isTauri } from './native';

export interface McpToolInfo { name: string; description?: string; inputSchema?: any }
export interface McpServer {
  id: string;
  name: string;
  command: string;
  args: string;
  env: string;
  enabled: boolean;
  status: 'stopped' | 'running' | 'error';
  tools: McpToolInfo[];
  error?: string;
  info?: string;
}

const KEY = 'fangcode:mcp';
const load = (): McpServer[] => {
  try { const raw = localStorage.getItem(KEY); const arr = raw ? JSON.parse(raw) : []; return Array.isArray(arr) ? arr : []; } catch { return []; }
};
const save = (list: McpServer[]) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ } };
const uid = () => 'mcp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

/** 拆分命令行参数，支持双引号与单引号包裹 */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  return out;
}
export function envLines(s: string): string[] {
  return s.split(/\r?\n/).map((x) => x.trim()).filter((x) => x.includes('='));
}

interface McpState {
  servers: McpServer[];
  add: (p: Pick<McpServer, 'name' | 'command' | 'args' | 'env'>) => string;
  update: (id: string, patch: Partial<McpServer>) => void;
  remove: (id: string) => void;
  setRunning: (id: string, on: boolean) => void;
  probe: (id: string) => Promise<McpServer | null>;
}
export const useMcp = create<McpState>((set, get) => ({
  servers: load(),
  add: (p) => {
    const s: McpServer = { id: uid(), name: p.name.trim() || p.command.trim() || '未命名服务', command: p.command.trim(), args: p.args || '', env: p.env || '', enabled: true, status: 'stopped', tools: [] };
    const list = [...get().servers, s]; set({ servers: list }); save(list); return s.id;
  },
  update: (id, patch) => { const list = get().servers.map((x) => x.id === id ? { ...x, ...patch } : x); set({ servers: list }); save(list); },
  remove: (id) => { const list = get().servers.filter((x) => x.id !== id); set({ servers: list }); save(list); },
  setRunning: (id, on) => {
    const cur = get().servers.find((x) => x.id === id);
    if (!cur) return;
    if (!on) { get().update(id, { status: 'stopped', error: undefined }); return; }
    if (!isTauri()) { get().update(id, { status: 'error', error: '浏览器运行时不支持启动本地 MCP 服务' }); return; }
    if (!cur.command.trim()) { get().update(id, { status: 'error', error: '缺少启动命令' }); return; }
    get().update(id, { status: 'running', error: undefined });
    void nativeInvoke<any>('mcp_probe', { command: cur.command.trim(), args: splitArgs(cur.args), env: envLines(cur.env), timeoutSec: 12 })
      .then((r) => {
        if (r && r.ok && Array.isArray(r.tools)) get().update(id, { status: 'running', tools: r.tools, error: undefined, info: r.serverInfo?.name || r.serverInfo?.version || '' });
        else get().update(id, { status: 'error', tools: [], error: (r?.stderr || r?.stdout || '未返回工具列表').slice(0, 300) });
      })
      .catch((e: any) => get().update(id, { status: 'error', error: String(e?.message ?? e).slice(0, 300) }));
  },
  probe: async (id) => {
    get().setRunning(id, true);
    return new Promise((resolve) => {
      const tick = () => {
        const s = get().servers.find((x) => x.id === id) ?? null;
        if (!s || s.status !== 'running') resolve(s); else setTimeout(tick, 120);
      };
      tick();
    });
  },
}));

export async function callMcpTool(server: string, tool: string, args: Record<string, any>): Promise<{ ok: boolean; content: string }> {
  const s = useMcp.getState().servers.find((x) => x.id === server || x.name === server);
  if (!s) return { ok: false, content: JSON.stringify({ error: `未知 MCP 服务：${server}` }) };
  if (!s.enabled) return { ok: false, content: JSON.stringify({ error: `MCP 服务已停用：${s.name}` }) };
  try {
    const r = await nativeInvoke<any>('mcp_call', { command: s.command, args: splitArgs(s.args), env: envLines(s.env), tool, arguments: args, timeoutSec: 40 });
    return { ok: !!r?.ok, content: JSON.stringify(r?.result ?? r) };
  } catch (e: any) {
    return { ok: false, content: JSON.stringify({ error: `MCP 调用失败：${e?.message ?? e}` }) };
  }
}

export function mcpCatalog(): { server: string; serverName: string; tool: string; description: string; inputSchema: any }[] {
  const out: { server: string; serverName: string; tool: string; description: string; inputSchema: any }[] = [];
  for (const s of useMcp.getState().servers) {
    if (!s.enabled || s.status !== 'running') continue;
    for (const t of s.tools) out.push({ server: s.name, serverName: s.name, tool: t.name, description: t.description || '', inputSchema: t.inputSchema || { type: 'object', properties: {} } });
  }
  return out;
}