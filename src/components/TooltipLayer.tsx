// FangCode · 全局 Tooltip：fixed 浮层，不被导航栏/滚动容器裁剪，跟随明暗主题
import { useEffect, useRef } from 'react';

export function TooltipLayer() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cur: HTMLElement | null = null;
    let timer: number | undefined;

    const hide = () => {
      if (timer) { window.clearTimeout(timer); timer = undefined; }
      el.classList.remove('show');
      cur = null;
    };
    const place = (target: HTMLElement) => {
      const tip = target.getAttribute('data-tip');
      if (!tip) return;
      const r = target.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      el.textContent = tip;
      el.classList.add('show');
      const tw = el.offsetWidth;
      const th = el.offsetHeight;
      let top = r.top - th - 8;
      let placement = 'top';
      const canFlip = r.bottom + 8 + th <= window.innerHeight - 6;
      if ((top < 54 && canFlip) || top < 6) { top = r.bottom + 8; placement = 'bottom'; }
      if (top + th > window.innerHeight - 6) top = Math.max(6, window.innerHeight - th - 6);
      let left = r.left + r.width / 2 - tw / 2;
      left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
      el.dataset.placement = placement;
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    };
    const showFor = (target: HTMLElement) => {
      if (cur === target && el.classList.contains('show')) return;
      cur = target;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => { if (cur === target) place(target); }, 120);
    };
    const onOver = (e: MouseEvent) => {
      const t = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
      if (t) showFor(t);
      else if (cur && !cur.contains(e.target as Node)) hide();
    };
    const onOut = (e: MouseEvent) => {
      if (!cur) return;
      const to = e.relatedTarget as Node | null;
      if (to && cur.contains(to)) return;
      const next = (to as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
      if (next) showFor(next); else hide();
    };
    const onFocus = (e: FocusEvent) => {
      const t = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
      if (t) showFor(t);
    };
    const onBlur = () => hide();
    const onDown = () => hide();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };

    document.addEventListener('mouseover', onOver, true);
    document.addEventListener('mouseout', onOut, true);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('focusout', onBlur, true);
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('blur', hide);
    document.addEventListener('keydown', onKey);
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('mouseover', onOver, true);
      document.removeEventListener('mouseout', onOut, true);
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('focusout', onBlur, true);
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('blur', hide);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return <div ref={ref} className="fc-tooltip" role="tooltip" aria-hidden="true" data-ui="tooltip" />;
}