// The sign-up runner (signup-runner.mjs), against a stand-in for HQ's
// sign-up desk and stand-ins for ready servers, each a listener on
// 127.0.0.1 (OPS_ALLOW_LOCAL=1, tests only) that checks every token the way
// the other side does (verify-platform.mjs, with the vector's public key):
// bw-ops.v1. for HQ, bw-boot.v1. for a ready server, each for that address,
// that path and that body. Health answers come through a stand-in fetcher,
// as in the poller's tests.
//   Off: HQ is told only "off", at most once a minute, and nothing else is asked.
//   Preview and open: how many may be taken now, and today's code as its hash only.
//   The lease: two runners on one database, one works.
//   A paid sign-up: claimed, set up, its link sent; the link kept nowhere.
//   A refusal needs a person; two within a day pause sales.
//   A set-up that doesn't go through is tried again, then needs a person.
//   A link HQ didn't take: the set-up again with the same request id.
//   The address watch: connected, and HQ told it is live.
//   HQ's desk: what it says it is missing is kept as yes or no; an older
//     HQ that doesn't say is not known, never "missing".
//   The last thing HQ took is kept apart from the last try: a try HQ
//     didn't take never changes it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { baseEnv, freshApp } from './helpers.mjs';
import { listen, fakeHq, fakeServer, readyAnswer, paid, APPLICANT, closeAll } from './fake-signup.mjs';

baseEnv();
process.env.OPS_ALLOW_LOCAL = '1';
after(closeAll);
const { makeRunner, forgetAll, setupBody, runnerSaid, BACKOFF_S } = await import('../signup-runner.mjs');
const { createCampaign } = await import('../campaigns.mjs');
const { previewCode } = await import('../signup-claim.mjs');
const { verifyLog } = await import('../log.mjs');

// Each server's /api/health, through the stand-in fetcher, by origin.
const health = new Map();
const asked = [];
const fetcher = async (url) => {
  asked.push(url);
  const h = health.get(new URL(url).origin);
  if (!h) { const e = new Error('ECONNREFUSED'); e.name = 'ECONNREFUSED'; throw e; }
  return { status: 200, ms: 3, body: JSON.stringify(h) };
};

const set = (db, s) => db.query(`update signup_settings set ${Object.keys(s).map((k, i) => `${k} = $${i + 1}`).join(', ')} where id = 1`, Object.values(s));
const OPEN = { mode: 'open', per_day: 10, total: 25 };
const rowOf = async (db, signupId) => (await db.query('select * from selfserve where signup_id = $1', [signupId])).rows[0];
const lines = async (db) => (await db.query("select action, campaign, operator_id, payload from ops_log where action like 'signup.%' order by seq")).rows;
const seconds = (row) => Math.round((new Date(row.next_try_at) - Date.now()) / 1000);
const allRows = async (db) => {
  let out = '';
  for (const t of ['campaigns', 'environments', 'checks', 'ops_log', 'selfserve', 'signup_settings', 'signup_actions']) out += JSON.stringify((await db.query(`select * from ${t}`)).rows);
  return out;
};

// Over the wire (npm run test:platform:pg) each file shares one database,
// and a fresh start removes every campaign: the sign-up rows, which name
// campaigns, go first.
let last = null;
const tidy = async () => { if (last && process.env.DATABASE_URL) await last.exec('delete from selfserve; delete from signup_actions'); };
after(tidy);

// A fresh world: the database, HQ at its address, and n ready servers
// (pool-aaaaaa the oldest), each answering as ready.
const world = async ({ servers: n = 1 } = {}) => {
  forgetAll();
  health.clear();
  asked.length = 0;
  await tidy();
  const { db } = await freshApp();
  last = db;
  await set(db, { mode: 'off', per_day: 0, total: 0, temp_link: true, breaker_at: null, resumed_at: null, lease_by: null, lease_until: null });
  const hq = await fakeHq();
  await db.query("update environments set server_url = $1 where campaign = 'hq'", [hq.origin]);
  const ready = [];
  for (let i = 0; i < n; i += 1) {
    const s = await fakeServer();
    s.name = `pool-${'abcdefg'[i].repeat(6)}`;
    await db.transaction((tx) => createCampaign(tx, { name: s.name, display: 'Ready server', kind: 'pool', serverUrl: s.origin }));
    await db.query("update environments set instance = $2, instance_at = now(), render_service = $3, render_db = $4 where campaign = $1", [s.name, s.instance, `srv-${s.name}-0000000000`, `dpg-${s.name}-0000000000`]);
    await db.query("update campaigns set created_at = now() - make_interval(mins => $2) where name = $1", [s.name, 60 - i]);
    health.set(s.origin, readyAnswer(s));
    ready.push(s);
  }
  return { db, hq, ready, runner: makeRunner({ db, me: 'runner-one', fetcher }) };
};

test('off: HQ is told only that sign-ups are off, at most once a minute, and nothing else is asked of anyone', async () => {
  const w = await world({ servers: 1 });
  w.hq.rows = [paid()];
  const out = await w.runner.round();
  assert.deepEqual(out, { ran: true, ready: [], capacity: 0, pushed: 'ok', claimed: null, setUp: [], watched: [] });
  assert.deepEqual(w.hq.states, [{ mode: 'off', capacity: 0, breaker: false, preview_hash: null, taken: ['hq', 'pool-aaaaaa', 'sample'], approve: [], refuse: [] }]);
  assert.deepEqual(w.hq.paid, [], 'no paid sign-ups asked for');
  assert.deepEqual(w.ready[0].calls, [], 'no server set up');
  assert.deepEqual(asked, [], 'no ready server asked how it is');
  assert.deepEqual(w.hq.bad, [], 'every call signed for HQ, this path and this body');
  for (const s of w.hq.seen) {
    assert.deepEqual([s.headers.authorization, s.headers.cookie, s.headers['content-type']], [undefined, undefined, 'application/json']);
  }
  // Again within the minute: nothing sent.
  assert.equal((await w.runner.round()).pushed, 'skipped');
  assert.equal(w.hq.states.length, 1);
  // What the Sign-ups page may show: what HQ was told and its desk; never a sign-up's details.
  const said = runnerSaid();
  assert.deepEqual([said.told.mode, said.told.capacity, said.told.ok, said.desk.stripe, said.desk.turnstile, said.pulled], ['off', 0, true, 'test', true, null]);
  assert.ok((await w.db.query('select said_ok_at from signup_settings')).rows[0].said_ok_at);
  assert.equal((await w.db.query('select count(*)::int as n from selfserve')).rows[0].n, 0);
  assert.deepEqual(await lines(w.db), []);
  // HQ's address not saved: nothing is sent, and the page says why.
  forgetAll();
  await w.db.query("update environments set server_url = null where campaign = 'hq'");
  assert.equal((await w.runner.round()).pushed, 'failed');
  assert.equal(runnerSaid().told.problem, 'no-address');
  assert.equal(w.hq.seen.length, 1);
});

// Off, and HQ not taking what it is told (its desk off answers 404): still
// at most once a minute, not every round.
test('off: a call HQ didn’t take is not sent again within the minute', async () => {
  const w = await world({ servers: 0 });
  const desk = await listen(() => [404, { error: 'not here' }]);
  await w.db.query("update environments set server_url = $1 where campaign = 'hq'", [desk.origin]);
  assert.equal((await w.runner.round()).pushed, 'failed');
  assert.equal(runnerSaid().told.problem, 'http-404');
  assert.equal((await w.runner.round()).pushed, 'skipped');
  assert.equal((await w.runner.round()).pushed, 'skipped');
  assert.equal(desk.seen.length, 1, 'one call in the minute');
  // Preview: told at once, whatever was said while off.
  await set(w.db, { mode: 'preview', per_day: 1, total: 1 });
  assert.equal((await w.runner.round()).pushed, 'failed');
  assert.equal(desk.seen.filter((s) => s.path === '/start/api/ops/state').length, 2);
});

test('preview and open: HQ is told how many may be taken now (ready servers that answer as ready, within the limits), and today’s code only as its hash', async () => {
  const w = await world({ servers: 3 });
  await set(w.db, { mode: 'preview', per_day: 2, total: 25 });
  let out = await w.runner.round();
  assert.deepEqual(out.ready, ['pool-aaaaaa', 'pool-bbbbbb', 'pool-cccccc'], 'oldest first');
  assert.equal(out.capacity, 2, 'the day’s limit');
  let st = w.hq.states.at(-1);
  assert.deepEqual([st.mode, st.capacity, st.breaker], ['preview', 2, false]);
  assert.equal(st.preview_hash, createHash('sha256').update(previewCode()).digest('hex'));
  assert.match(st.preview_hash, /^[0-9a-f]{64}$/);
  assert.match(previewCode(), /^[a-z2-7]{10}$/);
  assert.ok(!w.hq.seen.some((s) => s.body.includes(previewCode())), 'the code itself never goes');
  assert.equal(w.hq.paid.length, 1, 'the paid sign-ups asked for');
  assert.deepEqual(w.hq.paid[0], { limit: 5 });
  // A ready server that doesn't say its set-up comes signed, or isn't answering, isn't counted.
  forgetAll();
  health.set(w.ready[0].origin, readyAnswer(w.ready[0], { bootstrap: 'secret' }));
  health.delete(w.ready[1].origin);
  await set(w.db, OPEN);
  out = await w.runner.round();
  assert.deepEqual([out.ready, out.capacity], [['pool-cccccc'], 1]);
  st = w.hq.states.at(-1);
  assert.deepEqual([st.mode, st.capacity, st.preview_hash], ['open', 1, null]);
  // Each ready server is asked at its own Render address, at most once a minute.
  const before = asked.length;
  await w.runner.round();
  assert.equal(asked.length, before, 'asked again only after a minute');
  // Six an hour, ten a day and twenty-five in all, whatever else.
  forgetAll();
  health.set(w.ready[0].origin, readyAnswer(w.ready[0]));
  health.set(w.ready[1].origin, readyAnswer(w.ready[1]));
  await set(w.db, { total: 1 });
  await w.db.transaction((tx) => createCampaign(tx, { name: 'oldtown', display: 'Old Town', kind: 'client' }));
  await w.db.query("update campaigns set selfserve = true where name = 'oldtown'");
  assert.equal((await w.runner.round()).capacity, 0, 'one self-serve organization already, of one in all');
  // Paused: none, and HQ is told so.
  await set(w.db, { total: 25, breaker_at: new Date() });
  out = await w.runner.round();
  assert.deepEqual([out.ready, out.capacity, w.hq.states.at(-1).breaker, w.hq.states.at(-1).capacity], [[], 0, true, 0]);
  assert.deepEqual(w.hq.states.at(-1).taken, ['hq', 'oldtown', 'pool-aaaaaa', 'pool-bbbbbb', 'pool-cccccc', 'sample'], 'every name here, so HQ never sells one');
  assert.deepEqual(w.hq.bad, []);
});

test('the lease: with two runners on one database only one works, and the other takes over once the lease runs out', async () => {
  const w = await world();
  const other = makeRunner({ db: w.db, me: 'runner-two', fetcher });
  assert.equal((await w.runner.round()).ran, true);
  assert.deepEqual(await other.round(), { ran: false });
  assert.equal((await w.runner.round()).ran, true, 'its own lease again');
  const lease = (await w.db.query('select lease_by, lease_until > now() + interval \'50 seconds\' as held from signup_settings')).rows[0];
  assert.deepEqual([lease.lease_by, lease.held], ['runner-one', true], 'a minute long');
  // The first process stopped (a deploy): once its lease runs out, the other takes it.
  await w.db.query("update signup_settings set lease_until = now() - interval '1 second'");
  assert.equal((await other.round()).ran, true);
  assert.deepEqual(await w.runner.round(), { ran: false });
  // Both at once, the lease free: one of them works.
  await w.db.query('update signup_settings set lease_by = null, lease_until = null');
  const both = await Promise.all([w.runner.round(), other.round()]);
  assert.equal(both.filter((x) => x.ran).length, 1);
  // Started and stopped: its timer never keeps the process alive.
  const stop = makeRunner({ db: w.db, fetcher, everyMs: 60_000 }).start();
  assert.equal(typeof stop, 'function');
  stop();
});

test('a paid sign-up: claimed, set up on its server and its link sent to HQ, each call signed for where it goes; the link and the person are kept nowhere here', async () => {
  const w = await world({ servers: 2 });
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  const out = await w.runner.round();
  assert.equal(out.claimed, 'riverton');
  assert.deepEqual(out.setUp, [['riverton', 'reported']]);
  const [s0, s1] = w.ready;
  // The oldest ready server was given; the other is asked nothing.
  const ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.campaign, ss.pool, ss.kind, ss.state, ss.tries], ['riverton', 'pool-aaaaaa', 'organization', 'reported', 0]);
  assert.ok(ss.bootstrapped_at && ss.reported_at && !ss.live_at);
  assert.equal(new Date(ss.paid_at).toISOString(), row.paid_at);
  assert.deepEqual(s1.calls, []);
  // The set-up: bootstrap v2's body, built from HQ's row, at the server's own Render address.
  assert.deepEqual(s0.calls, [{
    v: 2, request_id: row.id, host: 'riverton.base.win', plan: 'free', kind: 'organization',
    campaign: { name: 'Riverton Example Society', office: null, country: 'CA', region: 'BC', city: 'Riverton', election_date: null },
    admin: APPLICANT, terms: row.terms,
    place: { tz: 'America/Vancouver', province: 'BC', city: 'Riverton', jurisdiction: 'bc-municipal', public_url: 'https://riverton.base.win' },
    first_use: ['people', 'events'],
  }]);
  // HQ is told: the one-time link, the Render address while the temporary link is on, and its own address.
  assert.equal(w.hq.reports.length, 1);
  const { link, ...rest } = w.hq.reports[0];
  assert.deepEqual(rest, { id: row.id, state: 'claimed', temp_origin: s0.origin, live_origin: 'https://riverton.base.win' });
  assert.equal(link.token, s0.links[0]);
  assert.ok(Date.parse(link.expires_at) > Date.now());
  assert.deepEqual(w.hq.bad, []);
  // The log: which sign-up and which ready server, by no operator; nothing about anyone.
  assert.deepEqual(await lines(w.db), [
    { action: 'signup.claim', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', pool: 'pool-aaaaaa', signup_id: row.id } },
    { action: 'signup.setup', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', signup_id: row.id } },
    { action: 'signup.sent', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', signup_id: row.id } },
  ]);
  assert.equal((await verifyLog(w.db)).ok, true);
  const rows = await allRows(w.db);
  for (const never of [link.token, APPLICANT.name, APPLICANT.email, APPLICANT.phone, ...w.hq.seen.concat(s0.seen).map((s) => s.headers['x-base-token'])]) {
    assert.ok(!rows.includes(never), `the rows hold ${never.slice(0, 12)}…`);
  }
  assert.ok(!JSON.stringify(runnerSaid()).includes(APPLICANT.email), 'nor does what the page is shown');
  // HQ still lists it a while: it is never claimed twice, and nothing more is asked of its server.
  const next = await w.runner.round();
  assert.deepEqual([next.claimed, next.setUp], [null, []]);
  assert.equal(s0.calls.length, 1);
  assert.equal(w.hq.reports.length, 1);
  assert.equal((await w.db.query('select count(*)::int as n from selfserve')).rows[0].n, 1);
  // With the temporary link off, HQ isn't given the Render address.
  await set(w.db, { temp_link: false });
  const second = paid({ slug: 'lakeside', org_name: 'Lakeside Example', kind: 'candidate', office: 'Mayor', election_date: '2027-10-16' });
  w.hq.rows = [second];
  assert.equal((await w.runner.round()).claimed, 'lakeside');
  assert.deepEqual(Object.keys(w.hq.reports.at(-1)).sort(), ['id', 'link', 'live_origin', 'state']);
  assert.deepEqual(s1.calls[0].campaign, { name: 'Lakeside Example', office: 'Mayor', country: 'CA', region: 'BC', city: 'Riverton', election_date: '2027-10-16' }, 'an election’s day goes with it');
});

test('the set-up’s body: an election day only with an election, three first uses at most, the host from the chosen name', () => {
  const org = setupBody(paid({ election_date: '2027-10-16' }), 'riverton');
  assert.equal(org.campaign.election_date, null, 'none for an organization');
  for (const kind of ['candidate', 'slate', 'nomination']) assert.equal(setupBody(paid({ kind, election_date: '2027-10-16T00:00:00Z' }), 'x1').campaign.election_date, '2027-10-16');
  assert.equal(setupBody(paid({ kind: 'fundraising', election_date: '2027-10-16' }), 'x1').campaign.election_date, null);
  assert.deepEqual(setupBody(paid({ first_use: ['people', 'website', 'events', 'email', 7] }), 'x1').first_use, ['people', 'website', 'events']);
  assert.deepEqual(setupBody(paid({ first_use: 'people' }), 'x1').first_use, []);
  const b = setupBody(paid({ slug: 'ignored' }), 'riverton');
  assert.deepEqual([b.host, b.place.public_url, b.plan, b.v], ['riverton.base.win', 'https://riverton.base.win', 'free', 2]);
  assert.deepEqual(Object.keys(b), ['v', 'request_id', 'host', 'plan', 'kind', 'campaign', 'admin', 'terms', 'place', 'first_use']);
});

test('a refusal from its server (400 or 409) needs a person, in the server’s own words; two within a day pause sales until an operator resumes', async () => {
  const w = await world({ servers: 3 });
  await set(w.db, OPEN);
  const first = paid();
  w.ready[0].answers.push([409, { error: 'this server already has its campaign' }]);
  w.hq.rows = [first];
  let out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'needs-person']]);
  let ss = await rowOf(w.db, first.id);
  assert.deepEqual([ss.state, ss.problem, Boolean(ss.failed_at), ss.next_try_at], ['needs_person', 'this server already has its campaign', true, null]);
  assert.deepEqual((await lines(w.db)).at(-1), { action: 'signup.failed', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', signup_id: first.id, problem: 'this server already has its campaign' } });
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null, 'one isn’t enough to pause');
  assert.deepEqual(w.hq.reports, [{ id: first.id, state: 'problem', problem: 'this server already has its campaign' }],
    'HQ is told: the progress page says it stopped, the owner hears of it, and HQ stops handing it out');
  // It isn't tried again by itself.
  await w.runner.round();
  assert.equal(w.ready[0].calls.length, 1);
  // A second, refused with a 400: sales pause.
  const second = paid({ slug: 'lakeside', org_name: 'Lakeside Example' });
  w.ready[1].answers.push([400, { error: 'campaign.city: 1 to 80 characters' }]);
  w.hq.rows = [second];
  out = await w.runner.round();
  assert.deepEqual(out.setUp, [['lakeside', 'needs-person']]);
  ss = await rowOf(w.db, second.id);
  assert.deepEqual([ss.state, ss.problem], ['needs_person', 'campaign.city: 1 to 80 characters']);
  assert.deepEqual(w.hq.reports.at(-1), { id: second.id, state: 'problem', problem: 'campaign.city: 1 to 80 characters' });
  assert.ok((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, 'paused');
  assert.deepEqual((await lines(w.db)).at(-1), { action: 'signup.breaker', campaign: null, operator_id: null, payload: { failed: 2 } });
  // Paused: HQ is told, and nothing is claimed, whatever HQ holds.
  const third = paid({ slug: 'hillcrest', org_name: 'Hillcrest Example' });
  w.hq.rows = [third];
  out = await w.runner.round();
  assert.deepEqual([out.capacity, out.claimed, w.hq.states.at(-1).breaker, w.hq.states.at(-1).capacity], [0, null, true, 0]);
  assert.equal(await rowOf(w.db, third.id), undefined);
  // Resumed (the Sign-ups page): the two before it don't pause sales again.
  await set(w.db, { breaker_at: null, resumed_at: new Date() });
  out = await w.runner.round();
  assert.equal(out.claimed, 'hillcrest');
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null);
});

test('a set-up that doesn’t go through is tried again after 30 s, 1, 2, 5 and 10 minutes, with the same request id, then needs a person', async () => {
  const w = await world();
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  const s0 = w.ready[0];
  s0.answers.push([500, { error: 'busy' }], [502, {}], [503, {}], [500, {}], [500, {}], [500, {}]);
  let out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'retry']]);
  let ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, ss.tries, ss.problem], ['claimed', 1, 'its server answered 500']);
  assert.ok(Math.abs(seconds(ss) - 30) <= 3, `30 s: ${seconds(ss)}`);
  // Not due yet: its server isn't asked.
  out = await w.runner.round();
  assert.deepEqual(out.setUp, []);
  assert.equal(s0.calls.length, 1);
  assert.deepEqual(BACKOFF_S, [30, 60, 120, 300, 600]);
  for (const [tries, wait] of [[2, 60], [3, 120], [4, 300], [5, 600]]) {
    await w.db.query('update selfserve set next_try_at = now()');
    out = await w.runner.round();
    ss = await rowOf(w.db, row.id);
    assert.deepEqual([out.setUp, ss.tries], [[['riverton', 'retry']], tries]);
    assert.ok(Math.abs(seconds(ss) - wait) <= 3, `${wait} s: ${seconds(ss)}`);
  }
  await w.db.query('update selfserve set next_try_at = now()');
  out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'needs-person']]);
  ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, ss.problem], ['needs_person', 'its server answered 500']);
  assert.equal(s0.calls.length, 6);
  assert.deepEqual([...new Set(s0.calls.map((c) => c.request_id))], [row.id], 'the same request id every time');
  // Try again (the Sign-ups page): from its first try, and this time it goes through.
  await w.db.query("update selfserve set state = 'claimed', tries = 0, next_try_at = null, problem = null where signup_id = $1", [row.id]);
  out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'reported']]);
  // An answer with no link in it isn't a set-up.
  const other = paid({ slug: 'lakeside', org_name: 'Lakeside Example' });
  const w2 = await world();
  await set(w2.db, OPEN);
  w2.hq.rows = [other];
  w2.ready[0].answers.push([200, { ok: true, link: { token: 'short', expires_at: 'soon' } }]);
  out = await w2.runner.round();
  assert.deepEqual(out.setUp, [['lakeside', 'retry']]);
  assert.equal((await rowOf(w2.db, other.id)).problem, 'its server’s answer had no link');
});

test('a link HQ didn’t take: the next try runs the set-up again with the same request id and sends the fresh link; once the manager has a password, HQ had it and isn’t asked again', async () => {
  const w = await world();
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  w.hq.reportStatus = [500];
  const s0 = w.ready[0];
  let out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'retry']]);
  let ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, ss.tries, ss.problem], ['bootstrapped', 1, 'HQ didn’t take the link']);
  await w.db.query('update selfserve set next_try_at = now()');
  out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'reported']]);
  assert.equal(s0.calls.length, 2);
  assert.deepEqual(s0.calls[1], s0.calls[0], 'the same body: the same request id carries on where it stopped');
  assert.notEqual(s0.links[1], s0.links[0]);
  assert.deepEqual(w.hq.reports.map((r) => r.link.token), [s0.links[0], s0.links[1]], 'the fresh link, the one before no longer works');
  assert.deepEqual((await lines(w.db)).map((l) => l.action), ['signup.claim', 'signup.setup', 'signup.sent'], 'set up once, sent once');
  // Again, and meanwhile its first manager chose a password: the link reached them, so HQ is told without one.
  const other = paid({ slug: 'lakeside', org_name: 'Lakeside Example' });
  const w2 = await world();
  await set(w2.db, OPEN);
  w2.hq.rows = [other];
  w2.hq.reportStatus = [500];
  await w2.runner.round();
  await w2.db.query('update selfserve set next_try_at = now()');
  w2.ready[0].answers.push([409, { error: 'the first manager has already set a password' }]);
  const told = w2.hq.reports.length;
  out = await w2.runner.round();
  assert.deepEqual(out.setUp, [['lakeside', 'reported']]);
  assert.equal(w2.hq.reports.length, told, 'HQ isn’t asked again: it had the link (it takes claimed only with one)');
  ss = await rowOf(w2.db, other.id);
  assert.deepEqual([ss.state, ss.problem, ss.next_try_at], ['reported', null, null]);
});

test('a problem HQ didn’t take is told again when HQ hands the sign-up out again, and not once HQ has it', async () => {
  const w = await world();
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  w.ready[0].answers.push([409, { error: 'this server already has its campaign' }]);
  w.hq.reportStatus = [500];
  let out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'needs-person']]);
  assert.deepEqual(w.hq.reports, [{ id: row.id, state: 'problem', problem: 'this server already has its campaign' }], 'told once, not taken');
  // HQ still hands it out ('claiming'): told again.
  out = await w.runner.round();
  assert.deepEqual(w.hq.reports.slice(1), [{ id: row.id, state: 'problem', problem: 'this server already has its campaign' }]);
  assert.equal(w.ready[0].calls.length, 1, 'its server isn’t asked again');
  // HQ has it (it no longer hands it out): nothing more.
  w.hq.rows = [];
  await w.runner.round();
  assert.equal(w.hq.reports.length, 2);
});

test('the address watch: once https://<name>.base.win answers from its own server, it is connected and HQ is told it is live', async () => {
  const w = await world();
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  const s0 = w.ready[0];
  let out = await w.runner.round();
  assert.deepEqual(out.watched, [['riverton', 'not-yet']], 'its own address isn’t connected yet');
  assert.ok(asked.includes('https://riverton.base.win/api/health'));
  // Within the minute it isn't asked again.
  const n = asked.length;
  out = await w.runner.round();
  assert.deepEqual(out.watched, []);
  assert.equal(asked.length, n);
  // It answers, but from another server: not yet.
  forgetAll();
  health.set('https://riverton.base.win', readyAnswer(s0, { instance: 'Z'.repeat(22), campaignMade: true }));
  out = await w.runner.round();
  assert.deepEqual(out.watched, [['riverton', 'not-yet']]);
  assert.equal((await rowOf(w.db, row.id)).live_at, null);
  // From its own server: connected, and HQ told.
  forgetAll();
  health.set('https://riverton.base.win', readyAnswer(s0, { campaignMade: true }));
  w.hq.reportStatus = [500];
  out = await w.runner.round();
  assert.deepEqual(out.watched, [['riverton', 'connected']], 'HQ didn’t take it this time');
  let ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, Boolean(ss.live_at)], ['reported', true]);
  forgetAll();
  out = await w.runner.round();
  assert.deepEqual(out.watched, [['riverton', 'live']]);
  ss = await rowOf(w.db, row.id);
  assert.equal(ss.state, 'live');
  assert.deepEqual(w.hq.reports.slice(-2), [{ id: row.id, state: 'live' }, { id: row.id, state: 'live' }]);
  assert.deepEqual((await lines(w.db)).filter((l) => l.action === 'signup.live'), [{ action: 'signup.live', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', signup_id: row.id } }], 'connected once');
  // Live: nothing more asked.
  forgetAll();
  assert.deepEqual((await w.runner.round()).watched, []);
});

test('HQ’s rows as they come: a name that can’t be a short name here goes back as a problem; the owner’s approvals and refusals go with the next state', async () => {
  const w = await world();
  await set(w.db, OPEN);
  const taken = paid({ slug: 'sample' });
  const odd = paid({ slug: 'riverton', kind: 'club' });
  w.hq.rows = [taken, odd, { id: 'short', slug: 'x' }, 'not a row'];
  w.hq.review = [{ id: randomBytes(16).toString('base64url'), slug: 'hillcrest', org_name: 'Hillcrest Example', kind: 'candidate', review_why: 'the name looks like an office', paid_at: '2026-12-14T05:00:00Z', admin: APPLICANT }];
  const out = await w.runner.round();
  assert.equal(out.claimed, null, 'nothing claimed');
  assert.deepEqual(w.hq.reports, [{ id: taken.id, state: 'problem', problem: 'name taken' }]);
  assert.deepEqual((await lines(w.db)), [{ action: 'signup.refused', campaign: null, operator_id: null, payload: { slug: 'sample', signup_id: taken.id, problem: 'name taken' } }]);
  assert.equal((await w.db.query('select count(*)::int as n from selfserve')).rows[0].n, 0);
  // The review list as the page has it: no person's details.
  const review = runnerSaid().review;
  assert.deepEqual(review.map((r) => [r.id, r.slug, r.org_name, r.kind, r.why]), [[w.hq.review[0].id, 'hillcrest', 'Hillcrest Example', 'candidate', 'the name looks like an office']]);
  assert.ok(!JSON.stringify(review).includes(APPLICANT.email));
  // Approvals and refusals: sent once, with the next state HQ takes.
  const [a, b] = [randomBytes(16).toString('base64url'), randomBytes(16).toString('base64url')];
  await w.db.query("insert into signup_actions (signup_id, act) values ($1, 'approve'), ($2, 'refuse'), ($1, 'approve')", [a, b]);
  w.hq.rows = [];
  await w.runner.round();
  assert.deepEqual([w.hq.states.at(-1).approve, w.hq.states.at(-1).refuse], [[a], [b]]);
  assert.equal((await w.db.query('select count(*)::int as n from signup_actions where sent_at is null')).rows[0].n, 0);
  await w.runner.round();
  assert.deepEqual([w.hq.states.at(-1).approve, w.hq.states.at(-1).refuse], [[], []]);
  // HQ refusing a call (not signed for it): nothing is marked sent.
  await w.db.query("insert into signup_actions (signup_id, act) values ($1, 'approve')", [b]);
  const elsewhere = await listen(() => [404, { error: 'not found' }]);
  await w.db.query("update environments set server_url = $1 where campaign = 'hq'", [elsewhere.origin]);
  assert.equal((await w.runner.round()).pushed, 'failed');
  assert.equal(runnerSaid().told.problem, 'http-404');
  assert.equal((await w.db.query('select count(*)::int as n from signup_actions where sent_at is null')).rows[0].n, 1);
});

// HQ's desk says whether it can seal the first sign-in link (seal) and
// whether any page is allowed to send it the form (origins): without
// either, it puts every new sign-up on the waitlist. The Sign-ups page
// says so only when HQ said no.
test('HQ’s desk: whether it can seal the first link and has a page allowed to send the form is kept as yes or no; an older HQ that says neither is not known, never no', async () => {
  const w = await world({ servers: 2 });
  await w.runner.round();
  assert.deepEqual([runnerSaid().desk.seal, runnerSaid().desk.origins], [true, true]);
  for (const [seal, origins, want] of [
    [false, true, [false, true]], [true, false, [true, false]], [false, false, [false, false]],
    // An older HQ: neither is in its answer.
    [undefined, undefined, [null, null]],
    // Anything but true or false is not an answer.
    [null, null, [null, null]], ['no', 0, [null, null]], ['false', '', [null, null]], [1, 'yes', [null, null]], [{}, [], [null, null]],
  ]) {
    forgetAll();
    Object.assign(w.hq, { seal, origins });
    assert.equal((await w.runner.round()).pushed, 'ok');
    assert.deepEqual([runnerSaid().desk.seal, runnerSaid().desk.origins], want, JSON.stringify([seal, origins]));
    // The rest of its answer is as before.
    assert.deepEqual([runnerSaid().desk.stripe, runnerSaid().desk.turnstile, runnerSaid().desk.email], ['test', true, false]);
  }
  // HQ's whole desk missing from its answer: nothing is known, and nothing is called missing but the key it always said.
  const bare = await listen(() => [200, { ok: true }]);
  await w.db.query("update environments set server_url = $1 where campaign = 'hq'", [bare.origin]);
  forgetAll();
  assert.equal((await w.runner.round()).pushed, 'ok');
  assert.deepEqual([runnerSaid().desk.seal, runnerSaid().desk.origins, runnerSaid().desk.stripe], [null, null, 'missing']);
  await w.db.query("update environments set server_url = $1 where campaign = 'hq'", [w.hq.origin]);

  // The ready servers the last round counted (what HQ was told came from that count): none kept while off or paused.
  assert.equal(runnerSaid().ready, null, 'off: no ready server is asked how it is');
  await set(w.db, { mode: 'preview', per_day: 10, total: 25 });
  let out = await w.runner.round();
  assert.deepEqual([out.capacity, runnerSaid().ready.n, runnerSaid().told.capacity, w.hq.states.at(-1).capacity], [2, 2, 2, 2]);
  health.delete(w.ready[1].origin);
  forgetAll();
  out = await w.runner.round();
  assert.deepEqual([out.capacity, runnerSaid().ready.n, w.hq.states.at(-1).capacity], [1, 1, 1]);
  await set(w.db, { breaker_at: new Date() });
  out = await w.runner.round();
  assert.deepEqual([out.capacity, runnerSaid().ready], [0, null]);
});

// What HQ's desk goes by is the last thing it took, not the last thing it
// was sent: the Sign-ups page tells the two apart (a mode chosen a moment
// ago, a call HQ didn't take).
test('the last thing HQ took is kept apart from the last try: a try HQ didn’t take never changes it, and it is as old as the time saved for it', async () => {
  const w = await world({ servers: 2 });
  assert.equal(runnerSaid().took, null, 'nothing yet');
  assert.equal((await w.runner.round()).pushed, 'ok');
  let said = runnerSaid();
  assert.deepEqual([said.took.mode, said.took.capacity], ['off', 0]);
  const saved = async () => new Date((await w.db.query('select said_ok_at from signup_settings')).rows[0].said_ok_at).getTime();
  assert.ok(Math.abs(said.took.at - await saved()) < 5000, 'one push: its time here and the time saved for it');
  await set(w.db, { mode: 'preview', per_day: 10, total: 25 });
  assert.equal((await w.runner.round()).pushed, 'ok');
  said = runnerSaid();
  assert.deepEqual([said.took.mode, said.took.capacity, said.told.ok, said.told.capacity], ['preview', 2, true, 2]);
  assert.ok(Math.abs(said.took.at - await saved()) < 5000);
  // HQ's desk goes off: the try is kept as the last try, with what it answered, and what HQ took stays as it was.
  const before = { ...said.took };
  const wasSaved = await saved();
  const off = await listen(() => [404, { error: 'not here' }]);
  await w.db.query("update environments set server_url = $1 where campaign = 'hq'", [off.origin]);
  await set(w.db, { mode: 'open' });
  assert.equal((await w.runner.round()).pushed, 'failed');
  said = runnerSaid();
  assert.deepEqual([said.told.mode, said.told.ok, said.told.problem], ['open', false, 'http-404']);
  assert.deepEqual(said.took, before);
  assert.equal(await saved(), wasSaved, 'the time HQ last took something is not moved by a try it didn’t take');
  // What the page is handed is a copy: nothing it does changes what is kept.
  said.took.mode = 'open';
  assert.equal(runnerSaid().took.mode, 'preview');
  forgetAll();
  assert.equal(runnerSaid().took, null);
});
