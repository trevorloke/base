// Background geocoding (ext/geocoding): a run works through everyone waiting
// for a pin on the server, one lookup per household, copying pins already on
// file, and stops, retries and pauses as it should — and after a pause tries
// again by itself, on a long wait. An import that leaves addresses without
// a pin starts the run by itself. The BC Address Geocoder is mocked; the
// real job runner does the work.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { runDueJobs, startJobRunner, stopJobRunner } from '../lib/jobs.js';
// What the server runs as it starts (the extension's tables, and the runs it looks after).
import { sql as geocodingSql } from '../ext/geocoding/index.js';

let mgr;
let ws;
let db;
const realFetch = globalThis.fetch;
const asked = [];
let answer = () => null; // (addressString) → Response | null for the default hit

const hit = (lng, lat, full) => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [lng, lat] },
  properties: { score: 97, matchPrecision: 'CIVIC_NUMBER', fullAddress: full } }] }));

before(async () => {
  process.env.GEOCODE_BACKOFF_MS = '0'; // retry rounds at once, not in 30 s steps
  db = await freshDb();
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: 'Imagine Surrey', jurisdiction: 'bc-municipal' })).json.workspace.id;
  globalThis.fetch = async (url, opts) => {
    const u = new URL(String(url));
    if (u.hostname !== 'geocoder.api.gov.bc.ca') return realFetch(url, opts);
    const q = u.searchParams.get('addressString');
    asked.push(q);
    const custom = await answer(q);
    if (custom) return custom;
    const n = Number(q.match(/^\d+/)?.[0] || 0);
    return hit(-122.8 + n / 1e6, 49.1 + n / 1e6, q);
  };
});

after(() => {
  delete process.env.GEOCODE_BACKOFF_MS;
  globalThis.fetch = realFetch;
  stopJobRunner();
});

const waitFor = async (pred, ms = 15000) => {
  const until = Date.now() + ms;
  for (;;) {
    const s = (await mgr.get('/api/geocode/status')).json;
    if (pred(s)) return s;
    if (Date.now() > until) throw new Error(`timed out; last status ${JSON.stringify(s)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

test('without the job runner, start says so (the page then looks up batches itself)', async () => {
  const r = await mgr.post('/api/geocode/start', {});
  assert.equal(r.status, 409);
  assert.equal(r.json.jobsOff, true);
  // …and an import starts nothing either: no run that nothing would ever pick up.
  const imp = await mgr.post('/api/data/import', { rows: [{ name: 'Early Import Example', address: '90001 80 Ave', lat: 49.15, lng: -122.81 }, { name: 'Early Unplaced Example', address: '90002 80 Ave' }] });
  assert.equal(imp.json.created, 2);
  assert.equal((await mgr.get('/api/geocode/status')).json.state, 'idle');
  await db.query("update persons set lat = 49.15, lng = -122.812 where workspace_id = $1 and name = 'Early Unplaced Example'", [ws]);
});

test('a run places everyone: one lookup per household, pins already on file copied, units share the building', async () => {
  // Someone at 100 Fraser Hwy is already on the map.
  await mgr.createPerson('Pinned Already', { address: '100 Fraser Hwy', lat: 49.2, lng: -122.7 });
  const household = ['Ana Souza', 'Ben Souza', 'Caio Souza'];
  for (const n of household) await mgr.createPerson(n, { address: '13450 104 Ave', city: 'Surrey' });
  await mgr.createPerson('Unit Person', { address: '13450 104 Ave', unit: '305', city: 'Surrey' });
  await mgr.createPerson('Same Street New', { address: '100 Fraser Hwy' });
  for (let i = 0; i < 250; i++) await mgr.createPerson(`Voter ${i}`, { address: `${20000 + i} 72 Ave` });

  startJobRunner(db, { everyMs: 3_600_000 });
  const started = (await mgr.post('/api/geocode/start', {})).json;
  assert.equal(started.state, 'running');
  const s = await waitFor((x) => x.state === 'done');

  assert.equal(s.remaining, 0);
  assert.equal(s.copied, 1, '100 Fraser Hwy copied from the person already there');
  assert.equal(s.located, 250 + 4, 'everyone else found');
  assert.equal(asked.filter((q) => q.startsWith('13450 104 Ave')).length, 1, 'the household and the unit were one lookup');
  assert.equal(asked.filter((q) => q.startsWith('100 Fraser')).length, 0, 'a known address is not looked up');
  assert.ok(!asked.some((q) => q.includes('305')), 'the building is looked up, not the unit');
  const unit = (await mgr.get('/api/persons?q=Unit%20Person')).json.persons[0];
  const ana = (await mgr.get('/api/persons?q=Ana%20Souza')).json.persons[0];
  assert.equal(unit.lat, ana.lat);
  assert.equal((await mgr.get('/api/persons?q=Same%20Street%20New')).json.persons[0].lat, 49.2);
});

test('no match and vague matches are set aside; a lookup that fails while others work spends a try', async () => {
  answer = (q) => {
    if (q.startsWith('1 Nowhere')) return new Response(JSON.stringify({ features: [] }));
    if (q.startsWith('2 Vague')) return new Response(JSON.stringify({ features: [{ geometry: { coordinates: [-122.8, 49.1] },
      properties: { score: 40, matchPrecision: 'LOCALITY', fullAddress: 'Surrey, BC' } }] }));
    if (q.startsWith('3 Broken')) return new Response('boom', { status: 500 });
    return null;
  };
  await mgr.createPerson('No Match', { address: '1 Nowhere St' });
  await mgr.createPerson('Vague', { address: '2 Vague Rd' });
  await mgr.createPerson('Broken', { address: '3 Broken Ave' });
  await mgr.createPerson('Fine', { address: '4 Fine Ave' });
  await mgr.post('/api/geocode/start', {});
  // Once Broken is the only one left, every round fails: that reads as an
  // outage, so it spends no tries and the run pauses with the reason.
  const s = await waitFor((x) => x.state !== 'running');
  assert.equal(s.state, 'paused');
  assert.equal(s.located, 1, 'a fresh run counts from zero');
  assert.equal(s.unmatched, 2, 'no match + vague, for a pin by hand');
  assert.equal(s.remaining, 1, 'Broken still waits');
  assert.match(s.lastError, /500/);
  assert.equal(asked.filter((q) => q.startsWith('1 Nowhere')).length, 1, 'a no-match is not asked again');
  const broken = (await db.query("select attrs->'geocode' as g from persons where name = 'Broken' and workspace_id = $1", [ws])).rows[0].g;
  assert.equal(broken.tries, 1, 'only the round where others worked spent a try');

  // Fixed: Carry on finishes it.
  answer = () => null;
  await mgr.post('/api/geocode/start', {});
  const done = await waitFor((x) => x.state === 'done');
  assert.equal(done.remaining, 0);
  assert.equal(done.located, 2, 'Carry on after a pause keeps counting');
});

test('an outage pauses the run without setting anyone aside', async () => {
  answer = () => new Response('busy', { status: 503 });
  for (let i = 0; i < 5; i++) await mgr.createPerson(`Outage ${i}`, { address: `${40000 + i} 64 Ave` });
  await mgr.post('/api/geocode/start', {});
  const s = await waitFor((x) => x.state !== 'running');
  assert.equal(s.state, 'paused');
  assert.match(s.lastError, /503/);
  assert.equal(s.remaining, 5, 'all still waiting');
  const tries = (await db.query("select attrs->'geocode'->>'tries' as t from persons where name like 'Outage %' and workspace_id = $1", [ws])).rows;
  assert.ok(tries.every((r) => r.t == null), 'no tries spent in an outage');
  answer = () => null;
  await mgr.post('/api/geocode/start', {});
  assert.equal((await waitFor((x) => x.state === 'done')).remaining, 0);
});

test('stop holds the run; carry on resumes it', async () => {
  for (let i = 0; i < 400; i++) await mgr.createPerson(`Late ${i}`, { address: `${30000 + i} 88 Ave` });
  answer = () => new Promise((r) => setTimeout(() => r(null), 5));
  await mgr.post('/api/geocode/start', {});
  await waitFor((x) => x.located > 0);
  const stopped = (await mgr.post('/api/geocode/stop', {})).json;
  assert.equal(stopped.state, 'stopped');
  await new Promise((r) => setTimeout(r, 300));
  const held = (await mgr.get('/api/geocode/status')).json;
  assert.equal(held.state, 'stopped');
  assert.ok(held.remaining > 0, 'stopped before the end');
  const before = held.located;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await mgr.get('/api/geocode/status')).json.located, before, 'nothing moves while stopped');
  answer = () => null;
  await mgr.post('/api/geocode/start', {});
  const done = await waitFor((x) => x.state === 'done');
  assert.ok(done.located > before, 'carry on keeps counting');
  assert.equal(done.remaining, 0);
});

// The wait before a paused run tries again (GEOCODE_RETRY_MS; 15 minutes
// unless set), from the pause to the time it names.
const waitOf = (s) => Date.parse(s.retryAt) - Date.parse(s.updated_at);
const later = (ms) => new Promise((r) => setTimeout(r, ms));

test('after a pause the run tries again by itself, each wait twice as long; nobody taps Carry on', async () => {
  process.env.GEOCODE_RETRY_MS = '400';
  answer = () => new Response('busy', { status: 503 });
  for (let i = 0; i < 3; i++) await mgr.createPerson(`Wait ${i}`, { address: `${50000 + i} 60 Ave` });
  await mgr.post('/api/geocode/start', {});
  const first = await waitFor((x) => x.state === 'paused');
  assert.ok(first.retryAt, 'it says when it tries again');
  assert.ok(Math.abs(waitOf(first) - 400) < 150, `the first wait: ${waitOf(first)} ms`);
  // Not before its time…
  await runDueJobs(db, { workspaceId: ws });
  assert.equal((await mgr.get('/api/geocode/status')).json.state, 'paused');
  // …then one round: still no answer, so it waits again, twice as long.
  await later(450);
  await runDueJobs(db, { workspaceId: ws });
  const second = await waitFor((x) => x.state === 'paused' && x.retryAt !== first.retryAt);
  assert.ok(Math.abs(waitOf(second) - 800) < 200, `the second wait: ${waitOf(second)} ms`);
  assert.equal(second.remaining, 3, 'nobody set aside meanwhile');
  // The lookup service is back. The next try finishes the job.
  answer = () => null;
  await later(850);
  await runDueJobs(db, { workspaceId: ws });
  const done = await waitFor((x) => x.state === 'done');
  assert.deepEqual([done.remaining, done.retryAt], [0, null]);
  delete process.env.GEOCODE_RETRY_MS;
});

test('Stop calls the next try off; Carry on before it leaves it nothing to do', async () => {
  process.env.GEOCODE_RETRY_MS = '300';
  answer = () => new Response('busy', { status: 503 });
  for (let i = 0; i < 2; i++) await mgr.createPerson(`Held ${i}`, { address: `${60000 + i} 56 Ave` });
  await mgr.post('/api/geocode/start', {});
  await waitFor((x) => x.state === 'paused');
  const stopped = (await mgr.post('/api/geocode/stop', {})).json;
  assert.deepEqual([stopped.state, stopped.retryAt], ['stopped', null]);
  answer = () => null;
  await later(350);
  await runDueJobs(db, { workspaceId: ws });
  await later(100);
  assert.deepEqual([(await mgr.get('/api/geocode/status')).json.state, (await mgr.get('/api/geocode/status')).json.remaining], ['stopped', 2], 'stopped stays stopped');
  // Paused again, then carried on by hand before the wait is over.
  answer = () => new Response('busy', { status: 503 });
  await mgr.post('/api/geocode/start', {});
  await waitFor((x) => x.state === 'paused');
  answer = () => null;
  await mgr.post('/api/geocode/start', {});
  const done = await waitFor((x) => x.state === 'done');
  await later(350);
  await runDueJobs(db, { workspaceId: ws }); // the try that was waiting: the run is done, it does nothing
  const after = (await mgr.get('/api/geocode/status')).json;
  assert.deepEqual([after.state, after.located, after.remaining], ['done', done.located, 0]);
  delete process.env.GEOCODE_RETRY_MS;
});

// A run the release before this one paused had no try to come: it waited for
// someone to tap Carry on. When the server starts it gets one — as does a
// paused run whose try never ran (no job runner then, or the try failed for
// good) — and nothing more on the next start.
test('a paused run with no try to come gets one when the server starts; nobody has to tap Carry on', async () => {
  answer = () => null;
  for (let i = 0; i < 2; i++) await mgr.createPerson(`Legacy ${i}`, { address: `${65000 + i} 64 Ave` });
  const pausedLike = async (retryAt) => {
    await db.query("update jobs set status = 'cancelled' where workspace_id = $1 and kind = 'geocode.run' and status in ('pending', 'running')", [ws]);
    await db.query("update geocode_runs set state = 'paused', retry_at = $2, last_error = 'geocoder 503' where workspace_id = $1", [ws, retryAt]);
  };
  const retries = async () => (await db.query(
    "select run_at from jobs where workspace_id = $1 and kind = 'geocode.run' and status = 'pending' and payload->>'retry' = 'true'", [ws],
  )).rows;
  for (const [why, retryAt] of [['paused by the release before', null], ['its try never ran', new Date(Date.now() - 3600_000).toISOString()]]) {
    await pausedLike(retryAt);
    await db.exec(geocodingSql); // the server starts
    const s = (await mgr.get('/api/geocode/status')).json;
    const wait = Date.parse(s.retryAt) - Date.now();
    assert.equal(s.state, 'paused', why);
    assert.ok(wait > 14 * 60_000 && wait <= 15 * 60_000, `${why}: it tries again by itself in ${wait} ms`);
    const queued = await retries();
    assert.equal(queued.length, 1, `${why}: its try is queued`);
    assert.equal(new Date(queued[0].run_at).getTime(), Date.parse(s.retryAt), `${why}: for the time it says`);
    await db.exec(geocodingSql); // and starts again
    assert.equal((await retries()).length, 1, `${why}: another start queues nothing more`);
    assert.equal((await mgr.get('/api/geocode/status')).json.retryAt, s.retryAt);
  }
  // Its time comes: it carries on by itself.
  await db.query("update jobs set run_at = now() where workspace_id = $1 and kind = 'geocode.run' and status = 'pending'", [ws]);
  await runDueJobs(db, { workspaceId: ws });
  const done = await waitFor((x) => x.state === 'done');
  assert.deepEqual([done.remaining, done.retryAt], [0, null]);
});

test('an import that leaves addresses without a pin starts the run by itself; nobody presses anything', async () => {
  answer = () => null;
  const stateNow = async () => (await mgr.get('/api/geocode/status')).json;
  assert.equal((await stateNow()).state, 'done', 'the run before this is over');
  const ranAt = (await stateNow()).updated_at;
  // Everyone in the file has a pin already, or no address at all: nothing to place, nothing starts.
  await mgr.post('/api/data/import', { rows: [{ name: 'Pinned Import Example', address: '70001 80 Ave', lat: 49.15, lng: -122.8 }, { name: 'No Address Import Example', phone: '604-555-0142' }] });
  // A check of the file (the import's dry run) writes nothing and starts nothing.
  await mgr.post('/api/data/import', { dryRun: true, rows: [{ name: 'Only Checked Example', address: '70002 80 Ave' }] });
  // Address lookup turned off: the run would place nobody, so it is not started.
  process.env.GEOCODER = 'off';
  await mgr.post('/api/data/import', { rows: [{ name: 'Lookup Off Example', address: '70003 80 Ave' }] });
  delete process.env.GEOCODER;
  await later(1200);
  assert.deepEqual([(await stateNow()).state, (await stateNow()).updated_at], ['done', ranAt], 'none of those started a run');

  // Seven people at seven addresses, none with a pin: the run starts with the import.
  const imp = await mgr.post('/api/data/import', { rows: Array.from({ length: 7 }, (_, i) => ({ name: `Imported ${i} Example`, address: `${71000 + i} 80 Ave` })) });
  assert.equal(imp.json.created, 7);
  assert.equal((await stateNow()).state, 'running', 'started in the import’s own write');
  const done = await waitFor((x) => x.state === 'done');
  // (Lookup Off Example, left waiting above, is placed by it too.)
  assert.deepEqual([done.located, done.remaining], [8, 0], 'a fresh run, counting from zero');
  const placed = (await db.query("select count(*)::int as n from persons where workspace_id = $1 and name like 'Imported % Example' and lat is not null", [ws])).rows[0].n;
  assert.equal(placed, 7);
  // Never a guessed place: no address, no pin.
  const none = (await db.query("select lat, lng from persons where workspace_id = $1 and name = 'No Address Import Example'", [ws])).rows[0];
  assert.deepEqual([none.lat, none.lng], [null, null]);
  // The pins are the system's doing (nobody pressed Place on map): no actor on their events.
  const actors = (await db.query("select distinct actor_id from events where workspace_id = $1 and action = 'person.geocode' and payload->>'geocoded' like '7100%'", [ws])).rows;
  assert.deepEqual(actors.map((r) => r.actor_id), [null]);

  // An import while the run is already going leaves it alone (it finds the newcomers by itself).
  // The run is held after its first round (120 people) until the third file is in, so it is
  // still going when that file arrives however slow the machine: otherwise it could finish
  // first, and the third file would rightly start a run of its own.
  let lookups = 0;
  let release;
  const held = new Promise((r) => { release = r; });
  answer = () => {
    lookups += 1;
    return lookups <= 120 ? new Promise((r) => setTimeout(() => r(null), 20)) : held.then(() => null);
  };
  await mgr.post('/api/data/import', { rows: Array.from({ length: 130 }, (_, i) => ({ name: `Second ${i} Example`, address: `${72000 + i} 80 Ave` })) });
  await waitFor((x) => x.state === 'running' && x.located > 0);
  await mgr.post('/api/data/import', { rows: [{ name: 'Third Example', address: '73000 80 Ave' }] });
  assert.equal((await stateNow()).state, 'running', 'the run was still going when the third file came in');
  release();
  const both = await waitFor((x) => x.state === 'done');
  assert.deepEqual([both.located, both.remaining], [131, 0], 'one run placed both files');
  answer = () => null;
});

test('volunteers cannot read or start a run', async () => {
  const inv = await mgr.action('member.invite', { email: 'v-geo@example.org', role: 'volunteer' });
  const vol = new Client();
  await vol.post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name: 'V', password: 'v-geo-pass-1' });
  assert.equal((await vol.get('/api/geocode/status')).status, 403);
  assert.equal((await vol.post('/api/geocode/start', {})).status, 403);
  assert.equal((await vol.post('/api/geocode/stop', {})).status, 403);
});
