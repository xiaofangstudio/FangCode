// FangCode · 对话内本地产物链接：图片按单列 / 最多三列横排展示，HTML 等以成品卡片打开右侧栏
import React, { useState } from 'react';
import { useApp, type ArtifactItem } from '../core/store';
import { artifactIdFromHref, artifactKindLabel, isArtifactHref, isGalleryTile } from '../core/artifacts';
import { useWorkspace } from '../core/workspace';
import { useLocalImage } from './FileChip';
import { Icon } from './Icon';

const KIND_ICON: Record<string, string> = {
  chart: 'chart', html: 'globe', svg: 'pen', image: 'image', video: 'play', audio: 'music', markdown: 'file-text',
  table: 'columns', csv: 'columns', code: 'code', json: 'code', text: 'file-text',
};
const KIND_HINT: Record<string, string> = {
  chart: '图表 · 点击在右侧栏查看',
  html: '网页展示链接 · 点击在右侧栏打开',
  svg: '矢量图 · 点击在右侧栏查看',
  markdown: '文档 · 点击在右侧栏查看',
  table: '表格 · 点击在右侧栏查看',
  csv: 'CSV 表格 · 点击在右侧栏查看',
};

function openArtifact(art: ArtifactItem): void {
  try { useWorkspace.getState().openArtifact(art.id, { title: art.title }); } catch { /* ignore */ }
}

function ArtifactInlineImage({ href, alt, onDims }: { href: string; alt?: string; onDims?: (w: number, h: number) => void }) {
  const id = artifactIdFromHref(href);
  const art = useApp((s) => (id ? s.artifacts.find((a) => a.id === id) : undefined));
  const raw = art ? (art.content || '') : href;
  const { url, err } = useLocalImage(raw);
  const handleClick = () => {
    if (art) openArtifact(art);
    else useWorkspace.getState().openViewer(href, { title: alt || undefined });
  };
  if (err) return <span className="md-img-err">{alt || '图片'}（无法预览）</span>;
  if (!url) return <span className="md-img-err">加载图片…</span>;
  return (
    <img
      className="md-img"
      src={url}
      alt={alt || ''}
      draggable
      title={art ? `${alt || art.title} · 点击在右侧栏查看` : (alt ? `${alt} · 点击在侧边页查看` : '点击在侧边页查看')}
      onClick={handleClick}
      onLoad={(e) => onDims?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
      onDragStart={(e) => {
        const item = art ? { kind: 'image', title: art.title, source: art.content || href } : { kind: 'image', title: alt || href.split('/').pop() || '图片', source: href };
        e.dataTransfer.setData('application/x-fangcode-item', JSON.stringify(item));
        e.dataTransfer.setData('text/plain', raw);
        e.dataTransfer.effectAllowed = 'copy';
      }}
    />
  );
}

/** 视频 / 音频直接内嵌播放，无外框、无标题条 */
function ArtifactInlineMedia({ art, title }: { art: ArtifactItem; title?: string }) {
  const { url, err } = useLocalImage(art.content || '');
  if (err) return <span className="md-img-err">{title || art.title}（无法播放）</span>;
  if (!url) return <span className="md-img-err">加载媒体…</span>;
  if (art.kind === 'audio') return <audio className="md-media-audio" data-ui="artifact-inline-media" src={url} controls preload="metadata" aria-label={title || art.title} />;
  return <video className="md-media-video" data-ui="artifact-inline-media" src={url} controls preload="metadata" playsInline aria-label={title || art.title} />;
}

/** 行内本地产物链接：图片直接显示为图片；视频 / 音频内嵌播放；HTML / 图表 / 文档等显示可点击的成品卡片 */
export function ArtifactLink({ href, label }: { href: string; label?: string }) {
  const id = artifactIdFromHref(href);
  const art = useApp((s) => (id ? s.artifacts.find((a) => a.id === id) : undefined));
  if (!art) return <span className="md-art-missing">{label || '产物'}（产物不存在或未同步）</span>;
  if (art.kind === 'image') return <ArtifactInlineImage href={href} alt={label || art.title} />;
  if (art.kind === 'video' || art.kind === 'audio') return <ArtifactInlineMedia art={art} title={label || art.title} />;
  const title = label || art.title;
  const hint = KIND_HINT[art.kind] || `${artifactKindLabel(art.kind)} · 点击在右侧栏查看`;
  return (
    <button type="button" className="md-art-link" data-kind={art.kind} data-ui="artifact-local-link" title={`${art.title}\n${hint}`} onClick={() => openArtifact(art)}>
      <span className="md-art-ico"><Icon name={KIND_ICON[art.kind] || 'box'} size={17} /></span>
      <span className="md-art-main">
        <b className="ellipsis">{title}</b>
        <em className="ellipsis">{hint}</em>
      </span>
      <span className="md-art-go">打开<Icon name="chevron-right" size={13} /></span>
    </button>
  );
}

type GalleryItem = { src: string; alt: string };

function GalleryShot({ item, index, art, onOpen, onDims }: {
  item: GalleryItem; index: number; art?: ArtifactItem;
  onOpen: (item: GalleryItem, art?: ArtifactItem) => void;
  onDims: (index: number, w: number, h: number) => void;
}) {
  const raw = art ? (art.content || '') : item.src;
  const { url, err } = useLocalImage(raw);
  return (
    <button
      type="button"
      className="md-shot"
      data-ui="artifact-inline-image"
      title={art ? `${item.alt || art.title} · 点击在右侧栏查看` : `${item.alt || '图片'} · 点击在侧边页查看`}
      onClick={() => onOpen(item, art)}
    >
      {err ? <span className="md-img-err">{item.alt || '图片'}（无法预览）</span>
        : url ? <img src={url} alt={item.alt || art?.title || ''} loading="lazy" decoding="async" onLoad={(e) => onDims(index, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />
          : <span className="md-shot-loading">加载图片…</span>}
    </button>
  );
}

/** 连续图片行合并为一个图组：竖图 / 长图单列，方图与大图横排，每排最多 3 张 */
export function ArtifactGallery({ items }: { items: GalleryItem[] }) {
  const artifacts = useApp((s) => s.artifacts);
  const [dims, setDims] = useState<Record<number, { w: number; h: number }>>({});
  const infos = items.map((item, i) => {
    const id = artifactIdFromHref(item.src);
    const art = id ? artifacts.find((a) => a.id === id) : undefined;
    const d = dims[i] || (art?.width && art?.height ? { w: art.width, h: art.height } : null);
    return { item, art, tile: d ? isGalleryTile(d.w, d.h) : false };
  });
  const tileCount = infos.filter((x) => x.tile).length;
  const cols = items.length <= 1 ? 1 : Math.min(3, Math.max(1, tileCount));
  const report = (i: number, w: number, h: number) => {
    setDims((prev) => (prev[i]?.w === w && prev[i]?.h === h ? prev : { ...prev, [i]: { w, h } }));
  };
  const open = (item: GalleryItem, art?: ArtifactItem) => {
    if (art) openArtifact(art);
    else useWorkspace.getState().openViewer(item.src, { title: item.alt || undefined });
  };
  return (
    <div className="md-gallery" data-cols={cols} data-count={items.length} data-ui="artifact-gallery">
      {infos.map(({ item, art, tile }, i) => (
        <div key={`${i}-${item.src}`} className={`md-shot-cell${tile ? ' tile' : ' single'}`}>
          <GalleryShot item={item} index={i} art={art} onOpen={open} onDims={report} />
        </div>
      ))}
    </div>
  );
}

export { ArtifactInlineImage, isArtifactHref };