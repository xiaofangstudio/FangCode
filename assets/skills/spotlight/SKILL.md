---
name: spotlight
description: 生成一盏可摆动的聚光灯扫过文字的 HTML 动画（聚光灯扫字 / spotlight text reveal / 发光文字揭示 / 发光 Logo 揭示）。纯 Python 标准库，输出单个可直接在浏览器打开的 HTML，支持文字、摆角、周期、灯体缩放、辉光、遮罩色、文字色与透明背景。
---

# Spotlight · 聚光灯扫字动画

## 适用场景
- 用户要「聚光灯扫字」「spotlight 文字揭示」「发光文字/Logo 揭示」「标题被一盏灯扫亮」「文字动画 HTML」等。
- 交付物是单个自包含 HTML 动画；若用户还要 MP4，再用浏览器录屏 / ffmpeg 捕获该 HTML，而不是改写脚本。

## 参数
| 参数 | 含义 | 默认 |
| --- | --- | --- |
| `--label-text` | 被照亮的文字 | `vibe-motion` |
| `--output` | 输出 HTML 路径（相对项目根目录） | `<label>-spotlight.html` |
| `--swing-angle-degrees` | 灯摆动角度（0–90） | `26` |
| `--swing-cycle-seconds` | 一次来回周期（秒） | `2.0` |
| `--lamp-scale` | 灯体缩放（从灯头顶点缩放） | `1.0` |
| `--glow-opacity` | 辉光不透明度（0–1） | `0.5` |
| `--mask-color` | 光照/遮罩颜色 | `#F5F5F5` |
| `--text-color` | 文字底色 | `#454545` |
| `--background-color` | 页面背景，`transparent` 可透明 | `transparent` |
| `--video-width` / `--video-height` | 预览画布上限（像素） | `1080` × `1080` |

## 工作流
1. 问清或推断要显示的文字与配色；不要为了追问停下，能合理默认就直接做。
2. 先调用 `skill_extract`：`{"skill":"spotlight"}`，释放到当前项目 `.fangcode/skills/spotlight/`。
3. 在项目根目录运行（Windows 用 `python`，macOS/Linux 用 `python3`）：
   ```bash
   python .fangcode/skills/spotlight/scripts/render_light_spotlight.py \
     --label-text "小方工作室" \
     --output "out/spotlight.html"
   ```
4. 脚本会打印 `Output: <绝对路径>`，确认文件存在后把绝对路径返回给用户，并说明用浏览器打开即可预览。
5. 需要改效果时直接改参数重跑；透明度、灯摆角、配色都走参数，不要手改模板里的占位符。

## 注意
- 脚本只依赖 Python 3 标准库，离线可用；不需要安装任何包。
- 模板在 `assets/light_spotlight_template.html`，脚本用 `parent.parent / "assets"` 定位，因此必须保持 `scripts/` 与 `assets/` 的相对结构。
- 默认输出文件名由文字 slug 生成；建议显式传 `--output` 到项目 `out/` 目录。