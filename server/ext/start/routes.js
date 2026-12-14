// The sign-up desk's public routes (ext/start), under /start/api, for the
// form at base.win/start and its progress page:
//
//   GET  /start/api/config[?preview=code]  what the form offers now
//   GET  /start/api/check-name?slug=       whether an address is free
//   POST /start/api/signup                 a sign-up → its payment page
//   GET  /start/api/status?id=&t=          its progress
//   POST /start/api/link     { id, t, k }  its first sign-in link, once ready
//   POST /start/api/cancel   { id, t }     back from the payment page unpaid
//
// Off (START_DESK isn't on, or this is the demo), every address here is
// 404. On, every answer is JSON, never stored by a browser or a cache, and
// readable only by a page named exactly in BASE_FORM_ORIGINS (base.win's
// own): never "*", never with credentials, and no cookie is set or read. A
// post must come from such a page, as JSON, of at most 8 KB. Each route
// takes only so many requests a minute from one IP address.
import { Hono } from 'hono';
import { getDb } from '../../db/client.js';
import { clientIp, makeLimiter } from '../../lib/guard.js';
import { now } from '../../lib/clock.js';
import { formOrigins } from '../site/forms.js';
import { FEE, KINDS, PLANS, TERMS_VERSION, checkSignup, normalizeSlug, slugProblem } from './rules.js';
import {
  ID_RE, TOKEN_RE, closeCheckout, deskOn, gate, insertSignup, linkOrigin, linkReady, newToken, purgeSoon, readState, refresh,
  rowById, sha256hex, slugHeld, takenByControlCentre, tokenMatches, unseal,
} from './store.js';
import { nameInDns, personSaid, turnstileOn, turnstileSiteKey } from './outside.js';
import { openCheckout } from './stripe.js';
import { W, steps } from './words.js';

export const BODY_MAX = 8 * 1024;
const PATHS = ['config', 'check-name', 'signup', 'status', 'link', 'cancel'].map((p) => `/start/api/${p}`);

// Per IP address (lib/guard.js clientIp).
const MINUTE = 60_000;
const LIMITS = {
  '/start/api/config': [makeLimiter({ windowMs: MINUTE, max: 60 })],
  '/start/api/check-name': [makeLimiter({ windowMs: MINUTE, max: 30 })],
  '/start/api/signup': [makeLimiter({ windowMs: 10 * MINUTE, max: 5 }), makeLimiter({ windowMs: 24 * 60 * MINUTE, max: 20 })],
  '/start/api/status': [makeLimiter({ windowMs: MINUTE, max: 120 })],
  '/start/api/link': [makeLimiter({ windowMs: MINUTE, max: 10 })],
  '/start/api/cancel': [makeLimiter({ windowMs: MINUTE, max: 10 })],
};
// A request counts in each of its route's limits (a sign-up: ten minutes, and the day).
const overLimit = (path, ip) => (LIMITS[path] || []).map((limited) => limited(ip)).includes(true);

// Before every answer here; after it, the headers every answer carries.
export const desk = new Hono();
desk.use('/start/api/*', async (c, next) => {
  if (!deskOn()) return c.json({ error: W.notHere }, 404, { 'Cache-Control': 'no-store' });
  await next();
  const h = c.res.headers;
  h.set('Cache-Control', 'no-store');
  h.append('Vary', 'Origin');
  const origin = c.req.header('origin');
  if (origin && formOrigins().includes(origin)) h.set('Access-Control-Allow-Origin', origin);
});

// A browser's question before its post (or a read with a header of its
// own). The answer lets a page in only with the origin above.
desk.on('OPTIONS', PATHS, (c) => {
  c.header('Access-Control-Allow-Methods', 'GET, POST');
  c.header('Access-Control-Allow-Headers', 'Content-Type');
  c.header('Access-Control-Max-Age', '600');
  return c.body(null, 204);
});

// Every request: so many a minute from one IP address. A post: from
// base.win's own page, as JSON, small; its body is read here, once.
desk.use('/start/api/*', async (c, next) => {
  if (!PATHS.includes(c.req.path) || c.req.method === 'OPTIONS') return next();
  if (c.req.method === 'POST') {
    if (!formOrigins().includes(c.req.header('origin') || '')) return c.json({ error: W.notFromBaseWin }, 403);
    if (!/^application\/json\s*(;|$)/i.test(c.req.header('content-type') || '')) return c.json({ error: W.json }, 415);
  }
  if (overLimit(c.req.path, clientIp(c))) return c.json({ error: W.tooMany }, 429);
  await purgeSoon(await getDb());
  if (c.req.method !== 'POST') return next();
  if (Number(c.req.header('content-length')) > BODY_MAX) return c.json({ error: W.tooBig }, 413);
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength > BODY_MAX) return c.json({ error: W.tooBig }, 413);
  let body;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { body = null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: W.json }, 400);
  c.set('body', body);
  return next();
});

// ── What the form offers now ──
desk.get('/start/api/config', async (c) => {
  const { mode } = await gate(await getDb(), c.req.query('preview'));
  return c.json({
    open: mode !== 'closed',
    mode,
    turnstile_site_key: turnstileSiteKey(),
    fee: FEE,
    terms_version: TERMS_VERSION,
    plans: PLANS,
    kinds: KINDS,
  });
});

// Whether a name is free: not held by a sign-up, not one the control
// centre says is in use, not already answering in DNS. → { ok, available,
// problem } — problem: the words to show when it isn't free.
const nameProblem = async (db, slug) => {
  if (await slugHeld(db, slug) || takenByControlCentre(await readState(db), slug)) return W.taken;
  if (await nameInDns(slug)) return W.taken;
  return null;
};
desk.get('/start/api/check-name', async (c) => {
  const slug = normalizeSlug(c.req.query('slug'));
  const shape = slugProblem(slug);
  if (shape) return c.json({ ok: true, available: false, problem: shape });
  let problem;
  try {
    problem = await nameProblem(await getDb(), slug);
  } catch {
    problem = W.check;
  }
  return c.json({ ok: true, available: !problem, problem });
});

// ── A sign-up ──
desk.post('/start/api/signup', async (c) => {
  const b = c.get('body');
  // The box no person sees: filled in, it was a program. It hears what a
  // person would, and nothing is kept.
  if (typeof b.website === 'string' && b.website.trim()) return c.json({ ok: true, waitlist: true });
  const db = await getDb();
  const { mode, preview } = await gate(db, b.preview);
  if (mode === 'closed') return c.json({ error: W.closed }, 403);
  const at = now();
  const { ok, data, errors } = checkSignup(b, at);
  if (!ok) return c.json({ ok: false, errors }, 400);
  if (turnstileOn() && !(await personSaid(b.turnstile_token, clientIp(c)))) {
    return c.json({ ok: false, errors: { turnstile: W.field.turnstile } }, 400);
  }
  const t = newToken(24);
  const k = newToken(24);
  const row = { ...data, id: newToken(16), preview, status_hash: sha256hex(t), claim_hash: sha256hex(k) };

  // No place free: on the list, with nothing charged and no address held.
  // The same applicant and address again: one row.
  if (mode === 'waitlist') {
    await db.query(`delete from start_signups where state = 'waitlist' and lower(email) = $1 and slug = $2`, [data.email, data.slug]);
    await insertSignup(db, { ...row, state: 'waitlist' }, at);
    return c.json({ ok: true, waitlist: true });
  }

  // The same applicant choosing the same address again: their own unpaid
  // payment page is closed at Stripe first, then replaced. If it can't be
  // closed, no second one is opened.
  const own = (await db.query(`select * from start_signups where state = 'checkout' and lower(email) = $1 and slug = $2`, [data.email, data.slug])).rows;
  for (const r of own) {
    if ((await closeCheckout(db, r)).state === 'checkout') return c.json({ error: W.payDown }, 502);
  }
  // At most two unpaid payment pages for one email.
  const unpaid = Number((await db.query(`select count(*)::int as n from start_signups where state = 'checkout' and lower(email) = $1`, [data.email])).rows[0].n);
  if (unpaid >= 2) return c.json({ ok: false, errors: { email: W.field.holds } }, 400);
  let problem;
  try {
    problem = await nameProblem(db, data.slug);
  } catch {
    return c.json({ error: W.tryAgain }, 503);
  }
  if (problem) return c.json({ ok: false, errors: { slug: problem } }, 400);

  // Held from here (start_signups_slug_held): two at once for one address,
  // and the second hears it is taken.
  try {
    await insertSignup(db, { ...row, state: 'checkout' }, at);
  } catch (e) {
    if (e?.code === '23505') return c.json({ ok: false, errors: { slug: W.taken } }, 400);
    throw e;
  }
  let page;
  try {
    page = await openCheckout({ id: row.id, t, slug: data.slug, email: data.email, at });
  } catch (e) {
    console.error(`start: no payment page for a sign-up: ${e?.message || e}`);
    await db.query('delete from start_signups where id = $1', [row.id]);
    return c.json({ error: W.payDown }, 502);
  }
  const saved = new Date(now());
  await db.query('update start_signups set stripe_session = $2, stripe_checked_at = $3, updated_at = $3 where id = $1', [row.id, page.id, saved]);
  // The only answer that carries t and k: the browser keeps them.
  return c.json({ ok: true, id: row.id, t, k, checkout_url: page.url });
});

// ── Its progress ──
// step: how many of the four steps are done.
const stepOf = (row) => (row.live_at ? 4 : row.claimed_at ? 3 : row.paid_at ? 1 : 0);
const MESSAGES = {
  review: W.review, refused: W.refused, problem: W.problem, expired: W.expired, cancelled: W.cancelled, waitlist: W.waitlist,
};
// What Stripe is asked at most once in 5 s, however often the page asks.
const RECHECK_MS = 5000;
desk.get('/start/api/status', async (c) => {
  const id = c.req.query('id');
  const t = c.req.query('t');
  if (!ID_RE.test(id || '') || !TOKEN_RE.test(t || '')) return c.json({ error: W.notFound }, 404);
  const db = await getDb();
  let row = await rowById(db, id);
  if (!row || !tokenMatches(t, row.status_hash)) return c.json({ error: W.notFound }, 404);
  if (row.state === 'checkout') {
    const at = now();
    const mine = (await db.query(
      `update start_signups set stripe_checked_at = $2 where id = $1 and state = 'checkout'
         and (stripe_checked_at is null or stripe_checked_at < $3) returning *`,
      [id, new Date(at), new Date(at - RECHECK_MS)],
    )).rows[0];
    if (mine) {
      try {
        row = await refresh(db, mine);
      } catch (e) {
        console.error(`start: Stripe wasn't reached for a sign-up's progress: ${e?.message || e}`);
      }
    }
  }
  return c.json({
    ok: true,
    state: row.state,
    address: `${row.slug}.base.win`,
    steps: steps(row.slug),
    step: stepOf(row),
    link_ready: linkReady(row),
    message: MESSAGES[row.state] || null,
  });
});

// ── Its first sign-in link ──
// Only to the browser that holds both tokens (k is sent here and nowhere
// else), and only while the link is sealed here.
desk.post('/start/api/link', async (c) => {
  const b = c.get('body');
  const db = await getDb();
  const row = typeof b.id === 'string' && ID_RE.test(b.id) ? await rowById(db, b.id) : null;
  const both = Boolean(row) && tokenMatches(b.t, row.status_hash) && tokenMatches(b.k, row.claim_hash);
  const token = both && linkReady(row) ? unseal(row.link_sealed) : null;
  if (!token) return c.json({ error: W.noLink }, 404);
  await db.query('update start_signups set link_read_at = $2 where id = $1 and link_read_at is null', [row.id, new Date(now())]);
  return c.json({ ok: true, url: `${linkOrigin(row)}/reset#t=${token}`, temporary: !row.live_at });
});

// ── Back from the payment page unpaid ──
// The page is closed at Stripe; once Stripe says so, 'cancelled' and the
// address is free. A payment that went through anyway is honoured: paid.
desk.post('/start/api/cancel', async (c) => {
  const b = c.get('body');
  const db = await getDb();
  const row = typeof b.id === 'string' && ID_RE.test(b.id) ? await rowById(db, b.id) : null;
  if (!row || !tokenMatches(b.t, row.status_hash)) return c.json({ error: W.notFound }, 404);
  const after = await closeCheckout(db, row);
  return c.json({ ok: true, state: after.state });
});

// Any other address or method under /start/api.
desk.all('/start/api/*', (c) => c.json({ error: W.notHere }, 404));
