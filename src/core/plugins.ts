// FangCode · 插件运行时（.plu）
// 插件放在独立 plugins 目录：拖入或由 AI 用工具写入 → 重启后按 priority 优先加载；设置里可启停，停用需重启生效。
import { create } from 'zustand';
import { useApp } from './store';
import { useWorkspace } from './workspace';
import { isTauri, nativeInvoke, nativeAppInfo } from './native';
import { readTextLocal, baseName } from './localfs';
import type { LayoutState, Settings, TokenSet } from './types';
import type { ToolDef } from './tools';

export const PLUGIN_EXT = 'plu';
export const PLUGIN_FORMAT = 'fangcode-plugin';

export interface PluginPatches {
  layout?: Partial<LayoutState>;
  tokens?: Partial<TokenSet>;
  settings?: Partial<Settings>;
  icons?: Record<string, string>;
  /** 覆盖既有系统提示词板块：键为板块 id（如 base-nofluff、code-review），值为新正文 */
  prompts?: Record<string, string>;
  /** 覆盖技能提示词：键为技能 id，值为技能注入正文 */
  skills?: Record<string, string>;
  /** 工具默认开关与审批策略，例如 { "fs_write": { "enabled": true, "approval": "ask" } } */
  toolPrefs?: Record<string, { enabled?: boolean; approval?: 'inherit' | 'allow' | 'ask' }>;
  /** 追加到系统提示词末尾的规则/说明（高优先级插件排在前面） */
  promptAppend?: string;
}

export interface PluginManifest {
  format: typeof PLUGIN_FORMAT;
  formatVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  priority: number;
  patches: PluginPatches;
  css: string;
  js: string;
  docs: string;
}

export interface PluginCommand { id: string; title: string; icon: string; run: () => void }

export interface PluginItem {
  file: string;
  path: string;
  content: string;
  modified: number;
  manifest?: PluginManifest;
  error?: string;
  /** 当前进程里是否已经实际加载生效 */
  runtimeActive: boolean;
  /** 配置里的期望状态（下次启动按它加载） */
  wantedEnabled: boolean;
  /** 期望状态与当前进程运行状态不一致 → 重启后生效 */
  pendingRestart: boolean;
  loadedAtBoot: boolean;
  runtimeError?: string;
}

interface RawPluginFile { file: string; path: string; content: string; modified: number }

interface PluginsStore {
  dir: string;
  items: PluginItem[];
  ready: boolean;
  booted: boolean;
}

export const usePlugins = create<PluginsStore>(() => ({ dir: '', items: [], ready: false, booted: false }));

const DISABLED_KEY = 'fangcode:plugins:disabled';
const BROWSER_FILES_KEY = 'fangcode:plugins:files';

const runtimeManifests = new Map<string, PluginManifest>();
const bootIds = new Set<string>();
const jsRan = new Set<string>();
const runtimeErrors = new Map<string, string>();
const promptAppends = new Map<string, string>();
const pluginCommands = new Map<string, PluginCommand[]>();
let bootPromise: Promise<void> | null = null;

function disabledMap(): Record<string, boolean> {
  try { const raw = localStorage.getItem(DISABLED_KEY); const obj = raw ? JSON.parse(raw) : {}; return obj && typeof obj === 'object' ? obj : {}; } catch { return {}; }
}
function saveDisabledMap(map: Record<string, boolean>): void {
  try { localStorage.setItem(DISABLED_KEY, JSON.stringify(map)); } catch { /* ignore */ }
}
function browserFiles(): Record<string, string> {
  try { const raw = localStorage.getItem(BROWSER_FILES_KEY); const obj = raw ? JSON.parse(raw) : {}; return obj && typeof obj === 'object' ? obj : {}; } catch { return {}; }
}

async function rawListPlugins(): Promise<RawPluginFile[]> {
  if (isTauri()) {
    try { return await nativeInvoke<RawPluginFile[]>('list_plugin_files'); } catch { return []; }
  }
  const files = browserFiles();
  return Object.entries(files).map(([file, content]) => ({ file, path: `localStorage:${file}`, content: String(content), modified: 0 }));
}
async function rawWritePlugin(file: string, content: string): Promise<string> {
  if (isTauri()) return await nativeInvoke<string>('save_plugin_file', { name: file, data: content });
  const files = browserFiles();
  files[file] = content;
  localStorage.setItem(BROWSER_FILES_KEY, JSON.stringify(files));
  return `localStorage:${file}`;
}
async function rawDeletePlugin(file: string): Promise<void> {
  if (isTauri()) { await nativeInvoke('delete_plugin_file', { name: file }); return; }
  const files = browserFiles();
  delete files[file];
  localStorage.setItem(BROWSER_FILES_KEY, JSON.stringify(files));
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const strMap = (v: unknown): Record<string, string> | undefined => {
  if (!isObj(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === 'string') out[k] = val;
  return out;
};

export function parsePluginManifest(content: string, file = 'plugin.plu'): PluginManifest {
  let raw: any;
  try { raw = JSON.parse(content); } catch (e: any) { throw new Error(`${file} 不是合法 JSON：${String(e?.message ?? e).slice(0, 100)}`); }
  if (!isObj(raw)) throw new Error(`${file} 顶层必须是 JSON 对象`);
  if (raw.format !== PLUGIN_FORMAT) throw new Error(`${file} 缺少 format: "${PLUGIN_FORMAT}"`);
  const id = String(raw.id || '').trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id)) throw new Error(`${file} 的 id 非法（仅允许字母、数字、点、短横线、下划线，且不能以符号开头）`);
  const p = isObj(raw.patches) ? raw.patches : {};
  const patches: PluginPatches = {};
  if (isObj(p.layout)) patches.layout = p.layout as Partial<LayoutState>;
  if (isObj(p.tokens)) patches.tokens = p.tokens as Partial<TokenSet>;
  if (isObj(p.settings)) patches.settings = p.settings as Partial<Settings>;
  const icons = strMap(p.icons); if (icons) patches.icons = icons;
  const prompts = strMap(p.prompts); if (prompts) patches.prompts = prompts;
  const skills = strMap(p.skills); if (skills) patches.skills = skills;
  if (isObj(p.toolPrefs)) patches.toolPrefs = p.toolPrefs;
  if (typeof p.promptAppend === 'string' && p.promptAppend.trim()) patches.promptAppend = p.promptAppend;
  return {
    format: PLUGIN_FORMAT,
    formatVersion: 1,
    id,
    name: String(raw.name || id).trim().slice(0, 80) || id,
    version: String(raw.version || '1.0.0').trim().slice(0, 32),
    description: String(raw.description || '').trim().slice(0, 500),
    author: String(raw.author || '').trim().slice(0, 80),
    priority: Number.isFinite(Number(raw.priority)) ? Math.round(Number(raw.priority)) : 0,
    patches,
    css: typeof raw.css === 'string' ? raw.css : '',
    js: typeof raw.js === 'string' ? raw.js : '',
    docs: typeof raw.docs === 'string' ? raw.docs.slice(0, 20000) : '',
  };
}

function ensurePluginStyle(id: string, css: string): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = Array.from(document.head.querySelectorAll<HTMLStyleElement>('style[data-fc-plugin]')).find((el) => el.dataset.fcPlugin === id);
  if (!css) { existing?.remove(); return; }
  const el = existing ?? document.createElement('style');
  el.dataset.fcPlugin = id;
  el.textContent = css;
  if (!existing) document.head.appendChild(el);
}

function setRuntimeError(id: string, err: unknown): void {
  runtimeErrors.set(id, String((err as any)?.message ?? err).slice(0, 300));
  console.error(`[FangCode plugin:${id}]`, err);
}

function runPluginJs(manifest: PluginManifest): void {
  const id = manifest.id;
  const disposers: (() => void)[] = [];
  const pluginCtx = {
    id,
    manifest,
    app: useApp,
    workspace: useWorkspace,
    toast: (msg: unknown, type: 'info' | 'ok' | 'warn' | 'error' = 'info') => useApp.getState().toast(String(msg), type),
    injectCss: (css: string) => {
      const el = document.createElement('style');
      el.textContent = String(css || '');
      document.head.appendChild(el);
      const off = () => el.remove();
      disposers.push(off);
      return off;
    },
    registerTool: (def: any) => {
      if (!def || typeof def.name !== 'string' || typeof def.run !== 'function') throw new Error('registerTool 需要 name 与 run(args, ctx)');
      const name = def.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      const tool: ToolDef = {
        name,
        description: String(def.description || `插件工具 ${manifest.name}`).slice(0, 160),
        category: 'selfmod',
        mutating: def.mutating === true,
        params: { properties: isObj(def.params?.properties) ? def.params.properties : {}, required: Array.isArray(def.params?.required) ? def.params.required : [] },
        run: async (args, tctx) => {
          const r = await def.run(args, tctx);
          if (typeof r === 'string') return { ok: true, content: r };
          if (isObj(r) && typeof r.content === 'string') return { ok: r.ok !== false, content: r.content, summary: typeof r.summary === 'string' ? r.summary : undefined };
          return { ok: true, content: JSON.stringify(r) };
        },
      };
      void import('./tools').then((mod) => {
        if (!mod.TOOL_MAP[name]) { mod.TOOLS.push(tool); mod.TOOL_MAP[name] = tool; }
      }).catch((e) => setRuntimeError(id, e));
    },
    registerCommand: (cmd: any) => {
      if (!cmd || typeof cmd.title !== 'string' || typeof cmd.run !== 'function') throw new Error('registerCommand 需要 title 与 run()');
      const cid = `${id}:${String(cmd.id || cmd.title).slice(0, 40)}`;
      const list = pluginCommands.get(id) ?? [];
      list.push({ id: `plugin:${cid}`, title: String(cmd.title), icon: String(cmd.icon || 'sparkles'), run: () => cmd.run() });
      pluginCommands.set(id, list);
    },
    cleanup: (fn: () => void) => { if (typeof fn === 'function') disposers.push(fn); },
    log: (...args: unknown[]) => console.log(`[plugin:${id}]`, ...args),
  };
  try {
    const fn = new Function('ctx', `"use strict";\n${manifest.js}\n//# sourceURL=plugin://${id}.plu`);
    const ret = fn(pluginCtx);
    if (ret && typeof (ret as Promise<unknown>).then === 'function') (ret as Promise<unknown>).catch((e) => setRuntimeError(id, e));
    runtimeErrors.delete(id);
  } catch (e) {
    setRuntimeError(id, e);
  }
}

/** 应用一个插件的声明式补丁；同一进程内只执行一次 JS，CSS 与状态补丁允许更新覆盖 */
export function applyManifestRuntime(manifest: PluginManifest, isBoot = false): void {
  const p = manifest.patches || {};
  const st = useApp.getState();
  if (p.layout) st.setLayout(p.layout);
  if (p.tokens) st.setTokens(p.tokens);
  if (p.settings) st.setSettings(p.settings);
  if (p.icons) useApp.setState({ iconOverrides: { ...useApp.getState().iconOverrides, ...p.icons } });
  if (p.prompts) useApp.setState({ promptOverrides: { ...useApp.getState().promptOverrides, ...p.prompts } });
  if (p.skills) {
    const next = { ...useApp.getState().promptOverrides };
    for (const [k, v] of Object.entries(p.skills)) next[`skill:${k}`] = v;
    useApp.setState({ promptOverrides: next });
  }
  if (p.toolPrefs) {
    const cur = { ...(useApp.getState().toolPrefs ?? {}) };
    for (const [name, pref] of Object.entries(p.toolPrefs)) cur[name] = { ...(cur[name] ?? { enabled: true, approval: 'inherit' }), ...pref };
    useApp.setState({ toolPrefs: cur });
  }
  if (p.promptAppend) promptAppends.set(manifest.id, p.promptAppend.trim()); else promptAppends.delete(manifest.id);
  runtimeManifests.set(manifest.id, manifest);
  if (isBoot) bootIds.add(manifest.id);
  ensurePluginStyle(manifest.id, manifest.css);
  if (manifest.js && !jsRan.has(manifest.id)) {
    jsRan.add(manifest.id);
    runPluginJs(manifest);
  }
}

/** 系统提示词末尾的插件扩展：按 priority 从高到低排列 */
export function getPluginPromptAppend(): string {
  if (!promptAppends.size) return '';
  const list = Array.from(promptAppends.entries()).map(([id, text]) => ({ m: runtimeManifests.get(id), text }));
  list.sort((a, b) => (b.m?.priority ?? 0) - (a.m?.priority ?? 0));
  return `# 插件扩展（优先级从高到低）\n\n` + list.map((x) => `## 插件 · ${x.m?.name || '未命名'}\n${x.text}`).join('\n\n');
}

export function getPluginCommands(): PluginCommand[] {
  const out: PluginCommand[] = [];
  for (const list of pluginCommands.values()) out.push(...list);
  return out;
}

function buildItems(raws: RawPluginFile[]): PluginItem[] {
  const disabled = disabledMap();
  const items = raws.map<PluginItem>((r) => {
    const base = r.file.replace(/\.plu$/i, '');
    try {
      const manifest = parsePluginManifest(r.content, r.file);
      const wantedEnabled = !disabled[manifest.id];
      const runtimeActive = runtimeManifests.has(manifest.id);
      return {
        file: r.file, path: r.path, content: r.content, modified: r.modified, manifest,
        runtimeActive, wantedEnabled, pendingRestart: wantedEnabled !== runtimeActive,
        loadedAtBoot: bootIds.has(manifest.id), runtimeError: runtimeErrors.get(manifest.id),
      };
    } catch (e: any) {
      return { file: r.file, path: r.path, content: r.content, modified: r.modified, error: String(e?.message ?? e).slice(0, 300), runtimeActive: false, wantedEnabled: !disabled[base], pendingRestart: false, loadedAtBoot: false };
    }
  });
  items.sort((a, b) => (b.manifest?.priority ?? -Infinity) - (a.manifest?.priority ?? -Infinity) || a.file.localeCompare(b.file));
  return items;
}

async function syncItemsFromDisk(): Promise<void> {
  const raws = await rawListPlugins();
  usePlugins.setState({ items: buildItems(raws) });
}

/** 启动时加载插件：禁用的跳过；启用插件按优先级从小到大应用，高优先级后应用从而覆盖低优先级 */
export async function bootPlugins(): Promise<void> {
  if (bootPromise) return bootPromise;
  bootPromise = (async () => {
    const info = await nativeAppInfo().catch(() => null);
    const dir = String(info?.default_plugin_dir || (isTauri() ? '应用数据目录\\plugins' : '浏览器本地存储（插件文件夹需桌面版）'));
    usePlugins.setState({ dir });
    const raws = await rawListPlugins();
    const disabled = disabledMap();
    const parsed: { manifest: PluginManifest }[] = [];
    for (const r of raws) {
      try { parsed.push({ manifest: parsePluginManifest(r.content, r.file) }); } catch { /* 解析失败在列表中显示错误 */ }
    }
    parsed.sort((a, b) => (a.manifest.priority ?? 0) - (b.manifest.priority ?? 0));
    for (const { manifest } of parsed) {
      if (disabled[manifest.id]) continue;
      try { applyManifestRuntime(manifest, true); } catch (e) { setRuntimeError(manifest.id, e); }
    }
    const loadedCount = bootIds.size;
    usePlugins.setState({ booted: true, ready: true });
    await syncItemsFromDisk();
    if (loadedCount > 0) {
      try {
        useApp.getState().pushAudit({ kind: 'selfmod', actor: '插件', summary: `启动加载 ${loadedCount} 个插件`, detail: `目录：${dir}；高优先级覆盖低优先级`, approved: true });
      } catch { /* ignore */ }
    }
  })().catch((e) => {
    console.error('[FangCode plugins] boot failed', e);
    usePlugins.setState({ ready: true });
  });
  return bootPromise;
}

export async function refreshPlugins(): Promise<void> {
  if (!usePlugins.getState().booted && !bootPromise) { await bootPlugins(); return; }
  if (bootPromise) await bootPromise;
  await syncItemsFromDisk();
  usePlugins.setState({ ready: true });
}

/** 导入插件文本：只落盘，不热加载；重启 FangCode 后生效 */
export async function installPluginContent(fileName: string, content: string): Promise<{ manifest: PluginManifest; file: string; path: string }> {
  const manifest = parsePluginManifest(content, fileName);
  const file = `${manifest.id}.plu`;
  const path = await rawWritePlugin(file, content);
  await syncItemsFromDisk();
  useApp.getState().pushAudit({ kind: 'selfmod', actor: '用户', summary: `导入插件 ${manifest.name}（${manifest.id}）`, detail: `${path} · 优先级 ${manifest.priority} · 重启后生效`, approved: true });
  return { manifest, file, path };
}

export async function installPluginPath(path: string): Promise<{ manifest: PluginManifest; file: string; path: string }> {
  if (!/\.plu$/i.test(path)) throw new Error('只支持 .plu 插件文件');
  const text = await readTextLocal(path);
  return await installPluginContent(baseName(path), text);
}

/** 设置里的开关：只改期望状态并落盘，不热卸载/热加载；必须重启 FangCode 才生效 */
export function setPluginEnabled(key: string, enabled: boolean): void {
  const disabled = disabledMap();
  if (enabled) delete disabled[key]; else disabled[key] = true;
  saveDisabledMap(disabled);
  const items = usePlugins.getState().items.map((it) => {
    const id = it.manifest?.id ?? it.file.replace(/\.plu$/i, '');
    if (id !== key) return it;
    const wantedEnabled = !disabled[id];
    return { ...it, wantedEnabled, pendingRestart: wantedEnabled !== it.runtimeActive };
  });
  usePlugins.setState({ items });
  const target = items.find((it) => (it.manifest?.id ?? it.file.replace(/\.plu$/i, '')) === key);
  const label = target?.manifest?.name ?? key;
  useApp.getState().pushAudit({ kind: 'selfmod', actor: '用户', summary: `${enabled ? '启用' : '停用'}插件 ${label}`, detail: '重启 FangCode 后生效', approved: true });
  useApp.getState().toast(`插件「${label}」已${enabled ? '启用' : '停用'}，重启 FangCode 后生效`, enabled ? 'ok' : 'info');
}

/** 立即应用（AI 通过工具写入插件时可选即时生效；下次启动仍从 .plu 文件按启停状态加载） */
export async function applyPluginLive(id: string): Promise<boolean> {
  const raws = await rawListPlugins();
  const raw = raws.find((r) => {
    try { return parsePluginManifest(r.content, r.file).id === id; } catch { return false; }
  });
  if (!raw) return false;
  const manifest = parsePluginManifest(raw.content, raw.file);
  const disabled = disabledMap();
  if (disabled[id]) { delete disabled[id]; saveDisabledMap(disabled); }
  applyManifestRuntime(manifest, false);
  await syncItemsFromDisk();
  useApp.getState().pushAudit({ kind: 'selfmod', actor: 'AI', summary: `即时应用插件 ${manifest.name}（${id}）`, detail: `优先级 ${manifest.priority} · 重启后从插件目录加载`, approved: true });
  return true;
}

/** 删除插件文件（若已在本进程加载，需重启才会彻底卸载） */
export async function removePlugin(key: string): Promise<void> {
  const item = usePlugins.getState().items.find((it) => (it.manifest?.id ?? it.file.replace(/\.plu$/i, '')) === key);
  if (!item) throw new Error('找不到插件');
  await rawDeletePlugin(item.file);
  await syncItemsFromDisk();
  useApp.getState().pushAudit({ kind: 'selfmod', actor: '用户', summary: `删除插件文件 ${item.manifest?.name ?? item.file}`, detail: '已加载的插件需重启后彻底卸载', approved: true });
}

/** AI 工具 plugin_save 的入口：校验并写入插件目录；apply=true 时同时即时生效 */
export async function savePluginFromSpec(spec: Record<string, any>, apply = true): Promise<{ manifest: PluginManifest; file: string; path: string; applied: boolean }> {
  const raw: Record<string, any> = {
    format: PLUGIN_FORMAT,
    formatVersion: 1,
    id: spec.id || spec.pluginId,
    name: spec.name || spec.title || spec.id || 'plugin',
    version: spec.version || '1.0.0',
    description: spec.description || '',
    author: spec.author || 'FangCode AI',
    priority: spec.priority ?? 0,
    patches: spec.patches || {},
    css: spec.css || '',
    js: spec.js || '',
    docs: spec.docs || '',
  };
  const content = JSON.stringify(raw, null, 2);
  const r = await installPluginContent(`${raw.id}.plu`, content);
  let applied = false;
  if (apply) {
    applied = await applyPluginLive(r.manifest.id);
    useApp.getState().toast(`插件「${r.manifest.name}」已写入并即时生效（重启后继续加载）`, 'ok');
  } else {
    useApp.getState().toast(`插件「${r.manifest.name}」已写入，重启 FangCode 后生效`, 'ok');
  }
  return { ...r, applied };
}

/** 给 self_plugins 工具返回的精简清单 */
export function pluginSummaryForTool(): Record<string, unknown> {
  const st = usePlugins.getState();
  return {
    dir: st.dir || '应用数据目录\\plugins',
    format: 'fangcode-plugin JSON，扩展名 .plu；目录内按 priority 从高到低优先，冲突时高优先级覆盖低优先级',
    count: st.items.length,
    plugins: st.items.map((it) => ({
      id: it.manifest?.id ?? it.file.replace(/\.plu$/i, ''),
      name: it.manifest?.name ?? it.file,
      version: it.manifest?.version,
      priority: it.manifest?.priority,
      description: it.manifest?.description,
      file: it.path,
      runtimeActive: it.runtimeActive,
      wantedEnabled: it.wantedEnabled,
      pendingRestart: it.pendingRestart,
      error: it.error,
    })),
  };
}

export const PLUGIN_TEMPLATE = `{
  "format": "fangcode-plugin",
  "formatVersion": 1,
  "id": "my-plugin",
  "name": "我的插件",
  "version": "1.0.0",
  "description": "说明这个插件改了什么",
  "author": "小方",
  "priority": 100,
  "patches": {
    "layout": { "leftWidth": 300 },
    "tokens": { "signal": "#4a98f0", "radiusScale": 1.1 },
    "settings": { "fastMode": true },
    "icons": { "sparkles": "<svg viewBox='0 0 24 24'>...</svg>" },
    "prompts": { "base-nofluff": "覆盖某个提示词板块的新正文" },
    "skills": { "live": "覆盖技能注入正文" },
    "toolPrefs": { "fs_write": { "enabled": true, "approval": "ask" } },
    "promptAppend": "追加到系统提示词末尾的规则"
  },
  "css": ".topbar { height: 48px; }",
  "js": "ctx.toast('插件已加载');",
  "docs": "给用户看的用途说明"
}`;

/** 监听 .plu 拖入：桌面版走 Tauri 原生拖放事件，浏览器/普通 DOM 走 File 读取；其他文件不拦截 */
export function registerPluginDropHandlers(): () => void {
  if (typeof window === 'undefined') return () => {};
  let disposed = false;
  const importText = async (fileName: string, text: string) => {
    try {
      const r = await installPluginContent(fileName, text);
      useApp.getState().toast(`已导入插件「${r.manifest.name}」，重启 FangCode 后生效`, 'ok');
    } catch (e: any) {
      useApp.getState().toast(`插件导入失败：${String(e?.message ?? e).slice(0, 120)}`, 'error');
    }
  };
  const onDrop = (e: DragEvent) => {
    const files = Array.from(e.dataTransfer?.files ?? []);
    const plus = files.filter((f) => /\.plu$/i.test(f.name));
    if (!plus.length) return;
    e.preventDefault();
    e.stopPropagation();
    void (async () => { for (const f of plus) { try { await importText(f.name, await f.text()); } catch (err: any) { useApp.getState().toast(`插件读取失败：${String(err?.message ?? err).slice(0, 100)}`, 'error'); } } })();
  };
  window.addEventListener('drop', onDrop, true);
  let unlisten: (() => void) | undefined;
  const ev = (window as any).__TAURI__?.event;
  if (ev?.listen) {
    void ev.listen('tauri://drag-drop', async (event: any) => {
      const paths: string[] = Array.isArray(event?.payload?.paths) ? event.payload.paths : [];
      for (const p of paths.filter((x) => /\.plu$/i.test(x))) {
        try { const r = await installPluginPath(p); useApp.getState().toast(`已导入插件「${r.manifest.name}」，重启 FangCode 后生效`, 'ok'); }
        catch (err: any) { useApp.getState().toast(`插件导入失败：${String(err?.message ?? err).slice(0, 120)}`, 'error'); }
      }
    }).then((fn: any) => { if (typeof fn === 'function') { if (disposed) fn(); else unlisten = fn; } }).catch(() => { /* ignore */ });
  }
  return () => {
    disposed = true;
    window.removeEventListener('drop', onDrop, true);
    try { unlisten?.(); } catch { /* ignore */ }
  };
}