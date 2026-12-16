// FangCode · 命令面板（Ctrl+K）
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { Icon } from './Icon';
import { refreshBalance, pullFreeModels, switchModel } from '../core/models';
import { proposeSelfMod } from '../core/selfmod';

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
      { id: 'p-sessions', title: '打开面板：会话', icon: 'chat', run: () => useApp.getState().setPanel('sessions') },
      { id: 'p-models', title: '打开面板：模型与供应商', icon: 'model', run: () => useApp.getState().setPanel('models') },
      { id: 'p-skills', title: '打开面板：专业技能', icon: 'skills', run: () => useApp.getState().setPanel('skills') },
      { id: 'p-agents', title: '打开面板：多智能体与集群', icon: 'agents', run: () => useApp.getState().setPanel('agents') },
      { id: 'p-heat', title: '打开面板：AI 热力图', icon: 'heatmap', run: () => useApp.getState().setPanel('heatmap') },
      { id: 'p-settings', title: '打开面板：设置', icon: 'settings', run: () => useApp.getState().setPanel('settings') },
      { id: 'p-glossary', title: '打开面板：专业术语库', icon: 'glossary', run: () => useApp.getState().setPanel('glossary') },
      { id: 'p-assets', title: '打开面板：人格与素材', icon: 'assets', run: () => useApp.getState().setPanel('assets') },
      { id: 'r-intro', title: '右栏：自省', icon: 'eye', run: () => useApp.getState().setRightTab('introspect') },
      { id: 'r-self', title: '右栏：自改', icon: 'palette', run: () => useApp.getState().setRightTab('selfmod') },
      { id: 'r-audit', title: '右栏：审计', icon: 'list', run: () => useApp.getState().setRightTab('audit') },
      { id: 'r-art', title: '右栏：产物', icon: 'box', run: () => useApp.getState().setRightTab('artifacts') },
      { id: 't-left', title: s.layout.leftVisible ? '收起左栏' : '展开左栏', icon: 'panel-left', run: () => useApp.getState().setLayout({ leftVisible: !useApp.getState().layout.leftVisible }) },
      { id: 't-right', title: s.layout.rightVisible ? '收起右栏' : '展开右栏', icon: 'panel-right', run: () => useApp.getState().setLayout({ rightVisible: !useApp.getState().layout.rightVisible }) },
      { id: 'm-mock', title: '切换模型：Fang 模拟（离线全链路）', icon: 'model', run: () => switchModel('mock', 'mock-fang') },
      { id: 'm-deepseek', title: '切换模型：DeepSeek V3', icon: 'model', run: () => switchModel('deepseek', 'deepseek-chat') },
      { id: 'm-r1', title: '切换模型：DeepSeek R1', icon: 'model', run: () => switchModel('deepseek', 'deepseek-reasoner') },
      { id: 'm-gpt', title: '切换模型：GPT-4o mini', icon: 'model', run: () => switchModel('openai', 'gpt-4o-mini') },
      { id: 'm-claude', title: '切换模型：Claude Sonnet 4', icon: 'model', run: () => switchModel('anthropic', 'claude-sonnet-4-20250514') },
      { id: 'free', title: '拉取 OpenRouter 免费模型', icon: 'download', run: () => void pullFreeModels() },
      { id: 'bal', title: '刷新余额', icon: 'refresh', run: () => void refreshBalance() },
      { id: 'tier-min', title: '思考档位：极简（≤512 tok）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'minimal', thinkingTokenLimit: 512 }) },
      { id: 'tier-std', title: '思考档位：标准（≤2k）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'standard', thinkingTokenLimit: 2000 }) },
      { id: 'tier-deep', title: '思考档位：深度（≤8k）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'deep', thinkingTokenLimit: 8000 }) },
      { id: 'tier-unl', title: '思考档位：不限（仍受时长闸）', icon: 'brain', run: () => useApp.getState().setSettings({ thinkingTier: 'unlimited' }) },
      { id: 'v-star', title: '思考动画变体：星芒（CC 同款）', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'star' }) },
      { id: 'v-dots', title: '思考动画变体：三点脉冲', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'dots' }) },
      { id: 'v-wave', title: '思考动画变体：波形流动', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'wave' }) },
      { id: 'v-breath', title: '思考动画变体：呼吸光晕', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'breath' }) },
      { id: 'v-ring', title: '思考动画变体：描边进度环', icon: 'sparkles', run: () => useApp.getState().setSettings({ thinkingVariant: 'ring' }) },
      { id: 'motion-off', title: '动效档位：关', icon: 'zap', run: () => useApp.getState().setSettings({ motionLevel: 'off' }) },
      { id: 'motion-full', title: '动效档位：完整', icon: 'zap', run: () => useApp.getState().setSettings({ motionLevel: 'full' }) },
      { id: 'persona', title: s.settings.personaEnabled ? '关闭人格形象' : '开启人格形象', icon: 'sparkles', run: () => useApp.getState().setSettings({ personaEnabled: !useApp.getState().settings.personaEnabled }) },
      { id: 'perm', title: '自改权限切换：只读 → 提案 → 直接', icon: 'shield', run: () => { const p = useApp.getState().settings.selfModPermission; useApp.getState().setSettings({ selfModPermission: p === 'readonly' ? 'propose' : p === 'propose' ? 'direct' : 'readonly' }); } },
      { id: 'reset-tok', title: '重置外观令牌', icon: 'rotate-ccw', run: () => proposeSelfMod({ kind: 'tokens', title: '重置全部外观令牌', payload: { signal: '#4a98f0', radiusScale: 1, density: 1, fontScale: 1, motionMs: 1 } }, '用户') },
    ];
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