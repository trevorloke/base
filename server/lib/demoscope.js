// The demo scope: each visitor's sample answers with its own name, rules,
// place and look.
//
// A client's server is one campaign, and its name, time zone, city, map
// area and rules are settings (lib/org.js). On the demo, in the mode where
// every visitor has a private sample (lib/demoguard.js demoOn), many
// made-up campaigns share one server, so those answers must come from the
// sample the request belongs to. They do, without changing who asks: for
// the length of one request, or one background job, the sample's "pack" is
// kept here (AsyncLocalStorage, as lib/events.js keeps "inside a write"),
// and the few readers in lib/org.js and lib/preset.js look here first.
//
//   inSandbox(db, workspaceId, fn)   run fn with that sample's pack in scope
//   withPack(workspaceId, pack, fn)  the same, with the pack already in hand
//   sandboxOver()                    the pack in scope, or null
//   sandboxId()                      the sample's workspace id in scope, or null
//   keepScope(fn)                    fn, run later as the sample in scope now
//   outOfScope(fn)                   run fn as nobody's sample, whoever asks
//   registerPackLoader(fn)           how a pack is made from a sample's row
//
// sandboxOver() answers null at once when this is not the demo in that
// mode: a client's server and staging never look, and nothing here is
// entered on their request path (server/test/demo-guard.test.js).
//
// A pack is a plain object. Every key may be missing; a reader then answers
// as it does everywhere else.
//   name, jurisdiction, tz, city, region      the sample's own
//   box: [south, west, north, east], zoom     where its maps open
//   currency, locale                          'CAD', 'en-CA'
//   slates: [{ code, label }]                 the ones this sample shows
//   candidates                                made-up opponents (shared/scale.js)
//   demo: { kind, place, label, endsAt, start, tryThis, areasOff }
//   preset: { site: { seed, words }, training: { label }, fields: { languages } }
// The sandbox lane registers the loader that builds one from the kind and
// the place. Until it does, a pack is what the sample's own row says.
//
// Nothing is kept between requests: the pack is made from the row each
// time, so a sample renamed by its visitor is renamed on the next request,
// and a deleted one leaves nothing behind here.
//
// A leaf file, beside lib/demoguard.js: lib/org.js and lib/preset.js both
// read it.
import { AsyncLocalStorage } from 'node:async_hooks';
import { demoOn } from './demoguard.js';

const scope = new AsyncLocalStorage();
// How many times the scope was entered since the start (tests: never, off the demo).
let entered = 0;
export const scopeEntered = () => entered;

const settingsOf = (row) => (typeof row?.settings === 'string' ? JSON.parse(row.settings) : (row?.settings || {}));
// A pack from the sample's own row: its name, its rules' name, its time
// zone, and what settings.demo says (kind, place, labels and dates only:
// settings are sent to every member, volunteers included).
const rowPack = (row) => {
  const settings = settingsOf(row);
  const demo = settings.demo && typeof settings.demo === 'object' ? settings.demo : {};
  return { name: row.name || null, jurisdiction: row.jurisdiction || null, tz: settings.tz || null, demo: { ...demo, endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : (demo.endsAt || null) } };
};
let loader = null;
// fn({ workspaceId, name, jurisdiction, settings, endsAt }, base) → a pack,
// or null for the row's own (base). One loader: the sandbox lane's.
export const registerPackLoader = (fn) => { loader = fn; };
// The pack for a row of workspaces (id, name, jurisdiction, settings; and
// ends_at when the caller knows when the sample ends).
export const packFor = (row) => {
  const base = rowPack(row);
  if (!loader) return base;
  const made = loader({ workspaceId: row.id, name: row.name, jurisdiction: row.jurisdiction, settings: settingsOf(row), endsAt: base.demo.endsAt }, base);
  return made || base;
};

export const withPack = (workspaceId, pack, fn) => {
  entered += 1;
  return scope.run({ workspaceId, pack }, fn);
};
// Run fn as the sample with this id. Off the demo fn is simply called. On
// it, an id that is no sample's runs with no sample in scope.
export const inSandbox = async (db, workspaceId, fn) => {
  if (!demoOn()) return fn();
  // No sample of its own: in nobody's, even when the caller is inside one
  // (the job runner, woken by a visitor's request).
  if (!workspaceId) return scope.exit(fn);
  const row = (await db.query('select id, name, jurisdiction, settings from workspaces where id = $1', [workspaceId])).rows[0];
  if (!row) return scope.exit(fn);
  return withPack(row.id, packFor(row), fn);
};

// Work that belongs to no visitor, started from inside a visitor's request
// (making a new sample, filling the pool): fn runs with no sample in scope,
// so nothing of the caller's sample is read while it runs. Off the demo fn
// is simply called.
export const outOfScope = (fn) => (demoOn() ? scope.exit(fn) : fn());

const store = () => (demoOn() ? scope.getStore() || null : null);
export const sandboxOver = () => store()?.pack || null;
export const sandboxId = () => store()?.workspaceId || null;

// For work that runs after the request's handler has returned (the rows of
// a streamed answer are read then, outside the request): fn, run as the
// sample in scope now. Off the demo, and with no sample in scope, it is fn
// itself, handed straight back.
export const keepScope = (fn) => {
  const kept = store();
  return kept ? (...args) => scope.run(kept, fn, ...args) : fn;
};
