// FangCode · 文件拖入与附件（全类型收录，可执行文件只做静态读取、永不自动运行）
import type { Attachment } from './types';
import { uid } from './store';

const TEXT_EXT = ['txt', 'md', 'json', 'yaml', 'yml', 'toml', 'xml', 'csv', 'log', 'js', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'css', 'scss', 'html', 'vue', 'svelte', 'sql', 'sh', 'bat', 'cmd', 'ps1', 'vbs', 'reg', 'env', 'ini', 'conf', 'gitignore'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'ico'];
const AV_EXT = ['mp3', 'wav', 'flac', 'ogg', 'mp4', 'mkv', 'mov', 'webm', 'avi'];
const DOC_EXT = ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'];
const ARCHIVE_EXT = ['zip', '7z', 'rar', 'tar', 'gz'];
const EXEC_EXT = ['exe', 'msi', 'bat', 'cmd', 'ps1', 'sh', 'vbs', 'reg', 'py', 'js'];
const FONT_EXT = ['ttf', 'otf', 'woff', 'woff2'];
const DB_EXT = ['db', 'sqlite', 'sqlite3'];
const BIN_EXT = ['bin', 'dat'];

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function kindOf(ext: string): string {
  if (TEXT_EXT.includes(ext)) return '文本 / 代码';
  if (IMAGE_EXT.includes(ext)) return '图片';
  if (AV_EXT.includes(ext)) return '音视频';
  if (DOC_EXT.includes(ext)) return '文档';
  if (ARCHIVE_EXT.includes(ext)) return '压缩包';
  if (EXEC_EXT.includes(ext)) return '可执行与脚本';
  if (FONT_EXT.includes(ext)) return '字体';
  if (DB_EXT.includes(ext)) return '数据库';
  if (BIN_EXT.includes(ext)) return '二进制';
  return '其他';
}

const MAX_FILE = 1024 * 1024 * 1024; // 1GB

export interface AttachResult { items: Attachment[]; errors: string[] }

export async function ingestFiles(files: File[], currentCount: number, opts: { maxCount: number; maxTotalGB: number; textMaxMB: number }): Promise<AttachResult> {
  const items: Attachment[] = [];
  const errors: string[] = [];
  let count = currentCount;
  let totalBytes = 0;
  for (const f of files) {
    if (f.size > MAX_FILE) { errors.push(`「${f.name}」${(f.size / 1073741824).toFixed(2)} GB 超过单文件 1GB 上限，已拒绝：建议先裁剪或压缩。`); continue; }
    if (count >= opts.maxCount) { errors.push(`附件数量已达上限 ${opts.maxCount} 个，「${f.name}」未加入。`); continue; }
    totalBytes += f.size;
    if (totalBytes > opts.maxTotalGB * 1073741824) { errors.push(`单次附件总量超过 ${opts.maxTotalGB} GB，「${f.name}」未加入。`); continue; }
    const ext = extOf(f.name);
    const kind = kindOf(ext);
    const executable = EXEC_EXT.includes(ext) && !['js', 'py', 'sh'].includes(ext) || ['exe', 'msi', 'bat', 'cmd', 'ps1', 'vbs', 'reg'].includes(ext);
    const att: Attachment = { id: uid('at_'), name: f.name, size: f.size, kind, ext, executable, warning: executable ? '可执行文件，未运行' : undefined };
    try {
      if (TEXT_EXT.includes(ext)) {
        const limit = opts.textMaxMB * 1024 * 1024;
        if (f.size <= limit) { att.content = (await f.slice(0, Math.min(f.size, 256 * 1024)).text()); att.summary = f.size > 256 * 1024 ? `大于 256KB，已读取前 256KB 作为索引样本（共 ${(f.size / 1024).toFixed(0)}KB）` : `文本已读入（${f.size} 字节）`; }
        else { att.summary = `文本超过 ${opts.textMaxMB}MB 上限，仅登记路径与大小`; }
      } else if (IMAGE_EXT.includes(ext)) {
        const url = URL.createObjectURL(f);
        att.preview = url;
        att.summary = `图片 ${(f.size / 1024).toFixed(1)}KB，送入前会压缩到长边 ≤2048`;
      } else if (AV_EXT.includes(ext)) {
        att.summary = `音视频 ${(f.size / 1048576).toFixed(1)}MB：只送入元数据与抽帧/频谱，不传整段`;
      } else if (DOC_EXT.includes(ext) || ARCHIVE_EXT.includes(ext)) {
        att.summary = `${kind}：已登记，可按需解压/提取成员`;
      } else if (FONT_EXT.includes(ext) || DB_EXT.includes(ext) || BIN_EXT.includes(ext)) {
        const buf = new Uint8Array(await f.slice(0, 16).arrayBuffer());
        att.summary = `只读元数据与前 4KB 十六进制：${Array.from(buf.slice(0, 16)).map((b) => b.toString(16).padStart(2, '0')).join(' ')}`;
      } else {
        att.summary = `${kind}：已登记`;
      }
    } catch { att.summary = '读取受限，仅登记名称与大小'; }
    items.push(att);
    count++;
  }
  return { items, errors };
}
// ---------- 本机路径 / 画布卡片 → 附件 ----------
import { fileMeta, statLocal, readTextLocal, readImageLocal, baseName } from './localfs';
import type { DragPayload } from './workspace';

const RUN_EXT = ['exe', 'msi', 'msix', 'bat', 'cmd', 'ps1', 'vbs', 'reg'];

export async function attachFromPath(path: string): Promise<Attachment> {
  const meta = fileMeta(path);
  const st = await statLocal(path);
  const att: Attachment = { id: uid('at_'), name: st.name || baseName(path), size: st.size || 0, kind: meta.label, ext: meta.ext, path };
  if (!st.exists) { att.summary = '路径不存在或无法访问'; att.warning = '未找到'; return att; }
  if (meta.group === 'image') {
    try { att.preview = await readImageLocal(path); att.summary = `图片 ${(st.size / 1024).toFixed(1)}KB`; } catch { att.summary = '图片（预览不可用）'; }
  } else if (meta.group === 'text' || meta.group === 'markdown') {
    try { const t = await readTextLocal(path); att.content = t.slice(0, 256 * 1024); att.summary = `文本 ${(st.size / 1024).toFixed(1)}KB`; } catch { att.summary = '文本（读取受限）'; }
  } else if (meta.group === 'package' || meta.group === 'script') {
    att.executable = RUN_EXT.includes(meta.ext);
    if (att.executable) att.warning = '可执行文件，未运行';
    att.summary = `${meta.label} · ${(st.size / 1024).toFixed(1)}KB`;
  } else if (meta.group === 'archive' || meta.group === 'doc') {
    att.summary = `${meta.label} · ${(st.size / 1024).toFixed(1)}KB`;
  } else {
    att.summary = `${meta.label} · ${(st.size / 1024).toFixed(1)}KB`;
  }
  return att;
}

export async function attachFromDragPayload(p: DragPayload): Promise<Attachment> {
  if ((p.kind === 'file' || p.kind === 'image') && p.source) {
    const src = p.source;
    if (/^(data:|blob:|https?:)/i.test(src)) {
      const isImg = p.kind === 'image' || src.startsWith('data:image');
      const title = p.title || (isImg ? '图片' : '文件');
      return {
        id: uid('at_'), name: title, size: 0, kind: isImg ? '图片' : '文件',
        ext: extOf(title) || (isImg ? 'png' : ''), preview: isImg ? src : undefined,
        summary: isImg ? '图片' : src, path: src,
      };
    }
    const att = await attachFromPath(src);
    if (p.title) att.name = p.title;
    return att;
  }
  if (p.kind === 'url' && p.source) {
    return { id: uid('at_'), name: p.title || p.source, size: 0, kind: '链接', ext: 'url', content: p.source, summary: p.source, path: p.source };
  }
  const content = p.content ?? '';
  return { id: uid('at_'), name: p.title || '便签', size: new Blob([content]).size, kind: '文本', ext: 'txt', content, summary: `文本 ${content.length} 字`, path: p.source };
}
