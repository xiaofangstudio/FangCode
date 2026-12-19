// FangCode · 项目作用域：此计算机 / 选择项目 / 默认工作区
import { useApp } from './store';
import { pickLocalFolder, scanWorkspaceFolder, baseName } from './localfs';

async function readWorkspaceFiles(root: string): Promise<{ map: Record<string, string>; count: number; truncated: boolean }> {
  const res = await scanWorkspaceFolder(root);
  const map: Record<string, string> = {};
  for (const f of res.files) map[f.path] = f.content;
  return { map, count: res.count, truncated: res.truncated };
}

/** 刷新工作区文件快照（新会话绑定到已有工作区时后台调用，不打断对话） */
export async function syncWorkspaceFiles(root: string): Promise<void> {
  if (!root) return;
  try {
    const res = await readWorkspaceFiles(root);
    useApp.setState({ vaultFiles: res.map });
  } catch { /* 读取失败时保留旧快照 */ }
}

/** 激活一个本地文件夹作为当前工作区；默认工作区允许空文件夹（用于直接往里写产物） */
export async function activateWorkspaceRoot(root: string, allowEmpty = false, announce = true): Promise<boolean> {
  const s = useApp.getState();
  try {
    const res = await readWorkspaceFiles(root);
    const empty = !Object.keys(res.map).length;
    if (empty && !allowEmpty) { s.toast('这个文件夹里没有可读取的文本文件', 'warn'); return false; }
    const name = baseName(root);
    useApp.setState({
      workspaceRoot: root,
      vaultFiles: res.map,
      project: name,
      sessions: s.sessions.map((x) => x.id === s.activeSessionId ? { ...x, project: name, workspaceRoot: root, updatedAt: Date.now() } : x),
    });
    s.pushAudit({ kind: 'session', actor: '用户', summary: `选择项目 ${name}（${root}，载入 ${res.count} 个文件）` });
    if (announce) s.toast(`已选择项目 ${name}：载入 ${res.count} 个文件${res.truncated ? '（达到上限，大文件已跳过）' : ''}，AI 写入会同步回磁盘`, 'ok');
    return true;
  } catch (e: any) {
    s.toast(`选择项目失败：${String(e?.message ?? e).slice(0, 90)}`, 'error');
    return false;
  }
}

/** 打开本地文件夹作为项目工作区：真实读取文本文件，AI 写入会同步回磁盘 */
export async function openLocalFolderAsWorkspace(): Promise<boolean> {
  const root = await pickLocalFolder();
  if (!root) return false;
  return activateWorkspaceRoot(root, false, true);
}

/** 设置默认工作区：若当前没有手动切换过工作区（为空或仍指向旧默认值），立即切换过去 */
export async function applyDefaultWorkspace(root: string): Promise<void> {
  const s = useApp.getState();
  const oldDefault = String(s.settings.defaultWorkspace || '');
  const active = s.workspaceRoot;
  const shouldActivate = !active || active === oldDefault;
  s.setSettings({ defaultWorkspace: root });
  if (!shouldActivate) {
    s.toast(root ? `默认工作区已设为 ${baseName(root)}；当前手动选择的工作区保持不变` : '已清除默认工作区；当前工作区保持不变', 'ok');
    return;
  }
  if (!root) {
    leaveWorkspaceProject();
    return;
  }
  const ok = await activateWorkspaceRoot(root, true, false);
  if (ok) useApp.getState().toast(`默认工作区已设为 ${baseName(root)}：新对话与产物默认保存在这里`, 'ok');
}

/** 退出当前项目，回到「此计算机」；保留已载入文件快照，但不再写回磁盘 */
export function leaveWorkspaceProject(): void {
  const s = useApp.getState();
  if (!s.workspaceRoot) return;
  const old = s.project;
  useApp.setState({
    workspaceRoot: '', project: '此计算机',
    sessions: s.sessions.map((x) => x.id === s.activeSessionId ? { ...x, project: '此计算机', workspaceRoot: '', updatedAt: Date.now() } : x),
  });
  s.pushAudit({ kind: 'session', actor: '用户', summary: `退出项目 ${old}，切换到「此计算机」` });
  s.toast('已回到「此计算机」：当前不绑定项目文件夹，文件改动不会写回磁盘', 'info');
}