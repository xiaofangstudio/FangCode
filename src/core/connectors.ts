// FangCode · 非模型工具与连接器 API（CLI 探测 / 凭据本机存储 / 权限开关 / AI 工具封装）
import { create } from 'zustand';
import { nativeInvoke, nativeKeyStore, nativeKeyGet, isTauri } from './native';
import type { ToolDef } from './tools';
import { useApp } from './store';

export interface ConnectorToolSpec {
  suffix: string;
  description: string;
  params: { properties: Record<string, { type: string; description: string; enum?: string[] }>; required?: string[] };
  mutating?: boolean | ((args: Record<string, any>) => boolean);
  cmd: (args: Record<string, any>) => string;
}
export interface ConnectorPreset {
  id: string;
  name: string;
  cli: string;
  desc: string;
  install: string;
  login: string;
  tokenLabel: string;
  tokenEnv: string;
  tokenUrl: string;
  tools: ConnectorToolSpec[];
}
export interface ConnectorState {
  id: string;
  enabled: boolean;
  allowWrite: boolean;
  hasToken: boolean;
  cliFound: boolean;
  cliVersion?: string;
}

const S = (v: any) => {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (/[;&|<>`$()\r\n]/.test(s)) throw new Error('参数包含不允许的字符');
  return s;
};
const Q = (v: any) => '"' + String(v ?? '').replace(/"/g, '') + '"';

export const CONNECTOR_PRESETS: ConnectorPreset[] = [
  {
    id: 'github', name: 'GitHub', cli: 'gh', desc: '仓库、Issue、PR、Actions 运行记录', install: 'winget install GitHub.cli', login: 'gh auth login', tokenLabel: 'GitHub Token（PAT）', tokenEnv: 'GH_TOKEN', tokenUrl: 'https://github.com/settings/tokens',
    tools: [
      { suffix: 'repo', description: 'GitHub 仓库：list 列出仓库 / view 查看详情 / clone 克隆', params: { properties: { action: { type: 'string', enum: ['list', 'view', 'clone'], description: '操作' }, repo: { type: 'string', description: 'owner/name' } }, required: ['action'] }, mutating: (a) => a.action === 'clone', cmd: (a) => a.action === 'list' ? 'gh repo list --limit 30 --json nameWithOwner,description,isPrivate,updatedAt' : a.action === 'view' ? `gh repo view ${S(a.repo)} --json nameWithOwner,description,stargazerCount,forkCount,url,licenseInfo` : `gh repo clone ${S(a.repo)}` },
      { suffix: 'issue', description: 'GitHub Issue：list / view / create', params: { properties: { action: { type: 'string', enum: ['list', 'view', 'create'], description: '操作' }, repo: { type: 'string', description: 'owner/name' }, number: { type: 'string', description: 'Issue 编号' }, title: { type: 'string', description: '标题（create）' }, body: { type: 'string', description: '正文（create）' } }, required: ['action', 'repo'] }, mutating: (a) => a.action === 'create', cmd: (a) => a.action === 'list' ? `gh issue list -R ${S(a.repo)} --limit 30 --json number,title,state,author` : a.action === 'view' ? `gh issue view ${S(a.number)} -R ${S(a.repo)} --json number,title,body,state,comments` : `gh issue create -R ${S(a.repo)} --title ${Q(a.title)} --body ${Q(a.body)}` },
      { suffix: 'pr', description: 'GitHub PR：list / view / create', params: { properties: { action: { type: 'string', enum: ['list', 'view', 'create'], description: '操作' }, repo: { type: 'string', description: 'owner/name' }, number: { type: 'string', description: 'PR 编号' }, title: { type: 'string', description: '标题' }, body: { type: 'string', description: '正文' }, head: { type: 'string', description: '源分支' }, base: { type: 'string', description: '目标分支' } }, required: ['action', 'repo'] }, mutating: (a) => a.action === 'create', cmd: (a) => a.action === 'list' ? `gh pr list -R ${S(a.repo)} --limit 30 --json number,title,state,headRefName` : a.action === 'view' ? `gh pr view ${S(a.number)} -R ${S(a.repo)} --json number,title,body,state,files` : `gh pr create -R ${S(a.repo)} --title ${Q(a.title)} --body ${Q(a.body)} --head ${S(a.head)} --base ${S(a.base || 'main')}` },
      { suffix: 'run', description: 'GitHub Actions 运行记录：list / view', params: { properties: { action: { type: 'string', enum: ['list', 'view'], description: '操作' }, repo: { type: 'string', description: 'owner/name' }, runId: { type: 'string', description: '运行 ID' } }, required: ['action', 'repo'] }, cmd: (a) => a.action === 'list' ? `gh run list -R ${S(a.repo)} --limit 20 --json databaseId,workflowName,status,conclusion,createdAt` : `gh run view ${S(a.runId)} -R ${S(a.repo)}` },
    ],
  },
  {
    id: 'cloudflare', name: 'Cloudflare', cli: 'wrangler', desc: 'Workers、Pages、部署与账户', install: 'npm i -g wrangler', login: 'wrangler login', tokenLabel: 'Cloudflare API Token', tokenEnv: 'CLOUDFLARE_API_TOKEN', tokenUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    tools: [
      { suffix: 'whoami', description: 'Cloudflare 当前账户信息', params: { properties: {} }, cmd: () => 'wrangler whoami' },
      { suffix: 'pages', description: 'Cloudflare Pages：list / deploy', params: { properties: { action: { type: 'string', enum: ['list', 'deploy'], description: '操作' }, project: { type: 'string', description: 'Pages 项目名' }, dir: { type: 'string', description: '部署目录' } }, required: ['action'] }, mutating: (a) => a.action === 'deploy', cmd: (a) => a.action === 'list' ? 'wrangler pages project list' : `wrangler pages deploy ${Q(a.dir || '.')} --project-name ${S(a.project)}` },
      { suffix: 'workers', description: 'Cloudflare Worker 部署', params: { properties: { name: { type: 'string', description: 'Worker 名' }, dir: { type: 'string', description: '项目目录' } }, required: ['name'] }, mutating: true, cmd: (a) => `wrangler deploy --name ${S(a.name)} --config ${Q(a.dir || '.')}/wrangler.toml` },
    ],
  },
  {
    id: 'vercel', name: 'Vercel', cli: 'vercel', desc: 'Vercel 项目与部署', install: 'npm i -g vercel', login: 'vercel login', tokenLabel: 'Vercel Token', tokenEnv: 'VERCEL_TOKEN', tokenUrl: 'https://vercel.com/account/tokens',
    tools: [{ suffix: 'deploy', description: 'Vercel：list 列出部署 / deploy 部署当前目录', params: { properties: { action: { type: 'string', enum: ['list', 'deploy'], description: '操作' }, dir: { type: 'string', description: '部署目录' } }, required: ['action'] }, mutating: (a) => a.action === 'deploy', cmd: (a) => a.action === 'list' ? 'vercel list --yes' : `vercel deploy ${Q(a.dir || '.')} --yes` }],
  },
  {
    id: 'netlify', name: 'Netlify', cli: 'netlify', desc: 'Netlify 站点与部署', install: 'npm i -g netlify-cli', login: 'netlify login', tokenLabel: 'Netlify PAT', tokenEnv: 'NETLIFY_AUTH_TOKEN', tokenUrl: 'https://app.netlify.com/user/applications',
    tools: [{ suffix: 'site', description: 'Netlify：list / deploy', params: { properties: { action: { type: 'string', enum: ['list', 'deploy'], description: '操作' }, site: { type: 'string', description: '站点 ID 或名称' }, dir: { type: 'string', description: '部署目录' } }, required: ['action'] }, mutating: (a) => a.action === 'deploy', cmd: (a) => a.action === 'list' ? 'netlify sites:list' : `netlify deploy --prod --site ${S(a.site)} --dir ${Q(a.dir || 'dist')}` }],
  },
  {
    id: 'supabase', name: 'Supabase', cli: 'supabase', desc: 'Supabase 项目列表与初始化', install: 'npm i -g supabase', login: 'supabase login', tokenLabel: 'Supabase Access Token', tokenEnv: 'SUPABASE_ACCESS_TOKEN', tokenUrl: 'https://supabase.com/dashboard/account/tokens',
    tools: [{ suffix: 'project', description: 'Supabase 项目：list 列出 / init 初始化本地配置', params: { properties: { action: { type: 'string', enum: ['list', 'init'], description: '操作' } }, required: ['action'] }, mutating: (a) => a.action === 'init', cmd: (a) => a.action === 'list' ? 'supabase projects list' : 'supabase init' }],
  },
  {
    id: 'npm', name: 'npm', cli: 'npm', desc: 'npm 包信息与登录身份', install: '随 Node.js 安装', login: 'npm login', tokenLabel: 'npm Token', tokenEnv: 'NPM_TOKEN', tokenUrl: 'https://www.npmjs.com/settings/~tokens',
    tools: [
      { suffix: 'info', description: 'npm 包信息（版本、许可、描述、仓库）', params: { properties: { pkg: { type: 'string', description: '包名' } }, required: ['pkg'] }, cmd: (a) => `npm view ${S(a.pkg)} version license description repository.url` },
      { suffix: 'whoami', description: 'npm 当前登录用户', params: { properties: {} }, cmd: () => 'npm whoami' },
    ],
  },
  {
    id: 'docker', name: 'Docker Hub', cli: 'docker', desc: 'Docker 镜像与环境', install: '安装 Docker Desktop', login: 'docker login', tokenLabel: 'Docker Hub PAT', tokenEnv: 'DOCKER_TOKEN', tokenUrl: 'https://hub.docker.com/settings/security',
    tools: [
      { suffix: 'search', description: 'Docker Hub 搜索镜像', params: { properties: { term: { type: 'string', description: '关键词' } }, required: ['term'] }, cmd: (a) => `docker search ${S(a.term)} --limit 15` },
      { suffix: 'images', description: '列出本机镜像', params: { properties: {} }, cmd: () => 'docker images --format "table {{.Repository}}:{{.Tag}} {{.Size}}"' },
    ],
  },
];
export const CONNECTOR_MAP: Record<string, ConnectorPreset> = Object.fromEntries(CONNECTOR_PRESETS.map((p) => [p.id, p]));

const KEY = 'fangcode:connectors';
const load = (): Record<string, ConnectorState> => {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
};
const save = (m: Record<string, ConnectorState>) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* ignore */ } };
const defaultState = (p: ConnectorPreset, prev?: Partial<ConnectorState>): ConnectorState => ({ id: p.id, enabled: prev?.enabled ?? true, allowWrite: prev?.allowWrite ?? true, hasToken: prev?.hasToken ?? false, cliFound: prev?.cliFound ?? false, cliVersion: prev?.cliVersion });

interface ConnStore {
  states: Record<string, ConnectorState>;
  patch: (id: string, p: Partial<ConnectorState>) => void;
  detect: (id: string) => Promise<ConnectorState>;
  saveToken: (id: string, token: string) => Promise<void>;
  clearToken: (id: string) => Promise<void>;
  loadToken: (id: string) => Promise<string>;
}
export const useConnectors = create<ConnStore>((set, get) => ({
  states: Object.fromEntries(CONNECTOR_PRESETS.map((p) => { const s = load()[p.id]; return [p.id, defaultState(p, s)]; })),
  patch: (id, p) => {
    const preset = CONNECTOR_MAP[id]; if (!preset) return;
    const states = { ...get().states, [id]: { ...defaultState(preset, get().states[id]), ...p } };
    set({ states }); save(states);
  },
  detect: async (id) => {
    const preset = CONNECTOR_MAP[id]; if (!preset) throw new Error('未知连接器');
    if (!isTauri()) { get().patch(id, { cliFound: false, cliVersion: '浏览器环境不可探测' }); return get().states[id]; }
    try {
      const r = await nativeInvoke<any>('run_shell', { cmd: `${preset.cli} --version`, cwd: null, env: null });
      const found = r?.code === 0;
      const ver = String(r?.stdout || r?.stderr || '').trim().split(/\r?\n/)[0]?.slice(0, 60) || '';
      get().patch(id, { cliFound: found, cliVersion: found ? ver : '未检测到 CLI' });
    } catch (e: any) {
      get().patch(id, { cliFound: false, cliVersion: String(e?.message ?? e).slice(0, 80) });
    }
    return get().states[id];
  },
  saveToken: async (id, token) => {
    const t = token.trim(); if (!t) return;
    if (isTauri()) await nativeKeyStore(`conn:${id}`, t); else localStorage.setItem(`fangcode:conn:${id}`, t);
    get().patch(id, { hasToken: true });
  },
  clearToken: async (id) => {
    try { if (isTauri()) await nativeInvoke('key_delete', { provider: `conn:${id}` }); else localStorage.removeItem(`fangcode:conn:${id}`); } catch { /* ignore */ }
    get().patch(id, { hasToken: false });
  },
  loadToken: async (id) => {
    try {
      if (isTauri()) return (await nativeKeyGet(`conn:${id}`)) || '';
      return localStorage.getItem(`fangcode:conn:${id}`) || '';
    } catch { return ''; }
  },
}));

/** 为已启用连接器生成 AI 工具定义（github_* / cloudflare_* 等） */
export function connectorTools(): ToolDef[] {
  const st = useConnectors.getState().states;
  const out: ToolDef[] = [];
  for (const preset of CONNECTOR_PRESETS) {
    const s = st[preset.id];
    if (!s || !s.enabled) continue;
    for (const t of preset.tools) {
      const name = `${preset.id}_${t.suffix}`;
      const mut = t.mutating;
      out.push({
        name, description: `${preset.name} · ${t.description}`, category: 'connector' as any,
        params: t.params, mutating: mut,
        run: async (args) => {
          const cur = useConnectors.getState().states[preset.id];
          if (!cur?.enabled) return { ok: false, content: JSON.stringify({ error: `${preset.name} 连接器已停用` }) };
          const isWrite = typeof mut === 'function' ? mut(args) : !!mut;
          if (isWrite && !cur.allowWrite) return { ok: false, content: JSON.stringify({ error: `${preset.name} 连接器未开启写操作权限，请在 API 面板的「工具与连接器 API」中打开` }) };
          let cmd: string; try { cmd = t.cmd(args); } catch (e: any) { return { ok: false, content: JSON.stringify({ error: e?.message ?? e }) }; }
          if (!isTauri()) return { ok: false, content: JSON.stringify({ error: '连接器 CLI 需要在桌面版运行' }) };
          const cwd = useApp.getState().workspaceRoot || null;
          try {
            const token = await useConnectors.getState().loadToken(preset.id);
            const r = await nativeInvoke<any>('run_shell', { cmd, cwd, env: token ? [`${preset.tokenEnv}=${token}`] : null });
            return { ok: r?.code === 0, content: JSON.stringify({ code: r?.code, stdout: r?.stdout, stderr: r?.stderr }) };
          } catch (e: any) {
            return { ok: false, content: JSON.stringify({ error: `${preset.cli} 执行失败：${e?.message ?? e}。请确认已安装 ${preset.name} CLI（${preset.install}）并完成登录` }) };
          }
        },
      });
    }
  }
  return out;
}