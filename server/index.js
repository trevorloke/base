import './lib/adopt-old-names.js';
// base.win server. Hono app: /api/auth (public), /api/* (workspace-scoped),
// static web build. Exported for in-process tests via app.request().
// The line above comes first: a setting still under its older name in
// Render is copied into its new name before any file reads one
// (lib/adopt-old-names.js). Then the preset: which client's own material
// this server has, if any, is settled before anything else reads it
// (lib/preset.js).
import { brandKey, brandNote, presetRoutes } from './lib/preset.js';
import { setting } from '@base-win/shared/old-names';
import { Hono } from 'hono';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { demoOn, frameHosts } from './lib/demo.js';
import { lockDemo, demoState, sandboxesAsked, onEgressRefused } from './lib/demoguard.js';
import { demoGate } from './lib/demogate.js';
import { seedSample, startSampleShifts } from './lib/samplecampaign.js';
import authRoutes from './routes/auth.js';
import demoRoutes from './routes/demo.js';
import { bigDoors } from './demo/off.js';
import { demoPrivate } from './demo/private.js';
import { demoDoorFirst } from './lib/demodoor.js';
import { demoSchema } from './demo/schema.js';
import { startSweep } from './demo/sweep.js';
import { count as countDemo } from './demo/sandbox.js';
import apiRoutes from './routes/api.js';
import publicRoutes from './routes/public.js';
import { getDb, dbReachable, storeOf, storeRefusal } from './db/client.js';
import { EXTENSIONS } from './ext.js';
import { startJobRunner, stopJobRunner } from './lib/jobs.js';
import { startUsageFlush } from './lib/usage.js';
import { loadSwitches } from './lib/services.js';
import { startDoorSweeper, stopDoorSweeper } from './lib/doors.js';
import { startBookCheck, stopBookCheck, booksState } from './lib/bookcheck.js';
import { staleTimeZoneData } from './lib/tzcheck.js';
import { clockNote } from './lib/clock.js';
import { envName, orgName } from './lib/org.js';
import { bodyLimit } from 'hono/body-limit';
import { appRedirect, basePath, mountAt } from './lib/mount.js';
import { doorKeySet } from './lib/guard.js';
import { brandPages } from './lib/brand.js';
import { GA_ID_RE } from './lib/ga.js';
import { siteGate } from './ext/site/public.js';
import { siteDomainState, siteEnvHosts } from './ext/site/domain.js';
import { currentBuild } from './lib/build.js';
import { keepOutOfSearch } from './lib/noindex.js';
import { running } from './lib/running.js';
import { currentVersion } from './lib/version.js';
import versionRoutes from './routes/version.js';
import frontChatRoutes from './routes/frontchat.js';
import bootstrapRoutes from './routes/bootstrap.js';
import { chatState } from './lib/frontchat/limits.js';
import { entryReadiness, ownOrigin, parseKeys } from './lib/entry.js';
import { setupOpen, noWorkspace, bootstrapMode } from './lib/setup.js';
import { adoptSaved, adoptedNames, keepAdopting } from './lib/adopted.js';
import { configuredUrl } from './lib/calendar.js';
import { instanceOf } from './ext/operator/identity.js';
import { heldKeys } from './lib/sandbox.js';
import { start as startUsage, flush as flushUsage } from './lib/gusage.js';
import { startInsights, stopInsights, flushInsights } from './ext/insights/count.js';

export const app = new Hono();

// Nothing at the app's own addresses is for search engines, whatever the
// answer (even a refusal below): only a campaign's own website domain is
// (lib/noindex.js).
app.use('*', keepOutOfSearch);

// How big a request body may be: 256 KB for anything, more for the two
// uploads (a CSV import's 2,000 rows; a picture, as base64). Hono buffers a
// body before parsing, so without this a few big requests could take all
// the memory — no sign-in needed.
const BODY_MAX = { '/api/data/import': 16 * 1024 * 1024, '/api/actions/learn.asset.upload': 17 * 1024 * 1024, '/api/actions/blast.attach': 7 * 1024 * 1024, '/api/actions/blast.picture': 4 * 1024 * 1024, '/api/actions/site.picture': 7 * 1024 * 1024 };
BODY_MAX['/api/actions/brand.picture'] = 4 * 1024 * 1024; // the campaign's logo, mark or an app icon (ext/brand)
app.use('*', (c, next) => bodyLimit({
  maxSize: BODY_MAX[c.req.path] || 256 * 1024,
  onError: (cc) => cc.json({ error: 'request too large' }, 413),
})(c, next));
// A feature's own limit for an address of its own (bodyMax: { path: bytes }):
// the email sender's delivery events come in batches (ext/mail).
for (const e of EXTENSIONS) Object.assign(BODY_MAX, e.bodyMax || {});
// Every address that takes a body bigger than a form's: the upload and
// import doors. The demo refuses each one (demo/off.js).
export const BIG_BODIES = BODY_MAX;
bigDoors(BODY_MAX);
// Headers every answer carries: not framed by another site (voter data on
// screen; the demo's frame, on demo and staging, is the one exception, below), no sniffing a type, no full URLs leaking off-site. A route that
// set its own keeps it. The API's answers also name the web build this
// server hands out (lib/build.js): a page from before a deploy sees that it
// is older than the server, and says so.
app.use('*', async (c, next) => {
  await next();
  const h = c.res.headers;
  // A page whose route set no policy of its own (the app's page): no
  // plugins, and no <base> pointing its links elsewhere. A site page or a
  // file that set one keeps exactly its own.
  const pagePolicy = !h.has('Content-Security-Policy') && /^text\/html/i.test(h.get('Content-Type') || '');
  // The voter guide's embed names the sites that may frame it in its CSP
  // (frame-ancestors) and so carries no X-Frame-Options (ext/site public.js).
  const framedBy = /frame-ancestors (?!'none')/.test(h.get('Content-Security-Policy') || '');
  if (!h.has('X-Frame-Options') && !framedBy) {
    // The demo's frame (lib/demo.js; on demo and staging only): the sites named
    // may frame the app, and no other. Everywhere else, nobody may.
    const frames = frameHosts();
    const csp = h.get('Content-Security-Policy') || '';
    if (!frames.length) h.set('X-Frame-Options', 'DENY');
    else if (!/frame-ancestors/i.test(csp)) h.set('Content-Security-Policy', `${csp ? `${csp}; ` : ''}frame-ancestors 'self' ${frames.join(' ')}`);
  }
  if (pagePolicy) {
    const csp = h.get('Content-Security-Policy');
    h.set('Content-Security-Policy', `${csp ? `${csp}; ` : ''}object-src 'none'; base-uri 'self'`);
  }
  if (!h.has('X-Content-Type-Options')) h.set('X-Content-Type-Options', 'nosniff');
  if (!h.has('Referrer-Policy')) h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const build = c.req.path.startsWith('/api/') ? currentBuild() : null;
  if (build) h.set('X-Build', build);
});
// The campaign's own domain (SITE_HOSTS, or a domain set under Website):
// only the public website answers there — never an app route, never the
// sign-in cookie (ext/site/public.js). Everywhere else, the site is /site/.
// On the demo no visitor's setting decides what an address answers: a
// sample's website is seen at /site/ only, by its own visitor (demo/off.js
// refuses a website address; this holds even if one were saved).
app.use('*', (c, next) => (demoOn() ? next() : siteGate(c, next)));
// The demo's gate (lib/demogate.js): on the demo where every visitor has a
// private sample of their own, a request runs as its own sample. On every
// other server it hands the request straight on and does nothing else.
app.use('*', demoGate);
// A sample's public pages are its visitor's alone (demo/private.js): the same
// rule, and the same pass-through on every other server.
app.use('*', demoPrivate);
// commit: which build is live (Render sets RENDER_GIT_COMMIT), so anyone can
// check a deploy landed — open /api/health and compare with GitHub. sha is
// the full commit and startedAt when this process started: the release gate
// reads both from staging (lib/running.js, GATE.md 3.1). release: the
// newest release note this build holds, by its name, or null (lib/version.js).
const RUNNING = running();
// It asks the database too: a server up with its database down can't sign
// anyone in, so it says so (503, "database": "not reachable") and the host
// keeps the old version or restarts it.
// For the base.win control centre (ext/operator), nothing secret and nothing
// about people: this server's own address and instance (what an entry token
// must name), the campaign's public address, whether entry is set up and the
// keys it holds (by kid), whether first-run sign-up is open, whether the
// campaign has been made (a workspace exists: campaignMade), and whether the
// door's key is set (never the key). Never the campaign's switch.
// store: where the campaign is kept — "postgres" (DATABASE_URL) or
// "embedded" (the built-in database, which on a host needs a disk).
// brand: what the campaign starts from — base, or its preset's name.
// twoStepRequired: whether the campaign (its first workspace, the one this
// server is for) requires two-step sign-in for its desk roles
// (settings.twoStepRequired, lib/twostep.js) — said, as ownOrigin is, only
// to a caller who asked at this server's own address (the control centre);
// null when there is no campaign yet or the database can't say.
// books: the nightly check of the books (lib/bookcheck.js), said the same
// way: 'ok', 'broken' (any campaign here whose newest check failed), or null
// before the first check. Never which entry, never anything about people.
// bootstrap and adopted: said, the same way, only to a caller who asked at
// this server's own address. bootstrap: how its first set-up may come
// (lib/setup.js bootstrapMode: signed, secret or off; the control centre
// gives a ready server out only while it says signed). adopted: the names
// of the settings this server took from its own database (lib/adopted.js),
// never their values.
// heldKeys: only on staging or the demo, and only when a payment key that
// isn't a test key is set there: its setting's name, never its value. The
// key is not used (lib/sandbox.js), and the staging check fails on it.
// demo: only on the demo asked to give every visitor a sample of their own
// (DEMO_SANDBOXES=on; lib/demoguard.js demoState): whether the lock that
// keeps anything from leaving is on. The demo as it is today says nothing new.
const publicAddress = () => {
  const raw = configuredUrl();
  try { return raw && /^https?:$/.test(new URL(raw).protocol) ? raw : null; } catch { return null; }
};
// This server's own address (the audience a sign-in token names) is said
// only to a caller who asked at it: the control centre asks at the Render
// address it saved, and checks the answer is that address. Anyone else (the
// public address, any other name) is not told the machine's .onrender.com
// address, which Render can never change.
const askedAtOwn = (c) => {
  const own = ownOrigin();
  if (!own) return null;
  try { return new URL(c.req.url).host.toLowerCase() === new URL(own).host ? own : null; } catch { return null; }
};
const twoStepRequiredHere = async (db) => {
  const row = (await db.query('select settings from workspaces order by created_at limit 1')).rows[0];
  if (!row) return null;
  const settings = typeof row.settings === 'string' ? JSON.parse(row.settings) : (row.settings || {});
  return settings.twoStepRequired === true;
};
// frontChat: only where its switch is on (FRONT_CHAT=on), the front page's
// chat (routes/frontchat.js): "on", or "off" and the one word why (key,
// model, environment, locked). Never a key or a model's name.
const frontChatAsked = () => String(process.env.FRONT_CHAT || '').trim().toLowerCase() === 'on';
const frontChatSays = () => { const s = chatState(); return s.on ? 'on' : `off: ${s.why}`; };
app.get('/api/health', async (c) => {
  const database = await dbReachable();
  const db = database ? await getDb().catch(() => null) : null;
  const instance = db ? await instanceOf(db).catch(() => null) : null;
  const open = db ? await setupOpen(db).catch(() => null) : null;
  const made = db ? await noWorkspace(db).then((none) => !none, () => null) : null;
  const own = askedAtOwn(c);
  const twoStep = own && db ? await twoStepRequiredHere(db).catch(() => null) : null;
  const books = own && db ? await booksState(db).catch(() => null) : null;
  return c.json({
    ok: database, database: database ? 'ok' : 'not reachable', service: 'base.win', env: envName(), organization: orgName(), brand: brandKey(), commit: RUNNING.commit, sha: RUNNING.sha, startedAt: RUNNING.startedAt, release: currentVersion().release?.id ?? null, build: currentBuild(), tzdataCurrent: !staleTimeZoneData(),
    ownOrigin: own, instance, address: publicAddress(), entry: entryReadiness(),
    platformKids: parseKeys().map((k) => k.kid), setupOpen: open, campaignMade: made, doorKey: doorKeySet(), store: storeOf(db),
    ...(own ? { twoStepRequired: twoStep, books, bootstrap: bootstrapMode(), adopted: adoptedNames() } : {}),
    ...(heldKeys().length ? { heldKeys: heldKeys() } : {}),
    ...(sandboxesAsked() ? { demo: demoState() } : {}),
    ...(frontChatAsked() ? { frontChat: frontChatSays() } : {}),
  }, database ? 200 : 503);
});
// The version line at the foot of every screen: public, no database (routes/version.js).
app.route('/api/version', versionRoutes);
app.route('/api/auth', authRoutes);
app.route('/api/demo', demoRoutes); // the demo's own doors; "not found" on every other server (routes/demo.js)
app.route('/api/front-chat', frontChatRoutes); // the front page's chat; GET says { on: false } while it is off (routes/frontchat.js)
app.route('/api/ops', bootstrapRoutes); // a new client's first campaign, from the sign-up service (BOOTSTRAP_SECRET) or signed by the control centre (BOOTSTRAP_FROM=platform); "not found" without either (routes/bootstrap.js)
app.route('/', publicRoutes); // /u, /bu — no auth
for (const e of EXTENSIONS) if (e.publicRoutes) app.route('/', e.publicRoutes);
app.route('/api', apiRoutes);

// Static web build (SPA fallback to index.html for URL routing). Resolved
// from this file, not the working directory, so any launch location works.
const WEB_ROOT = relative(process.cwd(), fileURLToPath(new URL('../web/dist', import.meta.url))) || '.';
// The shared demo: a signed-out visitor's first page goes straight to the
// demo's door, so the app never asks /api/auth/me signed out (lib/demodoor.js).
app.use('*', demoDoorFirst);
app.route('/', presetRoutes); // a preset's own files at the app's addresses (its icons), only under its brand
app.use('*', brandPages); // the app's page and manifest wear this deployment's look (lib/brand.js)
app.use('*', serveStatic({ root: WEB_ROOT }));
// A build file that isn't there (an older build's, asked for by a page left
// open across a deploy) is missing — 404, never the app's page under a .js
// name: a browser refuses that as a script and the screen stayed blank.
app.get('/assets/*', (c) => c.text('Not found', 404, { 'Cache-Control': 'no-store' }));
// Under a client's path (BASE_PATH, lib/mount.js) an address that isn't the
// app's — /join/…, an old /login — goes to the volunteers' app at /field.
app.get('*', async (c, next) => appRedirect(c) || next());
app.get('*', serveStatic({ root: WEB_ROOT, path: 'index.html' }));

// Said loudly in the log when the server starts (it still starts): settings
// that leave a hosted server half set up. One line each.
//   - production with no BASE_PUBLIC_URL: nothing it sends can link back;
//   - on Render, a BASE_ENV that is not "production", "staging" or "demo"
//     (unset, or misspelled): what it is treated as (lib/envname.js);
//   - no BASE_BRAND on a server named as a preset's campaign: it is
//     given that preset because of its name (lib/preset.js brandNote);
//   - a BASE_SITE_DOMAIN that isn't taken, and the unsubscribe sync
//     still pointed at the website once base.win serves it;
//   - DEMO_SANDBOXES on a server that is not the demo: it is not read.
export const bootNotes = (env = process.env) => {
  const out = [];
  const brand = brandNote(env);
  if (brand) out.push(brand);
  const typed = String(setting('BASE_ENV', env) || '').trim();
  const name = envName(env);
  if (env.RENDER && typed !== name) {
    out.push(`base.win: WARNING — BASE_ENV is ${typed ? `“${typed}”, which is not “production”, “staging” or “demo”` : 'not set'}: this server is treated as ${name}`
      + ' (the demo sign-in, the sample campaign and its reset stay off). Set BASE_ENV to production, staging or demo: Render → this service → Environment.');
  }
  // DEMO_SANDBOXES is the demo's alone (lib/demoguard.js): anywhere else it does nothing.
  if (String(env.DEMO_SANDBOXES || '').trim() && name !== 'demo') {
    out.push(`base.win: WARNING — DEMO_SANDBOXES is set on a server that is not the demo (this one is ${name}): it is not read, and nothing changes. Take it away: Render → this service → Environment.`);
  }
  // The website's own domain (BASE_SITE_DOMAIN): one that isn't a
  // domain, or is where the app answers, is not taken (SITE.md).
  const domain = siteDomainState(env);
  if (domain.problem === 'not-domain') out.push(`base.win: WARNING — BASE_SITE_DOMAIN is “${domain.raw}”, which isn’t a domain (like yourcampaign.ca): the website stays at /site/.`);
  if (domain.problem === 'app') out.push(`base.win: WARNING — BASE_SITE_DOMAIN is ${domain.raw}, where the app itself answers, so it is not taken: the website stays at /site/. Set it to the website’s own domain (like yourcampaign.ca).`);
  // The unsubscribe sync still pointed at the website once base.win serves it.
  let synced = '';
  try { synced = new URL(String(setting('BASE_WEBSITE_URL', env) || '').trim()).hostname.toLowerCase().replace(/\.+$/, ''); } catch { /* not set */ }
  if (synced && siteEnvHosts(env).includes(synced)) {
    out.push(`base.win: WARNING — BASE_WEBSITE_URL is ${synced}, this campaign’s own website, now on base.win: nothing is sent there. Take both settings away (BASE_WEBSITE_URL, BASE_WEBSITE_KEY): Render → this service → Environment.`);
  }
  // Google Analytics (lib/ga.js): base.win's own CRM only. Set but not read.
  const tag = String(env.APP_GA_ID || '').trim();
  if (tag && !GA_ID_RE.test(tag)) out.push(`base.win: WARNING — APP_GA_ID is “${tag}”, which isn’t a Google tag id (like G-ABC123XYZ): Google Analytics stays off.`);
  else if (tag && name !== 'production' && name !== 'local') out.push(`base.win: WARNING — APP_GA_ID is set on ${name}: it is not read here, and Google Analytics stays off. Take it away: Render → this service → Environment.`);
  if (name === 'production' && !String(setting('BASE_PUBLIC_URL', env) || '').trim()) {
    out.push('base.win: WARNING — BASE_PUBLIC_URL is not set on a production server: emails can’t link back here (password resets, shift reminders) and Sign in with Google stays off.'
      + ' Set it to the campaign’s public address, https://<name>.base.win.');
  }
  return out;
};

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  // On Render with no database address: say why and stop, before anything
  // answers a request (db/client.js).
  const refused = storeRefusal();
  if (refused) {
    console.error(refused);
    process.exit(1);
  }
  // The settings this server keeps in its own database (lib/adopted.js): a
  // new organization's address, name, place and rules, saved by its signed
  // set-up (routes/bootstrap.js). Taken before the start-up notes below read
  // them, and before the first request; Render's own settings win, and each
  // one that does is named in the log. A server with none saved, as every
  // other one is, changes nothing. A database not answering yet is asked
  // again every 10 s until it does. Names only, never a value.
  const adoptAtStart = () => getDb().then((db) => adoptSaved(db)).then(
    ({ adopted, render }) => {
      if (adopted.length) console.log(`base.win: settings kept in this server's database, in use: ${adopted.join(', ')}`);
      if (render.length) console.warn(`base.win: Render's own value is used for ${render.join(', ')}, not the one kept in this server's database`);
    },
    (e) => {
      console.error(`base.win: the settings kept in this server's database can't be read yet (${String(e?.message || e).split('\n')[0].slice(0, 200)}); trying again in 10 s`);
      setTimeout(adoptAtStart, 10_000).unref?.();
    },
  );
  await adoptAtStart();
  // A ready server (BOOTSTRAP_FROM=platform) reads them again every minute,
  // so a set-up that landed on the process this one replaced is taken here
  // too (lib/adopted.js keepAdopting). Nowhere else.
  if (bootstrapMode() === 'signed') keepAdopting(getDb);
  for (const note of bootNotes()) console.warn(note);
  // The demo, where every visitor has a private sample of their own
  // (BASE_ENV=demo with DEMO_SANDBOXES=on; lib/demoguard.js): the database
  // must be the demo's own and no setting may send or connect to the
  // outside, or the server says why in one line and stops, before anything
  // answers a request. From here on its calls to the outside are refused.
  // On every other server this looks at nothing and changes nothing.
  if (sandboxesAsked()) {
    const notDemo = await getDb().then((db) => lockDemo(db), (e) => `base.win: not starting — this server is set as the demo with a private sample for every visitor (BASE_ENV=demo, DEMO_SANDBOXES=on), but its database is not reachable (${String(e?.message || e).split('\n')[0].slice(0, 200)}). To fix: check DATABASE_URL, then deploy again.`);
    if (notDemo) {
      console.error(notDemo);
      process.exit(1);
    }
    console.log('base.win: the demo, a private sample for every visitor — locked: nothing is sent, and no outside service is called');
    // The demo's own tables (demo/schema.js), then its sweep: samples whose
    // 24 hours are up are deleted now and every ten minutes, and a few are
    // kept ready ahead of visitors (demo/sweep.js). Neither runs anywhere else.
    const demoDb = await getDb();
    await demoSchema(demoDb);
    // Switched on from the demo as it was: the one shared sample it showed
    // is left in the database as it is, and never shown to a visitor
    // (lib/demoguard.js sharedSampleIn, lib/demogate.js). Nothing is deleted
    // at the start.
    startSweep(demoDb);
    // Each call to the outside that the lock refused is one more in the day's
    // counts: how many, never where to.
    onEgressRefused(() => { countDemo(demoDb, {}, 'egress'); });
  }
  const port = Number(process.env.PORT) || 3200;
  // BASE_PATH=/imaginesurrey: this Ground answers under base.win/imaginesurrey
  // (lib/mount.js); unset, at the site's root.
  const base = basePath();
  const server = serve({ fetch: mountAt(app, base), port }, () => {
    console.log(`base.win on :${port}${base ? ` at ${base}` : ''}`);
  });
  // Staging's sample campaign, made once on an empty database, then its
  // shifts kept ahead, now and every hour (lib/samplecampaign.js). Neither
  // does anything on a client's server.
  // Where every visitor has a sample of their own there is no shared sample
  // to make or keep ahead.
  if (!sandboxesAsked()) seedSample(app).catch((e) => console.error('sample:', e)).finally(() => startSampleShifts());
  // The front page's chat: on, or off and why (routes/frontchat.js).
  if (frontChatAsked()) console.log(`base.win: the front page chat is ${frontChatSays()}`);
  const tz = staleTimeZoneData();
  if (tz) console.warn(`base.win: ${tz}`);
  const moved = clockNote();
  if (moved) console.warn(`base.win: ${moved}`);
  // Behind the base.win door without its key, everyone who comes through
  // the door is the door's one address to the limits per address.
  if (base && !doorKeySet()) {
    console.warn('base.win: under base.win (BASE_PATH) but BASE_DOOR_KEY is not set (32+ characters, the same as the door’s) — everyone who comes through the door counts as one address for sign-in tries and the website’s forms');
  }
  // Background jobs (ladder steps, A/B winners). BASE_JOBS=off disables.
  if (setting('BASE_JOBS') !== 'off') {
    // A database still starting (or restarting) is tried again, not a crash.
    const startJobs = () => getDb().then(
      (db) => { startUsageFlush(db); loadSwitches(db).catch(() => {}); return startJobRunner(db, { everyMs: Number(setting('BASE_JOBS_EVERY_MS')) || 30_000 }); },
      (e) => { console.error(`database not reachable yet (${e.message}); trying again in 10 s`); setTimeout(startJobs, 10_000).unref?.(); },
    );
    startJobs();
  }
  // Each door's parts (lib/doors.js): worked out after every write that
  // touches an address, and swept in the background until none is left.
  const startDoors = () => getDb().then(
    (db) => startDoorSweeper(db),
    () => { setTimeout(startDoors, 10_000).unref?.(); },
  );
  startDoors();
  // The nightly check of the books (lib/bookcheck.js): hourly, it replays
  // any campaign's event log not checked for a day. BASE_BOOKCHECK=off stops it.
  if (setting('BASE_BOOKCHECK') !== 'off') {
    const startBooks = () => getDb().then(
      (db) => startBookCheck(db),
      () => { setTimeout(startBooks, 10_000).unref?.(); },
    );
    startBooks();
  }
  // Today's Google counts (lib/gusage.js), read back from the database.
  getDb().then(() => startUsage(), () => {});
  // Website numbers (ext/insights): what was counted goes to the table every minute.
  startInsights();
  // Deploys send SIGTERM: stop accepting requests, then close the database so
  // the embedded store flushes cleanly.
  const shutdown = async (sig) => {
    console.log(`${sig}: shutting down`);
    server.close();
    stopJobRunner();
    stopDoorSweeper();
    stopBookCheck();
    await flushUsage().catch(() => {});
    stopInsights();
    await flushInsights().catch(() => {});
    try { await (await getDb()).close(); } catch { /* already closed */ }
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
