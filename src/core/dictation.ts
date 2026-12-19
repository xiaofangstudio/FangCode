// FangCode · 语音听写插入辅助：按光标/选区原位插入，保留原有换行与后缀文本

export interface DictationAnchor {
  /** 插入点之前的原文（选区起点之前） */
  before: string;
  /** 插入点之后的原文（选区终点之后） */
  after: string;
}

export interface CaretRange { start: number; end: number }

const clampInt = (n: unknown, min: number, max: number, fallback: number): number => {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : fallback;
  return Math.max(min, Math.min(max, v));
};

/** 根据当前值与选区/光标位置生成插入锚点；无有效光标时默认落在末尾 */
export function makeDictationAnchor(value: string, start?: number | null, end?: number | null): DictationAnchor {
  const len = value.length;
  const s = clampInt(start, 0, len, len);
  const e = clampInt(end, s, len, s);
  return { before: value.slice(0, s), after: value.slice(e) };
}

/**
 * 决定本次听写的落点：
 * - 输入框正在聚焦：用实时选区；
 * - 存在非空选区：用选区；
 * - 用户此前把光标停在过某处（记住的 caret）：从那开始；
 * - 从未碰过光标：自动放到最后。
 */
export function anchorFromTextarea(
  el: HTMLTextAreaElement | null,
  value: string,
  remembered: CaretRange | null,
): DictationAnchor {
  const len = value.length;
  if (!el) {
    const c = remembered;
    return c ? makeDictationAnchor(value, c.start, c.end) : makeDictationAnchor(value, len, len);
  }
  const active = typeof document !== 'undefined' && document.activeElement === el;
  const ss = el.selectionStart ?? len;
  const se = el.selectionEnd ?? ss;
  if (active || ss !== se) return makeDictationAnchor(value, ss, se);
  if (remembered) return makeDictationAnchor(value, remembered.start, remembered.end);
  return makeDictationAnchor(value, len, len);
}

export function joinSpoken(finalText: string, partialText: string): string {
  return [finalText, partialText]
    .map((x) => String(x ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ');
}

const isWordChar = (ch: string) => /[A-Za-z0-9]/.test(ch);

/** 把识别文本插入锚点（选区被替换），仅在英文/数字相邻边界补一个空格，中文直接衔接 */
export function composeDictation(anchor: DictationAnchor, spoken: string): { text: string; caret: number } {
  const mid = String(spoken ?? '').replace(/\s+/g, ' ').trim();
  if (!mid) return { text: anchor.before + anchor.after, caret: anchor.before.length };
  const head = anchor.before;
  const tail = anchor.after;
  const lead = head && isWordChar(head[head.length - 1]) && isWordChar(mid[0]) ? ' ' : '';
  const trail = tail && isWordChar(mid[mid.length - 1]) && isWordChar(tail[0]) ? ' ' : '';
  const inserted = lead + mid + trail;
  return { text: head + inserted + tail, caret: (head + inserted).length };
}

/** Web Speech 分段重启时：把本轮已识别文本固化进锚点，下一轮继续接在后面、仍位于原后缀之前 */
export function advanceDictationAnchor(anchor: DictationAnchor, spoken: string): { anchor: DictationAnchor; caret: number } {
  const res = composeDictation(anchor, spoken);
  return { anchor: { before: res.text.slice(0, res.caret), after: res.text.slice(res.caret) }, caret: res.caret };
}