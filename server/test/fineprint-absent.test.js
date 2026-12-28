// The version line is the app's and the control centre's alone (FINEPRINT
// 9): it is never on a campaign's public website, never in an email, never
// on the server's own small pages (unsubscribe, a receipt). With a release
// note held and a commit set, as on a client's server:
//   · a rendered website page, a newsletter, an invite, a password link,
//     the unsubscribe page and a receipt hold no link to What changed, no
//     "Version 20…", no release's name and no commit;
//   · no file that draws a website page or writes an email reads the notes
//     or the version at all.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, Client, makeFirst } from './helpers.js';
import { app } from '../index.js';
import { runDueJobs } from '../lib/jobs.js';
import { currentVersion } from '../lib/version.js';
import { _lastResetWork } from '../ext/passwords/reset.js';
import { startFakeMail } from './fake-mail.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const tag = Math.random().toString(36).slice(2, 8);
const mail = (who) => `${who}.fine.${tag}@example.org`;
const COMMIT = '754770c0123456789abcdef0123456789abcdef0';
const KEYS = ['MAIL_PROVIDER', 'MAIL_FROM', 'RESEND_API_KEY', 'RESEND_API_BASE', 'SENDGRID_API_KEY', 'BASE_PUBLIC_URL', 'BASE_ENV', 'RENDER_GIT_COMMIT', 'GIT_COMMIT', 'STRIPE_SECRET_KEY'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
let db, fake, mgr, ws;

before(async () => {
  db = await freshDb();
  fake = await startFakeMail({ provider: 'resend' });
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { BASE_ENV: 'production', RENDER_GIT_COMMIT: COMMIT, RESEND_API_KEY: 're_test_key', RESEND_API_BASE: fake.url, MAIL_FROM: 'Sample Campaign <team@example.org>', BASE_PUBLIC_URL: 'https://base.example' });
  mgr = new Client();
  const r = await mgr.signup({ workspaceName: `Fine print ${tag}`, email: mail('mgr'), jurisdiction: 'bc-municipal' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ws = r.json.workspace.id;
  // Made on production it starts with two-step sign-in required of the
  // desk (lib/setup.js; twostep-default.test.js): off here.
  await db.query(`update workspaces set settings = settings - 'twoStepRequired' where id = $1`, [ws]);
  // And with email off until a manager turns it on (lib/services.js): on here.
  assert.equal((await mgr.action('service.switch', { service: 'email', on: true })).status, 200);
  await makeFirst(db, ws); // the website at /site/ is this campaign's
});
after(async () => {
  await fake.close();
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const page = async (path) => {
  const res = await app.request(path, { headers: { 'x-forwarded-for': '198.51.100.7' } });
  return { status: res.status, text: await res.text() };
};

// What the line would bring with it, anywhere it was drawn.
const signs = () => {
  const v = currentVersion();
  assert.equal(v.state, 'released', 'this server holds a release note, as a client’s does');
  assert.equal(v.commit, COMMIT.slice(0, 7));
  return [/whats-new/i, /What changed/i, /Version 20\d\d/, /Not yet released/i, /Upcoming changes/i, new RegExp(v.release.id), new RegExp(COMMIT.slice(0, 7))];
};
const clean = (what, text) => {
  assert.ok(String(text).length > 40, `${what}: something was drawn`);
  for (const re of signs()) assert.doesNotMatch(String(text), re, `${what} carries the version line (${re})`);
};

test('the check itself finds the line where it is: the version’s own answer', async () => {
  const body = await (await app.request('/api/version')).text();
  const found = signs().filter((re) => re.test(body));
  assert.ok(found.length >= 2, 'the release’s name and the commit are in /api/version');
});

test('a website page holds none of it', async () => {
  for (const path of ['/site/', '/site/privacy', '/site/no-such-page']) {
    const r = await page(path);
    clean(`${path} (${r.status})`, r.text);
  }
  const home = await page('/site/');
  assert.equal(home.status, 200, 'the website’s home page is drawn');
  assert.match(home.text, /<html/i);
});

test('a newsletter, its unsubscribe page, an invite and a password link hold none of it', async () => {
  ok(await mgr.action('subscription.add', { email: mail('ana'), name: 'Ana Example' }));
  fake.reset();
  const sent = ok(await mgr.action('blast.send', { kind: 'newsletter', subject: 'Hello', body: 'Words for everyone.' }));
  await runDueJobs(db, { workspaceId: ws });
  assert.equal(sent.counts.total, 1);
  const news = fake.sent.find((m) => m.to === mail('ana'));
  assert.ok(news, 'the newsletter was sent');
  clean('the newsletter', JSON.stringify(news.body));
  clean('the newsletter’s subject and sender', `${news.subject} ${news.from} ${'.'.repeat(40)}`);
  const link = /https?:\/\/[^\s"<>]+\/u\/[A-Za-z0-9._~-]+/.exec(JSON.stringify(news.body))?.[0];
  assert.ok(link, 'it carries its unsubscribe link');
  const unsub = await page(new URL(link).pathname);
  assert.equal(unsub.status, 200);
  clean('the unsubscribe page', unsub.text);

  fake.reset();
  const inv = await mgr.action('member.invite', { email: mail('staff'), role: 'staff' });
  assert.equal(inv.status, 200, JSON.stringify(inv.json));
  await runDueJobs(db, { workspaceId: ws });
  const invite = fake.sent.find((m) => m.to === mail('staff'));
  assert.ok(invite, 'the invite was emailed');
  clean('the invite', JSON.stringify(invite.body));

  fake.reset();
  await app.request('/api/auth/forgot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.8' }, body: JSON.stringify({ email: mail('mgr') }) });
  await _lastResetWork();
  const reset = fake.sent.find((m) => m.to === mail('mgr'));
  assert.ok(reset, 'the password link was emailed');
  clean('the password link', JSON.stringify(reset.body));
});

test('a receipt, by its own link, holds none of it', async () => {
  ok(await mgr.action('receipt.settings', { agent_name: 'Jordan Agent', agent_contact: 'agent@example.org' }));
  const donor = await mgr.createPerson('Dana Donor', { email: mail('dana'), address: '100 Example St' });
  const gift = ok(await mgr.action('gift.log', { person_id: donor.id, amount_cents: 15000, date: '2026-10-01' })).gift;
  const receipt = ok(await mgr.get(`/api/receipts/gift/${gift.id}`)).receipt;
  const { token } = (await db.query('select token from receipts where id = $1', [receipt.id])).rows[0];
  const r = await page(`/r/${token}`);
  assert.equal(r.status, 200);
  clean('the receipt', r.text);
});

// ── By its code: nothing that draws a website page or writes an email reads the version ──
const walk = (dir) => readdirSync(join(ROOT, dir)).flatMap((n) => {
  const p = `${dir}/${n}`;
  if (n === 'node_modules' || n === 'test') return [];
  return statSync(join(ROOT, p)).isDirectory() ? walk(p) : [p];
});
test('no file of the website, the emails or the server’s own pages reads the notes or the version', () => {
  const files = [...walk('shared/site'), ...walk('server/ext/site'), ...walk('shared/email'), ...walk('server/lib/mail'), 'server/lib/publicpage.js', 'server/lib/notify.js', 'web/src/site-islands.js', 'web/src/site-preview.js']
    .filter((f) => /\.(m?js|jsx|css|html)$/.test(f));
  assert.ok(files.length > 30, `${files.length} files read`);
  for (const f of files) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /whatsnew|whats-new|shared\/version|lib\/version|Fineprint|fineprint|\/api\/version/, `${f} reads the version or the notes`);
  }
});
