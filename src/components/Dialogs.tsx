// FangCode · 对话框（二次确认 / 角色预览）+ Toast 宿主
import React from 'react';
import { useApp } from '../core/store';
import { buildSystemPrompt, resolveSkillsForText } from '../core/engine';
import { tokensOf } from '../core/prompts';
import { detectVendor, VENDORS } from '../core/catalog';
import { Icon } from './Icon';

export function appConfirm(title: string, body: string, onOk: () => void): void {
  useApp.getState().setConfirm({ title, body, onOk });
}

export function Dialogs() {
  const confirm = useApp((s) => s.confirmDialog);
  const rolePreview = useApp((s) => s.rolePreview);
  const toasts = useApp((s) => s.toasts);
  const cancelConfirm = () => {
    if (!confirm) return;
    const cb = confirm.onCancel;
    useApp.getState().setConfirm(null);
    cb?.();
  };

  return (
    <>
      {confirm && (
        <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !confirm.sticky) cancelConfirm(); }}>
          <div className="dialog" style={{ width: 'min(440px, 92vw)' }} data-ui="confirm-dialog">
            <div className="dialog-head"><Icon name={confirm.tone === 'danger' ? 'alert' : 'shield'} size={18} style={{ color: confirm.tone === 'danger' ? 'var(--error)' : 'var(--warn)' }} />{confirm.title}</div>
            <div className="dialog-body selectable">{confirm.body}</div>
            <div className="dialog-foot">
              <button className="btn" onClick={cancelConfirm} data-ui="confirm-cancel">{confirm.cancelLabel ?? '取消'}</button>
              <button className={`btn ${confirm.tone === 'danger' ? 'danger-solid' : 'primary'}`} onClick={() => { const ok = confirm.onOk; useApp.getState().setConfirm(null); ok(); }}>{confirm.okLabel ?? '确认执行'}</button>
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
                const lastUserText = [...sess.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
                let info: { text: string; sceneName: string; blockIds: string[] } | null = null;
                try { info = buildSystemPrompt(lastUserText, sess); } catch { info = null; }
                const skills = [...resolveSkillsForText(lastUserText, st)];
                const activeProv = st.providers.find((p) => p.id === st.activeProviderId);
                const pv = detectVendor(st.activeModel, activeProv?.name ?? '', st.activeProviderId);
                const pvName = VENDORS.find((v) => v.id === pv)?.name ?? '自定义端点';
                return (
                  <>
                    <div className="kv"><span className="k">模型 / 供应商</span><span className="v">{st.activeModel} · {st.activeProviderId}</span></div>
                    <div className="kv"><span className="k">提示词场景</span><span className="v">{info?.sceneName ?? '—'}（{info?.blockIds.length ?? 0} 个板块）</span></div>
                    <div className="kv"><span className="k">AI 人格</span><span className="v">{pvName}（按 API / 模型厂商自动识别 · 固定）</span></div>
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