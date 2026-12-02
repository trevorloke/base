// The demo's limits (server/lib/democaps.js; DEMO.md 3.7): how many samples
// may be alive and started, and how much one visitor's sample may hold.
// How many people and how many changes a sample holds is checked where
// every change is written (lib/events.js runAction), inside the change's own
// transaction, so no door can go round it: not one write of many rows, not a
// key with no sign-in, not a form on the sample's website. (The import door
// itself is closed on the demo, demo/off.js: the many-row write is made
// here the way an import makes one.) How fast is asked by the
// demo's gate, for each sample. The limits on starting a sample are for the
// sandbox lane to ask. Off the demo none of it is asked (demo-guard.test.js:
// the gate is a pass-through and no write is asked anything).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { freshDb, fromNothing, Client } = await import('./helpers.js');
const { app } = await import('../index.js');
// Sign-up is closed on the demo (routes/auth.js): a test's campaign there is made as a visitor's sample is.
const { bareSample } = await import('./demo-helpers.js');
const { lockDemo, _unlockDemoForTest } = await import('../lib/demoguard.js');
const { demoCaps, sampleEnds, makeRefusal, liveShare, writeRefusal, holdsAsked, CAP_WORDS, _resetCapsForTest } = await import('../lib/democaps.js');

const SETTINGS = ['BASE_ENV', 'DEMO_SANDBOXES', 'BASE_BRAND', 'BASE_OPEN_SIGNUP', 'DEMO_HOURS', 'DEMO_MAX_LIVE', 'DEMO_MAKES_PER_HOUR', 'DEMO_MAKES_PER_ADDRESS_HOUR',
  'DEMO_MAKES_PER_ADDRESS_DAY', 'DEMO_MAX_PEOPLE', 'DEMO_MAX_WRITES', 'DEMO_WRITES_PER_10S'];
let kept; let db;
beforeEach(async () => {
  kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
  for (const k of SETTINGS) delete process.env[k];
  process.env.BASE_BRAND = 'base';
  _resetCapsForTest();
  db = await freshDb();
  await fromNothing(db);
  await db.query('drop schema if exists demo_meta cascade');
});
afterEach(() => {
  _unlockDemoForTest();
  for (const k of SETTINGS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
});
const sample = async () => {
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', BASE_OPEN_SIGNUP: '1' });
  assert.equal(await lockDemo(db), null);
  const c = new Client();
  assert.equal((await bareSample(c, db)).status, 201);
  return c;
};
// One change that adds n people at once, written the way an import writes
// its rows (lib/events.js runAction): the door for files is closed on the
// demo (demo/off.js), and the limit must hold inside the write whatever
// door a many-row change ever comes through.
const manyAtOnce = async (n, label = 'Sample Import') => {
  const { runAction, newId } = await import('../lib/events.js');
  const ws = (await db.query('select id from workspaces limit 1')).rows[0].id;
  const actor = (await db.query('select user_id from memberships where workspace_id = $1 limit 1', [ws])).rows[0].user_id;
  return runAction(db, { workspaceId: ws, actorId: actor, action: 'import.persons' }, async (tx, emit) => {
    for (let i = 0; i < n; i += 1) {
      const id = newId();
      const name = `${label} ${i + 1}`;
      await tx.query("insert into persons (id, workspace_id, kind, name) values ($1, $2, 'person', $3)", [id, ws, name]);
      emit('person', id, 'create', { id, kind: 'person', name });
    }
  });
};
const people = async () => Number((await db.query('select count(*) as n from persons')).rows[0].n);
const seq = async () => Number((await db.query('select event_seq from workspaces')).rows[0].event_seq);
// The door a campaign's website uses: a key, and no sign-in at all.
const withKey = (key, body) => app.request('/in/v1/people', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (res) => ({ status: res.status, json: await res.json().catch(() => null) }));

test('the numbers: the defaults, each a setting, and a setting that is not a whole number above zero is the default', () => {
  assert.deepEqual(demoCaps({}), { hours: 24, pooledHours: 6, maxLive: 300, makesPerHour: 60, perAddressHour: 3, perAddressDay: 10, buildsAtOnce: 3, bytes: 8 * 1024 * 1024, people: 1000, writes: 5000, writesPer10s: 30 });
  assert.deepEqual(demoCaps({ DEMO_HOURS: '12', DEMO_MAX_LIVE: '50', DEMO_MAKES_PER_HOUR: ' 20 ' }), { ...demoCaps({}), hours: 12, maxLive: 50, makesPerHour: 20 });
  for (const bad of ['0', '-1', '1.5', 'many', '', '99999999999']) assert.equal(demoCaps({ DEMO_HOURS: bad }).hours, 24, bad);
  // A sample's end: its hours from when it was started, never from now.
  assert.equal(sampleEnds('2026-12-01T08:00:00Z', {}).toISOString(), '2026-12-02T08:00:00.000Z');
  assert.equal(sampleEnds('2026-12-01T08:00:00Z', { DEMO_HOURS: '2' }).toISOString(), '2026-12-01T10:00:00.000Z');
  assert.equal(liveShare(240, {}), 0.8);
});

test('starting a sample: busy when the demo is full or has made its hour’s worth; three an hour from one address', () => {
  const env = { DEMO_MAX_LIVE: '10', DEMO_MAKES_PER_HOUR: '5' };
  assert.deepEqual(makeRefusal({ ip: '203.0.113.9', live: 10, madeThisHour: 0 }, env), { status: 503, error: 'The demo is busy right now. Try again in a few minutes.', what: 'busy' });
  assert.deepEqual(makeRefusal({ ip: '203.0.113.9', live: 0, madeThisHour: 5 }, env), { status: 503, error: CAP_WORDS.busy, what: 'busy' });
  // A refusal for being busy does not count against the visitor's address.
  for (let i = 0; i < 3; i += 1) assert.equal(makeRefusal({ ip: '203.0.113.9', live: 1, madeThisHour: 1 }, env), null, `start ${i + 1}`);
  assert.deepEqual(makeRefusal({ ip: '203.0.113.9', live: 1, madeThisHour: 1 }, env), { status: 429, error: 'You’ve started several samples. Try again later.', what: 'address' });
  // Another address is not held back by the first.
  assert.equal(makeRefusal({ ip: '203.0.113.10', live: 1, madeThisHour: 1 }, env), null);
  // The day's limit, when it is the smaller.
  _resetCapsForTest();
  const day = { DEMO_MAKES_PER_ADDRESS_HOUR: '5', DEMO_MAKES_PER_ADDRESS_DAY: '2' };
  assert.equal(makeRefusal({ ip: '203.0.113.9' }, day), null);
  assert.equal(makeRefusal({ ip: '203.0.113.9' }, day), null);
  assert.equal(makeRefusal({ ip: '203.0.113.9' }, day).what, 'address');
});

test('a sample holds up to its limit of people: the next one is refused in plain words, and reading still works', async () => {
  process.env.DEMO_MAX_PEOPLE = '3';
  const c = await sample();
  for (const name of ['Sample One', 'Sample Two', 'Sample Three']) assert.equal((await c.action('person.create', { name })).status, 200, name);
  const over = await c.action('person.create', { name: 'Sample Four' });
  assert.equal(over.status, 403);
  assert.equal(over.json.error, 'The demo holds up to 3 people in one sample.');
  assert.equal((await c.get('/api/persons')).status, 200);
  assert.equal(Number((await db.query('select count(*) as n from persons')).rows[0].n), 3);
  // The default limit's words.
  assert.equal(CAP_WORDS.people(1000), 'The demo holds up to 1,000 people in one sample.');
});

test('the limit of people holds inside the write: one change of many rows cannot pass it, whole or in part, and nothing of a refused one is kept', async () => {
  process.env.DEMO_MAX_PEOPLE = '5';
  const c = await sample();
  for (const name of ['Sample One', 'Sample Two']) assert.equal((await c.action('person.create', { name })).status, 200, name);
  const at = await seq();
  const asked = holdsAsked();
  // Fifty rows into a sample that has room for three: refused, in the same plain words.
  await assert.rejects(manyAtOnce(50), { message: 'The demo holds up to 5 people in one sample.', status: 403, demoLimit: true });
  assert.equal(await people(), 2, 'not one row of the refused change was kept');
  assert.equal(await seq(), at, 'and nothing was written to the sample’s history');
  assert.ok(holdsAsked() > asked, 'the write itself was asked');
  // One that fits is taken.
  await manyAtOnce(3);
  assert.equal(await people(), 5);
  // Full: one more row is refused, and a change that adds nobody still works.
  await assert.rejects(manyAtOnce(1, 'Sample Sixth'), { status: 403 });
  // The door for files itself is closed on the demo, in its own words.
  const door = await c.post('/api/data/import', { rows: [{ name: 'Sample Sixth' }] });
  assert.equal(door.status, 403);
  assert.equal(door.json.error, 'The demo doesn’t take files. Your own lists go in your own account.');
  const one = (await db.query('select id from persons limit 1')).rows[0].id;
  const renamed = await c.action('person.update', { id: one, name: 'Sample Renamed' });
  assert.equal(renamed.status, 200, `a full sample can still be changed: ${JSON.stringify(renamed.json)}`);
  assert.equal(await people(), 5);
});

test('a door with no sign-in is held to the same limits: a key made in the sample cannot fill it past its people or its changes', async () => {
  process.env.DEMO_MAX_PEOPLE = '3';
  const c = await sample();
  const made = await c.action('intake.key.create', { name: 'Website' });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const got = [];
  for (let i = 0; i < 8; i += 1) got.push((await withKey(made.json.key, { name: `Sample Key ${i}`, email: `key${i}@example.org` })).status);
  assert.deepEqual(got, [200, 200, 200, 403, 403, 403, 403, 403]);
  assert.equal(await people(), 3);
  const said = await withKey(made.json.key, { name: 'Sample Again', email: 'again@example.org' });
  assert.equal(said.json.error, 'The demo holds up to 3 people in one sample.');
  // The limit of changes, at the same door.
  process.env.DEMO_MAX_PEOPLE = '1000';
  process.env.DEMO_MAX_WRITES = String(await seq());
  const full = await withKey(made.json.key, { name: 'Sample Late', email: 'late@example.org' });
  assert.equal(full.status, 403, JSON.stringify(full.json));
  assert.match(full.json.error, /^The demo holds up to [\d,]+ changes in one sample\./);
  assert.equal(await people(), 3);
});

test('one change that would pass the limit of changes is refused whole: a many-row change never overshoots it', async () => {
  await sample();
  const at = await seq();
  process.env.DEMO_MAX_WRITES = String(at + 3);
  await assert.rejects(manyAtOnce(40, 'Sample Row'), { message: `The demo holds up to ${at + 3} changes in one sample. Start a new sample to keep going.`, status: 403 });
  assert.equal(await seq(), at);
  assert.equal(await people(), 0);
});

test('a sample holds up to its limit of changes: further changes are refused, the visitor can still read and sign out', async () => {
  const c = await sample();
  const ws = (await c.get('/api/auth/me')).json.workspace.id;
  const at = Number((await db.query('select event_seq from workspaces where id = $1', [ws])).rows[0].event_seq);
  process.env.DEMO_MAX_WRITES = String(at + 2);
  assert.equal((await c.action('person.create', { name: 'Sample One' })).status, 200);
  assert.equal((await c.action('person.create', { name: 'Sample Two' })).status, 200);
  const over = await c.action('person.create', { name: 'Sample Three' });
  assert.equal(over.status, 403);
  assert.equal(over.json.error, `The demo holds up to ${at + 2} changes in one sample. Start a new sample to keep going.`);
  assert.equal((await c.get('/api/auth/me')).status, 200);
  assert.equal((await c.post('/api/auth/logout', {})).status, 200, 'signing out is never held back');
});

test('changes to one sample faster than the limit get 429, whichever sign-in makes them; another visitor is not slowed, and reads never count', async () => {
  process.env.DEMO_WRITES_PER_10S = '4';
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', BASE_OPEN_SIGNUP: '1' });
  assert.equal(await lockDemo(db), null);
  const c = new Client();
  assert.equal((await bareSample(c, db, { email: 'manager-1@demo.invalid' })).status, 201);
  const other = new Client();
  assert.equal((await bareSample(other, db)).status, 201);
  for (let i = 0; i < 20; i += 1) assert.equal((await c.get('/api/auth/me')).status, 200);
  const got = [];
  for (let i = 0; i < 6; i += 1) got.push((await c.action('person.create', { name: `Sample ${i}` })).status);
  assert.deepEqual(got, [200, 200, 200, 200, 429, 429]);
  const said = await c.action('person.create', { name: 'Again' });
  assert.equal(said.json.error, 'That’s a lot of changes at once. Wait a few seconds and try again.');
  assert.equal((await other.action('person.create', { name: 'Sample Other' })).status, 200);
  // A fresh sign-in to the same sample is no way round it: the limit is the
  // sample's. (A sample's accounts have no password; the demo's own doors
  // make each new sign-in, as "See what volunteers see" does.)
  const { createSession, SESSION_COOKIE } = await import('../lib/auth.js');
  const sample = (await db.query("select u.id, m.workspace_id from users u join memberships m on m.user_id = u.id where u.email = 'manager-1@demo.invalid'")).rows[0];
  for (let i = 0; i < 3; i += 1) {
    const again = new Client();
    again.cookie = `${SESSION_COOKIE}=${await createSession(db, sample.id, sample.workspace_id)}`;
    assert.equal((await again.get('/api/auth/me')).status, 200, 'signed in');
    assert.equal((await again.action('person.create', { name: `Sample Again ${i}` })).status, 429, `fresh sign-in ${i + 1}`);
  }
});

test('writeRefusal: reads and the demo’s own doors are never refused', async () => {
  const full = { id: '00000000-0000-4000-8000-000000000001', event_seq: 999_999 };
  assert.equal(await writeRefusal(db, full, { method: 'GET', path: '/api/persons' }), null);
  assert.equal(await writeRefusal(db, full, { method: 'POST', path: '/api/auth/logout' }), null);
  assert.equal(await writeRefusal(db, full, { method: 'POST', path: '/api/demo/end' }), null);
  assert.equal(await writeRefusal(db, full, { method: 'POST', path: '/api/demo/as' }), null);
  assert.equal((await writeRefusal(db, full, { method: 'POST', path: '/api/actions/tag.create' })).status, 403);
});
