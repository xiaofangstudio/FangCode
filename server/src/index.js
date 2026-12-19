// FangCode Cloudflare 中继：一个房间（配对码）一条双向 WebSocket 管道，只转发不存储。
// 对话、小方、MCP、工具审批与所有数据都留在电脑端；手机端只是控制器与显示器。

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

  async fetch(request) {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('FangCode relay: WebSocket upgrade required', { status: 426 });
    }
    const url = new URL(request.url);
    const role = url.searchParams.get('role') === 'pc' ? 'pc' : 'mobile';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [role]);
    const count = this.peerCount(role, server) + 1;
    // 通知对端有人上线
    this.broadcast({ type: 'peer', role, online: true, count }, role);
    try {
      server.send(JSON.stringify({ type: 'ready', role, peers: { pc: this.peerCount('pc', null), mobile: this.peerCount('mobile', null) } }));
    } catch { /* ignore */ }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    if (typeof message !== 'string') return; // 只允许 JSON 文本消息
    if (message.length > 16 * 1024 * 1024) return; // 单条上限 16MB，防滥用
    const role = (this.ctx.getTags(ws)[0] || 'mobile') === 'pc' ? 'pc' : 'mobile';
    const target = role === 'pc' ? 'mobile' : 'pc';
    for (const peer of this.ctx.getWebSockets(target)) {
      try { peer.send(message); } catch { /* ignore */ }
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
    if (url.pathname === '/ws') {
      const room = (url.searchParams.get('room') || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{4,24}$/.test(room)) {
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