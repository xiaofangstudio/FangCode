// FangCode · 工具注册表（文件 / 自省 / 自改 / 文本 / 多模态 / 系统）
import { useApp, uid } from './store';
import { proposeSelfMod } from './selfmod';
import { buildUiTree, snapshotTokens, computeChangeHeat, computeUsageHeat } from './introspection';
import { GLOSSARY } from './glossary';
import { SKILL_MAP } from './skills';
import type { AskRecord, Attachment, SelfModSnapshot } from './types';
import { detectVendor } from './catalog';
import { allEngines, enabledEngines, matchEngines, createEngineFromTool, useEngines, type EngineDef } from './engines';
import { runShellCommand, extractBuiltinSkill } from './localfs';
import { generateImageAsset, resolveImageModel } from './imagegen';
import { useWorkspace } from './workspace';
import { createSchedule, fmtDue } from './scheduler';
import { callMcpTool, mcpCatalog } from './mcp';
import { pushArtifact as busPushArtifact, normalizeChartSpec, chartKindLabel } from './artifacts';

export interface ToolCtx { sessionId: string; agentName?: string; readFiles: Map<string, Set<number>>; searchedSymbols: Set<string> }
export interface ToolResult { ok: boolean; content: string; summary?: string }
export interface ToolParam { type: string; description: string; enum?: string[]; items?: unknown }
export interface ToolDef {
  name: string;
  description: string;
  category: 'fs' | 'self' | 'selfmod' | 'text' | 'media' | 'system' | 'ask' | 'browser' | 'cu' | 'skill' | 'engine' | 'connector';
  mutating?: boolean | ((args: Record<string, any>) => boolean);
  params: { properties: Record<string, ToolParam>; required?: string[] };
  example?: string;
  run: (args: Record<string, any>, ctx: ToolCtx) => Promise<ToolResult> | ToolResult;
}

const J = (o: unknown) => JSON.stringify(o, null, 2);
// 内置技能文本资源白名单（二进制 mp3 不在此列，由 skill_extract 释放）
const BUILTIN_SKILL_TEXT: Record<string, string[]> = {
  dance: ['SKILL.md', 'references/direction.md', 'references/effects.md', 'references/iphone.md', 'scripts/default_bgm.py', 'scripts/cues.py', 'scripts/seams.py'],
  sound: ['SKILL.md', 'scripts/sfx.py', 'scripts/clash_freesound.py', 'references/local-setup.md'],
  live: ['SKILL.md', 'README.md', 'references/layer-planning.md', 'references/motion-recipes.md', 'references/custom-passes.md', 'references/image-api.md', 'scripts/nb3.py', 'scripts/prepare.py', 'scripts/gen_layers.py', 'scripts/align.py', 'scripts/motion.py', 'scripts/render.py', 'scripts/check_image.py', 'setup.sh'],
  spotlight: ['SKILL.md', 'scripts/render_light_spotlight.py', 'assets/light_spotlight_template.html'],
};
const ok = (content: string, summary?: string): ToolResult => ({ ok: true, content, summary });
const fail = (content: string): ToolResult => ({ ok: false, content });

// ---------- 虚拟工作区文件 ----------
function listPaths(prefix = ''): string[] {
  const files = Object.keys(useApp.getState().vaultFiles).sort();
  if (!prefix) return files;
  const p = prefix.replace(/^\.\//, '').replace(/\/$/, '');
  return files.filter((f) => f === p || f.startsWith(p + '/'));
}

function splitLines(s: string): string[] {
  const arr = s.split('\n');
  if (arr.length && arr[arr.length - 1] === '') arr.pop();
  return arr;
}

interface Hunk { start: number; lines: string[] }

/** 应用 unified 风格的 hunk；锚点必须唯一（行号 + 上下文双校验） */
function applyHunks(fileText: string, hunks: Hunk[]): { ok: boolean; text?: string; changed?: number; start?: number; end?: number; error?: string } {
  let lines = splitLines(fileText);
  let changed = 0, minL = Infinity, maxL = 0;
  const sorted = [...hunks].sort((a, b) => (b.start ?? 0) - (a.start ?? 0));
  for (const h of sorted) {
    if (!Array.isArray(h.lines) || !h.lines.length) return { ok: false, error: 'hunk.lines 不能为空' };
    const remove = h.lines.filter((l) => !l.startsWith('+')).map((l) => l.slice(1));
    const add = h.lines.filter((l) => !l.startsWith('-')).map((l) => l.slice(1));
    let idx = (h.start ?? 1) - 1;
    const matchesAt = (pos: number) => remove.length > 0 && pos >= 0 && pos + remove.length <= lines.length && remove.every((r, i) => lines[pos + i] === r);
    if (!matchesAt(idx)) {
      const hits: number[] = [];
      for (let p = 0; p + remove.length <= lines.length; p++) if (matchesAt(p)) hits.push(p);
      if (hits.length === 1) idx = hits[0];
      else if (hits.length === 0) return { ok: false, error: `锚点未命中：第 ${h.start} 行附近找不到待替换的原文（上下文不匹配）` };
      else return { ok: false, error: `锚点不唯一：原文在第 ${hits.map((x) => x + 1).join('、')} 行各出现一次，请提供更长上下文或改用行号定位` };
    }
    for (const l of h.lines) if (l.startsWith('+') || l.startsWith('-')) changed++;
    minL = Math.min(minL, idx + 1);
    maxL = Math.max(maxL, idx + remove.length);
    lines = [...lines.slice(0, idx), ...add, ...lines.slice(idx + remove.length)];
  }
  return { ok: true, text: lines.join('\n') + '\n', changed, start: minL, end: maxL };
}

// ---------- 文本工具实现 ----------
function csvToJson(text: string): unknown[] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0];
  return rows.slice(1).filter((r) => r.some((x) => x.trim() !== '')).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

function jsonToCsv(arr: unknown[]): string {
  if (!Array.isArray(arr) || !arr.length) return '';
  const keys = Array.from(new Set(arr.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o as object) : []))));
  const esc = (v: unknown) => { const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [keys.join(','), ...arr.map((o) => keys.map((k) => esc((o as any)?.[k])).join(','))].join('\n');
}

function toMarkdownTable(arr: any[]): string {
  if (!Array.isArray(arr) || !arr.length) return '';
  const keys = Array.from(new Set(arr.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o) : []))));
  return [`| ${keys.join(' | ')} |`, `| ${keys.map(() => '---').join(' | ')} |`, ...arr.map((o) => `| ${keys.map((k) => String(o?.[k] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`)].join('\n');
}

function digestLogs(text: string, topN: number): { count: number; patterns: { pattern: string; count: number; example: string }[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const map = new Map<string, { count: number; example: string }>();
  for (const line of lines) {
    const p = line
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>')
      .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?\b/g, '<TIME>')
      .replace(/\b0x[0-9a-f]+\b/gi, '<HEX>')
      .replace(/\b\d+(?:\.\d+)?\b/g, '<N>')
      .replace(/"[^"]*"/g, '"<STR>"')
      .trim();
    const cur = map.get(p) ?? { count: 0, example: line.slice(0, 160) };
    cur.count++;
    map.set(p, cur);
  }
  return { count: lines.length, patterns: Array.from(map.entries()).map(([pattern, v]) => ({ pattern, ...v })).sort((a, b) => b.count - a.count).slice(0, topN) };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败（可能是跨域或地址无效）'));
    img.src = src;
  });
}

function pushArtifact(kind: string, title: string, content: string): string {
  return busPushArtifact(kind, title, content);
}

// ---------- 工具定义 ----------
export const TOOLS: ToolDef[] = [
  // ===== 文件 =====
  {
    name: 'fs_list', category: 'fs', description: '列出工作区文件路径。',
    params: { properties: { path: { type: 'string', description: '可选目录前缀' } } },
    example: '{"path":"src"}',
    run: (a) => { const files = listPaths(a.path ?? ''); return ok(J({ count: files.length, files }), `${files.length} 个文件`); },
  },
  {
    name: 'fs_read', category: 'fs', description: '读取文件某段（带行号），读取后才能编辑。',
    params: { properties: { path: { type: 'string', description: '文件路径' }, start: { type: 'number', description: '起始行（1 起）' }, end: { type: 'number', description: '结束行（含）' } }, required: ['path'] },
    example: '{"path":"src/styles/theme.css"}',
    run: (a, ctx) => {
      const s = useApp.getState();
      const text = s.vaultFiles[a.path];
      if (text === undefined) return fail(`文件不存在：${a.path}。可用文件：${listPaths().join('、')}`);
      const lines = text.split('\n');
      const start = Math.max(1, Number(a.start ?? 1));
      const end = Math.min(lines.length, Number(a.end ?? lines.length));
      let readSet = ctx.readFiles.get(a.path);
      if (!readSet) { readSet = new Set<number>(); ctx.readFiles.set(a.path, readSet); }
      for (let i = start; i <= end; i++) readSet.add(i);
      const numbered = lines.slice(start - 1, end).map((l, i) => `${String(start + i).padStart(4, ' ')} | ${l}`).join('\n');
      return ok(J({ path: a.path, totalLines: lines.length, start, end, text: numbered }), `读取 ${a.path} 第 ${start}–${end} 行`);
    },
  },
  {
    name: 'fs_write', category: 'fs', description: '新建文件；已有文件在精准编辑开启时禁止覆盖。',
    params: { properties: { path: { type: 'string', description: '文件路径' }, content: { type: 'string', description: '完整内容' }, mode: { type: 'string', description: 'create=新建，overwrite=覆盖', enum: ['create', 'overwrite'] } }, required: ['path', 'content'] },
    run: (a) => {
      const s = useApp.getState();
      const exists = s.vaultFiles[a.path] !== undefined;
      const mode = a.mode ?? (exists ? 'overwrite' : 'create');
      if (mode === 'create' && exists) return fail(`文件已存在：${a.path}，新建请换路径，修改请用 apply_diff。`);
      s.setVaultFile(a.path, a.content);
      const lineCount = a.content.split('\n').length;
      s.pushAudit({ kind: 'tool', actor: 'AI', summary: `${exists ? '覆盖' : '新建'}文件 ${a.path}`, file: a.path, lineStart: 1, lineEnd: lineCount });
      return ok(J({ ok: true, path: a.path, bytes: a.content.length, lines: lineCount }), `${exists ? '覆盖' : '新建'} ${a.path}`);
    },
  },
  {
    name: 'apply_diff', category: 'fs', description: '用最小 diff 改文件；hunks 每行带 +/-/空格前缀，锚点必须唯一。',
    params: { properties: { path: { type: 'string', description: '文件路径' }, hunks: { type: 'array', description: '[{start:行号, lines:[" 上下文","-旧行","+新行"]}]', items: { type: 'object' } } }, required: ['path', 'hunks'] },
    example: '{"path":"src/styles/theme.css","hunks":[{"start":2,"lines":["   /* 主操作色：低饱和青灰 */","-  --accent: #3f7d8c;","+  --accent: #4a6fa5;"]}]}',
    run: (a) => {
      const s = useApp.getState();
      const text = s.vaultFiles[a.path];
      if (text === undefined) return fail(`文件不存在：${a.path}。先用 fs_list 查看。`);
      const res = applyHunks(text, a.hunks ?? []);
      if (!res.ok) return fail(`apply_diff 失败：${res.error}。提示：先 fs_read 读取最新内容，再给唯一锚点。`);
      s.setVaultFile(a.path, res.text!);
      // 如果改的是主题令牌文件，同步驱动实时界面（自改生效）
      const m = res.text!.match(/--accent:\s*(#[0-9a-fA-F]{6})/);
      if (m && /theme\.css|tokens\.css/.test(a.path)) { s.setTokens({ signal: m[1] }); s.toast(`令牌已联动：--signal → ${m[1]}`, 'ok'); }
      s.pushAudit({ kind: 'selfmod', actor: 'AI', summary: `精准编辑 ${a.path}（${res.changed} 行）`, file: a.path, lineStart: res.start, lineEnd: res.end, approved: true });
      s.pushAudit({ kind: 'tool', actor: 'AI', summary: `apply_diff ${a.path}`, file: a.path, lineStart: res.start, lineEnd: res.end });
      return ok(J({ ok: true, path: a.path, changedLines: res.changed, lineStart: res.start, lineEnd: res.end }), `改动 ${res.changed} 行 · ${a.path}`);
    },
  },
  {
    name: 'fs_search', category: 'fs', description: '在工作区全文搜索关键词，返回命中行。',
    params: { properties: { query: { type: 'string', description: '关键词或正则' }, regex: { type: 'boolean', description: '是否按正则' } }, required: ['query'] },
    run: (a, ctx) => {
      const s = useApp.getState();
      const q = String(a.query ?? '');
      ctx.searchedSymbols.add(q);
      let re: RegExp;
      try { re = a.regex ? new RegExp(q, 'i') : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
      catch { return fail('正则语法错误，请检查括号与转义。'); }
      const hits: { path: string; line: number; text: string }[] = [];
      for (const [path, text] of Object.entries(s.vaultFiles)) {
        splitLines(text).forEach((l, i) => { if (re.test(l)) hits.push({ path, line: i + 1, text: l.trim().slice(0, 140) }); });
      }
      return ok(J({ query: q, count: hits.length, hits: hits.slice(0, 60) }), `${hits.length} 处命中`);
    },
  },
  {
    name: 'fs_stat', category: 'fs', description: '查看文件元信息（行数、字节）。',
    params: { properties: { path: { type: 'string', description: '文件路径' } }, required: ['path'] },
    run: (a) => { const t = useApp.getState().vaultFiles[a.path]; if (t === undefined) return fail(`文件不存在：${a.path}`); return ok(J({ path: a.path, lines: t.split('\n').length, bytes: new Blob([t]).size, type: a.path.split('.').pop() })); },
  },
  {
    name: 'run_tests', category: 'fs', description: '运行工作区测试并返回通过数与详情。',
    params: { properties: { path: { type: 'string', description: '可选测试路径' } } },
    run: (a) => {
      const s = useApp.getState();
      const testPath = a.path ?? 'tests/format.test.ts';
      const t = s.vaultFiles[testPath];
      if (!t) return fail(`找不到测试文件：${testPath}`);
      const cases = Array.from(t.matchAll(/\{\s*input:\s*([^,}]+),\s*expect:\s*'([^']*)'\s*\}/g)).map((m) => ({ inputExpr: m[1].trim(), expect: m[2] }));
      // 找到被测实现文件：测试里 import 的相对路径（去掉 .test 后缀同名文件）
      const imp = t.match(/from\s+['"]([^'"]+)['"]/)?.[1] ?? '';
      const relImp = imp.replace(/^\.\.\//, '').replace(/^\.\//, '');
      const implPath = imp ? (/^src\//.test(relImp) ? relImp : 'src/' + relImp).replace(/\.(ts|js)$/, '') + '.ts' : '';
      const impl = s.vaultFiles[implPath] ?? Object.entries(s.vaultFiles).find(([p]) => /format\.(ts|js)$/.test(p) && !/test/.test(p))?.[1];
      if (!impl) return fail(`找不到测试对应的实现文件（${implPath || '未知'}）。先在 fs_list 里确认路径。`);
      const js = impl
        .replace(/\bexport\s+/g, '')
        .replace(/:\s*(number|string|boolean|any|void)\b/g, '')
        .replace(/\)\s*:\s*[A-Za-z_][\w<>\[\]| ]*\s*\{/g, ') {');
      let mod: Record<string, any>;
      try {
        const names = Array.from(js.matchAll(/function\s+([A-Za-z_$][\w$]*)/g)).map((m) => m[1]);
        if (!names.length) throw new Error('实现文件中没有可调用的 function');
        mod = new Function(`${js}; return { ${names.join(', ')} };`)();
      } catch (e: any) {
        return fail(`无法在浏览器沙箱里执行该测试：${String(e?.message ?? e).slice(0, 120)}。请改用 fs_read 人工核对。`);
      }
      const fnName = /format/i.test(testPath) ? 'formatBytes' : (impl.match(/function\s+([A-Za-z_$][\w$]*)/)?.[1] ?? '');
      const fn = mod[fnName];
      if (typeof fn !== 'function') return fail(`实现文件里找不到函数 ${fnName || '(未知)'}`);
      if (!cases.length) return fail('测试文件里没有解析到 { input, expect } 形式的用例');
      const results = cases.map((c, i) => {
        try {
          const inputVal = new Function(`return (${c.inputExpr});`)();
          const actual = String(fn(inputVal));
          return { case: i + 1, input: c.inputExpr, expect: c.expect, actual, pass: actual === c.expect };
        } catch (e: any) {
          return { case: i + 1, input: c.inputExpr, expect: c.expect, actual: `执行异常：${String(e?.message ?? e).slice(0, 80)}`, pass: false };
        }
      });
      const passed = results.filter((r) => r.pass).length;
      s.pushAudit({ kind: 'skill', actor: 'AI', summary: `run_tests ${testPath}：${passed}/${results.length} 通过` });
      return { ok: passed === results.length, content: J({ path: testPath, implPath: implPath || '(自动匹配)', passed, total: results.length, results }), summary: `${passed}/${results.length} 通过` };
    },
  },
  {
    name: 'dep_audit', category: 'fs', description: '审计依赖许可、体积与维护活跃度。',
    params: { properties: { name: { type: 'string', description: '包名' }, license: { type: 'string', description: '许可证' }, sizeKb: { type: 'number', description: '体积 KB' }, lastUpdateDays: { type: 'number', description: '距上次更新天数' } }, required: ['name'] },
    run: (a) => {
      const lic = String(a.license ?? 'UNKNOWN').toUpperCase();
      const forbidden = /GPL|AGPL|SSPL|BUSL/.test(lic);
      const big = Number(a.sizeKb ?? 0) > 300;
      const stale = Number(a.lastUpdateDays ?? 0) > 365;
      const pass = !forbidden && !big && !stale;
      return ok(J({ name: a.name, license: lic, pass, reasons: [forbidden && '许可不合规（GPL/AGPL 系禁止）', big && `体积 ${a.sizeKb}KB 超过 300KB 预算`, stale && `已 ${a.lastUpdateDays} 天未更新`].filter(Boolean) }), pass ? '通过' : '拦截');
    },
  },
  // ===== 自省 =====
  {
    name: 'self_model', category: 'self', description: '读当前模型、供应商、上下文窗口、剩余额度。',
    params: { properties: {} },
    run: () => {
      const s = useApp.getState();
      const p = s.providers.find((x) => x.id === s.activeProviderId);
      const sess = s.sessions.find((x) => x.id === s.activeSessionId);
      const used = sess?.messages.reduce((n, m) => n + (m.tokens?.in ?? 0) + (m.tokens?.out ?? 0), 0) ?? 0;
      return ok(J({ model: s.activeModel, provider: p?.name, providerId: p?.id, baseUrl: p?.baseUrl, contextWindow: s.settings.maxContext, usedTokens: used, balance: s.balance }), `模型 ${s.activeModel}`);
    },
  },
  {
    name: 'self_balance', category: 'self', description: '读各供应商余额与配额；读不到就标不可读。',
    params: { properties: {} },
    run: () => { const s = useApp.getState(); return ok(J({ balance: s.balance, note: '余额来自供应商真实接口；不提供的显示不可读，不造假数字' })); },
  },
  {
    name: 'self_tools', category: 'self', description: '列出已注册工具、参数与最近调用记录。',
    params: { properties: {} },
    run: () => { const s = useApp.getState(); return ok(J({ count: TOOLS.length, tools: TOOLS.map((t) => ({ name: t.name, category: t.category, description: t.description })), recent: s.toolRecords.slice(-10) })); },
  },
  {
    name: 'self_settings', category: 'self', description: '读全部设置项的当前值。',
    params: { properties: {} },
    run: () => ok(J(useApp.getState().settings)),
  },
  {
    name: 'self_ui_tree', category: 'self', description: '读界面布局树（面板、分区、控件层级与尺寸）。',
    params: { properties: {} },
    run: () => { const tree = buildUiTree(); return ok(J(tree ?? { error: '界面尚未挂载' })); },
  },
  {
    name: 'self_tokens', category: 'self', description: '读设计令牌全表（浏览器计算值）。',
    params: { properties: {} },
    run: () => ok(J(snapshotTokens())),
  },
  {
    name: 'self_icons', category: 'self', description: '读图标资源清单与 SVG 源。',
    params: { properties: {} },
    run: () => {
      const s = useApp.getState();
      const names = Array.from(document.querySelectorAll('[data-icon-name]')).map((el) => el.getAttribute('data-icon-name'));
      return ok(J({ icons: Array.from(new Set(names)).sort(), overrides: Object.keys(s.iconOverrides), note: '全部为内联 SVG，20×20，stroke-width 1.5，currentColor' }));
    },
  },
  {
    name: 'self_plugins', category: 'self', description: '读插件清单与状态。',
    params: { properties: {} },
    run: () => { const s = useApp.getState(); return ok(J({ plugins: s.audit.filter((a) => a.kind === 'selfmod' && a.summary.startsWith('插件')).map((a) => a.summary), count: 0, note: '插件机制当前为本地登记模式' })); },
  },
  {
    name: 'self_skills', category: 'self', description: '读启用技能清单、生效层级与冲突项。',
    params: { properties: {} },
    run: () => {
      const s = useApp.getState();
      return ok(J({ global: s.skillGlobal, project: s.skillProject[s.project] ?? {}, session: s.skillSession[s.activeSessionId] ?? {}, definitions: Object.values(SKILL_MAP).map((k) => ({ id: k.id, name: k.name, positions: k.positions, tokenCost: k.tokenCost, conflicts: k.conflicts, triggers: k.triggers ?? [] })) }));
    },
  },
  {
    name: 'skill_resource', category: 'skill', description: '读取内置技能的文本资源（参考文档 / 脚本源码）。dance：references/direction.md、effects.md、iphone.md、scripts/*.py；sound：scripts/sfx.py、clash_freesound.py、references/local-setup.md；live：references/layer-planning.md、motion-recipes.md、custom-passes.md、image-api.md、scripts/*.py、SKILL.md；spotlight：scripts/render_light_spotlight.py、assets/light_spotlight_template.html、SKILL.md。',
    params: { properties: { skill: { type: 'string', description: '技能 ID：dance、sound、live 或 spotlight', enum: ['dance', 'sound', 'live', 'spotlight'] }, path: { type: 'string', description: '技能内相对路径，例如 references/direction.md' } }, required: ['skill', 'path'] },
    example: '{"skill":"dance","path":"references/direction.md"}',
    run: async (a) => {
      const skill = String(a.skill ?? '').trim();
      const rel = String(a.path ?? '').replace(/\\/g, '/').replace(/^\.?\//, '');
      if (!BUILTIN_SKILL_TEXT[skill]) return fail(`未知内置技能：${skill}。可用：${Object.keys(BUILTIN_SKILL_TEXT).join('、')}`);
      if (!BUILTIN_SKILL_TEXT[skill].includes(rel)) return fail(`该技能没有可读文本资源：${rel}。可读：${BUILTIN_SKILL_TEXT[skill].join('、')}`);
      try {
        const res = await fetch(`skills/${skill}/${rel}`);
        if (!res.ok) return fail(`读取内置技能资源失败（HTTP ${res.status}）：${skill}/${rel}`);
        const text = await res.text();
        return ok(J({ skill, path: rel, bytes: text.length, content: text.slice(0, 24000) }), `读取 ${skill}/${rel}`);
      } catch (e: any) { return fail(`读取内置技能资源失败：${String(e?.message ?? e).slice(0, 120)}`); }
    },
  },
  {
    name: 'skill_extract', category: 'skill', description: '把内置技能（dance/sound/live/spotlight）的脚本、参考文档和默认资源释放到当前项目的 .fangcode/skills/<skill>/，之后可用 shell_exec 在项目根目录运行。需要先选择项目（workspaceRoot）。',
    params: { properties: { skill: { type: 'string', description: '技能 ID：dance、sound、live 或 spotlight', enum: ['dance', 'sound', 'live', 'spotlight'] } }, required: ['skill'] },
    example: '{"skill":"dance"}',
    run: async (a) => {
      const skill = String(a.skill ?? '').trim();
      const root = useApp.getState().workspaceRoot;
      if (!root) return fail('尚未选择项目：请用户在输入坞上方点「选择项目」，绑定项目文件夹后再释放内置技能。');
      try {
        const r = await extractBuiltinSkill(skill, root);
        useApp.getState().pushAudit({ kind: 'skill', actor: 'AI', summary: `释放内置技能 ${skill} → ${r.dir}（${r.count} 个文件）`, approved: true });
        return ok(J({ ok: true, skill, dir: r.dir, relativeDir: `.fangcode/skills/${skill}`, count: r.count, files: r.files, hint: `在项目根目录运行 python .fangcode/skills/${skill}/scripts/...（macOS/Linux 用 python3）` }), `已释放 ${skill}：${r.count} 个文件`);
      } catch (e: any) { return fail(`释放内置技能失败：${String(e?.message ?? e).slice(0, 180)}`); }
    },
  },
  {
    name: 'self_agents', category: 'self', description: '读集群成员树、状态、token 消耗与名额（集群上限 500 个成员）。',
    params: { properties: {} },
    run: () => { const s = useApp.getState(); return ok(J({ limits: { maxAlive: s.settings.subAgentMaxAlive, maxTotal: s.settings.subAgentMaxTotal, depth: s.settings.subAgentDepth, budgetPct: s.settings.subAgentBudgetPct }, running: s.subAgents.filter((a) => a.status === 'running').length, subAgents: s.subAgents, cluster: s.agents })); },
  },
  {
    name: 'self_heatmap', category: 'self', description: '读改动热区与用量热点。',
    params: { properties: {} },
    run: () => ok(J({ changeHeat: computeChangeHeat(), usage: computeUsageHeat().days.slice(-7), note: '数据来自本地审计日志与 diff 快照' })),
  },
  // ===== 自改 =====
  {
    name: 'propose_selfmod', category: 'selfmod', description: '提交自改提案：layout/tokens/icon/prompt/kernel/skill/plugin。',
    params: { properties: { kind: { type: 'string', description: 'layout|tokens|icon|prompt|kernel|skill|plugin', enum: ['layout', 'tokens', 'icon', 'prompt', 'kernel', 'skill', 'plugin'] }, title: { type: 'string', description: '提案标题' }, reason: { type: 'string', description: '为什么改' }, payload: { type: 'object', description: '改动内容' } }, required: ['kind', 'title', 'payload'] },
    example: '{"kind":"layout","title":"收起右栏","reason":"用户要更大主区","payload":{"rightVisible":false}}',
    run: (a) => {
      const r = proposeSelfMod({ kind: a.kind, title: a.title, reason: a.reason, payload: a.payload ?? {} }, 'AI');
      return { ok: r.ok, content: J({ status: r.status, message: r.message, snapshotId: r.snapshot?.id, diff: r.snapshot?.diff }), summary: r.message };
    },
  },
  // ===== 文本 =====
  {
    name: 'text_stats', category: 'text', description: '统计文本字数、行数、重复行、超长行。',
    params: { properties: { text: { type: 'string', description: '文本' } }, required: ['text'] },
    run: (a) => {
      const text = String(a.text ?? '');
      const lines = text.split(/\r?\n/);
      const freq = new Map<string, number>();
      for (const l of lines) if (l.trim().length > 3) freq.set(l.trim(), (freq.get(l.trim()) ?? 0) + 1);
      const dup = Array.from(freq.entries()).filter(([, n]) => n > 1).sort((x, y) => y[1] - x[1]).slice(0, 10);
      const cn = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
      return ok(J({ chars: text.length, chineseChars: cn, lines: lines.length, nonEmptyLines: lines.filter((l) => l.trim()).length, longLines: lines.map((l, i) => ({ line: i + 1, len: l.length })).filter((x) => x.len > 120).slice(0, 10), repeatedLines: dup.map(([line, count]) => ({ line: line.slice(0, 60), count })) }));
    },
  },
  {
    name: 'diff_view', category: 'text', description: '对比两段文本并返回结构化 diff。',
    params: { properties: { a: { type: 'string', description: '旧文本' }, b: { type: 'string', description: '新文本' } }, required: ['a', 'b'] },
    run: async (a) => { const { unifiedDiff } = await import('./selfmod'); return ok(unifiedDiff(String(a.a ?? ''), String(a.b ?? ''))); },
  },
  {
    name: 'log_digest', category: 'text', description: '把大日志聚合成模板模式 + 频次。',
    params: { properties: { text: { type: 'string', description: '日志文本' }, topN: { type: 'number', description: '返回前 N 种模式' } }, required: ['text'] },
    run: (a) => ok(J(digestLogs(String(a.text ?? ''), Number(a.topN ?? 8)))),
  },
  {
    name: 'table_convert', category: 'text', description: 'CSV / JSON / Markdown 表格互转。',
    params: { properties: { data: { type: 'string', description: '原始文本' }, from: { type: 'string', description: 'csv|json|md', enum: ['csv', 'json', 'md'] }, to: { type: 'string', description: 'csv|json|md|object', enum: ['csv', 'json', 'md', 'object'] } }, required: ['data', 'from', 'to'] },
    run: (a) => {
      let arr: unknown[] = [];
      if (a.from === 'csv') arr = csvToJson(String(a.data ?? ''));
      else if (a.from === 'json') arr = JSON.parse(String(a.data ?? '[]'));
      else arr = csvToJson(String(a.data ?? '').split('\n').filter((l) => !/^\s*\|?\s*[-: |]+\|?\s*$/.test(l)).map((l) => l.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim()).join(',')).join('\n'));
      const out = a.to === 'csv' ? jsonToCsv(arr) : a.to === 'md' ? toMarkdownTable(arr as any[]) : a.to === 'object' ? J(arr) : J(arr);
      return ok(out);
    },
  },
  {
    name: 'glossary_lookup', category: 'text', description: '查询专业术语（中文名/英文名/定义/误用）。',
    params: { properties: { term: { type: 'string', description: '术语关键字' } }, required: ['term'] },
    run: (a) => { const k = String(a.term).toLowerCase(); const hits = GLOSSARY.filter((t) => t.zh.toLowerCase().includes(k) || t.en.toLowerCase().includes(k)).slice(0, 8); return ok(J(hits.length ? hits : { message: '未收录该术语', 相关: GLOSSARY.filter((t) => t.def.includes(String(a.term))).slice(0, 5) })); },
  },
  // ===== 多模态 =====
  {
    name: 'image_generate', category: 'media', description: '调用已配置的透明底生图模型生成或编辑图片；prompt 由 LLM 自己写，默认透明底。',
    params: {
      properties: {
        prompt: { type: 'string', description: '你写好的生图/编辑提示词：主体、构图、光线、材质、风格；透明层写 isolated on a transparent background' },
        name: { type: 'string', description: '短名（产物标题与默认文件名），如 girl、scenery' },
        ratio: { type: 'string', description: '宽高比：1:1、2:3、3:2、3:4、4:3、9:16、16:9、4:5、5:4、21:9（默认 1:1）' },
        size: { type: 'string', description: '可选，显式尺寸如 1024x1024；默认按 ratio 推导' },
        quality: { type: 'string', description: '可选：low / medium / high / auto' },
        transparent: { type: 'boolean', description: '是否需要透明底（默认 true）；会发送 background=transparent 并保存 PNG' },
        strict_transparent: { type: 'boolean', description: 'true 时返回图没有真实 alpha 直接失败（live 分层必须设 true）' },
        references: { type: 'array', items: { type: 'string' }, description: '参考图路径或 URL 数组（支持项目内相对路径、本机绝对路径、data: URL、https: URL）；有参考图走图生图/编辑接口' },
        output_path: { type: 'string', description: '项目内相对路径，如 shot/layers/raw/girl.png；未选择项目时不会写盘' },
        model_id: { type: 'string', description: '可选，临时指定某个生图模型配置 id（默认用当前「生图模型」）' },
        extra: { type: 'object', description: '可选，额外合并进请求体的 JSON 字段（覆盖厂商特殊透明底参数）' },
      },
      required: ['prompt'],
    },
    example: '{"prompt":"isolated on a transparent background ...","name":"girl","ratio":"3:4","transparent":true,"strict_transparent":true,"references":["shot/source.png"],"output_path":"shot/layers/raw/girl.png"}',
    run: async (a) => {
      const s = useApp.getState();
      const wantId = typeof a.model_id === 'string' && a.model_id.trim() ? a.model_id.trim() : undefined;
      const cfg = resolveImageModel(s.imageModels, s.activeImageModelId, wantId);
      if (wantId && !cfg) return fail(`未找到生图模型：${wantId}。可用：${s.imageModels.map((m) => `${m.id}(${m.name})`).join('、') || '无'}`);
      const refsRaw = Array.isArray(a.references) ? a.references : (typeof a.references === 'string' && a.references.trim() ? [a.references] : []);
      const r = await generateImageAsset(cfg, {
        prompt: String(a.prompt ?? ''),
        name: a.name ? String(a.name) : undefined,
        ratio: a.ratio ? String(a.ratio) : undefined,
        size: a.size ? String(a.size) : undefined,
        quality: a.quality ? String(a.quality) : undefined,
        transparent: a.transparent !== false,
        strictTransparent: a.strict_transparent === true,
        references: refsRaw.map((x: any) => String(x)),
        outputPath: a.output_path ? String(a.output_path) : undefined,
        extra: a.extra && typeof a.extra === 'object' && !Array.isArray(a.extra) ? a.extra : undefined,
        root: s.workspaceRoot || undefined,
      });
      if (!r.ok || !r.previewDataUrl) {
        s.pushAudit({ kind: 'media', actor: 'AI', summary: `生图失败 ${a.name ? String(a.name) : ''}`.trim(), detail: (r.error ?? '').slice(0, 240), approved: false });
        return fail(J({ ok: false, error: r.error, model: r.model, modelName: r.modelName, protocol: r.protocol, warnings: r.warnings }));
      }
      const artTitle = `${r.artifactTitle || (a.name ? String(a.name) + '.png' : '生成图片')} · ${r.model}`;
      const artId = pushArtifact('image', artTitle, r.previewDataUrl);
      const payload = {
        ok: true, artifactId: artId, modelName: r.modelName, model: r.model, protocol: r.protocol,
        path: r.path, saved: r.saved, width: r.width, height: r.height, bytes: r.bytes, ratio: r.ratio,
        alpha: r.alpha, alphaHasRealTransparency: !!r.alpha?.hasAlpha, warnings: r.warnings,
        preview: `artifact:${artId}`,
      };
      s.pushAudit({
        kind: 'media', actor: 'AI',
        summary: `生图 ${a.name ? String(a.name) : artTitle} · ${r.model} · ${r.alpha?.hasAlpha ? 'RGBA 透明底' : '无透明通道'}`,
        detail: r.path ? `写入 ${r.path}` : '仅对话产物',
        approved: true,
      });
      return ok(J(payload), `已生成 ${r.width}×${r.height} 图片 · ${r.alpha?.hasAlpha ? 'RGBA 透明底' : '不透明'}${r.saved ? ' · 已写入 ' + r.path : ''}`);
    },
  },
  {
    name: 'image_info', category: 'media', description: '读图片尺寸、格式与像素信息。',
    params: { properties: { url: { type: 'string', description: '图片地址或 dataURL' } }, required: ['url'] },
    run: async (a) => { const img = await loadImage(a.url); const r = { width: img.naturalWidth, height: img.naturalHeight, aspect: +(img.naturalWidth / Math.max(1, img.naturalHeight)).toFixed(3), type: String(a.url).startsWith('data:') ? String(a.url).split(';')[0].replace('data:', '') : 'url' }; return ok(J(r)); },
  },
  {
    name: 'image_crop_zoom', category: 'media', description: '裁剪并放大图片区域，输出查看器产物。',
    params: { properties: { url: { type: 'string', description: '图片地址或 dataURL' }, x: { type: 'number', description: '左上 x' }, y: { type: 'number', description: '左上 y' }, w: { type: 'number', description: '宽' }, h: { type: 'number', description: '高' }, scale: { type: 'number', description: '倍率 1–16' } }, required: ['url', 'x', 'y', 'w', 'h'] },
    run: async (a) => {
      const img = await loadImage(a.url); const sc = Math.max(1, Math.min(16, Number(a.scale ?? 2)));
      const c = document.createElement('canvas'); c.width = Math.round(a.w * sc); c.height = Math.round(a.h * sc);
      const g = c.getContext('2d')!; g.imageSmoothingEnabled = sc < 4 ? true : false; g.drawImage(img, a.x, a.y, a.w, a.h, 0, 0, c.width, c.height);
      const id = pushArtifact('image', `裁剪放大 ${a.w}×${a.h} @${sc}x`, c.toDataURL('image/png'));
      return ok(J({ id, width: c.width, height: c.height, scale: sc }), '已生成放大图');
    },
  },
  {
    name: 'color_extract', category: 'media', description: '从文本中的色值或图片提取色板与占比。',
    params: { properties: { text: { type: 'string', description: '含色值的文本' }, url: { type: 'string', description: '图片地址或 dataURL' } } },
    run: async (a) => {
      if (a.url) {
        const img = await loadImage(a.url); const c = document.createElement('canvas'); const n = 64; c.width = n; c.height = n;
        const g = c.getContext('2d')!; g.drawImage(img, 0, 0, n, n); const d = g.getImageData(0, 0, n, n).data;
        const map = new Map<string, number>(); let total = 0;
        for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; const r = d[i] >> 4 << 4, gg = d[i + 1] >> 4 << 4, b = d[i + 2] >> 4 << 4; const hex = '#' + [r, gg, b].map((v) => v.toString(16).padStart(2, '0')).join(''); map.set(hex, (map.get(hex) ?? 0) + 1); total++; }
        const palette = Array.from(map.entries()).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([hex, count]) => ({ hex, ratio: +(count / Math.max(1, total)).toFixed(3) }));
        return ok(J({ palette }));
      }
      const text = String(a.text ?? ''); const map = new Map<string, number>();
      for (const m of text.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g)) { const h = m[0].toLowerCase(); map.set(h, (map.get(h) ?? 0) + 1); }
      return ok(J({ total: map.size, palette: Array.from(map.entries()).map(([hex, count]) => ({ hex, count })) }));
    },
  },
  {
    name: 'svg_raster', category: 'media', description: '把 SVG 按指定倍率栅格化成 PNG 产物。',
    params: { properties: { svg: { type: 'string', description: 'SVG 源码' }, scale: { type: 'number', description: '倍率 1–4' }, width: { type: 'number', description: '基准宽' }, height: { type: 'number', description: '基准高' } }, required: ['svg'] },
    run: async (a) => {
      const sc = Math.max(1, Math.min(4, Number(a.scale ?? 2))); const w = Number(a.width ?? 64), h = Number(a.height ?? 64);
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(String(a.svg));
      const img = await loadImage(url); const c = document.createElement('canvas'); c.width = w * sc; c.height = h * sc;
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const id = pushArtifact('image', `SVG 栅格化 ${c.width}×${c.height}`, c.toDataURL('image/png'));
      return ok(J({ id, width: c.width, height: c.height }));
    },
  },
  {
    name: 'audio_waveform', category: 'media', description: '把音频转成波形数据并返回时长、峰值与静音段。',
    params: { properties: { url: { type: 'string', description: '音频地址或 dataURL' } }, required: ['url'] },
    run: async (a) => {
      const buf = await (await fetch(a.url)).arrayBuffer();
      const ac = new AudioContext(); const ab = await ac.decodeAudioData(buf); await ac.close();
      const ch = ab.getChannelData(0); const blocks = 400; const peaks: number[] = []; let max = 0;
      for (let i = 0; i < blocks; i++) { let p = 0; const s0 = Math.floor(i * ch.length / blocks), s1 = Math.floor((i + 1) * ch.length / blocks); for (let j = s0; j < s1; j++) p = Math.max(p, Math.abs(ch[j])); peaks.push(+p.toFixed(3)); max = Math.max(max, p); }
      const silent = peaks.map((p, i) => p < 0.01 ? i : -1).filter((i) => i >= 0).map((i) => +(i * ab.duration / blocks).toFixed(2));
      return ok(J({ durationSec: +ab.duration.toFixed(2), sampleRate: ab.sampleRate, channels: ab.numberOfChannels, peakDb: +(20 * Math.log10(Math.max(1e-6, max))).toFixed(1), silentStartSec: silent.slice(0, 20), peaks }));
    },
  },
  {
    name: 'audio_spectrogram', category: 'media', description: '把音频某段转成频谱图 PNG 产物（本地 FFT）。',
    params: { properties: { url: { type: 'string', description: '音频地址' }, startSec: { type: 'number', description: '起始秒' }, durSec: { type: 'number', description: '时长秒，最大 600' } }, required: ['url'] },
    run: async (a) => {
      const buf = await (await fetch(a.url)).arrayBuffer();
      const ac = new AudioContext(); const ab = await ac.decodeAudioData(buf); await ac.close();
      const ch = ab.getChannelData(0); const sr = ab.sampleRate;
      const start = Math.max(0, Math.floor((a.startSec ?? 0) * sr)); const len = Math.min(ch.length - start, Math.floor(Math.min(600, a.durSec ?? 10) * sr));
      const W = 600, H = 220, N = 256; const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')!;
      g.fillStyle = '#eef1f4'; g.fillRect(0, 0, W, H);
      for (let x = 0; x < W; x++) {
        const s0 = start + Math.floor(x * len / W); const re = new Float32Array(N), im = new Float32Array(N);
        for (let i = 0; i < N; i++) re[i] = (ch[s0 + i] ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
        // 迭代 FFT（基 2）
        for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
        for (let l = 2; l <= N; l <<= 1) { const ang = -2 * Math.PI / l; for (let i = 0; i < N; i += l) for (let k = 0; k < l / 2; k++) { const wr = Math.cos(ang * k), wi = Math.sin(ang * k); const ur = re[i + k], ui = im[i + k]; const vr = re[i + k + l / 2] * wr - im[i + k + l / 2] * wi, vi = re[i + k + l / 2] * wi + im[i + k + l / 2] * wr; re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + l / 2] = ur - vr; im[i + k + l / 2] = ui - vi; } }
        for (let y = 0; y < H; y++) { const bin = Math.floor((1 - y / H) * (N / 2)); const mag = Math.sqrt(re[bin] * re[bin] + im[bin] * im[bin]); const db = Math.min(1, Math.max(0, (20 * Math.log10(mag + 1e-9) + 60) / 60)); const v = Math.round(238 - db * 170); g.fillStyle = `rgb(${v - 18},${v},${v + 4})`; g.fillRect(x, y, 1, 1); }
      }
      g.fillStyle = 'rgba(14,17,20,.55)'; g.font = '11px monospace'; g.fillText('0s', 4, H - 4); g.fillText('Nyquist ' + (sr / 2) + 'Hz', W - 110, 12);
      const id = pushArtifact('image', '音频频谱图', c.toDataURL('image/png'));
      return ok(J({ id, width: W, height: H, sampleRate: sr }), '已生成频谱图');
    },
  },
  {
    name: 'video_probe', category: 'media', description: '读取视频元数据（分辨率、时长、编码）。',
    params: { properties: { url: { type: 'string', description: '视频地址' } }, required: ['url'] },
    run: (a) => new Promise((resolve) => {
      const v = document.createElement('video'); v.preload = 'metadata'; v.src = a.url;
      v.onloadedmetadata = () => resolve(ok(J({ durationSec: +v.duration.toFixed(2), width: v.videoWidth, height: v.videoHeight, aspect: +(v.videoWidth / Math.max(1, v.videoHeight)).toFixed(3) })));
      v.onerror = () => resolve(fail('该视频编码不支持或地址无法访问，建议先转码为 H.264 MP4 后重试。'));
    }),
  },
  {
    name: 'video_frames', category: 'media', description: '按时间点或间隔抽帧，最多 24 张，返回图片产物。',
    params: { properties: { url: { type: 'string', description: '视频地址' }, times: { type: 'array', description: '时间点（秒）数组', items: { type: 'number' } }, interval: { type: 'number', description: '或按固定间隔秒数' } }, required: ['url'] },
    run: async (a) => {
      const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = a.url;
      await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('视频加载失败，建议转码为 H.264 MP4')); });
      let times: number[] = Array.isArray(a.times) ? a.times.map(Number) : [];
      if (!times.length) { const step = Math.max(0.1, Number(a.interval ?? v.duration / 8)); for (let t = 0; t < v.duration && times.length < 24; t += step) times.push(+t.toFixed(2)); }
      times = times.slice(0, 24);
      const ids: string[] = [];
      for (const t of times) {
        await new Promise<void>((res) => { v.currentTime = Math.min(t, Math.max(0, v.duration - 0.05)); v.onseeked = () => res(); });
        const c = document.createElement('canvas'); const w = Math.min(480, v.videoWidth || 480); const h = Math.round(w * (v.videoHeight || 270) / Math.max(1, v.videoWidth || 480)); c.width = w; c.height = h;
        c.getContext('2d')!.drawImage(v, 0, 0, w, h); ids.push(pushArtifact('image', `视频帧 ${t}s`, c.toDataURL('image/jpeg', 0.82)));
      }
      return ok(J({ count: ids.length, artifacts: ids, truncated: times.length >= 24 }), `抽帧 ${ids.length} 张`);
    },
  },
  {
    name: 'video_contact_sheet', category: 'media', description: '把多张帧拼成一张联络表产物。',
    params: { properties: { artifacts: { type: 'array', description: 'video_frames 返回的产物 id', items: { type: 'string' } }, cols: { type: 'number', description: '列数，默认 4' } }, required: ['artifacts'] },
    run: async (a) => {
      const s = useApp.getState(); const cols = Math.max(1, Math.min(6, Number(a.cols ?? 4)));
      const items = (a.artifacts as string[]).map((id) => s.artifacts.find((x) => x.id === id)).filter(Boolean) as { content?: string; title: string }[];
      if (!items.length) return fail('没有找到帧产物，请先调用 video_frames。');
      const imgs = await Promise.all(items.map((it) => loadImage(it.content!)));
      const cw = 320, chh = Math.round(cw * (imgs[0].naturalHeight / Math.max(1, imgs[0].naturalWidth))); const rows = Math.ceil(imgs.length / cols);
      const c = document.createElement('canvas'); c.width = cols * cw; c.height = rows * chh; const g = c.getContext('2d')!; g.fillStyle = '#eef1f4'; g.fillRect(0, 0, c.width, c.height);
      imgs.forEach((im, i) => { g.drawImage(im, (i % cols) * cw, Math.floor(i / cols) * chh, cw, chh); });
      const id = pushArtifact('image', `联络表 ${imgs.length} 帧`, c.toDataURL('image/jpeg', 0.85));
      return ok(J({ id, frames: imgs.length, width: c.width, height: c.height }));
    },
  },
  {
    name: 'icon_sheet', category: 'media', description: '列出项目内联图标清单（名称 + 尺寸），供一致性检查。',
    params: { properties: {} },
    run: () => { const names = Array.from(new Set(Array.from(document.querySelectorAll('[data-icon-name]')).map((e) => e.getAttribute('data-icon-name')))).sort(); return ok(J({ count: names.length, names, spec: '20×20 线性 stroke-width 1.5 currentColor' })); },
  },
  {
    name: 'doc_extract', category: 'media', description: '从已拖入的 docx/pptx/xlsx 附件提取文本与结构摘要。',
    params: { properties: { name: { type: 'string', description: '附件名' } }, required: ['name'] },
    run: (a) => { const att = useApp.getState().attachments.find((x) => x.name === a.name); if (!att) return fail(`未找到附件「${a.name}」，请先把文件拖入输入区。`); return ok(J({ name: att.name, kind: att.kind, bytes: att.size, summary: att.summary ?? '已登记附件（二进制内容未送入上下文）', text: att.content?.slice(0, 4000) })); },
  },
  // ===== 系统 =====
  {
    name: 'clipboard_read', category: 'system', description: '读取剪贴板文本。', params: { properties: {} },
    run: async () => { try { const t = await navigator.clipboard.readText(); return ok(J({ text: t.slice(0, 4000) })); } catch { return fail('浏览器未授予剪贴板读取权限：请点击页面后重试，或在 Tauri 外壳中使用。'); } },
  },
  {
    name: 'clipboard_write', category: 'system', description: '写入文本到剪贴板。', params: { properties: { text: { type: 'string', description: '文本' } }, required: ['text'] },
    run: async (a) => { try { await navigator.clipboard.writeText(String(a.text)); return ok(J({ ok: true })); } catch { return fail('剪贴板写入被浏览器拒绝，请改用 Tauri 外壳。'); } },
  },
  {
    name: 'notify', category: 'system', description: '发系统通知（无权限时退化为应用内 Toast）。', params: { properties: { title: { type: 'string', description: '标题' }, body: { type: 'string', description: '正文' } }, required: ['title'] },
    run: (a) => { const s = useApp.getState(); s.toast(`${a.title}${a.body ? ' · ' + a.body : ''}`, 'info'); try { if ('Notification' in window && Notification.permission === 'granted') new Notification(String(a.title), { body: String(a.body ?? '') }); } catch { /* 忽略 */ } return ok(J({ ok: true, channel: 'toast' })); },
  },
  {
    name: 'window_list', category: 'system', description: '列出可见窗口（浏览器运行时返回当前窗口）。', params: { properties: {} },
    run: () => ok(J({ mode: 'browser', windows: [{ title: document.title, focused: document.hasFocus() }] })),
  },
  {
    name: 'screenshot_full', category: 'system', description: '截取全屏（需 Tauri 外壳的桌面权限）。', params: { properties: {} },
    run: () => fail('当前为浏览器运行时，无法直接截取桌面。替代方案：在 Tauri 外壳中调用 fangcode-core 的 screenshot 命令，或让用户手动截图拖入。'),
  },
  {
    name: 'shell_exec', category: 'system', description: '受控终端：桌面版可执行白名单命令（node/npm/git/cargo/python 等），20 秒超时，cwd 为已打开的工作区文件夹。', params: { properties: { cmd: { type: 'string', description: '命令' } }, required: ['cmd'] },
    run: async (a) => {
      try {
        const r = await runShellCommand(String(a.cmd), useApp.getState().workspaceRoot || undefined);
        useApp.getState().pushAudit({ kind: 'tool', actor: 'AI', summary: `shell_exec：${String(a.cmd).slice(0, 80)}（退出码 ${r.code}）`, detail: (r.stdout || r.stderr).slice(0, 300) });
        return { ok: r.code === 0, content: J(r), summary: `退出码 ${r.code}` };
      } catch (e: any) { return fail(`命令未执行：${String(e?.message ?? e).slice(0, 200)}`); }
    },
  },
  // ===== 浏览器 / CU（诚实降级） =====
  {
    name: 'browse_open', category: 'browser', description: '在 FangCode 侧边页的内置浏览器打开网址（iframe 查看器）。', params: { properties: { url: { type: 'string', description: '网址' } }, required: ['url'] },
    run: (a) => {
      const url = String(a.url ?? '').trim();
      if (!/^https?:\/\//i.test(url)) return fail('只支持 http/https 网址。');
      const id = useWorkspace.getState().openViewer(url, { kind: 'url' });
      return ok(J({ opened: true, tabId: id, url, note: '已在侧边页查看器打开；若站点禁止 iframe 嵌入，可点查看器里的“用系统浏览器打开”。' }), `已打开 ${url}`);
    },
  },
  {
    name: 'cu_observe', category: 'cu', description: '观察桌面（UIA 树 + 截图），需 Tauri 外壳。', params: { properties: {} },
    run: () => fail('桌面操控通道（UIA）需要 Tauri 外壳与 Windows 权限。替代方案：在 Tauri 外壳中调用 cu_* 命令。'),
  },
  // ===== 引擎 =====
  {
    name: 'engine_list', category: 'engine', description: '查看或搜索 FangCode 引擎库（.eng）：不传 query 列全部，传 query 按关键词匹配最相关引擎。',
    params: { properties: { query: { type: 'string', description: '可选：按用户描述/关键词匹配' }, full: { type: 'boolean', description: '可选：返回提示词与示例全文（默认只给摘要）' } } },
    example: '{"query":"液态玻璃卡片"}',
    run: (a) => {
      const q = String(a.query ?? '').trim();
      const disabled = useEngines.getState().disabled;
      let list: EngineDef[] = q ? matchEngines(q, 5, enabledEngines()).map((h) => h.engine) : allEngines();
      if (q && !list.length) list = [];
      if (a.full) {
        return ok(J(list.map((e) => ({ id: e.id, name: e.name, category: e.category, desc: e.desc, keywords: e.keywords, when: e.when, avoid: e.avoid, prompt: e.prompt, examples: e.examples.map((x) => ({ title: x.title, file: x.file, lang: x.lang, code: x.code.slice(0, 1800) })) }))));
      }
      return ok(J({
        total: allEngines().length, enabled: enabledEngines().length, matched: q ? list.length : undefined,
        engines: list.map((e) => ({ id: e.id, name: e.name, category: e.category, desc: e.desc, keywords: e.keywords.slice(0, 8), examples: e.examples.length, on: !disabled.includes(e.id) })),
        hint: '需要完整提示词与示例时传 full:true 和对应 query；引擎命中会自动注入系统提示词，无需手动拼接。',
      }));
    },
  },
  {
    name: 'engine_create', category: 'engine', description: '新建或更新自定义引擎并写入软件目录 engines/<id>.eng；包含触发关键词、扩展提示词和示例代码。',
    params: {
      properties: {
        id: { type: 'string', description: '英文短横线 id，如 glass-card' },
        name: { type: 'string', description: '引擎名，如 玻璃卡片' },
        category: { type: 'string', description: 'style/color/type/motion/layout/viz/code/other', enum: ['style', 'color', 'type', 'motion', 'layout', 'viz', 'code', 'other'] },
        desc: { type: 'string', description: '一句话说明用途' },
        keywords: { type: 'array', items: { type: 'string' }, description: '触发关键词数组' },
        triggers: { type: 'array', items: { type: 'string' }, description: '可选：典型用户说法' },
        when: { type: 'string', description: '可选：何时适用' },
        avoid: { type: 'string', description: '可选：何时别用' },
        prompt: { type: 'string', description: '扩展提示词：具体做法要求（分条）' },
        examples: { type: 'array', items: { type: 'object' }, description: '示例代码数组 [{title,file,lang,code}]' },
      },
      required: ['id', 'name', 'desc', 'keywords', 'prompt'],
    },
    example: '{"id":"glass-card","name":"玻璃卡片","category":"style","desc":"半透明卡片材质","keywords":["玻璃卡片","glass card"],"prompt":"1. 半透明底 + backdrop-filter blur\\n2. 高光内阴影","examples":[{"title":"基础","file":"card.css","lang":"css","code":".card{...}"}]}',
    run: (a) => {
      const keywords = Array.isArray(a.keywords) ? a.keywords : String(a.keywords ?? '').split(/[,，\s]+/).filter(Boolean);
      const examples = Array.isArray(a.examples) ? a.examples : [];
      const r = createEngineFromTool({ ...a, keywords, examples });
      if (!r.ok) return fail(J({ error: r.error }));
      useApp.getState().toast(`已新增引擎：${a.name}`, 'ok');
      useApp.getState().pushAudit({ kind: 'selfmod', actor: 'AI', summary: `新增引擎 ${r.id}`, detail: `${a.name} · 关键词 ${keywords.join('、')}` });
      return ok(J({ ok: true, id: r.id, file: `engines/${r.id}.eng`, note: '已写入引擎库与软件目录 engines/，后续命中关键词会自动生效。' }));
    },
  },
  // ===== 定时任务 =====
  {
    name: 'schedule_task', category: 'system', description: '给用户建本地定时任务（到点自动在本会话发一轮消息）。可一次、每小时、每天、工作日、每周；也能列出与取消。',
    params: {
      properties: {
        action: { type: 'string', description: 'create（默认）| list | cancel | toggle', enum: ['create', 'list', 'cancel', 'toggle'] },
        title: { type: 'string', description: '任务短名，如「检查构建」' },
        prompt: { type: 'string', description: '到点要发给 Agent 的完整指令（写清楚要做什么、产物放哪）' },
        in_minutes: { type: 'number', description: '多少分钟后触发（与 at 二选一）' },
        at: { type: 'string', description: '触发时间："HH:MM"（今天该时刻，已过顺延到明天）或 ISO 时间' },
        repeat: { type: 'string', description: '重复：none（默认一次）| hourly | daily | weekday | weekly', enum: ['none', 'hourly', 'daily', 'weekday', 'weekly'] },
        id: { type: 'string', description: 'cancel / toggle 时的任务 id' },
      },
    },
    example: '{"action":"create","title":"检查构建","prompt":"跑一次 npm run build，失败就把错误贴出来并修掉","at":"22:30","repeat":"daily"}',
    run: (a, ctx) => {
      const action = String(a.action ?? 'create');
      const s = useApp.getState();
      if (action === 'list') {
        if (!s.schedules.length) return ok(J({ count: 0, tasks: [], hint: '还没有定时任务；用 action=create + prompt + at/in_minutes 建一个。' }));
        return ok(J({
          count: s.schedules.length,
          tasks: s.schedules.map((t) => ({ id: t.id, title: t.title, prompt: t.prompt, dueAt: new Date(t.dueAt).toLocaleString('zh-CN'), due: fmtDue(t.dueAt), repeat: t.repeat, enabled: t.enabled, runs: t.runs })),
        }));
      }
      if (action === 'cancel') {
        const id = String(a.id ?? '');
        const t = s.schedules.find((x) => x.id === id);
        if (!t) return fail(`没有这个定时任务：${id || '（缺少 id）'}。先 action=list 看 id。`);
        s.removeSchedule(id);
        return ok(J({ ok: true, removed: id, title: t.title }));
      }
      if (action === 'toggle') {
        const id = String(a.id ?? '');
        const t = s.schedules.find((x) => x.id === id);
        if (!t) return fail(`没有这个定时任务：${id || '（缺少 id）'}`);
        s.updateSchedule(id, { enabled: !t.enabled });
        return ok(J({ ok: true, id, title: t.title, enabled: !t.enabled }));
      }
      const r = createSchedule({ title: a.title ? String(a.title) : undefined, prompt: String(a.prompt ?? ''), repeat: a.repeat, in_minutes: a.in_minutes != null ? Number(a.in_minutes) : undefined, at: a.at ? String(a.at) : undefined, sessionId: ctx.sessionId });
      if (!r.ok) return fail(J({ error: r.error }));
      return ok(J({
        ok: true, id: r.task.id, title: r.task.title, due: fmtDue(r.task.dueAt),
        dueAt: new Date(r.task.dueAt).toLocaleString('zh-CN'), repeat: r.task.repeat,
        note: '已写入本地定时任务；应用运行时到点会自动在本会话发一轮消息，输入坞上方能看到倒计时，也能手动取消。',
      }), `已设定时任务「${r.task.title}」· ${fmtDue(r.task.dueAt)}`);
    },
  },
  // ===== 用户澄清 =====
  {
    name: 'ask_user', category: 'ask', description: '向用户发提问卡片（单选/多选/填空 + 固定补充说明），一次最多 3 题。',
    params: { properties: { questions: { type: 'array', description: '题目数组 [{id,type,title,why,required,allow_other,options:[{label,desc}]}]', items: { type: 'object' } }, supplement: { type: 'object', description: '补充说明配置' } }, required: ['questions'] },
    example: '{"questions":[{"id":"style","type":"single","title":"你要的是哪种真实感？","why":"三条路径代价差别很大","required":true,"allow_other":true,"options":[{"label":"写实渲染","desc":"PBR，纯代码，慢但可控"}]}]}',
    run: (a) => {
      const s = useApp.getState();
      const ask: AskRecord = { id: uid('ask_'), payload: { questions: (a.questions ?? []).slice(0, 3), supplement: a.supplement ?? { label: '还有什么要补充的吗（可留空）', placeholder: '没想清楚的地方可以写在这里', multiline: true } }, status: 'pending', ts: Date.now() };
      useApp.setState({ asks: [...s.asks, ask], pendingAskId: ask.id });
      s.pushAudit({ kind: 'tool', actor: 'AI', summary: `ask_user：${ask.payload.questions.map((q: any) => q.title).join(' / ')}` });
      return ok(J({ status: 'waiting', askId: ask.id, note: '提问卡片已展示给用户，本轮暂停，等待回答后回灌。' }), '已发出提问卡片');
    },
  },
  {
    name: 'mcp_list', category: 'system', description: '列出已启用并连接成功的 MCP 服务及其工具（名称、描述、参数结构）。', params: { properties: {} },
    run: () => ok(J(mcpCatalog().map((t) => ({ server: t.server, tool: t.tool, description: t.description, inputSchema: t.inputSchema })))),
  },
  {
    name: 'mcp_call', category: 'system', description: '调用已启用 MCP 服务上的一个工具，arguments 为该工具参数的 JSON 对象。', params: { properties: { server: { type: 'string', description: 'MCP 服务名称' }, tool: { type: 'string', description: '工具名称' }, arguments: { type: 'object', description: '工具参数对象' } }, required: ['server', 'tool'] }, example: '{"server":"filesystem","tool":"read_file","arguments":{"path":"a.txt"}}',
    run: async (args) => {
      if (!args.server || !args.tool) return fail('缺少 server 或 tool');
      const r = await callMcpTool(String(args.server), String(args.tool), args.arguments && typeof args.arguments === 'object' ? args.arguments : {});
      return { ok: r.ok, content: r.content };
    },
  },
  // ===== 成果（图表 / 文档 / 网页 / 表格）直接进侧边栏 =====
  {
    name: 'draw_chart', category: 'text',
    description: '整理数据/对比/趋势时立刻画图并在右侧栏直接显示，不要在对话里堆大段数字。',
    params: {
      properties: {
        type: { type: 'string', description: 'bar/hbar/line/area/pie/donut/scatter 或 柱状图/折线图/饼图/环形图/条形图/面积图/散点图' },
        title: { type: 'string', description: '图表标题' },
        labels: { type: 'array', items: { type: 'string' }, description: '类目/横轴标签' },
        series: { type: 'array', items: { type: 'object' }, description: '[{name,data:[数字]}]，多系列可并排/多线' },
        data: { type: 'array', items: { type: 'object' }, description: '也可传 [{label,value}] 或 [{name,value}] 简化数据' },
        unit: { type: 'string', description: '单位，如 元/人/%' },
        subtitle: { type: 'string', description: '副标题' },
      },
      required: ['title'],
    },
    example: '{"type":"bar","title":"月度开销","labels":["餐饮","交通","房租"],"series":[{"name":"金额","data":[1200,300,2500]}],"unit":"元"}',
    run: (a, ctx) => {
      const spec = normalizeChartSpec(a, String(a.title || '数据图表'));
      const id = busPushArtifact('chart', `${spec.title} · ${chartKindLabel(spec.type)}`, JSON.stringify(spec), { sessionId: ctx.sessionId, autoOpen: true });
      return ok(J({ artifact_id: id, shown_in_sidebar: true, type: spec.type, labels: spec.labels.length, series: spec.series.map((s) => s.name) }), `图表「${spec.title}」已直接显示在右侧栏`);
    },
  },
  {
    name: 'present_artifact', category: 'text',
    description: '把 Markdown/网页 HTML/SVG/表格 CSV/代码/JSON 成品直接展示在右侧栏（自动打开，无需用户点击）。',
    params: {
      properties: {
        kind: { type: 'string', description: 'markdown | html | svg | table | csv | code | json | chart | image' },
        title: { type: 'string', description: '成果标题' },
        content: { type: 'string', description: '完整内容：Markdown 原文 / HTML / SVG 源码 / CSV / 代码 / 图表 JSON' },
        open: { type: 'boolean', description: '是否立即在侧边栏打开，默认 true' },
      },
      required: ['kind', 'title', 'content'],
    },
    example: '{"kind":"markdown","title":"会议纪要","content":"# 会议纪要\\n..."}',
    run: (a, ctx) => {
      const rawKind = String(a.kind || 'markdown').toLowerCase();
      const kind = rawKind === 'md' ? 'markdown' : rawKind === 'webpage' || rawKind === 'web' ? 'html' : rawKind === 'label' ? 'markdown' : rawKind;
      let content = String(a.content ?? '');
      let title = String(a.title || '成果');
      if (kind === 'chart') {
        const spec = normalizeChartSpec(content, title);
        title = `${spec.title} · ${chartKindLabel(spec.type)}`;
        content = JSON.stringify(spec);
      }
      const id = busPushArtifact(kind, title, content, { sessionId: ctx.sessionId, autoOpen: a.open !== false });
      return ok(J({ artifact_id: id, kind, title, shown_in_sidebar: a.open !== false }), `「${title}」已作为${kind}成果显示在右侧栏`);
    },
  },
  {
    name: 'make_report', category: 'text',
    description: '写一份完整 Markdown 报告/方案/整理文档并直接显示在右侧栏，适合总结、分析、汇报。',
    params: {
      properties: { title: { type: 'string', description: '报告标题' }, markdown: { type: 'string', description: '完整 Markdown 正文（标题/列表/表格/代码块）' } },
      required: ['title', 'markdown'],
    },
    example: '{"title":"项目周报","markdown":"# 项目周报\\n\\n## 本周进展\\n- ..."}',
    run: (a, ctx) => {
      const title = String(a.title || '文档');
      const id = busPushArtifact('markdown', title, String(a.markdown ?? ''), { sessionId: ctx.sessionId, autoOpen: true });
      return ok(J({ artifact_id: id, kind: 'markdown', shown_in_sidebar: true }), `文档「${title}」已直接显示在右侧栏`);
    },
  },
  // ===== A2A（Agent2Agent）=====
  {
    name: 'a2a_list_agents', category: 'connector',
    description: '列出可通过 A2A 协作的所有 Agent（小方总控、集群成员、外部 Agent）及其技能与地址。',
    params: { properties: {}, required: [] },
    example: '{}',
    run: async () => {
      const { listAgentCards } = await import('./a2a');
      const cards = listAgentCards();
      return ok(J(cards.map((c) => ({ name: c.name, url: c.url, description: c.description, skills: c.skills.map((s) => s.id + ':' + s.name) }))), `${cards.length} 个 A2A Agent`);
    },
  },
  {
    name: 'a2a_send_task', category: 'connector',
    description: '通过 A2A 协议把子任务派给另一个 Agent（集群成员或外部 Agent）并取回结果；可并行派发多个任务。',
    params: {
      properties: {
        target: { type: 'string', description: '目标 Agent 名称 / memberId / AgentCard URL' },
        prompt: { type: 'string', description: '子任务内容，写清目标、输入与期望输出格式' },
        skill: { type: 'string', description: '可选技能 id' },
        wait: { type: 'boolean', description: '是否等待任务完成，默认 true；false 时立即返回任务 id 异步执行' },
      },
      required: ['target', 'prompt'],
    },
    example: '{"target":"审查员","prompt":"检查 src/core/engine.ts 的工具权限分支","wait":true}',
    run: async (a) => {
      const { listAgentCards, sendA2ATask } = await import('./a2a');
      const target = String(a.target || '');
      const card = listAgentCards().find((c) => c.name === target || c.url === target || c.url.endsWith('/' + target) || c.x_fangcode?.memberId === target);
      if (!card) return fail(`找不到 A2A 目标：${target}。可用：${listAgentCards().map((c) => c.name).join('、')}`);
      const r: any = await sendA2ATask(card.url, String(a.prompt || ''), { skill: a.skill ? String(a.skill) : undefined, blocking: a.wait !== false });
      if (r?.kind === 'task' && a.wait === false) return ok(J({ task_id: r.id, state: r.status?.state, agent: card.name }), `A2A 任务已派发给 ${card.name}`);
      const text = r?.artifacts?.[0]?.parts?.map((p: any) => p.text || '').join('\n') || r?.status?.message?.parts?.map((p: any) => p.text || '').join('\n') || JSON.stringify(r).slice(0, 6000);
      return ok(text.slice(0, 12000), `A2A 任务完成：${card.name}`);
    },
  },
  {
    name: 'a2a_register_agent', category: 'connector',
    description: '导入一份外部 A2A AgentCard（JSON）注册为可协作的远程 Agent。',
    params: { properties: { card_json: { type: 'string', description: '标准 A2A AgentCard JSON（至少含 name、url）' } }, required: ['card_json'] },
    example: '{"card_json":"{\\"name\\":\\"外部助手\\",\\"url\\":\\"http://127.0.0.1:9999/a2a\\"}"}',
    run: async (a) => {
      const { importAgentCardJSON } = await import('./a2a');
      try {
        const card = importAgentCardJSON(String(a.card_json || ''));
        return ok(J({ registered: card.name, url: card.url }), `已注册外部 Agent：${card.name}`);
      } catch (e: any) { return fail(`导入失败：${e?.message ?? e}`); }
    },
  },
  {
    name: 'todo_write', category: 'text', description: '更新当前会话任务清单（多步骤任务用；每项含 text 与 pending/in_progress/done）。',
    params: { properties: { items: { type: 'array', description: '[{text,status}]，完整替换当前清单', items: { type: 'object' } } }, required: ['items'] },
    run: (a, ctx) => {
      const raw = Array.isArray(a.items) ? a.items : [];
      const todos = raw.slice(0, 20).map((x: any, i: number) => {
        const text = String(typeof x === 'string' ? x : x?.text ?? x?.content ?? '').trim().slice(0, 120);
        const st = typeof x === 'object' && x ? String(x.status ?? '') : '';
        return { id: `td_${i + 1}`, text, status: (st === 'done' ? 'done' : st === 'in_progress' ? 'in_progress' : 'pending') as 'pending' | 'in_progress' | 'done' };
      }).filter((x: any) => x.text);
      useApp.getState().updateSession(ctx.sessionId, { todos });
      const done = todos.filter((t: any) => t.status === 'done').length;
      return ok(J({ updated: todos.length, done, todos }), `任务清单已更新（${done}/${todos.length} 完成）`);
    },
  },
];
export const TOOL_MAP: Record<string, ToolDef> = Object.fromEntries(TOOLS.map((t) => [t.name, t]));

/** 按当前输入按需下发工具 schema：无关的重型类别不占上下文，需要时凭关键词自动带回 */
export function toolRelevant(t: { name: string; category: string }, text?: string): boolean {
  if (!text) return true;
  if (t.category === 'media') return /图片|图像|照片|生成图|生图|音频|声音|音乐|视频|波形|频谱|抽帧|联络?表|色板|取色|颜色|图标|svg|栅格|docx|xlsx|pptx|pdf|附件|文档|裁剪|放大|帧/i.test(text);
  if (t.category === 'skill') return /技能|live|spotlight|dance|sound|动效|动画|生成视频|口播|卡点|配音|音效/i.test(text);
  if (t.name === 'browse_open') return /https?:\/\/|浏览器|网页|侧边页|网址|打开.{0,6}页/i.test(text);
  if (t.category === 'cu') return /桌面|操作电脑|自动操作|点击|屏幕|窗口|截图|界面树|uia/i.test(text);
  if (t.name === 'clipboard_read' || t.name === 'clipboard_write') return /剪贴板|复制|粘贴/i.test(text);
  if (t.name === 'notify') return /通知|提醒|推送/i.test(text);
  if (t.name === 'window_list') return /窗口|应用列表|进程|打开了哪些/i.test(text);
  if (t.name === 'screenshot_full') return /截图|截屏|看.{0,4}屏幕/i.test(text);
  if (t.name === 'schedule_task') return /定时|每天|每周|每月|工作日|提醒|日程|闹钟|cron|schedule/i.test(text);
  return true;
}

export function toolSchemas(only?: Set<string>, contextText?: string) {
  const prefs = useApp.getState().toolPrefs ?? {};
  return TOOLS.filter((t) => prefs[t.name]?.enabled !== false && (!only || only.has(t.name) || t.category === 'self' || t.category === 'ask') && (only?.has(t.name) || toolRelevant(t, contextText))).map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description.length > 78 ? t.description.slice(0, 76) + '…' : t.description,
      parameters: { type: 'object', properties: t.params.properties, required: t.params.required ?? [] },
    },
  }));
}

/** 给工具调用补上会话级读集记录（由引擎注入） */
export interface ToolRuntime {
  readFiles: Map<string, Set<number>>;
  symbolSearches: Set<string>;
}

declare module './tools' { }

// 在 ToolCtx 上扩展，避免多处类型断言
export interface RichToolCtx extends ToolCtx {
  skillCtxSafe: () => Set<number>;
  symbolSearches: Set<string>;
}