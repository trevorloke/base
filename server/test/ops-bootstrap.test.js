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

