// Switching the demo to a private sample for every visitor, from the demo as
// it is: a database holding the one shared sample (lib/samplecampaign.js,
// BASE_SAMPLE=vancouver). With DEMO_SANDBOXES=on the start knows that sample
// by what the sample itself wrote (lib/demoguard.js sharedSampleIn) and
// marks the database as the demo's. The shared sample is left in the
// database as it was: nothing is deleted at the start, and no visitor is
// ever shown it or served from it (lib/demogate.js). The chooser works and
// base.win's framed door lands on it. Any other campaign still stops the
// start, and nothing is written. On a client's server, on staging, and on
// the demo without the switch, nothing changes.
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
const { lockDemo, demoOn, demoDatabase, sharedSampleIn, _unlockDemoForTest, DEMO_KEYS } = await import('../lib/demoguard.js');
const { sweep } = await import('../demo/sweep.js');
const { demoSchema } = await import('../demo/schema.js');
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
// What the shared sample holds, to show it is left exactly as it was.
const holds = async (id) => ({
  workspaces: await n('select count(*) as n from workspaces where id = $1', [id]),
  persons: await n('select count(*) as n from persons where workspace_id = $1', [id]),
  members: await n('select count(*) as n from memberships where workspace_id = $1', [id]),
  account: await n('select count(*) as n from users where lower(email) = $1', [DEMO]),
});
// A visitor of today's demo: signed in to the shared sample by its door.
const sharedVisitor = async () => {
  const c = new Browser();
  const door = await c.reqWith('GET', '/api/auth/demo');
  assert.equal(door.status, 302);
  assert.ok(c.cookie, 'signed in to the shared sample');
  assert.equal((await c.reqWith('GET', '/api/auth/me')).status, 200);
  return c;
};
const switchOn = (more = {}) => Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', DEMO_POOL: '0', DEMO_SAMPLE_PEOPLE: '12' }, more);
// Another campaign, made as a first-run sign-up makes one: somebody's work.
const anotherCampaign = async (name = 'Harbour Example Campaign') => {
  const userId = newId();
  await db.query("insert into users (id, email, name, password_hash) values ($1, $2, 'Avery Example', 'none')", [userId, `avery-${userId.slice(0, 8)}@example.org`]);
  return createWorkspace(db, { userId, name, jurisdiction: 'bc-municipal' });
};

test('the demo as it is, switched on: the shared sample is known by its own record, the database is marked, and the sample is left as it was, never shown', async () => {
  const shared = await sharedDemo();
  const before = await holds(shared);
  const old = await sharedVisitor();
  const sessions = await n('select count(*) as n from sessions where workspace_id = $1', [shared]);
  const demoAccount = (await db.query('select id from users where lower(email) = $1', [DEMO])).rows[0].id;
  switchOn({ BASE_FRAME_HOSTS: 'https://base.win' });
  assert.deepEqual(await sharedSampleIn(db), { workspaceId: shared, managerId: demoAccount });

  assert.equal(await lockDemo(db), null, 'the start goes ahead');
  // The demo's own tables, after the lock, as the start makes them (index.js).
  await demoSchema(db);
  assert.equal(demoOn(), true);
  assert.equal(await marked(), true);
  // Nothing was deleted at the start: the shared sample is all there.
  assert.deepEqual(await holds(shared), before);
  assert.equal(await n('select count(*) as n from sessions where workspace_id = $1', [shared]), sessions);
  assert.equal(await n('select count(*) as n from demo_sandboxes where workspace_id = $1', [shared]), 0, 'never put on the list of visitors’ samples');

  // A sign-in to the shared sample from before the switch is never served:
  // the app's calls answer as a sample that ended, and its cookie is taken away.
  const oldCookie = old.cookie;
  for (const path of ['/api/auth/me', '/api/fields']) {
    const r = await app.request(path, { headers: { cookie: oldCookie } });
    assert.equal(r.status, 410, path);
    assert.equal((await r.json()).demoEnded, true, path);
    assert.match(r.headers.get('set-cookie') || '', /=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i, `${path}: the cookie is taken away`);
  }
  const page = await app.request('/site', { headers: { cookie: oldCookie } });
  assert.equal(page.status, 404, 'its website is nobody’s');
  // The old door no longer signs anyone in to it.
  const door = await app.request('/api/auth/demo', { headers: { accept: 'text/html' } });
  assert.equal(door.status, 302);
  assert.equal(new URL(door.headers.get('location'), 'http://x').pathname, '/try');
  assert.equal(door.headers.get('set-cookie'), null);
  // (The page itself is the web build's; here only the headers every answer carries.)
  const chooser = await app.request('/try', { headers: { accept: 'text/html' } });
  assert.match(chooser.headers.get('content-security-policy') || '', /frame-ancestors 'self' https:\/\/base\.win/);
  assert.equal(chooser.headers.get('x-frame-options'), null);

  // The chooser: the choices, then a sample of the visitor's own, never the shared one.
  const choices = await new Browser().reqWith('GET', '/api/demo/choices');
  assert.equal(choices.status, 200, JSON.stringify(choices.json));
  const { c, res, id } = await visitor(db);
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.notEqual(id, shared);
  assert.equal((await c.get('/api/auth/me')).json.workspace.id, id);
  // A browser still holding the old sign-in gets a sample of its own too, and the shared one stays.
  old.cookie = oldCookie;
  const again = await visitor(db, { c: old, ip: '203.0.113.9' });
  assert.equal(again.res.status, 201, JSON.stringify(again.res.json));
  assert.notEqual(again.id, shared);
  assert.equal((await old.get('/api/auth/me')).json.workspace.id, again.id);
  assert.deepEqual(await holds(shared), before);

  // The sweep never looks at it, whatever the time.
  await sweep(db, quiet);
  assert.deepEqual(await holds(shared), before);

  // The next start finds the demo's own database: visitors' samples and the shared sample, left as it is.
  _unlockDemoForTest();
  const state = await demoDatabase(db);
  assert.equal(state.ok, true, state.why);
  assert.equal(state.marked, 'found');
  assert.equal(state.shared.workspaceId, shared);
  assert.equal(await lockDemo(db), null);
  assert.deepEqual(await holds(shared), before);
});

test('a database marked as the demo’s with the shared sample left in it: any other campaign beside it is still refused', async () => {
  const shared = await sharedDemo();
  switchOn();
  assert.equal(await lockDemo(db), null);
  const { res } = await visitor(db);
  assert.equal(res.status, 201);
  // Somebody's campaign appears beside the two.
  await anotherCampaign();
  _unlockDemoForTest();
  const said = await lockDemo(db);
  assert.match(said || '', /its database is not the demo’s own: it holds 2 campaigns that are not a visitor’s sample/);
  assert.equal(demoOn(), false);
  assert.equal(await n('select count(*) as n from workspaces where id = $1', [shared]), 1);
  assert.equal(await n('select count(*) as n from workspaces'), 3, 'every campaign as it was');
});

test('a database marked as the demo’s whose shared sample staging then started: refused, nothing deleted', async () => {
  await sharedDemo();
  switchOn();
  assert.equal(await lockDemo(db), null);
  await db.query("update sample_meta.made set env = 'staging'");
  _unlockDemoForTest();
  const persons = await n('select count(*) as n from persons');
  assert.match(await lockDemo(db) || '', /its database is not the demo’s own: it holds a campaign that is not a visitor’s sample/);
  assert.equal(demoOn(), false);
  assert.equal(await n('select count(*) as n from workspaces'), 1);
  assert.equal(await n('select count(*) as n from persons'), persons);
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
// and change nothing.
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
  assert.equal(await n('select count(*) as n from workspaces'), workspaces, `${why}: every campaign as it was`);
  assert.equal(await n('select count(*) as n from persons'), persons, `${why}: every person as they were`);
};

test('the switch on a database whose sample staging made is refused, and nothing is changed', async () => {
  await stagingSample();
  assert.equal((await db.query('select env from sample_meta.made')).rows[0].env, 'staging');
  await refusedUntouched('staging’s sample');
  // A record from before the environment was kept: never taken for the demo's.
  await db.query('update sample_meta.made set env = null');
  await refusedUntouched('a record that names no environment');
});

test('the demo made under BASE_ENV=staging: one start as the demo without the switch, then the switch keeps it; staging starting on it again takes it back', async () => {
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
  // The demo once more, then the switch: up, and the sample left as it was.
  _unlockDemoForTest();
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: '' });
  await seedSample(app, quiet, 8);
  const before = await holds(shared);
  switchOn();
  assert.equal(await lockDemo(db), null);
  assert.deepEqual(await holds(shared), before);
});

test('on staging, on a client’s server and on the demo without the switch nothing changes: no mark, nothing deleted', async () => {
  await sharedDemo();
  const persons = await n('select count(*) as n from persons');
  for (const [env, sandboxes] of [['staging', 'on'], ['production', 'on'], ['demo', '']]) {
    _unlockDemoForTest();
    Object.assign(process.env, { BASE_ENV: env, DEMO_SANDBOXES: sandboxes });
    assert.equal(await lockDemo(db), null, env);
    assert.equal(demoOn(), false, env);
    assert.equal(await marked(), false, `${env}: no mark`);
    assert.equal(await n('select count(*) as n from workspaces'), 1, env);
    assert.equal(await n('select count(*) as n from persons'), persons, env);
    assert.equal(Boolean((await db.query("select to_regclass('public.demo_sandboxes') as t")).rows[0].t), false, `${env}: no demo table`);
  }
  // The demo without the switch still signs a visitor in to the shared
  // sample, on the desk's who knows whom; staging's door opens the app.
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: '' });
  const door = await app.request('/api/auth/demo');
  assert.equal(door.status, 302);
  assert.equal(new URL(door.headers.get('location'), 'http://x').pathname, '/admin/people/connected');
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
      const door = await fetch(`${at}/api/auth/demo`, { redirect: 'manual' });
      return { to: door.headers.get('location'), cookie: (door.headers.get('set-cookie') || '').split(';')[0] };
    });
    assert.equal(today.listening, true, today.err);
    assert.match(today.out, /sample: made/, today.err);
    assert.ok(!('demo' in today.health));
    assert.ok(today.during.cookie, 'a visitor signed in to the shared sample');

    // 2. The same database with the switch on: up, locked, the shared sample
    // left in the database but never served, the chooser answering.
    const on = await boot({ ...shared, DEMO_SANDBOXES: 'on', DEMO_POOL: '0' }, async (at) => {
      const door = await fetch(`${at}/api/auth/demo`, { redirect: 'manual' });
      const choices = await fetch(`${at}/api/demo/choices`);
      const old = await fetch(`${at}/api/auth/me`, { headers: { cookie: today.during.cookie } });
      return { door: door.status, to: door.headers.get('location'), choices: choices.status, old: old.status };
    });
    assert.equal(on.listening, true, on.err);
    assert.deepEqual(on.health.demo, { sandboxes: true, locked: true, keys: 0, refused: 0, map: 'sample' });
    assert.doesNotMatch(on.out + on.err, /delet|is gone/i, 'nothing is deleted at the start');
    assert.equal(on.health.campaignMade, true, 'the shared sample is still in the database');
    assert.equal(on.during.old, 410, 'the old sign-in to the shared sample is never served');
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
    assert.doesNotMatch(wrong.out + wrong.err, /delet|is gone/i);

    const again = await boot(staging, async (at) => (await fetch(`${at}/api/auth/demo`, { redirect: 'manual' })).status);
    assert.equal(again.listening, true, again.err);
    assert.equal(again.during, 302, 'staging’s sample is still there');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
