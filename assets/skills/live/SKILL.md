---
name: live
description: 把一张静态图片（照片、插画、海报、生成帧）变成一小段有导演设计的动态视频。适用于图片动效、让照片动起来、2.5D 视差运镜、局部动效、光线/粒子/风/水等动画、无缝循环（loop）与短片插入镜头；默认输出约 2 秒 MP4。资产由 LLM 自己写生图 prompt 并调用 FangCode 的 image_generate 工具生成（接入任意支持透明底 PNG 的生图 API），不依赖 Antigravity CLI 或固定的 Nano Banana 3。
---

# 让一张图活起来（Live）

先看原图，找到那个值得让人回看第二遍的小事件：一阵风掀起纸灯、一道影子掠过侧脸、灯穗随后跟上。给动作一个起因、可见的响应和一个收束。默认交付成片 `out/live.mp4`（约 2 秒、30 fps）；只有用户明确要求无缝循环时才设置 `"loop": true`，输出 `out/loop.mp4`。只有用户明确要求 iPhone Live Photo / `.pvt` 时才考虑 Apple 导出（FangCode 内置包未附带 `livephoto`，未随包提供时说明限制）。

## 1. 读图、准备项目

- 全分辨率检查原图：主体、现有光线方向、遮挡关系、材质、重力、风向，以及必须保持精确不变的部分（人脸、文字、Logo、产品几何、留白）。
- 用一句话说出要发生的动作，规划开场 / 峰值 / 收束（参考节奏：0–0.3s 蓄势，1.2s 前完成主动作，到 2s 余波收尾）。选最少的一组技术让动作成立，镜头可以完全锁定。
- 若用于已有代码视频，先看相邻镜头与项目约定，素材放进项目资产树，保持可重跑。

运行前先 `skill_extract {"skill":"live"}` 把脚本释放到 `<项目>/.fangcode/skills/live/`；没有选择项目时先提示用户在输入坞上方点「选择项目」再继续。之后所有命令在项目根目录运行（Windows 用 `python`，macOS/Linux 用 `python3`）：

```sh
python .fangcode/skills/live/scripts/prepare.py input.png shot
```

`prepare.py` 会把原图居中裁剪到最接近的支持比例（1:1、2:3、3:2、3:4、4:3、9:16、16:9），生成 `shot/source.png` 与 `shot/project.json`（设计坐标 = source.png 像素）。如果裁剪会切掉关键细节，先改原图构图或用 `--ratio`。查看 `shot/source.png` 确认。

依赖：Python 3.10+、Pillow、NumPy、opencv-python-headless、带 libx264 的 FFmpeg（`setup.sh` 可建 venv 安装，Windows 直接 `pip install numpy pillow opencv-python-headless`）。渲染脚本为 `scripts/render.py` + `scripts/motion.py`（材质/景深/粒子），`scripts/check_image.py` 可检查生成图的 alpha 分布。

## 2. 写 plan.json（图层规划）

参考 [layer-planning.md](references/layer-planning.md)，在 `shot/plan.json` 写从后到前的图层：

- `kind: "extend"`：从原图延伸出完整背景（如窗外景色），不透明。
- `kind: "plate"`：干净背景板（去掉前景主体后补画被遮住的表面）；带 `holes` 时洞区域透明。
- `kind: "cutout"`：单独主体，**必须透明底**；排除其余元素，补全被遮挡部分。
- `prompt` + `transparent`：自定义层。
- `depth: true` 或自定义深度顺序；`masks` 写局部灰度遮罩（折射、反光、风区）。透视明显时生成 depth；人物/几何/文字必须精确时保留原图细节。

## 3. 生图：LLM 自己写 prompt，调用 image_generate

**不要找 agy / Antigravity CLI，也不写死 Nano Banana 3。** 生成走 FangCode「模型」面板里配置的生图模型（`image_generate` 工具，支持 OpenAI Images、Gemini 原生、自定义 JSON，透明底取决于所选 API/模型）。

1. 先让脚本产出机器可读的任务清单（不调 API）：

```sh
python .fangcode/skills/live/scripts/gen_layers.py shot --dry-run --json
```

输出 `jobs` 数组，每项包含 `{name, prompt, ratio, transparent, references, output_path}`。`references[0]` 是 `source.png`，其余是图层 `refs`。
2. 对每个 job，你（大模型）自己检查并润色 prompt：写清画面主体、构图、光线、材质、与参考图保持一致的身份/笔触/配色；透明层必须强调 `isolated on a transparent background, solid opaque fill inside the shapes`；不要改变原图主体姿态和位置。然后调用 `image_generate` 工具：

```json
{
  "prompt": "你写好的生图/编辑 prompt",
  "name": "girl",
  "ratio": "3:4",
  "transparent": true,
  "references": ["D:/项目/shot/source.png"],
  "output_path": "shot/layers/raw/girl.png",
  "strict_transparent": true
}
```

   - `output_path` 必须写进项目（即 `shot/layers/raw/<name>.png`；如果该工具自动补了 `.png` 也保持一致）。
   - `transparent: true` 的图层要检查工具返回的 `alpha.hasAlpha` / `warnings`；返回不透明时先重试一次并强调透明底，仍失败就提醒用户到「模型」面板 → 生图模型换一个支持透明底的接口/模型，或把该层标为缺失并继续能做的部分。
   - 没有选项目时 `image_generate` 只能产出对话产物不能落盘；先让用户选项目。
   - 生成失败/缺图层时：不要伪造图层文件；记录缺失并继续用已有图层渲染或明确报告。
3. 也可以让 Python 直接调用 API（不经过 LLM）：设置环境变量 `IMAGE_API_PROTOCOL`（`openai-images` | `gemini` | `custom-json`）、`IMAGE_API_BASE_URL`、`IMAGE_API_KEY`、`IMAGE_API_MODEL`，可选 `IMAGE_API_EXTRA='{"transparent":true}'`，再运行：

```sh
python .fangcode/skills/live/scripts/gen_layers.py shot
python .fangcode/skills/live/scripts/gen_layers.py shot --only girl,depth
```

协议细节见 [image-api.md](references/image-api.md)。

## 4. 对齐与检查素材

```sh
python .fangcode/skills/live/scripts/align.py shot
```

输出 `shot/layers/<name>.png`（清理后的 RGBA）、`layers.json`、`layers/composite.jpg`、`layers/sheet.jpg`、深度存在时的 `layers/depth_preview.jpg` 以及 `scene.json` 草稿。检查合成图与切片：边缘是否对齐、有无重复主体、遮挡是否补全、亮物体有没有被误判为近景。需要重生成单层时用 `gen_layers.py shot --only NAME,depth` 或直接再调 `image_generate` 覆盖 `shot/layers/raw/NAME.png`，然后重跑 `align.py`（已有 `scene.json` 的编辑会保留；硬重置用 `--reset-scene`）。

## 5. 用代码编排动作

编辑 `shot/scene.json`。读 [motion-recipes.md](references/motion-recipes.md) 看参数与完整示例；草稿只是相机测试，正式动作要自己设计：

- 只让一个效果领舞：布料钉在附着点、蒸汽从移动的杯口冒出、水面只折射反射光、高光卡在产品转动的一帧；用遮罩和错峰关键帧。粒子放在主体正确的一侧。
- 纵深表面用连续深度（`depth_mode: "continuous"`），图形/人脸用刚性层（`rigid`）；相机锚点放在要保持不动的细节；有意识选择对焦、光向与快门。
- 需要时写场景专属代码，见 [custom-passes.md](references/custom-passes.md)；大视角变化时补全缺失面，保持解剖与接触点正确。
- 默认单向镜头；循环则 `"loop": true`，让动作、光、发射器在接缝闭合。

## 6. 渲染与自检

```sh
python .fangcode/skills/live/scripts/render.py shot --frames 0,10,24,38,50,59
python .fangcode/skills/live/scripts/render.py shot
```

按实际 fps/时长调整预览帧；查看 `shot/out/contact.jpg` 和峰值附近帧的完整画面：动作在手机尺寸能否读懂、结尾是否干净、有没有边缘穿帮、纹理游动、闪烁、轮廓断裂、粒子重置或对焦错误。缩小分散注意力的动效，修完再渲染。循环要检查首尾接缝与脚本报告的 seam ratio。

交付 `shot/out/live.mp4`（循环为 `shot/out/loop.mp4`）；保留 `plan.json`、`scene.json`、图层和自定义代码。简短说明明显裁剪、重新生成的细节和残留瑕疵。