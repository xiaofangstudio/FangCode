// FangCode · 命令面板（Ctrl+K）
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { Icon } from './Icon';
import { refreshBalance, pullFreeModels, switchModel, syncCatalog } from '../core/models';
import { proposeSelfMod } from '../core/selfmod';
import { useWorkspace } from '../core/workspace';
import { openLocalFolderAsWorkspace, leaveWorkspaceProject } from '../core/project';
import { getPluginCommands } from '../core/plugins';

interface Cmd { id: string; title: string; hint?: string; icon: string; run: () => void }

export function CommandPalette() {
  const open = useApp((s) => s.commandOpen);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const cmds: Cmd[] = useMemo(() => {
    const s = useApp.getState();
    const list: Cmd[] = [
      { id: 'new', title: '新建会话', icon: 'plus', run: () => useApp.getState().newSession() },
      { id: 'p-xiaofang', title: '打开小方（总控 Agent）', icon: 'circle-dot', run: () => { useApp.getState().setXiaofangOpen(true); } },
      { id: 'p-team', title: '打开 Agent Team 工作台', icon: 'briefcase', run: () => { useApp.getState().setXiaofangOpen(false); useApp.getState().setPanel('team'); useApp.getState().setLayout({ leftVisible: false }); } },
      { id: 'remote-pair', title: '手机端配对（扫码连接手机）', icon: 'smartphone', hint: '无需账号 · 跨网络', run: () => window.dispatchEvent(new Event('fc:open-remote')) },
      { id: 'p-sessions', title: '打开面板：会话', icon: 'chat', run: () => useApp.getState().setPanel('sessions') },
      { id: 'p-models', title: '打开面板：模型与供应商', icon: 'model', run: () => useApp.getState().setPanel('models') },
      { id: 'p-engines', title: '打开面板：引擎库', icon: 'sparkles', run: () => useApp.getState().setPanel('engines') },
      { id: 'p-skills', title: '打开面板：专业技能', icon: 'skills', run: () => useApp.getState().setPanel('skills') },
      { id: 'p-agents', title: '打开面板：集群', icon: 'agents', run: () => useApp.getState().setPanel('agents') },
      { id: 'p-heat', title: '打开面板：AI 热力图', icon: 'heatmap', run: () => useApp.getState().setPanel('heatmap') },
      { id: 'p-settings', title: '打开面板：设置', icon: 'settings', run: () => useApp.getState().setPanel('settings') },
      { id: 'p-glossary', title: '打开面板：专业术语库', icon: 'glossary', run: () => useApp.getState().setPanel('glossary') },
      { id: 'p-assets', title: '打开面板：AI 人格', icon: 'assets', run: () => useApp.getState().setPanel('assets') },
      { id: 'r-intro', title: '右栏：自省', icon: 'eye', run: () => useApp.getState().setRightTab('introspect') },
      { id: 'r-self', title: '右栏：自改', icon: 'palette', run: () => useApp.getState().setRightTab('selfmod') },
      { id: 'r-audit', title: '右栏：审计', icon: 'list', run: () => useApp.getState().setRightTab('audit') },
      { id: 'r-art', title: '右栏：产物', icon: 'box', run: () => useApp.getState().setRightTab('artifacts') },
      { id: 't-left', title: s.layout.leftVisible ? '收起左栏' : '展开左栏', icon: 'panel-left', run: () => useApp.getState().setLayout({ leftVisible: !useApp.getState().layout.leftVisible }) },
      { id: 't-right', title: s.layout.rightVisible ? '收起右栏' : '展开右栏', icon: 'panel-right', run: () => useApp.getState().setLayout({ rightVisible: !useApp.getState().layout.rightVisible }) },
      { id: 'deck-toggle', title: '侧边页：查看器 / 无限画布', icon: 'layers', run: () => useWorkspace.getState().toggleDeck() },
      { id: 'theme', title: s.settings.themeMode === 'dark' ? '切换到浅色模式' : '切换到深色模式', icon: 'sun', run: () => useApp.getState().setSettings({ themeMode: useApp.getState().settings.themeMode === 'dark' ? 'light' : 'dark' }) },
      { id: 'scope-pick', title: '项目：选择本地文件夹作为工作区', icon: 'folder', run: () => void openLocalFolderAsWorkspace() },
      { id: 'scope-leave', title: '项目：回到「此计算机」', icon: 'monitor', run: () => { if (useApp.getState().workspaceRoot) leaveWorkspaceProject(); else useApp.getState().toast('当前已在「此计算机」', 'info'); } },
      { id: 'acc-readonly', title: '访问权限：只读访问（拒绝写入与命令）', icon: 'lock', run: () => { useApp.getState().setSettings({ accessPermission: 'readonly' }); useApp.getState().toast('访问权限：只读访问', 'ok'); } },
      { id: 'acc-ask', title: '访问权限：询问后修改', icon: 'shield', run: () => { useApp.getState().setSettings({ accessPermission: 'ask' }); useApp.getState().toast('访问权限：询问后修改', 'ok'); } },
      { id: 'acc-full', title: '访问权限：完全访问（直接写入与执行）', icon: 'unlock', run: () => { useApp.getState().setSettings({ accessPermission: 'full' }); useApp.getState().toast('访问权限：完全访问', 'warn'); } },
      { id: 'fast-toggle', title: s.settings.fastMode ? '关闭高速模式' : '开启高速模式（减少铺垫；官方端点走加速线路）', icon: 'zap', run: () => { const next = !useApp.getState().settings.fastMode; useApp.getState().setSettings({ fastMode: next }); useApp.getState().toast(next ? '高速模式已开启：官方端点走加速线路，其余按实际速度' : '高速模式已关闭', next ? 'ok' : 'ok'); } },
      { id: 'pin-active', title: s.sessions.find((x) => x.id === s.activeSessionId)?.pinned ? '取消置顶当前会话' : '置顶当前会话', icon: 'pin', run: () => useApp.getState().togglePinSession(useApp.getState().activeSessionId) },
      { id: 'm-mock', title: '切换模型：Fang 模拟（离线全链路）', icon: 'model', run: () => switchModel('mock', 'mock-fang') },
      { id: 'm-deepseek', title: '切换模型：DeepSeek V4.1 Flash', icon: 'model', run: () => switchModel('deepseek', 'deepseek-flash') },
      { id: 'm-gpt', title: '切换模型：GPT-6.3 Astra', icon: 'model', run: () => switchModel('openai', 'gpt-6.3-astra') },
      { id: 'm-claude', title: '切换模型：Claude Fable 5.2', icon: 'model', run: () => switchModel('anthropic', 'claude-fable-5-2') },
      { id: 'm-gemini', title: '切换模型：Gemini 4 Neon', icon: 'model', run: () => switchModel('google', 'gemini-4-neon') },
      { id: 'm-glm', title: '切换模型：智谱 GLM-5.4', icon: 'model', run: () => switchModel('zhipu', 'glm-5.4') },
      { id: 'sync-cat', title: '联网同步模型目录', icon: 'refresh', run: () => void syncCatalog(true, true) },
      { id: 'free', title: '拉取 OpenRouter 免费模型', icon: 'download', run: () => void pullFreeModels() },
      { id: 'bal', title: '刷新余额', icon: 'refresh', run: () => void refreshBalance() },
      { id: 'tier-min', title: '思考档位：轻度（仅提示，不截断）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'minimal', autoTier: false }) },
      { id: 'tier-std', title: '思考档位：中（仅提示，不截断）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'standard', autoTier: false }) },
      { id: 'tier-deep', title: '思考档位：高（仅提示，不截断）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'deep', autoTier: false }) },
      { id: 'tier-unl', title: '思考档位：极高（不截断）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'unlimited', autoTier: false }) },
      { id: 'tier-max', title: '思考档位：最高（不截断）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'max', autoTier: false }) },
      { id: 'tier-ultra', title: '思考档位：Ultra（星轨流光 · 不截断）', icon: 'zap', run: () => useApp.getState().setSettings({ thinkingTier: 'ultra', autoTier: false }) },
      { id: 'v-claude', title: '思考动画变体：Claude Code（默认）', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'claude' }) },
    { id: 'v-codex', title: '思考动画变体：Codex 扫光', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'codex' }) },
      { id: 'v-star', title: '思考动画变体：星芒（CC 同款）', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'star' }) },
      { id: 'v-dots', title: '思考动画变体：三点脉冲', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'dots' }) },
      { id: 'v-wave', title: '思考动画变体：波形流动', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'wave' }) },
      { id: 'v-breath', title: '思考动画变体：呼吸光晕', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'breath' }) },
      { id: 'v-ring', title: '思考动画变体：描边进度环', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'ring' }) },
      { id: 'motion-off', title: '动效档位：关', icon: 'zap', run: () => useApp.getState().setSettings({ motionLevel: 'off' }) },
      { id: 'motion-full', title: '动效档位：完整', icon: 'zap', run: () => useApp.getState().setSettings({ motionLevel: 'full' }) },
      { id: 'p-persona', title: '打开面板：AI 人格（按厂商自动识别）', icon: 'sparkles', run: () => useApp.getState().setPanel('assets') },
      { id: 'perm', title: '自改权限切换：只读 → 提案 → 直接', icon: 'shield', run: () => { const p = useApp.getState().settings.selfModPermission; useApp.getState().setSettings({ selfModPermission: p === 'readonly' ? 'propose' : p === 'propose' ? 'direct' : 'readonly' }); } },
      { id: 'reset-tok', title: '重置外观令牌', icon: 'rotate-ccw', run: () => proposeSelfMod({ kind: 'tokens', title: '重置全部外观令牌', payload: { signal: '#4a98f0', radiusScale: 1, density: 1, fontScale: 1, motionMs: 1 } }, '用户') },
    ];
    for (const c of getPluginCommands()) list.push({ id: c.id, title: c.title, icon: c.icon || 'sparkles', run: c.run });
    return list;
  }, [open]);

  const filtered = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return cmds;
    return cmds.filter((c) => (c.title + ' ' + c.id).toLowerCase().includes(k));
  }, [q, cmds]);

  useEffect(() => { if (open) { setQ(''); setIdx(0); setTimeout(() => inputRef.current?.focus(), 30); } }, [open]);
  if (!open) return null;

  const runCmd = (c: Cmd | undefined) => {
    if (!c) return;
    useApp.getState().setCommandOpen(false);
    c.run();
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) useApp.getState().setCommandOpen(false); }}>
      <div className="palette" data-ui="command-palette">
        <input ref={inputRef} className="palette-input" placeholder="输入命令或搜索…" value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(filtered.length - 1, i + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            if (e.key === 'Enter') { e.preventDefault(); runCmd(filtered[idx]); }
            if (e.key === 'Escape') useApp.getState().setCommandOpen(false);
          }} />
        <div className="palette-list">
          {filtered.length === 0 && <div className="empty">没有匹配的命令</div>}
          {filtered.map((c, i) => (
            <div key={c.id} className={`palette-item ${i === idx ? 'on' : ''}`} onMouseEnter={() => setIdx(i)} onClick={() => runCmd(c)}>
              <Icon name={c.icon} size={16} /><span className="grow">{c.title}</span>{i === idx && <kbd>Enter</kbd>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
