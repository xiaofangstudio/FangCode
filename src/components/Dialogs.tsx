// FangCode · 对话框（二次确认 / 角色预览）+ Toast 宿主
import React from 'react';
import { useApp } from '../core/store';
import { buildSystemPrompt, resolveSkills } from '../core/engine';
import { tokensOf } from '../core/prompts';
import { Icon } from './Icon';

export function appConfirm(title: string, body: string, onOk: () => void): void {
  useApp.getState().setConfirm({ title, body, onOk });
}

export function Dialogs() {
  const confirm = useApp((s) => s.confirmDialog);
  const rolePreview = useApp((s) => s.rolePreview);
  const toasts = useApp((s) => s.toasts);

  return (
    <>
      {confirm && (
        <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) useApp.getState().setConfirm(null); }}>
          <div className="dialog" style={{ width: 'min(440px, 92vw)' }} data-ui="confirm-dialog">
            <div className="dialog-head"><Icon name="shield" size={18} style={{ color: 'var(--warn)' }} />{confirm.title}</div>
            <div className="dialog-body selectable">{confirm.body}</div>
            <div className="dialog-foot">
              <button className="btn" onClick={() => useApp.getState().setConfirm(null)}>取消</button>
              <button className="btn primary" onClick={() => { const ok = confirm.onOk; useApp.getState().setConfirm(null); ok(); }}>确认执行</button>
            </div>
          </div>
        </div>
      )}
      {rolePreview && (
        <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) useApp.setState({ rolePreview: null }); }}>
          <div className="dialog" data-ui="role-preview-dialog">
            <div className="dialog-head"><Icon name="eye" size={18} />当前会话的角色预览</div>
            <div className="dialog-body selectable">
              {(() => {
                const st = useApp.getState();
                const sess = st.sessions.find((x) => x.id === st.activeSessionId);
                if (!sess) return <div className="faint">没有活动会话</div>;
                let info: { text: string; sceneName: string; blockIds: string[] } | null = null;
                try { info = buildSystemPrompt('', sess); } catch { info = null; }
                const skills = [...resolveSkills()];
                return (
                  <>
                    <div className="kv"><span className="k">模型 / 供应商</span><span className="v">{st.activeModel} · {st.activeProviderId}</span></div>
                    <div className="kv"><span className="k">提示词场景</span><span className="v">{info?.sceneName ?? '—'}（{info?.blockIds.length ?? 0} 个板块）</span></div>
                    <div className="kv"><span className="k">人格形象</span><span className="v">{st.settings.personaEnabled ? `开启 · ${st.settings.personaVendor} · ${({ light: '轻', medium: '中', strong: '强' } as any)[st.settings.personaStrength]}` : '关闭（中性语气）'}</span></div>
                    <div className="kv"><span className="k">生效技能</span><span className="v">{skills.join('、') || '无'}</span></div>
                    <div style={{ marginTop: 8, fontSize: 11, color: 'var(--g-400)' }}>本轮实际发送给模型的系统提示词（约 {info ? tokensOf(info.text) : 0} tok）：</div>
                    <pre className="prompt-preview">{info?.text ?? '（组装失败）'}</pre>
                  </>
                );
              })()}
            </div>
            <div className="dialog-foot"><button className="btn" onClick={() => useApp.setState({ rolePreview: null })}>关闭</button></div>
          </div>
        </div>
      )}
      <div className="toast-host" data-ui="toast-host">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type} ${t.out ? 'out' : ''}`}>
            <span className="tdot" /><span>{t.msg}</span>
          </div>
        ))}
      </div>
    </>
  );
}