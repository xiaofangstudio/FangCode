// FangCode · 区域化选择 / 复制
// 目标：Ctrl+A、右键「全选」「全选并复制」只作用于当前文本区域（思考过程 / 代码块 / 单条消息 / 整段对话），
// 不再把顶栏、侧边栏、输入坞等整个界面一起选进去。

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-native-select]';
let lastScope: HTMLElement | null = null;
let menuEl: HTMLDivElement | null = null;

function scopeOf(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return (el?.closest?.('[data-select-scope]') as HTMLElement | null) ?? null;
}

function isEditable(el: Element | null): boolean {
  return !!el?.closest?.(EDITABLE);
}

function currentScope(e?: Event): HTMLElement | null {
  const sel = window.getSelection();
  const anchor = sel && sel.rangeCount ? sel.anchorNode : null;
  const fromAnchor = scopeOf(anchor);
  if (fromAnchor) return fromAnchor;
  const target = (e?.target as Element | null) ?? document.activeElement;
  const fromTarget = scopeOf(target);
  if (fromTarget) return fromTarget;
  if (lastScope && document.contains(lastScope)) return lastScope;
  return document.querySelector('[data-select-scope="chat"]') as HTMLElement | null;
}

function scopeName(scope: HTMLElement): string {
  return scope.dataset.scopeName || scope.dataset.selectScope || '文本';
}

function cleanChatText(scope: HTMLElement): string {
  const blocks: string[] = [];
  scope.querySelectorAll('.msg, .xf-msg').forEach((msg) => {
    const isXf = msg.classList.contains('xf-msg');
    const isUser = isXf ? msg.classList.contains('user') : msg.classList.contains('msg-user');
    if (isUser) {
      const t = ((msg.querySelector(isXf ? '.xf-bubble' : '.bubble') as HTMLElement | null)?.innerText || '').trim();
      if (t) blocks.push(`你：\n${t}`);
      return;
    }
    const parts: string[] = [];
    msg.querySelectorAll('.cx-body, .think-detail').forEach((node) => {
      const t = ((node as HTMLElement).innerText || '').trim();
      if (t) parts.push(`〔思考〕\n${t}`);
    });
    const body = msg.querySelector('.bubble, .xf-bubble') as HTMLElement | null;
    if (body) {
      const t = (body.innerText || '').trim();
      if (t) parts.push(t);
    }
    if (parts.length) blocks.push(`${isXf ? '小方' : 'FangCode'}：\n${parts.join('\n\n')}`);
  });
  return blocks.join('\n\n\n').trim();
}

function cleanScopeText(scope: HTMLElement): string {
  const kind = scope.dataset.selectScope;
  if (kind === 'chat') return cleanChatText(scope);
  if (kind === 'code') {
    const code = scope.querySelector('code') as HTMLElement | null;
    return ((code || scope).innerText || scope.textContent || '').trim();
  }
  return (scope.innerText || scope.textContent || '').trim();
}

function selectScope(scope: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(scope);
  const sel = window.getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  sel.addRange(range);
  lastScope = scope;
}

async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }
}

function selectedTextIn(scope: HTMLElement): string {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return '';
  const range = sel.getRangeAt(0);
  if (!scope.contains(range.commonAncestorContainer)) return '';
  return sel.toString().trim();
}

function closeMenu(): void {
  if (menuEl) { menuEl.remove(); menuEl = null; }
}

function menuItem(label: string, hint: string, run: (btn: HTMLButtonElement) => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  const span = document.createElement('span');
  span.textContent = label;
  const em = document.createElement('em');
  em.textContent = hint;
  btn.append(span, em);
  btn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); run(btn); });
  return btn;
}

function openMenu(x: number, y: number, scope: HTMLElement): void {
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'sel-menu';
  menu.setAttribute('role', 'menu');
  menu.dataset.ui = 'scoped-select-menu';

  const head = document.createElement('div');
  head.className = 'sel-menu-head';
  head.textContent = `${scopeName(scope)} · 只作用于本区域`;
  menu.appendChild(head);

  const selected = selectedTextIn(scope);
  menu.appendChild(menuItem('复制', selected ? '已选内容' : '本区域', async (btn) => {
    const ok = await copyText(selected || cleanScopeText(scope));
    if (ok) { btn.querySelector('span')!.textContent = '已复制 ✓'; window.setTimeout(closeMenu, 420); }
  }));
  menu.appendChild(menuItem('全选', 'Ctrl+A', () => { selectScope(scope); closeMenu(); }));
  menu.appendChild(menuItem('全选并复制', '本区域', async (btn) => {
    selectScope(scope);
    const ok = await copyText(cleanScopeText(scope));
    if (ok) { btn.querySelector('span')!.textContent = '已复制 ✓'; window.setTimeout(closeMenu, 420); } else closeMenu();
  }));

  document.body.appendChild(menu);
  menuEl = menu;
  const rect = menu.getBoundingClientRect();
  const left = Math.min(Math.max(6, x), Math.max(6, window.innerWidth - rect.width - 6));
  const top = Math.min(Math.max(6, y), Math.max(6, window.innerHeight - rect.height - 6));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

/** 全局安装一次：只注册捕获监听，不侵入各组件状态 */
export function installScopedSelection(): void {
  if ((window as any).__fcScopedSelection) return;
  (window as any).__fcScopedSelection = true;

  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Element | null;
    lastScope = scopeOf(t);
    if (menuEl && !(t && menuEl.contains(t))) closeMenu();
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menuEl) { closeMenu(); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    if (e.key.toLowerCase() !== 'a') return;
    const active = document.activeElement as Element | null;
    const target = e.target as Element | null;
    if (isEditable(active) || isEditable(target)) return;
    if (menuEl) closeMenu();
    const scope = currentScope(e);
    if (!scope) return;
    e.preventDefault();
    e.stopPropagation();
    selectScope(scope);
  }, true);

  // 整段对话全选后复制时，输出干净文本（不带按钮、头像、标签等界面文字）
  document.addEventListener('copy', (e) => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const scope = scopeOf(common);
    if (scope && scope.dataset.selectScope === 'chat' && common === scope) {
      const text = cleanChatText(scope);
      if (text) {
        e.clipboardData?.setData('text/plain', text);
        e.preventDefault();
      }
    }
  }, true);

  // 右键菜单：文本区域内提供「复制 / 全选 / 全选并复制」，把“全选复制”限定在当前区域
  document.addEventListener('contextmenu', (e) => {
    const t = e.target as Element | null;
    if (isEditable(document.activeElement as Element | null) && t?.closest?.(EDITABLE)) return;
    if (t?.closest?.(EDITABLE)) return;
    const scope = scopeOf(t);
    if (!scope) return;
    e.preventDefault();
    e.stopPropagation();
    lastScope = scope;
    openMenu(e.clientX, e.clientY, scope);
  }, true);

  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);
}