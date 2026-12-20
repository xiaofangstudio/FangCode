// FangCode · 手机端配对：桌面端随时可打开的扫码配对入口（顶栏手机按钮 / 小方快捷入口 / 设置共用同一套逻辑）
import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useApp } from '../core/store';
import { useRemote, newRemoteRoom, newRemoteToken, remoteMobileLink, remotePairQr, relayBase, restartRemoteBridge } from '../core/remote';
import { Icon } from './Icon';

export function RemotePairCard({ onDone }: { onDone?: () => void }) {
  const settings = useApp((s) => s.settings);
  const set = useApp.getState().setSettings;
  const remote = useRemote();
  const relay = relayBase();
  const room = String(settings.remoteRoom || '');
  const token = String(settings.remoteToken || '');
  const ready = remote.status === 'connected';
  const link = remoteMobileLink(room, token);
  const qrPayload = remotePairQr(room, token);
  const [qrUrl, setQrUrl] = useState('');

  useEffect(() => {
    let alive = true;
    if (!qrPayload || !ready) { setQrUrl(''); return; }
    void QRCode.toDataURL(qrPayload, { width: 260, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0e1114ff', light: '#ffffffff' } })
      .then((u) => { if (alive) setQrUrl(u); })
      .catch(() => { if (alive) setQrUrl(''); });
    return () => { alive = false; };
  }, [qrPayload, ready]);

  // 打开配对弹窗即自动开启中继并生成二维码 / 链接，少点一次「开启」
  useEffect(() => {
    if (settings.remoteEnabled && room && token) return;
    const r = room || newRemoteRoom();
    const t = token || newRemoteToken();
    set({ remoteUrl: relay, remoteRoom: r, remoteToken: t, remoteEnabled: true });
    restartRemoteBridge();
  }, []);

  const enableRemote = () => {
    let r = room; let t = token;
    if (!r || !t) { r = newRemoteRoom(); t = newRemoteToken(); }
    set({ remoteUrl: relay, remoteRoom: r, remoteToken: t, remoteEnabled: true });
    restartRemoteBridge();
    useApp.getState().toast('手机端中继已开启，正在连接…', 'ok');
  };
  const disableRemote = () => {
    set({ remoteEnabled: false });
    restartRemoteBridge();
  };
  const regenPair = () => {
    const r = newRemoteRoom();
    const t = newRemoteToken();
    set({ remoteUrl: relay, remoteRoom: r, remoteToken: t });
    if (settings.remoteEnabled) restartRemoteBridge();
    useApp.getState().toast('配对码已重置，旧二维码立即失效', 'ok');
  };

  return (
    <div className="remote-card" data-ui="remote-box">
      <div className="remote-status-row">
        <span className={`tag ${remote.status === 'connected' ? 'ok' : remote.status === 'error' ? 'error' : ''}`} data-ui="remote-status">
          中继：{remote.status === 'connected' ? '已连接' : remote.status === 'connecting' ? '连接中…' : remote.status === 'error' ? '连接失败' : '未开启'}
        </span>
        <span className="tag" data-ui="remote-mobile-status">手机：{remote.status === 'connected' ? (remote.mobileOnline ? '在线' : '等待连接') : '—'}</span>
        <span className="grow" />
        <button className={`switch ${settings.remoteEnabled ? 'on' : ''}`} role="switch" aria-checked={!!settings.remoteEnabled} onClick={() => settings.remoteEnabled ? disableRemote() : enableRemote()} aria-label="开关手机端连接"><i /></button>
      </div>
      {remote.error && <div className="plugin-err">{remote.error}</div>}
      {settings.remoteEnabled && remote.status === 'error' && (
        <button className="btn small" onClick={() => restartRemoteBridge()} data-ui="remote-retry">立即重试连接</button>
      )}
      {!settings.remoteEnabled && (
        <button className="btn primary remote-enable-btn" onClick={enableRemote} data-ui="remote-enable">
          <Icon name="smartphone" size={14} />开启手机端连接
        </button>
      )}
      {settings.remoteEnabled && (
        <div className="remote-main">
          <div className="remote-qr-box" data-ui="remote-qr-box">
            {ready && qrUrl
              ? <img data-ui="remote-qr" src={qrUrl} alt="手机扫码配对" />
              : <span className="remote-qr-ph">{remote.status === 'error' ? '中继连接失败，正在自动重试…' : remote.status === 'connected' ? '生成配对二维码中…' : '正在连接中继，连上后再扫码…'}</span>}
          </div>
          <div className="remote-info">
            <div className="remote-line"><span className="faint">配对码</span><span className="tag" data-ui="remote-room">{room || '—'}</span></div>
            <ol className="remote-steps">
              <li>手机打开 <b>FangCode</b> App 扫左侧二维码，或点右侧「复制链接」后打开 App，会自动连上。</li>
              <li>不同网络、电脑关机都不影响配对；绑定后一直保持，除非你在手机端点解除。</li>
            </ol>
            {ready && link ? (
              <div className="remote-link-row">
                <input className="field dir-field" readOnly value={link} data-ui="remote-link" title={link} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn small primary" data-ui="remote-copy-link" onClick={() => { void navigator.clipboard?.writeText(link).then(() => useApp.getState().toast('手机端链接已复制，发到手机打开即可配对', 'ok')).catch(() => useApp.getState().toast('复制失败', 'warn')); }}><span>复制链接</span></button>
              </div>
            ) : <div className="faint" style={{ fontSize: 11 }}>{!settings.remoteEnabled ? '' : ready ? '正在生成备用链接…' : '中继连接成功后显示二维码与备用链接'}</div>}
            <div className="remote-actions">
              <span className="remote-relay" title={relay}>固定中继 <b>{relay}</b></span>
              <button type="button" className="btn small ghost" data-ui="remote-new-room" onClick={regenPair}><Icon name="refresh" size={11} />重置配对</button>
              {onDone && <button type="button" className="btn small primary" onClick={onDone}><Icon name="check" size={11} />好了</button>}
            </div>
          </div>
        </div>
      )}
      {!settings.remoteEnabled && (
        <div className="remote-off-tip">开启后生成配对二维码：手机扫码一次长期有效，不用账号、不用验证码，不在同一局域网也能连接。</div>
      )}
    </div>
  );
}

export function RemotePairDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="xft-overlay remote-overlay" data-ui="remote-dialog" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="xft-modal remote-modal" role="dialog" aria-modal="true" aria-label="手机端配对">
        <div className="xft-head">
          <div className="xft-title"><Icon name="smartphone" size={15} /><b>手机端配对</b><span className="faint">扫码即连 · 无需账号</span></div>
          <button className="btn small ghost" onClick={onClose} aria-label="关闭" data-ui="remote-dialog-close"><Icon name="x" size={13} /></button>
        </div>
        <div className="remote-modal-body">
          <RemotePairCard onDone={onClose} />
        </div>
      </div>
    </div>
  );
}