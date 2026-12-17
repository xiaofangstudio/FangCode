// FangCode · 生图模型客户端
// 统一接入任意能返回透明底（RGBA PNG）的图片生成 API：OpenAI Images 兼容、Gemini 原生、自定义 JSON。
import { readImageLocal, writeWorkspaceBinary } from './localfs';
import type { ImageModelConfig, ImageProtocol } from './types';

export interface ImagePreset {
  key: string;
  name: string;
  protocol: ImageProtocol;
  baseUrl: string;
  model: string;
  desc: string;
  extraJson?: string;
}

/** 面板里「添加」按钮的预设，全部可改；透明底是否生效取决于具体模型与额外参数 */
export const IMAGE_PRESETS: ImagePreset[] = [
  {
    key: 'openai', name: 'OpenAI GPT Image', protocol: 'openai-images',
    baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1',
    desc: '自动发送 background=transparent、output_format=png，返回 RGBA PNG',
  },
  {
    key: 'gemini', name: 'Gemini 图片 API', protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash-image',
    desc: '原生 generateContent，imageConfig.aspectRatio 随比例传入；PNG 透明底取决于模型返回',
    extraJson: '{}',
  },
  {
    key: 'ark', name: '火山方舟 Seedream', protocol: 'openai-images',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seedream-4-0-250828',
    desc: 'OpenAI 兼容 images 接口；按模型文档在额外参数里补透明底字段',
  },
  {
    key: 'custom', name: '自定义透明底 API', protocol: 'custom-json',
    baseUrl: 'https://your-api.example.com/v1/images/generations', model: 'your-image-model',
    desc: '任意 HTTP JSON 接口；在额外参数里写厂商要求的透明底字段，如 {"transparent":true}',
  },
];

export function imageProtocolLabel(p: ImageProtocol): string {
  return p === 'openai-images' ? 'OpenAI Images' : p === 'gemini' ? 'Gemini 原生' : '自定义 JSON';
}

export interface ImageGenRequest {
  prompt: string;
  name?: string;
  ratio?: string;
  size?: string;
  quality?: string;
  transparent?: boolean;
  strictTransparent?: boolean;
  references?: string[];
  outputPath?: string;
  modelId?: string;
  extra?: Record<string, unknown>;
  /** 项目根目录：有值时把输出图片写入 outputPath；未选择项目则只产出对话产物 */
  root?: string;
}

export interface ImageAlphaInfo {
  hasAlpha: boolean;
  transparentRatio: number;
  maxAlpha: number;
}

export interface ImageGenResult {
  ok: boolean;
  error?: string;
  modelName?: string;
  model?: string;
  protocol?: ImageProtocol;
  path?: string;
  saved?: boolean;
  artifactTitle?: string;
  previewDataUrl?: string;
  mime?: string;
  bytes?: number;
  width?: number;
  height?: number;
  ratio?: string;
  alpha?: ImageAlphaInfo;
  warnings?: string[];
}

const SIZE_BY_RATIO: Record<string, string> = {
  '1:1': '1024x1024', '4:3': '1536x1024', '3:4': '1024x1536', '3:2': '1536x1024', '2:3': '1024x1536',
  '16:9': '1536x1024', '9:16': '1024x1536', '5:4': '1536x1024', '4:5': '1024x1536', '21:9': '1536x1024',
};

const GEMINI_RATIOS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']);

export function imageSizeForRatio(ratio?: string): string {
  return SIZE_BY_RATIO[(ratio ?? '1:1').trim()] ?? '1024x1024';
}

function cleanKey(raw: string): string {
  return String(raw ?? '').trim().replace(/^Bearer\s+/i, '').trim();
}

interface SpecialExtra { body: Record<string, unknown>; headers: Record<string, string>; omit: Set<string> }

/** 额外参数里的约定开关：_headers 追加/覆盖请求头；_omit 删除默认字段（严格 schema 的厂商）；其余合并进请求体 */
function splitSpecialExtra(extra: Record<string, unknown>): SpecialExtra {
  const body: Record<string, unknown> = {};
  const headers: Record<string, string> = {};
  const omit = new Set<string>();
  for (const [k, v] of Object.entries(extra)) {
    if (k === '_headers' && v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [hk, hv] of Object.entries(v as Record<string, unknown>)) if (hv !== undefined && hv !== null && String(hv)) headers[hk] = String(hv);
    } else if (k === '_omit' && Array.isArray(v)) {
      for (const x of v) omit.add(String(x));
    } else if (v !== undefined) {
      body[k] = v;
    }
  }
  return { body, headers, omit };
}

function parseExtra(raw?: string): Record<string, unknown> | { __error: string } {
  if (!raw || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { __error: '额外参数必须是 JSON 对象，例如 {"transparent":true}' };
    return v as Record<string, unknown>;
  } catch (e: any) {
    return { __error: `额外参数不是合法 JSON：${String(e?.message ?? e).slice(0, 100)}` };
  }
}

function sniffMime(b64: string): string {
  try {
    const head = atob(b64.slice(0, 24));
    if (head.startsWith('\x89PNG')) return 'image/png';
    if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
    if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
    if (head.startsWith('GIF8')) return 'image/gif';
  } catch { /* ignore */ }
  return '';
}

function dataUrlFromBase64(b64Raw: string, mimeHint?: string): { url: string; b64: string; mime: string } {
  const raw = String(b64Raw ?? '').trim();
  const m = raw.match(/^data:([^;,]+)?;base64,(.+)$/i);
  if (m) {
    const mime = m[1] || sniffMime(m[2]) || 'image/png';
    return { url: raw, b64: m[2], mime };
  }
  const b64 = raw.replace(/^data:[^,]+,/, '').replace(/\s+/g, '');
  const mime = mimeHint || sniffMime(b64) || 'image/png';
  return { url: `data:${mime};base64,${b64}`, b64, mime };
}

/** 从各家返回的 JSON 中找出图片（base64 优先，其次 URL） */
function findImagePayload(json: any): { kind: 'b64' | 'url'; value: string; mime?: string } | null {
  let urlHit: { kind: 'b64' | 'url'; value: string } | null = null;
  const seen = new Set<any>();
  const walk = (node: any, depth: number): { kind: 'b64' | 'url'; value: string; mime?: string } | null => {
    if (!node || depth > 8 || typeof node !== 'object' || seen.has(node)) return null;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) { const r = walk(item, depth + 1); if (r) return r; }
      return null;
    }
    // 1) inlineData / inline_data（Gemini 原生）
    for (const key of ['inlineData', 'inline_data']) {
      const v = node[key];
      if (v && typeof v === 'object' && typeof v.data === 'string' && v.data.length > 32) {
        return { kind: 'b64', value: v.data, mime: v.mimeType ?? v.mime_type };
      }
    }
    // 2) 各家 base64 字段
    for (const key of ['b64_json', 'bytesBase64Encoded', 'image_base64', 'imageBase64', 'base64', 'b64']) {
      const v = node[key];
      if (typeof v === 'string' && v.length > 32) return { kind: 'b64', value: v };
    }
    // 3) 直接 data:image 字符串字段（如 data[0].image / imageData）
    for (const key of ['image', 'imageData', 'image_data', 'result']) {
      const v = node[key];
      if (typeof v === 'string' && /^data:image\//i.test(v)) return { kind: 'b64', value: v };
    }
    // 4) URL 字段（先记下，等全部扫完 base64 再兜底，避免拿到参考图 URL）
    for (const key of ['image_url', 'imageUrl', 'url']) {
      const v = node[key];
      const u = typeof v === 'string' ? v : (v && typeof v === 'object' && typeof v.url === 'string' ? v.url : '');
      if (u && !urlHit && (/^https?:\/\//i.test(u) || /^data:image\//i.test(u))) {
        urlHit = { kind: /^data:image\//i.test(u) ? 'b64' : 'url', value: u };
      }
    }
    for (const [k, v] of Object.entries(node)) {
      if (['inlineData', 'inline_data', 'b64_json', 'bytesBase64Encoded', 'image_base64', 'imageBase64', 'base64', 'b64'].includes(k)) continue;
      if (v && typeof v === 'object') { const r = walk(v, depth + 1); if (r) return r; }
    }
    return null;
  };
  const found = walk(json, 0);
  if (found) return found;
  if (urlHit) return urlHit;
  return null;
}

async function fetchToDataUrl(url: string): Promise<{ url: string; b64: string; mime: string }> {
  if (/^data:image\//i.test(url)) return dataUrlFromBase64(url);
  let res: Response;
  try {
    res = await fetch(url, { method: 'GET' });
  } catch (e: any) {
    throw new Error(`下载生成图失败（可能被浏览器 CORS 拦截，请让接口直接返回 b64_json / base64）：${String(e?.message ?? e).slice(0, 120)}`);
  }
  if (!res.ok) throw new Error(`下载生成图失败（HTTP ${res.status}）：${url.slice(0, 120)}`);
  const blob = await res.blob();
  const dataUrl = await blobToDataUrl(blob);
  return dataUrlFromBase64(dataUrl, blob.type || 'image/png');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('读取图片 Blob 失败'));
    r.readAsDataURL(blob);
  });
}

async function resolveRef(ref: string): Promise<{ dataUrl: string; mime: string; b64: string }> {
  const raw = String(ref ?? '').trim();
  if (!raw) throw new Error('参考图片路径为空');
  let url: string;
  if (/^data:image\//i.test(raw)) url = raw;
  else if (/^https?:\/\//i.test(raw)) {
    const res = await fetch(raw);
    if (!res.ok) throw new Error(`读取参考图失败（HTTP ${res.status}）：${raw.slice(0, 100)}`);
    url = await blobToDataUrl(await res.blob());
  } else {
    url = await readImageLocal(raw);
    if (/^https?:\/\//i.test(url)) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`读取参考图失败（HTTP ${res.status}）`);
      url = await blobToDataUrl(await res.blob());
    }
  }
  const d = dataUrlFromBase64(url);
  return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
}

async function postJson(url: string, headers: Record<string, string>, body: any, timeoutMs: number): Promise<{ res: Response; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await res.text().catch(() => '');
    return { res, text };
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error(`生图 API 超时（>${Math.round(timeoutMs / 1000)}s）：${url.slice(0, 100)}`);
    throw new Error(`无法连接生图 API：${String(e?.message ?? e).slice(0, 160)}`);
  } finally { clearTimeout(timer); }
}

function errDetail(text: string): string {
  try {
    const j = JSON.parse(text);
    return String(j?.error?.message ?? j?.error?.type ?? j?.message ?? j?.msg ?? '').trim();
  } catch { return ''; }
}

function apiErrorText(stage: string, res: Response, text: string): string {
  const d = errDetail(text);
  if (res.status === 401 || res.status === 403) return `${stage}鉴权失败（${res.status}）：检查生图模型的 API Key 是否正确、是否有该模型权限。${d ? ` ${d}` : ''}`;
  if (res.status === 404) return `${stage}接口地址不存在（404）：检查 Base URL 与模型名。${d ? ` ${d}` : ''}`;
  if (res.status === 429) return `${stage}被限流或额度用尽（429）：稍后重试或更换生图模型。${d ? ` ${d}` : ''}`;
  return `${stage}失败（HTTP ${res.status}）：${d || text.slice(0, 240) || '无响应体'}`;
}

interface CallOut { dataUrl: string; mime: string; b64: string }

async function callOpenAIImages(cfg: ImageModelConfig, req: ImageGenRequest, model: string, size: string, extra: Record<string, unknown>): Promise<CallOut> {
  const transparent = req.transparent !== false;
  const key = cleanKey(cfg.apiKey);
  const refs = (req.references ?? []).map((x) => String(x ?? '').trim()).filter(Boolean);
  let base = cfg.baseUrl.trim().replace(/\/+$/, '');
  const sp = splitSpecialExtra(extra);
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, ...sp.headers };

  if (refs.length) {
    // 带参考图 → /images/edits（multipart/form-data）
    let url = base;
    if (/\/images\/generations$/i.test(url)) url = url.replace(/\/images\/generations$/i, '/images/edits');
    else if (!/\/images\/edits$/i.test(url)) url = `${url}/images/edits`;
    const fields: Record<string, string> = {
      model, prompt: req.prompt, size, n: '1',
      background: transparent ? 'transparent' : 'auto', output_format: 'png',
    };
    if (req.quality && ['low', 'medium', 'high', 'auto'].includes(req.quality)) fields.quality = req.quality;
    for (const [k, v] of Object.entries(sp.body)) {
      if (v === undefined || v === null) continue;
      fields[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
    }
    for (const k of sp.omit) delete fields[k];
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    for (let i = 0; i < refs.length; i++) {
      const r = await resolveRef(refs[i]);
      const bin = Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0));
      const ext = r.mime.split('/')[1] || 'png';
      form.append(refs.length === 1 ? 'image' : 'image[]', new Blob([bin], { type: r.mime }), `ref-${i}.${ext}`);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 240000);
    try {
      const res = await fetch(url, { method: 'POST', headers, body: form, signal: ctrl.signal });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && /^image\//i.test(ct)) {
        const d = dataUrlFromBase64(await blobToDataUrl(await res.blob()), ct);
        return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
      }
      const text = await res.text().catch(() => '');
      if (!res.ok) throw new Error(apiErrorText('生图 API', res, text));
      let json: any; try { json = JSON.parse(text); } catch { throw new Error(`生图 API 返回的不是 JSON：${text.slice(0, 160)}`); }
      const hit = findImagePayload(json);
      if (!hit) throw new Error(`生图 API 返回成功但找不到图片字段：${text.slice(0, 200)}`);
      const d = hit.kind === 'b64' ? dataUrlFromBase64(hit.value, hit.mime) : await fetchToDataUrl(hit.value);
      return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
    } catch (e: any) {
      if (e?.name === 'AbortError') throw new Error('生图 API 超时（>240s）');
      if (String(e?.message ?? '').startsWith('无法') || String(e?.message ?? '').includes('Failed to fetch')) throw new Error(`无法连接生图 API：${String(e?.message ?? e).slice(0, 160)}`);
      throw e;
    } finally { clearTimeout(timer); }
  }

  // 纯文字生图 → /images/generations（JSON）
  let url = base;
  if (!/\/images\/(generations|edits)$/i.test(url)) url = `${url}/images/generations`;
  else if (/\/images\/edits$/i.test(url)) url = url.replace(/\/images\/edits$/i, '/images/generations');
  headers['Content-Type'] = 'application/json';
  const body: Record<string, unknown> = {
    model, prompt: req.prompt, n: 1, size: size || '1024x1024',
    background: transparent ? 'transparent' : 'auto', output_format: 'png', response_format: 'b64_json',
  };
  if (req.quality && ['low', 'medium', 'high', 'auto'].includes(req.quality)) body.quality = req.quality;
  for (const [k, v] of Object.entries(sp.body)) if (v !== undefined) body[k] = v;
  for (const k of sp.omit) delete body[k];
  const { res, text } = await postJson(url, headers, body, 240000);
  const ct = res.headers.get('content-type') || '';
  if (!res.ok) throw new Error(apiErrorText('生图 API', res, text));
  if (/^image\//i.test(ct)) {
    const d = dataUrlFromBase64(text, ct);
    return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
  }
  let json: any; try { json = JSON.parse(text); } catch { throw new Error(`生图 API 返回的不是 JSON：${text.slice(0, 160)}`); }
  const hit = findImagePayload(json);
  if (!hit) {
    const d2 = errDetail(text);
    throw new Error(`生图 API 返回成功但找不到图片字段${d2 ? `：${d2}` : `：${text.slice(0, 200)}`}`);
  }
  const d = hit.kind === 'b64' ? dataUrlFromBase64(hit.value, hit.mime) : await fetchToDataUrl(hit.value);
  return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
}

async function callGemini(cfg: ImageModelConfig, req: ImageGenRequest, model: string, ratio: string, extra: Record<string, unknown>): Promise<CallOut> {
  const key = cleanKey(cfg.apiKey);
  const base = cfg.baseUrl.trim().replace(/\/+$/, '');
  const url = /:generateContent$/i.test(base) ? base : `${base}/models/${encodeURIComponent(model)}:generateContent`;
  const parts: any[] = [{ text: req.prompt }];
  for (const ref of req.references ?? []) {
    if (!String(ref ?? '').trim()) continue;
    const r = await resolveRef(ref);
    parts.push({ inline_data: { mime_type: r.mime, data: r.b64 } });
  }
  const generationConfig: Record<string, unknown> = { responseModalities: ['TEXT', 'IMAGE'] };
  if (req.transparent !== false) generationConfig.responseMimeType = 'image/png';
  if (GEMINI_RATIOS.has(ratio)) generationConfig.imageConfig = { aspectRatio: ratio };
  const sp = splitSpecialExtra(extra);
  const body: Record<string, unknown> = { contents: [{ role: 'user', parts }], generationConfig };
  for (const [k, v] of Object.entries(sp.body)) {
    if (k === 'generationConfig' && v && typeof v === 'object') body.generationConfig = { ...generationConfig, ...(v as any) };
    else if (v !== undefined) body[k] = v;
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-goog-api-key': key, ...sp.headers };
  const { res, text } = await postJson(url, headers, body, 240000);
  if (!res.ok) throw new Error(apiErrorText('Gemini 生图 API', res, text));
  let json: any; try { json = JSON.parse(text); } catch { throw new Error(`Gemini 生图返回的不是 JSON：${text.slice(0, 160)}`); }
  const hit = findImagePayload(json);
  if (!hit) {
    const block = json?.promptFeedback?.blockReason || json?.candidates?.[0]?.finishReason || '';
    throw new Error(`Gemini 没有返回图片${block ? `（${block}）` : '：模型可能只回了文字或安全策略拦截'}：${text.slice(0, 180)}`);
  }
  const d = hit.kind === 'b64' ? dataUrlFromBase64(hit.value, hit.mime) : await fetchToDataUrl(hit.value);
  return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
}

async function callCustomJson(cfg: ImageModelConfig, req: ImageGenRequest, model: string, size: string, extra: Record<string, unknown>): Promise<CallOut> {
  const key = cleanKey(cfg.apiKey);
  const url = cfg.baseUrl.trim();
  const transparent = req.transparent !== false;
  const sp = splitSpecialExtra(extra);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  Object.assign(headers, sp.headers);
  const refs = (req.references ?? []).map((x) => String(x ?? '').trim()).filter(Boolean);
  const body: Record<string, unknown> = {
    model, prompt: req.prompt, n: 1, size: size || '1024x1024',
    background: transparent ? 'transparent' : 'auto', output_format: 'png',
  };
  if (req.ratio) body.aspect_ratio = req.ratio;
  if (req.quality) body.quality = req.quality;
  if (refs.length) {
    body.images = [];
    for (const ref of refs) (body.images as string[]).push((await resolveRef(ref)).dataUrl);
  }
  for (const [k, v] of Object.entries(sp.body)) if (v !== undefined) body[k] = v;
  for (const k of sp.omit) delete body[k];
  const { res, text } = await postJson(url, headers, body, 240000);
  const ct = res.headers.get('content-type') || '';
  if (!res.ok) throw new Error(apiErrorText('自定义生图 API', res, text));
  if (/^image\//i.test(ct)) {
    const d = dataUrlFromBase64(text, ct);
    return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
  }
  let json: any; try { json = JSON.parse(text); } catch { throw new Error(`自定义生图 API 返回的不是 JSON：${text.slice(0, 160)}`); }
  const hit = findImagePayload(json);
  if (!hit) throw new Error(`自定义生图 API 返回成功但找不到图片字段：${text.slice(0, 200)}`);
  const d = hit.kind === 'b64' ? dataUrlFromBase64(hit.value, hit.mime) : await fetchToDataUrl(hit.value);
  return { dataUrl: d.url, mime: d.mime, b64: d.b64 };
}

/** 在浏览器/WebView 里把图片画到 canvas 上，测量尺寸并检测真实透明通道 */
export function inspectImageAlpha(dataUrl: string): Promise<{ width: number; height: number; alpha: ImageAlphaInfo }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const nw = img.naturalWidth || img.width, nh = img.naturalHeight || img.height;
        const maxSide = 1024;
        const scale = Math.min(1, maxSide / Math.max(1, Math.max(nw, nh)));
        const w = Math.max(1, Math.round(nw * scale)), h = Math.max(1, Math.round(nh * scale));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        if (!ctx) { reject(new Error('无法创建画布检测透明通道')); return; }
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        let transparent = 0, maxAlpha = 0;
        const total = w * h;
        for (let i = 3; i < data.length; i += 4) {
          const a = data[i];
          if (a > maxAlpha) maxAlpha = a;
          if (a < 16) transparent++;
        }
        const ratio = total ? transparent / total : 0;
        resolve({
          width: nw, height: nh,
          alpha: { hasAlpha: ratio >= 0.002 || maxAlpha < 255, transparentRatio: Math.round(ratio * 10000) / 10000, maxAlpha },
        });
      } catch (e: any) { reject(new Error(`检测透明通道失败：${String(e?.message ?? e)}`)); }
    };
    img.onerror = () => reject(new Error('生图 API 返回的图片数据无法解码'));
    img.src = dataUrl;
  });
}

export function resolveImageModel(models: ImageModelConfig[], activeId: string, modelId?: string): ImageModelConfig | null {
  if (modelId) return models.find((m) => m.id === modelId) ?? null;
  return models.find((m) => m.id === activeId) ?? models.find((m) => m.enabled) ?? null;
}

export async function generateImageAsset(cfg: ImageModelConfig | null, req: ImageGenRequest): Promise<ImageGenResult> {
  if (!cfg) {
    return { ok: false, error: '还没有可用的生图模型：打开「模型」面板 →「生图模型 · 透明底」，添加一个并填写 Base URL、模型名与 API Key，再点「设为生图模型」。' };
  }
  const prompt = String(req.prompt ?? '').trim();
  if (!prompt) return { ok: false, error: 'prompt 不能为空：请先生成描述画面主体、构图、光线、材质的生图提示词。' };
  if (!cfg.baseUrl.trim()) return { ok: false, error: `生图模型「${cfg.name}」缺少接口地址（Base URL）。` };
  if (!cfg.model.trim()) return { ok: false, error: `生图模型「${cfg.name}」缺少模型名。` };
  if (cfg.protocol !== 'custom-json' && !cleanKey(cfg.apiKey)) {
    return { ok: false, error: `生图模型「${cfg.name}」缺少 API Key：到「模型」面板 → 生图模型填写后重试。` };
  }
  const parsedExtra = parseExtra(cfg.extraJson);
  if ('__error' in parsedExtra) return { ok: false, error: `生图模型「${cfg.name}」${parsedExtra.__error}` };
  const extra: Record<string, unknown> = { ...parsedExtra, ...(req.extra ?? {}) };
  const ratio = String(req.ratio ?? '1:1').trim() || '1:1';
  const size = String(req.size ?? '').trim() || imageSizeForRatio(ratio);
  const model = cfg.model.trim();
  const warnings: string[] = [];
  const transparent = req.transparent !== false;

  try {
    let raw: CallOut;
    if (cfg.protocol === 'gemini') raw = await callGemini(cfg, { ...req, transparent }, model, ratio, extra);
    else if (cfg.protocol === 'custom-json') raw = await callCustomJson(cfg, { ...req, transparent }, model, size, extra);
    else raw = await callOpenAIImages(cfg, { ...req, transparent }, model, size, extra);

    const metrics = await inspectImageAlpha(raw.dataUrl);
    const pngMime = raw.mime === 'image/jpeg' ? 'image/jpeg' : raw.mime;
    if (transparent && !metrics.alpha.hasAlpha) {
      const msg = `请求了透明底，但 ${model} 返回的图片完全不透明（可能是 JPEG 或不支持透明底的模型）。换用支持透明底的模型/接口，或在「额外参数」里补上厂商要求的透明底字段（如 {"transparent":true}）；live 分层素材需要真实 RGBA 透明通道。`;
      if (req.strictTransparent) {
        return { ok: false, error: msg, modelName: cfg.name, model, protocol: cfg.protocol, alpha: metrics.alpha, width: metrics.width, height: metrics.height, warnings: [msg] };
      }
      warnings.push(msg);
    }
    if (transparent && pngMime === 'image/jpeg') warnings.push('接口返回的是 JPEG（无 alpha 通道），已按原格式保存；透明底需要 PNG/WebP。');

    let savedPath: string | undefined;
    let saved = false;
    const outPath = String(req.outputPath ?? '').trim().replace(/^\.?[\\/]+/, '').replace(/\\/g, '/');
    if (outPath) {
      if (!req.root) {
        warnings.push('当前未选择项目：图片只保留在对话产物与预览里，没有写入磁盘。选择项目后把 output_path 设为项目内相对路径即可自动落盘。');
      } else {
        try {
          savedPath = await writeWorkspaceBinary(req.root, outPath, raw.b64);
          saved = true;
        } catch (e: any) {
          warnings.push(`写入项目文件失败：${String(e?.message ?? e).slice(0, 140)}`);
        }
      }
    }

    const safeName = (req.name || 'image').trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 40) || 'image';
    return {
      ok: true, modelName: cfg.name, model, protocol: cfg.protocol,
      path: savedPath || (outPath || undefined), saved,
      artifactTitle: `${safeName}.png`,
      previewDataUrl: raw.dataUrl, mime: raw.mime, bytes: Math.floor((raw.b64.length * 3) / 4),
      width: metrics.width, height: metrics.height, ratio, alpha: metrics.alpha,
      warnings: warnings.length ? warnings : undefined,
    };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 500), modelName: cfg.name, model, protocol: cfg.protocol };
  }
}