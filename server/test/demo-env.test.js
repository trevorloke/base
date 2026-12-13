// BASE_ENV=demo: the public demo's own environment (demo.base.win,
// render.yaml's base-win-demo). It holds the made-up sample campaign and
// nothing of a client's, like staging, so everything that is on for staging
// by name is on for it by name, and stays off on production:
//   · the sample campaign is made (lib/samplecampaign.js), and its by-hand
//     reset word works;
//   · the sites named may frame it and /api/auth/demo signs a visitor in
//     with no password (lib/demo.js: staging and demo by name, nowhere else,
//     not even a developer's machine);
//   · it is never worked out to a client's brand, its website is not for
//     search engines, and it never sends to a campaign's own website.
// It says "demo" at /api/health and to the app, which shows the Staging
// badge for "staging" only: the demo wears "Demo · made-up data" instead, on
// every screen and on the sample's website (e2e-demo-env.mjs looks in a browser).
// The server is set as render.yaml's base-win-demo block sets it, with
// BASE_ENV as it will be once this code is promoted.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serviceBlock } from './sample-prints.js';
import { OLD_SETTINGS } from '../../shared/old-names.js';

// The shared sample (the demo before private samples): DEMO_SANDBOXES aside.
const BLOCK = { ...serviceBlock('base-win-demo'), BASE_ENV: 'demo' };
delete BLOCK.NODE_ENV;
delete BLOCK.DEMO_SANDBOXES;
Object.assign(process.env, BLOCK);
const { freshDb, Client } = await import('./helpers.js');
const { app, bootNotes } = await import('../index.js');
const { bootstrap } = await import('../db/schema.js');
const { envName, orgOut, ENV_NAMES, SAMPLE_ENVS, onSampleEnv } = await import('../lib/org.js');
const { frameHosts, demoEmail } = await import('../lib/demo.js');
const { seedSample, sampleWanted } = await import('../lib/samplecampaign.js');
const { brandKey, brandNote } = await import('../lib/preset.js');
const { websiteState } = await import('../ext/intake/website.js');
const { whyOff, websiteService } = await import('../ext/intake/service.js');
const { RIBBON } = await import('../demo/private.js');

const DEMO = BLOCK.BASE_DEMO_EMAIL;
const KEYS = ['BASE_ENV', 'NODE_ENV', 'RENDER', 'BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'BASE_DEMO_EMAIL', 'BASE_FRAME_HOSTS', 'BASE_OPEN_SIGNUP', 'BASE_BRAND',
  'BASE_ORG_NAME', 'BASE_WEBSITE_URL', 'BASE_WEBSITE_KEY'];
let kept; let db;
const wipe = async () => {
  await db.query('drop schema public cascade');
  await db.query('create schema public');
  await db.query('drop schema if exists sample_meta cascade');
  await bootstrap(db);
};
beforeEach(async () => {
  kept = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  for (const k of KEYS) if (BLOCK[k] !== undefined) process.env[k] = BLOCK[k];
  db = await freshDb();
  await wipe();
});
afterEach(() => { for (const k of KEYS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; } });
const count = async (table) => Number((await db.query(`select count(*) as n from ${table}`)).rows[0].n);
const quiet = () => {};
// A campaign made by a first sign-up (a sample server takes none: the
// sample setting is put back after).
const signUp = async (email) => {
  const wanted = process.env.BASE_SAMPLE;
  delete process.env.BASE_SAMPLE;
  process.env.BASE_OPEN_SIGNUP = '1';
  const c = new Client();
  const r = await c.signup({ email });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  delete process.env.BASE_OPEN_SIGNUP;
  if (wanted !== undefined) process.env.BASE_SAMPLE = wanted;
  return c;
};
const N = 8;
const FRAMED = "frame-ancestors 'self' https://base.win https://www.base.win";

test('render.yaml’s demo block is the sample’s settings: the demo account, the sites that frame it, the sample', () => {
  assert.equal(DEMO, 'demo@base.win');
  assert.equal(BLOCK.BASE_SAMPLE, 'vancouver');
  assert.equal(BLOCK.BASE_FRAME_HOSTS, 'https://base.win,https://www.base.win');
  assert.equal(BLOCK.BASE_BRAND, 'base');
});

test('the names: production, staging and demo, read exactly; staging and demo are the two that hold the sample', () => {
  assert.deepEqual(ENV_NAMES, ['production', 'staging', 'demo']);
  assert.deepEqual(SAMPLE_ENVS, ['staging', 'demo']);
  assert.equal(envName(), 'demo');
  assert.equal(onSampleEnv(), true);
  for (const [typed, name, sample] of [['demo', 'demo', true], [' demo ', 'demo', true], ['staging', 'staging', true], ['production', 'production', false]]) {
    assert.equal(envName({ BASE_ENV: typed, NODE_ENV: 'production' }), name, JSON.stringify(typed));
    assert.equal(onSampleEnv({ BASE_ENV: typed, NODE_ENV: 'production' }), sample, JSON.stringify(typed));
  }
  // Under its older name too (shared/old-names.js).
  assert.equal(envName({ [OLD_SETTINGS.BASE_ENV]: 'demo', RENDER: 'true' }), 'demo');
  // Nothing else is forgiven: a hosted server is production, a developer's machine local, and neither holds the sample.
  for (const typed of ['Demo', 'DEMO', 'demo-2', 'demos', 'the demo', 'public']) {
    assert.equal(envName({ BASE_ENV: typed, RENDER: 'true' }), 'production', typed);
    assert.equal(onSampleEnv({ BASE_ENV: typed, RENDER: 'true' }), false, typed);
    assert.equal(envName({ BASE_ENV: typed }), 'local', typed);
    assert.equal(onSampleEnv({ BASE_ENV: typed }), false, typed);
  }
});

test('on demo the sample is made, and the server says demo at /api/health and to the app', async () => {
  assert.equal(sampleWanted(), true);
  const made = await seedSample(app, quiet, N);
  assert.equal(made.people, N);
  assert.equal(await count('workspaces'), 1);
  assert.equal(await count('persons'), N);
  const ws = (await db.query('select name from workspaces')).rows[0];
  assert.equal(ws.name, BLOCK.BASE_ORG_NAME);
  const health = await (await app.request('/api/health')).json();
  assert.equal(health.env, 'demo');
  assert.equal(orgOut().env, 'demo');
  const setup = await (await app.request('/api/auth/setup')).json();
  assert.equal(setup.org.env, 'demo', 'the app is told demo, so it shows no Staging badge');
  assert.equal(setup.demo, true);
  assert.equal(setup.open, false, 'no first-run set-up is offered');
  // The same start again makes nothing new.
  assert.equal(await seedSample(app, quiet, N), null);
  assert.equal(await count('persons'), N);
});

test('on demo the sign-in with no password works, as the sample’s manager, and the sites named may frame it', async () => {
  await seedSample(app, quiet, N);
  const r = await app.request('/api/auth/demo');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/admin/people/connected?from=door', 'the demo opens on the desk’s who knows whom, as every private sample does');
  assert.equal(r.headers.get('x-frame-options'), null);
  assert.equal(r.headers.get('content-security-policy'), FRAMED);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const who = await (await app.request('/api/auth/me', { headers: { cookie } })).json();
  assert.equal(who.user.email, DEMO);
  assert.equal(who.role, 'manager');
  assert.equal(who.org.env, 'demo');
  assert.deepEqual(frameHosts(), ['https://base.win', 'https://www.base.win']);
  assert.equal(demoEmail(), DEMO);
  // Nobody else signs up on the demo's server.
  const stranger = await new Client().signup({ email: 'stranger@example.org' });
  assert.equal(stranger.status, 403);
  assert.equal(stranger.json.error, 'The demo is not open for sign-up.');
});

// A first visit to the shared demo goes straight through the door, so the
// app never asks /api/auth/me signed out (a 401 in the visitor's console).
const PAGE = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
test('on demo a signed-out visitor’s first page goes straight to the door; nothing else does, and it never loops', async () => {
  await seedSample(app, quiet, N);
  for (const path of ['/', '/admin/', '/people/12', '/admin/money']) {
    const r = await app.request(path, { headers: PAGE });
    assert.equal(r.status, 302, path);
    assert.equal(r.headers.get('location'), '/api/auth/demo', path);
    assert.equal(r.headers.get('cache-control'), 'no-store', path);
  }
  // The door, then the desk with its mark: served as it is, never back to the door.
  const door = await app.request('/api/auth/demo', { headers: PAGE });
  const landed = new URL(door.headers.get('location'), 'http://x');
  assert.equal(`${landed.pathname}${landed.search}`, '/admin/people/connected?from=door');
  assert.notEqual((await app.request('/admin/people/connected?from=door', { headers: PAGE })).status, 302, 'a browser that keeps no cookie is not sent round again');
  // Signed in: the app as it is.
  const cookie = door.headers.get('set-cookie').split(';')[0];
  assert.notEqual((await app.request('/admin/', { headers: { ...PAGE, cookie } })).status, 302);
  // The sign-in pages and the chooser keep their own way in; files, the API
  // and the sample's website are never sent to the door; nor is anything
  // that is not a page asked by a browser.
  for (const path of ['/login', '/login?stay=1', '/admin/login', '/signup', '/forgot', '/reset', '/join/abc', '/try', '/assets/x.js', '/favicon.ico', '/manifest.webmanifest', '/site/', '/api/auth/me']) {
    const r = await app.request(path, { headers: PAGE });
    assert.ok(!(r.status === 302 && r.headers.get('location') === '/api/auth/demo'), path);
  }
  assert.notEqual((await app.request('/', { headers: { accept: 'application/json' } })).status, 302);
  assert.notEqual((await app.request('/', { method: 'HEAD', headers: PAGE })).status, 302);
});

test('staging sets the demo account too, but its first page is never sent to the demo’s door, and its door lands as before', async () => {
  await seedSample(app, quiet, N);
  process.env.BASE_ENV = 'staging';
  for (const path of ['/', '/admin/', '/people/12']) {
    const r = await app.request(path, { headers: PAGE });
    assert.ok(!(r.status === 302 && r.headers.get('location') === '/api/auth/demo'), path);
  }
  const door = await app.request('/api/auth/demo');
  assert.equal(door.status, 302);
  assert.equal(door.headers.get('location'), '/', 'staging keeps the field app’s start');
  // Production, with the same settings: no door at all.
  process.env.BASE_ENV = 'production';
  assert.notEqual((await app.request('/', { headers: PAGE })).status, 302);
});

test('on demo the reset word starts the sample over, once', async () => {
  await seedSample(app, quiet, N);
  await db.query("update persons set first_name = 'Typed by a visitor'");
  process.env.BASE_SAMPLE_RESET = 'fresh-demo-1';
  const lines = [];
  const made = await seedSample(app, (l) => lines.push(l), N);
  assert.equal(made.people, N);
  assert.ok(lines.some((l) => /a new reset word/.test(l)), lines.join('\n'));
  assert.equal(Number((await db.query("select count(*) as n from persons where first_name = 'Typed by a visitor'")).rows[0].n), 0);
  assert.equal(await seedSample(app, quiet, N), null, 'the same word again does nothing');
});

test('the same settings on production: no sample, no reset, no sign-in without a password, nobody may frame it', async () => {
  // A campaign with a person in it: what a reset word would drop.
  const mgr = await signUp(DEMO);
  await mgr.createPerson('Real Person');
  process.env.BASE_SAMPLE_RESET = 'a-word-this-database-has-not-seen';
  for (const [where, set] of [
    ['BASE_ENV=production', () => { process.env.BASE_ENV = 'production'; }],
    ['BASE_ENV misspelled on Render', () => { process.env.BASE_ENV = 'Demo'; process.env.RENDER = 'true'; }],
    ['BASE_ENV unset under the Dockerfile', () => { delete process.env.BASE_ENV; process.env.NODE_ENV = 'production'; }],
  ]) {
    set();
    assert.equal(envName(), 'production', where);
    assert.equal(sampleWanted(), false, where);
    assert.equal(await seedSample(app, quiet, N), null, `${where}: no sample`);
    assert.equal(await count('workspaces'), 1, `${where}: nothing dropped`);
    assert.equal(await count('persons'), 1, where);
    const r = await app.request('/api/auth/demo');
    assert.equal(r.status, 404, `${where}: no sign-in without a password`);
    const h = await app.request('/api/health');
    assert.equal(h.headers.get('x-frame-options'), 'DENY', `${where}: nobody may frame it`);
    assert.equal(h.headers.get('content-security-policy'), null, where);
    assert.deepEqual(frameHosts(), [], where);
    assert.equal(demoEmail(), '', where);
    assert.equal('demo' in (await (await app.request('/api/auth/setup')).json()), false, where);
    delete process.env.RENDER;
    delete process.env.NODE_ENV;
  }
});

test('the demo’s frame and its sign-in are an allow-list: staging and demo by name, and nowhere else', async () => {
  await signUp(DEMO);
  delete process.env.BASE_SAMPLE;
  const door = async () => (await app.request('/api/auth/demo')).status;
  for (const typed of SAMPLE_ENVS) {
    process.env.BASE_ENV = typed;
    assert.deepEqual(frameHosts(), ['https://base.win', 'https://www.base.win'], typed);
    assert.equal(demoEmail(), DEMO, typed);
    assert.equal(await door(), 302, typed);
    assert.equal((await app.request('/api/health')).headers.get('content-security-policy'), FRAMED, typed);
  }
  // A developer's machine ("local": not hosted, no name or one that is not a name) is not on the list.
  for (const typed of [undefined, 'dev', 'local', 'Staging', 'test']) {
    if (typed === undefined) delete process.env.BASE_ENV; else process.env.BASE_ENV = typed;
    assert.equal(envName(), 'local', String(typed));
    assert.deepEqual(frameHosts(), [], String(typed));
    assert.equal(demoEmail(), '', String(typed));
    assert.equal(await door(), 404, String(typed));
    assert.equal((await app.request('/api/health')).headers.get('x-frame-options'), 'DENY', String(typed));
  }
});

test('demo is never worked out to a client’s brand, and a name that is not one is said in the log with all three', () => {
  assert.equal(brandKey({ BASE_ENV: 'demo', BASE_ORG_NAME: 'Imagine Surrey' }), 'base');
  assert.equal(brandNote({ BASE_ENV: 'demo', BASE_ORG_NAME: 'Imagine Surrey' }), null);
  assert.equal(brandKey({ BASE_ENV: 'production', BASE_ORG_NAME: 'Imagine Surrey' }), 'imagine-surrey', 'a client’s server still is');
  // The start-up lines: demo is a name, and needs no public address to start (like staging).
  assert.deepEqual(bootNotes({ RENDER: 'true', BASE_ENV: 'demo' }), []);
  assert.deepEqual(bootNotes({ RENDER: 'true', BASE_ENV: 'staging' }), []);
  const said = bootNotes({ RENDER: 'true', BASE_ENV: 'Demo', BASE_PUBLIC_URL: 'https://example.base.win' });
  assert.equal(said.length, 1);
  assert.match(said[0], /BASE_ENV is “Demo”, which is not “production”, “staging” or “demo”/);
  assert.match(said[0], /treated as production/);
  assert.match(said[0], /Set BASE_ENV to production, staging or demo/);
});

test('demo never sends to a campaign’s own website, and says so in its own words', () => {
  process.env.BASE_WEBSITE_URL = 'https://www.example.org';
  process.env.BASE_WEBSITE_KEY = 'k'.repeat(40);
  const s = websiteState();
  assert.equal(s.on, false);
  assert.equal(s.problem, 'demo');
  assert.equal(whyOff(s), 'Off on the demo: nothing is ever sent from here.');
  // Settings → Services: nothing to set and nothing to check, on either.
  const card = websiteService();
  assert.deepEqual(card.missing, [], 'the demo’s card asks for no setting');
  assert.equal(card.checkable, false);
  assert.equal(card.detail, 'Off on the demo: nothing is ever sent from here.');
  process.env.BASE_ENV = 'staging';
  assert.equal(websiteState().problem, 'staging');
  assert.equal(whyOff(), 'Off on staging: nothing is ever sent from here.');
  assert.deepEqual([websiteService().missing, websiteService().checkable], [[], false]);
});

// The badge (web/src): "Staging" is said for staging by name only, in the
// shell and on the signed-out pages. e2e-demo-env.mjs looks at the screens.
test('the web app says Staging for env "staging" only, and "Demo · made-up data" for the demo, never both', async () => {
  const read = (p) => readFileSync(new URL(`../../web/src/${p}`, import.meta.url), 'utf8');
  const { default: words } = await import('../../shared/i18n/en/demo.js');
  assert.equal(words['demo.label'], 'Demo · made-up data');
  const shell = read('Shell.jsx');
  const badges = shell.split('\n').filter((l) => l.includes('env-badge'));
  assert.equal(badges.length, 2);
  // Staging's badge beside base.win; the demo's label in base.win's place (one line, as tall as staging's).
  assert.ok(badges.some((l) => /\{me\.org\?\.env === 'staging' && <span className="env-badge">Staging<\/span>\}/.test(l)), 'the Staging badge, by name only');
  assert.match(shell, /\{me\.org\?\.env !== 'staging' && demoServer\(who\)\s*\? <span className="env-badge env-badge--demo">\{demoT\('demo\.label'\)\}<\/span>\s*: <span className="brand-name">base\.win<\/span>\}/);
  const auth = read('components/AuthPage.jsx');
  assert.match(auth, /\{staging && <span className="env-badge">Staging<\/span>\}/);
  assert.match(auth, /\{demo && !staging && <span className="env-badge env-badge--demo">\{demoT\('demo\.label'\)\}<\/span>\}/);
  for (const page of ['Login', 'Signup', 'Forgot', 'Reset']) {
    assert.match(read(`pages/${page}.jsx`), /staging: setup\.data\?\.org\?\.env === 'staging', demo: setup\.data\?\.org\?\.env === 'demo'/, page);
  }
  // The chooser at /try, the first screen with private samples, wears the same label.
  assert.match(read('pages/DemoStart.jsx'), /\{parts\.demo && \(\s*<>\s*\{\/\*[^*]*\*\/\}\s*<span className="env-badge env-badge--demo">\{t\('demo\.label'\)\}<\/span>\s*<h1>/);
  // No other screen draws a badge.
  const all = ['Shell.jsx', 'components/AuthPage.jsx', ...['Login', 'Signup', 'Forgot', 'Reset'].map((p) => `pages/${p}.jsx`)].map(read).join('\n');
  assert.equal(all.split('env-badge').length - 1, 6);
});

test('on demo the sample website says it is the demo on every page; staging’s does not', async () => {
  await seedSample(app, quiet, N);
  // The shared demo's website opens only to a visitor signed in through its door (demo/private.js).
  const door = await app.request('/api/auth/demo');
  const cookie = door.headers.get('set-cookie').split(';')[0];
  const page = await app.request('/site/', { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes(RIBBON), 'the line at the top');
  assert.match(html, /<body[^>]*><div role="note"[^>]*>Demo · made-up data/, 'first in the page');
  assert.ok(!/Staging/.test(html));
  process.env.BASE_ENV = 'staging';
  const staging = await (await app.request('/site/')).text();
  assert.ok(!staging.includes(RIBBON), 'staging wears its own badge in the app, nothing on the site');
});

// Settings → Services and Today's "Needs you" on the demo: no setting's
// name, no hosting, no database, and nobody asked to connect email; one
// line says connections are off in the demo.
test('on demo Settings → Services names no setting, hosting or database, and says in one line that connections are off', async () => {
  await seedSample(app, quiet, N);
  const door = await app.request('/api/auth/demo');
  const cookie = door.headers.get('set-cookie').split(';')[0];
  const res = await app.request('/api/connections', { headers: { cookie } });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { demo: true, services: [], inbound: [], publicUrl: null });
  for (const word of ['DATABASE_URL', 'Render', 'RESEND', 'TWILIO', 'Environment', 'onrender']) assert.ok(!text.includes(word), word);
  const check = await app.request('/api/connections/check', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'email' }) });
  assert.equal(check.status, 404, 'nothing to check on the demo');
  // Staging, the same sample: the full list, as before.
  process.env.BASE_ENV = 'staging';
  const staging = await (await app.request('/api/connections', { headers: { cookie } })).json();
  assert.ok(staging.services.length > 5);
  assert.equal(staging.demo, undefined);
  // The screens: the one line, from the demo's words; Today asks nobody on the demo to connect email.
  const { default: words } = await import('../../shared/i18n/en/demo.js');
  assert.match(words['demo.services.off'], /^Connections are off in the demo/);
  const read = (p) => readFileSync(new URL(`../../web/src/${p}`, import.meta.url), 'utf8');
  assert.match(read('components/Services.jsx'), /if \(q\.data\?\.demo\) return <div className="sv2"><p className="sv2-lead">\{demoT\('demo\.services\.off'\)\}<\/p><\/div>;/);
  const today = read('pages/Today.jsx');
  assert.match(today, /const connectEmail = emailOff && !demoServer\(me\);/);
  assert.match(today, /\{demoOff && <li className="today-need">.*demoT\('demo\.services\.offShort'\)/);
});

// Online giving on the demo: not connected, said plainly, and no checkout,
// whatever keys are set.
test('on demo the sample website’s Donate page and the desk say online giving is not connected here, and nothing can be paid', async () => {
  await seedSample(app, quiet, N);
  process.env.STRIPE_SECRET_KEY = 'sk_test_made_up_for_the_test';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_made_up_for_the_test';
  try {
    const door = await app.request('/api/auth/demo');
    const cookie = door.headers.get('set-cookie').split(';')[0];
    const donate = await (await app.request('/site/donate', { headers: { cookie } })).text();
    assert.match(donate, /This is the base\.win demo: online giving is not connected here\./);
    assert.match(donate, /Nothing can be paid on this sample website\./);
    assert.ok(!donate.includes('api/forms/donate'), 'no form that pays');
    const tried = await app.request('/site/api/forms/donate', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ amount_cents: 2500, name: 'Made Up', email: 'made-up@example.org' }) });
    assert.notEqual(tried.status, 200);
    assert.ok(!/checkout\.stripe\.com/.test(await tried.text()), 'no checkout');
    const pay = await (await app.request('/api/payments', { headers: { cookie } })).json();
    assert.equal(pay.stripe.ready, false);
    assert.equal(pay.stripe.demo, true);
    const site = await (await app.request('/api/site', { headers: { cookie } })).json();
    assert.equal(site.payments.ready, false);
    assert.equal(site.payments.demo, true);
    const { default: words } = await import('../../shared/i18n/en/demo.js');
    assert.match(words['demo.giving.note'], /^This is the demo: online giving is not connected here\./);
    // Staging with the same keys: as before, ready, and nothing about the demo.
    process.env.BASE_ENV = 'staging';
    const staging = await (await app.request('/api/payments', { headers: { cookie } })).json();
    assert.equal(staging.stripe.ready, true);
    assert.equal(staging.stripe.demo, undefined);
  } finally {
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
  }
});
