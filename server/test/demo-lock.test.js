// The demo's next form, a private sample for every visitor, is on only
// where three things hold (server/lib/demoguard.js demoOn):
//   1. BASE_ENV is exactly "demo" and DEMO_SANDBOXES is "on";
//   2. the database is the demo's own: it carries the demo's mark, written
//      only on a database that held no campaign, or only the demo's shared
//      sample (demo-switch.test.js);
//   3. no setting that sends or connects to the outside is set.
// With 1 and without 2 or 3 the server refuses to start, in one line.
// Without DEMO_SANDBOXES the demo is the one shared sample, as before
// (demo-env.test.js), and on a client's server or staging the setting does
// nothing at all: no mark, no table, the same /api/health.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bothNames } from '../../shared/old-names.js';

const { freshDb, fromNothing, Client } = await import('./helpers.js');
const { app, bootNotes } = await import('../index.js');
const {
  DEMO_KEYS, DEMO_MAP_KEYS, keysSet, sandboxesAsked, demoOn, demoMapOn, mapTilesFetch, lockDemo, demoDatabase, demoState, _unlockDemoForTest,
} = await import('../lib/demoguard.js');
const { seedSample } = await import('../lib/samplecampaign.js');

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SETTINGS = ['BASE_ENV', 'NODE_ENV', 'RENDER', 'DEMO_SANDBOXES', 'DEMO_EGRESS', 'BASE_SAMPLE', 'BASE_DEMO_EMAIL', 'BASE_FRAME_HOSTS', 'BASE_ORG_NAME', 'BASE_BRAND',
  ...DEMO_KEYS.flatMap(bothNames), ...DEMO_MAP_KEYS];
let kept; let db;
const fetchBefore = globalThis.fetch;
beforeEach(async () => {
  kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
  for (const k of SETTINGS) delete process.env[k];
  process.env.BASE_BRAND = 'base';
  db = await freshDb();
  await fromNothing(db);
  await db.query('drop schema if exists demo_meta cascade');
});
afterEach(() => {
  _unlockDemoForTest();
  for (const k of SETTINGS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
});
const asDemo = (more = {}) => Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' }, more);
const marked = async () => Boolean((await db.query("select to_regclass('demo_meta.marker') as t")).rows[0].t);
const health = async () => (await app.request('/api/health')).json();
const signUp = async () => {
  const c = new Client();
  const r = await c.signup();
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return c;
};
// The demo's table of samples, as DEMO.md 3.4 gives it (the sandbox lane
// makes it; here only what the check reads).
const SANDBOXES = 'create table if not exists demo_sandboxes (workspace_id uuid primary key references workspaces(id) on delete cascade)';

test('asked for only on the demo, by name, with DEMO_SANDBOXES exactly on', () => {
  const asked = (env) => sandboxesAsked(env);
  assert.equal(asked({ BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' }), true);
  assert.equal(asked({ BASE_ENV: 'demo', DEMO_SANDBOXES: ' ON ' }), true, 'spaces and capitals in the switch are forgiven');
  assert.equal(asked({ BASE_ENV: 'demo' }), false, 'the demo without the switch is the one shared sample');
  for (const v of ['', '1', 'true', 'yes', 'off']) assert.equal(asked({ BASE_ENV: 'demo', DEMO_SANDBOXES: v }), false, `DEMO_SANDBOXES=${v}`);
  for (const name of ['production', 'staging', 'Demo', 'demo2', 'dmeo', '']) {
    assert.equal(asked({ BASE_ENV: name, DEMO_SANDBOXES: 'on', NODE_ENV: 'production', RENDER: 'true' }), false, `BASE_ENV=${name}`);
  }
  assert.equal(asked({ DEMO_SANDBOXES: 'on' }), false, 'a developer’s machine');
  // The older spelling of BASE_ENV is still read (shared/old-names.js).
  assert.equal(asked({ [bothNames('BASE_ENV')[1]]: 'demo', DEMO_SANDBOXES: 'on' }), true);
});

test('the refused settings: every sender, payments, Google but its map, other maps and lookups, the website, support’s way in; by either name', () => {
  for (const k of ['RESEND_API_KEY', 'SENDGRID_API_KEY', 'MAIL_PROVIDER', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET', 'CALLHUB_API_KEY', 'MAILCHIMP_API_KEY', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET',
    'GOOGLE_TRANSLATE_KEY', 'GOOGLE_PICKER_KEY', 'BC_GEOCODER_KEY', 'BASE_WEBSITE_URL', 'BASE_WEBSITE_KEY', 'BASE_PLATFORM_PUBKEY']) {
    assert.ok(DEMO_KEYS.includes(k), `${k} is on the list (DEMO.md 3.6.1)`);
  }
  // Google's map (its key, and GOOGLE_MAPS_TILES=on) is the demo's map: the
  // two together are taken, and nothing else (demo-map.test.js).
  for (const k of DEMO_MAP_KEYS) assert.ok(!DEMO_KEYS.includes(k), `${k} is the map’s`);
  assert.deepEqual(keysSet({}), []);
  for (const k of DEMO_KEYS) {
    for (const name of bothNames(k)) {
      assert.deepEqual(keysSet({ [name]: 'x' }), [k], name);
      assert.deepEqual(keysSet({ [name]: '   ' }), [], `${name} blank is not set`);
    }
  }
  // Every key render.yaml gives a client or staging that reaches the outside is on the list.
  const yaml = new URL('../../render.yaml', import.meta.url);
  const named = [...new Set([...readFileSync(yaml, 'utf8').matchAll(/- key: ([A-Z0-9_]+)/g)].map((m) => m[1]))];
  const reaches = named.filter((k) => /^(RESEND|SENDGRID|TWILIO|STRIPE|CALLHUB|MAILCHIMP|GOOGLE_(OAUTH|MAPS|TRANSLATE|PICKER|TOKEN))/.test(k));
  assert.ok(reaches.length >= 8, reaches.join());
  for (const k of reaches) assert.ok(DEMO_KEYS.includes(k) || DEMO_MAP_KEYS.includes(k), `${k} (render.yaml) is refused on the demo, or is the map’s`);
});

test('an empty database on the demo: the mark is made, the lock is on, and /api/health says so', async () => {
  asDemo();
  assert.equal(demoOn(), false, 'not before the start has looked at the database');
  assert.equal(await marked(), false);
  assert.equal(await lockDemo(db), null);
  assert.equal(await marked(), true);
  assert.equal(demoOn(), true);
  const h = await health();
  assert.equal(h.env, 'demo');
  // How many refused settings are set, never their names: anyone can read this.
  assert.deepEqual(h.demo, { sandboxes: true, locked: true, keys: 0, refused: 0, map: 'sample' });
  // A second start on the same database finds the mark.
  _unlockDemoForTest();
  assert.equal(demoOn(), false);
  assert.deepEqual(await demoDatabase(db), { ok: true, marked: 'found' });
  assert.equal(await lockDemo(db), null);
  assert.equal(demoOn(), true);
});

test('each refused setting stops the start, in one line that names it and never its value', async () => {
  for (const k of DEMO_KEYS) {
    asDemo({ [k]: 'sk_live_not_a_real_value' });
    const said = await lockDemo(db);
    assert.match(said, /^base\.win: not starting — /, k);
    assert.ok(said.includes(k), `${k} is named`);
    assert.ok(!said.includes('sk_live_not_a_real_value'), 'the value is never said');
    assert.ok(!said.includes('\n'), 'one line');
    assert.match(said, /Nothing is ever sent from the demo/);
    assert.equal(demoOn(), false);
    assert.equal(await marked(), false, 'nothing was written');
    assert.equal(globalThis.fetch, fetchBefore, 'fetch is untouched');
    delete process.env[k];
  }
  // Two at once: both named.
  asDemo({ RESEND_API_KEY: 'a', TWILIO_FROM: 'b' });
  const both = await lockDemo(db);
  assert.match(both, /RESEND_API_KEY, TWILIO_FROM/);
});

test('a database that holds a campaign is never the demo’s: the start is refused and nothing is written', async () => {
  // A client's database: a campaign that is not the demo's shared sample (demo-switch.test.js).
  process.env.BASE_ENV = 'production';
  await signUp();
  asDemo();
  const said = await lockDemo(db);
  assert.match(said, /^base\.win: not starting — /);
  assert.match(said, /its database is not the demo’s own: it holds a campaign and was never the demo’s/);
  assert.match(said, /take DEMO_SANDBOXES away to show the one shared sample/);
  assert.ok(!said.includes('\n'));
  assert.equal(demoOn(), false);
  assert.equal(await marked(), false, 'no mark is made on a database with a campaign');
  assert.equal(Number((await db.query('select count(*) as n from workspaces')).rows[0].n), 1, 'the campaign is as it was');
  assert.equal(globalThis.fetch, fetchBefore);
  assert.deepEqual((await health()).demo, { sandboxes: true, locked: false, keys: 0, refused: 0, map: 'sample' });
});

test('the demo’s own database with a campaign that is not a visitor’s sample: refused; with every campaign a sample: locked', async () => {
  asDemo();
  assert.equal(await lockDemo(db), null);
  _unlockDemoForTest();
  // A campaign appears in the marked database with no sample row (and no table of samples at all).
  process.env.BASE_ENV = 'production';
  const c = await signUp();
  asDemo();
  assert.match(await lockDemo(db), /it holds a campaign that is not a visitor’s sample/);
  assert.equal(demoOn(), false);
  // The table of samples exists but does not hold it.
  await db.query(SANDBOXES);
  assert.match(await lockDemo(db), /it holds a campaign that is not a visitor’s sample/);
  // It is a visitor's sample: the lock goes on.
  const ws = (await c.get('/api/auth/me')).json.workspace.id;
  await db.query('insert into demo_sandboxes (workspace_id) values ($1)', [ws]);
  assert.equal(await lockDemo(db), null);
  assert.equal(demoOn(), true);
  await db.query('drop table demo_sandboxes');
});

test('the lock is one-way: once on, a setting that appears or a name that changes never turns the demo’s guards off', async () => {
  asDemo();
  assert.equal(await lockDemo(db), null);
  assert.equal(demoOn(), true);
  const guarded = globalThis.fetch;
  // A refused setting appears after the start: still the demo, still locked.
  process.env.STRIPE_SECRET_KEY = 'x';
  assert.equal(demoOn(), true, 'a key that appears never opens the demo');
  assert.deepEqual(demoState(), { sandboxes: true, locked: true, keys: 1, refused: 0, map: 'sample' }, 'health counts it, and never names it');
  await assert.rejects(fetch('https://api.stripe.com/v1/charges'), /demo: outside call refused api\.stripe\.com/);
  delete process.env.STRIPE_SECRET_KEY;
  // The map's settings that appear after the start never open the map's door.
  Object.assign(process.env, { GOOGLE_MAPS_SERVER_KEY: 'made-up', GOOGLE_MAPS_TILES: 'on' });
  assert.equal(demoMapOn(), false, 'the map is what the start found');
  assert.equal(demoState().map, 'sample');
  await assert.rejects(mapTilesFetch('https://tile.googleapis.com/v1/2dtiles/1/1/1'), /demo: outside call refused/);
  for (const k of DEMO_MAP_KEYS) delete process.env[k];
  // The switch or the server's name changed under a running server: the same.
  delete process.env.DEMO_SANDBOXES;
  assert.equal(demoOn(), true);
  process.env.BASE_ENV = 'production';
  assert.equal(demoOn(), true);
  assert.equal(globalThis.fetch, guarded, 'fetch stays guarded');
  await assert.rejects(fetch('https://api.resend.com/emails'), /demo: outside call refused/);
});

test('the demo without DEMO_SANDBOXES is the one shared sample, as before: nothing is looked at, no mark, the sample is made', async () => {
  Object.assign(process.env, { BASE_ENV: 'demo', BASE_SAMPLE: 'vancouver', BASE_DEMO_EMAIL: 'demo@base.win', BASE_ORG_NAME: 'Sample Campaign' });
  assert.equal(await lockDemo(db), null);
  assert.equal(demoOn(), false);
  assert.equal(await marked(), false);
  assert.equal(globalThis.fetch, fetchBefore);
  assert.ok(!('demo' in await health()), 'today’s demo says nothing new at /api/health');
  // Not even with a sender's key set there: no name of a setting is ever public.
  process.env.RESEND_API_KEY = 're_test';
  assert.ok(!JSON.stringify(await health()).includes('RESEND'));
  delete process.env.RESEND_API_KEY;
  const made = await seedSample(app, () => {}, 8);
  assert.equal(made.people, 8, JSON.stringify(made));
  await db.query('drop schema if exists sample_meta cascade');
  // And a key there does not stop it: that demo's rule is a test key, checked daily (render.yaml).
  process.env.RESEND_API_KEY = 're_test';
  assert.equal(await lockDemo(db), null);
});

test('on a client’s server and on staging DEMO_SANDBOXES does nothing: no mark, no lock, the same /api/health, one loud line', async () => {
  for (const name of ['production', 'staging']) {
    Object.assign(process.env, { BASE_ENV: name, DEMO_SANDBOXES: 'on' });
    assert.equal(await lockDemo(db), null, name);
    assert.equal(demoOn(), false, name);
    assert.equal(await marked(), false, `${name}: no mark`);
    assert.equal((await db.query("select count(*) as n from information_schema.schemata where schema_name = 'demo_meta'")).rows[0].n, 0, `${name}: no schema`);
    assert.equal(globalThis.fetch, fetchBefore, name);
    assert.ok(!('demo' in await health()), `${name}: /api/health says nothing of the demo`);
    const notes = bootNotes({ ...process.env, RENDER: 'true' }).filter((n) => /DEMO_SANDBOXES/.test(n));
    assert.equal(notes.length, 1, name);
    assert.match(notes[0], new RegExp(`not the demo \\(this one is ${name}\\): it is not read`));
  }
  // The demo itself, and a server without the setting, say nothing.
  assert.deepEqual(bootNotes({ BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', RENDER: 'true' }).filter((n) => /DEMO_SANDBOXES/.test(n)), []);
  assert.deepEqual(bootNotes({ BASE_ENV: 'production', RENDER: 'true', BASE_PUBLIC_URL: 'https://x.example.org' }).filter((n) => /DEMO_SANDBOXES/.test(n)), []);
});

// ── Started as a host starts it: node server/index.js ──
const freePort = () => new Promise((ok, no) => {
  const s = createServer();
  s.once('error', no);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const CLEARED = ['NODE_TEST_CONTEXT', 'DATABASE_URL', 'RENDER', 'BASE_EMBEDDED_DB', 'BASE_PUBLIC_URL', 'NODE_ENV', 'RENDER_EXTERNAL_URL', 'BASE_PATH', 'BASE_SAMPLE_RESET',
  'BASE_OPEN_SIGNUP', ...SETTINGS];
// → once it listens: { listening: true, health, out, err, during } (then stopped); if it exits first: { listening: false, code, out, err }.
const boot = async (settings, during = null) => {
  const port = await freePort();
  const env = { ...process.env };
  for (const k of CLEARED) delete env[k];
  Object.assign(env, { PORT: String(port), BASE_DATA: 'memory', BASE_JOBS: 'off', BASE_BRAND: 'base' }, settings);
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((ok) => child.on('exit', (code) => ok(code)));
  const listening = new Promise((ok) => {
    child.stdout.on('data', (d) => { out += d; if (out.includes(`base.win on :${port}`)) ok(true); });
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
  try {
    const up = await Promise.race([listening, exited.then(() => false)]);
    if (!up) return { listening: false, code: await exited, out, err };
    const at = `http://127.0.0.1:${port}`;
    const health = await (await fetch(`${at}/api/health`)).json();
    const said = during ? await during(at) : null;
    child.kill('SIGTERM');
    await exited;
    return { listening: true, health, out, err, during: said };
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
  }
};

test('started as a host starts it: locked on an empty database; refused with a sender’s key; refused on a database that holds a campaign', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-lock-'));
  try {
    // 1. The demo on an empty database: up, locked, and no shared sample is made.
    // (DEMO_POOL=0: no sample is made ahead either, so the database stays empty.)
    const up = await boot({ BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', DEMO_POOL: '0', BASE_SAMPLE: 'vancouver', BASE_DEMO_EMAIL: 'demo@base.win' });
    assert.equal(up.listening, true, up.err);
    assert.deepEqual(up.health.demo, { sandboxes: true, locked: true, keys: 0, refused: 0, map: 'sample' });
    assert.equal(up.health.campaignMade, false, 'no shared sample where every visitor has their own');
    assert.match(up.out, /the demo, a private sample for every visitor — locked/);
    assert.ok(!/sample: made/.test(up.out + up.err));

    // 2. With a sender's key: it never answers a request.
    const keyed = await boot({ BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', RESEND_API_KEY: 're_not_a_real_key' });
    assert.equal(keyed.listening, false);
    assert.equal(keyed.code, 1);
    const said = keyed.err.split('\n').filter((l) => /not starting/.test(l));
    assert.equal(said.length, 1, keyed.err);
    assert.match(said[0], /RESEND_API_KEY/);
    assert.ok(!said[0].includes('re_not_a_real_key'));

    // 3. A database that holds a campaign (made here by a first sign-up on a
    // client's server), then the same database under the demo's settings.
    const client = await boot({ BASE_ENV: 'production', NODE_ENV: 'production', BASE_DATA: dir }, async (at) => {
      const r = await fetch(`${at}/api/auth/signup`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Avery Example', email: 'avery@example.org', password: 'a-long-pass-phrase-2026', workspaceName: 'Harbour Example Campaign', jurisdiction: 'bc-municipal' }),
      });
      return r.status;
    });
    assert.equal(client.listening, true, client.err);
    assert.equal(client.during, 201);
    assert.ok(!('demo' in client.health));
    const wrong = await boot({ BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', BASE_DATA: dir });
    assert.equal(wrong.listening, false, 'it never answers a request');
    assert.equal(wrong.code, 1);
    const why = wrong.err.split('\n').filter((l) => /not starting/.test(l));
    assert.equal(why.length, 1, wrong.err);
    assert.match(why[0], /its database is not the demo’s own: it holds a campaign and was never the demo’s/);
    // The campaign's server starts again on that database, untouched.
    const again = await boot({ BASE_ENV: 'production', NODE_ENV: 'production', BASE_DATA: dir });
    assert.equal(again.listening, true, again.err);
    assert.equal(again.health.campaignMade, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
