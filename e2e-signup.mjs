// A whole self-serve sign-up, end to end, with every part of it real
// (docs/SELF-SERVE.md, "The four parts"): the form and the progress page as
// they are in apps/front/start, at their own address https://base.win; HQ's
// sign-up desk (node server/index.js with START_DESK=on); the control
// centre (apps/platform) with its runner; and a ready server (node
// server/index.js, set up as pool.mjs makes one). Each part's own tests put
// a stand-in where the next part would be. Here only what is not base.win's
// is a stand-in: Stripe (its API and its payment page), DNS, and the public
// address a new workspace gets.
//
// The walk, as the owner's checklist has it ("Before you open sign-ups",
// steps 7 to 9), then what a customer does:
//   1. Sign-ups are off as they ship: the form says "Sign-ups open soon".
//   2. The operator sets Preview with 1 a day and 1 in all on the Sign-ups
//      page, with a code. HQ's desk answers, with a test key; the ready
//      server says Ready; today's preview link is on the page.
//   3. Someone opens that link: the form shows, says it is a preview, and
//      its button says "Continue to payment". They fill it in; the address
//      is free; the payment page opens for the setup fee, for that address.
//   4. They pay. Back on the progress page: payment received. A test
//      payment is held for the owner.
//   5. The operator sees it under "Held for review at HQ", by its address
//      and its organization's name, with nothing of the person, and presses
//      Approve with a code. The runner gives it the ready server, sets it
//      up and sends HQ the link.
//   6. The progress page offers "Set your password", only in the browser
//      that paid. The link opens the new workspace at its own address; the
//      person chooses a password and lands on their desk, as its manager,
//      in a workspace with the name they typed.
//   7. Its address answers from that server: the control centre says so,
//      HQ is told, and the progress page says "Sign in".
//   8. They sign out, and sign in again with the email and the password.
//   9. The one place is taken: the next visitor with today's link is
//      offered the waiting list, and the address is no longer free.
//  10. No person's name, email or phone is on the Sign-ups page or in the
//      control centre's log; the log's chain is intact; no page threw.
//
// The first link opens at the workspace's own address here (the Sign-ups
// page's "Send the first link to the server's Render address" is unticked
// in step 2): the progress page opens only an https link, and the ready
// server's Render address on this machine is http://127.0.0.1. Which
// origin the link names is the only thing that box changes.
//
// Ports 5740 to 5744: 5740 the control centre (in this process, so the walk
// can run the runner a round at a time), 5741 HQ, 5742 the ready server,
// 5743 Stripe's API, 5744 every workspace's public address
// (OPS_PUBLIC_TEMPLATE, as e2e-ops.mjs has it). In the browser,
// https://base.win is apps/front from disk, https://hq.base.win is HQ,
// https://<name>.base.win is the ready server, and anything else outside
// this machine is refused.
//
//   npm run build  then  node e2e-signup.mjs
//   PORT_FROM=<n>  every port above moves to n…n+4
//   SHOTS=<dir>    where a failed step's screenshot goes
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bothNames } from './shared/old-names.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT_FROM = Number(process.env.PORT_FROM) || 5740;
const at = (n) => PORT_FROM + n;
const OPS = `http://127.0.0.1:${at(0)}`;
const HQ = `http://127.0.0.1:${at(1)}`;
const READY = `http://127.0.0.1:${at(2)}`;
const STRIPE = `http://127.0.0.1:${at(3)}`;
const PUBLIC = `http://127.0.0.1:${at(4)}`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-signup';
mkdirSync(SHOTS, { recursive: true });

Object.assign(process.env, {
  OPS_HOST: `127.0.0.1:${at(0)}`, OPS_INSECURE_COOKIES: '1', OPS_ALLOW_LOCAL: '1', OPS_PUBLIC_TEMPLATE: `${PUBLIC}/{name}`,
  OPS_SETUP_CODE: 'e2e-signup-setup-code-0123456789abcdef', OPS_SECRET: 'e2e-signup-secret-0123456789abcdefghijk',
  PLATFORM_SIGNING_KEY: 'test-only-platform-signing-key-0123456789abcdef',
});
const { serve } = await import('@hono/node-server');
const { openDb } = await import(`${ROOT}apps/platform/db.mjs`);
const { makeApp } = await import(`${ROOT}apps/platform/server.mjs`);
const { publicKeyOf } = await import(`${ROOT}apps/platform/keys.mjs`);
const { createCampaign } = await import(`${ROOT}apps/platform/campaigns.mjs`);
const { pollOnce } = await import(`${ROOT}apps/platform/poller.mjs`);
const { makeRunner, forgetAll } = await import(`${ROOT}apps/platform/signup-runner.mjs`);
const { verifyLog } = await import(`${ROOT}apps/platform/log.mjs`);
const { totp, base32Decode } = await import(`${ROOT}server/lib/twostep.js`);
const { FEE } = await import(`${ROOT}server/ext/start/rules.js`);
const KEY = publicKeyOf(process.env.PLATFORM_SIGNING_KEY).publicKey;

const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !extra ? '' : '  — ' + String(extra).slice(0, 500)}`);
  return !!ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// The person who signs up. Nothing of theirs may show on the Sign-ups page
// or in the control centre's log (step 10).
const PERSON = { name: 'Robin Sentinel-Example', email: 'robin.sentinel@example.org', phone: '604-555-0188' };
const ORG = 'Harbour Neighbours';
const SLUG = 'harbour-neighbours';
const OWN = `https://${SLUG}.base.win`;
const PASSWORD = 'harbour-forward-2027';
const STRIPE_KEY = 'sk_test_e2eSignupWalk0123456789';

// ── Stripe: its API (what HQ's desk asks) and its payment page ──
const sessions = new Map();
const stripeSaw = { keys: new Set(), bad: [] };
const sessionOf = (s) => ({
  id: s.id, object: 'checkout.session', status: s.status, payment_status: s.status === 'complete' ? 'paid' : 'unpaid', livemode: false, url: s.status === 'open' ? s.url : null,
  payment_intent: s.status === 'complete' ? { id: `pi_${s.id}`, latest_charge: { id: `ch_${s.id}`, created: s.paidAt, outcome: { risk_level: 'normal' } } } : null,
});
const stripe = createServer((req, res) => {
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    const say = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
    stripeSaw.keys.add(req.headers.authorization || '');
    const u = new URL(req.url, STRIPE);
    const one = /^\/v1\/checkout\/sessions\/([A-Za-z0-9_]+)(\/expire)?$/.exec(u.pathname);
    if (req.method === 'POST' && u.pathname === '/v1/checkout/sessions') {
      const p = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const id = `cs_test_${Math.random().toString(36).slice(2, 12)}${sessions.size}`;
      const s = { id, status: 'open', url: `https://checkout.stripe.test/c/pay/${id}`, params: Object.fromEntries(p), paidAt: null };
      sessions.set(id, s);
      return say(200, sessionOf(s));
    }
    const s = one ? sessions.get(one[1]) : null;
    if (s && req.method === 'GET' && !one[2]) return say(200, sessionOf(s));
    if (s && req.method === 'POST' && one[2]) {
      if (s.status !== 'open') return say(400, { error: { message: 'Only Checkout Sessions with a status in ["open"] can be expired.' } });
      s.status = 'expired';
      return say(200, sessionOf(s));
    }
    stripeSaw.bad.push(`${req.method} ${u.pathname}`);
    return say(404, { error: { message: 'No such address' } });
  });
});
stripe.listen(at(3), '127.0.0.1');

// ── Every workspace's public address (https://<name>.base.win, as the
// control centre looks for it): the ready server, once "connected" ──
const connected = new Set();
const addresses = createServer(async (req, res) => {
  const m = /^\/([a-z0-9-]+)(\/.*)$/.exec(req.url || '');
  if (!m || !connected.has(m[1]) || req.method !== 'GET') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":"Not found"}'); }
  try {
    const r = await fetch(`${READY}${m[2]}`, { redirect: 'manual' });
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' });
    return res.end(await r.text());
  } catch {
    res.writeHead(502, { 'content-type': 'application/json' });
    return res.end('{"error":"Not answering"}');
  }
});
addresses.listen(at(4), '127.0.0.1');

// ── The two real servers ──
const DROP = ['BASE_OPEN_SIGNUP', 'BASE_DEMO_EMAIL', 'BASE_SAMPLE', 'RENDER_EXTERNAL_URL', 'BASE_PUBLIC_URL', 'BASE_PATH', 'DATABASE_URL', 'MAIL_PROVIDER', 'RESEND_API_KEY',
  'SENDGRID_API_KEY', 'BASE_ORG_NAME', 'BASE_TZ', 'BASE_CITY', 'BASE_PROVINCE', 'BASE_JURISDICTION', 'BOOTSTRAP_SECRET', 'START_TURNSTILE_SITE_KEY', 'START_TURNSTILE_SECRET',
  'START_NOTIFY_TO', 'STRIPE_SECRET_KEY', 'NODE_ENV'].flatMap(bothNames);
const procs = [];
const start = (port, own) => {
  const env = { ...process.env, PORT: String(port), BASE_DATA: 'memory', BASE_JOBS: 'off', GEOCODER: 'off', GEOCODE_ON_SAVE: 'off', BASE_ENV: 'production', BASE_BRAND: 'base', BASE_CANDIDATES: 'none', BASE_PLATFORM_PUBKEY: KEY };
  for (const k of DROP) delete env[k];
  Object.assign(env, own);
  const p = { log: '' };
  p.proc = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.proc.stdout.on('data', (d) => { p.log += d; });
  p.proc.stderr.on('data', (d) => { p.log += d; });
  procs.push(p);
  return p;
};
process.on('exit', () => { for (const p of procs) { try { p.proc.kill('SIGKILL'); } catch { /* gone */ } } });
// HQ: base.win's own server, with its sign-up desk on ("Before you open
// sign-ups", step 1) and a test key for the payment page.
const hq = start(at(1), {
  BASE_OWN_URL: HQ, START_DESK: 'on', START_STRIPE_KEY: STRIPE_KEY, STRIPE_API_BASE: STRIPE, BASE_FORM_ORIGINS: 'https://base.win',
  BASE_TWO_STEP_KEY: 'e2e-signup-hq-two-step-key-0123456789abcdefghijklmnop',
});
// A ready server: what pool.mjs makes (render-guard.mjs poolSettings), at
// its Render address. It holds no address, place or name of anyone's.
const ready = start(at(2), {
  BASE_OWN_URL: READY, BOOTSTRAP_FROM: 'platform', BASE_TWO_STEP_KEY: 'e2e-signup-pool-two-step-key-0123456789abcdefghijklmn',
  GOOGLE_TOKEN_KEY: 'e2e-signup-pool-google-token-key-0123456789abcdefghij',
});
const healthOf = (origin) => fetch(`${origin}/api/health`).then((r) => r.json()).catch(() => null);
const up = async (origin, p) => {
  for (let i = 0; i < 240; i += 1) {
    if ((await healthOf(origin))?.ok) return;
    if (p.proc.exitCode !== null) break;
    await sleep(250);
  }
  throw new Error(`${origin} did not start: ${p.log.slice(-600)}`);
};

// ── The control centre, its database and its runner ──
const db = await openDb('');
const platform = serve({ fetch: makeApp({ db }).fetch, port: at(0), hostname: '127.0.0.1' });
const runner = makeRunner({ db, me: 'e2e-signup' });
const round = () => runner.round();
// Rounds until something holds (the runner's own pace is one every 15 s).
const rounds = async (what, test, ms = 60_000) => {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    last = await round();
    if (await test(last)) return true;
    await sleep(300);
  }
  throw new Error(`waited ${ms / 1000} s of rounds for ${what}; the last round: ${JSON.stringify(last)}`);
};
const selfserve = async () => (await db.query('select * from selfserve')).rows;

let browser = null;
const errors = [];
const outside = [];
try {
  await up(HQ, hq);
  await up(READY, ready);
  browser = await launchChromium();

  // The applicant's browser. base.win, HQ and the new workspace are at
  // their own https addresses; nothing else outside this machine answers.
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml', '.txt': 'text/plain', '.woff2': 'font/woff2' };
  const FRONT = join(ROOT, 'apps/front');
  const front = async (route) => {
    const path = normalize(decodeURIComponent(new URL(route.request().url()).pathname));
    let file = join(FRONT, path);
    if (!file.startsWith(FRONT)) return route.abort();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
    return route.fulfill({ status: 200, contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  };
  const to = (origin) => async (route) => {
    const u = new URL(route.request().url());
    try {
      await route.fulfill({ response: await route.fetch({ url: `${origin}${u.pathname}${u.search}`, maxRedirects: 0 }) });
    } catch { await route.abort().catch(() => {}); }
  };
  // Stripe's payment page: what it is for, and a button that pays.
  const payPage = async (route) => {
    const u = new URL(route.request().url());
    const m = /^\/c\/(pay|paid)\/([A-Za-z0-9_]+)$/.exec(u.pathname);
    const s = m ? sessions.get(m[2]) : null;
    if (!s || s.status !== 'open') return route.fulfill({ status: 404, contentType: 'text/plain', body: 'This payment page is closed.' });
    if (m[1] === 'paid') {
      s.status = 'complete';
      s.paidAt = Math.floor(Date.now() / 1000);
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><title>Paid</title><script>location.replace(${JSON.stringify(s.params.success_url)})</script>` });
    }
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="en"><title>Pay</title><h1 id="what"></h1><p id="line"></p><p id="amount"></p><a id="pay" href="/c/paid/${s.id}">Pay</a><a id="cancel" href="#">Back</a>
<script>const p = ${JSON.stringify(s.params)}; what.textContent = p['line_items[0][price_data][product_data][name]']; line.textContent = p['line_items[0][price_data][product_data][description]']; amount.textContent = p['line_items[0][price_data][unit_amount]'] + ' ' + p['line_items[0][price_data][currency]']; cancel.href = p.cancel_url;</script></html>` });
  };
  const visitor = async (label) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/Vancouver', serviceWorkers: 'block' });
    await ctx.route('**/*', (route) => {
      const url = route.request().url();
      if (/^(data|blob|about):/.test(url)) return route.continue();
      outside.push(`[${label}] ${url.slice(0, 120)}`);
      return route.abort();
    });
    await ctx.route('https://base.win/**', front);
    await ctx.route('https://hq.base.win/**', to(HQ));
    await ctx.route(`${OWN}/**`, to(READY));
    await ctx.route('https://checkout.stripe.test/**', payPage);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`[${label}] ${page.url()}: ${e.message}`));
    return { ctx, page };
  };
  // What base.win's own pages ask of Google (consent.js, a font) is refused
  // here, as everything outside is; only those are expected.
  const expected = (line) => /googletagmanager\.com|google-analytics\.com|fonts\.(googleapis|gstatic)\.com/.test(line);
  const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});
  const step = async (page, name, ok, extra) => { if (!check(name, ok, extra)) await shot(page, name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)); return ok; };

  // ── 1. Off, as it ships ──
  await db.query("update environments set server_url = $1 where campaign = 'hq'", [HQ]);
  await round();
  const first = await visitor('applicant');
  const { page } = first;
  await page.goto('https://base.win/start/', { waitUntil: 'networkidle' });
  await step(page, '1. off as it ships: the form says “Sign-ups open soon” and shows no form',
    await page.locator('#soon').isVisible() && !(await page.locator('#signup').isVisible()) && /Sign-ups open soon/.test(await page.innerText('#soon')));

  // ── 2. The operator: Preview, 1 a day, 1 in all ──
  // The operator is set up through the real screens; HQ's address (above)
  // and the ready server's row are written as the Campaigns and Render
  // pages write them (e2e-ops.mjs walks those), and the ready server is
  // recognised by the poller's own first look at it.
  const opsCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ops = await opsCtx.newPage();
  ops.on('pageerror', (e) => errors.push(`[operator] ${ops.url()}: ${e.message}`));
  await ops.goto(`${OPS}/setup`);
  await ops.fill('#code', process.env.OPS_SETUP_CODE);
  await ops.click('.btn-primary');
  await ops.waitForURL(/\/setup\/you$/);
  await ops.fill('#name', 'Olive Example');
  await ops.fill('#email', 'owner@example.org');
  await ops.fill('#password', 'a long test password 1');
  await ops.click('.btn-primary');
  await ops.waitForURL(/\/setup\/app$/);
  const secret = (await ops.textContent('.oc-key')).replace(/\s/g, '');
  await ops.fill('#code', totp(base32Decode(secret), Date.now()));
  await ops.click('.btn-primary');
  await ops.waitForURL(/\/setup\/codes$/);
  await ops.click('.btn-primary');
  await ops.waitForURL(`${OPS}/`);
  // A code from the app, typed for one change (a code works once).
  const code = async () => { await db.query('update operators set totp_last_step = null'); return totp(base32Decode(secret), Date.now()); };

  const POOL = 'pool-eesaaa';
  await db.transaction((tx) => createCampaign(tx, { name: POOL, display: 'Ready server', kind: 'pool', serverUrl: READY }));
  await db.query("update environments set render_service = $2, render_db = $3 where campaign = $1", [POOL, `srv-${POOL}-0000000000`, `dpg-${POOL}-0000000000`]);
  await pollOnce(db, { only: POOL });
  const pinned = (await db.query('select instance from environments where campaign = $1', [POOL])).rows[0]?.instance;
  check('2. the ready server is recognised at its Render address', Boolean(pinned), ready.log.slice(-300));

  await ops.goto(`${OPS}/signups`);
  const shipped = flat(await ops.innerText('body'));
  await step(ops, '2. the Sign-ups page ships off, with both limits 0',
    await ops.locator('input[name=mode][value=off]').isChecked() && await ops.inputValue('#per-day') === '0' && await ops.inputValue('#total') === '0', shipped.slice(0, 300));
  await ops.check('input[name=mode][value=preview]');
  await ops.fill('#per-day', '1');
  await ops.fill('#total', '1');
  await ops.uncheck('input[name=temp_link]');
  await ops.fill('#settings-code', await code());
  await ops.click('form[action="/signups/settings"] button[type=submit]');
  await ops.waitForLoadState('domcontentloaded');
  await rounds('HQ to take Preview with one place', (r) => r.pushed === 'ok' && r.capacity === 1 && r.ready.includes(POOL), 30_000);
  await ops.goto(`${OPS}/signups`);
  const now = flat(await ops.innerText('body'));
  await step(ops, '2. Preview is saved; HQ’s desk is answering with a test key; the ready server says Ready',
    await ops.locator('input[name=mode][value=preview]').isChecked() && /Answering: \d+ s ago\./.test(now) && /Stripe: test key/.test(now) && /HQ was told Preview, 1 more now/.test(now)
    && new RegExp(`${POOL}[^·]*· Ready`).test(now), now.slice(0, 900));
  const link = flat(await ops.locator('#preview-link').innerText().catch(() => ''));
  await step(ops, '2. today’s preview link is on the page', /^https:\/\/base\.win\/start\/\?preview=[A-Za-z0-9_-]{8,}$/.test(link), link);

  // ── 3. The form ──
  await page.goto('https://base.win/start/', { waitUntil: 'networkidle' });
  await step(page, '3. without the link, the form still says “Sign-ups open soon”', await page.locator('#soon').isVisible() && !(await page.locator('#signup').isVisible()));
  await page.goto(link, { waitUntil: 'networkidle' });
  await page.locator('#signup').waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
  await step(page, '3. with today’s link: the form, a note that it is a preview, “Continue to payment”, and the code gone from the address',
    await page.locator('#signup').isVisible() && await page.locator('#preview-note').isVisible() && flat(await page.innerText('#submit')) === 'Continue to payment' && !/preview=/.test(page.url()),
    `${page.url()} ${flat(await page.innerText('#submit').catch(() => ''))}`);
  await page.fill('#name', PERSON.name);
  await page.fill('#email', PERSON.email);
  await page.fill('#email2', PERSON.email);
  await page.fill('#phone', PERSON.phone);
  // The ward box is a municipal election's only: it shows with that level and leaves with any other.
  await page.selectOption('#kind', 'political');
  const wardShown = async () => page.locator('#ward-field').isVisible();
  check('3. an election campaign at the municipal level is asked whether the seat is a ward', await wardShown() && /elected by ward/.test(await page.locator('#ward-field').innerText()));
  await page.selectOption('#level', 'provincial');
  check('3. a provincial campaign is not asked about wards', !(await wardShown()));
  await page.selectOption('#level', 'municipal');
  await page.selectOption('#kind', 'nonprofit');
  check('3. an organization is not asked about wards', !(await page.locator('#ward-field').isVisible()));
  await page.fill('#org_name', ORG);
  await page.selectOption('#country', 'CA');
  await page.selectOption('#province', 'BC');
  await page.fill('#city', 'Vancouver');
  await page.check('#use-people');
  await page.check('#use-volunteers');
  await page.waitForFunction(() => /available|free/i.test(document.getElementById('slug-status').textContent), null, { timeout: 10_000 }).catch(() => {});
  await step(page, `3. the address follows the name (${SLUG}), and the desk says it is free`,
    await page.inputValue('#slug') === SLUG && /available|free/i.test(await page.innerText('#slug-status')), `${await page.inputValue('#slug')}: ${flat(await page.innerText('#slug-status'))}`);
  await page.check('#agree');
  await page.click('#submit');
  await page.waitForURL(/^https:\/\/checkout\.stripe\.test\/c\/pay\//, { timeout: 20_000 }).catch(() => {});
  const session = [...sessions.values()][0];
  const p = session?.params || {};
  await step(page, '3. the payment page opens: the setup fee, once, by card, for that address',
    /checkout\.stripe\.test/.test(page.url()) && sessions.size === 1 && p.mode === 'payment' && p['line_items[0][price_data][unit_amount]'] === String(FEE.cents)
    && p['line_items[0][price_data][currency]'] === FEE.currency && p['line_items[0][quantity]'] === '1' && p['payment_method_types[0]'] === 'card'
    && flat(await page.innerText('#line')) === `One-time setup of ${SLUG}.base.win` && p.customer_email === PERSON.email,
    `${page.url()} ${JSON.stringify(p).slice(0, 400)} ${flat(await page.innerText('body').catch(() => ''))}`);
  check('3. it sends the browser back to base.win only: the progress page once paid, the form if not',
    /^https:\/\/base\.win\/start\/status\/\?id=[A-Za-z0-9_-]{22}&t=[A-Za-z0-9_-]{32}$/.test(p.success_url || '') && /^https:\/\/base\.win\/start\/\?cancelled=[A-Za-z0-9_-]{22}$/.test(p.cancel_url || ''), `${p.success_url} ${p.cancel_url}`);
  check('3. HQ asked Stripe with base.win’s own key, and only at the addresses it uses', stripeSaw.keys.size === 1 && stripeSaw.keys.has(`Bearer ${STRIPE_KEY}`) && stripeSaw.bad.length === 0, stripeSaw.bad.join(' | '));

  // ── 4. Paid ──
  await page.click('#pay');
  await page.waitForURL('https://base.win/start/status/', { timeout: 20_000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll('#steps li.done').length >= 1, null, { timeout: 20_000 }).catch(() => {});
  const paidSays = flat(await page.innerText('main').catch(() => ''));
  await step(page, '4. back on the progress page, its token out of the address: payment received, for that address',
    page.url() === 'https://base.win/start/status/' && await page.locator('#steps li.done').count() === 1 && flat(await page.innerText('#addr')) === `${SLUG}.base.win`, `${page.url()} ${paidSays.slice(0, 300)}`);
  await step(page, '4. a test payment is held for the owner to look at, and the page says so', /checking your payment/i.test(flat(await page.innerText('#msg'))) && await page.locator('[data-set-password]').count() === 0, flat(await page.innerText('#msg')));

  // ── 5. The operator approves; the runner gives it the ready server ──
  await round();
  await ops.goto(`${OPS}/signups`);
  const held = flat(await ops.locator('section[aria-labelledby=review]').innerText());
  await step(ops, '5. held for review at HQ, by its address and its organization’s name',
    held.includes(SLUG) && held.includes(ORG) && await ops.locator('form[action="/signups/approve"]').count() === 1, held);
  check('5. nothing is given a server while it is held', (await selfserve()).length === 0 && (await healthOf(READY))?.campaignMade === false);
  await ops.locator('form[action="/signups/approve"] input[name=code]').fill(await code());
  await ops.click('form[action="/signups/approve"] button[type=submit]');
  await ops.waitForLoadState('domcontentloaded');
  await rounds('the sign-up to be given the server, set up, and its link sent to HQ', async () => (await selfserve())[0]?.state === 'reported', 90_000);
  const given = (await selfserve())[0];
  const camps = (await db.query('select name, kind, selfserve, archived_at is not null as archived from campaigns where name = any($1::text[]) order by name', [[SLUG, POOL]])).rows;
  check('5. a new campaign named for the address has the ready server; the ready server’s own row is archived',
    JSON.stringify(camps) === JSON.stringify([{ name: SLUG, kind: 'client', selfserve: true, archived: false }, { name: POOL, kind: 'pool', selfserve: null, archived: true }])
    || JSON.stringify(camps) === JSON.stringify([{ name: SLUG, kind: 'client', selfserve: true, archived: false }, { name: POOL, kind: 'pool', selfserve: false, archived: true }]), JSON.stringify(camps));
  const made = await healthOf(READY);
  check('5. the server is set up: the organization is made there under its name and its own address, and nobody else can sign up there', made?.campaignMade === true && made?.setupOpen === false && made?.organization === ORG && made?.address === OWN, JSON.stringify(made));
  check('5. the control centre keeps no link', !/reset#t=|[?&#]t=[A-Za-z0-9_-]{20,}/.test(JSON.stringify(given)), JSON.stringify(given).slice(0, 300));
  await ops.goto(`${OPS}/signups`);
  const card = flat(await ops.locator('section[aria-labelledby=signups]').innerText());
  await step(ops, '5. its card under “Sign-ups given a server” says the link was sent', card.includes(SLUG) && /Link sent/i.test(card), card.slice(0, 500));

  // ── 6. Set your password, in the browser that paid ──
  // Another browser that somehow had the page's address and token is told
  // where to go, and is never offered the link.
  const other = await visitor('another browser');
  const sid = new URL(p.success_url).searchParams;
  await other.page.goto(`https://base.win/start/status/?id=${sid.get('id')}&t=${sid.get('t')}`, { waitUntil: 'networkidle' });
  await other.page.waitForFunction(() => document.querySelectorAll('#steps li.done').length >= 3, null, { timeout: 15_000 }).catch(() => {});
  check('6. another browser is not offered the link', await other.page.locator('[data-set-password]').count() === 0 && /browser you paid with/.test(flat(await other.page.innerText('#msg'))), flat(await other.page.innerText('#msg')));
  await other.ctx.close();
  await page.locator('[data-set-password]').waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});
  await step(page, '6. the progress page offers “Set your password” once the link is there', await page.locator('[data-set-password]').isVisible(), flat(await page.innerText('main')).slice(0, 400));
  await page.click('[data-set-password]');
  await page.waitForURL(new RegExp(`^${OWN.replace(/\./g, '\\.')}/reset`), { timeout: 20_000 }).catch(() => {});
  await page.locator('#reset-password').waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});
  await step(page, '6. the link opens the new workspace at its own address, for the email typed, with its token out of the address',
    page.url().startsWith(`${OWN}/reset`) && !/t=/.test(page.url()) && flat(await page.innerText('.pw-for').catch(() => '')).includes(PERSON.email), `${page.url()} ${flat(await page.innerText('body').catch(() => '')).slice(0, 300)}`);
  await page.fill('#reset-password', PASSWORD);
  await page.click('button[type=submit]');
  await page.getByRole('button', { name: 'Continue' }).click({ timeout: 20_000 }).catch(() => {});
  await page.waitForURL(new RegExp(`^${OWN.replace(/\./g, '\\.')}/admin`), { timeout: 20_000 }).catch(() => {});
  await page.locator('.brand-org').first().waitFor({ timeout: 20_000 }).catch(() => {});
  const me = await page.evaluate(async () => (await fetch('/api/auth/me')).json()).catch(() => null);
  await step(page, '6. a password chosen, they land on their desk: its manager, in a workspace with the name they typed',
    page.url().startsWith(`${OWN}/admin`) && me?.user?.email === PERSON.email && me?.user?.name === PERSON.name && me?.role === 'manager' && me?.workspace?.name === ORG && me?.workspace?.slug === SLUG
    && flat(await page.innerText('.brand-org').catch(() => '')).includes(ORG), `${page.url()} ${JSON.stringify(me).slice(0, 300)}`);

  // ── 7. Its own address answers ──
  check('7. until its address answers, the control centre does not call it connected', (await selfserve())[0]?.live_at === null && (await selfserve())[0]?.state === 'reported');
  connected.add(SLUG);
  forgetAll(); // the runner looks at an address once a minute: this is the next look
  await rounds('its address to be seen answering, and HQ told', async () => (await selfserve())[0]?.state === 'live', 60_000);
  await ops.goto(`${OPS}/signups`);
  const live = flat(await ops.locator('section[aria-labelledby=signups]').innerText());
  await step(ops, '7. the control centre says its address is connected', /Connected/i.test(live) && live.includes(SLUG), live.slice(0, 500));
  const status = await visitor('applicant, later');
  await status.ctx.addInitScript((note) => { try { if (!localStorage.getItem('bw-start')) localStorage.setItem('bw-start', note); } catch { /* none */ } },
    await first.ctx.storageState().then((s) => s.origins.find((o) => o.origin === 'https://base.win')?.localStorage.find((e) => e.name === 'bw-start')?.value || 'null'));
  await status.page.goto('https://base.win/start/status/', { waitUntil: 'networkidle' });
  await status.page.locator('#msg a.btn').waitFor({ timeout: 15_000 }).catch(() => {});
  await step(status.page, '7. the progress page says every step is done, with “Sign in” at the workspace’s own address',
    await status.page.locator('#steps li.done').count() === await status.page.locator('#steps li').count() && await status.page.locator('#steps li').count() >= 4
    && await status.page.locator('#msg a.btn').getAttribute('href') === `${OWN}/` && await status.page.locator('[data-set-password]').count() === 0,
    flat(await status.page.innerText('main')).slice(0, 400));
  await status.ctx.close();

  // ── 8. Out, and in again with the password ──
  await page.evaluate(async () => { await fetch('/api/auth/logout', { method: 'POST' }); });
  await page.goto(`${OWN}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#login-email', PERSON.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(new RegExp(`^${OWN.replace(/\./g, '\\.')}/admin`), { timeout: 20_000 }).catch(() => {});
  await step(page, '8. signed out, they sign in again with the email and the password', page.url().startsWith(`${OWN}/admin`), `${page.url()} ${flat(await page.innerText('body').catch(() => '')).slice(0, 200)}`);

  // ── 9. The one place is taken ──
  const next = await visitor('the next visitor');
  await next.page.goto(link, { waitUntil: 'networkidle' });
  await next.page.locator('#signup').waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
  await step(next.page, '9. the next visitor with today’s link is offered the waiting list, with nothing to pay',
    flat(await next.page.innerText('#submit').catch(() => '')) === 'Join the waiting list' && await next.page.locator('#wait-line').isVisible() && !(await next.page.locator('#pay-print').isVisible()));
  const free = await next.page.evaluate(async (slug) => (await fetch(`https://hq.base.win/start/api/check-name?slug=${slug}`)).json(), SLUG).catch(() => null);
  check('9. and the address is no longer free', free?.available === false, JSON.stringify(free));
  await next.ctx.close();
  check('9. one payment page was ever opened', sessions.size === 1);

  // ── 10. Nothing of the person where it must not be; the log intact; no errors ──
  await ops.goto(`${OPS}/signups`);
  const signups = await ops.content();
  await ops.goto(`${OPS}/log`);
  const logPage = await ops.content();
  const logRows = JSON.stringify((await db.query('select * from ops_log')).rows) + JSON.stringify(await selfserve());
  const personal = [PERSON.name, PERSON.email, PERSON.phone, 'Sentinel', '555-0188', '5550188'];
  const found = personal.filter((x) => signups.includes(x) || logPage.includes(x) || logRows.includes(x));
  check('10. no name, email or phone of the person on the Sign-ups page, the Log page, or in the control centre’s rows', found.length === 0, found.join(' | '));
  const chain = await verifyLog(db);
  check('10. the control centre’s log is intact, with the sign-up on it', chain.ok === true && /signup\.live/.test(logRows) && /signup\.claimed|signup\.claim/.test(logRows), JSON.stringify(chain).slice(0, 200));
  check('10. no page threw an error', errors.length === 0, errors.join(' | '));
  const strays = outside.filter((l) => !expected(l));
  check('10. the pages asked for nothing outside base.win but Google’s tag and fonts', strays.length === 0, [...new Set(strays)].slice(0, 6).join(' | '));
} catch (e) {
  check(`the walk ran to the end: ${e.message}`, false, `HQ said: ${hq.log.slice(-400)} · the ready server said: ${ready.log.slice(-400)}`);
} finally {
  await browser?.close().catch(() => {});
  runner.stop();
  platform.close();
  stripe.close();
  addresses.close();
  for (const p of procs) { try { p.proc.kill('SIGTERM'); } catch { /* gone */ } }
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
