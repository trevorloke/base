// First-run setup: the deployment names the campaign (BASE_ORG_NAME);
// the first sign-up makes its workspace; after that sign-up is closed and
// people join by invite, and sign-in says the campaign's own name — a
// rename in Settings → Campaign included. (org.test.js: a deployment that
// names none.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, Client, fromNothing } from './helpers.js';

const tokenOf = (joinUrl) => joinUrl.split('/join/')[1];

before(async () => {
  // Setup before anything exists: from nothing on a database a run before this one used
  // (test:pg --twice; helpers.js fromNothing).
  await fromNothing(await freshDb());
  delete process.env.RESEND_API_KEY;
  delete process.env.BASE_OPEN_SIGNUP; // the real, closed-after-setup behaviour
  process.env.BASE_ORG_NAME = 'Imagine Surrey';
  process.env.BASE_TZ = 'America/Vancouver';
});
after(() => { process.env.BASE_OPEN_SIGNUP = '1'; delete process.env.BASE_ORG_NAME; delete process.env.BASE_TZ; });

let mgr;

test('setup is open before anything exists, and names Imagine Surrey', async () => {
  const r = await new Client().get('/api/auth/setup');
  assert.equal(r.status, 200);
  assert.equal(r.json.open, true);
  assert.equal(r.json.organization, 'Imagine Surrey');
  assert.deepEqual([r.json.org.name, r.json.org.jurisdiction, r.json.org.tz, r.json.org.city, r.json.org.env], ['Imagine Surrey', 'bc-municipal', 'America/Vancouver', 'Surrey', 'local']);
  assert.deepEqual(r.json.org.slates.map((x) => x.code), ['council', 'school_board']);
});

test('the first sign-up needs no campaign name: it sets up Imagine Surrey, BC municipal', async () => {
  mgr = new Client();
  const r = await mgr.post('/api/auth/signup', {
    name: 'Sam Example', email: 'manager@imaginesurrey.example', password: 'surrey-forward-2026',
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.role, 'manager');
  assert.equal(r.json.workspace.name, 'Imagine Surrey');
  assert.equal(r.json.workspace.jurisdiction, 'bc-municipal');
  assert.equal(r.json.workspace.slug, 'imagine-surrey');
  assert.equal(r.json.workspace.settings.tz, 'America/Vancouver', 'the deployment’s time zone is the campaign’s');
  assert.equal(r.json.org.name, 'Imagine Surrey', 'every signed-in answer carries the deployment');
});

test('after setup, sign-up is closed (403) and /setup says so', async () => {
  const setup = await new Client().get('/api/auth/setup');
  assert.equal(setup.json.open, false);
  assert.equal(setup.json.organization, 'Imagine Surrey');
  const r = await new Client().post('/api/auth/signup', {
    name: 'Someone Else', email: 'else@example.org', password: 'another-pass-1', workspaceName: 'Another Campaign',
  });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /already set up for Imagine Surrey/);
  assert.match(r.json.error, /invite/);
  // Nothing was made for them.
  const li = await new Client().post('/api/auth/login', { email: 'else@example.org', password: 'another-pass-1' });
  assert.equal(li.status, 401);
});

test('a second person still gets in by invite', async () => {
  const inv = await mgr.action('member.invite', { email: 'jas@example.org', role: 'volunteer' });
  assert.equal(inv.status, 200);
  const anon = new Client();
  const joined = await anon.post('/api/auth/join', { token: tokenOf(inv.json.joinUrl), name: 'Jas Volunteer', password: 'knock-knock-2026' });
  assert.equal(joined.status, 200);
  assert.equal(joined.json.role, 'volunteer');
  assert.equal(joined.json.workspace.name, 'Imagine Surrey');
  const me = await anon.get('/api/auth/me');
  assert.equal(me.status, 200);
});

test('renamed in Settings → Campaign: sign-in and sign-up say the new name, not BASE_ORG_NAME', async () => {
  const r = await mgr.action('workspace.update', { name: 'Surrey Forward' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(process.env.BASE_ORG_NAME, 'Imagine Surrey', 'the deployment still says the old name');
  const setup = await new Client().get('/api/auth/setup');
  assert.equal(setup.json.open, false);
  assert.equal(setup.json.organization, 'Surrey Forward', 'the sign-in page names the campaign as it is called now');
  const late = await new Client().post('/api/auth/signup', { name: 'Late Comer', email: 'late@example.org', password: 'late-pass-2026' });
  assert.equal(late.status, 403);
  assert.match(late.json.error, /already set up for Surrey Forward/);
  assert.doesNotMatch(late.json.error, /Imagine Surrey/);
});

test('BASE_OPEN_SIGNUP=1 opens sign-up again (tests, local dev)', async () => {
  process.env.BASE_OPEN_SIGNUP = '1';
  try {
    const setup = (await new Client().get('/api/auth/setup')).json;
    assert.equal(setup.open, true);
    assert.equal(setup.organization, 'Imagine Surrey', 'open, it names what a sign-up would set up: the deployment’s name');
    const r = await new Client().signup();
    assert.equal(r.status, 201);
  } finally {
    delete process.env.BASE_OPEN_SIGNUP;
  }
});

// How POST /api/ops/bootstrap takes a campaign's first set-up
// (lib/setup.js bootstrapMode): signed on a ready server the control centre
// made (BOOTSTRAP_FROM=platform and its key), the secret on one the sign-up
// service made, else off; never on the demo. Read from the settings given.
test('bootstrapMode: signed, secret or off; bootstrapOn for either of the first two', async () => {
  const { bootstrapMode, bootstrapOn } = await import('../lib/setup.js');
  const KEY = JSON.parse(readFileSync(new URL('./platform-token-vector.json', import.meta.url), 'utf8')).publicKey;
  const SECRET = 'f3a9c2e1b7d64058a1c3e5f7092b4d6e8f1a3c5e7b9d0f2a';
  const cases = [
    [{}, 'off'],
    [{ BOOTSTRAP_SECRET: SECRET }, 'secret'],
    [{ BOOTSTRAP_SECRET: 'short-secret' }, 'off'],
    [{ BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: KEY }, 'signed'],
    [{ BOOTSTRAP_FROM: ' platform ', BASE_PLATFORM_PUBKEY: KEY }, 'signed'],
    [{ BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: KEY, BOOTSTRAP_SECRET: SECRET }, 'signed'],
    [{ BOOTSTRAP_FROM: 'platform' }, 'off'],
    [{ BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: 'junk' }, 'off'],
    [{ BOOTSTRAP_FROM: 'platform', BOOTSTRAP_SECRET: SECRET }, 'secret'],
    [{ BOOTSTRAP_FROM: 'PLATFORM', BASE_PLATFORM_PUBKEY: KEY }, 'off'],
    [{ BOOTSTRAP_FROM: 'signup', BASE_PLATFORM_PUBKEY: KEY }, 'off'],
    [{ BASE_PLATFORM_PUBKEY: KEY }, 'off'],
  ];
  for (const [env, mode] of cases) {
    assert.equal(bootstrapMode(env), mode, JSON.stringify(env));
    assert.equal(bootstrapOn(env), mode !== 'off', JSON.stringify(env));
  }
  // Never on the demo.
  const was = { BASE_ENV: process.env.BASE_ENV, BASE_DEMO_EMAIL: process.env.BASE_DEMO_EMAIL };
  Object.assign(process.env, { BASE_ENV: 'staging', BASE_DEMO_EMAIL: 'demo@example.org' });
  try {
    assert.equal(bootstrapMode({ BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: KEY }), 'off');
    assert.equal(bootstrapMode({ BOOTSTRAP_SECRET: SECRET }), 'off');
    assert.equal(bootstrapOn({ BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: KEY }), false);
  } finally {
    for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  // Without settings given, this server's own.
  const own = { BOOTSTRAP_FROM: process.env.BOOTSTRAP_FROM, BASE_PLATFORM_PUBKEY: process.env.BASE_PLATFORM_PUBKEY };
  Object.assign(process.env, { BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: KEY });
  try {
    assert.equal(bootstrapMode(), 'signed');
    assert.equal(bootstrapOn(), true);
  } finally {
    for (const [k, v] of Object.entries(own)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
