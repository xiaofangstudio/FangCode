# live · 图片动效（FangCode 内置版）

来源：`vibe-motion/live`（已改造）：

- 生成端不再依赖 Antigravity CLI `agy` / 固定 Nano Banana 3，改由 FangCode 的生图模型（`image_generate` 工具）或 `IMAGE_API_*` 环境变量驱动的通用透明底 API 客户端（`scripts/nb3.py`）。
- 保留 `prepare.py`（裁剪准备）、`gen_layers.py`（图层 prompt 与生成/清单）、`align.py`（对齐与深度）、`render.py`（代码渲染 MP4）、`check_image.py`（透明通道检查）与 `references/` 参考文档。
- 未内置 Apple Live Photo 打包（`livephoto`、`make_live.py`），需要时自行安装上游仓库。

## 快速使用

```sh
python .fangcode/skills/live/scripts/prepare.py input.png shot
# 写 shot/plan.json 后：
python .fangcode/skills/live/scripts/gen_layers.py shot --dry-run --json
# 由 LLM 按清单调用 image_generate 写入 shot/layers/raw/<name>.png
python .fangcode/skills/live/scripts/align.py shot
python .fangcode/skills/live/scripts/render.py shot
```

依赖：Python 3.10+、Pillow、NumPy、opencv-python-headless、FFmpeg（libx264）。详细步骤见 `SKILL.md`，生图协议见 `references/image-api.md`。