// The sign-up desk's rows and state (ext/start): whether the desk answers at
// all, what it says to a new sign-up (the gate), the tokens, the sealed
// sign-in link, what became of a payment page (refresh, close), and the
// purge. The tables are sql.js's.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { setting } from '@base-win/shared/old-names';
import { onDemo } from '../../lib/demo.js';
import { envName } from '../../lib/envname.js';
import { now } from '../../lib/clock.js';
import { formOrigins } from '../site/forms.js';
import { tellOwner } from './mail.js';
import { reviewWhy } from './rules.js';
import { expireCheckout, keyMode, readCheckout } from './stripe.js';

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
// Sign-ups holding one of the places the control centre has: from the
// payment page until a server is being given to them.
export const holdingCount = async (db) => Number((await db.query(
  `select count(*)::int as n from start_signups where state in ('checkout', 'paid', 'review', 'claiming')`,
)).rows[0].n);
// How long what the control centre said holds: two of its rounds and more.
export const STATE_FRESH_MS = 120_000;

// What a new sign-up is offered now → { mode, preview }. mode:
//   closed     the desk is off, the control centre has never said, it said
//              off, or it said preview and this isn't the preview's code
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
  const preview = s.mode === 'preview';
  if (preview && !tokenMatches(code, s.preview_hash)) return closed;
  const key = keyMode();
  const wait = now() - new Date(s.said_at).getTime() > STATE_FRESH_MS
    || s.breaker === true
    || !(Number(s.capacity) > await holdingCount(db))
    || !key
    || (!preview && key !== 'live')
    || !formOrigins().length
    || !sealReady();
  return { mode: wait ? 'waitlist' : s.mode, preview };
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
export const linkReady = (row, at = now()) => Boolean(row.link_sealed && linkOrigin(row)
  && (!row.link_expires_at || new Date(row.link_expires_at).getTime() > at));

// ── Rows ──
export const rowById = async (db, id) => (await db.query('select * from start_signups where id = $1', [id])).rows[0] || null;

// A new sign-up's row. Its timestamps are the desk's own clock (lib/clock.js).
export const insertSignup = async (db, row, at = now()) => {
  const when = new Date(at);
  await db.query(
    `insert into start_signups (id, state, slug, kind, org_name, office, election_date, country, region, city, tz, jurisdiction,
       name, email, phone, first_use, terms_version, terms_at, status_hash, claim_hash, preview, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $18, $18)`,
    [row.id, row.state, row.slug, row.kind, row.org_name, row.office, row.election_date, row.country, row.region, row.city, row.tz,
      row.jurisdiction, row.name, row.email, row.phone, JSON.stringify(row.first_use || []), row.terms_version, when,
      row.status_hash, row.claim_hash, row.preview === true],
  );
};

// ── What became of a payment page ──
// A page that never opened (the sign-up stopped part-way, before Stripe
// answered) can't be paid: after a minute, it counts as expired.
const NEVER_OPENED_MS = 60_000;

// Asks Stripe what became of a sign-up's payment page and saves it → the row
// as it is now. Only a 'checkout' row changes:
//   paid      'paid', or 'review' when rules.js reviewWhy says the owner
//             looks first (a late payment is always honoured); the owner
//             is told, once (mail.js)
//   expired   'expired', and the address is free again
//   open      as it was
// The address is never let go for any other reason. Throws when Stripe
// can't be asked.
export const refresh = async (db, row) => {
  if (row.state !== 'checkout') return row;
  const at = new Date(now());
  if (!row.stripe_session) {
    if (at - new Date(row.created_at) < NEVER_OPENED_MS) return row;
    const r = await db.query(
      `update start_signups set state = 'expired', updated_at = $2 where id = $1 and state = 'checkout' and stripe_session is null returning *`,
      [row.id, at],
    );
    return r.rows[0] || rowById(db, row.id);
  }
  const s = await readCheckout(row.stripe_session);
  if (s.status === 'complete' && s.payment_status === 'paid') {
    const charge = s.payment_intent && typeof s.payment_intent === 'object' && s.payment_intent.latest_charge
      && typeof s.payment_intent.latest_charge === 'object' ? s.payment_intent.latest_charge : null;
    const risk = typeof charge?.outcome?.risk_level === 'string' ? charge.outcome.risk_level.slice(0, 40) : null;
    const livemode = s.livemode === true;
    const why = reviewWhy({ risk, livemode, slug: row.slug, org_name: row.org_name });
    const paidAt = Number(charge?.created) > 0 ? new Date(Number(charge.created) * 1000) : at;
    const r = await db.query(
      `update start_signups set state = $2, paid_at = $3, livemode = $4, risk = $5, review_why = $6, stripe_checked_at = $7, updated_at = $7
        where id = $1 and state = 'checkout' returning *`,
      [row.id, why ? 'review' : 'paid', paidAt, livemode, risk, why, at],
    );
    // Only the call that moved it tells the owner.
    if (r.rows[0]) tellOwner(r.rows[0], r.rows[0].state, at);
    return r.rows[0] || rowById(db, row.id);
  }
  if (s.status === 'expired') {
    const r = await db.query(
      `update start_signups set state = 'expired', stripe_checked_at = $2, updated_at = $2 where id = $1 and state = 'checkout' returning *`,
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
export const closeCheckout = async (db, row) => {
  if (row.state !== 'checkout') return row;
  if (!row.stripe_session) return refresh(db, row);
  let closed = false;
  try {
    closed = (await expireCheckout(row.stripe_session))?.status === 'expired';
  } catch { /* already paid or closed, or not reached: asked below */ }
  if (closed) {
    const at = new Date(now());
    const r = await db.query(
      `update start_signups set state = 'cancelled', stripe_checked_at = $2, updated_at = $2 where id = $1 and state = 'checkout' returning *`,
      [row.id, at],
    );
    return r.rows[0] || rowById(db, row.id);
  }
  try {
    return await refresh(db, row);
  } catch {
    return (await rowById(db, row.id)) || row;
  }
};

// ── The purge ──
// What an applicant gave is kept no longer than it is needed:
//   phone          blanked 30 days after the organization is live, or
//                  after the sign-up expired, was cancelled or refused
//   sealed link    blanked an hour after it was read, or a day after live
//                  (a new link given once live: a day after it was made,
//                  which is 7 days before it runs out)
//   waitlist rows  deleted after 180 days
//   expired and cancelled rows   deleted after 30 days
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// A first sign-in link works for 7 days (routes/bootstrap.js).
const LINK_LIFE = 7 * DAY;
export const purge = async (db, at = now()) => {
  const ago = (ms) => new Date(at - ms);
  await db.query(
    `update start_signups set phone = null where phone is not null and state in ('live', 'expired', 'cancelled', 'refused')
      and coalesce(live_at, updated_at) < $1`,
    [ago(30 * DAY)],
  );
  await db.query(
    `update start_signups set link_sealed = null where link_sealed is not null
      and ((link_read_at is not null and link_read_at < $1)
        or (live_at is not null and live_at < $2 and (link_expires_at is null or link_expires_at < $3)))`,
    [ago(HOUR), ago(DAY), new Date(at + LINK_LIFE - DAY)],
  );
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
