import type { ArtifactItem } from './types';

export const ARTIFACT_ID_RE = /^(?:artifact|fc-artifact):\/\/?([A-Za-z0-9_-]+)/i;

/** 解析本地链接 artifact://id / artifact:id / fc-artifact://id */
export function artifactIdFromHref(href: string): string {
  const h = String(href || '').trim();
  const m = h.match(ARTIFACT_ID_RE) || h.match(/^artifact:([A-Za-z0-9_-]+)/i);
  return m ? m[1] : '';
}

export function isArtifactHref(href: string): boolean {
  return !!artifactIdFromHref(href);
}

/** 方形图 / 大横图进入最多 3 列横排；竖图、长图单列 */
export function isGalleryTile(w: number, h: number): boolean {
  if (!w || !h || w <= 0 || h <= 0) return false;
  const ratio = w / h;
  const square = ratio >= 0.78 && ratio <= 1.28;
  const largeLandscape = ratio > 1.28 && w >= 1000;
  return square || largeLandscape;
}

export const ARTIFACT_KIND_LABEL: Record<string, string> = {
  image: '图片', video: '视频', audio: '音频', chart: '图表', html: '网页', svg: '矢量图', markdown: '文档',
  table: '表格', csv: 'CSV 表格', code: '代码', json: 'JSON', text: '文本',
};

export function artifactKindLabel(kind: string): string {
  return ARTIFACT_KIND_LABEL[kind] || kind || '产物';
}

export function artifactHint(kind: string): string {
  if (kind === 'html') return '网页展示链接 · 点击全屏加载';
  if (kind === 'svg') return '矢量图 · 点击全屏查看';
  if (kind === 'image') return '图片 · 点击全屏查看';
  if (kind === 'video') return '视频 · 点击全屏播放';
  if (kind === 'audio') return '音频 · 点击全屏播放';
  return `${artifactKindLabel(kind)} · 点击全屏查看并下载`;
}

export function artifactDownloadExt(art: ArtifactItem): string {
  const hasExt = /\.[a-z0-9]{2,6}$/i.test(art.title || '');
  if (hasExt) return '';
  if (art.mime) {
    const m = /^(video|audio)\/([a-z0-9.+-]+)/i.exec(art.mime);
    if (m) {
      const sub = m[2].toLowerCase().replace('mpeg', 'mp3').replace('quicktime', 'mov').replace('x-wav', 'wav').replace('x-m4a', 'm4a');
      return '.' + (sub.split(';')[0] || (m[1] === 'video' ? 'mp4' : 'mp3'));
    }
  }
  switch (art.kind) {
    case 'html': return '.html';
    case 'svg': return '.svg';
    case 'video': return '.mp4';
    case 'audio': return '.mp3';
    case 'markdown': return '.md';
    case 'csv': case 'table': return '.csv';
    case 'json': case 'chart': return '.json';
    case 'image': return '.png';
    default: return '.txt';
  }
}

export function safeFileName(title: string, ext: string): string {
  const base = (title || 'artifact').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'artifact';
  return /\.[a-z0-9]{2,6}$/i.test(base) ? base : `${base}.${ext}`;
}

export function resolveArtifactImage(art: ArtifactItem, images: Record<string, string>): string {
  const c = art.content || '';
  if (!c) return '';
  if (images && images[c]) return images[c];
  if (/^(data:|blob:|https?:)/i.test(c)) return c;
  return '';
}