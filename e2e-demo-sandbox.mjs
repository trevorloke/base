// The demo where every visitor has a private sample of their own
// (BASE_ENV=demo with DEMO_SANDBOXES=on), in a browser. Demo mode never
// runs on staging, so this suite is the one place it is looked at before it
// is live; each demo lane adds its steps here (DEMO.md 4.2).
//
// What is here now is the lane that came first, the lock and the scope
// (server/lib/demoguard.js, demoscope.js, demogate.js). There is no chooser
// yet and no sample is made for a visitor: the walk makes its campaign with
// the first sign-up, as a new server's first person does.
//   1. demo (PORT), started as a host starts it: /api/health says the lock
//      is on; the page a visitor gets has no Staging badge, is not wider
//      than the screen at 1440 px and at 390 px, and asks nothing of any
//      outside service.
//   2. Signed in: the app is told the sample's own name (not the server's),
//      its currency, and "demo"; the desk opens with no badge; "Send a test"
//      to a web address says "Demo: not sent" and the server counts one
//      refused call; nothing left this machine.
//   3. a demo whose clock is past the sample's end (PORT + 1): the app's
//      next call is 410 "Your sample ended", the sign-in is gone, and the
//      page that follows asks for a sign-in with no error.
//   4. the same settings with a sender's key (PORT + 2): the server never
//      starts, and says why in one line that names the key and not its value.
//   5. a client's server with the demo's switch typed on it by mistake
//      (PORT + 3): nothing of the demo. No "demo" at /api/health, nobody
//      may frame it, a send says what it always said.
//
//   npm run build  then  PORT=5710 SHOTS=/tmp/demo-sandbox node e2e-demo-sandbox.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bothNames } from './shared/old-names.js';
import { DEMO_KEYS } from './server/lib/demoguard.js';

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
  GEOCODER: 'off', DEMO_HOURS: '24', DEMO_MAX_LIVE: '300', DEMO_MAKES_PER_HOUR: '60',
};
const base = { ...process.env, BASE_DATA: 'memory', BASE_JOBS: 'off', GEOCODE_ON_SAVE: 'off' };
for (const k of ['BASE_ENV', 'DEMO_SANDBOXES', 'DEMO_EGRESS', 'BASE_OPEN_SIGNUP', 'BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'BASE_DEMO_EMAIL', 'BASE_PUBLIC_URL', 'BASE_PATH', 'DATABASE_URL', 'RENDER',
  'NODE_ENV', 'BASE_CLOCK_SHIFT_MS', 'BASE_E2E', 'LADDER_WEBHOOK_API_BASE', ...DEMO_KEYS].flatMap(bothNames)) delete base[k];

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
  return { ctx, page };
};
// A call the app makes, from the page: same origin, with its sign-in.
const call = (page, method, path, body) => page.evaluate(async ([m, p, b]) => {
  const r = await fetch(p, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [method, path, body]);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const saysStaging = (page) => page.evaluate(() => /\bStaging\b/.test(document.body.innerText) || document.querySelectorAll('.env-badge').length > 0);
// The first person on a new server: their campaign is the walk's "sample".
const SAMPLE = 'Kite Menders Sample';
const signUp = (page) => call(page, 'POST', '/api/auth/signup', {
  name: 'Sample Manager', email: 'manager-1@demo.invalid', password: 'a-made-up-pass-phrase-2026', workspaceName: SAMPLE, jurisdiction: 'bc-municipal',
});

try {
  // ── 1. The demo, locked ──
  const demo = await start('demo', PORT, DEMO);
  check('demo: the server started', demo.exit === null, demo.log.slice(-300));
  check('demo: its log says the lock is on', /a private sample for every visitor — locked/.test(demo.log));
  const dh = await get(demo, '/api/health');
  check('demo: /api/health says env "demo" and the lock is on, with no refused setting', dh.json?.env === 'demo'
    && JSON.stringify(dh.json?.demo) === JSON.stringify({ sandboxes: true, locked: true, keys: [], egress: [], refused: 0 }), JSON.stringify(dh.json?.demo));
  check('demo: no shared sample is made', dh.json?.campaignMade === false && !/sample: made/.test(demo.log));
  check('demo: base.win may frame it, and nobody else', dh.headers.get('content-security-policy') === "frame-ancestors 'self' https://base.win https://www.base.win" && !dh.headers.get('x-frame-options'), dh.headers.get('content-security-policy'));

  const { page: wide } = await open(WIDE, 'demo, 1440');
  await wide.goto(`${demo.at}/`);
  await wide.locator('input[type=password]').first().waitFor({ timeout: 30_000 });
  check('demo at 1440 px: the page opens with no Staging badge, and nothing wider than the screen', !(await saysStaging(wide)) && await noSideways(wide));
  await shot(wide, '1-demo-start-1440');
  const { page: phone } = await open(PHONE, 'demo, 390');
  await phone.goto(`${demo.at}/`);
  await phone.locator('input[type=password]').first().waitFor({ timeout: 30_000 });
  check('demo at 390 px: no Staging badge, and nothing wider than the screen', !(await saysStaging(phone)) && await noSideways(phone));
  await shot(phone, '1-demo-start-390');
  const before = await call(wide, 'GET', '/api/auth/setup');
  check('demo: a visitor with no sign-in is told the server’s own neutral name, and no sample’s details', before.json?.org?.name === DEMO.BASE_ORG_NAME && before.json?.org?.env === 'demo' && !('demo' in (before.json?.org || {})), JSON.stringify(before.json?.org).slice(0, 200));

  // ── 2. Signed in: the requests run as the visitor's own sample ──
  const made = await signUp(wide);
  check('the walk’s campaign is made (the first sign-up)', made.status === 201, `${made.status} ${JSON.stringify(made.json).slice(0, 200)}`);
  const me = await call(wide, 'GET', '/api/auth/me');
  check('the app is told the sample’s own name, not the server’s', me.json?.org?.name === SAMPLE && me.json?.workspace?.name === SAMPLE, me.json?.org?.name);
  check('the app is told env "demo", the sample’s currency and locale, and when it ends', me.json?.org?.env === 'demo' && me.json?.org?.currency === 'CAD' && me.json?.org?.locale === 'en-CA'
    && /^\d{4}-\d\d-\d\dT/.test(me.json?.org?.demo?.endsAt || ''), JSON.stringify({ c: me.json?.org?.currency, demo: me.json?.org?.demo }));
  await wide.goto(`${demo.at}/`);
  await wide.locator('header.nav .brand-org').first().waitFor({ timeout: 30_000 });
  await wide.waitForLoadState('networkidle');
  check('the app opens on the sample, named in the header, with no Staging badge', (await wide.locator('header.nav .brand-org').first().textContent()) === SAMPLE && !(await saysStaging(wide)));
  check('nothing wider than the screen at 1440 px, signed in', await noSideways(wide));
  await shot(wide, '2-demo-signed-in-1440');
  // The same sign-in on a phone.
  await phone.context().addCookies(await wide.context().cookies());
  await phone.goto(`${demo.at}/`);
  await phone.locator('header.nav .brand-org').first().waitFor({ timeout: 30_000 });
  await phone.waitForLoadState('networkidle');
  check('at 390 px, signed in: no Staging badge, and nothing wider than the screen', !(await saysStaging(phone)) && await noSideways(phone));
  await shot(phone, '2-demo-signed-in-390');

  // Nothing is sent: a ladder's "Send a test" to a web address.
  const ladder = await call(wide, 'POST', '/api/actions/ladder.create', { name: 'Sample ladder', trigger: { kind: 'rating' }, steps: [{ kind: 'tag', tag: 'sample' }] });
  const sent = await call(wide, 'POST', '/api/actions/ladder.testHook', { id: ladder.json?.ladder?.id, url: 'https://hooks.example.org/catch/sample', label: 'Sample address' });
  check('"Send a test" to a web address answers "not sent" because this is the demo', sent.status === 200 && sent.json?.result === 'failed' && sent.json?.reason === 'refused' && sent.json?.why === 'demo', JSON.stringify(sent.json).slice(0, 200));
  const after = await get(demo, '/api/health');
  check('the server counted the calls it refused, and made none', after.json?.demo?.refused >= 1 && after.json?.demo?.locked === true, JSON.stringify(after.json?.demo));
  // A change is counted against the sample's limits by the gate: the first few go through.
  const person = await call(wide, 'POST', '/api/actions/person.create', { name: 'Sample Person' });
  check('a change in the sample goes through', person.status === 200, person.status);
  check('no page asked anything of an outside service', outside.length === 0, outside.join(' | '));

  // ── 3. A sample past its end ──
  // The walk's sign-in lasts 30 days (no sample maker yet): this server's clock is 31 days on.
  const late = await start('demo, past the end', PORT + 1, { ...DEMO, BASE_E2E: '1', BASE_CLOCK_SHIFT_MS: String(31 * 86_400_000) });
  check('the second demo server started', late.exit === null, late.log.slice(-300));
  const { page: lp } = await open(WIDE, 'demo, ended');
  await lp.goto(`${late.at}/`);
  await lp.locator('input[type=password]').first().waitFor({ timeout: 30_000 });
  const lateMade = await signUp(lp);
  check('past the end: the sign-up itself answers (it carries no sign-in yet)', lateMade.status === 201, lateMade.status);
  const ended = await call(lp, 'GET', '/api/persons');
  check('past the end: the app’s next call is 410 "Your sample ended"', ended.status === 410 && ended.json?.demoEnded === true && ended.json?.error === 'Your sample ended. Start a new one?', `${ended.status} ${JSON.stringify(ended.json)}`);
  const gone = await call(lp, 'GET', '/api/auth/me');
  check('past the end: the sign-in is gone', gone.status === 401, gone.status);
  await lp.goto(`${late.at}/`);
  await lp.locator('input[type=password]').first().waitFor({ timeout: 30_000 });
  check('past the end: the page that follows asks for a sign-in, with no Staging badge', !(await saysStaging(lp)));
  check('past the end: /api/health still answers', (await get(late, '/api/health')).status === 200);
  await shot(lp, '3-demo-ended');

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
