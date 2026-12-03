// base.win support's visits (ext/operator/visits.js): off by default for
// every campaign with a manager of its own; support asks with a reason; a
// manager approves for a few hours (the campaign's own length, or one
// given), or declines; the managers are emailed when it starts; on a visit
// no invites, role changes, area grants or downloads, and no Private field;
// a manager ends it; every step on the campaign's log; and a sign-in from
// before visits needed a yes ends cleanly.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { freshDb, Client } from './helpers.js';
import { app } from '../index.js';
import { verifyChain } from '../lib/events.js';
import { bootstrap } from '../db/schema.js';
import { csvResponse, csvStream } from '../lib/csv.js';
import { signEntry } from './entry-sign.js';
import { _setResolverForTest } from '../ext/ladders/webhook.js';

const V = JSON.parse(readFileSync(new URL('./entry-vector.json', import.meta.url), 'utf8'));
const OWN = 'http://127.0.0.1:5620';
const OP = { id: '7b1f3c2e-0000-4000-8000-000000000002', email: 'helper@example.org' };
const KEYS = ['BASE_PLATFORM_PUBKEY', 'BASE_OWN_URL', 'RENDER_EXTERNAL_URL', 'BASE_ENV', 'BASE_OPEN_SIGNUP',
  'BASE_DEMO_EMAIL', 'RESEND_API_KEY', 'MAIL_FROM', 'SENDGRID_API_KEY', 'MAIL_PROVIDER'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const NOT_ON_VISIT = 'Not during a base.win support visit. A manager of the campaign can do this.';

let db;
let ipSeq = 0;
const realFetch = globalThis.fetch;
const mails = [];
const inst = async () => (await db.query('select instance from platform_identity')).rows[0].instance;
const mint = async (opOver = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return signEntry(V.signingKey, {
    v: 1, kid: V.kid, aud: OWN, env: process.env.BASE_ENV, inst: await inst(), iat: now, exp: now + 60,
    nonce: randomBytes(16).toString('base64url'), op: { ...OP, stepUpAt: now - 60, ...opOver }, go: '/desk', invite: null,
  });
};
const entry = async (token, reason) => {
  const res = await app.request('/api/auth/operator', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: OWN, 'x-forwarded-for': `203.0.113.${(ipSeq += 1) % 250}` },
    body: JSON.stringify(reason === undefined ? { token } : { token, reason }),
  });
  const set = res.headers.get('set-cookie') || '';
  return { status: res.status, json: await res.json().catch(() => null), set, cookie: set.split(';')[0] };
};
const as = (cookie) => { const c = new Client(); c.cookie = cookie; return c; };
const wsId = async () => (await db.query('select id from workspaces order by created_at limit 1')).rows[0].id;
const sessions = async () => Number((await db.query('select count(*)::int as n from sessions where entry is not null')).rows[0].n);
const visits = async (mgr) => (await mgr.get('/api/operator')).json.visits;
const join = async (mgr, email, role, name) => {
  const inv = await mgr.action('member.invite', { email, role });
  assert.equal(inv.status, 200, JSON.stringify(inv.json));
  const c = new Client();
  const j = await c.post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name, password: `${role}-password-1` });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  return c;
};

const withCampaign = async () => {
  db = await freshDb();
  if (db.kind === 'postgres') {
    await db.query('drop schema public cascade');
    await db.query('create schema public');
    await bootstrap(db);
  }
  process.env.BASE_OPEN_SIGNUP = '1';
  const mgr = new Client();
  assert.equal((await mgr.signup({ name: 'Morgan Example', email: 'morgan@example.org' })).status, 201);
  delete process.env.BASE_OPEN_SIGNUP;
  // New production campaigns require two-step sign-in (lib/setup.js); these
  // tests are about visits, so the campaign starts without it.
  await db.query(`update workspaces set settings = settings - 'twoStepRequired'`);
  mails.length = 0;
  return mgr;
};
// Asked for and approved: the visit's id.
const approved = async (mgr, input = {}) => {
  assert.equal((await entry(await mint(), 'Fix the walk list import')).status, 202);
  const id = (await visits(mgr)).find((v) => v.state === 'asked').id;
  const r = await mgr.action('support.approve', { id, ...input });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return id;
};
const onVisit = async (mgr, input) => {
  const id = await approved(mgr, input);
  const r = await entry(await mint());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { id, r, support: as(r.cookie) };
};

const setEnv = () => {
  process.env.BASE_PLATFORM_PUBKEY = V.publicKey;
  process.env.BASE_OWN_URL = OWN;
  process.env.BASE_ENV = 'production';
  process.env.RESEND_API_KEY = 're_test_visits';
  process.env.MAIL_FROM = 'base.win <team@example.org>';
  for (const k of ['RENDER_EXTERNAL_URL', 'BASE_DEMO_EMAIL', 'SENDGRID_API_KEY', 'MAIL_PROVIDER']) delete process.env[k];
};
before(() => {
  setEnv();
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).startsWith('https://api.resend.com/')) return realFetch(url, init);
    mails.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: `m${mails.length}` }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
});
beforeEach(setEnv);
after(() => {
  globalThis.fetch = realFetch;
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});

test('off by default for every campaign: no visit, no way in, and the token is kept for the question', async () => {
  const mgr = await withCampaign();
  const settings = (await db.query('select settings from workspaces')).rows[0].settings;
  assert.equal((typeof settings === 'string' ? JSON.parse(settings) : settings).operatorEntry, undefined);
  const t = await mint();
  const r = await entry(t);
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'ask');
  assert.equal(r.set, '');
  assert.equal(await sessions(), 0);
  assert.equal((await db.query('select count(*)::int as n from operator_entries')).rows[0].n, 0, 'not spent');
  // A campaign that had "base.win may sign in here" on from before: off too.
  await db.query(`update workspaces set settings = settings || '{"operatorEntry": true}'::jsonb`);
  assert.equal((await entry(t)).json.code, 'ask');
  assert.deepEqual(await visits(mgr), []);
});

test('asking: a reason is required; the token is spent; the question is on the log, on Members and on Today; asking again changes it', async () => {
  const mgr = await withCampaign();
  for (const bad of ['', '   ', 'x'.repeat(501), 42]) {
    const r = await entry(await mint(), bad);
    assert.equal(r.status, 400, String(bad));
    assert.equal(r.json.code, 'reason');
  }
  const t = await mint();
  const r = await entry(t, '  Help with the walk list import  ');
  assert.equal(r.status, 202);
  assert.deepEqual(r.json, { asked: true });
  assert.equal(r.set, '');
  assert.equal((await entry(t, 'again')).status, 401, 'a token asks once');
  const [v] = await visits(mgr);
  assert.equal(v.state, 'asked');
  assert.equal(v.reason, 'Help with the walk list import');
  assert.equal(v.decided_at, null);
  const brief = (await mgr.get('/api/brief')).json;
  assert.deepEqual(brief.supportAsks.map((a) => [a.id, a.reason]), [[v.id, 'Help with the walk list import']]);
  const ev = (await db.query("select action, entity_type, op, payload from events where entity_type = 'support_visit'")).rows;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].action, 'support.ask');
  assert.equal(ev[0].payload.reason, 'Help with the walk list import');
  assert.ok(!JSON.stringify(ev).includes(OP.email), 'never the operator’s email on the log');
  // Asking again before an answer: the same question, its new reason.
  assert.equal((await entry(await mint(), 'Also the map')).status, 202);
  const now = await visits(mgr);
  assert.equal(now.length, 1);
  assert.equal(now[0].reason, 'Also the map');
  // A staff member's Today doesn't show it.
  const staff = await join(mgr, 'sam@example.org', 'staff', 'Sam Example');
  assert.equal((await staff.get('/api/brief')).json.supportAsks, undefined);
  assert.equal((await staff.action('support.approve', { id: v.id })).status, 403);
});

test('approving: managers only, time-limited (the campaign’s length, or one given), once; a question runs out after a day; no is no', async () => {
  const mgr = await withCampaign();
  // The campaign's length: 2 hours unless a manager sets it.
  assert.equal((await mgr.get('/api/operator')).json.hours, 2);
  assert.equal((await mgr.action('support.hours', { hours: 13 })).status, 400);
  assert.equal((await mgr.action('support.hours', { hours: 4 })).status, 200);
  assert.equal((await mgr.get('/api/operator')).json.hours, 4);
  const id = await approved(mgr);
  let [v] = await visits(mgr);
  assert.equal(v.state, 'approved');
  assert.equal(v.hours, 4);
  assert.equal(v.decided_by, 'Morgan Example');
  const ahead = Date.parse(v.until) - Date.now();
  assert.ok(ahead > 4 * 3600_000 - 60_000 && ahead <= 4 * 3600_000, v.until);
  assert.equal((await mgr.action('support.approve', { id })).status, 409, 'once');
  assert.equal((await mgr.action('support.decline', { id })).status, 409);
  // One given: 1 hour; the sign-in lasts until the visit's end, not longer.
  const mgr2 = await withCampaign();
  await approved(mgr2, { hours: 1 });
  const r = await entry(await mint());
  assert.equal(r.status, 200);
  const maxAge = Number(/Max-Age=(\d+)/.exec(r.set)[1]);
  assert.ok(maxAge > 3500 && maxAge <= 3600, String(maxAge));
  const until = Date.parse((await as(r.cookie).get('/api/auth/me')).json.operator.until);
  assert.ok(until - Date.now() <= 3600_000);
  // Declined: still no way in.
  const mgr3 = await withCampaign();
  assert.equal((await entry(await mint(), 'Look at a bug')).status, 202);
  [v] = await visits(mgr3);
  assert.equal((await mgr3.action('support.decline', { id: v.id })).status, 200);
  assert.equal((await visits(mgr3))[0].state, 'declined');
  assert.equal((await entry(await mint())).json.code, 'ask');
  assert.equal((await mgr3.action('support.approve', { id: v.id })).status, 409);
  // A question left a day: it runs out.
  assert.equal((await entry(await mint(), 'Another')).status, 202);
  const late = (await visits(mgr3)).find((x) => x.state === 'asked');
  await db.query("update support_visits set asked_at = now() - interval '25 hours' where id = $1", [late.id]);
  assert.equal((await visits(mgr3)).find((x) => x.id === late.id).state, 'lapsed');
  assert.equal((await mgr3.action('support.approve', { id: late.id })).status, 409);
  // Another operator's yes isn't this one's.
  assert.equal((await entry(await mint())).json.code, 'ask');
  // Volunteers can't.
  const vol = await join(mgr3, 'val@example.org', 'volunteer', 'Val Example');
  assert.equal((await vol.action('support.approve', { id: late.id })).status, 403);
  assert.equal((await vol.action('support.hours', { hours: 3 })).status, 403);
});

test('a visit starts: the campaign’s own managers are emailed once, never support; the start is on the log', async () => {
  const mgr = await withCampaign();
  await join(mgr, 'max@example.org', 'manager', 'Max Example');
  await join(mgr, 'sam@example.org', 'staff', 'Sam Example');
  mails.length = 0;
  const id = await approved(mgr);
  assert.equal(mails.length, 0, 'nothing on a yes alone');
  const r = await entry(await mint());
  assert.equal(r.status, 200);
  const to = mails.map((m) => (Array.isArray(m.to) ? m.to[0] : m.to)).sort();
  assert.deepEqual(to, ['max@example.org', 'morgan@example.org']);
  for (const m of mails) {
    assert.match(m.subject, /base\.win support is signed in to/);
    assert.match(m.text, /Fix the walk list import/);
    assert.match(m.text, /End visit/);
  }
  // In again on the same visit (a new token): no second email.
  assert.equal((await entry(await mint())).status, 200);
  assert.equal(mails.length, 2);
  const [v] = await visits(mgr);
  assert.equal(v.state, 'on');
  assert.ok(v.started_at);
  const started = (await db.query("select action, payload from events where entity_type = 'support_visit' and payload ? 'started'")).rows;
  assert.equal(started.length, 1);
  assert.equal(started[0].action, 'operator.enter');
  const sess = (await db.query("select payload from events where entity_type = 'session' and action = 'operator.enter'")).rows;
  assert.ok(sess.length === 2 && sess.every((e) => e.payload.visit === id));
});

test('on a visit: no invites, role changes, permission grants or downloads — the campaign’s manager still can', async () => {
  const mgr = await withCampaign();
  const vol = await join(mgr, 'val@example.org', 'volunteer', 'Val Example');
  const volId = (await vol.get('/api/auth/me')).json.user.id;
  const list = await mgr.action('list.create', { name: 'Example list' });
  const { support } = await onVisit(mgr);
  const writes = [
    ['member.invite', { email: 'new@example.org', role: 'manager' }],
    ['candidate.invite', {}],
    ['member.setRole', { user_id: volId, role: 'manager' }],
    ['member.remove', { user_id: volId }],
    ['permission.role.set', { role: 'volunteer', grant: ['data'], deny: [] }],
    ['permission.member.set', { user_id: volId, grant: ['data'], deny: [] }],
    ['permission.doors.set', { scope: 'all' }],
    ['drive.export', {}],
    ['mailchimp.push', {}],
    ['callhub.push', {}],
    ['drive.export.retry', { id: '00000000-0000-4000-8000-000000000009' }],
    ['callhub.resume', { id: '00000000-0000-4000-8000-000000000009' }],
  ];
  for (const [name, input] of writes) {
    const res = await support.action(name, input);
    assert.equal(res.status, 403, name);
    assert.equal(res.json.error, NOT_ON_VISIT, name);
  }
  const reads = ['/api/export', '/api/export/people', '/api/drive/exports', '/api/receipts/register.csv',
    '/api/quick-reports/walk.csv', '/api/quick-reports/volunteers?format=csv', '/api/field-report.csv'];
  if (list.json?.list?.id) reads.push(`/api/lists/${list.json.list.id}/export.csv`);
  for (const path of reads) {
    const res = await support.get(path);
    assert.equal(res.status, 403, path);
    assert.equal(res.json.error, NOT_ON_VISIT, path);
  }
  // Everyday work goes on.
  assert.equal((await support.get('/api/team')).status, 200);
  assert.ok((await support.createPerson('Pat Example'))?.id);
  // The campaign's own manager isn't stopped.
  assert.equal((await mgr.action('permission.doors.set', { scope: 'all' })).status, 200);
  assert.equal((await mgr.get('/api/export')).status, 200);
  assert.equal((await mgr.action('member.setRole', { user_id: volId, role: 'staff' })).status, 200);
});

test('a download from anywhere refuses a visit (lib/csv.js), the stream unread', async () => {
  const fake = (ctx) => {
    const c = { get: (k) => (k === 'ctx' ? ctx : undefined), header: () => {}, body: (b) => ({ body: b }), json: (j, s) => ({ json: j, status: s }) };
    return c;
  };
  const visit = { role: 'manager', entry: { nonce: 'n', until: new Date().toISOString(), visit: '00000000-0000-4000-8000-000000000001' } };
  assert.deepEqual(csvResponse(fake(visit), 'x', ['a'], [['1']]), { json: { error: NOT_ON_VISIT }, status: 403 });
  let read = false;
  const pages = (async function* () { read = true; yield [['1']]; })();
  assert.equal(csvStream(fake(visit), 'x', ['a'], pages).status, 403);
  assert.equal(read, false);
  // Setting up (no visit) and everyone else: the file.
  assert.ok(csvResponse(fake({ role: 'manager', entry: { nonce: 'n', visit: null } }), 'x', ['a'], [['1']]).body);
  assert.ok(csvResponse(fake({ role: 'manager', entry: null }), 'x', ['a'], [['1']]).body);
});

test('on a visit: private fields are hidden — fields, a profile, a filter, a write, the event log', async () => {
  const mgr = await withCampaign();
  const f = await mgr.action('field.create', { name: 'Example private', kind: 'text', sensitive: true });
  assert.equal(f.status, 200, JSON.stringify(f.json));
  const open = await mgr.action('field.create', { name: 'Example open', kind: 'text' });
  const fid = f.json.field?.id || f.json.id;
  const oid = open.json.field?.id || open.json.id;
  const p = await mgr.createPerson('Pat Example');
  assert.equal((await mgr.action('field.values.set', { person_id: p.id, values: [{ field_id: fid, value: 'secret words' }, { field_id: oid, value: 'plain words' }] })).status, 200);
  const { support } = await onVisit(mgr);
  const names = (r) => r.json.fields.map((x) => x.name);
  assert.ok(names(await mgr.get('/api/fields')).includes('Example private'));
  const all = await support.get('/api/fields');
  assert.equal(all.status, 200);
  assert.ok(!names(all).includes('Example private'));
  assert.ok(names(all).includes('Example open'));
  assert.equal((await support.get(`/api/fields/${fid}`)).status, 404);
  assert.equal((await support.get(`/api/fields/${oid}`)).status, 200);
  const prof = await support.get(`/api/persons/${p.id}/fields`);
  assert.ok(!names(prof).includes('Example private'));
  assert.ok(!JSON.stringify(prof.json).includes('secret words'));
  assert.ok(JSON.stringify(prof.json).includes('plain words'));
  const found = await support.get(`/api/persons?field=${fid}:${encodeURIComponent('secret words')}`);
  assert.deepEqual(found.json.persons, []);
  assert.equal((await mgr.get(`/api/persons?field=${fid}:${encodeURIComponent('secret words')}`)).json.persons.length, 1);
  const w = await support.action('field.values.set', { person_id: p.id, values: [{ field_id: fid, value: 'changed' }] });
  assert.equal(w.status, 403);
  const ev = await support.get('/api/events?limit=1000');
  assert.ok(!JSON.stringify(ev.json).includes('secret words'));
  assert.ok(JSON.stringify((await mgr.get('/api/events?limit=1000')).json).includes('secret words'));
});

test('on a visit: a Private field’s settings are the campaign’s — never made open, edited, taken off or turned into a list', async () => {
  const mgr = await withCampaign();
  const f = await mgr.action('field.create', { name: 'Example private', kind: 'text', sensitive: true });
  const open = await mgr.action('field.create', { name: 'Example open', kind: 'text' });
  const fid = f.json.field.id;
  const oid = open.json.field.id;
  const p = await mgr.createPerson('Pat Example');
  assert.equal((await mgr.action('field.values.set', { person_id: p.id, values: [{ field_id: fid, value: 'secret words' }] })).status, 200);
  const { support } = await onVisit(mgr);
  const tries = [
    ['field.update', { id: fid, sensitive: false }],
    ['field.update', { id: fid, name: 'Renamed' }],
    ['field.update', { id: fid, kind: 'note' }],
    ['field.retire', { id: fid }],
    ['field.restore', { id: fid }],
    ['field.list.start', { id: fid, choices: ['One', 'Two'] }],
    ['field.list.stop', { id: fid }],
    // Nor an open field made Private, or Private made open, by support.
    ['field.update', { id: oid, sensitive: true }],
  ];
  for (const [name, input] of tries) {
    const res = await support.action(name, input);
    assert.equal(res.status, 403, `${name} ${JSON.stringify(input)}`);
    assert.equal(res.json.error, NOT_ON_VISIT, name);
  }
  const prof = await support.get(`/api/persons/${p.id}/fields`);
  assert.ok(!JSON.stringify(prof.json).includes('secret words'));
  assert.equal((await db.query('select sensitive from person_fields where id = $1', [fid])).rows[0].sensitive, true);
  // An open field's other settings are everyday work; the manager isn't stopped.
  assert.equal((await support.action('field.update', { id: oid, name: 'Example open two' })).status, 200);
  assert.equal((await mgr.action('field.update', { id: fid, name: 'Example private two' })).status, 200);
});

test('on a visit: no new web address for a ladder to send people to, no test send, no signing secret', async () => {
  const mgr = await withCampaign();
  const looked = [];
  _setResolverForTest(async (host) => { looked.push(host); return [{ address: '93.184.216.34', family: 4 }]; });
  try {
    const hook = { kind: 'webhook', url: 'https://hooks.example.org/catch/campaign', label: 'Ours' };
    const made = await mgr.action('ladder.create', { name: 'Example ladder', trigger: { kind: 'rating' }, steps: [hook] });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const lid = made.json.ladder.id;
    const plain = await mgr.action('ladder.create', { name: 'Example plain', trigger: { kind: 'rating' }, steps: [] });
    const { support } = await onVisit(mgr);
    looked.length = 0;
    const theirs = { kind: 'webhook', url: 'https://elsewhere.example.net/catch', label: 'Mine' };
    const tries = [
      ['ladder.create', { name: 'Support ladder', trigger: { kind: 'rating' }, steps: [theirs] }],
      ['ladder.update', { id: lid, steps: [hook, theirs] }],
      ['ladder.update', { id: lid, steps: [{ ...theirs, label: 'Ours' }] }],
      ['ladder.update', { id: plain.json.ladder.id, steps: [hook] }],
      ['ladder.testHook', { id: lid, url: theirs.url, label: 'Mine' }],
      ['ladder.signingSecret', {}],
      ['ladder.newSigningSecret', {}],
    ];
    for (const [name, input] of tries) {
      const res = await support.action(name, input);
      assert.equal(res.status, 403, `${name} ${JSON.stringify(input)}`);
      assert.equal(res.json.error, NOT_ON_VISIT, name);
    }
    assert.deepEqual(looked, [], 'no address looked up');
    // The ladder's own address stays; other steps are everyday work.
    const kept = await support.action('ladder.update', { id: lid, name: 'Example ladder two', steps: [hook, { kind: 'tag', tag: 'Example' }] });
    assert.equal(kept.status, 200, JSON.stringify(kept.json));
    assert.equal((await support.action('ladder.create', { name: 'Support plain', trigger: { kind: 'rating' }, steps: [{ kind: 'tag', tag: 'Example' }] })).status, 200);
    // The campaign's manager isn't stopped.
    assert.equal((await mgr.action('ladder.update', { id: lid, steps: [hook, theirs] })).status, 200);
  } finally {
    _setResolverForTest(null);
  }
});

test('ending: a manager ends a visit (its sign-in with it); its hours run out; then it’s asked again', async () => {
  const mgr = await withCampaign();
  const { id, r, support } = await onVisit(mgr);
  assert.equal((await support.get('/api/auth/me')).status, 200);
  const end = await mgr.action('support.end', { id });
  assert.equal(end.status, 200, JSON.stringify(end.json));
  assert.equal(end.json.signed_out, 1);
  assert.equal((await as(r.cookie).get('/api/auth/me')).status, 401);
  assert.equal(await sessions(), 0);
  const [v] = await visits(mgr);
  assert.equal(v.state, 'ended');
  assert.equal(v.ended_by, 'Morgan Example');
  assert.equal((await mgr.action('support.end', { id })).status, 409);
  assert.equal((await entry(await mint())).json.code, 'ask');
  // Hours up: the sign-in ends even if the session row says later.
  const mgr2 = await withCampaign();
  const two = await onVisit(mgr2);
  await db.query("update support_visits set until = now() - interval '1 second'");
  assert.equal((await two.support.get('/api/brief')).status, 401);
  assert.equal(await sessions(), 0, 'removed');
  assert.equal((await visits(mgr2))[0].state, 'over');
  assert.equal((await entry(await mint())).json.code, 'ask');
});

test('the history: every step of a visit on the campaign’s log, in order, and the chain whole', async () => {
  const mgr = await withCampaign();
  const { id } = await onVisit(mgr);
  await mgr.action('support.end', { id });
  const ev = (await db.query("select action, op, payload from events where entity_type = 'support_visit' and entity_id = $1 order by seq", [id])).rows;
  assert.deepEqual(ev.map((e) => e.action), ['support.ask', 'support.approve', 'operator.enter', 'support.end']);
  assert.equal(ev[0].op, 'create');
  assert.equal(ev[1].payload.approved, true);
  assert.equal(ev[2].payload.started, true);
  assert.equal(ev[3].payload.ended, true);
  assert.equal((await verifyChain(db, await wsId())).ok, true);
});

test('a sign-in from before visits needed a yes ends cleanly; setting up a campaign with no manager of its own needs none', async () => {
  const mgr = await withCampaign();
  // As an entry made it before this change: a support account, a session with no visit.
  const uid = '00000000-0000-4000-8000-0000000000aa';
  await db.query("insert into users (id, email, name, password_hash, support) values ($1, $2, 'base.win support', 'none', true)", [uid, OP.email]);
  await db.query("insert into memberships (user_id, workspace_id, role) values ($1, $2, 'manager')", [uid, await wsId()]);
  const token = randomBytes(32).toString('hex');
  await db.query(
    `insert into sessions (token_hash, user_id, workspace_id, expires_at, entry, entry_kid)
     values ($1, $2, $3, now() + interval '1 hour', 'old-nonce', $4)`,
    [createHash('sha256').update(token).digest('hex'), uid, await wsId(), V.kid],
  );
  const old = as(`mv2_session=${token}`);
  assert.equal((await old.get('/api/auth/me')).status, 401);
  assert.equal((await old.get('/api/brief')).status, 401);
  assert.equal(await sessions(), 0, 'the old sign-in is removed');
  // The campaign's own manager is untouched.
  assert.equal((await mgr.get('/api/brief')).status, 200);
});

test('the words point nowhere that’s gone: no switch to turn sign-in on, no approving on Today', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  for (const p of ['../routes/auth.js', '../../web/src/pages/Enter.jsx']) {
    assert.ok(!/turn it on in Settings/.test(read(p)), p);
  }
  assert.ok(!/approves it\s+under Settings → Members \(or on Today\)/.test(read('../../GOING-LIVE.md')));
});

test('on a visit: nothing that lets someone else sign in or send in — no Who voted sign-in, post or look-ups, no intake key', async () => {
  const mgr = await withCampaign();
  const vol = await join(mgr, 'val@example.org', 'volunteer', 'Val Example');
  const volId = (await vol.get('/api/auth/me')).json.user.id;
  const { support } = await onVisit(mgr);
  const tries = [
    ['gotv.post.set', { user_id: volId, role: 'runner' }],
    ['gotv.signin.code', { user_id: volId }],
    ['gotv.find.allow', { user_id: volId }],
    ['intake.key.create', { name: 'Example key' }],
  ];
  for (const [name, input] of tries) {
    const res = await support.action(name, input);
    assert.equal(res.status, 403, name);
    assert.equal(res.json.error, NOT_ON_VISIT, name);
  }
  assert.equal((await db.query("select count(*)::int as n from gotv_signin")).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int as n from gotv_posts")).rows[0].n, 0);
  // The campaign's own manager isn't stopped.
  assert.equal((await mgr.action('gotv.post.set', { user_id: volId, role: 'runner' })).status, 200);
  assert.equal((await mgr.action('gotv.signin.code', { user_id: volId })).status, 200);
});

test('on a visit: a Private field’s words are never listed for Turn into a list', async () => {
  const mgr = await withCampaign();
  const f = await mgr.action('field.create', { name: 'Example private', kind: 'text', sensitive: true });
  const open = await mgr.action('field.create', { name: 'Example open', kind: 'text' });
  const fid = f.json.field.id;
  const oid = open.json.field.id;
  const words = ['alpha', 'beta', 'gamma'];
  for (let i = 0; i < 12; i += 1) {
    const p = await mgr.createPerson(`Pat Example ${i}`);
    const w = words[i % 3];
    assert.equal((await mgr.action('field.values.set', { person_id: p.id, values: [{ field_id: fid, value: w }, { field_id: oid, value: w }] })).status, 200);
  }
  const mine = await mgr.get(`/api/fields/${fid}/words`);
  assert.equal(mine.status, 200, JSON.stringify(mine.json));
  const { support } = await onVisit(mgr);
  const res = await support.get(`/api/fields/${fid}/words`);
  assert.equal(res.status, 404);
  assert.ok(!JSON.stringify(res.json).includes('alpha'));
  // An open field's words are everyday work.
  assert.equal((await support.get(`/api/fields/${oid}/words`)).status, 200);
});

test('an account of the campaign’s own, linked to support by an older entry, stays the campaign’s: no way in without a yes, and its manager decides', async () => {
  const mgr = await withCampaign();
  const mgrId = (await mgr.get('/api/auth/me')).json.user.id;
  await db.query('insert into operator_links (operator_id, user_id) values ($1, $2)', [OP.id, mgrId]);
  const r = await entry(await mint());
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.equal(r.json.code, 'ask');
  assert.equal(r.set, '');
  assert.equal(await sessions(), 0);
  assert.equal((await mgr.action('support.hours', { hours: 3 })).status, 200);
  // Asking and a yes: support comes in as its own account, never the manager's.
  const { r: inside } = await onVisit(mgr);
  assert.notEqual(inside.json?.user?.id ?? (await as(inside.cookie).get('/api/auth/me')).json.user.id, mgrId);
  // A stale link left by an older entry is kept (start-up never deletes)
  // but ignored: the manager is never shown or treated as support.
  await db.query('insert into operator_links (operator_id, user_id) values ($1, $2) on conflict (operator_id) do update set user_id = excluded.user_id', ['7b1f3c2e-0000-4000-8000-0000000000ff', mgrId]);
  await bootstrap(db);
  const team = (await mgr.get('/api/team')).json;
  assert.equal(team.members.find((m) => (m.user_id ?? m.id) === mgrId)?.support, false);
  const op = (await mgr.get('/api/operator')).json;
  assert.ok(!op.support.some((s) => s.user_id === mgrId));
});
