// A list's use limits (server/ext/uselimits): a fresh in-memory campaign.
//
// People → Import has a box, "This list came with limits on its use". Ticked
// with nothing said, the check stays off and the screen says why. With the
// terms and a day said, the import keeps them: each person it created says
// so under More details, and Data lists it. A list whose day has passed is
// marked on both. Someone the list never touched says nothing. Measured at
// 1360 and 390: nothing runs off the side of the screen.
//
//   BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5750 node server/index.js &
//   BASE=http://127.0.0.1:5750 SHOTS=/tmp/use-limits node e2e-use-limits.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-use-limits';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Math.random().toString(36).slice(2, 8);
const browser = await launchChromium();
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'America/Vancouver' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
const api = async (path, body) => {
  const r = body === undefined ? await ctx.request.get(`${BASE}/api${path}`) : await ctx.request.post(`${BASE}/api${path}`, { data: body });
  return { status: r.status(), json: await r.json().catch(() => null) };
};
const fits = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Imagine Surrey');
await page.fill('#su-email', `marco+${tag}@limits.example`);
await page.fill('#su-password', 'surrey-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

const never = (await api('/actions/person.create', { name: 'Never Listed' })).json.person;

// ── People → Import: the box ──
await page.goto(`${ADMIN}/people/import`, { waitUntil: 'domcontentloaded' });
await page.click('button:has-text("Paste text")');
await page.fill('#imp-paste', `Name,Email\nLista One,lista1+${tag}@example.org\nLista Two,lista2+${tag}@example.org`);
await page.click('button:has-text("Use this text")');
const box = page.locator('[data-testid="import-use"]');
await box.waitFor({ timeout: 15000 });
check('the import screen has the box, unticked, with no fields', await box.locator('input[type="checkbox"]').isChecked() === false && await box.locator('select').count() === 0);
const checkBtn = page.locator('button:has-text("Check 2 rows")');
check('unticked: the check is on', await checkBtn.isEnabled());
await box.locator('input[type="checkbox"]').check();
check('ticked with nothing said: the check is off, and the screen says why',
  await checkBtn.isDisabled() && /Say what the list may be used for/.test(await box.innerText()), await box.innerText());
await box.locator('input.input:not([type="date"])').fill('Only for the 2026 general local election');
await box.locator('input[type="date"]').fill('2099-11-30');
check('with the terms said: the check is on', await checkBtn.isEnabled());
await page.screenshot({ path: `${SHOTS}/01-import-box-1360.png` });
check('1360: the import screen fits', await fits());
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: `${SHOTS}/02-import-box-390.png` });
check('390: the import screen fits', await fits());
await page.setViewportSize({ width: 1360, height: 900 });
await checkBtn.click();
await page.click('button:has-text("Import 2 people")', { timeout: 15000 });
await sleep(1500);

const one = (await api(`/persons?q=${encodeURIComponent('Lista One')}`)).json.persons[0];
const src = one ? (await api(`/persons/${one.id}/sources`)).json.sources : [];
check('the import kept the limits with the person it created',
  src.length === 1 && src[0].use_kind === 'voters_list' && src[0].use_limit === 'Only for the 2026 general local election' && src[0].use_until === '2099-11-30' && src[0].what === 'created' && src[0].past_due === false,
  JSON.stringify(src));

// ── A profile, under More details ──
const openMore = async (id) => {
  await page.goto(`${ADMIN}/people/${id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.pf-sections', { timeout: 15000 });
  const more = page.locator('.pf-sections button:has-text("More details")').first();
  if (await more.getAttribute('aria-expanded') !== 'true') await more.click();
  await sleep(600);
};
await openMore(one.id);
const lines = page.locator('[data-testid="person-sources"]');
const said = await lines.innerText().catch(() => '');
check('the profile says the list, its terms and its day',
  /From a list with limits/.test(said) && /A voters list/.test(said) && /Use: Only for the 2026 general local election/.test(said) && /Delete by Nov 30, 2099/.test(said) && /Created by this list/.test(said), said);
await page.screenshot({ path: `${SHOTS}/03-profile-1360.png` });
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: the profile fits', await fits());
await page.screenshot({ path: `${SHOTS}/04-profile-390.png` });
await page.setViewportSize({ width: 1360, height: 900 });
await openMore(never.id);
check('someone the list never touched says nothing', await page.locator('[data-testid="person-sources"]').count() === 0);

// ── A list past its day ──
const old = (await api('/data/import', {
  file_name: 'Old voters list.csv', use: { kind: 'voters_list', limit: 'Only for the 2022 election', until: '2023-01-31' },
  rows: [{ name: 'Olda Example', email: `olda+${tag}@example.org` }],
})).json;
await page.goto(`${ADMIN}/data`, { waitUntil: 'domcontentloaded' });
const list = page.locator('[data-testid="use-limits"]');
await list.waitFor({ timeout: 15000 });
const items = await list.locator('li').allInnerTexts();
check('Data lists both, the earliest day first', items.length === 2 && /Old voters list\.csv/.test(items[0]) && /Only for the 2026/.test(items[1]), items.join(' | '));
check('the list past its day is marked, with who is still on file', /Past its day/.test(items[0]) && /Jan 31, 2023/.test(items[0]) && /1 person it created is still on file/.test(items[0]), items[0]);
check('the list not yet due is not marked', !/Past its day/.test(items[1]) && /2 people it created are still on file/.test(items[1]), items[1]);
await list.scrollIntoViewIfNeeded();
await page.screenshot({ path: `${SHOTS}/05-data-1360.png` });
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: Data fits', await fits());
await list.scrollIntoViewIfNeeded();
await page.screenshot({ path: `${SHOTS}/06-data-390.png` });
await page.setViewportSize({ width: 1360, height: 900 });
const olda = (await api(`/persons?q=${encodeURIComponent('Olda Example')}`)).json.persons[0];
await openMore(olda.id);
const due = await page.locator('[data-testid="person-sources"]').innerText().catch(() => '');
check('their profile says the day has passed', /Past its day: Jan 31, 2023/.test(due), due);
check('the import answered with its id', Boolean(old?.import_id));

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
