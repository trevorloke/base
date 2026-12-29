// The sign-up runner (signup-runner.mjs), against a stand-in for HQ's
// sign-up desk and stand-ins for ready servers, each a listener on
// 127.0.0.1 (OPS_ALLOW_LOCAL=1, tests only) that checks every token the way
// the other side does (verify-platform.mjs, with the vector's public key):
// bw-ops.v1. for HQ, bw-boot.v1. for a ready server, each for that address,
// that path and that body. Health answers come through a stand-in fetcher,
// as in the poller's tests.
//   Off: HQ is told only "off" and asked for no paid sign-up (limit 0),
//     each at most once a minute; nothing is claimed.
//   The last place: HQ hears the lower number before it is told the
//     sign-up has its server, and a number it didn't take holds the set-up.
//   After a restart: HQ is asked again for the details of the sign-ups
//     part-way through (six a round); one whose link HQ holds is done with
//     no second set-up; ones that wait take no set-up from newer ones; an
//     older HQ is asked as it always was.
//   HQ's desk: how the call reached it and how many proxies it trusts.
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
const { makeRunner, forgetAll, setupBody, runnerSaid, hasDetails, detailsFrom, BACKOFF_S } = await import('../signup-runner.mjs');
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

test('off: HQ is told only that sign-ups are off and asked for no paid sign-up, each at most once a minute; nothing is claimed and nothing else is asked of anyone', async (t) => {
  const w = await world({ servers: 1 });
  w.hq.rows = [paid()];
  const out = await w.runner.round();
  assert.deepEqual(out, { ran: true, ready: [], capacity: 0, pushed: 'ok', claimed: null, setUp: [], watched: [] });
  assert.deepEqual(w.hq.states, [{ mode: 'off', capacity: 0, breaker: false, preview_hash: null, taken: ['hq', 'pool-aaaaaa', 'sample'], approve: [], refuse: [] }]);
  assert.deepEqual(w.hq.paid, [{ limit: 0 }], 'HQ is asked for none: the call is there so it looks at its unpaid payment pages');
  assert.deepEqual(w.hq.calls, ['state 0', 'paid']);
  assert.deepEqual(w.ready[0].calls, [], 'no server set up');
  assert.deepEqual(asked, [], 'no ready server asked how it is');
  assert.deepEqual(w.hq.bad, [], 'every call signed for HQ, this path and this body');
  for (const s of w.hq.seen) {
    assert.deepEqual([s.headers.authorization, s.headers.cookie, s.headers['content-type']], [undefined, undefined, 'application/json']);
  }
  // Again within the minute: nothing sent.
  assert.equal((await w.runner.round()).pushed, 'skipped');
  assert.deepEqual([w.hq.states.length, w.hq.paid.length], [1, 1]);
  // What the Sign-ups page may show: what HQ was told and its desk; never a sign-up's details.
  const said = runnerSaid();
  assert.deepEqual([said.told.mode, said.told.capacity, said.told.ok, said.desk.stripe, said.desk.turnstile, said.pulled.ok], ['off', 0, true, 'test', true, true]);
  assert.ok((await w.db.query('select said_ok_at from signup_settings')).rows[0].said_ok_at);
  assert.equal((await w.db.query('select count(*)::int as n from selfserve')).rows[0].n, 0);
  assert.deepEqual(await lines(w.db), []);
  // HQ's address not saved: nothing is sent, and the page says why.
  forgetAll();
  await w.db.query("update environments set server_url = null where campaign = 'hq'");
  assert.equal((await w.runner.round()).pushed, 'failed');
  assert.equal(runnerSaid().told.problem, 'no-address');
  assert.equal(w.hq.seen.length, 2);
  // A minute on, still off: told and asked once more, and still nothing is claimed
  // even if HQ hands a paid sign-up out unasked.
  await w.db.query("update environments set server_url = $1 where campaign = 'hq'", [w.hq.origin]);
  forgetAll();
  await w.runner.round();
  assert.deepEqual([w.hq.states.length, w.hq.paid.length], [2, 2]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(59_000);
  await w.runner.round();
  assert.deepEqual([w.hq.states.length, w.hq.paid.length], [2, 2], '59 seconds on: not yet');
  t.mock.timers.tick(2_000);
  // (One whose name is free, and one whose name is taken here.)
  const real = [...w.hq.rows, paid({ slug: 'sample' })];
  w.hq.rows = { slice: () => real };
  const later = await w.runner.round();
  t.mock.timers.reset();
  assert.deepEqual([w.hq.states.length, w.hq.paid.length, w.hq.paid.at(-1)], [3, 3, { limit: 0 }]);
  assert.deepEqual([later.claimed, later.setUp], [null, []]);
  assert.equal((await w.db.query('select count(*)::int as n from selfserve')).rows[0].n, 0, 'off: nothing is claimed, whatever HQ answers');
  assert.deepEqual(real.map((r) => hasDetails(r.id)), [false, false], 'and nobody’s details are kept');
  assert.deepEqual(w.hq.reports, [], 'nor is anything said to HQ about a sign-up it wasn’t asked for');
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
  assert.deepEqual(desk.seen.map((x) => x.path), ['/start/api/ops/state', '/start/api/ops/paid'], 'one call of each in the minute');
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
  // A ward seat says where the map starts; every other sign-up's place is as it was.
  assert.deepEqual(Object.keys(b.place), ['tz', 'province', 'city', 'jurisdiction', 'public_url']);
  assert.equal(setupBody(paid({ ward: true }), 'x1').place.map_scope, 'ward');
  assert.ok(!('map_scope' in setupBody(paid({ ward: 'yes' }), 'x1').place));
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

test('a problem HQ didn’t take is told again a minute on, whatever the mode and whether or not HQ hands the sign-up out, and not once HQ has it', async () => {
  const w = await world();
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  w.ready[0].answers.push([409, { error: 'this server already has its campaign' }]);
  w.hq.reportStatus = [500];
  let out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'needs-person']]);
  const told = { id: row.id, state: 'problem', problem: 'this server already has its campaign' };
  assert.deepEqual(w.hq.reports, [told], 'told once, not taken');
  let ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, ss.problem_told_at], ['needs_person', null]);
  assert.ok(Math.abs(seconds(ss) - 60) <= 3, `told again a minute on: ${seconds(ss)}`);
  // Within the minute: not again, though HQ still hands it out.
  await w.runner.round();
  assert.equal(w.hq.reports.length, 1);
  // A minute on, with sign-ups turned off since and HQ handing nothing out: told again, and HQ still doesn't take it.
  await set(w.db, { mode: 'off' });
  w.hq.rows = [];
  w.hq.reportStatus = [503];
  await w.db.query('update selfserve set next_try_at = now()');
  await w.runner.round();
  assert.deepEqual(w.hq.reports, [told, told]);
  ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, ss.problem_told_at], ['needs_person', null]);
  assert.ok(Math.abs(seconds(ss) - 60) <= 3);
  // Another minute: HQ takes it. The row keeps when, and nothing more is told.
  await w.db.query('update selfserve set next_try_at = now()');
  await w.runner.round();
  assert.deepEqual(w.hq.reports, [told, told, told]);
  ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, Boolean(ss.problem_told_at), ss.next_try_at, ss.problem], ['needs_person', true, null, 'this server already has its campaign']);
  await w.runner.round();
  await w.runner.round();
  assert.equal(w.hq.reports.length, 3);
  assert.equal(w.ready[0].calls.length, 1, 'its server isn’t asked again');
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null, 'telling again counts as no new failure');
  // HQ's own answer that it takes no problem for the sign-up now (409) is as much as it will say: not told again.
  const w2 = await world();
  await set(w2.db, OPEN);
  const other = paid({ slug: 'lakeside', org_name: 'Lakeside Example' });
  w2.hq.rows = [other];
  w2.ready[0].answers.push([400, { error: 'campaign.city: 1 to 80 characters' }]);
  w2.hq.reportStatus = [409];
  await w2.runner.round();
  ss = await rowOf(w2.db, other.id);
  assert.deepEqual([ss.state, Boolean(ss.problem_told_at), ss.next_try_at], ['needs_person', true, null]);
  await w2.runner.round();
  assert.equal(w2.hq.reports.length, 1);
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

// A sign-up's own address is <name>.base.win. base.win keeps some names
// in its DNS for itself, and makes no record for one: a sign-up under one
// could never be connected.
test('a paid sign-up whose name its own address can never be made for is given no server: it goes back to HQ as a name that is taken, as a taken name does', async () => {
  const w = await world({ servers: 2 });
  await set(w.db, OPEN);
  const NAMES = ['webmail', 'autodiscover', 'shop', 'ab', 'riverton--east'];
  const rows = NAMES.map((slug) => paid({ slug }));
  w.hq.rows = rows;
  const out = await w.runner.round();
  assert.equal(out.claimed, null, 'nothing claimed');
  assert.deepEqual(w.hq.reports, rows.map((r) => ({ id: r.id, state: 'problem', problem: 'name taken' })));
  assert.deepEqual((await lines(w.db)), rows.map((r) => ({ action: 'signup.refused', campaign: null, operator_id: null, payload: { slug: r.slug, signup_id: r.id, problem: 'name taken' } })));
  assert.equal((await w.db.query('select count(*)::int as n from selfserve')).rows[0].n, 0);
  assert.equal((await w.db.query('select count(*)::int as n from campaigns where name = any($1::text[])', [NAMES])).rows[0].n, 0, 'no campaign under any of them');
  assert.equal((await w.db.query("select count(*)::int as n from campaigns where kind = 'pool' and archived_at is null")).rows[0].n, 2, 'both ready servers are still ready');
  assert.deepEqual(w.ready.map((s) => s.calls.length), [0, 0], 'no server was asked to set anything up');
  // One whose address can be made, in the same answer, is given its server as ever.
  const fine = paid({ slug: 'riverton' });
  w.hq.rows = [paid({ slug: 'store' }), fine];
  w.hq.reports.length = 0;
  assert.equal((await w.runner.round()).claimed, 'riverton');
  assert.deepEqual(w.hq.reports.map((r) => [r.state, r.problem]).slice(0, 1), [['problem', 'name taken']]);
  assert.equal((await rowOf(w.db, fine.id)).campaign, 'riverton');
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

// ── The number of places HQ is told, across a sale ──
// HQ's gate, as its desk has it: it sells while the number it was last
// told is more than the sign-ups it holds a place for. One handed out
// holds a place until HQ is told it has its server. Walked over every call
// HQ took, in order: once the last place is handed out, HQ never sells again.
const neverSoldTwice = (calls, places) => {
  let told = null;
  let holding = 0;
  let given = 0;
  for (const call of calls) {
    const state = /^state (\d+)$/.exec(call);
    if (state) told = Number(state[1]);
    if (call === 'paid' && !given && !holding) holding = 1;
    if (call === 'report claimed') { holding = 0; given += 1; }
    assert.ok(!(told > holding) || given < places, `after “${call}” HQ would sell a place that is gone (told ${told}, holding ${holding}, given ${given} of ${places}): ${calls.join(' → ')}`);
  }
};

test('the last place: once it is given, HQ hears the lower number before it is told the sign-up has its server, so it never sells that place again', async () => {
  const w = await world({ servers: 1 });
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  const out = await w.runner.round();
  assert.deepEqual([out.claimed, out.capacity, out.pushed, out.setUp], ['riverton', 0, 'ok', [['riverton', 'reported']]]);
  assert.deepEqual(w.hq.calls, ['state 1', 'paid', 'state 0', 'report claimed'], 'the lower number, then the report, in one round');
  neverSoldTwice(w.hq.calls, 1);
  const said = runnerSaid();
  assert.deepEqual([said.told.capacity, said.took.capacity, said.ready.n], [0, 0, 0], 'the page’s sum is the number HQ has');
  // The next round says the same number.
  await w.runner.round();
  assert.equal(w.hq.states.at(-1).capacity, 0);
  neverSoldTwice(w.hq.calls, 1);
  // With two places, the first sale leaves one, and HQ is told one.
  const w2 = await world({ servers: 2 });
  await set(w2.db, OPEN);
  w2.hq.rows = [paid({ slug: 'lakeside', org_name: 'Lakeside Example' })];
  await w2.runner.round();
  assert.deepEqual(w2.hq.calls, ['state 2', 'paid', 'state 1', 'report claimed']);
  // The limits count as the ready servers do: one a day, and it is taken.
  const w3 = await world({ servers: 3 });
  await set(w3.db, { mode: 'open', per_day: 1, total: 25 });
  w3.hq.rows = [paid({ slug: 'hillcrest', org_name: 'Hillcrest Example' })];
  await w3.runner.round();
  assert.deepEqual(w3.hq.calls, ['state 1', 'paid', 'state 0', 'report claimed']);
});

test('the last place, and HQ doesn’t take the lower number: the sign-up’s set-up waits, and HQ is told it has its server only after it has taken a number worked out after the claim', async () => {
  const w = await world({ servers: 1 });
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  w.hq.stateStatus = [200, 500, 503];
  let out = await w.runner.round();
  assert.deepEqual([out.claimed, out.capacity, out.pushed, out.setUp], ['riverton', 0, 'failed', [['riverton', 'waiting']]]);
  assert.deepEqual(w.hq.calls, ['state 1', 'paid', 'state 0 (not taken)']);
  assert.deepEqual(w.ready[0].calls, [], 'its server isn’t asked to set up yet');
  assert.equal((await rowOf(w.db, row.id)).state, 'claimed');
  assert.deepEqual([runnerSaid().told.capacity, runnerSaid().told.ok, runnerSaid().took.capacity], [0, false, 1]);
  // The next round's number isn't taken either: still waiting, and no failure is counted.
  out = await w.runner.round();
  assert.deepEqual([out.pushed, out.setUp], ['failed', [['riverton', 'waiting']]]);
  assert.deepEqual(w.ready[0].calls, []);
  let ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, ss.tries, ss.failed_at], ['claimed', 0, null]);
  // HQ takes it: set up, and told.
  out = await w.runner.round();
  assert.deepEqual([out.pushed, out.setUp], ['ok', [['riverton', 'reported']]]);
  assert.deepEqual(w.hq.calls, ['state 1', 'paid', 'state 0 (not taken)', 'state 0 (not taken)', 'paid', 'state 0', 'paid', 'report claimed']);
  neverSoldTwice(w.hq.calls.filter((c) => !c.endsWith('(not taken)')), 1);
  ss = await rowOf(w.db, row.id);
  assert.equal(ss.state, 'reported');
});

// Many orderings at once: three places, five paid sign-ups, and for sixty
// rounds HQ sometimes doesn't take what it is told, sometimes doesn't take
// a report, a server's set-up sometimes fails, and this process sometimes
// restarts. After every call HQ took, the number it has, less the sign-ups
// given a server here that it still counts against that number, is never
// more than the ready servers truly left. (HQ counts a sign-up against the
// number from its payment until it is told the sign-up has its server, or
// that its set-up stopped.) The same sums every run: the dice are seeded.
test('the places, over many orderings of sale, claim, telling HQ and restart: HQ never has more to sell than the ready servers left', async () => {
  for (const start of [1154, 1385]) {
    let seed = start;
    const dice = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const places = 3;
    const w = await world({ servers: places });
    await set(w.db, OPEN);
    const all = ['riverton', 'lakeside', 'hillcrest', 'oakfield', 'elmwood'].map((slug) => paid({ slug, org_name: `${slug} Example` }));
    let has = null; // the number HQ took last
    let given = 0; // ready servers given out here
    const counted = new Set(); // given a server here, and HQ still counts it against the number
    let calls = 0;
    let reports = 0;
    for (let round = 0; round < 60; round += 1) {
      // As HQ hands them out: every one it hasn't been told is set up or stopped, the first two at first.
      w.hq.rows = all.filter((r) => !['claimed', 'live', 'problem'].includes(w.hq.known.get(r.id)?.state)).slice(0, round < 3 ? 2 : 5);
      w.hq.stateStatus = [dice() < 0.3 ? 500 : 200, dice() < 0.4 ? 500 : 200];
      w.hq.reportStatus = [0, 1, 2].map(() => (dice() < 0.3 ? 500 : 200));
      for (const s of w.ready) if (dice() < 0.2) s.answers.push([500, { error: 'busy' }]);
      if (dice() < 0.25) forgetAll();
      await w.db.query("update selfserve set next_try_at = now() where next_try_at is not null and state in ('claimed', 'bootstrapped')");
      const before = new Set((await w.db.query('select signup_id from selfserve')).rows.map((r) => r.signup_id));
      await w.runner.round();
      const fresh = (await w.db.query('select signup_id from selfserve')).rows.map((r) => r.signup_id).filter((id) => !before.has(id));
      assert.ok(fresh.length <= 1, 'one claim a round at most');
      const events = w.hq.calls.slice(calls);
      calls = w.hq.calls.length;
      let asked = false;
      for (const event of events) {
        // A claim comes right after HQ's answer about the paid sign-ups (the first such call of the round).
        if (event === 'paid' && !asked) { asked = true; for (const id of fresh) { given += 1; counted.add(id); } }
        const state = /^state (\d+)$/.exec(event);
        if (state) has = Number(state[1]);
        if (event.startsWith('report ')) {
          const report = w.hq.reports[reports];
          reports += 1;
          if (!event.endsWith('(not taken)') && ['claimed', 'problem'].includes(report.state)) counted.delete(report.id);
        }
        if (has != null) {
          assert.ok(has - counted.size <= places - given,
            `seed ${start}, round ${round}, after “${event}”: HQ has ${has}, still counts ${counted.size} given a server here, and ${places - given} ready servers are left (${events.join(' → ')})`);
        }
      }
    }
    assert.equal(given, places, 'every place was given, so the orderings above were lived through');
    assert.equal(has, 0);
    assert.deepEqual(w.hq.bad, []);
  }
});

// ── After a restart (forgetAll(): this process's memory is gone) ──
// One sign-up given a server whose first set-up didn't go through: its row
// is 'claimed', due again now (unless due is false: then in 30 seconds),
// and HQ still has it as being set up.
const partWay = async (w, more = {}, { due = true } = {}) => {
  const row = paid(more);
  const s = w.ready.find((x) => !x.used);
  s.used = true;
  s.answers.push([500, { error: 'busy' }]);
  w.hq.rows = [row];
  const out = await w.runner.round();
  assert.deepEqual([out.claimed, out.setUp.at(-1)], [row.slug, [row.slug, 'retry']]);
  w.hq.rows = [];
  if (due) await w.db.query('update selfserve set next_try_at = now() where signup_id = $1', [row.id]);
  return { row, s };
};

test('after a restart: a sign-up part-way through asks HQ for its details again and carries on from where it was; one that had stopped is tried again the same way', async () => {
  const w = await world({ servers: 2 });
  await set(w.db, OPEN);
  const { row, s } = await partWay(w);
  assert.equal(hasDetails(row.id), true);
  forgetAll();
  assert.deepEqual([hasDetails(row.id), detailsFrom(row.id)], [false, 'unknown'], 'gone with the process; HQ hasn’t answered yet');
  let out = await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5, want: [row.id] }, 'HQ is asked about it, with the paid sign-ups');
  assert.deepEqual(out.setUp, [['riverton', 'reported']], 'and its set-up goes on in the same round');
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.calls[1].admin, APPLICANT, 'with the details HQ sent again');
  assert.equal((await rowOf(w.db, row.id)).state, 'reported');
  assert.equal(detailsFrom(row.id), 'here');
  // The details HQ sent again are in memory only, as the first time: no row, no log line and nothing the page is shown has them.
  const kept = (await allRows(w.db)) + JSON.stringify(runnerSaid());
  for (const never of [APPLICANT.name, APPLICANT.email, APPLICANT.phone]) assert.ok(!kept.includes(never), 'nothing of the person is kept');
  // Nothing more to ask about.
  await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5 });
  // One whose set-up stopped (HQ was told of the problem), then a restart, then Try again.
  const other = paid({ slug: 'lakeside', org_name: 'Lakeside Example' });
  w.ready[1].answers.push([409, { error: 'this server already has its campaign' }]);
  w.hq.rows = [other];
  out = await w.runner.round();
  assert.deepEqual(out.setUp, [['lakeside', 'needs-person']]);
  assert.equal(w.hq.known.get(other.id).state, 'problem');
  w.hq.rows = [];
  forgetAll();
  await w.runner.round();
  assert.equal(detailsFrom(other.id), 'asking', 'HQ answers about sign-ups given before: its details can come back');
  await w.db.query("update selfserve set state = 'claimed', tries = 0, next_try_at = null, problem = null where signup_id = $1", [other.id]);
  out = await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5, want: [other.id] });
  assert.deepEqual(out.setUp, [['lakeside', 'reported']]);
  assert.equal(w.ready[1].calls.length, 2);
  assert.deepEqual(w.hq.bad, []);
  // While sign-ups are off, it is asked about all the same.
  const w2 = await world({ servers: 1 });
  await set(w2.db, OPEN);
  const third = await partWay(w2, { slug: 'hillcrest', org_name: 'Hillcrest Example' });
  forgetAll();
  await set(w2.db, { mode: 'off' });
  out = await w2.runner.round();
  assert.deepEqual(w2.hq.paid.at(-1), { limit: 0, want: [third.row.id] });
  assert.deepEqual(out.setUp, [['hillcrest', 'reported']]);
});

test('a set-up that is done, and a link HQ already holds: done here with no second set-up call, restart or not; one HQ still waits on is set up again', async () => {
  const w = await world({ servers: 2 });
  await set(w.db, OPEN);
  const row = paid();
  w.hq.rows = [row];
  // HQ took the link, and its answer never got here.
  w.hq.reportStatus = [500];
  let out = await w.runner.round();
  assert.deepEqual(out.setUp, [['riverton', 'retry']]);
  assert.equal((await rowOf(w.db, row.id)).state, 'bootstrapped');
  w.hq.known.get(row.id).state = 'claimed';
  w.hq.rows = [];
  // Not due for its next try yet: HQ is asked all the same, and says it has the link.
  out = await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5, want: [row.id] });
  assert.deepEqual(out.setUp, []);
  let ss = await rowOf(w.db, row.id);
  assert.deepEqual([ss.state, Boolean(ss.reported_at), ss.tries, ss.next_try_at, ss.problem], ['reported', true, 0, null, null]);
  assert.equal(w.ready[0].calls.length, 1, 'no second set-up: the link HQ emailed still works');
  assert.equal(w.hq.reports.length, 1, 'and nothing is reported again');
  assert.deepEqual((await lines(w.db)).at(-1), { action: 'signup.sent', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', signup_id: row.id, held: true } });
  assert.deepEqual(out.watched, [['riverton', 'not-yet']], 'it is watched from now on, as any sign-up whose link went out');
  // The same after a restart, for one HQ says is live already.
  const other = paid({ slug: 'lakeside', org_name: 'Lakeside Example' });
  w.hq.rows = [other];
  w.hq.reportStatus = [500];
  await w.runner.round();
  w.hq.known.get(other.id).state = 'live';
  w.hq.rows = [];
  forgetAll();
  await w.db.query('update selfserve set next_try_at = now() where signup_id = $1', [other.id]);
  out = await w.runner.round();
  assert.equal((await rowOf(w.db, other.id)).state, 'reported');
  assert.equal(w.ready[1].calls.length, 1);
  // HQ still waits on it (it never took the link): the set-up again, once HQ has said so this round.
  const w2 = await world({ servers: 1 });
  await set(w2.db, OPEN);
  const third = paid({ slug: 'hillcrest', org_name: 'Hillcrest Example' });
  w2.hq.rows = [third];
  w2.hq.reportStatus = [500];
  await w2.runner.round();
  w2.hq.rows = [];
  forgetAll();
  await w2.db.query('update selfserve set next_try_at = now()');
  out = await w2.runner.round();
  assert.deepEqual(out.setUp, [['hillcrest', 'reported']]);
  assert.equal(w2.ready[0].calls.length, 2);
  assert.deepEqual(w2.hq.reports.map((r) => r.link.token), w2.ready[0].links);
  // HQ doesn't answer the question at all this round: the set-up isn't run a second time on a guess.
  const w3 = await world({ servers: 1 });
  await set(w3.db, OPEN);
  w3.hq.rows = [paid({ slug: 'oakfield', org_name: 'Oakfield Example' })];
  w3.hq.reportStatus = [500];
  await w3.runner.round();
  await w3.db.query('update selfserve set next_try_at = now()');
  const quiet = await listen((got) => (got.path === '/start/api/ops/state' ? [200, { ok: true }] : [503, { error: 'not now' }]));
  await w3.db.query("update environments set server_url = $1 where campaign = 'hq'", [quiet.origin]);
  out = await w3.runner.round();
  assert.deepEqual(out.setUp, [['oakfield', 'waiting']]);
  assert.equal(w3.ready[0].calls.length, 1);
  // HQ says it still waits on it, but the details it sends are another sign-up's: that is no word to go on, and the set-up isn't run again.
  const w4 = await world({ servers: 1 });
  await set(w4.db, OPEN);
  const fifth = paid({ slug: 'elmwood', org_name: 'Elmwood Example' });
  w4.hq.rows = [fifth];
  w4.hq.reportStatus = [500];
  await w4.runner.round();
  w4.hq.rows = [];
  await w4.db.query('update selfserve set next_try_at = now()');
  const other4 = paid({ slug: 'someone-else', org_name: 'Someone Else' });
  w4.hq.known.get(fifth.id).details = other4;
  out = await w4.runner.round();
  assert.deepEqual(w4.hq.paid.at(-1), { limit: 5, want: [fifth.id] });
  assert.deepEqual(out.setUp, [['elmwood', 'waiting']]);
  assert.equal(w4.ready[0].calls.length, 1, 'no second set-up');
  assert.equal(hasDetails(other4.id), false, 'and the other sign-up’s details aren’t kept');
  assert.equal((await rowOf(w4.db, fifth.id)).state, 'bootstrapped');
});

test('sign-ups waiting for their details take no set-up from newer ones and pause nothing; an older HQ is asked as it always was, and the page is told their details can’t come back', async () => {
  const w = await world({ servers: 5 });
  await set(w.db, OPEN);
  const parked = [];
  for (const slug of ['riverton', 'lakeside', 'hillcrest', 'oakfield']) parked.push((await partWay(w, { slug, org_name: `${slug} Example` }, { due: false })).row);
  await w.db.query('update selfserve set next_try_at = now()');
  // A restart, and HQ is an older one: it answers 400 to a question it doesn't know.
  forgetAll();
  w.hq.old = true;
  const fresh = paid({ slug: 'newcomer', org_name: 'Newcomer Example' });
  w.hq.rows = [fresh];
  const n = w.hq.paid.length;
  let out = await w.runner.round();
  assert.deepEqual(w.hq.paid.slice(n), [{ limit: 5, want: parked.map((r) => r.id) }, { limit: 5 }], 'asked again without the question');
  assert.equal(out.claimed, 'newcomer');
  assert.deepEqual(out.setUp, [['riverton', 'waiting'], ['lakeside', 'waiting'], ['hillcrest', 'waiting'], ['oakfield', 'waiting'], ['newcomer', 'reported']],
    'four wait; the newer one is set up in the same round');
  assert.equal((await rowOf(w.db, fresh.id)).state, 'reported');
  for (const r of parked) assert.equal(detailsFrom(r.id), 'older');
  // Waiting is no failure: no try counted, nothing told to HQ, sales not paused.
  for (const r of parked) {
    const ss = await rowOf(w.db, r.id);
    assert.deepEqual([ss.state, ss.tries, ss.failed_at], ['claimed', 1, null]);
  }
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null);
  assert.ok(!w.hq.reports.some((r) => r.state === 'problem'));
  // From then on the older HQ is asked only what it knows.
  w.hq.rows = [];
  await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5 });
  // Off, with the four still waiting and nothing this HQ can be asked about them: once a minute as ever, not every round.
  await set(w.db, { mode: 'off' });
  const calls = w.hq.paid.length;
  for (let i = 0; i < 3; i += 1) await w.runner.round();
  assert.equal(w.hq.paid.length, calls, 'asked a moment ago: not again within the minute');
  await set(w.db, OPEN);
  // HQ is updated: its answer says so, the next call asks, and all four carry on (three set-ups a round).
  w.hq.old = false;
  await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5 });
  assert.equal(detailsFrom(parked[0].id), 'asking');
  out = await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5, want: parked.map((r) => r.id) });
  assert.deepEqual(out.setUp, [['riverton', 'reported'], ['lakeside', 'reported'], ['hillcrest', 'reported']]);
  out = await w.runner.round();
  assert.deepEqual(out.setUp, [['oakfield', 'reported']]);
  assert.deepEqual(w.hq.bad, []);
});

test('asking HQ about sign-ups given before: six a round, the ones asked longest ago first; what HQ says of one it sends no details for is kept as its word', async () => {
  const w = await world({ servers: 0 });
  await set(w.db, OPEN);
  const ids = [];
  for (let i = 0; i < 8; i += 1) {
    const id = randomBytes(16).toString('base64url');
    const name = `waiting-${'abcdefgh'[i]}`;
    await w.db.transaction((tx) => createCampaign(tx, { name, display: name, kind: 'client', serverUrl: `https://${name}.onrender.com` }));
    await w.db.query("insert into selfserve (signup_id, campaign, pool, state, claimed_at) values ($1, $2, 'pool-zzzzzz', 'claimed', now() - make_interval(mins => $3))", [id, name, 60 - i]);
    ids.push(id);
  }
  w.hq.known.set(ids[0], { state: 'refused', details: paid({ id: ids[0] }) });
  w.hq.known.set(ids[1], { state: 'review', details: paid({ id: ids[1] }) });
  // Details that aren't this sign-up's are no details.
  const stray = paid();
  w.hq.known.set(ids[2], { state: 'claiming', details: stray });
  // A state that isn't one of HQ's own names is never kept as it came.
  w.hq.known.set(ids[4], { state: '<b>sold</b>', details: paid({ id: ids[4] }) });
  await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5, want: ids.slice(0, 6) }, 'six, the longest waiting first');
  await w.runner.round();
  assert.deepEqual(w.hq.paid.at(-1), { limit: 5, want: [...ids.slice(6), ...ids.slice(0, 4)] }, 'then the two not asked about yet, and round again');
  assert.deepEqual([detailsFrom(ids[0]), detailsFrom(ids[1]), detailsFrom(ids[2]), detailsFrom(ids[3]), detailsFrom(ids[4])],
    ['hq-refused', 'hq-review', 'hq-other', 'hq-unknown', 'hq-other']);
  assert.deepEqual([hasDetails(ids[2]), hasDetails(stray.id)], [false, false], 'nothing is kept of details sent under another sign-up’s id, under either id');
  // Asking changed nothing at HQ, and nothing here: every one still waits, as a row.
  assert.deepEqual([...w.hq.known.values()].map((k) => k.state), ['refused', 'review', 'claiming', '<b>sold</b>']);
  assert.equal((await w.db.query("select count(*)::int as n from selfserve where state = 'claimed' and tries = 0 and failed_at is null")).rows[0].n, 8);
  assert.deepEqual(w.hq.reports, []);
  assert.deepEqual(w.hq.bad, []);
});

test('HQ’s desk: how many addresses the call reached it with and how many proxies it trusts are kept as counts; anything else, or an older HQ, is not known', async () => {
  const w = await world({ servers: 0 });
  await w.runner.round();
  assert.deepEqual([runnerSaid().desk.hops, runnerSaid().desk.proxies], [1, 1]);
  for (const [hops, proxies, want] of [
    [2, 1, [2, 1]], [0, 1, [0, 1]], [10, 3, [10, 3]],
    [11, 1, [null, 1]], [-1, 0, [null, null]], ['2', '1', [null, null]], [1.5, null, [null, null]], [undefined, undefined, [null, null]],
  ]) {
    forgetAll();
    Object.assign(w.hq, { hops, proxies });
    assert.equal((await w.runner.round()).pushed, 'ok');
    assert.deepEqual([runnerSaid().desk.hops, runnerSaid().desk.proxies], want, JSON.stringify([hops, proxies]));
  }
  forgetAll();
  Object.assign(w.hq, { old: true, hops: 2, proxies: 1 });
  await w.runner.round();
  assert.deepEqual([runnerSaid().desk.hops, runnerSaid().desk.proxies, runnerSaid().desk.stripe], [null, null, 'test'], 'an older HQ says neither');
  assert.ok(!w.hq.seen.some((x) => /forwarded|\d+\.\d+\.\d+\.\d+/.test(x.body)), 'and no address is ever sent');
});
