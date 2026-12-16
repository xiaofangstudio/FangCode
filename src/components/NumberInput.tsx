// FangCode · 数字拖拽输入框（禁用滑块：按住左右拖拽调值，单击直接输入）
import React, { useEffect, useRef, useState } from 'react';

export function NumberInput({ value, onChange, min = 0, max = 9999, step = 1, unit, decimals = 0, width = 78 }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; unit?: string; decimals?: number; width?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  const fmt = (v: number) => (decimals ? v.toFixed(decimals) : String(Math.round(v)));

  useEffect(() => {
    if (editing) { inputRef.current?.focus(); inputRef.current?.select(); }
  }, [editing]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (editing) return;
    drag.current = { x: e.clientX, v: value, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x;
    if (Math.abs(dx) > 3) drag.current.moved = true;
    if (drag.current.moved) {
      const mult = e.shiftKey ? 10 : 1;
      const next = clamp(drag.current.v + Math.round(dx / 3) * step * mult);
      onChange(Number(next.toFixed(decimals)));
    }
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) { setDraft(fmt(value)); setEditing(true); }
  };
  const commit = () => {
    const n = Number(draft);
    if (!Number.isNaN(n)) onChange(clamp(Number(n.toFixed(decimals))));
    setEditing(false);
  };

  if (editing) {
    return (
      <span className="num" style={{ width }}>
        <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }} />
        {unit && <span className="unit">{unit}</span>}
      </span>
    );
  }
  return (
    <span className="num" style={{ width }} title="按住左右拖拽调值，单击直接输入" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') onChange(clamp(value + step)); if (e.key === 'ArrowLeft') onChange(clamp(value - step)); }} tabIndex={0} role="spinbutton" aria-valuenow={value}>
      <span className="grow" style={{ textAlign: 'right' }}>{fmt(value)}</span>
      {unit && <span className="unit">{unit}</span>}
    </span>
  );
}