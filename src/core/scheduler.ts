// FangCode · 定时任务：Agent 自建、本地持久、到点自己开工（应用运行时生效）
import { useApp, uid } from './store';
import { sendMessage } from './engine';
import type { ScheduledTask } from './types';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** 把「几分钟后 / 指定时间」解析成时间戳；解析不了返回 null */
export function resolveDueAt(input: { in_minutes?: number; at?: string }, now = Date.now()): number | null {
  const mins = Number(input.in_minutes);
  if (Number.isFinite(mins) && mins > 0) return now + mins * 60 * 1000;
  const raw = String(input.at ?? '').trim();
  if (!raw) return null;
  // 纯 HH:MM：今天该时刻，已过则顺延到明天
  const hm = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (hm) {
    const d = new Date(now);
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

export function nextDueAt(dueAt: number, repeat: ScheduledTask['repeat'], now = Date.now()): number | null {
  if (repeat === 'none') return null;
  let d = dueAt;
  const bump = (x: number) => {
    if (repeat === 'hourly') return x + HOUR;
    if (repeat === 'daily') return x + DAY;
    if (repeat === 'weekly') return x + 7 * DAY;
    // weekday：跳过周六周日
    let n = x + DAY;
    const wd = new Date(n).getDay();
    if (wd === 6) n += 2 * DAY;
    if (wd === 0) n += DAY;
    return n;
  };
  // 应用可能关了一整天：连推多步直到在未来
  for (let i = 0; i < 400 && d <= now; i++) d = bump(d);
  if (d <= now) d = bump(now);
  return d;
}

export function createSchedule(input: {
  title?: string; prompt: string; repeat?: ScheduledTask['repeat'];
  in_minutes?: number; at?: string; sessionId?: string;
}): { ok: true; task: ScheduledTask } | { ok: false; error: string } {
  const prompt = String(input.prompt ?? '').trim();
  if (!prompt) return { ok: false, error: '缺少 prompt：定时到点要发给 Agent 的具体指令' };
  const dueAt = resolveDueAt({ in_minutes: input.in_minutes, at: input.at });
  if (!dueAt) return { ok: false, error: '时间无法解析：给 in_minutes（多少分钟后）或 at（"HH:MM" 或 ISO 时间）' };
  const s = useApp.getState();
  const task: ScheduledTask = {
    id: uid('sc_'),
    title: String(input.title ?? '').trim() || prompt.slice(0, 18),
    prompt,
    sessionId: input.sessionId || s.activeSessionId,
    dueAt,
    repeat: input.repeat && ['hourly', 'daily', 'weekday', 'weekly'].includes(input.repeat) ? input.repeat : 'none',
    enabled: true,
    runs: 0,
    createdAt: Date.now(),
    createdBy: 'AI',
  };
  s.addSchedule(task);
  s.pushAudit({ kind: 'agent', actor: 'FangCode', summary: `定时任务已建：${task.title}`, detail: `${new Date(task.dueAt).toLocaleString('zh-CN')} · ${task.repeat}` });
  return { ok: true, task };
}

export function fmtDue(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return sameDay ? `${hh}:${mm}` : `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

let ticking = false;

/** 检查到点的定时任务：一次只放出一条，交给主循环按正常轮次跑 */
export function tickSchedules(): void {
  if (ticking) return;
  const s = useApp.getState();
  if (s.runningSessionId) return;
  const now = Date.now();
  const due = s.schedules.filter((t) => t.enabled && t.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt)[0];
  if (!due) return;
  const next = nextDueAt(due.dueAt, due.repeat, now);
  s.updateSchedule(due.id, next ? { dueAt: next, lastRunAt: now, runs: due.runs + 1 } : { enabled: false, lastRunAt: now, runs: due.runs + 1 });
  ticking = true;
  s.toast(`定时任务触发：${due.title}`, 'info');
  void sendMessage(`【定时任务 · ${due.title}】\n${due.prompt}`, { sessionId: due.sessionId, consumeAttachments: false })
    .catch(() => { /* 失败已由引擎写入消息 */ })
    .finally(() => { ticking = false; });
}

/** 启动轮询（20s 一次，够用且不吵） */
export function startScheduler(): () => void {
  const id = window.setInterval(() => tickSchedules(), 20000);
  const boot = window.setTimeout(() => tickSchedules(), 4000);
  return () => { window.clearInterval(id); window.clearTimeout(boot); };
}