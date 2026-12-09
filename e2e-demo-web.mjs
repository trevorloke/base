// The demo in the app, in a browser (DEMO.md 3.11 and 4.2, lane D4): the
// whole journey of a visitor at 1440 px and at 390 px, on one demo server
// where every visitor has a private sample of their own (BASE_ENV=demo with
// DEMO_SANDBOXES=on), in memory. Made-up data only.
//   1. /try, the chooser: the owner's three kinds in order (election
//      campaign first and picked, nonprofit or advocacy group, fundraising
//      campaign; nothing coming soon), the owner's eleven cities in order; what has no sample yet says "Coming
//      soon" and cannot be picked, and a plain line says what is ready;
//      the keyboard reaches every choice and the button; the made-up-data
//      notice, "Book a call" (a new tab) and go@base.win; told to search
//      engines as noindex; no version line; nothing wider than the screen.
//      The sign-in page sends a visitor here.
//   2. Open my sample: the manager's desk first, on who knows whom (People →
//      Most connected), with names on it. The demo bar: the kind and
//      the city, "Ends in 23 hours", Book a call, go@base.win, Try this; no
//      Staging badge, no version line, one line on a desktop.
//   3. Every desk nav item opens with no screen that failed and nothing
//      still "Loading…" or "Counting…" after 10 s.
//   4. The invitation to book a call: after three screens, once a visit; it
//      takes no focus; Escape puts it away; not again after a reload; no
//      slide when the visitor asks for less motion.
//   5. The map: the sample's own streets drawn on paper, "Sample streets,
//      made up", no map service asked for anything.
//   6. See what volunteers see: the field app as the sample's volunteer;
//      the bar says "Back to the manager's view", and back.
//   7. Change: the chooser says a sample is open and offers to go back.
//   8. The sample ended (a 410 from the server): the chooser says so, takes
//      the focus to the message, and "Start a new one" opens a new sample.
//   After review: Try this opens inside the screen; the Today card on the
//   demo says "Sample streets, made up" (never a street map's credit) and
//   draws the sample's streets; with a sample open, Open my sample asks
//   first in one line; Escape puts the invitation away wherever the focus
//   is, and "Not now" gives the focus back to the bar; /try on a server
//   with no demo says only that.
// No address outside this machine is asked for in the whole walk (the
// booking page is answered by the walk itself, in its new tab).
//
//   npm run build  then  PORT=5730 SHOTS=/tmp/demo-web node e2e-demo-web.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bothNames } from './shared/old-names.js';
import { DEMO_KEYS, DEMO_MAP_KEYS } from './server/lib/demoguard.js';

const PORT = Number(process.env.PORT) || 5730;
const SHOTS = process.env.SHOTS || '/tmp/base-win-demo-web';
mkdirSync(SHOTS, { recursive: true });
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60_000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return true; if (Date.now() > end) return false; await sleep(250); } };

const BOOK = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';
const DEMO = {
  BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', BASE_BRAND: 'base', BASE_ORG_NAME: 'Sample Organization',
  BASE_SLATES: 'council:City council,school_board:School board,main:Main campaign', BASE_FRAME_HOSTS: 'https://base.win,https://www.base.win',
  GEOCODER: 'off', DEMO_HOURS: '24', DEMO_MAX_LIVE: '300', DEMO_MAKES_PER_HOUR: '60', DEMO_POOL: '1',
  // The walk opens five samples from one address: more than a visitor may in an hour.
  DEMO_MAKES_PER_ADDRESS_HOUR: '20',
  DEMO_STATS_KEY: 'made-up-for-this-walk-0123456789abcdef', // not a real key: this walk's own
};
const base = { ...process.env, BASE_DATA: 'memory', BASE_JOBS: 'off', GEOCODE_ON_SAVE: 'off' };
for (const k of ['BASE_ENV', 'DEMO_SANDBOXES', 'DEMO_POOL', 'DEMO_SAMPLE_PEOPLE', 'DEMO_STATS_KEY', 'DEMO_EGRESS', 'BASE_OPEN_SIGNUP', 'BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'BASE_DEMO_EMAIL', 'BASE_PUBLIC_URL', 'BASE_PATH', 'DATABASE_URL', 'RENDER',
  'NODE_ENV', 'BASE_CLOCK_SHIFT_MS', 'BASE_E2E', 'LADDER_WEBHOOK_API_BASE', 'DEMO_MAKES_PER_ADDRESS_HOUR', 'DEMO_MAKES_PER_ADDRESS_DAY', ...DEMO_KEYS, ...DEMO_MAP_KEYS].flatMap(bothNames)) delete base[k];

let server = null;
const start = () => new Promise((resolve, reject) => {
  const s = { at: `http://127.0.0.1:${PORT}`, log: '', exit: null };
  s.proc = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...base, ...DEMO, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  s.proc.stdout.on('data', (d) => { s.log += d; });
  s.proc.stderr.on('data', (d) => { s.log += d; });
  const t = setTimeout(() => reject(new Error(`the demo server did not start: ${s.log.slice(-400)}`)), 90_000);
  const look = setInterval(() => { if (/base\.win on :/.test(s.log)) { clearInterval(look); clearTimeout(t); resolve(s); } }, 100);
  s.proc.once('exit', (code) => { s.exit = code; clearInterval(look); clearTimeout(t); resolve(s); });
});
const stop = () => new Promise((resolve) => {
  if (!server || server.proc.exitCode !== null) { resolve(); return; }
  server.proc.once('exit', () => resolve());
  server.proc.kill('SIGTERM');
});
process.on('exit', () => { try { server?.proc.kill('SIGKILL'); } catch { /* gone */ } });

const browser = await launchChromium();
const errors = [];
const outside = [];
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const open = async (viewport, label, more = {}) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: 'America/Vancouver', ...(viewport === PHONE ? { isMobile: true, hasTouch: true } : {}), ...more });
  // The booking page, answered here: nothing leaves the machine.
  await ctx.route('https://calendar.app.google/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Booking</title><p>Booking page stand-in</p>' }));
  ctx.on('page', (p) => {
    p.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
    p.on('request', (r) => {
      let host = '';
      try { host = new URL(r.url()).hostname; } catch { return; }
      if (/^(data|blob|about):/.test(r.url())) return;
      if (host !== '127.0.0.1' && host !== 'localhost' && host !== 'calendar.app.google') outside.push(`[${label}] ${r.url().slice(0, 120)}`);
    });
  });
  const page = await ctx.newPage();
  return { ctx, page };
};
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const pathOf = (page) => new URL(page.url()).pathname;
const bodyText = (page) => page.evaluate(() => document.body.innerText);
// A screen has settled: nothing failed, nothing still loading or counting.
const settled = (page, ms = 10_000) => until(async () => page.evaluate(() => {
  const t = document.querySelector('main')?.innerText || document.body.innerText;
  return !/Loading…|Counting…/.test(t) && !document.querySelector('.screen-failed__text');
}), ms);
const failedScreen = (page) => page.evaluate(() => Boolean(document.querySelector('.screen-failed__text')) || /Something went wrong/i.test(document.body.innerText));

const KINDS = ['Election campaign', 'Nonprofit or advocacy group', 'Fundraising campaign'];
// Where every sample opens: the desk's who knows whom (server/demo/kinds/shape.js START).
const START = '/admin/people/connected';
const CITIES = ['Vancouver', 'New York', 'London', 'Paris', 'Berlin', 'Tokyo', 'Mumbai', 'Cape Town', 'Brisbane', 'Auckland', 'Rio de Janeiro'];
const pooledNow = async () => (await fetch(`${server.at}/api/demo/stats`, { headers: { authorization: `Bearer ${DEMO.DEMO_STATS_KEY}` } }).then((r) => r.json()).catch(() => ({}))).pooled;

// ── 1. The chooser ──
const chooser = async (page, tag) => {
  await page.goto(`${server.at}/login`);
  await page.locator('.demo-start h1').waitFor({ timeout: 30_000 });
  check(`${tag}: the sign-in page sends a visitor to the chooser`, pathOf(page) === '/try', page.url());
  await page.locator('.demo-choice').first().waitFor();
  const kinds = await page.locator('.demo-choices--kinds .demo-choice').evaluateAll((els) => els.map((e) => ({
    name: e.querySelector('.demo-choice__name')?.textContent, early: Boolean(e.querySelector('.demo-tag--early')), soon: Boolean(e.querySelector('.demo-tag--soon')),
    disabled: e.querySelector('input').disabled, checked: e.querySelector('input').checked,
  })));
  check(`${tag}: the owner’s three kinds of organization on step one, in order`, JSON.stringify(kinds.map((k) => k.name)) === JSON.stringify(KINDS), JSON.stringify(kinds.map((k) => k.name)));
  check(`${tag}: none is an early look`, kinds.every((k) => !k.early));
  check(`${tag}: election campaign is picked first; all three can be picked, none says “Coming soon”`, kinds[0].checked
    && kinds.every((k) => !k.disabled && !k.soon), JSON.stringify(kinds));
  const cities = await page.locator('.demo-choices--places .demo-choice').evaluateAll((els) => els.map((e) => ({
    name: e.querySelector('.demo-choice__name')?.textContent, soon: Boolean(e.querySelector('.demo-tag--soon')), disabled: e.querySelector('input').disabled, checked: e.querySelector('input').checked,
  })));
  check(`${tag}: the eleven cities in the owner’s order`, JSON.stringify(cities.map((c) => c.name)) === JSON.stringify(CITIES), JSON.stringify(cities.map((c) => c.name)));
  check(`${tag}: Vancouver is picked; it, New York, London, Paris and Berlin are ready; the other six say “Coming soon” and cannot be picked`, cities[0].checked
    && cities.slice(0, 5).every((c) => !c.disabled && !c.soon) && cities.slice(5).every((c) => c.soon && c.disabled), JSON.stringify(cities));
  const said = await bodyText(page);
  check(`${tag}: it says plainly what is ready`, said.includes('Ready now: Election campaign, Nonprofit or advocacy group, Fundraising campaign.') && !/more kinds? (is|are) coming soon/.test(said) && said.includes('Ready now: Vancouver, New York, London, Paris, Berlin. 6 more cities are coming soon.'));
  check(`${tag}: the made-up-data notice is there`, await page.getByText('Everything here is made up, and only you can see your changes.', { exact: false }).isVisible());
  const book = page.locator('.demo-talk a.demo-talk__book');
  check(`${tag}: Book a call opens the booking page in a new tab`, (await book.getAttribute('href')) === BOOK && (await book.getAttribute('target')) === '_blank' && /noopener/.test(await book.getAttribute('rel') || ''));
  check(`${tag}: go@base.win is there to write to`, (await page.locator('a[href="mailto:go@base.win"]').count()) === 1 && said.includes('go@base.win'));
  const talk = await page.locator('.demo-talk').innerText();
  check(`${tag}: the foot says Book a call once, then “Questions? Write to go@base.win.”`, (talk.match(/Book a call/g) || []).length === 1 && talk.includes('Questions? Write to go@base.win.'), talk);
  check(`${tag}: search engines are told to leave it`, await page.evaluate(() => /^noindex\b/.test(document.querySelector('meta[name=robots]')?.content || '')));
  check(`${tag}: no version line`, (await page.locator('.fineprint').count()) === 0 && !/What changed|Version \d/.test(said));
  check(`${tag}: nothing wider than the screen`, await noSideways(page));
  check(`${tag}: Open my sample is ready to press`, await page.getByRole('button', { name: 'Open my sample' }).isEnabled());
  return { kinds, cities };
};

// The keyboard: from the top, Tab reaches the kinds, the cities, the
// button, the booking link and the address, in that order; the arrow keys
// stay on what can be picked.
const keyboard = async (page, tag) => {
  await page.evaluate(() => document.activeElement?.blur());
  await page.locator('h1').click();
  const seen = [];
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Tab');
    seen.push(await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return '';
      if (el.type === 'radio') return `radio:${el.name}:${el.value}`;
      return `${el.tagName.toLowerCase()}:${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)}`;
    }));
  }
  const want = ['radio:kind:political', 'radio:place:vancouver', 'button:Open my sample', 'a:Book a call (opens in a new tab)', 'a:go@base.win'];
  check(`${tag}: the keyboard reaches the kind, the city, the button, Book a call and the address, in order`, want.every((w, i) => seen.indexOf(w) >= 0 && (i === 0 || seen.indexOf(w) > seen.indexOf(want[i - 1]))), seen.join(' | '));
  // From the last kind, down comes round to the first.
  await page.locator('input[name=kind][value=fundraising]').check();
  await page.locator('input[name=kind][value=fundraising]').focus();
  await page.keyboard.press('ArrowDown');
  check(`${tag}: the arrow keys go round the kinds`, await page.evaluate(() => document.activeElement?.value === 'political' && document.querySelector('input[name=kind]:checked')?.value === 'political'));
};

// Open my sample, from the chooser, as a visitor presses it.
const openMine = async (page, tag) => {
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Open my sample' }).click();
  await page.waitForURL((u) => new URL(u).pathname.startsWith('/admin'), { timeout: 60_000 });
  await page.locator('.demo-bar').waitFor({ timeout: 30_000 });
  check(`${tag}: Open my sample: the manager’s desk first, on who knows whom`, pathOf(page) === START, `${pathOf(page)} in ${Date.now() - t0} ms`);
  await page.getByRole('heading', { name: 'Most connected' }).waitFor({ timeout: 15_000 }).catch(() => {});
  const rows = await until(async () => (await page.locator('.rel-page .ops-row__name').count()) >= 5, 15_000);
  check(`${tag}: Most connected lists the sample’s connectors, each knowing someone`, rows && /knows \d+/.test(await page.locator('.rel-page .ops-row__sub').first().innerText().catch(() => '')),
    await page.locator('.rel-page').innerText().catch(() => '').then((t) => t.slice(0, 200)));
  check(`${tag}: it never says “network map”`, !/network map/i.test(await bodyText(page)));
};
// The desk's Today (the dashboard), where the map card is.
const toToday = async (page) => {
  await page.goto(`${server.at}/admin/`);
  await page.locator('.demo-bar').waitFor({ timeout: 30_000 });
  await settled(page);
};

const barChecks = async (page, tag, wide) => {
  const bar = page.locator('.demo-bar');
  const text = await bar.innerText();
  check(`${tag}: the bar names the kind and the city, made up`, text.includes('Sample · Election campaign · Vancouver (made up)'), text);
  check(`${tag}: the bar says the time left`, /Ends in (23|24) hours/.test(text), text);
  const book = bar.locator('a.demo-bar__book');
  check(`${tag}: the bar’s Book a call opens the booking page in a new tab`, (await book.getAttribute('href')) === BOOK && (await book.getAttribute('target')) === '_blank' && (await book.getAttribute('aria-label')) === 'Book a call (opens in a new tab)');
  check(`${tag}: the bar has go@base.win`, (await bar.locator('a[href="mailto:go@base.win"]').innerText()) === 'go@base.win');
  check(`${tag}: the bar offers the volunteers’ view and Change`, await bar.getByRole('button', { name: 'See what volunteers see' }).isVisible() && (await bar.getByRole('link', { name: 'Change' }).getAttribute('href')) === '/try');
  check(`${tag}: the bar is a named region for a screen reader`, (await bar.getAttribute('role')) === 'region' && (await bar.getAttribute('aria-label')) === 'Demo');
  const h = await bar.evaluate((el) => el.getBoundingClientRect().height);
  if (wide) check(`${tag}: one line on a desktop`, h <= 48, `${h}px`);
  check(`${tag}: no Staging badge, no version line`, !(/\bStaging\b/.test(await bodyText(page))) && (await page.locator('.fineprint, .env-badge:not(.env-badge--demo)').count()) === 0);
  check(`${tag}: the header says Demo · made-up data`, (await page.locator('header.nav .env-badge--demo').first().textContent().catch(() => '')) === 'Demo · made-up data');
  check(`${tag}: nothing wider than the screen`, await noSideways(page));
  // Try this folds open.
  await bar.locator('.demo-bar__try summary').click();
  check(`${tag}: Try this folds open with the kind’s steps`, (await bar.locator('.demo-bar__try li').count()) >= 3 && await bar.locator('.demo-bar__try ol').isVisible());
  const vp = page.viewportSize();
  const box = await bar.locator('.demo-bar__try ol').boundingBox();
  check(`${tag}: Try this opens inside the screen`, box && box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height, JSON.stringify(box));
  await bar.locator('.demo-bar__try summary').click();
};

// The Today card on the demo: the sample note, never a street map's
// credit, and the sample's own streets drawn (not just bare paper).
const todayCard = async (page, tag) => {
  const card = page.locator('.mapwindow__frame').first();
  // The card's chunk loads after Today draws: wait for it, as a reader would.
  await card.waitFor({ state: 'attached', timeout: 15_000 }).catch(() => {});
  if (!(await card.count())) { check(`${tag}: the Today map card is there`, false); return; }
  const credit = await card.locator('.mapwindow__credit').innerText().catch(() => '');
  check(`${tag}: the Today map card says “Sample streets, made up”, nothing of OpenStreetMap`, credit === 'Sample streets, made up' && !/OpenStreetMap/i.test(await bodyText(page)), credit);
  const streets = await until(() => card.evaluate((el) => [...el.querySelectorAll('.sample-grid canvas')].some((c) => {
    const ctx = c.getContext('2d');
    if (!ctx || !c.width) return false;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 4; i < d.length; i += 4) if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2]) return true;
    return false;
  })), 15_000);
  check(`${tag}: the Today map card draws the sample’s streets, not bare paper`, streets);
};

// Book a call, pressed: the booking page in a new tab, the demo where it was.
const pressBook = async (page, tag) => {
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.locator('.demo-bar a.demo-bar__book').click()]);
  await tab.waitForLoadState('domcontentloaded').catch(() => {});
  check(`${tag}: Book a call opened ${BOOK} in a new tab, and the sample stayed where it was`, tab.url() === BOOK && pathOf(page).startsWith('/admin'), tab.url());
  await tab.close();
};

const deskNav = async (page) => page.evaluate(() => [...document.querySelectorAll('nav.links a')].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href') })));

try {
  server = await start();
  check('the demo server started, a private sample for every visitor', server.exit === null && /a private sample for every visitor — locked/.test(server.log), server.log.slice(-300));
  check('one sample is made ahead of visitors', await until(async () => (await pooledNow()) >= 1, 90_000), server.log.slice(-300));

  // ════ At 1440 px ════
  const { ctx: wctx, page: wide } = await open(WIDE, '1440');
  await chooser(wide, '1440, the chooser');
  await keyboard(wide, '1440, the chooser');
  await shot(wide, '1-chooser-1440');
  await openMine(wide, '1440');
  await settled(wide);
  await barChecks(wide, '1440, the desk', true);
  await shot(wide, '2-connected-1440');
  await toToday(wide);
  await todayCard(wide, '1440');
  await shot(wide, '2-desk-1440');
  await pressBook(wide, '1440');

  // 3. Every desk nav item.
  const nav = await deskNav(wide);
  check('1440: the desk’s nav is there', nav.length >= 6, JSON.stringify(nav));
  let screens = 0;
  for (const item of nav) {
    await wide.locator('nav.links a', { hasText: item.text }).first().click();
    await wide.waitForURL((u) => new URL(u).pathname === (item.href === '/' ? '/admin/' : `/admin${item.href}`) || new URL(u).pathname.startsWith(`/admin${item.href}`), { timeout: 15_000 }).catch(() => {});
    const ok = await settled(wide);
    const broken = await failedScreen(wide);
    check(`1440, nav “${item.text}”: opens, nothing failed, nothing still loading after 10 s`, ok && !broken && await wide.locator('.demo-bar').isVisible(), pathOf(wide));
    screens += 1;
    if (item.text === 'Map') {
      // 5. The sample map.
      const drew = await until(() => wide.evaluate(() => document.querySelectorAll('.sample-grid canvas').length > 0), 15_000);
      await sleep(800);
      const credit = await wide.locator('.leaflet-control-attribution').innerText().catch(() => '');
      const tiles = await wide.evaluate(() => document.querySelectorAll('img.leaflet-tile').length);
      check('1440, the map: the sample’s streets drawn on paper, “Sample streets, made up”, no map tiles', drew && credit.includes('Sample streets, made up') && tiles === 0, `canvases ${drew}, credit “${credit}”, img tiles ${tiles}`);
      const painted = await wide.evaluate(() => {
        const c = document.querySelector('.sample-grid canvas');
        const px = c?.getContext('2d')?.getImageData(0, 0, 1, 1).data;
        return px ? px[3] === 255 : false;
      });
      check('1440, the map: the paper is drawn (not blank)', painted);
      await shot(wide, '5-map-1440');
    }
    // 4. The invitation, after three screens.
    if (screens === 3) {
      const inv = wide.getByRole('dialog', { name: 'Want to see it with your own organization?' });
      const came = await until(() => inv.isVisible(), 15_000);
      check('1440: after three screens, the invitation to book a call', came);
      check('1440: it takes no focus from what the visitor was doing', await wide.evaluate(() => !document.activeElement?.closest('.demo-invite')));
      check('1440: it is a named dialog, read out once, with Book a call (new tab) and Not now', (await inv.locator('a').getAttribute('href')) === BOOK && (await inv.locator('a').getAttribute('target')) === '_blank'
        && await inv.getByRole('button', { name: 'Not now' }).isVisible() && (await wide.locator('.demo-sr').innerText()).includes('Want to see it'));
      const anim = await inv.evaluate((el) => getComputedStyle(el).animationName);
      check('1440: it slides in (no reduced motion asked)', anim === 'demo-invite-in', anim);
      await shot(wide, '4-invite-1440');
      // Escape with the focus outside it (it never takes the focus).
      await wide.locator('nav.links a').first().focus();
      check('1440: the focus is outside the invitation', await wide.evaluate(() => !document.activeElement?.closest('.demo-invite')));
      await wide.keyboard.press('Escape');
      check('1440: Escape puts it away, with the focus anywhere on the page', await until(async () => !(await inv.isVisible()), 3000));
    }
  }
  await wide.reload();
  await wide.locator('.demo-bar').waitFor();
  await sleep(1500);
  check('1440: once a visit: not again after a reload', (await wide.locator('.demo-invite').count()) === 0);

  // 6. See what volunteers see, and back.
  await wide.getByRole('button', { name: 'See what volunteers see' }).click();
  await wide.waitForURL((u) => !new URL(u).pathname.startsWith('/admin'), { timeout: 30_000 });
  await wide.locator('.demo-bar').waitFor();
  await settled(wide);
  const volBar = await wide.locator('.demo-bar').innerText();
  check('1440: See what volunteers see: the field app, as the sample’s volunteer', pathOf(wide) === '/' && volBar.includes('Back to the manager’s view') && !(await failedScreen(wide)), `${pathOf(wide)} ${volBar.slice(0, 80)}`);
  const volNav = await wide.evaluate(() => [...document.querySelectorAll('nav.links a')].map((a) => a.textContent.trim()));
  check('1440: the volunteer’s own nav', volNav.includes('Calls') && !volNav.includes('Outreach'), volNav.join(','));
  await shot(wide, '6-volunteer-1440');
  await wide.getByRole('button', { name: 'Back to the manager’s view' }).click();
  await wide.waitForURL((u) => new URL(u).pathname.startsWith('/admin'), { timeout: 30_000 });
  await wide.locator('.demo-bar').waitFor();
  check('1440: back to the manager’s desk, on who knows whom', pathOf(wide) === START && (await wide.locator('.demo-bar').innerText()).includes('See what volunteers see'));

  // 7. Change.
  await wide.locator('.demo-bar').getByRole('link', { name: 'Change' }).click();
  await wide.locator('.demo-start h1').waitFor();
  const held = await until(() => wide.getByText('You have a sample open. Opening a new one deletes it.').isVisible(), 10_000);
  check('1440: Change: the chooser says a sample is open, and offers to go back to it', held && (await wide.getByRole('link', { name: 'Back to my sample' }).getAttribute('href')) === START);
  // With a sample open, Open my sample asks first, in one line.
  await wide.getByRole('button', { name: 'Open my sample' }).click();
  const ask = wide.locator('.demo-confirm');
  const asked = await until(() => ask.isVisible(), 5000);
  check('1440: with a sample open, Open my sample asks first: “This deletes your open sample.”', asked && pathOf(wide) === '/try'
    && (await ask.innerText()).includes('This deletes your open sample.')
    && await wide.evaluate(() => document.activeElement?.textContent?.trim() === 'Open a new one'), await ask.innerText().catch(() => ''));
  await wide.getByRole('button', { name: 'Keep mine' }).click();
  check('1440: Keep mine: the line goes, the focus back on Open my sample, nothing deleted', !(await ask.isVisible()) && pathOf(wide) === '/try'
    && await wide.evaluate(() => document.activeElement?.textContent?.trim() === 'Open my sample'));
  await wide.getByRole('button', { name: 'Open my sample' }).click();
  await ask.waitFor({ timeout: 5000 });
  await wide.getByRole('button', { name: 'Open a new one' }).click();
  await wide.waitForURL((u) => new URL(u).pathname.startsWith('/admin'), { timeout: 60_000 }).catch(() => {});
  await wide.locator('.demo-bar').waitFor({ timeout: 30_000 }).catch(() => {});
  check('1440: Open a new one: a new sample, the manager’s desk', pathOf(wide) === START && await wide.locator('.demo-bar').isVisible(), wide.url());

  // 8. The sample ended: the server answers 410 to the app's next call.
  await wide.route('**/api/**', async (r) => {
    if (/\/api\/(demo|version|health)/.test(r.request().url())) return r.continue();
    return r.fulfill({ status: 410, contentType: 'application/json', body: JSON.stringify({ error: 'Your sample ended. Start a new one?', demoEnded: true }) });
  });
  // The app's own background asks (the texting count, say) can meet the 410
  // first and leave for /try before this click lands; either way is the case.
  await wide.locator('nav.links a', { hasText: 'People' }).first().click({ timeout: 5000 }).catch(() => {});
  await wide.waitForURL((u) => new URL(u).pathname === '/try', { timeout: 20_000 }).catch(() => {});
  await wide.locator('.demo-ended').waitFor({ timeout: 10_000 }).catch(() => {});
  check('1440: a 410 from the server: the chooser, saying the sample ended', pathOf(wide) === '/try' && new URL(wide.url()).searchParams.get('ended') === '1'
    && await wide.getByText('Your sample ended. Start a new one?').isVisible(), wide.url());
  check('1440: the ended message has the focus, and the page title says it', await wide.evaluate(() => document.activeElement?.classList.contains('demo-ended__text') && document.title.includes('Your sample ended')),
    await wide.evaluate(() => `${document.activeElement?.className} | ${document.title}`));
  await wide.unroute('**/api/**');
  await shot(wide, '8-ended-1440');
  const again = wide.getByRole('button', { name: 'Start a new one' });
  await until(() => again.isEnabled(), 10_000);
  await again.click();
  await wide.waitForURL((u) => new URL(u).pathname.startsWith('/admin'), { timeout: 60_000 }).catch(() => {});
  await wide.locator('.demo-bar').waitFor({ timeout: 30_000 }).catch(() => {});
  check('1440: Start a new one: a new sample, the manager’s desk', pathOf(wide) === START && await wide.locator('.demo-bar').isVisible(), wide.url());
  await wctx.close();

  // Less motion, asked: the invitation does not slide.
  const { ctx: rctx, page: still } = await open(WIDE, '1440, less motion', { reducedMotion: 'reduce' });
  await until(async () => (await pooledNow()) >= 1, 60_000);
  await still.goto(`${server.at}/try`);
  await still.locator('.demo-choice').first().waitFor();
  await openMine(still, '1440, less motion');
  for (const to of ['People', 'Shifts', 'Map']) { await still.locator('nav.links a', { hasText: to }).first().click(); await sleep(400); }
  const inv2 = still.locator('.demo-invite');
  await until(() => inv2.isVisible(), 15_000);
  check('less motion asked: the invitation comes, and does not slide in', await inv2.isVisible() && (await inv2.evaluate((el) => getComputedStyle(el).animationName)) === 'none');
  await rctx.close();

  // /try where there is no demo (a client's server, staging): the demo's
  // doors answer 404 there; the page says only that, with the way to sign in.
  const { ctx: nctx, page: none } = await open(WIDE, '1440, no demo');
  await nctx.route('**/api/demo/**', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"Not found"}' }));
  await none.goto(`${server.at}/try?ended=1`);
  await none.getByText('There is no demo on this server.').waitFor({ timeout: 15_000 }).catch(() => {});
  const noneText = await bodyText(none);
  check('no demo: /try says only that there is no demo, with the way to sign in', noneText.includes('There is no demo on this server.') && (await none.getByRole('link', { name: 'Go to sign in' }).count()) === 1, noneText.slice(0, 200));
  check('no demo: none of the demo’s sentences (title, notice, Book a call, sample ended)', !/See base\.win with a sample|Everything here is made up|Book a call|go@base\.win|Your sample ended|Pick a kind/.test(noneText)
    && (await none.locator('h1').count()) === 0 && !/sample/i.test(await none.title()), `${noneText.slice(0, 200)} | ${await none.title()}`);
  await nctx.close();

  // ════ At 390 px ════
  const { ctx: pctx, page: phone } = await open(PHONE, '390');
  await until(async () => (await pooledNow()) >= 1, 60_000);
  await chooser(phone, '390, the chooser');
  await shot(phone, '1-chooser-390');
  await openMine(phone, '390');
  await settled(phone);
  await barChecks(phone, '390, the desk', false);
  await shot(phone, '2-connected-390');
  await toToday(phone);
  await todayCard(phone, '390');
  await shot(phone, '2-desk-390');
  // Every desk place from the tab bar and More.
  const tabs = await phone.evaluate(() => [...document.querySelectorAll('nav.tabbar > a')].map((a) => a.querySelector('.tab-label')?.textContent.trim()));
  for (const label of tabs) {
    await phone.locator('nav.tabbar > a', { hasText: label }).first().click();
    const ok = await settled(phone);
    check(`390, tab “${label}”: opens, nothing failed, nothing still loading after 10 s`, ok && !(await failedScreen(phone)) && await noSideways(phone), pathOf(phone));
  }
  const moreBtn = phone.locator('.tab-more__btn');
  if (await moreBtn.count()) {
    await moreBtn.click();
    const more = await phone.evaluate(() => [...document.querySelectorAll('.tab-more a')].map((a) => a.textContent.trim()));
    await moreBtn.click();
    for (const label of more) {
      // Open the sheet (a screen just changed closes it), then its place.
      const item = phone.locator('.tab-more a', { hasText: label }).first();
      let went = false;
      for (let i = 0; i < 5 && !went; i += 1) {
        if ((await moreBtn.getAttribute('aria-expanded')) !== 'true') await moreBtn.click();
        went = await item.click({ timeout: 3000 }).then(() => true, () => false);
      }
      check(`390, More “${label}”: the More sheet opens and offers it`, went, label);
      const ok = await settled(phone);
      check(`390, More “${label}”: opens, nothing failed, nothing still loading after 10 s`, ok && !(await failedScreen(phone)) && await noSideways(phone), pathOf(phone));
    }
  }
  const inv3 = phone.locator('.demo-invite');
  if (await until(() => inv3.isVisible(), 15_000)) {
    const box = await inv3.boundingBox();
    check('390: the invitation sits inside the screen, above the tab bar', box && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844 - 56, JSON.stringify(box));
    await shot(phone, '4-invite-390');
    await inv3.getByRole('button', { name: 'Not now' }).focus();
    await phone.keyboard.press('Enter');
    check('390: Not now from the keyboard: the focus goes back to the bar’s Book a call', await until(async () => !(await inv3.isVisible()), 3000)
      && await phone.evaluate(() => document.activeElement?.classList.contains('demo-bar__book')), await phone.evaluate(() => document.activeElement?.className));
  } else check('390: the invitation came after three screens', false);
  await phone.locator('nav.tabbar > a', { hasText: 'Map' }).first().click();
  const drew = await until(() => phone.evaluate(() => document.querySelectorAll('.sample-grid canvas').length > 0), 15_000);
  check('390, the map: the sample’s streets on paper, no map tiles', drew && (await phone.evaluate(() => document.querySelectorAll('img.leaflet-tile').length)) === 0 && await noSideways(phone));
  await shot(phone, '5-map-390');
  await phone.getByRole('button', { name: 'See what volunteers see' }).click();
  await phone.waitForURL((u) => !new URL(u).pathname.startsWith('/admin'), { timeout: 30_000 });
  await phone.locator('.demo-bar').waitFor();
  await settled(phone);
  check('390: the volunteer’s view, and the bar offers the way back', (await phone.locator('.demo-bar').innerText()).includes('Back to the manager’s view') && await noSideways(phone) && !(await failedScreen(phone)));
  await shot(phone, '6-volunteer-390');
  await phone.getByRole('button', { name: 'Back to the manager’s view' }).click();
  await phone.waitForURL((u) => new URL(u).pathname.startsWith('/admin'), { timeout: 30_000 });
  check('390: back to the manager’s desk, on who knows whom', pathOf(phone) === START);
  await pctx.close();

  check('no address outside this machine was asked for in the whole walk', outside.length === 0, outside.slice(0, 5).join(' | '));
  check('no error on any page', errors.length === 0, errors.slice(0, 5).join(' | '));
} catch (e) {
  check('the walk ran to the end', false, e.message?.split('\n')[0]);
  console.log(e.stack || e.message);
} finally {
  await browser.close().catch(() => {});
  await stop();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
