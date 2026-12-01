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
//   DEMO_WRITES_PER_10S   changes to one sample in ten seconds (30)
//
// What is kept about a visitor: nothing. The per-address and per-sample
// counts live in this server's memory, as sign-in tries do (lib/guard.js),
// and are gone at the next start.
//
// Where each limit is held:
//   · how many people and how many changes: where every change is written
//     (lib/events.js runAction asks sampleBefore and holdSample), inside the
//     change's own transaction. So it holds at every door, with or without a
//     sign-in: an import, a key, a form on the sample's website, a job. A
//     change that would pass a limit is refused whole and nothing of it is
//     kept. The demo's own load of a new sample is counted like any other.
//   · how fast: at the demo's gate (lib/demogate.js), for each sample,
//     whichever sign-in the change comes from.
//
//   demoCaps()                      the numbers
//   sampleEnds(startedAt)           when a sample started then is deleted
//   makeRefusal({ ip, live, madeThisHour })   why a new sample can't be
//                                   started now ({ status, error, what }), or
//                                   null; a null counts one start for ip
//   writeRefusal(db, sample, { method, path })   why this change is refused
//                                   before it starts ({ status, error }), or
//                                   null; a null counts one change for the
//                                   sample
//   sampleBefore(tx, workspaceId)   what a sample holds as a change starts
//   holdSample(tx, workspaceId, before, { seq, adding })   throws the refusal
//                                   (status 403) when the change would pass
//                                   a limit; the change is then undone
// The gate asks writeRefusal for every change (lib/demogate.js); the write
// itself asks the other two; the sandbox lane asks makeRefusal when a
// visitor presses "Open my sample".
import { randomBytes } from 'node:crypto';
import { makeLimiter } from './guard.js';

// The demo's own load of a new sample (server/demo/sandbox.js) is hundreds
// of changes in a few seconds, made by this process as the sample's
// manager. It says so with a key that never leaves this process, and is
// then not held to how fast a visitor may change a sample. It is still
// held to how many people and changes a sample may hold.
const FILL_HEADER = 'x-demo-fill';
const FILL_KEY = randomBytes(32).toString('base64url');
export const fillHeaders = () => ({ [FILL_HEADER]: FILL_KEY });
export const ownFill = (c) => c.req.header(FILL_HEADER) === FILL_KEY;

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
let perSample = null; // made on first use, with the window's size as set then
let perSampleMax = 0;
const tooFast = (key, max) => {
  if (!perSample || perSampleMax !== max) { perSample = makeLimiter({ windowMs: 10_000, max }); perSampleMax = max; }
  return perSample(key);
};
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
// A visitor may always sign out, and the demo's own doors (start over,
// change the view) are never held back by a full sample.
const ALWAYS = /^\/api\/(auth\/logout$|demo\/)/;
// A visitor may also always sign in: the limit on how fast is the sample's,
// whichever sign-in a change comes from, so a fresh sign-in is no way round
// it, and signing in is never held back by it.
const NOT_A_CHANGE = /^\/api\/auth\/login$/;
// sample: { id, event_seq } (lib/auth.js sessionCampaign). Before a change
// starts: too fast, or the sample already full of changes. How many people,
// and a change that would itself pass the limit, are held in the write.
export const writeRefusal = async (db, sample, { method, path, own = false }, env = process.env) => {
  if (SAFE.has(method) || ALWAYS.test(path) || NOT_A_CHANGE.test(path)) return null;
  const caps = demoCaps(env);
  if (!own && tooFast(String(sample.id), caps.writesPer10s)) return { status: 429, error: CAP_WORDS.fast };
  if (Number(sample.event_seq) >= caps.writes) return { status: 403, error: CAP_WORDS.writes(caps.writes) };
  return null;
};

// ── Inside a change (lib/events.js runAction, on the demo only) ──
// How many times a write asked (tests: never, off the demo).
let holds = 0;
export const holdsAsked = () => holds;
const peopleIn = async (tx, workspaceId) => Number((await tx.query('select count(*) as n from persons where workspace_id = $1 and deleted_at is null', [workspaceId])).rows[0].n);
// demoLimit: how the gate knows the refusal, to say its words at a door
// that would otherwise answer only "something went wrong".
const refused = (error) => Object.assign(new Error(error), { status: 403, demoLimit: true });
// What the sample holds as the change starts, under the sample's own lock.
export const sampleBefore = async (tx, workspaceId) => { holds += 1; return { people: await peopleIn(tx, workspaceId) }; };
// seq: the length of the sample's history before the change; adding: how
// many lines this change adds to it. Throws, and the write is undone, when
// the change would pass the limit of changes, or leaves more people than
// the limit and more than there were. A full sample can still be changed
// in ways that add nobody.
export const holdSample = async (tx, workspaceId, before, { seq, adding }, env = process.env) => {
  const caps = demoCaps(env);
  if (adding > 0 && seq + adding > caps.writes) throw refused(CAP_WORDS.writes(caps.writes));
  const people = await peopleIn(tx, workspaceId);
  if (people > caps.people && people > before.people) throw refused(CAP_WORDS.people(caps.people));
};

// Tests only: the counts kept in memory, emptied.
export const _resetCapsForTest = () => { perSample = null; perHour = counter(HOUR); perDay = counter(24 * HOUR); };
