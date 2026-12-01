// What is switched off on the demo (DEMO.md 2.2, 3.6.5, 3.7), in one place.
// Each of these would let something real in, keep something past a
// sample's end, or let one visitor use the demo up for everyone:
//
//   · files: every upload door and every import. A sample's pictures and
//     lists are the made-up ones it starts with. (The sample files the
//     import screen will offer come with the kinds, DEMO.md 3.6.5; until
//     then no file is taken at all.)
//   · invites and joining: a sample has its two made-up accounts and no
//     others, so nobody's real address is ever kept and nobody else is ever
//     in a visitor's private sample.
//   · signing in with a password, and everything that goes with it (codes,
//     reset links, base.win support's way in, an election-day code): no
//     account on the demo has a password. The only sign-in is the one
//     "Open my sample" makes.
//   · a website address of the sample's own: the demo answers at its own
//     address only.
//
// Asked once for each request by demo/private.js, on the demo only: on a
// client's server and on staging nothing here runs (offLooked stays where
// it was; server/test/demo-closed.test.js).
//
// Every change in the app goes through one door, POST /api/actions/<name>
// (server/routes/api.js), so an action is switched off here by its name.
// Uploads are known two ways, so a new one cannot be missed: by the
// address list of every door that takes a body bigger than a form's
// (server/index.js BODY_MAX, handed over with bigDoors), and by name (an
// action called …import, …upload, …attach or …picture).
export const OFF_WORDS = {
  files: 'The demo doesn’t take files. Your own lists go in your own account.',
  uploads: 'The demo doesn’t take uploads. In your own account, you’d add your own pictures and files.',
  invites: 'In your own account, you’d invite your team by email.',
  domains: 'The demo’s website has no address of its own. In your own account, you’d connect your domain.',
};

// The screens the demo's counts know (DEMO.md 3.14): the first part of the
// app's own addresses, a fixed list, so nothing a visitor chose is ever
// counted. "home" is the first screen.
export const SCREENS = ['home', 'map', 'people', 'shifts', 'turfs', 'calls', 'inbox', 'calendar', 'training', 'banks', 'lists', 'reports', 'money', 'outreach',
  'media', 'team', 'admin', 'settings', 'ladders', 'surveys', 'scripts', 'signs', 'data', 'gotv', 'voted', 'website', 'path-to-win', 'activity'];

let big = {};
// server/index.js hands over its list of the doors that take a big body.
export const bigDoors = (map) => { big = map || {}; };

let looked = 0;
export const offLooked = () => looked;

const AUTH = /^\/api\/auth(\/|$)/;
// What the app's own page asks of /api/auth on the demo. Sign-up answers
// with the demo's own words, and the old shared door says "not found"
// (routes/auth.js).
const AUTH_OPEN = /^\/api\/auth\/(setup|me|logout|signup|demo)$/;
const ACTION = /^\/api\/actions\/([^/]+)$/;
const TAKES_FILE = /(^|\.)(import|upload|attach|picture)(\.|$)/;
const IMPORT = /(^|\.)import(\.|$)/;
const INVITES = new Set(['member.invite', 'candidate.invite']);
const DOMAINS = new Set(['site.microsite.domains']);
const plain = (path) => { try { return decodeURIComponent(path); } catch { return path; } };
const no = (status, error) => ({ status, error });

// c: the request. → { status, error } when this door is off on the demo, or
// null. Called only on the demo.
export const offOnDemo = async (c) => {
  looked += 1;
  const path = plain(c.req.path);
  if (AUTH.test(path)) return AUTH_OPEN.test(path) ? null : no(404, 'not found');
  if (c.req.method !== 'POST') return null;
  if (Object.hasOwn(big, path) || Object.hasOwn(big, c.req.path)) {
    if (path.startsWith('/hooks/')) return no(404, 'not found');
    return no(403, /import/.test(path) ? OFF_WORDS.files : OFF_WORDS.uploads);
  }
  const name = ACTION.exec(path)?.[1];
  if (!name) return null;
  if (INVITES.has(name)) return no(403, OFF_WORDS.invites);
  if (TAKES_FILE.test(name)) return no(403, IMPORT.test(name) ? OFF_WORDS.files : OFF_WORDS.uploads);
  if (DOMAINS.has(name)) return no(403, OFF_WORDS.domains);
  if (name === 'site.settings.save') {
    const body = await c.req.json().catch(() => null);
    if (Array.isArray(body?.domains) ? body.domains.length : body?.domains != null) return no(403, OFF_WORDS.domains);
  }
  return null;
};
