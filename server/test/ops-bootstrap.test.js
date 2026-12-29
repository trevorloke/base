// POST /api/ops/bootstrap (routes/bootstrap.js): a new client's first
// campaign, from base.win's sign-up service. Off (404) without
// BOOTSTRAP_SECRET or with one too short to be a secret; 401 for any other
// token; 400 for a body that isn't exactly its shape; once, on an empty
// database (409 after); and a password link that works once, for 7 days.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, fromNothing } from './helpers.js';
import { app } from '../index.js';
import { verifyChain } from '../lib/events.js';
import { describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { settingNames } from '../../shared/old-names.js';
import { JURISDICTIONS } from '../lib/org.js';
import { ADOPTABLE } from '../lib/adopted.js';
import { BOOT_PREFIX, OPS_PREFIX } from '../lib/platformtoken.js';
import { signRequest } from './platform-token-sign.js';

const KEYS = ['BASE_ENV', 'BOOTSTRAP_SECRET', 'BASE_PUBLIC_URL', 'BASE_PATH', 'BASE_BRAND', 'BASE_DEMO_EMAIL', 'BASE_PLATFORM_PUBKEY'];
const kept = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const SECRET = 'f3a9c2e1b7d64058a1c3e5f7092b4d6e8f1a3c5e7b9d0f2a';
let db;
let ipSeq = 0;

const call = async (body, { token = SECRET, raw } = {}) => {
  const res = await app.request('/api/ops/bootstrap', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${(ipSeq += 1) % 250}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: raw ?? JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, json };
};
const post = (path, body) => app.request(path, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${(ipSeq += 1) % 250}` }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') }));

// Exactly what apps/signup-worker sends: empty fields as '' or null.
const BODY = {
  host: 'jane-for-council.base.win',
  plan: 'free',
  template: 'candidate',
  campaign: { name: 'Jane for Council', type: 'candidate', office: 'City council', country: 'Canada', region: 'BC', city: '', election_date: '2027-10-16' },
  admin: { name: 'Jane Example', email: 'Jane@Example.org', phone: '' },
  terms: { version: '2026-12-04', accepted_at: '2026-12-04T18:00:00.000Z' },
};
const without = (path) => {
  const b = structuredClone(BODY);
  const keys = path.split('.');
  let o = b;
  for (const k of keys.slice(0, -1)) o = o[k];
  delete o[keys.at(-1)];
  return b;
};
const tokenOf = (url) => url.match(/#t=([0-9a-f]{64})$/)?.[1];

before(async () => {
  db = await freshDb();
  // An empty database, as a new client's server has, also on a second run
  // over the same one (test:pg --twice).
  await fromNothing(db);
  for (const k of KEYS) delete process.env[k];
  process.env.BASE_BRAND = 'base';
});
after(() => {
  for (const [k, v] of Object.entries(kept)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('off: no BOOTSTRAP_SECRET, or one under 32 characters, answers 404 as if there were no such address', async () => {
  assert.equal((await call(BODY)).status, 404);
  process.env.BOOTSTRAP_SECRET = 'short-secret';
  assert.equal((await call(BODY, { token: 'short-secret' })).status, 404);
  process.env.BOOTSTRAP_SECRET = '   ';
  assert.equal((await call(BODY, { token: '   ' })).status, 404);
  assert.equal((await db.query('select count(*)::int as n from workspaces')).rows[0].n, 0);
});

test('the demo never takes it', async () => {
  process.env.BOOTSTRAP_SECRET = SECRET;
  Object.assign(process.env, { BASE_ENV: 'staging', BASE_DEMO_EMAIL: 'demo@example.org' });
  try {
    assert.equal((await call(BODY)).status, 404);
  } finally { delete process.env.BASE_DEMO_EMAIL; delete process.env.BASE_ENV; }
  assert.equal((await db.query('select count(*)::int as n from workspaces')).rows[0].n, 0);
});

test('any other token: 401, and nothing is made', async () => {
  process.env.BOOTSTRAP_SECRET = SECRET;
  for (const token of [null, 'nope', SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase()]) {
    assert.equal((await call(BODY, { token })).status, 401, String(token));
  }
  const res = await app.request('/api/ops/bootstrap', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Basic ${SECRET}` }, body: JSON.stringify(BODY) });
  assert.equal(res.status, 401);
  assert.equal((await db.query('select count(*)::int as n from workspaces')).rows[0].n, 0);
});

test('a body not exactly its shape: 400, and nothing is made', async () => {
  process.env.BOOTSTRAP_SECRET = SECRET;
  const bad = [
    ['not JSON', null, '{nope'],
    ['null', null, 'null'],
    ['no host', without('host')],
    ['a host that is not a name', { ...BODY, host: 'http://evil.example/x' }],
    ['an unknown plan', { ...BODY, plan: 'gold' }],
    ['an unknown template', { ...BODY, template: 'business', campaign: { ...BODY.campaign, type: 'business' } }],
    ['type and template differ', { ...BODY, campaign: { ...BODY.campaign, type: 'slate' } }],
    ['no campaign name', { ...BODY, campaign: { ...BODY.campaign, name: '  ' } }],
    ['no country', without('campaign.country')],
    ['an impossible date', { ...BODY, campaign: { ...BODY.campaign, election_date: '2027-02-30' } }],
    ['no election date for a candidate', { ...BODY, campaign: { ...BODY.campaign, election_date: '' } }],
    ['a bad email', { ...BODY, admin: { ...BODY.admin, email: 'not-an-email' } }],
    ['a line break in a name', { ...BODY, admin: { ...BODY.admin, name: 'Jane\r\nBcc: x@example.org' } }],
    ['an unknown key', { ...BODY, admin: { ...BODY.admin, role: 'owner' } }],
    ['an unknown top-level key', { ...BODY, password: 'x' }],
    ['no terms', without('terms')],
    ['terms accepted at no time', { ...BODY, terms: { ...BODY.terms, accepted_at: 'yesterday' } }],
  ];
  for (const [why, body, raw] of bad) {
    const r = await call(body, { raw });
    assert.equal(r.status, 400, why);
    assert.ok(r.json?.error, why);
  }
  assert.equal((await db.query('select count(*)::int as n from workspaces')).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from users')).rows[0].n, 0);
});

let link;
test('while the secret is set and no campaign exists, first-run sign-up is closed, so nobody can claim the server first', async () => {
  process.env.BOOTSTRAP_SECRET = SECRET;
  const forced = process.env.BASE_OPEN_SIGNUP;
  delete process.env.BASE_OPEN_SIGNUP; // helpers.js opens it for every test
  try {
    const setup = await (await app.request('/api/auth/setup')).json();
    assert.equal(setup.open, false);
    const health = await (await app.request('/api/health')).json();
    assert.equal(health.setupOpen, false);
    const r = await post('/api/auth/signup', { name: 'Stranger', email: 'stranger@example.org', password: 'a-long-password-1', workspaceName: 'Not theirs' });
    assert.equal(r.status, 403);
    assert.match(r.json.error, /being set up by base\.win/);
    assert.equal((await db.query('select count(*)::int as n from workspaces')).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from users')).rows[0].n, 0);
    // Without the secret, the same empty server is open as before.
    delete process.env.BOOTSTRAP_SECRET;
    assert.equal((await (await app.request('/api/auth/setup')).json()).open, true);
  } finally {
    process.env.BOOTSTRAP_SECRET = SECRET;
    if (forced !== undefined) process.env.BASE_OPEN_SIGNUP = forced;
  }
});

test('the first time: the campaign, its manager with no password, and a sign-in link, well within 30 seconds', async () => {
  process.env.BOOTSTRAP_SECRET = SECRET;
  const t0 = Date.now();
  const r = await call(BODY);
  assert.ok(Date.now() - t0 < 30_000);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(Object.keys(r.json), ['sign_in_url']);
  link = r.json.sign_in_url;
  // No BASE_PUBLIC_URL on this server yet: the host the service named.
  assert.match(link, /^https:\/\/jane-for-council\.base\.win\/reset#t=[0-9a-f]{64}$/);

  const ws = (await db.query('select id, name, jurisdiction, settings from workspaces')).rows;
  assert.equal(ws.length, 1);
  assert.equal(ws[0].name, 'Jane for Council');
  const settings = typeof ws[0].settings === 'string' ? JSON.parse(ws[0].settings) : ws[0].settings;
  assert.deepEqual(settings.signedUp.terms, { version: '2026-12-04', accepted_at: '2026-12-04T18:00:00.000Z' });
  assert.equal(settings.signedUp.plan, 'free');
  assert.equal(settings.signedUp.template, 'candidate');
  assert.equal(settings.signedUp.city, null, 'an empty field is none');

  const user = (await db.query('select id, email, name, password_hash, support from users')).rows;
  assert.equal(user.length, 1);
  assert.equal(user[0].email, 'jane@example.org');
  assert.equal(user[0].password_hash, 'none', 'no password yet');
  assert.equal(user[0].support, false);
  const member = (await db.query('select role from memberships where user_id = $1 and workspace_id = $2', [user[0].id, ws[0].id])).rows[0];
  assert.equal(member.role, 'manager');
  // No password signs in.
  assert.equal((await post('/api/auth/login', { email: 'jane@example.org', password: 'none' })).status, 401);

  // From the parts that exist: the website, the election day on the path to win.
  assert.ok((await db.query('select 1 from site_settings where workspace_id = $1', [ws[0].id])).rows[0], 'the website');
  const day = (await db.query('select election_day from path_to_win where workspace_id = $1', [ws[0].id])).rows[0];
  assert.equal(new Date(day.election_day).toISOString().slice(0, 10), '2027-10-16');
  // On the campaign's log, its chain whole; the token never on it.
  const events = (await db.query('select action, payload from events where workspace_id = $1 order by seq', [ws[0].id])).rows;
  const actions = events.map((e) => e.action);
  for (const a of ['workspace.create', 'workspace.signup', 'pathtowin.save', 'site.seed']) assert.ok(actions.includes(a), a);
  assert.ok(!JSON.stringify(events).includes(tokenOf(link)));
  assert.ok(!JSON.stringify(events).includes(SECRET));
  assert.equal((await verifyChain(db, ws[0].id)).ok, true);

  // Valid for 7 days.
  const row = (await db.query('select expires_at, made_by from password_resets')).rows[0];
  const days = (new Date(row.expires_at) - Date.now()) / 86_400_000;
  assert.ok(days > 6.99 && days <= 7.001, String(days));
});

test('the second time: 409, and nothing more is made', async () => {
  process.env.BOOTSTRAP_SECRET = SECRET;
  const r = await call({ ...BODY, admin: { ...BODY.admin, email: 'other@example.org' } });
  assert.equal(r.status, 409);
  assert.equal((await db.query('select count(*)::int as n from workspaces')).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int as n from users')).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int as n from password_resets')).rows[0].n, 1);
});

test('the link: run out after its 7 days; works once within them, and signs the manager in', async () => {
  const token = tokenOf(link);
  assert.ok(token);
  // Past its end: refused.
  await db.query("update password_resets set expires_at = now() - interval '1 minute'");
  assert.equal((await post('/api/auth/reset/check', { token })).status, 404);
  assert.equal((await post('/api/auth/reset', { token, password: 'a-new-password-2027' })).status, 404);
  await db.query("update password_resets set expires_at = now() + interval '7 days'");

  const check = await post('/api/auth/reset/check', { token });
  assert.equal(check.status, 200);
  assert.equal(check.json.email, 'jane@example.org');
  const used = await post('/api/auth/reset', { token, password: 'a-new-password-2027' });
  assert.equal(used.status, 200, JSON.stringify(used.json));
  assert.equal(used.json.role, 'manager');
  // Once only.
  assert.equal((await post('/api/auth/reset', { token, password: 'another-password-2027' })).status, 404);
  // The password chosen signs in.
  assert.equal((await post('/api/auth/login', { email: 'jane@example.org', password: 'a-new-password-2027' })).status, 200);
});


// ── v2, signed by base.win: a ready server ──
// base.win's control centre made this server ahead of time
// (BOOTSTRAP_FROM=platform, its key in BASE_PLATFORM_PUBKEY) with no address,
// place or time zone, and sends one call signed for this server's own
// address, this call and its exact bytes (lib/platformtoken.js,
// X-Base-Token). The server keeps the place in its own database and takes it
// at once (lib/adopted.js), then makes what v1 makes. The tests above are
// v1's, as they were.
const PV = JSON.parse(readFileSync(new URL('./platform-token-vector.json', import.meta.url), 'utf8'));
const OWN = 'https://base-win-example.onrender.com';
// The body as the control centre sends it: the vector's, a B.C. candidate.
const B2 = JSON.parse(PV.cases.find((c) => c.name === 'boot').body);
const V2_KEYS = ['BOOTSTRAP_FROM', 'BASE_OWN_URL', 'RENDER_EXTERNAL_URL', 'BASE_OPEN_SIGNUP', ...ADOPTABLE.flatMap((n) => settingNames(n))];
const keptV2 = Object.fromEntries(V2_KEYS.map((k) => [k, process.env[k]]));
let v2Seq = 0;
const nextIp = () => `192.0.2.${(v2Seq += 1) % 250}`;
// Signed for this server, this call and these exact bytes.
const sign2 = (raw, over = {}) => signRequest({ signingKey: PV.signingKey, prefix: BOOT_PREFIX, aud: OWN, method: 'POST', path: '/api/ops/bootstrap', body: raw, ...over }).token;
const send2 = async (raw, token, { path = '/api/ops/bootstrap', ip = nextIp(), headers = {} } = {}) => {
  const res = await app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(token === undefined ? {} : { 'x-base-token': token }), ...headers },
    body: raw,
  });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, json };
};
const call2 = (body) => { const raw = JSON.stringify(body); return send2(raw, sign2(raw)); };
const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;
const healthAtOwn = async () => (await app.request(`${OWN}/api/health`)).json();
const parsed = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const stepsOf = async (requestId) => parsed((await db.query('select steps from bootstrap_runs where request_id = $1', [requestId])).rows[0].steps);
const nonceOf = (token) => JSON.parse(Buffer.from(token.split('.')[2], 'base64url').toString('utf8')).nonce;
const nothingMade = async (why) => {
  for (const t of ['workspaces', 'users', 'server_settings', 'bootstrap_runs', 'password_resets']) assert.equal(await count(t), 0, `${why}: ${t}`);
  for (const k of ADOPTABLE) assert.equal(process.env[k], undefined, `${why}: ${k}`);
};
// The campaign's log, as how many entries each action wrote.
const actionCounts = async (workspaceId) => Object.fromEntries((await db.query(
  'select action, count(*)::int as n from events where workspace_id = $1 group by action order by action', [workspaceId],
)).rows.map((r) => [r.action, r.n]));

describe('v2, signed by base.win: a ready server', () => {
  before(async () => {
    // An empty server, as a ready one is: no campaign, no address, no place.
    await fromNothing(db);
    for (const k of [...KEYS, ...V2_KEYS]) delete process.env[k];
    Object.assign(process.env, { BASE_BRAND: 'base', BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: PV.publicKey, BASE_OWN_URL: OWN });
  });
  after(() => {
    for (const [k, v] of Object.entries(keptV2)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });

  test('off: without BOOTSTRAP_FROM=platform, without the key, or on the demo, a signed call is 404, never v1, and nothing is made', async () => {
    const raw = JSON.stringify(B2);
    try {
      delete process.env.BOOTSTRAP_FROM;
      assert.equal((await send2(raw, sign2(raw))).status, 404, 'no BOOTSTRAP_FROM');
      process.env.BOOTSTRAP_SECRET = SECRET;
      assert.equal((await send2(raw, sign2(raw))).status, 404, 'a server the sign-up service made: the header is never v1');
      assert.equal((await send2(raw, sign2(raw), { headers: { authorization: `Bearer ${SECRET}` } })).status, 404, 'not even with the secret beside it');
      delete process.env.BOOTSTRAP_SECRET;
      process.env.BOOTSTRAP_FROM = 'platform';
      delete process.env.BASE_PLATFORM_PUBKEY;
      assert.equal((await send2(raw, sign2(raw))).status, 404, 'no key');
      process.env.BASE_PLATFORM_PUBKEY = PV.publicKey;
      Object.assign(process.env, { BASE_ENV: 'staging', BASE_DEMO_EMAIL: 'demo@example.org' });
      assert.equal((await send2(raw, sign2(raw))).status, 404, 'the demo');
    } finally {
      for (const k of ['BASE_ENV', 'BASE_DEMO_EMAIL', 'BOOTSTRAP_SECRET']) delete process.env[k];
      Object.assign(process.env, { BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: PV.publicKey });
    }
    await nothingMade('off');
    assert.equal(await count('platform_nonces'), 0, 'no token looked at');
  });

  test('health at its own address: bootstrap signed, nothing taken, no campaign; first-run sign-up closed, so nobody claims it first', async () => {
    const h = await healthAtOwn();
    assert.equal(h.ownOrigin, OWN);
    assert.equal(h.bootstrap, 'signed');
    assert.deepEqual(h.adopted, []);
    assert.equal(h.campaignMade, false);
    assert.equal(h.setupOpen, false);
    assert.equal(h.address, null);
    // Asked anywhere else, neither is said.
    for (const at of ['', 'https://jane-for-council.base.win']) {
      const other = await (await app.request(`${at}/api/health`)).json();
      assert.ok(!('bootstrap' in other) && !('adopted' in other), at || 'no address');
    }
    assert.equal((await (await app.request('/api/auth/setup')).json()).open, false);
    const r = await post('/api/auth/signup', { name: 'Stranger', email: 'stranger@example.org', password: 'a-long-password-1', workspaceName: 'Not theirs' });
    assert.equal(r.status, 403);
    await nothingMade('closed');
  });

  test('only a Bearer, v1\'s way: 404, even with the right secret on the server', async () => {
    const raw = JSON.stringify(B2);
    assert.equal((await call(BODY)).status, 404, 'no secret');
    // The signed token where it never goes.
    assert.equal((await send2(raw, undefined, { headers: { authorization: `Bearer ${sign2(raw)}` } })).status, 404);
    process.env.BOOTSTRAP_SECRET = SECRET;
    try {
      assert.equal((await call(BODY)).status, 404, 'the right secret, on a ready server');
      assert.equal((await send2(raw, undefined, { headers: { authorization: `Bearer ${sign2(raw)}` } })).status, 404);
    } finally { delete process.env.BOOTSTRAP_SECRET; }
    await nothingMade('bearer');
  });

  test('not signed by base.win for this server, this call and these bytes: 401, and nothing is made or kept', async () => {
    const raw = JSON.stringify(B2);
    const bad = [
      ['an empty header', ''],
      ['not a token', 'nope'],
      ['another key', sign2(raw, { signingKey: 'test-only-OTHER-signing-key-fedcba9876543210' })],
      ['another server', sign2(raw, { aud: 'https://base-win-other.onrender.com' })],
      ['another path', sign2(raw, { path: '/api/ops/bootstrap/again' })],
      ['a query it was not sent with', sign2(raw, { query: 'v=2' })],
      ['another method', sign2(raw, { method: 'PUT' })],
      ['the control centre\'s other kind of call', sign2(raw, { prefix: OPS_PREFIX })],
      ['run out', sign2(raw, { nowMs: Date.now() - 120_000 })],
      ['not yet', sign2(raw, { nowMs: Date.now() + 120_000 })],
      ['the vector\'s own, long past', PV.cases[0].token],
    ];
    for (const [why, token] of bad) {
      const r = await send2(raw, token);
      assert.equal(r.status, 401, why);
      assert.deepEqual(r.json, { error: 'not signed by base.win' }, why);
    }
    // The body changed after signing: one letter, the same JSON laid out
    // again, one space more.
    const token = sign2(raw);
    for (const changed of [raw.replace('Squamish', 'Squamisk'), JSON.stringify(B2, null, 1), `${raw} `]) {
      assert.equal((await send2(changed, token)).status, 401, changed.slice(0, 40));
    }
    // Sent with a query it was not signed with.
    assert.equal((await send2(raw, sign2(raw), { path: '/api/ops/bootstrap?v=2' })).status, 401);
    await nothingMade('not signed');
    assert.equal(await count('platform_nonces'), 0, 'a token not signed for this call is never kept');
  });

  test('not signed, 20 times from one address in 15 minutes: then 429', async () => {
    const raw = JSON.stringify(B2);
    const ip = '203.0.113.77';
    for (let i = 0; i < 20; i += 1) assert.equal((await send2(raw, 'nope', { ip })).status, 401, String(i));
    assert.equal((await send2(raw, 'nope', { ip })).status, 429);
    assert.equal((await send2(raw, sign2(raw, { aud: 'https://base-win-other.onrender.com' }), { ip })).status, 429);
    await nothingMade('limited');
  });

  test('a body over 16 KB: 413, and nothing is made', async () => {
    const big = JSON.stringify({ ...B2, campaign: { ...B2.campaign, office: 'x'.repeat(17 * 1024) } });
    assert.equal((await send2(big, sign2(big))).status, 413);
    await nothingMade('too large');
  });

  test('signed, but not exactly v2\'s shape: 400, and nothing is made', async () => {
    const at = (path, value) => {
      const b = structuredClone(B2);
      const keys = path.split('.');
      let o = b;
      for (const k of keys.slice(0, -1)) o = o[k];
      if (value === undefined) delete o[keys.at(-1)]; else o[keys.at(-1)] = value;
      return b;
    };
    const bad = [
      ['an unknown jurisdiction', at('place.jurisdiction', 'us-federal'), /^place\.jurisdiction: /],
      // The rules for an organization with no election, before this server knows them.
      ...(JURISDICTIONS.includes('none') ? [] : [['rules this server does not know yet', at('place.jurisdiction', 'none'), /^place\.jurisdiction: /]]),
      ['v1\'s body', BODY],
      ['v is not 2', at('v', 1)],
      ['no request_id', at('request_id', undefined)],
      ['a short request_id', at('request_id', 'abc')],
      ['a request_id with a dot', at('request_id', 'abcd.efgh')],
      ['a plan not sold here', at('plan', 'starter')],
      ['an unknown kind', at('kind', 'business')],
      ['a host that is not a base.win name', at('host', 'jane.example.org')],
      ['a host that is not the public address', at('host', 'jane-for-mayor.base.win'), /^host: /],
      ['no election day for a candidate', at('campaign.election_date', null), /^campaign\.election_date: /],
      ['an election day for an organization', at('kind', 'organization'), /^campaign\.election_date: /],
      ['an impossible date', at('campaign.election_date', '2027-02-30')],
      ['a country as a word', at('campaign.country', 'Canada')],
      ['a line break in a name', at('admin.name', 'Jane\r\nBcc: x@example.org')],
      ['a name too long', at('campaign.name', 'x'.repeat(121))],
      ['a bad email', at('admin.email', 'not-an-email')],
      ['an unknown time zone', at('place.tz', 'Mars/Olympus'), /^place\.tz: /],
      ['a province that is not one', at('place.province', 'WA'), /^place\.province: /],
      ['a public address not on base.win', at('place.public_url', 'https://jane-for-council.example.org'), /^place\.public_url: /],
      ['a public address over http', at('place.public_url', 'http://jane-for-council.base.win')],
      ['four first uses', at('first_use', ['people', 'website', 'events', 'email'])],
      ['an unknown first use', at('first_use', ['canvassing'])],
      ['an unknown key', at('admin.role', 'owner')],
      ['an unknown top-level key', at('password', 'x')],
      ['no place', at('place', undefined)],
      ['no terms', at('terms', undefined)],
    ];
    for (const [why, body, error] of bad) {
      const r = await call2(body);
      assert.equal(r.status, 400, why);
      assert.ok(r.json?.error, why);
      if (error) assert.match(r.json.error, error, why);
    }
    for (const raw of ['{nope', 'null', '[]', Buffer.from([0xff, 0xfe, 0x7b, 0x7d])]) {
      assert.equal((await send2(raw, sign2(raw))).status, 400, String(raw));
    }
    await nothingMade('400');
  });

  let first;
  let latest;
  let logged;
  test('the first time: the place kept and taken at once, the campaign in its time zone and rules, and a link on its public address', async () => {
    const raw = JSON.stringify(B2);
    const token = sign2(raw);
    const t0 = Date.now();
    const r = await send2(raw, token);
    assert.ok(Date.now() - t0 < 30_000);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(Object.keys(r.json), ['ok', 'request_id', 'resumed', 'workspace_id', 'link', 'sign_in_url']);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.request_id, B2.request_id);
    assert.equal(r.json.resumed, false);
    assert.deepEqual(Object.keys(r.json.link), ['token', 'expires_at']);
    assert.match(r.json.link.token, /^[0-9a-f]{64}$/);
    const days = (new Date(r.json.link.expires_at) - Date.now()) / 86_400_000;
    assert.ok(days > 6.99 && days <= 7.001, String(days));
    // On the public address just taken, with no restart.
    assert.equal(r.json.sign_in_url, `https://jane-for-council.base.win/reset#t=${r.json.link.token}`);
    first = { raw, token, ...r.json };
    latest = r.json;

    // Kept in this server's own database, and taken into this process.
    const kept = {
      BASE_CITY: 'Squamish', BASE_JURISDICTION: 'bc-municipal', BASE_ORG_NAME: 'Jane for Council — Squamish',
      BASE_PROVINCE: 'BC', BASE_PUBLIC_URL: 'https://jane-for-council.base.win', BASE_TZ: 'America/Vancouver',
    };
    for (const [k, v] of Object.entries(kept)) assert.equal(process.env[k], v, k);
    const saved = (await db.query('select setting, value, request_id from server_settings order by setting')).rows;
    assert.deepEqual(Object.fromEntries(saved.map((s) => [s.setting, s.value])), kept);
    assert.ok(saved.every((s) => s.request_id === B2.request_id));

    // The campaign: a B.C. candidate's, in its time zone and rules.
    const ws = (await db.query('select id, name, jurisdiction, settings from workspaces')).rows;
    assert.equal(ws.length, 1);
    assert.equal(ws[0].id, r.json.workspace_id);
    assert.equal(ws[0].name, 'Jane for Council — Squamish');
    assert.equal(ws[0].jurisdiction, 'bc-municipal');
    const settings = parsed(ws[0].settings);
    assert.equal(settings.tz, 'America/Vancouver');
    assert.deepEqual(settings.signedUp, {
      via: 'base.win/start', host: 'jane-for-council.base.win', plan: 'free', template: 'candidate', kind: 'candidate',
      office: 'City council', country: 'CA', region: 'BC', city: 'Squamish', election_date: '2027-10-16',
      terms: { version: '2026-12-04', accepted_at: '2026-12-04T18:00:00.000Z' }, first_use: ['people', 'website'], request_id: B2.request_id,
    });
    // The manager, with no password yet.
    const user = (await db.query('select id, email, name, password_hash, support from users')).rows;
    assert.equal(user.length, 1);
    assert.deepEqual([user[0].email, user[0].name, user[0].password_hash, user[0].support], ['jane@example.org', 'Jane Example', 'none', false]);
    assert.equal((await db.query('select role from memberships where user_id = $1 and workspace_id = $2', [user[0].id, ws[0].id])).rows[0].role, 'manager');
    // The website and the election day on the path to win, as v1 makes them.
    assert.ok((await db.query('select 1 from site_settings where workspace_id = $1', [ws[0].id])).rows[0], 'the website');
    const day = (await db.query('select election_day from path_to_win where workspace_id = $1', [ws[0].id])).rows[0];
    assert.equal(new Date(day.election_day).toISOString().slice(0, 10), '2027-10-16');
    // On the campaign's log, the campaign made once, its chain whole; the
    // link and the token never on it.
    const events = (await db.query('select action, entity_type, op, payload from events where workspace_id = $1 order by seq', [ws[0].id])).rows;
    logged = await actionCounts(ws[0].id);
    for (const a of ['workspace.create', 'workspace.signup', 'pathtowin.save', 'site.seed']) assert.ok(logged[a] > 0, a);
    assert.equal(events.filter((e) => e.entity_type === 'workspace' && e.op === 'create').length, 1);
    assert.equal(logged['workspace.signup'], 1);
    assert.ok(!JSON.stringify(events).includes(r.json.link.token));
    assert.ok(!JSON.stringify(events).includes(token.split('.')[3]));
    assert.equal((await verifyChain(db, ws[0].id)).ok, true);
    // Each step marked done, and the set-up finished.
    assert.deepEqual(Object.keys(await stepsOf(B2.request_id)).sort(), ['created', 'link', 'pathtowin', 'settings', 'signup', 'site', 'workspace']);
    assert.deepEqual((await stepsOf(B2.request_id)).workspace, { workspace_id: ws[0].id, user_id: user[0].id });
    assert.ok((await db.query('select finished_at from bootstrap_runs where request_id = $1', [B2.request_id])).rows[0].finished_at);
    // The token's nonce kept: it works once.
    assert.deepEqual((await db.query('select kind from platform_nonces where nonce = $1', [nonceOf(token)])).rows, [{ kind: 'boot' }]);

    // Health at its own address: the campaign made, the names taken (never a value).
    const h = await healthAtOwn();
    assert.equal(h.campaignMade, true);
    assert.equal(h.bootstrap, 'signed');
    assert.deepEqual(h.adopted, [...ADOPTABLE]);
    assert.equal(h.setupOpen, false);
    assert.equal(h.address, 'https://jane-for-council.base.win');
  });

  test('the same token again: 401 (a token works once), and nothing more is made', async () => {
    const links = await count('password_resets');
    const r = await send2(first.raw, first.token);
    assert.equal(r.status, 401);
    assert.deepEqual(r.json, { error: 'not signed by base.win' });
    assert.equal(await count('password_resets'), links);
  });

  test('the same request_id again, newly signed: it carries on, makes nothing twice, and the link before stops working', async () => {
    // As often as it is sent: each time a new link, and only that one works.
    for (let i = 0; i < 4; i += 1) {
      const before = latest;
      const r = await call2(B2);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.resumed, true);
      assert.equal(r.json.request_id, B2.request_id);
      assert.equal(r.json.workspace_id, first.workspace_id);
      assert.notEqual(r.json.link.token, before.link.token);
      assert.equal(r.json.sign_in_url, `https://jane-for-council.base.win/reset#t=${r.json.link.token}`);
      assert.equal((await post('/api/auth/reset/check', { token: before.link.token })).status, 404, 'the link before');
      latest = r.json;
    }
    const check = await post('/api/auth/reset/check', { token: latest.link.token });
    assert.equal(check.status, 200);
    assert.equal(check.json.email, 'jane@example.org');
    assert.equal((await db.query('select count(*)::int as n from password_resets where used_at is null and expires_at > now()')).rows[0].n, 1, 'one link works');
    assert.equal(await count('workspaces'), 1);
    assert.equal(await count('users'), 1);
    assert.deepEqual(await actionCounts(first.workspace_id), logged, 'nothing on the log twice');

    // Stopped part-way, as if the process ended there: only what is not
    // marked done is done again.
    await db.query("update bootstrap_runs set steps = steps - 'signup' - 'link' where request_id = $1", [B2.request_id]);
    const r = await call2(B2);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.resumed, true);
    assert.deepEqual(await actionCounts(first.workspace_id), { ...logged, 'workspace.signup': logged['workspace.signup'] + 1 }, 'only the step not marked, done again');
    assert.deepEqual(Object.keys(await stepsOf(B2.request_id)).sort(), ['created', 'link', 'pathtowin', 'settings', 'signup', 'site', 'workspace']);
    assert.equal((await verifyChain(db, first.workspace_id)).ok, true);
    latest = r.json;
  });

  test('a different request_id: 409, and nothing changes', async () => {
    const savedBefore = (await db.query('select setting, value, request_id from server_settings order by setting')).rows;
    const r = await call2({ ...B2, request_id: 'another-sign-up-0002', admin: { ...B2.admin, email: 'someone@example.org' } });
    assert.equal(r.status, 409);
    assert.deepEqual(r.json, { error: 'this server already has its campaign' });
    // Another place too: nothing kept, nothing taken.
    const elsewhere = { ...B2, request_id: 'another-sign-up-0003', host: 'someone-else.base.win', place: { ...B2.place, public_url: 'https://someone-else.base.win', tz: 'America/Toronto' } };
    assert.equal((await call2(elsewhere)).status, 409);
    assert.deepEqual((await db.query('select setting, value, request_id from server_settings order by setting')).rows, savedBefore);
    assert.equal(process.env.BASE_TZ, 'America/Vancouver');
    assert.equal(process.env.BASE_PUBLIC_URL, 'https://jane-for-council.base.win');
    assert.equal(await count('users'), 1);
    assert.equal(await count('bootstrap_runs'), 1);
    assert.equal((await post('/api/auth/reset/check', { token: latest.link.token })).status, 200, 'the link given still works');
  });

  test('once the first manager has chosen a password, the same call again is 409, and their password stands', async () => {
    const used = await post('/api/auth/reset', { token: latest.link.token, password: 'a-new-password-2027' });
    assert.equal(used.status, 200, JSON.stringify(used.json));
    assert.equal(used.json.role, 'manager');
    const links = await count('password_resets');
    const r = await call2(B2);
    assert.equal(r.status, 409);
    assert.deepEqual(r.json, { error: 'the first manager has already set a password' });
    assert.equal(await count('password_resets'), links, 'no new link');
    // Even with its steps' marks gone, nothing is done again: the log as it was.
    const log = await actionCounts(first.workspace_id);
    await db.query("update bootstrap_runs set steps = steps - 'signup' - 'link' where request_id = $1", [B2.request_id]);
    assert.equal((await call2(B2)).status, 409);
    assert.equal(await count('password_resets'), links);
    assert.deepEqual(await actionCounts(first.workspace_id), log);
    assert.equal((await post('/api/auth/login', { email: 'jane@example.org', password: 'a-new-password-2027' })).status, 200);
  });

  test('a ward seat: the set-up says where the map starts, and the new campaign\'s map is one ward', async () => {
    await fromNothing(db);
    for (const k of ADOPTABLE.flatMap((n) => settingNames(n))) delete process.env[k];
    const body = {
      v: 2, request_id: 'c2lnbnVwLXRlc3QtMDk', host: 'ward-three.base.win', plan: 'free', kind: 'candidate',
      campaign: { name: 'Larkspur for Ward 3', office: 'City council, Ward 3', country: 'CA', region: 'BC', city: 'Riverton', election_date: '2030-10-19' },
      admin: { name: 'Avery Example', email: 'avery@example.org', phone: null },
      terms: { version: '2026-12-04', accepted_at: '2026-12-10T09:30:00-08:00' },
      place: { tz: 'America/Vancouver', province: 'BC', city: 'Riverton', jurisdiction: 'bc-municipal', public_url: 'https://ward-three.base.win', map_scope: 'ward' },
    };
    const bad = await call2({ ...body, place: { ...body.place, map_scope: 'province' } });
    assert.equal(bad.status, 400, 'only a ward is said at sign-up');
    const r = await call2(body);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const ws = (await db.query('select id from workspaces')).rows;
    assert.equal(ws.length, 1);
    assert.deepEqual((await db.query('select workspace_id, scope, lit_percent from map_scopes')).rows, [{ workspace_id: ws[0].id, scope: 'ward', lit_percent: 0 }]);
    // Sent again (HQ never heard): the same campaign, the same map.
    const again = await call2(body);
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal((await db.query('select count(*)::int as n from map_scopes')).rows[0].n, 1);
  });

  test('another ready server: a fundraising organization in Ontario, no election day; its time zone and rules are the server\'s, and Render\'s own city wins', async () => {
    await fromNothing(db);
    for (const k of ADOPTABLE.flatMap((n) => settingNames(n))) delete process.env[k];
    process.env.BASE_CITY = 'Kanata'; // Render's own
    // The rules for an organization with no election once this server knows them, else federal.
    const where = JURISDICTIONS.includes('none') ? 'none' : 'federal';
    const body = {
      v: 2, request_id: 'c2lnbnVwLXRlc3QtMDI', host: 'riverton-forward.base.win', plan: 'free', kind: 'fundraising',
      campaign: { name: 'Riverton Forward', office: null, country: 'CA', region: 'ON', city: 'Ottawa', election_date: null },
      admin: { name: 'Sam Example', email: 'Sam@Example.org', phone: null },
      terms: { version: '2026-12-04', accepted_at: '2026-12-10T09:30:00-05:00' },
      place: { tz: 'America/Toronto', province: 'ON', city: 'Ottawa', jurisdiction: where, public_url: 'https://riverton-forward.base.win' },
    };
    const r = await call2(body);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.resumed, false);
    assert.equal(r.json.sign_in_url, `https://riverton-forward.base.win/reset#t=${r.json.link.token}`);
    const ws = (await db.query('select id, jurisdiction, settings from workspaces')).rows;
    assert.equal(ws.length, 1);
    assert.equal(ws[0].jurisdiction, where);
    const settings = parsed(ws[0].settings);
    assert.equal(settings.tz, 'America/Toronto');
    assert.equal(settings.signedUp.kind, 'fundraising');
    assert.equal(settings.signedUp.template, 'organization', 'where v1 needs a template, an organization');
    assert.deepEqual(settings.signedUp.first_use, []);
    assert.equal(settings.signedUp.election_date, null);
    assert.equal((await db.query('select email from users')).rows[0].email, 'sam@example.org');
    assert.equal((await actionCounts(ws[0].id))['pathtowin.save'], undefined, 'no election day');
    assert.ok(!('pathtowin' in (await stepsOf(body.request_id))));
    assert.equal(process.env.BASE_TZ, 'America/Toronto');
    assert.equal(process.env.BASE_JURISDICTION, where);
    assert.equal(process.env.BASE_CITY, 'Kanata', 'Render\'s own');
    const h = await healthAtOwn();
    assert.equal(h.campaignMade, true);
    assert.deepEqual(h.adopted, ADOPTABLE.filter((n) => n !== 'BASE_CITY'));
  });

  test('the same call twice at once (a retry while the first still runs): one campaign, each step once, and one link that works', async () => {
    await fromNothing(db);
    for (const k of ADOPTABLE.flatMap((n) => settingNames(n))) delete process.env[k];
    const [a, b] = await Promise.all([call2(B2), call2(B2)]);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.deepEqual([a.json.resumed, b.json.resumed].sort(), [false, true]);
    assert.equal(a.json.workspace_id, b.json.workspace_id);
    assert.equal(await count('workspaces'), 1);
    assert.equal(await count('users'), 1);
    assert.deepEqual(await actionCounts(a.json.workspace_id), logged, 'the log as when it is sent once');
    assert.equal((await verifyChain(db, a.json.workspace_id)).ok, true);
    const works = [];
    for (const r of [a, b]) works.push((await post('/api/auth/reset/check', { token: r.json.link.token })).status === 200);
    assert.deepEqual(works.sort(), [false, true], 'the link made last');
  });

  test('two sign-ups sent to one ready server at once: one gets it, the other is 409, and nothing of the other is kept', async () => {
    await fromNothing(db);
    for (const k of ADOPTABLE.flatMap((n) => settingNames(n))) delete process.env[k];
    const other = {
      ...B2, request_id: 'another-sign-up-0009', host: 'someone-else.base.win', campaign: { ...B2.campaign, name: 'Someone Else' },
      admin: { ...B2.admin, email: 'someone@example.org' }, place: { ...B2.place, tz: 'America/Toronto', public_url: 'https://someone-else.base.win' },
    };
    const [a, b] = await Promise.all([call2(B2), call2(other)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], JSON.stringify([a.json, b.json]));
    const [won, lost] = a.status === 200 ? [B2, other] : [other, B2];
    const refused = a.status === 200 ? b : a;
    assert.ok(['this server already has its campaign', 'this server is already being set up for another sign-up'].includes(refused.json.error), refused.json.error);
    assert.deepEqual((await db.query('select request_id from bootstrap_runs')).rows.map((r) => r.request_id), [won.request_id]);
    assert.deepEqual((await db.query('select distinct request_id from server_settings')).rows.map((r) => r.request_id), [won.request_id]);
    assert.deepEqual((await db.query('select email from users')).rows.map((r) => r.email), [won.admin.email]);
    assert.deepEqual((await db.query('select name from workspaces')).rows.map((r) => r.name), [won.campaign.name]);
    assert.equal(process.env.BASE_PUBLIC_URL, won.place.public_url);
    assert.equal(process.env.BASE_TZ, won.place.tz);
    // The one refused, sent again later: still 409, and the one that won is untouched.
    assert.equal((await call2(lost)).status, 409);
    assert.equal(process.env.BASE_PUBLIC_URL, won.place.public_url);
    // A set-up begun but stopped before its campaign was made is still that sign-up's alone.
    await fromNothing(db);
    await db.query("insert into bootstrap_runs (request_id, steps) values ('begun-and-stopped-01', '{\"settings\":true}'::jsonb)");
    const r = await call2(B2);
    assert.equal(r.status, 409);
    assert.deepEqual(r.json, { error: 'this server is already being set up for another sign-up' });
    assert.equal(await count('workspaces'), 0);
    assert.equal(await count('users'), 0);
  });
});
