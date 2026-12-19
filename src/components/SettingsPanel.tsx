// FangCode · 设置面板：保留真正有用的用户选项；内部调试参数与 AI 人格已移除
import React from 'react';
import { useApp } from '../core/store';
import { applyFullscreen } from '../core/fullscreen';
import { NumberInput } from './NumberInput';
import { ThinkingPreview, VARIANT_LABELS } from './Thinking';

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

export function SettingsPanel() {
  const settings = useApp((s) => s.settings);
  const set = useApp.getState().setSettings;

  return (
    <div className="col" style={{ gap: 2 }} data-ui="settings-panel">
      <div className="section-label">外观</div>
      <Row label="明暗模式" hint="浅色 / 深色 / 跟随系统；悬停提示也会跟随主题配色">
        <Seg value={settings.themeMode ?? 'light'} options={[['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']]} onChange={(v) => set({ themeMode: v })} />
      </Row>
      <Row label="进入全屏" hint="开启后启动即全屏（F11 状态）；全屏时左上角出现关闭按钮">
        <Switch on={!!settings.fullscreenLaunch} onChange={(v) => { set({ fullscreenLaunch: v }); void applyFullscreen(v); }} />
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
      <Row label="最大上下文" hint="token，默认 64000；切换模型会重算">
        <NumberInput value={settings.maxContext} min={4096} max={1000000} step={1000} unit="tok" width={104} onChange={(v) => set({ maxContext: v })} />
      </Row>
      <Row label="压缩触发阈值" hint="0.5–0.95，默认 0.8；上下文占用超过即结构化压缩">
        <NumberInput value={settings.compressThreshold} min={0.5} max={0.95} step={0.05} decimals={2} onChange={(v) => set({ compressThreshold: v })} />
      </Row>

      <div className="section-label">思考控制</div>
      <Row label="默认档位" hint="轻度 ≤512 / 中 ≤2k / 高 ≤8k / 极高、最高、Ultra 不限 token，仍受时长闸">
        <select
          className="field"
          style={{ width: 150 }}
          value={settings.thinkingTier}
          data-ui="settings-thinking-tier"
          onChange={(e) => {
            const v = e.target.value as typeof settings.thinkingTier;
            set({ thinkingTier: v, thinkingTokenLimit: v === 'minimal' ? 512 : v === 'standard' ? 2000 : v === 'deep' ? 8000 : 0, autoTier: false });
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
      <Row label="思考 token 上限" hint="0 = 不限，仅受时长闸；先到先停">
        <NumberInput value={settings.thinkingTokenLimit} min={0} max={64000} step={256} unit="tok" width={104} onChange={(v) => set({ thinkingTokenLimit: v })} />
      </Row>
      <Row label="思考时长上限" hint="30s–600s，默认 60s；到点自动截断并保留摘要">
        <NumberInput value={settings.thinkingTimeLimitSec} min={30} max={600} step={5} unit="s" onChange={(v) => set({ thinkingTimeLimitSec: v })} />
      </Row>
      <Row label="按任务自动选档" hint="改动 <20 行 → 轻度；提到架构/设计 → 高">
        <Switch on={settings.autoTier} onChange={(v) => set({ autoTier: v })} />
      </Row>
      <Row label="高速模式" hint="速度 ×2、用量按 2× 记录；OpenAI 官方接口自动走 priority 服务层">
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