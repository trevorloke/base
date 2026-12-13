// BASE_ENV=demo, in a browser: the public demo's own environment
// (demo.base.win). Three servers, each set as render.yaml's base-win-demo
// block sets the demo, in memory, with only the environment's name changed:
//   1. demo (PORT): the server makes the sample by itself; a visitor who
//      opens the app is signed in as the demo account with no password;
//      /api/health and the app say "demo"; the header and the sign-in page
//      say "Demo · made-up data" and never Staging, at 1440 px and at
//      390 px, and nothing wider than the screen; the sample's website
//      says the same at its top.
//   2. staging (PORT + 1): the same sample and the same door, and the
//      Staging badge is there in both places — so step 1 looked in the
//      right places. The header, and the block the campaign's name sits
//      in, are the same height with the badge and without it.
//   3. production (PORT + 2): the same settings do nothing. No sample, the
//      demo's door is a 404, the app asks for a sign-in, nobody may frame
//      it, and there is no badge.
//
//   npm run build  then  PORT=5695 SHOTS=/tmp/demo-env node e2e-demo-env.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serviceBlock } from './server/test/sample-prints.js';
import { bothNames } from './shared/old-names.js';

const PORT = Number(process.env.PORT) || 5695;
const LABEL = 'Demo · made-up data';
const SHOTS = process.env.SHOTS || '/tmp/base-win-demo-env';
mkdirSync(SHOTS, { recursive: true });
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The demo's own settings (NODE_ENV aside: its Secure cookies need https).
// The demo with its one shared sample: DEMO_SANDBOXES aside (e2e-demo-web.mjs walks private samples).
const BLOCK = serviceBlock('base-win-demo');
delete BLOCK.NODE_ENV;
delete BLOCK.DEMO_SANDBOXES;
const base = { ...process.env, ...BLOCK, BASE_DATA: 'memory', BASE_JOBS: 'off', GEOCODER: 'off', GEOCODE_ON_SAVE: 'off' };
for (const k of ['BASE_OPEN_SIGNUP', 'BASE_SAMPLE_RESET', 'BASE_PLATFORM_PUBKEY', 'BASE_PUBLIC_URL', 'BASE_PATH', 'DATABASE_URL', 'RENDER'].flatMap(bothNames)) delete base[k];

const servers = [];
const start = (name, port) => new Promise((resolve, reject) => {
  const s = { name, at: `http://127.0.0.1:${port}`, log: '' };
  s.proc = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...base, BASE_ENV: name, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  s.proc.stdout.on('data', (d) => { s.log += d; });
  s.proc.stderr.on('data', (d) => { s.log += d; });
  servers.push(s);
  const t = setTimeout(() => reject(new Error(`the ${name} server did not start: ${s.log.slice(-400)}`)), 90_000);
  const look = setInterval(() => { if (/base\.win on :/.test(s.log)) { clearInterval(look); clearTimeout(t); resolve(s); } }, 100);
});
const stopAll = () => Promise.all(servers.map((s) => new Promise((resolve) => {
  if (s.proc.exitCode !== null) { resolve(); return; }
  s.proc.once('exit', () => resolve());
  s.proc.kill('SIGTERM');
})));
process.on('exit', () => { for (const s of servers) { try { s.proc.kill('SIGKILL'); } catch { /* gone */ } } });
const until = async (what, test, ms = 180_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await test()) return true; await sleep(250); }
  throw new Error(`waited ${ms / 1000} s for ${what}`);
};
const get = async (s, path) => {
  const r = await fetch(`${s.at}${path}`, { redirect: 'manual' });
  return { status: r.status, headers: r.headers, json: await r.json().catch(() => null) };
};

const browser = await launchChromium();
const errors = [];
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const open = async (viewport, label) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: 'America/Vancouver', ...(viewport === PHONE ? { isMobile: true, hasTouch: true } : {}) });
  // No tile server is reached.
  await ctx.route(/\/(\d+)\/(\d+)\/(\d+)(@2x)?\.png(\?.*)?$/, (route) => (/\/api\//.test(route.request().url()) ? route.continue() : route.fulfill({ status: 204 })));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  return { ctx, page };
};
const me = (page) => page.evaluate(async () => {
  const r = await fetch('/api/auth/me');
  return { status: r.status, json: await r.json().catch(() => null) };
});
const signedInOff = (page) => !/\/login/.test(new URL(page.url()).pathname);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
// A visitor who opens the app on a sample server: in, with no password.
const visit = async (s, viewport, label) => {
  const v = await open(viewport, label);
  await v.page.goto(`${s.at}/`);
  await until(`the ${label} in the app`, async () => (await me(v.page)).status === 200 && signedInOff(v.page), 60_000);
  await v.page.waitForLoadState('networkidle');
  await v.page.locator('header.nav .brand-org').first().waitFor({ timeout: 30_000 });
  return v;
};
// What the header says beside the campaign's name, and how tall it is.
const header = (page) => page.evaluate(() => {
  const h = document.querySelector('header.nav');
  return {
    badges: [...document.querySelectorAll('.env-badge')].map((b) => b.textContent),
    org: h?.querySelector('.brand-org')?.textContent || null,
    sub: h?.querySelector('.brand-sub')?.textContent || null,
    height: h ? Math.round(h.getBoundingClientRect().height) : null,
    // The campaign's name and "base.win" under it: the block the badge sits in.
    brand: h?.querySelector('.brand') ? Math.round(h.querySelector('.brand').getBoundingClientRect().height) : null,
    saysStaging: /\bStaging\b/.test(document.body.innerText),
  };
});
// The sign-in page kept open (?stay=1), and what its head says.
const signIn = async (s, viewport, label) => {
  const v = await open(viewport, label);
  await v.page.goto(`${s.at}/login?stay=1`);
  await v.page.getByRole('heading', { name: 'Sign in' }).waitFor({ timeout: 30_000 });
  await v.page.locator('.auth-head .brand-org').waitFor({ timeout: 30_000 });
  const head = await v.page.evaluate(() => ({
    badges: [...document.querySelectorAll('.env-badge')].map((b) => b.textContent),
    org: document.querySelector('.auth-head .brand-org')?.textContent || null,
    saysStaging: /\bStaging\b/.test(document.body.innerText),
  }));
  return { ...v, head };
};

try {
  // ── 1. demo ──
  const demo = await start('demo', PORT);
  await until('the demo’s sample', () => /sample: made/.test(demo.log));
  check('demo: the server made the sample by itself', /"people":320/.test(demo.log), demo.log.match(/sample: made .*/)?.[0]);
  const dh = await get(demo, '/api/health');
  check('demo: /api/health says env "demo"', dh.json?.env === 'demo', dh.json?.env);
  check('demo: base.win may frame it, and nobody else', dh.headers.get('content-security-policy') === "frame-ancestors 'self' https://base.win https://www.base.win" && !dh.headers.get('x-frame-options'), dh.headers.get('content-security-policy'));
  const door = await get(demo, '/api/auth/demo');
  check('demo: the door signs a visitor in with no password (302 and a session)', door.status === 302 && Boolean(door.headers.get('set-cookie')), door.status);

  const { page: wide } = await visit(demo, WIDE, 'demo visitor');
  const who = await me(wide);
  check('demo: a visitor who opens the app is signed in as the demo account, a manager', who.json?.user?.email === BLOCK.BASE_DEMO_EMAIL && who.json?.role === 'manager', `${who.json?.user?.email} ${who.json?.role}`);
  check('demo: the app is told env "demo"', who.json?.org?.env === 'demo', who.json?.org?.env);
  check('demo: no password is asked', await wide.locator('input[type=password]').count() === 0);
  const dw = await header(wide);
  // The label sits in base.win's place, so the header is as tall as staging's (step 2).
  check('demo: the header names the sample campaign and says Demo · made-up data', dw.org === BLOCK.BASE_ORG_NAME && dw.sub === LABEL && dw.badges.length === 1 && dw.badges[0] === LABEL, JSON.stringify(dw));
  check('demo: the word Staging is nowhere on the screen', !dw.saysStaging);
  check('demo: nothing wider than the screen at 1440 px', await noSideways(wide));
  await shot(wide, '1-demo-1440');

  const { page: phone } = await visit(demo, PHONE, 'demo visitor (phone)');
  const dp = await header(phone);
  check('demo at 390 px: Demo · made-up data, never Staging, and nothing wider than the screen', dp.badges.length === 1 && dp.badges[0] === LABEL && !dp.saysStaging && await noSideways(phone), JSON.stringify(dp));
  await shot(phone, '1-demo-390');

  const dl = await signIn(demo, WIDE, 'demo sign-in');
  check('demo: the sign-in page names the campaign and says Demo · made-up data', dl.head.org === BLOCK.BASE_ORG_NAME && dl.head.badges.length === 1 && dl.head.badges[0] === LABEL && !dl.head.saysStaging, JSON.stringify(dl.head));
  await shot(dl.page, '1-demo-sign-in');
  const dlp = await signIn(demo, PHONE, 'demo sign-in (phone)');
  check('demo sign-in at 390 px: Demo · made-up data, and nothing wider than the screen', dlp.head.badges.length === 1 && dlp.head.badges[0] === LABEL && await noSideways(dlp.page), JSON.stringify(dlp.head));
  // The sample's website answers a visitor who came in through the demo's
  // door, and nobody else (server/demo/private.js, shared).
  const site = await visit(demo, PHONE, 'demo site (phone)');
  await site.page.goto(`${demo.at}/site/`);
  const ribbon = await site.page.locator('body > div[role=note]').first().textContent({ timeout: 30_000 }).catch(() => '');
  check('demo: the sample website says Demo · made-up data at its top, at 390 px', ribbon.startsWith(LABEL) && await noSideways(site.page), ribbon);
  await shot(site.page, '1-demo-site-390');
  const passer = await open(PHONE, 'passer-by (phone)');
  const ps = await passer.page.goto(`${demo.at}/site/`);
  check('demo: the sample website is Not found to a passer-by who has not come in through the door', ps.status() === 404, ps.status());

  // ── 2. staging: the badge is where step 1 looked ──
  const staging = await start('staging', PORT + 1);
  await until('staging’s sample', () => /sample: made/.test(staging.log));
  check('staging: /api/health says env "staging"', (await get(staging, '/api/health')).json?.env === 'staging');
  const { page: sw } = await visit(staging, WIDE, 'staging visitor');
  const st = await header(sw);
  check('staging: the header wears the Staging badge', st.badges.length === 1 && st.badges[0] === 'Staging' && st.sub === 'base.winStaging', JSON.stringify(st));
  check('the header, and the name’s block in it, are the same height with the badge and without it', st.brand !== null && st.brand === dw.brand && st.height === dw.height, `staging ${st.brand}px in ${st.height}px, demo ${dw.brand}px in ${dw.height}px`);
  await shot(sw, '2-staging-1440');
  const { page: sp } = await visit(staging, PHONE, 'staging visitor (phone)');
  const stp = await header(sp);
  check('at 390 px too', stp.brand !== null && stp.brand === dp.brand && stp.height === dp.height, `staging ${stp.brand}px in ${stp.height}px, demo ${dp.brand}px in ${dp.height}px`);
  const sl = await signIn(staging, WIDE, 'staging sign-in');
  check('staging: the sign-in page wears the Staging badge', sl.head.badges.length === 1 && sl.head.badges[0] === 'Staging', JSON.stringify(sl.head));
  await shot(sl.page, '2-staging-sign-in');

  // ── 3. production: the same settings do nothing ──
  const prod = await start('production', PORT + 2);
  await sleep(3000); // longer than a sample takes to begin
  const ph = await get(prod, '/api/health');
  check('production: /api/health says env "production"', ph.json?.env === 'production', ph.json?.env);
  check('production: no sample is made, and no campaign', !/sample:/.test(prod.log) && ph.json?.campaignMade === false, prod.log.match(/sample: .*/)?.[0]);
  check('production: nobody may frame it', ph.headers.get('x-frame-options') === 'DENY' && !ph.headers.get('content-security-policy'), ph.headers.get('x-frame-options'));
  check('production: the demo’s door is a 404', (await get(prod, '/api/auth/demo')).status === 404);
  const setup = await get(prod, '/api/auth/setup');
  check('production: the app is not told there is a demo', setup.json && !('demo' in setup.json) && setup.json.org?.env === 'production', JSON.stringify(setup.json).slice(0, 200));
  const { page: pp } = await open(WIDE, 'production visitor');
  await pp.goto(`${prod.at}/`);
  await pp.locator('input[type=password]').first().waitFor({ timeout: 30_000 });
  check('production: a visitor is asked to sign in or set up, never let in', (await me(pp)).status === 401);
  check('production: no badge', await pp.locator('.env-badge').count() === 0);
  await shot(pp, '3-production');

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
