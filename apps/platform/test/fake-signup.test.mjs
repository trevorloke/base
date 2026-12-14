// The tests' stand-in for HQ's sign-up desk (fake-signup.mjs fakeHq) keeps
// to the contract as the desk has it now, so a test against it says
// something of the desk: what it says of how visitors' addresses are read,
// a sign-up's details asked for again (want, wanted), a refusal that also
// ends a sign-up stopped as a problem, a link reported twice that is
// taken once, and a report taken only from a state the desk takes it
// from. An older desk (old: true) does none of the first four. Where the
// stand-in holds one of the desk's own lists, the desk's file is read as
// text and the two must agree.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { baseEnv } from './helpers.mjs';
import { fakeHq, paid, closeAll, WANT_MAX, WAITS, REFUSE_ENDS, REPORT_FROM } from './fake-signup.mjs';

baseEnv();
process.env.OPS_ALLOW_LOCAL = '1';
const { signedCall } = await import('../signed-post.mjs');
after(closeAll);

const OPS = 'bw-ops.v1.';
const call = (hq, path, body) => signedCall(`${hq.origin}/start/api/ops/${path}`, { prefix: OPS, body });
const STATE = { mode: 'open', capacity: 1, breaker: false, preview_hash: null, taken: [], approve: [], refuse: [] };
const anId = () => randomBytes(16).toString('base64url');
const link = (token = randomBytes(32).toString('hex')) => ({ token, expires_at: new Date(Date.now() + 7 * 86400_000).toISOString() });
const claimed = (id, l) => ({ id, state: 'claimed', link: l, temp_origin: 'https://pool-aaaaaa.example.org' });
const wantedOf = async (hq, ids) => (await call(hq, 'paid', { limit: 0, want: ids })).json.wanted;

test('the stand-in’s lists are the desk’s own: how many ids a want may name, the states it sends details for, the states a refuse ends, and the states each report is taken from', () => {
  const ops = readFileSync(new URL('../../../server/ext/start/ops.js', import.meta.url), 'utf8');
  const list = (text) => [...text.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  assert.equal(WANT_MAX, Number(/^export const WANT_MAX = (\d+);$/m.exec(ops)[1]));
  assert.deepEqual(WAITS, list(/^const STILL_TO_SET_UP = \[([^\]]+)\];$/m.exec(ops)[1]));
  const refuse = /set state = 'refused', link_sealed = null, updated_at = \$2 where id = any\(\$1\) and state in \(([^)]+)\)/.exec(ops);
  assert.ok(refuse, 'the desk’s refusal is no longer written as it was: look at it, then at the stand-in');
  assert.deepEqual(REFUSE_ENDS, list(refuse[1]));
  // Where each report may come from: the desk's FROM, line for line.
  const from = /^const FROM = \{\n((?: {2}[a-z]+: \[[^\]]+\],\n)+)\};$/m.exec(ops);
  assert.ok(from, 'the desk’s FROM is no longer written as it was: look at it, then at the stand-in');
  assert.deepEqual(REPORT_FROM, Object.fromEntries([...from[1].matchAll(/^ {2}([a-z]+): \[([^\]]+)\],$/gm)].map((m) => [m[1], list(m[2])])));
  assert.deepEqual(Object.keys(REPORT_FROM), ['claimed', 'live', 'problem']);
});

test('/report: a sign-up it knows takes a report only from a state the desk takes it from; from any other it is 409 in the desk’s words, and nothing moves', async () => {
  const hq = await fakeHq();
  const STATES = ['waitlist', 'checkout', 'paid', 'review', 'claiming', 'claimed', 'live', 'problem', 'refused', 'cancelled', 'expired'];
  const bodyOf = (id, said) => (said === 'claimed' ? claimed(id, link()) : said === 'live' ? { id, state: 'live' } : { id, state: 'problem', problem: 'its set-up stopped' });
  for (const said of ['claimed', 'live', 'problem']) {
    for (const state of STATES) {
      const id = anId();
      hq.known.set(id, { state, details: paid({ id }) });
      const links = hq.links.length;
      const r = await call(hq, 'report', bodyOf(id, said));
      if (REPORT_FROM[said].includes(state)) {
        assert.equal(r.status, 200, `${state} → ${said}`);
        assert.equal(hq.known.get(id).state, said === 'claimed' && state === 'live' ? 'live' : said);
        continue;
      }
      assert.deepEqual([r.status, r.json.error], [409, `this sign-up is ${state}, so it can't be reported ${said}`], `${state} → ${said}`);
      assert.equal(hq.known.get(id).state, state, 'left as it was');
      assert.equal(hq.links.length, links, 'and handed no link');
      assert.equal(hq.calls.at(-1), `report ${said} (not taken)`);
    }
  }
  // The ones the runner meets: no problem once it is live, and nothing for one only paid for or held.
  assert.ok(!REPORT_FROM.problem.includes('live') && !REPORT_FROM.live.includes('paid') && !REPORT_FROM.claimed.includes('review'));
  // An id it was never given is taken unchecked (the desk itself answers 404).
  assert.equal((await call(hq, 'report', { id: anId(), state: 'live' })).status, 200);
});

test('/state: how the call reached it and how many proxies it trusts, whether it can email, and nothing of either from an older desk', async () => {
  const hq = await fakeHq();
  let r = await call(hq, 'state', STATE);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.desk, { stripe: 'test', turnstile: true, email: false, seal: true, origins: true, hops: 1, proxies: 1 });
  Object.assign(hq, { hops: 2, proxies: 3, email: true, turnstile: false });
  r = await call(hq, 'state', STATE);
  assert.deepEqual(r.json.desk, { stripe: 'test', turnstile: false, email: true, seal: true, origins: true, hops: 2, proxies: 3 });
  hq.old = true;
  r = await call(hq, 'state', STATE);
  assert.deepEqual(Object.keys(r.json.desk), ['stripe', 'turnstile', 'email', 'seal', 'origins']);
  assert.deepEqual(hq.calls, ['state 1', 'state 1', 'state 1']);
});

test('/paid: want is answered with wanted, details only for a sign-up it still waits on; over six ids, or any want at an older desk, is refused', async () => {
  const hq = await fakeHq();
  const rows = [paid(), paid({ slug: 'lakeside' }), paid({ slug: 'hillcrest' })];
  hq.rows = rows;
  let r = await call(hq, 'paid', { limit: 3 });
  assert.deepEqual([r.status, r.json.rows.length, r.json.wanted], [200, 3, []]);
  hq.rows = [];
  hq.known.get(rows[1].id).state = 'problem';
  hq.known.get(rows[2].id).state = 'claimed';
  const unknown = anId();
  assert.deepEqual(await wantedOf(hq, [rows[0].id, rows[1].id, rows[2].id, unknown, rows[0].id]), [
    { signup_id: rows[0].id, state: 'claiming', details: rows[0] },
    { signup_id: rows[1].id, state: 'problem', details: rows[1] },
    { signup_id: rows[2].id, state: 'claimed' },
  ], 'each id once, none for one it doesn’t know');
  // The most a want may name, and one more.
  const six = Array.from({ length: WANT_MAX }, anId);
  assert.equal((await call(hq, 'paid', { limit: 0, want: six })).status, 200);
  r = await call(hq, 'paid', { limit: 0, want: [...six, anId()] });
  assert.deepEqual([r.status, r.problem], [400, 'http-400']);
  assert.equal((await call(hq, 'paid', { limit: 0, want: ['not an id'] })).status, 400);
  // An older desk: its strict check takes limit and nothing else.
  hq.old = true;
  r = await call(hq, 'paid', { limit: 0, want: [rows[0].id] });
  assert.equal(r.status, 400);
  r = await call(hq, 'paid', { limit: 0 });
  assert.deepEqual([r.status, Object.keys(r.json)], [200, ['rows', 'review']]);
});

test('/state refuse: a sign-up held for review or stopped as a problem is ended, and then takes no report; any other is left; an older desk ends only one held for review', async () => {
  const hq = await fakeHq();
  const ids = { review: anId(), problem: anId(), claiming: anId(), claimed: anId(), approved: anId() };
  for (const [state, id] of Object.entries(ids)) hq.known.set(id, { state: state === 'approved' ? 'review' : state, details: paid({ id }) });
  // The one stopped as a problem had a link at HQ before it stopped.
  hq.known.get(ids.problem).state = 'claiming';
  assert.equal((await call(hq, 'report', claimed(ids.problem, link()))).status, 200);
  assert.equal((await call(hq, 'report', { id: ids.problem, state: 'problem', problem: 'its set-up stopped' })).status, 200);
  assert.equal(hq.known.get(ids.problem).state, 'problem');
  const r = await call(hq, 'state', { ...STATE, approve: [ids.approved, ids.problem], refuse: [ids.review, ids.problem, ids.claiming, ids.claimed, anId()] });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, hq.known.get(id).state])), { review: 'refused', problem: 'refused', claiming: 'claiming', claimed: 'claimed', approved: 'paid' });
  // Refused: no details, and no report is taken, in the desk's words.
  assert.deepEqual(await wantedOf(hq, [ids.problem, ids.review]), [{ signup_id: ids.problem, state: 'refused' }, { signup_id: ids.review, state: 'refused' }]);
  const before = hq.links.length;
  for (const body of [claimed(ids.problem, link()), { id: ids.problem, state: 'live' }, { id: ids.review, state: 'problem', problem: 'x' }]) {
    const said = await call(hq, 'report', body);
    assert.deepEqual([said.status, said.json.error], [409, `this sign-up is refused, so it can't be reported ${body.state}`]);
  }
  assert.equal(hq.links.length, before, 'a refused sign-up is handed no link');
  assert.equal(hq.known.get(ids.problem).state, 'refused');
  assert.deepEqual(hq.calls.slice(-3), ['report claimed (not taken)', 'report live (not taken)', 'report problem (not taken)']);
  // One in both lists is refused.
  const both = anId();
  hq.known.set(both, { state: 'review', details: paid({ id: both }) });
  await call(hq, 'state', { ...STATE, approve: [both], refuse: [both] });
  assert.equal(hq.known.get(both).state, 'refused');
  // An older desk leaves a problem as it is, and says nothing of it.
  const old = await fakeHq();
  old.old = true;
  const [p, v] = [anId(), anId()];
  old.known.set(p, { state: 'problem', details: paid({ id: p }) });
  old.known.set(v, { state: 'review', details: paid({ id: v }) });
  assert.equal((await call(old, 'state', { ...STATE, refuse: [p, v] })).status, 200);
  assert.deepEqual([old.known.get(p).state, old.known.get(v).state], ['problem', 'refused']);
});

test('/report claimed: a link it doesn’t hold is a new link, the first or one after it; the same link again changes nothing; one reported once it is live leaves it live', async () => {
  const hq = await fakeHq();
  const row = paid();
  hq.rows = [row];
  await call(hq, 'paid', { limit: 1 });
  const [first, second] = [link(), link()];
  assert.equal((await call(hq, 'report', claimed(row.id, first))).status, 200);
  assert.deepEqual(hq.links, [{ id: row.id, token: first.token, again: false }]);
  assert.equal(hq.known.get(row.id).state, 'claimed');
  // Its answer was lost: the same report again, twice. Taken, and nothing new.
  for (let i = 0; i < 2; i += 1) assert.equal((await call(hq, 'report', claimed(row.id, first))).status, 200);
  assert.equal(hq.links.length, 1, 'one link, however often it is reported');
  assert.equal(hq.reports.length, 3);
  // A new link ("New link"): a different token.
  assert.equal((await call(hq, 'report', claimed(row.id, second))).status, 200);
  assert.deepEqual(hq.links.map((l) => [l.token, l.again]), [[first.token, false], [second.token, true]]);
  assert.equal((await call(hq, 'report', claimed(row.id, second))).status, 200);
  assert.equal(hq.links.length, 2);
  // Connected, then a new link: it stays live.
  assert.equal((await call(hq, 'report', { id: row.id, state: 'live', live_origin: 'https://riverton.base.win' })).status, 200);
  assert.equal(hq.known.get(row.id).state, 'live');
  assert.equal((await call(hq, 'report', claimed(row.id, link()))).status, 200);
  assert.equal(hq.known.get(row.id).state, 'live');
  assert.equal(hq.links.length, 3);
  // A report HQ doesn't take changes nothing it holds.
  hq.reportStatus.push(500);
  assert.equal((await call(hq, 'report', claimed(row.id, link()))).status, 500);
  assert.equal(hq.links.length, 3);
  // Another sign-up's first link is its own first.
  const other = anId();
  hq.known.set(other, { state: 'claiming', details: paid({ id: other }) });
  assert.equal((await call(hq, 'report', claimed(other, first))).status, 200);
  assert.deepEqual(hq.links.at(-1), { id: other, token: first.token, again: false });
  // As the desk's own check: a link only with 'claimed', and 'claimed' only with one.
  assert.equal((await call(hq, 'report', { id: row.id, state: 'claimed' })).status, 400);
  assert.equal((await call(hq, 'report', { id: row.id, state: 'live', link: link() })).status, 400);
});
