import React, { useState } from 'react';
import type { ArtifactItem } from './types';
import { artifactHint, artifactIdFromHref, isArtifactHref, isGalleryTile, resolveArtifactImage } from './artifacts';

interface Props {
  text: string;
  images?: Record<string, string>;
  artifacts?: Record<string, ArtifactItem>;
  onOpenImage?: (url: string, title: string) => void;
  onOpenArtifact?: (art: ArtifactItem) => void;
}

type MediaKind = 'image' | 'video' | 'audio' | 'html';
type MediaItem = { kind: MediaKind; src: string; alt: string; art?: ArtifactItem };

function resolveSrc(src: string, images?: Record<string, string>): string {
  if (!src) return '';
  if (images && images[src]) return images[src];
  if (/^(data:|blob:|https?:)/i.test(src)) return src;
  return '';
}

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)(?:$|[?#])/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|ogg|oga|flac|aac)(?:$|[?#])/i;
const kindFromUrl = (url: string): MediaKind | '' => (VIDEO_EXT_RE.test(url) ? 'video' : AUDIO_EXT_RE.test(url) ? 'audio' : '');

function mediaUrlOf(art: ArtifactItem | undefined, src: string, images?: Record<string, string>): string {
  if (art) return resolveArtifactImage(art, images || {});
  return resolveSrc(src, images);
}

const ART_PATHS: Record<string, string> = {
  image: 'M4 5h16v14H4z M8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3 M20 15l-4.5-4.5L6 20',
  video: 'M3 6h12v12H3z M15 10l6-3v10l-6-3z',
  audio: 'M9 18V5l12-2v13 M9 9l12-2 M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  html: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M3 12h18 M12 3c2.6 2.4 4 5.4 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.4-4-9s1.4-6.6 4-9',
  chart: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2',
  svg: 'M4 20l5-14 5 9 3-5 3 10z',
  markdown: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6',
  code: 'M8 6l-5 6 5 6 M16 6l5 6-5 6',
  table: 'M3 5h18v14H3z M3 10h18 M9 5v14 M15 5v14',
  csv: 'M3 5h18v14H3z M3 10h18 M9 5v14 M15 5v14',
  json: 'M8 4c-2 0-2 2-2 4s-1 4-2 4c1 0 2 2 2 4s0 4 2 4 M16 4c2 0 2 2 2 4s1 4 2 4c-1 0-2 2-2 4s0 4-2 4',
  text: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h4',
};
const KIND_KEY: Record<string, string> = {
  chart: 'chart', html: 'html', svg: 'svg', image: 'image', video: 'video', audio: 'audio', markdown: 'markdown',
  table: 'table', csv: 'csv', code: 'code', json: 'json', text: 'text',
};

function KindGlyph({ kind, size = 16 }: { kind: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ART_PATHS[KIND_KEY[kind] || 'markdown'] || ART_PATHS.markdown} />
    </svg>
  );
}

function ArtifactLinkChip({ art, label, onOpenArtifact }: { art: ArtifactItem; label?: string; onOpenArtifact?: (art: ArtifactItem) => void }) {
  const title = label || art.title;
  return (
    <button type="button" className="md-art-link" data-kind={art.kind} data-ui="mobile-artifact-link" onClick={() => onOpenArtifact?.(art)}>
      <span className="md-art-ico"><KindGlyph kind={art.kind} /></span>
      <span className="md-art-main">
        <b>{title}</b>
        <em>{artifactHint(art.kind)}</em>
      </span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
    </button>
  );
}

/** 视频 / 音频直接内嵌播放，无外框、无标题条 */
function MediaPlayer({ kind, url, title }: { kind: 'video' | 'audio'; url: string; title?: string }) {
  if (!url) return <span className="md-img-missing">[{title || (kind === 'video' ? '视频' : '音频')} · 文件未同步]</span>;
  if (kind === 'video') {
    return (
      <video className="md-media-video" data-ui="mobile-artifact-video" src={url} controls playsInline preload="metadata" aria-label={title} />
    );
  }
  return (
    <audio className="md-media-audio" data-ui="mobile-artifact-audio" src={url} controls preload="metadata" aria-label={title} />
  );
}

/** 网页产物：内嵌预览（不可滚动、不可点），点一下全屏加载 */
function HtmlEmbed({ art, label, onOpenArtifact }: { art: ArtifactItem; label?: string; onOpenArtifact?: (art: ArtifactItem) => void }) {
  const content = art.content || '';
  if (!content) return <ArtifactLinkChip art={art} label={label} onOpenArtifact={onOpenArtifact} />;
  return (
    <button type="button" className="md-html-embed" data-ui="mobile-html-embed" onClick={() => onOpenArtifact?.(art)} aria-label={`全屏打开 ${label || art.title}`}>
      <iframe title={label || art.title} srcDoc={content} sandbox="allow-scripts allow-forms allow-modals allow-popups" tabIndex={-1} scrolling="no" />
      <span className="md-html-embed-cap"><b>{label || art.title}</b><em>点击全屏加载</em></span>
    </button>
  );
}

function Inline({ text, images, artifacts, onOpenImage, onOpenArtifact }: {
  text: string; images?: Record<string, string>; artifacts?: Record<string, ArtifactItem>;
  onOpenImage?: (url: string, title: string) => void; onOpenArtifact?: (art: ArtifactItem) => void;
}) {
  const out: React.ReactNode[] = [];
  const re = /(!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)/g;
  let last = 0; let m: RegExpExecArray | null; let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      const alt = m[2] || '图片';
      const raw = m[3];
      if (isArtifactHref(raw)) {
        const art = artifacts?.[artifactIdFromHref(raw)];
        if (!art) out.push(<span key={k++} className="md-img-missing">[{alt} · 产物未同步]</span>);
        else if (art.kind === 'image') {
          const url = resolveArtifactImage(art, images || {});
          if (url) out.push(
            <button key={k++} type="button" className="md-img-btn" onClick={() => onOpenArtifact?.(art)}>
              <img className="md-img" src={url} alt={alt} loading="lazy" decoding="async" />
            </button>,
          );
          else out.push(<span key={k++} className="md-img-missing">[{alt} · 图片未同步]</span>);
        } else if (art.kind === 'video' || art.kind === 'audio') {
          const url = mediaUrlOf(art, raw, images);
          out.push(<MediaPlayer key={k++} kind={art.kind} url={url} title={alt || art.title} />);
        } else out.push(<ArtifactLinkChip key={k++} art={art} label={alt} onOpenArtifact={onOpenArtifact} />);
      } else {
        const kind = kindFromUrl(raw);
        if (kind === 'video' || kind === 'audio') {
          const url = resolveSrc(raw, images);
          out.push(<MediaPlayer key={k++} kind={kind} url={url} title={alt} />);
        } else {
          const url = resolveSrc(raw, images);
          if (url) {
            out.push(
              <button key={k++} type="button" className="md-img-btn" onClick={() => onOpenImage?.(url, alt)}>
                <img className="md-img" src={url} alt={alt} loading="lazy" decoding="async" />
              </button>,
            );
          } else {
            out.push(<span key={k++} className="md-img-missing">[{alt} · 图片未同步]</span>);
          }
        }
      }
    } else if (m[4]) {
      const label = m[5];
      const href = m[6];
      if (isArtifactHref(href)) {
        const art = artifacts?.[artifactIdFromHref(href)];
        if (!art) out.push(<span key={k++} className="md-art-missing">{label}（产物未同步）</span>);
        else if (art.kind === 'image') {
          const url = resolveArtifactImage(art, images || {});
          if (url) out.push(
            <button key={k++} type="button" className="md-img-btn" onClick={() => onOpenArtifact?.(art)}>
              <img className="md-img" src={url} alt={label || art.title} loading="lazy" decoding="async" />
            </button>,
          );
          else out.push(<span key={k++} className="md-img-missing">[{label} · 图片未同步]</span>);
        } else if (art.kind === 'video' || art.kind === 'audio') {
          const url = mediaUrlOf(art, href, images);
          out.push(<MediaPlayer key={k++} kind={art.kind} url={url} title={label || art.title} />);
        } else out.push(<ArtifactLinkChip key={k++} art={art} label={label} onOpenArtifact={onOpenArtifact} />);
      } else {
        const kind = kindFromUrl(href);
        if (kind === 'video' || kind === 'audio') {
          const url = resolveSrc(href, images);
          out.push(<MediaPlayer key={k++} kind={kind} url={url} title={label} />);
        } else {
          out.push(<a key={k++} href={href} target="_blank" rel="noopener noreferrer">{label}</a>);
        }
      }
    } else if (m[7]) {
      out.push(<code key={k++} className="md-code">{m[8]}</code>);
    } else if (m[9]) {
      out.push(<strong key={k++}>{m[10]}</strong>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** 纯图片网格：竖图 / 长图单列，方图与大图横排最多 3 张；无边框、无底色、无标题条 */
function ImageGallery({ items, images, artifacts, onOpenImage, onOpenArtifact }: {
  items: { src: string; alt: string }[];
  images?: Record<string, string>; artifacts?: Record<string, ArtifactItem>;
  onOpenImage?: (url: string, title: string) => void; onOpenArtifact?: (art: ArtifactItem) => void;
}) {
  const [dims, setDims] = useState<Record<number, { w: number; h: number }>>({});
  const infos = items.map((it, i) => {
    const id = artifactIdFromHref(it.src);
    const art = id ? artifacts?.[id] : undefined;
    const url = art ? (art.kind === 'image' ? resolveArtifactImage(art, images || {}) : '') : resolveSrc(it.src, images);
    const d = dims[i] || (art?.width && art?.height ? { w: art.width, h: art.height } : null);
    return { it, art, url, tile: d ? isGalleryTile(d.w, d.h) : false };
  });
  const tileCount = infos.filter((x) => x.tile).length;
  const cols = items.length <= 1 ? 1 : Math.min(3, Math.max(1, tileCount));
  return (
    <div className="md-gallery" data-cols={cols} data-count={items.length} data-ui="mobile-artifact-gallery">
      {infos.map(({ it, art, url, tile }, i) => (
        <button
          key={`${i}-${it.src}`}
          type="button"
          className={`md-shot ${tile ? 'tile' : 'single'}`}
          title={art ? `${it.alt || art.title} · 点击全屏查看` : `${it.alt || '图片'} · 点击全屏查看`}
          onClick={() => {
            if (art) onOpenArtifact?.(art);
            else if (url) onOpenImage?.(url, it.alt || '图片');
          }}
        >
          {url ? (
            <img
              src={url}
              alt={it.alt || art?.title || ''}
              loading="lazy"
              decoding="async"
              onLoad={(e) => {
                const w = e.currentTarget.naturalWidth; const h = e.currentTarget.naturalHeight;
                setDims((prev) => (prev[i]?.w === w && prev[i]?.h === h ? prev : { ...prev, [i]: { w, h } }));
              }}
            />
          ) : <span className="md-img-missing">[{it.alt || art?.title || '图片'} · 图片未同步]</span>}
        </button>
      ))}
    </div>
  );
}

const IMG_LINE_RE = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const LINK_LINE_RE = /^\s*\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;

export const Markdown = React.memo(function Markdown({ text, images, artifacts, onOpenImage, onOpenArtifact }: Props) {
  const src = String(text ?? '').replace(/\r\n/g, '\n');
  if (!src.trim()) return null;
  const blocks: React.ReactNode[] = [];
  const inlineProps = { images, artifacts, onOpenImage, onOpenArtifact };
  const parseMediaLine = (line: string): MediaItem | null => {
    const img = line.match(IMG_LINE_RE);
    const ln = img ? null : line.match(LINK_LINE_RE);
    const raw = img ? img[2] : ln ? ln[2] : '';
    if (!raw) return null;
    const alt = img ? img[1] : ln ? ln[1] : '';
    const art = isArtifactHref(raw) ? artifacts?.[artifactIdFromHref(raw)] : undefined;
    const artKind = art && ['image', 'video', 'audio', 'html'].includes(art.kind) ? (art.kind as MediaKind) : '';
    const urlKind = kindFromUrl(raw);
    if (img) {
      if (artKind) return { kind: artKind, src: raw, alt, art };
      return { kind: urlKind || 'image', src: raw, alt, art };
    }
    // 链接形式：[标题](artifact://… 或 视频/音频直链) 独立成行时直接内嵌
    if (artKind === 'image') return { kind: 'image', src: raw, alt, art };
    if (artKind === 'video' || artKind === 'audio' || artKind === 'html') return { kind: artKind, src: raw, alt, art };
    if (urlKind) return { kind: urlKind, src: raw, alt, art };
    return null;
  };
  const renderMediaBlock = (item: MediaItem, key: string): React.ReactNode => {
    if (item.kind === 'html') {
      return item.art ? <HtmlEmbed key={key} art={item.art} label={item.alt} onOpenArtifact={onOpenArtifact} />
        : <span key={key} className="md-img-missing">[{item.alt || '网页'} · 产物未同步]</span>;
    }
    if (item.kind === 'video' || item.kind === 'audio') {
      return (
        <div key={key} className={`md-media md-media-${item.kind}`}>
          <MediaPlayer kind={item.kind} url={mediaUrlOf(item.art, item.src, images)} title={item.alt || item.art?.title} />
        </div>
      );
    }
    return null;
  };
  const fence = /```([^\n`]*)\n([\s\S]*?)```/g;
  let last = 0; let m: RegExpExecArray | null; let k = 0;
  const renderPlain = (chunk: string) => {
    const lines = chunk.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      const media = parseMediaLine(line);
      if (media) {
        if (media.kind === 'image') {
          const items: { src: string; alt: string }[] = [{ src: media.src, alt: media.alt }];
          // 连续图片之间即使有空行也归入同一图组，方图/大图才能横排（每排最多 3 张）
          let j = i + 1; let end = i + 1;
          while (j < lines.length) {
            if (!lines[j].trim()) { j++; continue; }
            const next = parseMediaLine(lines[j]);
            if (!next || next.kind !== 'image') break;
            items.push({ src: next.src, alt: next.alt }); end = j + 1; j++;
          }
          blocks.push(<ImageGallery key={`g${k++}`} items={items} images={images} artifacts={artifacts} onOpenImage={onOpenImage} onOpenArtifact={onOpenArtifact} />);
          i = end;
          continue;
        }
        blocks.push(renderMediaBlock(media, `m${k++}`));
        i++;
        continue;
      }
      if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.、)]\s+/.test(line)) {
        const items: React.ReactNode[] = [];
        while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+[.、)]\s+/.test(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i])))) {
          const s = lines[i].trim();
          if (/^\s*[-*+]\s+/.test(s)) items.push(<li key={items.length}><Inline text={s.replace(/^\s*[-*+]\s+/, '')} {...inlineProps} /></li>);
          else if (/^\s*\d+[.、)]\s+/.test(s)) items.push(<li key={items.length}><Inline text={s.replace(/^\s*\d+[.、)]\s+/, '')} {...inlineProps} /></li>);
          i++;
        }
        blocks.push(<ul key={`l${k++}`} className="md-list">{items}</ul>);
        continue;
      }
      const h = line.match(/^(#{1,4})\s+(.+)$/);
      if (h) {
        const level = h[1].length;
        blocks.push(<div key={`h${k++}`} className={`md-h md-h${level}`}><Inline text={h[2]} {...inlineProps} /></div>);
        i++; continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const q: string[] = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        blocks.push(<blockquote key={`q${k++}`} className="md-quote"><Inline text={q.join('\n')} {...inlineProps} /></blockquote>);
        continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { blocks.push(<hr key={`r${k++}`} className="md-hr" />); i++; continue; }
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^```/.test(lines[i]) && !parseMediaLine(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+[.、)]\s+/.test(lines[i]) && !/^#{1,4}\s+/.test(lines[i]) && !/^\s*>\s?/.test(lines[i])) {
        para.push(lines[i]); i++;
      }
      if (para.length) blocks.push(<p key={`p${k++}`} className="md-p"><Inline text={para.join('\n')} {...inlineProps} /></p>);
    }
  };
  while ((m = fence.exec(src))) {
    if (m.index > last) renderPlain(src.slice(last, m.index));
    const lang = (m[1] || '').trim();
    blocks.push(
      <div key={`c${k++}`} className="md-pre-wrap">
        {lang && <span className="md-lang">{lang}</span>}
        <pre className="md-pre"><code>{m[2].replace(/\n$/, '')}</code></pre>
      </div>,
    );
    last = fence.lastIndex;
  }
  if (last < src.length) renderPlain(src.slice(last));
  return <div className="md"><>{blocks}</></div>;
});