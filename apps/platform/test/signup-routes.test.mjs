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
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { baseEnv, freshApp, setUp, browser, codeNow } from './helpers.mjs';
import { fakeHq, fakeServer, readyAnswer, paid, APPLICANT, closeAll } from './fake-signup.mjs';

baseEnv();
process.env.OPS_ALLOW_LOCAL = '1';
after(closeAll);
const { makeRunner, forgetAll } = await import('../signup-runner.mjs');
const { previewCode, previewLink } = await import('../signup-claim.mjs');
const { createCampaign } = await import('../campaigns.mjs');
const { makeApp } = await import('../server.mjs');
const { OPEN_NEEDS_MS } = await import('../signup-routes.mjs');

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
  // New link: the set-up again with the same request id, and the fresh link to HQ.
  let since = await seqNow();
  let res = await b.post('/signups/link', { id: row.id, code: await code() });
  assert.equal(res.status, 200);
  assert.match(flat(await res.text()), /A new link for riverton went to HQ\./);
  assert.equal(s0.calls.length, 2);
  assert.equal(s0.calls[1].request_id, row.id);
  assert.equal(hq.reports.at(-1).link.token, s0.links[1]);
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [['signup.link', operatorId, { slug: 'riverton', signup_id: row.id, ok: true }]]);
  // Its first manager has chosen a password: no new link.
  s0.answers.push([409, { error: 'the first manager has already set a password' }]);
  res = await b.post('/signups/link', { id: row.id, code: await code() });
  assert.equal(res.status, 409);
  assert.match(flat(await res.text()), /Its first manager has already chosen a password: no new link is needed\./);
  // After a restart its details are gone: the page says so, and New link says why.
  forgetAll();
  words = flat((await page()).body);
  assert.match(words, /A new link needs the sign-up’s details, which this control centre keeps in memory only: they are gone since it restarted\./);
  since = await seqNow();
  res = await b.post('/signups/link', { id: row.id, code: await code() });
  assert.equal(res.status, 409);
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.payload]), [['signup.link', { slug: 'riverton', signup_id: row.id, ok: false, why: 'forgotten' }]]);
  again();
  // Needs a person: Try again puts it back to its set-up, from its first try.
  await db.query("update selfserve set state = 'needs_person', problem = 'this server already has its campaign', tries = 3 where signup_id = $1", [row.id]);
  words = flat((await page()).body);
  assert.match(words, /Needs you: this server already has its campaign/);
  since = await seqNow();
  res = await b.post('/signups/retry', { id: row.id, code: await code() });
  assert.equal(res.status, 303);
  assert.deepEqual((await db.query('select state, tries, problem from selfserve where signup_id = $1', [row.id])).rows[0], { state: 'claimed', tries: 0, problem: null });
  assert.deepEqual((await lines(since)).map((l) => [l.action, l.operator_id, l.payload]), [['signup.retry', operatorId, { slug: 'riverton', signup_id: row.id }]]);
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
