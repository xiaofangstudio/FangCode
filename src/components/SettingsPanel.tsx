// FangCode · 设置全覆盖（每个设置项：默认值 / 范围 / 影响 / 是否需重启）
import React, { useState } from 'react';
import { useApp } from '../core/store';
import { NumberInput } from './NumberInput';
import { Icon } from './Icon';
import { ThinkingPreview, VARIANT_LABELS } from './Thinking';
import { proposeSelfMod } from '../core/selfmod';
import { PERSONA_PACKS } from '../core/persona';

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row" title={hint}>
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

export function SettingsPanel() {
  const settings = useApp((s) => s.settings);
  const set = useApp.getState().setSettings;
  const [personaImportText, setPersonaImportText] = useState('');
  const [showImport, setShowImport] = useState(false);

  const presets: { name: string; patch: Record<string, unknown> }[] = [
    { name: '默认 · 浅蓝', patch: { signal: '#4a98f0', radiusScale: 1, density: 1, fontScale: 1, motionMs: 1 } },
    { name: '紧凑密排', patch: { density: 0.85, radiusScale: 0.7, fontScale: 0.94 } },
    { name: '宽松舒展', patch: { density: 1.2, radiusScale: 1.25, fontScale: 1.05 } },
    { name: '大圆角', patch: { radiusScale: 1.6 } },
    { name: '暖调青灰', patch: { signal: '#9a6b3f' } },
  ];

  return (
    <div className="col" style={{ gap: 2 }} data-ui="settings-panel">
      <div className="section-label">Harness 与权限</div>
      <Row label="Harness ID" hint="标识接入的 harness 实例；留空使用默认">
        <input className="field" style={{ width: 150 }} value={settings.harnessId} placeholder="留空 = 本地" onChange={(e) => set({ harnessId: e.target.value })} />
      </Row>
      <Row label="自省权限" hint="读运行时状态的范围">
        <Seg value={settings.introspectLevel} options={[['readonly', '只读感应'], ['propose', '提案修改'], ['direct', '直接修改']]} onChange={(v) => set({ introspectLevel: v })} />
      </Row>
      <Row label="自改权限" hint="只读感应 / 提案修改（默认）/ 直接修改；内核级改动始终二次确认">
        <Seg value={settings.selfModPermission} options={[['readonly', '只读'], ['propose', '提案'], ['direct', '直接']]} onChange={(v) => set({ selfModPermission: v })} />
      </Row>
      <Row label="日志级别" hint="debug / info / warn / error，即时生效">
        <select className="field" style={{ width: 100 }} value={settings.logLevel} onChange={(e) => set({ logLevel: e.target.value as any })}>
          {['debug', 'info', 'warn', 'error'].map((l) => <option key={l}>{l}</option>)}
        </select>
      </Row>

      <div className="section-label">采样与上下文</div>
      <Row label="温度 temperature" hint="0–2，默认 0.7；越高越发散">
        <NumberInput value={settings.temperature} min={0} max={2} step={0.1} decimals={1} onChange={(v) => set({ temperature: v })} />
      </Row>
      <Row label="top_p" hint="0–1，默认 0.95；核采样阈值">
        <NumberInput value={settings.topP} min={0} max={1} step={0.05} decimals={2} onChange={(v) => set({ topP: v })} />
      </Row>
      <Row label="最大上下文" hint="token，默认 64000；切换模型会重算">
        <NumberInput value={settings.maxContext} min={4096} max={1000000} step={1000} unit="tok" width={104} onChange={(v) => set({ maxContext: v })} />
      </Row>
      <Row label="压缩触发阈值" hint="0.5–0.95，默认 0.8；上下文占用超过即结构化压缩">
        <NumberInput value={settings.compressThreshold} min={0.5} max={0.95} step={0.05} decimals={2} onChange={(v) => set({ compressThreshold: v })} />
      </Row>
      <Row label="工具超时" hint="毫秒，默认 15000；超时给替代方案">
        <NumberInput value={settings.toolTimeout} min={1000} max={120000} step={1000} unit="ms" width={104} onChange={(v) => set({ toolTimeout: v })} />
      </Row>
      <Row label="重试次数" hint="默认 2；失败按队列重试">
        <NumberInput value={settings.retryMax} min={0} max={6} onChange={(v) => set({ retryMax: v })} />
      </Row>
      <Row label="并发上限" hint="任务队列并发，默认 1，最大 3，超出自动排队">
        <NumberInput value={settings.concurrency} min={1} max={3} onChange={(v) => set({ concurrency: v })} />
      </Row>
      <Row label="流式刷新率" hint="帧/秒，默认 60">
        <NumberInput value={settings.streamFps} min={15} max={120} onChange={(v) => set({ streamFps: v })} />
      </Row>

      <div className="section-label">思考控制</div>
      <Row label="默认档位" hint="极简 ≤512 / 标准 ≤2k / 深度 ≤8k / 不限（仍受时长闸）">
        <Seg value={settings.thinkingTier} options={[['minimal', '极简'], ['standard', '标准'], ['deep', '深度'], ['unlimited', '不限']]} onChange={(v) => set({ thinkingTier: v, thinkingTokenLimit: v === 'minimal' ? 512 : v === 'standard' ? 2000 : v === 'deep' ? 8000 : 2000 })} />
      </Row>
      <Row label="思考 token 上限" hint="512 / 2k / 8k / 不限；先到先停">
        <NumberInput value={settings.thinkingTokenLimit} min={0} max={64000} step={256} unit="tok" width={104} onChange={(v) => set({ thinkingTokenLimit: v })} />
      </Row>
      <Row label="思考时长上限" hint="30s–600s，默认 60s；到点自动截断并保留摘要">
        <NumberInput value={settings.thinkingTimeLimitSec} min={30} max={600} step={5} unit="s" onChange={(v) => set({ thinkingTimeLimitSec: v })} />
      </Row>
      <Row label="按任务自动选档" hint="改动 <20 行 → 极简；提到架构/设计 → 深度">
        <Switch on={settings.autoTier} onChange={(v) => set({ autoTier: v })} />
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
      <Row label="动效档位" hint="完整 / 精简 / 关；prefers-reduced-motion 自动生效">
        <Seg value={settings.motionLevel} options={[['full', '完整'], ['lite', '精简'], ['off', '关']]} onChange={(v) => set({ motionLevel: v })} />
      </Row>

      <div className="section-label">多模态路由与成本</div>
      <Row label="路由策略" hint="自动 / 强制直送 / 强制工具链">
        <Seg value={settings.multimodalPolicy} options={[['auto', '自动'], ['direct', '强制直送'], ['toolchain', '强制工具链']]} onChange={(v) => set({ multimodalPolicy: v })} />
      </Row>
      <Row label="省钱模式" hint="一键切到强制工具链，不直送原图/音频">
        <Switch on={settings.cheapMode} onChange={(v) => set({ cheapMode: v, multimodalPolicy: v ? 'toolchain' : 'auto' })} />
      </Row>

      <div className="section-label">智能体与集群</div>
      <Row label="子 Agent 并发上限" hint="默认 3，范围 1–8；超限排队或拒绝">
        <NumberInput value={settings.subAgentMaxAlive} min={1} max={8} onChange={(v) => set({ subAgentMaxAlive: v })} />
      </Row>
      <Row label="单父会话累计派生" hint="默认 12，范围 4–40">
        <NumberInput value={settings.subAgentMaxTotal} min={4} max={40} onChange={(v) => set({ subAgentMaxTotal: v })} />
      </Row>
      <Row label="嵌套深度" hint="默认 1，范围 1–2；默认禁止孙 Agent">
        <NumberInput value={settings.subAgentDepth} min={1} max={2} onChange={(v) => set({ subAgentDepth: v })} />
      </Row>
      <Row label="子 Agent 预算占比" hint="父预算 10%–50%，默认 25%">
        <NumberInput value={settings.subAgentBudgetPct} min={10} max={50} step={5} unit="%" onChange={(v) => set({ subAgentBudgetPct: v })} />
      </Row>
      <Row label="多模型并跑数" hint="默认 2，最大 4">
        <NumberInput value={settings.multiRunN} min={2} max={4} onChange={(v) => set({ multiRunN: v })} />
      </Row>
      <Row label="集群成员上限" hint="默认 8，范围 2–16">
        <NumberInput value={settings.clusterMax} min={2} max={16} onChange={(v) => set({ clusterMax: v })} />
      </Row>
      <Row label="单轮同时活跃成员" hint="默认 3，范围 1–6">
        <NumberInput value={settings.clusterActivePerTurn} min={1} max={6} onChange={(v) => set({ clusterActivePerTurn: v })} />
      </Row>

      <div className="section-label">人格与语气层</div>
      <Row label="人格形象开关" hint="默认关闭；只改语气不改任务完成度">
        <Switch on={settings.personaEnabled} onChange={(v) => set({ personaEnabled: v })} />
      </Row>
      <Row label="供应商人格包" hint="自定义端点用中性几何头像与通用款">
        <select className="field" style={{ width: 140 }} value={settings.personaVendor} onChange={(e) => set({ personaVendor: e.target.value as any })}>
          {Object.values(PERSONA_PACKS).map((p) => <option key={p.vendor} value={p.vendor}>{p.name}</option>)}
        </select>
      </Row>
      <Row label="人格强度" hint="轻 / 中（默认）/ 强；任何档位都不跳过安全确认">
        <Seg value={settings.personaStrength} options={[['light', '轻'], ['medium', '中'], ['strong', '强']]} onChange={(v) => set({ personaStrength: v })} />
      </Row>
      <Row label="导入自定义人格包" hint="persona-pack：persona.md + meta.json，与内置包互不影响">
        <button className="btn small" onClick={() => setShowImport(!showImport)}>{showImport ? '收起' : '导入…'}</button>
      </Row>
      {showImport && (
        <div className="col" style={{ gap: 6, marginBottom: 6 }}>
          <input className="field" placeholder="包名称（如：阿方）" value={personaImportText} onChange={(e) => setPersonaImportText(e.target.value)} />
          <textarea className="field" rows={3} placeholder="粘贴 persona.md 内容（人格说明 / 语气规则）" onChange={(e) => set(({ personaImport: e.target.value ? { name: personaImportText || '自定义', persona: e.target.value } : null }))} />
          {settings.personaImport && <div className="row"><span className="tag signal">已导入：{settings.personaImport.name}</span><button className="btn small ghost" onClick={() => set({ personaImport: null })}>移除</button></div>}
        </div>
      )}

      <div className="section-label">外观方案</div>
      <div className="row wrap">
        {presets.map((p) => (
          <button key={p.name} className="btn small" onClick={() => { const r = proposeSelfMod({ kind: 'tokens', title: `应用外观方案：${p.name}`, payload: p.patch }, '用户'); if (r.status === 'applied') useApp.setState({ appearanceName: p.name }); else if (r.status === 'proposed' && r.snapshot) { /* 提案确认后由用户应用 */ } }}>{p.name}</button>
        ))}
      </div>
      <div className="faint" style={{ fontSize: 11, marginTop: 4 }}>当前方案：{useApp((s) => s.appearanceName)}</div>

      <div className="section-label">附件与语音</div>
      <Row label="单次附件数量上限" hint="默认 20 个">
        <NumberInput value={settings.maxAttachCount} min={1} max={100} onChange={(v) => set({ maxAttachCount: v })} />
      </Row>
      <Row label="单次附件总量" hint="默认 2 GB">
        <NumberInput value={settings.maxAttachGB} min={1} max={20} unit="GB" onChange={(v) => set({ maxAttachGB: v })} />
      </Row>
      <Row label="文本类单文件上限" hint="默认 32 MB；视频仍按 1GB">
        <NumberInput value={settings.textMaxMB} min={1} max={512} unit="MB" onChange={(v) => set({ textMaxMB: v })} />
      </Row>
      <Row label="语音仅本地识别" hint="默认开；默认不保存音频，仅保留文本">
        <Switch on={settings.voiceLocalOnly} onChange={(v) => set({ voiceLocalOnly: v })} />
      </Row>
      <div className="faint" style={{ fontSize: 11, marginTop: 6 }}>设置保存在本机</div>
    </div>
  );
}