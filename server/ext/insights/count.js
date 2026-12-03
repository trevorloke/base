// Counting (index.js): a view, a form started, a conversion from the
// website hosted elsewhere. Counts gather in memory and are added to the
// day's rows every 60 seconds and at shutdown (as lib/gusage.js), so a page
// view costs the visitor nothing: no write while the page is sent.
//
// The visitor's mark is sha256(the day's salt, their address, their
// browser), cut to 32 characters, made here in memory and never logged or
// stored with anything about them. A mark only says "seen today": the
// first view of the day is a visitor (and their source, device, language
// and country are counted once, from that view); later views are views.
// The salt is new every day and deleted the day after next (jobs.js), so a
// mark can't be traced back, and the same person is a new visitor each day.
// Nothing is written to the visitor's browser.
//
//   countView(db, ws, view)       a page someone opened (site.js decides)
//   countStart(ws, form)          a form someone began to fill in
//   countConversion(ws, conv)     the external site's own (public.js)
//   flushInsights()               add what was counted to the table now
//   startInsights() / stopInsights()   the minute's timer
import { createHash, randomBytes } from 'node:crypto';
import { getDb } from '../../db/client.js';
import { dayOf } from '../../lib/gusage.js';
import { timeZone } from '../../lib/org.js';
import { queueDaily } from './jobs.js';

const SYNC_MS = 60_000;
const HASH_LEN = 32;
const MAX_PENDING = 20_000; // rows waiting in memory before an early flush
const MAX_KNOWN = 200_000; // marks this process already sent (memory only)

// The campaign's own time zone (its settings, else the server's).
export const tzOf = (ws) => {
  const tz = ws?.settings?.tz;
  if (tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { /* the server's */ } }
  return timeZone();
};

let now = () => Date.now();
export const _setNowForTest = (fn) => { now = fn || (() => Date.now()); };
export const today = (ws) => dayOf(now(), tzOf(ws));

// ── The day's salt: one per campaign per day, the same for every server ──
const salts = new Map(); // "ws|day" → Promise<salt>
const saltFor = (db, ws, day) => {
  const k = `${ws}|${day}`;
  if (!salts.has(k)) {
    if (salts.size > 1000) salts.clear();
    const p = (async () => {
      await db.query(
        'insert into site_visit_salts (workspace_id, day, salt) values ($1, $2, $3) on conflict (workspace_id, day) do nothing',
        [ws, day, randomBytes(32).toString('hex')],
      );
      const row = (await db.query('select salt from site_visit_salts where workspace_id = $1 and day = $2', [ws, day])).rows[0];
      if (!row) throw new Error('no salt');
      return row.salt;
    })();
    p.catch(() => { if (salts.get(k) === p) salts.delete(k); });
    salts.set(k, p);
  }
  return salts.get(k);
};
export const markOf = (salt, ip, ua) => createHash('sha256').update(`${salt}\n${ip}\n${ua}`).digest('hex').slice(0, HASH_LEN);

// ── What waits for the table ──
let adds = new Map(); // JSON [ws, site, day, dim, key] → { views, starts, conversions, amount_cents }
let firsts = new Map(); // "ws|day|site|scope|hash" → { ws, day, site, scope, hash, credit: [[dim, key]] }
const known = new Set(); // first-keys already sent from this process
const inflight = new Set();
const days = new Map(); // ws → the last day counted (the daily job is queued for it)
const queued = new Set(); // "ws|day" the daily job was queued for, from this process
let timer = null;

const add = (ws, site, day, dim, key, n) => {
  const k = JSON.stringify([ws, site, day, dim, key]);
  const cur = adds.get(k) || { views: 0, visitors: 0, starts: 0, conversions: 0, amount_cents: 0 };
  for (const [f, v] of Object.entries(n)) cur[f] += v;
  adds.set(k, cur);
};
const first = (ws, day, site, scope, hash, credit) => {
  const k = `${ws}|${day}|${site}|${scope}|${hash}`;
  if (known.has(k) || firsts.has(k)) return;
  firsts.set(k, { ws, day, site, scope, hash, credit });
};
const track = (p) => {
  inflight.add(p);
  p.catch(() => {}).finally(() => inflight.delete(p));
  ensureTimer();
  return p;
};
const touched = (ws, day) => { days.set(ws, day); };

// view: { site, page, pageId, ip, ua, referrer, utm, device, lang, country }
// (site.js and public.js have already decided it counts).
export const countView = (db, ws, view) => track((async () => {
  const day = today(ws);
  const salt = await saltFor(db, ws.id, day);
  const hash = markOf(salt, view.ip, view.ua);
  const site = view.site || '';
  add(ws.id, site, day, 'total', '', { views: 1 });
  add(ws.id, site, day, 'page', view.page, { views: 1 });
  if (view.pageId) add(ws.id, site, day, 'pageid', view.pageId, { views: 1 });
  const credit = [['total', ''], ['referrer', view.referrer || ''], ['device', view.device], ['lang', view.lang]];
  for (const d of ['source', 'medium', 'campaign']) if (view.utm?.[d]) credit.push([d, view.utm[d]]);
  if (view.country) credit.push(['country', view.country]);
  first(ws.id, day, site, '', hash, credit);
  first(ws.id, day, site, `p:${view.page}`, hash, [['page', view.page], ...(view.pageId ? [['pageid', view.pageId]] : [])]);
  touched(ws.id, day);
  if (adds.size + firsts.size > MAX_PENDING) flushInsights().catch(() => {});
})());

// form: { site, pageId, moduleId, kind }
export const countStart = (ws, form) => {
  const day = today(ws);
  add(ws.id, form.site || '', day, 'form', `${form.pageId}:${form.moduleId}:${form.kind}`, { starts: 1 });
  touched(ws.id, day);
  ensureTimer();
};

// conv: { kind, amount_cents } — the external site's (public.js).
export const countConversion = (ws, conv) => {
  const day = today(ws);
  add(ws.id, 'ext', day, 'conv', conv.kind, { conversions: 1, amount_cents: Math.max(0, Math.round(Number(conv.amount_cents) || 0)) });
  touched(ws.id, day);
  ensureTimer();
};

// ── The table ──
const putBack = (a, f) => {
  for (const [k, v] of a) {
    const cur = adds.get(k);
    if (!cur) adds.set(k, v);
    else for (const [x, n] of Object.entries(v)) cur[x] += n;
  }
  for (const [k, v] of f) if (!firsts.has(k)) firsts.set(k, v);
};

let flushing = Promise.resolve();
export const flushInsights = () => {
  flushing = flushing.then(flushNow, flushNow);
  return flushing;
};
const flushNow = async () => {
  await Promise.allSettled([...inflight]);
  const a = adds; const f = firsts; const d = new Map(days);
  adds = new Map(); firsts = new Map(); days.clear();
  if (!a.size && !f.size && !d.size) return;
  const db = await getDb();
  try {
    if (f.size) {
      const rows = [...f.values()].map((x) => ({ workspace_id: x.ws, day: x.day, site_key: x.site, scope: x.scope, hash: x.hash }));
      const fresh = (await db.query(
        `insert into site_visit_seen (workspace_id, day, site_key, scope, hash)
         select workspace_id, day, site_key, scope, hash
           from jsonb_to_recordset($1::jsonb) as x(workspace_id uuid, day date, site_key text, scope text, hash text)
         on conflict do nothing
         returning workspace_id, day::text as day, site_key, scope, hash`,
        [JSON.stringify(rows)],
      )).rows;
      if (known.size > MAX_KNOWN) known.clear();
      for (const k of f.keys()) known.add(k);
      for (const r of fresh) {
        const day = String(r.day).slice(0, 10);
        const x = f.get(`${r.workspace_id}|${day}|${r.site_key}|${r.scope}|${r.hash}`);
        if (!x) continue;
        for (const [dim, key] of x.credit) {
          const k = JSON.stringify([x.ws, x.site, x.day, dim, key]);
          const cur = a.get(k) || { views: 0, visitors: 0, starts: 0, conversions: 0, amount_cents: 0 };
          cur.visitors += 1;
          a.set(k, cur);
        }
      }
    }
    if (a.size) {
      const rows = [...a.entries()].map(([k, v]) => {
        const [ws, site, day, dim, key] = JSON.parse(k);
        return { workspace_id: ws, site_key: site, day, dim, key: String(key).slice(0, 200), ...v };
      });
      await db.query(
        `insert into site_stats_daily (workspace_id, site_key, day, dim, key, views, visitors, starts, conversions, amount_cents)
         select workspace_id, site_key, day, dim, key, views, visitors, starts, conversions, amount_cents
           from jsonb_to_recordset($1::jsonb) as x(workspace_id uuid, site_key text, day date, dim text, key text,
                views int, visitors int, starts int, conversions int, amount_cents bigint)
         on conflict (workspace_id, site_key, day, dim, key) do update set
           views = site_stats_daily.views + excluded.views,
           visitors = site_stats_daily.visitors + excluded.visitors,
           starts = site_stats_daily.starts + excluded.starts,
           conversions = site_stats_daily.conversions + excluded.conversions,
           amount_cents = site_stats_daily.amount_cents + excluded.amount_cents,
           updated_at = now()`,
        [JSON.stringify(rows)],
      );
    }
  } catch (e) {
    // The marks never reached the table: they count again next time.
    for (const k of f.keys()) known.delete(k);
    putBack(a, f);
    console.warn(`website numbers: not saved this minute (${String(e.message).slice(0, 120)})`);
    return;
  }
  // The daily clean-up, queued for each campaign counted (once a day each).
  for (const [ws, day] of d) {
    if (queued.has(`${ws}|${day}`)) continue;
    await queueDaily(db, ws, day).then(() => queued.add(`${ws}|${day}`), () => {});
  }
};

const ensureTimer = () => {
  if (timer) return;
  timer = setInterval(() => { flushInsights().catch(() => {}); }, SYNC_MS);
  timer.unref?.();
};
export const startInsights = () => ensureTimer();
export const stopInsights = () => { if (timer) clearInterval(timer); timer = null; };

// Tests: a restart (memory gone, the tables kept).
export const _resetForTest = () => {
  stopInsights();
  adds = new Map(); firsts = new Map(); known.clear(); salts.clear(); days.clear(); queued.clear();
};
