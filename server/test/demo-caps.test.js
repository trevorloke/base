// The demo's limits (server/lib/democaps.js; DEMO.md 3.7): how many samples
// may be alive and started, and how much one visitor's sample may hold.
// The limits on a change are asked by the demo's gate for every request
// that changes something, so no route can forget them; the limits on
// starting a sample are for the sandbox lane to ask. Off the demo none of
// it is asked (demo-guard.test.js: the gate is a pass-through).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { freshDb, fromNothing, Client } = await import('./helpers.js');
const { lockDemo, _unlockDemoForTest } = await import('../lib/demoguard.js');
const { demoCaps, sampleEnds, makeRefusal, liveShare, writeRefusal, CAP_WORDS, _resetCapsForTest } = await import('../lib/democaps.js');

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
  assert.equal((await c.signup()).status, 201);
  return c;
};

test('the numbers: the defaults, each a setting, and a setting that is not a whole number above zero is the default', () => {
  assert.deepEqual(demoCaps({}), { hours: 24, pooledHours: 6, maxLive: 300, makesPerHour: 60, perAddressHour: 3, perAddressDay: 10, people: 1000, writes: 5000, writesPer10s: 30 });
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

test('changes from one sign-in faster than the limit get 429; another visitor is not slowed, and reads never count', async () => {
  process.env.DEMO_WRITES_PER_10S = '4';
  const c = await sample();
  const other = new Client();
  assert.equal((await other.signup()).status, 201);
  for (let i = 0; i < 20; i += 1) assert.equal((await c.get('/api/auth/me')).status, 200);
  const got = [];
  for (let i = 0; i < 6; i += 1) got.push((await c.action('person.create', { name: `Sample ${i}` })).status);
  assert.deepEqual(got, [200, 200, 200, 200, 429, 429]);
  const said = await c.action('person.create', { name: 'Again' });
  assert.equal(said.json.error, 'That’s a lot of changes at once. Wait a few seconds and try again.');
  assert.equal((await other.action('person.create', { name: 'Sample Other' })).status, 200);
});

test('writeRefusal: reads and the demo’s own doors are never refused', async () => {
  const full = { id: '00000000-0000-4000-8000-000000000001', event_seq: 999_999, session: 's1' };
  assert.equal(await writeRefusal(db, full, { method: 'GET', path: '/api/persons' }), null);
  assert.equal(await writeRefusal(db, full, { method: 'POST', path: '/api/auth/logout' }), null);
  assert.equal(await writeRefusal(db, full, { method: 'POST', path: '/api/demo/end' }), null);
  assert.equal(await writeRefusal(db, full, { method: 'POST', path: '/api/demo/as' }), null);
  assert.equal((await writeRefusal(db, full, { method: 'POST', path: '/api/actions/tag.create' })).status, 403);
});
