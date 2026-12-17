// FangCode · 本机文件 / 链接桥（桌面外壳走 Rust 命令，浏览器预览降级到工作区虚拟文件）
import { nativeInvoke, isTauri } from './native';
import { useApp } from './store';

export interface LocalStat { exists: boolean; is_dir: boolean; size: number; modified: number; name: string; ext: string }

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'ico', 'avif'];
export const MD_EXT = ['md', 'markdown', 'mdx'];
export const TEXT_EXT = ['txt', 'log', 'json', 'jsonc', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'scss', 'less', 'html', 'htm', 'vue', 'svelte', 'py', 'rs', 'go', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'rb', 'php', 'lua', 'swift', 'sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'yml', 'yaml', 'toml', 'ini', 'conf', 'cfg', 'env', 'sql', 'xml', 'csv', 'tsv', 'md', 'markdown', 'mdx', 'gitignore', 'lock'];
export const DOC_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'epub'];
export const ARCHIVE_EXT = ['zip', '7z', 'rar', 'tar', 'gz', 'xz', 'bz2'];
export const PACKAGE_EXT = ['exe', 'msi', 'msix', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'ipa', 'appimage', 'bat', 'cmd', 'ps1', 'vbs', 'reg'];
export const SCRIPT_EXT = ['py', 'js', 'ts', 'sh', 'bash', 'ps1', 'bat', 'cmd', 'vbs', 'lua', 'rb', 'pl'];
export const AV_EXT = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'mp4', 'mkv', 'mov', 'webm', 'avi'];

export function extOfPath(p: string): string {
  const clean = p.split(/[?#]/)[0];
  const base = clean.replace(/\\/g, '/').split('/').pop() ?? '';
  if (base.startsWith('.') && !base.slice(1).includes('.')) return base.slice(1).toLowerCase();
  const i = base.lastIndexOf('.');
  return i >= 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function baseName(p: string): string {
  const clean = p.split(/[?#]/)[0].replace(/\\/g, '/').replace(/\/+$/, '');
  const seg = clean.split('/').pop() ?? p;
  try { return decodeURIComponent(seg) || p; } catch { return seg || p; }
}

export function fileMeta(p: string): { ext: string; group: string; icon: string; label: string } {
  const ext = extOfPath(p);
  if (IMAGE_EXT.includes(ext)) return { ext, group: 'image', icon: 'image', label: '图片' };
  if (MD_EXT.includes(ext)) return { ext, group: 'markdown', icon: 'file-text', label: 'Markdown' };
  if (ext === 'html' || ext === 'htm') return { ext, group: 'text', icon: 'globe', label: '网页' };
  if (TEXT_EXT.includes(ext)) return { ext, group: 'text', icon: 'code', label: '代码 / 文本' };
  if (PACKAGE_EXT.includes(ext)) return { ext, group: 'package', icon: 'package', label: '安装包 / 程序' };
  if (SCRIPT_EXT.includes(ext)) return { ext, group: 'script', icon: 'terminal', label: '脚本' };
  if (ARCHIVE_EXT.includes(ext)) return { ext, group: 'archive', icon: 'box', label: '压缩包' };
  if (DOC_EXT.includes(ext)) return { ext, group: 'doc', icon: 'file-text', label: '文档' };
  if (AV_EXT.includes(ext)) return { ext, group: 'media', icon: 'play', label: '音视频' };
  return { ext, group: 'other', icon: 'file', label: ext ? ext.toUpperCase() + ' 文件' : '文件' };
}

export function isWebUrl(s: string): boolean {
  const t = s.trim();
  return /^(https?:\/\/|localhost(:\d+)?([/?#]|$)|127\.0\.0\.1(:\d+)?([/?#]|$)|0\.0\.0\.0(:\d+)?([/?#]|$)|\[::1\](:\d+)?([/?#]|$))/i.test(t);
}

export function normalizeUrl(s: string): string {
  const t = s.trim();
  if (/^https?:\/\//i.test(t)) return t;
  return 'http://' + t.replace(/^\/+/, '');
}

export function isLocalishPath(s: string): boolean {
  const t = s.trim();
  if (!t) return false;
  if (/^[A-Za-z]:[\\/]/.test(t)) return true;            // Windows 绝对路径
  if (/^\\\\[^\\]/.test(t)) return true;                   // UNC
  if (/^file:\/\//i.test(t)) return true;
  if (/^\/(Users|home|tmp|var|opt|etc|usr|mnt|Volumes)\//.test(t)) return true;
  if (/^[~.]{1,2}[\\/]/.test(t)) return true;
  return false;
}

function vaultLookup(path: string): string | undefined {
  const files = useApp.getState().vaultFiles;
  if (files[path] !== undefined) return files[path];
  const norm = path.replace(/\\/g, '/').replace(/^\.\//, '');
  if (files[norm] !== undefined) return files[norm];
  const lower = norm.toLowerCase();
  const hit = Object.keys(files).find((k) => k.toLowerCase() === lower);
  return hit ? files[hit] : undefined;
}

export async function statLocal(path: string): Promise<LocalStat> {
  if (isTauri()) {
    try { return await nativeInvoke<LocalStat>('stat_path', { path }); } catch { /* fallthrough */ }
  }
  const v = vaultLookup(path);
  if (v !== undefined) return { exists: true, is_dir: false, size: new Blob([v]).size, modified: 0, name: baseName(path), ext: extOfPath(path) };
  if (/^(https?:|data:|blob:)/i.test(path)) return { exists: true, is_dir: false, size: 0, modified: 0, name: baseName(path), ext: extOfPath(path) };
  return { exists: false, is_dir: false, size: 0, modified: 0, name: baseName(path), ext: extOfPath(path) };
}

export async function readTextLocal(path: string): Promise<string> {
  const v = vaultLookup(path);
  if (v !== undefined) return v;
  if (isTauri()) return await nativeInvoke<string>('read_text_file', { path });
  throw new Error('浏览器预览里只能读取工作区文件；本机路径请用桌面版打开');
}

export async function readImageLocal(path: string): Promise<string> {
  if (/^(data:|blob:)/i.test(path)) return path;
  if (/^https?:\/\//i.test(path)) return path;
  if (isTauri()) return await nativeInvoke<string>('read_image_file', { path });
  throw new Error('浏览器预览里无法读取本机图片；桌面版可直接预览');
}

export async function openExternal(target: string): Promise<void> {
  if (isTauri()) { await nativeInvoke('open_external', { target }); return; }
  window.open(target, '_blank', 'noopener,noreferrer');
}

export async function revealPath(path: string): Promise<void> {
  if (isTauri()) { await nativeInvoke('reveal_path', { path }); return; }
  throw new Error('仅桌面版支持在资源管理器中定位');
}

export async function pickLocalFile(): Promise<string | null> {
  if (!isTauri()) throw new Error('仅桌面版支持原生文件选择');
  return (await nativeInvoke<string | null>('pick_file')) ?? null;
}

export async function pickLocalFolder(): Promise<string | null> {
  if (!isTauri()) throw new Error('仅桌面版支持打开本地文件夹作为工作区');
  return (await nativeInvoke<string | null>('pick_folder')) ?? null;
}

export async function scanWorkspaceFolder(root: string): Promise<{ root: string; files: { path: string; content: string }[]; count: number; truncated: boolean }> {
  return await nativeInvoke('scan_workspace', { root });
}

export async function writeWorkspaceFile(root: string, path: string, content: string): Promise<string> {
  return await nativeInvoke<string>('write_workspace_file', { root, path, content });
}

/** 桌面版：把图片等二进制内容写到项目内相对路径（base64 不含 data: 前缀） */
export async function writeWorkspaceBinary(root: string, path: string, dataBase64: string): Promise<string> {
  if (!isTauri()) throw new Error('仅桌面版支持把图片写入项目文件夹（浏览器预览只保留对话产物）');
  return await nativeInvoke<string>('write_workspace_binary', { root, path, dataBase64 });
}

/** 桌面版：把内置技能（dance/sound）的脚本、参考文档与默认 BGM 释放到 <项目>/.fangcode/skills/<id>/ */
export async function extractBuiltinSkill(skill: string, root: string): Promise<{ dir: string; count: number; files: string[] }> {
  if (!isTauri()) throw new Error('仅桌面版支持释放内置技能文件（浏览器预览可用 skill_resource 读取文本资源）');
  return await nativeInvoke('extract_builtin_skill', { skill, root });
}

export async function runShellCommand(cmd: string, cwd?: string): Promise<{ code: number; stdout: string; stderr: string; cwd: string }> {
  if (!isTauri()) throw new Error('浏览器运行时禁止执行命令；桌面版可执行白名单终端命令');
  return await nativeInvoke('run_shell', { cmd, cwd: cwd || null });
}

export function fmtBytes(n: number): string {
  if (!n || n < 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(2)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}