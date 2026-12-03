// Events at the door E2E (server/ext/gatherings, EVENTS spec Part B). One
// fresh in-memory campaign, made-up people. Events turned on, a town hall
// made and published. A supporter on a 320-wide phone opens its page on the
// website, books two places through the page's own form and reads "You’re
// booked". The email (caught by a stand-in email service, never sent)
// carries the order's link; its page shows both places' QR codes and short
// codes, and each place has its own page. Then the manager, on a 390-wide
// phone, opens the door: "0 of 2 in". A typed short code checks one place in
// ("1 of 2 in"); the same code again says "already in". With no signal the
// second code is kept on the phone ("Kept on this phone"), and once signal is
// back it lands exactly once ("2 of 2 in" on the server, never 3). A name
// search finds the supporter; a walk-in is added and checked in. The scanner
// opens (camera or not) and closes with no page errors. At 320 and 390:
// no sideways scroll, and the door's buttons and fields are at least 44 px
// tall. Every claim checked against the API.
//
//   (cd web && npm run build)
//   PORT=5168 SHOTS=/tmp/events-door node e2e-events-door.mjs
// It starts its own server on PORT.
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bothNames } from './shared/old-names.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 5168;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-events-door';
mkdirSync(SHOTS, { recursive: true });
const MAILBOX = `${SHOTS}/mailbox.jsonl`;
const STUB = `${SHOTS}/email-stub.mjs`;
rmSync(MAILBOX, { force: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const until = async (fn, ms = 15000) => {
  const t0 = Date.now();
  for (;;) {
    try { if (await fn()) return true; } catch { /* not yet */ }
    if (Date.now() - t0 > ms) return false;
    await sleep(200);
  }
};

// ── A stand-in email service: what would be sent is written to a file ──
writeFileSync(STUB, `
import { appendFileSync } from 'node:fs';
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.resend.com/')) {
    appendFileSync(${JSON.stringify(MAILBOX)}, init.body + '\\n');
    return new Response(JSON.stringify({ id: 'e2e' }), { status: 200 });
  }
  return real(url, init);
};
`);
const mailbox = () => (existsSync(MAILBOX) ? readFileSync(MAILBOX, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// ── The server, fresh and in memory ──
const serverLog = [];
const env = { ...process.env, BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory', PORT: String(PORT), BASE_JOBS_EVERY_MS: '500' };
for (const k of ['RESEND_API_KEY', 'MAIL_FROM', 'DATABASE_URL', 'BASE_JOBS', 'TWILIO_ACCOUNT_SID', 'BASE_PUBLIC_URL'].flatMap(bothNames)) delete env[k];
env.RESEND_API_KEY = 'e2e-key';
const server = spawn(process.execPath, ['--import', pathToFileURL(STUB).href, 'server/index.js'], { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stderr.on('data', (d) => serverLog.push(String(d)));
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`server did not start: ${serverLog.join('')}`)), 30000);
  server.stdout.on('data', (d) => { if (/base\.win on :/.test(String(d))) { clearTimeout(t); resolve(); } });
  server.once('exit', (code) => { clearTimeout(t); reject(new Error(`server exited ${code}: ${serverLog.join('')}`)); });
});
process.on('exit', () => { try { server.kill('SIGKILL'); } catch { /* gone */ } });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(1));

const browser = await launchChromium();
const errors = [];
const wire = (page, who) => {
  page.on('pageerror', (e) => errors.push(`[${who}] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && /key|unique|warning/i.test(m.text())) errors.push(`[${who}] ${m.text()}`); });
  return {
    api: (path, body) => page.evaluate(async ([p, b]) => {
      const r = await fetch('/api' + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      return { status: r.status, json: await r.json().catch(() => null) };
    }, [path, body]),
    text: async (sel = 'body') => ((await page.innerText(sel).catch(() => '')) || '').replace(/\s+/g, ' ').trim(),
  };
};
const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
// Every visible button, field and select under sel shorter than 44 px.
const shortTargets = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} input:not([type=hidden]):not([type=checkbox]):not([type=radio]), ${s} select`)]
  .filter((el) => el.offsetParent !== null)
  .map((el) => [el.outerHTML.slice(0, 60), Math.round(el.getBoundingClientRect().height)])
  .filter(([, h]) => h < 44), sel);
const soon = (h) => new Date(Date.now() + h * 3600_000).toISOString();

try {
  // ── 1. A manager; Events on; a town hall, published ──
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: 'America/Vancouver', locale: 'en-CA' });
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
  const made = await D.api('/actions/gathering.create', {
    title: 'Town hall on the east side', type: 'town_hall', slug: 'east-side-town-hall', starts_at: soon(2), ends_at: soon(4),
    location: 'Example Community Room, 9912 Example St', capacity: 40, max_guests: 1, summary: 'Questions and answers.',
  });
  const gid = made.json?.gathering?.id;
  check('set-up: a town hall, published', gid && (await D.api('/actions/gathering.publish', { id: gid, on: true })).status === 200, JSON.stringify(made.json).slice(0, 200));

  // ── 2. A supporter books two places on a 320-wide phone ──
  const small = await browser.newContext({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, timezoneId: 'America/Vancouver', locale: 'en-CA', hasTouch: true, isMobile: true });
  const vp = await small.newPage();
  wire(vp, 'visitor');
  await vp.goto(`${BASE}/site/events/east-side-town-hall`, { waitUntil: 'load' });
  check('the event page: its title and where', /Town hall on the east side/.test(await vp.innerText('body')) && /9912 Example St/.test(await vp.innerText('body')));
  check('the event page at 320: no sideways scroll', (await overflowOf(vp)) <= 0, await overflowOf(vp));
  const words = (await vp.innerText('body')).replace(/\s+/g, ' ');
  check('the event page says "places", never "tickets"', !/\btickets?\b/i.test(words), words.slice(0, 200));
  const form = vp.locator('form[action$="/api/forms/tickets"]');
  await form.locator('select[name^="qty_"]').first().selectOption('2');
  await form.locator('input[name="first_name"]').fill('Dee');
  await form.locator('input[name="last_name"]').fill('Example').catch(() => {});
  await form.locator('input[name="email"]').fill(`dee+${tag}@example.org`);
  const book = form.locator('button[type="submit"]');
  const bookBox = await book.boundingBox();
  check('the book button is at least 44 px tall and fits 320', bookBox && bookBox.height >= 44 && bookBox.width <= 320, JSON.stringify(bookBox));
  await vp.screenshot({ path: `${SHOTS}/01-event-320.png`, fullPage: true });
  await book.click();
  await vp.waitForURL(/sent=tickets/, { timeout: 15000 });
  check('booked: "You’re booked"', /You’re booked/.test(await vp.innerText('body')));
  check('API: two places for Dee', await until(async () => (await D.api(`/gatherings/${gid}/attendees`)).json?.attendees?.length === 2));

  // ── 3. The email, the order's page, one place's page ──
  check('the email: one, to Dee', await until(async () => mailbox().some((m) => [].concat(m.to).join().includes(`dee+${tag}@example.org`))), mailbox().length);
  const mail = mailbox().find((m) => [].concat(m.to).join().includes(`dee+${tag}@example.org`)) || {};
  const orderUrl = /https?:\/\/[^\s"<]+\/t\/[A-Za-z0-9_-]{22}/.exec(mail.text || '')?.[0];
  const shorts = [...(mail.text || '').matchAll(/^([A-HJ-NP-Z2-9]{6}) · /gm)].map((m) => m[1]);
  check('the email: the order’s link and two short codes', orderUrl && shorts.length === 2, `${orderUrl} ${shorts}`);
  await vp.goto(orderUrl.replace(/^https?:\/\/[^/]+/, BASE), { waitUntil: 'load' });
  const tText = await vp.innerText('body');
  check('the order’s page: both short codes and their QR codes', shorts.every((s) => tText.includes(s)) && (await vp.locator('svg[role="img"], svg[aria-label]').count()) >= 2, tText.slice(0, 200));
  check('the order’s page at 320: no sideways scroll', (await overflowOf(vp)) <= 0, await overflowOf(vp));
  await vp.screenshot({ path: `${SHOTS}/02-order-320.png`, fullPage: true });
  const kHref = await vp.locator('a[href*="/k/"]').first().getAttribute('href').catch(() => null);
  if (kHref) {
    await vp.goto(new URL(kHref, vp.url()).href, { waitUntil: 'load' });
    const kText = await vp.innerText('body');
    check('one place’s page: one short code and its QR', shorts.filter((s) => kText.includes(s)).length === 1 && (await vp.locator('svg').count()) >= 1, kText.slice(0, 200));
    check('one place’s page at 320: no sideways scroll', (await overflowOf(vp)) <= 0, await overflowOf(vp));
    await vp.screenshot({ path: `${SHOTS}/03-place-320.png`, fullPage: true });
  } else check('the order’s page links each place’s own page', false);
  await small.close();

  // ── 4. The door on a 390-wide phone ──
  const state = await desk.storageState();
  const door = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'America/Vancouver', locale: 'en-CA', hasTouch: true, isMobile: true, storageState: state });
  const dp = await door.newPage();
  const P = wire(dp, 'door');
  await dp.goto(`${ADMIN}/door/${gid}`, { waitUntil: 'domcontentloaded' });
  await dp.waitForSelector('[data-testid="door-count"]', { timeout: 15000 });
  const count = () => P.text('[data-testid="door-count"]');
  check('the door: "0 of 2 in"', await until(async () => /^0 of 2 in/.test(await count())), await count());
  check('the door at 390: no sideways scroll', (await overflowOf(dp)) <= 0, await overflowOf(dp));
  const short = await shortTargets(dp, '[data-testid="door"]');
  check('the door: every button and field at least 44 px tall', short.length === 0, JSON.stringify(short));
  await dp.screenshot({ path: `${SHOTS}/04-door-390.png`, fullPage: true });

  const typeCode = async (code) => {
    await dp.fill('[data-testid="door-code"]', code);
    await dp.locator('[data-testid="door-code"]').press('Enter');
  };
  const said = () => P.text('[data-testid="door-said"]');
  await typeCode(shorts[0].toLowerCase().replace(/^(...)/, '$1 '));
  check('a typed code (any case, a space): "Checked in"', await until(async () => /Checked in/.test(await said())), await said());
  check('the door: "1 of 2 in"', await until(async () => /^1 of 2 in/.test(await count())), await count());
  await typeCode(shorts[0]);
  check('the same code again: "already in"', await until(async () => /already in|Already in/.test(await said())), await said());
  const checkedIn = async () => (await D.api(`/gatherings/${gid}/attendees`)).json.attendees.filter((a) => a.status === 'checked_in').length;
  check('API: one checked in', await until(async () => (await checkedIn()) === 1));

  // ── 5. No signal: the second code is kept, then lands once ──
  await door.setOffline(true);
  await typeCode(shorts[1]);
  check('no signal: "Kept on this phone"', await until(async () => /Kept on this phone/.test(await said())), await said());
  check('no signal: "2 of 2 in" on the phone', await until(async () => /^2 of 2 in/.test(await count())), await count());
  await dp.screenshot({ path: `${SHOTS}/05-door-offline-390.png`, fullPage: true });
  check('no signal: still one checked in on the server', (await checkedIn()) === 1);
  await door.setOffline(false);
  check('signal back: it lands (two checked in)', await until(async () => (await checkedIn()) === 2, 30000), await checkedIn());
  await sleep(1500);
  const att = (await D.api(`/gatherings/${gid}/attendees`)).json.attendees;
  check('signal back: exactly once (two places, two in)', att.length === 2 && att.filter((a) => a.status === 'checked_in').length === 2, JSON.stringify(att.map((a) => a.status)));

  // ── 6. A name, a walk-in, the scanner ──
  await dp.fill('[data-testid="door-find"]', 'Dee');
  await dp.locator('[data-testid="door-find"]').press('Enter');
  check('find a name: Dee', await until(async () => (await dp.locator('[data-testid="door-found-row"]').count()) >= 1 && /Dee/.test(await P.text('.door-found'))), await P.text('.door-found'));
  await dp.click('[data-testid="door-walkin"]');
  await dp.fill('#door-wi-n', 'Wes Walkin');
  await dp.locator('form[aria-labelledby="door-wi-h"] button[type="submit"]').click();
  check('a walk-in: "Added and checked in"', await until(async () => /Added and checked in/.test(await said())), await said());
  check('API: the walk-in is on the list, checked in', await until(async () => (await D.api(`/gatherings/${gid}/attendees`)).json.attendees.some((a) => /Wes Walkin/.test(a.name) && a.status === 'checked_in')));
  await dp.click('[data-testid="door-scan"]');
  check('the scanner opens (a camera, or "type the code instead")', await until(async () => (await dp.locator('[data-testid="door-scanner"]').count()) === 1));
  await dp.locator('[data-testid="door-scanner"] button').click();
  check('the scanner closes', await until(async () => (await dp.locator('[data-testid="door-scanner"]').count()) === 0));
  check('the door at 390 after it all: no sideways scroll', (await overflowOf(dp)) <= 0, await overflowOf(dp));
  await dp.screenshot({ path: `${SHOTS}/06-door-end-390.png`, fullPage: true });

  // ── 7. Off: the door and the page are gone ──
  check('off', (await D.api('/actions/workspace.gatherings', { on: false })).status === 200);
  const offPage = await page.evaluate(async () => (await fetch('/site/events/east-side-town-hall')).status);
  check('off: the event page is the site’s not-found', offPage === 404, offPage);

  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('the journey ran to its end', false, e.stack || e.message);
} finally {
  await browser.close();
  await new Promise((r) => { if (server.exitCode !== null) { r(); return; } server.removeAllListeners('exit'); server.once('exit', r); server.kill('SIGTERM'); });
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
