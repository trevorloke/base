// base.win support's entry from the control centre (POST /api/auth/operator,
// lib/entry.js, ext/operator): a signed one-minute token, at this server's
// own origin only, once; the account it lands on and never takes over; a
// sign-in only on a visit a manager approved (support-visits.test.js has
// the visits' own rules), ending when the visit does or the key goes; what
// it may not do; every event it writes tagged; and sign-up closed on a
// fresh server that holds the key.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { freshDb, Client } from './helpers.js';
import { app } from '../index.js';
import { verifyChain } from '../lib/events.js';
import { bootstrap } from '../db/schema.js';
import { signEntry } from './entry-sign.js';

const V = JSON.parse(readFileSync(new URL('./entry-vector.json', import.meta.url), 'utf8'));
const OWN = 'http://127.0.0.1:5620';
const OP = { id: '7b1f3c2e-0000-4000-8000-000000000001', email: 'owner@example.org' };
const KEYS = ['BASE_PLATFORM_PUBKEY', 'BASE_OWN_URL', 'RENDER_EXTERNAL_URL', 'BASE_ENV', 'BASE_OPEN_SIGNUP',
  'BASE_DEMO_EMAIL', 'BASE_ORG_NAME', 'BASE_PUBLIC_URL'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

let db;
let ipSeq = 0;
const nonce = () => randomBytes(16).toString('base64url');
const inst = async () => (await db.query('select instance from platform_identity')).rows[0].instance;
const mint = async (over = {}, opOver = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return signEntry(V.signingKey, {
    v: 1, kid: V.kid, aud: OWN, env: process.env.BASE_ENV, inst: await inst(), iat: now, exp: now + 60,
    nonce: nonce(), op: { ...OP, stepUpAt: now - 60, ...opOver }, go: '/desk', invite: null, ...over,
  });
};
// The Enter page's request: from this origin, JSON, its own address.
const post = (token, { origin = OWN, env, reason } = {}) => app.request('/api/auth/operator', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin, 'x-forwarded-for': `198.51.100.${(ipSeq += 1) % 250}` },
  body: JSON.stringify(reason === undefined ? { token } : { token, reason }),
}, env);
const entry = async (token, opts) => {
  const res = await post(token, opts);
  const json = await res.json().catch(() => null);
  const set = res.headers.get('set-cookie') || '';
  return { status: res.status, json, set, cookie: set.split(';')[0] };
};
const as = (cookie) => {
  const c = new Client();
  c.cookie = cookie;
  return c;
};
const sessions = async () => Number((await db.query('select count(*)::int as n from sessions where entry is not null')).rows[0].n);
const wsId = async () => (await db.query('select id from workspaces order by created_at limit 1')).rows[0].id;
const setSettings = async (patch) => db.query(
  `update workspaces set settings = settings || $2::jsonb where id = $1`, [await wsId(), JSON.stringify(patch)],
);

// A database with nothing in it, as on a new server. Over the Postgres wire
// (npm run test:pg) a file has one database: it is emptied and made again.
const fresh = async () => {
  db = await freshDb();
  if (db.kind === 'postgres') {
    await db.query('drop schema public cascade');
    await db.query('create schema public');
    await bootstrap(db);
  }
  return db;
};

// A visit asked for (with its reason) and approved by the campaign's
// manager: this operator may come in until it ends.
const approve = async (mgr, opOver = {}) => {
  const asked = await entry(await mint({}, opOver), { reason: 'Help with an import' });
  assert.equal(asked.status, 202, JSON.stringify(asked.json));
  const id = (await mgr.get('/api/operator')).json.visits.find((v) => v.state === 'asked').id;
  const yes = await mgr.action('support.approve', { id });
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  return id;
};

// A campaign set up by its own manager (the usual case).
const withCampaign = async () => {
  await fresh();
  process.env.BASE_OPEN_SIGNUP = '1';
  const mgr = new Client();
  const r = await mgr.signup({ name: 'Morgan Example', email: 'morgan@example.org' });
  assert.equal(r.status, 201);
  delete process.env.BASE_OPEN_SIGNUP;
  // Made on production, it starts with two-step sign-in required of its
  // desk roles (lib/setup.js; twostep-default.test.js): off here, where the
  // manager and those they invite act on a password alone.
  await db.query(`update workspaces set settings = settings - 'twoStepRequired'`);
  return mgr;
};

before(() => {
  process.env.BASE_PLATFORM_PUBKEY = V.publicKey;
  process.env.BASE_OWN_URL = OWN;
  process.env.BASE_ENV = 'production';
  delete process.env.RENDER_EXTERNAL_URL;
  delete process.env.BASE_DEMO_EMAIL;
});
beforeEach(() => {
  process.env.BASE_PLATFORM_PUBKEY = V.publicKey;
  process.env.BASE_OWN_URL = OWN;
  process.env.BASE_ENV = 'production';
  delete process.env.BASE_DEMO_EMAIL;
});
after(() => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});

test('not ready: no key, or no own origin → 503', async () => {
  await withCampaign();
  const token = await mint();
  delete process.env.BASE_PLATFORM_PUBKEY;
  let r = await entry(token);
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'not-ready');
  process.env.BASE_PLATFORM_PUBKEY = 'not a key';
  assert.equal((await entry(token)).status, 503);
  process.env.BASE_PLATFORM_PUBKEY = V.publicKey;
  delete process.env.BASE_OWN_URL;
  r = await entry(token);
  assert.equal(r.status, 503);
  assert.equal(await sessions(), 0);
});

test('a good entry: a two-hour sign-in as base.win support, a manager, on the log; then never again', async () => {
  const mgr = await withCampaign();
  await approve(mgr);
  const token = await mint();
  const r = await entry(token);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.set, /^mv2_session=[0-9a-f]{64}; Max-Age=7(19\d|200); Path=\/; HttpOnly; SameSite=Strict/);
  assert.equal(r.json.go, '/desk');
  assert.equal(r.json.invite, null);
  assert.equal(r.json.role, 'manager');
  const me = await as(r.cookie).get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.role, 'manager');
  assert.equal(me.json.user.name, 'base.win support');
  const ahead = Date.parse(me.json.operator.until) - Date.now();
  assert.ok(ahead > 7100_000 && ahead <= 7200_000, `until ${me.json.operator.until}`);
  const u = (await db.query('select id, support, password_hash from users where email = $1', [OP.email])).rows[0];
  assert.equal(u.support, true);
  assert.equal(u.password_hash, 'none');
  const link = (await db.query('select user_id from operator_links where operator_id = $1', [OP.id])).rows[0];
  assert.equal(link.user_id, u.id);
  const ev = (await db.query("select entity_type, payload from events where action = 'operator.enter' order by seq")).rows;
  const nonceOf = JSON.parse(Buffer.from(token.split('.')[2], 'base64url')).nonce;
  assert.ok(ev.length >= 2);
  for (const e of ev) assert.equal(e.payload.entry, nonceOf);
  const sess = ev.find((e) => e.entity_type === 'session').payload;
  assert.equal(sess.via, 'base.win support');
  assert.equal(sess.operator, OP.id);
  assert.ok(!JSON.stringify(ev).includes(OP.email), 'the operator’s email is not in the events');
  assert.equal((await verifyChain(db, await wsId())).ok, true);
  const row = (await db.query('select user_id, kid from operator_entries where nonce = $1', [nonceOf])).rows[0];
  assert.deepEqual(row, { user_id: u.id, kid: V.kid });

  // Replay: the same token again — refused, and no second session.
  const again = await entry(token);
  assert.equal(again.status, 401);
  assert.equal(again.json.code, 'entry');
  assert.equal(again.set, '');
  assert.equal(await sessions(), 1);

  // Signing out ends it.
  await as(r.cookie).post('/api/auth/logout', {});
  assert.equal((await as(r.cookie).get('/api/auth/me')).status, 401);
});

test('request checks: the Origin, a client path, another instance or environment → 401', async () => {
  await withCampaign();
  assert.equal((await entry(await mint(), { origin: 'https://evil.example.org' })).status, 401);
  assert.equal((await entry(await mint(), { origin: '' })).status, 401);
  assert.equal((await entry(await mint(), { env: { base: '/x' } })).status, 401);
  assert.equal((await entry(await mint({ inst: 'AAAAAAAAAAAAAAAAAAAAAA' }))).status, 401);
  assert.equal((await entry(await mint({ env: 'staging' }))).status, 401);
  assert.equal((await entry(await mint({ aud: 'http://127.0.0.1:5621' }))).status, 401);
  // Signed by a key this server doesn't hold.
  const now = Math.floor(Date.now() / 1000);
  const other = signEntry(V.otherSigningKey, {
    v: 1, kid: V.otherKid, aud: OWN, env: 'production', inst: await inst(), iat: now, exp: now + 60,
    nonce: nonce(), op: { ...OP, stepUpAt: now }, go: '/desk', invite: null,
  });
  assert.equal((await entry(other)).status, 401);
  // An old token.
  assert.equal((await entry(await mint({ iat: now - 200, exp: now - 140 }, { stepUpAt: now - 300 }))).status, 401);
  assert.equal(await sessions(), 0);
});

test('two servers alike (same own address, each its own database): a token for one is refused by the other', async () => {
  await withCampaign();
  const tokenForA = await mint();
  const mgr = await withCampaign();
  await approve(mgr);
  const r = await entry(tokenForA);
  assert.equal(r.status, 401);
  assert.equal((await entry(await mint())).status, 200);
});

test('the instance is made once and kept', async () => {
  await fresh();
  const a = await inst();
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  await db.exec((await import('../ext/operator/sql.js')).sql);
  assert.equal(await inst(), a);
  await fresh();
  assert.notEqual(await inst(), a);
});

test('a fresh server with the key: sign-up closed; the first entry makes the campaign', async () => {
  await fresh();
  delete process.env.BASE_OPEN_SIGNUP;
  process.env.BASE_ORG_NAME = 'Example Civic Team';
  try {
    const setup = await new Client().get('/api/auth/setup');
    assert.equal(setup.json.open, false);
    assert.equal(setup.json.fromControlCentre, true);
    const up = await new Client().signup({ email: 'stranger@example.org' });
    assert.equal(up.status, 403);
    assert.equal(up.json.error, 'This campaign is set up from the base.win control centre.');
    // Without the key, the usual first run.
    delete process.env.BASE_PLATFORM_PUBKEY;
    assert.equal((await new Client().get('/api/auth/setup')).json.open, true);
    process.env.BASE_PLATFORM_PUBKEY = V.publicKey;

    const r = await entry(await mint());
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const ws = (await db.query('select id, name from workspaces')).rows;
    assert.equal(ws.length, 1);
    assert.equal(ws[0].name, 'Example Civic Team');
    const m = (await db.query('select m.role, u.support from memberships m join users u on u.id = m.user_id')).rows;
    assert.deepEqual(m, [{ role: 'manager', support: true }]);
    assert.equal((await verifyChain(db, ws[0].id)).ok, true);
    const all = (await db.query('select payload from events where workspace_id = $1', [ws[0].id])).rows;
    assert.ok(all.length >= 3);
    for (const e of all) assert.ok(e.payload.entry, 'every event of the visit is tagged');
    assert.ok(!JSON.stringify(all).includes(OP.email), 'the operator’s email is not on the log');
    // Set up now: the usual closed words.
    assert.equal((await new Client().signup({ email: 'later@example.org' })).status, 403);
    // BASE_OPEN_SIGNUP=1 still opens it.
    process.env.BASE_OPEN_SIGNUP = '1';
    assert.equal((await new Client().signup({ email: 'forced@example.org' })).status, 201);
  } finally {
    delete process.env.BASE_OPEN_SIGNUP;
    delete process.env.BASE_ORG_NAME;
  }
});

test('a member account of the campaign’s making with the operator’s email is never linked: the campaign would know its password', async () => {
  const mgr = await withCampaign();
  // A manager invites the operator's email and joins it with a password they choose.
  const inv = await mgr.action('member.invite', { email: OP.email, role: 'manager' });
  assert.equal(inv.status, 200);
  const token = inv.json.joinUrl.split('/join/')[1];
  const joined = await new Client().post('/api/auth/join', { token, name: 'base.win support', password: 'manager-knows-this-1' });
  assert.equal(joined.status, 200);
  const r = await entry(await mint());
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'email-in-use');
  assert.match(r.json.error, /its own password/);
  assert.equal((await db.query('select count(*)::int as n from operator_links')).rows[0].n, 0);
  assert.equal(await sessions(), 0);
  const refused = (await db.query("select payload from events where action = 'operator.enter'")).rows;
  assert.deepEqual(refused.map((e) => e.payload), [{ operator_refused: 'email-in-use' }]);
});

test('existing accounts: a support member keeps role and name; a non-member is never taken; a new operator id relinks; removed support comes back', async () => {
  const mgr = await withCampaign();
  await approve(mgr);
  // base.win support, made by the first entry; a manager makes it a volunteer and renames it.
  const r0 = await entry(await mint());
  assert.equal(r0.status, 200);
  const uid = r0.json.user.id;
  await db.query("update memberships set role = 'volunteer' where user_id = $1", [uid]);
  await db.query("update users set name = 'Owner Example' where id = $1", [uid]);
  await db.query('delete from operator_links');
  const r = await entry(await mint());
  assert.equal(r.status, 200);
  assert.equal(r.json.role, 'volunteer');
  assert.equal(r.json.user.name, 'Owner Example');
  assert.equal(r.json.user.id, uid);
  assert.equal((await db.query('select user_id from operator_links where operator_id = $1', [OP.id])).rows[0].user_id, uid);
  // The control centre made again (a new operator id), the same email: the same member, relinked.
  const newOp = randomUUID();
  await approve(mgr, { id: newOp });
  const r2 = await entry(await mint({}, { id: newOp }));
  assert.equal(r2.status, 200);
  assert.equal(r2.json.user.id, uid);
  assert.equal((await db.query('select user_id from operator_links where operator_id = $1', [newOp])).rows[0].user_id, uid);
  // The account the operator comes in as gets no password link from a manager.
  process.env.BASE_PUBLIC_URL = 'https://base.win/example';
  try {
    const link = await mgr.action('member.passwordLink', { user_id: uid });
    assert.equal(link.status, 409);
    assert.match(link.json.error, /base\.win support has no password here\./);
  } finally { delete process.env.BASE_PUBLIC_URL; }

  // An account with that email that isn't on the team: 409, nothing linked, on the log.
  await withCampaign();
  await db.query("insert into users (id, email, name, password_hash) values ($1, $2, 'Someone Example', 'x')", [randomUUID(), OP.email]);
  const r3 = await entry(await mint());
  assert.equal(r3.status, 409);
  assert.equal(r3.json.code, 'email-taken');
  assert.equal((await db.query('select count(*)::int as n from operator_links')).rows[0].n, 0);
  const refused = (await db.query("select payload from events where action = 'operator.enter'")).rows;
  assert.deepEqual(refused.map((e) => e.payload), [{ operator_refused: 'email-taken' }]);
  assert.equal(await sessions(), 0);

  // Support removed by a manager: the next entry puts the membership back.
  const mgr2 = await withCampaign();
  await approve(mgr2);
  const first = await entry(await mint());
  const supportId = first.json.user.id;
  const rm = await mgr2.action('member.remove', { user_id: supportId });
  assert.ok(rm.status === 200, JSON.stringify(rm.json));
  assert.equal((await db.query('select 1 from memberships where user_id = $1', [supportId])).rows.length, 0);
  const back = await entry(await mint());
  assert.equal(back.status, 200);
  assert.equal(back.json.user.id, supportId);
  assert.equal(back.json.role, 'manager');
  const ev = (await db.query("select payload from events where action = 'operator.enter' and entity_type = 'membership'")).rows;
  assert.equal(ev.length, 2);
  assert.equal(ev[1].payload.via, 'base.win support');
});

test('support a manager removed comes back under a new operator id (the control centre made again): /join can’t invite it', async () => {
  const mgr = await withCampaign();
  await approve(mgr);
  const first = await entry(await mint());
  assert.equal(first.status, 200);
  const supportId = first.json.user.id;
  const rm = await mgr.action('member.remove', { user_id: supportId });
  assert.equal(rm.status, 200);
  const newOp = randomUUID();
  await approve(mgr, { id: newOp });
  const back = await entry(await mint({}, { id: newOp }));
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(back.json.user.id, supportId);
  assert.equal(back.json.role, 'manager');
  assert.equal((await db.query('select user_id from operator_links where operator_id = $1', [newOp])).rows[0].user_id, supportId);
  assert.equal((await db.query("select count(*)::int as n from events where action = 'operator.enter' and payload ? 'operator_refused'")).rows[0].n, 0);
  // One link per account: Members lists base.win support once.
  assert.equal((await db.query('select count(*)::int as n from operator_links where user_id = $1', [supportId])).rows[0].n, 1);
  const listed = (await mgr.get('/api/operator')).json.support;
  assert.deepEqual(listed.map((s) => s.user_id), [supportId]);
});

test('a refused token is spent: replayed, it is refused as used and the refusal is on the log once', async () => {
  const mgr = await withCampaign();
  const inv = await mgr.action('member.invite', { email: OP.email, role: 'manager' });
  const token = inv.json.joinUrl.split('/join/')[1];
  assert.equal((await new Client().post('/api/auth/join', { token, name: 'Someone Example', password: 'manager-knows-this-1' })).status, 200);
  const t = await mint();
  const r1 = await entry(t);
  assert.equal(r1.status, 409);
  assert.equal(r1.json.code, 'email-in-use');
  for (let i = 0; i < 3; i++) assert.equal((await entry(t)).status, 401, 'spent');
  const refused = (await db.query("select payload from events where action = 'operator.enter'")).rows;
  assert.deepEqual(refused.map((e) => e.payload), [{ operator_refused: 'email-in-use' }]);
  // Nothing on Today: a refused entry is no visit.
  assert.equal((await db.query('select count(*)::int as n from operator_entries where user_id is not null')).rows[0].n, 0);
});

test('off by default: a campaign of its own lets support in only on an approved visit; the old switch opens nothing; the demo needs no yes', async () => {
  await withCampaign();
  // No visit approved: refused, and the token is not spent (the Enter page asks for the reason with it).
  const t = await mint();
  const no = await entry(t);
  assert.equal(no.status, 403);
  assert.equal(no.json.code, 'ask');
  assert.equal(no.set, '');
  assert.equal(await sessions(), 0);
  // The old "base.win may sign in here" on: still nothing without a yes.
  await setSettings({ operatorEntry: true });
  assert.equal((await entry(t)).json.code, 'ask');
  // The demo (staging): its sample needs nobody's yes.
  process.env.BASE_ENV = 'staging';
  process.env.BASE_DEMO_EMAIL = 'demo@example.org';
  const demo = await entry(await mint());
  assert.equal(demo.status, 200, JSON.stringify(demo.json));
  assert.equal((await as(demo.cookie).get('/api/auth/me')).status, 200);
});

test('the key removed or changed: a visit in progress ends', async () => {
  await approve(await withCampaign());
  const r = await entry(await mint());
  assert.equal((await as(r.cookie).get('/api/auth/me')).status, 200);
  // A key change in progress: both held, still in.
  process.env.BASE_PLATFORM_PUBKEY = `${V.otherPublicKey},${V.publicKey}`;
  assert.equal((await as(r.cookie).get('/api/auth/me')).status, 200);
  process.env.BASE_PLATFORM_PUBKEY = V.otherPublicKey;
  assert.equal((await as(r.cookie).get('/api/auth/me')).status, 401);
  process.env.BASE_PLATFORM_PUBKEY = '';
  assert.equal((await as(r.cookie).get('/api/auth/me')).status, 401);
});

test('what a visit may not do: its own sign-in methods, the switch, password links, Google; twostep.reset stays', async () => {
  const mgr = await withCampaign();
  const vol = await mgr.action('member.invite', { email: 'vol@example.org', role: 'volunteer' });
  await new Client().post('/api/auth/join', { token: vol.json.joinUrl.split('/join/')[1], name: 'Val Example', password: 'val-password-1' });
  const volId = (await db.query("select id from users where email = 'vol@example.org'")).rows[0].id;
  await approve(mgr);
  const r = await entry(await mint());
  const support = as(r.cookie);
  for (const name of ['twostep.start', 'twostep.confirm', 'twostep.off', 'twostep.codes', 'twostep.require', 'workspace.operatorEntry', 'member.passwordLink',
    'support.approve', 'support.decline', 'support.end', 'support.hours']) {
    const res = await support.action(name, name === 'member.passwordLink' ? { user_id: volId } : {});
    assert.equal(res.status, 403, name);
    assert.equal(res.json.error, 'Not while signed in as base.win support.', name);
  }
  const reset = await support.action('twostep.reset', { user_id: volId });
  assert.notEqual(reset.status, 403, JSON.stringify(reset.json));
  // The campaign's own manager isn't stopped by the list.
  assert.notEqual((await mgr.action('twostep.start', {})).status, 403);
  // Google link and connect, as support: refused (Google set up, at the public address).
  const g = { id: process.env.GOOGLE_OAUTH_CLIENT_ID, secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET, key: process.env.GOOGLE_TOKEN_KEY };
  Object.assign(process.env, { GOOGLE_OAUTH_CLIENT_ID: 'test-client.apps.example', GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret', GOOGLE_TOKEN_KEY: 'k'.repeat(40), BASE_PUBLIC_URL: 'http://localhost' });
  try {
    for (const q of ['do=link&app=desk', 'do=connect&app=desk&for=drive']) {
      const res = await app.request(`http://localhost/api/auth/google/start?${q}`, { headers: { cookie: r.cookie } });
      assert.equal(res.status, 302, q);
      assert.match(res.headers.get('location'), /google=not-allowed/, q);
      // The campaign's manager gets as far as Google.
      const m = await app.request(`http://localhost/api/auth/google/start?${q}`, { headers: { cookie: mgr.cookie } });
      assert.doesNotMatch(m.headers.get('location') || '', /google=not-allowed/, q);
    }
  } finally {
    for (const [k, v] of [['GOOGLE_OAUTH_CLIENT_ID', g.id], ['GOOGLE_OAUTH_CLIENT_SECRET', g.secret], ['GOOGLE_TOKEN_KEY', g.key]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    delete process.env.BASE_PUBLIC_URL;
  }
});

test('tagging: every event a visit writes carries its nonce; others don’t', async () => {
  const mgr = await withCampaign();
  await approve(mgr);
  const token = await mint();
  const r = await entry(token);
  const n = JSON.parse(Buffer.from(token.split('.')[2], 'base64url')).nonce;
  const made = await as(r.cookie).createPerson('Pat Example');
  assert.ok(made?.id);
  await mgr.createPerson('Lee Example');
  const ev = (await db.query("select action, payload from events where action = 'person.create' order by seq")).rows;
  assert.equal(ev[0].payload.entry, n);
  assert.equal(ev[ev.length - 1].payload.entry, undefined);
  assert.equal((await verifyChain(db, await wsId())).ok, true);
});

test('two-step required at the desk: a visit is not stuck setting it up', async () => {
  await approve(await withCampaign());
  await setSettings({ twoStepRequired: true });
  const r = await entry(await mint());
  const me = await as(r.cookie).get('/api/auth/me');
  assert.equal(me.json.two_step.must_set_up, false);
  assert.equal((await as(r.cookie).get('/api/brief')).status, 200);
});

test('invite: setting up a campaign with no manager of its own, support invites the first manager itself, with the campaign’s own address', async () => {
  await fresh();
  process.env.BASE_PUBLIC_URL = 'https://base.win/example';
  try {
    const r = await entry(await mint({ go: '/desk/settings/members', invite: { email: 'sam@example.org' } }));
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.invite, { email: 'sam@example.org' });
    assert.equal(r.json.go, '/desk/settings/members');
    // The server didn't invite; the Enter page does, as support.
    assert.equal((await db.query('select count(*)::int as n from invites')).rows[0].n, 0);
    const inv = await as(r.cookie).action('member.invite', { email: r.json.invite.email, role: 'manager' });
    assert.equal(inv.status, 200);
    assert.ok(inv.json.joinUrl.startsWith('https://base.win/example/join/'), inv.json.joinUrl);
    assert.equal((await db.query("select role from invites where email = 'sam@example.org'")).rows[0].role, 'manager');
    // The first manager joins: the campaign has a manager of its own, and
    // the setting-up sign-in ends cleanly (removed, nothing else touched).
    const sam = new Client();
    assert.equal((await sam.post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'sam-password-1' })).status, 200);
    assert.equal((await as(r.cookie).get('/api/auth/me')).status, 401);
    assert.equal(await sessions(), 0);
    // From now on, only on a visit Sam approves.
    assert.equal((await entry(await mint())).json.code, 'ask');
  } finally {
    delete process.env.BASE_PUBLIC_URL;
  }
});

test('support accounts: no password sign-in (the same wait), and no invite to their address', async () => {
  const mgr = await withCampaign();
  await approve(mgr);
  await entry(await mint());
  const t0 = Date.now();
  const bad = await new Client().post('/api/auth/login', { email: OP.email, password: 'none' });
  const tSupport = Date.now() - t0;
  assert.equal(bad.status, 401);
  const t1 = Date.now();
  await new Client().post('/api/auth/login', { email: 'morgan@example.org', password: 'wrong-password' });
  const tWrong = Date.now() - t1;
  // dummyVerify ran: a scrypt's worth of time, like a wrong password.
  assert.ok(tSupport > tWrong / 3, `support ${tSupport} ms, wrong password ${tWrong} ms`);
  // An invite to support's address (removed from the team first) can't be
  // used to join as it.
  const supportId = (await db.query('select id from users where email = $1', [OP.email])).rows[0].id;
  assert.equal((await mgr.action('member.remove', { user_id: supportId })).status, 200);
  const inv = await mgr.action('member.invite', { email: OP.email, role: 'volunteer' });
  assert.equal(inv.status, 200, JSON.stringify(inv.json));
  const join = await new Client().post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], password: 'whatever-password' });
  assert.equal(join.status, 409);
  assert.equal(join.json.error, 'This address is base.win support’s here; invite another address.');
});

test('a visit ends after two hours', async () => {
  await approve(await withCampaign());
  const r = await entry(await mint());
  await db.query("update sessions set expires_at = now() - interval '1 second' where entry is not null");
  assert.equal((await as(r.cookie).get('/api/auth/me')).status, 401);
});

test('the old switch action: off ends every visit and unused yes; on is refused; never on the demo', async () => {
  const mgr = await withCampaign();
  let op = await mgr.get('/api/operator');
  assert.equal(op.status, 200);
  assert.deepEqual({ ...op.json, visits: op.json.visits.length }, { demo: false, hours: 2, maxHours: 12, askHours: 24, visits: 0, support: [] });
  await approve(mgr);
  const open = await entry(await mint());
  const supportId = open.json.user.id;
  op = await mgr.get('/api/operator');
  assert.equal(op.json.support.length, 1);
  assert.equal(op.json.support[0].user_id, supportId);
  assert.equal(op.json.support[0].name, 'base.win support');
  assert.ok(op.json.support[0].last_entry_at);
  // Support itself may not change it.
  assert.equal((await as(open.cookie).action('workspace.operatorEntry', { on: false })).status, 403);
  const off = await mgr.action('workspace.operatorEntry', { on: false });
  assert.equal(off.status, 200, JSON.stringify(off.json));
  assert.deepEqual([off.json.on, off.json.ended], [false, 1]);
  assert.equal(await sessions(), 0);
  assert.equal((await as(open.cookie).get('/api/auth/me')).status, 401);
  assert.equal((await entry(await mint())).json.code, 'ask');
  assert.equal((await mgr.get('/api/operator')).json.visits[0].state, 'ended');
  const on = await mgr.action('workspace.operatorEntry', { on: true });
  assert.equal(on.status, 409);
  assert.equal((await entry(await mint())).json.code, 'ask');
  // Not for anyone but managers.
  const vol = await mgr.action('member.invite', { email: 'vol@example.org', role: 'volunteer' });
  const v = new Client();
  await v.post('/api/auth/join', { token: vol.json.joinUrl.split('/join/')[1], name: 'Val Example', password: 'val-password-1' });
  assert.equal((await v.action('workspace.operatorEntry', { on: false })).status, 403);
  assert.equal((await v.get('/api/operator')).status, 403);
  // The demo: refused, and the read says so.
  process.env.BASE_ENV = 'staging';
  process.env.BASE_DEMO_EMAIL = 'demo@example.org';
  const demo = await mgr.action('workspace.operatorEntry', { on: false });
  assert.equal(demo.status, 409);
  assert.equal(demo.json.error, 'The demo can’t change this.');
  assert.equal((await mgr.get('/api/operator')).json.demo, true);
});

test('/api/team: support marked; on the demo its email is its own', async () => {
  const mgr = await withCampaign();
  await approve(mgr);
  const r = await entry(await mint());
  const support = as(r.cookie);
  let team = await mgr.get('/api/team');
  const row = (t) => t.json.members.find((m) => m.id === r.json.user.id);
  assert.equal(row(team).support, true);
  assert.equal(row(team).email, OP.email);
  assert.equal(team.json.members.find((m) => m.email === 'morgan@example.org').support, false);
  process.env.BASE_ENV = 'staging';
  process.env.BASE_DEMO_EMAIL = 'demo@example.org';
  team = await mgr.get('/api/team');
  assert.equal(row(team).email, null);
  assert.equal(team.json.members.find((m) => m.email === 'morgan@example.org').support, false);
  team = await support.get('/api/team');
  assert.equal(row(team).email, OP.email);
  // Every read that lists the team, the same: Settings → Permissions too.
  let perms = await mgr.get('/api/admin/permissions');
  assert.equal(perms.status, 200);
  assert.equal(perms.json.members.find((m) => m.id === r.json.user.id).email, null);
  assert.equal(perms.json.members.find((m) => m.name === 'Morgan Example').email, 'morgan@example.org');
  perms = await support.get('/api/admin/permissions');
  assert.equal(perms.json.members.find((m) => m.id === r.json.user.id).email, OP.email);
  for (const path of ['/api/team', '/api/teams', '/api/admin/permissions', '/api/operator', '/api/volunteers', '/api/followups/route']) {
    const res = await mgr.get(path);
    assert.ok(!JSON.stringify(res.json).includes(OP.email), `${path} shows support’s email on the demo`);
  }
});

test('Today: a manager sees support’s visits of the last seven days', async () => {
  const mgr = await withCampaign();
  assert.equal((await mgr.get('/api/brief')).json.supportVisits, undefined);
  await approve(mgr);
  await entry(await mint());
  let brief = await mgr.get('/api/brief');
  assert.equal(brief.status, 200);
  assert.equal(brief.json.supportVisits.length, 1);
  assert.ok(brief.json.supportVisits[0].at);
  await db.query("update operator_entries set used_at = now() - interval '8 days'");
  brief = await mgr.get('/api/brief');
  assert.equal(brief.json.supportVisits, undefined);
  // Not a volunteer's.
  await entry(await mint());
  const vol = await mgr.action('member.invite', { email: 'vol@example.org', role: 'volunteer' });
  const v = new Client();
  await v.post('/api/auth/join', { token: vol.json.joinUrl.split('/join/')[1], name: 'Val Example', password: 'val-password-1' });
  assert.equal((await v.get('/api/brief')).json.supportVisits, undefined);
});

test('History: what a visit did says “(via base.win)”; the team’s own lines don’t', async () => {
  const mgr = await withCampaign();
  const p = await mgr.createPerson('Pat Example');
  assert.equal((await mgr.action('contact.log', { person_id: p.id, channel: 'door', outcome: 'contacted', rating: '1' })).status, 200);
  await approve(mgr);
  const r = await entry(await mint());
  const knock = await as(r.cookie).action('contact.log', { person_id: p.id, channel: 'phone', outcome: 'contacted', rating: '2' });
  assert.equal(knock.status, 200, JSON.stringify(knock.json));
  const t = await mgr.get(`/api/persons/${p.id}/timeline`);
  assert.equal(t.status, 200);
  const bys = t.json.entries.filter((e) => e.kind === 'door' || e.kind === 'phone').map((e) => [e.kind, e.by]);
  assert.deepEqual(bys.sort(), [['door', 'Morgan Example'], ['phone', 'base.win support (via base.win)']]);
  // A sign the manager asked for, put up by support: only support's step says so.
  const sign = await mgr.action('sign.place', { person_id: p.id, kind: 'lawn', address: '1 Example Street' });
  assert.equal(sign.status, 200, JSON.stringify(sign.json));
  const signId = sign.json.sign.id;
  const up = await as(r.cookie).action('sign.update', { id: signId, status: 'installed' });
  assert.equal(up.status, 200, JSON.stringify(up.json));
  const steps = (await mgr.get(`/api/persons/${p.id}/timeline`)).json.entries.filter((e) => e.kind === 'sign').map((e) => [e.title, e.by]);
  assert.deepEqual(steps.sort(), [['Asked for · Lawn sign', 'Morgan Example'], ['Put up · Lawn sign', 'base.win support (via base.win)']]);
});

test('structural: the test signer only in tests; no route logs the entry or reset bodies', () => {
  const root = new URL('../..', import.meta.url).pathname;
  const files = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      if (['node_modules', 'dist', '.git', '.claude'].includes(f)) continue;
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(m?js|jsx)$/.test(f)) files.push(p);
    }
  };
  walk(join(root, 'server'));
  walk(join(root, 'web', 'src'));
  for (const f of readdirSync(root)) if (/\.mjs$/.test(f)) files.push(join(root, f));
  const users = files.filter((f) => /entry-sign/.test(readFileSync(f, 'utf8')) && !f.endsWith('entry-sign.js'));
  for (const f of users) {
    const rel = f.slice(root.length);
    assert.ok(rel.startsWith('server/test/') || rel === 'e2e-entry.mjs', `entry-sign.js imported by ${rel}`);
  }
  const auth = readFileSync(join(root, 'server/routes/auth.js'), 'utf8');
  for (const route of ['/operator', '/reset/check', '/reset']) {
    const at = auth.indexOf(`app.post('${route}'`);
    assert.ok(at > 0, route);
    const body = auth.slice(at, auth.indexOf('\n});', at));
    assert.doesNotMatch(body, /console\.(log|error|warn|info)/, route);
  }
});

