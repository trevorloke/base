// The demo where every visitor has a private sample of their own
// (BASE_ENV=demo with DEMO_SANDBOXES=on), in a browser. Demo mode never
// runs on staging, so this suite is the one place it is looked at before it
// is live; each demo lane adds its steps here (DEMO.md 4.2).
//
// What is here now: the lock and the scope (server/lib/demoguard.js,
// demoscope.js, demogate.js), and a visitor's own sample (server/demo/,
// routes/demo.js). The walk presses "Open my sample" with the app's own
// call; the chooser's page itself, the bar and the whole journey in the
// app are e2e-demo-web.mjs.
//   1. demo (PORT), started as a host starts it: /api/health says the lock
//      is on; the page a visitor gets has no Staging badge, is not wider
//      than the screen at 1440 px and at 390 px, and asks nothing of any
//      outside service. Sign-up is closed, and one sample is made ahead.
//   2. Open my sample: handed over at once from the pool; the app is told
//      the sample's own name, place and currency, and "demo"; the desk
//      opens with no badge; the volunteer's view and back; "Send a test"
//      to a web address says "Demo: not sent"; a second visitor gets a
//      sample of their own, made on the click, and neither sees the
//      other's; a sample's website answers only to its own visitor.
//   2b. Each kind on the chooser, end to end (PORT + 4): an election
//      campaign, a nonprofit or advocacy group and a fundraising campaign,
//      each picked on the chooser and opened on who knows whom (People →
//      Most connected) with names on it, the bar naming the kind; a
//      nonprofit's and a fundraising campaign's gifts with no receipt; a
//      fundraising campaign's major-gift prospects, call time, Donate page
//      and sign-up.
//   3. 24 hours on (PORT + 1, the same database, the clock moved): the
//      server's start sweeps the sample away, and its sign-in is no longer
//      one.
//   4. the same settings with a sender's key (PORT + 2): the server never
//      starts, and says why in one line that names the key and not its value.
//   5. a client's server with the demo's switch typed on it by mistake
//      (PORT + 3): nothing of the demo. No "demo" at /api/health, nobody
//      may frame it, the demo's doors are not found, a send says what it
//      always said.
//
//   npm run build  then  PORT=5710 SHOTS=/tmp/demo-sandbox node e2e-demo-sandbox.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bothNames } from './shared/old-names.js';
import { DEMO_KEYS, DEMO_MAP_KEYS } from './server/lib/demoguard.js';

const PORT = Number(process.env.PORT) || 5710;
const SHOTS = process.env.SHOTS || '/tmp/base-win-demo-sandbox';
mkdirSync(SHOTS, { recursive: true });
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The demo service's settings in this mode (DEMO.md 3.2), in memory. No
// sender's key, on purpose: with one the server does not start (step 4).
const DEMO = {
  BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', BASE_BRAND: 'base', BASE_ORG_NAME: 'Sample Organization',
  BASE_SLATES: 'council:City council,school_board:School board,main:Main campaign', BASE_FRAME_HOSTS: 'https://base.win,https://www.base.win',
  GEOCODER: 'off', DEMO_HOURS: '24', DEMO_MAX_LIVE: '300', DEMO_MAKES_PER_HOUR: '60', DEMO_POOL: '1',
  DEMO_STATS_KEY: 'made-up-for-this-walk-0123456789abcdef', // not a real key: this walk's own
};
const base = { ...process.env, BASE_DATA: 'memory', BASE_JOBS: 'off', GEOCODE_ON_SAVE: 'off' };
for (const k of ['BASE_ENV', 'DEMO_SANDBOXES', 'DEMO_POOL', 'DEMO_SAMPLE_PEOPLE', 'DEMO_STATS_KEY', 'DEMO_EGRESS', 'BASE_OPEN_SIGNUP', 'BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'BASE_DEMO_EMAIL', 'BASE_PUBLIC_URL', 'BASE_PATH', 'DATABASE_URL', 'RENDER',
  'NODE_ENV', 'BASE_CLOCK_SHIFT_MS', 'BASE_E2E', 'LADDER_WEBHOOK_API_BASE', ...DEMO_KEYS, ...DEMO_MAP_KEYS].flatMap(bothNames)) delete base[k];

const servers = [];
// → the server once it listens, or once it has stopped by itself (s.exit is then its code).
const start = (name, port, settings) => new Promise((resolve, reject) => {
  const s = { name, at: `http://127.0.0.1:${port}`, log: '', err: '', exit: null };
  s.proc = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...base, ...settings, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  s.proc.stdout.on('data', (d) => { s.log += d; });
  s.proc.stderr.on('data', (d) => { s.log += d; s.err += d; });
  servers.push(s);
  const t = setTimeout(() => reject(new Error(`the ${name} server did not start: ${s.log.slice(-400)}`)), 90_000);
  const look = setInterval(() => { if (/base\.win on :/.test(s.log)) { clearInterval(look); clearTimeout(t); resolve(s); } }, 100);
  s.proc.once('exit', (code) => { s.exit = code; clearInterval(look); clearTimeout(t); resolve(s); });
});
const stopAll = () => Promise.all(servers.map((s) => new Promise((resolve) => {
  if (s.proc.exitCode !== null) { resolve(); return; }
  s.proc.once('exit', () => resolve());
  s.proc.kill('SIGTERM');
})));
process.on('exit', () => { for (const s of servers) { try { s.proc.kill('SIGKILL'); } catch { /* gone */ } } });
const get = async (s, path) => {
  const r = await fetch(`${s.at}${path}`, { redirect: 'manual' });
  return { status: r.status, headers: r.headers, json: await r.json().catch(() => null) };
};

const browser = await launchChromium();
const errors = [];
const outside = []; // every address a page asked for that is not this machine's
const refusedByBrowser = []; // the ones the browser refused itself, by the page's policy
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const open = async (viewport, label) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: 'America/Vancouver', ...(viewport === PHONE ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  page.on('request', (r) => {
    let host = '';
    try { host = new URL(r.url()).hostname; } catch { return; }
    if (/^(data|blob|about):/.test(r.url())) return;
    if (host !== '127.0.0.1' && host !== 'localhost') outside.push(`[${label}] ${r.url().slice(0, 120)}`);
  });
  // A call the browser itself refused, because the page's own policy forbids
  // it, never left the machine: it is taken off the list, and counted.
  page.on('requestfailed', (r) => {
    if (!/BLOCKED_BY_CSP|csp/i.test(r.failure()?.errorText || '')) return;
    const at = outside.indexOf(`[${label}] ${r.url().slice(0, 120)}`);
    if (at >= 0) { outside.splice(at, 1); refusedByBrowser.push(r.url()); }
  });
  return { ctx, page };
};
// A call the app makes, from the page: same origin, with its sign-in.
const call = (page, method, path, body) => page.evaluate(async ([m, p, b]) => {
  const r = await fetch(p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [method, path, body]);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
// The Staging badge or its word; the demo's own label (.env-badge--demo, "Demo · made-up data") is not it.
const saysStaging = (page) => page.evaluate(() => /\bStaging\b/.test(document.body.innerText) || document.querySelectorAll('.env-badge:not(.env-badge--demo)').length > 0);
const saysDemo = (page) => page.evaluate(() => [...document.querySelectorAll('.env-badge--demo')].some((b) => b.textContent === 'Demo · made-up data'));
// What a visitor's sample is called, and "Open my sample" as the chooser will press it.
const SAMPLE = 'Sample Campaign';
// Where every sample opens: the desk's who knows whom (server/demo/kinds/shape.js START).
const START = '/admin/people/connected';
const openSample = async (page) => {
  const t = Date.now();
  const r = await call(page, 'POST', '/api/demo/sandbox', { kind: 'political', place: 'vancouver' });
  return { ...r, ms: Date.now() - t };
};
// The first person on a client's new server (step 5 only: sign-up is closed on the demo).
const signUp = (page) => call(page, 'POST', '/api/auth/signup', {
  name: 'Sample Manager', email: 'manager-1@demo.invalid', password: 'a-made-up-pass-phrase-2026', workspaceName: 'Harbour Example Campaign', jurisdiction: 'bc-municipal',
});
const until = async (fn, ms = 60_000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return true; if (Date.now() > end) return false; await sleep(250); } };

try {
  // ── 1. The demo, locked ──
  const demo = await start('demo', PORT, DEMO);
  check('demo: the server started', demo.exit === null, demo.log.slice(-300));
  check('demo: its log says the lock is on', /a private sample for every visitor — locked/.test(demo.log));
  const dh = await get(demo, '/api/health');
  check('demo: /api/health says env "demo" and the lock is on, with no refused setting, and the map the sample’s own', dh.json?.env === 'demo'
    && JSON.stringify(dh.json?.demo) === JSON.stringify({ sandboxes: true, locked: true, keys: 0, refused: 0, map: 'sample' }), JSON.stringify(dh.json?.demo));
  check('demo: no shared sample is made', !/sample: made/.test(demo.log));
  check('demo: base.win may frame it, and nobody else', dh.headers.get('content-security-policy') === "frame-ancestors 'self' https://base.win https://www.base.win" && !dh.headers.get('x-frame-options'), dh.headers.get('content-security-policy'));

  const { page: wide } = await open(WIDE, 'demo, 1440');
  await wide.goto(`${demo.at}/`);
  await wide.locator('.demo-start h1').waitFor({ timeout: 30_000 });
  check('demo at 1440 px: the page opens on the chooser, with no Staging badge, and nothing wider than the screen', new URL(wide.url()).pathname === '/try' && !(await saysStaging(wide)) && await saysDemo(wide) && await noSideways(wide), wide.url());
  await shot(wide, '1-demo-start-1440');
  const { page: phone } = await open(PHONE, 'demo, 390');
  await phone.goto(`${demo.at}/`);
  await phone.locator('.demo-start h1').waitFor({ timeout: 30_000 });
  check('demo at 390 px: Demo · made-up data, no Staging badge, and nothing wider than the screen', !(await saysStaging(phone)) && await saysDemo(phone) && await noSideways(phone));
  await shot(phone, '1-demo-start-390');
  const before = await call(wide, 'GET', '/api/auth/setup');
  check('demo: a visitor with no sign-in is told the server’s own neutral name, and no sample’s details', before.json?.org?.name === DEMO.BASE_ORG_NAME && before.json?.org?.env === 'demo' && !('demo' in (before.json?.org || {})), JSON.stringify(before.json?.org).slice(0, 200));

  check('demo: the sign-in page is told to open the chooser, and sign-up is closed', before.json?.demo === 'sandbox' && before.json?.open === false, JSON.stringify({ demo: before.json?.demo, open: before.json?.open }));
  const closed = await signUp(wide);
  check('demo: nobody can sign up', closed.status === 403 && /not open for sign-up/.test(closed.json?.error || ''), `${closed.status} ${closed.json?.error}`);
  const choices = await call(wide, 'GET', '/api/demo/choices');
  check('demo: the chooser’s lists name the owner’s three kinds, all ready, and eleven cities, with Vancouver, New York, London, Paris and Berlin ready and the rest coming soon',
    choices.json?.kinds?.map((k) => `${k.key}:${k.label}:${k.ready}`).join() === 'political:Election campaign:true,nonprofit:Nonprofit or advocacy group:true,fundraising:Fundraising campaign:true'
    && choices.json?.places?.length === 11
    && choices.json.places.filter((x) => x.ready).map((x) => x.key).join() === 'vancouver,new-york,london,paris,berlin', JSON.stringify(choices.json?.places?.map((x) => [x.key, x.ready])).slice(0, 200));
  check('demo: with no sign-in, a sample’s website is not found', (await get(demo, '/site/')).status === 404);

  // ── 2. Open my sample ──
  // Made ahead means filled and ready to hand out (the pool's count), not only begun.
  const pooledNow = async () => (await fetch(`${demo.at}/api/demo/stats`, { headers: { authorization: `Bearer ${DEMO.DEMO_STATS_KEY}` } }).then((r) => r.json()).catch(() => ({}))).pooled;
  check('one sample is made ahead of visitors', await until(async () => (await pooledNow()) >= 1), demo.log.slice(-300));
  const made = await openSample(wide);
  check('Open my sample: handed over at once (it was made ahead)', made.status === 201 && made.json?.ready === true && made.json?.start === START && made.ms < 3000, `${made.status} in ${made.ms} ms ${JSON.stringify(made.json).slice(0, 160)}`);
  const left = (new Date(made.json?.endsAt).getTime() - Date.now()) / 3_600_000;
  check('it ends 24 hours from the click', left > 23.9 && left <= 24, `${left.toFixed(3)} h`);
  const me = await call(wide, 'GET', '/api/auth/me');
  check('the app is told the sample’s own name, not the server’s', me.json?.org?.name === SAMPLE && me.json?.workspace?.name === SAMPLE && me.json?.role === 'manager', me.json?.org?.name);
  check('the app is told env "demo", the sample’s place, currency and locale, and when it ends', me.json?.org?.env === 'demo' && me.json?.org?.currency === 'CAD' && me.json?.org?.locale === 'en-CA' && me.json?.org?.city === 'Vancouver'
    && me.json?.org?.demo?.label === 'Election campaign · Vancouver' && me.json?.org?.demo?.endsAt === made.json?.endsAt, JSON.stringify({ c: me.json?.org?.currency, demo: me.json?.org?.demo }).slice(0, 260));
  const people = await call(wide, 'GET', '/api/persons');
  check('the sample holds people, all made up (example.org)', people.status === 200 && /example\.org/.test(JSON.stringify(people.json)) && !/@(?!example\.org)[a-z0-9.-]+\.[a-z]{2,}/i.test(JSON.stringify(people.json)), people.status);
  await wide.goto(`${demo.at}/`);
  await wide.locator('header.nav .brand-org').first().waitFor({ timeout: 30_000 });
  await wide.waitForLoadState('networkidle');
  check('the app opens on the sample, named in the header, with Demo · made-up data and no Staging badge', (await wide.locator('header.nav .brand-org').first().textContent()) === SAMPLE && !(await saysStaging(wide)) && await saysDemo(wide));
  check('nothing wider than the screen at 1440 px, signed in', await noSideways(wide));
  await shot(wide, '2-demo-signed-in-1440');
  await wide.goto(`${demo.at}${made.json?.start || '/admin/'}`);
  await wide.waitForLoadState('networkidle');
  check('the manager’s desk opens where the sample starts, with no Staging badge and nothing broken', !(await saysStaging(wide)) && await noSideways(wide)
    && await wide.evaluate(() => document.body.innerText.trim().length > 40 && !/Something went wrong/i.test(document.body.innerText)));
  check('where it starts is who knows whom: Most connected, with the sample’s connectors on it', await until(async () => (await wide.locator('.rel-page .ops-row__name').count()) >= 5, 15_000)
    && await wide.getByRole('heading', { name: 'Most connected' }).isVisible(), (await wide.locator('main, body').first().innerText()).slice(0, 200));
  await shot(wide, '2-demo-desk-1440');
  // The same sign-in on a phone.
  await phone.context().addCookies(await wide.context().cookies());
  await phone.goto(`${demo.at}/`);
  await phone.locator('header.nav .brand-org').first().waitFor({ timeout: 30_000 });
  await phone.waitForLoadState('networkidle');
  check('at 390 px, signed in: no Staging badge, and nothing wider than the screen', !(await saysStaging(phone)) && await noSideways(phone));
  await shot(phone, '2-demo-signed-in-390');

  // See what volunteers see, and back.
  const asVol = await call(wide, 'POST', '/api/demo/as', { who: 'volunteer' });
  const vol = await call(wide, 'GET', '/api/auth/me');
  check('See what volunteers see: the sample’s own volunteer, in the same sample', asVol.status === 200 && asVol.json?.start === '/' && vol.json?.role === 'volunteer' && vol.json?.workspace?.id === me.json?.workspace?.id
    && /@demo\.invalid$/.test(vol.json?.user?.email || ''), `${asVol.status} ${vol.json?.role}`);
  await wide.goto(`${demo.at}/`);
  await wide.locator('header.nav .brand-org').first().waitFor({ timeout: 30_000 });
  await wide.waitForLoadState('networkidle');
  check('the volunteers’ app opens for them, with no Staging badge', !(await saysStaging(wide)) && await noSideways(wide));
  await shot(wide, '2-demo-volunteer-1440');
  const asMgr = await call(wide, 'POST', '/api/demo/as', { who: 'manager' });
  check('back to the manager’s view', asMgr.status === 200 && (await call(wide, 'GET', '/api/auth/me')).json?.role === 'manager');

  // Nothing is sent: a ladder's "Send a test" to a web address.
  const ladder = await call(wide, 'POST', '/api/actions/ladder.create', { name: 'Sample ladder', trigger: { kind: 'rating' }, steps: [{ kind: 'tag', tag: 'sample' }] });
  const sent = await call(wide, 'POST', '/api/actions/ladder.testHook', { id: ladder.json?.ladder?.id, url: 'https://hooks.example.org/catch/sample', label: 'Sample address' });
  check('"Send a test" to a web address answers "not sent" because this is the demo', sent.status === 200 && sent.json?.result === 'failed' && sent.json?.reason === 'refused' && sent.json?.why === 'demo', JSON.stringify(sent.json).slice(0, 200));
  const after = await get(demo, '/api/health');
  check('the server counted the calls it refused, and made none', after.json?.demo?.refused >= 1 && after.json?.demo?.locked === true, JSON.stringify(after.json?.demo));
  const person = await call(wide, 'POST', '/api/actions/person.create', { first_name: 'Zyxquill', last_name: 'Private' });
  check('a change in the sample goes through', person.status === 200, person.status);

  // A second visitor, in a browser of their own.
  const { page: other } = await open(WIDE, 'demo, second visitor');
  await other.goto(`${demo.at}/`);
  await other.locator('.demo-start h1').waitFor({ timeout: 30_000 });
  const theirs = await openSample(other);
  check('a second visitor gets a sample of their own', theirs.status === 201 && theirs.ms < 30_000, `${theirs.status} in ${theirs.ms} ms`);
  const them = await call(other, 'GET', '/api/auth/me');
  const theirPeople = JSON.stringify((await call(other, 'GET', '/api/persons?q=Zyxquill')).json);
  const myPeople = JSON.stringify((await call(wide, 'GET', '/api/persons?q=Zyxquill')).json);
  check('the two samples are apart: each sees their own campaign, and only the first sees the person it added', them.json?.workspace?.id && them.json.workspace.id !== me.json?.workspace?.id
    && myPeople.includes('Zyxquill') && !theirPeople.includes('Zyxquill'));
  const site = await wide.goto(`${demo.at}/site/`);
  check('a sample’s website opens for its own visitor, and says Demo · made-up data at its top', site.status() === 200 && /Demo · made-up data · a sample website for the base\.win demo/.test(await wide.content()), site.status());
  await shot(wide, '2-demo-website');
  check('with no sign-in the same address is still not found', (await get(demo, '/site/')).status === 404);
  // Kept out of search the way every app address is (server/lib/noindex.js):
  // crawlers are let in to see the noindex on every answer.
  const robotsAnswer = await fetch(`${demo.at}/robots.txt`);
  const robots = await robotsAnswer.text();
  check('search engines are told to keep out', /^Allow: \/$/m.test(robots) && /noindex/.test(robotsAnswer.headers.get('x-robots-tag') || '')
    && /noindex/.test(dh.headers.get('x-robots-tag') || ''), robots);
  // What is switched off on the demo (server/demo/off.js), asked as the app asks.
  const invite = await call(wide, 'POST', '/api/actions/member.invite', { email: 'sample.invitee@example.org', role: 'staff' });
  check('nobody is invited into a sample: in plain words', invite.status === 403 && invite.json?.error === 'In your own account, you’d invite your team by email.', `${invite.status} ${JSON.stringify(invite.json)}`);
  const upload = await call(wide, 'POST', '/api/actions/learn.asset.upload', { name: 'sample.png', data: 'data:image/png;base64,iVBORw0KGgo=' });
  const list = await call(wide, 'POST', '/api/data/import', { rows: [{ name: 'Sample Import' }] });
  check('no file is taken: an upload and a list are refused', upload.status === 403 && /doesn’t take uploads/.test(upload.json?.error || '') && list.status === 403 && /doesn’t take files/.test(list.json?.error || ''), `${upload.status} ${list.status}`);
  const signIn = await call(other, 'POST', '/api/auth/login', { email: 'manager@demo.invalid', password: 'none' });
  check('there is no signing in with a password on the demo', signIn.status === 404, signIn.status);
  const typed = await call(wide, 'POST', '/api/demo/count', { what: 'screen:something-a-visitor-typed' });
  const screen = await call(wide, 'POST', '/api/demo/count', { what: 'screen:people' });
  check('the counts take the app’s own screen names and nothing a visitor chose', typed.json?.counted === false && screen.json?.counted === true, JSON.stringify([typed.json, screen.json]));
  const turfs = (await call(wide, 'GET', '/api/turfs')).json?.turfs || [];
  check('the sample’s volunteer has a turf to walk, as "Try this" says', turfs.some((t) => (t.members || []).length >= 1), JSON.stringify(turfs.map((t) => (t.members || []).length)));
  // Start over.
  const ended = await call(other, 'POST', '/api/demo/end', {});
  check('Start over deletes the second visitor’s sample at once', ended.json?.ended === true && (await call(other, 'GET', '/api/auth/me')).status === 401 && (await call(wide, 'GET', '/api/auth/me')).status === 200);
  // The map, as the manager: the browser is told to ask no other site for anything, map pictures included.
  const policy = (await fetch(`${demo.at}/`)).headers.get('content-security-policy') || '';
  check('the app’s page tells the browser to ask nothing of any other site', /connect-src 'self'/.test(policy) && /img-src 'self' data: blob:/.test(policy) && /frame-ancestors 'self' https:\/\/base\.win/.test(policy), policy);
  await wide.goto(`${demo.at}/admin/map`);
  await wide.waitForLoadState('networkidle');
  await sleep(1500);
  await shot(wide, '2-demo-map');
  // The day's counts, as base.win's control centre reads them: numbers only, and only with the key.
  const noKey = await get(demo, '/api/demo/stats');
  const stats = await fetch(`${demo.at}/api/demo/stats`, { headers: { authorization: `Bearer ${DEMO.DEMO_STATS_KEY}` } }).then((r) => r.json());
  const sum = (what) => (stats.counts || []).filter((r) => r.what === what).reduce((a, r) => a + r.n, 0);
  check('the counts are read only with the key', noKey.status === 404 && Array.isArray(stats.counts), noKey.status);
  check('the counts say what happened and nothing about anyone: 2 made, 1 volunteer view, 1 ended, the refused call', sum('made') === 2 && sum('as_volunteer') === 1 && sum('ended') === 1 && sum('egress') >= 1 && sum('shown') >= 1
    && (stats.counts || []).every((r) => Object.keys(r).sort().join() === 'country,day,kind,n,place,what'), JSON.stringify((stats.counts || []).map((r) => [r.what, r.n])));
  await sleep(500);
  check('no page asked anything of an outside service', outside.length === 0, outside.join(' | '));
  console.log(`      (the browser itself refused ${refusedByBrowser.length} call(s) to other sites, by the page’s policy: ${[...new Set(refusedByBrowser.map((u) => new URL(u).hostname))].join(', ') || 'none'})`);

  // ── 2b. Each kind on the chooser, end to end ──
  // A server of its own, so the visits from this one machine are not held
  // to one address's three samples an hour; nothing made ahead.
  const kinds = await start('demo, each kind', PORT + 4, { ...DEMO, DEMO_POOL: '0', DEMO_MAKES_PER_ADDRESS_HOUR: '10' });
  check('each kind: the server started', kinds.exit === null, kinds.log.slice(-300));
  const LABELS = { political: 'Election campaign', nonprofit: 'Nonprofit or advocacy group', fundraising: 'Fundraising campaign' };
  for (const [key, label] of Object.entries(LABELS)) {
    const { ctx: kctx, page: k } = await open(WIDE, `demo, ${key}`);
    await k.goto(`${kinds.at}/try`);
    await k.locator('.demo-choice').first().waitFor({ timeout: 30_000 });
    await k.locator(`input[name=kind][value=${key}]`).check();
    const t0 = Date.now();
    await k.getByRole('button', { name: 'Open my sample' }).click();
    await k.waitForURL((u) => new URL(u).pathname === START, { timeout: 90_000 }).catch(() => {});
    await k.locator('.demo-bar').waitFor({ timeout: 30_000 }).catch(() => {});
    const rows = await until(async () => (await k.locator('.rel-page .ops-row__name').count()) >= 5, 20_000);
    const bar = await k.locator('.demo-bar').innerText().catch(() => '');
    check(`${key}: picked on the chooser, it opens on who knows whom (Most connected), with names, and the bar says “${label}”`,
      new URL(k.url()).pathname === START && rows && bar.includes(`Sample · ${label} · Vancouver (made up)`) && !(await saysStaging(k)) && await noSideways(k),
      `${new URL(k.url()).pathname} in ${Date.now() - t0} ms; ${bar.slice(0, 80)}`);
    const sub = await k.locator('.rel-page .ops-row__sub').allInnerTexts();
    check(`${key}: each connector knows people, and someone brought someone in`, sub.length >= 5 && sub.every((x) => /^knows \d+/.test(x)) && sub.some((x) => /added \d+ new/.test(x)), sub.slice(0, 6).join(' | '));
    check(`${key}: it never says “network map”`, !/network map/i.test(await k.evaluate(() => document.body.innerText)));
    await shot(k, `2b-${key}-connected-1440`);
    // A person's Knows, from the list.
    await k.locator('.rel-page .ops-row').first().click();
    await k.waitForURL((u) => /\/admin\/people\/[0-9a-f-]{36}$/.test(new URL(u).pathname), { timeout: 15_000 }).catch(() => {});
    check(`${key}: a connector’s profile opens with who they know`, await until(() => k.getByText(/^Knows/).first().isVisible().catch(() => false), 15_000), new URL(k.url()).pathname);
    await shot(k, `2b-${key}-person-1440`);
    const receipts = await call(k, 'GET', '/api/receipts');
    if (key === 'political') check(`${key}: an election’s gifts have their contribution receipts`, receipts.json?.counts?.total > 0, JSON.stringify(receipts.json?.counts));
    else check(`${key}: no gift has a receipt, so nothing reads as an election’s or a tax receipt`, receipts.status === 200 && receipts.json?.counts?.total === 0 && !/election/i.test(JSON.stringify(receipts.json?.settings)), JSON.stringify(receipts.json?.counts));
    const st = await call(k, 'GET', '/api/stewardship');
    check(`${key}: Stewardship has lapsed donors, next steps and this year’s donors`, st.json?.lapsed?.length > 0 && st.json?.steps?.length > 0 && st.json?.top?.length > 0, JSON.stringify(st.json?.counts));
    if (key === 'fundraising') {
      const tags = JSON.stringify((await call(k, 'GET', '/api/lists/tags')).json);
      check('fundraising: major-gift prospects and monthly donors are tagged', /major gift prospect/.test(tags) && /monthly donor/.test(tags), tags.slice(0, 200));
      const banks = await call(k, 'GET', '/api/banks');
      check('fundraising: call time is set up for the campaign chair', /Call time: major-gift prospects/.test(JSON.stringify(banks.json)), JSON.stringify(banks.json).slice(0, 200));
      const donate = await k.goto(`${kinds.at}/site/donate`);
      const donateText = await k.evaluate(() => document.body.innerText);
      check('fundraising: the website’s Donate page says what a gift pays for, and that no money is taken here', donate.status() === 200 && /ovens, its classes and the meals/.test(donateText) && /no money is taken here/.test(donateText), donate.status());
      await shot(k, '2b-fundraising-donate-1440');
      const home = await k.goto(`${kinds.at}/site/`);
      const homeText = await k.evaluate(() => document.body.innerText);
      check('fundraising: the website’s home page is the kitchen’s, made up, with no “authorized by”', home.status() === 200 && /community kitchen/i.test(homeText) && !/authori[sz]ed by/i.test(homeText), homeText.slice(0, 160));
      const signups = await call(k, 'GET', '/api/site/campaigns');
      const list = Object.values(signups.json || {}).find(Array.isArray) || [];
      check('fundraising: a sign-up on the website, with no goal and no running total', list.length === 1 && list[0].title === 'Count me in for the community kitchen' && (list[0].goal ?? null) === null, JSON.stringify(list).slice(0, 200));
      // At 390 px: the same start, nothing wider than the screen.
      const { ctx: fp, page: fphone } = await open(PHONE, 'demo, fundraising, 390');
      await fp.addCookies(await kctx.cookies());
      await fphone.goto(`${kinds.at}${START}`);
      await until(async () => (await fphone.locator('.rel-page .ops-row__name').count()) >= 5, 20_000);
      check('fundraising at 390 px: who knows whom, nothing wider than the screen', (await fphone.locator('.rel-page .ops-row__name').count()) >= 5 && await noSideways(fphone));
      await shot(fphone, '2b-fundraising-connected-390');
      await fp.close();
    }
    await kctx.close();
  }

  // ── 3. 24 hours on: the sample is swept away ──
  // One database on disk, two starts: a visitor's sample is made, the server
  // stops, and it starts again with its clock 24 hours and a minute on.
  const dir = mkdtempSync(join(tmpdir(), 'demo-sandbox-'));
  try {
    const first = await start('demo, day one', PORT + 1, { ...DEMO, DEMO_POOL: '0', BASE_DATA: dir });
    check('day one: the server started', first.exit === null, first.log.slice(-300));
    const t0 = Date.now();
    const res = await fetch(`${first.at}/api/demo/sandbox`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'political', place: 'vancouver' }) });
    const madeMs = Date.now() - t0;
    check('day one: with nothing made ahead, a sample of 200 people is made on the click in under 20 seconds', res.status === 201 && madeMs < 20_000, `${madeMs} ms`);
    console.log(`      (made on the click in ${madeMs} ms; from the pool in ${made.ms} ms)`);
    const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
    const alive = await fetch(`${first.at}/api/auth/me`, { headers: { cookie } });
    check('day one: a visitor’s sample is made and they are signed in', res.status === 201 && alive.status === 200, `${res.status} ${alive.status}`);
    await new Promise((resolve) => { first.proc.once('exit', resolve); first.proc.kill('SIGTERM'); });
    const late = await start('demo, a day later', PORT + 1, { ...DEMO, DEMO_POOL: '0', BASE_DATA: dir, BASE_E2E: '1', BASE_CLOCK_SHIFT_MS: String(24 * 3_600_000 + 60_000) });
    check('a day later: the server starts on the same database (it is still the demo’s own)', late.exit === null, late.log.slice(-300));
    check('a day later: the start sweeps the sample away', await until(() => /demo: swept \{"ended":1/.test(late.log), 30_000), late.log.slice(-300));
    const gone = await fetch(`${late.at}/api/auth/me`, { headers: { cookie } });
    const lh = await get(late, '/api/health');
    check('a day later: its sign-in is no longer one, and the database holds no campaign', gone.status === 401 && lh.json?.campaignMade === false, `${gone.status} ${lh.json?.campaignMade}`);
  } finally {
    await stopAll();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* left for the system to clear */ }
  }

  // ── 4. A sender's key: the demo does not start ──
  const keyed = await start('demo with a key', PORT + 2, { ...DEMO, RESEND_API_KEY: 're_not_a_real_key_0000' });
  const why = keyed.err.split('\n').filter((l) => /not starting/.test(l));
  check('with a sender’s key the demo never starts (exit 1)', keyed.exit === 1 && !/base\.win on :/.test(keyed.log), `exit ${keyed.exit}`);
  check('it says why in one line, naming the key and never its value', why.length === 1 && /RESEND_API_KEY/.test(why[0]) && !/re_not_a_real_key_0000/.test(keyed.log), why[0]);

  // ── 5. A client's server with the demo's switch typed by mistake ──
  const prod = await start('production', PORT + 3, { ...DEMO, BASE_ENV: 'production', BASE_ORG_NAME: 'Harbour Example Campaign' });
  const ph = await get(prod, '/api/health');
  check('production: it starts, says "production", and nothing of the demo', prod.exit === null && ph.json?.env === 'production' && !('demo' in (ph.json || {})), JSON.stringify(ph.json).slice(0, 160));
  check('production: nobody may frame it', ph.headers.get('x-frame-options') === 'DENY' && !ph.headers.get('content-security-policy'), ph.headers.get('x-frame-options'));
  check('production: its log says the switch is not read here', /DEMO_SANDBOXES is set on a server that is not the demo/.test(prod.log), prod.log.slice(-200));
  const pd = await fetch(`${prod.at}/api/demo/sandbox`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'political', place: 'vancouver' }) });
  check('production: the demo’s doors are not found, and nothing is made', pd.status === 404 && (await get(prod, '/api/demo/choices')).status === 404 && (await get(prod, '/api/health')).json?.campaignMade === false, pd.status);
  const { page: pp } = await open(WIDE, 'production');
  await pp.goto(`${prod.at}/`);
  await pp.locator('input[type=password]').first().waitFor({ timeout: 30_000 });
  const pm = await signUp(pp);
  const pme = await call(pp, 'GET', '/api/auth/me');
  check('production: the app is told the server’s own name, and no demo', pm.status === 201 && pme.json?.org?.name === 'Harbour Example Campaign' && !('demo' in (pme.json?.org || {})) && !('currency' in (pme.json?.org || {})), JSON.stringify(pme.json?.org).slice(0, 200));
  const pl = await call(pp, 'POST', '/api/actions/ladder.create', { name: 'Sample ladder', trigger: { kind: 'rating' }, steps: [{ kind: 'tag', tag: 'sample' }] });
  const ps = await call(pp, 'POST', '/api/actions/ladder.testHook', { id: pl.json?.ladder?.id, url: 'https://hooks.example.org/catch/sample', label: 'Sample address' });
  check('production: "Send a test" is tried as it always was (never answered "demo")', ps.json?.why !== 'demo' && !/demo/i.test(JSON.stringify(ps.json || {})), `${ps.status} ${JSON.stringify(ps.json).slice(0, 200)}`);

  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check(`the walk ran to the end: ${e.message}`, false);
} finally {
  await browser.close();
  await stopAll();
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
