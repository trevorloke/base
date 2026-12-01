// A manager can delete a person: a fresh in-memory campaign.
//
// With the switch off (every campaign starts so) there is no button on a
// profile, no "Tick people…" in People, and the server answers 404. A
// manager turns it on under Settings → Members. From a profile: the sheet
// says what goes, what is kept and what is not reached, "This cannot be
// undone", and asks for the name; the button stays off until it is typed.
// Afterwards the old link says "This person was deleted." A donor's sheet
// refuses. Staff see no button and the server refuses them. Many at once
// from People: the rows ticked, the people with money records left out,
// the campaign's own records behind their own tick, the count typed, the
// wrong password refused, the right one taken. A list offers the same.
// Data → Verify the records says how many entries had details removed.
// Measured at 1360 and 390.
//
//   BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=4137 node server/index.js &
//   BASE=http://127.0.0.1:4137 SHOTS=/tmp/delete-person node e2e-delete-person.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-delete-person';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const tag = Math.random().toString(36).slice(2, 8);
const PASSWORD = 'surrey-forward-2026';
const browser = await launchChromium();
const errors = [];

const dctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'America/Vancouver' });
const page = await dctx.newPage();
page.on('pageerror', (e) => errors.push(`desk: ${e.message}`));
const apiOf = (ctx) => async (path, body) => {
  const r = body === undefined ? await ctx.request.get(`${BASE}/api${path}`) : await ctx.request.post(`${BASE}/api${path}`, { data: body });
  return { status: r.status(), json: await r.json().catch(() => null), headers: r.headers() };
};
const api = apiOf(dctx);
await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Imagine Surrey');
await page.fill('#su-email', `marco+${tag}@delete.example`);
await page.fill('#su-password', PASSWORD);
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

const person = async (name, extra = {}) => (await api('/actions/person.create', { name, ...extra })).json.person;
const sam = await person('Sam Sample', { email: `sam+${tag}@example.org`, phone: '604-555-0142', address: '12 Sample St', tags: ['do-not-email'] });
const donor = await person('Dora Donor', { email: `dora+${tag}@example.org` });
await api('/actions/gift.log', { person_id: donor.id, amount_cents: 2500, date: '2026-03-01', method: 'cheque' });
const plain = await person('Paula Plain', { tags: ['old-file'] });
const knocked = await person('Kent Knocked', { tags: ['old-file'] });
await api('/actions/contact.log', { person_id: knocked.id, channel: 'door', outcome: 'contacted', note: 'at the door' });
await api('/actions/contact.log', { person_id: sam.id, channel: 'door', outcome: 'contacted', note: 'met Sam' });
await person('Stays Example', { tags: ['old-file'] });
const sheet = page.locator('[data-testid="delete-sheet"]');

// ── The switch is off: nothing to see, nothing answers ──
await page.goto(`${ADMIN}/people/${sam.id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.pf-sections', { timeout: 15000 });
check('switch off: a profile has no delete button', await page.locator('[data-testid="delete-person"]').count() === 0);
check('switch off: the server answers 404 to a manager', (await api(`/people/delete/preview?person=${sam.id}`)).status === 404);
await page.goto(`${ADMIN}/people`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.pp-table', { timeout: 15000 });
check('switch off: People has no "Tick people…"', await page.locator('[data-testid="delete-select"]').count() === 0);

// ── A manager turns it on (Settings → Members) ──
await page.goto(`${ADMIN}/settings`, { waitUntil: 'domcontentloaded' });
const sw = page.locator('[data-testid="delete-switch"]');
await sw.waitFor({ timeout: 15000 });
const swText = await sw.innerText();
check('the switch says what it means: for good, cannot be undone, money never, support cannot', /for good/.test(swText) && /cannot be undone/i.test(swText)
  && /money records are never deleted/i.test(swText) && /base\.win support cannot/i.test(swText), swText);
await page.waitForFunction(() => document.querySelector('[data-testid="delete-switch"] input')?.disabled === false, null, { timeout: 8000 }).catch(() => {});
check('…and starts off', !(await sw.locator('input[type="checkbox"]').isChecked()));
await sw.locator('input[type="checkbox"]').check();
await page.waitForFunction(() => document.querySelector('[data-testid="delete-switch"] input')?.checked === true, null, { timeout: 8000 }).catch(() => {});
check('turned on', (await api('/people/delete')).json?.on === true);

// ── One person, from the profile ──
await page.goto(`${ADMIN}/people/${sam.id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="delete-person"]', { timeout: 15000 });
await page.click('[data-testid="delete-person"]');
await sheet.locator('[data-testid="delete-typed"]').waitFor({ timeout: 10000 });
const words = await sheet.innerText();
check('the sheet: "Delete Sam Sample?"', /Delete Sam Sample\?/.test(words), words);
check('…what goes, for good: "1 door or call result"', /for good/.test(words) && /1 door or call result/.test(words), words);
check('…what is kept: the email on the do-not-email list, and a record with no names', /Kept:/.test(words) && /do-not-email list, with nothing else about them/.test(words) && /counts and no names/.test(words), words);
check('…what is not reached: files already downloaded, the host’s backups, a phone offline', /Not reached:/.test(words) && /files already downloaded/.test(words) && /host’s backups/.test(words) && /phone that has not been online/.test(words), words);
check('…"This cannot be undone." and never "all copies"', /This cannot be undone\./.test(words) && !/all copies|every copy|destroyed/i.test(words));
check('…"Type Sam Sample to delete."', /Type Sam Sample to delete\./.test(words.replace(/\s+/g, ' ')), words);
const confirm = sheet.locator('[data-testid="delete-confirm"]');
check('the button is off until the name is typed', await confirm.isDisabled());
await sheet.locator('[data-testid="delete-typed"]').fill('Sam Simple');
check('the wrong name: still off', await confirm.isDisabled());
await page.screenshot({ path: `${SHOTS}/01-sheet.png` });
await sheet.locator('[data-testid="delete-typed"]').fill('Sam Sample');
check('the right name: on', await confirm.isEnabled());
await confirm.click();
await sheet.locator('text=1 person deleted').waitFor({ timeout: 15000 }).catch(() => {});
const doneWords = await sheet.innerText().catch(() => '');
check('"1 person deleted": "Deleted from this campaign in base.win."', /1 person deleted/.test(doneWords) && /Deleted from this campaign in base\.win\./.test(doneWords), doneWords);
check('…and their address was kept as never contact', /1 address or number was kept as never contact/.test(doneWords), doneWords);
await sheet.locator('button:has-text("Done")').click();
await page.waitForURL(/\/admin\/people\/?(\?.*)?$/, { timeout: 10000 }).catch(() => {});
check('back on People', /\/people\/?(\?.*)?$/.test(page.url()), page.url());
await page.goto(`${ADMIN}/people/${sam.id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.pp-empty', { timeout: 15000 }).catch(() => {});
const goneWords = await page.innerText('.pp-empty').catch(() => '');
check('the old link: "This person was deleted." and no name', /This person was deleted\./.test(goneWords) && !/Sam/.test(goneWords), goneWords);
check('this browser now knows when the campaign last deleted people', await page.evaluate(() => Object.keys(localStorage).some((k) => k.endsWith('people-deleted:v1'))));
const replay = await api('/actions/person.create', { id: sam.id, name: 'Sam Sample' });
check('a phone’s queued "new person" with that id: 410, never back', replay.status === 410 && replay.json?.deleted === true, JSON.stringify(replay.json));
const exported = JSON.stringify((await api('/export')).json);
check('the export holds nothing of theirs', !exported.includes('Sam Sample') && !exported.includes(`sam+${tag}@example.org`) && !exported.includes('12 Sample St') && !exported.includes('met Sam'));

// ── Refused: a donor ──
await page.goto(`${ADMIN}/people/${donor.id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="delete-person"]', { timeout: 15000 });
await page.click('[data-testid="delete-person"]');
await sheet.locator('text=can’t be deleted').waitFor({ timeout: 10000 }).catch(() => {});
const refused = await sheet.innerText().catch(() => '');
check('a donor: "This person can’t be deleted", their money records named, no confirm button', /can’t be deleted/.test(refused) && /money records/.test(refused) && /1 gift/.test(refused)
  && await sheet.locator('[data-testid="delete-confirm"]').count() === 0, refused);
await page.screenshot({ path: `${SHOTS}/02-donor-refused.png` });
await sheet.locator('button:has-text("Close")').click();

// ── Refused: staff ──
const inv = (await api('/actions/member.invite', { email: `stella+${tag}@delete.example`, role: 'staff' })).json;
const sctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const sapi = apiOf(sctx);
const joined = await sapi('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Stella Staff', password: 'staff-pass-12345' });
const spage = await sctx.newPage();
spage.on('pageerror', (e) => errors.push(`staff: ${e.message}`));
await spage.goto(`${ADMIN}/people/${plain.id}`, { waitUntil: 'domcontentloaded' });
await spage.waitForSelector('.pf-sections', { timeout: 15000 }).catch(() => {});
check('staff: joined, and a profile has no delete button', joined.status === 200 && await spage.locator('.pf-sections').count() === 1 && await spage.locator('[data-testid="delete-person"]').count() === 0);
check('staff: the server refuses the preview and the delete', (await sapi(`/people/delete/preview?person=${plain.id}`)).status === 403
  && (await sapi('/actions/person.delete', { person: plain.id, token: 'preview.1.x', typed: 'Paula Plain' })).status === 403);
await sctx.close();

// ── Many at once: the rows ticked in People ──
await page.goto(`${ADMIN}/people`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="delete-select"]', { timeout: 15000 });
await page.click('[data-testid="delete-select"] button:has-text("Tick people…")');
for (const name of ['Dora Donor', 'Paula Plain', 'Kent Knocked']) await page.check(`input[aria-label="Tick ${name}"]`);
check('"3 ticked"', /3 ticked/.test(await page.innerText('[data-testid="delete-select"]')), await page.innerText('[data-testid="delete-select"]'));
await page.click('[data-testid="delete-many"]');
await sheet.locator('[data-testid="delete-typed"]').waitFor({ timeout: 10000 });
let many = await sheet.innerText();
check('many: "Delete 1 person?" — only someone with nothing of the campaign’s own', /Delete 1 person\?/.test(many), many);
check('…"1 person has money records and is left out."', /1 person has money records and is left out\./.test(many), many);
check('…the campaign’s own records need their own tick, by kind and count', /Also delete 1 person the campaign has its own records about \(knocks and calls: 1\)/.test(many), many);
check('…and it names nobody', !/Dora|Paula|Kent/.test(many), many);
await sheet.locator('label:has-text("Also delete 1 person") input').click();
await sheet.locator('h2:has-text("Delete 2 people?")').waitFor({ timeout: 10000 }).catch(() => {});
many = await sheet.innerText();
check('ticked: "Delete 2 people?", "Type 2, the number of people, to delete."', /Delete 2 people\?/.test(many) && /Type 2, the number of people, to delete\./.test(many.replace(/\s+/g, ' ')), many);
await sheet.locator('[data-testid="delete-typed"]').fill('3');
await sheet.locator('[data-testid="delete-password"]').fill(PASSWORD);
check('the wrong count: the button stays off', await confirm.isDisabled());
await sheet.locator('[data-testid="delete-typed"]').fill('2');
await sheet.locator('[data-testid="delete-password"]').fill('not-the-password');
await confirm.click();
await sheet.locator('.error').waitFor({ timeout: 10000 }).catch(() => {});
check('the wrong password: "That password is not right." and nobody deleted', /That password is not right\./.test(await sheet.innerText())
  && (await api(`/persons/${plain.id}`)).status === 200, await sheet.innerText());
await page.screenshot({ path: `${SHOTS}/03-many.png` });
await sheet.locator('[data-testid="delete-password"]').fill(PASSWORD);
// A fresh look first: the refusal spent nothing, the same token still names the same set.
await confirm.click();
await sheet.locator('text=2 people deleted').waitFor({ timeout: 15000 }).catch(() => {});
check('"2 people deleted"', /2 people deleted/.test(await sheet.innerText().catch(() => '')), await sheet.innerText().catch(() => ''));
await sheet.locator('button:has-text("Done")').click();
check('the donor is still on file; the two are gone', (await api(`/persons/${donor.id}`)).status === 200
  && (await api(`/persons/${plain.id}`)).status === 410 && (await api(`/persons/${knocked.id}`)).status === 410);

// ── A list offers the same ──
const list = (await api('/actions/list.create', { name: 'Old file', kind: 'filter', filter: { tag: 'old-file' } })).json;
const listId = list.list?.id || list.id;
await page.goto(`${ADMIN}/lists/${listId}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="delete-many"]', { timeout: 15000 }).catch(() => {});
await page.click('[data-testid="delete-many"]').catch(() => {});
await sheet.locator('[data-testid="delete-typed"]').waitFor({ timeout: 10000 }).catch(() => {});
const listWords = await sheet.innerText().catch(() => '');
check('a list: "Delete the people on this list…" opens "Delete 1 person?" and asks for the password', /Delete 1 person\?/.test(listWords) && await sheet.locator('[data-testid="delete-password"]').count() === 1, listWords);

// At 390: the sheet fits a phone.
await page.setViewportSize({ width: 390, height: 844 });
const m = await page.evaluate(() => {
  const s = document.querySelector('[data-testid="delete-sheet"]');
  return {
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    wide: s ? s.getBoundingClientRect().right - window.innerWidth : 999,
    minTap: Math.min(...[...(s?.querySelectorAll('.dp-actions button, .dp-field input') || [])].map((b) => b.getBoundingClientRect().height)),
  };
});
check('at 390: the sheet has no sideways scroll, its buttons and boxes ≥ 44px', m.overflow <= 0 && m.wide <= 0 && m.minTap >= 44, JSON.stringify(m));
await page.screenshot({ path: `${SHOTS}/04-sheet-390.png` });
await sheet.locator('button:has-text("Cancel")').click();
check('Cancel deletes nobody', (await api('/people/delete')).json?.last?.length === 2);
await page.setViewportSize({ width: 1360, height: 900 });

// ── The record, and the books ──
await page.goto(`${ADMIN}/settings`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="delete-switch"] .dp-last', { timeout: 15000 }).catch(() => {});
const last = await page.innerText('[data-testid="delete-switch"]').catch(() => '');
check('Settings lists the deletes: who, how many, never who was deleted', /Marco Manager deleted 1 person/.test(last) && /Marco Manager deleted 2 people \(a selection\)/.test(last) && !/Sam|Paula|Kent/.test(last), last);
await page.goto(`${ADMIN}/data`, { waitUntil: 'domcontentloaded' });
await page.click('button:has-text("Verify the records")', { timeout: 15000 }).catch(() => {});
await page.waitForSelector('.ok-text', { timeout: 15000 }).catch(() => {});
const verified = await page.innerText('.ok-text').catch(() => '');
check('Data → Verify the records: "… entries check out. N had personal details removed on purpose."', /entries check out\. \d+ had personal details removed on purpose\./.test(verified), verified);
check('the books verify', (await api('/audit/verify')).json?.ok === true);
check('no page errors', errors.length === 0, errors.join(' | '));

await browser.close();
const fails = results.filter((r) => !r).length;
console.log(`\n${results.length - fails}/${results.length} checks passed`);
process.exit(fails ? 1 : 0);
