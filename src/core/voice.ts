// FangCode · 语音识别桥：优先 WebView2 / Edge 在线听写，失败时回退 Windows System.Speech 离线听写
import { isTauri, nativeInvoke } from './native';

export type VoiceEvent =
  | { type: 'ready'; lang?: string; engine?: 'online' | 'native' }
  | { type: 'speech' }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string; confidence?: number }
  | { type: 'error'; message: string }
  | { type: 'end' };

/** stop() 是“软停”：只截断采集，仍等待最后一段识别结果；cancel() 是硬取消，直接丢弃。 */
export type VoiceStop = (() => void) & { cancel?: () => void };

export function hasNativeVoice(): boolean {
  return isTauri();
}

export function hasWebVoice(): boolean {
  const w = window as any;
  return !!(w.webkitSpeechRecognition || w.SpeechRecognition);
}

export function hasVoice(): boolean {
  return hasWebVoice() || hasNativeVoice();
}

export async function startNativeVoice(lang: string, onEvent: (e: VoiceEvent) => void): Promise<VoiceStop> {
  if (!isTauri()) throw new Error('本机语音识别仅在桌面应用中可用');
  let stopped = false;
  let busy = false;
  let timer: number | null = null;
  let finishTimer: number | null = null;
  const end = (killChild = false) => {
    if (stopped) return;
    stopped = true;
    if (timer !== null) { window.clearInterval(timer); timer = null; }
    if (finishTimer !== null) { window.clearTimeout(finishTimer); finishTimer = null; }
    if (killChild) void nativeInvoke('voice_stop').catch(() => undefined);
  };
  await nativeInvoke<boolean>('voice_start', { lang: lang || 'zh-CN' });
  timer = window.setInterval(async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      const lines = await nativeInvoke<string[]>('voice_poll');
      for (const raw of lines) {
        if (stopped) break;
        const line = String(raw ?? '');
        const i = line.indexOf('\t');
        const kind = i >= 0 ? line.slice(0, i) : line;
        const rest = i >= 0 ? line.slice(i + 1) : '';
        if (kind === 'READY') onEvent({ type: 'ready', lang: rest.trim(), engine: 'native' });
        else if (kind === 'SPEECH') onEvent({ type: 'speech' });
        else if (kind === 'PARTIAL') onEvent({ type: 'partial', text: rest.replace(/\s+/g, ' ').trim() });
        else if (kind === 'FINAL') {
          const [text, conf] = rest.split('\t');
          const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
          if (clean) onEvent({ type: 'final', text: clean, confidence: conf ? Number(conf) : undefined });
        } else if (kind === 'ERROR') {
          onEvent({ type: 'error', message: rest.trim() || '未知错误' });
          end(true);
          return;
        } else if (kind === 'END') {
          onEvent({ type: 'end' });
          end(false);
          return;
        }
      }
    } catch (e) {
      onEvent({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      end(false);
    } finally {
      busy = false;
    }
  }, 110);
  const requestStop = () => {
    if (stopped || finishTimer !== null) return;
    // 通知识别脚本结束采集并继续把最后一句识别完
    void nativeInvoke('voice_finish').catch(() => undefined);
    finishTimer = window.setTimeout(() => {
      finishTimer = null;
      if (stopped) return;
      end(false);
      onEvent({ type: 'end' });
    }, 2600);
  };
  const cancel = () => { end(true); };
  const ret = requestStop as VoiceStop;
  ret.cancel = cancel;
  return ret;
}

/** 在线听写（Edge / Chromium SpeechRecognition）：准确率远高于 System.Speech 离线听写 */
function startWebVoice(
  lang: string,
  onEvent: (e: VoiceEvent) => void,
  onFatal: (reason: 'network' | 'not-allowed' | 'no-mic' | 'other', detail?: string) => void,
): VoiceStop {
  const w = window as any;
  const SR = w.webkitSpeechRecognition || w.SpeechRecognition;
  if (!SR) { onFatal('other', 'NO_WEB'); return Object.assign(() => {}, { cancel: () => {} }); }
  const rec = new SR();
  const norm = (lang || 'zh-CN').trim();
  rec.lang = norm.toLowerCase().startsWith('zh') ? 'zh-CN' : norm;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 3;

  let stopped = false; // 硬取消或致命错误
  let stopping = false; // 已截断采集，正在等最后一段 final
  let ended = false;
  let started = false;
  let restartTimer: number | undefined;
  let stopTimer: number | undefined;
  let lastFinal = '';
  let interim = '';

  const clearRestart = () => { if (restartTimer) { window.clearTimeout(restartTimer); restartTimer = undefined; } };
  const clearStopTimer = () => { if (stopTimer) { window.clearTimeout(stopTimer); stopTimer = undefined; } };
  const abortRec = () => { try { rec.abort(); } catch { /* ignore */ } };

  const finishAndEmitEnd = () => {
    if (stopped || ended) return;
    ended = true;
    clearRestart();
    clearStopTimer();
    // 浏览器停采后如果没来得及给出 final，就把尾部的临时文本兜底落成 final
    if (interim) {
      const tail = interim;
      interim = '';
      lastFinal += tail;
      onEvent({ type: 'final', text: tail, confidence: 0.8 });
    }
    lastFinal = '';
    onEvent({ type: 'end' });
  };

  const kill = (reason: 'network' | 'not-allowed' | 'no-mic' | 'other', detail?: string) => {
    if (stopped || ended) return;
    stopped = true;
    ended = true;
    clearRestart();
    clearStopTimer();
    abortRec();
    onFatal(reason, detail);
  };

  rec.onstart = () => {
    if (stopped || ended) return;
    if (!started) {
      started = true;
      onEvent({ type: 'ready', lang: rec.lang, engine: 'online' });
    }
  };

  rec.onresult = (ev: any) => {
    if (stopped || ended) return;
    let finalStr = '';
    let interimStr = '';
    try {
      const n = ev.results?.length ?? 0;
      for (let i = 0; i < n; i++) {
        const res = ev.results[i];
        const text = res?.[0]?.transcript ?? '';
        if (res?.isFinal) finalStr += text;
        else interimStr += text;
      }
    } catch { return; }
    // 识别器可能对已最终片段做修订：能续接就只发新增片段，否则按整段替换发送
    if (finalStr.length > lastFinal.length && finalStr.startsWith(lastFinal)) {
      const delta = finalStr.slice(lastFinal.length).trim();
      lastFinal = finalStr;
      if (delta && !stopping) onEvent({ type: 'final', text: delta, confidence: 0.9 });
      else if (delta && stopping) {
        // 软停后浏览器仍会补发最终结果，必须接收并落进输入框
        onEvent({ type: 'final', text: delta, confidence: 0.9 });
      }
    } else if (finalStr.length > lastFinal.length && finalStr.indexOf(lastFinal) >= 0) {
      lastFinal = finalStr;
      const delta = finalStr.trim();
      if (delta) onEvent({ type: 'final', text: delta, confidence: 0.9 });
    }
    const nextInterim = interimStr.replace(/\s+/g, ' ').trim();
    if (nextInterim !== interim) {
      interim = nextInterim;
      onEvent({ type: 'partial', text: interim });
    }
  };

  rec.onerror = (ev: any) => {
    if (stopped || ended) return;
    const err = String(ev?.error ?? '');
    if (err === 'no-speech' || err === 'aborted') return;
    if (err === 'network' || err === 'service-not-allowed') { kill('network', err); return; }
    if (err === 'language-not-supported') { kill('network', err); return; }
    if (err === 'not-allowed') { kill('not-allowed', err); return; }
    if (err === 'audio-capture') { kill('no-mic', err); return; }
    kill('other', err);
  };

  rec.onend = () => {
    if (stopped || ended) return;
    if (stopping) {
      finishAndEmitEnd();
      return;
    }
    // 自动断句/超时：把尾部临时文本落成最终文本，再重启下一段
    if (interim) {
      const tail = interim;
      interim = '';
      lastFinal += tail;
      onEvent({ type: 'final', text: tail, confidence: 0.8 });
    }
    lastFinal = '';
    clearRestart();
    restartTimer = window.setTimeout(() => {
      if (stopped || ended || stopping) return;
      try { rec.start(); } catch { kill('other', 'RESTART'); }
    }, 140);
  };

  try { rec.start(); } catch (e) {
    kill('other', e instanceof Error ? e.message : String(e));
  }

  const requestStop = () => {
    if (stopped || ended || stopping) return;
    stopping = true;
    clearRestart();
    try {
      // 只 stop 不 abort：浏览器会把已采集的语音送完 final 再触发 onend
      rec.stop();
    } catch {
      try { rec.abort(); } catch { /* ignore */ }
      finishAndEmitEnd();
      return;
    }
    stopTimer = window.setTimeout(finishAndEmitEnd, 1800);
  };
  const cancel = () => {
    if (stopped || ended) return;
    stopped = true;
    ended = true;
    clearRestart();
    clearStopTimer();
    abortRec();
  };
  const ret = requestStop as VoiceStop;
  ret.cancel = cancel;
  return ret;
}

/**
 * 统一入口：优先在线听写；无网络 / 服务不可用时自动回退本机离线听写
 */
export async function startBestVoice(lang: string, onEvent: (e: VoiceEvent) => void): Promise<VoiceStop> {
  if (!hasWebVoice()) {
    if (hasNativeVoice()) return startNativeVoice(lang, onEvent);
    throw new Error('当前环境没有可用的语音识别接口');
  }
  let cancelled = false;
  let ended = false;
  let stopRequested = false;
  let stopActive: VoiceStop | null = null;
  let fallingBack = false;
  const emit = (ev: VoiceEvent) => {
    if (cancelled || ended) return;
    if (ev.type === 'end') ended = true;
    onEvent(ev);
  };
  const fallbackNative = async (notify?: boolean) => {
    fallingBack = true;
    if (cancelled) return;
    if (!hasNativeVoice()) {
      emit({ type: 'error', message: '网络不可用，且当前环境无本机离线识别' });
      return;
    }
    if (notify !== false) emit({ type: 'ready', lang, engine: 'native' });
    try {
      const stopNative = await startNativeVoice(lang, emit);
      if (cancelled) { stopNative.cancel?.(); return; }
      stopActive = stopNative;
      if (stopRequested) stopNative();
    } catch (e) {
      emit({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };
  const stopWeb = startWebVoice(lang, emit, (reason, detail) => {
    if (cancelled || ended) return;
    if (reason === 'not-allowed') {
      emit({ type: 'error', message: '麦克风权限被拒绝：请在系统设置允许 FangCode 使用麦克风' });
      return;
    }
    if (reason === 'no-mic') {
      emit({ type: 'error', message: 'NO_MIC' });
      return;
    }
    // 在线识别不可用（断网 / 服务拒绝 / 启动失败）：自动回退离线识别
    void fallbackNative();
  });
  if (!fallingBack) stopActive = stopWeb;
  const requestStop = () => {
    if (cancelled || ended || stopRequested) return;
    stopRequested = true;
    try { stopActive?.(); } catch { /* ignore */ }
  };
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    try { stopActive?.cancel?.(); } catch { /* ignore */ }
  };
  const ret = requestStop as VoiceStop;
  ret.cancel = cancel;
  return ret;
}