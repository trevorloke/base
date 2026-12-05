// base.win support's way in from the control centre — browser check. Two
// fresh in-memory servers, as on Render, each at its own origin and holding
// the control centre's test key (server/test/entry-vector.json):
//   A  PORT     at its root, production;
//   B  PORT+2   a client's path (BASE_PATH=/x), production — its own
//               address works at the root; its /x path is what the base.win
//               door hands on, and entry is refused there.
// Tokens are signed here as the control centre signs them
// (server/test/entry-sign.js). The walk:
//   1. A fresh server with the key: sign-up says it is set up from the
//      control centre; a first manager is made with sign-up opened for
//      that one request (as BASE_OPEN_SIGNUP=1 would). Made on
//      production, the campaign requires two-step sign-in of its desk
//      (lib/setup.js): the manager sets it up first, and gives a code at
//      each sign-in after. base.win support's visits never ask for one.
//   2. /admin/enter#t=… on a campaign with a manager of its own and no
//      visit approved: the Enter page asks why; the reason is sent; the
//      address drops #t.
//   3. The manager: Today says support asks; Settings → Members lists the
//      question with its reason; Approve for 2 hours.
//   4. Enter again → Today with the banner. Settings → Members as support:
//      the chip, nothing to approve or end; an invite refused on a visit.
//   5. Sign out from the banner → Sign in.
//   6. In again on the same visit; the manager ends it: support is signed
//      out on its next request; a new token asks again.
//   7. Asked and approved again; Today: "base.win support signed in";
//      History: "(via base.win)".
//   8. B (a fresh server; its first entry makes the campaign, with no
//      manager of its own yet) at its root, with an invite token: lands on
//      Members with the invite. The same kind of token under /x is refused.
//   9. A token for A is refused by B (another address).
//  10. The operator's email on a member account the campaign made (its own
//      password): refused, nothing opens. base.win support made a
//      volunteer by a manager: the volunteer line.
// Screens at 1440×900 and 390×844: no sideways scroll at 390 px, and the
// banner's, Enter's and the visits' controls 48 px or more.
//
//   npm run build  then  PORT=5630 SHOTS=/tmp/entry node e2e-entry.mjs
//   (A on PORT, its test controls on PORT+1, B on PORT+2)
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { signEntry } from './server/test/entry-sign.js';
import { bothNames } from './shared/old-names.js';
import { base32Decode, hotp, totpStep } from './server/lib/twostep.js';

const V = JSON.parse(readFileSync(new URL('./server/test/entry-vector.json', import.meta.url), 'utf8'));
const PORT = Number(process.env.PORT) || 5630;
const CONTROL = PORT + 1;
const A = `http://127.0.0.1:${PORT}`;
const B = `http://127.0.0.1:${PORT + 2}`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-entry';
mkdirSync(SHOTS, { recursive: true });
const PASSWORD = 'first-password-2026';
const OP = { id: '7b1f3c2e-0000-4000-8000-000000000001', email: 'owner@example.org' };
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A's test controls (its settings, changed while it runs), loaded into it.
const STUB = `${SHOTS}/entry-stub.mjs`;
writeFileSync(STUB, `
import { createServer } from 'node:http';
// The fixtures here are Imagine Surrey's, so the server runs as its production
// does (render.yaml sets this brand); a brand set by hand is left as set.
if (${JSON.stringify(bothNames('BASE_BRAND'))}.every((k) => process.env[k] === undefined)) process.env.BASE_BRAND = 'imagine-surrey';

createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const j = body ? JSON.parse(body) : {};
  for (const [k, v] of Object.entries(j.env || {})) { if (v === null) delete process.env[k]; else process.env[k] = v; }
  res.end('ok');
}).listen(${CONTROL}, '127.0.0.1');
`);
const base = { ...process.env, BASE_DATA: 'memory', BASE_JOBS: 'off', BASE_ENV: 'production', BASE_PLATFORM_PUBKEY: V.publicKey };
for (const k of ['BASE_OPEN_SIGNUP', 'BASE_DEMO_EMAIL', 'RENDER_EXTERNAL_URL', 'BASE_PUBLIC_URL', 'BASE_PATH', 'MAIL_PROVIDER', 'RESEND_API_KEY', 'SENDGRID_API_KEY'].flatMap(bothNames)) delete base[k];
const logs = { A: '', B: '' };
const start = (name, args, env) => {
  const s = spawn(process.execPath, [...args, 'server/index.js'], { cwd: fileURLToPath(new URL('.', import.meta.url)), env, stdio: ['ignore', 'pipe', 'pipe'] });
  s.stdout.on('data', (d) => { logs[name] += d; });
  s.stderr.on('data', (d) => { logs[name] += d; });
  process.on('exit', () => { try { s.kill('SIGTERM'); } catch { /* gone */ } });
  return s;
};
const servers = [
  start('A', ['--import', pathToFileURL(STUB).href], { ...base, PORT: String(PORT), BASE_OWN_URL: A }),
  start('B', [], { ...base, PORT: String(PORT + 2), BASE_OWN_URL: B, BASE_PATH: '/x' }),
];
const health = async (o) => fetch(`${o}/api/health`).then((r) => r.json()).catch(() => null);
for (const o of [A, B]) {
  for (let i = 0; i < 80; i += 1) { if ((await health(o))?.ok) break; await sleep(250); }
}
const control = (env) => fetch(`http://127.0.0.1:${CONTROL}/`, { method: 'POST', body: JSON.stringify({ env }) }).then((r) => r.text());

// A token as the control centre signs it, for one server.
const mint = async (origin, { op = OP, go = '/desk', invite = null } = {}) => {
  const h = await health(origin);
  const now = Math.floor(Date.now() / 1000);
  return signEntry(V.signingKey, {
    v: 1, kid: V.kid, aud: origin, env: h.env, inst: h.instance, iat: now, exp: now + 60,
    nonce: randomBytes(16).toString('base64url'), op: { ...op, stepUpAt: now - 30 }, go, invite,
  });
};

const browser = await launchChromium();
const errors = [];
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const newPage = async (viewport, label) => {
  const ctx = await browser.newContext({
    viewport, deviceScaleFactor: 1, timezoneId: 'America/Vancouver',
    ...(viewport === PHONE ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  return { ctx, page };
};
const api = (page, origin, path, body) => page.evaluate(async ([u, b]) => {
  const r = await fetch(u, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}, [`${origin}/api${path}`, body]);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
// Phones: nothing wider than the screen; this feature's controls 48 px tall or more.
const phoneOk = async (page, name) => {
  const r = await page.evaluate((sec) => {
    const wide = document.documentElement.scrollWidth > window.innerWidth + 1;
    const small = [...document.querySelectorAll(`.op-banner button, .op-quiet, ${sec} select, ${sec} .op-visit__acts .btn, .op-ask .btn`)]
      .filter((el) => el.offsetParent)
      .map((el) => [el.textContent.trim(), Math.round(el.getBoundingClientRect().height)])
      .filter(([, h]) => h < 48);
    return { wide, small };
  }, OP_SEC);
  check(`${name}: no sideways scroll at 390 px, controls ≥ 48 px`, !r.wide && !r.small.length, JSON.stringify(r));
};
// The visits' own section. Settings → Members has more than one .op-sec
// (the "Deleting people" section is styled as one), so never .op-sec alone.
const OP_SEC = 'section[aria-labelledby="op-sec-h"]';
const BANNER = /You’re in as base\.win support · until \d{1,2}:\d{2} [ap]m/;
// The manager's two-step key (step 1), and a code from it: the step after
// the last one used (a code works once), never ahead of the clock by more
// than one — wait for it otherwise.
let mgrKey = null;
let lastStep = null;
const nextCode = async () => {
  for (;;) {
    const now = totpStep(Date.now());
    const step = lastStep == null ? now : Math.max(lastStep + 1, now);
    if (step <= now + 1) { lastStep = step; return hotp(base32Decode(mgrKey), step); }
    await sleep(1000);
  }
};
// The manager signs in: the password, then a code.
const signInManager = async (page) => {
  const pw = await api(page, A, '/auth/login', { email: 'morgan@example.org', password: PASSWORD });
  if (pw.json?.two_step !== 'code') return pw;
  return api(page, A, '/auth/login/code', { code: await nextCode() });
};
// A fresh load each time: from /admin/enter, a new #t alone would only move the fragment.
const enter = async (page, origin, token, path = '/admin/enter') => {
  await page.goto('about:blank');
  await page.goto(`${origin}${path}#t=${token}`);
};

try {
  // ── 1. A fresh server with the key: sign-up is closed ──
  const { ctx: mgrCtx, page: mgr } = await newPage(DESKTOP, 'manager');
  await mgr.goto(`${A}/admin/signup`);
  await mgr.getByText('This campaign is set up from the base.win control centre.').waitFor();
  check('a fresh server with the key: sign-up says it is set up from the control centre', true);
  await shot(mgr, 'signup-closed-desktop');
  await control({ BASE_OPEN_SIGNUP: '1' });
  const su = await api(mgr, A, '/auth/signup', { name: 'Morgan Example', email: 'morgan@example.org', password: PASSWORD, workspaceName: 'Sample Campaign', jurisdiction: 'bc-municipal' });
  await control({ BASE_OPEN_SIGNUP: null });
  check('the first manager signs up while it is opened', su.status === 201, JSON.stringify(su.json));
  check('closed again after', (await health(A)).setupOpen === false);
  // Made on production: two-step sign-in is required of the desk, so the
  // manager sets it up before anything else.
  check('made on production: the manager sets up two-step first', (await api(mgr, A, '/persons')).json?.two_step === 'set_up');
  mgrKey = (await api(mgr, A, '/actions/twostep.start', {})).json?.setup?.key;
  const on = await api(mgr, A, '/actions/twostep.confirm', { code: await nextCode() });
  check('…and it is on', on.status === 200 && on.json?.on === true, JSON.stringify(on.json));
  // A volunteer, joined with their own password, whose email is another operator's (step 10), and someone to knock on (step 7).
  const OP2 = { id: '7b1f3c2e-0000-4000-8000-000000000002', email: 'vol-owner@example.org' };
  const OP3 = { id: '7b1f3c2e-0000-4000-8000-000000000003', email: 'support-three@example.org' };
  const inv = await api(mgr, A, '/actions/member.invite', { email: OP2.email, role: 'volunteer' });
  const joined = await api(mgr, A, '/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name: 'Val Example', password: PASSWORD });
  check('a volunteer joins', joined.status === 200, JSON.stringify(joined.json));
  await signInManager(mgr);
  const pat = await api(mgr, A, '/actions/person.create', { name: 'Pat Example' });

  // Asked from the Enter page, as support would; approved by the manager over its API.
  const askAndApprove = async (page, op, reason) => {
    await enter(page, A, await mint(A, { op }));
    await page.getByLabel('Why you need a visit').fill(reason);
    await page.getByRole('button', { name: 'Ask for a visit' }).click();
    await page.getByText('Asked. A manager of the campaign has been asked', { exact: false }).waitFor();
    const q = (await api(mgr, A, '/operator')).json.visits.find((v) => v.state === 'asked');
    const yes = await api(mgr, A, '/actions/support.approve', { id: q.id });
    check(`a manager approves: ${reason}`, yes.status === 200, JSON.stringify(yes.json));
  };

  // ── 2. No visit approved: Enter asks why ──
  const { ctx: supCtx, page: sup } = await newPage(DESKTOP, 'support');
  await enter(sup, A, await mint(A));
  await sup.getByText('This campaign hasn’t approved a visit from base.win support.', { exact: false }).waitFor();
  check('no visit approved: Enter asks why, and nothing opens', (await api(sup, A, '/auth/me')).status === 401);
  check('the Enter page drops #t', !sup.url().includes('#t'), sup.url());
  await sup.getByLabel('Why you need a visit').fill('Help with the walk list import');
  await shot(sup, 'enter-ask-desktop');
  await sup.getByRole('button', { name: 'Ask for a visit' }).click();
  await sup.getByText('Asked. A manager of the campaign has been asked', { exact: false }).waitFor();
  check('the reason is sent: "Asked."', true);

  // ── 3. The manager approves on Settings → Members ──
  await mgr.goto(`${A}/admin/`);
  await mgr.getByText('base.win support asks to visit: “Help with the walk list import”', { exact: false }).waitFor();
  check('Today (a manager): the question, with its reason', true);
  await mgr.goto(`${A}/admin/settings`);
  await mgr.locator(OP_SEC).getByText('“Help with the walk list import”').waitFor();
  check('Members: the question with its reason', await mgr.locator(OP_SEC).getByText('Asks to visit').isVisible());
  await shot(mgr, 'members-ask-desktop');
  await mgr.locator(OP_SEC).getByRole('button', { name: 'Approve for 2 hours' }).click();
  await mgr.locator(OP_SEC).getByText('Approved for 2 hours').first().waitFor();
  check('Approve for 2 hours: approved, not started', await mgr.locator(OP_SEC).getByText('Approved, not started').isVisible());

  // ── 4. In: Today with the banner; Members as support ──
  await enter(sup, A, await mint(A));
  await sup.getByText(BANNER).waitFor();
  check('Enter lands on the desk’s Today', new URL(sup.url()).pathname === '/admin/', sup.url());
  check('the address has no #t after', !sup.url().includes('#t'), sup.url());
  const me = await api(sup, A, '/auth/me');
  check('signed in as base.win support, a manager, until the visit ends', me.json?.user?.name === 'base.win support' && me.json?.role === 'manager' && Boolean(me.json?.operator?.until), JSON.stringify(me.json?.operator));
  check('the banner is a status line with Sign out', (await sup.locator('.op-banner[role="status"]').count()) === 1 && await sup.locator('.op-banner').getByRole('button', { name: 'Sign out' }).isVisible());
  await sup.goto(`${A}/admin/settings`);
  await sup.locator('.op-chip').first().waitFor();
  check('Members: the base.win support chip', await sup.locator('.ot-item', { hasText: 'base.win support' }).locator('.op-chip').isVisible());
  check('Members: the row says removing doesn’t stop it', await sup.getByText('Removing doesn’t stop base.win: each visit needs a manager’s approval below.').isVisible());
  await sup.getByText('Only the campaign’s own managers approve or end visits.').waitFor();
  check('as support: nothing to approve or end', (await sup.locator(OP_SEC).getByRole('button').count()) === 0);
  check('support gets no Password link', (await sup.getByRole('button', { name: 'Password link' }).count()) === 0);
  const refusedInvite = await api(sup, A, '/actions/member.invite', { email: 'someone@example.org', role: 'manager' });
  check('on a visit: an invite is refused', refusedInvite.status === 403, JSON.stringify(refusedInvite.json));
  await shot(sup, 'members-as-support-desktop');

  // ── 5. Sign out from the banner ──
  await sup.locator('.op-banner').getByRole('button', { name: 'Sign out' }).click();
  await sup.waitForURL((u) => u.pathname === '/admin/login', { timeout: 8000 });
  check('Sign out from the banner → Sign in', true);

  // ── 6. In again; the manager ends the visit ──
  await enter(sup, A, await mint(A));
  await sup.getByText(BANNER).waitFor();
  await mgr.goto(`${A}/admin/settings`);
  await mgr.locator(OP_SEC).getByText('On now').waitFor();
  check('Members: the visit is on, with its end', await mgr.locator(OP_SEC).getByText(/Ends by /).isVisible());
  await mgr.locator(OP_SEC).getByRole('button', { name: 'End visit' }).click();
  await mgr.locator(OP_SEC).getByText('Visit ended').waitFor();
  check('End visit: "Ended"', await mgr.locator(OP_SEC).getByText(/Ended \w{3}/).first().isVisible());
  await shot(mgr, 'members-ended-desktop');
  await sup.reload();
  await sup.waitForURL((u) => u.pathname === '/admin/login', { timeout: 8000 });
  check('support’s visit is signed out on its next request', true);
  await enter(sup, A, await mint(A));
  await sup.getByLabel('Why you need a visit').waitFor();
  check('a new token: asked why again, and nothing opens', (await api(sup, A, '/auth/me')).status === 401);

  // ── 7. Approved again; Today and History ──
  await askAndApprove(sup, OP, 'Check a knock');
  await enter(sup, A, await mint(A));
  await sup.getByText(BANNER).waitFor();
  const knock = await api(sup, A, '/actions/contact.log', { person_id: pat.json.person.id, channel: 'door', outcome: 'contacted', rating: '1' });
  check('support knocks on a door', knock.status === 200, JSON.stringify(knock.json));
  await mgr.goto(`${A}/admin/`);
  await mgr.getByText(/base\.win support signed in · \w{3} \d{1,2}:\d{2} [ap]m/).first().waitFor();
  check('Today (a manager): "base.win support signed in"', true);
  await shot(mgr, 'today-visits-desktop');
  await mgr.goto(`${A}/admin/people/${pat.json.person.id}`);
  const hist = mgr.locator('#pf-history .pf-sec__btn');
  await mgr.locator('#pf-history .pf-sec__count').waitFor();
  if ((await hist.getAttribute('aria-expanded')) !== 'true') await hist.click();
  await mgr.getByText(/\(via base\.win\)/).first().waitFor();
  check('History: "(via base.win)"', true);
  await shot(mgr, 'history-via-desktop');

  // ── 8. B: a fresh server; setting it up, the first manager's invite ──
  const { ctx: bCtx, page: bp } = await newPage(DESKTOP, 'B');
  await enter(bp, B, await mint(B, { go: '/desk/settings/members', invite: { email: 'sam@example.org' } }));
  await bp.waitForURL((u) => u.pathname === '/admin/settings/members', { timeout: 10000 });
  await bp.getByTestId('join-url').waitFor();
  check('B at its own root: its first entry made the campaign and invites the first manager', await bp.getByText('Send sam@example.org this link').isVisible()
    && (await bp.getByTestId('join-url').textContent()).includes('/join/'));
  check('the invite is listed, as a manager', (await api(bp, B, '/team')).json.invites.some((i) => i.email === 'sam@example.org' && i.role === 'manager'));
  await shot(bp, 'members-invite-desktop');
  await bCtx.close();
  const { ctx: b2Ctx, page: b2 } = await newPage(DESKTOP, 'B-path');
  await enter(b2, B, await mint(B), '/x/admin/enter');
  await b2.getByText('That link has run out. Open the desk again from the control centre.').waitFor();
  check('under B’s client path (the door’s): refused', (await api(b2, B, '/auth/me')).status === 401);
  await shot(b2, 'enter-refused-desktop');
  // ── 9. A's token at B ──
  await enter(b2, B, await mint(A));
  await b2.getByText('That link has run out. Open the desk again from the control centre.').waitFor();
  check('a token for A is refused by B', (await api(b2, B, '/auth/me')).status === 401);
  await b2Ctx.close();

  // ── 10. The operator's email on the campaign's own account; support made a volunteer ──
  const { ctx: vCtx, page: vp } = await newPage(DESKTOP, 'volunteer');
  await enter(vp, A, await mint(A, { op: OP2 }));
  await vp.getByText('An account with your email is on this team with its own password', { exact: false }).waitFor();
  check('a member account the campaign made with the operator’s email: refused, nothing opens', (await api(vp, A, '/auth/me')).status === 401);
  await askAndApprove(vp, OP3, 'Show the map');
  await enter(vp, A, await mint(A, { op: OP3 }));
  await vp.getByText('You’re in as base.win support').first().waitFor();
  const op3Id = (await api(vp, A, '/auth/me')).json?.user?.id;
  await signInManager(mgr);
  const demoted = await api(mgr, A, '/actions/member.setRole', { user_id: op3Id, role: 'volunteer' });
  check('a manager makes base.win support a volunteer', demoted.status === 200, JSON.stringify(demoted.json));
  await enter(vp, A, await mint(A, { op: OP3 }));
  await vp.getByText('You’re in as a volunteer here. A manager can change your role in Settings → Members.').waitFor();
  check('a volunteer here: the volunteer line, the role unchanged', (await api(vp, A, '/auth/me')).json?.role === 'volunteer');
  await shot(vp, 'enter-volunteer-desktop');
  await vCtx.close();

  // ── Phones ──
  {
    const { ctx, page } = await newPage(PHONE, 'support-phone');
    await enter(page, A, await mint(A));
    await page.getByText(BANNER).waitFor();
    await page.waitForLoadState('networkidle');
    await shot(page, 'today-banner-phone');
    await phoneOk(page, 'Today with the banner');
    await page.goto(`${A}/admin/settings`);
    await page.getByText('Only the campaign’s own managers approve or end visits.').waitFor();
    await page.locator(OP_SEC).scrollIntoViewIfNeeded();
    await shot(page, 'members-as-support-phone');
    await phoneOk(page, 'Members as support');
    await enter(page, A, 'bw-entry.v1.junk.junk');
    await page.getByText('That link has run out. Open the desk again from the control centre.').waitFor();
    await shot(page, 'enter-error-phone');
    await phoneOk(page, 'Enter, an error');
    await page.goto(`${A}/admin/enter`);
    await page.getByText('Nothing to open here.').waitFor();
    check('no token: "Nothing to open here."', true);
    await enter(page, A, await mint(A, { op: { id: '7b1f3c2e-0000-4000-8000-000000000004', email: 'support-four@example.org' } }));
    await page.getByLabel('Why you need a visit').waitFor();
    await shot(page, 'enter-ask-phone');
    await phoneOk(page, 'Enter, asking why');
    await ctx.close();
  }
  {
    const { ctx, page } = await newPage(PHONE, 'manager-phone');
    await page.goto(`${A}/admin/login`);
    await signInManager(page);
    await page.goto(`${A}/admin/`);
    await page.getByText(/base\.win support signed in/).first().waitFor();
    await shot(page, 'today-visits-phone');
    await phoneOk(page, 'Today’s line');
    await page.goto(`${A}/admin/settings`);
    await page.getByLabel('A visit lasts').waitFor();
    await page.locator(OP_SEC).scrollIntoViewIfNeeded();
    await shot(page, 'members-manager-phone');
    await phoneOk(page, 'Members, the visits');
    await ctx.close();
  }
  {
    const { ctx, page } = await newPage(PHONE, 'volunteer-phone');
    await enter(page, A, await mint(A, { op: OP3 }));
    await page.getByText('You’re in as a volunteer here.', { exact: false }).waitFor();
    await shot(page, 'enter-volunteer-phone');
    await phoneOk(page, 'Enter, a volunteer');
    await ctx.close();
  }
  await supCtx.close();
  await mgrCtx.close();
} catch (e) {
  check('the walk finished', false, e.stack || e.message);
} finally {
  await browser.close();
  for (const s of servers) s.kill('SIGTERM');
}

check('no page errors', !errors.length, errors.join(' | '));
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) console.log(`A:\n${logs.A.slice(-2000)}\nB:\n${logs.B.slice(-2000)}`);
process.exit(failed ? 1 : 0);
