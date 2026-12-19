# FangCode 手机端中继（Cloudflare Worker + Durable Object）

中继只负责把电脑端与手机端之间的 JSON 消息双向转发，**不存任何对话、小方记录、文件或密钥**；对话、小方、MCP、插件、审批执行全部在电脑端。

## 部署

1. 在项目根目录构建手机端：`npm run build:mobile`（产物输出到 `server/public/`）。
2. 进入 `server/`：`npm install`（或在本机已有 wrangler 时直接 `npx wrangler deploy`）。
3. 首次使用先 `npx wrangler login`，然后 `npx wrangler deploy`。
4. 记下输出的 `https://fangcode-relay.<你的子域>.workers.dev`。
5. 打开 FangCode 电脑端 → 设置 →「手机端」：填入该地址 → 点「随机生成」配对码 → 打开「手机端连接」→ 复制手机链接发到手机浏览器打开。

## 协议

- 端点：`GET /ws?room=<配对码>&role=pc|mobile`（升级 WebSocket）。
- 房间按配对码隔离；同一房间内电脑端与手机端互相转发文本帧，单帧上限 16MB。
- 手机端连接后发 `{"type":"hello","role":"mobile"}`；电脑端收到后推送完整状态快照 `{"type":"state",...}`。
- 电脑端状态变化时推送新快照；手机端指令格式 `{"type":"cmd","id":"...","action":"...","payload":{...}}`，电脑端执行后回 `{"type":"ack","id":"...","ok":true}`。
- 指令：`send_message`、`stop`、`new_session`、`select_session`、`delete_session`、`rename_session`、`set_model`、`set_thinking`、`set_access`、`answer_ask`、`dismiss_ask`、`confirm`、`open_artifact`、`xiaofang_send`、`xiaofang_stop`、`xiaofang_new_chat`、`xiaofang_claim`。