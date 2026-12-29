// The stakeholder map (web/src/pages/Stakeholders.jsx, server/ext/stakeholders):
// a fresh in-memory campaign.
//
// The desk adds three organizations at three levels, one with a lead and a
// next step. Each shows in its own column; all three read as quiet until
// someone says "We were in touch today". Changing one moves it to another
// column. Taking one off asks once more on the card. A volunteer who opens
// the address gets nothing of it. Measured at 1360 and 390.
//
//   BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5758 node server/index.js &
//   BASE=http://127.0.0.1:5758 SHOTS=/tmp/stakeholders node e2e-stakeholders.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-stakeholders';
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
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();

await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Riverside Forward');
await page.fill('#su-email', `marco+${tag}@stakeholders.example`);
await page.fill('#su-password', 'riverside-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

const inv = (await api('/actions/member.invite', { email: `vee+${tag}@stakeholders.example`, role: 'volunteer' })).json;
const vee = await newCtx({ width: 390, height: 844 });
await vee.api('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vee Volunteer', password: 'join-pass-123' });

// ── An empty map, and the first three ──
await page.goto(`${ADMIN}/stakeholders`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="stake-form"]', { timeout: 15000 });
check('an empty map says so', /No organizations yet/.test(await text(page.locator('[data-testid="stake-empty"]'))));
const add = async ({ organization, tag: kind, level, lead, next }) => {
  await page.fill('#stake-organization', organization);
  await page.fill('#stake-tag', kind || '');
  await page.selectOption('#stake-level', level);
  if (lead) await page.selectOption('#stake-lead', { label: lead });
  await page.fill('#stake-next', next || '');
  await page.locator('[data-testid="stake-form"] .btn-primary').click();
  await page.waitForFunction((o) => [...document.querySelectorAll('[data-testid="stake-card"]')].some((c) => c.innerText.includes(o)), organization, { timeout: 15000 });
};
await add({ organization: 'Riverside Residents Association', tag: 'Residents', level: 'ally', lead: 'Marco Manager', next: 'Ask for ten minutes at their January meeting' });
await add({ organization: 'Local 123', tag: 'Labour', level: 'champion' });
await add({ organization: 'Main Street Business Association', tag: 'Business', level: 'watching' });

const col = (level) => page.locator(`[data-testid="stake-col-${level}"]`);
check('each sits in its own column', /Local 123/.test(await text(col('champion'))) && /Riverside Residents Association/.test(await text(col('ally'))) && /Main Street Business Association/.test(await text(col('watching'))));
check('an empty column says so', /Nobody here yet/.test(await text(col('engaged'))));
const ally = col('ally').locator('[data-testid="stake-card"]');
check('a card has its tag, lead and next step', /Residents/.test(await text(ally)) && /Lead: Marco Manager/.test(await text(ally)) && /Next: Ask for ten minutes at their January meeting/.test(await text(ally)), await text(ally));
check('a card with neither says so', /No lead yet/.test(await text(col('champion'))) && /No next step set/.test(await text(col('champion'))));
const sum = () => text(page.locator('[data-testid="stake-sum"]'));
check('the summary counts them, the quiet ones and those with no lead', /3 organizations/.test(await sum()) && /3 have gone quiet: no touch in 30 days/.test(await sum()) && /2 have no lead/.test(await sum()), await sum());
check('the form is empty again after an add', await page.inputValue('#stake-organization') === '');
await page.screenshot({ path: `${SHOTS}/01-map-1360.png`, fullPage: true });
check('1360: the map fits', await fits(page));

// ── In touch today ──
await ally.getByRole('button', { name: 'We were in touch today' }).click();
await page.waitForFunction(() => /In touch today/.test(document.querySelector('[data-testid="stake-col-ally"]')?.innerText || ''), null, { timeout: 15000 });
check('touched: the card says today and is no longer quiet', await ally.getAttribute('data-quiet') === null && /2 have gone quiet/.test(await sum()), await sum());
check('touched: the button is gone for today', await ally.getByRole('button', { name: 'We were in touch today' }).count() === 0);

// ── Change one: it moves column ──
await col('watching').getByRole('button', { name: 'Change' }).click();
check('Change fills the form', await page.inputValue('#stake-organization') === 'Main Street Business Association' && /Change Main Street Business Association/.test(await text(page.locator('[data-testid="stake-form"] legend'))));
await page.selectOption('#stake-level', 'engaged');
await page.fill('#stake-next', 'Coffee with the chair');
await page.locator('[data-testid="stake-form"] .btn-primary').click();
await page.waitForFunction(() => /Main Street/.test(document.querySelector('[data-testid="stake-col-engaged"]')?.innerText || ''), null, { timeout: 15000 });
check('it moved to Engaged with its new next step', /Next: Coffee with the chair/.test(await text(col('engaged'))) && /Nobody here yet/.test(await text(col('watching'))));

// ── The same name twice is refused, in words ──
await page.fill('#stake-organization', 'local 123');
await page.locator('[data-testid="stake-form"] .btn-primary').click();
await page.waitForSelector('[data-testid="stake-form"] [role="alert"]', { timeout: 15000 });
check('a second Local 123 is refused', /on the map already/.test(await text(page.locator('[data-testid="stake-form"] [role="alert"]'))));
await page.fill('#stake-organization', '');

// ── Phone width ──
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: the map fits', await fits(page));
await page.screenshot({ path: `${SHOTS}/02-map-390.png`, fullPage: true });
await page.setViewportSize({ width: 1360, height: 900 });

// ── Take one off: asked once more on the card ──
const champ = col('champion').locator('[data-testid="stake-card"]');
await champ.getByRole('button', { name: 'Take off the map' }).click();
check('removing asks once more, by name', /Take Local 123 off the map\?/.test(await text(champ)));
await champ.locator('[data-testid="stake-remove-yes"]').click();
await page.waitForFunction(() => !/Local 123/.test(document.querySelector('[data-testid="stake-col-champion"]')?.innerText || ''), null, { timeout: 15000 });
check('it is off the map', /2 organizations/.test(await sum()) && /Nobody here yet/.test(await text(col('champion'))), await sum());

// ── A volunteer gets none of it ──
check('a volunteer’s read is refused', (await vee.api('/stakeholders')).status === 403);
await vee.page.goto(`${ADMIN}/stakeholders`, { waitUntil: 'domcontentloaded' });
await sleep(1500);
check('a volunteer’s screen shows no organization', !/Riverside Residents Association|Main Street Business/.test(await vee.page.locator('body').innerText()));

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
