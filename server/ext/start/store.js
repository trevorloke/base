// The sign-up desk's rows and state (ext/start): whether the desk answers at
// all, what it says to a new sign-up (the gate), taking a place, the
// tokens, where a request came from (kept only as a keyed hash), the sealed
// sign-in link, what became of a payment page (refresh, close), the pages
// closed once the control centre has gone quiet, and the purge. The tables
// are sql.js's.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { setting } from '@base-win/shared/old-names';
import { onDemo } from '../../lib/demo.js';
import { envName } from '../../lib/envname.js';
import { now } from '../../lib/clock.js';
import { formOrigins } from '../site/forms.js';
import { tellOwner, tellOwnerOfList } from './mail.js';
import { reviewWhy } from './rules.js';
import { DeskStripeError, expireCheckout, keyMode, readCheckout } from './stripe.js';

// ── On or off ──
// Only where START_DESK=on (base.win's own server), read at every request,
// and never on the demo, whatever is set there.
export const deskOn = () => String(setting('START_DESK') || '').trim().toLowerCase() === 'on'
  && !onDemo() && envName() !== 'demo';

// ── Tokens ──
// id: 16 random bytes; t (to read the progress) and k (to take the sign-in
// link): 24 each. All base64url; t and k are kept only as their sha256.
export const newToken = (bytes) => randomBytes(bytes).toString('base64url');
export const ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
export const sha256hex = (s) => createHash('sha256').update(String(s)).digest('hex');
// Whether what the browser sent is what is kept as this hash: the same work
// whatever is sent, so a guess learns nothing.
export const tokenMatches = (token, hash) => {
  if (typeof token !== 'string' || !token || token.length > 256 || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return false;
  return timingSafeEqual(Buffer.from(sha256hex(token), 'hex'), Buffer.from(hash, 'hex'));
};

// ── The gate ──
// What the control centre last said (start_state, one row; a later change
// writes it), or null while it has never said.
export const readState = async (db) => (await db.query('select * from start_state where id = 1')).rows[0] || null;
// How long an unpaid payment page holds a place: its first ten minutes.
// After that the place is someone else's to take, though the page stays
// open and a payment made on it later is still honoured (it waits as paid).
export const HOLD_MS = 10 * 60_000;
// Sign-ups holding one of the places the control centre has: an unpaid
// payment page in its first HOLD_MS, and a paid sign-up until a server is
// being given to it.
export const holdingCount = async (db, at = now()) => Number((await db.query(
  `select count(*)::int as n from start_signups
    where state in ('paid', 'review', 'claiming') or (state = 'checkout' and created_at > $1)`,
  [new Date(at - HOLD_MS)],
)).rows[0].n);
// How long what the control centre said holds: two of its rounds and more.
export const STATE_FRESH_MS = 120_000;
// How long the desk goes on taking the list without hearing from the
// control centre. Past it the desk takes nothing at all, and closes the
// payment pages still open (closeWhenQuiet).
export const STATE_GONE_MS = 10 * 60_000;

// What a new sign-up is offered now → { mode, preview }. mode:
//   closed     the desk is off, the control centre has never said, it said
//              off, what it said is over ten minutes old, or it said
//              preview and this isn't the preview's code
//   waitlist   preview or open, but something a paid sign-up needs isn't
//              there: what it said is over two minutes old, sales are
//              paused (breaker), no place is free, no payment key (or a
//              test key while open), no page allowed to send the form, or
//              nothing to seal the sign-in link with. Nothing is charged.
//   preview    preview, with its code, and a live or test key
//   open       open, with a live key
// preview: came in with the preview's code.
export const gate = async (db, code) => {
  const closed = { mode: 'closed', preview: false };
  if (!deskOn()) return closed;
  const s = await readState(db);
  if (!s || !s.said_at || (s.mode !== 'preview' && s.mode !== 'open')) return closed;
  const quiet = now() - new Date(s.said_at).getTime();
  if (quiet > STATE_GONE_MS) return closed;
  const preview = s.mode === 'preview';
  if (preview && !tokenMatches(code, s.preview_hash)) return closed;
  const key = keyMode();
  const wait = quiet > STATE_FRESH_MS
    || s.breaker === true
    || !(Number(s.capacity) > await holdingCount(db))
    || !key
    || (!preview && key !== 'live')
    || !formOrigins().length
    || !sealReady();
  return { mode: wait ? 'waitlist' : s.mode, preview };
};

// ── Where a request came from ──
// The address the desk counts by: an IPv4 address as it is, an IPv6 address
// cut to its first four groups (its /64, which is one home or office line,
// whatever the rest says). Anything that isn't an address: as it came.
export const lineOf = (ip) => {
  const s = String(ip ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!s.includes(':')) return s;
  // An IPv4 address written the IPv6 way (::ffff:192.0.2.7).
  const v4 = /^(?:::|(?:0+:){5})ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) return v4[1];
  const halves = s.split('::');
  if (halves.length > 2) return s;
  const groups = (part) => (part ? part.split(':') : []);
  const head = groups(halves[0]);
  const tail = groups(halves[1]);
  // A dotted ending stands for two groups.
  const length = head.length + tail.length + (/\./.test(tail.at(-1) ?? head.at(-1) ?? '') ? 1 : 0);
  const all = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - length)).fill('0'), ...tail] : head;
  const first = all.slice(0, 4);
  if ((halves.length === 2 ? length > 7 : length !== 8) || first.length < 4 || !first.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return s;
  return `${first.map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
};
// That address as a row keeps it (start_signups.from_hash), and only while
// its payment page is open: HMAC-SHA256 under a key made from
// BASE_TWO_STEP_KEY, so the same line gives the same mark here and nothing
// gives the address back. null with no key.
const FROM_INFO = 'base.win/start/from/v1';
export const fromHash = (ip) => {
  const raw = String(setting('BASE_TWO_STEP_KEY') || '').split(/[\s,]+/).find((k) => k.length >= 32);
  if (!raw) return null;
  const key = Buffer.from(hkdfSync('sha256', raw, Buffer.alloc(0), FROM_INFO, 32));
  return createHmac('sha256', key).update(lineOf(ip)).digest('hex');
};

// The names the control centre says are in use (start_state.taken).
export const takenByControlCentre = (state, slug) => Array.isArray(state?.taken)
  && state.taken.some((n) => typeof n === 'string' && n.trim().toLowerCase() === slug);
// Whether a sign-up holds this address now (start_signups_slug_held).
export const slugHeld = async (db, slug) => (await db.query(
  `select 1 from start_signups where slug = $1 and state in ('checkout', 'paid', 'review', 'claiming', 'claimed', 'live', 'problem') limit 1`,
  [slug],
)).rows.length > 0;

// ── The sign-in link, sealed ──
// aes-256-gcm under a key made (HKDF-SHA256) from BASE_TWO_STEP_KEY, the
// key that already seals two-step secrets on this server: the first key
// seals, and any of them opens, while a new one is rolled in. Stored as
// iv.ct.tag, base64url. Opened only for /link.
const SEAL_INFO = 'base.win/start/link/v1';
const sealKeys = () => String(setting('BASE_TWO_STEP_KEY') || '').split(/[\s,]+/).filter((k) => k.length >= 32)
  .map((raw) => Buffer.from(hkdfSync('sha256', raw, Buffer.alloc(0), SEAL_INFO, 32)));
export const sealReady = () => sealKeys().length > 0;
export const seal = (plain) => {
  const [key] = sealKeys();
  if (!key) throw new Error('nothing to seal with: BASE_TWO_STEP_KEY is not set');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return [iv, ct, cipher.getAuthTag()].map((b) => b.toString('base64url')).join('.');
};
// → the link's token, or null (changed, or sealed under a key that is gone).
export const unseal = (sealed) => {
  const [iv, ct, tag, more] = String(sealed || '').split('.');
  if (!iv || ct === undefined || !tag || more !== undefined) return null;
  for (const key of sealKeys()) {
    try {
      // The whole 16-byte tag, never a shorter one (which GCM would accept).
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
    } catch { /* not this key */ }
  }
  return null;
};

// Where the link opens: the organization's own address once it is live,
// its server's temporary one until then. null while there is none.
export const linkOrigin = (row) => (row.live_at ? row.live_origin || row.temp_origin : row.temp_origin || row.live_origin) || null;
// Whether the desk has a link to hand over: sealed here, somewhere to open
// it, not past its time, and not handed over yet. A link goes out once
// (routes.js /link); after that only a new link from the control centre
// (ops.js, a claimed report with another link) gives another.
export const linkReady = (row, at = now()) => Boolean(row.link_sealed && linkOrigin(row) && !row.link_read_at
  && (!row.link_expires_at || new Date(row.link_expires_at).getTime() > at));

// ── Rows ──
export const rowById = async (db, id) => (await db.query('select * from start_signups where id = $1', [id])).rows[0] || null;

// A new sign-up's row. Its timestamps are the desk's own clock (lib/clock.js).
export const insertSignup = async (db, row, at = now()) => {
  const when = new Date(at);
  await db.query(
    `insert into start_signups (id, state, slug, kind, org_name, office, election_date, country, region, city, tz, jurisdiction,
       name, email, phone, first_use, terms_version, terms_at, status_hash, claim_hash, preview, created_at, updated_at, from_hash, level, ward)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $18, $18, $22, $23, $24)`,
    [row.id, row.state, row.slug, row.kind, row.org_name, row.office, row.election_date, row.country, row.region, row.city, row.tz,
      row.jurisdiction, row.name, row.email, row.phone, JSON.stringify(row.first_use || []), row.terms_version, when,
      row.status_hash, row.claim_hash, row.preview === true, row.from_hash ?? null, row.level ?? null, row.ward === true],
  );
};

// ── Taking a place ──
// One sign-up at a time, on every instance of this server (a lock held to
// the end of the transaction): what the gate says now, the count of places
// held and the row that takes one are a single step, so two sign-ups that
// arrive together never share the last place. Nothing slow happens inside:
// the caller has already asked everything outside the database, and opens
// the payment page after.
//   row    the sign-up, checked (rules.js checkSignup), with its id and hashes
//   code   the preview code it came with, if any
//   from   where it came from (fromHash), or null
//   list   true when the caller already heard there was no place and so
//          asked nothing about the address: the list, whatever the gate
//          says by now
// → { took, preview }. took:
//   closed     the desk no longer takes sign-ups; nothing is kept
//   waitlist   no place is free now, or PAGES_HOUR_MAX payment pages were
//              opened in the last hour: kept on the list, nothing to pay
//   full       for the list, but it holds WAITLIST_MAX rows; nothing is
//              kept
//   list-full  for the list, which has room, but it took LIST_DAY_MAX new
//              rows in the last day; nothing is kept
//   too-many   this address already has OPEN_PAGES_MAX unpaid payment
//              pages open; nothing is kept
//   taken      another sign-up holds the address; nothing is kept
//   place      kept as 'checkout': the place and the address are held
const PLACE_LOCK = 7271990;
// Unpaid payment pages open at once from one address (lineOf).
export const OPEN_PAGES_MAX = 2;
// The list: one row for an email address, WAITLIST_MAX rows at the most,
// and no phone number on any of them. The owner hears (mail.js
// tellOwnerOfList) when the list passes WAITLIST_TELL rows and when it is
// full.
export const WAITLIST_MAX = 2000;
export const WAITLIST_TELL = 10;
// dayFull: whether the list has taken all the new rows it takes in a day
// (asked only for a new row).
const onList = async (tx, row, at, dayFull) => {
  const before = Number((await tx.query(`select count(*)::int as n from start_signups where state = 'waitlist'`)).rows[0].n);
  // The same email again (whatever its capitals, or the address it asks
  // for this time) takes the place of its earlier row on the list, and
  // only of that. It is no new place: it keeps the day the first one was
  // made, so its 180 days (the purge) run from then whoever sends it again,
  // and it is taken however full the list or the day is.
  const email = String(row.email ?? '').trim().toLowerCase();
  const sameEmail = `state = 'waitlist' and lower(btrim(email)) = $1`;
  const earlier = (await tx.query(`select created_at from start_signups where ${sameEmail} order by created_at limit 1`, [email])).rows[0];
  if (!earlier) {
    if (before >= WAITLIST_MAX) return { took: 'full' };
    if (await dayFull()) return { took: 'list-full' };
  }
  const replaced = earlier ? (await tx.query(`delete from start_signups where ${sameEmail}`, [email])).affectedRows || 0 : 0;
  await insertSignup(tx, { ...row, state: 'waitlist', phone: null }, at);
  if (earlier) await tx.query('update start_signups set created_at = $2 where id = $1', [row.id, earlier.created_at]);
  const after = before - replaced + 1;
  const tell = before < WAITLIST_MAX && after >= WAITLIST_MAX ? 'full' : before <= WAITLIST_TELL && after > WAITLIST_TELL ? 'over' : null;
  return { took: 'waitlist', tell };
};
// And from everyone together, whatever addresses they come from: so many
// payment pages opened in an hour (the control centre sets up far fewer
// servers than that in an hour; over it, the list), and so many new rows on
// the list in a day (over it, nothing is kept; onList asks only once it
// knows the list has room, so "try again tomorrow" is never said of a list
// that is full).
export const PAGES_HOUR_MAX = 60;
export const LIST_DAY_MAX = 500;
let caps = { pagesHour: PAGES_HOUR_MAX, listDay: LIST_DAY_MAX };
// Tests make more sign-ups in a minute than a day brings.
export const _setCapsForTest = (over) => { caps = { pagesHour: PAGES_HOUR_MAX, listDay: LIST_DAY_MAX, ...over }; };
const takePlaceNow = async (db, row, { code, from = null, list = false, at = now() } = {}) => db.transaction(async (tx) => {
  await tx.query(`select pg_advisory_xact_lock(${PLACE_LOCK})`);
  const { mode, preview } = await gate(tx, code);
  if (mode === 'closed') return { took: 'closed', preview };
  const mine = { ...row, preview };
  const madeSince = async (which, ms) => Number((await tx.query(
    `select count(*)::int as n from start_signups where state ${which} 'waitlist' and created_at > $1`, [new Date(at - ms)],
  )).rows[0].n);
  if (mode === 'waitlist' || list || await madeSince('<>', HOUR) >= caps.pagesHour) {
    return { ...(await onList(tx, mine, at, async () => await madeSince('=', DAY) >= caps.listDay)), preview };
  }
  if (from) {
    const open = Number((await tx.query(`select count(*)::int as n from start_signups where state = 'checkout' and from_hash = $1`, [from])).rows[0].n);
    if (open >= OPEN_PAGES_MAX) return { took: 'too-many', preview };
  }
  if (await slugHeld(tx, row.slug)) return { took: 'taken', preview };
  await insertSignup(tx, { ...mine, state: 'checkout', from_hash: from }, at);
  return { took: 'place', preview };
});
// The owner's notice about the list goes once the row is kept, after the
// answer (mail.js).
export const takePlace = async (db, row, opts = {}) => {
  const { tell, ...took } = await takePlaceNow(db, row, opts);
  if (tell) tellOwnerOfList(tell, { tell: WAITLIST_TELL, max: WAITLIST_MAX, at: opts.at ?? now() });
  return took;
};

// ── What became of a payment page ──
// A page that never opened (the sign-up stopped part-way, before Stripe
// answered) can't be paid: after a minute, it counts as expired.
const NEVER_OPENED_MS = 60_000;
// A page stays open 31 minutes (stripe.js PAGE_OPEN_S). 45 minutes after
// the sign-up was made, a page Stripe has no record of can't be paid.
export const STUCK_MS = 45 * 60_000;

// Asks Stripe what became of a sign-up's payment page and saves it → the row
// as it is now. Only a 'checkout' row changes:
//   paid      'paid', or 'review' when rules.js reviewWhy says the owner
//             looks first (a late payment is always honoured); the owner
//             is told, once (mail.js)
//   expired   'expired', and the address is free again
//   open      as it was
//   gone      Stripe says there is no such page (404), STUCK_MS or more
//             after it was made, when any page has long closed: 'expired'
// The address is never let go for any other reason. Throws when Stripe
// can't be asked (no answer, an error of its own, or 404 for a page that
// could still be open).
export const refresh = async (db, row) => {
  if (row.state !== 'checkout') return row;
  const at = new Date(now());
  if (!row.stripe_session) {
    if (at - new Date(row.created_at) < NEVER_OPENED_MS) return row;
    const r = await db.query(
      `update start_signups set state = 'expired', from_hash = null, updated_at = $2 where id = $1 and state = 'checkout' and stripe_session is null returning *`,
      [row.id, at],
    );
    return r.rows[0] || rowById(db, row.id);
  }
  let s;
  try {
    s = await readCheckout(row.stripe_session);
  } catch (e) {
    if (!(e instanceof DeskStripeError) || e.status !== 404 || at - new Date(row.created_at) < STUCK_MS) throw e;
    s = { status: 'expired' };
  }
  if (s.status === 'complete' && s.payment_status === 'paid') {
    const charge = s.payment_intent && typeof s.payment_intent === 'object' && s.payment_intent.latest_charge
      && typeof s.payment_intent.latest_charge === 'object' ? s.payment_intent.latest_charge : null;
    const risk = typeof charge?.outcome?.risk_level === 'string' ? charge.outcome.risk_level.slice(0, 40) : null;
    const livemode = s.livemode === true;
    const why = reviewWhy({ risk, livemode, slug: row.slug, org_name: row.org_name });
    const paidAt = Number(charge?.created) > 0 ? new Date(Number(charge.created) * 1000) : at;
    const r = await db.query(
      `update start_signups set state = $2, paid_at = $3, livemode = $4, risk = $5, review_why = $6, from_hash = null, stripe_checked_at = $7, updated_at = $7
        where id = $1 and state = 'checkout' returning *`,
      [row.id, why ? 'review' : 'paid', paidAt, livemode, risk, why, at],
    );
    // Only the call that moved it tells the owner.
    if (r.rows[0]) tellOwner(r.rows[0], r.rows[0].state, at);
    return r.rows[0] || rowById(db, row.id);
  }
  if (s.status === 'expired') {
    const r = await db.query(
      `update start_signups set state = 'expired', from_hash = null, stripe_checked_at = $2, updated_at = $2 where id = $1 and state = 'checkout' returning *`,
      [row.id, at],
    );
    return r.rows[0] || rowById(db, row.id);
  }
  const r = await db.query('update start_signups set stripe_checked_at = $2 where id = $1 returning *', [row.id, at]);
  return r.rows[0] || row;
};

// The applicant left the payment page (or chose the same address again):
// close it at Stripe → the row as it is now. 'cancelled', and the address
// free, only once Stripe says the page is closed; already paid, the row
// becomes paid. Anything else (Stripe not reached): as it was.
// calls: how many times Stripe may still be asked ({ left }), counted down
// here: closing is one call, and asking what became of a page that
// wouldn't close is another. With none left the row is as it was.
export const closeCheckout = async (db, row, calls = { left: Infinity }) => {
  if (row.state !== 'checkout') return row;
  if (!row.stripe_session) return refresh(db, row);
  if (calls.left < 1) return row;
  calls.left -= 1;
  let closed = false;
  try {
    closed = (await expireCheckout(row.stripe_session))?.status === 'expired';
  } catch { /* already paid or closed, or not reached: asked below */ }
  if (closed) {
    const at = new Date(now());
    const r = await db.query(
      `update start_signups set state = 'cancelled', from_hash = null, stripe_checked_at = $2, updated_at = $2 where id = $1 and state = 'checkout' returning *`,
      [row.id, at],
    );
    return r.rows[0] || rowById(db, row.id);
  }
  if (calls.left < 1) return row;
  calls.left -= 1;
  try {
    return await refresh(db, row);
  } catch {
    return (await rowById(db, row.id)) || row;
  }
};

// ── A control centre gone quiet ──
// Past STATE_GONE_MS without a word from the control centre, whatever it
// last said, nobody is there to hand a paid sign-up on: the gate is closed
// (above), and the payment pages still open are closed at Stripe, the
// oldest first. One closed is 'cancelled' and its address free; one paid in
// the meantime is honoured as paid, exactly as closeCheckout does it.
// Asked for on the desk's public requests (routes.js), and bounded whatever
// their number: one pass in QUIET_PASS_MS on every instance of this server
// together (start_state.quiet_pass_at, taken in one statement), and Stripe
// asked at most QUIET_CALLS_MAX times a pass. The next pass takes the next
// pages. A pass that fails is said in the log; the request never waits.
// An instance that has just started makes no pass in its first
// QUIET_PASS_MS: the control centre speaks every few seconds, so after this
// server itself was away it is heard before anything is closed.
export const QUIET_PASS_MS = 60_000;
export const QUIET_CALLS_MAX = 5;
let quietAskedAt = now();
let quietPass = null;
export const closeWhenQuiet = (db, at = now()) => {
  // This instance asks the database at most once in QUIET_PASS_MS.
  if (quietPass || (quietAskedAt !== null && at - quietAskedAt < QUIET_PASS_MS)) return null;
  quietAskedAt = at;
  quietPass = (async () => {
    if (!deskOn()) return;
    const mine = (await db.query(
      `update start_state set quiet_pass_at = $1
        where id = 1 and said_at is not null and said_at < $2 and (quiet_pass_at is null or quiet_pass_at < $3)
        returning id`,
      [new Date(at), new Date(at - STATE_GONE_MS), new Date(at - QUIET_PASS_MS)],
    )).rows.length > 0;
    if (!mine) return;
    const calls = { left: QUIET_CALLS_MAX };
    const open = (await db.query(`select * from start_signups where state = 'checkout' order by created_at, id limit ${QUIET_CALLS_MAX}`)).rows;
    for (const row of open) {
      if (calls.left < 1) break;
      await closeCheckout(db, row, calls);
    }
  })().catch((e) => {
    console.error(`start: the open payment pages weren't closed while the control centre is quiet (${String(e?.code || e?.name || 'error').slice(0, 80)})`);
  }).finally(() => { quietPass = null; });
  return quietPass;
};
export const _quietSettledForTest = () => quietPass || Promise.resolve();
export const _quietForgetForTest = () => { quietAskedAt = null; };

// ── The purge ──
// What an applicant gave is kept no longer than it is needed:
//   phone          blanked 30 days after the organization is live; in any
//                  other state, 30 days after the sign-up last changed
//                  (updated_at), so one that expired, was cancelled or
//                  refused, or stopped part-way and never moved again
//                  (held for review, waiting, set up but never connected,
//                  a problem) keeps none. One still being worked on
//                  changes at every step (each report, ops.js), and keeps
//                  its phone for the control centre. One handed out for
//                  set-up ('claiming') is handed out again and again until
//                  it is reported, and each hand-out changes it: its 30
//                  days run from its payment instead, so one that is never
//                  reported keeps none either.
//                  Never kept on the list: blanked there at once
//   sealed link    blanked an hour after it was read, or a day after live
//                  (a new link given once live: a day after it was made,
//                  which is 7 days before it runs out)
//   waitlist rows  deleted after 180 days
//   expired and cancelled rows   deleted after 30 days
//   where it came from (from_hash)   blanked the moment its payment page
//                  is no longer open (refresh, closeCheckout): it is only
//                  there to count open pages. Here, any that was missed,
//                  and any on a page made STUCK_MS ago or more, which can
//                  no longer be open whether or not anyone has asked
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// A first sign-in link works for 7 days (routes/bootstrap.js).
const LINK_LIFE = 7 * DAY;
export const purge = async (db, at = now()) => {
  const ago = (ms) => new Date(at - ms);
  await db.query(
    `update start_signups set phone = null where phone is not null
      and (state = 'waitlist' or (case when state = 'live' then coalesce(live_at, updated_at)
        when state = 'claiming' then coalesce(paid_at, updated_at) else updated_at end) < $1)`,
    [ago(30 * DAY)],
  );
  await db.query(
    `update start_signups set link_sealed = null where link_sealed is not null
      and ((link_read_at is not null and link_read_at < $1)
        or (live_at is not null and live_at < $2 and (link_expires_at is null or link_expires_at < $3)))`,
    [ago(HOUR), ago(DAY), new Date(at + LINK_LIFE - DAY)],
  );
  await db.query(`update start_signups set from_hash = null where from_hash is not null and (state <> 'checkout' or created_at < $1)`, [ago(STUCK_MS)]);
  await db.query(`delete from start_signups where state = 'waitlist' and created_at < $1`, [ago(180 * DAY)]);
  await db.query(`delete from start_signups where state in ('expired', 'cancelled') and updated_at < $1`, [ago(30 * DAY)]);
};
// At most once an hour, from whichever request comes first. A purge that
// fails is said in the log and tried again an hour on; the request goes on.
let purgedAt = 0;
export const purgeSoon = async (db) => {
  const at = now();
  if (at - purgedAt < HOUR) return;
  purgedAt = at;
  try {
    await purge(db, at);
  } catch (e) {
    console.error(`start: the purge failed: ${e?.message || e}`);
  }
};
