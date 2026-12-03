// Events, the gala set E2E (server/ext/gatherings, EVENTS spec Part D). One
// fresh in-memory campaign, made-up people. Events turned on, a supper with
// four places, a waiting list and seating, published. On a 320-wide phone
// two supporters book two places each; the page then says it's full and
// offers "Join the waiting list"; a third joins it ("You’re on the waiting
// list"). The desk gives up one place; the third is emailed (by a stand-in
// email service, never sent) a link to claim it; on the phone the claim page
// says "A place is free for you", and claiming books it. Then the manager,
// on a 390-wide phone, adds two tables on the Seating tab, seats one party
// with the table picker and "Seat everyone else" seats the rest; the name
// badges print page lists the names with their table. The buyer's page
// shows the table and their own calendar link, which serves the event. The
// dashboard counts the places. A house party's host opens their own link on
// a 320-wide phone, sees their list and adds a guest. Off, the claim link,
// the host's link and the dashboard are gone. At 320 and 390: no sideways
// scroll. Every claim checked against the API.
//
//   (cd web && npm run build)
//   PORT=5176 SHOTS=/tmp/events-gala node e2e-events-gala.mjs
// It starts its own server on PORT.
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bothNames } from './shared/old-names.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 5176;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-events-gala';
mkdirSync(SHOTS, { recursive: true });
const MAILBOX = `${SHOTS}/mailbox.jsonl`;
const STUB = `${SHOTS}/email-stub.mjs`;
rmSync(MAILBOX, { force: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Date.now().toString(36);
const until = async (fn, ms = 15000) => {
  const t0 = Date.now();
  for (;;) {
    try { if (await fn()) return true; } catch { /* not yet */ }
    if (Date.now() - t0 > ms) return false;
    await sleep(200);
  }
};

// ── A stand-in email service: what would be sent is written to a file ──
writeFileSync(STUB, `
import { appendFileSync } from 'node:fs';
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.resend.com/')) {
    appendFileSync(${JSON.stringify(MAILBOX)}, init.body + '\\n');
    return new Response(JSON.stringify({ id: 'e2e' }), { status: 200 });
  }
  return real(url, init);
};
`);
const mailbox = () => (existsSync(MAILBOX) ? readFileSync(MAILBOX, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const mailTo = (addr) => mailbox().filter((m) => [].concat(m.to).join().includes(addr));
const local = (u) => String(u || '').replace(/^https?:\/\/[^/]+/, BASE);

// ── The server, fresh and in memory ──
const serverLog = [];
const env = { ...process.env, BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory', PORT: String(PORT), BASE_JOBS_EVERY_MS: '500' };
for (const k of ['RESEND_API_KEY', 'MAIL_FROM', 'DATABASE_URL', 'BASE_JOBS', 'TWILIO_ACCOUNT_SID', 'BASE_PUBLIC_URL'].flatMap(bothNames)) delete env[k];
env.RESEND_API_KEY = 'e2e-key';
// The waiting list's offers and the host's link are made by the server on
// its own, not answering a visit, so they need the campaign's address.
env.BASE_PUBLIC_URL = BASE;
const server = spawn(process.execPath, ['--import', pathToFileURL(STUB).href, 'server/index.js'], { cwd: HERE, env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stderr.on('data', (d) => serverLog.push(String(d)));
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`server did not start: ${serverLog.join('')}`)), 30000);
  server.stdout.on('data', (d) => { if (/base\.win on :/.test(String(d))) { clearTimeout(t); resolve(); } });
  server.once('exit', (code) => { clearTimeout(t); reject(new Error(`server exited ${code}: ${serverLog.join('')}`)); });
});
process.on('exit', () => { try { server.kill('SIGKILL'); } catch { /* gone */ } });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(1));

const browser = await launchChromium();
const errors = [];
const wire = (page, who) => {
  page.on('pageerror', (e) => errors.push(`[${who}] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && /key|unique|warning/i.test(m.text())) errors.push(`[${who}] ${m.text()}`); });
  return {
    api: (path, body) => page.evaluate(async ([p, b]) => {
      const r = await fetch('/api' + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      return { status: r.status, json: await r.json().catch(() => null) };
    }, [path, body]),
    text: async (sel = 'body') => ((await page.innerText(sel).catch(() => '')) || '').replace(/\s+/g, ' ').trim(),
  };
};
const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const soon = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const phone = (width, height, more = {}) => browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, timezoneId: 'America/Vancouver', locale: 'en-CA', hasTouch: true, isMobile: true, ...more });

try {
  // ── 1. A manager; Events on; a supper with four places, published ──
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: 'America/Vancouver', locale: 'en-CA' });
  const page = await desk.newPage();
  const D = wire(page, 'desk');
  await page.goto(`${BASE}/signup`, { waitUntil: 'domcontentloaded' });
  await page.fill('#su-name', 'Morgan Example');
  if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Example Campaign');
  await page.fill('#su-email', `morgan+${tag}@example.org`);
  await page.fill('#su-password', 'events-example-2026');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/admin\/?$/, { timeout: 20000 });
  check('set-up: the website is there', (await D.api('/site')).status === 200);
  check('set-up: Events on', (await D.api('/actions/workspace.gatherings', { on: true })).status === 200);
  const made = await D.api('/actions/gathering.create', {
    title: 'Spring supper', type: 'gala', slug: 'spring-supper', starts_at: soon(48), ends_at: soon(51),
    location: 'Example Hall, 100 Example Ave', capacity: 4, max_guests: 1, waitlist: true, offer_hours: 6, seating: true,
  });
  const gid = made.json?.gathering?.id;
  check('set-up: a supper with a waiting list and seating, published', gid && (await D.api('/actions/gathering.publish', { id: gid, on: true })).status === 200, JSON.stringify(made.json).slice(0, 200));
  const att = async () => (await D.api(`/gatherings/${gid}/attendees`)).json?.attendees || [];

  // ── 2. On a 320-wide phone: two book two places each; the third waits ──
  const small = await phone(320, 640);
  const vp = await small.newPage();
  wire(vp, 'visitor');
  const book = async (first, email) => {
    await vp.goto(`${BASE}/site/events/spring-supper`, { waitUntil: 'load' });
    const form = vp.locator('form[action$="/api/forms/tickets"]:not(#m-waitlist)').first();
    await form.locator('select[name^="qty_"]').first().selectOption('2');
    await form.locator('input[name="first_name"]').fill(first);
    await form.locator('input[name="last_name"]').fill('Example').catch(() => {});
    await form.locator('input[name="email"]').fill(email);
    await form.locator('button[type="submit"]').click();
    await vp.waitForURL(/sent=tickets/, { timeout: 15000 });
  };
  await book('Pat', `pat+${tag}@example.org`);
  await book('Quinn', `quinn+${tag}@example.org`);
  check('API: four places booked', await until(async () => (await att()).filter((a) => a.status === 'issued').length === 4));
  await vp.goto(`${BASE}/site/events/spring-supper`, { waitUntil: 'load' });
  const full = await vp.innerText('body');
  check('full: the page offers "Join the waiting list"', /Join the waiting list/.test(full) && (await vp.locator('#m-waitlist').count()) === 1, /Join the waiting list/.test(full) ? '' : full.slice(0, 300));
  check('the full page at 320: no sideways scroll', (await overflowOf(vp)) <= 0, await overflowOf(vp));
  await vp.screenshot({ path: `${SHOTS}/01-full-320.png`, fullPage: true });
  const wf = vp.locator('#m-waitlist');
  await wf.locator('input[name="first_name"]').fill('Rio');
  await wf.locator('input[name="last_name"]').fill('Example').catch(() => {});
  await wf.locator('input[name="email"]').fill(`rio+${tag}@example.org`);
  await wf.locator('button[type="submit"]').click();
  await vp.waitForURL(/sent=waitlist/, { timeout: 15000 }).catch(async () => { throw new Error(`no sent=waitlist: ${vp.url()} ${(await vp.innerText('body')).replace(/\s+/g, ' ').slice(0, 900)}`); });
  check('joined: "You’re on the waiting list"', /You’re on the waiting list/.test(await vp.innerText('body')));
  const waitRows = async () => (await D.api(`/gatherings/${gid}/waitlist`)).json?.rows || [];
  check('API: one waiting', await until(async () => (await waitRows()).filter((w) => w.status === 'waiting').length === 1), JSON.stringify(await waitRows()).slice(0, 200));

  // ── 3. A place frees; the offer email; the claim on the phone ──
  const pats = (await att()).filter((a) => a.status === 'issued');
  check('the desk gives up one place', (await D.api('/actions/ticket.cancel', { ticket_id: pats[pats.length - 1].id })).status === 200);
  check('the offer email reaches Rio', await until(() => mailTo(`rio+${tag}@example.org`).some((m) => /\/claim\/[A-Za-z0-9_-]{22}/.test(m.text || '')), 20000), `${mailbox().length} ${JSON.stringify(await waitRows()).slice(0, 300)} ${serverLog.join('').slice(-600)}`);
  const offer = mailTo(`rio+${tag}@example.org`).find((m) => /\/claim\//.test(m.text || '')) || {};
  const claimUrl = local(/https?:\/\/[^\s"<]+\/claim\/[A-Za-z0-9_-]{22}/.exec(offer.text || '')?.[0]);
  await vp.goto(claimUrl, { waitUntil: 'load' });
  check('the claim page: "A place is free for you"', /A place is free for you/.test(await vp.innerText('body')));
  check('the claim page at 320: no sideways scroll', (await overflowOf(vp)) <= 0, await overflowOf(vp));
  const claimBtn = vp.locator('form:has(input[name="do"][value="claim"]) button[type="submit"]');
  const cb = await claimBtn.boundingBox();
  check('the claim button is at least 44 px tall and fits 320', cb && cb.height >= 44 && cb.width <= 320, JSON.stringify(cb));
  await vp.screenshot({ path: `${SHOTS}/02-claim-320.png`, fullPage: true });
  await claimBtn.click();
  await vp.waitForURL(/sent=tickets/, { timeout: 15000 });
  check('claimed: "You’re booked"', /You’re booked/.test(await vp.innerText('body')));
  check('API: the entry is claimed, four places live again', await until(async () => (await waitRows()).some((w) => w.status === 'claimed') && (await att()).filter((a) => a.status === 'issued').length === 4));
  check('the claim link is used up', (await vp.goto(claimUrl)).status() === 404);

  // ── 4. Seating on a 390-wide phone ──
  const state = await desk.storageState();
  const mob = await phone(390, 844, { storageState: state });
  const mp = await mob.newPage();
  const M = wire(mp, 'seating');
  await mp.goto(`${ADMIN}/gatherings/${gid}/seating`, { waitUntil: 'domcontentloaded' });
  await mp.waitForSelector('[data-testid="seating"]', { timeout: 15000 });
  await mp.fill('#tb-n', '2');
  await mp.fill('#tb-s', '4');
  await mp.click('[data-testid="tables-add"]');
  check('two tables of four', await until(async () => (await mp.locator('[data-testid="seat-table"]').count()) === 2));
  const seating = async () => (await M.api(`/gatherings/${gid}/seating`)).json || {};
  const t1 = (await seating()).tables?.find((t) => /^Table 1$/.test(t.name));
  const pick = mp.locator('#ev-loose-h ~ ul select').first();
  await pick.selectOption(t1?.id || '');
  check('one party seated with the table picker', await until(async () => ((await seating()).places || []).some((p) => p.table_id === t1?.id)));
  await mp.click('[data-testid="seat-auto"]');
  check('"Seat everyone else": every live place has a table', await until(async () => {
    const live = ((await seating()).places || []).filter((p) => ['issued', 'checked_in'].includes(p.status));
    return live.length === 4 && live.every((p) => p.table_id);
  }), JSON.stringify(((await seating()).places || []).map((p) => [p.status, !!p.table_id])));
  check('seating says "Everyone has a seat."', await until(async () => /Everyone has a seat\./.test(await M.text('[data-testid="seating"]'))));
  check('seating at 390: no sideways scroll', (await overflowOf(mp)) <= 0, await overflowOf(mp));
  await mp.screenshot({ path: `${SHOTS}/03-seating-390.png`, fullPage: true });
  await mp.goto(`${ADMIN}/gatherings/${gid}/print/badges`, { waitUntil: 'domcontentloaded' });
  await mp.waitForSelector('[data-testid="print-badges"]', { timeout: 15000 });
  check('name badges: each name with its table', await until(async () => {
    const s = await M.text('[data-testid="print-badges"]');
    return /Pat/.test(s) && /Quinn/.test(s) && /Rio/.test(s) && /Table \d/.test(s);
  }), await M.text('[data-testid="print-badges"]'));
  check('badges at 390: no sideways scroll', (await overflowOf(mp)) <= 0, await overflowOf(mp));

  // ── 5. The buyer's page: the table and their own calendar link ──
  const rioMail = mailTo(`rio+${tag}@example.org`).find((m) => /\/t\/[A-Za-z0-9_-]{22}/.test(m.text || ''));
  const orderUrl = local(/https?:\/\/[^\s"<]+\/t\/[A-Za-z0-9_-]{22}/.exec(rioMail?.text || '')?.[0]);
  check('Rio’s ticket email has their page', !!rioMail, mailTo(`rio+${tag}@example.org`).length);
  await vp.goto(orderUrl, { waitUntil: 'load' });
  const ot = await vp.innerText('body');
  check('Rio’s page shows their table', /Table \d/.test(ot), /Table \d/.test(ot) ? '' : ot.slice(0, 300));
  const cal = await vp.locator('a[href$=".ics"]').filter({ hasText: 'Add to my calendar' }).first().getAttribute('href').catch(() => null);
  check('Rio’s page links their own calendar', !!cal, cal);
  const ics = cal ? await vp.evaluate(async (u) => { const r = await fetch(u); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; }, new URL(cal, vp.url()).href) : {};
  check('the calendar link serves the event', ics.status === 200 && /text\/calendar/.test(ics.type || '') && /SUMMARY:Spring supper/.test(ics.text || ''), `${ics.status} ${ics.type}`);
  check('Rio’s page at 320: no sideways scroll', (await overflowOf(vp)) <= 0, await overflowOf(vp));
  await vp.screenshot({ path: `${SHOTS}/04-order-320.png`, fullPage: true });

  // ── 6. The dashboard at 390 ──
  await mp.goto(`${ADMIN}/gatherings/${gid}/dashboard`, { waitUntil: 'domcontentloaded' });
  await mp.waitForSelector('[data-testid="dashboard"]', { timeout: 15000 });
  const dash = (await M.api(`/gatherings/${gid}/dashboard`)).json || {};
  check('API: the dashboard counts four places, none left', dash.places === 4 && dash.left === 0, JSON.stringify(dash).slice(0, 200));
  check('the dashboard shows "Places booked"', /Places booked/.test(await M.text('[data-testid="dashboard"]')));
  check('the dashboard at 390: no sideways scroll', (await overflowOf(mp)) <= 0, await overflowOf(mp));
  await mp.screenshot({ path: `${SHOTS}/05-dashboard-390.png`, fullPage: true });

  // ── 7. A house party's host, on a 320-wide phone ──
  const hp = await D.api('/actions/gathering.create', { title: 'Backyard evening', type: 'house_party', slug: 'backyard-evening', starts_at: soon(30), ends_at: soon(33), capacity: 12 });
  const hid = hp.json?.gathering?.id;
  const hostP = await D.api('/actions/person.create', { name: 'Hana Example', email: `hana+${tag}@example.org` });
  const hostId = hostP.json?.person?.id || hostP.json?.id;
  check('set-up: a house party with a host', hid && hostId && (await D.api('/actions/gathering.host.set', { gathering_id: hid, person_id: hostId })).status === 200, JSON.stringify(hostP.json).slice(0, 200));
  const sent = await D.api('/actions/gathering.host.send', { gathering_id: hid });
  check('the host’s link is made and emailed', sent.status === 200 && sent.json?.emailed === true && /\/h\/[A-Za-z0-9_-]{22}$/.test(sent.json?.url || ''), JSON.stringify(sent.json));
  const hostUrl = local(sent.json?.url);
  await vp.goto(hostUrl, { waitUntil: 'load' });
  check('the host’s page: "Your guest list"', /Your guest list/.test(await vp.innerText('body')));
  await vp.fill('#host-name', 'Ola Friend');
  await vp.selectOption('#host-places', '2');
  await vp.locator('form:has(input[name="do"][value="add"]) button[type="submit"]').click();
  await vp.waitForURL(/done=added/, { timeout: 15000 });
  const hostText = await vp.innerText('body');
  check('the host adds a guest: "Added." and on the list', /Added\./.test(hostText) && /Ola Friend/.test(hostText), /Ola Friend/.test(hostText) ? '' : hostText.slice(0, 300));
  check('API: two places for Ola', (await D.api(`/gatherings/${hid}/attendees`)).json?.attendees?.filter((a) => a.status === 'issued').length === 2);
  check('the host’s page at 320: no sideways scroll', (await overflowOf(vp)) <= 0, await overflowOf(vp));
  await vp.screenshot({ path: `${SHOTS}/06-host-320.png`, fullPage: true });

  // ── 8. Off: the links and the dashboard are gone ──
  check('off', (await D.api('/actions/workspace.gatherings', { on: false })).status === 200);
  check('off: the host’s link is gone', (await vp.goto(hostUrl)).status() === 404);
  check('off: the dashboard answers 404', (await D.api(`/gatherings/${gid}/dashboard`)).status === 404);
  check('off: the calendar link is gone', cal ? (await vp.goto(new URL(cal, BASE).href)).status() === 404 : false);
  await small.close();
  await mob.close();

  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('the journey ran to its end', false, e.stack || e.message);
} finally {
  await browser.close();
  await new Promise((r) => { if (server.exitCode !== null) { r(); return; } server.removeAllListeners('exit'); server.once('exit', r); server.kill('SIGTERM'); });
}
writeFileSync(`${SHOTS}/server.log`, serverLog.join(''));
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
