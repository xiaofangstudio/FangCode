// FangCode · 思考状态（默认 Claude Code 桌面端 WorkingMark：三颗浅蓝点 3D 环 + 耗时 / token 状态行；旧变体仍保留）
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ThinkingState } from '../core/types';
import { useApp } from '../core/store';
import { detectVendor } from '../core/catalog';
import { Icon } from './Icon';

/** CC 式星芒帧序列（镜像回环，120ms/帧，一轮 10 帧 = 1.2s） */
export const STAR_FRAMES = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];
/** Claude Code CLI（终端）星芒帧：· ✢ ✶ ✻ ✽ ✻ ✶ ✢ ·，仅用于旧变体兼容，桌面端默认不用 */
export const CC_FRAMES = ['·', '✢', '✶', '✻', '✽', '✻', '✶', '✢', '·'];
export const STAR_INTERVAL = 120;

/** 中文动词表：60 个，走 CC 那种松弛感的语气 */
export const THINK_VERBS = [
  '推敲', '翻查', '掂量', '缕一遍', '校对', '核对', '拆解', '归档', '比对', '琢磨',
  '踱步', '翻页', '打草稿', '划线', '标重点', '找线头', '顺逻辑', '查漏', '拼图', '对表',
  '捋顺', '落笔', '探路', '收线', '挑刺', '过筛', '搭骨架', '试算', '翻旧账', '问路',
  '掂分量', '拆零件', '画草图', '对答案', '查出处', '过一遍', '打腹稿', '理脉络', '找锚点', '填空白',
  '校对中', '翻资料', '量尺寸', '配参数', '辨方向', '试走一遍', '清点', '掂量得失', '织网', '串珠',
  '过电影', '搭桥', '磨一磨', '泡一泡', '晾一晾', '琢磨中', '翻底牌', '定坐标', '拉清单', '收尾',
];

const VENDOR_VERBS: Record<string, string[]> = {
  deepseek: ['派活中', '摸鱼式思考', '分派子任务', '嚼两口白饭', '收工前想想'],
  anthropic: ['先核约束', '翻翻书', '对一遍规矩', '掂量风险', '写个提纲'],
  openai: ['查算力', '一次到位', '翻旧档', '精确推演', '点到为止'],
  doubao: ['核对参数', '查两遍', '翻手册', '确认一下', '核对中'],
  kimi: ['静读长文', '翻到第 300 页', '憋个大招', '细看', '铺开长卷'],
  zhipu: ['熬夜推演', '翻黑皮书', '对比同级', '静默执行'],
  qwen: ['补个细节', '把方案周全', '倒杯茶想想', '拉回主线'],
  google: ['看图', '再多模态一点', '辨一辨', '切个视角'],
  xai: ['直接开喷前想想', '看一眼烂代码', '劈开看看'],
};

/** 每轮固定一个动词：按思考开始时间做稳定散列，同一轮内不换词 */
function pickTurnVerb(pool: string[], seed: number): string {
  const n = Math.max(1, pool.length);
  const h = Math.abs((Math.floor(seed / 1000) * 2654435761) % n);
  return pool[h % n];
}
function fmtDur(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}
function fmtTokens(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function useTicker(ms: number, active: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setN((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [ms, active]);
}

export function ShimmerWord({ word }: { word: string }) {
  const chars = useMemo(() => Array.from(word + '…'), [word]);
  return (
    <span className="think-verb" aria-label={word}>
      {chars.map((c, i) => (
        <span key={i} className="shimmer-char" style={{ ['--i' as any]: i }}>{c}</span>
      ))}
    </span>
  );
}

/** Codex 式逐字呼吸流光：光带按字延迟在底色与前景色之间柔和过渡，无硬白块 */
export function CodexShimmer() {
  const chars = useMemo(() => Array.from('正在思考'), []);
  return (
    <span className="cx-shimmer" aria-label="正在思考">
      {chars.map((c, i) => (
        <span key={i} className="cx-shim-char" style={{ ['--i' as any]: i }}>{c}</span>
      ))}
    </span>
  );
}

/** Claude 桌面端 WorkingMark 的 think 状态数学：3 颗点 120° 分布在倾斜 3D 环上，分两段缓动旋转并前后俯仰（周期 3.6667s）
 *  参数取自 sentacraft/corner-dots（MIT）对 Claude Desktop 30fps sprite sheet 的逆向重构 */
const WM_PERIOD = 3.6667;
interface WmDot { cx: number; cy: number; r: number }

/** WorkingMark：Claude Code 桌面端活动指示器（三颗浅蓝点在 3D 环上公转俯仰，rAF 连续时间）
 *  v26：四套点动画轮换（倾斜环 / 平环 / 竖环 / 呼吸三角），交叉淡化无缝衔接，不再只有一种姿势 */
const WM_MODES = 4;
const WM_STEP = 2.7;
const WM_FADE = 0.62;
function poseTilted(t: number): WmDot[] {
  const u = (t / WM_PERIOD) % 1;
  const R = 20, d = 130, r0 = 3.35;
  const half = u < 0.5 ? 0 : 1;
  const s = (u * 2) % 1;
  const spin = 2.475 - Math.PI * 2 * (half + s - (0.383 * Math.sin(Math.PI * 2 * s)) / (Math.PI * 2));
  const bell = Math.pow(Math.sin(Math.PI * s), 2) * Math.exp(-0.5 * Math.pow((s - 0.365) / 0.182, 2));
  const alpha = (((half === 0 ? -37.37 : 32.05) * 0.9) * (0.5 + 0.5 * bell) * Math.PI) / 180;
  const sa = Math.sin(alpha), ca = Math.cos(alpha);
  return [0, 1, 2].map((k) => {
    const ph = spin + (k * Math.PI * 2) / 3;
    const X = R * Math.cos(ph);
    const Zp = R * Math.sin(ph);
    const Y = -Zp * sa;
    const Z = Zp * ca;
    const sc = d / (d - Z);
    return { cx: 24 + X * sc, cy: 24 + Y * sc, r: r0 * sc };
  });
}
/** 平环：三颗点绕正圆转，靠上下压扁给出一点 3D 俯视角 */
function poseFlat(t: number): WmDot[] {
  const sp = t * 1.55;
  const d = 150;
  return [0, 1, 2].map((k) => {
    const a = sp + (k * Math.PI * 2) / 3;
    const X = 15 * Math.cos(a);
    const Y = 7.2 * Math.sin(a);
    const Z = 9 * Math.sin(a + Math.PI / 2);
    const sc = d / (d - Z);
    return { cx: 24 + X * sc, cy: 24 + Y * sc, r: 3.15 * sc };
  });
}
/** 竖环：三颗点在一个竖直的窄环上走，像绕着球体上下巡游 */
function poseVertical(t: number): WmDot[] {
  const sp = t * 1.2;
  return [0, 1, 2].map((k) => {
    const a = sp + (k * Math.PI * 2) / 3;
    const X = 6.4 * Math.cos(a);
    const Y = 14.2 * Math.sin(a);
    return { cx: 24 + X, cy: 24 + Y, r: 2.9 + 0.6 * (1 + Math.sin(a)) / 2 };
  });
}
/** 呼吸三角：三颗点围成三角，整体缓慢开合 + 旋转 */
function poseBreathe(t: number): WmDot[] {
  const sp = t * 0.72;
  const R = 10.2 + 3.6 * Math.sin(t * 1.55);
  return [0, 1, 2].map((k) => {
    const a = sp + (k * Math.PI * 2) / 3;
    return { cx: 24 + R * Math.cos(a), cy: 24 + R * Math.sin(a), r: 3.2 };
  });
}
function wmPose(mode: number, t: number): WmDot[] {
  if (mode === 1) return poseFlat(t);
  if (mode === 2) return poseVertical(t);
  if (mode === 3) return poseBreathe(t);
  return poseTilted(t);
}

export function WorkingMark({ size = 22, active = true, className = '' }: { size?: number; active?: boolean; className?: string }) {
  const dotRefs = useRef<Array<Array<SVGCircleElement | null>>>(Array.from({ length: WM_MODES }, () => [null, null, null]));
  const groupRefs = useRef<Array<SVGGElement | null>>([]);
  const still = useMemo(() => poseTilted(0.07), []);
  useEffect(() => {
    if (!active) return;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const applyDot = (mode: number, i: number, d: WmDot) => {
      const el = dotRefs.current[mode][i];
      if (!el) return;
      el.setAttribute('cx', d.cx.toFixed(2));
      el.setAttribute('cy', d.cy.toFixed(2));
      el.setAttribute('r', d.r.toFixed(2));
    };
    const applyOp = (mode: number, op: number) => {
      const g = groupRefs.current[mode];
      if (g) g.setAttribute('opacity', op.toFixed(3));
    };
    const stillFrame = () => {
      for (let m = 0; m < WM_MODES; m++) {
        applyOp(m, m === 0 ? 1 : 0);
        if (m === 0) still.forEach((d, i) => applyDot(0, i, d));
      }
    };
    if (reduce) { stillFrame(); return; }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const motion = typeof document !== 'undefined' ? document.querySelector('.app')?.getAttribute('data-motion') : null;
      if (motion === 'off') { stillFrame(); return; }
      const sec = (now - t0) / 1000;
      const cycle = Math.floor(sec / WM_STEP);
      const local = sec - cycle * WM_STEP;
      const cur = ((cycle % WM_MODES) + WM_MODES) % WM_MODES;
      const prev = (cur + WM_MODES - 1) % WM_MODES;
      const fadeIn = Math.min(1, local / WM_FADE);
      // 入场的那一段，两组同时在跑：旧组继续走自己的时钟，新组从 0 开始，靠透明度交接
      for (let m = 0; m < WM_MODES; m++) {
        let op = 0, clock = 0;
        if (m === cur) { op = fadeIn; clock = local; } else if (m === prev && fadeIn < 1) { op = 1 - fadeIn; clock = WM_STEP + local; }
        if (op <= 0.001) { applyOp(m, 0); continue; }
        applyOp(m, op);
        const dots = wmPose(m, clock);
        dots.forEach((d, i) => applyDot(m, i, d));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, still]);
  return (
    <svg className={`wm-svg ${className}`} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" data-ui="working-mark">
      {Array.from({ length: WM_MODES }, (_, m) => (
        <g key={m} ref={(el) => { groupRefs.current[m] = el; }} opacity={m === 0 ? 1 : 0}>
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              ref={(el) => { dotRefs.current[m][i] = el; }}
              cx={(m === 0 ? still[i].cx : 24).toFixed(2)}
              cy={(m === 0 ? still[i].cy : 24).toFixed(2)}
              r={(m === 0 ? still[i].r : 3.2).toFixed(2)}
              fill="currentColor"
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

export function ThinkingGlyph({ variant, active, frame }: { variant: string; active: boolean; frame: number }) {
  if (variant === 'dots') {
    return <span className="think-glyph"><span className="dots-think"><i /><i /><i /></span></span>;
  }
  if (variant === 'wave') {
    return <span className="think-glyph"><span className="wave-think"><i /><i /><i /><i /><i /></span></span>;
  }
  if (variant === 'breath') {
    return <span className="think-glyph"><span className="breath-think" /></span>;
  }
  if (variant === 'ring') {
    return (
      <span className="think-glyph">
        <svg className="ring-think" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" /></svg>
      </span>
    );
  }
  // star：帧序列（动画关闭时仍按时间切帧，只是不做缩放过渡）
  const ch = active ? STAR_FRAMES[frame % STAR_FRAMES.length] : '✻';
  return <span className="think-glyph star" key={frame} style={{ opacity: active ? 1 : 0.7 }}>{ch}</span>;
}

/** 思考正文：展开后自动贴底跟随，用户手动上滚暂停、滚回底部恢复；历史已结束的思考从顶部读 */
function ThinkBody({ text, className = 'cx-body', followBottom = true }: { text: string; className?: string; followBottom?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const followRef = useRef(followBottom);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (followRef.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <div
      ref={ref}
      className={className}
      data-select-scope="thinking"
      data-scope-name="思考过程"
      onScroll={(e) => {
        const el = e.currentTarget;
        followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 22;
      }}
    >
      {text}
    </div>
  );
}

/** 一行思考：Codex 风格（单行扫光文字 + 折叠）或旧版字形动画；展开状态由对话区统一受控，保证同一时间只开一个框 */
export function ThinkingLive({ thinking, variant, vendor: vendorProp, open, onToggle }: { thinking: ThinkingState; variant: string; vendor?: string; open: boolean; onToggle: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), variant === 'claude' ? 60 : 200);
    return () => window.clearInterval(id);
  }, [variant]);
  const frame = Math.floor((now - thinking.startedAt) / STAR_INTERVAL);
  const verbIdx = Math.floor((now - thinking.startedAt) / 1600) % THINK_VERBS.length;
  const activeModel = useApp((s) => s.activeModel);
  const activeProviderId = useApp((s) => s.activeProviderId);
  const providers = useApp((s) => s.providers);
  const autoVendor = detectVendor(activeModel, providers.find((p) => p.id === activeProviderId)?.name ?? '', activeProviderId);
  const vendor = vendorProp || autoVendor;
  const pool = VENDOR_VERBS[vendor] ?? THINK_VERBS;
  const verb = pool[verbIdx % pool.length];
  const elapsed = Math.max(0, (now - thinking.startedAt) / 1000);

  if (variant === 'claude') {
    // Claude Code 桌面端：WorkingMark 三颗浅蓝点 3D 环 + 底部耗时 / ↓ token 状态行
    const status = `${fmtDur(elapsed)} · ↓ ${fmtTokens(thinking.tokens)} tokens`;
    return (
      <div className="cc-think" data-ui="thinking-line">
        <div className="cc-line">
          <button className="cc-btn" onClick={onToggle} aria-expanded={open} aria-label={`正在思考 ${fmtDur(elapsed)}，点击${open ? '收起' : '查看'}思考过程`}>
            <WorkingMark size={24} />
            <span className="cc-meta cc-status" data-ui="working-status">{status}</span>
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} sw={1.8} />
          </button>
          <span className="cx-grow" />
          {elapsed >= 2 && <span className="cx-esc">Esc 打断</span>}
        </div>
        {open && <ThinkBody text={thinking.text.trim() || '（还没有输出思考内容）'} />}
      </div>
    );
  }

  if (variant === 'codex') {
    return (
      <div className="cx-think" data-ui="thinking-line">
        <div className="cx-line">
          <button className="cx-btn" onClick={onToggle} aria-expanded={open}>
            <span className="cx-breathe" aria-hidden="true"><i /></span>
            <CodexShimmer />
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} sw={1.8} />
          </button>
          {elapsed >= 1 && <span className="cx-time">{fmtDur(elapsed)}</span>}
          <span className="cx-grow" />
          {elapsed >= 2 && <span className="cx-esc">Esc 打断</span>}
        </div>
        {open && <ThinkBody text={thinking.text.trim() || '（还没有输出思考内容）'} />}
      </div>
    );
  }

  return (
    <div className="think-line think-line-wrap" data-ui="thinking-line">
      <div className="think-line-main">
        <button className="think-toggle" onClick={onToggle} aria-expanded={open} style={{ padding: 0, gap: 6 }}>
          <ThinkingGlyph variant={variant} active frame={frame} />
          <ShimmerWord word={verb} />
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} sw={1.8} />
        </button>
        <span className="think-meta">{thinking.tokens.toLocaleString('zh-CN')} token · {fmtDur(elapsed)}</span>
        <span className="think-esc">esc 打断</span>
      </div>
      {open && <ThinkBody className="cx-body think-detail" text={thinking.text.trim() || '（还没有输出思考内容）'} />}
    </div>
  );
}

/** 已结束（或被闸截断）的思考行：折叠为一行“思考了 N 秒/已思考 N token”，点开看过程 */
export function ThinkingDone({ thinking, variant, open, onToggle }: { thinking: ThinkingState; variant: string; open: boolean; onToggle: () => void }) {
  const dur = ((thinking.endedAt ?? thinking.startedAt) - thinking.startedAt) / 1000;
  const truncated = thinking.truncatedBy && thinking.truncatedBy !== 'user';
  const truncLabel = thinking.truncatedBy === 'user' ? '被用户叫停' : '';
  const summary = thinking.summary || thinking.text.trim().slice(0, 140);
  if (!thinking.tokens && !thinking.text.trim()) return null;

  if (variant === 'claude') {
    return (
      <div className="cc-think cc-think-done" data-ui="thinking-done">
        <div className="cc-line">
          <button className="cc-btn cc-done" onClick={onToggle} aria-expanded={open} aria-label={`思考了 ${fmtDur(dur)}，点击${open ? '收起' : '查看'}思考过程`}>
            <span className="cc-done-text">思考了 {fmtDur(dur)}</span>
            {thinking.tokens > 0 && <span className="cc-meta">({fmtTokens(thinking.tokens)} tokens)</span>}
            {truncated && <span className="cx-trunc">{thinking.truncatedBy === 'token' ? 'token 上限' : '时长上限'}</span>}
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} sw={1.8} />
          </button>
        </div>
        {open && <ThinkBody followBottom={false} text={thinking.text.trim() || summary || '（没有记录到思考过程文本）'} />}
      </div>
    );
  }

  if (variant === 'codex') {
    return (
      <div className="cx-think" data-ui="thinking-done">
        <div className="cx-line">
          <button className="cx-btn cx-done" onClick={onToggle} aria-expanded={open}>
            <span>已思考 {fmtDur(dur)}</span>
            {truncated && <span className="cx-trunc">{thinking.truncatedBy === 'token' ? 'token 上限' : '时长上限'}</span>}
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} sw={1.8} />
          </button>
        </div>
        {open && <ThinkBody followBottom={false} text={thinking.text.trim() || summary || '（没有记录到思考过程文本）'} />}
      </div>
    );
  }

  return (
    <div className="think" data-ui="thinking-done">
      <div className="think-line">
        <span className="think-glyph star" style={{ opacity: 0.75 }}>{truncated ? '✽' : '✻'}</span>
        <span>已思考 {thinking.tokens.toLocaleString('zh-CN')} token · {fmtDur(dur)}</span>
        {thinking.truncatedBy && <span className="think-trunc">{truncLabel}</span>}
        <button className="think-toggle" onClick={onToggle} aria-expanded={open} style={{ marginLeft: 4 }}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} sw={1.8} />{open ? '收起过程' : '看摘要'}
        </button>
      </div>
      {truncated && summary && <div className="think-detail">{summary}</div>}
      {open && <ThinkBody className="think-detail" followBottom={false} text={thinking.text.trim() || '（没有记录到思考过程文本）'} />}
    </div>
  );
}

/** 动画设置预览：给设置页演示各变体用 */
export function ThinkingPreview({ variant }: { variant: string }) {
  const [t0] = useState(Date.now());
  const [, setN] = useState(0);
  useEffect(() => { const id = window.setInterval(() => setN((n) => n + 1), 120); return () => window.clearInterval(id); }, []);
  const frame = Math.floor((Date.now() - t0) / STAR_INTERVAL);
  const verb = THINK_VERBS[Math.floor((Date.now() - t0) / 1600) % THINK_VERBS.length];
  void setN;
  if (variant === 'claude') {
    return (
      <div className="cc-think cc-preview" style={{ margin: 0 }}>
        <div className="cc-line">
          <WorkingMark size={24} />
          <span className="cc-meta cc-status">12s · ↓ 688 tokens</span>
        </div>
      </div>
    );
  }
  if (variant === 'codex') {
    return (
      <div className="cx-think" style={{ margin: 0 }}>
        <div className="cx-line">
          <span className="cx-shimmer" style={{ fontSize: 13 }}>思考中</span>
          <span className="cx-time">3s</span>
        </div>
      </div>
    );
  }
  return (
    <div className="think-line" style={{ minHeight: 24 }}>
      <ThinkingGlyph variant={variant} active frame={frame} />
      <ShimmerWord word={verb} />
      <span className="think-meta">120ms/帧 · 镜像回环</span>
    </div>
  );
}

export const VARIANT_LABELS: { id: string; name: string; desc: string }[] = [
  { id: 'claude', name: 'Claude Code 桌面端', desc: '三颗浅蓝点四套走位轮换（倾斜 3D 环 / 平环 / 竖环 / 呼吸三角），2.7s 一换、0.62s 交叉淡化无缝衔接；旁列耗时与 ↓ token，完成后折叠为「思考了 Ns」；默认' },
  { id: 'codex', name: 'Codex 扫光', desc: '单行扫光「正在思考」+ 折叠成「已思考 N 秒」，Codex 桌面端同款' },
  { id: 'star', name: '星芒', desc: '· ✢ ✳ ✶ ✻ ✽ 120ms 镜像回环，逐字循环动词' },
  { id: 'dots', name: '三点脉冲', desc: '三个 5px 圆点交错，极简档 / 短任务' },
  { id: 'wave', name: '波形流动', desc: '1.5px 细线正弦相位推移，深度档长思考' },
  { id: 'breath', name: '呼吸光晕', desc: '径向渐变缩放 0.96↔1.04，4s，不限档 / 后台' },
  { id: 'ring', name: '描边进度环', desc: 'SVG stroke-dasharray 描一圈，工具执行中' },
];

export function useElapsed(startedAt?: number, active?: boolean) {
  const [, setN] = useState(0);
  const ref = useRef(startedAt);
  useEffect(() => { ref.current = startedAt; }, [startedAt]);
  useEffect(() => { if (!active) return; const id = window.setInterval(() => setN((n) => n + 1), 250); return () => window.clearInterval(id); }, [active]);
  return startedAt ? Math.max(0, (Date.now() - startedAt) / 1000) : 0;
}