// The Echo (web/src/components/Echo.jsx, server/ext/echo): a fresh
// in-memory campaign.
//
// A volunteer logs a sign request. Nothing shows on their Today. The
// manager marks the sign as up. The volunteer's Today now says the sign
// they asked for is up, with the address they wrote and the day. "Got it"
// clears it, and it stays cleared on the next visit. Measured at 390.
//
//   BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5755 node server/index.js &
//   BASE=http://127.0.0.1:5755 SHOTS=/tmp/echo node e2e-echo.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const SHOTS = process.env.SHOTS || '/tmp/base-win-echo';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 300) : ''}`);
};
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
await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Imagine Surrey');
await page.fill('#su-email', `marco+${tag}@echo.example`);
await page.fill('#su-password', 'surrey-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

const inv = (await api('/actions/member.invite', { email: `vi+${tag}@echo.example`, role: 'volunteer' })).json;
const vi = await newCtx({ width: 390, height: 844 });
await vi.api('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vi Volunteer', password: 'join-pass-123' });
const placed = await vi.api('/actions/sign.place', { address: '12 Echo St', kind: 'lawn' });
const signId = placed.json?.sign?.id ?? placed.json?.id;
check('the volunteer logs a sign request', placed.status === 200 && !!signId, JSON.stringify(placed.json).slice(0, 200));

await vi.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await vi.page.waitForSelector('.today-rows', { timeout: 15000 });
await vi.page.waitForLoadState('networkidle');
check('nothing to say while the sign waits', await vi.page.locator('[data-testid="echo"]').count() === 0);

const up = await api('/actions/sign.update', { id: signId, status: 'installed' });
check('the manager marks it as up', up.status === 200, JSON.stringify(up.json).slice(0, 200));
await vi.page.reload({ waitUntil: 'domcontentloaded' });
await vi.page.waitForSelector('[data-testid="echo"]', { timeout: 15000 });
const text = (await vi.page.locator('[data-testid="echo"]').innerText()).replace(/\s+/g, ' ');
check('the volunteer’s Today says the sign they asked for is up, where and when', /Done because of you/.test(text) && /The sign you asked for at 12 Echo St is up\./.test(text) && /Put up \w+day, \w+ \d+/.test(text), text);
check('390: Today with the Echo fits', await vi.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await vi.page.screenshot({ path: `${SHOTS}/01-echo-390.png` });
await vi.page.locator('.echo__got').click();
await vi.page.waitForSelector('[data-testid="echo"]', { state: 'detached', timeout: 15000 });
check('Got it clears it', true);
await vi.page.reload({ waitUntil: 'domcontentloaded' });
await vi.page.waitForSelector('.today-rows', { timeout: 15000 });
await vi.page.waitForLoadState('networkidle');
check('and it stays cleared on the next visit', await vi.page.locator('[data-testid="echo"]').count() === 0);
check('the manager, who put it up, is told nothing', (await api('/echo')).json?.items?.length === 0);

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
