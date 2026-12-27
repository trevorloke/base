// /api/health for the base.win control centre: public fields only (its own
// address and instance, the campaign's address, whether entry is set up and
// which keys it holds, whether sign-up is open, whether the door's key is
// set) — never a secret, never the campaign's switch, nothing about people.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, Client, fromNothing } from './helpers.js';
import { app } from '../index.js';
import { bootstrap } from '../db/schema.js';

const V = JSON.parse(readFileSync(new URL('./entry-vector.json', import.meta.url), 'utf8'));
const KEYS = ['BASE_PLATFORM_PUBKEY', 'BASE_OWN_URL', 'RENDER_EXTERNAL_URL', 'BASE_PUBLIC_URL', 'BASE_DOOR_KEY', 'BASE_OPEN_SIGNUP'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
let db;

before(async () => {
  db = await freshDb();
  await fromNothing(db); // before any campaign: sign-up open, none made
  for (const k of KEYS) delete process.env[k];
});
after(() => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});
const health = async () => (await app.request('/api/health')).json();
const healthAt = async (origin) => (await app.request(`${origin}/api/health`)).json();

test('the exact fields', async () => {
  const h = await health();
  assert.deepEqual(Object.keys(h).sort(), [
    'address', 'brand', 'build', 'campaignMade', 'commit', 'database', 'doorKey', 'entry', 'env', 'instance', 'ok', 'organization',
    'ownOrigin', 'platformKids', 'release', 'service', 'setupOpen', 'sha', 'startedAt', 'store', 'tzdataCurrent',
  ]);
  // Which database holds the campaign: "postgres" (DATABASE_URL) or
  // "embedded" (the built-in one, as here unless the suite runs over Postgres).
  assert.equal(h.store, process.env.DATABASE_URL ? 'postgres' : 'embedded');
  assert.match(h.instance, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(h.ownOrigin, null);
  assert.equal(h.address, null);
  assert.deepEqual(h.platformKids, []);
  assert.equal(h.setupOpen, true);
  assert.equal(h.campaignMade, false);
  assert.equal(h.doorKey, false);
});

// The release gate reads these two (GATE.md 3.1): the full commit this
// server runs (null when no commit is set, as here) and when it started.
test('sha and startedAt: the running commit and the start, which a second call does not move', async () => {
  const a = await health();
  assert.ok(a.sha === null || /^[0-9a-f]{40}$/.test(a.sha), a.sha);
  assert.match(a.startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  await new Promise((r) => setTimeout(r, 5));
  const b = await health();
  assert.equal(b.startedAt, a.startedAt);
  if (a.sha) assert.equal(a.commit, a.sha.slice(0, 7), 'commit is still the first 7 characters');
  else assert.equal(a.commit, String(process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || '').slice(0, 7) || null);
});

test('entry: no-key, bad-key, no-origin, ready; the kids held', async () => {
  assert.equal((await health()).entry, 'no-key');
  process.env.BASE_PLATFORM_PUBKEY = 'junk, also junk';
  let h = await health();
  assert.equal(h.entry, 'bad-key');
  assert.deepEqual(h.platformKids, []);
  process.env.BASE_PLATFORM_PUBKEY = V.publicKey;
  h = await health();
  assert.equal(h.entry, 'no-origin');
  assert.deepEqual(h.platformKids, ['cd935ce9']);
  process.env.RENDER_EXTERNAL_URL = 'https://Base-Win-Example.onrender.com/';
  h = await health();
  assert.equal(h.entry, 'ready');
  // Its own address is said only to a caller who asked at it (the control
  // centre asks at the Render address it saved): see the next test.
  assert.equal((await healthAt('https://base-win-example.onrender.com')).ownOrigin, 'https://base-win-example.onrender.com');
  process.env.BASE_OWN_URL = 'http://127.0.0.1:5630';
  assert.equal((await healthAt('http://127.0.0.1:5630')).ownOrigin, 'http://127.0.0.1:5630');
  process.env.BASE_PLATFORM_PUBKEY = `${V.otherPublicKey},${V.publicKey}`;
  assert.deepEqual((await health()).platformKids, [V.otherKid, 'cd935ce9']);
  // The key closes first-run sign-up on a server with no campaign — and
  // that is not a campaign made: campaignMade says whether a workspace exists.
  assert.equal((await health()).setupOpen, false);
  assert.equal((await health()).campaignMade, false);
  process.env.BASE_OPEN_SIGNUP = '1';
  assert.equal((await health()).setupOpen, true);
  delete process.env.BASE_OPEN_SIGNUP;
});

test('ownOrigin is said only to a caller who asked at that address, never to one at the public address', async () => {
  delete process.env.BASE_OWN_URL;
  process.env.RENDER_EXTERNAL_URL = 'https://riverbend-staging.onrender.com';
  process.env.BASE_PUBLIC_URL = 'https://staging.riverbend.example.org';
  try {
    assert.equal((await healthAt('https://riverbend-staging.onrender.com')).ownOrigin, 'https://riverbend-staging.onrender.com', 'the control centre, at the Render address');
    assert.equal((await healthAt('https://RIVERBEND-staging.onrender.com')).ownOrigin, 'https://riverbend-staging.onrender.com', 'in any letter case');
    for (const at of ['https://staging.riverbend.example.org', 'http://localhost', 'https://riverbend-staging.onrender.com.example.net']) {
      const text = await (await app.request(`${at}/api/health`)).text();
      assert.equal(JSON.parse(text).ownOrigin, null, at);
      assert.ok(!text.includes('onrender'), `${at}: the machine address is nowhere in the answer`);
    }
  } finally {
    delete process.env.RENDER_EXTERNAL_URL;
    delete process.env.BASE_PUBLIC_URL;
  }
});

test('address and doorKey follow their settings; the door key never shows', async () => {
  process.env.BASE_PUBLIC_URL = 'https://base.win/example/';
  process.env.BASE_DOOR_KEY = 'door-key-0123456789abcdef0123456789abcdef';
  const res = await app.request('/api/health');
  const text = await res.text();
  const h = JSON.parse(text);
  assert.equal(h.address, 'https://base.win/example');
  assert.equal(h.doorKey, true);
  assert.ok(!text.includes(process.env.BASE_DOOR_KEY));
  process.env.BASE_PUBLIC_URL = 'not an address';
  assert.equal((await health()).address, null);
  delete process.env.BASE_DOOR_KEY;
  assert.equal((await health()).doorKey, false);
});

test('the instance is kept across a restart on the same database; the switch changes nothing here', async () => {
  const first = (await health()).instance;
  await bootstrap(db); // what boot runs again: the tables, the identity row
  assert.equal((await health()).instance, first);
  process.env.BASE_OPEN_SIGNUP = '1';
  const mgr = new Client();
  assert.equal((await mgr.signup({ name: 'Morgan Example', email: 'morgan@example.org' })).status, 201);
  delete process.env.BASE_OPEN_SIGNUP;
  const before = await health();
  assert.equal(before.campaignMade, true);
  assert.equal((await mgr.action('workspace.operatorEntry', { on: false })).status, 200);
  const afterOff = await health();
  delete before.build; delete afterOff.build;
  assert.deepEqual(afterOff, before);
});

test('the app’s page: no plugins, no foreign <base>; a framing rule left alone', async () => {
  const res = await app.request('/');
  const csp = res.headers.get('Content-Security-Policy') || '';
  if (res.status === 200 && /text\/html/.test(res.headers.get('Content-Type') || '')) {
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'self'/);
  }
  // The API's JSON carries none.
  assert.equal((await app.request('/api/health')).headers.get('Content-Security-Policy'), null);
});

// A payment key that isn't a test key, on staging or the demo: held and not
// used (lib/sandbox.js). Health says which setting, never its value, and
// says nothing of it anywhere else or when nothing is held.
test('heldKeys: only on staging or the demo, only while a payment key that is not a test key is set there, and never the key', async () => {
  const mine = ['BASE_ENV', 'STRIPE_SECRET_KEY', 'START_STRIPE_KEY'];
  const was = Object.fromEntries(mine.map((k) => [k, process.env[k]]));
  try {
    Object.assign(process.env, { BASE_ENV: 'staging', STRIPE_SECRET_KEY: 'sk_live_sentinel0123456789', START_STRIPE_KEY: 'sk_test_sentinel0123456789' });
    const held = await health();
    assert.deepEqual(held.heldKeys, ['STRIPE_SECRET_KEY']);
    assert.ok(!JSON.stringify(held).includes('sentinel'));
    process.env.STRIPE_SECRET_KEY = 'rk_test_sentinel0123456789';
    assert.equal('heldKeys' in (await health()), false, 'test keys: nothing held, nothing said');
    Object.assign(process.env, { BASE_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_sentinel0123456789' });
    assert.equal('heldKeys' in (await health()), false, 'a client’s server uses its live key');
  } finally {
    for (const k of mine) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k];
  }
});
