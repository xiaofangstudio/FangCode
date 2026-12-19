// FangCode · 技能引擎：注入 / 工具包装 / 后置审查
import type { SkillDef } from './types';
import danceSkillRaw from '../../assets/skills/dance/SKILL.md?raw';
import soundSkillRaw from '../../assets/skills/sound/SKILL.md?raw';
import liveSkillRaw from '../../assets/skills/live/SKILL.md?raw';
import spotlightSkillRaw from '../../assets/skills/spotlight/SKILL.md?raw';

const stripSkillFrontmatter = (md: string) => md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();

const DANCE_INJECT = `${stripSkillFrontmatter(danceSkillRaw)}

【FangCode 内置运行说明 · 必须遵守】
1. 这是已内置的 vibe-motion/dance 技能：脚本、参考文档和 41.70 秒默认 BGM 随应用离线打包，不依赖当前工作目录。
2. 需要看细节时调用 skill_resource：{"skill":"dance","path":"references/direction.md"}；可用 path：SKILL.md、references/direction.md、references/effects.md、references/iphone.md、scripts/default_bgm.py、scripts/cues.py、scripts/seams.py、assets/fearless-funk-slowed.mp3（音频是二进制，不要用 skill_resource 读）。
3. 要运行脚本前，先调用 skill_extract：{"skill":"dance"}，它会把全部文件释放到当前项目的 .fangcode/skills/dance/。若尚未选择项目（workspaceRoot 为空），先提示用户在输入坞底部点「选择项目」，不要直接开跑。
4. 释放后所有命令都在项目根目录执行：Windows 用 python，macOS/Linux 用 python3；脚本路径写 .fangcode/skills/dance/scripts/cues.py 等；设置 PROJECT 为项目根目录；默认 BGM 路径用 \`python .fangcode/skills/dance/scripts/default_bgm.py "<项目绝对路径>"\` 获取（离线自带 assets/fearless-funk-slowed.mp3，41.70 秒，SHA-256 0509fd78827724a0595fd99431038d023d9b72588f35fc571b78fce87e0e33b3）。
5. 成片默认 3:4 竖屏 1080×1440、60 fps、H.264 MP4 + AAC 立体声 faststart；完成后用 seams.py 生成 contact sheet 并自检转场。`;

const SOUND_INJECT = `${stripSkillFrontmatter(soundSkillRaw)}

【FangCode 内置运行说明 · 必须遵守】
1. 这是已内置的 vibe-motion/sound 技能。先调用 skill_resource 读取脚本或说明：{"skill":"sound","path":"scripts/sfx.py"}、scripts/clash_freesound.py、references/local-setup.md。
2. 要执行搜索/下载前，先调用 skill_extract：{"skill":"sound"}，文件释放到当前项目 .fangcode/skills/sound/；若尚未选择项目，先提示用户点「选择项目」。
3. 释放后在项目根目录运行：python .fangcode/skills/sound/scripts/sfx.py freesound "<English query>"（macOS/Linux 用 python3）；脚本需要 Python 3 与可访问 Freesound 的网络，Freesound API Key 按脚本提示配置。`;

const LIVE_INJECT = `${stripSkillFrontmatter(liveSkillRaw)}

【FangCode 内置运行说明 · 必须遵守】
1. 这是已改造的内置 vibe-motion/live 技能：生图不再依赖 Antigravity CLI（agy）或固定的 Nano Banana 3，而是接入 FangCode「模型」面板 →「生图模型 · 透明底」里配置的任意生图 API。
2. 遇到生图/图片动效任务时，由你自己（大模型）写并润色每层的生图 prompt，然后调用 image_generate 工具：{"prompt":"...","name":"girl","ratio":"3:4","transparent":true,"strict_transparent":true,"references":["<项目>/shot/source.png"],"output_path":"shot/layers/raw/girl.png"}。transparent 默认 true；返回的 alpha.hasAlpha 为 false 时按失败处理（重试或提醒用户换支持透明底的生图模型）。
3. 需要看细节用 skill_resource：{"skill":"live","path":"references/layer-planning.md"}（还可读 motion-recipes.md、custom-passes.md、image-api.md、SKILL.md、scripts/*.py）。
4. 要运行脚本前先 skill_extract：{"skill":"live"}，文件释放到当前项目 .fangcode/skills/live/；若尚未选择项目（workspaceRoot 为空），先提示用户在输入坞底部点「选择项目」，不要直接开跑（image_generate 没有项目也无法把图层写盘）。
5. 标准流程：prepare.py → 写 shot/plan.json → gen_layers.py shot --dry-run --json 取任务清单 → 逐层用 image_generate 写入 shot/layers/raw/<name>.png → align.py → 编辑 scene.json → render.py。也可以让 Python 直连：设置 IMAGE_API_PROTOCOL / IMAGE_API_BASE_URL / IMAGE_API_KEY / IMAGE_API_MODEL 后运行 gen_layers.py shot。
6. 默认输出 shot/out/live.mp4（约 2 秒、30fps、H.264），只有明确要求循环时才 loop；不要调用未随包提供的 make_live.py / Apple Live Photo。`;

const SPOTLIGHT_INJECT = `${stripSkillFrontmatter(spotlightSkillRaw)}

【FangCode 内置运行说明 · 必须遵守】
1. 这是已内置的 vibe-motion/skills 合集里的 light-spotlight-render（ID 为 spotlight）：纯 Python 标准库生成单文件 HTML 聚光灯扫字动画，无需 pip install、离线可用。
2. 可用 skill_resource 读取文本：{"skill":"spotlight","path":"scripts/render_light_spotlight.py"} 或 assets/light_spotlight_template.html、SKILL.md。
3. 运行前先 skill_extract：{"skill":"spotlight"}，释放到当前项目 .fangcode/skills/spotlight/；未选择项目时先提示用户点「选择项目」。
4. 在项目根目录运行：python .fangcode/skills/spotlight/scripts/render_light_spotlight.py --label-text "文字" --output "out/spotlight.html"（macOS/Linux 用 python3）；按需加 --mask-color/--text-color/--background-color/--swing-angle-degrees/--swing-cycle-seconds/--lamp-scale/--glow-opacity。
5. 脚本输出 Output: <绝对路径>；返回该绝对路径并提示用浏览器打开预览。不要改写脚本或模板占位符，直接传参数重跑。`;

export const SKILLS: SkillDef[] = [
  {
    id: 'live', name: 'Live · 图片动效', category: 'motion',
    desc: '内置改造版 vibe-motion/live：把静态图拆成背景板、透明底主体与深度图，用代码渲染 2.5D 运镜/局部动效 MP4。生图由 LLM 自写 prompt 调 image_generate（任意透明底 API），不依赖 agy / Nano Banana 3；自带 prepare、gen_layers、align、render、check_image 脚本与 4 份参考。',
    positions: ['inject'], tokenCost: 2600, conflicts: [], defaultOn: false, builtin: true,
    triggers: ['live', '图片动效', '图片动起来', '照片动起来', '让图动', '让图片', '让照片', '动效图', '透明底', '生图', '生成图片', '画一张', '画个', '2.5d', '视差运镜'],
    inject: LIVE_INJECT,
  },
  {
    id: 'spotlight', name: 'Spotlight · 聚光灯扫字动画', category: 'motion',
    desc: '内置 vibe-motion/skills 的 light-spotlight-render：生成可摆动的聚光灯扫过文字/Logo 的单文件 HTML 动画，可调摆角、周期、灯体缩放、辉光与配色，支持透明背景；纯 Python 标准库离线可用。',
    positions: ['inject'], tokenCost: 620, conflicts: [], defaultOn: false, builtin: true,
    triggers: ['spotlight', '聚光灯', '扫字', '扫光文字', '发光文字', '文字揭示', '文字动画', 'logo 揭示', '标题动画', '聚光灯扫字'],
    inject: SPOTLIGHT_INJECT,
  },
  {
    id: 'dance', name: 'Dance · 让代码跟着音乐跳舞', category: 'motion',
    desc: '内置 vibe-motion/dance：先分析 BGM 的重拍、切分、停顿与段落，再用代码编排 2D 动画、3D 场景、粒子、iPhone 建模与第一人称运镜，渲染带声音的 MP4；自带 3 份参考、3 个 Python 脚本与 41.70 秒默认 BGM，可离线释放到项目。',
    positions: ['inject'], tokenCost: 2800, conflicts: [], defaultOn: false, builtin: true,
    triggers: ['dance', 'vibe motion', 'vibe-motion', '让代码跟着', '跟着音乐', '卡点', '音乐动画', '音乐短片', '节奏短片'],
    inject: DANCE_INJECT,
  },
  {
    id: 'sound', name: 'Sound · 视频音效检索', category: 'motion',
    desc: '内置 vibe-motion/sound：从 Freesound 按下载量、评分、描述与许可筛选音效并下载 MP3 试听，支持 CC0/BY 过滤与 ffmpeg 时长检查；自带 sfx.py、clash_freesound.py 与排障说明。',
    positions: ['inject'], tokenCost: 520, conflicts: [], defaultOn: false, builtin: true,
    triggers: ['音效', 'sound effect', 'sfx', 'freesound', '配个音效', '加个音效'],
    inject: SOUND_INJECT,
  },
  {
    id: 'surgical-edit', name: '精准编辑', category: 'code',
    desc: '禁用整文件重写，强制输出最小 unified diff；改前必须命中唯一锚点（行号 + 上下文双校验），锚点不唯一则先搜索定位再动手。',
    positions: ['wrap', 'post'], tokenCost: 180, conflicts: ['free-refactor'], defaultOn: true, builtin: true,
    inject: '编辑文件只用 apply_diff 输出最小 unified diff。禁止用 fs_write 整文件重写已有文件。每个 hunk 必须带唯一上下文锚点。',
  },
  {
    id: 'read-before-write', name: '写前必读', category: 'code',
    desc: '改任何文件前必须读取目标片段，未读则拒写。',
    positions: ['wrap'], tokenCost: 90, conflicts: ['free-refactor'], defaultOn: true, builtin: true,
    inject: '修改任何文件前，先用 fs_read 读取目标文件。',
  },
  {
    id: 'impact-scan', name: '影响面扫描', category: 'code',
    desc: '改公共符号前先全局搜索全部引用，列出受影响点才允许动手。',
    positions: ['wrap'], tokenCost: 110, conflicts: [], defaultOn: false, builtin: true,
    inject: '改动 export 的符号前，先用 fs_search 搜索全部引用。',
  },
  {
    id: 'small-steps', name: '小步可回', category: 'code',
    desc: '单次改动超阈值（默认 120 行）自动拆分，逐步入快照。',
    positions: ['wrap', 'post'], tokenCost: 80, conflicts: [], defaultOn: true, builtin: true,
    inject: '单次改动控制在 120 行以内，超过就拆成多次 apply_diff。',
  },
  {
    id: 'dep-audit', name: '依赖审计', category: 'code',
    desc: '加依赖前查许可（禁 GPL/AGPL）、体积、维护活跃度，不合格直接拦。',
    positions: ['wrap'], tokenCost: 120, conflicts: [], defaultOn: false, builtin: true,
    inject: '新增依赖前调用 dep_audit 检查许可与体积。',
  },
  {
    id: 'contract-check', name: '契约核对', category: 'code',
    desc: '改函数签名前对比所有调用方，不兼容则要求同步改。',
    positions: ['wrap'], tokenCost: 100, conflicts: [], defaultOn: false, builtin: true,
    inject: '修改函数签名前先 fs_search 全部调用方。',
  },
  {
    id: 'test-first', name: '测试先行', category: 'code',
    desc: '改逻辑前先跑相关测试，改后必须复跑。',
    positions: ['post'], tokenCost: 90, conflicts: [], defaultOn: false, builtin: true,
    inject: '改逻辑前先运行现有测试，改后复跑并报告结果。',
  },
  {
    id: 'perf-budget', name: '性能预算', category: 'code',
    desc: '关键路径改动后跑基准，退化超阈值则回退。',
    positions: ['post'], tokenCost: 100, conflicts: [], defaultOn: false, builtin: true,
    inject: '关键路径改动后跑基准并给出前后对比。',
  },
  {
    id: 'zh-style', name: '中文风格', category: 'writing',
    desc: '术语统一、去翻译腔、禁 emoji、数字与单位规范。',
    positions: ['inject', 'post'], tokenCost: 80, conflicts: [], defaultOn: false, builtin: true,
    inject: '回复使用自然中文：术语前后统一，去翻译腔，不使用 emoji，数字与单位之间留空格，中文标点。',
  },
  {
    id: 'outline-first', name: '结构先行', category: 'writing',
    desc: '长文先出大纲获确认，再逐节展开。',
    positions: ['inject', 'post'], tokenCost: 60, conflicts: [], defaultOn: false, builtin: true,
    inject: '超过 800 字的长文先给大纲（用标题列出各节），确认后再展开。',
  },
  {
    id: 'decision-matrix', name: '决策分析', category: 'life',
    desc: '多方案必须给加权对比表与明确推荐，不许和稀泥。',
    positions: ['inject', 'post'], tokenCost: 80, conflicts: [], defaultOn: false, builtin: true,
    inject: '多方案对比必须给加权矩阵表格与一个明确推荐。',
  },
  {
    id: 'learning-path', name: '学习路线', category: 'life',
    desc: '先摸底再定路径，输出可检验的阶段目标。',
    positions: ['inject'], tokenCost: 70, conflicts: [], defaultOn: false, builtin: true,
    inject: '学习类回答先摸底（基础 / 目标 / 时间），再给分阶段路径与检验点。',
  },
  {
    id: 'schedule-plan', name: '日程规划', category: 'life',
    desc: '按真实时间块排，冲突显式指出。',
    positions: ['inject'], tokenCost: 70, conflicts: [], defaultOn: false, builtin: true,
    inject: '日程按真实时间块安排，显式指出冲突与缓冲时间。',
  },
  {
    id: 'explore-first', name: '先看目录', category: 'code',
    desc: '首次任务先列目录与关键文件，再动手。',
    positions: ['inject', 'wrap'], tokenCost: 50, conflicts: [], defaultOn: false, builtin: true,
    inject: '首次任务先用 fs_list 列出目录与关键文件，再动手。',
  },
  {
    id: 'free-refactor', name: '自由重构', category: 'code',
    desc: '允许整文件重写与顺手整理（与精准编辑互斥）。',
    positions: ['inject'], tokenCost: 40, conflicts: ['surgical-edit', 'read-before-write'], defaultOn: false, builtin: true,
    inject: '本次允许整文件重写与顺手整理。',
  },
];

export const SKILL_MAP: Record<string, SkillDef> = Object.fromEntries(SKILLS.map((s) => [s.id, s]));

/** 读集：本会话已读文件的行区间（用于 read-before-write） */
export interface SkillRuntimeCtx {
  readFiles: Map<string, Set<number>>;
  searchedSymbols: Set<string>;
  editedFiles: string[];
  testsRanAfterEdit: boolean;
  editLinesTotal: number;
  skillOn: (id: string) => boolean;
  maxLinesPerStep: number;
}

export function createSkillCtx(): SkillRuntimeCtx {
  return { readFiles: new Map(), searchedSymbols: new Set(), editedFiles: [], testsRanAfterEdit: true, editLinesTotal: 0, skillOn: () => true, maxLinesPerStep: 120 };
}

export interface GuardResult { block: boolean; reason?: string; hint?: string }

/** 工具包装拦截：在工具执行前调用 */
export function runSkillWrappers(tool: string, args: Record<string, unknown>, ctx: SkillRuntimeCtx): GuardResult {
  const path = String(args.path ?? '');
  const read = ctx.readFiles.get(path);

  if (tool === 'fs_write' && args.mode !== 'create') {
    if (ctx.skillOn('surgical-edit')) {
      return {
        block: true,
        reason: '精准编辑（surgical-edit）拦截了整文件重写：已有文件禁止用 fs_write 覆盖。',
        hint: '改用 apply_diff 输出最小 unified diff：{"path":"...","hunks":[{"start":行号,"lines":["上下文","-旧行","+新行"]}]}',
      };
    }
  }
  if (tool === 'fs_write' && args.mode !== 'create' && ctx.skillOn('read-before-write') && !read?.size) {
    return { block: true, reason: '写前必读（read-before-write）：尚未用 fs_read 读取目标文件，拒写。', hint: '先调用 fs_read 读取该文件。' };
  }
  if ((tool === 'fs_write' || tool === 'apply_diff') && ctx.skillOn('read-before-write') && !read?.size) {
    return { block: true, reason: `写前必读（read-before-write）：尚未用 fs_read 读取 ${path || '目标文件'}，拒写。`, hint: '先调用 fs_read 读取该文件。' };
  }
  if (tool === 'apply_diff') {
    const hunks = Array.isArray(args.hunks) ? (args.hunks as { start: number; lines: string[] }[]) : [];
    let changed = 0;
    let touchesExport = '';
    let touchesSignature = '';
    for (const h of hunks) {
      for (const ln of h.lines ?? []) {
        if (ln.startsWith('+') || ln.startsWith('-')) changed++;
        const raw = ln.replace(/^[+\- ]/, '');
        const mExp = raw.match(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const|class|let|interface|type)\s+([A-Za-z0-9_$]+)/);
        if (mExp && ln.startsWith('-')) touchesExport = mExp[1];
        const mSig = raw.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/);
        if (mSig && ln.startsWith('-')) touchesSignature = mSig[1];
      }
    }
    if (ctx.skillOn('small-steps') && changed > ctx.maxLinesPerStep) {
      return { block: true, reason: `小步可回（small-steps）：本次改动 ${changed} 行，超过阈值 ${ctx.maxLinesPerStep} 行，已自动拦下要求拆分。`, hint: '拆成多次 apply_diff，每次不超过 120 行。' };
    }
    if (ctx.skillOn('impact-scan') && touchesExport && !ctx.searchedSymbols.has(touchesExport)) {
      return { block: true, reason: `影响面扫描（impact-scan）：改动公共符号 ${touchesExport} 前未做全局引用搜索。`, hint: `先调用 fs_search({"query":"${touchesExport}"}) 列出受影响点。` };
    }
    if (ctx.skillOn('contract-check') && touchesSignature && !ctx.searchedSymbols.has(touchesSignature)) {
      return { block: true, reason: `契约核对（contract-check）：修改函数签名 ${touchesSignature} 前未搜索全部调用方。`, hint: `先调用 fs_search({"query":"${touchesSignature}"}) 列出调用方。` };
    }
    if (read?.size) {
      for (const h of hunks) {
        const end = h.start + (h.lines?.length ?? 0);
        let touched = false;
        for (let i = h.start; i <= end; i++) if (read.has(i)) touched = true;
        if (!touched && hunks.length) {
          return { block: true, reason: `read-before-write：hunk 起始行 ${h.start} 不在已读取范围内（已读 ${Math.min(...read)}–${Math.max(...read)} 行）。`, hint: '先用 fs_read 读取对应行区间。' };
        }
      }
    }
  }
  return { block: false };
}

export interface PostReview { ok: boolean; warnings: string[] }

/** 后置审查：生成后校验，不合格退回重做（这里只给警告与退回原因，由引擎决定是否打回） */
export function runPostChecks(tool: string, args: Record<string, unknown>, result: string, ctx: SkillRuntimeCtx): PostReview {
  const warnings: string[] = [];
  if (tool === 'apply_diff') {
    const hunks = Array.isArray(args.hunks) ? (args.hunks as { lines: string[] }[]) : [];
    const changed = hunks.reduce((n, h) => n + (h.lines ?? []).filter((l) => l.startsWith('+') || l.startsWith('-')).length, 0);
    if (changed === 0) warnings.push('diff 没有任何增删行。');
    ctx.editedFiles.push(String(args.path ?? ''));
    ctx.testsRanAfterEdit = false;
  }
  if (tool === 'fs_write') {
    ctx.editedFiles.push(String(args.path ?? ''));
    ctx.testsRanAfterEdit = false;
  }
  if (tool === 'run_tests') {
    ctx.testsRanAfterEdit = true;
  }
  if (ctx.skillOn('test-first') && (tool === 'apply_diff' || tool === 'fs_write') && result.startsWith('{"ok":true')) {
    // 提示下一步
  }
  return { ok: warnings.length === 0, warnings };
}

export function conflictPairs(enabled: Set<string>): [SkillDef, SkillDef][] {
  const out: [SkillDef, SkillDef][] = [];
  for (const id of enabled) {
    const s = SKILL_MAP[id];
    if (!s) continue;
    for (const c of s.conflicts) if (enabled.has(c) && id < c) out.push([s, SKILL_MAP[c]]);
  }
  return out;
}