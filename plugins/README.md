# FangCode 插件（`.plu`）

FangCode 对自身的持久修改统一做成独立插件，不再直接改应用源代码。

- **运行时插件目录**：应用数据目录下的 `plugins/`（设置 → 插件 里会显示真实路径，可点“打开”）。
- **文件后缀**：`.plu`（Plugin 前三个字母）。
- **文件格式**：JSON（UTF-8），`format` 固定为 `"fangcode-plugin"`。
- **安装**：把 `.plu` 拖进 FangCode 窗口，或放进 `plugins/` 目录，或设置里点“导入 .plu…”。重启 FangCode 后加载。
- **启停**：设置 → 插件 里逐个开关；开关只写配置，**必须重启 FangCode 才生效**。
- **优先级**：`priority` 数字越大越优先。多个插件改同一字段时，高优先级覆盖低优先级；提示词扩展高优先级排前面；JS 按优先级从高到低执行。
- **AI 写入**：AI 使用工具 `plugin_save` 直接把修改写成 `.plu` 文件（默认写后即时生效，重启后继续从目录加载）；禁止直接编辑 FangCode 源代码（用户明确要求开发 FangCode 仓库并重新构建版本时例外）。

本目录的 `examples/` 放示例插件，仅作文档参考；运行时请使用设置里显示的真实插件目录。

## 最小结构

```json
{
  "format": "fangcode-plugin",
  "formatVersion": 1,
  "id": "my-plugin",
  "name": "我的插件",
  "version": "1.0.0",
  "description": "说明这个插件改了什么",
  "author": "小方",
  "priority": 100,
  "patches": {},
  "css": "",
  "js": "",
  "docs": ""
}
```

### 字段说明

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `format` | 是 | 固定 `fangcode-plugin` |
| `formatVersion` | 否 | 目前固定 `1` |
| `id` | 是 | 唯一 id，仅字母、数字、`.`、`-`、`_`，不能以符号开头；保存文件名就是 `<id>.plu` |
| `name` | 是 | 设置里显示的名称 |
| `version` | 否 | 默认 `1.0.0` |
| `description` | 否 | 设置列表里的用途说明 |
| `author` | 否 | 作者 |
| `priority` | 否 | 默认 `0`，越大越优先 |
| `patches` | 否 | 声明式补丁，见下表 |
| `css` | 否 | 注入到全局的 CSS 文本 |
| `js` | 否 | 启动时执行的 JS 函数体（参数 `ctx`），每个进程只执行一次 |
| `docs` | 否 | 给用户看的插件说明 |

### `patches` 可改内容

| 键 | 类型 | 说明 |
| --- | --- | --- |
| `layout` | object | 覆盖界面布局状态，例如 `{ "leftWidth": 300, "rightVisible": false, "leftOnRight": false }` |
| `tokens` | object | 覆盖外观令牌，例如 `{ "signal": "#4a98f0", "radiusScale": 1.1, "density": 1, "fontScale": 1, "motionMs": 1 }` |
| `settings` | object | 覆盖默认设置，例如 `{ "fastMode": true }` |
| `icons` | `Record<string,string>` | 覆盖图标名称到 SVG 字符串 |
| `prompts` | `Record<string,string>` | 覆盖系统提示词已有板块，键为板块 id（如 `base-nofluff`、`base-ceiling`），值为新正文 |
| `skills` | `Record<string,string>` | 覆盖技能注入正文，键为技能 id |
| `toolPrefs` | object | 工具默认开关与审批策略，例如 `{ "fs_write": { "enabled": true, "approval": "ask" } }` |
| `promptAppend` | string | 追加到系统提示词末尾的规则或说明 |

## `js` 脚本写法

`js` 是函数体，不需要写 `function` 外层；启动时以 `new Function('ctx', ...)` 执行，拥有完整运行时权限：

```json
{
  "format": "fangcode-plugin",
  "id": "hello-plugin",
  "name": "打招呼插件",
  "priority": 100,
  "js": "ctx.app.getState().setSettings({ fastMode: true });\nctx.registerCommand({ id: 'hello', title: '插件：打个招呼', icon: 'sparkles', run: () => ctx.toast('你好！', 'ok') });\nctx.toast('打招呼插件已加载', 'info');"
}
```

`ctx` 提供：

- `ctx.id` / `ctx.manifest`：当前插件 id 与清单。
- `ctx.app`：应用状态库（`getState()` / `setState()` / 订阅），可读写设置、会话、布局、提示词覆盖、工具偏好等全部运行时状态。
- `ctx.workspace`：侧边页 / 标签 / 画布状态库。
- `ctx.toast(message, type)`：弹出提示，`type` 为 `info | ok | warn | error`。
- `ctx.injectCss(css)`：动态添加样式，返回卸载函数。
- `ctx.registerTool({ name, description, category?, mutating?, params, run(args, toolCtx) })`：注册 AI 可调用的新工具；`run` 返回字符串或 `{ ok, content, summary }`。
- `ctx.registerCommand({ id, title, icon?, run() })`：注册到命令面板（Ctrl+K）的命令。
- `ctx.cleanup(fn)`：登记清理函数。
- `ctx.log(...args)`：输出日志。

示例：给 AI 增加一个自定义工具：

```json
{
  "format": "fangcode-plugin",
  "id": "custom-tool-demo",
  "name": "自定义工具示例",
  "priority": 50,
  "js": "ctx.registerTool({ name: 'hello_tool', description: '返回一句问候', params: { properties: { who: { type: 'string', description: '称呼' } }, required: [] }, run: (args) => '你好，' + (args.who || '小方') });"
}
```

## 安装、启停与优先级

1. 拖入 `.plu` 或放入 `plugins/` 目录（或设置里导入），提示“已导入，重启后生效”。
2. 重启 FangCode；插件按 `priority` 从小到大依次应用，高优先级最终覆盖低优先级。
3. 设置 → 插件 显示：名称、版本、优先级、描述、文件路径、运行状态与开关。
4. 关闭开关后状态显示“等待重启停用”，当前进程仍然生效；重启后不再加载。打开同理需重启才加载。
5. 解析失败的 `.plu` 会以红色“无效”显示原因，不影响软件启动。

## 给 AI 的约束

- 凡是修改 FangCode 自身（界面、布局、样式、令牌、提示词、技能、工具、设置、交互逻辑），一律调用 `plugin_save` 写成独立 `.plu` 插件，不直接修改应用源代码或构建产物。
- 只有用户明确要求修改 FangCode 仓库源码并重新构建新版本时，才允许改源代码。
- 写完后向用户汇报插件 id、名称、优先级、文件位置以及是否需要重启。