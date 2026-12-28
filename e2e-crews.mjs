// Crews (web/src/pages/Crews.jsx, components/CrewAsks.jsx, server/ext/crews):
// a fresh in-memory campaign.
//
// A shift two days out with two seats and nobody on it reads as two short.
// "Find people to ask" lists the volunteers free then, nearest first, with
// the nearest ticked, and no phone or email. The desk asks two. Each sees
// the ask on their own Today: one says yes and is on the shift, one says
// no. Crews then shows one seat short, one said yes, one can't, and nobody
// left to ask: neither is offered again. Measured at 1360 and 390.
//
//   BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5754 node server/index.js &
//   BASE=http://127.0.0.1:5754 SHOTS=/tmp/crews node e2e-crews.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-crews';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Math.random().toString(36).slice(2, 8);
const browser = await launchChromium();
const errors = [];
const newCtx = async (viewport) => {
  const c = await browser.newContext({ viewport, timezoneId: 'America/Vancouver' });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  const api = async (path, body) => {
    const r = body === undefined ? await c.request.get(`${BASE}/api${path}`) : await c.request.post(`${BASE}/api${path}`, { data: body });
    return { status: r.status(), json: await r.json().catch(() => null) };
  };
  return { page: p, api };
};
const { page, api } = await newCtx({ width: 1360, height: 900 });
const fits = async (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Imagine Surrey');
await page.fill('#su-email', `marco+${tag}@crews.example`);
await page.fill('#su-password', 'surrey-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

const LAT = 49.19; const LNG = -122.85;
const vol = async (name, d) => {
  const email = `${name.toLowerCase()}+${tag}@crews.example`;
  const inv = (await api('/actions/member.invite', { email, role: 'volunteer' })).json;
  const v = await newCtx({ width: 390, height: 844 });
  await v.api('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Volunteer`, password: 'join-pass-123' });
  await api('/actions/person.create', { name: `${name} Volunteer`, email, phone: '604-555-0142', lat: LAT + d, lng: LNG, tags: ['volunteer'] });
  return v;
};
const nia = await vol('Nia', 0.001);
const omar = await vol('Omar', 0.02);
await vol('Pat', 0.06);
const turf = (await api('/actions/turf.create', { name: 'Newton east', polygon: [[LAT - 0.001, LNG - 0.001], [LAT - 0.001, LNG + 0.001], [LAT + 0.001, LNG + 0.001], [LAT + 0.001, LNG - 0.001]] })).json.turf;
const at = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const shift = (await api('/actions/shift.create', { title: 'Saturday canvass', starts_at: at(48), ends_at: at(51), capacity: 2 })).json.shift;
await api('/actions/shift.turfs.set', { shift_id: shift.id, turf_ids: [turf.id] });
await api('/actions/shift.create', { title: 'Sign crew', starts_at: at(72), ends_at: at(74) });

// ── The desk: seats, and who to ask ──
await page.goto(`${ADMIN}/crews`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="crew-seat"]', { timeout: 15000 });
const seats = page.locator('[data-testid="crew-seat"]');
const first = () => seats.nth(0).innerText().then((x) => x.replace(/\s+/g, ' '));
check('two shifts ahead; two seats still to fill', await seats.count() === 2 && /2 seats still to fill/.test(await page.locator('[data-testid="crews-total"]').innerText()));
check('the short shift says where it walks, its seats and that it is short', /Saturday canvass/.test(await first()) && /2 short/.test(await first()) && /Walking Newton east/.test(await first()) && /0 of 2 seats filled/.test(await first()), await first());
check('a shift with no limit is never short and offers no ask', /No limit set/.test(await seats.nth(1).innerText()) && await seats.nth(1).locator('.crew-seat__find').count() === 0);
await seats.nth(0).locator('.crew-seat__find').click();
await page.waitForSelector('.crew-pick li', { timeout: 15000 });
const rows = (await page.locator('.crew-pick li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
check('free volunteers, nearest first, with a distance', rows.length === 3 && /^Nia Volunteer 0\.\d km away$/.test(rows[0]) && /^Omar Volunteer/.test(rows[1]) && /^Pat Volunteer/.test(rows[2]), JSON.stringify(rows));
check('never a phone or an email', !/604|@/.test(await page.locator('.crew-pick').innerText()));
const ticks = await page.locator('.crew-pick input[type="checkbox"]').evaluateAll((els) => els.map((e) => e.checked));
check('the nearest two are ticked, as many as the shift is short', JSON.stringify(ticks) === '[true,true,false]', JSON.stringify(ticks));
check('the button says how many', /Ask 2 people/.test(await page.locator('.crew-pick__acts .btn-primary').innerText()));
await page.screenshot({ path: `${SHOTS}/01-pick-1360.png` });
check('1360: Crews fits', await fits(page));
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: Crews fits', await fits(page));
await page.screenshot({ path: `${SHOTS}/02-pick-390.png`, fullPage: true });
await page.setViewportSize({ width: 1360, height: 900 });
await page.locator('.crew-pick__acts .btn-primary').click();
await page.waitForSelector('[data-testid="crew-asks-line"]', { timeout: 15000 });
check('asked: the shift shows two waiting', /Asked 2 people/.test(await first()) && /2 asked, waiting/.test(await first()), await first());

// ── Each volunteer, on their phone ──
await nia.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await nia.page.waitForSelector('[data-testid="crew-ask"]', { timeout: 15000 });
const askText = (await nia.page.locator('[data-testid="crew-ask"]').innerText()).replace(/\s+/g, ' ');
check('Nia’s Today asks her, with the shift, its hours and where', /Saturday canvass/.test(askText) && /Walking Newton east/.test(askText) && /Yes, count me in/.test(askText) && /Can’t make it/.test(askText), askText);
check('390: the ask fits', await fits(nia.page));
await nia.page.screenshot({ path: `${SHOTS}/03-ask-390.png` });
await nia.page.locator('[data-testid="crew-ask"] .btn-primary').click();
await nia.page.waitForSelector('.crew-asks__said', { timeout: 15000 });
check('yes: she is thanked and the ask is gone', /You’re on/.test(await nia.page.locator('.crew-asks__said').innerText()) && await nia.page.locator('[data-testid="crew-ask"]').count() === 0);
const crew = (await api(`/crew/${shift.id}`)).json;
check('she is on the shift', JSON.stringify(crew).includes('Nia Volunteer'), JSON.stringify(crew).slice(0, 200));
await omar.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await omar.page.waitForSelector('[data-testid="crew-ask"]', { timeout: 15000 });
await omar.page.locator('[data-testid="crew-ask"] .btn:not(.btn-primary)').click();
await omar.page.waitForSelector('.crew-asks__said', { timeout: 15000 });
check('no: he is thanked too', /Thanks for letting us know/.test(await omar.page.locator('.crew-asks__said').innerText()));

// ── Back at the desk ──
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="crew-asks-line"]', { timeout: 15000 });
check('one seat short now; one said yes, one can’t', /1 of 2 seats filled/.test(await first()) && /1 short/.test(await first()) && /1 said yes · 1 can’t/.test(await first()), await first());
await seats.nth(0).locator('.crew-seat__find').click();
await page.waitForSelector('.crew-pick li', { timeout: 15000 });
const left = (await page.locator('.crew-pick li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
check('only Pat is left to ask: nobody is asked twice for the same shift', left.length === 1 && /^Pat Volunteer/.test(left[0]), JSON.stringify(left));
await page.screenshot({ path: `${SHOTS}/04-after-1360.png` });

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
