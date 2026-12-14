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
// takes only so many requests a minute from one address (store.js lineOf),
// and counts only its own method: anything else is 404, uncounted. Each
// counted request also lets the desk's two housekeepers run, each on its
// own clock however many requests come: the purge (once an hour) and, once
// the control centre has gone quiet, the closing of open payment pages
// (store.js closeWhenQuiet: one pass a minute, a few pages a pass).
import { Hono } from 'hono';
import { getDb } from '../../db/client.js';
import { clientIp, makeLimiter } from '../../lib/guard.js';
import { now } from '../../lib/clock.js';
import { emailConfigured } from '../../lib/notify.js';
import { formOrigins } from '../site/forms.js';
import { FEE, KINDS, PLANS, TERMS_VERSION, checkSignup, normalizeSlug, slugProblem } from './rules.js';
import {
  ID_RE, TOKEN_RE, closeCheckout, closeWhenQuiet, deskOn, fromHash, gate, lineOf, linkOrigin, linkReady, newToken, purgeSoon, readState,
  refresh, rowById, sha256hex, slugHeld, takePlace, takenByControlCentre, tokenMatches, unseal,
} from './store.js';
import { nameInDns, personSaid, turnstileOn, turnstileSiteKey } from './outside.js';
import { openCheckout } from './stripe.js';
import { W, steps } from './words.js';

export const BODY_MAX = 8 * 1024;
// Each address here, the one method it takes, and how many requests it
// takes from one address (store.js lineOf) in how long. The clock is the
// server's own (lib/clock.js). Its keys are visitors' addresses, so its
// table is kept to a fixed size (lib/guard.js dropOldest).
const MINUTE = 60_000;
const limit = (windowMs, max) => Object.assign(makeLimiter({ windowMs, max, now, dropOldest: true }), { max });
const ROUTES = {
  '/start/api/config': ['GET', limit(MINUTE, 60)],
  '/start/api/check-name': ['GET', limit(MINUTE, 30)],
  // Anything posted at all, before it is read. What counts as a sign-up is
  // counted below (TRIES).
  '/start/api/signup': ['POST', limit(10 * MINUTE, 30)],
  '/start/api/status': ['GET', limit(MINUTE, 120)],
  '/start/api/link': ['POST', limit(MINUTE, 10)],
  '/start/api/cancel': ['POST', limit(MINUTE, 10)],
};
const PATHS = Object.keys(ROUTES);
// A HEAD is its address's GET.
const methodOf = (c) => (c.req.method === 'HEAD' ? 'GET' : c.req.method);
// Sign-ups from one address: five in ten minutes, twenty in a day. Only a
// form that passed every check and is about to take a place, or a row on
// the list, is counted: a mistake in the form costs nothing, and a try
// that is turned away for being over is not counted either, so waiting
// always ends when the earlier ones are that old.
const TRIES = [limit(10 * MINUTE, 5), limit(24 * 60 * MINUTE, 20)];
const triesFull = (key) => TRIES.some((tries) => tries.count(key) >= tries.max);
const countTry = (key) => { for (const tries of TRIES) tries(key); };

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

// Every request an address here takes: so many from one address. A post:
// from base.win's own page, as JSON, small; its body is read here, once.
// Any other method goes on to the 404 at the end, and counts nowhere.
desk.use('/start/api/*', async (c, next) => {
  const [method, limited] = ROUTES[c.req.path] || [];
  if (!method || methodOf(c) !== method) return next();
  if (method === 'POST') {
    if (!formOrigins().includes(c.req.header('origin') || '')) return c.json({ error: W.notFromBaseWin }, 403);
    if (!/^application\/json\s*(;|$)/i.test(c.req.header('content-type') || '')) return c.json({ error: W.json }, 415);
  }
  if (limited(lineOf(clientIp(c)))) return c.json({ error: W.tooMany }, 429);
  const db = await getDb();
  await purgeSoon(db);
  // Not waited for: it works after the answer, at its own pace.
  closeWhenQuiet(db);
  if (method !== 'POST') return next();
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
// Everything slow is asked first (the check that it's a person, the
// browser's own earlier payment page, the address in DNS). Then the place
// is taken in one step (store.js takePlace), and only then is the payment
// page opened.
const taken = (c) => c.json({ ok: false, errors: { slug: W.taken } }, 400);
desk.post('/start/api/signup', async (c) => {
  const b = c.get('body');
  // The box no person sees: filled in, it was a program. It hears what a
  // person would, and nothing is kept.
  if (typeof b.website === 'string' && b.website.trim()) return c.json({ ok: true, waitlist: true });
  const db = await getDb();
  const early = await gate(db, b.preview);
  if (early.mode === 'closed') return c.json({ error: W.closed }, 403);
  const at = now();
  const { ok, data, errors } = checkSignup(b, at);
  if (!ok) return c.json({ ok: false, errors }, 400);
  const ip = clientIp(c);
  const key = lineOf(ip);
  if (triesFull(key)) return c.json({ error: W.tooMany }, 429);
  if (turnstileOn() && !(await personSaid(b.turnstile_token, ip))) {
    return c.json({ ok: false, errors: { turnstile: W.field.turnstile } }, 400);
  }
  // No place free when it came: the list, and nothing more is asked.
  const list = early.mode === 'waitlist';
  if (!list) {
    // This browser's own earlier sign-up, still unpaid: it sends that
    // sign-up's id and the token only it holds. Its payment page is closed
    // at Stripe first, then replaced; if it can't be closed, no second one
    // is opened. An email or an address typed again proves nothing, and
    // closes nothing. A payment that went through after all is honoured:
    // the form goes on to its progress.
    const e = b.earlier && typeof b.earlier === 'object' ? b.earlier : {};
    const old = typeof e.id === 'string' && ID_RE.test(e.id) ? await rowById(db, e.id) : null;
    if (old && tokenMatches(e.t, old.status_hash) && old.state === 'checkout') {
      const after = await closeCheckout(db, old);
      if (after.state === 'checkout') return c.json({ error: W.payDown }, 502);
      if (after.state === 'paid' || after.state === 'review') return c.json({ ok: true, paid: true });
    }
    let problem;
    try {
      problem = await nameProblem(db, data.slug);
    } catch {
      return c.json({ error: W.tryAgain }, 503);
    }
    if (problem) return c.json({ ok: false, errors: { slug: problem } }, 400);
  }
  // Counted from here, and no further than the limit.
  if (triesFull(key)) return c.json({ error: W.tooMany }, 429);
  countTry(key);

  const t = newToken(24);
  const k = newToken(24);
  const row = { ...data, id: newToken(16), status_hash: sha256hex(t), claim_hash: sha256hex(k) };
  let took;
  try {
    ({ took } = await takePlace(db, row, { code: b.preview, from: fromHash(ip), list, at }));
  } catch (e) {
    // Held by another sign-up (start_signups_slug_held).
    if (e?.code === '23505') return taken(c);
    throw e;
  }
  if (took === 'closed') return c.json({ error: W.closed }, 403);
  // On the list, with nothing charged and no address held.
  if (took === 'waitlist') return c.json({ ok: true, waitlist: true });
  // The list took all it takes in a day, or holds all it takes: nothing
  // was kept, and the words say so.
  if (took === 'list-full') return c.json({ error: W.listFull }, 429);
  if (took === 'full') return c.json({ error: W.waitlistFull }, 409);
  if (took === 'too-many') return c.json({ error: W.pagesOpen }, 429);
  if (took === 'taken') return taken(c);

  // The place and the address are held from here.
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
// A paid sign-up that has waited this long for its server hears that it
// can take a while, and that nothing more is needed of it.
const WAITING_SAID_MS = 3 * 60_000;
const WAITS_FOR_A_SERVER = ['paid', 'claiming'];
const waitingSaid = (row, at) => (WAITS_FOR_A_SERVER.includes(row.state) && at - new Date(row.paid_at ?? row.updated_at).getTime() >= WAITING_SAID_MS
  ? (emailConfigured() ? W.paidWaiting : W.paidWaitingNoEmail) : null);
// A sign-up set up whose link has gone out, while its own address is still
// being connected: the page says the link was handed over, and where to
// turn for another.
const linkGiven = () => (emailConfigured() ? W.linkGiven : W.linkGivenNoEmail);
const givenSaid = (row) => (row.state === 'claimed' && row.link_read_at ? linkGiven() : null);
// While a sign-up waits for its link, the page shows where the link will be
// emailed, so a mistyped address is seen in time. Only to the browser that
// holds the sign-up's token, only where this server can send email, and no
// longer once the link is there. Not for one that stopped as a problem:
// whether a link will come is then a person's to say, not this page's.
const EMAIL_SHOWN = ['paid', 'review', 'claiming'];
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
    message: MESSAGES[row.state] || waitingSaid(row, now()) || givenSaid(row),
    email: EMAIL_SHOWN.includes(row.state) && emailConfigured() ? row.email : null,
  });
});

// ── Its first sign-in link ──
// Only to the browser that holds both tokens (k is sent here and nowhere
// else), only while the link is sealed here, and once: the answer that
// marks it read (one statement, so two requests together never both get
// it) is the only one that carries it. After that, only a new link from the
// control centre gives another, and the browser that holds both tokens
// hears that this one has gone out (while the sign-up is set up or live:
// one that has since stopped or been refused has no link, like any other).
// emailed: whether this server also emails each link (mail.js sendReady).
// Where it does, the page lets go of its key once it has the link, and a
// later link comes by email; where it can't, the page is the only way to a
// later link, and keeps the key.
const GIVEN_SAID_IN = ['claimed', 'live'];
desk.post('/start/api/link', async (c) => {
  const b = c.get('body');
  const db = await getDb();
  const row = typeof b.id === 'string' && ID_RE.test(b.id) ? await rowById(db, b.id) : null;
  const both = Boolean(row) && tokenMatches(b.t, row.status_hash) && tokenMatches(b.k, row.claim_hash);
  if (both && row.link_read_at && GIVEN_SAID_IN.includes(row.state)) return c.json({ error: linkGiven() }, 410);
  const token = both && linkReady(row) ? unseal(row.link_sealed) : null;
  if (!token) return c.json({ error: W.noLink }, 404);
  const first = (await db.query(
    'update start_signups set link_read_at = $2 where id = $1 and link_read_at is null and link_sealed = $3 returning id',
    [row.id, new Date(now()), row.link_sealed],
  )).rows.length > 0;
  if (!first) {
    // Not this request's to carry: another took it in the same moment
    // (handed over), or a new link took its place between the two steps
    // (none was handed over; asked again, the new one is).
    const after = await rowById(db, row.id);
    return after?.link_read_at ? c.json({ error: linkGiven() }, 410) : c.json({ error: W.noLink }, 404);
  }
  return c.json({ ok: true, url: `${linkOrigin(row)}/reset#t=${token}`, temporary: !row.live_at, emailed: emailConfigured() });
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
