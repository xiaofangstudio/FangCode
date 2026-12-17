# 生图 API 接入（透明底）

`live` 的资产由 FangCode 的 `image_generate` 工具生成，也可以在 Python 脚本层直接调用任意支持透明底 PNG 的接口。

## 在 FangCode 里配置（推荐）

左侧「模型」面板 →「生图模型 · 透明底」：

- 点预设添加：OpenAI GPT Image / Gemini 图片 API / 火山方舟 Seedream / 自定义透明底 API，或直接编辑默认卡片。
- 填 Base URL、模型名、API Key；需要把厂商要求的透明底字段放进「额外参数」JSON（例如 `{"transparent":true}` 或 `{"background":"transparent"}`）。
- 点「设为生图模型」，之后 LLM 的生图任务都走它。

`image_generate` 的工具参数：

| 参数 | 说明 |
| --- | --- |
| `prompt` | 必填。大模型自己写的生图/编辑提示词 |
| `name` | 输出短名（用于产物标题与默认文件名） |
| `ratio` | `1:1` `2:3` `3:2` `3:4` `4:3` `9:16` `16:9` 等 |
| `size` | 可选，覆盖 `ratio` 推导的尺寸（如 `1024x1024`） |
| `transparent` | 默认 `true`：要求透明底并发送对应参数、保存 PNG |
| `strict_transparent` | `true` 时返回图没有真实 alpha 直接报错（live 分层素材用） |
| `references` | 参考图数组：项目内相对路径、本机绝对路径、`data:` URL 或 `https:` URL |
| `output_path` | 项目内相对路径（如 `shot/layers/raw/girl.png`）；未选项目时只留对话产物并提示 |
| `model_id` | 可选，临时指定某个生图模型配置 |
| `extra` | 可选对象，合并进请求体（覆盖额外参数） |

工具返回 JSON：`ok`、`path`/`saved`、`previewDataUrl`（对话产物预览）、`width`、`height`、`bytes`、`alpha: {hasAlpha, transparentRatio, maxAlpha}`、`warnings`。请求透明底但结果不透明时会给出 warning，live 图层必须检查 `alpha.hasAlpha`。

## 支持的三类协议

### openai-images（默认）

- 无参考图：`POST {base}/images/generations` JSON，发送 `model`、`prompt`、`n:1`、`size`、`background: "transparent"`、`output_format: "png"`、`response_format: "b64_json"`，`extra` 合并覆盖。
- 有参考图：`POST {base}/images/edits` multipart/form-data，附加 `image`（单张）或 `image[]`（多张），其余同上。
- `base` 可写 `https://api.openai.com/v1`（自动补 `/images/generations`），也可以写完整的 `/images/generations` 或 `/images/edits` 地址。
- 返回解析支持 `data[0].b64_json`、`url`、直接图片二进制；其它 OpenAI 兼容网关只要字段形状一致即可用。

### gemini

- `POST {base}/models/{model}:generateContent`，Header `x-goog-api-key`。
- `contents` 里文字 + `inline_data` 参考图；`generationConfig.responseModalities: ["TEXT","IMAGE"]`、`imageConfig.aspectRatio`（比例支持时），透明底时加 `responseMimeType: "image/png"`。
- 从 `candidates[].content.parts[].inlineData.data` 取 base64。PNG 是否带真实 alpha 取决于具体模型。

### custom-json

- 直接 `POST {base_url}` JSON：`model`、`prompt`、`n:1`、`size`、`aspect_ratio`、`background`、`output_format`、可选 `images: [dataUrl...]`，`extra` 合并。
- 返回可以是任意层级 JSON，只要能找到 `b64_json`/`base64`/`image_base64`/`data:image`/`image_url`/`url`，或者直接返回 `image/*` 二进制。

### 额外参数里的通用开关（三类协议都可用）

- `_omit`: 字符串数组，删掉不兼容的默认字段。严格 schema 的厂商可写 `{"_omit":["n","background","output_format","aspect_ratio"],"transparent":true}`。
- `_headers`: 对象，追加或覆盖请求头（例如某些网关要 `{"x-api-key":"...","Authorization":"Bearer ..."}`）；这两个键不会发送到请求体。
- 其余键按原样合并进请求体并覆盖默认值（例如 Seedream 用 `{"watermark":false}`，自定义接口用 `{"transparent":true}`）。

## Python 脚本层直连（`scripts/nb3.py`）

```sh
export IMAGE_API_PROTOCOL=openai-images
export IMAGE_API_BASE_URL=https://api.openai.com/v1
export IMAGE_API_KEY=sk-...
export IMAGE_API_MODEL=gpt-image-1
export IMAGE_API_EXTRA='{"transparent":true}'
python .fangcode/skills/live/scripts/nb3.py --prompt "..." --name hero --ratio 3:4 \
  --out shot/gen --transparent --image shot/source.png
```

也可以写 `IMAGE_API_CONFIG` 指向一个 JSON 文件：`{"protocol":"...", "base_url":"...", "api_key":"...", "model":"...", "extra":{...}}`。`gen_layers.py shot` 会自动使用这份环境配置并生成所有图层（并检查透明底；不透明会自动重试）。