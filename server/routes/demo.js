// /api/demo: the demo's own doors (DEMO.md 3.4, 3.14). Only on the demo, in
// the mode where every visitor has a private sample of their own
// (lib/demoguard.js demoOn). On a client's server and on staging every
// address here answers "not found", from the first line, and nothing else
// in this file runs.
//
//   GET  /choices   what the chooser shows: the kinds of organization and
//                   the places, each ready or "coming soon"
//   POST /sandbox   { kind, place } "Open my sample": a private sample, and
//                   the sign-in for it, ending 24 hours from now
//   POST /as        { who: 'volunteer' | 'manager' } the other view of the
//                   caller's own sample
//   POST /end       delete the caller's sample now
//   POST /count     { what } one more in the day's counts (a few fixed words)
//   GET  /stats     the counts, for base.win's control centre (a key)
//
// A sample is made only by a POST the app's own page sends (JSON, same
// origin): never by opening a page, so a frame or a crawler makes nothing.
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getDb } from '../db/client.js';
import { SESSION_COOKIE, sessionCampaign, destroySession } from '../lib/auth.js';
import { now } from '../lib/clock.js';
import { demoOn } from '../lib/demoguard.js';
import { demoCaps, liveShare } from '../lib/democaps.js';
import { clientIp, crossSiteWrite, makeLimiter } from '../lib/guard.js';
import { KINDS } from '../demo/kinds/index.js';
import { PLACES } from '../demo/places/index.js';
import { SCREENS } from '../demo/off.js';
import { count, liveNow, refillPool, remove, sandboxOf, start, switchView } from '../demo/sandbox.js';
import { demoSchema } from '../demo/schema.js';
import { sweep } from '../demo/sweep.js';
import { cookieOpts } from './auth.js';

export const NOTICE = 'Everything here is made up, and only you can see your changes. It’s all deleted 24 hours after you start. Please don’t enter real people’s information. Nothing is ever sent from the demo.';
export const BOOK_URL = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';
export const CONTACT = 'go@base.win';

const app = new Hono();
app.use('*', async (c, next) => {
  if (!demoOn()) return c.json({ error: 'not found' }, 404);
  const why = crossSiteWrite(c);
  if (why) return c.json({ error: why }, c.req.header('sec-fetch-site') && !/JSON/.test(why) ? 403 : 415);
  return next();
});

// The caller's own sample, from their sign-in: its row, or null.
const mine = async (c, db) => {
  const token = getCookie(c, SESSION_COOKIE);
  const sample = token ? await sessionCampaign(db, token) : null;
  const row = sample ? await sandboxOf(db, sample.id) : null;
  // Ended: when the sample's own time is up, whatever the sign-in's end says.
  const ends = Math.min(new Date(sample?.ends_at || 0).getTime(), row?.expires_at ? new Date(row.expires_at).getTime() : Infinity);
  return row ? { row, token, session: sample.session, ended: ends <= now() } : null;
};
const body = (c) => c.req.json().catch(() => ({}));

app.get('/choices', async (c) => {
  const db = await getDb();
  await count(db, {}, 'shown');
  const caps = demoCaps();
  return c.json({ kinds: KINDS, places: PLACES, hours: caps.hours, notice: NOTICE, bookUrl: BOOK_URL, contact: CONTACT });
});

app.post('/sandbox', async (c) => {
  const db = await getDb();
  const { kind, place } = await body(c);
  await sweep(db).catch(() => {});
  const held = await mine(c, db);
  const got = await start(db, { kind, place, ip: clientIp(c), held: held?.row || null });
  // A start that was refused, or that failed, leaves the visitor with the
  // sample they have: the old one goes only once the new one is there
  // (demo/sandbox.js start).
  if (got.refused) return c.json({ error: got.refused.error }, got.refused.status);
  setCookie(c, SESSION_COOKIE, got.token, { ...cookieOpts, maxAge: got.maxAge });
  // One taken from the pool is made again behind the visitor, not in front.
  refillPool(db).catch(() => {});
  return c.json({ ready: true, start: got.start, endsAt: got.endsAt.toISOString() }, 201);
});

app.post('/as', async (c) => {
  const db = await getDb();
  const held = await mine(c, db);
  if (!held || held.ended) return c.json({ error: 'Start a sample first.' }, 401);
  const { who } = await body(c);
  const got = await switchView(db, { workspaceId: held.row.workspace_id, session: held.session }, who);
  if (!got) return c.json({ error: 'Pick the volunteer’s view or the manager’s.' }, 400);
  setCookie(c, SESSION_COOKIE, got.token, { ...cookieOpts, maxAge: got.maxAge });
  return c.json({ ready: true, start: got.start, who, endsAt: got.endsAt.toISOString() });
});

app.post('/end', async (c) => {
  const db = await getDb();
  const held = await mine(c, db);
  if (held) {
    await remove(db, held.row.workspace_id, 'ended');
    await destroySession(db, held.token);
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ended: Boolean(held) });
});

// A few fixed words only: nothing a visitor typed is ever counted. A
// screen is one of the app's own (demo/off.js SCREENS), so the counts can
// never hold more rows than that list is long. And only so many a minute
// from one sample: this door is outside the limit on changes.
const COUNTED = new Set(['get_own', 'book_call', 'error', ...SCREENS.map((s) => `screen:${s}`)]);
const countedFast = makeLimiter({ windowMs: 60_000, max: 60 });
app.post('/count', async (c) => {
  const db = await getDb();
  const held = await mine(c, db);
  const { what } = await body(c);
  if (!held || held.ended || typeof what !== 'string' || !COUNTED.has(what)) return c.json({ counted: false });
  if (countedFast(String(held.row.workspace_id))) return c.json({ counted: false });
  await count(db, held.row, what);
  return c.json({ counted: true });
});

// For base.win's control centre: counts only. The key is DEMO_STATS_KEY
// (32 characters or more), sent as "Authorization: Bearer …". With no key
// set, nobody can read them.
const sha = (s) => createHash('sha256').update(String(s)).digest();
app.get('/stats', async (c) => {
  const key = String(process.env.DEMO_STATS_KEY || '').trim();
  const said = /^Bearer (.+)$/.exec(c.req.header('authorization') || '')?.[1] || '';
  if (key.length < 32 || !said || !timingSafeEqual(sha(key), sha(said))) return c.json({ error: 'not found' }, 404);
  const db = await getDb();
  await demoSchema(db);
  const days = Math.max(1, Math.min(90, Number(c.req.query('days')) || 14));
  const since = new Date(now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = (await db.query(
    'select day, kind, place, country, what, n from demo_counts where day >= $1 order by day desc, kind, place, what', [since],
  )).rows.map((r) => ({ ...r, day: new Date(r.day).toISOString().slice(0, 10) }));
  const live = await liveNow(db);
  const caps = demoCaps();
  return c.json({ days, counts: rows, live: live.live, pooled: live.pooled, madeThisHour: live.madeThisHour, oldest: live.oldest, maxLive: caps.maxLive, share: liveShare(live.live), hours: caps.hours });
});

// Anything else under /api/demo is nothing.
app.all('*', (c) => c.json({ error: 'not found' }, 404));

export default app;
