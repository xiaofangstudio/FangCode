// FangCode · 启动动画（v32 · 霓虹光点版）：约 6.8s
// ① 彩虹霓虹一笔 hello（发光笔尖沿笔画走）→ 整行字收成末尾的一个光点
// ② 光点变小、向上直行再走一个圆弧转弯，到达正中靠上位置
// ③ 光点快速画出霓虹线稿纸飞机（多笔 + 瞬移），随后彩色渐变直接渐显填色
// ④ 颜色渐隐变回线稿，线稿向纵深复制出一排彩虹霓虹同心线框，镜头匀速穿过 → 闪白落位主界面
import React, { useEffect, useRef } from 'react';
import { useApp } from '../core/store';

/** 一笔手写 hello（h-e-l-l-o 连笔，圆头圆角粗体） */
const HELLO_D =
  'M 36 166 C 50 122 66 68 86 32 C 102 16 118 34 110 58 C 100 84 84 132 82 168 ' +
  'C 90 140 106 104 126 100 C 142 98 146 120 138 148 C 136 160 140 166 152 164 ' +
  'C 166 160 180 142 190 126 C 198 108 212 98 224 104 C 236 110 232 128 218 132 ' +
  'C 204 136 196 148 200 160 C 206 172 226 168 242 152 C 256 138 268 122 276 108 ' +
  'C 286 76 306 40 332 22 C 350 12 356 32 344 58 C 330 90 312 132 310 160 ' +
  'C 310 172 324 170 338 156 C 350 144 360 128 368 112 C 378 80 398 42 424 22 ' +
  'C 442 12 448 32 436 58 C 422 90 404 132 402 160 C 402 172 416 170 432 156 ' +
  'C 448 142 462 124 474 110 C 482 98 500 92 516 98 C 534 108 532 136 510 154 ' +
  'C 490 170 464 174 452 160 C 440 140 462 110 496 100 C 540 88 590 96 638 122 ' +
  'C 664 134 688 136 710 122';

/** 与 AppLogo 相同的两折面纸飞机几何（viewBox 0 0 64 64） */
const WING_TOP = 'M58.9 7.1 6.2 26.5c-.62.23-.6 1.1.03 1.3l20.2 6.3L58.9 7.1Z';
const WING_KEEL = 'M59.3 8.5 27.4 35.2l4.6 18.3c.18.66 1.1.7 1.33.05L59.3 8.5Z';
const CREASE = 'M56.6 10.2 27.6 34.6';

/** 启动动画总时长（ms）；与组件内时间轴、flat.css 的收尾淡出对应 */
export const SPLASH_MS = 5640;

/** 舞台坐标系 1440×900 */
const STAGE_W = 1440;
const STAGE_H = 900;
// 垂直中线 = 450，hello / 纸飞机 / 隧道消失点全部对正画面正中心
const HELLO_T = { x: 440, y: 365, s: 0.7368 };
const PLANE_T = { cx: 720, cy: 450, s: 7.05, ox: 32.8, oy: 30.6 };

/** 红橙黄绿青蓝紫（纵深线框门颜色） */
const COLORS = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#32d6e6', '#3d8bff', '#9b5cff'];
const FIRST_Z = -300;
const STEP = 1150;
const DOOR_PX = 603;

// —— 时间轴（ms，相对组件挂载）：每段首尾交叠，无停顿、无硬切 ——
const T_WRITE0 = 100, T_WRITE1 = 1350;
const T_RET0 = 1330, T_RET1 = 1630;
const T_GO0 = 1610, T_GO1 = 1980;
const T_WING0 = 1960, T_WING1 = 2290;
const T_KEEL0 = 2290, T_KEEL1 = 2590;
const T_CREASE0 = 2590, T_CREASE1 = 2670;
const T_FILL0 = 2650, T_FILL1 = 3020;
const T_UNFILL0 = 3020, T_UNFILL1 = 3350;
const T_FAN0 = 3290, T_FAN1 = 3860;
const T_PUSH0 = 3810, T_PUSH1 = 5490;
// 泛白在只剩最后一道门时冲到顶，随后瞬时褪掉（主界面此时已开始渐显）
const T_FLASH0 = 5280, T_FLASH_PEAK = 5470, T_WHITE_HOLD = 5480, T_FLASH1 = 5630;
const PUSH_Z = 8100;
/** 镜头推镜曲线：起步略慢但不停顿，随后一路加速越来越快（0.08 线性保底 + 0.92·t³ 加速） */
function pushEase(t: number) { return 0.08 * t + 0.92 * t * t * t; }

const RAINBOW = ['#3d8bff', '#8f63ff', '#ff58a6', '#ff8a3c', '#ffd23f'];

function clamp(v: number, a = 0, b = 1) { return Math.max(a, Math.min(b, v)); }
function easeOutCubic(t: number) { return 1 - Math.pow(1 - t, 3); }
function easeInOutSine(t: number) { return -(Math.cos(Math.PI * t) - 1) / 2; }
function easeInOutQuad(t: number) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
function hex2rgb(h: string) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rainbowAt(t: number) {
  const p = clamp(t) * (RAINBOW.length - 1);
  const i = Math.min(RAINBOW.length - 2, Math.floor(p));
  const f = p - i;
  const a = hex2rgb(RAINBOW[i]); const b = hex2rgb(RAINBOW[i + 1]);
  return `rgb(${Math.round(lerp(a[0], b[0], f))},${Math.round(lerp(a[1], b[1], f))},${Math.round(lerp(a[2], b[2], f))})`;
}

function WirePlane({ className, color }: { className?: string; color: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      {/* 用双层矢量描边模拟霓虹光晕，替代昂贵的 SVG filter drop-shadow */}
      <g opacity="0.18" stroke={color} strokeLinejoin="round" strokeLinecap="round">
        <path d={WING_TOP} fill="none" strokeWidth="2.2" />
        <path d={WING_KEEL} fill="none" strokeWidth="2.2" />
        <path d={CREASE} fill="none" strokeWidth="1.4" />
      </g>
      <g stroke={color} strokeLinejoin="round" strokeLinecap="round">
        <path d={WING_TOP} fill="none" strokeWidth="1.05" />
        <path d={WING_KEEL} fill="none" strokeWidth="1.05" />
        <path d={CREASE} fill="none" strokeWidth="0.7" opacity="0.85" />
      </g>
    </svg>
  );
}

type Pt = readonly [number, number];
/** 预采样路径坐标，避免每帧调用 getPointAtLength 触发布局计算 */
function sampleLine(path: SVGPathElement, len: number, n: number, map: (x: number, y: number) => Pt): Pt[] {
  const arr: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const q = path.getPointAtLength(len * i / n);
    arr.push(map(q.x, q.y));
  }
  return arr;
}
function sampleAt(arr: Pt[], p: number): Pt {
  const u = clamp(p) * (arr.length - 1);
  const i = Math.floor(u);
  const f = u - i;
  const a = arr[i];
  const b = arr[Math.min(arr.length - 1, i + 1)];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f] as const;
}

export function SplashIntro({ dark }: { dark: boolean }) {
  const motion = useApp((s) => s.settings.motionLevel ?? 'full');
  const rootRef = useRef<HTMLDivElement>(null);
  const helloRef = useRef<SVGPathElement>(null);
  const helloGlowRef = useRef<SVGPathElement>(null);
  const wingRef = useRef<SVGPathElement>(null);
  const keelRef = useRef<SVGPathElement>(null);
  const creaseRef = useRef<SVGPathElement>(null);
  const fillTopRef = useRef<SVGPathElement>(null);
  const fillKeelRef = useRef<SVGPathElement>(null);
  const fillShadeRef = useRef<SVGPathElement>(null);
  const heroRef = useRef<SVGGElement>(null);
  const sparkRef = useRef<SVGGElement>(null);
  const rigRef = useRef<HTMLDivElement>(null);
  const doorRefs = useRef<(HTMLDivElement | null)[]>([]);
  const flashRef = useRef<HTMLDivElement>(null);

  // 启动音效：写字声（0.12s）+ 风声（1.8s 起，随光点升空一路吹到穿门结束）
  useEffect(() => {
    if (motion !== 'full') return;
    let cancelled = false;
    const write = new Audio('./audio/splash-hello.wav');
    const wind = new Audio('./audio/splash-launch.wav');
    write.preload = 'auto'; wind.preload = 'auto';
    write.volume = 0.85; wind.volume = 0.9;
    const t1 = window.setTimeout(() => { if (!cancelled) void write.play().catch(() => {}); }, 120);
    const t2 = window.setTimeout(() => { if (!cancelled) void wind.play().catch(() => {}); }, 1560);
    return () => {
      cancelled = true; window.clearTimeout(t1); window.clearTimeout(t2);
      try {
        write.pause(); wind.pause();
        write.removeAttribute('src'); wind.removeAttribute('src');
        write.load(); wind.load(); // 卸掉解码后的音频缓冲，开场结束立即释放
      } catch { /* ignore */ }
    };
  }, [motion]);

  useEffect(() => {
    if (motion !== 'full') return;
    const hello = helloRef.current, helloGlow = helloGlowRef.current;
    const wing = wingRef.current, keel = keelRef.current, crease = creaseRef.current;
    const fTop = fillTopRef.current, fKeel = fillKeelRef.current, fShade = fillShadeRef.current;
    const hero = heroRef.current, spark = sparkRef.current, rig = rigRef.current, flash = flashRef.current;
    if (!hello || !helloGlow || !wing || !keel || !crease || !fTop || !fKeel || !fShade || !hero || !spark || !rig || !flash) return;

    const hLen = hello.getTotalLength();
    const wLen = wing.getTotalLength();
    const kLen = keel.getTotalLength();
    const cLen = crease.getTotalLength();
    const hSamples = sampleLine(hello, hLen, 220, (x, y) => [HELLO_T.x + x * HELLO_T.s, HELLO_T.y + y * HELLO_T.s] as const);
    const planeMap = (x: number, y: number): Pt => [PLANE_T.cx + (x - PLANE_T.ox) * PLANE_T.s, PLANE_T.cy + (y - PLANE_T.oy) * PLANE_T.s] as const;
    const wingSamples = sampleLine(wing, wLen, 90, planeMap);
    const keelSamples = sampleLine(keel, kLen, 90, planeMap);
    const creaseSamples = sampleLine(crease, cLen, 40, planeMap);
    const hPt = (p: number): Pt => sampleAt(hSamples, p);
    const pPt = (samples: Pt[], p: number): Pt => sampleAt(samples, p);

    const hEnd = hPt(1);
    // 光点升空 → 圆弧转弯 → 落到正中纸飞机的翼尖（与舞台垂直中线 450 对齐）
    const apex = pPt(wingSamples, 0);
    const travelP0 = hEnd;
    const travelP1 = [hEnd[0], 360] as const;
    const c1 = [hEnd[0], 290] as const;
    const c2 = [apex[0] + 46, apex[1] + 6] as const;
    const travelPoint = (u: number) => {
      // 轻起步、越转越快直接甩进纸飞机首笔（收尾不带减速停驻）
      const uu = clamp(u);
      const s = uu * uu;
      if (s < 0.42) { const k = s / 0.42; return [travelP0[0], lerp(travelP0[1], travelP1[1], k)] as const; }
      const k = (s - 0.42) / 0.58;
      const a = 1 - k;
      const x = a * a * a * travelP1[0] + 3 * a * a * k * c1[0] + 3 * a * k * k * c2[0] + k * k * k * apex[0];
      const y = a * a * a * travelP1[1] + 3 * a * a * k * c1[1] + 3 * a * k * k * c2[1] + k * k * k * apex[1];
      return [x, y] as const;
    };

    const setDash = (el: SVGPathElement, gl: SVGPathElement | null, offset: number, visible: boolean) => {
      const v = String(offset);
      el.style.strokeDashoffset = v;
      if (gl) gl.style.strokeDashoffset = v;
      const o = visible ? '1' : '0';
      el.style.opacity = o; if (gl) gl.style.opacity = visible ? '0.34' : '0';
    };

    // 初始状态
    setDash(hello, helloGlow, 1, false);
    wing.style.strokeDashoffset = '1'; keel.style.strokeDashoffset = '1'; crease.style.strokeDashoffset = '1';
    wing.style.opacity = '0'; keel.style.opacity = '0'; crease.style.opacity = '0';
    fTop.style.opacity = '0'; fKeel.style.opacity = '0'; fShade.style.opacity = '0';
    spark.setAttribute('opacity', '0');
    flash.style.opacity = '0';
    doorRefs.current.forEach((d) => { if (d) { d.style.opacity = '0'; d.style.transform = `translate3d(0,0,${FIRST_Z}px)`; } });

    const t0 = performance.now();
    let raf = 0;
    let doorsDone = false;
    let rigHidden = false;
    let lastHelloHidden = true;
    let lastSparkHidden = true;
    const frame = (now: number) => {
      const t = now - t0;

      // ① hello 写字 / 收尾
      if (t < T_WRITE0) {
        if (!lastHelloHidden) { setDash(hello, helloGlow, 1, false); lastHelloHidden = true; }
      } else if (t < T_WRITE1) {
        lastHelloHidden = false;
        const p = easeInOutSine((t - T_WRITE0) / (T_WRITE1 - T_WRITE0));
        setDash(hello, helloGlow, 1 - p, true);
      } else if (t < T_RET1) {
        const p = (t - T_RET0) / (T_RET1 - T_RET0);
        setDash(hello, helloGlow, -(p * (2 - p)), true);
      } else if (!lastHelloHidden) { setDash(hello, helloGlow, -1, false); lastHelloHidden = true; }

      // ② 纸飞机线稿描边（多笔快速 + 瞬移）
      if (t >= T_WING0 && wing.style.opacity !== '1') wing.style.opacity = '1';
      if (t >= T_KEEL0 && keel.style.opacity !== '1') keel.style.opacity = '1';
      if (t >= T_CREASE0 && crease.style.opacity !== '0.85') crease.style.opacity = '0.85';
      if (t < T_WING0) { wing.style.strokeDashoffset = '1'; }
      else if (t < T_WING1) { wing.style.strokeDashoffset = String(1 - clamp((t - T_WING0) / (T_WING1 - T_WING0))); }
      else if (wing.style.strokeDashoffset !== '0') { wing.style.strokeDashoffset = '0'; }
      if (t < T_KEEL0) { keel.style.strokeDashoffset = '1'; }
      else if (t < T_KEEL1) { keel.style.strokeDashoffset = String(1 - clamp((t - T_KEEL0) / (T_KEEL1 - T_KEEL0))); }
      else if (keel.style.strokeDashoffset !== '0') { keel.style.strokeDashoffset = '0'; }
      if (t < T_CREASE0) { crease.style.strokeDashoffset = '1'; }
      else if (t < T_CREASE1) { crease.style.strokeDashoffset = String(1 - clamp((t - T_CREASE0) / (T_CREASE1 - T_CREASE0))); }
      else if (crease.style.strokeDashoffset !== '0') { crease.style.strokeDashoffset = '0'; }

      // ③ 填色：快速渐显 / 平滑渐隐（颜色直接浮现，无额外飞行物）
      let fill = 0;
      if (t >= T_FILL0 && t < T_FILL1) fill = easeOutCubic((t - T_FILL0) / (T_FILL1 - T_FILL0));
      else if (t >= T_FILL1 && t < T_UNFILL0) fill = 1;
      else if (t >= T_UNFILL0 && t < T_UNFILL1) fill = 1 - easeInOutSine((t - T_UNFILL0) / (T_UNFILL1 - T_UNFILL0));
      if (t >= T_FILL0 && t < T_UNFILL1) {
        fTop.style.opacity = String(fill);
        fKeel.style.opacity = String(fill);
        fShade.style.opacity = String(fill * 0.16);
      }

      // ④ 光点状态：只在光点可见的阶段更新
      if (t >= T_WRITE0 && t < T_CREASE1 + 130) {
        let sx = hEnd[0], sy = hEnd[1], ss = 0, sOp = 1, sw = 1;
        if (t < T_WRITE1) {
          const p = easeInOutSine((t - T_WRITE0) / (T_WRITE1 - T_WRITE0));
          const [x, y] = hPt(p); sx = x; sy = y; ss = 1; sw = p;
        } else if (t < T_GO0) {
          // 收成末尾的光点：轻微呼吸 + 收尾时变小
          const q = clamp((t - T_RET0) / (T_RET1 - T_RET0));
          ss = lerp(1, 0.84, easeInOutQuad(q)) * (1 + 0.07 * Math.sin((t - T_RET1) / 90));
          sw = 1;
        } else if (t < T_GO1) {
          const u = (t - T_GO0) / (T_GO1 - T_GO0);
          const [x, y] = travelPoint(u); sx = x; sy = y; ss = lerp(0.84, 0.64, easeOutCubic(u)); sw = 1;
        } else if (t < T_WING1) {
          const p = clamp((t - T_WING0) / (T_WING1 - T_WING0));
          const [x, y] = pPt(wingSamples, p); sx = x; sy = y; ss = 0.64; sw = 0.35 + 0.65 * p;
        } else if (t < T_KEEL1) {
          const p = clamp((t - T_KEEL0) / (T_KEEL1 - T_KEEL0));
          const [x, y] = pPt(keelSamples, p); sx = x; sy = y; ss = 0.64; sw = 0.55 + 0.45 * p;
        } else if (t < T_CREASE1) {
          const p = clamp((t - T_CREASE0) / (T_CREASE1 - T_CREASE0));
          const [x, y] = pPt(creaseSamples, p); sx = x; sy = y; ss = 0.6; sw = 0.95;
        } else {
          // 收笔后光点直接融进填色里（与填色渐显交叠，不单独停驻）
          const k = (t - T_CREASE1) / 130;
          sx = apex[0]; sy = apex[1]; ss = lerp(0.6, 0.2, k); sOp = 1 - k; sw = 1;
        }
        spark.setAttribute('transform', `translate(${sx.toFixed(2)} ${sy.toFixed(2)}) scale(${ss.toFixed(3)})`);
        spark.setAttribute('opacity', sOp.toFixed(3));
        spark.style.color = rainbowAt(sw);
      } else if (t >= T_CREASE1 + 130 && !lastSparkHidden) {
        spark.setAttribute('opacity', '0');
        lastSparkHidden = true;
      }

      // ⑤ 线稿门户：单线稿向纵深复制一排同心彩虹霓虹门（未开始复制前完全跳过，避免全程无效改样式）
      if (t >= T_FAN0 && t < T_FAN1) {
        const fan = clamp((t - T_FAN0) / (T_FAN1 - T_FAN0));
        doorRefs.current.forEach((d, i) => {
          if (!d) return;
          const local = clamp((fan * 1.0 - i * 0.055) / 0.62);
          const e = easeOutCubic(local);
          const z = FIRST_Z - i * STEP * e;
          d.style.transform = `translate3d(0,0,${z.toFixed(1)}px)`;
          d.style.opacity = String(clamp(e * 1.8));
        });
      } else if (t >= T_FAN1 && !doorsDone) {
        doorRefs.current.forEach((d, i) => {
          if (!d) return;
          d.style.transform = `translate3d(0,0,${FIRST_Z - i * STEP}px)`;
          d.style.opacity = '1';
        });
        doorsDone = true;
      }
      // hero 线稿在复制开始时快速融进第一道红门
      if (t >= T_FAN0) {
        const heroFade = 1 - clamp((t - T_FAN0) / 190);
        hero.style.opacity = String(heroFade);
      }

      // ⑥ 镜头推进：只在推进阶段写 transform
      if (t < T_PUSH0) { /* 镜头尚未推进，保持初始位置不动 */ }
      else if (t < T_FLASH_PEAK) {
        const push = clamp((t - T_PUSH0) / (T_PUSH1 - T_PUSH0));
        rig.style.transform = `translate3d(0,0,${(PUSH_Z * pushEase(push)).toFixed(1)}px)`;
      }

      // ⑦ 穿门白场：只剩最后一道门时加速泛白到 100% 白 → 瞬时褪掉
      let fl = 0;
      if (t >= T_FLASH0 && t < T_FLASH_PEAK) {
        const u = (t - T_FLASH0) / (T_FLASH_PEAK - T_FLASH0);
        fl = Math.pow(u, 2.4);
      } else if (t >= T_FLASH_PEAK && t < T_WHITE_HOLD) {
        fl = 1;
      } else if (t >= T_WHITE_HOLD && t < T_FLASH1) {
        const u = (t - T_WHITE_HOLD) / (T_FLASH1 - T_WHITE_HOLD);
        fl = Math.pow(1 - u, 3.0);
      }
      if (t >= T_FLASH0 && t < T_FLASH1) flash.style.opacity = String(fl);
      // 纯白已经完全盖住时才撤下纵深线框
      if (t >= T_FLASH_PEAK && !rigHidden) { rig.style.opacity = '0'; rigHidden = true; }

      if (t < T_FLASH1 + 20) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      // 组件卸载后 3D 门节点与合成层随之销毁；清空引用避免残留
      doorRefs.current = [];
    };
  }, [motion]);

  if (motion === 'lite') {
    return (
      <div className="splash sp sp-lite" data-ui="splash" data-sp-theme={dark ? 'dark' : 'light'} aria-hidden="true">
        <div className="sp-stage">
          <svg className="sp-ink" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} preserveAspectRatio="xMidYMid meet">
            <defs>
              <linearGradient id="spLiteGrad" x1="30" y1="0" x2="720" y2="0" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#3d8bff" /><stop offset="0.28" stopColor="#8f63ff" /><stop offset="0.52" stopColor="#ff58a6" /><stop offset="0.76" stopColor="#ff8a3c" /><stop offset="1" stopColor="#ffd23f" />
              </linearGradient>
            </defs>
            <g transform={`translate(${HELLO_T.x} ${HELLO_T.y - 60}) scale(${HELLO_T.s})`}>
              <path d={HELLO_D} pathLength={1} fill="none" stroke="url(#spLiteGrad)" strokeWidth="26" strokeLinecap="round" strokeLinejoin="round" />
            </g>
            <g transform={`translate(${PLANE_T.cx} ${PLANE_T.cy + 90}) scale(2.6) translate(${-PLANE_T.ox} ${-PLANE_T.oy})`}>
              <path d={WING_TOP} fill="#3d8bff" />
              <path d={WING_KEEL} fill="#2b78dc" />
            </g>
          </svg>
        </div>
      </div>
    );
  }

  return (
    <div className="splash sp sp-v32" data-ui="splash" data-sp-theme={dark ? 'dark' : 'light'} aria-hidden="true" ref={rootRef}>
      <div className="sp-stage">
        <div className="sp-vignette" />
        <svg className="sp-ink" viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} preserveAspectRatio="xMidYMid meet">
          <defs>
            <linearGradient id="spHelloGrad" x1="30" y1="0" x2="720" y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#3d8bff" />
              <stop offset="0.28" stopColor="#8f63ff" />
              <stop offset="0.52" stopColor="#ff58a6" />
              <stop offset="0.76" stopColor="#ff8a3c" />
              <stop offset="1" stopColor="#ffd23f" />
            </linearGradient>
            <linearGradient id="spPlaneGrad" x1="6" y1="28" x2="60" y2="14" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#3d8bff" />
              <stop offset="0.28" stopColor="#8f63ff" />
              <stop offset="0.5" stopColor="#ff58a6" />
              <stop offset="0.74" stopColor="#ff8a3c" />
              <stop offset="1" stopColor="#ffd23f" />
            </linearGradient>
            <radialGradient id="spSparkHalo" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="0.3" stopColor="#ffffff" stopOpacity="0.55" />
              <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* ① hello 霓虹一笔（底层光晕 + 亮芯） */}
          <g transform={`translate(${HELLO_T.x} ${HELLO_T.y}) scale(${HELLO_T.s})`}>
            <path ref={helloGlowRef} className="sp-hello-glow" d={HELLO_D} pathLength={1} fill="none" stroke="url(#spHelloGrad)" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round" />
            <path ref={helloRef} className="sp-hello-core" d={HELLO_D} pathLength={1} fill="none" stroke="url(#spHelloGrad)" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round" />
          </g>

          {/* ③ 纸飞机：渐变填色 + 霓虹描边（同一坐标系，描边由光点画出） */}
          <g ref={heroRef} className="sp-hero" transform={`translate(${PLANE_T.cx} ${PLANE_T.cy}) scale(${PLANE_T.s}) translate(${-PLANE_T.ox} ${-PLANE_T.oy})`}>
            <path ref={fillTopRef} className="sp-fill" d={WING_TOP} fill="url(#spPlaneGrad)" />
            <path ref={fillKeelRef} className="sp-fill" d={WING_KEEL} fill="url(#spPlaneGrad)" />
            <path ref={fillShadeRef} className="sp-fill-shade" d={WING_KEEL} fill="#0b1b33" opacity="0" />
            <path ref={wingRef} className="sp-stroke" d={WING_TOP} fill="none" stroke="url(#spPlaneGrad)" strokeWidth="1.05" strokeLinejoin="round" pathLength={1} />
            <path ref={keelRef} className="sp-stroke" d={WING_KEEL} fill="none" stroke="url(#spPlaneGrad)" strokeWidth="1.05" strokeLinejoin="round" pathLength={1} />
            <path ref={creaseRef} className="sp-stroke" d={CREASE} fill="none" stroke="url(#spPlaneGrad)" strokeWidth="0.7" strokeLinecap="round" pathLength={1} opacity="0.85" />
          </g>

          {/* ② 发光笔尖（光点） */}
          <g ref={sparkRef} className="sp-spark" opacity="0">
            <circle r="30" fill="currentColor" opacity="0.28" />
            <circle r="16" fill="url(#spSparkHalo)" />
            <circle r="5.4" fill="#ffffff" />
          </g>
        </svg>

        {/* ⑤ 纵深同心彩虹霓虹线框（由单线稿复制展开） */}
        <div className="sp-tunnel">
          <div className="sp-rig" ref={rigRef}>
            {COLORS.map((c, i) => (
              <div key={i} className="sp-door" ref={(el) => { doorRefs.current[i] = el; }} style={{ ['--glow' as string]: c }}>
                <WirePlane className="sp-door-art" color={c} />
              </div>
            ))}
          </div>
        </div>

        {/* ⑦ 穿门闪白 */}
        <div className="sp-flash" ref={flashRef} />
        <div className="sp-skip">点击任意处跳过</div>
      </div>
    </div>
  );
}