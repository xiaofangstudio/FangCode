// FangCode · 设置面板：保留真正有用的用户选项；内部调试参数与 AI 人格已移除
import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { applyFullscreen } from '../core/fullscreen';
import { NumberInput } from './NumberInput';
import { ThinkingPreview, VARIANT_LABELS } from './Thinking';
import { pickLocalFolder, pickLocalFile, revealPath } from '../core/localfs';
import { nativeAppInfo } from '../core/native';
import { applyDefaultWorkspace } from '../core/project';
import { usePlugins, refreshPlugins, installPluginPath, setPluginEnabled, PLUGIN_TEMPLATE } from '../core/plugins';
import { useRemote, newRemoteRoom, normalizeRemoteBase, remoteMobileLink, restartRemoteBridge } from '../core/remote';

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row" data-tip={hint}>
      <span className="set-label"><span>{label}</span>{hint && <small>{hint}</small>}</span>
      <span className="set-ctl">{children}</span>
    </div>
  );
}
function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} role="switch" aria-checked={on}><i /></button>;
}
function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="seg">{options.map(([v, l]) => <button key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

const CONTEXT_PRESETS = [
  { label: '32K', value: 32768 },
  { label: '64K', value: 65536 },
  { label: '128K', value: 131072 },
  { label: '256K', value: 262144 },
  { label: '512K', value: 524288 },
  { label: '1M', value: 1000000 },
];

/** 上下文粗档滑块：只有 6 个常用档，按住拖动或点刻度吸附；精调用旁边的数字框 */
function ContextSlider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const trackRef = useRef<HTMLDivElement>(null);
  let nearest = 0;
  let bestDist = Infinity;
  CONTEXT_PRESETS.forEach((p, i) => {
    const d = Math.abs(p.value - value);
    if (d < bestDist) { bestDist = d; nearest = i; }
  });
  const pct = nearest / (CONTEXT_PRESETS.length - 1);
  const applyX = (clientX: number) => {
    const el = trackRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    onChange(CONTEXT_PRESETS[Math.round(p * (CONTEXT_PRESETS.length - 1))].value);
  };
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    applyX(e.clientX);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => { if (e.buttons === 1) applyX(e.clientX); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); if (nearest > 0) onChange(CONTEXT_PRESETS[nearest - 1].value); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); if (nearest < CONTEXT_PRESETS.length - 1) onChange(CONTEXT_PRESETS[nearest + 1].value); }
    else if (e.key === 'Home') { e.preventDefault(); onChange(CONTEXT_PRESETS[0].value); }
    else if (e.key === 'End') { e.preventDefault(); onChange(CONTEXT_PRESETS[CONTEXT_PRESETS.length - 1].value); }
  };
  return (
    <div className="ctx-slider" data-ui="context-slider">
      <div
        ref={trackRef} className="ctx-slider-track" role="slider" tabIndex={0}
        aria-label="最大上下文档位" aria-valuemin={CONTEXT_PRESETS[0].value} aria-valuemax={CONTEXT_PRESETS[CONTEXT_PRESETS.length - 1].value} aria-valuenow={CONTEXT_PRESETS[nearest].value}
        onPointerDown={onDown} onPointerMove={onMove} onKeyDown={onKey}
      >
        <div className="ctx-slider-fill" style={{ width: `${pct * 100}%` }} />
        <div className="ctx-slider-thumb" style={{ left: `${pct * 100}%` }} />
      </div>
      <div className="ctx-slider-labels">
        {CONTEXT_PRESETS.map((p, i) => (
          <button key={p.value} type="button" className={i === nearest ? 'on' : ''} onClick={() => onChange(p.value)}>{p.label}</button>
        ))}
      </div>
    </div>
  );
}

function DirPicker({ value, fallback, onPick, onClear }: { value: string; fallback: string; onPick: () => void; onClear: () => void }) {
  return (
    <span className="row dir-pick" style={{ gap: 6, minWidth: 0 }}>
      <input className="field dir-field" readOnly value={value} placeholder={fallback} title={value || fallback} />
      <button type="button" className="btn small" onClick={onPick}><span>选择…</span></button>
      {value ? <button type="button" className="btn small" onClick={onClear}><span>清除</span></button> : <span className="tag">默认</span>}
    </span>
  );
}

export function SettingsPanel() {
  const settings = useApp((s) => s.settings);
  const fsOn = useApp((s) => s.fsOn);
  const set = useApp.getState().setSettings;
  const [defaultDirs, setDefaultDirs] = useState({ agent: '应用数据目录\\agent', prompt: '应用数据目录\\prompts' });
  const pluginItems = usePlugins((s) => s.items);
  const pluginDir = usePlugins((s) => s.dir);
  const pluginReady = usePlugins((s) => s.ready);
  const remote = useRemote();
  const [remoteUrlDraft, setRemoteUrlDraft] = useState(String(settings.remoteUrl || ''));
  const [remoteRoomDraft, setRemoteRoomDraft] = useState(String(settings.remoteRoom || ''));
  useEffect(() => { setRemoteUrlDraft(String(useApp.getState().settings.remoteUrl || '')); setRemoteRoomDraft(String(useApp.getState().settings.remoteRoom || '')); }, [settings.remoteUrl, settings.remoteRoom]);
  const link = remoteMobileLink(String(settings.remoteUrl || ''), String(settings.remoteRoom || ''));
  const saveRemote = (enabled?: boolean) => {
    const url = normalizeRemoteBase(remoteUrlDraft);
    const room = remoteRoomDraft.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    const on = enabled ?? !!(url && room);
    if (enabled && (!url || !room)) { useApp.getState().toast('请先填写 CF 中继地址和配对码', 'warn'); return; }
    set({ remoteUrl: url, remoteRoom: room, remoteEnabled: on });
    restartRemoteBridge();
    if (on) useApp.getState().toast('手机端中继已保存并开始连接', 'ok');
  };
  useEffect(() => { void refreshPlugins(); }, []);
  const importPluginFile = async () => {
    try {
      const path = await pickLocalFile();
      if (!path) return;
      const r = await installPluginPath(path);
      useApp.getState().toast(`已导入插件「${r.manifest.name}」，重启 FangCode 后生效`, 'ok');
    } catch (e: any) {
      useApp.getState().toast(`插件导入失败：${String(e?.message ?? e).slice(0, 120)}`, 'error');
    }
  };
  useEffect(() => {
    void nativeAppInfo().then((info) => {
      if (!info) return;
      setDefaultDirs({
        agent: String(info.default_agent_dir || '应用数据目录\\agent'),
        prompt: String(info.default_prompt_dir || '应用数据目录\\prompts'),
      });
    });
  }, []);
  const pickDir = async (apply: (dir: string) => void) => {
    try {
      const dir = await pickLocalFolder();
      if (dir) apply(dir);
    } catch (e: any) {
      useApp.getState().toast(String(e?.message ?? e).slice(0, 90), 'warn');
    }
  };

  return (
    <div className="col" style={{ gap: 2 }} data-ui="settings-panel">
      <div className="section-label">外观</div>
      <Row label="明暗模式" hint="浅色 / 深色 / 跟随系统；悬停提示也会跟随主题配色">
        <Seg value={settings.themeMode ?? 'light'} options={[['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']]} onChange={(v) => set({ themeMode: v })} />
      </Row>
      <Row label="全屏模式" hint="开启后立即进入全屏，并在下次启动时保持全屏（F11 或顶栏菜单也能随时切换）">
        <Switch on={fsOn} onChange={(v) => {
          set({ fullscreenLaunch: v });
          void applyFullscreen(v).then(() => {
            if (v && !useApp.getState().fsOn) useApp.getState().setSettings({ fullscreenLaunch: false });
          });
        }} />
      </Row>
      <Row label="动效档位" hint="完整 / 精简 / 关；系统减少动态偏好自动生效">
        <Seg value={settings.motionLevel} options={[['full', '完整'], ['lite', '精简'], ['off', '关']]} onChange={(v) => set({ motionLevel: v })} />
      </Row>

      <div className="section-label">权限</div>
      <Row label="访问权限" hint="只读访问 / 询问后修改（默认）/ 完全访问；与输入坞底栏权限胶囊同步，写入、命令、技能释放与自改都受它控制">
        <select className="field" style={{ width: 112 }} data-ui="settings-access" value={settings.accessPermission} onChange={(e) => set({ accessPermission: e.target.value as typeof settings.accessPermission })}>
          <option value="readonly">只读访问</option>
          <option value="ask">询问后修改</option>
          <option value="full">完全访问</option>
        </select>
      </Row>
      <Row label="自改权限" hint="只读 / 提案修改（默认）/ 直接修改；内核级改动始终二次确认">
        <Seg value={settings.selfModPermission} options={[['readonly', '只读'], ['propose', '提案'], ['direct', '直接']]} onChange={(v) => set({ selfModPermission: v })} />
      </Row>

      <div className="section-label">保存位置与工作区</div>
      <Row label="Agent 记忆与缓存" hint={`memory.json / cache.json 保存目录；留空使用 ${defaultDirs.agent}`}>
        <DirPicker
          value={String(settings.agentMemoryDir || '')}
          fallback={defaultDirs.agent}
          onPick={() => void pickDir((dir) => { set({ agentMemoryDir: dir }); useApp.getState().toast(`Agent 记忆与缓存位置已设为 ${dir}`, 'ok'); })}
          onClear={() => { set({ agentMemoryDir: '' }); useApp.getState().toast('Agent 记忆与缓存已恢复默认位置', 'info'); }}
        />
      </Row>
      <Row label="提示词保存位置" hint={`prompts.json 保存目录；留空使用 ${defaultDirs.prompt}`}>
        <DirPicker
          value={String(settings.promptDir || '')}
          fallback={defaultDirs.prompt}
          onPick={() => void pickDir((dir) => { set({ promptDir: dir }); useApp.getState().toast(`提示词保存位置已设为 ${dir}`, 'ok'); })}
          onClear={() => { set({ promptDir: '' }); useApp.getState().toast('提示词保存位置已恢复默认', 'info'); }}
        />
      </Row>
      <Row label="默认工作区" hint="新对话与产物默认保存在这里；手动切换工作区后以当前选中的工作区为准，工作区旁的 + 新建对话会绑定该工作区">
        <DirPicker
          value={String(settings.defaultWorkspace || '')}
          fallback="未设置"
          onPick={() => void pickDir((dir) => { void applyDefaultWorkspace(dir); })}
          onClear={() => { void applyDefaultWorkspace(''); }}
        />
      </Row>

      <div className="section-label">手机端</div>
      <Row label="手机端连接" hint="通过 Cloudflare 中继把电脑端状态同步到手机；手机只负责查看与下发操作，对话、小方、MCP、插件等全部保存在电脑端">
        <Switch on={!!settings.remoteEnabled} onChange={(v) => {
          if (!v) { saveRemote(false); return; }
          const url = normalizeRemoteBase(remoteUrlDraft);
          const room = (remoteRoomDraft || newRemoteRoom()).toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
          setRemoteUrlDraft(url); setRemoteRoomDraft(room);
          if (!url) { set({ remoteRoom: room }); useApp.getState().toast('先填写 CF 中继地址再开启连接', 'warn'); return; }
          set({ remoteUrl: url, remoteRoom: room, remoteEnabled: true });
          restartRemoteBridge();
          useApp.getState().toast('手机端中继已开启，正在连接…', 'ok');
        }} />
      </Row>
      <Row label="CF 中继地址" hint="Cloudflare Worker 地址，如 https://fangcode-relay.xxx.workers.dev；部署 server/ 目录后获得">
        <span className="row" style={{ gap: 6, minWidth: 0 }}>
          <input className="field dir-field" data-ui="remote-url" value={remoteUrlDraft} placeholder="https://xxx.workers.dev" onChange={(e) => setRemoteUrlDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveRemote(); }} />
          <button type="button" className="btn small" data-ui="remote-save" onClick={() => saveRemote()}><span>保存并连接</span></button>
        </span>
      </Row>
      <Row label="配对码" hint="电脑与手机用同一个配对码建立房间；换配对码后重新连接，手机需用新链接">
        <span className="row" style={{ gap: 6, minWidth: 0 }}>
          <input className="field" style={{ width: 120 }} data-ui="remote-room" value={remoteRoomDraft} placeholder="如 K7M2Q9" onChange={(e) => setRemoteRoomDraft(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24))} onKeyDown={(e) => { if (e.key === 'Enter') saveRemote(); }} />
          <button type="button" className="btn small" data-ui="remote-new-room" onClick={() => { const room = newRemoteRoom(); setRemoteRoomDraft(room); set({ remoteRoom: room }); if (settings.remoteEnabled) restartRemoteBridge(); }}><span>随机生成</span></button>
        </span>
      </Row>
      <div className="col" style={{ gap: 6, padding: '4px 0 10px' }} data-ui="remote-box">
        <div className="row" style={{ gap: 8 }}>
          <span className={`tag`} data-ui="remote-status">中继：{remote.status === 'connected' ? '已连接' : remote.status === 'connecting' ? '连接中…' : remote.status === 'error' ? '连接失败' : '未开启'}</span>
          <span className={`tag`} data-ui="remote-mobile-status">手机：{remote.status === 'connected' ? (remote.mobileOnline ? '在线' : '等待连接') : '—'}</span>
          <span className="faint" style={{ fontSize: 11 }}>对话只保存在电脑端，手机不落地存储</span>
        </div>
        {remote.error && <div className="plugin-err">{remote.error}</div>}
        {link ? (
          <div className="row" style={{ gap: 6, minWidth: 0 }}>
            <input className="field dir-field" readOnly value={link} data-ui="remote-link" title={link} />
            <button type="button" className="btn small primary" data-ui="remote-copy-link" onClick={() => { void navigator.clipboard?.writeText(link).then(() => useApp.getState().toast('手机端链接已复制，发到手机浏览器打开', 'ok')).catch(() => useApp.getState().toast('复制失败', 'warn')); }}><span>复制手机链接</span></button>
          </div>
        ) : <div className="faint" style={{ fontSize: 11 }}>填写中继地址与配对码后生成手机访问链接；手机端无侧边栏，点图片与 HTML 直接全屏打开。</div>}
      </div>

      <div className="section-label">插件</div>
      <Row label="插件文件夹" hint="独立 plugins 目录，只放 .plu 插件；拖进窗口或点导入后，重启 FangCode 按 priority 优先加载。AI 改软件自身也只写这里，不直接碰源代码">
        <span className="row" style={{ gap: 6, minWidth: 0 }}>
          <input className="field dir-field" readOnly value={pluginDir || '应用数据目录\\plugins'} title={pluginDir || '应用数据目录\\plugins'} data-ui="plugins-dir" />
          <button type="button" className="btn small" disabled={!pluginDir} onClick={() => { if (pluginDir) void revealPath(pluginDir); }}><span>打开</span></button>
          <button type="button" className="btn small" data-ui="plugins-import" onClick={() => void importPluginFile()}><span>导入 .plu…</span></button>
        </span>
      </Row>
      <div className="plugin-list" data-ui="settings-plugins">
        {!pluginReady && <div className="plugin-empty">正在读取插件目录…</div>}
        {pluginReady && pluginItems.length === 0 && <div className="plugin-empty">还没有插件。把 .plu 文件拖进窗口，或点上方“导入 .plu…”，重启 FangCode 后即可优先加载。</div>}
        {pluginItems.map((it) => {
          const id = it.manifest?.id ?? it.file.replace(/\.plu$/i, '');
          const status = it.error ? '无效' : it.pendingRestart ? (it.wantedEnabled ? '等待重启启用' : '等待重启停用') : it.runtimeActive ? '运行中' : '已停用';
          return (
            <div key={it.file} className={`plugin-item${it.runtimeActive ? ' on' : ''}${it.error ? ' err' : ''}`} data-ui="plugin-item" data-plugin-id={id}>
              <div className="plugin-item-head">
                <span className="plugin-name">{it.manifest?.name ?? it.file}</span>
                {it.manifest && <span className="plugin-ver">v{it.manifest.version}</span>}
                {it.manifest && <span className="tag">优先级 {it.manifest.priority}</span>}
                <span className={`plugin-status ${it.error ? 'err' : it.pendingRestart ? 'pending' : it.runtimeActive ? 'on' : 'off'}`}>{status}</span>
                {!it.error && <Switch on={it.wantedEnabled} onChange={(v) => setPluginEnabled(id, v)} />}
              </div>
              <div className="plugin-desc">{it.error ? it.error : (it.manifest?.description || '（无说明）')}</div>
              {it.runtimeError && <div className="plugin-err">JS 错误：{it.runtimeError}</div>}
              <div className="plugin-path" title={it.path}>{it.file}{it.loadedAtBoot ? ' · 启动已加载' : ''}{it.pendingRestart ? ' · 启停需重启 FangCode 生效' : ''}</div>
            </div>
          );
        })}
      </div>
      <details className="set-adv plugin-doc" data-ui="plugin-docs">
        <summary>插件 .plu 格式与写法说明</summary>
        <div className="plugin-doc-body">
          <p>.plu 是 JSON 文本文件：format 固定 <code>fangcode-plugin</code>；id 只能含字母数字点横线下划线；priority 越大越优先，冲突时覆盖低优先级插件，提示词扩展排在前面，JS 按优先级从高到低执行。放进 plugins 目录或拖入窗口后<strong>重启 FangCode</strong>加载；设置里的开关也只写配置，必须重启才生效。</p>
          <p>patches 支持 layout / tokens / settings / icons / prompts / skills / toolPrefs / promptAppend；css 注入全局样式；js 启动时执行一次，参数 ctx 提供 app（读写全部应用状态）、workspace、toast、injectCss、registerTool、registerCommand、cleanup、log。</p>
          <pre className="plugin-doc-code">{PLUGIN_TEMPLATE}</pre>
          <button type="button" className="btn small" onClick={() => { void navigator.clipboard?.writeText(PLUGIN_TEMPLATE).then(() => useApp.getState().toast('插件模板已复制', 'ok')).catch(() => useApp.getState().toast('复制失败', 'warn')); }}><span>复制插件模板</span></button>
        </div>
      </details>

      <div className="section-label">引擎</div>
      <Row label="启用引擎" hint="命中关键词或描述相似时自动带入 .eng 扩展提示词与示例；关闭后完全不使用">
        <Switch on={settings.engineEnabled} onChange={(v) => set({ engineEnabled: v })} />
      </Row>

      <div className="section-label">模型与上下文</div>
      <Row label="温度 temperature" hint="0–2，默认 0.7；越高越发散">
        <NumberInput value={settings.temperature} min={0} max={2} step={0.1} decimals={1} onChange={(v) => set({ temperature: v })} />
      </Row>
      <Row label="top_p" hint="0–1，默认 0.95；核采样阈值">
        <NumberInput value={settings.topP} min={0} max={1} step={0.05} decimals={2} onChange={(v) => set({ topP: v })} />
      </Row>
      <Row label="最大上下文" hint="拖动滑块选 32K–1M 常用档位，右侧数字框可精调；切换模型会按模型窗口重算">
        <span className="row" style={{ gap: 10 }}>
          <ContextSlider value={settings.maxContext} onChange={(v) => set({ maxContext: v })} />
          <NumberInput value={settings.maxContext} min={4096} max={1000000} step={1000} unit="tok" width={94} onChange={(v) => set({ maxContext: v })} />
        </span>
      </Row>
      <Row label="压缩触发阈值" hint="默认 0.8；按完整最大上下文的比例计算触发线，例如 256K × 0.8 = 约 205K 时自动用 /compress 总结为一句话。预算本身始终是完整最大上下文">
        <NumberInput value={settings.compressThreshold} min={0.5} max={0.95} step={0.05} decimals={2} onChange={(v) => set({ compressThreshold: v })} />
      </Row>

      <div className="section-label">思考控制</div>
      <Row label="默认档位" hint="只影响思考深度提示；不截断 token，也不设思考时长上限">
        <select
          className="field"
          style={{ width: 150 }}
          value={settings.thinkingTier}
          data-ui="settings-thinking-tier"
          onChange={(e) => {
            const v = e.target.value as typeof settings.thinkingTier;
            set({ thinkingTier: v, autoTier: false });
          }}
        >
          <option value="minimal">轻度</option>
          <option value="standard">中</option>
          <option value="deep">高</option>
          <option value="unlimited">极高</option>
          <option value="max">最高</option>
          <option value="ultra">Ultra</option>
        </select>
      </Row>
      <Row label="按任务自动选档" hint="仅在中/轻档时微调提示强度；高及更高档位不会被自动降档">
        <Switch on={settings.autoTier} onChange={(v) => set({ autoTier: v })} />
      </Row>
      <Row label="高速模式" hint="OpenAI 官方走 priority 服务层、OpenRouter 优选高吞吐线路、本地模拟约 2×；其余供应商只减少铺垫，不虚标速度与用量">
        <Switch on={!!settings.fastMode} onChange={(v) => set({ fastMode: v })} />
      </Row>

      <div className="section-label">思考动画</div>
      <div className="col" style={{ gap: 4 }}>
        {VARIANT_LABELS.map((v) => (
          <div key={v.id} className={`ask-opt ${settings.thinkingVariant === v.id ? 'sel' : ''}`} style={{ alignItems: 'center', padding: '6px 10px' }} onClick={() => set({ thinkingVariant: v.id as any })}>
            <span className={`ask-radio`} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 6 }}>
                <span className="ask-opt-title">{v.name}</span>
                {settings.thinkingVariant === v.id && <ThinkingPreview variant={v.id} />}
              </div>
              <div className="ask-opt-desc">{v.desc}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="section-label">AI 人格</div>
      <Row label="启用 AI 人格" hint="开：按本条回复所用模型的厂商自动切换人格与头像；关：使用中性助手语气">
        <Switch on={!!settings.personaEnabled} onChange={(v) => set({ personaEnabled: v })} />
      </Row>
      {settings.personaEnabled && (
        <Row label="人格强度" hint="只改说话方式，不影响工具调用、代码正确性与安全确认">
          <Seg value={settings.personaStrength} options={[['light', '轻'], ['medium', '中'], ['strong', '强']]} onChange={(v) => set({ personaStrength: v })} />
        </Row>
      )}

      <div className="section-label">多模态与省钱</div>
      <Row label="路由策略" hint="自动 / 强制直送 / 强制工具链">
        <Seg value={settings.multimodalPolicy} options={[['auto', '自动'], ['direct', '强制直送'], ['toolchain', '强制工具链']]} onChange={(v) => set({ multimodalPolicy: v })} />
      </Row>
      <Row label="省钱模式" hint="一键切到强制工具链，不直送原图/音频">
        <Switch on={settings.cheapMode} onChange={(v) => set({ cheapMode: v, multimodalPolicy: v ? 'toolchain' : 'auto' })} />
      </Row>

      <div className="section-label">集群</div>
      <Row label="跨厂商调用" hint="集群成员可申请调用其他厂商模型；较贵厂商仍会确认一次">
        <Seg value={settings.clusterCrossVendor} options={[['ask', '先确认'], ['allow-all', '全部允许']]} onChange={(v) => set({ clusterCrossVendor: v })} />
      </Row>
      <details className="set-adv">
        <summary>集群高级参数（并发 / 嵌套 / 上限 / 预算 / 并跑）</summary>
        <Row label="探索成员并发上限" hint="默认 3，范围 1–8；超限排队或拒绝">
          <NumberInput value={settings.subAgentMaxAlive} min={1} max={8} onChange={(v) => set({ subAgentMaxAlive: v })} />
        </Row>
        <Row label="单父会话累计派发" hint="默认 12，范围 4–40">
          <NumberInput value={settings.subAgentMaxTotal} min={4} max={40} onChange={(v) => set({ subAgentMaxTotal: v })} />
        </Row>
        <Row label="嵌套深度" hint="默认 1，范围 1–2；默认禁止成员继续向下嵌套">
          <NumberInput value={settings.subAgentDepth} min={1} max={2} onChange={(v) => set({ subAgentDepth: v })} />
        </Row>
        <Row label="探索成员预算占比" hint="父预算 10%–50%，默认 25%">
          <NumberInput value={settings.subAgentBudgetPct} min={10} max={50} step={5} unit="%" onChange={(v) => set({ subAgentBudgetPct: v })} />
        </Row>
        <Row label="多模型并跑数" hint="默认 2，最大 4">
          <NumberInput value={settings.multiRunN} min={2} max={4} onChange={(v) => set({ multiRunN: v })} />
        </Row>
        <Row label="集群成员上限" hint="默认 500，范围 2–500">
          <NumberInput value={settings.clusterMax} min={2} max={500} onChange={(v) => set({ clusterMax: Math.min(500, v) })} />
        </Row>
        <Row label="单轮同时活跃成员" hint="默认 12，范围 1–500">
          <NumberInput value={settings.clusterActivePerTurn} min={1} max={500} onChange={(v) => set({ clusterActivePerTurn: Math.min(500, v) })} />
        </Row>
      </details>

      <div className="section-label">附件</div>
      <Row label="单次附件数量上限" hint="默认 20 个">
        <NumberInput value={settings.maxAttachCount} min={1} max={100} onChange={(v) => set({ maxAttachCount: v })} />
      </Row>
      <Row label="单次附件总量" hint="默认 2 GB">
        <NumberInput value={settings.maxAttachGB} min={1} max={20} unit="GB" onChange={(v) => set({ maxAttachGB: v })} />
      </Row>
      <Row label="文本类单文件上限" hint="默认 32 MB；视频仍按 1GB">
        <NumberInput value={settings.textMaxMB} min={1} max={512} unit="MB" onChange={(v) => set({ textMaxMB: v })} />
      </Row>

      <div className="faint" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.5 }}>语音识别自动使用 Windows 本机离线听写，跟随系统语言，无需配置。设置保存在本机。</div>
    </div>
  );
}