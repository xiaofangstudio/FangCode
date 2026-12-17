// FangCode · 引擎（.eng）：可被关键词/描述命中的做法库，命中后注入扩展提示词与示例代码
import { create } from 'zustand';
import { isTauri, nativeInvoke } from './native';

export type EngineCategory = 'style' | 'color' | 'type' | 'motion' | 'layout' | 'viz' | 'code' | 'other';

export interface EngineExample {
  title: string;
  file?: string;
  lang?: string;
  code: string;
}

export interface EngineDef {
  format?: string;
  id: string;
  name: string;
  version?: string;
  category?: EngineCategory;
  desc: string;
  keywords: string[];
  triggers?: string[];
  when?: string;
  avoid?: string;
  prompt: string;
  examples: EngineExample[];
  builtin?: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export const ENGINE_CATEGORY_LABEL: Record<string, string> = {
  style: '风格材质', color: '配色', type: '排版', motion: '动效', layout: '布局', viz: '可视化', code: '代码', other: '其他',
};

const BUILTIN_RAW = import.meta.glob('../../engines/*.eng', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

function parseEng(raw: string): EngineDef | null {
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || !o.id || !o.name) return null;
    return normalizeEngine({ ...o, builtin: true });
  } catch { return null; }
}

export function normalizeEngine(o: Partial<EngineDef>): EngineDef {
  return {
    format: 'fangcode.engine/1',
    id: String(o.id ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '-'),
    name: String(o.name ?? o.id ?? '未命名引擎').trim(),
    version: String(o.version ?? '1.0.0'),
    category: (o.category as EngineCategory) ?? 'other',
    desc: String(o.desc ?? ''),
    keywords: Array.isArray(o.keywords) ? o.keywords.map(String).filter(Boolean) : [],
    triggers: Array.isArray(o.triggers) ? o.triggers.map(String).filter(Boolean) : [],
    when: o.when ? String(o.when) : undefined,
    avoid: o.avoid ? String(o.avoid) : undefined,
    prompt: String(o.prompt ?? ''),
    examples: Array.isArray(o.examples)
      ? o.examples.filter((e) => e && typeof e.code === 'string').map((e) => ({
          title: String(e.title ?? '示例'), file: e.file ? String(e.file) : undefined,
          lang: e.lang ? String(e.lang) : undefined, code: String(e.code),
        }))
      : [],
    builtin: !!o.builtin,
    createdAt: o.createdAt ?? Date.now(),
    updatedAt: o.updatedAt,
  };
}

const BUILTIN: EngineDef[] = Object.values(BUILTIN_RAW)
  .map(parseEng)
  .filter((x): x is EngineDef => !!x);

const STORE_KEY = 'fangcode:engines-v1';

interface EngineStoreState {
  custom: EngineDef[];
  disabled: string[];
  diskSynced: boolean;
  addEngine: (e: EngineDef, persistFile?: boolean) => void;
  removeEngine: (id: string) => void;
  toggleEngine: (id: string) => void;
  setDisabled: (ids: string[]) => void;
  setEngine: (e: EngineDef) => void;
  setDiskSynced: (v: boolean) => void;
}

function loadEngineStore(): { custom: EngineDef[]; disabled: string[] } {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return { custom: [], disabled: [] };
    const j = JSON.parse(raw);
    return {
      custom: Array.isArray(j.custom) ? j.custom.map((e: EngineDef) => normalizeEngine(e)) : [],
      disabled: Array.isArray(j.disabled) ? j.disabled.map(String) : [],
    };
  } catch { return { custom: [], disabled: [] }; }
}

const engineInit = loadEngineStore();

function saveEngineStore(custom: EngineDef[], disabled: string[]) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ custom, disabled })); } catch { /* 配额满时忽略 */ }
}

/** 把自定义引擎写成 .eng 文件到软件目录 engines/（浏览器预览时跳过） */
async function writeEngineFile(e: EngineDef): Promise<void> {
  if (!isTauri()) return;
  try { await nativeInvoke('save_engine_file', { id: e.id, json: JSON.stringify(engToFileObj(e), null, 2) }); } catch { /* 外壳不可用时仅本地保存 */ }
}

export function engToFileObj(e: EngineDef): Record<string, unknown> {
  return {
    format: 'fangcode.engine/1', id: e.id, name: e.name, version: e.version ?? '1.0.0',
    category: e.category ?? 'other', desc: e.desc, keywords: e.keywords, triggers: e.triggers ?? [],
    when: e.when, avoid: e.avoid, prompt: e.prompt, examples: e.examples,
  };
}

export const useEngines = create<EngineStoreState>((set, get) => ({
  custom: engineInit.custom,
  disabled: engineInit.disabled,
  diskSynced: false,
  addEngine: (e, persistFile = true) => {
    const norm = normalizeEngine({ ...e, builtin: false, updatedAt: Date.now() });
    if (!norm.id) return;
    const custom = get().custom.some((x) => x.id === norm.id)
      ? get().custom.map((x) => (x.id === norm.id ? norm : x))
      : [...get().custom, norm];
    const disabled = get().disabled.filter((x) => x !== norm.id);
    saveEngineStore(custom, disabled);
    set({ custom, disabled });
    if (persistFile) void writeEngineFile(norm);
  },
  setEngine: (e) => {
    const custom = get().custom.map((x) => (x.id === e.id ? normalizeEngine({ ...e, builtin: false }) : x));
    saveEngineStore(custom, get().disabled);
    set({ custom });
  },
  removeEngine: (id) => {
    if (BUILTIN.some((b) => b.id === id)) return;
    const custom = get().custom.filter((x) => x.id !== id);
    const disabled = get().disabled.filter((x) => x !== id);
    saveEngineStore(custom, disabled);
    set({ custom, disabled });
    if (isTauri()) void nativeInvoke('delete_engine_file', { id }).catch(() => undefined);
  },
  toggleEngine: (id) => {
    const off = get().disabled.includes(id);
    const disabled = off ? get().disabled.filter((x) => x !== id) : [...get().disabled, id];
    saveEngineStore(get().custom, disabled);
    set({ disabled });
  },
  setDisabled: (ids) => { saveEngineStore(get().custom, ids); set({ disabled: ids }); },
  setDiskSynced: (v) => set({ diskSynced: v }),
}));

/** 从软件目录 engines/ 读取 .eng 并并入自定义引擎（内置同 id 跳过） */
export async function syncEnginesFromDisk(): Promise<void> {
  if (!isTauri()) return;
  try {
    const files = await nativeInvoke<string[]>('list_engine_files');
    if (!Array.isArray(files)) return;
    const st = useEngines.getState();
    let custom = [...st.custom];
    let changed = false;
    for (const raw of files) {
      try {
        const o = JSON.parse(raw);
        if (!o?.id || BUILTIN.some((b) => b.id === o.id)) continue;
        const cur = custom.find((c) => c.id === o.id);
        const ts = Number(o.updatedAt ?? 0);
        if (!cur || ts > (cur.updatedAt ?? 0)) {
          const norm = normalizeEngine({ ...o, builtin: false });
          custom = cur ? custom.map((c) => (c.id === norm.id ? norm : c)) : [...custom, norm];
          changed = true;
        }
      } catch { /* 跳过损坏文件 */ }
    }
    if (changed) {
      saveEngineStore(custom, st.disabled);
      useEngines.setState({ custom });
    }
    useEngines.setState({ diskSynced: true });
  } catch { /* 外壳不支持时忽略 */ }
}

export function allEngines(): EngineDef[] {
  const { custom } = useEngines.getState();
  const customIds = new Set(custom.map((c) => c.id));
  return [...BUILTIN.filter((b) => !customIds.has(b.id)), ...custom];
}

export function enabledEngines(): EngineDef[] {
  const { disabled } = useEngines.getState();
  return allEngines().filter((e) => !disabled.includes(e.id));
}

export interface EngineHit { engine: EngineDef; score: number; hits: string[] }

/** 关键词 + 触发短语 + 描述相似度打分，返回最相关的引擎 */
export function matchEngines(text: string, limit = 2, engines: EngineDef[] = enabledEngines()): EngineHit[] {
  const t = (text || '').toLowerCase();
  if (!t.trim()) return [];
  const hits: EngineHit[] = [];
  for (const e of engines) {
    let score = 0;
    const matched: string[] = [];
    if (t.includes(e.name.toLowerCase())) { score += 10; matched.push(e.name); }
    for (const k of e.keywords) {
      const kk = k.toLowerCase().trim();
      if (kk && t.includes(kk)) { score += 6; if (!matched.includes(k)) matched.push(k); }
    }
    for (const tr of e.triggers ?? []) {
      const tt = tr.toLowerCase().trim();
      if (tt && (t.includes(tt) || tt.includes(t.trim())) && t.trim().length >= 2) { score += 5; if (!matched.includes(tr)) matched.push(tr); }
    }
    if (score === 0 && e.desc) {
      const tokens = new Set(
        (e.desc.toLowerCase().match(/[a-z]{3,}|[\u4e00-\u9fa5]{2,4}/g) ?? []),
      );
      let overlap = 0;
      for (const tok of tokens) if (t.includes(tok)) overlap++;
      if (overlap >= 2) { score += overlap * 1.8; matched.push(`描述相近 ×${overlap}`); }
    }
    if (score >= 5) hits.push({ engine: e, score, hits: matched.slice(0, 4) });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** 把命中的引擎拼成系统提示词附加段 */
export function buildEnginePrompt(hits: EngineHit[], maxChars = 4200): string {
  if (!hits.length) return '';
  const parts: string[] = ['【引擎已唤醒】以下做法来自 FangCode 引擎库，用户需求命中关键词。请直接按引擎做法实现，并在回复开头用一句话说明用了哪个引擎。'];
  let used = 0;
  for (const { engine, hits: why } of hits) {
    const block: string[] = [`## 引擎：${engine.name}（${engine.id} · 命中：${why.join('、') || '关键词'}）`];
    if (engine.desc) block.push(`场景：${engine.desc}`);
    if (engine.when) block.push(`适用：${engine.when}`);
    if (engine.avoid) block.push(`避免：${engine.avoid}`);
    if (engine.prompt) block.push(`做法要求：\n${engine.prompt}`);
    for (const ex of engine.examples.slice(0, 2)) {
      const code = ex.code.length > 1500 ? ex.code.slice(0, 1500) + '\n/* …截断 */' : ex.code;
      block.push(`示例「${ex.title}」${ex.file ? `（${ex.file}）` : ''}：\n\`\`\`${ex.lang ?? ''}\n${code}\n\`\`\``);
    }
    const text = block.join('\n');
    if (used + text.length > maxChars) break;
    parts.push(text);
    used += text.length;
  }
  if (parts.length === 1 && hits.length) {
    const e = hits[0].engine;
    parts.push(`## 引擎：${e.name}（${e.id}）\n${e.desc}\n${e.prompt.slice(0, 1200)}`);
  }
  return parts.join('\n\n');
}

/** 供 AI 工具调用：把 JSON 新建为引擎并写入软件目录 engines/ */
export function createEngineFromTool(input: Record<string, unknown>): { ok: boolean; id?: string; error?: string } {
  try {
    const raw = input as Partial<EngineDef>;
    if (!raw.id || !raw.name || !raw.prompt) return { ok: false, error: '缺 id / name / prompt' };
    const norm = normalizeEngine(raw);
    if (BUILTIN.some((b) => b.id === norm.id)) return { ok: false, error: `与内置引擎同 id：${norm.id}` };
    useEngines.getState().addEngine(norm, true);
    return { ok: true, id: norm.id };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}