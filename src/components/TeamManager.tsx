// FangCode · 小方 Agent Team 管理：多团队 / 自定义下属 / 头像选择 / 专长与模型
import React, { useMemo, useRef, useState } from 'react';
import { useApp } from '../core/store';
import { allCatalogModels } from '../core/catalog';
import { AVATAR_COLORS, AVATAR_EMOJIS, TEAM_COLORS, TEAM_EMOJIS, useTeam, type MemberAvatar, type TeamMember } from '../core/team';
import { Icon } from './Icon';

export function MemberAvatarView({ avatar, size = 30 }: { avatar: MemberAvatar; size?: number }) {
  return (
    <span className="xft-avatar" style={{ width: size, height: size, background: avatar.color, fontSize: Math.round(size * 0.5) }}>
      {avatar.kind === 'image' ? <img src={avatar.value} alt="" draggable={false} /> : <span aria-hidden>{avatar.value}</span>}
    </span>
  );
}

interface Draft {
  id?: string;
  name: string;
  role: string;
  avatar: MemberAvatar;
  skills: string;
  prompt: string;
  model: string;
}

const emptyDraft = (): Draft => ({
  name: '', role: '', avatar: { kind: 'emoji', value: '🤖', color: '#00A8CC' }, skills: '', prompt: '', model: '',
});

async function shrinkImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('图片无法解码'));
    im.src = dataUrl;
  });
  const side = 96;
  const cv = document.createElement('canvas');
  cv.width = side; cv.height = side;
  const ctx = cv.getContext('2d')!;
  const s = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, side, side);
  return cv.toDataURL('image/png');
}

export function TeamManager({ onClose }: { onClose: () => void }) {
  const teams = useTeam((s) => s.teams);
  const activeTeamId = useTeam((s) => s.activeTeamId);
  const [selectedId, setSelectedId] = useState(activeTeamId);
  const team = teams.find((t) => t.id === selectedId) ?? teams[0];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const models = useMemo(() => allCatalogModels().slice(0, 120), []);
  const activeModel = useApp((s) => s.activeModel);
  const st = useTeam;

  const startNew = () => setDraft(emptyDraft());
  const startEdit = (m: TeamMember) => setDraft({
    id: m.id, name: m.name, role: m.role, avatar: { ...m.avatar }, skills: m.skills.join('、'), prompt: m.prompt, model: m.model || '',
  });
  const saveDraft = () => {
    if (!draft || !team) return;
    const name = draft.name.trim();
    if (!name) { useApp.getState().toast('先给成员起个名字', 'warn'); return; }
    const patch: Partial<TeamMember> = {
      name: name.slice(0, 20), role: draft.role.trim().slice(0, 24) || '专员', avatar: draft.avatar,
      skills: draft.skills.split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean).slice(0, 12),
      prompt: draft.prompt.trim() || `你是「${name}」，负责${draft.role.trim() || '专项任务'}。结论先行，给证据，不编造。`,
      model: draft.model || undefined,
    };
    if (draft.id) st.getState().updateMember(team.id, draft.id, patch);
    else st.getState().addMember(team.id, patch);
    setDraft(null);
  };
  const pickImage = async (file: File | undefined) => {
    if (!file || !draft) return;
    if (!file.type.startsWith('image/')) { useApp.getState().toast('请选择图片文件', 'warn'); return; }
    try {
      const url = await shrinkImage(file);
      setDraft({ ...draft, avatar: { kind: 'image', value: url, color: draft.avatar.color } });
    } catch (e: any) { useApp.getState().toast(String(e?.message ?? e), 'warn'); }
  };
  const addTeam = () => {
    const id = st.getState().addTeam({ name: '新团队', emoji: '👥', color: '#' + '5B7CFA' });
    setSelectedId(id);
    setDraft(null);
  };
  const deleteTeam = (id: string) => {
    if (teams.length <= 1) return;
    const rest = teams.filter((t) => t.id !== id);
    st.getState().deleteTeam(id);
    setSelectedId(rest[0]?.id || '');
    setConfirmDel(null);
    setDraft(null);
  };

  return (
    <div className="xft-overlay" data-ui="team-manager" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="xft-modal">
        <div className="xft-head">
          <div className="xft-title"><Icon name="agents" size={15} /><b>Agent Team</b><span className="faint">小方的团队与下属</span></div>
          <button className="btn small ghost" onClick={onClose} aria-label="关闭" data-ui="team-close"><Icon name="x" size={13} /></button>
        </div>
        <div className="xft-body">
          <aside className="xft-side">
            <div className="xft-side-label">团队</div>
            {teams.map((t) => (
              <button key={t.id} className={`xft-team-item ${t.id === team?.id ? 'on' : ''}`} onClick={() => { setSelectedId(t.id); st.getState().setActiveTeam(t.id); setDraft(null); }} data-ui="team-item">
                <span className="xft-team-emoji" style={{ background: t.color }}>{t.emoji}</span>
                <span className="xft-team-meta"><b className="ellipsis">{t.name}</b><em>{t.members.length} 位下属{t.id === activeTeamId ? ' · 使用中' : ''}</em></span>
              </button>
            ))}
            <button className="btn small ghost xft-add-team" onClick={addTeam} data-ui="team-add"><Icon name="plus" size={12} />新建团队</button>
            <div className="xft-side-tip faint">对话或使用团队时切换：小方会按当前团队的成员分工与准则工作。</div>
          </aside>

          <section className="xft-main">
            {team && (
              <>
                <div className="xft-team-head">
                  <div className="xft-emoji-wrap">
                    <button className="xft-emoji-btn" onClick={() => setEmojiOpen((v) => !v)} data-tip="选择团队图标" data-ui="team-emoji">{team.emoji}</button>
                    {emojiOpen && (
                      <div className="xft-emoji-pop" data-ui="team-emoji-pop">
                        {TEAM_EMOJIS.map((em) => (
                          <button key={em} className={`xft-em ${team.emoji === em ? 'on' : ''}`} onClick={() => { st.getState().updateTeam(team.id, { emoji: em }); setEmojiOpen(false); }}>{em}</button>
                        ))}
                      </div>
                    )}
                  </div>
                  <input className="field xft-name" value={team.name} onChange={(e) => st.getState().updateTeam(team.id, { name: e.target.value.slice(0, 24) })} placeholder="团队名称" data-ui="team-name" />
                  <div className="xft-colors">
                    {TEAM_COLORS.map((c) => <button key={c} className={`xft-dot ${team.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => st.getState().updateTeam(team.id, { color: c })} aria-label="团队颜色" />)}
                  </div>
                  <button className="btn small ghost" onClick={() => { const nid = st.getState().duplicateTeam(team.id); if (nid) { setSelectedId(nid); setDraft(null); } }} data-tip="复制团队" data-ui="team-duplicate"><Icon name="copy" size={12} /></button>
                  {teams.length > 1 && (confirmDel === team.id
                    ? <span className="xft-del-confirm">删除？<button className="btn small danger" onClick={() => deleteTeam(team.id)}>确认</button><button className="btn small ghost" onClick={() => setConfirmDel(null)}>取消</button></span>
                    : <button className="btn small ghost" onClick={() => setConfirmDel(team.id)} data-tip="删除团队" data-ui="team-delete"><Icon name="trash" size={12} /></button>)}
                </div>
                <div className="xft-fields">
                  <input className="field" value={team.description} onChange={(e) => st.getState().updateTeam(team.id, { description: e.target.value.slice(0, 80) })} placeholder="团队定位（一句话）" data-ui="team-desc" />
                  <textarea className="field xft-directive" rows={2} value={team.directive} onChange={(e) => st.getState().updateTeam(team.id, { directive: e.target.value.slice(0, 400) })} placeholder="团队工作准则：小方如何分工、汇总、验收" data-ui="team-directive" />
                </div>
                <div className="xft-members-head">
                  <b>下属成员</b><span className="faint">{team.members.length} 人</span>
                  <button className="btn small primary xft-add-member" onClick={startNew} data-ui="team-add-member"><Icon name="plus" size={12} />添加下属</button>
                </div>
                <div className="xft-members">
                  {team.members.length === 0 && !draft && <div className="xft-empty">还没有下属。添加成员并给 TA 选头像、写职责和专长，小方就会在合适的任务里把活派给 TA。</div>}
                  {team.members.map((m) => (
                    <div key={m.id} className="xft-member">
                      <MemberAvatarView avatar={m.avatar} size={34} />
                      <div className="xft-member-info">
                        <b>{m.name}<span>{m.role}</span></b>
                        <div className="xft-tags">{m.skills.length ? m.skills.slice(0, 5).map((s) => <em key={s}>{s}</em>) : <em>通用</em>}<i className="xft-model-tag">{m.model || '跟随当前模型'}</i></div>
                      </div>
                      <button className="btn small ghost" onClick={() => startEdit(m)} aria-label="编辑成员" data-ui="team-member-edit"><Icon name="edit" size={12} /></button>
                      <button className="btn small ghost" onClick={() => st.getState().removeMember(team.id, m.id)} aria-label="删除成员" data-ui="team-member-del"><Icon name="trash" size={12} /></button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>

        {draft && team && (
          <div className="xft-editor" data-ui="team-editor">
            <div className="xft-editor-head"><b>{draft.id ? '编辑下属' : '添加下属'}</b>
              <button className="btn small ghost" onClick={() => setDraft(null)} aria-label="关闭编辑"><Icon name="x" size={12} /></button>
            </div>
            <div className="xft-editor-grid">
              <div className="xft-editor-av">
                <MemberAvatarView avatar={draft.avatar} size={52} />
                <button className="btn small ghost" onClick={() => fileRef.current?.click()} data-ui="team-avatar-upload"><Icon name="upload" size={11} />上传头像</button>
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void pickImage(e.target.files?.[0]); e.currentTarget.value = ''; }} />
                <div className="xft-emoji-grid">
                  {AVATAR_EMOJIS.map((em) => (
                    <button key={em} className={`xft-em ${draft.avatar.kind === 'emoji' && draft.avatar.value === em ? 'on' : ''}`} onClick={() => setDraft({ ...draft, avatar: { ...draft.avatar, kind: 'emoji', value: em } })}>{em}</button>
                  ))}
                </div>
                <div className="xft-colors center">
                  {AVATAR_COLORS.map((c) => <button key={c} className={`xft-dot ${draft.avatar.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setDraft({ ...draft, avatar: { ...draft.avatar, color: c } })} aria-label="头像底色" />)}
                </div>
              </div>
              <div className="xft-editor-form">
                <div className="xft-row2">
                  <input className="field" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value.slice(0, 20) })} placeholder="姓名（如：小审）" data-ui="team-member-name" />
                  <input className="field" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value.slice(0, 24) })} placeholder="职位（如：代码审查员）" data-ui="team-member-role" />
                </div>
                <input className="field" value={draft.skills} onChange={(e) => setDraft({ ...draft, skills: e.target.value.slice(0, 120) })} placeholder="专长标签，用顿号或逗号分隔：代码审查、安全、性能" data-ui="team-member-skills" />
                <select className="field" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} data-ui="team-member-model">
                  <option value="">模型：跟随当前模型（{activeModel}）</option>
                  {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                <textarea className="field" rows={3} value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value.slice(0, 1200) })} placeholder="职责与工作准则：这位下属擅长什么、接到任务怎么交付" data-ui="team-member-prompt" />
                <div className="xft-editor-actions">
                  <button className="btn small ghost" onClick={() => setDraft(null)}>取消</button>
                  <button className="btn small primary" onClick={saveDraft} data-ui="team-member-save"><Icon name="check" size={12} />保存成员</button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}