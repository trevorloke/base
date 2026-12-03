// Events E2E (server/ext/gatherings, EVENTS spec Part A) — one fresh
// in-memory campaign, made-up people. A manager at the desk (1440×900):
// with events off there is no Events tab and the API says "not found";
// Settings → "Event pages and RSVPs" turns them on and the tab appears. An
// event shift with one booking → its page's "Make this an event page" → the
// event's page reads "1 of 10 going" (the booking is its RSVP). Two guests
// each, and needs asked; "List it on the website’s events" (the home page
// given an Events section, which a plain campaign's lacks); a supporter
// RSVPs through the website's own form (on a phone, 390 wide) with a guest
// and a need → "3 of 10 going", and Guests lists "Guest of Dee". The desk adds a guest by
// name, renames a place, and the list says so. Cancelling the event (a
// manager's) cancels every place and the website's RSVP then says "This
// event is cancelled". At 390 wide: no sideways scroll on the list or the
// event. Turned off again: the tab is gone. Every claim checked against the
// API.
//
//   (cd web && npm run build)
//   PORT=5167 SHOTS=/tmp/events node e2e-events.mjs
// It starts its own server on PORT.
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addDays, dayOf, instantOf } from './shared/dayparts.js';
import { bothNames } from './shared/old-names.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 5167;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-events';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const until = async (fn, ms = 12000) => {
  const t0 = Date.now();
  for (;;) {
    try { if (await fn()) return true; } catch { /* not yet */ }
    if (Date.now() - t0 > ms) return false;
    await sleep(150);
  }
};

// ── The server, fresh and in memory ──
const serverLog = [];
const env = { ...process.env, BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory', PORT: String(PORT) };
for (const k of ['RESEND_API_KEY', 'MAIL_FROM', 'DATABASE_URL', 'BASE_JOBS', 'TWILIO_ACCOUNT_SID'].flatMap(bothNames)) delete env[k];
const server = spawn(process.execPath, ['server/index.js'], { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
      const r = await fetch(p.startsWith('/site/') ? p : '/api' + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      return { status: r.status, json: await r.json().catch(() => null) };
    }, [path, body]),
    shot: (n, full = false) => page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: full }),
    text: async (sel = 'body') => ((await page.innerText(sel).catch(() => '')) || '').replace(/\s+/g, ' ').trim(),
  };
};
const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const iso = (v) => (v ? new Date(v).toISOString() : null);
const D5 = addDays(dayOf(new Date()), 5);
const tabNames = (page) => page.evaluate(() => [...document.querySelectorAll('nav a')].map((a) => a.innerText.trim()).filter(Boolean));

try {
  // ── 1. A manager; events are off ──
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
  await page.waitForSelector('nav a', { timeout: 10000 });
  check('off: no Events tab', !(await tabNames(page)).includes('Events'), (await tabNames(page)).join(','));
  check('off: the API says not found, the switch reads off', (await D.api('/gatherings')).status === 404 && (await D.api('/gatherings/switch')).json?.on === false);

  // ── 2. Settings → turn it on ──
  await page.goto(`${ADMIN}/settings`, { waitUntil: 'domcontentloaded' });
  const sw = page.locator('[data-testid="events-switch"]');
  await sw.waitFor({ timeout: 10000 });
  check('Settings: the Events card says it is off until a manager turns it on', /Off until a manager turns it on\./.test(await sw.innerText()), await sw.innerText());
  await page.waitForFunction(() => document.querySelector('[data-testid="events-switch"] input')?.disabled === false, null, { timeout: 8000 }).catch(() => {});
  await sw.locator('input[type="checkbox"]').check();
  check('on: the switch says so', await until(async () => (await D.api('/gatherings/switch')).json?.on === true));
  check('on: an Events tab', await until(async () => (await tabNames(page)).includes('Events')), (await tabNames(page)).join(','));
  await D.shot('01-settings-switch');

  // ── 3. An event shift with a booking → its event page ──
  const shift = (await D.api('/actions/shift.create', {
    title: 'Spring supper', kind: 'event', starts_at: iso(instantOf(D5, '18:00')), ends_at: iso(instantOf(D5, '21:00')), location: 'Community hall', capacity: 10,
  })).json.shift;
  const ann = (await D.api('/actions/person.create', { name: 'Ann Example', email: `ann+${tag}@example.org` })).json.person;
  check('set-up: an event shift, Ann booked on it', (await D.api('/actions/shift.assign', { shift_id: shift.id, person_id: ann.id })).status === 200);
  await page.goto(`${ADMIN}/shifts/${shift.id}`, { waitUntil: 'domcontentloaded' });
  const make = page.locator('[data-testid="shift-event"] button:has-text("Make this an event page")');
  await make.waitFor({ timeout: 10000 });
  await make.click();
  await page.waitForURL(/\/gatherings\/[0-9a-f-]{36}$/, { timeout: 10000 });
  const gid = page.url().split('/').pop();
  await page.waitForSelector('[data-testid="event-going"]', { timeout: 10000 });
  check('the event’s page: "1 of 10 going" — her booking is her RSVP', (await D.text('[data-testid="event-going"]')) === '1 of 10 going', await D.text('[data-testid="event-going"]'));
  const g1 = (await D.api(`/gatherings/${gid}`)).json;
  check('API: one place issued, the shift is the event’s', g1.gathering.issued === 1 && g1.gathering.shift_id === shift.id, JSON.stringify(g1.gathering).slice(0, 200));
  await D.shot('02-event-details', true);

  // Settings: each person may bring two guests, and needs are asked.
  await page.fill('#ev-guests', '2');
  await page.locator('form[aria-labelledby="ev-set-h"] label.ot-check', { hasText: 'Ask about dietary and access needs' }).locator('input').check();
  await page.locator('form[aria-labelledby="ev-set-h"] button[type="submit"]').click();
  check('Settings: two guests each, needs asked', await until(async () => {
    const g = (await D.api(`/gatherings/${gid}`)).json?.gathering;
    return g?.max_guests === 2 && g?.ask_needs === true;
  }));
  const box = await page.locator('form[aria-labelledby="ev-set-h"] label.ot-check').first().boundingBox();
  check('Settings: each box is its own 44 px line', box && box.height >= 44, JSON.stringify(box));

  // ── 4. On the website; an RSVP with a guest, through the site's own form ──
  const site = await D.api('/site');
  check('the website is there', site.status === 200);
  // A plain campaign's home page has no Events section: the manager adds one,
  // as Website → Home → Add a section does.
  const homeRow = site.json.pages.find((x) => x.slug === '' || x.slug === 'home') || site.json.pages[0];
  const home = (await page.evaluate(async (id) => (await fetch(`/api/site/pages/${id}`)).json(), homeRow.id)).page;
  // Only the section: the seed's other sections still have their sample
  // words, which publishing refuses.
  const saved = await D.api('/actions/site.page.save', { id: home.id, modules: [{ id: 'events', kind: 'events', props: { title: 'Come and meet us', limit: 3 } }] });
  const pub = saved.status === 200 ? await D.api('/actions/site.page.publish', { id: home.id }) : null;
  check('Website: an Events section on the home page', pub?.status === 200, JSON.stringify([saved.status, pub?.status, pub?.json]));
  await page.locator('[data-testid="event-publish"]').click();
  check('listed with the website’s events', await until(async () => !!(await D.api(`/gatherings/${gid}`)).json?.gathering?.published_at));
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'America/Vancouver', locale: 'en-CA' });
  const vp = await phone.newPage();
  wire(vp, 'visitor');
  await vp.goto(`${BASE}/site/`, { waitUntil: 'load' });
  const card = vp.locator('details.rsvp', { has: vp.locator('summary', { hasText: 'Spring supper' }) }).first();
  await card.waitFor({ timeout: 10000 });
  await card.locator('summary').click();
  await card.locator('input[name="first_name"]').fill('Dee');
  await card.locator('input[name="email"]').fill(`dee+${tag}@example.org`);
  check('the site’s form asks how many guests (0 to 2) and about needs',
    (await card.locator('select[name="guests"] option').count()) >= 3 && (await card.locator('input[name="needs"]').count()) === 1);
  await card.locator('select[name="guests"]').selectOption('1');
  await card.locator('input[name="needs"]').fill('No nuts');
  await card.locator('button[type="submit"]').click();
  check('the website’s RSVP form takes it', await until(async () => (await D.api(`/gatherings/${gid}`)).json?.gathering?.issued === 3));
  await vp.screenshot({ path: `${SHOTS}/03a-site-rsvp-390.png`, fullPage: false });
  await phone.close();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="event-going"]', { timeout: 10000 });
  check('"3 of 10 going": Dee and her guest', (await D.text('[data-testid="event-going"]')) === '3 of 10 going', await D.text('[data-testid="event-going"]'));

  // ── 5. Guests: the list, add a guest, rename a place ──
  await page.click('nav.ev-tabs a:has-text("Guests")');
  await page.waitForSelector('[data-testid="event-guest"]', { timeout: 10000 });
  const guests = () => D.text('.ev-guests');
  check('Guests: Ann, Dee, and "Guest of Dee"', await until(async () => /Ann Example/.test(await guests()) && /\bDee\b/.test(await guests()) && /Guest of Dee/.test(await guests())), await guests());
  check('Guests: Dee’s need is on her place', (await D.api(`/gatherings/${gid}/attendees`)).json.attendees.some((a) => a.name === 'Dee' && a.needs === 'No nuts'));
  await page.fill('#ev-add-n', 'Flo Example');
  await page.click('[data-testid="event-add-guest"] button[type="submit"]');
  check('Add a guest: Flo is on the list', await until(async () => /Flo Example/.test(await guests())), await guests());
  const guestRow = page.locator('[data-testid="event-guest"]', { hasText: 'Guest of Dee' });
  await guestRow.locator('button:has-text("Rename")').click();
  await guestRow.locator('input').fill('Gus Example');
  await guestRow.locator('button[type="submit"]').click();
  check('Rename: Dee’s guest is now Gus', await until(async () => /Gus Example/.test(await guests()) && !/Guest of Dee/.test(await guests())), await guests());
  const att = (await D.api(`/gatherings/${gid}/attendees`)).json.attendees;
  check('API: four places, Gus by name and on no person record', att.length === 4 && att.some((a) => a.name === 'Gus Example' && !a.person_id), JSON.stringify(att.map((a) => [a.name, a.person_id])));
  await D.shot('03-event-guests', true);

  // ── 6. At 390 wide ──
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
  check('the guests at 390: no sideways scroll', (await overflowOf(page)) <= 0, await overflowOf(page));
  await D.shot('04-guests-390', true);
  await page.goto(`${ADMIN}/gatherings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="events-upcoming"]', { timeout: 10000 });
  check('the list at 390: the supper, "4 of 10 going", no sideways scroll', /Spring supper/.test(await D.text('[data-testid="events-upcoming"]')) && /4 of 10 going/.test(await D.text('[data-testid="events-upcoming"]')) && (await overflowOf(page)) <= 0, await D.text('[data-testid="events-upcoming"]'));
  await D.shot('05-list-390', true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ── 7. Cancel the event ──
  await page.goto(`${ADMIN}/gatherings/${gid}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-testid="event-cancel"]').click();
  await page.fill('#ev-cn', 'The hall is closed. We will be in touch.');
  await page.click('button:has-text("Yes, cancel it")');
  check('cancelled: every place is cancelled', await until(async () => (await D.api(`/gatherings/${gid}/attendees`)).json.attendees.every((a) => a.status === 'cancelled')));
  const late = await D.api('/site/api/forms/rsvp', { email: `late+${tag}@example.org`, shift_id: shift.id });
  check('the website’s RSVP: "This event is cancelled"', late.status === 400 && late.json?.error === 'This event is cancelled', JSON.stringify(late.json));
  await D.shot('06-cancelled', true);

  // ── 8. Off again ──
  await page.goto(`${ADMIN}/settings`, { waitUntil: 'domcontentloaded' });
  await sw.waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="events-switch"] input')?.checked === true, null, { timeout: 8000 }).catch(() => {});
  await sw.locator('input[type="checkbox"]').uncheck();
  check('off again: the API says not found', await until(async () => (await D.api('/gatherings')).status === 404));
  check('off again: no Events tab', await until(async () => !(await tabNames(page)).includes('Events')), (await tabNames(page)).join(','));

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
