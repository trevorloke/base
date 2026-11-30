// The version line at the foot of every screen, in a browser (FINEPRINT 10).
// Three servers, each holding this checkout's own release notes and a
// commit: one as a client's production, one as staging with a change in no
// note yet, one as staging with none. The unreleased files come from a
// folder of the suite's own (server/test/fineprint-fixture.mjs), which the
// production server is handed too, to show a client never lists them.
//   1. As production, signed out: the sign-in page's foot says
//      "base.win · Version <name> (<commit>) · Updated <date> · What
//      changed"; the link, by its full name, opens that release's note with
//      no sign-in; /whats-new/next goes to the list and nothing unreleased
//      is anywhere.
//   2. Signed in: one line at 1280 px, the last thing on the screen and not
//      fixed to it; at 390 px it wraps between parts with no sideways
//      scroll (nor at 320 px), no row starts with a dot, and it ends above
//      the tab bar; none on the map; the account menu has it.
//   3. As staging with one unreleased file: "Not yet released", and
//      Upcoming changes lists it. With none: the version and its release
//      day, and /whats-new/next goes to the list.
//   4. With no signal after one visit: the line and the note still show;
//      with nothing kept, "base.win · What changed" and the list; what
//      another build kept is not shown.
//   5. The link's name, 12 px or more, a 24 px tap height, 4.5:1 contrast
//      in light and dark, hidden in print.
//   6. The campaign's website (/site/) and a newsletter hold none of it.
//   7. The base.win front page (apps/front, a static file): at base.win its
//      footer says "Version <name> · Updated <date> · What changed", with no
//      commit; anywhere else (the preview) "Preview · … · Release day …";
//      the link opens that release on the page's own whats-new.html; no
//      sideways scroll on a phone.
//
//   npm run build  then  PORT=5700 SHOTS=/tmp/fineprint node e2e-fineprint.mjs
// Ports: PORT production, PORT + 1 staging (ahead), PORT + 2 staging (a
// candidate), PORT + 3 the stand-in for the email sender, PORT + 4 the front
// page's files (asked for as base.win too: the browser is told that name is
// this machine). Made-up people only.
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bothNames } from './shared/old-names.js';
import { dateWords, idLabel } from './shared/version.js';
import { startFakeMail } from './server/test/fake-mail.js';

const PORT = Number(process.env.PORT) || 5700;
const PROD = `http://127.0.0.1:${PORT}`;
const AHEAD = `http://127.0.0.1:${PORT + 1}`;
const CAND = `http://127.0.0.1:${PORT + 2}`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-fineprint';
const ROOT = fileURLToPath(new URL('.', import.meta.url));
rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(`${SHOTS}/next`, { recursive: true });
mkdirSync(`${SHOTS}/none`, { recursive: true });

const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// What this checkout's notes say: the suite expects the newest, whichever it is.
const NOTES = JSON.parse(readFileSync(`${ROOT}shared/whatsnew.json`, 'utf8'));
const NEWEST = NOTES.releases[0];
const LABEL = idLabel(NEWEST.id);
const DAY = dateWords(NEWEST.release);
const SHA = 'abc1234def5678901234567890abcdef12345678';
const COMMIT = SHA.slice(0, 7);
const UNRELEASED = 'The volunteer calendar shows shifts you can sign up for.';
writeFileSync(`${SHOTS}/next/calendar.json`, JSON.stringify([{ kind: 'fix', text: UNRELEASED }]));

const fake = await startFakeMail({ provider: 'resend', port: PORT + 3 });
const servers = [];
const start = (port, settings) => new Promise((resolve, reject) => {
  const env = {
    ...process.env, PORT: String(port), BASE_DATA: 'memory', BASE_JOBS: 'off', BASE_OPEN_SIGNUP: '1', BASE_BRAND: 'base',
    GEOCODER: 'off', GEOCODE_ON_SAVE: 'off', RENDER_GIT_COMMIT: SHA, ...settings,
  };
  for (const k of ['BASE_DEMO_EMAIL', 'BASE_SAMPLE', 'BASE_PUBLIC_URL', 'BASE_PATH', 'DATABASE_URL', 'NODE_ENV', 'RENDER'].flatMap(bothNames)) if (!(k in settings)) delete env[k];
  const p = spawn(process.execPath, ['--import', './server/test/fineprint-fixture.mjs', 'server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(p);
  let log = '';
  p.stdout.on('data', (d) => { log += d; });
  p.stderr.on('data', (d) => { log += d; });
  const t = setTimeout(() => reject(new Error(`the server on :${port} did not start: ${log.slice(-400)}`)), 90_000);
  const look = setInterval(() => { if (/base\.win on :/.test(log)) { clearInterval(look); clearTimeout(t); resolve(); } }, 100);
});
process.on('exit', () => { for (const p of servers) { try { p.kill('SIGKILL'); } catch { /* gone */ } } });

await start(PORT, {
  BASE_ENV: 'production', FINEPRINT_NEXT_DIR: `${SHOTS}/next`, BASE_PUBLIC_URL: PROD,
  RESEND_API_KEY: 're_e2e_fineprint', RESEND_API_BASE: fake.url, MAIL_FROM: 'Sample Campaign <team@example.org>',
});
await start(PORT + 1, { BASE_ENV: 'staging', FINEPRINT_NEXT_DIR: `${SHOTS}/next` });
await start(PORT + 2, { BASE_ENV: 'staging', FINEPRINT_NEXT_DIR: `${SHOTS}/none` });

// The front page's two files, as a static host serves them.
const FRONT_TYPES = { '/': 'index.html', '/index.html': 'index.html', '/whats-new.html': 'whats-new.html' };
const front = createServer((req, res) => {
  const file = FRONT_TYPES[new URL(req.url, 'http://x').pathname];
  if (!file) { res.writeHead(404).end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(readFileSync(`${ROOT}apps/front/${file}`));
});
await new Promise((resolve) => front.listen(PORT + 4, '127.0.0.1', resolve));
const FRONT_PREVIEW = `http://127.0.0.1:${PORT + 4}`;
const FRONT_LIVE = `http://base.win:${PORT + 4}`;

const browser = await launchChromium({ args: ['--host-resolver-rules=MAP base.win 127.0.0.1'] });
const errors = [];
const TZ = 'America/Vancouver';
const open = async ({ width = 1280, height = 800, phone = false, dark = false, label = 'page' } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, timezoneId: TZ, colorScheme: dark ? 'dark' : 'light', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  return { ctx, page };
};
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
// The line as a person reads it: its parts, a dot between.
const lineOf = (page, within = 'body') => page.evaluate((sel) => {
  const el = document.querySelector(`${sel} .fineprint`);
  if (!el) return null;
  return [...el.querySelectorAll('.fp-part')].map((p) => p.textContent.replace(/^·/, '').replace(/\s+/g, ' ').trim()).join(' · ');
}, within);
const waitLine = async (page, within, want) => {
  const end = Date.now() + 15_000;
  let got = null;
  while (Date.now() < end) {
    got = await lineOf(page, within).catch(() => null);
    if (got === want) return got;
    await sleep(150);
  }
  return got;
};
// Where its parts sit: rows, sideways scroll, dots, the tab bar.
const layout = (page, within = 'body') => page.evaluate((sel) => {
  const el = document.querySelector(`${sel} .fineprint`);
  if (!el) return null;
  const box = el.getBoundingClientRect();
  const parts = [...el.querySelectorAll('.fp-part')].map((p) => {
    const r = p.getBoundingClientRect();
    const dot = p.querySelector('.fp-dot')?.getBoundingClientRect() || null;
    return { top: Math.round(r.top), height: r.height, right: r.right, dotRight: dot ? dot.right : null, dotLeft: dot ? dot.left : null, hidden: p.querySelector('.fp-dot')?.getAttribute('aria-hidden') };
  });
  const rows = [...new Set(parts.map((p) => p.top))];
  const firstOfRow = rows.map((top) => parts.find((p) => p.top === top));
  const tabbar = document.querySelector('nav.tabbar');
  const tab = tabbar && getComputedStyle(tabbar).display !== 'none' ? tabbar.getBoundingClientRect() : null;
  const link = el.querySelector('a.fp-link')?.getBoundingClientRect() || null;
  const st = getComputedStyle(el);
  return {
    rows: rows.length,
    oneRowEach: parts.every((p) => p.height <= 26),
    inside: parts.every((p) => p.right <= box.right + 0.5),
    // A row's first part: its dot is in the clipped margin, left of the line's box.
    rowsStartClean: firstOfRow.every((p) => p.dotRight === null || p.dotRight <= box.left + 0.5),
    dotsHidden: parts.every((p) => p.hidden === null || p.hidden === 'true' || p.hidden === undefined),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    bottom: box.bottom, tabTop: tab ? tab.top : null,
    position: st.position, fontSize: parseFloat(st.fontSize), linkHeight: link ? link.height : null,
    lastInMain: el.parentElement?.tagName === 'MAIN' && el.parentElement.lastElementChild === el,
  };
}, within);
const toBottom = (page) => page.evaluate(() => { (document.scrollingElement || document.documentElement).scrollTo(0, 1e6); });
// Contrast of the line's words on what is behind them (WCAG).
const contrast = (page, within = 'body') => page.evaluate((sel) => {
  const el = document.querySelector(`${sel} .fineprint`);
  const rgb = (s) => { const m = /rgba?\(([^)]+)\)/.exec(s); const [r, g, b, a = '1'] = m[1].split(/[,\s/]+/).filter(Boolean); return { r: +r, g: +g, b: +b, a: +a }; };
  const lum = ({ r, g, b }) => { const f = (c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  let bg = null;
  for (let n = el; n && !bg; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.a > 0.99) bg = c; }
  bg ||= rgb(getComputedStyle(document.documentElement).backgroundColor);
  if (!(bg.a > 0.99)) bg = getComputedStyle(document.documentElement).colorScheme.includes('dark') ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
  const out = {};
  for (const [name, node] of [['words', el], ['link', el.querySelector('a.fp-link') || el]]) {
    const fg = rgb(getComputedStyle(node).color);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    out[name] = Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  }
  return out;
}, within);
const signUp = async (page, base) => {
  await page.goto(`${base}/login`);
  return page.evaluate(async () => {
    const res = await fetch('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Avery Chen', email: `avery+${Math.random().toString(36).slice(2, 8)}@example.org`, password: 'northshore2026', workspaceName: 'Sample Campaign', jurisdiction: 'bc-municipal' }) });
    return res.status;
  });
};
const todayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const pathOf = (page) => new URL(page.url()).pathname;

const RELEASED = `base.win · Version ${LABEL} (${COMMIT}) · Updated ${DAY} · What changed`;

try {
  // ── 1. As production, signed out ──
  const { ctx: outCtx, page: out } = await open({ label: 'signed out' });
  await out.goto(`${PROD}/login`);
  await out.getByRole('heading', { name: 'Sign in' }).waitFor();
  const first = await waitLine(out, '.auth-foot', RELEASED);
  check('production, the sign-in page: the released line', first === RELEASED, first);
  check('the “base.win” in the card’s foot is still its .brand', await out.locator('.auth-foot .brand').innerText() === 'base.win');
  check('the date is a <time> with the date alone', await out.locator('.auth-foot time').getAttribute('datetime') === NEWEST.release);
  const api = await out.evaluate(async () => { const r = await fetch('/api/version'); return { cache: r.headers.get('cache-control'), body: await r.json() }; });
  check('/api/version on production: released, not kept, and no “upcoming”', api.body.state === 'released' && api.body.env === 'production' && !('upcoming' in api.body) && api.cache === 'no-store', JSON.stringify(api));
  await shot(out, '1-signin-production');
  const link = out.getByRole('link', { name: `What changed in version ${LABEL}`, exact: true });
  check('the link’s full name is “What changed in version …”, its words “What changed”', await link.count() === 1 && (await link.innerText()).trim() === 'What changed');
  await link.click();
  await out.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('the link opens that release’s note, with no sign-in', pathOf(out) === `/whats-new/${NEWEST.id}` && await out.locator(`article[data-release="${NEWEST.id}"]`).count() === 1);
  const noteText = (await out.locator('.auth-page').innerText()).replace(/\s+/g, ' ');
  check('the note says every item, under Fixed, Changed and New', NEWEST.items.every((it) => noteText.includes(it.text))
    && ['fix', 'change', 'new'].every((k) => !NEWEST.items.some((it) => it.kind === k) || noteText.includes({ fix: 'Fixed', change: 'Changed', new: 'New' }[k])), noteText.slice(0, 200));
  check('and what is next, when the note says', !(NEWEST.next || []).length || (noteText.includes('Next week:') && NEWEST.next.every((n) => noteText.includes(n.text))));
  check('the note’s own page carries the line too', await lineOf(out, '.auth-foot') === RELEASED);
  await shot(out, '1-note-production');
  await out.goto(`${PROD}/whats-new`);
  await out.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('/whats-new lists the releases this build holds, newest first', JSON.stringify(await out.locator('article[data-release]').evaluateAll((els) => els.map((e) => e.dataset.release))) === JSON.stringify(NOTES.releases.map((r) => r.id)));
  await out.goto(`${PROD}/whats-new/next`);
  await out.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  await sleep(400);
  check('production: /whats-new/next goes to the list, and nothing unreleased is on it', pathOf(out) === '/whats-new' && !(await out.locator('body').innerText()).includes(UNRELEASED));
  await out.goto(`${PROD}/whats-new/no-such-release`);
  await out.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('a release that is none shows the list', pathOf(out) === '/whats-new');
  await out.goto(`${PROD}/admin/whats-new/${NEWEST.id}`);
  await out.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('the desk’s address answers it too, signed out', pathOf(out) === `/admin/whats-new/${NEWEST.id}`);

  // ── 5 (on the card). The words: size, tap height, contrast, print ──
  await out.goto(`${PROD}/login`);
  await waitLine(out, '.auth-foot', RELEASED);
  const cardLook = await layout(out, '.auth-foot');
  const cardContrast = await contrast(out, '.auth-foot');
  check('on the card: 12 px or more, the link 24 px tall or more', cardLook.fontSize >= 12 && cardLook.linkHeight >= 24, JSON.stringify(cardLook));
  check('on the card: 4.5:1 or better, words and link', cardContrast.words >= 4.5 && cardContrast.link >= 4.5, JSON.stringify(cardContrast));
  check('the link is underlined', /underline/.test(await out.locator('.auth-foot a.fp-link').evaluate((a) => getComputedStyle(a).textDecorationLine)));
  await out.emulateMedia({ media: 'print' });
  check('in print the line is not there', await out.locator('.auth-foot .fineprint').evaluate((el) => getComputedStyle(el).display) === 'none');
  await out.emulateMedia({ media: 'screen' });
  await outCtx.close();

  // ── 2. Signed in: the desk at 1280, a phone at 390 and 320 ──
  const { ctx: deskCtx, page: desk } = await open({ label: 'desk' });
  check('a manager signs up on the production server', [200, 201].includes(await signUp(desk, PROD)));
  await desk.goto(`${PROD}/admin/people`);
  await desk.getByRole('navigation', { name: 'Main', exact: true }).waitFor();
  const deskLine = await waitLine(desk, 'main', RELEASED);
  check('the desk at 1280 px: the same line at the end of the screen', deskLine === RELEASED, deskLine);
  const d = await layout(desk, 'main');
  check('one line at 1280 px', d.rows === 1 && d.oneRowEach, JSON.stringify(d));
  check('the last thing in <main>, and not fixed to the screen', d.lastInMain && d.position !== 'fixed' && d.position !== 'sticky', d.position);
  check('no sideways scroll at 1280 px', d.overflow <= 0, d.overflow);
  check('the dots are not read out', d.dotsHidden);
  const deskContrast = await contrast(desk, 'main');
  check('on the desk’s page: 4.5:1 or better', deskContrast.words >= 4.5 && deskContrast.link >= 4.5, JSON.stringify(deskContrast));
  check('it is not a live region', await desk.locator('main .fineprint').evaluate((el) => !el.closest('[aria-live], [role=status], [role=alert]')));
  await toBottom(desk);
  await desk.screenshot({ path: `${SHOTS}/2-desk-1280.png` });
  await desk.emulateMedia({ media: 'print' });
  check('a printed screen has no line', await desk.locator('main .fineprint').evaluate((el) => getComputedStyle(el).display) === 'none');
  await desk.emulateMedia({ media: 'screen' });
  // The link from a signed-in screen, and Back to it.
  await desk.getByRole('main').getByRole('link', { name: `What changed in version ${LABEL}`, exact: true }).click();
  await desk.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('from the desk the link opens the note under /admin', pathOf(desk) === `/admin/whats-new/${NEWEST.id}`);
  await desk.getByRole('link', { name: 'Back', exact: true }).click();
  await desk.getByRole('navigation', { name: 'Main', exact: true }).waitFor();
  check('Back returns to the screen it was opened from', pathOf(desk) === '/admin/people');
  // The map fills its screen: no line there, but the account menu has it.
  await desk.goto(`${PROD}/admin/map`);
  await desk.locator('main.page--map').waitFor();
  await sleep(800);
  check('no line on the map', await desk.locator('main .fineprint').count() === 0);
  await desk.getByRole('button', { name: /^Account/ }).click();
  const menuLine = await waitLine(desk, '.acct-panel', RELEASED);
  check('the account menu’s last row is the line', menuLine === RELEASED && await desk.locator('.acct-panel > :last-child .fineprint').count() === 1, menuLine);
  check('with its link', await desk.locator('.acct-panel').getByRole('link', { name: `What changed in version ${LABEL}`, exact: true }).isVisible());
  await desk.screenshot({ path: `${SHOTS}/2-map-menu.png` });
  // Dark.
  const { ctx: darkCtx, page: dark } = await open({ dark: true, label: 'dark' });
  await darkCtx.addCookies(await deskCtx.cookies());
  await dark.goto(`${PROD}/admin/people`);
  await waitLine(dark, 'main', RELEASED);
  const darkContrast = await contrast(dark, 'main');
  check('dark: 4.5:1 or better', darkContrast.words >= 4.5 && darkContrast.link >= 4.5, JSON.stringify(darkContrast));
  await darkCtx.close();

  const { ctx: phoneCtx, page: phone } = await open({ width: 390, height: 844, phone: true, label: 'phone' });
  await phoneCtx.addCookies(await deskCtx.cookies());
  await phone.goto(`${PROD}/shifts`);
  await phone.locator('nav.tabbar').waitFor();
  const phoneLine = await waitLine(phone, 'main', RELEASED);
  check('a phone at 390 px: the same words', phoneLine === RELEASED, phoneLine);
  await toBottom(phone);
  await sleep(200);
  const p = await layout(phone, 'main');
  check('it wraps between parts, never inside one', p.rows >= 2 && p.oneRowEach && p.inside, JSON.stringify(p));
  check('no row starts with a dot', p.rowsStartClean);
  check('no sideways scroll at 390 px', p.overflow <= 0, p.overflow);
  check('it ends above the tab bar', p.tabTop !== null && p.bottom <= p.tabTop, `${p.bottom} / ${p.tabTop}`);
  check('on a phone: 12 px or more, the link 24 px tall or more', p.fontSize >= 12 && p.linkHeight >= 24);
  await phone.screenshot({ path: `${SHOTS}/2-phone-390.png` });
  await phone.goto(`${PROD}/`);
  await phone.locator('nav.tabbar').waitFor();
  await waitLine(phone, 'main', RELEASED);
  await toBottom(phone);
  await sleep(200);
  const home = await layout(phone, 'main');
  check('Today on a phone: above the tab bar, no sideways scroll', home.bottom <= home.tabTop && home.overflow <= 0, JSON.stringify(home));
  await phone.setViewportSize({ width: 320, height: 640 });
  await sleep(300);
  await toBottom(phone);
  const narrow = await layout(phone, 'main');
  check('no sideways scroll at 320 px, and still no part cut', narrow.overflow <= 0 && narrow.inside && narrow.oneRowEach, JSON.stringify(narrow));
  await phone.goto(`${PROD}/map`);
  await phone.locator('main.page--map').waitFor();
  await sleep(600);
  check('a phone’s map has no line either', await phone.locator('main .fineprint').count() === 0);
  await phoneCtx.close();

  // ── 6. The website and an email hold none of it ──
  const site = await desk.evaluate(async () => { const r = await fetch('/site/'); return { status: r.status, text: await r.text() }; });
  const SIGNS = [/whats-new/i, /fineprint/i, /What changed/i, /Version 20\d\d/, /Not yet released/i, new RegExp(COMMIT), new RegExp(NEWEST.id)];
  check('the campaign’s website holds none of it', site.status === 200 && SIGNS.every((re) => !re.test(site.text)), `${site.status} ${SIGNS.filter((re) => re.test(site.text)).join(' ')}`);
  const { ctx: siteCtx, page: sitePage } = await open({ label: 'site' });
  await sitePage.goto(`${PROD}/site/`);
  await sitePage.waitForLoadState('networkidle');
  check('and its page draws no line', await sitePage.locator('.fineprint, .fp-link, a[href*="whats-new"]').count() === 0 && !/What changed/.test(await sitePage.locator('body').innerText()));
  await siteCtx.close();
  const mailed = await desk.evaluate(async () => {
    const act = async (name, input) => { const r = await fetch(`/api/actions/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }); return { status: r.status, json: await r.json().catch(() => null) }; };
    const sub = await act('subscription.add', { email: 'ana.reader@example.org', name: 'Ana Example' });
    const sent = await act('blast.send', { kind: 'newsletter', subject: 'Hello', body: 'Words for everyone.' });
    return { sub: sub.status, sent: sent.status, counts: sent.json?.counts };
  });
  for (let i = 0; i < 40 && !fake.sent.length; i += 1) await sleep(250);
  const letter = fake.sent.find((m) => m.to === 'ana.reader@example.org');
  const letterText = JSON.stringify(letter?.body || '');
  check('a newsletter is sent', Boolean(letter), JSON.stringify(mailed));
  check('and holds none of it', Boolean(letter) && letterText.length > 40 && SIGNS.every((re) => !re.test(letterText)), SIGNS.filter((re) => re.test(letterText)).join(' '));
  await deskCtx.close();

  // ── 3. As staging ──
  const { ctx: stCtx, page: st } = await open({ label: 'staging' });
  await st.goto(`${AHEAD}/login`);
  await st.getByRole('heading', { name: 'Sign in' }).waitFor();
  const started = (await (await fetch(`${AHEAD}/api/health`)).json()).startedAt;
  const AHEAD_LINE = `base.win · Staging · Build ${COMMIT} · Not yet released · On staging since ${dateWords(started)} · Upcoming changes`;
  const aheadLine = await waitLine(st, '.auth-foot', AHEAD_LINE);
  check('staging with a change in no note yet: “Not yet released”', aheadLine === AHEAD_LINE, aheadLine);
  check('it names no version', !/Version/.test(aheadLine || ''));
  await shot(st, '3-signin-staging-ahead');
  await st.getByRole('link', { name: 'Upcoming changes, not yet released', exact: true }).click();
  await st.getByRole('heading', { name: 'Upcoming changes', level: 1 }).waitFor();
  const upText = (await st.locator('.auth-page').innerText()).replace(/\s+/g, ' ');
  check('Upcoming changes lists the unreleased file, under Fixed', pathOf(st) === '/whats-new/next' && upText.includes(UNRELEASED) && upText.includes('Fixed') && /Not yet released/.test(upText), upText.slice(0, 200));
  await shot(st, '3-upcoming-staging');
  await st.getByRole('link', { name: 'Released versions', exact: true }).click();
  await st.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('and links on to the released versions', pathOf(st) === '/whats-new' && await st.locator(`article[data-release="${NEWEST.id}"]`).count() === 1);
  // Signed in on staging, a phone.
  const { ctx: stPhoneCtx, page: stPhone } = await open({ width: 390, height: 844, phone: true, label: 'staging phone' });
  check('a manager signs up on staging', [200, 201].includes(await signUp(stPhone, AHEAD)));
  await stPhone.goto(`${AHEAD}/shifts`);
  await stPhone.locator('nav.tabbar').waitFor();
  check('staging, a phone, signed in: the same line', await waitLine(stPhone, 'main', AHEAD_LINE) === AHEAD_LINE);
  await toBottom(stPhone);
  await sleep(200);
  const sp = await layout(stPhone, 'main');
  check('six parts at 390 px: wrapped, nothing cut, no sideways scroll, above the tab bar', sp.rows >= 2 && sp.oneRowEach && sp.inside && sp.rowsStartClean && sp.overflow <= 0 && sp.bottom <= sp.tabTop, JSON.stringify(sp));
  await stPhone.screenshot({ path: `${SHOTS}/3-phone-staging-390.png` });
  await stPhone.setViewportSize({ width: 320, height: 640 });
  await sleep(300);
  const sn = await layout(stPhone, 'main');
  check('and at 320 px', sn.overflow <= 0 && sn.inside && sn.oneRowEach, JSON.stringify(sn));
  await stPhoneCtx.close();
  // A candidate: nothing unreleased.
  await st.goto(`${CAND}/login`);
  await st.getByRole('heading', { name: 'Sign in' }).waitFor();
  const due = todayIn(TZ) < NEWEST.release;
  const CAND_LINE = `base.win · Staging · Version ${LABEL} (${COMMIT}) · ${due ? 'Not yet released: release day' : 'Release day'} ${DAY} · What changed`;
  const candLine = await waitLine(st, '.auth-foot', CAND_LINE);
  check(`staging with nothing unreleased: the version and its release day${due ? ', not yet reached' : ''}`, candLine === CAND_LINE, candLine);
  check('it never says “Updated”: whether Promote has run is not known here', !/Updated/.test(candLine || ''));
  await shot(st, '3-signin-staging-candidate');
  await st.goto(`${CAND}/whats-new/next`);
  await st.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('with nothing upcoming, /whats-new/next goes to the list', pathOf(st) === '/whats-new');
  // Its longest part, in the narrow account menu on the map: nothing cut.
  check('a manager signs up on the candidate', [200, 201].includes(await signUp(st, CAND)));
  await st.goto(`${CAND}/admin/map`);
  await st.locator('main.page--map').waitFor();
  await st.getByRole('button', { name: /^Account/ }).click();
  const candMenu = await waitLine(st, '.acct-panel', CAND_LINE);
  const cm = await layout(st, '.acct-panel');
  const menuFits = await st.locator('.acct-panel .fineprint').evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && [...el.querySelectorAll('.fp-part')].every((p) => p.scrollWidth <= p.clientWidth + 1));
  check('in the account menu the longest line is whole: no part cut', candMenu === CAND_LINE && cm.inside && menuFits, JSON.stringify({ candMenu, inside: cm.inside, menuFits }));
  await st.screenshot({ path: `${SHOTS}/3-candidate-map-menu.png` });
  await stCtx.close();

  // ── 4. No signal, after one visit ──
  const { ctx: offCtx, page: off } = await open({ label: 'no signal' });
  await off.goto(`${PROD}/login`);
  await waitLine(off, '.auth-foot', RELEASED);
  // The service worker takes the page and keeps every file of the build.
  await off.evaluate(() => navigator.serviceWorker.ready);
  const kept = async () => off.evaluate(async () => {
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) if (/\/assets\/WhatsNewPage-[^/]+\.js$/.test(new URL(req.url).pathname)) return true;
    }
    return false;
  });
  for (let i = 0; i < 80 && !(await kept()); i += 1) await sleep(250);
  check('the service worker keeps the note’s own file with the build', await kept());
  await off.reload();
  await off.evaluate(() => navigator.serviceWorker.ready);
  check('the page is the service worker’s', await off.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  await offCtx.setOffline(true);
  await off.reload({ waitUntil: 'domcontentloaded' });
  await off.getByRole('heading', { name: 'Sign in' }).waitFor();
  const offLine = await waitLine(off, '.auth-foot', RELEASED);
  check('with no signal the line still says the version', offLine === RELEASED, offLine);
  await off.getByRole('link', { name: `What changed in version ${LABEL}`, exact: true }).click();
  await off.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('and the note still opens', (await off.locator('.auth-page').innerText()).includes(NEWEST.items[0].text));
  await shot(off, '4-note-no-signal');
  // What another build kept is not this build's.
  const otherKept = await off.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith('version:v1'));
    const mine = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ build: 'index-another.js', v: { ...mine.v, release: { id: '2020-01-03', date: '2020-01-03', fix: 0 } } }));
    return { key, build: mine.build };
  });
  await off.goto(`${PROD}/login`, { waitUntil: 'domcontentloaded' });
  await off.getByRole('heading', { name: 'Sign in' }).waitFor();
  const NOTHING = 'base.win · What changed';
  const nothing = await waitLine(off, '.auth-foot', NOTHING);
  check('an answer kept by another build is not shown: “base.win · What changed”', nothing === NOTHING && /^index-.+\.js$/.test(otherKept.build || ''), `${nothing} (${otherKept.build})`);
  await off.getByRole('link', { name: 'What changed in each version', exact: true }).click();
  await off.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('with nothing kept, the link opens the list from the build', pathOf(off) === '/whats-new' && await off.locator(`article[data-release="${NEWEST.id}"]`).count() === 1);
  await off.goto(`${PROD}/whats-new/next`, { waitUntil: 'domcontentloaded' });
  await off.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  check('and /whats-new/next, with no signal and nothing kept, is the list', pathOf(off) === '/whats-new');
  await offCtx.setOffline(false);
  await off.goto(`${PROD}/login`);
  check('back with signal, the line is this build’s again', await waitLine(off, '.auth-foot', RELEASED) === RELEASED);
  await offCtx.close();

  // ── 7. The base.win front page ──
  const { ctx: frontCtx, page: fp } = await open({ label: 'front page' });
  // The demo's frame is staging's: not asked for here.
  await frontCtx.route(/staging\.base\.win/, (route) => route.abort());
  const frontLine = () => fp.locator('footer .version').evaluate((el) => el.textContent.replace(/\s+/g, ' ').trim());
  await fp.goto(`${FRONT_LIVE}/`, { waitUntil: 'domcontentloaded' });
  const LIVE = `Version ${LABEL} · Updated ${DAY} · What changed`;
  check('the front page at base.win: the version, its date and the link, with no commit', await frontLine() === LIVE, await frontLine());
  const fl = await fp.locator('footer .version').evaluate((el) => {
    const a = el.querySelector('a');
    return { size: parseFloat(getComputedStyle(el).fontSize), link: a.getBoundingClientRect().height, name: a.getAttribute('aria-label'), underline: getComputedStyle(a).textDecorationLine, time: el.querySelector('time').getAttribute('datetime') };
  });
  check('12 px or more, the link 24 px tall, underlined, named in full', fl.size >= 12 && fl.link >= 24 && /underline/.test(fl.underline) && fl.name === `What changed in version ${LABEL}` && fl.time === NEWEST.release, JSON.stringify(fl));
  const frontContrast = await fp.evaluate(() => {
    const el = document.querySelector('footer .version');
    const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = ([r, g, b]) => { const f = (c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(rgb(getComputedStyle(document.body).backgroundColor))].sort((x, y) => y - x);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  });
  check('4.5:1 or better on the front page', frontContrast >= 4.5, frontContrast);
  await fp.locator('footer').screenshot({ path: `${SHOTS}/7-front-footer.png` });
  await fp.getByRole('link', { name: `What changed in version ${LABEL}`, exact: true }).click();
  await fp.getByRole('heading', { name: 'What changed', level: 1 }).waitFor();
  const publicText = (await fp.locator(`article[id="${NEWEST.id}"]`).innerText()).replace(/\s+/g, ' ');
  check('the link opens that release on the public What changed page', new URL(fp.url()).pathname === '/whats-new.html' && new URL(fp.url()).hash === `#${NEWEST.id}` && NEWEST.items.every((it) => publicText.includes(it.text)), publicText.slice(0, 160));
  await shot(fp, '7-front-whats-new');
  await fp.goto(`${FRONT_PREVIEW}/`, { waitUntil: 'domcontentloaded' });
  const PREVIEW = `Preview · Version ${LABEL} · Release day ${DAY} · What changed`;
  check('anywhere else (the preview): “Preview”, and its release day', await frontLine() === PREVIEW, await frontLine());
  await fp.setViewportSize({ width: 390, height: 844 });
  await sleep(200);
  check('the front page on a phone: no sideways scroll', await fp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await fp.goto(`${FRONT_PREVIEW}/whats-new.html`, { waitUntil: 'domcontentloaded' });
  check('nor on its What changed page', await fp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await fp.emulateMedia({ media: 'print' });
  await fp.goto(`${FRONT_PREVIEW}/`, { waitUntil: 'domcontentloaded' });
  check('the front page’s line is not printed', await fp.locator('footer .version').evaluate((el) => getComputedStyle(el).display) === 'none');
  await frontCtx.close();

  check('no page error on any screen', errors.length === 0, errors.join(' | '));
} catch (err) {
  check(`the suite ran to its end (${err.message.split('\n')[0]})`, false);
} finally {
  await browser.close().catch(() => {});
  await fake.close().catch(() => {});
  front.close();
  for (const p of servers) p.kill('SIGTERM');
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
