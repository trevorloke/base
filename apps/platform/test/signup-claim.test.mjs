// A paid sign-up's claim (signup-claim.mjs), over the in-memory stand-in
// for Render with ready servers made by the real press: rows in the
// control centre's own database, in one transaction, and nothing asked of
// Render (its client throws if anything is). The ready server's Render
// address, Render's two ids and its pinned instance move to a new client
// campaign named for the sign-up, within the unique indexes that hold each
// to one row; the ready server's row is archived; the new campaign is
// self-serve, with nothing missing in Render, Add its address offered and
// Make it in Render never. The same sign-up again changes nothing; two at
// once take two ready servers, or the second finds none. A ready server is
// given out only while it says its first set-up comes signed by base.win.
// Why a new sign-up would not get a place (waitlistWhy): each reason on
// its own, nobody able to sign up at all told apart from the waitlist, and
// none may be taken exactly when capacityOf says so. How many HQ is told
// (capacityOf) is the sum it always was, for every input. A name is free
// only when its own address can be made for it: the same names and the
// same rule as the DNS client's, held together here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { rig } from './render-rig.mjs';
import { readFileSync } from 'node:fs';
import { claim, notReady, readyRows, nameFree, addressable, DNS_KEPT, capacityOf, noRoom, waitlistWhy, olderDesk, LIMITS, SAID_FRESH_MS, SAID_GONE_MS, DESK } from '../signup-claim.mjs';
import { RESERVED } from '../campaigns.mjs';
import { labelOk } from '../dns-api.mjs';
import { neededFor } from '../render-guard.mjs';
import { verifyLog } from '../log.mjs';

const flat = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const id = () => randomBytes(16).toString('base64url');
// Over the wire (npm run test:platform:pg) each file shares one database,
// and the next test's fresh start removes every campaign: the sign-up
// rows, which name campaigns, go first.
const tidy = (t, db) => t.after(async () => {
  if (process.env.DATABASE_URL) await db.exec("delete from selfserve; delete from signup_actions; update signup_settings set mode = 'off', per_day = 0, total = 0, breaker_at = null, resumed_at = null, lease_by = null, lease_until = null where id = 1");
});
const openGate = async (r) => {
  if (!(await r.env('sample'))?.render_service) await r.connect('sample');
  assert.equal((await r.b.post('/render/check', {})).status, 200);
};
// n ready servers made by the press, each answering as a ready server that
// waits for base.win's signed set-up, pinned as the poller pins.
const readyServers = async (r, n) => {
  await openGate(r);
  const names = [];
  for (let i = 0; i < n; i += 1) {
    r.again();
    assert.equal((await r.b.post('/c/_pool/render/pool', { plan: 'small', code: await r.code() })).status, 303);
    const name = (await r.db.query("select name from campaigns where kind = 'pool' and not (name = any($1::text[])) order by created_at desc limit 1", [names])).rows[0].name;
    const origin = (await r.env(name)).server_url;
    r.serve(origin, { ...r.readyAnswer(origin), bootstrap: 'signed' });
    assert.equal((await r.b.post(`/c/${name}/check-now`, {})).status, 303);
    assert.ok((await r.env(name)).instance, `${name} is pinned`);
    names.push(name);
  }
  return names;
};
// From here on, anything asked of Render throws, and is counted.
const noRender = (r) => {
  const send = r.world.send;
  const asked = [];
  r.world.send = (method, path) => { asked.push(`${method} ${path}`); throw new Error('Render was asked during a claim'); };
  return { asked, restore: () => { r.world.send = send; } };
};
const FOUR = (e) => [e.server_url, e.instance, e.render_service, e.render_db];

test('a claim gives a ready server to a sign-up in rows only: its address, Render’s ids and its instance move, its row is archived, and Render is asked nothing', async (t) => {
  const r = await rig({ campaigns: ['sample'] });
  tidy(t, r.db);
  const [pool] = await readyServers(r, 1);
  const before = await r.env(pool);
  assert.ok(FOUR(before).every(Boolean), 'a ready server has all four');
  assert.deepEqual((await readyRows(r.db)).map((x) => x.name), [pool]);
  const signup = id();
  const stub = noRender(r);
  const got = await claim(r.db, { signupId: signup, slug: 'riverton', orgName: 'Riverton Example Society', kind: 'organization', paidAt: new Date('2026-12-14T05:00:00Z'), readyNames: [pool] });
  stub.restore();
  assert.deepEqual(stub.asked, [], 'nothing was asked of Render');
  assert.deepEqual(got, { ok: true, again: false, campaign: 'riverton', pool, serverUrl: before.server_url });
  // The four moved, each still held by one row (db.sql's unique indexes).
  assert.deepEqual(FOUR(await r.env('riverton')), FOUR(before));
  assert.deepEqual(FOUR(await r.env(pool)), [null, null, null, null]);
  assert.equal((await r.env('riverton')).instance_at?.toString(), before.instance_at?.toString(), 'pinned when it first answered');
  for (const col of ['server_url', 'instance', 'render_service', 'render_db']) {
    const n = (await r.db.query(`select count(*)::int as n from environments where ${col} = $1`, [before[col]])).rows[0].n;
    assert.equal(n, 1, `${col} is held by one row`);
  }
  const camp = (await r.db.query("select * from campaigns where name = 'riverton'")).rows[0];
  assert.deepEqual([camp.kind, camp.display, camp.values, camp.selfserve, camp.archived_at], ['client', 'Riverton Example Society', {}, true, null]);
  assert.ok((await r.db.query('select archived_at from campaigns where name = $1', [pool])).rows[0].archived_at, 'the ready server’s row is archived');
  const rows = (await r.db.query('select * from selfserve')).rows;
  assert.deepEqual(rows.map((x) => [x.signup_id, x.campaign, x.pool, x.kind, x.state, x.tries, new Date(x.paid_at).toISOString()]),
    [[signup, 'riverton', pool, 'organization', 'claimed', 0, '2026-12-14T05:00:00.000Z']]);
  // One line, by no operator: which sign-up and which ready server, nothing about anyone.
  const lines = (await r.db.query("select action, campaign, operator_id, payload from ops_log where action like 'signup.%' order by seq")).rows;
  assert.deepEqual(lines, [{ action: 'signup.claim', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', pool, signup_id: signup } }]);
  assert.equal((await verifyLog(r.db)).ok, true);
  assert.deepEqual(await readyRows(r.db), [], 'none left to give');

  // The same sign-up again: the first claim, and nothing changed or written.
  const [other] = await readyServers(r, 1);
  const seq = (await r.db.query('select max(seq)::int as n from ops_log')).rows[0].n;
  const again = await claim(r.db, { signupId: signup, slug: 'another-name', orgName: 'Another', kind: 'candidate', readyNames: [other] });
  assert.deepEqual(again, { ok: true, again: true, campaign: 'riverton', pool, serverUrl: before.server_url });
  assert.equal((await r.db.query('select max(seq)::int as n from ops_log')).rows[0].n, seq);
  assert.equal((await r.db.query('select count(*)::int as n from selfserve')).rows[0].n, 1);
  assert.deepEqual((await readyRows(r.db)).map((x) => x.name), [other], 'the other ready server is untouched');
  assert.equal((await r.db.query("select count(*)::int as n from campaigns where name = 'another-name'")).rows[0].n, 0);
  // A name that can't be one here is refused before anything is touched.
  for (const slug of ['hq', 'riverton', pool, 'pool-zzzzzz', 'Bad Name', 'ops', '']) {
    assert.deepEqual(await claim(r.db, { signupId: id(), slug, orgName: 'X', readyNames: [other] }), { ok: false, why: 'taken' }, slug);
  }
  // A ready server that wasn't named as ready just now isn't given out.
  assert.deepEqual(await claim(r.db, { signupId: id(), slug: 'lakeside', orgName: 'Lakeside', readyNames: [] }), { ok: false, why: 'none-ready' });
  assert.deepEqual((await readyRows(r.db)).map((x) => x.name), [other]);
});

test('the new campaign’s pages: self-serve, its address not connected yet, nothing missing in Render, Add its address offered, never Make it in Render', async (t) => {
  const r = await rig({ campaigns: ['sample'] });
  tidy(t, r.db);
  const [pool] = await readyServers(r, 1);
  const origin = (await r.env(pool)).server_url;
  assert.equal((await claim(r.db, { signupId: id(), slug: 'riverton', orgName: 'Riverton Example Society', kind: 'organization', readyNames: [pool] })).ok, true);
  // Its server answers as it will once set up: signed set-up, an organization made.
  r.serve(origin, { ...r.readyAnswer(origin), bootstrap: 'signed', campaignMade: true, address: 'https://riverton.base.win' });
  r.again();
  assert.equal((await r.b.post('/c/riverton/check-now', {})).status, 303);
  const list = flat((await r.page('/')).body);
  assert.match(list, /Riverton Example Society Self-serve Production · Answering · d9130ae/);
  assert.match(list, /Address not connected yet/);
  const one = flat((await r.page('/c/riverton')).body);
  assert.match(one, /Riverton Example Society Self-serve/);
  assert.match(one, /riverton\.base\.win Address not connected yet/);
  assert.ok(!r.asked.some((u) => u.includes('riverton.base.win')), 'its own address isn’t asked for until it is connected');
  // What it should have set in Render: what its ready server had, so nothing is missing.
  const camp = (await r.db.query("select * from campaigns where name = 'riverton'")).rows[0];
  assert.deepEqual(neededFor(camp), neededFor({ kind: 'pool' }));
  r.mark();
  const render = flat((await r.page('/c/riverton/render')).body);
  assert.match(render, /Settings Nothing missing/);
  assert.match(render, /Add its address/);
  assert.doesNotMatch(render, /Make it in Render|Missing:/);
  assert.doesNotMatch(flat((await r.page('/c/riverton/setup')).body), /Make it in Render/);
  // A press of Make it in Render anyway: refused, and nothing made.
  const make = await r.b.post('/c/riverton/render/make', {});
  assert.ok(make.status >= 400, `refused: ${make.status}`);
  assert.deepEqual(r.writes(), [], 'nothing written to Render');
  assert.equal(r.world.service('base-win-riverton'), undefined, 'no second server for it');
});

test('two claims at once take two different ready servers, or the second finds none', async (t) => {
  const r = await rig({ campaigns: ['sample'] });
  tidy(t, r.db);
  const pools = await readyServers(r, 2);
  const stub = noRender(r);
  const [a, b] = await Promise.all([
    claim(r.db, { signupId: id(), slug: 'riverton', orgName: 'Riverton', readyNames: pools }),
    claim(r.db, { signupId: id(), slug: 'lakeside', orgName: 'Lakeside', readyNames: pools }),
  ]);
  assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
  assert.notEqual(a.pool, b.pool, 'two different ready servers');
  assert.deepEqual([a.pool, b.pool].sort(), [...pools].sort());
  assert.notEqual(a.serverUrl, b.serverUrl);
  // Both are spoken for: two more at once find none, and make nothing.
  const [c, d] = await Promise.all([
    claim(r.db, { signupId: id(), slug: 'hillcrest', orgName: 'Hillcrest', readyNames: pools }),
    claim(r.db, { signupId: id(), slug: 'seaview', orgName: 'Seaview', readyNames: pools }),
  ]);
  stub.restore();
  assert.deepEqual([c, d], [{ ok: false, why: 'none-ready' }, { ok: false, why: 'none-ready' }]);
  assert.deepEqual(stub.asked, []);
  assert.deepEqual((await r.db.query("select name from campaigns where selfserve is true order by name")).rows.map((x) => x.name), ['lakeside', 'riverton']);
  assert.equal((await r.db.query('select count(*)::int as n from selfserve')).rows[0].n, 2);
});

test('a ready server is given out only while it answers as one, and says its first set-up comes signed by base.win', async (t) => {
  const r = await rig({ campaigns: ['sample'] });
  tidy(t, r.db);
  const [pool] = await readyServers(r, 1);
  const row = (await readyRows(r.db))[0];
  const origin = row.server_url;
  const check = async (change) => {
    r.serve(origin, change === null ? null : { ...r.readyAnswer(origin), bootstrap: 'signed', ...change });
    await r.b.post(`/c/${pool}/check-now`, {});
    return (await r.db.query("select * from checks where campaign = $1 and via = 'server' order by at desc, id desc limit 1", [pool])).rows[0];
  };
  assert.equal(notReady(row, await check({})), null, 'ready');
  const FAILS = [
    [{ bootstrap: 'secret' }, 'it doesn’t say it waits for base.win’s signed set-up'],
    [{ bootstrap: 'off' }, 'it doesn’t say it waits for base.win’s signed set-up'],
    [{ bootstrap: undefined }, 'it doesn’t say it waits for base.win’s signed set-up'],
    [{ campaignMade: true }, 'an organization is made there already'],
    [{ campaignMade: undefined }, 'it doesn’t say whether an organization is made there'],
    [{ setupOpen: true }, 'anyone can sign up there'],
    [{ database: 'down' }, 'its database isn’t reachable'],
    [{ instance: 'Z'.repeat(22) }, 'its server changed since it first answered'],
    [{ ownOrigin: 'https://elsewhere.onrender.com' }, 'it says it is somewhere else'],
    [{ env: 'staging' }, 'it says it is somewhere else'],
    [{ entry: 'no-key' }, 'base.win sign-in isn’t ready there'],
  ];
  for (const [change, words] of FAILS) assert.equal(notReady(row, await check(change)), words, JSON.stringify(change));
  assert.equal(notReady(row, await check(null)), 'it isn’t answering');
  // The bootstrap field is recorded as said, and only as a short word.
  assert.equal((await check({ bootstrap: 'signed' })).bootstrap, 'signed');
  // Not archived, all four saved, no make running: or it isn't in the list at all.
  await r.db.query("insert into render_jobs (id, campaign, env, what, state, asked_in) values ('0123456789abcdef0123456789abcdef', $1, 'production', 'make', 'running', 'test')", [pool]);
  assert.deepEqual(await readyRows(r.db), [], 'a make running');
  assert.deepEqual(await claim(r.db, { signupId: id(), slug: 'riverton', orgName: 'Riverton', readyNames: [pool] }), { ok: false, why: 'none-ready' }, 'and the claim looks again');
  await r.db.query("update render_jobs set state = 'done' where id = '0123456789abcdef0123456789abcdef'");
  assert.deepEqual((await readyRows(r.db)).map((x) => x.name), [pool]);
  await r.db.query("update environments set render_db = null where campaign = $1", [pool]);
  assert.deepEqual(await readyRows(r.db), [], 'Render’s database id not saved');
});

// A sign-up is given a server only under a name its own address can be
// made for. The DNS client (dns-api.mjs) decides which names those are;
// signup-claim.mjs, which may not import it, holds the same names and the
// same rule, and this test holds the two together: change one and not the
// other, and it fails.
test('a name whose own address could never be made is never free: the names base.win keeps in its DNS and the DNS client’s own rule, name for name', async (t) => {
  const r = await rig({ campaigns: ['sample'] });
  tidy(t, r.db);
  // The DNS client's kept names, read from its own file.
  const src = readFileSync(new URL('../dns-api.mjs', import.meta.url), 'utf8');
  const list = src.match(/const DNS_RESERVED = new Set\(\[([^\]]+)\]\)/);
  assert.ok(list, 'the DNS client’s kept names');
  assert.ok(list[1].trimEnd().endsWith('...RESERVED'), 'with the control centre’s own reserved names');
  const kept = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(kept.length >= 39);
  assert.deepEqual([...new Set(DNS_KEPT)].sort(), [...new Set([...kept, ...RESERVED])].sort(), 'the same names, both ways');
  assert.ok(Object.isFrozen(DNS_KEPT));
  // The same rule, over every kept name and every shape a name can take.
  const SHAPES = ['riverton', 'riverton-2', 'a-b-c', 'abc', '123', 'ab1', 'x'.repeat(40), 'ab', 'a', 'x'.repeat(41), 'x'.repeat(63), 'a--b', 'riverton--east', 'xn--abc', 'xn--riverton-abc',
    'pool-abcdef', 'pool-x', '-ab', 'ab-', 'Abc', 'a_b', 'a.b', 'a b', 'webmail2', 'my-shop', '', ' ', null, undefined, 7, ['abc'], { name: 'abc' }];
  for (const name of [...DNS_KEPT, ...kept, ...SHAPES]) assert.equal(addressable(name), labelOk(name), `the two rules on ${String(name)}`);
  // Free only when its address can be made; and every one the rule turns away is turned away here.
  for (const name of ['riverton', 'riverton-2', 'a-b-c', 'abc', 'x'.repeat(40), 'webmail2', 'my-shop']) assert.equal(await nameFree(r.db, name), true, name);
  for (const name of [...DNS_KEPT, ...SHAPES.filter((x) => !labelOk(x))]) assert.equal(await nameFree(r.db, name), false, String(name));
  // Ones a campaign's short name may be, which only the DNS rule turns away.
  for (const name of ['webmail', 'autodiscover', 'autoconfig', 'shop', 'store', 'blog', 'docs', 'support', 'smtp', 'ns1', 'try', 'base', 'ab', 'a--b', 'x'.repeat(41)]) {
    assert.equal(labelOk(name), false, name);
    assert.equal(await nameFree(r.db, name), false, name);
  }
});

test('names and limits: a name is free only as a short name nobody here has; capacity is never more than the ready servers or the limits', async (t) => {
  const r = await rig({ campaigns: ['sample'] });
  tidy(t, r.db);
  assert.equal(await nameFree(r.db, 'riverton'), true);
  for (const name of ['sample', 'hq', 'ops', 'www', 'start', 'pool-abcdef', 'Riverton', 'riverton-', '-riverton', 'river_ton', 'x'.repeat(64), null]) {
    assert.equal(await nameFree(r.db, name), false, String(name));
  }
  await r.db.query("insert into campaigns (name, display, kind, archived_at) values ('oldtown', 'Old Town', 'client', now())");
  assert.equal(await nameFree(r.db, 'oldtown'), false, 'archived or not');
  const s = { mode: 'open', per_day: 10, total: 25, breaker_at: null };
  const none = { day: 0, hour: 0, kept: 0 };
  assert.deepEqual(LIMITS, { perDay: 10, total: 25, anHour: 6 });
  assert.equal(capacityOf(s, 3, none), 3, 'the ready servers');
  assert.equal(capacityOf(s, 9, none), 6, 'six an hour');
  assert.equal(capacityOf(s, 9, { day: 0, hour: 5, kept: 0 }), 1);
  assert.equal(capacityOf({ ...s, per_day: 4 }, 9, { day: 3, hour: 0, kept: 3 }), 1, 'the day’s limit');
  assert.equal(capacityOf({ ...s, total: 5 }, 9, { day: 0, hour: 0, kept: 4 }), 1, 'the total');
  assert.equal(capacityOf({ ...s, total: 5 }, 9, { day: 0, hour: 0, kept: 7 }), 0, 'never below none');
  assert.equal(capacityOf({ ...s, per_day: 50, total: 99 }, 50, { day: 9, hour: 0, kept: 0 }), 1, 'never past 10 a day, whatever the row says');
  assert.equal(capacityOf({ ...s, per_day: 50, total: 99 }, 50, { day: 0, hour: 0, kept: 24 }), 1, 'never past 25 in all');
  assert.equal(capacityOf({ ...s, mode: 'off' }, 3, none), 0, 'off');
  assert.equal(capacityOf({ ...s, mode: 'preview' }, 3, none), 3, 'preview takes sign-ups too');
  assert.equal(capacityOf({ ...s, breaker_at: new Date() }, 3, none), 0, 'paused');
  assert.equal(capacityOf(null, 3, none), 0);
  // As it ships: off, and every limit 0.
  const row = (await r.db.query('select * from signup_settings')).rows;
  assert.equal(row.length, 1);
  assert.deepEqual([row[0].mode, row[0].per_day, row[0].total, row[0].keep, row[0].refill, row[0].auto_address, row[0].temp_link, row[0].breaker_at], ['off', 0, 0, 0, false, false, true, null]);
  assert.equal(capacityOf(row[0], 5, none), 0);
  // The database holds the settings to the limits too.
  for (const bad of ["mode = 'everyone'", 'per_day = 11', 'total = 26', 'keep = 6', 'per_day = -1', 'id = 2']) {
    await assert.rejects(r.db.query(`update signup_settings set ${bad} where id = 1`), bad);
  }
  await assert.rejects(r.db.query('insert into signup_settings (id) values (2)'), 'one row');
});

// How many HQ is told may be taken, as it was written before it shared its
// sum with the reasons (written out again here, on its own): the same
// number for every input, the odd ones too.
test('how many HQ is told: the same number as the sum it was before it shared one with the reasons, for every input', () => {
  const before = (s, readyCount, n) => {
    if (!s || s.mode === 'off' || s.breaker_at) return 0;
    return Math.max(0, Math.min(readyCount, Math.min(s.per_day, 10) - n.day, Math.min(s.total, 25) - n.kept, 6 - n.hour));
  };
  let looked = 0;
  for (const mode of ['off', 'preview', 'open']) for (const perDay of [0, 1, 3, 10, 50]) for (const total of [0, 1, 7, 25, 99]) for (const ready of [0, 1, 2, 5, 6, 7, 30]) {
    for (const day of [0, 1, 2, 3, 9, 10, 12]) for (const kept of [0, 1, 6, 24, 25, 30]) for (const hour of [0, 1, 5, 6, 8]) for (const breaker of [null, new Date()]) {
      const set = { mode, per_day: perDay, total, breaker_at: breaker };
      const n = { day, kept, hour };
      assert.equal(capacityOf(set, ready, n), before(set, ready, n), JSON.stringify({ set, ready, n }));
      looked += 1;
    }
  }
  assert.equal(looked, 3 * 5 * 5 * 7 * 7 * 6 * 5 * 2);
  assert.equal(capacityOf(null, 3, { day: 0, kept: 0, hour: 0 }), 0);
  assert.equal(capacityOf(undefined, 3, { day: 0, kept: 0, hour: 0 }), 0);
  // A few by hand, so the sum above isn't the only word for it.
  const s = { mode: 'open', per_day: 4, total: 9, breaker_at: null };
  assert.equal(capacityOf(s, 5, { day: 1, kept: 2, hour: 0 }), 3, 'the day: 4 less 1');
  assert.equal(capacityOf(s, 2, { day: 1, kept: 2, hour: 0 }), 2, 'the ready servers');
  assert.equal(capacityOf(s, 5, { day: 0, kept: 8, hour: 0 }), 1, 'the total: 9 less 8');
  assert.equal(capacityOf(s, 5, { day: 0, kept: 0, hour: 4 }), 2, 'the hour: 6 less 4');
  assert.equal(capacityOf(s, 5, { day: 4, kept: 0, hour: 0 }), 0);
  assert.equal(capacityOf(s, 5, { day: 9, kept: 0, hour: 0 }), 0, 'never below none');
});

// The Sign-ups page's lines at the top, "Nobody can sign up now" and "New
// sign-ups are going on the waitlist", come from here: what HQ's desk
// checks before it offers a place (its gate), worked out from what this
// side knows.
test('why a new sign-up would not get a place: each reason on its own; none may be taken exactly when the capacity HQ is told is none', () => {
  const now = Date.now();
  const s = { mode: 'preview', per_day: 10, total: 25, breaker_at: null, said_ok_at: new Date(now - 5000) };
  const none = { day: 0, hour: 0, kept: 0 };
  const desk = { at: now - 5000, stripe: 'live', turnstile: true, email: true, seal: true, origins: true, counts: { checkout: 0, paid: 0, review: 0, claiming: 0, claimed: 4, waitlist: 9, problem: 2 } };
  const why = (more = {}) => waitlistWhy({ s, n: none, readyCount: 2, desk, now, ...more });
  assert.equal(SAID_FRESH_MS, 120_000);
  // Nothing wrong: nothing said. Preview takes a test key; Open doesn't.
  assert.deepEqual(why(), []);
  assert.deepEqual(why({ s: { ...s, mode: 'open' } }), []);
  assert.deepEqual(why({ desk: { ...desk, stripe: 'test' } }), []);
  assert.deepEqual(why({ s: { ...s, mode: 'open' }, desk: { ...desk, stripe: 'test' } }), ['stripe-test']);
  // Off: nobody can sign up at all, so nobody is waitlisted, whatever else is so.
  assert.deepEqual(why({ s: { ...s, mode: 'off', per_day: 0, total: 0, said_ok_at: null }, readyCount: 0, desk: { ...desk, stripe: 'missing', seal: false, origins: false } }), []);
  assert.deepEqual(waitlistWhy({ s: null, n: none, readyCount: 0, desk: null, now }), []);
  // None may be taken: each thing that holds it at none.
  assert.deepEqual(why({ s: { ...s, per_day: 0 } }), ['day-zero']);
  assert.deepEqual(why({ s: { ...s, per_day: 3 }, n: { ...none, day: 3 } }), ['day-reached']);
  assert.deepEqual(why({ s: { ...s, per_day: 99 }, n: { ...none, day: 10 } }), ['day-reached'], 'never past 10 a day, whatever the row says');
  assert.deepEqual(why({ s: { ...s, total: 0 } }), ['total-zero']);
  assert.deepEqual(why({ s: { ...s, total: 4 }, n: { ...none, kept: 4 } }), ['total-reached']);
  assert.deepEqual(why({ n: { ...none, hour: 6 } }), ['hour']);
  assert.deepEqual(why({ readyCount: 0 }), ['no-ready']);
  assert.deepEqual(why({ s: { ...s, breaker_at: new Date(now) } }), ['paused']);
  assert.deepEqual(why({ s: { ...s, per_day: 0, total: 0, breaker_at: new Date(now) }, readyCount: 0 }), ['paused', 'day-zero', 'total-zero', 'no-ready'], 'every one that holds, so one look fixes them all');
  // Every place is held by a sign-up that has paid at HQ (paid, held for review, being given a server).
  for (const k of ['paid', 'review', 'claiming']) {
    assert.deepEqual(why({ desk: { ...desk, counts: { ...desk.counts, [k]: 2 } } }), ['held'], k);
    assert.deepEqual(why({ desk: { ...desk, counts: { ...desk.counts, [k]: 1 } } }), [], `${k}: one of two places is still free`);
  }
  // One still on its payment page holds a place for its first ten minutes
  // only, and HQ's count doesn't say how old each is: with them counted
  // every place is held, without them one is free, so it is said apart.
  assert.deepEqual(why({ desk: { ...desk, counts: { ...desk.counts, checkout: 2 } } }), ['held-paying']);
  assert.deepEqual(why({ desk: { ...desk, counts: { ...desk.counts, checkout: 1 } } }), [], 'one of two places is free whatever its age');
  assert.deepEqual(why({ desk: { ...desk, counts: { checkout: 1, paid: 1 } } }), ['held-paying']);
  assert.deepEqual(why({ desk: { ...desk, counts: { checkout: 5, paid: 1, review: 1 } } }), ['held'], 'the paid ones hold every place by themselves');
  assert.deepEqual(why({ s: { ...s, per_day: 0 }, desk: { ...desk, counts: { checkout: 5 } } }), ['day-zero'], 'none may be taken anyway: said once');
  assert.deepEqual(why({ desk: { ...desk, counts: {} } }), []);
  assert.deepEqual(why({ desk: { ...desk, counts: { checkout: 'many', paid: -3, review: 1.5 } } }), [], 'only whole numbers count');
  // What a paid sign-up needs of HQ.
  assert.deepEqual(why({ desk: { ...desk, stripe: 'missing' } }), ['stripe-missing']);
  assert.deepEqual(why({ s: { ...s, mode: 'open' }, desk: { ...desk, stripe: 'missing' } }), ['stripe-missing']);
  assert.deepEqual(why({ desk: { ...desk, seal: false } }), ['seal']);
  assert.deepEqual(why({ desk: { ...desk, origins: false } }), ['origins']);
  // An older HQ says neither: not known, and never a reason.
  for (const unknown of [null, undefined]) assert.deepEqual(why({ desk: { ...desk, seal: unknown, origins: unknown } }), []);
  const { seal, origins, ...older } = desk;
  assert.deepEqual([seal, origins, why({ desk: older })], [true, true, []]);
  // HQ hasn't taken what this side said in the last two minutes: the waitlist.
  assert.deepEqual(why({ s: { ...s, said_ok_at: new Date(now - SAID_FRESH_MS + 1000) } }), []);
  assert.deepEqual(why({ s: { ...s, said_ok_at: new Date(now - SAID_FRESH_MS - 1000) } }), ['not-taken']);
  // Nor in the last ten: its desk takes no sign-up at all, like one never told.
  assert.equal(SAID_GONE_MS, 600_000);
  assert.deepEqual(why({ s: { ...s, said_ok_at: new Date(now - SAID_GONE_MS + 1000) } }), ['not-taken']);
  assert.deepEqual(why({ s: { ...s, said_ok_at: new Date(now - SAID_GONE_MS - 1000) } }), ['gone']);
  assert.deepEqual(why({ s: { ...s, per_day: 0, said_ok_at: new Date(now - SAID_GONE_MS - 1000) }, desk: { ...desk, seal: false } }), ['day-zero', 'seal', 'gone'], 'with what would hold a sign-up back once HQ is told again');
  // It never has: its desk has nothing to go by, and offers no form at all.
  assert.deepEqual(why({ s: { ...s, said_ok_at: null } }), ['never']);
  assert.deepEqual(why({ s: { ...s, said_ok_at: 'not a time' } }), ['never']);
  assert.deepEqual(why({ s: { ...s, said_ok_at: new Date(now - 5000).toISOString() } }), [], 'a time as text is a time');
  // What HQ's desk said over two minutes ago isn't counted; with no answer at all, only what this side knows is.
  assert.deepEqual(why({ desk: { ...desk, at: now - SAID_FRESH_MS - 1000, stripe: 'missing', seal: false, origins: false, counts: { checkout: 9 } } }), []);
  assert.deepEqual(why({ desk: null }), []);
  assert.deepEqual(why({ desk: null, s: { ...s, per_day: 0 } }), ['day-zero']);
  // Several at once, in one order.
  assert.deepEqual(why({ s: { ...s, mode: 'open', per_day: 0, said_ok_at: null }, desk: { ...desk, stripe: 'test', seal: false, origins: false } }), ['day-zero', 'stripe-test', 'seal', 'origins', 'never']);

  // ── The runner's last try at telling HQ, and the last thing HQ took ──
  const ok = { mode: 'preview', capacity: 2, breaker: false, at: now - 5000, ok: true, problem: null };
  const took = { mode: 'preview', capacity: 2, at: now - 5000 };
  const bad = (problem, more = {}) => ({ ...ok, ok: false, problem, ...more });
  assert.deepEqual(why({ told: ok, took }), [], 'taken, and all as it is now');
  // HQ's desk is off (its "not here"): said at once, not two minutes on, and whatever was taken before.
  assert.deepEqual(why({ told: bad('http-404') }), ['desk-off']);
  assert.deepEqual(why({ told: bad('http-404'), took }), ['desk-off']);
  assert.deepEqual(why({ told: bad('http-404'), s: { ...s, said_ok_at: null } }), ['desk-off'], 'not also "never"');
  assert.deepEqual(why({ told: bad('http-404'), s: { ...s, said_ok_at: new Date(now - 10 * SAID_FRESH_MS) } }), ['desk-off'], 'not also "not taken"');
  assert.deepEqual(why({ told: bad('http-404'), s: { ...s, per_day: 0 }, desk: { ...desk, seal: false } }), ['day-zero', 'seal', 'desk-off'], 'with what else would hold a sign-up back');
  assert.deepEqual(why({ told: bad('http-404', { at: now - SAID_FRESH_MS - 1000 }) }), [], 'a try over two minutes old (this process isn’t the one telling HQ) says nothing of now');
  assert.deepEqual(why({ told: bad('http-404'), s: { ...s, mode: 'off' } }), [], 'off: the page says so already');
  // Any other try that wasn't taken: nothing is wrong yet, and it is said apart; two minutes on, the waitlist.
  for (const problem of ['http-401', 'http-400', 'http-500', 'no-address', 'not-signed', 'timeout', 'ECONNREFUSED', 'not-json']) {
    assert.deepEqual(why({ told: bad(problem), took }), ['failing'], problem);
    assert.deepEqual(why({ told: bad(problem), s: { ...s, per_day: 0 } }), ['day-zero', 'failing'], problem);
  }
  const stale = { ...s, said_ok_at: new Date(now - SAID_FRESH_MS - 1000) };
  // HQ answered, or was never asked (a reason on this side): its desk is up, so the waitlist.
  for (const problem of ['http-401', 'http-400', 'http-500', 'no-address', 'not-signed', 'bad-url', 'not-https', 'blocked-address']) assert.deepEqual(why({ told: bad(problem), s: stale }), ['not-taken'], problem);
  // No answer from HQ at all: the waitlist if it answers the form, and no form if it answers nobody.
  for (const problem of ['timeout', 'ECONNREFUSED', 'ENOTFOUND', 'not-json', 'redirect', 'error', '', null]) assert.deepEqual(why({ told: bad(problem), s: stale }), ['not-answering'], String(problem));
  assert.deepEqual(why({ told: null, s: stale }), ['not-taken'], 'not known here (a restart): the next round knows');
  assert.deepEqual(why({ told: ok, s: stale }), ['not-taken']);
  // Ten minutes on it is the same whatever the last try met: nobody can sign up.
  const gone = { ...s, said_ok_at: new Date(now - SAID_GONE_MS - 1000) };
  for (const problem of ['http-401', 'http-500', 'no-address', 'not-signed', 'timeout', 'ECONNREFUSED', 'not-json', '', null]) assert.deepEqual(why({ told: bad(problem), s: gone }), ['gone'], String(problem));
  assert.deepEqual(why({ told: null, s: gone }), ['gone']);
  assert.deepEqual(why({ told: bad('http-404'), s: gone }), ['desk-off'], 'its desk is off: that is the thing to set');
  // An HQ whose desk is older than this release: its answer said nothing
  // of how the call reached it, and the runner keeps null for that. Such a
  // desk has no ten-minute end, so it is never said to be gone, however
  // old its last answer; and it holds a place for every payment page
  // still open, so that is certain there, never "may".
  const old = { ...desk, hops: null, proxies: null };
  assert.deepEqual([olderDesk(old), olderDesk({ ...old, at: 0 }), olderDesk(null), olderDesk(undefined), olderDesk(desk), olderDesk({ ...desk, hops: 0 }), olderDesk({ ...desk, hops: 2 })], [true, true, false, false, false, false, false]);
  assert.deepEqual(why({ desk: old }), []);
  for (const at of [now - 5000, now - SAID_GONE_MS - 1000]) {
    assert.deepEqual(why({ desk: { ...old, at }, s: gone }), ['not-taken'], 'the waitlist, as that desk does');
    assert.deepEqual(why({ desk: { ...old, at }, s: gone, told: bad('timeout') }), ['not-answering']);
    assert.deepEqual(why({ desk: { ...old, at }, s: gone, told: bad('http-404') }), ['desk-off']);
  }
  assert.deepEqual(why({ desk: { ...old, hops: 1 }, s: gone }), ['gone'], 'this release’s desk');
  assert.deepEqual(why({ desk: null, s: gone }), ['gone'], 'no answer yet says nothing of which desk it is');
  assert.deepEqual(why({ desk: { ...old, counts: { checkout: 2 } } }), ['held']);
  assert.deepEqual(why({ desk: { ...old, counts: { checkout: 1, paid: 1 } } }), ['held']);
  assert.deepEqual(why({ desk: { ...old, counts: { checkout: 1 } } }), [], 'one of two places is free');
  assert.deepEqual(why({ desk: { ...old, counts: { paid: 1 } } }), []);
  // HQ still goes by Off, the last thing it took (the mode was changed a moment ago): no form yet.
  const off = { mode: 'off', capacity: 0, at: now - 5000 };
  assert.deepEqual(why({ took: off }), ['not-told']);
  assert.deepEqual(why({ took: off, s: { ...s, mode: 'open' }, desk: { ...desk, counts: { paid: 5 } } }), ['held', 'not-told']);
  assert.deepEqual(why({ took: off, s: { ...s, mode: 'open' }, desk: { ...desk, counts: { checkout: 5 } } }), ['held-paying', 'not-told']);
  assert.deepEqual(why({ took: off, told: bad('http-500') }), ['not-told'], 'whether or not the try after it was taken');
  assert.deepEqual(why({ took: { ...off, at: now - 10 * SAID_FRESH_MS }, s: { ...s, said_ok_at: new Date(now - 10 * SAID_FRESH_MS) } }), ['not-told'], 'however long ago: it is what HQ has');
  assert.deepEqual(why({ took: off, told: bad('http-404') }), ['desk-off']);
  // Open chosen a moment ago, and HQ still goes by Preview: only today's link gets the form.
  const open = { ...s, mode: 'open' };
  assert.deepEqual(why({ took, s: open }), ['still-preview']);
  assert.deepEqual(why({ took, s: open, told: bad('http-500') }), ['still-preview', 'failing']);
  assert.deepEqual(why({ took, s: { ...open, said_ok_at: new Date(now - 60_000) } }), [], 'HQ took something else since, from another process: not known here');
  assert.deepEqual(why({ took: { ...took, at: now - SAID_FRESH_MS - 1000 }, s: { ...open, said_ok_at: new Date(now - SAID_FRESH_MS - 1000) } }), ['still-preview', 'not-taken'], 'two minutes on: the waitlist for today’s link, no form for anyone else');
  assert.deepEqual(why({ took, s: open, told: bad('http-404') }), ['desk-off']);
  assert.deepEqual(why({ took: { ...took, at: now - SAID_GONE_MS - 1000 }, s: { ...open, said_ok_at: new Date(now - SAID_GONE_MS - 1000) } }), ['gone'], 'ten minutes on: no form for today’s link either');
  assert.deepEqual(why({ took: { ...took, mode: 'open' }, s: open }), []);
  assert.deepEqual(why({ took: { ...took, mode: 'open' } }), [], 'Preview here and HQ still Open: a new sign-up still gets a place');
  // Preview, and no code can be made today (OPS_SECRET too short): no link opens the form.
  assert.deepEqual(why({ code: false }), ['no-code']);
  assert.deepEqual(why({ code: false, s: open }), [], 'Open needs no code');
  assert.deepEqual(why({ code: false, s: { ...s, per_day: 0 } }), ['day-zero', 'no-code']);
  // Another process has told HQ since (a deploy): what this one last had taken says nothing of now.
  assert.deepEqual(why({ took: { ...off, at: now - 60_000 } }), []);
  assert.deepEqual(why({ took: { ...took, capacity: 0, at: now - 60_000 } }), []);
  assert.deepEqual(why({ took: off, s: { ...s, said_ok_at: null } }), ['never']);
  // There is room again (a limit raised, a ready server back), and HQ still goes by none.
  assert.deepEqual(why({ took: { ...took, capacity: 0 } }), ['not-told-room']);
  assert.deepEqual(why({ took: { ...took, capacity: 0 }, desk: null }), ['not-told-room']);
  assert.deepEqual(why({ took: { ...took, capacity: 0 }, s: { ...s, per_day: 0 } }), ['day-zero'], 'none may be taken now either: the reason alone');
  assert.deepEqual(why({ took: { ...took, capacity: 0 }, s: stale }), ['not-taken'], 'two minutes on, HQ goes by nothing it took');
  // HQ goes by fewer places than there are now, and those are held.
  assert.deepEqual(why({ took: { ...took, capacity: 1 }, desk: { ...desk, counts: { paid: 1 } } }), ['held']);
  assert.deepEqual(why({ took: { ...took, capacity: 2 }, desk: { ...desk, counts: { paid: 1 } } }), []);
  assert.deepEqual(why({ took: { ...took, capacity: 9 }, desk: { ...desk, counts: { paid: 2 } } }), ['held'], 'never more places than there are now');
  assert.deepEqual(why({ took: { ...took, capacity: 1 }, desk: { ...desk, counts: { checkout: 1 } } }), ['held-paying']);
  assert.deepEqual(why({ took: { ...took, capacity: 2 }, desk: { ...desk, counts: { checkout: 1 } } }), []);
  assert.deepEqual(why({ took: { ...took, capacity: 9 }, desk: { ...desk, counts: { checkout: 2 } } }), ['held-paying'], 'never more places than there are now');

  // One sum: with sign-ups on, a reason none may be taken exactly when capacityOf (what HQ is told) is none.
  let looked = 0;
  for (const mode of ['preview', 'open']) for (const perDay of [0, 1, 10, 50]) for (const total of [0, 1, 25, 99]) for (const ready of [0, 1, 9]) {
    for (const day of [0, 1, 10]) for (const kept of [0, 1, 25]) for (const hour of [0, 5, 6]) for (const breaker of [null, new Date(now)]) {
      const set = { mode, per_day: perDay, total, breaker_at: breaker };
      const n = { day, kept, hour };
      const reasons = noRoom(set, ready, n);
      assert.equal(reasons.length === 0, capacityOf(set, ready, n) > 0, JSON.stringify({ set, ready, n, reasons }));
      assert.equal(reasons.includes('paused'), Boolean(breaker));
      looked += 1;
    }
  }
  assert.equal(looked, 2 * 4 * 4 * 3 * 3 * 3 * 3 * 2);
});

// The Sign-ups page names numbers that are the desk's own. The desk's file
// is read as text (nothing of the server is loaded here): each number there
// is the one this side holds, so a change at the desk fails here until the
// page's words are changed with it.
test('the desk’s numbers the page names are the desk’s own: its two times without word, how long an unpaid page holds a place, pages an address, and the waitlist’s size and its day', () => {
  const store = readFileSync(new URL('../../../server/ext/start/store.js', import.meta.url), 'utf8');
  const desk = (name) => {
    const m = new RegExp(`^export const ${name} = ([0-9_ *]+);$`, 'm').exec(store);
    assert.ok(m, `${name} is no longer a number written out in the desk’s store.js`);
    return m[1].split('*').reduce((n, part) => n * Number(part.replaceAll('_', '').trim()), 1);
  };
  assert.equal(SAID_FRESH_MS, desk('STATE_FRESH_MS'));
  assert.equal(SAID_GONE_MS, desk('STATE_GONE_MS'));
  assert.deepEqual({ ...DESK }, { holdMs: desk('HOLD_MS'), openPages: desk('OPEN_PAGES_MAX'), waitlistMax: desk('WAITLIST_MAX'), listDayMax: desk('LIST_DAY_MAX') });
  assert.ok(Object.isFrozen(DESK));
  for (const n of [SAID_FRESH_MS, SAID_GONE_MS, DESK.holdMs]) assert.ok(Number.isInteger(n / 60_000) && n > 0, 'said in whole minutes');
});
