// FangCode Cloudflare 中继：一个房间（配对码）一条双向 WebSocket 管道，只转发与短期排队，不存储对话。
// 对话、小方、MCP、工具审批与所有数据都留在电脑端；手机端只是控制器与显示器。
//
// 配对：电脑端生成 room + 一次性 token，扫码后手机持同一 token 连接。
// - 首次电脑连接会把 token 写入 Durable Object storage（SQLite），之后电脑关机/断网，手机仍可凭 token 连上中继。
// - 电脑离线时，手机下发的 cmd 会暂存在 DO storage（24 小时、最多 40 条、约 2MB），电脑重新上线后按顺序补发。
// - 不保存历史消息、图片、产物；这些只存在电脑端。

const QUEUE_KEY = 'queue';
const TOKEN_KEY = 'token';
const QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
const QUEUE_MAX_ITEMS = 40;
const QUEUE_MAX_CHARS = 2_000_000;

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  peerCount(role, exclude) {
    let n = 0;
    for (const ws of this.ctx.getWebSockets(role)) {
      if (ws !== exclude) n++;
    }
    return n;
  }

  broadcast(obj, excludeRole) {
    const text = JSON.stringify(obj);
    for (const role of ['pc', 'mobile']) {
      if (role === excludeRole) continue;
      for (const ws of this.ctx.getWebSockets(role)) {
        try { ws.send(text); } catch { /* ignore dead socket */ }
      }
    }
  }

  async loadQueue() {
    try {
      const raw = await this.ctx.storage.get(QUEUE_KEY);
      const now = Date.now();
      if (!Array.isArray(raw)) return [];
      return raw.filter((it) => it && it.msg && typeof it.ts === 'number' && now - it.ts < QUEUE_TTL_MS);
    } catch {
      return [];
    }
  }

  async flushQueue(server) {
    const queue = await this.loadQueue();
    if (!queue.length) return;
    for (const item of queue) {
      try { server.send(JSON.stringify(item.msg)); } catch { /* ignore */ }
    }
    try { await this.ctx.storage.put(QUEUE_KEY, []); } catch { /* ignore */ }
  }

  async fetch(request) {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('FangCode relay: WebSocket upgrade required', { status: 426 });
    }
    const url = new URL(request.url);
    const role = url.searchParams.get('role') === 'pc' ? 'pc' : 'mobile';
    const token = (url.searchParams.get('token') || '').trim();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [role]);
    // 配对失败也先完成 WebSocket 握手，再用 auth_error 明确告诉手机端原因（HTTP 403 时浏览器拿不到正文）
    const fail = (code, message) => {
      try {
        server.send(JSON.stringify({ type: 'auth_error', code, message }));
        server.close(4403, 'auth failed');
      } catch { /* ignore */ }
      return new Response(null, { status: 101, webSocket: client });
    };
    if (!/^[a-f0-9]{24,96}$/i.test(token)) {
      return fail('bad_format', '配对凭据缺失或格式不对，请在电脑端重新生成二维码');
    }
    let stored = null;
    try { stored = await this.ctx.storage.get(TOKEN_KEY); } catch { /* ignore */ }
    if (role === 'pc') {
      if (!stored) {
        try { await this.ctx.storage.put(TOKEN_KEY, token); stored = token; } catch { /* ignore */ }
      } else if (stored !== token) {
        return fail('token_mismatch', '房间配对凭据已失效，请在电脑端重置配对');
      }
    } else {
      if (!stored) {
        // 电脑刚点开开关、中继握手还没完成时先扫码：这是暂时状态，手机端会自动重试，不要当致命错误
        return fail('pc_not_ready', '正在等待电脑端上线…');
      }
      if (stored !== token) {
        return fail('token_mismatch', '配对凭据无效，请在电脑端重置配对或重新扫码');
      }
    }

    const count = this.peerCount(role, server) + 1;
    // 通知对端有人上线
    this.broadcast({ type: 'peer', role, online: true, count }, role);
    const queued = role === 'mobile' ? (await this.loadQueue()).length : 0;
    try {
      server.send(JSON.stringify({
        type: 'ready',
        role,
        peers: { pc: this.peerCount('pc', null), mobile: this.peerCount('mobile', null) },
        queued,
      }));
    } catch { /* ignore */ }
    if (role === 'pc') {
      // 电脑重新上线：把离线期间手机下发的指令按顺序补发
      await this.flushQueue(server);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string') return; // 只允许 JSON 文本消息
    if (message.length > 16 * 1024 * 1024) return; // 单条上限 16MB，防滥用
    const role = (this.ctx.getTags(ws)[0] || 'mobile') === 'pc' ? 'pc' : 'mobile';
    let msg = null;
    try { msg = JSON.parse(message); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    // 心跳：电脑端与手机端都用 ping 检测半开连接，中继统一回 pong
    if (msg.type === 'ping') {
      try { ws.send(JSON.stringify({ type: 'pong', ts: Date.now() })); } catch { /* ignore */ }
      return;
    }

    if (role === 'mobile') {
      const pcOnline = this.peerCount('pc', null) > 0;
      if (!pcOnline) {
        if (msg.type === 'cmd') {
          // 电脑离线：短期排队，等电脑上线后补发（不落历史记录）
          try {
            const queue = await this.loadQueue();
            const id = String(msg.id || '');
            if (!id || !queue.some((q) => q.msg && q.msg.id === id)) {
              queue.push({ ts: Date.now(), msg });
              let chars = 0;
              for (const q of queue) { try { chars += JSON.stringify(q.msg).length; } catch { /* ignore */ } }
              while (queue.length > QUEUE_MAX_ITEMS || (chars > QUEUE_MAX_CHARS && queue.length > 1)) {
                const dropped = queue.shift();
                if (!dropped) break;
                try { chars -= JSON.stringify(dropped.msg).length; } catch { /* ignore */ }
              }
              await this.ctx.storage.put(QUEUE_KEY, queue);
            }
            ws.send(JSON.stringify({ type: 'queued', id, ts: Date.now(), queued: queue.length }));
          } catch (e) {
            try { ws.send(JSON.stringify({ type: 'ack', id: String(msg.id || ''), ok: false, error: '电脑离线，暂存失败' })); } catch { /* ignore */ }
          }
        } else if (msg.type === 'hello' || msg.type === 'request_state') {
          try { ws.send(JSON.stringify({ type: 'peer', role: 'pc', online: false, count: 0 })); } catch { /* ignore */ }
        }
        return;
      }
    }

    const target = role === 'pc' ? 'mobile' : 'pc';
    const peers = this.ctx.getWebSockets(target);
    const text = message;
    for (const peer of peers) {
      try { peer.send(text); } catch { /* ignore */ }
    }
  }

  webSocketClose(ws, code, reason, _wasClean) {
    const role = (this.ctx.getTags(ws)[0] || 'mobile') === 'pc' ? 'pc' : 'mobile';
    try { ws.close(code, reason); } catch { /* ignore */ }
    const remaining = this.peerCount(role, ws);
    if (remaining === 0) this.broadcast({ type: 'peer', role, online: false, count: 0 }, role);
  }

  webSocketError(ws) {
    const role = (this.ctx.getTags(ws)[0] || 'mobile') === 'pc' ? 'pc' : 'mobile';
    const remaining = this.peerCount(role, ws);
    if (remaining === 0) this.broadcast({ type: 'peer', role, online: false, count: 0 }, role);
  }
}

export default {
  async fetch(request, env, _ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'fangcode-relay', ts: Date.now() });
    }
    // Android App Links 校验文件：扫码打开 https://fc.fanggame.company/?room=..&token=.. 时直接唤起 App
    if (url.pathname === '/assetlinks.json' || url.pathname === '/.well-known/assetlinks.json') {
      return new Response(JSON.stringify([{
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'studio.xiaofang.fangcode',
          sha256_cert_fingerprints: ['FF:5F:71:42:23:DA:76:2F:13:65:7B:0F:64:8D:26:B3:46:AF:A9:97:84:1B:8B:3E:31:2F:55:15:8C:01:06:A7'],
        },
      }]), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    }
    if (url.pathname === '/ws') {
      const room = (url.searchParams.get('room') || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{4,32}$/.test(room)) {
        return Response.json({ ok: false, error: 'invalid room code' }, { status: 400 });
      }
      const id = env.ROOM.idFromName('room:' + room);
      const stub = env.ROOM.get(id);
      return stub.fetch(request);
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('FangCode Relay is running. Deploy mobile assets into ./public.', { status: 200 });
  },
};