// FangCode · 点阵背景：下密上疏的浅蓝点阵，鼠标靠近自动让开，点击发光并让得更开
import React, { useEffect, useRef } from 'react';
import { useApp } from '../core/store';

interface Dot { x: number; y: number; dx: number; dy: number; vx: number; vy: number; a: number; r: number }
interface Ripple { x: number; y: number; t: number }

const SPACING = 25;
const HOVER_R = 132;
const CLICK_R = 168;

export function DotField() {
  const motion = useApp((s) => s.settings.motionLevel ?? 'full');
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let W = 0, H = 0, dpr = 1;
    let dots: Dot[] = [];
    const ripples: Ripple[] = [];
    const pointer = { x: -9999, y: -9999, inside: false };
    let raf = 0;
    let last = performance.now();
    let dirty = true;
    const dark = () => document.documentElement.dataset.theme === 'dark';
    let lastDark = dark();
    let lastPx = -9999, lastPy = -9999, lastInside = false;
    const energy = () => {
      for (const d of dots) {
        if (Math.abs(d.dx) + Math.abs(d.dy) + Math.abs(d.vx) + Math.abs(d.vy) > 0.03) return true;
      }
      return false;
    };

    const build = () => {
      W = host.clientWidth; H = host.clientHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dots = [];
      dirty = true;
      const cols = Math.ceil(W / SPACING) + 1;
      const rows = Math.ceil(H / SPACING) + 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * SPACING + (r % 2 ? SPACING / 2 : 0);
          const y = r * SPACING;
          const t = y / Math.max(1, H);
          // 竖直渐变：上部彻底消失，底部最清楚
          const a = Math.pow(Math.max(0, (t - 0.3) / 0.7), 1.8) * 0.4;
          if (a <= 0.004) continue;
          dots.push({ x, y, dx: 0, dy: 0, vx: 0, vy: 0, a, r: 1.15 });
        }
      }
    };

    const ink = (alpha: number, isDark = dark()) => (isDark ? `rgba(126,198,255,${alpha})` : `rgba(84,160,240,${alpha})`);

    const draw = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      const isDark = dark();
      const ease = Math.min(1, dt / 16.67);
      ctx.clearRect(0, 0, W, H);
      const ripplesNow = ripples.filter((r) => now - r.t < 760);

      // 点击的水波纹
      for (const r of ripplesNow) {
        const age = (now - r.t) / 760;
        const rad = 12 + age * CLICK_R;
        ctx.beginPath();
        ctx.strokeStyle = ink(0.20 * (1 - age), isDark);
        ctx.lineWidth = 1.1 + (1 - age) * 1.4;
        ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (const d of dots) {
        let tx = 0, ty = 0, glow = 0;
        if (pointer.inside) {
          const ddx = d.x - pointer.x, ddy = d.y - pointer.y;
          const dist = Math.hypot(ddx, ddy);
          if (dist < HOVER_R && dist > 0.001) {
            const f = Math.pow(1 - dist / HOVER_R, 2);
            // 靠近时轻微吸附并放大发光，不再把点推开——避免光标附近出现「空洞」或点击后点突然消失
            tx += (ddx / dist) * f * 3.2;
            ty += (ddy / dist) * f * 3.2;
            glow = Math.max(glow, f * 0.55);
          }
        }
        for (const r of ripplesNow) {
          const age = (now - r.t) / 760;
          const ddx = d.x - r.x, ddy = d.y - r.y;
          const dist = Math.hypot(ddx, ddy);
          if (dist < CLICK_R && dist > 0.001) {
            const ring = 1 - Math.abs(dist - (12 + age * CLICK_R)) / (54 + 36 * age);
            const f = Math.pow(1 - dist / CLICK_R, 1.35) * (1 - age * 0.62);
            const wave = Math.max(0, ring) * (1 - age * 0.55);
            const strength = Math.max(f * 0.62, wave);
            // 关键：涟漪强度跟随该点原本的纵向透明度——顶部本来就淡的点不会被点击「点亮/放大」再突然消失
            const baseK = Math.min(1, d.a / 0.4);
            tx += (ddx / dist) * strength * 1.1 * baseK;
            ty += (ddy / dist) * strength * 1.1 * baseK;
            glow = Math.max(glow, strength * baseK);
          }
        }
        // 弹簧回位，避免抖动
        d.vx += (tx - d.dx) * 0.16 * ease;
        d.vy += (ty - d.dy) * 0.16 * ease;
        d.vx *= 0.86; d.vy *= 0.86;
        d.dx += d.vx * ease; d.dy += d.vy * ease;

        const px = d.x + d.dx, py = d.y + d.dy;
        const alpha = Math.min(0.96, (isDark ? d.a * 1.18 : d.a) + glow * 0.42);
        const rad = d.r + glow * 1.9;
        ctx.beginPath();
        ctx.fillStyle = ink(alpha, isDark);
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
        if (glow > 0.14) {
          const g = ctx.createRadialGradient(px, py, 0, px, py, 7 + glow * 14);
          g.addColorStop(0, ink(0.30 * glow, isDark));
          g.addColorStop(1, ink(0, isDark));
          ctx.beginPath();
          ctx.fillStyle = g;
          ctx.arc(px, py, 7 + glow * 14, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const loop = () => {
      const now = performance.now();
      const isDarkNow = dark();
      const ripplesNow = ripples.some((r) => now - r.t < 760);
      const pointerMoved = pointer.x !== lastPx || pointer.y !== lastPy || pointer.inside !== lastInside;
      // 画面静止（鼠标没动、无波纹、点阵已回位、主题没变）时跳过整帧绘制，避免后台空转占 GPU/CPU
      if (dirty || pointerMoved || ripplesNow || isDarkNow !== lastDark || energy()) {
        draw(now);
        dirty = false;
        lastDark = isDarkNow;
        lastPx = pointer.x; lastPy = pointer.y; lastInside = pointer.inside;
      }
      raf = requestAnimationFrame(loop);
    };

    build();
    if (motion === 'off') {
      ctx.clearRect(0, 0, W, H);
      for (const d of dots) {
        ctx.beginPath();
        ctx.fillStyle = ink(d.a);
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      const ro0 = new ResizeObserver(() => {
        build();
      });
      ro0.observe(host);
      return () => ro0.disconnect();
    }

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
      pointer.inside = pointer.x >= 0 && pointer.x <= r.width && pointer.y >= 0 && pointer.y <= r.height;
    };
    const onLeave = () => { pointer.inside = false; pointer.x = -9999; pointer.y = -9999; };
    const onDown = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (x < 0 || y < 0 || x > r.width || y > r.height) return;
      // 点在明显位于背景之上的界面元素上时不触发点阵发光；只有点在空白背景才起波纹
      const target = e.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest(
        'button, a, input, textarea, select, label, summary, [role="button"], [role="tab"], [role="menuitem"], [role="slider"], [data-ui="dot-field"],' +
        '.msg, .tool-card, .ask-card, .suggest-card, .hero-tile, .empty-core, .empty-daily, .empty-quick-head, .composer-wrap, .queue-strip, .sched-strip, .attach-row,' +
        '.topbar, .statusbar, .panel-left, .panel-right, .popover, .effort-pop, .dock-pop, .toast, .dialog, .palette, .card, .day-heat'
      )) return;
      ripples.push({ x, y, t: performance.now() });
      if (ripples.length > 6) ripples.shift();
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointerleave', onLeave);
    const ro = new ResizeObserver(() => build());
    ro.observe(host);
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerleave', onLeave);
      ro.disconnect();
    };
  }, [motion]);

  return <canvas ref={ref} className="dot-field" data-ui="dot-field" aria-hidden="true" />;
}