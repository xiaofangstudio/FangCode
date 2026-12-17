// FangCode · 项目作用域：此计算机 / 选择项目
import { useApp } from './store';
import { pickLocalFolder, scanWorkspaceFolder, baseName } from './localfs';

/** 打开本地文件夹作为项目工作区：真实读取文本文件，AI 写入会同步回磁盘 */
export async function openLocalFolderAsWorkspace(): Promise<boolean> {
  const toast = useApp.getState().toast;
  try {
    const root = await pickLocalFolder();
    if (!root) return false;
    const res = await scanWorkspaceFolder(root);
    const map: Record<string, string> = {};
    for (const f of res.files) map[f.path] = f.content;
    if (!Object.keys(map).length) { toast('这个文件夹里没有可读取的文本文件', 'warn'); return false; }
    const name = baseName(root);
    const s = useApp.getState();
    useApp.setState({
      workspaceRoot: root, vaultFiles: map, project: name,
      sessions: s.sessions.map((x) => x.id === s.activeSessionId ? { ...x, project: name, updatedAt: Date.now() } : x),
    });
    s.pushAudit({ kind: 'session', actor: '用户', summary: `选择项目 ${name}（${root}，载入 ${res.count} 个文件）` });
    toast(`已选择项目 ${name}：载入 ${res.count} 个文件${res.truncated ? '（达到上限，大文件已跳过）' : ''}，AI 写入会同步回磁盘`, 'ok');
    return true;
  } catch (e: any) {
    toast(`选择项目失败：${String(e?.message ?? e).slice(0, 90)}`, 'error');
    return false;
  }
}

/** 退出当前项目，回到「此计算机」；保留已载入文件快照，但不再写回磁盘 */
export function leaveWorkspaceProject(): void {
  const s = useApp.getState();
  if (!s.workspaceRoot) return;
  const old = s.project;
  useApp.setState({
    workspaceRoot: '', project: '此计算机',
    sessions: s.sessions.map((x) => x.id === s.activeSessionId ? { ...x, project: '此计算机', updatedAt: Date.now() } : x),
  });
  s.pushAudit({ kind: 'session', actor: '用户', summary: `退出项目 ${old}，切换到「此计算机」` });
  s.toast('已回到「此计算机」：当前不绑定项目文件夹，文件改动不会写回磁盘', 'info');
}