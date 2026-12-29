// The control centre's own calls to the sign-up desk (ext/start), on
// base.win's own server: what the desk may offer, the paid sign-ups that
// wait for a server, and what became of each one.
//
//   POST /start/api/ops/state    { mode, capacity, breaker, preview_hash,
//                                taken, approve, refuse }: what the gate
//                                reads from now on (start_state), the
//                                sign-ups held for review approved (paid)
//                                or refused, and those stopped as a
//                                problem refused → { ok, desk, counts }. Said
//                                off, paused or with no place: the payment
//                                pages still open are closed, a few a call
//   POST /start/api/ops/paid     { limit, want }: the paid sign-ups that
//                                wait for a server, oldest paid first,
//                                each handed out as 'claiming' (and again,
//                                after the new ones, until it is
//                                reported), those held for review, and
//                                where each sign-up in want (ones handed
//                                out before) stands now →
//                                { ok, rows, review, wanted }
//   POST /start/api/ops/report   { id, state, link, temp_origin,
//                                live_origin, problem } → { ok }: its
//                                server and workspace set up, with its
//                                first sign-in link (claimed); its own
//                                address connected (live); or stopped
//                                (problem)
//
// Only the control centre can call them: each call carries a bw-ops.v1
// token in X-Base-Token (lib/platformtoken.js), signed for this server's
// own address, this call and this body, and good once. Anything else is
// 401. Off (the desk is off), each is 404, like every address under
// /start/api. A body is JSON of at most 64 KB. No page can read an answer
// (there is no CORS header) and none is stored. The emails go after the
// answer (mail.js).
import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { emailConfigured } from '../../lib/notify.js';
import { OPS_PREFIX, TOKEN_HEADER, useNonce, verifyPlatformToken } from '../../lib/platformtoken.js';
import { formOrigins } from '../site/forms.js';
import { trustedProxies } from '../../lib/guard.js';
import { sendReady, tellOwner } from './mail.js';
import { turnstileOn } from './outside.js';
import { jurisdictionOf, provinceOf } from './rules.js';
import { ID_RE, closeCheckout, deskOn, linkOrigin, purgeSoon, refresh, seal, sealReady, unseal } from './store.js';
import { DeskStripeError, keyMode } from './stripe.js';
import { W } from './words.js';

export const OPS_BODY_MAX = 64 * 1024;
export const OPS_PATHS = ['state', 'paid', 'report'].map((p) => `/start/api/ops/${p}`);

const say = (c, body, status = 200) => c.json(body, status, { 'Cache-Control': 'no-store' });
// What a log line says about a failure: its kind, never its words, which
// could carry what a sign-up holds.
const kindOf = (e) => String(e instanceof DeskStripeError ? e.message : e?.code || e?.name || 'error').slice(0, 80);

export const ops = new Hono();

// Every call: the desk on, a post to one of the three, small, signed, and
// never seen before. Its body is read here, once.
ops.use('/start/api/ops/*', async (c, next) => {
  if (!deskOn() || c.req.method !== 'POST' || !OPS_PATHS.includes(c.req.path)) return say(c, { error: W.notHere }, 404);
  try {
    if (Number(c.req.header('content-length')) > OPS_BODY_MAX) return say(c, { error: W.ops.tooBig }, 413);
    const raw = Buffer.from(await c.req.arrayBuffer());
    if (raw.length > OPS_BODY_MAX) return say(c, { error: W.ops.tooBig }, 413);
    const checked = verifyPlatformToken(c.req.header(TOKEN_HEADER), {
      prefix: OPS_PREFIX, method: 'POST', path: c.req.path, query: new URL(c.req.url).search.replace(/^\?/, ''), body: raw,
    });
    if (!checked.ok) return say(c, { error: W.ops.notSigned }, 401);
    const db = await getDb();
    if (!(await useNonce(db, checked.payload, 'ops'))) return say(c, { error: W.ops.notSigned }, 401);
    let body = null;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { /* not JSON: each route's check says so */ }
    c.set('body', body);
    await purgeSoon(db);
  } catch (e) {
    console.error(`start: a call from the control centre couldn't be checked (${kindOf(e)})`);
    return say(c, { error: W.ops.failed }, 500);
  }
  return next();
});

// Each route's work. A failure is said in the log by its kind alone.
const safely = (what, work) => async (c) => {
  try {
    return await work(c);
  } catch (e) {
    console.error(`start: the control centre's ${what} call failed (${kindOf(e)})`);
    return say(c, { error: W.ops.failed }, 500);
  }
};
// A body that isn't what the route takes: 400, with the first thing wrong.
const wrong = (c, error) => {
  const i = error.issues[0];
  return say(c, { error: `${i.path.join('.') || 'body'}: ${i.message}` }, 400);
};
const CONTROL = /[\u0000-\u001f\u007f]/;
const anId = z.string().regex(ID_RE, 'a sign-up id');
const iso = (d) => (d == null ? null : new Date(d).toISOString());

// ── What the desk may offer ──
const stateInput = z.object({
  mode: z.enum(['off', 'preview', 'open']),
  capacity: z.number().int().min(0).max(25),
  breaker: z.boolean(),
  preview_hash: z.string().regex(/^[0-9a-f]{64}$/, '64 hex characters').nullable(),
  taken: z.array(z.string().max(100).refine((s) => !CONTROL.test(s), 'no line breaks or control characters')).max(1000),
  approve: z.array(anId).max(20),
  refuse: z.array(anId).max(20),
}).strict();
// The states counted for the control centre's page.
const COUNTED = ['checkout', 'paid', 'review', 'claiming', 'claimed', 'waitlist', 'problem'];

// How this call reached the server: the entries in its X-Forwarded-For,
// at most 10, 0 with none. Only the count, never an address. Beside the
// number of proxies this server trusts (lib/guard.js), it tells the
// control centre whether visitors' addresses are read from the right place.
const HOPS_MAX = 10;
const hopsOf = (c) => Math.min(HOPS_MAX, String(c.req.header('x-forwarded-for') || '').split(',').filter((part) => part.trim()).length);

// The desk no longer sells (off, sales paused, or no place): the payment
// pages still open are closed at Stripe, the oldest first, CLOSE_AT_ONCE a
// call, after the answer. One closed is 'cancelled' and its address free;
// one paid in the meantime is honoured as paid (store.js closeCheckout).
// One batch at a time; the control centre's next call takes the next.
export const CLOSE_AT_ONCE = 5;
let closing = null;
const closeOpenPages = (db) => {
  if (closing) return closing;
  closing = (async () => {
    const open = (await db.query(`select * from start_signups where state = 'checkout' order by created_at, id limit ${CLOSE_AT_ONCE}`)).rows;
    for (const row of open) await closeCheckout(db, row);
  })().catch((e) => {
    console.error(`start: the open payment pages weren't closed (${kindOf(e)})`);
  }).finally(() => { closing = null; });
  return closing;
};
export const _closingSettledForTest = () => closing || Promise.resolve();

ops.post('/start/api/ops/state', safely('state', async (c) => {
  const parsed = stateInput.safeParse(c.get('body'));
  if (!parsed.success) return wrong(c, parsed.error);
  const b = parsed.data;
  const at = new Date(now());
  const taken = [...new Set(b.taken.map((n) => n.trim().toLowerCase()).filter(Boolean))];
  const db = await getDb();
  const counts = await db.transaction(async (tx) => {
    await tx.query(
      `insert into start_state (id, mode, capacity, breaker, preview_hash, taken, said_at) values (1, $1, $2, $3, $4, $5, $6)
       on conflict (id) do update set mode = excluded.mode, capacity = excluded.capacity, breaker = excluded.breaker,
         preview_hash = excluded.preview_hash, taken = excluded.taken, said_at = excluded.said_at`,
      [b.mode, b.capacity, b.breaker, b.preview_hash, JSON.stringify(taken), at],
    );
    // The owner's word on a sign-up held for review: one in both lists is
    // refused. A refused payment is refunded by hand. One stopped as a
    // problem is ended the same way: refused, so its address is free again
    // and its phone goes on the refused timetable (store.js purge). Any
    // link the desk still held for it goes too: a refused sign-up is
    // handed none.
    if (b.refuse.length) {
      await tx.query(
        `update start_signups set state = 'refused', link_sealed = null, updated_at = $2 where id = any($1) and state in ('review', 'problem')`,
        [b.refuse, at],
      );
    }
    if (b.approve.length) {
      await tx.query(`update start_signups set state = 'paid', updated_at = $2 where id = any($1) and state = 'review'`, [b.approve, at]);
    }
    const rows = (await tx.query(
      'select state, count(*)::int as n from start_signups where state = any($1) group by state',
      [COUNTED],
    )).rows;
    return Object.fromEntries(COUNTED.map((s) => [s, Number(rows.find((r) => r.state === s)?.n || 0)]));
  });
  if (b.mode === 'off' || b.breaker || b.capacity === 0) closeOpenPages(db);
  return say(c, {
    ok: true,
    // What a paid sign-up needs here, as the gate (store.js) checks it, and
    // how visitors' addresses are read (hops, proxies).
    desk: {
      stripe: keyMode() || 'missing',
      turnstile: turnstileOn(),
      email: emailConfigured(),
      seal: sealReady(),
      origins: formOrigins().length > 0,
      hops: hopsOf(c),
      proxies: trustedProxies(),
    },
    counts,
  });
}));

// ── The paid sign-ups ──
// want: sign-ups handed out before that the control centre is still
// working on, at most WANT_MAX.
export const WANT_MAX = 6;
const paidInput = z.object({ limit: z.number().int().min(0).max(5).optional(), want: z.array(anId).max(WANT_MAX).optional() }).strict();
// The states in which the control centre still has set-up to do: only
// then does it get the sign-up's details again.
const STILL_TO_SET_UP = ['claiming', 'problem'];

// A payment page nobody has asked about for a minute (the payer may have
// closed the tab before coming back): up to ten, the longest unasked
// first, each asked once and saved as store.js refresh saves it. A page
// the progress page is asking about already is left to it.
const SWEEP = 10;
const SWEEP_AFTER_MS = 60_000;
const sweep = async (db, at) => {
  const since = new Date(at - SWEEP_AFTER_MS);
  const due = `state = 'checkout' and created_at < $2 and (stripe_checked_at is null or stripe_checked_at < $2)`;
  const mine = (await db.query(
    `update start_signups set stripe_checked_at = $1
      where id in (select id from start_signups where ${due} order by stripe_checked_at nulls first, created_at, id limit ${SWEEP})
        and ${due}
      returning *`,
    [new Date(at), since],
  )).rows;
  for (const row of mine) {
    try {
      await refresh(db, row);
    } catch (e) {
      console.error(`start: a payment page wasn't checked in the paid sweep (${kindOf(e)})`);
    }
  }
};

// A paid sign-up as the control centre sets its server up from it.
const paidRow = (r) => ({
  id: r.id,
  slug: r.slug,
  kind: r.kind,
  org_name: r.org_name,
  office: r.office ?? null,
  level: r.level ?? null,
  ward: r.ward === true,
  election_date: r.election_date == null ? null : iso(r.election_date).slice(0, 10),
  country: r.country,
  region: r.region ?? null,
  city: r.city,
  tz: r.tz,
  jurisdiction: jurisdictionOf(r),
  province: r.country === 'CA' ? provinceOf(r.region) : null,
  public_url: `https://${r.slug}.base.win`,
  first_use: Array.isArray(r.first_use) ? r.first_use : [],
  admin: { name: r.name, email: r.email, phone: r.phone ?? null },
  terms: { version: r.terms_version, accepted_at: iso(r.terms_at) },
  paid_at: iso(r.paid_at),
  livemode: r.livemode === true,
});

ops.post('/start/api/ops/paid', safely('paid', async (c) => {
  const parsed = paidInput.safeParse(c.get('body'));
  if (!parsed.success) return wrong(c, parsed.error);
  const limit = parsed.data.limit ?? 1;
  const db = await getDb();
  await sweep(db, now());
  const at = new Date(now());
  // Handed out: 'claiming' from here, and handed out again until the
  // control centre reports it (a lost answer loses nothing). The ones not
  // yet handed out come first, oldest paid first; then those handed out
  // before, the one handed out longest ago first (updated_at, set at each
  // hand-out). So one the control centre is still working on, or has
  // stopped on without reporting, never keeps a newer paid sign-up waiting.
  const rows = await db.transaction(async (tx) => {
    const picked = (await tx.query(
      `select * from start_signups where state in ('paid', 'claiming')
        order by (state = 'claiming'), case when state = 'paid' then paid_at else updated_at end nulls last, created_at, id
        limit $1 for update`,
      [limit],
    )).rows;
    if (picked.length) {
      await tx.query(
        `update start_signups set state = 'claiming', updated_at = $2 where id = any($1) and state in ('paid', 'claiming')`,
        [picked.map((r) => r.id), at],
      );
    }
    return picked;
  });
  const review = (await db.query(
    `select id, slug, org_name, kind, review_why, paid_at from start_signups where state = 'review'
      order by paid_at nulls last, created_at, id limit 50`,
  )).rows;
  // Where each sign-up asked about stands now, in the order asked. Only
  // read: no row changes, and none is handed out for being asked about.
  // One the desk doesn't know is left out.
  const want = [...new Set(parsed.data.want ?? [])];
  const known = want.length ? (await db.query('select * from start_signups where id = any($1)', [want])).rows : [];
  const wanted = want.map((id) => known.find((r) => r.id === id)).filter(Boolean).map((r) => ({
    signup_id: r.id,
    state: r.state,
    ...(STILL_TO_SET_UP.includes(r.state) ? { details: paidRow(r) } : {}),
  }));
  return say(c, {
    ok: true,
    rows: rows.map(paidRow),
    review: review.map((r) => ({ id: r.id, slug: r.slug, org_name: r.org_name, kind: r.kind, review_why: r.review_why, paid_at: iso(r.paid_at) })),
    wanted,
  });
}));

// ── What became of one ──
// An address with nothing after it, https only: kept as its origin.
const origin = z.string().max(300).transform((s, cx) => {
  let u = null;
  try { u = new URL(s); } catch { /* said below */ }
  if (!u || u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    cx.addIssue({ code: 'custom', message: 'an https address with nothing after it, like https://name.example' });
    return z.NEVER;
  }
  return u.origin;
});
const reportInput = z.object({
  id: anId,
  state: z.enum(['claimed', 'live', 'problem']),
  link: z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43,64}$/, '43 to 64 letters, digits, - or _'),
    expires_at: z.iso.datetime({ offset: true }),
  }).strict().nullish(),
  temp_origin: origin.nullish(),
  live_origin: origin.nullish(),
  problem: z.string().max(200).nullish().transform((s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() || null),
}).strict().superRefine((b, cx) => {
  if (b.state === 'claimed' && !b.link) cx.addIssue({ code: 'custom', path: ['link'], message: 'needed when claimed' });
  if (b.state !== 'claimed' && b.link) cx.addIssue({ code: 'custom', path: ['link'], message: 'only when claimed' });
  if (b.state === 'claimed' && !b.temp_origin && !b.live_origin) {
    cx.addIssue({ code: 'custom', path: ['live_origin'], message: 'temp_origin or live_origin needed when claimed' });
  }
});
// 7 days, and an hour for the two servers' clocks.
const LINK_AHEAD_MAX_MS = (7 * 24 + 1) * 3_600_000;
// Where each report may come from. Claimed again: a new link (the earlier
// one no longer works), the state as it was if already live. Live comes
// once its address answers. A live sign-up has no problem to report.
const FROM = {
  claimed: ['paid', 'claiming', 'claimed', 'live', 'problem'],
  live: ['claiming', 'claimed', 'live', 'problem'],
  problem: ['paid', 'claiming', 'claimed', 'problem'],
};

ops.post('/start/api/ops/report', safely('report', async (c) => {
  const parsed = reportInput.safeParse(c.get('body'));
  if (!parsed.success) return wrong(c, parsed.error);
  const b = parsed.data;
  const at = new Date(now());
  // A first sign-in link works for 7 days (routes/bootstrap.js): one said
  // to last longer is not one, and the purge counts on it (store.js).
  if (b.link && new Date(b.link.expires_at).getTime() > at.getTime() + LINK_AHEAD_MAX_MS) {
    return say(c, { error: W.ops.linkTooLong }, 400);
  }
  if (b.state === 'claimed' && !sealReady()) return say(c, { error: W.ops.noSeal }, 503);
  const sealed = b.link ? seal(b.link.token) : null;
  const db = await getDb();
  const done = await db.transaction(async (tx) => {
    const before = (await tx.query('select * from start_signups where id = $1 for update', [b.id])).rows[0];
    if (!before) return { status: 404, error: W.ops.noSuchSignup };
    if (!FROM[b.state].includes(before.state)) return { status: 409, error: W.ops.notNow(before.state, b.state) };
    const own = `https://${before.slug}.base.win`;
    if (b.live_origin && b.live_origin !== own) return { status: 400, error: W.ops.notItsAddress(before.slug) };
    // The link the desk holds already, reported again (the answer was
    // lost). One it handed over and has since let go of (the purge blanks a
    // link an hour after it was read) is known by the time it runs out,
    // which no other link of this sign-up shares.
    const sameLink = b.state === 'claimed' && (unseal(before.link_sealed) === b.link.token
      || (!before.link_sealed && before.link_read_at != null && before.link_expires_at != null
        && new Date(before.link_expires_at).getTime() === new Date(b.link.expires_at).getTime()));
    let r;
    if (b.state === 'claimed') {
      // A new link has not been read: /link hands it over once, and the
      // purge counts from when it does. The same link again is as read as
      // it was: reporting it twice never hands it over twice.
      r = await tx.query(
        `update start_signups set state = case when live_at is null then 'claimed' else 'live' end,
           link_sealed = $2, link_expires_at = $3, link_read_at = case when $7::boolean then link_read_at else null end,
           temp_origin = $4, live_origin = coalesce($5, live_origin),
           claimed_at = coalesce(claimed_at, $6), problem = null, updated_at = $6
         where id = $1 returning *`,
        [b.id, sealed, new Date(b.link.expires_at), b.temp_origin ?? null, b.live_origin ?? null, at, sameLink],
      );
    } else if (b.state === 'live') {
      r = await tx.query(
        `update start_signups set state = 'live', live_at = coalesce(live_at, $2), live_origin = coalesce($3, live_origin, $4),
           problem = null, updated_at = $2
         where id = $1 returning *`,
        [b.id, at, b.live_origin ?? null, own],
      );
    } else {
      r = await tx.query(`update start_signups set state = 'problem', problem = $2, updated_at = $3 where id = $1 returning *`, [b.id, b.problem, at]);
    }
    return { before, after: r.rows[0], sameLink };
  });
  if (done.error) return say(c, { error: done.error }, done.status);
  const { before, after, sameLink } = done;
  // A link the desk didn't hold before: the applicant's email, with the
  // link as /link gives it. After the first, it says this link replaces
  // the earlier one. The same report again (its answer was lost) brings
  // the link the desk already holds, and sends nothing more. The owner's
  // notice: the first time it is set up, only.
  if (b.state === 'claimed') {
    if (!sameLink) {
      sendReady(after, `${linkOrigin(after)}/reset#t=${b.link.token}`, { token: b.link.token, again: Boolean(before.claimed_at) });
    }
    if (!before.claimed_at) tellOwner(after, 'claimed', at);
  }
  if (b.state === 'problem' && before.state !== 'problem') tellOwner(after, 'problem', at);
  return say(c, { ok: true });
}));
