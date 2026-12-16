// FangCode · 文件卡片 / 本地图片缩略：消息里的产物、侧边页、画布共用
import React, { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { fileMeta, readImageLocal, baseName, fmtBytes, statLocal, isWebUrl } from '../core/localfs';
import { useWorkspace, setDragPayload, type DragPayload } from '../core/workspace';

/** 读取本机 / 网络 / data URL 图片，返回可直接放进 img.src 的地址 */
export function useLocalImage(src: string | undefined, watch?: unknown): { url: string | null; err: boolean } {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    setErr(false);
    if (!src) { setUrl(null); return; }
    if (/^(data:|blob:|https?:)/i.test(src)) { setUrl(src); return; }
    readImageLocal(src).then((u) => { if (alive) setUrl(u); }).catch(() => { if (alive) { setUrl(null); setErr(true); } });
    return () => { alive = false; };
  }, [src, watch]);
  return { url, err };
}

export function fileBadgeClass(pathOrExt: string): string {
  const m = fileMeta(pathOrExt);
  return `fbadge fb-${m.group}`;
}

export function FileIconBadge({ path, size = 34 }: { path: string; size?: number }) {
  const m = fileMeta(path);
  return (
    <span className={fileBadgeClass(path)} style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}>
      <Icon name={m.icon} size={Math.round(size * 0.5)} />
    </span>
  );
}

/** 消息中出现的本地路径 / 工作区文件，渲染成可点开、可拖到画布 / 输入框的文件卡 */
export function FileChip({ path, name, sub, compact = false, onRemove }: { path: string; name?: string; sub?: string; compact?: boolean; onRemove?: () => void }) {
  const openViewer = useWorkspace((s) => s.openViewer);
  const vaultVer = useWorkspace((s) => s.tabs.length);
  const meta = fileMeta(path);
  const isUrl = isWebUrl(path);
  const label = name || baseName(path);
  const img = useLocalImage(meta.group === 'image' ? path : undefined, vaultVer);
  const [sizeText, setSizeText] = useState('');
  useEffect(() => {
    if (isUrl || compact) return;
    let alive = true;
    statLocal(path).then((st) => { if (alive && st.exists && st.size) setSizeText(fmtBytes(st.size)); }).catch(() => { /* ignore */ });
    return () => { alive = false; };
  }, [path, isUrl, compact]);

  const payload: DragPayload = isUrl ? { kind: 'url', title: label, source: path } : { kind: meta.group === 'image' ? 'image' : 'file', title: label, source: path };

  return (
    <div
      className={`fchip ${compact ? 'compact' : ''}`}
      data-file-path={path}
      role="button"
      tabIndex={0}
      title={`${path}\n点击在侧边页打开 · 拖到画布或输入框`}
      draggable
      onDragStart={(e) => setDragPayload(e, payload)}
      onClick={() => openViewer(path, { title: label })}
      onKeyDown={(e) => { if (e.key === 'Enter') openViewer(path, { title: label }); }}
    >
      {img.url
        ? <img className="fchip-thumb" src={img.url} alt="" />
        : <FileIconBadge path={isUrl ? '.url' : path} size={compact ? 22 : 34} />}
      <span className="fchip-body">
        <span className="fchip-name ellipsis">{label}</span>
        <span className="fchip-sub ellipsis">{(sub ?? (isUrl ? '网页链接' : meta.label)) + (sizeText ? ` · ${sizeText}` : '')}</span>
      </span>
      {!compact && <span className="fchip-ext">{isUrl ? 'URL' : (meta.ext || 'FILE').toUpperCase()}</span>}
      {onRemove && <button className="fchip-x" onClick={(e) => { e.stopPropagation(); onRemove(); }} aria-label="移除"><Icon name="x" size={11} /></button>}
    </div>
  );
}

/** 从一段回复文本里提取可打开的文件路径（Windows 绝对路径 / file:// / 工作区文件） */
export function extractFilePaths(text: string, vaultFiles: Record<string, string>): { source: string; vault: boolean }[] {
  const out: { source: string; vault: boolean }[] = [];
  const seen = new Set<string>();
  const add = (source: string, vault: boolean) => {
    const s = source.replace(/[.,;:!?，。；：、）)】\]》]+$/g, '').trim();
    if (!s) return;
    const key = s.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ source: s, vault });
  };
  const winRe = /(?:[A-Za-z]:\\|\\\\)[^\s`"'<>|*?\r\n]+/g;
  let m: RegExpExecArray | null;
  while ((m = winRe.exec(text))) add(m[0], false);
  const fileRe = /file:\/\/\/[^\s`"'<>)\]]+/g;
  while ((m = fileRe.exec(text))) add(decodeURIComponent(m[0]).replace(/^file:\/\/\//i, ''), false);
  const tickRe = /`([^`\r\n]+)`/g;
  const vaultKeys = new Map(Object.keys(vaultFiles).map((k) => [k.toLowerCase(), k]));
  while ((m = tickRe.exec(text))) {
    const tok = m[1].trim();
    const hit = vaultKeys.get(tok.toLowerCase());
    if (hit) add(hit, true);
    else if (/^[\w@.-]+(\/[\w@.-]+)+\.[a-z0-9]{1,6}$/i.test(tok) && !tok.startsWith('http')) add(tok, true);
  }
  return out.slice(0, 8);
}