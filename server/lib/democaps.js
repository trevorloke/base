// The demo's limits (DEMO.md 3.7): how many samples may be alive, how many
// may be started, and how much one visitor's sample may hold. Read only on
// the demo, in the mode where every visitor has a sample of their own
// (lib/demoguard.js). Each number is a setting with a default.
//
//   DEMO_HOURS            a sample's life, from when it was started (24)
//   DEMO_MAX_LIVE         samples alive at once (300)
//   DEMO_MAKES_PER_HOUR   new samples an hour, everyone together (60)
//   DEMO_MAKES_PER_ADDRESS_HOUR / _DAY   from one address (3 an hour, 10 a day)
//   DEMO_MAX_PEOPLE       people in one sample (1,000)
//   DEMO_MAX_WRITES       changes in one sample: its event log's length (5,000)
//   DEMO_WRITES_PER_10S   changes from one sign-in in ten seconds (30)
//
// What is kept about a visitor: nothing. The per-address and per-sign-in
// counts live in this server's memory, as sign-in tries do (lib/guard.js),
// and are gone at the next start.
//
//   demoCaps()                      the numbers
//   sampleEnds(startedAt)           when a sample started then is deleted
//   makeRefusal({ ip, live, madeThisHour })   why a new sample can't be
//                                   started now ({ status, error, what }), or
//                                   null; a null counts one start for ip
//   writeRefusal(db, sample, { method, path })   why this change is refused
//                                   ({ status, error }), or null; a null
//                                   counts one change for the sign-in
// The gate asks writeRefusal for every change (lib/demogate.js); the
// sandbox lane asks makeRefusal when a visitor presses "Open my sample".
import { makeLimiter } from './guard.js';

const whole = (v, fallback, { min = 1, max = 1_000_000 } = {}) => {
  const n = Number(String(v ?? '').trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
export const demoCaps = (env = process.env) => ({
  hours: whole(env.DEMO_HOURS, 24, { max: 24 * 14 }),
  pooledHours: 6,
  maxLive: whole(env.DEMO_MAX_LIVE, 300),
  makesPerHour: whole(env.DEMO_MAKES_PER_HOUR, 60),
  perAddressHour: whole(env.DEMO_MAKES_PER_ADDRESS_HOUR, 3),
  perAddressDay: whole(env.DEMO_MAKES_PER_ADDRESS_DAY, 10),
  people: whole(env.DEMO_MAX_PEOPLE, 1000),
  writes: whole(env.DEMO_MAX_WRITES, 5000),
  writesPer10s: whole(env.DEMO_WRITES_PER_10S, 30),
});
export const sampleEnds = (startedAt, env = process.env) => new Date(new Date(startedAt).getTime() + demoCaps(env).hours * 3_600_000);

const count = (n) => n.toLocaleString('en-CA');
// The words a visitor reads when a limit is reached.
export const CAP_WORDS = {
  busy: 'The demo is busy right now. Try again in a few minutes.',
  several: 'You’ve started several samples. Try again later.',
  people: (n) => `The demo holds up to ${count(n)} people in one sample.`,
  writes: (n) => `The demo holds up to ${count(n)} changes in one sample. Start a new sample to keep going.`,
  fast: 'That’s a lot of changes at once. Wait a few seconds and try again.',
};

// ── Starting a sample ──
const HOUR = 3_600_000;
const counter = (windowMs) => makeLimiter({ windowMs, max: Number.MAX_SAFE_INTEGER });
let perHour = counter(HOUR);
let perDay = counter(24 * HOUR);
// live: samples alive now; madeThisHour: samples started in the last hour,
// by everyone (both counted by the caller, from the demo's own table).
// what: 'busy' or 'address', for the demo's counts.
export const makeRefusal = ({ ip, live = 0, madeThisHour = 0 }, env = process.env) => {
  const caps = demoCaps(env);
  if (live >= caps.maxLive || madeThisHour >= caps.makesPerHour) return { status: 503, error: CAP_WORDS.busy, what: 'busy' };
  const who = String(ip || 'local');
  if (perHour.count(who) >= caps.perAddressHour || perDay.count(who) >= caps.perAddressDay) return { status: 429, error: CAP_WORDS.several, what: 'address' };
  perHour(who);
  perDay(who);
  return null;
};
// How full the demo is, for the control centre's warning at 80%.
export const liveShare = (live, env = process.env) => live / demoCaps(env).maxLive;

// ── Changing a sample ──
let perSignIn = null; // made on first use, with the window's size as set then
let perSignInMax = 0;
const tooFast = (key, max) => {
  if (!perSignIn || perSignInMax !== max) { perSignIn = makeLimiter({ windowMs: 10_000, max }); perSignInMax = max; }
  return perSignIn(key);
};
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
// A visitor may always sign out, and the demo's own doors (start over,
// change the view) are never held back by a full sample.
const ALWAYS = /^\/api\/(auth\/logout$|demo\/)/;
// sample: { id, event_seq, session } (lib/auth.js sessionCampaign).
export const writeRefusal = async (db, sample, { method, path }, env = process.env) => {
  if (SAFE.has(method) || ALWAYS.test(path)) return null;
  const caps = demoCaps(env);
  if (tooFast(sample.session, caps.writesPer10s)) return { status: 429, error: CAP_WORDS.fast };
  if (Number(sample.event_seq) >= caps.writes) return { status: 403, error: CAP_WORDS.writes(caps.writes) };
  if (path === '/api/actions/person.create') {
    const n = Number((await db.query('select count(*) as n from persons where workspace_id = $1 and deleted_at is null', [sample.id])).rows[0].n);
    if (n >= caps.people) return { status: 403, error: CAP_WORDS.people(caps.people) };
  }
  return null;
};

// Tests only: the counts kept in memory, emptied.
export const _resetCapsForTest = () => { perSignIn = null; perHour = counter(HOUR); perDay = counter(24 * HOUR); };
