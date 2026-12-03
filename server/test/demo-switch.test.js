// Switching the demo to a private sample for every visitor, from the demo as
// it is: a database holding the one shared sample (lib/samplecampaign.js,
// BASE_SAMPLE=vancouver). With DEMO_SANDBOXES=on the start knows that sample
// by what the sample itself wrote (lib/demoguard.js sharedSampleIn), marks
// the database as the demo's, and the shared sample goes (server/demo/
// retire.js); the chooser works and base.win's framed door lands on it.
// Any other campaign still stops the start, and nothing is written. On a
// client's server, on staging, and on the demo without the switch, nothing
// changes.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { emptyServer, restore, visitor, Browser, DEMO_SETTINGS } = await import('./demo-helpers.js');
const { app } = await import('../index.js');
const { lockDemo, demoOn, demoDatabase, sharedSampleIn, sharedSampleToRetire, _unlockDemoForTest, DEMO_KEYS } = await import('../lib/demoguard.js');
const { retireSharedSample } = await import('../demo/retire.js');
const { seedSample } = await import('../lib/samplecampaign.js');
const { createWorkspace } = await import('../lib/setup.js');
const { newId } = await import('../lib/events.js');
const { bothNames } = await import('../../shared/old-names.js');

const DEMO = 'demo@base.win';
const MORE = ['BASE_ORG_NAME', 'BASE_FRAME_HOSTS', 'BASE_JURISDICTION'];
let db; let keptMore;
beforeEach(async () => {
  keptMore = Object.fromEntries(MORE.map((k) => [k, process.env[k]]));
  for (const k of MORE) delete process.env[k];
  db = await emptyServer();
  await db.query('drop schema if exists sample_meta cascade');
});
afterEach(async () => {
  restore();
  for (const k of MORE) { if (keptMore[k] === undefined) delete process.env[k]; else process.env[k] = keptMore[k]; }
  await db.query('drop schema if exists sample_meta cascade');
});
const quiet = () => {};
const n = async (sql, args = []) => Number((await db.query(sql, args)).rows[0].n);
const marked = async () => Boolean((await db.query("select to_regclass('demo_meta.marker') as t")).rows[0].t);

// The demo as it is today: BASE_ENV=demo with the one shared sample, made
// by the sample's own start. Then the settings are as before the switch.
const sharedDemo = async () => {
  Object.assign(process.env, { BASE_ENV: 'demo', BASE_SAMPLE: 'vancouver', BASE_DEMO_EMAIL: DEMO, BASE_ORG_NAME: 'Sample Campaign' });
  const made = await seedSample(app, quiet, 8);
  assert.ok(made && made.people === 8, JSON.stringify(made));
  assert.equal(await n('select count(*) as n from workspaces'), 1);
  return (await db.query('select id from workspaces')).rows[0].id;
};
const switchOn = (more = {}) => Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', DEMO_POOL: '0', DEMO_SAMPLE_PEOPLE: '12' }, more);
// Another campaign, made as a first-run sign-up makes one: somebody's work.
const anotherCampaign = async (name = 'Harbour Example Campaign') => {
  const userId = newId();
  await db.query("insert into users (id, email, name, password_hash) values ($1, $2, 'Avery Example', 'none')", [userId, `avery-${userId.slice(0, 8)}@example.org`]);
  return createWorkspace(db, { userId, name, jurisdiction: 'bc-municipal' });
};

test('the demo as it is, switched on: the shared sample is known by its own record, the database is marked, the sample goes, and the chooser works', async () => {
  const shared = await sharedDemo();
  const demoAccount = (await db.query('select id from users where lower(email) = $1', [DEMO])).rows[0].id;
  switchOn({ BASE_FRAME_HOSTS: 'https://base.win' });
  assert.deepEqual(await sharedSampleIn(db), { workspaceId: shared, managerId: demoAccount });

  assert.equal(await lockDemo(db), null, 'the start goes ahead');
  assert.equal(demoOn(), true);
  assert.equal(await marked(), true);
  assert.equal(sharedSampleToRetire().workspaceId, shared);
  // Nothing was deleted by the lock itself.
  assert.equal(await n('select count(*) as n from workspaces'), 1);

  const log = [];
  assert.equal(await retireSharedSample(db, (l) => log.push(l)), true);
  assert.match(log.join('\n'), /the shared sample is gone/);
  assert.equal(await n('select count(*) as n from workspaces'), 0);
  assert.equal(await n('select count(*) as n from persons'), 0);
  assert.equal(await n('select count(*) as n from users where id = $1', [demoAccount]), 0, 'its account went with it');
  assert.equal(await n('select count(*) as n from sessions'), 0);
  assert.equal(await n('select count(*) as n from demo_sandboxes'), 0);
  assert.equal(await n('select count(*) as n from demo_counts'), 0, 'not counted: no visitor started or ended it');
  assert.equal(sharedSampleToRetire(), null);
  assert.equal(await retireSharedSample(db, quiet), false, 'once');

  // base.win's framed door lands on the chooser, which may be framed there.
  const door = await app.request('/api/auth/demo', { headers: { accept: 'text/html' } });
  assert.equal(door.status, 302);
  assert.equal(new URL(door.headers.get('location'), 'http://x').pathname, '/try');
  assert.equal(door.headers.get('set-cookie'), null);
  // (The page itself is the web build's; here only the headers every answer carries.)
  const chooser = await app.request('/try', { headers: { accept: 'text/html' } });
  assert.match(chooser.headers.get('content-security-policy') || '', /frame-ancestors 'self' https:\/\/base\.win/);
  assert.equal(chooser.headers.get('x-frame-options'), null);

  // The chooser: the choices, then a sample of the visitor's own.
  const choices = await new Browser().reqWith('GET', '/api/demo/choices');
  assert.equal(choices.status, 200, JSON.stringify(choices.json));
  const { c, res, id } = await visitor(db);
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.notEqual(id, shared);
  assert.equal((await c.get('/api/auth/me')).json.workspace.id, id);

  // The next start finds the demo's own database: every campaign a visitor's sample.
  _unlockDemoForTest();
  assert.deepEqual(await demoDatabase(db), { ok: true, marked: 'found' });
  assert.equal(await lockDemo(db), null);
  assert.equal(sharedSampleToRetire(), null);
});

test('a start that stopped between the mark and the deleting: the next start still knows the shared sample, and it goes', async () => {
  const shared = await sharedDemo();
  switchOn();
  assert.equal(await lockDemo(db), null);
  _unlockDemoForTest(); // the server stopped here
  const state = await demoDatabase(db);
  assert.equal(state.ok, true);
  assert.equal(state.marked, 'found');
  assert.equal(state.retire.workspaceId, shared);
  assert.equal(await lockDemo(db), null);
  assert.equal(await retireSharedSample(db, quiet), true);
  assert.equal(await n('select count(*) as n from workspaces'), 0);
});

test('any other campaign still stops the start, and nothing is written', async () => {
  const refused = async (why) => {
    _unlockDemoForTest();
    switchOn();
    const workspaces = await n('select count(*) as n from workspaces');
    const said = await lockDemo(db);
    assert.match(said || '', /^base\.win: not starting — /, why);
    assert.match(said, /its database is not the demo’s own/, why);
    assert.equal(demoOn(), false, why);
    assert.equal(await marked(), false, `${why}: no mark`);
    assert.equal(sharedSampleToRetire(), null, why);
    assert.equal(await retireSharedSample(db, quiet), false, why);
    assert.equal(await n('select count(*) as n from workspaces'), workspaces, `${why}: every campaign as it was`);
  };

  // A campaign called "Sample Campaign" that the sample never made: never by its name.
  await anotherCampaign('Sample Campaign');
  await refused('a campaign named like the sample, with no record of a sample');

  // The shared sample and one more campaign beside it.
  await db.query('drop schema public cascade');
  await db.query('create schema public');
  await (await import('../db/schema.js')).bootstrap(db);
  for (const k of DEMO_SETTINGS) delete process.env[k];
  await sharedDemo();
  await anotherCampaign();
  await refused('the shared sample and another campaign');
  assert.equal(await n('select count(*) as n from persons'), 8, 'the sample’s people are all still there');
});

test('the sample’s record must name the campaign’s manager, and not be one still being made', async () => {
  await sharedDemo();
  switchOn();
  // The record names another account: this campaign is not the sample it made.
  await db.query("update sample_meta.made set email = 'someone-else@example.org'");
  assert.match(await lockDemo(db), /it holds a campaign and was never the demo’s/);
  assert.equal(await marked(), false);
  // A sample still being made.
  await db.query("update sample_meta.made set email = $1, state = 'making', at = now()", [DEMO]);
  assert.match(await lockDemo(db), /it holds a campaign and was never the demo’s/);
  // The campaign's manager was changed to somebody else's account.
  await db.query("update sample_meta.made set state = 'made'");
  const other = newId();
  await db.query("insert into users (id, email, name, password_hash) values ($1, 'river@example.org', 'River Example', 'none')", [other]);
  await db.query("update memberships set user_id = $1 where role = 'manager'", [other]);
  assert.match(await lockDemo(db), /it holds a campaign and was never the demo’s/);
  // No record at all.
  await db.query('drop schema sample_meta cascade');
  assert.match(await lockDemo(db), /it holds a campaign and was never the demo’s/);
  assert.equal(await marked(), false);
  assert.equal(await n('select count(*) as n from workspaces'), 1);
});

// Staging's sample and the demo's are made by the same code and look alike;
// only the environment the record names tells them apart. A demo server
// with the switch on, pointed by mistake at staging's database, must refuse
// and delete nothing.
const stagingSample = async () => {
  Object.assign(process.env, { BASE_ENV: 'staging', BASE_SAMPLE: 'vancouver', BASE_DEMO_EMAIL: DEMO, BASE_ORG_NAME: 'Sample Campaign' });
  const made = await seedSample(app, quiet, 8);
  assert.ok(made && made.people === 8, JSON.stringify(made));
};
const refusedUntouched = async (why) => {
  _unlockDemoForTest();
  switchOn();
  const workspaces = await n('select count(*) as n from workspaces');
  const persons = await n('select count(*) as n from persons');
  assert.equal(await sharedSampleIn(db), null, why);
  assert.match(await lockDemo(db) || '', /its database is not the demo’s own: it holds a campaign and was never the demo’s/, why);
  assert.equal(demoOn(), false, why);
  assert.equal(await marked(), false, `${why}: no mark`);
  assert.equal(await retireSharedSample(db, quiet), false, why);
  assert.equal(await n('select count(*) as n from workspaces'), workspaces, `${why}: every campaign as it was`);
  assert.equal(await n('select count(*) as n from persons'), persons, `${why}: every person as they were`);
};

test('the switch on a database whose sample staging made is refused, and nothing is deleted', async () => {
  await stagingSample();
  assert.equal((await db.query('select env from sample_meta.made')).rows[0].env, 'staging');
  await refusedUntouched('staging’s sample');
  // A record from before the environment was kept: never taken for the demo's.
  await db.query('update sample_meta.made set env = null');
  await refusedUntouched('a record that names no environment');
});

test('the demo made under BASE_ENV=staging: one start as the demo without the switch, then the switch retires it; staging starting on it again takes it back', async () => {
  await stagingSample();
  await db.query('update sample_meta.made set env = null'); // made before the environment was kept
  const shared = (await db.query('select id from workspaces')).rows[0].id;
  await refusedUntouched('straight from staging to the switch');
  // One usual start as the demo, without the switch: nothing is remade, the record now names the demo.
  _unlockDemoForTest();
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: '' });
  assert.equal(await seedSample(app, quiet, 8), null, 'the usual start makes nothing');
  assert.equal((await db.query('select env from sample_meta.made')).rows[0].env, 'demo');
  assert.equal((await db.query('select id from workspaces')).rows[0].id, shared, 'the same sample');
  // Staging starting on it again names staging, and the switch is refused again.
  Object.assign(process.env, { BASE_ENV: 'staging' });
  assert.equal(await seedSample(app, quiet, 8), null);
  assert.equal((await db.query('select env from sample_meta.made')).rows[0].env, 'staging');
  await refusedUntouched('staging started on it since');
  // The demo once more, then the switch: it goes.
  _unlockDemoForTest();
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: '' });
  await seedSample(app, quiet, 8);
  switchOn();
  assert.equal(await lockDemo(db), null);
  assert.equal(sharedSampleToRetire().workspaceId, shared);
  assert.equal(await retireSharedSample(db, quiet), true);
  assert.equal(await n('select count(*) as n from workspaces'), 0);
});

test('on staging, on a client’s server and on the demo without the switch nothing changes: no mark, nothing deleted', async () => {
  await sharedDemo();
  const persons = await n('select count(*) as n from persons');
  for (const [env, sandboxes] of [['staging', 'on'], ['production', 'on'], ['demo', '']]) {
    _unlockDemoForTest();
    Object.assign(process.env, { BASE_ENV: env, DEMO_SANDBOXES: sandboxes });
    assert.equal(await lockDemo(db), null, env);
    assert.equal(demoOn(), false, env);
    assert.equal(sharedSampleToRetire(), null, env);
    assert.equal(await retireSharedSample(db, quiet), false, env);
    assert.equal(await marked(), false, `${env}: no mark`);
    assert.equal(await n('select count(*) as n from workspaces'), 1, env);
    assert.equal(await n('select count(*) as n from persons'), persons, env);
    assert.equal(Boolean((await db.query("select to_regclass('public.demo_sandboxes') as t")).rows[0].t), false, `${env}: no demo table`);
  }
  // The demo without the switch still signs a visitor in to the shared sample.
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: '' });
  const door = await app.request('/api/auth/demo');
  assert.equal(door.status, 302);
  assert.equal(new URL(door.headers.get('location'), 'http://x').pathname, '/');
  assert.ok(door.headers.get('set-cookie'));
});

// ── Started as a host starts it: node server/index.js ──
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const freePort = () => new Promise((ok, no) => {
  const s = createServer();
  s.once('error', no);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const CLEARED = ['NODE_TEST_CONTEXT', 'DATABASE_URL', 'RENDER', 'BASE_EMBEDDED_DB', 'BASE_PUBLIC_URL', 'NODE_ENV', 'RENDER_EXTERNAL_URL', 'BASE_PATH', 'BASE_SAMPLE_RESET',
  'BASE_OPEN_SIGNUP', ...DEMO_SETTINGS, ...MORE, ...DEMO_KEYS.flatMap(bothNames)];
const boot = async (settings, during = null) => {
  const port = await freePort();
  const env = { ...process.env };
  for (const k of CLEARED) delete env[k];
  Object.assign(env, { PORT: String(port), BASE_JOBS: 'off', BASE_BRAND: 'base' }, settings);
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((ok) => child.on('exit', (code) => ok(code)));
  const listening = new Promise((ok) => {
    child.stdout.on('data', (d) => { out += d; if (out.includes(`base.win on :${port}`)) ok(true); });
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 240_000);
  try {
    const up = await Promise.race([listening, exited.then(() => false)]);
    if (!up) return { listening: false, code: await exited, out, err };
    const at = `http://127.0.0.1:${port}`;
    const said = during ? await during(at, () => out) : null;
    const health = await (await fetch(`${at}/api/health`)).json();
    child.kill('SIGTERM');
    await exited;
    return { listening: true, health, out, err, during: said };
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
  }
};

test('started as a host starts it: the demo with its shared sample, then switched on, comes up locked with the chooser', { timeout: 600_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-switch-'));
  try {
    const shared = { BASE_ENV: 'demo', BASE_SAMPLE: 'vancouver', BASE_DEMO_EMAIL: DEMO, BASE_DATA: dir };
    // 1. Today's demo: the shared sample is made after the server listens.
    const today = await boot(shared, async (at, out) => {
      for (let i = 0; i < 900 && !/sample: made/.test(out()); i += 1) await new Promise((ok) => { setTimeout(ok, 200); });
      return (await fetch(`${at}/api/auth/demo`, { redirect: 'manual' })).headers.get('location');
    });
    assert.equal(today.listening, true, today.err);
    assert.match(today.out, /sample: made/, today.err);
    assert.ok(!('demo' in today.health));

    // 2. The same database with the switch on: up, locked, the shared sample gone, the chooser answering.
    const on = await boot({ ...shared, DEMO_SANDBOXES: 'on', DEMO_POOL: '0' }, async (at) => {
      const door = await fetch(`${at}/api/auth/demo`, { redirect: 'manual' });
      const choices = await fetch(`${at}/api/demo/choices`);
      return { door: door.status, to: door.headers.get('location'), choices: choices.status };
    });
    assert.equal(on.listening, true, on.err);
    assert.deepEqual(on.health.demo, { sandboxes: true, locked: true, keys: 0, refused: 0, map: 'sample' });
    assert.match(on.out, /the shared sample is gone/);
    assert.equal(on.health.campaignMade, false, 'no campaign left but visitors’ own');
    assert.equal(on.during.door, 302);
    assert.match(on.during.to, /\/try$/);
    assert.equal(on.during.choices, 200);

    // 3. A database holding somebody's campaign is still refused, in one line.
    const dir2 = mkdtempSync(join(tmpdir(), 'demo-switch-other-'));
    try {
      const client = await boot({ BASE_ENV: 'production', NODE_ENV: 'production', BASE_DATA: dir2 }, async (at) => (await fetch(`${at}/api/auth/signup`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Avery Example', email: 'avery@example.org', password: 'a-long-pass-phrase-2026', workspaceName: 'Sample Campaign', jurisdiction: 'bc-municipal' }),
      })).status);
      assert.equal(client.during, 201, client.err);
      const wrong = await boot({ BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', BASE_DATA: dir2 });
      assert.equal(wrong.listening, false);
      assert.equal(wrong.code, 1);
      assert.match(wrong.err, /its database is not the demo’s own: it holds a campaign and was never the demo’s/);
    } finally { rmSync(dir2, { recursive: true, force: true }); }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('started as a host starts it: the switch on staging’s database is refused, and staging still works after', { timeout: 600_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-switch-staging-'));
  try {
    const staging = { BASE_ENV: 'staging', BASE_SAMPLE: 'vancouver', BASE_DEMO_EMAIL: DEMO, BASE_DATA: dir };
    const made = await boot(staging, async (_at, out) => {
      for (let i = 0; i < 900 && !/sample: made/.test(out()); i += 1) await new Promise((ok) => { setTimeout(ok, 200); });
    });
    assert.equal(made.listening, true, made.err);
    assert.match(made.out, /sample: made/, made.err);

    const wrong = await boot({ ...staging, BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', DEMO_POOL: '0' });
    assert.equal(wrong.listening, false, wrong.out);
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /its database is not the demo’s own: it holds a campaign and was never the demo’s/);
    assert.doesNotMatch(wrong.out, /the shared sample is gone/);

    const again = await boot(staging, async (at) => (await fetch(`${at}/api/auth/demo`, { redirect: 'manual' })).status);
    assert.equal(again.listening, true, again.err);
    assert.equal(again.during, 302, 'staging’s sample is still there');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
