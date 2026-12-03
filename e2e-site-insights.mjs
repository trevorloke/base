// Website → Numbers (server/ext/insights; web/src/pages/WebsiteInsights.jsx),
// in a browser.
//
// A manager signs up. Website → Numbers is off: what it is, and the switch.
// Turned on: the tiles, the chart and Settings. The home page is published;
// two visitors (an ordinary browser each, one from a link tagged
// ?utm_source=flyer) open the site, one twice; a third asks not to be
// tracked (Do Not Track) and is not counted. Within the minute the numbers
// say 2 visitors and 3 page views, the home page tops the pages and
// "flyer" is a source. The chart: a day's tooltip by pointer and by
// keyboard; the table instead. Last 30 days: thirty rows. Two dates more
// than 400 days apart: Show waits and says why; a range the server refuses
// keeps the filter row on screen to change it. Settings: a GA4 id in the
// wrong shape is refused in words; a good one is saved, and the site's next
// page on the campaign's own domain (SITE_HOSTS=localhost) carries Google's
// hosts in its policy and shows the cookie banner, with nothing of Google's
// loaded before Accept; the same page on the app's own address (/site/)
// has none of it. The script
// line to copy names /site-assets/insights.js; an allowed address is kept.
// Today: "Website · 2 visitors this week". Dark mode: the lines keep their
// own colours on the dark card. Every screen at 1440×900 and 390×844 (no
// sideways scroll; 44px targets on the phone).
//
//   SITE_HOSTS=localhost BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5640 node server/index.js &
//   BASE=http://127.0.0.1:5640 SHOTS=/tmp/site-insights node e2e-site-insights.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = (process.env.BASE || 'http://127.0.0.1:5640').replace(/\/$/, '');
// The campaign's own domain: the same server as localhost (SITE_HOSTS=localhost).
const DOMAIN = (() => { const u = new URL(BASE); u.hostname = 'localhost'; return u.origin; })();
const SHOTS = process.env.SHOTS || '/tmp/base-win-site-insights';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 240) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
// An ordinary browser's words (a headless one is a bot, and not counted).
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

const browser = await launchChromium();
const errors = [];
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: 'America/Vancouver' });
const page = await desk.newPage();
page.on('pageerror', (e) => errors.push(e.message));
const text = async (p = page) => ((await p.innerText('main.page').catch(() => '')) || '').replace(/\s+/g, ' ');
const overflow = (p = page) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const api = (path, body) => page.evaluate(async ([p, b]) => {
  const r = await fetch('/api' + p, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : {});
  return { status: r.status, json: await r.json().catch(() => null) };
}, [path, body]);
const go = async (path, p = page) => {
  await p.goto(`${BASE}/admin${path}`, { waitUntil: 'domcontentloaded' });
  await p.locator('h1').first().waitFor({ timeout: 15000 });
  await sleep(600);
};
const phoneIssues = [];
const both = async (name, p = page) => {
  const vp = p.viewportSize();
  await p.screenshot({ path: `${SHOTS}/${name}-desk.png`, fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 });
  await sleep(400);
  const o = await overflow(p);
  const small = await p.evaluate(() => [...document.querySelectorAll('main .wi-page .btn, main .wi-page button, main .wi-page input:not([type=checkbox]), main .wi-page select')]
    .filter((el) => el.offsetParent && !el.closest('.ws-sr, [aria-hidden=true]'))
    .map((el) => [el.textContent.trim().slice(0, 30) || el.getAttribute('aria-label') || el.id, Math.round(el.getBoundingClientRect().height)])
    .filter(([, h]) => h < 44));
  if (o > 0 || small.length) phoneIssues.push([name, o, small]);
  await p.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true });
  await p.setViewportSize(vp);
  await sleep(200);
};

// ── 1. a manager signs up; Numbers is off ──
await page.goto(`${BASE}/signup`, { waitUntil: 'domcontentloaded' });
await page.fill('#su-name', 'Rae Example');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Harbour City Example');
await page.fill('#su-email', `numbers.${tag}@example.org`);
await page.fill('#su-password', 'harbour-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });
await go('/website');
check('Website: a Numbers tab after Overview', (await page.locator('.wb-tabs a').nth(1).innerText()).trim() === 'Numbers');
await page.locator('.wb-tabs').getByRole('link', { name: 'Numbers' }).click();
await page.waitForURL(/\/website\/insights$/);
await page.locator('[data-testid="insights-off"]').waitFor({ timeout: 15000 });
const t1 = await text();
check('off: what it is, that nothing about a person is kept, and the switch', /Website numbers are off/.test(t1) && /sets no cookie/.test(t1) && await page.getByLabel('Count visits to the website').count() === 1, t1.slice(0, 200));
await both('1-off');

// ── 2. turned on ──
await page.getByLabel('Count visits to the website').check();
await page.locator('[data-testid="insights-chart"]').waitFor({ timeout: 15000 });
const t2 = await text();
check('on: the tiles, the chart, Settings', /Visitors/.test(t2) && /Page views/.test(t2) && /Forms sent/.test(t2) && await page.locator('[data-testid="insights-settings"]').count() === 1, t2.slice(0, 200));
check('on: nothing counted yet says so', /No visits counted in this period yet/.test(t2));

// ── 3. visitors ──
const site = (await api('/site')).json;
const home = site.pages.find((p) => p.slug === 'home');
if (home.status !== 'published') check('the home page is published', (await api('/actions/site.page.publish', { id: home.id })).status < 300);
const siteUrl = new URL(site.urls.site, BASE).href;
const visit = async (ua, url, headers = {}) => {
  const ctx = await browser.newContext({ userAgent: ua, extraHTTPHeaders: headers });
  const p = await ctx.newPage();
  const r = await p.goto(url, { waitUntil: 'domcontentloaded' });
  return { ctx, p, status: r?.status() };
};
const a1 = await visit(CHROME, siteUrl);
check('the site answers', a1.status === 200, a1.status);
await a1.p.goto(siteUrl, { waitUntil: 'domcontentloaded' });
await a1.ctx.close();
const b1 = await visit(PHONE, `${siteUrl}?utm_source=flyer`);
await b1.ctx.close();
const c1 = await visit(`${CHROME} Edge/1`, siteUrl, { DNT: '1' });
await c1.ctx.close();
let got = null;
for (let i = 0; i < 40; i += 1) {
  got = (await api('/site/insights')).json;
  if (got?.totals?.views >= 3) break;
  await sleep(2500);
}
check('within the minute: 2 visitors, 3 page views (Do Not Track not counted)', got?.totals?.visitors === 2 && got?.totals?.views === 3, JSON.stringify(got?.totals));
await go('/website/insights');
await page.locator('[data-tile="visitors"]').waitFor();
check('the Visitors tile says 2', /^2\b/.test((await page.locator('[data-tile="visitors"] .dash-fig__n').innerText()).trim()));
check('the change in words, never colour alone', /None the period before/.test(await page.locator('[data-tile="visitors"]').innerText()));
check('top pages: the home page', /Home page/.test(await page.locator('[data-testid="insights-pages"]').innerText()));
await page.getByRole('button', { name: 'Sources', exact: true }).click();
check('sources: flyer', /flyer/.test(await page.locator('[data-testid="insights-sources"]').innerText()));
const devices = await page.locator('.wi-three').innerText();
check('devices: a phone and a computer', /Phone/.test(devices) && /Computer/.test(devices), devices.slice(0, 160));
await both('2-on');

// ── 4. the chart ──
const lastHit = page.locator('[data-testid="insights-chart"] rect.dash-hit').last();
await lastHit.hover();
await page.locator('.dash-tip').waitFor({ timeout: 5000 });
const tip = await page.locator('.dash-tip').innerText();
check('pointer: the day, this period, the period before', /This period\s*2/.test(tip) && /Before/.test(tip), tip);
await page.mouse.move(0, 0);
await lastHit.focus();
check('keyboard: the same tooltip on focus', await page.locator('.dash-tip').count() === 1);
const strokes = await page.evaluate(() => ['.wi-line--now', '.wi-line--prev'].map((s) => { const c = getComputedStyle(document.querySelector(s)); return [c.stroke, c.strokeWidth, c.strokeDasharray]; }));
check('2px lines; the period before dashed', strokes[0][1] === '2px' && strokes[1][1] === '2px' && strokes[0][2] === 'none' && strokes[1][2] !== 'none', JSON.stringify(strokes));
await page.getByRole('button', { name: 'Table', exact: true }).click();
check('the table instead: seven days', await page.locator('[data-testid="insights-daily-table"] tbody tr').count() === 7);
await page.getByRole('button', { name: 'Last 30 days' }).click();
await page.waitForFunction(() => document.querySelectorAll('[data-testid="insights-daily-table"] tbody tr').length === 30, null, { timeout: 10000 }).catch(() => {});
check('Last 30 days: thirty rows', await page.locator('[data-testid="insights-daily-table"] tbody tr').count() === 30);
await page.getByRole('button', { name: 'Visitors', exact: true }).click();
await both('3-month');

// ── 4b. two dates more than 400 days apart ──
await page.getByRole('button', { name: 'Pick dates' }).click();
const fromBox = page.getByLabel('From', { exact: true });
await fromBox.waitFor({ timeout: 5000 });
const todayIs = await page.getByLabel('To', { exact: true }).inputValue();
await fromBox.fill('2024-01-01');
check('too long: Show waits and says why', await page.getByRole('button', { name: 'Show', exact: true }).isDisabled()
  && /Choose at most 400 days/.test(await page.locator('[data-testid="insights-range-why"]').innerText().catch(() => '')));
// The server refuses a range anyway (sent around the check): the filter row stays to change it.
await page.route('**/api/site/insights?*', (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Choose a range of at most 400 days' }) }));
const before4b = new Date(`${todayIs}T12:00:00Z`);
const weekAgo = new Date(before4b.getTime() - 3 * 86_400_000).toISOString().slice(0, 10);
await fromBox.fill(weekAgo);
await page.getByRole('button', { name: 'Show', exact: true }).click();
await page.locator('[data-testid="insights-error"]').waitFor({ timeout: 8000 }).catch(() => {});
await page.getByRole('button', { name: 'Try again' }).click().catch(() => {});
await sleep(800);
check('refused: the error, and the filter row, tiles and dates still there', await page.locator('[data-testid="insights-error"]').count() === 1
  && await page.locator('.wi-filters').count() === 1 && await page.locator('[data-tile="visitors"]').count() === 1 && await fromBox.count() === 1);
await page.unroute('**/api/site/insights?*');
await page.getByRole('button', { name: 'Last 7 days' }).click();
await page.waitForFunction(() => !document.querySelector('[data-testid="insights-error"]'), null, { timeout: 10000 }).catch(() => {});
check('…and another period shows again', await page.locator('[data-testid="insights-error"]').count() === 0 && await page.locator('[data-tile="visitors"]').count() === 1);

// ── 5. settings ──
check('the script line to copy', /\/site-assets\/insights\.js" defer><\/script>$/.test(await page.locator('[data-testid="insights-snippet"]').innerText()));
await page.fill('#wi-ga4', 'UA-1234');
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.locator('.wi-settings .error').waitFor({ timeout: 8000 }).catch(() => {});
check('a GA4 id in the wrong shape is refused in words', /doesn’t look like a Google Analytics id/.test(await page.locator('.wi-settings .error').innerText().catch(() => '')));
await page.fill('#wi-ga4', 'G-AB12CD34EF');
await page.locator('.wi-origin input').first().fill('https://www.example.org');
await page.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByText('Saved', { exact: true }).waitFor({ timeout: 8000 }).catch(() => {});
check('saved', await page.getByText('Saved', { exact: true }).count() === 1);
check('the privacy page must name it', /Your privacy page must name Google Analytics/.test(await text()));
await go('/website/insights');
check('kept: the id and the address', await page.inputValue('#wi-ga4') === 'G-AB12CD34EF' && await page.locator('.wi-origin input').first().inputValue() === 'https://www.example.org');
await both('4-settings');

// The site on its own domain now: Google's hosts in its policy; the banner first, nothing of Google's before Accept.
const v = await browser.newContext({ userAgent: CHROME });
const vp = await v.newPage();
const outside = [];
vp.on('request', (r) => { if (/googletagmanager|google-analytics/.test(r.url())) outside.push(r.url()); });
const atApp = await vp.goto(siteUrl, { waitUntil: 'load' });
check('the app’s own address (/site/): no tags, no Google in its policy', !/googletagmanager|google-analytics/.test(atApp.headers()['content-security-policy'] || '')
  && await vp.locator('#site-tags, .site-tags').count() === 0);
const r5 = await vp.goto(`${DOMAIN}/`, { waitUntil: 'load' });
const csp = r5.headers()['content-security-policy'] || '';
check('the page’s policy names Google’s hosts now', /script-src[^;]*https:\/\/www\.googletagmanager\.com/.test(csp), csp.slice(0, 200));
await vp.locator('.site-tags').waitFor({ timeout: 8000 }).catch(() => {});
check('the cookie banner asks first', await vp.locator('.site-tags').count() === 1);
await sleep(800);
check('nothing of Google’s loaded before Accept', outside.length === 0 && await vp.locator('script[src*="googletagmanager"]').count() === 0, outside.join(' '));
await vp.screenshot({ path: `${SHOTS}/5-banner.png` });
await v.close();

// ── 6. Today ──
await go('/');
await page.locator('[data-testid="today-site"]').waitFor({ timeout: 10000 }).catch(() => {});
check('Today: “Website · 2 visitors this week”', /Website · 2 visitors this week/.test(await page.locator('[data-testid="today-site"]').innerText().catch(() => '')));
await page.locator('[data-testid="today-site"]').click();
await page.waitForURL(/\/website\/insights$/, { timeout: 10000 }).catch(() => {});
check('…and it opens Website → Numbers', /\/website\/insights$/.test(page.url()));

// ── 7. dark mode ──
await page.emulateMedia({ colorScheme: 'dark' });
await go('/website/insights');
await page.locator('[data-testid="insights-chart"]').waitFor();
const dark = await page.evaluate(() => {
  const card = getComputedStyle(document.querySelector('.wi-chart')).backgroundColor;
  return [card, getComputedStyle(document.querySelector('.wi-line--now')).stroke, getComputedStyle(document.querySelector('.wi-line--prev')).stroke];
});
check('dark: a dark card, the lines in their own colours on it', dark[0] !== 'rgb(255, 255, 255)' && dark[1] !== dark[0] && dark[2] !== dark[0] && dark[1] !== dark[2], JSON.stringify(dark));
await both('6-dark');
await page.emulateMedia({ colorScheme: 'light' });

check('on a phone: no sideways scroll and every control at least 44px tall, on every screen', phoneIssues.length === 0, JSON.stringify(phoneIssues));
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
