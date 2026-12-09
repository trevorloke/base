// A visitor's private sample (server/demo/sandbox.js, sweep.js,
// routes/demo.js; DEMO.md 3.4 and 3.7): made by a click, its own campaign
// with two made-up accounts, ending 24 hours after the click and never
// later; one from the pool starts its 24 hours when it is taken; one nobody
// takes is gone after six hours; one browser holds one sample; the limits
// on starting one; sign-up closed. And on a client's server and on staging
// none of it exists: every door is "not found" and nothing is looked at.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { Client } = await import('./helpers.js');
const { emptyServer, restore, asDemo, visitor, Browser } = await import('./demo-helpers.js');
const { app } = await import('../index.js');
const { demoOn } = await import('../lib/demoguard.js');
const { build, refillPool, sandboxOf, remove, packOf } = await import('../demo/sandbox.js');
const { sweep, startSweep } = await import('../demo/sweep.js');
const { demoSchema } = await import('../demo/schema.js');
const { privateLooked } = await import('../demo/private.js');
const { gateLooked } = await import('../lib/demogate.js');
const { KINDS } = await import('../demo/kinds/index.js');
const { PLACES } = await import('../demo/places/index.js');

let db;
beforeEach(async () => { db = await emptyServer(); });
afterEach(restore);
const quiet = () => {};
const HOUR = 3_600_000;
const moveClock = (ms) => { process.env.BASE_CLOCK_SHIFT_MS = String(ms); };
const n = async (sql, args = []) => Number((await db.query(sql, args)).rows[0].n);
const tableThere = async (name) => Boolean((await db.query('select to_regclass($1) as t', [name])).rows[0].t);
const counts = async () => Object.fromEntries((await db.query('select what, sum(n) as n from demo_counts group by what')).rows.map((r) => [r.what, Number(r.n)]));

test('on a client’s server and on staging the demo’s doors do not exist: not found, nothing looked at, no table made, sign-up as it was', async () => {
  for (const env of ['production', 'staging', 'demo']) {
    process.env.BASE_ENV = env; // "demo" alone is today's shared-sample demo: the new mode is not on
    assert.equal(demoOn(), false);
    const looked = [privateLooked(), gateLooked()];
    const c = new Browser();
    for (const [method, path, body] of [['GET', '/api/demo/choices'], ['POST', '/api/demo/sandbox', { kind: 'political', place: 'vancouver' }],
      ['POST', '/api/demo/as', { who: 'volunteer' }], ['POST', '/api/demo/end', {}], ['GET', '/api/demo/stats'], ['POST', '/api/demo/count', { what: 'get_own' }]]) {
      const r = await c.reqWith(method, path, body);
      assert.equal(r.status, 404, `${env} ${method} ${path}`);
      assert.deepEqual(r.json, { error: 'not found' });
    }
    assert.equal((await c.reqWith('GET', '/robots.txt')).headers.get('x-robots-tag'), 'noindex, nofollow, noarchive', 'the app address’s own header (lib/noindex.js), nothing of the demo’s');
    assert.deepEqual([privateLooked(), gateLooked()], looked, `${env}: the request path is a pure pass-through`);
    // The functions themselves do nothing.
    assert.equal(await build(db, { kind: 'political', place: 'vancouver' }, quiet), null);
    assert.equal(await refillPool(db, quiet), 0);
    assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 0, stuck: 0, recycled: 0 });
    assert.equal(startSweep(db, quiet), null);
    assert.equal(await demoSchema(db), false);
    assert.equal(await remove(db, '00000000-0000-4000-8000-000000000001'), false);
    assert.equal(await sandboxOf(db, '00000000-0000-4000-8000-000000000001'), null);
    assert.equal(await tableThere('public.demo_sandboxes'), false, `${env}: no demo table`);
    assert.equal(await tableThere('public.demo_counts'), false);
    assert.equal(await tableThere('demo_meta.marker'), false);
  }
  // First-run sign-up is what it always was.
  process.env.BASE_ENV = 'production';
  const first = new Client();
  assert.equal((await first.signup()).status, 201);
  assert.equal((await new Client().signup()).status, 403, 'and closed after the first, as before');
  const setup = (await first.get('/api/auth/setup')).json;
  assert.equal('demo' in setup, false);
});

test('Open my sample: a campaign of the visitor’s own, two made-up accounts no mail can reach, a sign-in ending 24 hours from the click', async () => {
  await asDemo(db);
  const before = Date.now();
  const { c, res, id } = await visitor(db);
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.deepEqual(Object.keys(res.json).sort(), ['endsAt', 'ready', 'start']);
  assert.equal(res.json.start, '/admin/people/connected', 'it opens on who knows whom');
  const ends = new Date(res.json.endsAt).getTime();
  assert.ok(ends >= before + 24 * HOUR && ends <= Date.now() + 24 * HOUR, 'ends 24 hours from the click');
  // The cookie lasts as long as the sample, and is the app's own kind.
  const maxAge = Number(/Max-Age=(\d+)/i.exec(c.setCookie)[1]);
  assert.ok(maxAge > 24 * 3600 - 120 && maxAge <= 24 * 3600, `Max-Age ${maxAge}`);
  assert.match(c.setCookie, /HttpOnly/i);
  assert.match(c.setCookie, /SameSite=Strict/i);

  const row = await sandboxOf(db, id);
  assert.equal(row.state, 'ready');
  assert.equal(row.kind, 'political');
  assert.equal(row.place, 'vancouver');
  assert.equal(row.country, 'CA');
  assert.equal(new Date(row.expires_at).getTime() - new Date(row.started_at).getTime(), 24 * HOUR);
  const users = (await db.query('select u.email, u.password_hash, m.role from users u join memberships m on m.user_id = u.id where m.workspace_id = $1 order by m.role', [id])).rows;
  assert.deepEqual(users.map((u) => u.role), ['manager', 'volunteer']);
  for (const u of users) {
    assert.match(u.email, /^(manager|volunteer)-[0-9a-f]{16}@demo\.invalid$/);
    assert.equal(u.password_hash, 'none', 'no password opens it');
  }
  assert.equal(await n('select count(*) as n from users'), 2);
  const session = (await db.query('select expires_at from sessions')).rows;
  assert.equal(session.length, 1, 'the sign-in used to load the sample is gone');
  assert.equal(new Date(session[0].expires_at).getTime(), new Date(row.expires_at).getTime());

  // Signed in as the manager, in the sample's own campaign, with its own place.
  const me = (await c.get('/api/auth/me')).json;
  assert.equal(me.role, 'manager');
  assert.equal(me.workspace.id, id);
  assert.match(me.workspace.slug, /^sample-[0-9a-f]{16}$/, 'an address for its pages that nobody can guess');
  assert.deepEqual(me.workspace.settings.demo, { kind: 'political', place: 'vancouver' }, 'kind and place only: every member reads the settings');
  assert.equal(me.org.name, 'Sample Campaign');
  assert.equal(me.org.env, 'demo');
  assert.equal(me.org.city, 'Vancouver');
  assert.equal(me.org.tz, 'America/Vancouver');
  assert.equal(me.org.jurisdiction, 'sample-vancouver');
  assert.equal(me.org.currency, 'CAD');
  assert.deepEqual(me.org.slates.map((s) => s.code), ['council']);
  assert.equal(me.org.demo.kind, 'political');
  assert.equal(me.org.demo.place, 'vancouver');
  assert.equal(me.org.demo.label, 'Election campaign · Vancouver');
  assert.equal(me.org.demo.start, '/admin/people/connected');
  assert.equal(me.org.demo.endsAt, res.json.endsAt);
  assert.ok(me.org.demo.tryThis.length >= 3 && me.org.demo.tryThis.length <= 5);
  assert.match(me.org.demo.rules, /Sample rules, made up/);
  assert.ok(me.org.map?.bounds, 'its maps open on its own place');

  // Filled: people on the sample's streets, four turfs, five shifts, and two events (each with its own shift).
  assert.equal(await n('select count(*) as n from persons where workspace_id = $1', [id]), 13, 'twelve made-up people and the sample’s own volunteer');
  assert.equal(await n('select count(*) as n from turfs where workspace_id = $1', [id]), 4);
  assert.equal(await n('select count(*) as n from shifts s where workspace_id = $1 and not exists (select 1 from gatherings g where g.shift_id = s.id)', [id]), 5);
  assert.equal(await n('select count(*) as n from gatherings where workspace_id = $1', [id]), 2);
  assert.equal(await n("select count(*) as n from persons where workspace_id = $1 and (address !~ '^99[0-9][0-9] ' or (email is not null and email !~ '@(example\\.org|demo\\.invalid)$') or (phone is not null and phone !~ '555-?01[0-9][0-9]$'))", [id]), 0,
    'every address is 9900-9999, every email example.org (the volunteer’s own: demo.invalid), every phone 555-01xx');
  assert.equal((await c.get('/api/persons')).status, 200);
  assert.deepEqual(await counts(), { made: 1 });
});

test('the full sample fits a sample’s own limits: 200 people, and far fewer changes than a sample may hold', async () => {
  await asDemo(db, { DEMO_SAMPLE_PEOPLE: '' });
  const { res, id } = await visitor(db);
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.equal(await n('select count(*) as n from persons where workspace_id = $1', [id]), 201);
  const seq = await n('select event_seq as n from workspaces where id = $1', [id]);
  assert.ok(seq < 2500, `the load used ${seq} of 5,000 changes: a visitor has room to work`);
  // A season of work in the visitor's own sample (lib/samplecampaign.js):
  // teammates beside its two accounts, who knows whom, and people who signed
  // its petition through a teammate's link, through its own website's form.
  assert.equal(await n("select count(*) as n from memberships where workspace_id = $1 and role = 'volunteer'", [id]), 5, 'its volunteer and four teammates');
  assert.ok(await n('select count(*) as n from relationships where workspace_id = $1 and brought_in is not null', [id]) >= 3);
  assert.ok(await n("select count(*) as n from site_actions where workspace_id = $1 and referrer_id is not null and source like 'kit-%'", [id]) > 0);
  assert.equal(await n('select count(*) as n from site_posts where workspace_id = $1 and status = $2', [id, 'published']), 1);
  assert.ok(await n('select count(*) as n from turf_members where workspace_id = $1', [id]) >= 7, 'walk lists for the manager, the teammates and the volunteer');
});

test('a sample is made only by the app’s own POST: a page load, another site’s form and a cross-site call make nothing', async () => {
  await asDemo(db);
  assert.equal((await app.request('/api/demo/sandbox')).status, 404, 'GET makes nothing');
  const form = await app.request('/api/demo/sandbox', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'kind=political&place=vancouver' });
  assert.equal(form.status, 415);
  const cross = await app.request('/api/demo/sandbox', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, body: JSON.stringify({ kind: 'political', place: 'vancouver' }) });
  assert.equal(cross.status, 403);
  assert.equal(await n('select count(*) as n from workspaces'), 0);
});

test('the chooser’s lists: the owner’s three kinds and exactly the eleven cities in order; only what is built can be picked', async () => {
  await asDemo(db);
  const r = await new Browser().reqWith('GET', '/api/demo/choices');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.places.map((p) => p.label), ['Vancouver', 'New York', 'London', 'Paris', 'Berlin', 'Tokyo', 'Mumbai', 'Cape Town', 'Brisbane', 'Auckland', 'Rio de Janeiro']);
  assert.deepEqual(r.json.places.filter((p) => p.ready).map((p) => p.key), ['vancouver', 'new-york', 'london', 'paris', 'berlin']);
  assert.deepEqual(r.json.kinds.map((k) => [k.key, k.label]), [['political', 'Election campaign'], ['nonprofit', 'Nonprofit or advocacy group'], ['fundraising', 'Fundraising campaign']]);
  assert.ok(r.json.kinds.every((k) => k.ready && !k.preview), 'nothing coming soon, no early look');
  assert.equal(r.json.hours, 24);
  assert.match(r.json.notice, /made up/);
  assert.equal(r.json.bookUrl, 'https://calendar.app.google/UmrChmWmgmzM3AAf9');
  assert.equal(r.json.contact, 'go@base.win');
  assert.deepEqual(await counts(), { shown: 1 }, 'opening the chooser makes nothing but one count');
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  // A place that is "coming soon", a kind off the chooser (built or not), or
  // anything unknown, is refused in plain words and nothing is made.
  for (const [kind, place] of [['political', 'tokyo'], ['charity', 'vancouver'], ['business', 'paris'], ['union', 'mumbai'], ['community', 'brisbane'], ['union', 'vancouver'], ['community', 'london'], ['fundraising', 'tokyo'], ['political', 'nowhere'], [null, null], ['political', '__proto__'], ['constructor', 'vancouver']]) {
    const { res } = await visitor(db, { kind, place });
    assert.equal(res.status, 400, `${kind} ${place}`);
    assert.equal(res.json.error, 'That sample isn’t ready yet. Pick one that is.');
  }
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  assert.equal(KINDS.length, 3);
  assert.equal(PLACES.length, 11);
});

test('24 hours from the start, never extended: alive at 23:59, ended at 24:00 with 410, then swept; using it does not move its end', async () => {
  await asDemo(db);
  const { c, res, id } = await visitor(db);
  assert.equal(res.status, 201);
  const end = (await sandboxOf(db, id)).expires_at;
  moveClock(12 * HOUR);
  assert.equal((await c.action('person.create', { name: 'Sample Late Addition' })).status, 200);
  assert.equal((await c.reqWith('POST', '/api/demo/as', { who: 'volunteer' })).status, 200);
  assert.equal((await c.reqWith('POST', '/api/demo/as', { who: 'manager' })).status, 200);
  assert.equal(new Date((await sandboxOf(db, id)).expires_at).getTime(), new Date(end).getTime(), 'nothing a visitor does moves the end');
  assert.equal(new Date((await db.query('select max(expires_at) as e from sessions')).rows[0].e).getTime(), new Date(end).getTime(), 'a new sign-in ends when the sample does');
  moveClock(24 * HOUR - 60_000);
  assert.equal((await c.get('/api/persons')).status, 200, 'alive at 23:59');
  assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 0, stuck: 0, recycled: 0 });
  moveClock(24 * HOUR + 1000);
  const late = await c.get('/api/persons');
  assert.equal(late.status, 410);
  assert.equal(late.json.demoEnded, true);
  assert.deepEqual(await sweep(db, quiet), { ended: 1, failed: 0, stuck: 0, recycled: 0 });
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  assert.equal(await n('select count(*) as n from users'), 0);
  assert.equal(await n('select count(*) as n from sessions'), 0);
  assert.equal((await counts()).ended, 1);
});

test('the pool: one made ahead is handed over at once, and its 24 hours start when it is taken; one nobody takes is gone after six hours', async () => {
  await asDemo(db, { DEMO_POOL: '2' });
  assert.equal(await refillPool(db, quiet), 2);
  assert.equal(await refillPool(db, quiet), 0, 'full: nothing more is made');
  const pooled = (await db.query('select * from demo_sandboxes order by made_at')).rows;
  assert.deepEqual(pooled.map((r) => [r.state, r.started_at, r.expires_at]), [['pooled', null, null], ['pooled', null, null]]);
  assert.equal(await n('select count(*) as n from sessions'), 0, 'nobody is signed in to a sample in the pool');
  // Five hours later a visitor takes the older one.
  moveClock(5 * HOUR);
  process.env.DEMO_POOL = '0';
  const { c, res, id } = await visitor(db);
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.equal(id, pooled[0].workspace_id, 'the one from the pool, not a new one');
  assert.equal(await n('select count(*) as n from workspaces'), 2);
  const mine = await sandboxOf(db, id);
  const started = new Date(mine.started_at).getTime();
  assert.ok(Math.abs(started - (Date.now() + 5 * HOUR)) < 60_000, 'started when it was taken');
  assert.equal(new Date(mine.expires_at).getTime(), started + 24 * HOUR, '24 hours from the claim, not from when it was made');
  assert.equal(new Date(res.json.endsAt).getTime(), started + 24 * HOUR);
  // At six hours the other, never taken, is recycled; the visitor's stays.
  moveClock(6 * HOUR + 1000);
  assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 0, stuck: 0, recycled: 1 });
  assert.equal(await n('select count(*) as n from workspaces'), 1);
  assert.equal((await c.get('/api/persons')).status, 200);
  // 24 hours after it was made, the visitor's sample still has five hours.
  moveClock(24 * HOUR + 1000);
  assert.equal((await c.get('/api/persons')).status, 200);
  assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 0, stuck: 0, recycled: 0 });
  moveClock(29 * HOUR + 1000);
  assert.equal((await c.get('/api/persons')).status, 410);
  assert.equal((await sweep(db, quiet)).ended, 1);
  // A pooled sample too old to hand out is never handed out, even before the sweep.
  moveClock(0);
  process.env.DEMO_POOL = '1';
  assert.equal(await refillPool(db, quiet), 1);
  process.env.DEMO_POOL = '0';
  const old = (await db.query("select workspace_id from demo_sandboxes where state = 'pooled'")).rows[0].workspace_id;
  moveClock(6 * HOUR + 1000);
  const fresh = await visitor(db);
  assert.equal(fresh.res.status, 201);
  assert.notEqual(fresh.id, old);
});

test('a sample that failed or stopped while being made is swept, and a load that fails leaves nothing behind', async () => {
  await asDemo(db);
  const { id } = await visitor(db);
  await db.query("update demo_sandboxes set state = 'making' where workspace_id = $1", [id]);
  moveClock(9 * 60_000);
  assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 0, stuck: 0, recycled: 0 }, 'still within ten minutes');
  moveClock(11 * 60_000);
  assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 0, stuck: 1, recycled: 0 });
  moveClock(0);
  const other = await visitor(db, { ip: '203.0.113.50' });
  await db.query("update demo_sandboxes set state = 'failed' where workspace_id = $1", [other.id]);
  assert.deepEqual(await sweep(db, quiet), { ended: 0, failed: 1, stuck: 0, recycled: 0 });
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  // A load that cannot finish: the sample's own limit of people is below one person.
  process.env.DEMO_MAX_WRITES = '3';
  const failed = await visitor(db, { ip: '203.0.113.51' });
  assert.equal(failed.res.status, 500);
  assert.equal(failed.res.json.error, 'That didn’t work. Try again?');
  assert.equal(await n('select count(*) as n from workspaces'), 0, 'nothing of it is left');
  assert.equal(await n('select count(*) as n from users'), 0);
  assert.equal(await n('select count(*) as n from demo_sandboxes'), 0);
  assert.ok((await counts()).error >= 1);
});

test('one sample for one browser: starting another deletes the first, and Start over deletes it at once', async () => {
  await asDemo(db);
  const { c, id } = await visitor(db);
  const again = await visitor(db, { c });
  assert.equal(again.res.status, 201);
  assert.notEqual(again.id, id);
  assert.equal(await sandboxOf(db, id), null, 'the first is gone');
  assert.equal(await n('select count(*) as n from workspaces'), 1);
  assert.equal(await n('select count(*) as n from users'), 2);
  assert.equal((await counts()).changed, 1);
  // Another browser is not touched by it.
  const other = await visitor(db, { ip: '203.0.113.60' });
  assert.equal(await n('select count(*) as n from workspaces'), 2);
  const ended = await c.reqWith('POST', '/api/demo/end', {});
  assert.deepEqual(ended.json, { ended: true });
  assert.equal(await sandboxOf(db, again.id), null);
  assert.equal((await c.get('/api/auth/me')).status, 401);
  assert.equal((await other.c.get('/api/auth/me')).status, 200);
  assert.deepEqual((await new Browser().reqWith('POST', '/api/demo/end', {})).json, { ended: false }, 'with no sample there is nothing to end');
  assert.equal(await n('select count(*) as n from workspaces'), 1);
});

test('See what volunteers see: the other account of the caller’s own sample, never anyone else’s', async () => {
  await asDemo(db);
  const a = await visitor(db);
  const b = await visitor(db, { ip: '203.0.113.70' });
  const rowB = await sandboxOf(db, b.id);
  // Nothing the caller sends can name another sample or another account.
  const as = await a.c.reqWith('POST', '/api/demo/as', { who: 'volunteer', workspace_id: b.id, user_id: rowB.volunteer_id, workspaceId: b.id, userId: rowB.volunteer_id });
  assert.equal(as.status, 200, JSON.stringify(as.json));
  assert.equal(as.json.start, '/');
  const me = (await a.c.get('/api/auth/me')).json;
  assert.equal(me.role, 'volunteer');
  assert.equal(me.workspace.id, a.id);
  assert.match(me.user.email, /^volunteer-.*@demo\.invalid$/);
  assert.equal(await n('select count(*) as n from sessions where workspace_id = $1', [a.id]), 1, 'the old sign-in is dropped');
  assert.equal((await counts()).as_volunteer, 1);
  for (const who of [rowB.volunteer_id, rowB.manager_id, 'owner', '', null, { id: rowB.manager_id }]) {
    assert.equal((await a.c.reqWith('POST', '/api/demo/as', { who })).status, 400, String(who));
  }
  const back = await a.c.reqWith('POST', '/api/demo/as', { who: 'manager' });
  assert.equal(back.json.start, '/admin/people/connected');
  assert.equal((await a.c.get('/api/auth/me')).json.role, 'manager');
  assert.equal((await new Browser().reqWith('POST', '/api/demo/as', { who: 'volunteer' })).status, 401, 'with no sample there is no other view');
  assert.equal((await b.c.get('/api/auth/me')).json.workspace.id, b.id);
});

test('the limits on starting one: full, the hour’s worth made, and several from one address; each in plain words and counted', async () => {
  await asDemo(db, { DEMO_MAX_LIVE: '2', DEMO_MAKES_PER_ADDRESS_HOUR: '3' });
  const first = await visitor(db, { ip: '203.0.113.1' });
  assert.equal(first.res.status, 201);
  assert.equal((await visitor(db, { ip: '203.0.113.2' })).res.status, 201);
  const full = await visitor(db, { ip: '203.0.113.3' });
  assert.equal(full.res.status, 503);
  assert.equal(full.res.json.error, 'The demo is busy right now. Try again in a few minutes.');
  assert.equal(await n('select count(*) as n from workspaces'), 2);
  assert.equal((await counts()).busy, 1);
  // A new browser from an address that already has one has no sample to give up.
  assert.equal((await visitor(db, { ip: '203.0.113.1' })).res.status, 503);
  // A visitor who already holds one may change it when the demo is full: theirs makes the room.
  const changed = await visitor(db, { ip: '203.0.113.1', c: first.c });
  assert.equal(changed.res.status, 201, JSON.stringify(changed.res.json));
  assert.notEqual(changed.id, first.id);
  assert.equal(await n('select count(*) as n from workspaces'), 2, 'still two: the old one made the room');
  // The hour's worth.
  process.env.DEMO_MAX_LIVE = '300';
  process.env.DEMO_MAKES_PER_HOUR = '2';
  assert.equal((await visitor(db, { ip: '203.0.113.4' })).res.status, 503);
  moveClock(HOUR + 1000);
  assert.equal((await visitor(db, { ip: '203.0.113.4' })).res.status, 201, 'an hour later there is room again');
  // From one address: three an hour.
  process.env.DEMO_MAKES_PER_HOUR = '60';
  moveClock(0);
  const c = new Browser();
  for (let i = 0; i < 3; i += 1) assert.equal((await visitor(db, { ip: '203.0.113.9', c })).res.status, 201, `start ${i + 1}`);
  const several = await visitor(db, { ip: '203.0.113.9', c });
  assert.equal(several.res.status, 429);
  assert.equal(several.res.json.error, 'You’ve started several samples. Try again later.');
  assert.equal((await c.get('/api/auth/me')).status, 200, 'a refused start leaves the sample they have');
  assert.equal((await counts()).address, 1);
  assert.equal(await n("select count(*) as n from information_schema.columns where table_name in ('demo_sandboxes', 'demo_counts') and column_name ~ 'ip|address'"), 0, 'no address is kept');
});

test('sign-up is closed on the demo, the old shared door sends a visitor to the chooser, and the sign-in page is told to open the chooser', async () => {
  await asDemo(db, { BASE_OPEN_SIGNUP: '1', BASE_DEMO_EMAIL: 'demo@base.win' });
  const up = await new Client().signup();
  assert.equal(up.status, 403);
  assert.equal(up.json.error, 'The demo is not open for sign-up. Start a sample instead.');
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  // base.win frames and links this door: with private samples on it goes to
  // the chooser, and signs nobody in.
  const door = await app.request('/api/auth/demo');
  assert.equal(door.status, 302);
  assert.equal(new URL(door.headers.get('location'), 'http://x').pathname, '/try');
  assert.equal(door.headers.get('set-cookie'), null, 'the door signs nobody in');
  // A first page with no sign-in is not sent to the shared door: the app opens the chooser itself.
  const first = await app.request('/', { headers: { accept: 'text/html' } });
  assert.ok(!(first.status === 302 && first.headers.get('location') === '/api/auth/demo'));
  const setup = await (await app.request('/api/auth/setup')).json();
  assert.equal(setup.demo, 'sandbox');
  assert.equal(setup.open, false);
  assert.equal(setup.google, false);
  // With samples made, a visitor with no sign-in is still told nothing of anyone's.
  const { id } = await visitor(db);
  await db.query("update workspaces set name = 'Quillfeather Private Name' where id = $1", [id]);
  const after = await (await app.request('/api/auth/setup')).text();
  assert.doesNotMatch(after, /Quillfeather/);
  // Nobody can sign in to a sample's account with a password.
  const email = (await db.query('select email from users limit 1')).rows[0].email;
  for (const password of ['none', '', 'password']) {
    assert.notEqual((await new Client().post('/api/auth/login', { email, password })).status, 200);
  }
});

test('the counts for base.win’s control centre: read only with the key, numbers only', async () => {
  await asDemo(db);
  await visitor(db);
  const ask = (key) => app.request('/api/demo/stats?days=7', { headers: key ? { authorization: `Bearer ${key}` } : {} });
  assert.equal((await ask('anything')).status, 404, 'no key set: nobody reads them');
  process.env.DEMO_STATS_KEY = 'short';
  assert.equal((await ask('short')).status, 404, 'a short key is no key');
  process.env.DEMO_STATS_KEY = 'k'.repeat(40);
  assert.equal((await ask()).status, 404);
  assert.equal((await ask('x'.repeat(40))).status, 404);
  const got = await (await ask('k'.repeat(40))).json();
  assert.deepEqual(Object.keys(got).sort(), ['counts', 'days', 'hours', 'live', 'madeThisHour', 'maxLive', 'oldest', 'pooled', 'share']);
  assert.equal(got.live, 1);
  assert.equal(got.pooled, 0, 'none made ahead yet');
  assert.equal(got.maxLive, 300);
  assert.deepEqual(got.counts.map((r) => [r.kind, r.place, r.country, r.what, r.n]), [['political', 'vancouver', 'CA', 'made', 1]]);
  assert.match(got.counts[0].day, /^\d{4}-\d\d-\d\d$/);
  // How many are made ahead and ready to hand out: one still being made is not.
  process.env.DEMO_POOL = '1';
  assert.equal(await refillPool(db, quiet), 1);
  process.env.DEMO_POOL = '0';
  const pooled = await (await ask('k'.repeat(40))).json();
  assert.equal(pooled.pooled, 1);
  assert.equal(pooled.live, 2);
  await db.query("update demo_sandboxes set state = 'making' where state = 'pooled'");
  assert.equal((await (await ask('k'.repeat(40))).json()).pooled, 0);
});

test('the pack a sample answers with holds its kind and place, and a campaign that is no sample has none', () => {
  assert.equal(packOf({ name: 'x', settings: {} }), null);
  assert.equal(packOf({ name: 'x', settings: { demo: { kind: 'political', place: 'tokyo' } } }), null);
  assert.equal(packOf({ name: 'x', settings: { demo: { kind: 'charity', place: 'paris' } } }), null);
  assert.equal(packOf({ name: 'x', settings: { demo: { kind: 'union', place: 'paris' } } }).candidates.length, 0, 'a union names no opponents, in any city');
  const pack = packOf({ name: 'Renamed by its visitor', settings: { demo: { kind: 'political', place: 'vancouver' } }, endsAt: '2026-12-02T00:00:00.000Z' });
  assert.equal(pack.name, 'Renamed by its visitor');
  assert.equal(pack.candidates.length, 3);
  assert.equal(pack.box.length, 4);
});

test('a sample’s two accounts are the demo’s: no two-step, no password links, neither can be removed, and base.win support has no way in', async () => {
  await asDemo(db);
  const { c, id } = await visitor(db);
  const row = await sandboxOf(db, id);
  const start = await c.action('twostep.start', {});
  assert.equal(start.status, 409, JSON.stringify(start.json));
  const need = await c.action('twostep.require', { on: true });
  assert.equal(need.status, 409);
  assert.equal(need.json.error, 'The demo can’t change this.');
  for (const user of [row.volunteer_id, row.manager_id]) {
    const gone = await c.action('member.remove', { user_id: user });
    assert.equal(gone.status, 409, JSON.stringify(gone.json));
  }
  assert.equal(await n('select count(*) as n from memberships where workspace_id = $1', [id]), 2);
  assert.equal((await c.get('/api/password-links')).json.on, false);
  assert.equal((await c.get('/api/operator')).json.demo, true);
  const forgot = await c.post('/api/auth/forgot', { email: (await db.query('select email from users limit 1')).rows[0].email });
  assert.ok(forgot.status < 500);
  assert.equal(await n("select count(*) as n from jobs where kind ~ 'mail|email|reset'").catch(() => 0), 0, 'no reset email is even queued');
});

test('the app’s page on the demo tells the browser to ask nothing of any other site; a page with a policy of its own keeps it', async () => {
  const { pagePolicy, DEMO_PAGE_POLICY } = await import('../demo/private.js');
  const page = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
  pagePolicy(page);
  assert.equal(page.get('Content-Security-Policy'), DEMO_PAGE_POLICY);
  for (const part of ["default-src 'self'", "connect-src 'self'", "img-src 'self' data: blob:", "frame-src 'self'", "object-src 'none'"]) assert.ok(DEMO_PAGE_POLICY.includes(part), part);
  assert.doesNotMatch(DEMO_PAGE_POLICY, /https?:|\*/, 'no other site is named, and nothing is open to all');
  const own = new Headers({ 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'none'" });
  pagePolicy(own);
  assert.equal(own.get('Content-Security-Policy'), "default-src 'none'");
  const json = new Headers({ 'Content-Type': 'application/json' });
  pagePolicy(json);
  assert.equal(json.has('Content-Security-Policy'), false);
});

test('the limits count starts, not what is left: ending or changing a sample gives no room back this hour', async () => {
  await asDemo(db, { DEMO_MAKES_PER_HOUR: '2', DEMO_SAMPLE_PEOPLE: '3' });
  const got = [];
  for (let i = 0; i < 5; i += 1) {
    const v = await visitor(db, { ip: `203.0.113.${100 + i}` });
    got.push(v.res.status);
    if (v.res.status === 201) assert.deepEqual((await v.c.reqWith('POST', '/api/demo/end', {})).json, { ended: true });
  }
  assert.deepEqual(got, [201, 201, 503, 503, 503]);
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  assert.equal((await counts()).busy, 3);
});

test('a burst from many addresses at the same moment cannot pass the limits together', async () => {
  await asDemo(db, { DEMO_MAX_LIVE: '2', DEMO_SAMPLE_PEOPLE: '3' });
  const all = await Promise.all(Array.from({ length: 8 }, (_, i) => visitor(db, { ip: `203.0.113.${120 + i}` })));
  const by = (s) => all.filter((v) => v.res.status === s).length;
  assert.equal(by(201), 2, all.map((v) => v.res.status).join());
  assert.equal(by(503), 6);
  assert.equal(await n('select count(*) as n from demo_sandboxes'), 2, 'never more alive than the limit');
  assert.equal(await n('select count(*) as n from workspaces'), 2);
  // The hour's limit, the same way.
  for (const v of all.filter((x) => x.res.status === 201)) await v.c.reqWith('POST', '/api/demo/end', {});
  db = await emptyServer();
  await asDemo(db, { DEMO_MAKES_PER_HOUR: '3', DEMO_SAMPLE_PEOPLE: '3' });
  const hour = await Promise.all(Array.from({ length: 8 }, (_, i) => visitor(db, { ip: `203.0.113.${140 + i}` })));
  assert.equal(hour.filter((v) => v.res.status === 201).length, 3, hour.map((v) => v.res.status).join());
  assert.equal(await n('select count(*) as n from workspaces'), 3);
});

test('only so many samples are being made at once; a visitor beyond that is told the demo is busy, and a made-ahead one is still handed over', async () => {
  await asDemo(db, { DEMO_BUILDS_AT_ONCE: '1', DEMO_SAMPLE_PEOPLE: '3', DEMO_POOL: '1' });
  assert.equal(await refillPool(db, quiet), 1);
  process.env.DEMO_POOL = '0';
  const all = await Promise.all(Array.from({ length: 4 }, (_, i) => visitor(db, { ip: `203.0.113.${160 + i}` })));
  const st = all.map((v) => v.res.status).sort();
  assert.deepEqual(st, [201, 201, 503, 503], 'one from the pool, one made, two told to try again');
  assert.equal(all.find((v) => v.res.status === 503).res.json.error, 'The demo is busy right now. Try again in a few minutes.');
  assert.equal(await n('select count(*) as n from workspaces'), 2);
  delete process.env.DEMO_BUILDS_AT_ONCE;
  // Afterwards there is room again.
  assert.equal((await visitor(db, { ip: '203.0.113.170' })).res.status, 201);
});

test('Change keeps the old sample until the new one is there: a new one that cannot be made leaves the visitor with theirs', async () => {
  await asDemo(db);
  const { c, id } = await visitor(db);
  process.env.DEMO_MAX_WRITES = '3'; // no new sample can be loaded
  const again = await visitor(db, { c });
  assert.equal(again.res.status, 500);
  assert.equal(again.res.json.error, 'That didn’t work. Try again?');
  assert.ok(await sandboxOf(db, id), 'the old one is still there');
  assert.equal((await c.get('/api/auth/me')).json.workspace.id, id);
  assert.equal(await n('select count(*) as n from workspaces'), 1);
  assert.equal((await counts()).changed, undefined);
});

test('one press is one sample: a second press while the first is being made does not make another', async () => {
  await asDemo(db, { DEMO_SAMPLE_PEOPLE: '3' });
  // A browser with no sample yet, pressed twice: one is made; the other press is asked to wait.
  const [a, b] = await Promise.all([visitor(db, { ip: '203.0.113.180' }), visitor(db, { ip: '203.0.113.180' })]);
  assert.deepEqual([a.res.status, b.res.status].sort(), [201, 409]);
  assert.equal([a, b].find((v) => v.res.status === 409).res.json.error, 'Your sample is being set up. Give it a moment.');
  assert.equal(await n('select count(*) as n from workspaces'), 1);
  // A browser that holds one, pressing Change twice: both presses get the same new sample.
  const mine = [a, b].find((v) => v.res.status === 201);
  const two = await Promise.all([mine.c.reqWith('POST', '/api/demo/sandbox', { kind: 'political', place: 'vancouver' }, { 'x-forwarded-for': '203.0.113.180' }),
    mine.c.reqWith('POST', '/api/demo/sandbox', { kind: 'political', place: 'vancouver' }, { 'x-forwarded-for': '203.0.113.180' })]);
  assert.deepEqual(two.map((r) => r.status), [201, 201]);
  assert.equal(two[0].json.endsAt, two[1].json.endsAt);
  assert.equal(await n('select count(*) as n from workspaces'), 1, 'one sample, and the old one gone');
  assert.equal(await n('select count(*) as n from sessions'), 1);
  assert.equal((await mine.c.get('/api/auth/me')).status, 200);
  assert.equal((await counts()).made, 2);
});

test('each thing the sample tells its visitor to try is there: someone on a shift this week, and a turf for the volunteer to walk', async () => {
  await asDemo(db);
  const { c, id } = await visitor(db);
  const row = await sandboxOf(db, id);
  const tryThis = (await c.get('/api/auth/me')).json.org.demo.tryThis;
  assert.ok(tryThis.some((t) => /Shifts/.test(t)) && tryThis.some((t) => /volunteers see/.test(t)), tryThis.join(' | '));
  // "Open Shifts and see who is signed up this week."
  assert.ok(await n(`select count(*) as n from shift_assignments a join shifts s on s.id = a.shift_id
    where a.workspace_id = $1 and s.starts_at < $2`, [id, new Date(Date.now() + 7 * 24 * HOUR)]) >= 3, 'people are signed up for a shift this week');
  // "Open Map, pick a turf, and see who has been visited."
  assert.ok(await n("select count(*) as n from contacts where workspace_id = $1 and channel = 'door'", [id]) >= 1);
  // "Press See what volunteers see to walk a turf as a volunteer."
  assert.equal((await c.reqWith('POST', '/api/demo/as', { who: 'volunteer' })).status, 200);
  const turfs = (await c.get('/api/turfs')).json.turfs;
  assert.ok(turfs.length >= 1, 'the volunteer has a turf');
  assert.ok(await n(`select count(*) as n from shift_assignments a join persons p on p.id = a.person_id join users u on u.email = lower(p.email)
    where a.workspace_id = $1 and u.id = $2`, [id, row.volunteer_id]) >= 1, 'and a shift of their own');
  assert.equal(await n('select count(*) as n from sessions where workspace_id = $1', [id]), 1, 'the sign-ins used to set it up are gone');
});

test('a sample made behind a visitor’s request is never made as that visitor’s sample: nothing of one sample is in scope while another is made', async () => {
  await asDemo(db, { DEMO_SAMPLE_PEOPLE: '3', DEMO_POOL: '1' });
  const { withPack, sandboxId } = await import('../lib/demoscope.js');
  const OLD = '00000000-0000-4000-8000-00000000a11d';
  const seen = [];
  const tr = db.transaction.bind(db);
  db.transaction = (fn) => { seen.push(sandboxId()); return tr(fn); };
  try {
    // As when a visitor who holds a sample presses Change: their sample is in scope.
    const row = await withPack(OLD, { name: 'Another Visitor’s' }, () => build(db, { kind: 'political', place: 'vancouver' }, quiet));
    assert.ok(row);
    assert.ok(seen.length >= 2);
    assert.equal(seen.includes(OLD), false, 'the new sample’s rows were written with the old sample in scope');
    assert.deepEqual([...new Set(seen.filter(Boolean))], [row.workspace_id], 'only ever the new sample itself');
    seen.length = 0;
    assert.equal(await withPack(OLD, { name: 'Another Visitor’s' }, () => refillPool(db, quiet)), 1);
    assert.equal(seen.includes(OLD), false, 'the refill ran as the visitor whose click started it');
  } finally { db.transaction = tr; }
});
