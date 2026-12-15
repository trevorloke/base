// The Sign-ups page (signup-routes.mjs, pages/signups.mjs), signed in
// through the real screens, with HQ's sign-up desk and a ready server as
// stand-ins (fake-signup.mjs) and the runner run a round at a time:
//   What it shows: off and every limit 0 as it ships, HQ's desk as it last
//     answered, the ready servers (one that doesn't say its set-up comes
//     signed is Failed), each sign-up with its times and its address step.
//   Every change (settings, approve, refuse, try again, new link, resume)
//     takes a code from the app typed for it, and is on the log; a change
//     turned away is on the log too, and changes nothing.
//   Open is refused unless HQ's desk said, in the last 2 minutes, that its
//     Stripe key is live.
//   Today's preview link shows only in Preview.
//   No person's name, email or phone is on any page or in the log.
//   HQ's desk says what it is missing (the setting, by name), and never
//     for an older HQ that doesn't say.
//   In Preview or Open, one line at the top when a new sign-up would be
//     put on the waitlist, with each reason; nothing when one would get a
//     place; and it agrees with how many HQ was told may be taken.
//   When nobody can sign up at all (HQ's desk off, never told, still on
//     Off, or no page allowed to reach it) the page says that instead, in
//     the form's own words, and never "on the waitlist"; a call HQ didn't
//     take is said at once.
//   The step by hand on a sign-up's card, with and without Cloudflare.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { baseEnv, freshApp, setUp, browser, codeNow } from './helpers.mjs';
import { fakeHq, fakeServer, readyAnswer, paid, APPLICANT, closeAll, listen } from './fake-signup.mjs';

baseEnv();
process.env.OPS_ALLOW_LOCAL = '1';
after(closeAll);
const { makeRunner, forgetAll } = await import('../signup-runner.mjs');
const { previewCode, previewLink } = await import('../signup-claim.mjs');
const { createCampaign } = await import('../campaigns.mjs');
const { makeApp } = await import('../server.mjs');
const { OPEN_NEEDS_MS } = await import('../signup-routes.mjs');
const { signupsPage, proxyWarning, newLinkWords, DETAILS_GONE, DETAILS_NOT_KNOWN, GONE_WORDS, NEW_LINK_WORDS } = await import('../pages/signups.mjs');
const { wordsFor } = await import('../words.mjs');

const flat = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const health = new Map();
const fetcher = async (url) => {
  const h = health.get(new URL(url).origin);
  if (!h) { const e = new Error('ECONNREFUSED'); e.name = 'ECONNREFUSED'; throw e; }
  return { status: 200, ms: 3, body: JSON.stringify(h) };
};

// One control centre over one database: the operator, HQ at a stand-in,
// one ready server (pool-aaaaaa) answering as ready.
forgetAll();
const { db } = await freshApp();
if (process.env.DATABASE_URL) await db.exec('delete from selfserve; delete from signup_actions');
await db.query("update signup_settings set mode = 'off', per_day = 0, total = 0, temp_link = true, breaker_at = null, resumed_at = null, lease_by = null, lease_until = null where id = 1");
after(async () => { if (process.env.DATABASE_URL) await db.exec('delete from selfserve; delete from signup_actions'); });
let app = makeApp({ db, fetcher });
const op = await setUp(app, db);
let b = op.b;
// A new console over the same database (its limits on typed codes start
// again), signed in as the same session.
const again = () => {
  app = makeApp({ db, fetcher });
  const next = browser(app);
  for (const [k, v] of b.jar) next.jar.set(k, v);
  b = next;
};
const code = () => codeNow(db, op.secret);
const hq = await fakeHq();
await db.query("update environments set server_url = $1 where campaign = 'hq'", [hq.origin]);
const s0 = await fakeServer();
await db.transaction((tx) => createCampaign(tx, { name: 'pool-aaaaaa', display: 'Ready server', kind: 'pool', serverUrl: s0.origin }));
await db.query("update environments set instance = $1, instance_at = now(), render_service = 'srv-pool-aaaaaa-0000000000', render_db = 'dpg-pool-aaaaaa-0000000000' where campaign = 'pool-aaaaaa'", [s0.instance]);
health.set(s0.origin, readyAnswer(s0));
const runner = makeRunner({ db, me: 'page-runner', fetcher });
// The runner's round, the lease aside (each test is one process's turn).
const round = async () => { await db.query('update signup_settings set lease_by = null, lease_until = null'); return runner.round(); };
const page = async (path = '/signups') => {
  const res = await b.get(path);
  return { status: res.status, body: await res.text() };
};
const lines = async (since = 0) => (await db.query("select seq, action, operator_id, payload from ops_log where action like 'signup.%' and seq > $1 order by seq", [since])).rows;
const seqNow = async () => (await db.query('select coalesce(max(seq), 0)::int as n from ops_log')).rows[0].n;
const settings = async () => (await db.query('select mode, per_day, total, temp_link, breaker_at from signup_settings')).rows[0];
const operatorId = (await db.query('select id from operators')).rows[0].id;
// The checks the poller keeps, as it would have them for the ready server.
await db.query(`insert into checks (campaign, env, via, answering, status, database, env_reported, own_origin, instance, entry, platform_kids, setup_open, campaign_made, store, bootstrap)
  values ('pool-aaaaaa', 'production', 'server', true, 200, 'ok', 'production', $1, $2, 'ready', $3, false, false, 'postgres', 'signed')`, [s0.origin, s0.instance, JSON.stringify(readyAnswer(s0).platformKids)]);

test('the page as it ships: off, every limit 0, HQ’s desk not heard from yet, the ready servers; in the menu, and only signed in', async () => {
  const { status, body } = await page();
  assert.equal(status, 200);
  const words = flat(body);
  assert.match(words, /Sign-ups are off\./);
  assert.match(words, /In the last day 0 of 0 In all 0 of 0 In the last hour 0 of 6 at most HQ was told Nothing yet since this control centre started/);
  assert.match(words, /HQ’s sign-up desk It hasn’t answered since this control centre started\./);
  assert.match(words, /Ready servers pool-aaaaaa Size not saved · Ready/);
  assert.doesNotMatch(body, /preview=/, 'no preview link while off');
  assert.match(body, /<a href="\/signups" aria-current="page">Sign-ups<\/a>/);
  assert.match(body, /<a class="btn btn-quiet" href="\/render#ready-servers">Render: Ready servers<\/a>/);
  assert.equal([...body.matchAll(/name="code"/g)].length, 1, 'one change on the page: the settings, with its code field');
  // A ready server that doesn't say its first set-up comes signed by base.win isn't Ready here.
  await db.query("update checks set bootstrap = 'secret' where campaign = 'pool-aaaaaa'");
  assert.match(flat((await page()).body), /pool-aaaaaa Size not saved · Failed: it doesn’t say it waits for base\.win’s signed set-up/);
  await db.query("update checks set bootstrap = 'signed' where campaign = 'pool-aaaaaa'");
  // Not signed in: the sign-in page, and nothing of the sign-ups.
  const stranger = browser(app, { ip: '203.0.113.200' });
  const res = await stranger.get('/signups');
  assert.ok([302, 303].includes(res.status), `${res.status}`);
  const post = await stranger.post('/signups/settings', { mode: 'open', per_day: '10', total: '25', code: '123456' });
  assert.ok([302, 303, 401, 403].includes(post.status), `${post.status}`);
  assert.equal((await settings()).mode, 'off');
});

test('every change takes a code from the app typed for it and is on the log; a change turned away is on the log too, and changes nothing', async () => {
  const id = randomBytes(16).toString('base64url');
  const CHANGES = [
    ['/signups/settings', 'settings', { mode: 'preview', per_day: '3', total: '10', temp_link: 'on' }],
    ['/signups/approve', 'approve', { id }],
    ['/signups/refuse', 'refuse', { id }],
    ['/signups/retry', 'retry', { id }],
    ['/signups/link', 'link', { id }],
    ['/signups/resume', 'resume', {}],
  ];
  for (const [path, what, form] of CHANGES) {
    const since = await seqNow();
    const missing = await b.post(path, form);
    assert.equal(missing.status, 401, `${path} without a code`);
    assert.match(flat(await missing.text()), /Sign-up changes take a code every time\./);
    const wrong = await b.post(path, { ...form, code: '000000' });
    assert.equal(wrong.status, 401, `${path} with a wrong code`);
    assert.match(flat(await wrong.text()), /That code didn’t work\. Type the one your app shows now\./);
    const recovery = await b.post(path, { ...form, code: op.codes[1] });
    assert.equal(recovery.status, 401, `${path} with a recovery code`);
    assert.match(flat(await recovery.text()), /A recovery code signs you in; it doesn’t change sign-ups\./);
    assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [
      ['signup.denied', operatorId, { what, problem: 'code' }], ['signup.denied', operatorId, { what, problem: 'code' }], ['signup.denied', operatorId, { what, problem: 'code' }],
    ], path);
    again();
  }
  assert.deepEqual(await settings(), { mode: 'off', per_day: 0, total: 0, temp_link: true, breaker_at: null }, 'nothing changed');
  assert.equal((await db.query('select count(*)::int as n from signup_actions')).rows[0].n, 0);

  // With a code: the change, on the log with what it was before and after.
  let since = await seqNow();
  let res = await b.post('/signups/settings', { mode: 'preview', per_day: '3', total: '10', code: await code() });
  assert.deepEqual([res.status, res.headers.get('location')], [303, '/signups']);
  assert.deepEqual(await settings(), { mode: 'preview', per_day: 3, total: 10, temp_link: false, breaker_at: null });
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [['signup.settings', operatorId, {
    before: { mode: 'off', per_day: 0, total: 0, temp_link: true }, after: { mode: 'preview', per_day: 3, total: 10, temp_link: false },
  }]]);
  // Values out of range: refused, on the log, nothing changed.
  for (const bad of [{ mode: 'everyone', per_day: '3', total: '10' }, { mode: 'off', per_day: '11', total: '10' }, { mode: 'off', per_day: '3', total: '26' }, { mode: 'off', per_day: '-1', total: '0' }, { mode: 'off', per_day: '1.5', total: '0' }]) {
    since = await seqNow();
    res = await b.post('/signups/settings', { ...bad, code: await code() });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.deepEqual((await lines(since)).map((l) => [l.action, l.payload]), [['signup.denied', { what: 'settings', problem: 'values' }]]);
    again();
  }
  assert.equal((await settings()).mode, 'preview');

  // Approve and refuse: only a sign-up HQ holds for review now.
  since = await seqNow();
  res = await b.post('/signups/approve', { id, code: await code() });
  assert.equal(res.status, 409);
  assert.match(flat(await res.text()), /HQ doesn’t hold that sign-up for review any more\. Nothing was changed\./);
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.payload]), [['signup.denied', { what: 'approve', problem: 'state' }]]);
  hq.review = [{ id, slug: 'hillcrest', org_name: 'Hillcrest Example', kind: 'candidate', review_why: 'the name looks like an office', paid_at: '2026-12-14T05:00:00Z', admin: APPLICANT }];
  await round();
  const held = flat((await page()).body);
  assert.match(held, /Held for review at HQ hillcrest Hillcrest Example · Candidate · paid Dec 1[34], \d{1,2}:\d{2} [ap]m Why: the name looks like an office/);
  for (const act of ['approve', 'refuse']) {
    since = await seqNow();
    res = await b.post(`/signups/${act}`, { id, code: await code() });
    assert.equal(res.status, 303, act);
    assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [[`signup.${act}`, operatorId, { signup_id: id, slug: 'hillcrest' }]]);
  }
  assert.deepEqual((await db.query('select signup_id, act, sent_at from signup_actions order by id')).rows, [{ signup_id: id, act: 'approve', sent_at: null }, { signup_id: id, act: 'refuse', sent_at: null }]);
  await round();
  assert.deepEqual([hq.states.at(-1).approve, hq.states.at(-1).refuse], [[id], [id]], 'sent with the next state');
  hq.review = [];
  again();

  // Try again, New link and Resume: refused (and logged) unless there's something to do.
  for (const [path, what] of [['/signups/retry', 'retry'], ['/signups/link', 'link'], ['/signups/resume', 'resume']]) {
    since = await seqNow();
    res = await b.post(path, { id, code: await code() });
    assert.equal(res.status, 409, path);
    assert.deepEqual((await lines(since)).map((l) => [l.action, l.payload]), [['signup.denied', { what, problem: 'state' }]], path);
  }
  // Paused: Resume clears it, on the log.
  await db.query('update signup_settings set breaker_at = now()');
  assert.match(flat((await page()).body), /Sales are paused after two set-ups failed\. Look at the rows below, then resume\./);
  since = await seqNow();
  res = await b.post('/signups/resume', { code: await code() });
  assert.equal(res.status, 303);
  assert.equal((await settings()).breaker_at, null);
  assert.ok((await db.query('select resumed_at from signup_settings')).rows[0].resumed_at);
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [['signup.resume', operatorId, {}]]);
  await db.query("update signup_settings set mode = 'off', per_day = 0, total = 0, temp_link = true");
  again();
});

test('Open is refused unless HQ’s desk said, in the last 2 minutes, that its Stripe key is live', async () => {
  forgetAll();
  const open = async () => b.post('/signups/settings', { mode: 'open', per_day: '2', total: '5', temp_link: 'on', code: await code() });
  let since = await seqNow();
  // HQ hasn't answered since this control centre started.
  let res = await open();
  assert.equal(res.status, 409);
  assert.match(flat(await res.text()), /Open needs HQ’s desk to say its Stripe key is live, and it hasn’t in the last 2 minutes\. Nothing was changed\./);
  // A test key: still no.
  hq.stripe = 'test';
  await round();
  assert.match(flat((await page()).body), /Stripe: test key, so no real payments/);
  res = await open();
  assert.equal(res.status, 409);
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.payload]), [['signup.denied', { what: 'settings', problem: 'stripe' }], ['signup.denied', { what: 'settings', problem: 'stripe' }]]);
  assert.equal((await settings()).mode, 'off');
  // A live key, said just now: yes. (While off, HQ is told at most once a
  // minute: as after a restart, the runner has told it nothing yet.)
  hq.stripe = 'live';
  forgetAll();
  assert.equal((await round()).pushed, 'ok');
  assert.match(flat((await page()).body), /HQ’s sign-up desk Answering: \d+ s ago\. Stripe: live key Turnstile: on Email: off/);
  since = await seqNow();
  res = await open();
  assert.equal(res.status, 303);
  assert.deepEqual(await settings(), { mode: 'open', per_day: 2, total: 5, temp_link: true, breaker_at: null });
  assert.match(flat((await page()).body), /Open: anyone can sign up at base\.win\/start\./);
  assert.deepEqual((await lines(since)).map((l) => l.action), ['signup.settings']);
  // Said too long ago: no again.
  assert.equal(OPEN_NEEDS_MS, 120_000);
  await db.query("update signup_settings set mode = 'off'");
  const realNow = Date.now;
  Date.now = () => realNow() + OPEN_NEEDS_MS + 1000;
  try {
    res = await open();
  } finally { Date.now = realNow; }
  assert.equal(res.status, 409);
  assert.equal((await settings()).mode, 'off');
  await db.query("update signup_settings set mode = 'off', per_day = 0, total = 0");
  again();
});

test('today’s preview link shows only in Preview, and only on this signed-in page', async () => {
  const link = previewLink(previewCode());
  assert.match(link, /^https:\/\/base\.win\/start\/\?preview=[a-z2-7]{10}$/);
  assert.ok(!(await page()).body.includes(link), 'off: no link');
  const res = await b.post('/signups/settings', { mode: 'preview', per_day: '1', total: '1', code: await code() });
  assert.equal(res.status, 303);
  const { body } = await page();
  assert.match(flat(body), /Preview: only someone with today’s link can sign up\./);
  assert.ok(body.includes(`<pre class="oc-pre" id="preview-link">${link}</pre>`), 'the link, to copy');
  assert.match(body, /data-copy="preview-link"/);
  // HQ is told only the code's hash.
  await round();
  assert.ok(hq.states.length && !hq.seen.some((s) => s.body.includes(previewCode())));
  // Back to off: gone.
  await db.query("update signup_settings set mode = 'off'");
  assert.ok(!(await page()).body.includes(link));
  // Open: gone too.
  await db.query("update signup_settings set mode = 'open'");
  assert.ok(!(await page()).body.includes('preview='));
  await db.query("update signup_settings set mode = 'off', per_day = 0, total = 0");
  again();
});

test('a sign-up on the page: its times, its address step, Try again and New link; no person’s name, email or phone on any page or in the log', async () => {
  forgetAll();
  hq.stripe = 'live';
  await db.query("update signup_settings set mode = 'open', per_day = 10, total = 25, temp_link = true");
  const row = paid();
  hq.rows = [row];
  const out = await round();
  assert.equal(out.claimed, 'riverton');
  assert.deepEqual(out.setUp, [['riverton', 'reported']]);
  let words = flat((await page()).body);
  assert.match(words, /Sign-ups given a server riverton Riverton Example Society · Organization Link sent: waiting for its own address/);
  assert.match(words, /Paid Dec 1[34], \d{1,2}:\d{2} [ap]m Given a server [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [ap]m Set up [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [ap]m Link sent [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [ap]m Connected —/);
  const host = new URL(s0.origin).host;
  assert.ok(words.includes(`Its address: press Add its address on riverton’s page, then add a DNS record: riverton CNAME ${host}`), 'the address step, with its server’s own host');
  assert.match(words, /Ready servers pool-aaaaaa Size not saved · Given to riverton/);
  // How a new link reaches the person, said once under the cards, by what
  // HQ's desk last said of its email (here: it can't send any).
  assert.deepEqual(hq.links.map((l) => [l.id, l.again]), [[row.id, false]], 'HQ took one link, its first');
  assert.match(words, /Email: off/);
  assert.ok(words.includes(`New link: ${NEW_LINK_WORDS.off}`));
  assert.equal([...words.matchAll(/New link: HQ/g)].length, 1, 'once');
  // New link: the set-up again with the same request id, and the fresh link to HQ.
  let since = await seqNow();
  let res = await b.post('/signups/link', { id: row.id, code: await code() });
  assert.equal(res.status, 200);
  let saidBack = flat(await res.text());
  assert.match(saidBack, /A new link for riverton went to HQ\./);
  assert.ok(saidBack.includes(`A new link for riverton went to HQ. ${NEW_LINK_WORDS.off}`), 'the press says where the link shows');
  assert.equal(s0.calls.length, 2);
  assert.equal(s0.calls[1].request_id, row.id);
  assert.equal(hq.reports.at(-1).link.token, s0.links[1]);
  assert.deepEqual(hq.links.map((l) => [l.token, l.again]), [[s0.links[0], false], [s0.links[1], true]], 'a second link, which HQ takes as a new one');
  // HQ can send email: its next answer says so, and so do the page and the press.
  hq.email = true;
  hq.rows = [];
  await round();
  words = flat((await page()).body);
  assert.match(words, /Email: on/);
  assert.ok(words.includes(`New link: ${NEW_LINK_WORDS.on}`) && !words.includes(NEW_LINK_WORDS.off));
  res = await b.post('/signups/link', { id: row.id, code: await code() });
  assert.equal(res.status, 200);
  saidBack = flat(await res.text());
  assert.ok(saidBack.includes(`A new link for riverton went to HQ. ${NEW_LINK_WORDS.on}`));
  assert.equal(hq.links.length, 3);
  assert.equal(s0.calls.length, 3);
  hq.email = false;
  await round();
  // The words, whole: what the desk and the progress page do with a new link.
  assert.deepEqual(NEW_LINK_WORDS, {
    on: 'HQ emails each new link to the person who signed up (Email: on, above). Their progress page shows it too, in the browser they paid in, unless that page handed over a link before while HQ could email: it then says the link was handed over, and the email is the only way to the new one.',
    off: 'HQ can’t send email (Email: off, above), so a new link is not emailed: it shows only on the progress page of the person who signed up, in the browser they paid in. If that page handed over a link before while HQ could email, it shows no new one, and the new link reaches nobody.',
    unknown: 'HQ hasn’t answered since this control centre started, so it isn’t known here whether HQ emails a new link.',
    older: 'HQ as it runs now is an older release, which emails only a sign-up’s first link. A new link is not emailed: it shows only on the progress page of the person who signed up, in the browser they paid in. If that page handed over a link before while HQ could email, it shows no new one, and the new link reaches nobody.',
  });
  assert.deepEqual([newLinkWords(null), newLinkWords({ email: true }), newLinkWords({ email: false }), newLinkWords({})], [NEW_LINK_WORDS.unknown, NEW_LINK_WORDS.on, NEW_LINK_WORDS.off, NEW_LINK_WORDS.off]);
  // An HQ from before this release (the runner keeps null for what it didn't say) emails no new link, whatever it says of its email.
  assert.deepEqual([newLinkWords({ email: true, hops: null }), newLinkWords({ email: false, hops: null }), newLinkWords({ email: true, hops: 0 })], [NEW_LINK_WORDS.older, NEW_LINK_WORDS.older, NEW_LINK_WORDS.on]);
  hq.old = true;
  hq.email = true;
  await round();
  words = flat((await page()).body);
  assert.match(words, /Email: on/);
  assert.ok(words.includes(`New link: ${NEW_LINK_WORDS.older}`) && !words.includes(NEW_LINK_WORDS.on), 'an older HQ: no email is promised');
  hq.old = false;
  hq.email = false;
  await round();
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), Array(2).fill(['signup.link', operatorId, { slug: 'riverton', signup_id: row.id, ok: true }]), 'each press on the log');
  // Its first manager has chosen a password: no new link.
  s0.answers.push([409, { error: 'the first manager has already set a password' }]);
  res = await b.post('/signups/link', { id: row.id, code: await code() });
  assert.equal(res.status, 409);
  saidBack = flat(await res.text());
  assert.match(saidBack, /Its first manager has already chosen a password: no new link is needed\./);
  assert.doesNotMatch(saidBack, /went to HQ/);
  // After a restart its details are gone: the page says so, and New link says why.
  forgetAll();
  words = flat((await page()).body);
  assert.match(words, /A new link needs the sign-up’s details, which this control centre keeps in memory only: they are gone since it restarted\./);
  assert.doesNotMatch(words, /New link: HQ/, 'no card offers New link, so nothing is said of how one arrives');
  since = await seqNow();
  res = await b.post('/signups/link', { id: row.id, code: await code() });
  assert.equal(res.status, 409);
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.payload]), [['signup.link', { slug: 'riverton', signup_id: row.id, ok: false, why: 'forgotten' }]]);
  again();
  // Needs a person, and its details gone with the restart. Try again
  // needs them. Before HQ has answered this process at all: refused in
  // words, on the log, and nothing changed.
  const STOPPED = { state: 'needs_person', tries: 3, problem: 'this server already has its campaign' };
  const stoppedRow = async () => (await db.query('select state, tries, problem from selfserve where signup_id = $1', [row.id])).rows[0];
  const refusedFor = async (wordsWanted) => {
    since = await seqNow();
    res = await b.post('/signups/retry', { id: row.id, code: await code() });
    assert.equal(res.status, 409);
    assert.ok(flat(await res.text()).includes(wordsWanted), wordsWanted);
    assert.deepEqual(await stoppedRow(), STOPPED, 'nothing changed');
    assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [['signup.denied', operatorId, { what: 'retry', problem: 'details' }]]);
    again();
  };
  await db.query("update selfserve set state = 'needs_person', problem = 'this server already has its campaign', tries = 3 where signup_id = $1", [row.id]);
  let body = (await page()).body;
  assert.match(flat(body), /Needs you: this server already has its campaign/);
  assert.match(body, /action="\/signups\/retry"/);
  await refusedFor(DETAILS_NOT_KNOWN);
  assert.equal(DETAILS_NOT_KNOWN, 'Its details are gone since this control centre restarted, and HQ hasn’t answered since, so it isn’t known yet whether HQ can send them again. Try again in a minute. Nothing was changed.');
  // An older HQ, which can't send a sign-up's details again: its card says
  // so, with what the owner can do, and has no Try again; a press all the
  // same is refused with those words and changes nothing.
  hq.old = true;
  hq.rows = [];
  const callsWere = s0.calls.length;
  await round();
  body = (await page()).body;
  assert.equal(DETAILS_GONE, 'Its details are gone since this control centre restarted, and HQ as it runs now can’t send them again, so its set-up can’t go on yet. You can refund it in Stripe’s dashboard, or wait for HQ’s next release: HQ then sends them again, and its set-up can go on.');
  assert.ok(flat(body).includes(DETAILS_GONE), 'the card says its details are gone and what to do');
  assert.doesNotMatch(body, /action="\/signups\/retry"/, 'no Try again that could only park it');
  await refusedFor(`${DETAILS_GONE} Nothing was changed.`);
  assert.equal(wordsFor('signup.denied', { what: 'retry', problem: 'details' }), 'Refused a sign-up change: its details aren’t here, and HQ hasn’t sent them again');
  // HQ as it runs now answers about sign-ups given before: Try again puts
  // it back to its set-up, from its first try…
  hq.old = false;
  await round();
  body = (await page()).body;
  assert.ok(!flat(body).includes('Its details are gone'));
  assert.match(body, /action="\/signups\/retry"/);
  since = await seqNow();
  res = await b.post('/signups/retry', { id: row.id, code: await code() });
  assert.equal(res.status, 303);
  assert.deepEqual(await stoppedRow(), { state: 'claimed', tries: 0, problem: null });
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [['signup.retry', operatorId, { slug: 'riverton', signup_id: row.id }]]);
  assert.match(flat((await page()).body), /riverton Riverton Example Society · Organization Given a server: setting it up · waiting for its details from HQ/);
  // …and the next round asks HQ about it. HQ holds its link already (it
  // took it above): done, with no set-up call, so the emailed link still works.
  since = await seqNow();
  await round();
  assert.deepEqual(hq.paid.at(-1).want, [row.id]);
  assert.equal((await stoppedRow()).state, 'reported');
  assert.equal(s0.calls.length, callsWere, 'no second set-up call');
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.payload]), [['signup.sent', { slug: 'riverton', signup_id: row.id, held: true }]]);
  assert.equal(wordsFor('signup.sent', { held: true }), 'HQ already had the sign-up’s first link: nothing was sent again');
  // Connected: no address step.
  await db.query("update selfserve set state = 'live', live_at = now(), reported_at = now(), bootstrapped_at = now() where signup_id = $1", [row.id]);
  words = flat((await page()).body);
  assert.match(words, /riverton Riverton Example Society · Organization Connected/);
  assert.ok(!words.includes('CNAME'), 'no address step once connected');
  // Three sign-ups or more: the medians.
  for (const slug of ['lakeside', 'hillcrest']) {
    await db.transaction((tx) => createCampaign(tx, { name: slug, display: `${slug} Example`, kind: 'client' }));
    await db.query("insert into selfserve (signup_id, campaign, pool, kind, state, paid_at, claimed_at, bootstrapped_at, reported_at, live_at) values ($1, $2, 'pool-zzzzzz', 'organization', 'live', now() - interval '20 minutes', now() - interval '19 minutes', now() - interval '18 minutes', now() - interval '17 minutes', now() - interval '10 minutes')", [randomBytes(16).toString('base64url'), slug]);
  }
  assert.match(flat((await page()).body), /Paid to link sent \(median\) \d+ minutes? Paid to connected \(median\) \d+ minutes?/);
  // No person's name, email or phone on any page, or in the log, or in a row.
  let seen = '';
  for (const path of ['/signups', '/', '/c/riverton', '/log', '/c/riverton/setup']) {
    const p = await page(path);
    assert.equal(p.status, 200, path);
    seen += p.body;
  }
  let rows = '';
  for (const t of ['ops_log', 'selfserve', 'signup_settings', 'signup_actions', 'campaigns', 'environments', 'checks']) rows += JSON.stringify((await db.query(`select * from ${t}`)).rows);
  for (const never of [APPLICANT.name, APPLICANT.email, APPLICANT.phone, ...s0.links]) {
    assert.ok(!seen.includes(never), `a page holds ${never.slice(0, 12)}…`);
    assert.ok(!rows.includes(never), `a row holds ${never.slice(0, 12)}…`);
  }
  assert.match(seen, /Self-serve/);
});

// Someone who paid has no link yet: HQ's counts say so, and while sign-ups
// are off (no paid sign-up is asked for) or sales are paused, the page
// says they wait, so a paid sign-up is never left unseen.
test('HQ’s counts: paid sign-ups without a link show, and while off or paused the page says they wait', async () => {
  const was = await settings();
  const rowsWas = hq.rows;
  try {
    forgetAll();
    await db.query("update signup_settings set mode = 'off', breaker_at = null where id = 1");
    hq.rows = [paid({ slug: 'waitingname' })];
    await round();
    let words = flat((await page()).body);
    assert.match(words, /At HQ: 1 paid, without their link yet · 0 held for review · 0 with a problem · 0 on the waitlist\./);
    assert.match(words, /Someone has paid and is waiting at HQ\. No server is given while sign-ups are off or sales are paused\./);
    // Preview, sales paused: still waiting.
    forgetAll();
    await db.query("update signup_settings set mode = 'preview', breaker_at = now() where id = 1");
    await round();
    assert.match(flat((await page()).body), /Someone has paid and is waiting at HQ\./);
    // Preview and not paused: the runner gives them a server; no warning.
    forgetAll();
    await db.query("update signup_settings set breaker_at = null where id = 1");
    hq.rows = [];
    await round();
    words = flat((await page()).body);
    assert.match(words, /At HQ: 0 paid, without their link yet/);
    assert.doesNotMatch(words, /Someone has paid/);
  } finally {
    hq.rows = rowsWas;
    await db.query('update signup_settings set mode = $1, breaker_at = $2 where id = 1', [was.mode, was.breaker_at]);
  }
});

// ── What would strand the owner on the day sign-ups open ──
const SEAL_WORDS = 'BASE_TWO_STEP_KEY isn’t set on base-win-hq, or is shorter than 32 characters: HQ can’t seal a new sign-up’s first sign-in link. Until it is set, every new sign-up goes on the waitlist, where nobody is charged, and one who has already paid gets no link.';
const ORIGINS_WORDS = 'BASE_FORM_ORIGINS isn’t set on base-win-hq, or names no https address: no page is allowed to send HQ the sign-up form or read its answers. Until it names the site the form is on, the form at base.win/start says “Sign-ups open soon” and nobody can sign up or join the waitlist.';
// The line at the top that says new sign-ups go on the waitlist, or null.
// Only someone on the waitlist is promised no charge.
const WAITLIST_RE = /New sign-ups are going on the waitlist: (.*?)\. Nobody on the waitlist is charged\./;
const waitlistOn = (body) => (WAITLIST_RE.exec(flat(body)) || [null, null])[1];
// The line that says nobody can sign up at all (the form shows no form), or null.
const SHUT_RE = /Nobody can sign up now: (.*?)\. The form at base\.win\/start says “Sign-ups open soon”\./;
const shutOn = (body) => (SHUT_RE.exec(flat(body)) || [null, null])[1];
// What would go on the waitlist once somebody can sign up, or null.
const THEN_RE = /Once somebody can, new sign-ups would go on the waitlist: (.*?)\. Nobody on the waitlist is charged\./;
const thenOn = (body) => (THEN_RE.exec(flat(body)) || [null, null])[1];
const ORIGINS_LINE = 'no page is allowed to send HQ the form or read its answers, so the form can’t reach it: set BASE_FORM_ORIGINS on base-win-hq';
const SEAL_LINE = 'HQ can’t seal the first sign-in link: set BASE_TWO_STEP_KEY on base-win-hq';
const NOT_TAKEN_LINE = 'HQ hasn’t taken what this control centre told it in the last 2 minutes (HQ’s sign-up desk, below, says why); 10 minutes after the last thing it took, nobody can sign up at all';
const NO_READY_LINE = 'no ready server answered as ready on the last look (Ready servers, below, says how each is): make one on the Render page';
const GONE_LINE = 'HQ hasn’t taken what this control centre told it in the last 10 minutes (HQ’s sign-up desk, below, says why)';
const FAILING_LINE = 'HQ didn’t take the last thing this control centre told it (HQ’s sign-up desk, below, says why). If the next tries fail too, new sign-ups go on the waitlist 2 minutes after the last thing it took, and 10 minutes after it nobody can sign up at all; if HQ isn’t answering anyone, the form says “Sign-ups open soon”.';
// A world for the lines below, whatever the tests above left: no sign-up
// taken yet, one ready server (pool-bbbbbb) that answers as ready, HQ's
// desk with nothing missing, and one self-serve organization (harbourside,
// archived) for a test to count.
let s1 = null;
const openDay = async () => {
  forgetAll();
  // Made inside a test, so the file's own close (after, above) finds it.
  s1 ??= await fakeServer();
  await db.exec('delete from selfserve; delete from signup_actions');
  if (!(await db.query("select 1 from campaigns where name = 'harbourside'")).rows.length) {
    await db.transaction((tx) => createCampaign(tx, { name: 'harbourside', display: 'Harbourside Example', kind: 'client' }));
    await db.query("update campaigns set selfserve = true where name = 'harbourside'");
  }
  await db.query('update campaigns set archived_at = now() where selfserve is true and archived_at is null');
  if (!(await db.query("select 1 from campaigns where name = 'pool-bbbbbb'")).rows.length) {
    await db.transaction((tx) => createCampaign(tx, { name: 'pool-bbbbbb', display: 'Ready server', kind: 'pool', serverUrl: s1.origin }));
    await db.query("update environments set instance = $1, instance_at = now(), render_service = 'srv-pool-bbbbbb-0000000000', render_db = 'dpg-pool-bbbbbb-0000000000' where campaign = 'pool-bbbbbb'", [s1.instance]);
    await db.query(`insert into checks (campaign, env, via, answering, status, database, env_reported, own_origin, instance, entry, platform_kids, setup_open, campaign_made, store, bootstrap)
      values ('pool-bbbbbb', 'production', 'server', true, 200, 'ok', 'production', $1, $2, 'ready', $3, false, false, 'postgres', 'signed')`, [s1.origin, s1.instance, JSON.stringify(readyAnswer(s1).platformKids)]);
  }
  await db.query("update checks set bootstrap = 'signed' where campaign = 'pool-bbbbbb'");
  // The one ready server: any other (pool-aaaaaa, unless a test above gave it out) is put away.
  await db.query("update campaigns set archived_at = now() where kind = 'pool' and name <> 'pool-bbbbbb' and archived_at is null");
  health.set(s1.origin, readyAnswer(s1));
  Object.assign(hq, { stripe: 'live', seal: true, origins: true, counts: {}, rows: [], review: [] });
  await db.query("update signup_settings set mode = 'preview', per_day = 10, total = 25, breaker_at = null, auto_address = false where id = 1");
};
const closeDay = async () => {
  forgetAll();
  if (s1) health.delete(s1.origin);
  Object.assign(hq, { stripe: 'test', seal: true, origins: true, counts: {}, rows: [], review: [] });
  await db.exec('delete from selfserve');
  await db.query("update signup_settings set mode = 'off', per_day = 0, total = 0, breaker_at = null where id = 1");
};

test('HQ’s desk says what it is missing: the setting by name, the server by name, and what happens until it is set; an older HQ that doesn’t say is never shown as missing it', async () => {
  await openDay();
  try {
    // Nothing missing: neither line.
    await round();
    let { body } = await page();
    assert.match(flat(body), /HQ’s sign-up desk Answering: \d+ s ago\. Stripe: live key Turnstile: on Email: off At HQ: /);
    assert.doesNotMatch(body, /BASE_TWO_STEP_KEY|BASE_FORM_ORIGINS/);
    assert.equal(waitlistOn(body), null);
    // It can't seal the first sign-in link.
    hq.seal = false;
    await round();
    ({ body } = await page());
    assert.ok(body.includes(`<p class="oc-warn">${SEAL_WORDS}</p>`), 'a warning line, as the box’s others are');
    assert.ok(body.indexOf(SEAL_WORDS) > body.indexOf('<h2 id="desk">') && body.indexOf(SEAL_WORDS) < body.indexOf('<h2 id="ready">'), 'in HQ’s sign-up desk');
    assert.doesNotMatch(body, /BASE_FORM_ORIGINS/);
    assert.equal(waitlistOn(body), SEAL_LINE);
    assert.equal(shutOn(body), null, 'the form still shows: it offers the waitlist');
    // No page is allowed to send it the form or read its answers: the form
    // at base.win/start can't reach HQ at all, so it shows no form. Nobody
    // goes on the waitlist, and the page never says they do.
    Object.assign(hq, { seal: true, origins: false });
    await round();
    ({ body } = await page());
    assert.ok(body.includes(`<p class="oc-warn">${ORIGINS_WORDS}</p>`));
    assert.doesNotMatch(body, /BASE_TWO_STEP_KEY/);
    assert.equal(shutOn(body), ORIGINS_LINE);
    assert.ok(body.includes(`<p class="oc-warn">Nobody can sign up now: ${ORIGINS_LINE}. The form at base.win/start says “Sign-ups open soon”.</p>`));
    assert.ok(body.indexOf('Nobody can sign up now') > body.indexOf('<h1>Sign-ups</h1>') && body.indexOf('Nobody can sign up now') < body.indexOf('<h2 id="now">'), 'at the top');
    assert.doesNotMatch(body, /are going on the waitlist|would go on the waitlist/);
    // Both: nobody can sign up; and once somebody can, the waitlist.
    Object.assign(hq, { seal: false, origins: false });
    await round();
    ({ body } = await page());
    assert.ok(body.includes(SEAL_WORDS) && body.includes(ORIGINS_WORDS));
    assert.deepEqual([shutOn(body), thenOn(body), waitlistOn(body)], [ORIGINS_LINE, SEAL_LINE, null]);
    assert.ok(body.indexOf('Nobody can sign up now') < body.indexOf('Once somebody can'), 'what stops everyone first');
    // While sign-ups are off the desk's box still says so (it can be set before they open); nobody is being waitlisted.
    await db.query("update signup_settings set mode = 'off' where id = 1");
    ({ body } = await page());
    assert.ok(body.includes(SEAL_WORDS) && body.includes(ORIGINS_WORDS));
    assert.deepEqual([shutOn(body), thenOn(body), waitlistOn(body)], [null, null, null]);
    await db.query("update signup_settings set mode = 'preview' where id = 1");
    // An older HQ, whose answer has neither: nothing is said to be missing, and nobody is said to be waitlisted.
    Object.assign(hq, { seal: undefined, origins: undefined });
    forgetAll();
    assert.equal((await round()).pushed, 'ok');
    ({ body } = await page());
    assert.match(flat(body), /HQ’s sign-up desk Answering: \d+ s ago\. Stripe: live key Turnstile: on Email: off At HQ: /);
    assert.doesNotMatch(body, /BASE_TWO_STEP_KEY|BASE_FORM_ORIGINS|can’t seal|allowed to send|Nobody can sign up/);
    assert.equal(waitlistOn(body), null);
    // Set again at HQ: the lines go with its next answer.
    Object.assign(hq, { seal: false, origins: false });
    await round();
    assert.ok((await page()).body.includes(SEAL_WORDS));
    Object.assign(hq, { seal: true, origins: true });
    await round();
    ({ body } = await page());
    assert.doesNotMatch(body, /BASE_TWO_STEP_KEY|BASE_FORM_ORIGINS/);
    // No secret, id or Render host comes with either line.
    assert.doesNotMatch(SEAL_WORDS + ORIGINS_WORDS, /onrender\.com|srv-|dpg-|https?:\/\//);
  } finally { await closeDay(); }
});

// HQ limits tries at the form by each visitor's address, which it reads
// from the addresses its proxies add to a request. It says how many came
// with this control centre's own call and how many it is set to trust:
// two counts, never an address.
test('HQ’s desk box: one warning line when HQ reads visitors’ addresses from the wrong place, with what to set; nothing when the two counts match or aren’t known', async () => {
  await openDay();
  try {
    const box = (body) => body.slice(body.indexOf('<h2 id="desk">'), body.indexOf('<h2 id="ready">'));
    const NOTHING = /wrong address|BASE_TRUSTED_PROXIES|prox(y|ies)/;
    // They match, as HQ ships: nothing.
    Object.assign(hq, { old: false, hops: 1, proxies: 1 });
    await round();
    let { body } = await page();
    assert.match(flat(box(body)), /HQ’s sign-up desk Answering: \d+ s ago\./);
    assert.doesNotMatch(body, NOTHING);
    // Two came with the call, and it trusts one: the line, once, in the desk's box, as its other warnings are.
    Object.assign(hq, { hops: 2, proxies: 1 });
    await round();
    ({ body } = await page());
    const TWO = 'HQ may be counting visitors by the wrong address: this control centre’s call reached it through 2 proxies, and it is set for 1. If so, its limits by address (tries at the form, and 2 unpaid payment pages at once) hit everyone at once, or nobody. Set BASE_TRUSTED_PROXIES to 2 on base-win-hq. (If hq.base.win has a proxy of its own in front of Render, visitors pass through that one too: add it to the number.)';
    assert.ok(box(body).includes(`<p class="oc-warn">${TWO}</p>`));
    assert.equal([...body.matchAll(/BASE_TRUSTED_PROXIES/g)].length, 1, 'one line');
    assert.equal(proxyWarning({ hops: 2, proxies: 1 }), TWO);
    // The other way about: what to set is always how many came with the call.
    Object.assign(hq, { hops: 1, proxies: 3 });
    await round();
    ({ body } = await page());
    assert.ok(box(body).includes('<p class="oc-warn">HQ may be counting visitors by the wrong address: this control centre’s call reached it through 1 proxy, and it is set for 3. If so, its limits by address (tries at the form, and 2 unpaid payment pages at once) hit everyone at once, or nobody. Set BASE_TRUSTED_PROXIES to 1 on base-win-hq. (If hq.base.win has a proxy of its own in front of Render, visitors pass through that one too: add it to the number.)</p>'));
    // Set at HQ: the line goes with its next answer.
    Object.assign(hq, { hops: 1, proxies: 1 });
    await round();
    assert.doesNotMatch((await page()).body, NOTHING);
    // Not known: one count missing, not a whole number, or out of range; or
    // a call that came through no proxy at all, which says nothing of how
    // a visitor's does. Nothing is said.
    for (const [hops, proxies] of [[undefined, undefined], [2, undefined], [undefined, 2], [11, 1], [2, 0], [2, 101], ['2', 1], [2, '1'], [2.5, 1], [-1, 1], [null, 1], [0, 1], [0, 2]]) {
      Object.assign(hq, { hops, proxies });
      await round();
      assert.doesNotMatch((await page()).body, NOTHING, JSON.stringify([hops, proxies]));
    }
    // An older HQ says neither: nothing, and its box is as it was.
    Object.assign(hq, { old: true, hops: 2, proxies: 1 });
    forgetAll();
    assert.equal((await round()).pushed, 'ok');
    ({ body } = await page());
    assert.match(flat(box(body)), /HQ’s sign-up desk Answering: \d+ s ago\. Stripe: live key Turnstile: on Email: off At HQ: /);
    assert.doesNotMatch(body, NOTHING);
    // From the view alone: only whole numbers ever reach the line.
    for (const desk of [null, {}, { hops: 2 }, { proxies: 1 }, { hops: '3', proxies: 1 }, { hops: 3, proxies: '<b>' }, { hops: 0, proxies: 1 }, { hops: 4, proxies: 4 }]) assert.equal(proxyWarning(desk), null, JSON.stringify(desk));
  } finally {
    Object.assign(hq, { old: false, hops: 1, proxies: 1 });
    await closeDay();
  }
});

test('one line at the top when a new sign-up would be put on the waitlist: each reason with what to do, agreeing with how many HQ was told; nothing when one would get a place', async () => {
  await openDay();
  const told = () => hq.states.at(-1).capacity;
  // A round, then the page: [the line or null, how many HQ was just told, how many the page says HQ was told].
  const look = async () => {
    const out = await round();
    assert.equal(out.pushed, 'ok');
    const { body } = await page();
    const said = /HQ was told (?:Preview|Open), (\d+) more now/.exec(flat(body));
    assert.ok(said, 'the page says what HQ was told');
    assert.equal(Number(said[1]), told(), 'the page and HQ have one number');
    assert.equal(out.capacity, told());
    return [waitlistOn(body), told(), body];
  };
  // n sign-ups given a server that long ago.
  const taken = async (n, ago) => {
    for (let i = 0; i < n; i += 1) {
      await db.query(`insert into selfserve (signup_id, campaign, pool, kind, state, claimed_at)
        values ($1, 'harbourside', 'pool-zzzzzz', 'organization', 'live', now() - $2::interval)`, [randomBytes(16).toString('base64url'), ago]);
    }
  };
  const set = (sql) => db.query(`update signup_settings set ${sql} where id = 1`);
  try {
    // A place is free: nothing new on the page.
    let [line, capacity, body] = await look();
    assert.deepEqual([line, capacity], [null, 1]);
    assert.doesNotMatch(body, /waitlist:|is charged|Nobody can sign up|didn’t take/);
    // The limit for a day is 0 (as it ships).
    await set('per_day = 0');
    [line, capacity, body] = await look();
    assert.deepEqual([line, capacity], ['the limit for a day is 0: set it under Now', 0]);
    // One line, a warning, near the top: under the heading and above Now.
    assert.equal([...body.matchAll(/New sign-ups are going on the waitlist/g)].length, 1);
    assert.ok(body.includes('<p class="oc-warn">New sign-ups are going on the waitlist: the limit for a day is 0: set it under Now. Nobody on the waitlist is charged. The waitlist holds 2,000 and takes 500 new in a day; past either, HQ keeps nothing from someone new.</p>'));
    // Only someone on the waitlist is promised no charge: one already on the payment page can pay until HQ closes that page.
    assert.doesNotMatch(flat(body), /Nobody is charged|nobody is charged\./);
    assert.ok(body.indexOf('New sign-ups are going on the waitlist') > body.indexOf('<h1>Sign-ups</h1>') && body.indexOf('New sign-ups are going on the waitlist') < body.indexOf('<h2 id="now">'));
    // The limit in all is 0.
    await set('per_day = 10, total = 0');
    assert.deepEqual((await look()).slice(0, 2), ['the limit in all is 0: set it under Now', 0]);
    // The day's limit reached.
    await set('per_day = 2, total = 25');
    await taken(2, '2 hours');
    assert.deepEqual((await look()).slice(0, 2), ['the limit for a day is reached (2 of 2 in the last day): raise it under Now, or wait', 0]);
    await set('per_day = 3');
    assert.deepEqual((await look()).slice(0, 2), [null, 1], 'raised: a place again');
    // The limit in all reached.
    await db.exec('delete from selfserve');
    await db.query("update campaigns set archived_at = null where name = 'harbourside'");
    await set('per_day = 10, total = 1');
    assert.deepEqual((await look()).slice(0, 2), ['the limit in all is reached (1 of 1): raise it under Now (25 at most)', 0]);
    await db.query("update campaigns set archived_at = now() where name = 'harbourside'");
    await set('total = 25');
    // Six in the last hour.
    await taken(6, '10 minutes');
    assert.deepEqual((await look()).slice(0, 2), ['6 sign-ups were given a server in the last hour, the most in an hour: the next is taken within the hour', 0]);
    await db.exec('delete from selfserve');
    assert.deepEqual((await look()).slice(0, 2), [null, 1]);
    // No ready server answers as ready.
    health.delete(s1.origin);
    forgetAll();
    assert.deepEqual((await look()).slice(0, 2), [NO_READY_LINE, 0]);
    health.set(s1.origin, readyAnswer(s1));
    forgetAll();
    assert.deepEqual((await look()).slice(0, 2), [null, 1]);
    // Sales paused.
    await set('breaker_at = now()');
    assert.deepEqual((await look()).slice(0, 2), ['sales are paused after two set-ups failed: look at the rows below, then press Resume sales under Now', 0]);
    await set('breaker_at = null');
    // Every place is held by a sign-up that has paid at HQ: HQ was told 1, and one has paid.
    for (const k of ['paid', 'review', 'claiming']) {
      hq.counts = { [k]: 1 };
      assert.deepEqual((await look()).slice(0, 2), ['every place open now is taken by a sign-up that has paid at HQ and has no link yet (paid, held for review, or being set up): to take more at once, make another ready server on the Render page or raise the limits under Now', 1], k);
    }
    // One is on its payment page instead. It holds the place for its first
    // 10 minutes only, and HQ's count doesn't say how long it has been
    // there: the page says "may", and what an unpaid page holds.
    hq.counts = { checkout: 1 };
    [line, capacity, body] = await look();
    assert.deepEqual([line, capacity], [null, 1], 'not said as certain');
    assert.ok(body.includes('<p class="oc-warn">New sign-ups may be going on the waitlist: every place open now is taken if each payment page open at HQ still holds one. An unpaid payment page holds a place for its first 10 minutes; a payment made on it later is still taken. To take more at once, make another ready server on the Render page or raise the limits under Now. Nobody on the waitlist is charged. The waitlist holds 2,000 and takes 500 new in a day; past either, HQ keeps nothing from someone new.</p>'));
    assert.ok(body.indexOf('New sign-ups may be going') < body.indexOf('<h2 id="now">'));
    // With a reason that is certain, only that one is said.
    hq.counts = { checkout: 1, paid: 1 };
    [line, capacity, body] = await look();
    assert.match(line, /^every place open now is taken by a sign-up that has paid at HQ/);
    assert.doesNotMatch(body, /may be going/);
    hq.counts = { claimed: 3, waitlist: 5, problem: 1 };
    assert.deepEqual((await look()).slice(0, 2), [null, 1], 'ones with their server, on the waitlist or stopped hold no place');
    hq.counts = {};
    // HQ has no Stripe key.
    hq.stripe = 'missing';
    assert.deepEqual((await look()).slice(0, 2), ['HQ has no Stripe key it can use: set START_STRIPE_KEY on base-win-hq', 1]);
    // A test key: fine in Preview, not while Open.
    hq.stripe = 'test';
    assert.deepEqual((await look()).slice(0, 2), [null, 1]);
    await set("mode = 'open'");
    assert.deepEqual((await look()).slice(0, 2), ['HQ’s Stripe key is a test key, and Open needs the live one: set START_STRIPE_KEY on base-win-hq to the live key, or choose Preview under Now', 1]);
    hq.stripe = 'live';
    assert.deepEqual((await look()).slice(0, 2), [null, 1], 'Open, with a live key');
    // HQ hasn't taken what this side said in the last 2 minutes: its desk puts every new sign-up on the waitlist.
    await set("said_ok_at = now() - interval '100 seconds'");
    assert.equal(waitlistOn((await page()).body), null);
    await set("said_ok_at = now() - interval '130 seconds'");
    body = (await page()).body;
    assert.deepEqual([waitlistOn(body), shutOn(body)], [NOT_TAKEN_LINE, null]);
    assert.ok(!body.includes(GONE_WORDS));
    // Nor in the last 10: its desk takes no sign-up at all, so nobody is on the waitlist, and the page says what the desk does then.
    await set("said_ok_at = now() - interval '9 minutes 50 seconds'");
    assert.deepEqual([waitlistOn((await page()).body), shutOn((await page()).body)], [NOT_TAKEN_LINE, null]);
    await set("said_ok_at = now() - interval '10 minutes 10 seconds'");
    body = (await page()).body;
    assert.deepEqual([shutOn(body), waitlistOn(body), thenOn(body)], [GONE_LINE, null, null]);
    assert.ok(flat(body).includes(`Nobody can sign up now: ${GONE_LINE}. The form at base.win/start says “Sign-ups open soon”. ${GONE_WORDS}`), 'what the desk does then, straight after it');
    assert.ok(body.includes(`<p class="oc-warn">${GONE_WORDS}</p>`) && body.indexOf(GONE_WORDS) < body.indexOf('<h2 id="now">'));
    assert.equal(GONE_WORDS, 'After 10 minutes without word from this control centre, HQ’s desk keeps nothing sent from the form. While HQ’s server is up, it also closes the payment pages still open, a few a minute, as people visit the sign-up pages. A payment that still lands is kept as a paid sign-up.');
    assert.equal([...body.matchAll(/A payment that still lands/g)].length, 1, 'once');
    // It never has: its desk has nothing to go by, so the form shows no form, and nobody is on the waitlist.
    await set('said_ok_at = null');
    body = (await page()).body;
    assert.deepEqual([shutOn(body), waitlistOn(body), thenOn(body)], ['HQ has never taken what this control centre tells it (HQ’s sign-up desk, below, says why)', null, null]);
    assert.deepEqual((await look()).slice(0, 2), [null, 1], 'taken again');
    // Several at once: each said, in one line.
    await set('per_day = 0, total = 0');
    hq.seal = false;
    [line, capacity, body] = await look();
    assert.deepEqual([line, capacity], [`the limit for a day is 0: set it under Now; the limit in all is 0: set it under Now; ${SEAL_LINE}`, 0]);
    assert.equal([...body.matchAll(/New sign-ups are going on the waitlist/g)].length, 1, 'still one line');
    // Off: nobody can sign up at all, so the line is gone, whatever else is so.
    await set("mode = 'off'");
    await round();
    assert.equal(waitlistOn((await page()).body), null);
    hq.seal = true;
    // Before the runner's first round (as after a restart), the page counts the ready servers it shows as Ready.
    await set("mode = 'preview', per_day = 10, total = 25");
    await round();
    forgetAll();
    assert.equal(waitlistOn((await page()).body), null, 'pool-bbbbbb shows as Ready');
    await db.query("update checks set bootstrap = 'secret' where campaign = 'pool-bbbbbb'");
    body = (await page()).body;
    assert.match(flat(body), /pool-bbbbbb Size not saved · Failed: /);
    assert.equal(waitlistOn(body), NO_READY_LINE);
    // No secret, id or Render host is in any of it.
    assert.doesNotMatch(flat(body).match(WAITLIST_RE)[0], /onrender\.com|srv-|dpg-|127\.0\.0\.1/);
  } finally { await closeDay(); }
});

// HQ's gate (server/ext/start/store.js) answers "closed" before it ever
// gets to the waitlist: with its desk off, with nothing ever taken from
// the control centre, or while what it last took was Off. The form then
// shows "Sign-ups open soon" and no form. The page says that, never "on
// the waitlist", and says at once when HQ didn't take a call.
test('HQ’s desk off, never told, or not taking what it is told: the page says nobody can sign up, in the form’s own words, and at once; never that they are on the waitlist', async () => {
  await openDay();
  const set = (sql) => db.query(`update signup_settings set ${sql} where id = 1`);
  const hqAt = (origin) => db.query("update environments set server_url = $1 where campaign = 'hq'", [origin]);
  const top = (body) => [shutOn(body), waitlistOn(body), thenOn(body), flat(body).includes(FAILING_LINE)];
  const DESK_OFF = 'HQ’s sign-up desk is off (HQ’s sign-up desk, below, says what to set)';
  try {
    // All well: no line.
    assert.equal((await round()).pushed, 'ok');
    let { body } = await page();
    assert.deepEqual(top(body), [null, null, null, false]);
    assert.match(flat(body), /HQ was told Preview, 1 more now, just now Who can sign up/);

    // START_DESK isn't on at HQ: every call is answered "not here". Said on the very next page, not 2 minutes on.
    const off = await listen(() => [404, { error: 'not here' }]);
    await hqAt(off.origin);
    assert.equal((await round()).pushed, 'failed');
    ({ body } = await page());
    assert.deepEqual(top(body), [DESK_OFF, null, null, false]);
    assert.ok(body.includes(`<p class="oc-warn">Nobody can sign up now: ${DESK_OFF}. The form at base.win/start says “Sign-ups open soon”.</p>`));
    assert.ok(body.includes('<p class="oc-warn">HQ’s desk is off (START_DESK isn’t on at base-win-hq).</p>'), 'the desk’s box says what to set');
    assert.ok(body.indexOf('Nobody can sign up now') < body.indexOf('<h2 id="now">') && body.indexOf('START_DESK') > body.indexOf('<h2 id="desk">'));
    assert.match(flat(body), /HQ was told Preview, 1 more now, just now, but HQ didn’t take it Who can sign up/, 'what HQ didn’t take isn’t shown as told');
    assert.doesNotMatch(body, /on the waitlist:/);
    // The same from the start (HQ has never taken anything), and two minutes on: still its desk off, and only that.
    await set('said_ok_at = null');
    assert.deepEqual(top((await page()).body), [DESK_OFF, null, null, false]);
    await set("said_ok_at = now() - interval '10 minutes'");
    assert.deepEqual(top((await page()).body), [DESK_OFF, null, null, false]);
    // With something else that would hold a sign-up back: nobody can sign up, and then the waitlist.
    await set('per_day = 0');
    await round();
    ({ body } = await page());
    assert.deepEqual(top(body), [DESK_OFF, null, 'the limit for a day is 0: set it under Now', false]);
    await set('per_day = 10');
    // Off: the page says sign-ups are off, and no more.
    await set("mode = 'off'");
    forgetAll();
    assert.equal((await round()).pushed, 'failed');
    ({ body } = await page());
    assert.deepEqual(top(body), [null, null, null, false]);
    assert.match(flat(body), /HQ was told Off, just now, but HQ didn’t take it/);
    // Preview chosen a moment ago, the runner not round again yet: the last try (Off, not taken) already says its desk is off.
    await set("mode = 'preview'");
    assert.deepEqual(top((await page()).body), [DESK_OFF, null, null, false]);

    // HQ answers, but doesn't take the call (500): nothing is wrong for a new sign-up yet, and the page says what comes.
    const broken = await listen(() => [500, { error: 'something went wrong' }]);
    await hqAt(hq.origin);
    assert.equal((await round()).pushed, 'ok');
    await hqAt(broken.origin);
    assert.equal((await round()).pushed, 'failed');
    ({ body } = await page());
    assert.deepEqual(top(body), [null, null, null, true]);
    assert.ok(body.includes(`<p class="oc-warn">${FAILING_LINE}</p>`));
    assert.ok(body.includes('The last call to HQ didn’t go through (http-500).'));
    // Two minutes after the last thing it took: the waitlist.
    await set("said_ok_at = now() - interval '130 seconds'");
    assert.deepEqual(top((await page()).body), [null, NOT_TAKEN_LINE, null, false]);
    // No answer from HQ at all (nothing listens there): the waitlist if it answers the form, and no form if it answers nobody.
    await hqAt('http://127.0.0.1:9');
    assert.equal((await round()).pushed, 'failed');
    ({ body } = await page());
    assert.deepEqual(top(body), [null, 'HQ hasn’t answered this control centre in the last 2 minutes (HQ’s sign-up desk, below, says why); if it isn’t answering anyone, the form says “Sign-ups open soon” instead, and 10 minutes after the last thing HQ took it says so to everyone', null, false]);
    // Ten minutes after the last thing it took: nobody can sign up, whatever the last try met, with what would hold a sign-up back after.
    await set("said_ok_at = now() - interval '11 minutes'");
    ({ body } = await page());
    assert.deepEqual(top(body), [GONE_LINE, null, null, false]);
    assert.ok(flat(body).includes(GONE_WORDS));
    await hqAt(broken.origin);
    assert.equal((await round()).pushed, 'failed');
    await set('per_day = 0');
    ({ body } = await page());
    assert.deepEqual(top(body), [GONE_LINE, null, 'the limit for a day is 0: set it under Now', false]);
    await set('per_day = 10');
    await hqAt('http://127.0.0.1:9');

    // HQ still goes by Off, the last thing it took: Preview was chosen a moment ago.
    await hqAt(hq.origin);
    await set("mode = 'off'");
    forgetAll();
    assert.equal((await round()).pushed, 'ok');
    await set("mode = 'preview'");
    ({ body } = await page());
    assert.deepEqual(top(body), ['HQ still goes by Off, the last thing it took from here (it is told every 15 seconds: look again in a moment)', null, null, false]);
    assert.match(flat(body), /Preview: only someone with today’s link can sign up\. .*HQ was told Off, just now Who can sign up/);
    // Told: the line goes.
    assert.equal((await round()).pushed, 'ok');
    assert.deepEqual(top((await page()).body), [null, null, null, false]);

    // Open chosen a moment ago (HQ's key is live): HQ still goes by Preview until it is told, so only today's link gets the form.
    await set("mode = 'open'");
    ({ body } = await page());
    assert.deepEqual(top(body), [null, null, null, false]);
    assert.ok(body.includes('<p class="oc-warn">Only someone with today’s preview link can sign up yet: HQ still goes by Preview, the last thing it took from here (it is told every 15 seconds: look again in a moment). For anyone else the form at base.win/start says “Sign-ups open soon”.</p>'));
    assert.match(flat(body), /Open: anyone can sign up at base\.win\/start\. .*HQ was told Preview, 1 more now/);
    assert.equal((await round()).pushed, 'ok');
    ({ body } = await page());
    assert.deepEqual(top(body), [null, null, null, false]);
    assert.doesNotMatch(body, /today’s preview link can sign up yet/);
    assert.match(flat(body), /HQ was told Open, 1 more now/);
    await set("mode = 'preview'");
    await round();

    // A limit raised a moment ago: HQ still goes by none until it is told.
    await set('per_day = 0');
    await round();
    assert.equal(waitlistOn((await page()).body), 'the limit for a day is 0: set it under Now');
    await set('per_day = 5');
    ({ body } = await page());
    assert.deepEqual(top(body), [null, 'there is room again, but HQ still goes by none, the last thing it took from here (it is told every 15 seconds: look again in a moment)', null, false]);
    assert.match(flat(body), /HQ was told Preview, 0 more now/);
    await round();
    assert.deepEqual(top((await page()).body), [null, null, null, false]);
    // Nothing of HQ's own words, and no address, id or secret, is in any of these lines.
    for (const words of [DESK_OFF, FAILING_LINE, NOT_TAKEN_LINE, ORIGINS_LINE, GONE_LINE, GONE_WORDS]) assert.doesNotMatch(words, /onrender\.com|127\.0\.0\.1|https?:\/\/|srv-|dpg-/);
  } finally {
    await hqAt(hq.origin);
    await closeDay();
  }
});

// Whatever HQ's answer holds, the page shows only its own fixed words and
// numbers: nothing HQ sent is put on the page as it came.
test('a broken or hostile answer from HQ puts nothing of its own on the page: fixed words and whole numbers only', async () => {
  await openDay();
  const hqAt = (origin) => db.query("update environments set server_url = $1 where campaign = 'hq'", [origin]);
  const MARK = '<script>alert(1)</script>';
  try {
    const hostile = await listen((got) => (got.path.endsWith('/state') ? [200, {
      ok: true,
      desk: { stripe: MARK, turnstile: MARK, email: MARK, seal: MARK, origins: MARK, [MARK]: MARK },
      counts: { checkout: MARK, paid: 1.5, review: -4, claiming: '9', waitlist: 3, [MARK]: 7, problem: null },
    }] : [200, { rows: MARK, review: [{ id: MARK, slug: MARK }, MARK, null] }]));
    await hqAt(hostile.origin);
    assert.equal((await round()).pushed, 'ok');
    let { status, body } = await page();
    assert.equal(status, 200);
    assert.ok(!body.includes('<script>alert') && !body.includes('alert(1)'), 'nothing of its answer, as markup or as words');
    // The one place HQ's own words are shown (a sign-up it holds for review: its name, its organization, why): as text, never as markup.
    const held = randomBytes(16).toString('base64url');
    const wordy = await listen((got) => (got.path.endsWith('/state') ? [200, { ok: true, desk: { stripe: 'live', seal: true, origins: true }, counts: {} }]
      : [200, { rows: [], review: [{ id: held, slug: MARK, org_name: `Riverton ${MARK}`, kind: MARK, review_why: `"><img src=x onerror=alert(2)>`, paid_at: MARK }] }]));
    await hqAt(wordy.origin);
    assert.equal((await round()).pushed, 'ok');
    ({ status, body } = await page());
    assert.equal(status, 200);
    assert.ok(body.includes('Riverton &lt;script&gt;alert(1)&lt;/script&gt;') && body.includes('&lt;img src=x onerror=alert(2)&gt;'), 'shown as the text it is');
    assert.ok(!body.includes('<script>alert') && !body.includes('<img src=x'), 'never as markup');
    await hqAt(hostile.origin);
    forgetAll();
    assert.equal((await round()).pushed, 'ok');
    ({ status, body } = await page());
    // What it didn't say as yes or no is not known, and never a reason; a key that isn't one of the three is no key.
    assert.doesNotMatch(body, /BASE_TWO_STEP_KEY|BASE_FORM_ORIGINS|Nobody can sign up/);
    assert.match(flat(body), /Stripe: no key Turnstile: off Email: off At HQ: 0 paid, without their link yet · 0 held for review · 0 with a problem · 3 on the waitlist\./);
    assert.equal(waitlistOn(body), 'HQ has no Stripe key it can use: set START_STRIPE_KEY on base-win-hq');
    // An answer that isn't an object at all, or says its desk is an array.
    for (const answer of [[200, { ok: true, desk: [MARK], counts: [MARK] }], [200, { ok: true, desk: MARK, counts: MARK }]]) {
      const odd = await listen(() => answer);
      await hqAt(odd.origin);
      forgetAll();
      assert.equal((await round()).pushed, 'ok');
      const again = (await page()).body;
      assert.ok(!again.includes('alert(1)'));
      assert.doesNotMatch(again, /BASE_TWO_STEP_KEY|BASE_FORM_ORIGINS/);
    }
  } finally {
    await hqAt(hq.origin);
    await closeDay();
  }
});

// A sign-up's set-up needs its details, which the control centre keeps in
// memory only. Its card, built from rows alone: what it waits on, what HQ
// said of it, or that its details are gone and what the owner can do.
test('a sign-up part-way through: its card says what it waits on, what HQ said of it, or that its details are gone and what to do; Try again only where it can go on', () => {
  const row = { signup_id: randomBytes(16).toString('base64url'), slug: 'riverton', org: 'Riverton Example Society', kind: 'organization', state: 'claimed', host: null, details: false, details_from: 'asking', heard: true };
  const body = (more = {}) => String(signupsPage({
    s: { mode: 'open', per_day: 10, total: 25, temp_link: true, auto_address: false }, n: { day: 1, hour: 1, kept: 1 },
    said: { desk: null, told: null, pulled: null, review: [], ready: null }, signups: [{ ...row, ...more }], address: { why: 'no-dns', on: false },
  }));
  const card = (more) => flat(body(more));
  const HEAD = 'riverton Riverton Example Society · Organization ';
  const REST = ' Its set-up waits here, and takes no turn from the ones behind it.';
  // Its details are here: nothing more to say.
  let words = card({ details: true, details_from: 'here' });
  assert.ok(words.includes(`${HEAD}Given a server: setting it up Paid`));
  assert.doesNotMatch(words, /waiting for|details are gone|sent no details/);
  // HQ hasn't taken a number of places worked out after this one was given its server: its set-up waits for that.
  assert.ok(card({ details: true, details_from: 'here', heard: false }).includes(`${HEAD}Given a server: setting it up · waiting until HQ has taken the new number of places Paid`));
  // Not here, and HQ is being asked (or hasn't answered yet): waiting, with no warning.
  for (const from of ['asking', 'unknown']) {
    words = card({ details_from: from });
    assert.ok(words.includes(`${HEAD}Given a server: setting it up · waiting for its details from HQ Paid`), from);
    assert.doesNotMatch(body({ details_from: from }), /oc-warn">(?:Its details are gone|HQ )/, from);
  }
  assert.ok(card({ state: 'bootstrapped', bootstrapped_at: new Date() }).includes(`${HEAD}Set up: sending the link to HQ · waiting for its details from HQ Paid`));
  // An HQ that can't send them again: gone, and what the owner can do.
  for (const state of ['claimed', 'bootstrapped']) {
    words = card({ state, details_from: 'older' });
    assert.ok(words.includes(' · its details are gone Paid'), state);
    assert.ok(body({ state, details_from: 'older' }).includes(`<p class="oc-warn">${DETAILS_GONE}</p>`), state);
  }
  // HQ answered, and sent no details: its own word for where the sign-up stands there.
  for (const [from, said] of [
    ['hq-refused', 'HQ has this sign-up as refused, and sends details only for one whose set-up it still waits on.'],
    ['hq-cancelled', 'HQ has this sign-up as cancelled, and sends details only for one whose set-up it still waits on.'],
    ['hq-expired', 'HQ has this sign-up as expired, and sends details only for one whose set-up it still waits on.'],
    ['hq-review', 'HQ has this sign-up as held for review, and sends details only for one whose set-up it still waits on.'],
    ['hq-paid', 'HQ has this sign-up as paid, and not given out yet, and sends details only for one whose set-up it still waits on.'],
    ['hq-unknown', 'HQ says it has no sign-up with this one’s id, so it sent no details.'],
    ['hq-other', 'HQ sent no details for this sign-up, and didn’t say why in words this control centre knows.'],
    ['hq-<b>constructor</b>', 'HQ sent no details for this sign-up, and didn’t say why in words this control centre knows.'],
  ]) {
    words = card({ details_from: from });
    assert.ok(words.includes(`${HEAD}Given a server: setting it up · HQ sent no details for it Paid`), from);
    assert.ok(body({ details_from: from }).includes(`<p class="oc-warn">${said}${REST}</p>`), from);
    assert.doesNotMatch(body({ details_from: from }), /<b>|constructor/, 'only this page’s own words');
  }
  // A set-up that stopped. Try again is there while it can go on; with its details gone for good, the words instead.
  const stopped = { state: 'needs_person', problem: 'its server didn’t answer', tries: 5 };
  for (const from of ['here', 'asking', 'unknown']) {
    const page = body({ ...stopped, details: from === 'here', details_from: from });
    assert.match(page, /action="\/signups\/retry"/, from);
    assert.ok(!page.includes('Its details are gone'), from);
  }
  let page = body({ ...stopped, details_from: 'older' });
  assert.doesNotMatch(page, /action="\/signups\/retry"/);
  assert.ok(page.includes(`<p class="oc-warn">${DETAILS_GONE}</p>`));
  assert.ok(flat(page).includes(`${HEAD}Needs you: its server didn’t answer Paid`));
  // Its set-up done and its link sent (reported, connected, or only its address needing a person): its details aren't
  // needed for anything but a new link, and the card says only that, as it did.
  for (const more of [{ state: 'reported' }, { state: 'live', live_at: new Date() }, { state: 'needs_person', address_problem: 'taken' }]) {
    page = body({ ...more, details_from: 'older' });
    assert.ok(!page.includes(DETAILS_GONE) && !page.includes('its details are gone'), JSON.stringify(more));
    assert.ok(flat(page).includes('A new link needs the sign-up’s details, which this control centre keeps in memory only: they are gone since it restarted.'), JSON.stringify(more));
  }
  // The words name no person and no id.
  assert.doesNotMatch(DETAILS_GONE + DETAILS_NOT_KNOWN, /@|https?:\/\/|onrender|srv-|cus_|pi_/);
});

// A sign-up's card, built from rows alone: the step by hand says to add a
// DNS record only where one has to be added by hand.
test('the step by hand: with Cloudflare set up the press makes the DNS record too; without it, or with Render not connected, the record is added by hand', () => {
  const HOST = 'base-win-pool-abc123.onrender.com';
  const row = { signup_id: randomBytes(16).toString('base64url'), slug: 'riverton', org: 'Riverton Example Society', kind: 'organization', state: 'reported', host: HOST, details: true };
  const card = (address, more = {}) => flat(String(signupsPage({
    s: { mode: 'off', per_day: 0, total: 0, temp_link: true, auto_address: false }, n: { day: 0, hour: 0, kept: 0 },
    said: { desk: null, told: null, pulled: null, review: [], ready: null }, signups: [{ ...row, ...more }], address,
  })));
  const BY_HAND = `Its address: press Add its address on riverton’s page, then add a DNS record: riverton CNAME ${HOST}`;
  const BY_PRESS = 'Its address: press Add its address on riverton’s page. That press makes its DNS record in Cloudflare too, so there is nothing to add by hand unless that page says so.';
  // Without Cloudflare: the press, then the record by hand, as before.
  let words = card({ why: 'no-dns', on: false });
  assert.ok(words.includes(BY_HAND) && !words.includes('That press makes'));
  // With Cloudflare and Render both set up, and adding addresses by themselves off: the press alone, and no host.
  words = card({ why: null, on: false });
  assert.ok(words.includes(BY_PRESS));
  assert.ok(!words.includes('CNAME') && !words.includes(HOST) && !words.includes('then add a DNS record'));
  // The same for one never begun, given its server more than a day ago, while it is on.
  words = card({ why: null, on: true }, { address_begun: false, address_fresh: false });
  assert.ok(words.includes(BY_PRESS) && !words.includes('CNAME'));
  // Being added by itself: where it has got to, and no step by hand.
  words = card({ why: null, on: true }, { address_begun: true, address_fresh: true });
  assert.ok(words.includes('Address: Connecting: adding its address in Render, then making its DNS record') && !words.includes('Its address: press'));
  // Render not connected here: there is no press that makes a record, so the record is still by hand.
  words = card({ why: 'no-render', on: false });
  assert.ok(words.includes(BY_HAND) && !words.includes('That press makes'));
  // Connected: no step at all.
  words = card({ why: null, on: false }, { state: 'live', live_at: new Date() });
  assert.ok(!words.includes('Its address: press'));
  // (The same page, from its view alone: Preview with no code to make a link from says nobody can sign up.)
  const view = { s: { mode: 'preview', per_day: 10, total: 25, temp_link: true, auto_address: false }, n: { day: 0, hour: 0, kept: 0 }, said: { desk: null, told: null, pulled: null, review: [], ready: null } };
  assert.ok(flat(String(signupsPage({ ...view, waitlist: ['no-code'] }))).includes('Nobody can sign up now: Preview has no link today, because OPS_SECRET here is too short to make its code: set it on this control centre, or choose Open under Now. The form at base.win/start says “Sign-ups open soon”.'));
  assert.doesNotMatch(String(signupsPage({ ...view, waitlist: [] })), /Nobody can sign up|waitlist:/);
  // A limit that is reached says to raise it only while it can be raised (10 a day and 25 in all are the most there can be).
  const reached = (s, n) => flat(String(signupsPage({ ...view, s: { ...view.s, ...s }, n: { ...view.n, ...n }, waitlist: ['day-reached', 'total-reached'] })));
  assert.ok(reached({ per_day: 3, total: 8 }, { day: 3, kept: 8 }).includes('New sign-ups are going on the waitlist: the limit for a day is reached (3 of 3 in the last day): raise it under Now, or wait; the limit in all is reached (8 of 8): raise it under Now (25 at most). Nobody on the waitlist is charged.'));
  const most = reached({ per_day: 10, total: 25 }, { day: 10, kept: 25 });
  assert.ok(most.includes('the limit for a day is reached (10 of 10 in the last day): 10 a day is the most there can be, so wait; the limit in all is reached (25 of 25): 25 is the most there can be.'));
  assert.doesNotMatch(most, /raise it/);
  assert.doesNotMatch(String(signupsPage({ ...view, waitlist: ['not-a-reason', 'constructor', '__proto__'] })), /Nobody can sign up|waitlist:|function|\[object/, 'only its own words');
  // Nobody can sign up, and the only thing that would hold a place back after is a payment page that may still hold one: said as it may be.
  const maybe = flat(String(signupsPage({ ...view, waitlist: ['held-paying', 'not-told'] })));
  assert.ok(maybe.includes('Once somebody can, new sign-ups may go on the waitlist: every place open now is taken if each payment page open at HQ still holds one. An unpaid payment page holds a place for its first 10 minutes;'));
  assert.doesNotMatch(maybe, /New sign-ups (are|may be) going/);
  // Beside a reason that is certain, only the certain one is said.
  const certain = flat(String(signupsPage({ ...view, waitlist: ['held-paying', 'seal'] })));
  assert.ok(certain.includes(`New sign-ups are going on the waitlist: ${SEAL_LINE}. Nobody on the waitlist is charged.`));
  assert.doesNotMatch(certain, /may be going|may go|still holds one/);
  // HQ's desk has gone ten minutes without word: one line for it, then what its desk does, and no word of today's link.
  const quiet = flat(String(signupsPage({ ...view, waitlist: ['day-zero', 'gone'] })));
  assert.ok(quiet.includes(`Nobody can sign up now: ${GONE_LINE}. The form at base.win/start says “Sign-ups open soon”. ${GONE_WORDS} Once somebody can, new sign-ups would go on the waitlist: the limit for a day is 0: set it under Now. Nobody on the waitlist is charged.`));
  assert.doesNotMatch(String(signupsPage({ ...view, waitlist: ['not-taken'] })), /A payment that still lands/, 'only once its desk has gone that long');
  // An HQ whose desk is older than this release (its last answer said
  // nothing of how the call reached it): that desk has no ten-minute end,
  // no end to its waitlist, and holds a place for every payment page
  // still open, so the page says none of what this release's desk does.
  const olderView = { ...view, said: { ...view.said, desk: { at: Date.now(), stripe: 'live', turnstile: true, email: true, seal: null, origins: null, hops: null, proxies: null, counts: {} } } };
  const older = (waitlist) => flat(String(signupsPage({ ...olderView, waitlist })));
  const newer = (waitlist) => flat(String(signupsPage({ ...olderView, said: { ...olderView.said, desk: { ...olderView.said.desk, hops: 1, proxies: 1 } }, waitlist })));
  const OLD_NOT_TAKEN = 'New sign-ups are going on the waitlist: HQ hasn’t taken what this control centre told it in the last 2 minutes (HQ’s sign-up desk, below, says why). Nobody on the waitlist is charged. ';
  assert.ok(older(['not-taken']).includes(OLD_NOT_TAKEN));
  assert.ok(older(['not-answering']).includes('New sign-ups are going on the waitlist: HQ hasn’t answered this control centre in the last 2 minutes (HQ’s sign-up desk, below, says why); if it isn’t answering anyone, the form says “Sign-ups open soon” instead. Nobody on the waitlist is charged. '));
  assert.ok(older(['failing']).includes('HQ didn’t take the last thing this control centre told it (HQ’s sign-up desk, below, says why). If the next tries fail too, new sign-ups go on the waitlist 2 minutes after the last thing it took; if HQ isn’t answering anyone, the form says “Sign-ups open soon”.'));
  assert.ok(older(['held']).includes('New sign-ups are going on the waitlist: every place open now is taken by a sign-up that is under way at HQ and has no link yet (on its payment page, paid, held for review, or being set up): to take more at once, make another ready server on the Render page or raise the limits under Now. Nobody on the waitlist is charged. '));
  for (const waitlist of [['not-taken'], ['not-answering'], ['failing'], ['held'], ['day-zero'], ['day-zero', 'not-told']]) assert.doesNotMatch(older(waitlist), /10 minutes|2,000|500 new|holds a place|A payment that still lands/, waitlist.join());
  // This release's desk, by the same view: every one of them is said.
  assert.ok(newer(['not-taken']).includes(`New sign-ups are going on the waitlist: ${NOT_TAKEN_LINE}. Nobody on the waitlist is charged. The waitlist holds 2,000 and takes 500 new in a day; past either, HQ keeps nothing from someone new.`));
  assert.ok(newer(['failing']).includes(FAILING_LINE));
  assert.ok(newer(['held']).includes('taken by a sign-up that has paid at HQ and has no link yet (paid, held for review, or being set up)'));
  // No card offers New link (no sign-up here): nothing is said of how one arrives.
  assert.doesNotMatch(String(signupsPage({ ...view, waitlist: [] })), /New link/);
  // Render has confirmed it already (it was added by itself, then that was turned off, or Cloudflare was taken away): its
  // page has no Add its address to press, so the card sends nobody to one, and still shows no host.
  const CONFIRMED = 'Its address: Render has its address and has confirmed it, so nothing is left to add by hand. Look at what answers at riverton.base.win, and at how its server is on riverton’s page. It shows as Connected here by itself once its address answers from its server.';
  for (const address of [{ why: null, on: false }, { why: 'no-dns', on: false }, { why: 'no-render', on: false }]) {
    words = card(address, { address_step: 'done', address_begun: true, address_fresh: true });
    assert.ok(words.includes(CONFIRMED), JSON.stringify(address));
    assert.ok(!words.includes('press Add its address') && !words.includes('CNAME') && !words.includes(HOST) && !words.includes('onrender.com'));
  }
  // Render only lists it so far: the step by hand as it was.
  words = card({ why: null, on: false }, { address_step: 'check', address_begun: true, address_fresh: true });
  assert.ok(words.includes(BY_PRESS) && !words.includes('Render has its address'));
  // While it is being added by itself: where it has got to, as ever.
  words = card({ why: null, on: true }, { address_step: 'done', address_begun: true, address_fresh: true });
  assert.ok(words.includes('Address: Connecting: Render has confirmed it, waiting for it to answer') && !words.includes('Its address:'));
});
