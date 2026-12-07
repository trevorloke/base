// The demo's lock: nothing leaves the demo, and nowhere else is the demo.
//
// The public demo (demo.base.win, BASE_ENV=demo) shows one shared sample
// campaign today (lib/samplecampaign.js). Its next form gives every visitor
// a private sample of their own, a "sandbox": many made-up campaigns in one
// database, each deleted a day after it was started. That form is on only
// when the start found all three of these to hold, and demoOn() is the one
// test every such path asks:
//
//   1. BASE_ENV is exactly "demo", and DEMO_SANDBOXES is "on". Without
//      DEMO_SANDBOXES the demo stays the one shared sample, as before.
//   2. The database is the demo's own: it carries the demo's mark
//      (demo_meta.marker), written only by a start in this mode on a
//      database holding no campaign at all, or holding nothing but the one
//      shared sample this demo showed before (below). Besides visitors'
//      samples, that shared sample is the only campaign the demo's database
//      may hold: it is left as it was, and never shown to a visitor. A
//      database that holds any other campaign is never the demo's.
//   3. No setting that sends or connects to the outside is set (DEMO_KEYS).
//      The one exception is the map (DEMO_MAP_KEYS): Google's key and
//      GOOGLE_MAPS_TILES=on, the two together or neither, so the demo's map
//      is the one production draws. Nothing else of Google is opened by it.
//
// When 1 holds and 2 or 3 does not, the server refuses to start and says
// why in one line (lockDemo; server/index.js). The host then keeps the
// version before running. So DEMO_SANDBOXES on a client's service, with
// BASE_ENV mistyped to demo as well, stops that deploy: it can never make a
// visitor's sample in a client's database.
//
// Once locked, every call the server makes with fetch is refused and
// counted, whatever its host, and no setting opens one. The one way out is
// the map's own (mapTilesFetch, asked only by lib/gtiles.js): with the map's
// two settings, Google's Map Tiles API and nothing else (its sessions, its
// tiles and its credit line), within the demo's daily map limits
// (lib/democaps.js). The key stays on the server: the browser is handed
// base.win's own /tiles address, never Google's. The two paths that do not use fetch
// ask demoOn() themselves: the sender to a typed web address, a ladder's
// "send to a web address" (lib/outhook.js), and the mail DNS check (lib/mail/dns.js).
//
// The lock is one-way. demoOn() answers from what the start found and
// nothing else: a setting that appears in a running server, or a name that
// changes under it, never turns the guards off. /api/health then counts the
// refused settings that are set, so the daily check sees it.
//
// On a client's server and on staging none of this runs: demoOn() is
// false, fetch is the function it always was, and no table or mark is made (server/test/demo-lock.test.js, demo-guard.test.js).
//
// A leaf file: it reads settings and the database it is handed, and imports
// only the environment's name.
import { bothNames } from '@base-win/shared/old-names';
import { envName } from './envname.js';

// What a sender answers on the demo.
export const DEMO_NOT_SENT = 'Demo: not sent';

// Every setting that sends, takes money, or connects this server to another
// service (INTEGRATIONS.md; render.yaml). Any one set, under its name or its
// older name, and the demo does not start.
export const DEMO_KEYS = Object.freeze([
  // Email
  'RESEND_API_KEY', 'RESEND_WEBHOOK_SECRET', 'SENDGRID_API_KEY', 'SENDGRID_WEBHOOK_PUBLIC_KEY', 'MAIL_PROVIDER',
  // Texting and calls
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'CALLHUB_API_KEY',
  // Payments
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET',
  // Mailing lists
  'MAILCHIMP_API_KEY', 'MAILCHIMP_WEBHOOK_SECRET',
  // Google: sign-in and connections, translation, the file picker (the map's
  // two settings are DEMO_MAP_KEYS, below)
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_TOKEN_KEY',
  'GOOGLE_TRANSLATE_KEY', 'GOOGLE_PICKER_KEY',
  // Address lookups and map backgrounds from another service
  'BC_GEOCODER_KEY', 'BASE_TILE_URL', 'BASE_TILE_KEY', 'BASE_TILE_CARTO_KEY',
  // A campaign's own website, and base.win support's way in
  'BASE_WEBSITE_URL', 'BASE_WEBSITE_KEY', 'BASE_PLATFORM_PUBKEY',
]);

// The map's two settings: the only ones from the outside the demo takes,
// and only together. Google's map then draws under the sample's doors, as
// it does on a client's server; address suggestions, address lookups,
// translation, the file picker and Google sign-in stay off, whatever the key
// could do elsewhere (the demo never looks an address up).
export const DEMO_MAP_KEYS = Object.freeze(['GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILES']);

const blank = (v) => v == null || String(v).trim() === '';
// The names from DEMO_KEYS that are set (never a value).
export const keysSet = (env = process.env) => DEMO_KEYS.filter((k) => bothNames(k).some((n) => !blank(env[n])));
// The map's settings as the start finds them: 'off' (neither set), 'on'
// (the key, and GOOGLE_MAPS_TILES a yes), or why not, in a few words. The
// words of a yes are lib/gtiles.js's.
const YES = ['1', 'true', 'yes', 'on'];
export const mapSettings = (env = process.env) => {
  const key = !blank(env.GOOGLE_MAPS_SERVER_KEY);
  const tiles = String(env.GOOGLE_MAPS_TILES ?? '').trim().toLowerCase();
  if (!key && !tiles) return 'off';
  if (key && YES.includes(tiles)) return 'on';
  if (!key) return 'GOOGLE_MAPS_TILES is set without GOOGLE_MAPS_SERVER_KEY';
  return tiles ? 'GOOGLE_MAPS_TILES is not on' : 'GOOGLE_MAPS_SERVER_KEY is set without GOOGLE_MAPS_TILES=on';
};

// Test 1: the demo by name, and asked to give each visitor their own sample.
export const sandboxesAsked = (env = process.env) => envName(env) === 'demo'
  && String(env.DEMO_SANDBOXES || '').trim().toLowerCase() === 'on';

// Kept from the start (lockDemo): this process was asked for the mode, found
// the demo's own database, and found no refused setting. Never true anywhere
// but a server started in this mode, and never taken back while it runs.
let locked = false;
// Kept from the same start: the map's two settings were there, together.
let mapLocked = false;

// The one test: one flag, read and nothing else. False on every server but
// the demo started in this mode. It does not read the settings again, so
// nothing typed or changed later can turn the demo's guards off.
export const demoOn = () => locked;
// The demo's map is Google's: locked, with the map's settings found at the
// start. Like demoOn, a flag and nothing else.
export const demoMapOn = () => locked && mapLocked;

// ── The database ──
// The demo's mark. The same statements as DEMO.md 3.4, so the file that
// makes the rest of the demo's tables can run them again.
const MARK_SQL = `
create schema if not exists demo_meta;
create table if not exists demo_meta.marker (id int primary key check (id = 1), at timestamptz not null default now());
insert into demo_meta.marker (id) values (1) on conflict (id) do nothing;
`;
const there = async (db, name) => Boolean((await db.query('select to_regclass($1) as t', [name])).rows[0]?.t);

// ── The shared sample this demo showed before ──
// Until this mode is switched on, the demo shows one shared sample campaign
// (lib/samplecampaign.js, BASE_SAMPLE). Switching on leaves it where it is:
// nothing is deleted at the start. It stays in the database, untouched, and
// no visitor is ever shown it or served from it (lib/demogate.js: a sign-in
// to any campaign that is not a visitor's sample answers as a sample that
// ended). It is known by what the sample itself writes, never by a name:
//   · sample_meta.made, the row only the sample's own start writes (and
//     only on staging or the demo), not one still being made, and naming
//     the demo as the environment that last started it (its env). Staging
//     writes the same row for its own sample, so without env a demo pointed
//     at staging's database would take staging's sample for its own. A row
//     from before env was kept names none, and is not the demo's: the demo
//     starts once without DEMO_SANDBOXES first, and that start names it;
//   · it is the one campaign in the database that is not a visitor's sample
//     (demo_sandboxes);
//   · that campaign's first manager is the account that row was made for.
// The same proof the sample uses before it remakes itself (samplecampaign.js
// demoOwnsIt). Anything else is somebody's work.
// → { workspaceId, managerId } when the one campaign that is not a visitor's
// sample is that shared sample, or null.
const SAMPLE_MAKING_MINUTES = 10;
export const sharedSampleIn = async (db) => {
  if (!(await there(db, 'sample_meta.made'))) return null;
  const hasEnv = Boolean((await db.query(
    "select 1 from information_schema.columns where table_schema = 'sample_meta' and table_name = 'made' and column_name = 'env'",
  )).rows[0]);
  if (!hasEnv) return null;
  const made = (await db.query(
    `select lower(email) as email, state, env, at > now() - interval '${SAMPLE_MAKING_MINUTES} minutes' as fresh
       from sample_meta.made where id = 1`,
  )).rows[0];
  if (!made || !made.email || made.env !== 'demo' || (made.state === 'making' && made.fresh)) return null;
  const visitors = await there(db, 'public.demo_sandboxes');
  const others = (await db.query(
    `select w.id from workspaces w
      ${visitors ? 'where not exists (select 1 from demo_sandboxes s where s.workspace_id = w.id)' : ''}
      order by w.created_at, w.id limit 2`,
  )).rows;
  if (others.length !== 1) return null;
  const row = (await db.query(
    `select u.id as manager_id, lower(u.email) as email
       from memberships m join users u on u.id = m.user_id
      where m.workspace_id = $1 and m.role = 'manager'
      order by m.created_at, u.created_at limit 1`,
    [others[0].id],
  )).rows[0];
  if (!row || row.email !== made.email) return null;
  return { workspaceId: others[0].id, managerId: row.manager_id };
};

// Whether this database is the demo's own. → { ok: true, marked: 'found' |
// 'made', shared? } or { ok: false, why }. The mark is made only here, and
// only on a database that holds no campaign, or only the shared sample.
// shared: the shared sample this demo showed before, found and left as it
// is. Nothing is deleted or changed here but the mark.
export const demoDatabase = async (db) => {
  const marked = (await there(db, 'demo_meta.marker'))
    && Boolean((await db.query('select 1 from demo_meta.marker where id = 1')).rows[0]);
  const campaigns = Number((await db.query('select count(*) as n from workspaces')).rows[0].n);
  if (!marked) {
    if (campaigns) {
      const shared = campaigns === 1 ? await sharedSampleIn(db) : null;
      if (!shared) return { ok: false, why: `it holds ${campaigns === 1 ? 'a campaign' : `${campaigns} campaigns`} and was never the demo’s` };
      await db.exec(MARK_SQL);
      return { ok: true, marked: 'made', shared };
    }
    await db.exec(MARK_SQL);
    return { ok: true, marked: 'made' };
  }
  if (!campaigns) return { ok: true, marked: 'found' };
  // Every campaign in the demo's database is a visitor's sample, but for the
  // one shared sample this demo showed before, left where it was.
  const strays = (await there(db, 'public.demo_sandboxes'))
    ? Number((await db.query('select count(*) as n from workspaces w where not exists (select 1 from demo_sandboxes s where s.workspace_id = w.id)')).rows[0].n)
    : campaigns;
  if (strays) {
    const shared = strays === 1 ? await sharedSampleIn(db) : null;
    if (shared) return { ok: true, marked: 'found', shared };
    return { ok: false, why: `it holds ${strays === 1 ? 'a campaign that is' : `${strays} campaigns that are`} not a visitor’s sample` };
  }
  return { ok: true, marked: 'found' };
};

// ── Calls to the outside ──
// There is no list of hosts the demo may call with fetch: it calls none.
// The map has its own door (mapTilesFetch, below), and nothing else may use it.
const refusedBy = new Map(); // what was refused → how many times
const tellRefused = [];
// Told what each refused call was (the demo's counts, kept by the sandbox
// lane): the host's name for a call the server's own code made with fetch,
// and a fixed word, never the address, where a visitor typed the address
// ('web-address', 'dns'). So nothing a visitor typed is kept in a count.
export const onEgressRefused = (fn) => { tellRefused.push(fn); };
export const egressRefused = () => Object.fromEntries(refusedBy);
const REFUSED_KEEP = 200;
// Count one refusal and say so; the answer is the error a caller is given.
// as: the fixed word to count under when the host is what a visitor typed.
// The error names the host either way: it goes back to whoever asked.
export const refuseOutside = (host, { as } = {}) => {
  const h = String(host || 'unknown').toLowerCase().slice(0, 120);
  const counted = as ? String(as) : h;
  if (refusedBy.has(counted) || refusedBy.size < REFUSED_KEEP) refusedBy.set(counted, (refusedBy.get(counted) || 0) + 1);
  for (const fn of tellRefused) { try { fn(counted); } catch { /* a count never breaks the refusal */ } }
  return new Error(`demo: outside call refused ${h}`);
};
const hostOf = (input) => {
  try {
    const url = typeof input === 'string' || input instanceof URL ? input : input?.url;
    return new URL(String(url)).hostname.toLowerCase();
  } catch { return 'unknown'; }
};
let outerFetch = null; // fetch as it was before the lock
const guardedFetch = (input) => Promise.reject(refuseOutside(hostOf(input)));
const lockFetch = () => {
  if (outerFetch) return;
  outerFetch = globalThis.fetch;
  globalThis.fetch = guardedFetch;
};

// ── The map's door ──
// Google's Map Tiles API, at its one host, and only what the map asks of
// it: a session, a tile, and the credit line for the view on screen.
export const MAP_TILES_HOST = 'tile.googleapis.com';
const MAP_CALLS = [
  { method: 'POST', path: /^\/v1\/createSession$/, what: 'session' },
  { method: 'GET', path: /^\/v1\/2dtiles\/\d{1,2}\/\d{1,8}\/\d{1,8}$/, what: 'tile' },
  { method: 'GET', path: /^\/tile\/v1\/viewport$/, what: 'credit' },
];
// What the map's call is ('session' | 'tile' | 'credit'), or null: not one.
export const mapCallOf = (input, init = {}) => {
  let url;
  try { url = new URL(String(typeof input === 'string' || input instanceof URL ? input : input?.url)); } catch { return null; }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== MAP_TILES_HOST || url.port || url.username || url.password) return null;
  const method = String(init.method || (typeof input === 'object' && !(input instanceof URL) && input?.method) || 'GET').toUpperCase();
  return MAP_CALLS.find((c) => c.method === method && c.path.test(url.pathname))?.what || null;
};
// Asked before each map call on the demo (lib/democaps.js mapSpend): true
// lets it through and counts it; false and it is refused.
let mapBudget = () => false;
export const onMapCall = (fn) => { mapBudget = fn; };
// lib/gtiles.js calls Google with this and nothing else. Off the demo: fetch
// itself, the function it is at the moment of the call. On the demo: only
// the map's own calls, only with the map's settings, only within the day's
// limits; anything else is refused and counted, like any other call.
export const mapTilesFetch = (input, init) => {
  if (!locked) return globalThis.fetch(input, init);
  const what = mapLocked ? mapCallOf(input, init) : null;
  if (!what) return Promise.reject(refuseOutside(hostOf(input)));
  if (!mapBudget(what)) return Promise.reject(refuseOutside(MAP_TILES_HOST, { as: 'map-limit' }));
  return outerFetch(input, init);
};

// ── The start ──
const refusal = (why, fix) => `base.win: not starting — this server is set as the demo with a private sample for every visitor (BASE_ENV=demo, DEMO_SANDBOXES=on), ${why}. To fix: ${fix}`;
// Run once when the server starts, before it answers anything, and by the
// tests. → null: either this is not the demo in that mode (nothing was
// looked at, nothing changed), or it is and the lock is on. Or one line
// saying why the server must not start.
export const lockDemo = async (db, env = process.env) => {
  if (!sandboxesAsked(env)) return null;
  const keys = keysSet(env);
  if (keys.length) {
    return refusal(`but ${keys.length === 1 ? 'a setting that sends or connects to the outside is' : 'settings that send or connect to the outside are'} set: ${keys.join(', ')}. Nothing is ever sent from the demo`,
      'Render → this service → Environment → take them away.');
  }
  const map = mapSettings(env);
  if (map !== 'on' && map !== 'off') {
    return refusal(`but the map's settings are half set: ${map}. The demo's map is Google's with both, or the sample's own with neither`,
      'Render → this service → Environment → set GOOGLE_MAPS_SERVER_KEY and GOOGLE_MAPS_TILES=on, or take both away.');
  }
  let state;
  try { state = await demoDatabase(db); } catch (e) {
    return refusal(`but its database could not be checked (${String(e?.message || e).split('\n')[0].slice(0, 200)})`, 'check DATABASE_URL, then deploy again.');
  }
  if (!state.ok) {
    return refusal(`but its database is not the demo’s own: ${state.why}`,
      'point DATABASE_URL at the demo’s own database (one that started empty), or take DEMO_SANDBOXES away to show the one shared sample.');
  }
  locked = true;
  mapLocked = map === 'on';
  lockFetch();
  return null;
};

// What /api/health says under "demo", only on a server asked for this mode
// (server/index.js): whether each visitor gets their own sample, whether the
// lock is on, how many of the refused settings are set, and how many calls
// it refused since it started. Anyone can read /api/health, so it says how
// many settings, never which: their names are in the one line the start
// refuses with, in the host's log. map: "google" when the map is Google's
// (never the key, nor anything of it), else "sample" (the sample's own
// streets on paper).
export const demoState = (env = process.env) => ({
  sandboxes: sandboxesAsked(env),
  locked: demoOn(),
  keys: keysSet(env).length,
  refused: [...refusedBy.values()].reduce((a, b) => a + b, 0),
  map: demoMapOn() ? 'google' : 'sample',
});

// Tests only: as a server that never started in this mode.
export const _unlockDemoForTest = () => {
  locked = false;
  mapLocked = false;
  if (outerFetch) { if (globalThis.fetch === guardedFetch) globalThis.fetch = outerFetch; outerFetch = null; }
  refusedBy.clear();
  tellRefused.length = 0;
};
