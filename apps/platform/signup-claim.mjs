// A paid sign-up and its ready server (signup-runner.mjs and the Sign-ups
// page): the sign-ups' settings, which ready servers may be given out, how
// many sign-ups may be taken now (and why a new one would not get a place:
// nobody can sign up at all, or HQ puts it on the waitlist), the numbers
// of HQ's desk that the page's words name, today's preview code, and the
// claim. The claim is rows in this database only, in
// one transaction: nothing is asked of Render, and nothing of the server
// (its set-up call comes after, signed, from the runner). It is the one
// place a ready server becomes a client's campaign. Nothing here keeps a
// person's name, email or phone.
import { createHash, createHmac } from 'node:crypto';
import { cfg } from './config.mjs';
import { createCampaign, entryState, NAME_RE, RESERVED } from './campaigns.mjs';
import { SETUP_CODE_MIN } from './ops-auth.mjs';

// What someone may sign up as (HQ's sign-up desk, bootstrap v2's kinds).
export const KINDS = ['candidate', 'slate', 'nomination', 'organization', 'fundraising'];
// The limits, whatever the settings say: at most 10 new a day, 25 in all
// (db.sql holds the settings to these too) and 6 an hour.
export const LIMITS = { perDay: 10, total: 25, anHour: 6 };
// HQ's id for a sign-up: 16 random bytes, base64url (22 characters); a set-up's request id.
export const SIGNUP_ID_RE = /^[A-Za-z0-9_-]{22}$/;

export const readSettings = async (q) => (await q.query('select * from signup_settings where id = 1')).rows[0];

// The ready servers that may be given out, as this database has them,
// oldest first: not archived, made (Render's two ids and its address
// saved, no make running) and recognised (its instance pinned).
export const readyRows = async (q) => (await q.query(`select c.name, c.created_at, e.server_url, e.instance
    from campaigns c join environments e on e.campaign = c.name and e.env = 'production'
    where c.kind = 'pool' and c.archived_at is null
      and e.server_url is not null and e.instance is not null and e.render_service is not null and e.render_db is not null
      and not exists (select 1 from render_jobs j where j.campaign = c.name and j.state = 'running')
    order by c.created_at, c.name`)).rows;

// Why a ready server can't be given out, from an answer of its health
// check (poller.mjs's columns), or null when it can: it answers from its
// own address as production, on the server first recognised there; its
// database works; no organization is made there and nobody can sign up
// there; its first set-up comes only signed by base.win (bootstrap
// 'signed'); and base.win's sign-in is ready there with this key.
export const notReady = (row, h) => {
  if (!h?.answering) return 'it isn’t answering';
  if (h.own_origin !== row.server_url || h.env_reported !== 'production') return 'it says it is somewhere else';
  if (h.instance !== row.instance) return 'its server changed since it first answered';
  if (h.database !== 'ok') return 'its database isn’t reachable';
  if (h.campaign_made === true) return 'an organization is made there already';
  if (h.campaign_made !== false) return 'it doesn’t say whether an organization is made there';
  if (h.setup_open !== false) return 'anyone can sign up there';
  if (h.bootstrap !== 'signed') return 'it doesn’t say it waits for base.win’s signed set-up';
  if (entryState(h) !== 'ready') return 'base.win sign-in isn’t ready there';
  return null;
};

// The sign-ups taken so far: in the last day, in the last hour, and the
// self-serve campaigns that aren't archived.
export const takenSoFar = async (q) => (await q.query(`select
    (select count(*)::int from selfserve where claimed_at > now() - interval '24 hours') as day,
    (select count(*)::int from selfserve where claimed_at > now() - interval '1 hour') as hour,
    (select count(*)::int from campaigns where selfserve is true and archived_at is null) as kept`)).rows[0];

// What is left of each thing a sign-up takes one of: the ready servers
// that answered as ready, the day's and the total's limits, and 6 an hour.
const leftOf = (s, readyCount, n) => ({
  ready: readyCount, day: Math.min(s.per_day, LIMITS.perDay) - n.day, total: Math.min(s.total, LIMITS.total) - n.kept, hour: LIMITS.anHour - n.hour,
});
// How many sign-ups may be taken now: none while off or paused; otherwise
// no more than the ready servers, what is left of the day's and the total's
// limits, and 6 an hour.
export const capacityOf = (s, readyCount, n) => {
  if (!s || s.mode === 'off' || s.breaker_at) return 0;
  return Math.max(0, Math.min(...Object.values(leftOf(s, readyCount, n))));
};
// Why none may be taken now, with sign-ups on: a word for each thing that
// holds it at none (the Sign-ups page has the words). From what is left,
// as capacityOf's own count is: with sign-ups on, this is empty exactly
// when capacityOf is 1 or more.
export const noRoom = (s, readyCount, n) => {
  const left = leftOf(s, readyCount, n);
  return [
    s.breaker_at ? 'paused' : null,
    left.day < 1 ? (s.per_day < 1 ? 'day-zero' : 'day-reached') : null,
    left.total < 1 ? (s.total < 1 ? 'total-zero' : 'total-reached') : null,
    left.hour < 1 ? 'hour' : null,
    left.ready < 1 ? 'no-ready' : null,
  ].filter(Boolean);
};

// How long what this side said holds at HQ's desk: two minutes (two of the
// runner's rounds and more). After that the desk offers every new sign-up
// the waitlist until it is told again.
export const SAID_FRESH_MS = 120_000;
// How long the desk goes on offering the waitlist without being told: ten
// minutes from the last thing it took. After that it takes no sign-up at
// all (the form shows no form, and nothing is kept) and closes the payment
// pages still open, until it is told again.
export const SAID_GONE_MS = 600_000;
// More of the desk's own numbers, which the Sign-ups page's words name:
// how long an unpaid payment page holds its place, how many unpaid payment
// pages one network address may have open at once, how many rows the
// waitlist holds, and how many new rows it takes in a day. These, and the
// two times above, are the desk's (server/ext/start/store.js): a test
// reads that file and fails when a number here differs from it.
export const DESK = Object.freeze({ holdMs: 600_000, openPages: 2, waitlistMax: 2000, listDayMax: 500 });
// Whether HQ's last answer came from a desk older than those numbers. The
// desk that has them always says how this side's call reached it (hops),
// and the runner keeps null where an answer said nothing of it. An older
// desk offers the waitlist two minutes after the last thing it took and
// never stops, counts every unpaid payment page as a place however old it
// is, has no limit on its waitlist, and emails a sign-up's first link
// only. No answer yet (null) is not an older desk: nothing is known of it.
export const olderDesk = (desk) => Boolean(desk) && desk.hops === null;
// The sign-ups at HQ that each hold one of the places told to it, however
// long they have waited: paid, until a server is being given.
const HOLDING = ['paid', 'review', 'claiming'];
// One still on its payment page holds a place for its first DESK.holdMs
// only, and HQ's count of them doesn't say how long each has been there.
const PAYING = 'checkout';
// A call that never got to HQ, for a reason on this side: HQ itself may
// be answering everyone else.
const NOT_SENT = ['no-address', 'not-signed', 'bad-url', 'not-https', 'blocked-address'];
// Two times that are one push: this process's clock when HQ took it, and
// the database's when it was saved.
const SAME_PUSH_MS = 10_000;
// Why a new sign-up would not get a place now, as a list of words' keys
// (the Sign-ups page has the words), or none: what HQ's desk itself checks
// (its gate), worked out from what this side knows. Nothing is asked of
// HQ. Only in Preview or Open; while off, the page says so already.
//   s           the settings; said_ok_at: when HQ last took what it was told
//   n           takenSoFar
//   readyCount  the ready servers that answered as ready
//   desk        HQ's last answer about its desk (the runner's), or null
//   told        the runner's last try at telling HQ, taken or not, or null
//   took        the last thing HQ took from this process, or null
//   code        whether there is a preview code today (previewCode)
// The form at base.win/start shows no form at all ("Sign-ups open soon"):
//   desk-off    HQ's desk is off: the last try was answered "not here"
//   never       HQ has never taken anything from this control centre
//   not-told    HQ still goes by Off, the last thing it took
//   origins     no page may send HQ the form or read its answers, so the
//               form can't reach it
//   no-code     Preview, and no code can be made today, so no link opens it
//   gone        HQ hasn't taken what this side said in the last 10 minutes
//               (SAID_GONE_MS): its desk takes no sign-up at all, and
//               closes the payment pages still open. Never said of an
//               older desk (olderDesk), which stays on the waitlist
// It shows no form to anyone without today's link, though this side is Open:
//   still-preview  HQ still goes by Preview, the last thing it took
// The form puts a new sign-up on the waitlist:
//   noRoom's    none may be taken
//   not-told-room  there is room again, and HQ still goes by none
//   held        every place is held by a sign-up that has paid at HQ
//               and has no link yet: paid, held for review, or handed
//               out for its set-up (at an older desk, one still on its
//               payment page too)
//   stripe-missing, stripe-test   no Stripe key, or a test key while Open
//   seal        HQ can't seal the first sign-in link
//   not-taken   HQ hasn't taken what this side said in the last 2 minutes
//               (and not yet for 10: then it is gone, above)
//   not-answering  the same, and the last try got no answer from HQ at
//               all (if it answers nobody, the form shows no form)
// The form may be putting a new sign-up on the waitlist, said apart:
//   held-paying  every place is held only if each payment page open at HQ
//               still holds one, which it does for its first 10 minutes
//               (never said of an older desk: there it holds one for as
//               long as it is open, so that is 'held')
// Nothing wrong yet, said apart:
//   failing     the last try wasn't taken; what HQ took before still holds
// What an answer of HQ's says counts for two minutes, and what it didn't
// say (an older HQ says less) is never a reason. What this process doesn't
// know (after a restart, or while another process tells HQ) is left out:
// the runner's next round, 15 seconds on, knows it.
export const waitlistWhy = ({ s, n, readyCount, desk = null, told = null, took = null, code = true, now = Date.now() }) => {
  if (!s || !['preview', 'open'].includes(s.mode)) return [];
  const why = noRoom(s, readyCount, n);
  const tookAt = s.said_ok_at ? new Date(s.said_ok_at).getTime() : NaN;
  // What HQ goes by now, where this process knows it: the last thing HQ
  // took from it, unless HQ has since taken something from another process.
  const last = took && Math.abs(tookAt - took.at) < SAME_PUSH_MS ? took : null;
  const failed = told && told.ok === false && now - told.at < SAID_FRESH_MS ? String(told.problem || 'error') : null;
  const hq = failed === 'http-404' ? 'desk-off'
    : !Number.isFinite(tookAt) ? 'never'
      : last?.mode === 'off' ? 'not-told'
        : now - tookAt <= SAID_FRESH_MS ? null
          : now - tookAt > SAID_GONE_MS && !olderDesk(desk) ? 'gone'
            : failed && !/^http-\d{3}$/.test(failed) && !NOT_SENT.includes(failed) ? 'not-answering' : 'not-taken';
  if (!hq && !why.length && last && last.capacity < 1) why.push('not-told-room');
  const said = desk && now - desk.at < SAID_FRESH_MS ? desk : null;
  if (said) {
    const count = (k) => (Number.isInteger(said.counts?.[k]) && said.counts[k] > 0 ? said.counts[k] : 0);
    // An older desk counts each one on its payment page with the rest.
    const older = olderDesk(said);
    const held = HOLDING.reduce((sum, k) => sum + count(k), 0) + (older ? count(PAYING) : 0);
    const room = Math.min(capacityOf(s, readyCount, n), !hq && last ? last.capacity : Infinity);
    if (!why.length && !(room > held)) why.push('held');
    else if (!why.length && !older && !(room > held + count(PAYING))) why.push('held-paying');
    if (said.stripe === 'missing') why.push('stripe-missing');
    else if (s.mode === 'open' && said.stripe !== 'live') why.push('stripe-test');
    if (said.seal === false) why.push('seal');
    if (said.origins === false) why.push('origins');
  }
  if (s.mode === 'preview' && !code) why.push('no-code');
  // (Not once its desk takes no sign-up at all: today's link opens nothing then.)
  if (s.mode === 'open' && last?.mode === 'preview' && hq !== 'desk-off' && hq !== 'gone') why.push('still-preview');
  if (hq) why.push(hq);
  else if (failed) why.push('failing');
  return why;
};

// Today's preview code (the owner's day, Vancouver): the first 10 base32
// letters of HMAC-SHA256(OPS_SECRET, 'base.win/start-preview/' + the date).
// It changes at midnight. HQ is told only its SHA-256 (previewHash); the
// link with it is shown only on the signed-in Sign-ups page. None while
// OPS_SECRET is too short to key it.
const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
const base32 = (buf) => {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += LETTERS[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits ? out + LETTERS[(value << (5 - bits)) & 31] : out;
};
export const vancouverDay = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const previewCode = (now = new Date()) => {
  if (cfg().secret.length < SETUP_CODE_MIN) return null;
  return base32(createHmac('sha256', cfg().secret).update(`base.win/start-preview/${vancouverDay(now)}`, 'utf8').digest()).slice(0, 10);
};
export const previewHash = (code) => (code ? createHash('sha256').update(code, 'utf8').digest('hex') : null);
export const previewLink = (code) => (code ? `https://base.win/start/?preview=${code}` : null);

// The names base.win keeps for itself in its DNS, for mail or for things
// it may run one day: no DNS record is ever made for one, so no sign-up is
// given a server under one. The DNS client holds the same names and the
// same rule (only server.mjs may import it; a test holds the two lists and
// the two rules together, name for name).
export const DNS_KEPT = Object.freeze(['www', 'mail', 'smtp', 'imap', 'pop', 'pop3', 'mx', 'ns', 'ns1', 'ns2', 'send', 'bounce', 'bounces', 'email', 'ftp',
  'autodiscover', 'autoconfig', 'webmail', 'hq', 'ops', 'demo', 'staging', 'api', 'app', 'admin', 'status', 'help', 'support', 'docs', 'blog',
  'shop', 'store', 'start', 'try', 'door', 'base', 'root', 'dev', 'test', ...RESERVED]);
// Whether a DNS record may ever be made for <name>.base.win: 3 to 40
// letters, numbers and single dashes, no dash first or last, never xn-- or
// pool-, never a kept name, and a name a campaign may have.
export const addressable = (name) => typeof name === 'string'
  && /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/.test(name)
  && !name.startsWith('xn--') && !name.startsWith('pool-')
  && !DNS_KEPT.includes(name) && NAME_RE.test(name);

// Whether a sign-up's chosen name can be its campaign's short name: a
// short name's rules, not a name base.win keeps, not a ready server's, a
// name its own address can be made for (addressable), and no campaign
// here has it, archived or not.
export const nameFree = async (q, slug) => {
  if (typeof slug !== 'string' || !NAME_RE.test(slug) || RESERVED.includes(slug) || slug.startsWith('pool-') || !addressable(slug)) return false;
  return !(await q.query('select 1 from campaigns where name = $1', [slug])).rows.length;
};

// Give a paid sign-up a ready server, in one transaction: the oldest of
// the ready servers named (readyNames: those that answered as ready just
// now) that nothing else holds. Its Render address, Render's two ids and
// its pinned instance move to a new client campaign named for the
// sign-up; the ready server's row is archived; a selfserve row says what
// comes next. The log line says which sign-up and which ready server,
// nothing about anyone. Once per sign-up: the same id again finds the
// first claim and changes nothing.
// → { ok: true, again, campaign, pool, serverUrl } | { ok: false, why: 'taken' | 'none-ready' }
export const claim = async (db, { signupId, slug, orgName, kind = null, paidAt = null, readyNames = [] }) => db.transaction(async (tx) => {
  const had = (await tx.query(`select s.campaign, s.pool, e.server_url from selfserve s
      left join environments e on e.campaign = s.campaign and e.env = 'production' where s.signup_id = $1`, [signupId])).rows[0];
  if (had) return { ok: true, again: true, campaign: had.campaign, pool: had.pool, serverUrl: had.server_url };
  if (!(await nameFree(tx, slug))) return { ok: false, why: 'taken' };
  const pick = (await tx.query(`select c.name from campaigns c
      where c.kind = 'pool' and c.archived_at is null and c.name = any($1::text[])
        and not exists (select 1 from render_jobs j where j.campaign = c.name and j.state = 'running')
      order by c.created_at, c.name limit 1 for update skip locked`, [readyNames])).rows[0];
  if (!pick) return { ok: false, why: 'none-ready' };
  const env = (await tx.query(`select server_url, instance, instance_at, render_service, render_db from environments
      where campaign = $1 and env = 'production' for update`, [pick.name])).rows[0];
  if (!env?.server_url || !env.instance || !env.render_service || !env.render_db) return { ok: false, why: 'none-ready' };
  // The address, the instance and Render's ids are each held by one row at
  // a time (db.sql's unique indexes): the ready server lets go first.
  await tx.query(`update environments set server_url = null, instance = null, instance_at = null, render_service = null, render_db = null
      where campaign = $1 and env = 'production'`, [pick.name]);
  await tx.query('update campaigns set archived_at = now() where name = $1', [pick.name]);
  await createCampaign(tx, {
    name: slug, display: orgName, kind: 'client', values: {}, serverUrl: env.server_url, operatorId: null,
    action: 'signup.claim', payload: { slug, pool: pick.name, signup_id: signupId },
  });
  await tx.query(`update environments set instance = $2, instance_at = $3, render_service = $4, render_db = $5
      where campaign = $1 and env = 'production'`, [slug, env.instance, env.instance_at, env.render_service, env.render_db]);
  await tx.query('update campaigns set selfserve = true where name = $1', [slug]);
  await tx.query(`insert into selfserve (signup_id, campaign, pool, kind, state, paid_at) values ($1, $2, $3, $4, 'claimed', $5)`,
    [signupId, slug, pick.name, KINDS.includes(kind) ? kind : null, paidAt]);
  return { ok: true, again: false, campaign: slug, pool: pick.name, serverUrl: env.server_url };
});
