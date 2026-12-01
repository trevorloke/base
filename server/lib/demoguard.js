// The demo's lock: nothing leaves the demo, and nowhere else is the demo.
//
// The public demo (demo.base.win, BASE_ENV=demo) shows one shared sample
// campaign today (lib/samplecampaign.js). Its next form gives every visitor
// a private sample of their own, a "sandbox": many made-up campaigns in one
// database, each deleted a day after it was started. That form is on only
// when all three of these hold, and demoOn() is the one test every such
// path asks:
//
//   1. BASE_ENV is exactly "demo", and DEMO_SANDBOXES is "on". Without
//      DEMO_SANDBOXES the demo stays the one shared sample, as before.
//   2. The database is the demo's own: it carries the demo's mark
//      (demo_meta.marker), written only by a start in this mode on a
//      database holding no campaign at all. A database that holds a
//      campaign which is not a visitor's sample is never the demo's.
//   3. No setting that sends or connects to the outside is set (DEMO_KEYS).
//
// When 1 holds and 2 or 3 does not, the server refuses to start and says
// why in one line (lockDemo; server/index.js). The host then keeps the
// version before running. So DEMO_SANDBOXES on a client's service, with
// BASE_ENV mistyped to demo as well, stops that deploy: it can never make a
// visitor's sample in a client's database.
//
// Once locked, every call the server makes with fetch to a host that is not
// on DEMO_EGRESS is refused and counted (the list starts empty). The two
// paths that do not use fetch ask demoOn() themselves: the ladder's "send
// to a web address" (ext/ladders/webhook.js) and the mail DNS check
// (lib/mail/dns.js).
//
// On a client's server and on staging none of this runs: demoOn() is false
// at its first test, fetch is the function it always was, and no table or
// mark is made (server/test/demo-lock.test.js, demo-guard.test.js).
//
// A leaf file: it reads settings and the database it is handed, and imports
// only the environment's name.
import { bothNames } from '@base-win/shared/old-names';
import { envName } from './envname.js';

// What a sender answers on the demo, and what a check answers.
export const DEMO_NOT_SENT = 'Demo: not sent';
export const DEMO_NOT_CHECKED = 'Not checked in the demo';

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
  // Google: sign-in and connections, maps, translation, the file picker
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_TOKEN_KEY', 'GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILES',
  'GOOGLE_TRANSLATE_KEY', 'GOOGLE_PICKER_KEY',
  // Address lookups and map backgrounds from another service
  'BC_GEOCODER_KEY', 'BASE_TILE_URL', 'BASE_TILE_KEY', 'BASE_TILE_CARTO_KEY',
  // A campaign's own website, and base.win support's way in
  'BASE_WEBSITE_URL', 'BASE_WEBSITE_KEY', 'BASE_PLATFORM_PUBKEY',
]);

const blank = (v) => v == null || String(v).trim() === '';
// The names from DEMO_KEYS that are set (never a value).
export const keysSet = (env = process.env) => DEMO_KEYS.filter((k) => bothNames(k).some((n) => !blank(env[n])));

// Test 1: the demo by name, and asked to give each visitor their own sample.
export const sandboxesAsked = (env = process.env) => envName(env) === 'demo'
  && String(env.DEMO_SANDBOXES || '').trim().toLowerCase() === 'on';

// Test 2, kept from the start (lockDemo): this process found the demo's own
// database. Never true anywhere but a server started in this mode.
let locked = false;

// The one test. False at its first step on every server but the demo.
export const demoOn = (env = process.env) => sandboxesAsked(env) && locked && keysSet(env).length === 0;

// ── The database ──
// The demo's mark. The same statements as DEMO.md 3.4, so the file that
// makes the rest of the demo's tables can run them again.
const MARK_SQL = `
create schema if not exists demo_meta;
create table if not exists demo_meta.marker (id int primary key check (id = 1), at timestamptz not null default now());
insert into demo_meta.marker (id) values (1) on conflict (id) do nothing;
`;
const there = async (db, name) => Boolean((await db.query('select to_regclass($1) as t', [name])).rows[0]?.t);
// Whether this database is the demo's own. → { ok: true, marked: 'found' |
// 'made' } or { ok: false, why }. The mark is made only here, and only on
// a database that holds no campaign.
export const demoDatabase = async (db) => {
  const marked = (await there(db, 'demo_meta.marker'))
    && Boolean((await db.query('select 1 from demo_meta.marker where id = 1')).rows[0]);
  const campaigns = Number((await db.query('select count(*) as n from workspaces')).rows[0].n);
  if (!marked) {
    if (campaigns) return { ok: false, why: `it holds ${campaigns === 1 ? 'a campaign' : `${campaigns} campaigns`} and was never the demo’s` };
    await db.exec(MARK_SQL);
    return { ok: true, marked: 'made' };
  }
  if (!campaigns) return { ok: true, marked: 'found' };
  // Every campaign in the demo's database is a visitor's sample.
  const strays = (await there(db, 'public.demo_sandboxes'))
    ? Number((await db.query('select count(*) as n from workspaces w where not exists (select 1 from demo_sandboxes s where s.workspace_id = w.id)')).rows[0].n)
    : campaigns;
  if (strays) return { ok: false, why: `it holds ${strays === 1 ? 'a campaign that is' : `${strays} campaigns that are`} not a visitor’s sample` };
  return { ok: true, marked: 'found' };
};

// ── Calls to the outside ──
// DEMO_EGRESS: the hosts the demo's server may call, separated by commas.
// It starts empty: nothing is called.
export const egressHosts = (env = process.env) => String(env.DEMO_EGRESS || '').split(',')
  .map((h) => h.trim().toLowerCase()).filter((h) => /^[a-z0-9.-]+$/.test(h));
const refusedBy = new Map(); // host → how many calls were refused
const tellRefused = [];
// Told each refused call's host (the demo's counts, kept by the sandbox lane).
export const onEgressRefused = (fn) => { tellRefused.push(fn); };
export const egressRefused = () => Object.fromEntries(refusedBy);
const REFUSED_KEEP = 200;
// Count one refusal and say so; the answer is the error a caller is given.
export const refuseOutside = (host) => {
  const h = String(host || 'unknown').toLowerCase().slice(0, 120);
  if (refusedBy.has(h) || refusedBy.size < REFUSED_KEEP) refusedBy.set(h, (refusedBy.get(h) || 0) + 1);
  for (const fn of tellRefused) { try { fn(h); } catch { /* a count never breaks the refusal */ } }
  return new Error(`demo: outside call refused ${h}`);
};
const hostOf = (input) => {
  try {
    const url = typeof input === 'string' || input instanceof URL ? input : input?.url;
    return new URL(String(url)).hostname.toLowerCase();
  } catch { return 'unknown'; }
};
let outerFetch = null; // fetch as it was before the lock
const guardedFetch = (input, init) => {
  const host = hostOf(input);
  // A host on the list is called, and its answer is never followed to
  // another host: a redirect is an error, unless the caller reads it itself.
  if (egressHosts().includes(host)) return outerFetch(input, { ...init, redirect: init?.redirect === 'manual' ? 'manual' : 'error' });
  return Promise.reject(refuseOutside(host));
};
const lockFetch = () => {
  if (outerFetch) return;
  outerFetch = globalThis.fetch;
  globalThis.fetch = guardedFetch;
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
  let state;
  try { state = await demoDatabase(db); } catch (e) {
    return refusal(`but its database could not be checked (${String(e?.message || e).split('\n')[0].slice(0, 200)})`, 'check DATABASE_URL, then deploy again.');
  }
  if (!state.ok) {
    return refusal(`but its database is not the demo’s own: ${state.why}`,
      'point DATABASE_URL at the demo’s own database (one that started empty), or take DEMO_SANDBOXES away to show the one shared sample.');
  }
  locked = true;
  lockFetch();
  return null;
};

// What /api/health says under "demo" (only on a server named demo): whether
// each visitor gets their own sample, whether the lock is on, which of the
// refused settings are set (names only), the hosts the server may call, and
// how many calls it refused since it started.
export const demoState = (env = process.env) => ({
  sandboxes: sandboxesAsked(env),
  locked: demoOn(env),
  keys: keysSet(env),
  egress: egressHosts(env),
  refused: [...refusedBy.values()].reduce((a, b) => a + b, 0),
});

// Tests only: as a server that never started in this mode.
export const _unlockDemoForTest = () => {
  locked = false;
  if (outerFetch) { if (globalThis.fetch === guardedFetch) globalThis.fetch = outerFetch; outerFetch = null; }
  refusedBy.clear();
  tellRefused.length = 0;
};
