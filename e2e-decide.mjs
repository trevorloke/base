// Decide (web/src/pages/Decide.jsx, server/ext/drafts): a fresh in-memory
// campaign with no texting service connected.
//
// A manager's Today says a draft is waiting and leads to Decide. The draft
// shows its words, who it is for and who wrote it. Decline asks why in
// place and files it under Done with the reason. Approve moves a draft to
// Approved; Send now tries it, and with no texting service the draft is
// filed as not sent, with why, and no text exists. A draft whose words
// change after the page loaded is not approved: the screen says so and
// shows the new words. Staff see no Approve. Measured at 1360 and 390:
// nothing runs off the side of the screen.
//
//   BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5751 node server/index.js &
//   BASE=http://127.0.0.1:5751 SHOTS=/tmp/decide node e2e-decide.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-decide';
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
await page.fill('#su-email', `marco+${tag}@decide.example`);
await page.fill('#su-password', 'surrey-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

const ana = (await api('/actions/person.create', { name: 'Ana Example', phone: '604-555-0161' })).json.person;
const make = async (body, who = ana) => (await api('/actions/draft.create', {
  kind: 'text.one', title: `A text to ${who.name}`, person_id: who.id, content: { body },
})).json.draft;
const first = await make('Hi Ana, it’s Marco with Imagine Surrey. Can we count on you on October 17?');
const second = await make('Hi Ana, it’s Marco with Imagine Surrey. Could you host a sign?');
check('two drafts were made, both waiting', first?.status === 'pending' && second?.status === 'pending', JSON.stringify(first));

// ── Today leads to Decide ──
await page.goto(`${ADMIN}/`, { waitUntil: 'domcontentloaded' });
const row = page.locator('a[href$="/decide"]');
await row.waitFor({ timeout: 15000 });
check('Today says two drafts are waiting', /2\s*drafts to decide/.test(await row.innerText()), await row.innerText());
await row.click();
await page.waitForSelector('[data-testid="draft"]', { timeout: 15000 });
const cards = page.locator('[data-testid="draft"]');
const one = await cards.nth(0).innerText();
check('Waiting lists both, the oldest first, with words, person and writer',
  await cards.count() === 2 && /Can we count on you on October 17\?/.test(one) && /For Ana Example/.test(one) && /Written by Marco Manager/.test(one) && /A text to one person/.test(one), one);
await page.screenshot({ path: `${SHOTS}/01-waiting-1360.png` });
check('1360: Decide fits', await fits());
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: Decide fits', await fits());
await page.screenshot({ path: `${SHOTS}/02-waiting-390.png` });
await page.setViewportSize({ width: 1360, height: 900 });

// ── Decline, with why ──
await cards.nth(1).locator('button:has-text("Decline")').click();
await cards.nth(1).locator('input.input').fill('We are out of signs');
await cards.nth(1).locator('button:has-text("Decline it")').click();
await page.waitForFunction(() => document.querySelectorAll('[data-testid="draft"]').length === 1, null, { timeout: 15000 });
check('declined: it left Waiting', await cards.count() === 1);

// ── A draft that changed since the page loaded is not approved ──
const edit = await api('/actions/draft.edit', { id: first.id, content: { body: 'Hi Ana, it’s Marco with Imagine Surrey. Can we count on you on October 17? Reply YES.' } });
check('its words were changed behind the screen', edit.status === 200, JSON.stringify(edit.json));
await cards.nth(0).locator('button:has-text("Approve")').click();
await page.waitForSelector('.dc-page .error', { timeout: 15000 });
const refused = await page.locator('.dc-page .error').innerText();
check('approve is refused, and the screen says the draft changed', /changed since you read it/.test(refused), refused);
await page.waitForFunction(() => /Reply YES\./.test(document.querySelector('[data-testid="draft"]')?.innerText || ''), null, { timeout: 15000 });
check('it is still waiting, now with the new words', (await api(`/drafts/${first.id}`)).json.draft.status === 'pending');
await page.screenshot({ path: `${SHOTS}/03-changed-1360.png` });

// ── Approve, then Send now ──
await cards.nth(0).locator('button:has-text("Approve")').click();
await page.waitForFunction(() => document.querySelectorAll('[data-testid="draft"]').length === 0, null, { timeout: 15000 });
check('approved: Waiting is empty and says so', /Nothing is waiting for a decision/.test(await page.locator('.dc-page').innerText()));
await page.click('.dc-tabs button:has-text("Approved")');
await page.waitForSelector('[data-testid="draft"]', { timeout: 15000 });
const approved = await cards.nth(0).innerText();
check('Approved shows it, with who said yes', /Approved by Marco Manager/.test(approved) && /Reply YES\./.test(approved), approved);
await page.screenshot({ path: `${SHOTS}/04-approved-1360.png` });
await cards.nth(0).locator('button:has-text("Send now")').click();
await page.waitForFunction(() => document.querySelectorAll('[data-testid="draft"]').length === 0, null, { timeout: 15000 });
const after = (await api(`/drafts/${first.id}`)).json.draft;
check('with no texting service it is filed as not sent, with why', after.status === 'failed' && after.result?.ok === false && Boolean(after.result?.detail), JSON.stringify(after.result));

// ── Done ──
await page.click('.dc-tabs button:has-text("Done")');
await page.waitForSelector('[data-testid="draft"]', { timeout: 15000 });
const done = await cards.allInnerTexts();
check('Done lists both: the one not sent with why, the declined one with its reason',
  done.length === 2 && done.some((x) => /Not sent/.test(x) && x.includes(after.result.detail)) && done.some((x) => /Declined by Marco Manager/.test(x) && /We are out of signs/.test(x)), done.join(' | '));
check('nothing in Done can be approved, sent or taken back', await page.locator('[data-testid="draft"] button').count() === 0);
await page.screenshot({ path: `${SHOTS}/05-done-1360.png` });
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: Done fits', await fits());
await page.screenshot({ path: `${SHOTS}/06-done-390.png` });
await page.setViewportSize({ width: 1360, height: 900 });
await page.goto(`${ADMIN}/`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#today-needs-h', { timeout: 15000 });
await sleep(1200);
check('Today no longer says a draft is waiting', await page.locator('a[href$="/decide"]').count() === 0);

// ── Staff: no Approve ──
const inv = (await api('/actions/member.invite', { email: `sam+${tag}@decide.example`, role: 'staff' })).json;
const sctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'America/Vancouver' });
const sapi = apiOf(sctx);
const joined = await sapi('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Staff', password: 'join-pass-12345' });
check('a staff member joined', joined.status === 200, JSON.stringify(joined.json));
const theirs = (await sapi('/actions/draft.create', { kind: 'text.one', title: 'A text to Ana Example', person_id: ana.id, content: { body: 'Hi Ana, it’s Sam with Imagine Surrey.' } })).json.draft;
const spage = await sctx.newPage();
spage.on('pageerror', (e) => errors.push(e.message));
await spage.goto(`${ADMIN}/decide`, { waitUntil: 'domcontentloaded' });
await spage.waitForSelector('[data-testid="draft"]', { timeout: 15000 });
const scard = spage.locator('[data-testid="draft"]').first();
check('staff see the draft, no Approve or Decline, and can take back their own',
  await scard.locator('button:has-text("Approve")').count() === 0 && await scard.locator('button:has-text("Decline")').count() === 0
  && await scard.locator('button:has-text("Take back")').count() === 1 && /A manager decides/.test(await scard.innerText()), await scard.innerText());
check('the server refuses a staff yes too', (await sapi('/actions/draft.decide', { id: theirs.id, decision: 'approve', hash: theirs.content_hash })).status === 403);
await spage.screenshot({ path: `${SHOTS}/07-staff-1360.png` });

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
