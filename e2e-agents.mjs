// Settings → Agents (web/src/components/AgentsSettings.jsx,
// server/ext/agents): a fresh in-memory campaign with no AI connected.
//
// Agents cost the campaign money, so they are off until a manager turns
// them on. The screen says what they cost and the daily limit before the
// switch, asks once more with the limit in the question, and Cancel leaves
// them off. A manager sets the limit in dollars; nonsense is refused in
// place. Turning them off works in one press. Staff can't reach the tab,
// and the server refuses a staff switch too. Measured at 1360 and 390:
// nothing runs off the side of the screen.
//
//   BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5752 node server/index.js &
//   BASE=http://127.0.0.1:5752 SHOTS=/tmp/agents node e2e-agents.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-agents';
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
const apiOf = (c) => async (path, body) => {
  const r = body === undefined ? await c.request.get(`${BASE}/api${path}`) : await c.request.post(`${BASE}/api${path}`, { data: body });
  return { status: r.status(), json: await r.json().catch(() => null) };
};
const api = apiOf(ctx);
const fits = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Imagine Surrey');
await page.fill('#su-email', `marco+${tag}@agents.example`);
await page.fill('#su-password', 'surrey-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

// ── Off to begin with, and the cost comes before the switch ──
await page.goto(`${ADMIN}/settings/agents`, { waitUntil: 'domcontentloaded' });
const box = page.locator('[data-testid="agents-settings"]');
await box.waitFor({ timeout: 15000 });
const words = await box.innerText();
check('a new campaign’s agents are off', /Agents are off\./.test(words) && (await api('/agents')).json.on === false, words);
check('the screen says they cost money and names the limit before the switch',
  words.indexOf('billed by use') > -1 && words.indexOf('billed by use') < words.indexOf('Turn agents on'), words);
check('it says so when AI isn’t connected on this server', /aren’t available on this server yet/.test(words));
check('the daily limit starts at 5.00', await box.locator('input').first().inputValue() === '5.00');
await page.screenshot({ path: `${SHOTS}/01-off-1360.png` });
check('1360: Agents fits', await fits());

// ── Turning on asks once more, with the limit; Cancel leaves it off ──
await box.locator('button:has-text("Turn agents on")').click();
const ask = await box.innerText();
check('the question names the daily limit', /up to \$5\.00 a day/.test(ask), ask);
await box.locator('button:has-text("Cancel")').click();
check('Cancel leaves agents off', (await api('/agents')).json.on === false && /Agents are off\./.test(await box.innerText()));
await box.locator('button:has-text("Turn agents on")').click();
await box.locator('button:has-text("Yes, turn them on")').click();
await box.locator('button:has-text("Turn agents off")').waitFor({ timeout: 15000 });
const on = await box.innerText();
check('Yes turns them on, on the server too', /Agents are on\./.test(on) && (await api('/agents')).json.on === true, on);
check('on shows what was used against the limit', /\$0\.00 of \$5\.00 used in the last 24 hours/.test(on), on);
await page.screenshot({ path: `${SHOTS}/02-on-1360.png` });

// ── The limit ──
const input = box.locator('input').first();
await input.fill('twelve');
await box.locator('button:has-text("Save limit")').click();
check('nonsense is refused in place', /Type an amount/.test(await box.innerText()) && (await api('/agents')).json.daily_cents === 500);
await input.fill('12.50');
await box.locator('button:has-text("Save limit")').click();
await page.waitForFunction(() => /of \$12\.50 used/.test(document.body.innerText), null, { timeout: 15000 });
check('a manager sets the limit in dollars', (await api('/agents')).json.daily_cents === 1250);
check('the screen never shows base.win’s own cost', !/cost_cents/.test(JSON.stringify((await api('/agents/runs')).json)));
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: Agents fits', await fits());
await page.screenshot({ path: `${SHOTS}/03-on-390.png` });
await page.setViewportSize({ width: 1360, height: 900 });

// ── The campaign's rules for what agents write ──
check('the AI line starts with the default', await box.locator('input').nth(1).inputValue() === 'Written with help from AI.');
await box.locator('input').nth(1).fill('AI helped write this.');
await box.locator('textarea').fill('Jordan Lee\n\n  Okafor ');
await box.locator('button:has-text("Save rules")').click();
await page.waitForFunction(() => /Saved\./.test(document.body.innerText), null, { timeout: 15000 });
const rules = (await api('/agents')).json;
check('a manager sets the line and who agents never write about', rules.disclosure === 'AI helped write this.' && JSON.stringify(rules.opponents) === '["Jordan Lee","Okafor"]', JSON.stringify(rules));
check('1360: the rules fit', await fits());

// ── A profile offers no agent while AI isn't connected here ──
const ana = (await api('/actions/person.create', { name: 'Ana Example', phone: '604-555-0161' })).json.person;
check('the desk is told agents aren’t ready', (await api('/agents/ready')).json.ready === false);
await page.goto(`${ADMIN}/people/${ana.id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('h1', { timeout: 15000 });
await sleep(1200);
check('a profile shows no Draft a first text', await page.locator('[data-testid="agent-first-text"]').count() === 0);
await page.goto(`${ADMIN}/settings/agents`, { waitUntil: 'domcontentloaded' });
await box.waitFor({ timeout: 15000 });

// ── Usage: nothing yet ──
await page.goto(`${ADMIN}/settings/usage`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="usage-settings"]', { timeout: 15000 });
check('Usage says nothing is used yet', /Nothing used yet\./.test(await page.locator('[data-testid="usage-settings"]').innerText()));
check('390 and 1360: Usage fits', await fits());
await page.goto(`${ADMIN}/settings/agents`, { waitUntil: 'domcontentloaded' });
await box.waitFor({ timeout: 15000 });

// ── Off again in one press ──
await box.locator('button:has-text("Turn agents off")').click();
await box.locator('button:has-text("Turn agents on")').waitFor({ timeout: 15000 });
check('Turn agents off works in one press', (await api('/agents')).json.on === false);

// ── Staff ──
const inv = (await api('/actions/member.invite', { email: `sana+${tag}@agents.example`, role: 'staff' })).json;
const sctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'America/Vancouver' });
const sapi = apiOf(sctx);
const joined = await sapi('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sana Staff', password: 'join-pass-12345' });
check('a staff member joined', joined.status === 200, JSON.stringify(joined.json));
check('the server refuses a staff switch', (await sapi('/actions/agent.switch', { on: true })).status === 403);
check('and a staff limit', (await sapi('/actions/agent.cap', { daily_cents: 9900 })).status === 403);
const spage = await sctx.newPage();
spage.on('pageerror', (e) => errors.push(e.message));
await spage.goto(`${ADMIN}/settings/agents`, { waitUntil: 'domcontentloaded' });
await sleep(1500);
check('staff can’t reach the Agents tab', await spage.locator('[data-testid="agents-settings"]').count() === 0);
check('agents are still off', (await api('/agents')).json.on === false && (await api('/agents')).json.daily_cents === 1250);

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
