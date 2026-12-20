# FangCode

小方工作室的桌面端 AI 编程 Agent。本地优先、无遥测，自带界面改造能力。

## 技术栈

- 前端：Vite + React 18 + TypeScript + Zustand
- 桌面：Tauri 2（Rust）
- 存储：本地 localStorage + SQLite（`fangcode.db`）

## 运行

```bash
npm install
npm run dev        # 浏览器预览
npm run build      # 类型检查 + 前端构建
cd src-tauri && cargo build --release   # 编译桌面端
```

## 主要功能

- **对话**：流式回复、工具调用卡片、思考过程折叠、思考强度（极简 / 标准 / 深度 / 不限）
- **输入区**：多行自适应、拖高、拖入文件或画布卡片作为附件、粘贴图片、`/` 命令、`@` 引用工作区文件
- **消息**：一键复制、编辑重发、重新生成；代码块独立复制
- **会话**：搜索、双击重命名、按项目分组、删除
- **侧边页**：
  - 查看器：多标签打开 localhost 网页、代码（行号 + 高亮）、Markdown（预览 / 源码）、图片缩放、任意本机文件信息页
  - 无限画布：平移缩放，拖入文件、链接、图片、便签；便签双击编辑；卡片可拖回输入框发给 Agent
- **文件卡**：消息里的本地路径自动识别为带图标或缩略图的文件卡，可点开、可拖拽
- **模型**：内置 OpenCode 目录（启动自动拉取、缓存 6 小时自动刷新、菜单里点开即选、免费模型单独置顶；首次用免费模型到模型面板授权并粘贴一次 Key），目录里也可切 OpenRouter 免费 / DeepSeek 等
- **引擎（`.eng`）**：`engines/` 目录存放做法库（扩展提示词 + 示例代码）。用户提到关键词或描述相似时，AI 自动命中并把提示词注入本次系统提示词，回复头部显示命中引擎；内置 Liquid Glass、配色、排版、动效、布局 5 个引擎；侧栏「引擎」面板可总开关 / 单引擎开关 / 导入 / 导出 / 删除；AI 可通过 `engine_list`、`engine_create` 自建引擎，写入软件目录 `engines/`
- **工作区**：顶栏「⋯ 更多 → 打开本地文件夹」把本机文件夹载入为工作区，`fs_*` 工具读写该目录并同步写回磁盘；`shell_exec` 在桌面端执行白名单命令（node/npm/git/cargo/python 等，20 秒超时，工作目录为已打开文件夹）
- **多智能体**：子 Agent、多模型并跑、集群成员均真实调用对应模型（不再写死结果），失败如实展示
- **自改**：感应运行时状态，提出界面 / 样式 / 提示词修改，预览后应用并可回滚
- **产出物**：工具生成的文件、网页、图片自动收进产出物视图，可多标签打开与回传对话
- **Git 面板**：查看改动、暂存、提交，直接在侧栏完成
- **MCP**：接入本地 MCP 服务，工具列表与调用状态在面板里可见
- **A2A**：与其他 Agent 端点互相调用，支持流式回复与任务卡片
- **语音输入**：按住说话转文字，走本机 PowerShell 听写，不上传音频
- **工作台**：Studio 面板集中放画布、技能与工具；技能以 `SKILL.md` 形式落在 `assets/skills/`
- **启动动画**：首次启动的欢迎动画与提示音，可在设置里关闭
- **活跃热力图**：按天统计对话与工具调用
- **移动端**：Capacitor Android 壳放在 `mobile/`，与桌面共用同一套前端，可另行打出 APK
- **手机端中继**：`server/` 是一个 Cloudflare Worker + Durable Object 中继，只双向转发 JSON，不存对话、文件或密钥；手机与电脑配对后，对话、MCP、插件与审批仍在电脑端执行

## 手机端

1. `npm run build:mobile`，产物输出到 `server/public/`
2. 进 `server/`，`npx wrangler login` 后 `npx wrangler deploy`
3. 记下输出的 `https://fangcode-relay.<子域>.workers.dev`，填进手机端即可配对

## 快捷键

| 按键 | 作用 |
| --- | --- |
| `Enter` | 发送 |
| `Ctrl + N` | 新建任务 |
| `Ctrl + K` | 命令面板 |
| `/` | 斜杠命令 |
| `@` | 引用工作区文件 |
| `Esc` | 关闭弹层 / 停止生成 |

## 目录

```text
engines/        内置 .eng 引擎（Liquid Glass / 配色 / 排版 / 动效 / 布局）
src/
  core/        状态、对话编排、引擎库、OpenCode 目录、工具、本地文件桥、侧边页 store
  components/  顶栏、消息区、引擎面板、侧边页、图标、Markdown
  styles/      令牌、扁平主题、动画
src-tauri/     Tauri 壳、本地文件夹 / 终端 / 引擎文件命令、SQLite 存储
mobile/        Capacitor Android 工程
server/        手机端中继（Cloudflare Worker + Durable Object）与部署产物
```

桌面版发布后，用户/AI 新增的引擎会写到 exe 同级的 `engines/<id>.eng`。