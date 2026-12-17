// FangCode · 思考状态（CC 桌面端风格：字形帧序列 + 轮换动词 + 字级扫光 + 闸值提示）
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ThinkingState } from '../core/types';
import { useApp } from '../core/store';
import { detectVendor } from '../core/catalog';
import { Icon } from './Icon';

/** CC 式星芒帧序列（镜像回环，120ms/帧，一轮 10 帧 = 1.2s） */
export const STAR_FRAMES = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];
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

/** 一行思考：Codex 风格（单行扫光文字 + 折叠）或旧版字形动画 */
export function ThinkingLive({ thinking, variant, gateSec, vendor: vendorProp }: { thinking: ThinkingState; variant: string; gateSec: number; vendor?: string }) {
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);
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
  const ratio = gateSec > 0 ? elapsed / gateSec : 0;
  const status = ratio >= 0.8 ? '快想完了' : ratio >= 0.5 ? '还在想' : '';

  if (variant === 'codex') {
    return (
      <div className="cx-think" data-ui="thinking-line">
        <div className="cx-line">
          <button className="cx-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
            <span className="cx-breathe" aria-hidden="true"><i /></span>
            <CodexShimmer />
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} sw={1.8} />
          </button>
          {elapsed >= 1 && <span className="cx-time">{Math.floor(elapsed)}s</span>}
          <span className="cx-grow" />
          {elapsed >= 2 && <span className="cx-esc">Esc 打断</span>}
        </div>
        {open && <div className="cx-body">{thinking.text.trim() || '（还没有输出思考内容）'}</div>}
      </div>
    );
  }

  return (
    <div className="think-line" data-ui="thinking-line">
      <ThinkingGlyph variant={variant} active frame={frame} />
      <ShimmerWord word={verb} />
      {status && <span className="tag warn" style={{ height: 17 }}>{status}</span>}
      <span className="think-meta">{thinking.tokens.toLocaleString('zh-CN')} token · {elapsed.toFixed(0)}s</span>
      <span className="think-esc">esc 打断</span>
    </div>
  );
}

/** 已结束（或被闸截断）的思考行：Codex 风格折叠为一行“已思考 N 秒”，点开看过程 */
export function ThinkingDone({ thinking, variant, gateSec }: { thinking: ThinkingState; variant: string; gateSec: number }) {
  const [open, setOpen] = useState(false);
  const dur = ((thinking.endedAt ?? thinking.startedAt) - thinking.startedAt) / 1000;
  const truncated = thinking.truncatedBy && thinking.truncatedBy !== 'user';
  const truncLabel = thinking.truncatedBy === 'token' ? '思考 token 闸截断' : thinking.truncatedBy === 'time' ? '思考时长闸截断' : thinking.truncatedBy === 'user' ? '被用户叫停' : '';
  void gateSec;
  const summary = thinking.summary || thinking.text.trim().slice(0, 140);
  if (!thinking.tokens && !thinking.text.trim()) return null;

  if (variant === 'codex') {
    const secs = Math.max(1, Math.round(dur));
    return (
      <div className="cx-think" data-ui="thinking-done">
        <div className="cx-line">
          <button className="cx-btn cx-done" onClick={() => setOpen(!open)} aria-expanded={open}>
            <span>已思考 {secs} 秒</span>
            {truncated && <span className="cx-trunc">{thinking.truncatedBy === 'token' ? 'token 上限' : '时长上限'}</span>}
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} sw={1.8} />
          </button>
        </div>
        {open && <div className="cx-body">{thinking.text.trim() || summary || '（没有记录到思考过程文本）'}</div>}
      </div>
    );
  }

  return (
    <div className="think" data-ui="thinking-done">
      <div className="think-line">
        <span className="think-glyph star" style={{ opacity: 0.75 }}>{truncated ? '✽' : '✻'}</span>
        <span>已思考 {thinking.tokens.toLocaleString('zh-CN')} token · {dur.toFixed(1)}s</span>
        {thinking.truncatedBy && <span className="think-trunc">{truncLabel}</span>}
        <button className="think-toggle" onClick={() => setOpen(!open)} style={{ marginLeft: 4 }}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} sw={1.8} />{open ? '收起过程' : '看摘要'}
        </button>
      </div>
      {truncated && summary && <div className="think-detail">{summary}</div>}
      {open && <div className="think-detail">{thinking.text.trim() || '（没有记录到思考过程文本）'}</div>}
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

export function useGateInfo() {
  const tier = useApp((s) => s.settings.thinkingTier);
  const timeLimit = useApp((s) => s.settings.thinkingTimeLimitSec);
  const tokenLimit = useApp((s) => s.settings.thinkingTokenLimit);
  return { tier, timeLimit, tokenLimit };
}

export const VARIANT_LABELS: { id: string; name: string; desc: string }[] = [
  { id: 'codex', name: 'Codex 扫光', desc: '单行扫光「思考中」+ 折叠成「已思考 N 秒」，Codex 桌面端同款，默认' },
  { id: 'star', name: '星芒', desc: '· ✢ ✳ ✶ ✻ ✽ 120ms 镜像回环，Claude Code 同款' },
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