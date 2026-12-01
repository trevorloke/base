// The demo's gate: one step every request passes, which does something only
// on the demo in the mode where every visitor has a private sample of their
// own (lib/demoguard.js demoOn).
//
// On a client's server and on staging it is a pure pass-through: the first
// line hands the request on, and nothing else in this file runs: no cookie
// is read, no query is made, no scope is entered
// (server/test/demo-guard.test.js proves it, with the counts below).
//
// On the demo, for a request that carries a sign-in:
//   · a sample past its end answers 410 { demoEnded: true } to the app's
//     own calls, before anything else runs, and the sign-in's cookie is
//     taken away, so the page that follows starts clean;
//   · a change is held to how fast a sample may be changed, and refused
//     early when the sample is full of changes (lib/democaps.js; how many
//     people and how many changes are held where the change is written,
//     lib/events.js, so they hold at the doors that carry no sign-in too);
//   · everything after runs as that sample: its own name, rules, place and
//     map (lib/demoscope.js).
// A request with no sign-in passes with no sample in scope: it is answered
// with the server's own neutral settings, never with somebody's sample.
//
// With or without a sign-in, a change the write itself refused for passing
// a sample's limits (lib/democaps.js holdSample) is answered 403 in the
// limit's own plain words, whichever door it came through.
import { getCookie, deleteCookie } from 'hono/cookie';
import { getDb } from '../db/client.js';
import { SESSION_COOKIE, sessionCampaign } from './auth.js';
import { now } from './clock.js';
import { demoOn } from './demoguard.js';
import { packFor, withPack } from './demoscope.js';
import { writeRefusal, ownFill } from './democaps.js';

export const DEMO_ENDED = 'Your sample ended. Start a new one?';
// The app's calls that still answer after a sample has ended: whether the
// server is up, its version, and the demo's own doors (start a new one).
const OPEN_AFTER_END = /^\/api\/(health$|version(\/|$)|demo\/)/;
// Files, not calls: nothing to scope and nothing to limit.
const FILES = /^\/assets\//;

// How many requests the gate looked at since the start (tests: none, off the demo).
let looked = 0;
export const gateLooked = () => looked;

// The limit's words for a change the write refused. A door that does not
// know the refusal would have answered 500.
const sayLimit = async (c, next) => {
  await next();
  if (c.error?.demoLimit) c.res = c.json({ error: c.error.message }, c.error.status);
};

const gated = async (c, next) => {
  const path = c.req.path;
  if (FILES.test(path)) return next();
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return sayLimit(c, next);
  looked += 1;
  const db = await getDb();
  const sample = await sessionCampaign(db, token);
  if (!sample) return sayLimit(c, next);
  const ended = new Date(sample.ends_at).getTime() <= now();
  if (ended) {
    if (!path.startsWith('/api/') || OPEN_AFTER_END.test(path)) return next();
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ error: DEMO_ENDED, demoEnded: true }, 410);
  }
  const refused = await writeRefusal(db, sample, { method: c.req.method, path, own: ownFill(c) });
  if (refused) return c.json({ error: refused.error }, refused.status);
  return withPack(sample.id, packFor(sample), () => sayLimit(c, next));
};

export const demoGate = (c, next) => (demoOn() ? gated(c, next) : next());
