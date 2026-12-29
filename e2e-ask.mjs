// Ask base.win (web/src/pages/Ask.jsx, server/ext/ask): a fresh in-memory
// campaign, with the stand-in Anthropic API (server/test/fake-anthropic.js)
// in place of Claude. No real model is called.
//
// With agents off, Ask says so and points a manager at Settings. Once a
// manager turns agents on, the desk asks which shifts are short. The answer
// shows on the page with the question, where its numbers came from (only
// the source the run really read, though the stand-in claims two), and one
// button, which opens Crews only when pressed. The answer is still there on
// the next visit. A volunteer has no Ask. Measured at 1360 and 390.
//
//   PORT=5757 node server/test/fake-anthropic.js &
//   ANTHROPIC_API_KEY=sk-ant-test-key ANTHROPIC_BASE_URL=http://127.0.0.1:5757 BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5756 node server/index.js &
//   BASE=http://127.0.0.1:5756 CLAUDE=http://127.0.0.1:5757 SHOTS=/tmp/ask node e2e-ask.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';
import { toolUse, toolUses, text } from './server/test/fake-anthropic.js';

const BASE = process.env.BASE || 'http://localhost:3200';
const CLAUDE = process.env.CLAUDE || 'http://127.0.0.1:5757';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-ask';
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
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'America/Vancouver' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
const apiOf = (c) => async (path, body) => {
  const r = body === undefined ? await c.request.get(`${BASE}/api${path}`) : await c.request.post(`${BASE}/api${path}`, { data: body });
  return { status: r.status(), json: await r.json().catch(() => null) };
};
const api = apiOf(ctx);
const fits = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const script = (answers) => fetch(`${CLAUDE}/__script`, { method: 'POST', body: JSON.stringify(answers) });

await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Imagine Surrey');
await page.fill('#su-email', `marco+${tag}@ask.example`);
await page.fill('#su-password', 'surrey-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });
const at = (h) => new Date(Date.now() + h * 3600_000).toISOString();
await api('/actions/shift.create', { title: 'Saturday canvass', starts_at: at(48), ends_at: at(51), capacity: 2 });

// ── Off until a manager turns agents on ──
await page.goto(`${ADMIN}/ask`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="ask-off"]', { timeout: 15000 });
check('with agents off, Ask says so and points at Settings', /they’re off/.test(await page.locator('[data-testid="ask-off"]').innerText()) && await page.locator('#ask-q').count() === 0);
check('the server refuses a question too', (await api('/actions/ask.question', { question: 'How many people?' })).status === 409);
check('turning agents on', (await api('/actions/agent.switch', { on: true })).status === 200);

// ── Ask ──
await script([
  toolUses([['ask__shifts', {}]]),
  toolUse('ask__answer', { answer: 'You’re 2 seats short over the next 14 days, both on Saturday canvass. 0 of its 2 seats are filled.', sources: ['ask.shifts', 'ask.city'], action: 'crews' }),
  text('Answered.'),
]);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#ask-q', { timeout: 15000 });
check('the screen says each question is billed by use', /billed by use/.test(await page.locator('.ask-form').innerText()));
await page.locator('.ask-try__one').first().click();
check('a suggestion fills the box and asks nothing yet', await page.locator('#ask-q').inputValue() === 'Which shifts are short this week?' && await page.locator('[data-testid="ask-answer"]').count() === 0);
await page.screenshot({ path: `${SHOTS}/01-empty-1360.png` });
await page.locator('.ask-form .btn-primary').click();
await page.waitForSelector('[data-testid="ask-answer"]', { timeout: 20000 });
const answer = async () => (await page.locator('[data-testid="ask-answer"]').innerText()).replace(/\s+/g, ' ');
check('the answer shows with the question', /You asked Which shifts are short this week\?/.test(await answer()) && /2 seats short/.test(await answer()), await answer());
check('it names the source the run really read, and not the one it only claimed', /From Shifts in the next 14 days/.test(await answer()) && !/The map and the win meter/.test(await answer()), await answer());
const seen = (await (await fetch(`${CLAUDE}/__requests`)).json()).requests;
check('the stand-in was sent the campaign’s own shift, and no person', JSON.stringify(seen).includes('Saturday canvass') && !JSON.stringify(seen).includes('@ask.example'));
check('one button, and the page has not moved', await page.locator('.ask-answer__act').count() === 1 && /Open Crews/.test(await page.locator('.ask-answer__act').innerText()) && /\/ask$/.test(page.url()));
await page.screenshot({ path: `${SHOTS}/02-answer-1360.png` });
check('1360: Ask fits', await fits());
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: Ask fits', await fits());
await page.screenshot({ path: `${SHOTS}/03-answer-390.png`, fullPage: true });
await page.setViewportSize({ width: 1360, height: 900 });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="ask-answer"]', { timeout: 15000 });
check('the answer is still there on the next visit', /2 seats short/.test(await answer()));
await page.locator('.ask-answer__act').click();
await page.waitForURL(/\/crews$/, { timeout: 15000 });
check('pressed, the button opens Crews', true);

// ── A volunteer has no Ask ──
const inv = (await api('/actions/member.invite', { email: `vi+${tag}@ask.example`, role: 'volunteer' })).json;
const vctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Vancouver' });
const vapi = apiOf(vctx);
await vapi('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vi Volunteer', password: 'join-pass-123' });
check('a volunteer can’t ask or read answers', (await vapi('/actions/ask.question', { question: 'How many people?' })).status === 403 && (await vapi('/ask')).status === 403);

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
