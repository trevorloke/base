// Live: one event stream for every screen (build plan WP-27, "one event
// stream feeding HQ and every phone"; the bar: a debrief on a phone lights
// its block on HQ within 2 seconds).
//
// After each commit (lib/events.js onCommitted) the write's events are
// read for what they touch, as a few topic names (topicsOf). Every open
// stream of that campaign is told the names, and nothing else: no person,
// no number, no words. A screen that shows one of those things reads it
// again through its own address, under its own permissions, so the stream
// can never show anyone something their screens would not.
//
//   GET /api/live   SSE for any signed-in member. event `changed`, data a
//                   JSON list of topic names. The first of a topic goes at
//                   once; after that a stream hears a topic at most every
//                   GAP_MS, and always once more after the last change.
//                   ": ping" every 25 s. event `bye` when a person opens
//                   more than PER_USER streams: the oldest is closed and
//                   told not to come back (its screens keep their own
//                   slower refresh).
//
// A volunteer's stream hears only what a volunteer's screens show
// (VOLUNTEER_TOPICS). One Render instance holds every stream of a campaign,
// as with election day's live list (ext/voted/live.js), so there is no
// LISTEN/NOTIFY. The stream holds no database connection.
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { setting } from '@base-win/shared/old-names';
import { onCommitted } from '../../lib/events.js';
import { forget as forgetBlocks } from '../blocks/index.js';

export const TOPICS = ['blocks', 'crews', 'decide', 'circle', 'echo', 'stakeholders'];
export const VOLUNTEER_TOPICS = ['blocks', 'crews', 'circle', 'echo'];
export const GAP_MS = 2_000;
export const PER_USER = 5;
const pingMs = () => Number(setting('BASE_GOTV_PING_MS')) || 25_000;

// What a write touches, from its events alone.
const BY_ENTITY = {
  contact: ['blocks'],
  block: ['blocks'],
  turf: ['blocks', 'crews', 'circle'],
  shift: ['crews', 'blocks'],
  shift_assignment: ['crews', 'blocks'],
  shift_ask: ['crews'],
  draft: ['decide'],
  circle_thanks: ['circle'],
  circles: ['circle'],
  sign: ['echo'],
  stakeholders: ['stakeholders'],
};
const PERSON_MOVES = ['lat', 'lng', 'address', 'house_number', 'rating', 'merged', 'merged_into'];
const MOVES = /^(import\.|sample\.|blocks\.|turf\.)/;
export const topicsOf = (action, events) => {
  const out = new Set();
  if (MOVES.test(String(action || ''))) out.add('blocks');
  for (const ev of events || []) {
    for (const t of BY_ENTITY[ev.entityType] || []) out.add(t);
    // A person added, removed, merged, moved or rated changes what a block counts.
    if (ev.entityType === 'person' && (ev.op !== 'update' || PERSON_MOVES.some((k) => k in (ev.payload || {})))) out.add('blocks');
  }
  return [...out];
};

const hubs = new Map(); // ws → Set(sub)
export const liveStreams = (ws) => hubs.get(ws)?.size || 0;

// sub = { userId, topics: Set | null (all), sent: Map(topic → ms), waiting: Set, timer, send, close, closed, at }
const flush = (sub) => {
  sub.timer = null;
  if (sub.closed || !sub.waiting.size) return;
  const names = [...sub.waiting];
  sub.waiting.clear();
  const at = Date.now();
  for (const n of names) sub.sent.set(n, at);
  sub.send({ event: 'changed', data: JSON.stringify(names) });
};
const offer = (sub, names) => {
  if (sub.closed) return;
  const mine = names.filter((n) => !sub.topics || sub.topics.has(n));
  if (!mine.length) return;
  for (const n of mine) sub.waiting.add(n);
  // The soonest any waiting topic may go: at once if it has been quiet.
  const at = Date.now();
  const wait = Math.max(0, ...[...sub.waiting].map((n) => (sub.sent.get(n) || 0) + GAP_MS - at));
  const due = wait === 0 ? 0 : Math.min(wait, GAP_MS);
  if (due === 0) { clearTimeout(sub.timer); flush(sub); return; }
  if (!sub.timer) sub.timer = setTimeout(() => flush(sub), due);
};
export const publish = (ws, names) => { if (names.length) for (const sub of [...(hubs.get(ws) || [])]) offer(sub, names); };

const subscribe = (ws, sub) => {
  let set = hubs.get(ws);
  if (!set) { set = new Set(); hubs.set(ws, set); }
  const mine = [...set].filter((s) => s.userId === sub.userId).sort((a, b) => a.at - b.at);
  while (mine.length >= PER_USER) mine.shift().bye();
  set.add(sub);
  return () => { set.delete(sub); if (!set.size) hubs.delete(ws); };
};

onCommitted(({ workspaceId: ws, action, events }) => {
  const names = topicsOf(action, events);
  // Before anything is told: the very next read of the map counts again.
  if (names.includes('blocks')) forgetBlocks(ws);
  publish(ws, names);
});

export const api = new Hono();
api.get('/live', (c) => {
  const ctx = c.get('ctx');
  const res = streamSSE(c, async (stream) => {
    let done;
    const ended = new Promise((r) => { done = r; });
    const sub = {
      userId: ctx.user.id,
      topics: ctx.role === 'volunteer' ? new Set(VOLUNTEER_TOPICS) : null,
      sent: new Map(), waiting: new Set(), timer: null, closed: false, at: Date.now(), backlog: 0,
      // A phone that stops reading never piles messages up here.
      send: (m) => {
        if (sub.closed) return Promise.resolve();
        if (sub.backlog > 50) { sub.close(); return Promise.resolve(); }
        sub.backlog += 1;
        return stream.writeSSE(m).then(() => { sub.backlog -= 1; }, () => sub.close());
      },
      close: () => { if (sub.closed) return; sub.closed = true; clearTimeout(sub.timer); done(); },
      bye: () => { sub.send({ event: 'bye', data: '{}' }).finally(() => sub.close()); },
    };
    const leave = subscribe(ctx.workspaceId, sub);
    stream.onAbort(() => sub.close());
    stream.write(': live\n\n').catch(() => sub.close());
    const ping = setInterval(() => { stream.write(': ping\n\n').catch(() => sub.close()); }, pingMs());
    await ended;
    clearInterval(ping);
    leave();
  });
  // Never transformed or buffered on the way (a proxy, compress()).
  res.headers.set('Cache-Control', 'no-cache, no-transform');
  res.headers.set('X-Accel-Buffering', 'no');
  return res;
});
