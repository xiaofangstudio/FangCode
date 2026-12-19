// FangCode · 侧边页状态（查看器标签 + 无限画布），独立持久化
import { create } from 'zustand';
import { extOfPath, IMAGE_EXT, MD_EXT, TEXT_EXT, isWebUrl, normalizeUrl, baseName } from './localfs';

export type ViewerKind = 'url' | 'text' | 'markdown' | 'image' | 'file' | 'artifact';
export interface ViewerTab { id: string; kind: ViewerKind; title: string; source: string; ext?: string; ts: number }
export type DeckMode = 'viewer' | 'canvas';
export interface CanvasItem {
  id: string; kind: 'file' | 'url' | 'image' | 'note'; title: string; source?: string; content?: string;
  x: number; y: number; ts: number;
}

const KEY = 'fangcode:workspace';
const uid = (p = '') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function kindOfSource(source: string, hintExt?: string): ViewerKind {
  const s = source.trim();
  if (isWebUrl(s)) return 'url';
  if (/^data:image\//i.test(s) || /^blob:/i.test(s)) return 'image';
  const ext = (hintExt || extOfPath(s)).toLowerCase();
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (MD_EXT.includes(ext)) return 'markdown';
  if (TEXT_EXT.includes(ext)) return 'text';
  if (!ext && !/[\\/]/.test(s)) return 'text';
  return 'file';
}

export function titleOfSource(source: string, ext?: string): string {
  const s = source.trim();
  if (isWebUrl(s)) return normalizeUrl(s).replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (/^data:/i.test(s)) return 'data-image.' + (ext || 'png');
  if (/^blob:/i.test(s)) return '预览图.' + (ext || 'png');
  return baseName(s);
}

interface WorkspaceState {
  deckOpen: boolean;
  deckMode: DeckMode;
  deckWidth: number;
  deckMaximized: boolean;
  deckPeek: boolean;
  tabs: ViewerTab[];
  activeId: string | null;
  canvasItems: CanvasItem[];
  canvasZoom: number;
  canvasPanX: number;
  canvasPanY: number;
  openViewer: (source: string, opts?: { title?: string; kind?: ViewerKind; ext?: string; switchMode?: boolean }) => string;
  openArtifact: (id: string, opts?: { title?: string }) => string;
  openCanvas: () => void;
  closeDeck: () => void;
  toggleDeck: () => void;
  setDeckMode: (m: DeckMode) => void;
  setDeckWidth: (w: number) => void;
  setDeckMaximized: (v: boolean) => void;
  toggleDeckMaximized: () => void;
  setDeckPeek: (v: boolean) => void;
  closeTab: (id: string) => void;
  setActive: (id: string | null) => void;
  addCanvas: (it: Omit<CanvasItem, 'id' | 'ts' | 'x' | 'y'> & { x?: number; y?: number }) => string;
  moveCanvas: (id: string, x: number, y: number) => void;
  updateCanvas: (id: string, patch: Partial<Pick<CanvasItem, 'title' | 'content'>>) => void;
  removeCanvas: (id: string) => void;
  clearCanvas: () => void;
  setCanvasView: (v: { zoom?: number; panX?: number; panY?: number }) => void;
}

interface Saved { deckOpen?: boolean; deckMode?: DeckMode; deckWidth?: number; tabs?: ViewerTab[]; activeId?: string | null; canvasItems?: CanvasItem[]; canvasZoom?: number; canvasPanX?: number; canvasPanY?: number }

function load(): Saved {
  try { const raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
const saved = load();

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  deckOpen: saved.deckOpen ?? false,
  deckMode: saved.deckMode ?? 'viewer',
  deckWidth: saved.deckWidth ?? 480,
  deckMaximized: false,
  deckPeek: false,
  tabs: Array.isArray(saved.tabs) ? saved.tabs : [],
  activeId: saved.activeId ?? null,
  canvasItems: Array.isArray(saved.canvasItems) ? saved.canvasItems : [],
  canvasZoom: saved.canvasZoom ?? 1,
  canvasPanX: saved.canvasPanX ?? 0,
  canvasPanY: saved.canvasPanY ?? 0,

  openViewer: (source, opts) => {
    const src = isWebUrl(source) ? normalizeUrl(source) : source.trim();
    if (!src) return '';
    const kind = opts?.kind ?? kindOfSource(src, opts?.ext);
    const existing = get().tabs.find((t) => t.source === src);
    if (existing) {
      set({ activeId: existing.id, deckOpen: true, deckMode: 'viewer' });
      return existing.id;
    }
    const tab: ViewerTab = { id: uid('vt_'), kind, title: opts?.title || titleOfSource(src, opts?.ext), source: src, ext: opts?.ext || extOfPath(src), ts: Date.now() };
    set((s) => ({ tabs: [...s.tabs, tab].slice(-24), activeId: tab.id, deckOpen: true, deckMode: 'viewer' }));
    return tab.id;
  },
  openArtifact: (id, opts) => {
    const src = 'artifact:' + id;
    const existing = get().tabs.find((t) => t.source === src);
    if (existing) { set({ activeId: existing.id, deckOpen: true, deckMode: 'viewer' }); return existing.id; }
    const tab: ViewerTab = { id: uid('vt_'), kind: 'artifact', title: opts?.title || '成果', source: src, ext: 'artifact', ts: Date.now() };
    set((s) => ({ tabs: [...s.tabs, tab].slice(-24), activeId: tab.id, deckOpen: true, deckMode: 'viewer' }));
    return tab.id;
  },
  openCanvas: () => set({ deckOpen: true, deckMode: 'canvas' }),
  closeDeck: () => set({ deckOpen: false, deckMaximized: false, deckPeek: false }),
  toggleDeck: () => set((s) => s.deckOpen ? { deckOpen: false, deckMaximized: false, deckPeek: false } : { deckOpen: true }),
  setDeckMode: (m) => set({ deckMode: m, deckOpen: true }),
  setDeckWidth: (w) => set({ deckWidth: Math.max(320, Math.min(4000, Math.round(w))) }),
  setDeckMaximized: (v) => set(v ? { deckMaximized: true, deckPeek: false } : { deckMaximized: false, deckPeek: false }),
  toggleDeckMaximized: () => set((s) => s.deckMaximized ? { deckMaximized: false, deckPeek: false } : { deckMaximized: true, deckOpen: true, deckPeek: false }),
  setDeckPeek: (v) => set({ deckPeek: v }),
  closeTab: (id) => set((s) => {
    const idx = s.tabs.findIndex((t) => t.id === id);
    const tabs = s.tabs.filter((t) => t.id !== id);
    let activeId = s.activeId;
    if (activeId === id) activeId = tabs.length ? (tabs[Math.min(idx, tabs.length - 1)]?.id ?? null) : null;
    return { tabs, activeId };
  }),
  setActive: (id) => set({ activeId: id }),
  addCanvas: (it) => {
    const s = get();
    const n = s.canvasItems.length;
    let x = it.x ?? 40 + (n % 5) * 28;
    let y = it.y ?? 40 + (n % 5) * 24;
    for (let tries = 0; tries < 16 && s.canvasItems.some((c) => Math.abs(c.x - x) < 212 && Math.abs(c.y - y) < 184); tries++) { y += 186; }
    const item: CanvasItem = { ...it, id: uid('cv_'), x, y, ts: Date.now() };
    set({ canvasItems: [...s.canvasItems, item].slice(-200) });
    return item.id;
  },
  moveCanvas: (id, x, y) => set((s) => ({ canvasItems: s.canvasItems.map((it) => it.id === id ? { ...it, x, y } : it) })),
  updateCanvas: (id, patch) => set((s) => ({ canvasItems: s.canvasItems.map((it) => it.id === id ? { ...it, ...patch } : it) })),
  removeCanvas: (id) => set((s) => ({ canvasItems: s.canvasItems.filter((it) => it.id !== id) })),
  clearCanvas: () => set({ canvasItems: [] }),
  setCanvasView: (v) => set((s) => ({
    canvasZoom: Math.max(0.35, Math.min(2, v.zoom ?? s.canvasZoom)),
    canvasPanX: v.panX ?? s.canvasPanX,
    canvasPanY: v.panY ?? s.canvasPanY,
  })),
}));

let saveTimer: number | undefined;
useWorkspace.subscribe((s) => {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      const data: Saved = {
        deckOpen: s.deckOpen, deckMode: s.deckMode, deckWidth: s.deckWidth, tabs: s.tabs, activeId: s.activeId,
        canvasItems: s.canvasItems, canvasZoom: s.canvasZoom, canvasPanX: s.canvasPanX, canvasPanY: s.canvasPanY,
      };
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch { /* 配额满时跳过 */ }
  }, 250);
});

/** 把文件路径 / 链接 / 文本片段打包成可在消息、画布、输入框之间传递的拖拽载荷 */
export interface DragPayload { kind: 'file' | 'url' | 'image' | 'note'; title: string; source?: string; content?: string }

export function setDragPayload(e: React.DragEvent | DragEvent, p: DragPayload | DragPayload[]): void {
  const dt = (e as DragEvent).dataTransfer;
  if (!dt) return;
  const arr = Array.isArray(p) ? p : [p];
  dt.setData('application/x-fangcode-item', JSON.stringify(arr[0]));
  dt.setData('text/plain', arr[0].source || arr[0].content || arr[0].title);
  dt.effectAllowed = 'copy';
}

export function readDragPayload(dt: DataTransfer | null): DragPayload | null {
  if (!dt) return null;
  const raw = dt.getData('application/x-fangcode-item');
  if (raw) { try { return JSON.parse(raw) as DragPayload; } catch { /* ignore */ } }
  const txt = dt.getData('text/plain').trim();
  if (!txt) return null;
  if (isWebUrl(txt)) return { kind: 'url', title: titleOfSource(txt), source: normalizeUrl(txt) };
  if (/^[A-Za-z]:[\\/]/.test(txt) || /^\/(Users|home|tmp|var)\//.test(txt)) {
    const ext = extOfPath(txt);
    return { kind: IMAGE_EXT.includes(ext) ? 'image' : 'file', title: baseName(txt), source: txt };
  }
  return { kind: 'note', title: txt.slice(0, 24), content: txt };
}