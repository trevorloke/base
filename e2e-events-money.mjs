// Paid tickets E2E (server/ext/gatherings money.js, EVENTS spec Part C),
// against a stand-in Stripe (server/test/fake-stripe.js: its own checkout
// page, its signed webhooks) and a stand-in email service (what would be
// sent is kept here, never sent). One fresh in-memory campaign, made-up
// people. base.win runs in this process so the buyer's declaration can be
// stood in for as confirmed (switch.js confirmDeclarationForTests): as
// shipped, paid tickets can't be turned on until the financial agent has
// confirmed its words.
//
//   1. A manager signs up; Events on. Settings shows "Paid tickets" under
//      Events with its financial agent's note; ticked, it's on.
//   2. A gala, published; its "Dinner" kind priced at $250 with a fair market
//      value of $90 (and how it was worked out), typed on the event's page.
//   3. A buyer on a 320-wide phone opens the event page: "$250 each", and
//      what part of it is a contribution. Two tickets, the declaration
//      ticked, "Go to payment": Stripe's page shows $500. Paid, they're back
//      on the event's thanks page. The webhook lands: the tickets come by
//      email, the order is paid, and the $320 above fair value is a gift.
//   4. The treasurer's view on a 390-wide phone: the event's Money tab,
//      $500 taken, $320 contributions, contributions.csv. "Refund the whole
//      order", confirmed: the job runner refunds it through Stripe, and the
//      order reads Refunded.
//   5. At 320 and 390: no sideways scroll; the booking form's and the Money
//      tab's buttons and fields are at least 44 px tall; no page errors.
//
//   (cd web && npm run build)
//   PORT=5172 SHOTS=/tmp/events-money node e2e-events-money.mjs
// Ports: PORT (base.win), PORT+1 (Stripe).
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';
import { bothNames } from './shared/old-names.js';

const PORT = Number(process.env.PORT) || 5172;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-events-money';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const SECRET = `whsec_e2e_${tag}`;
const KEY = `sk_test_e2e_${tag}`;
const until = async (fn, ms = 20000) => {
  const t0 = Date.now();
  for (;;) {
    try { if (await fn()) return true; } catch { /* not yet */ }
    if (Date.now() - t0 > ms) return false;
    await sleep(250);
  }
};

// ── base.win, in this process, with Stripe and email stood in for ──
for (const k of ['DATABASE_URL', 'RESEND_API_KEY', 'MAIL_FROM', 'BASE_PUBLIC_URL', 'BASE_PATH', 'BASE_JOBS', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'].flatMap(bothNames)) delete process.env[k];
Object.assign(process.env, {
  BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory', GEOCODE_ON_SAVE: 'off',
  STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET, RESEND_API_KEY: 'e2e-key',
});
const mailbox = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  if (String(url).startsWith('https://api.resend.com/')) {
    mailbox.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: 'e2e' }), { status: 200 });
  }
  return realFetch(url, init);
};
const { startFakeStripe } = await import('./server/test/fake-stripe.js');
const fake = await startFakeStripe({ port: PORT + 1, secret: SECRET, webhookUrl: `${BASE}/stripe/webhook`, apiKey: KEY });
process.env.STRIPE_API_BASE = fake.url;
const { serve } = await import('@hono/node-server');
const { app } = await import('./server/index.js');
const { getDb } = await import('./server/db/client.js');
const { startJobRunner, stopJobRunner } = await import('./server/lib/jobs.js');
const { confirmDeclarationForTests } = await import('./server/ext/gatherings/switch.js');
confirmDeclarationForTests(true);
const server = serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' });
startJobRunner(await getDb(), { everyMs: 500 });
await sleep(300);

const browser = await launchChromium();
const errors = [];
const wire = (page, who) => {
  page.on('pageerror', (e) => errors.push(`[${who}] ${e.message}`));
  return {
    api: (path, body) => page.evaluate(async ([p, b]) => {
      const r = await fetch('/api' + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      return { status: r.status, json: await r.json().catch(() => null) };
    }, [path, body]),
    text: async (sel = 'body') => ((await page.innerText(sel).catch(() => '')) || '').replace(/\s+/g, ' ').trim(),
  };
};
const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const shortTargets = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} input:not([type=hidden]):not([type=checkbox]):not([type=radio]), ${s} select, ${s} a.btn`)]
  .filter((el) => el.offsetParent !== null)
  .map((el) => [el.outerHTML.slice(0, 70), Math.round(el.getBoundingClientRect().height)])
  .filter(([, h]) => h < 44), sel);
const soon = (h) => new Date(Date.now() + h * 3600_000).toISOString();

try {
  // ── 1. A manager; Events on; paid tickets on in Settings ──
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, timezoneId: 'America/Vancouver', locale: 'en-CA' });
  const page = await desk.newPage();
  const D = wire(page, 'desk');
  await page.goto(`${BASE}/signup`, { waitUntil: 'domcontentloaded' });
  await page.fill('#su-name', 'Morgan Example');
  if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Example Campaign');
  await page.fill('#su-email', `morgan+${tag}@example.org`);
  await page.fill('#su-password', 'events-example-2026');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/admin\/?$/, { timeout: 20000 });
  check('set-up: the website is there', (await D.api('/site')).status === 200);
  check('set-up: Events on', (await D.api('/actions/workspace.gatherings', { on: true })).status === 200);
  await page.goto(`${ADMIN}/settings`, { waitUntil: 'domcontentloaded' });
  const paidBox = page.locator('[data-testid="events-paid-switch"]');
  check('Settings: "Paid tickets" under Events', await paidBox.waitFor({ timeout: 15000 }).then(() => true, () => false));
  check('Settings: it says it waits for the financial agent', /financial agent/.test(await D.text('[data-testid="events-paid-switch"]')));
  await paidBox.locator('input[type="checkbox"]').check();
  check('Settings: ticked, paid tickets are on', await until(async () => (await D.api('/gatherings/switch')).json?.paid === true));
  await page.screenshot({ path: `${SHOTS}/1-settings.png`, fullPage: true });

  // ── 2. A gala with a priced kind ──
  const made = await D.api('/actions/gathering.create', {
    title: 'Spring gala dinner', type: 'gala', slug: 'spring-gala-dinner', starts_at: soon(24 * 10), ends_at: soon(24 * 10 + 4),
    location: 'Example Hall, 100 Example Rd', capacity: 40,
  });
  const gid = made.json?.gathering?.id;
  check('set-up: a gala, published', gid && (await D.api('/actions/gathering.publish', { id: gid, on: true })).status === 200, JSON.stringify(made.json).slice(0, 200));
  await page.goto(`${ADMIN}/gatherings/${gid}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Add another kind of booking' }).click();
  const newRow = page.locator('.ev-type-new');
  const typed = await newRow.waitFor({ timeout: 10000 }).then(() => true, () => false);
  if (typed) {
    await newRow.locator('input[id^="ty-n-"]').fill('Dinner');
    await newRow.locator('input[id^="ty-p-"]').fill('250');
    await newRow.locator('input[id^="ty-v-"]').fill('90');
    await newRow.locator('input[id^="ty-vn-"]').fill('The caterer’s quote: $90 a plate');
    await newRow.locator('button[type="submit"]').click();
  }
  const one = async () => (await D.api(`/gatherings/${gid}`)).json;
  check('the event page: a price and its fair market value, typed', typed && await until(async () => (await one()).types.some((y) => y.price_cents === 25000 && y.fmv_cents === 9000)));
  check('the event page: the kind reads its price', await until(async () => /\$250\.00 a ticket/.test(await D.text())), (await D.text()).slice(0, 200));
  check('the event page: a Money tab for the money desk', await page.locator('[data-testid="event-money-tab"]').count() === 1);
  // Only the paid kind on sale: stop the free one the event started with.
  const free = (await one()).types.find((y) => !y.walk_in && !y.price_cents && !y.stopped_at);
  if (free) await D.api('/actions/ticket.type.stop', { id: free.id });
  await page.screenshot({ path: `${SHOTS}/2-event.png`, fullPage: true });

  // ── 3. A buyer, on a phone ──
  // The site lets its forms go on to checkout.stripe.com only (public.js
  // cspFor); the stand-in Stripe is on this machine, so the buyer's browser
  // skips that one rule here.
  const phoneCtx = await browser.newContext({ bypassCSP: true, viewport: { width: 320, height: 720 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'America/Vancouver', locale: 'en-CA' });
  const phone = await phoneCtx.newPage();
  const P = wire(phone, 'buyer');
  await phone.goto(`${BASE}/site/events/spring-gala-dinner`, { waitUntil: 'load' });
  const said = await P.text();
  check('the website: "$250 each"', /\$250 each/.test(said), said.slice(0, 300));
  check('the website: what part of it is a contribution', /\$90 is the fair market value.*\$160 is a contribution/.test(said));
  check('the website: the declaration to tick', await phone.locator('input[name="declaration"]').count() === 1);
  check('320: no sideways scroll on the event page', (await overflowOf(phone)) <= 0, await overflowOf(phone));
  const shortForm = await shortTargets(phone, '#m-tickets');
  check('320: the booking form’s targets are 44 px', shortForm.length === 0, JSON.stringify(shortForm));
  await phone.locator('select[name^="qty_"]').first().selectOption('2');
  await phone.fill('#ev-first', 'Pat');
  await phone.fill('#ev-last', 'Buyer');
  await phone.fill('#ev-email', `pat+${tag}@example.org`);
  // A contribution is kept with the contributor's address, as for a donation.
  await phone.fill('#ev-addr', '100 Example St');
  await phone.fill('#ev-city', 'Exampleton');
  await phone.fill('#ev-postal', 'V0V 0V0');
  await phone.locator('input[name="declaration"]').check();
  await phone.screenshot({ path: `${SHOTS}/3-form-320.png`, fullPage: true });
  await phone.getByRole('button', { name: 'Go to payment' }).click();
  await phone.waitForURL((u) => u.href.startsWith(`${fake.url}/pay/`), { timeout: 20000 }).catch(() => {});
  check('off to Stripe’s page', phone.url().startsWith(`${fake.url}/pay/`), `${phone.url()} ${(await P.text('#m-tickets')).slice(0, 300)}`);
  check('Stripe’s page: $500', /\$500/.test(await P.text()));
  await phone.getByRole('button', { name: 'Pay' }).click();
  await phone.waitForURL(/\/events\/spring-gala-dinner\/thanks/, { timeout: 20000 }).catch(() => {});
  check('back on the event’s thanks page', /\/site\/events\/spring-gala-dinner\/thanks\?s=cs_/.test(phone.url()), phone.url());
  check('the thanks page: the tickets are on their way', /Your tickets are on their way/.test(await P.text()));
  check('the thanks page: no order code in its address', !/\/t\//.test(phone.url()));
  await phone.screenshot({ path: `${SHOTS}/4-thanks-320.png`, fullPage: true });
  const money = async () => (await D.api(`/gatherings/${gid}/money`)).json;
  check('the webhook landed: the order is paid', await until(async () => (await money())?.orders?.some((o) => o.status === 'paid')));
  const m1 = await money();
  check('the money: $500 taken, $320 a contribution, $180 fair value', m1?.totals?.gross_cents === 50000 && m1.totals.contribution_cents === 32000 && m1.totals.fmv_cents === 18000, JSON.stringify(m1?.totals));
  check('the tickets come by email', await until(() => mailbox.some((m) => [].concat(m.to).join().includes(`pat+${tag}@example.org`) && /\/t\//.test(`${m.text} ${m.html}`))), mailbox.length);

  // ── 4. The treasurer's view on a 390 phone: the Money tab, a refund ──
  const tre = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'America/Vancouver', locale: 'en-CA', storageState: await desk.storageState() });
  const tp = await tre.newPage();
  const T = wire(tp, 'money');
  await tp.goto(`${ADMIN}/gatherings/${gid}/money`, { waitUntil: 'domcontentloaded' });
  check('the Money tab: totals', await tp.locator('[data-testid="event-money"]').waitFor({ timeout: 15000 }).then(() => true, () => false));
  const mt = await T.text('[data-testid="event-money"]');
  check('the Money tab: $500 taken, $320 contributions', /\$500\.00/.test(mt) && /\$320\.00/.test(mt), mt.slice(0, 300));
  const csvHref = await tp.locator('[data-testid="event-money-csv"]').getAttribute('href');
  const csv = await tp.evaluate(async (h) => (await fetch(h)).text(), csvHref);
  check('contributions.csv: the order, its contribution part, its gift', /Contribution/.test(csv) && /500\.00,180\.00,320\.00,[0-9a-f-]{36},/.test(csv), csv.slice(0, 400));
  check('contributions.csv: the contributor’s address', /100 Example St,Exampleton,V0V 0V0/.test(csv), csv.slice(0, 400));
  check('390: no sideways scroll on the Money tab', (await overflowOf(tp)) <= 0, await overflowOf(tp));
  const shortMoney = await shortTargets(tp, '.ev-page');
  check('390: the Money tab’s targets are 44 px', shortMoney.length === 0, JSON.stringify(shortMoney));
  await tp.screenshot({ path: `${SHOTS}/5-money-390.png`, fullPage: true });
  await tp.getByRole('button', { name: 'Refund the whole order' }).click();
  await tp.getByRole('button', { name: 'Yes, refund' }).click();
  check('the refund is on its way', await until(async () => /Refund on its way/.test(await T.text())));
  check('refunded through Stripe by the job runner', await until(async () => fake.refunds.some((r) => r.amount === 50000)), JSON.stringify(fake.refunds));
  check('the order reads Refunded', await until(async () => (await money())?.orders?.some((o) => o.status === 'refunded')));
  await tp.reload({ waitUntil: 'domcontentloaded' });
  check('the Money tab: Refunded', await until(async () => /Refunded/.test(await T.text('[data-testid="event-money"]'))));
  check('320: still no sideways scroll on the thanks page', (await overflowOf(phone)) <= 0);
  await page.goto(`${ADMIN}/settings`, { waitUntil: 'domcontentloaded' });
  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('ran to the end', false, e.stack || e.message);
} finally {
  await browser.close();
  stopJobRunner();
  server.close();
  await fake.close();
  confirmDeclarationForTests(false);
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
