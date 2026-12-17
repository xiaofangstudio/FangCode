#!/usr/bin/env python3
"""Generic transparent-image API client for the `live` skill (replaces Antigravity CLI / Nano Banana 3).

Works with any image API that can return a real RGBA PNG:
  * openai-images : OpenAI `/images/generations` + `/images/edits` (also OpenAI-compatible gateways)
  * gemini        : Google Gemini native `:generateContent` (inline_data)
  * custom-json   : any HTTP JSON endpoint; extra body fields come from IMAGE_API_EXTRA

Configure with environment variables (or CLI flags):
  IMAGE_API_PROTOCOL = openai-images | gemini | custom-json   (default: openai-images)
  IMAGE_API_BASE_URL = e.g. https://api.openai.com/v1        (required)
  IMAGE_API_KEY      = API key
  IMAGE_API_MODEL    = model name (default: gpt-image-1)
  IMAGE_API_EXTRA    = JSON object merged into the request body, e.g. '{"transparent":true}'

Python:
    from nb3 import generate
    path = generate(prompt, name="girl", ratio="3:4", images=["src.png"], out="gen", transparent=True)

CLI:
    python3 nb3.py --prompt "..." --name hero --ratio 3:2 [--image ref.png] --out gen [--transparent]
    python3 nb3.py --protocol gemini --base-url https://generativelanguage.googleapis.com/v1beta \
                   --model gemini-2.5-flash-image --prompt "..." --out gen

Standard library only for requests; Pillow optional (used for size / alpha checks).
"""
from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import random
import shutil
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"]
GEMINI_RATIOS = {"1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"}
SIZE_BY_RATIO = {
    "1:1": "1024x1024", "4:3": "1536x1024", "3:4": "1024x1536", "3:2": "1536x1024", "2:3": "1024x1536",
    "16:9": "1536x1024", "9:16": "1024x1536", "5:4": "1536x1024", "4:5": "1024x1536",
}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}
TRANSIENT = ("503", "502", "504", "unavailable", "no capacity", "rate limit", "429", "resource_exhausted",
             "deadline", "timeout", "temporarily", "overloaded")
DEFAULT_PROTOCOL = "openai-images"


class NB3Error(RuntimeError):
    pass


def ratio_value(r: str) -> float:
    a, b = r.split(":")
    return int(a) / int(b)


def nearest_ratio(w: int, h: int) -> str:
    return min(RATIOS, key=lambda r: abs(ratio_value(r) - w / h))


def size_for_ratio(ratio: str) -> str:
    return SIZE_BY_RATIO.get(ratio, "1024x1024")


def _clean_key(raw: str | None) -> str:
    return (raw or "").strip().removeprefix("Bearer ").strip()


def _sniff_mime(data: bytes) -> str:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return "image/png"


def _ext_for_mime(mime: str) -> str:
    return {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}.get(mime, ".png")


def _b64_file(path: Path) -> tuple[str, str]:
    data = path.read_bytes()
    return base64.b64encode(data).decode("ascii"), _sniff_mime(data)


def _parse_extra(raw: str | None) -> dict:
    if not raw or not raw.strip():
        return {}
    try:
        v = json.loads(raw)
    except Exception as e:
        raise NB3Error(f"额外参数不是合法 JSON：{e}")
    if not isinstance(v, dict):
        raise NB3Error("额外参数必须是 JSON 对象，例如 {\"transparent\":true}")
    return v


def has_api_config() -> bool:
    """True when IMAGE_API_* env (or IMAGE_API_CONFIG file) provides a usable endpoint."""
    try:
        _config()
        return True
    except Exception:
        return False


def _find_image(obj) -> tuple[str, str] | None:
    """Return (kind, value) where kind is 'b64' or 'url'."""
    url_hit = None
    seen = set()

    def walk(node, depth=0):
        nonlocal url_hit
        if depth > 8 or node is None or not isinstance(node, (dict, list)):
            return None
        if id(node) in seen:
            return None
        seen.add(id(node))
        if isinstance(node, list):
            for item in node:
                r = walk(item, depth + 1)
                if r:
                    return r
            return None
        for key in ("inlineData", "inline_data"):
            v = node.get(key)
            if isinstance(v, dict) and isinstance(v.get("data"), str) and len(v["data"]) > 32:
                return ("b64", v["data"])
        for key in ("b64_json", "bytesBase64Encoded", "image_base64", "imageBase64", "base64", "b64"):
            v = node.get(key)
            if isinstance(v, str) and len(v) > 32:
                return ("b64", v)
        for key in ("image", "imageData", "image_data", "result"):
            v = node.get(key)
            if isinstance(v, str) and v.startswith("data:image/"):
                return ("b64", v)
        for key in ("image_url", "imageUrl", "url"):
            v = node.get(key)
            u = v if isinstance(v, str) else (v.get("url") if isinstance(v, dict) and isinstance(v.get("url"), str) else "")
            if u and url_hit is None and (u.startswith("http://") or u.startswith("https://") or u.startswith("data:image/")):
                url_hit = ("b64", u) if u.startswith("data:image/") else ("url", u)
        for k, v in node.items():
            if k in ("inlineData", "inline_data", "b64_json", "bytesBase64Encoded", "image_base64", "imageBase64", "base64", "b64"):
                continue
            if isinstance(v, (dict, list)):
                r = walk(v, depth + 1)
                if r:
                    return r
        return None

    found = walk(obj)
    if found:
        return found
    return url_hit


def _http_post(url: str, headers: dict, body: bytes, timeout: int) -> tuple[int, dict, bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), e.read()
    except Exception as e:
        raise NB3Error(f"无法连接生图 API：{e}") from e


def _err_detail(raw: bytes) -> str:
    try:
        j = json.loads(raw.decode("utf-8", "replace"))
        err = j.get("error")
        if isinstance(err, dict):
            return str(err.get("message") or err.get("type") or "").strip()
        return str(err or j.get("message") or j.get("msg") or "").strip()
    except Exception:
        return ""


def _http_error(stage: str, status: int, raw: bytes) -> NB3Error:
    detail = _err_detail(raw) or raw.decode("utf-8", "replace")[:240]
    if status in (401, 403):
        return NB3Error(f"{stage}鉴权失败（{status}）：检查 IMAGE_API_KEY 是否正确、是否有该模型权限。{detail}")
    if status == 404:
        return NB3Error(f"{stage}接口地址或模型不存在（404）：检查 IMAGE_API_BASE_URL 与 IMAGE_API_MODEL。{detail}")
    if status == 429:
        return NB3Error(f"{stage}被限流或额度用尽（429）：稍后重试或更换生图模型。{detail}")
    return NB3Error(f"{stage}失败（HTTP {status}）：{detail}")


def _save_payload(kind: str, value: str, run: Path, name: str, timeout: int) -> tuple[Path, str, bytes]:
    if kind == "url":
        req = urllib.request.Request(value, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = resp.read()
        mime = _sniff_mime(data)
    else:
        if value.startswith("data:image/") and "," in value:
            head, b64 = value.split(",", 1)
            mime = head[5:].split(";")[0] or "image/png"
        else:
            b64 = value
            mime = ""
        data = base64.b64decode(b64)
        mime = mime or _sniff_mime(data)
    dst = run / f"{name}{_ext_for_mime(mime)}"
    dst.write_bytes(data)
    return dst, mime, data


def _multipart(fields: dict[str, str], files: list[tuple[str, str, str, bytes]]) -> tuple[bytes, str]:
    boundary = "----fangcode" + str(random.randint(10**12, 10**13 - 1))
    out = bytearray()
    for k, v in fields.items():
        out += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n".encode("utf-8")
        out += str(v).encode("utf-8") + b"\r\n"
    for field, filename, ctype, data in files:
        out += f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{filename}\"\r\nContent-Type: {ctype}\r\n\r\n".encode("utf-8")
        out += data + b"\r\n"
    out += f"--{boundary}--\r\n".encode("utf-8")
    return bytes(out), f"multipart/form-data; boundary={boundary}"


def _png_header_info(path: Path) -> dict | None:
    """Fallback PNG IHDR reader (no Pillow needed): width/height + whether the color type carries alpha."""
    try:
        data = path.read_bytes()[:64]
        if data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
            return None
        import struct
        w, h, bit_depth, color_type = struct.unpack(">IIBB", data[16:26])
        has_alpha = color_type in (4, 6) or b"tRNS" in path.read_bytes()[:4096]
        return {
            "width": w, "height": h, "format": "PNG", "mode": "RGBA" if has_alpha else "RGB",
            "alpha0": 0.5 if has_alpha else 0.0, "alpha_max": 255 if has_alpha else 0,
            "_header_only": True,
        }
    except Exception:
        return None


def image_info(path: Path) -> dict | None:
    try:
        from PIL import Image
        with Image.open(path) as im:
            info = {"width": im.width, "height": im.height, "format": im.format, "mode": im.mode}
            if "A" in im.getbands():
                h = im.getchannel("A").histogram()
                n = sum(h)
                info["alpha0"] = round(sum(h[:16]) / n, 4)   # treat alpha<16 as empty
                info["alpha_max"] = max(i for i, c in enumerate(h) if c)
            return info
    except Exception:
        return _png_header_info(path)


def has_real_transparency(path: Path, min_empty: float = 0.02) -> bool:
    info = image_info(path) or {}
    return info.get("alpha0", 0) >= min_empty and info.get("alpha_max", 0) > 0


def _split_extra(extra: dict) -> tuple[dict, dict, set]:
    """额外参数里的约定开关：_headers 追加/覆盖请求头；_omit 删除默认字段；其余合并进请求体。"""
    body, headers, omit = {}, {}, set()
    for k, v in (extra or {}).items():
        if k == "_headers" and isinstance(v, dict):
            headers.update({str(a): str(b) for a, b in v.items() if b is not None and str(b) != ""})
        elif k == "_omit" and isinstance(v, list):
            omit.update(str(x) for x in v)
        elif v is not None:
            body[k] = v
    return body, headers, omit


def _config(model=None, protocol=None, base_url=None, api_key=None, extra=None, config_file=None) -> dict:
    cfg = {}
    if config_file:
        p = Path(config_file).expanduser()
        if p.is_file():
            cfg.update(json.loads(p.read_text(encoding="utf-8")))
    if os.environ.get("IMAGE_API_CONFIG"):
        p = Path(os.environ["IMAGE_API_CONFIG"]).expanduser()
        if p.is_file():
            cfg.update(json.loads(p.read_text(encoding="utf-8")))
    env_map = {
        "protocol": os.environ.get("IMAGE_API_PROTOCOL"),
        "base_url": os.environ.get("IMAGE_API_BASE_URL") or os.environ.get("IMAGE_API_URL"),
        "api_key": os.environ.get("IMAGE_API_KEY"),
        "model": os.environ.get("IMAGE_API_MODEL"),
    }
    for k, v in env_map.items():
        if v:
            cfg[k] = v
    if os.environ.get("IMAGE_API_EXTRA"):
        cfg["extra"] = _parse_extra(os.environ.get("IMAGE_API_EXTRA"))
    if protocol:
        cfg["protocol"] = protocol
    if base_url:
        cfg["base_url"] = base_url
    if api_key:
        cfg["api_key"] = api_key
    if model:
        cfg["model"] = model
    if extra:
        cfg["extra"] = _parse_extra(extra) if isinstance(extra, str) else extra
    cfg["protocol"] = cfg.get("protocol") or DEFAULT_PROTOCOL
    cfg["model"] = cfg.get("model") or ("gpt-image-1" if cfg["protocol"] == "openai-images" else "gemini-2.5-flash-image" if cfg["protocol"] == "gemini" else "")
    cfg["api_key"] = _clean_key(cfg.get("api_key"))
    if not cfg.get("base_url"):
        raise NB3Error("未配置生图 API：请设置 IMAGE_API_BASE_URL / IMAGE_API_KEY / IMAGE_API_MODEL（或在 FangCode 里用 image_generate 工具）")
    if cfg["protocol"] in ("openai-images", "gemini") and not cfg["api_key"]:
        raise NB3Error("缺少 IMAGE_API_KEY：到 FangCode「模型」面板 → 生图模型填写，或设置同名环境变量")
    if not cfg.get("model"):
        raise NB3Error("缺少生图模型名：设置 IMAGE_API_MODEL")
    return cfg


def generate_once(prompt: str, name: str, ratio: str = "1:1", images=(), out: str | os.PathLike = ".",
                  model: str | None = None, timeout: int = 420, transparent: bool = False,
                  protocol: str | None = None, base_url: str | None = None, api_key: str | None = None,
                  extra: str | dict | None = None, config_file: str | None = None) -> tuple[Path | None, dict]:
    """One API call. Returns (saved_path or None, result dict). Generation failures return None + reason."""
    if ratio not in RATIOS:
        raise NB3Error(f"ratio must be one of {RATIOS}")
    if not all(c.isalnum() or c in "_-" for c in name):
        raise NB3Error("name may contain only letters, digits, _ and -")
    out_dir = Path(out).expanduser().resolve()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    run = out_dir / f"api-{stamp}-{name}"
    run.mkdir(parents=True, exist_ok=False)
    (run / "prompt.txt").write_text(prompt, encoding="utf-8")
    started = time.time()
    result: dict = {"run_dir": str(run), "protocol": None, "model": model}
    try:
        cfg = _config(model=model, protocol=protocol, base_url=base_url, api_key=api_key, extra=extra, config_file=config_file)
        result["protocol"] = cfg["protocol"]
        result["model"] = cfg["model"]
        proto = cfg["protocol"]
        base = cfg["base_url"].strip().rstrip("/")
        model_name = cfg["model"]
        refs = []
        for src in images:
            p = Path(src).expanduser().resolve()
            if not p.is_file():
                raise NB3Error(f"input image not found: {p}")
            refs.append(p)
        extra_body, extra_headers, omit_keys = _split_extra(dict(cfg.get("extra") or {}))
        api_key_clean = cfg["api_key"]
        payload = None
        headers = {}
        url = base

        if proto == "openai-images":
            size = size_for_ratio(ratio)
            if refs:
                url = base.replace("/images/generations", "/images/edits") if "/images/generations" in base else (base if base.endswith("/images/edits") else base + "/images/edits")
                fields = {
                    "model": model_name, "prompt": prompt, "size": size, "n": "1",
                    "background": "transparent" if transparent else "auto",
                    "output_format": "png", "response_format": "b64_json",
                }
                for k, v in extra_body.items():
                    fields[k] = json.dumps(v) if isinstance(v, (dict, list)) else str(v)
                for k in omit_keys:
                    fields.pop(k, None)
                files = []
                for i, p in enumerate(refs, 1):
                    mime = mimetypes.guess_type(p.name)[0] or "image/png"
                    field = "image" if len(refs) == 1 else "image[]"
                    files.append((field, f"ref-{i}{p.suffix.lower() or '.png'}", mime, p.read_bytes()))
                payload, ctype = _multipart(fields, files)
                headers = {"Content-Type": ctype, "Authorization": f"Bearer {api_key_clean}", **extra_headers}
            else:
                url = base
                if url.endswith("/images/edits"):
                    url = url[:-len("/images/edits")] + "/images/generations"
                elif not url.endswith("/images/generations"):
                    url = url + "/images/generations"
                body = {
                    "model": model_name, "prompt": prompt, "n": 1, "size": size,
                    "background": "transparent" if transparent else "auto",
                    "output_format": "png", "response_format": "b64_json",
                }
                body.update(extra_body)
                for k in omit_keys:
                    body.pop(k, None)
                payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
                headers = {"Content-Type": "application/json", "Authorization": f"Bearer {api_key_clean}", **extra_headers}
        elif proto == "gemini":
            url = base if base.endswith(":generateContent") else f"{base}/models/{model_name}:generateContent"
            parts = [{"text": prompt}]
            for p in refs:
                b64, mime = _b64_file(p)
                parts.append({"inline_data": {"mime_type": mime, "data": b64}})
            gen_cfg = {"responseModalities": ["TEXT", "IMAGE"]}
            if transparent:
                gen_cfg["responseMimeType"] = "image/png"
            if ratio in GEMINI_RATIOS:
                gen_cfg["imageConfig"] = {"aspectRatio": ratio}
            body = {"contents": [{"role": "user", "parts": parts}], "generationConfig": gen_cfg}
            for k, v in extra_body.items():
                if k == "generationConfig" and isinstance(v, dict):
                    body["generationConfig"].update(v)
                else:
                    body[k] = v
            for k in omit_keys:
                body.pop(k, None)
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers = {"Content-Type": "application/json", "x-goog-api-key": api_key_clean, **extra_headers}
        elif proto == "custom-json":
            url = base
            body = {
                "model": model_name, "prompt": prompt, "n": 1, "size": size_for_ratio(ratio),
                "aspect_ratio": ratio, "background": "transparent" if transparent else "auto", "output_format": "png",
            }
            if refs:
                body["images"] = []
                for p in refs:
                    b64, mime = _b64_file(p)
                    body["images"].append(f"data:{mime};base64,{b64}")
            body.update(extra_body)
            for k in omit_keys:
                body.pop(k, None)
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers = {"Content-Type": "application/json"}
            if api_key_clean:
                headers["Authorization"] = f"Bearer {api_key_clean}"
            headers.update(extra_headers)
        else:
            raise NB3Error(f"未知协议：{proto}（openai-images | gemini | custom-json）")

        status, resp_headers, raw = _http_post(url, headers, payload, timeout)
        if status < 200 or status >= 300:
            raise _http_error("生图 API", status, raw)
        ctype = next((v for k, v in resp_headers.items() if k.lower() == "content-type"), "")
        if ctype.lower().startswith("image/"):
            saved = run / f"{name}{_ext_for_mime(ctype.split(';')[0])}"
            saved.write_bytes(raw)
            hit = None
        else:
            try:
                j = json.loads(raw.decode("utf-8", "replace"))
            except Exception:
                raise NB3Error(f"生图 API 返回的不是 JSON：{raw[:160]!r}")
            hit = _find_image(j)
            if not hit:
                detail = _err_detail(raw) or raw.decode("utf-8", "replace")[:220]
                raise NB3Error(f"生图 API 没有返回图片：{detail}")
            saved, mime, _ = _save_payload(hit[0], hit[1], run, name, timeout)
        result.update({"status": status, "source": str(saved), "output": str(saved), "image": image_info(saved)})
        if transparent and not has_real_transparency(saved):
            result["opaque"] = True
        result["seconds"] = round(time.time() - started, 1)
        (run / "result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
        return saved, result
    except NB3Error as e:
        msg = str(e)
        result.update({
            "seconds": round(time.time() - started, 1), "error": msg,
            "transient": any(k in msg.lower() for k in TRANSIENT),
            "reason": msg[-600:],
        })
        (run / "result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
        return None, result


def generate(prompt: str, name: str, ratio: str = "1:1", images=(), out: str | os.PathLike = ".",
             transparent: bool = False, retries: int = 3, backoff: float = 15.0, log=None, **kw) -> Path:
    """generate_once with retries. Retries on: no image (any reason), or transparent=True but the
    PNG came back opaque. Raises NB3Error after the last attempt."""
    log = log or (lambda m: print(m, file=sys.stderr, flush=True))
    last: dict = {}
    for attempt in range(1, retries + 2):
        path, last = generate_once(prompt, name, ratio, images, out, transparent=transparent, **kw)
        if path and (not transparent or has_real_transparency(path)):
            log(f"[image-api] {name}: saved {path} ({last.get('seconds')}s, try {attempt})")
            return path
        why = "opaque output (no alpha)" if path else (last.get("reason") or "no image").strip().splitlines()[-1][:160]
        log(f"[image-api] {name}: try {attempt} failed — {why}")
        if attempt <= retries:
            time.sleep(backoff * attempt)
    raise NB3Error(f"{name}: no usable image after {retries + 1} tries; {last.get('reason') or last.get('run_dir')}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--name", default="image")
    ap.add_argument("--ratio", default="1:1", choices=RATIOS)
    ap.add_argument("--image", action="append", default=[], help="reference / edit input (repeatable)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--transparent", action="store_true", help="require a real alpha channel (retry otherwise)")
    ap.add_argument("--retries", type=int, default=3)
    ap.add_argument("--protocol", help="openai-images | gemini | custom-json (default: IMAGE_API_PROTOCOL)")
    ap.add_argument("--base-url", help="API base URL (default: IMAGE_API_BASE_URL)")
    ap.add_argument("--api-key", help="API key (default: IMAGE_API_KEY)")
    ap.add_argument("--model", help="image model name (default: IMAGE_API_MODEL)")
    ap.add_argument("--extra", help="extra JSON object merged into the request body")
    ap.add_argument("--config-file", help="JSON config file with protocol/base_url/api_key/model/extra")
    ap.add_argument("--timeout", type=int, default=420)
    a = ap.parse_args()
    try:
        p = generate(a.prompt, a.name, a.ratio, a.image, a.out, transparent=a.transparent,
                     retries=a.retries, timeout=a.timeout, protocol=a.protocol, base_url=a.base_url,
                     api_key=a.api_key, model=a.model, extra=a.extra, config_file=a.config_file)
    except NB3Error as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1
    print(f"Saved: {p}")
    return 0


if __name__ == "__main__":
    sys.exit(main())