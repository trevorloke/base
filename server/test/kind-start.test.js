// What a workspace made at base.win/start begins with, for the kind chosen
// there (lib/kindstart.js; routes/bootstrap.js v2, step f), through the
// signed set-up a ready server takes (signed here by the test signer,
// platform-token-sign.js):
//   · an organization starts with the nonprofit sample's rating words, no
//     receipts and the candidate field taken off, each on the log once as
//     the first manager's own change; a fundraising campaign the same with
//     its own words;
//   · the app is told one plain 'General' slate for those two
//     (/api/auth/me), and the server's own for everyone else;
//   · a candidate starts as every campaign does: nothing changed, its
//     election day saved;
//   · a place outside B.C. has the rules 'none';
//   · the same set-up again, or twice at once, makes no change twice;
//   · a change that fails is left out and said, and the set-up still ends
//     with a link that works;
//   · the first link says first (/api/auth/reset/check), and a later one
//     does not; a link that has run out answers as it always has;
//   · only a manager of the campaign makes the changes, and a repeat that
//     names another kind changes nothing;
//   · a campaign made with the sign-up service's secret (v1) gets none of
//     this;
//   · the Reset screen's words for a first password.
// The words are held equal to the demo's samples (server/demo/kinds/).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, fromNothing } from './helpers.js';
import { app } from '../index.js';
import { verifyChain } from '../lib/events.js';
import { settingNames } from '../../shared/old-names.js';
import { SLATES } from '../../shared/canvass.js';
import { ADOPTABLE } from '../lib/adopted.js';
import { BOOT_PREFIX } from '../lib/platformtoken.js';
import { ACTIONS } from '../actions/index.js';
import { makeLink } from '../ext/passwords/reset.js';
import { NEUTRAL_FIELDS } from '../ext/fields/people.js';
import { kindOf } from '../demo/kinds/index.js';
import { placeOf } from '../demo/places/index.js';
import { NO_RECEIPT_CENTS as SAMPLE_NO_RECEIPT_CENTS } from '../lib/samplecampaign.js';
import {
  CHANGES, GENERAL_SLATE, KIND_START, NOT_A_MANAGER, NO_RECEIPT_CENTS, NO_RECEIPT_NOTICE, applyKindStart, kindSlates, kindStartOf,
} from '../lib/kindstart.js';
import { newId } from '../lib/events.js';
import authWords from '../../shared/i18n/en/auth.js';
import { signRequest } from './platform-token-sign.js';

const PV = JSON.parse(readFileSync(new URL('./platform-token-vector.json', import.meta.url), 'utf8'));
const OWN = 'https://base-win-example.onrender.com';
const PLACE_KEYS = ADOPTABLE.flatMap((n) => settingNames(n));
const KEYS = ['BASE_ENV', 'BOOTSTRAP_SECRET', 'BOOTSTRAP_FROM', 'BASE_PATH', 'BASE_BRAND', 'BASE_DEMO_EMAIL', 'BASE_PLATFORM_PUBKEY',
  'BASE_OWN_URL', 'RENDER_EXTERNAL_URL', 'BASE_OPEN_SIGNUP', 'BASE_SLATES', ...PLACE_KEYS];
const kept = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const CANDIDATE_FIELD = 'Interested in being a candidate';
const KIND_ACTIONS = ['scale.save', 'receipt.settings', 'field.retire'];
let db;
let ipSeq = 0;
const nextIp = () => `192.0.2.${(ipSeq += 1) % 250}`;

// A ready server with nothing on it yet, as before each sign-up.
const readyServer = async () => {
  await fromNothing(db);
  for (const k of PLACE_KEYS) delete process.env[k];
};
before(async () => {
  db = await freshDb();
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { BASE_BRAND: 'base', BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: PV.publicKey, BASE_OWN_URL: OWN });
  await readyServer();
});
after(() => {
  for (const [k, v] of Object.entries(kept)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

// The set-up as the control centre sends it: a made-up group in Ontario, so
// outside B.C., with the rules 'none'.
const ELECTIONS = ['candidate', 'slate', 'nomination'];
const bodyFor = (kind, over = {}) => ({
  v: 2, request_id: `kind-start-${kind}-0001`, host: 'riverton-forward.base.win', plan: 'free', kind,
  campaign: { name: 'Riverton Forward', office: null, country: 'CA', region: 'ON', city: 'Ottawa', election_date: ELECTIONS.includes(kind) ? '2027-10-25' : null },
  admin: { name: 'Sam Example', email: 'sam@example.org', phone: null },
  terms: { version: '2026-12-04', accepted_at: '2026-12-10T09:30:00-05:00' },
  place: { tz: 'America/Toronto', province: 'ON', city: 'Ottawa', jurisdiction: 'none', public_url: 'https://riverton-forward.base.win' },
  first_use: ['donations'],
  ...over,
});
const setUp = async (body) => {
  const raw = JSON.stringify(body);
  const { token } = signRequest({ signingKey: PV.signingKey, prefix: BOOT_PREFIX, aud: OWN, method: 'POST', path: '/api/ops/bootstrap', body: raw });
  const res = await app.request('/api/ops/bootstrap', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': nextIp(), 'x-base-token': token }, body: raw,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const send = async (method, path, body, cookie) => {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': nextIp(), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
};
// The first manager chooses a password with the link, and is signed in.
const signIn = async (token) => {
  const used = await send('POST', '/api/auth/reset', { token, password: 'a-first-password-2027' });
  assert.equal(used.status, 200, JSON.stringify(used.json));
  return { cookie: used.cookie, me: used.json };
};
const act = (cookie, name, input) => send('POST', `/api/actions/${name}`, input, cookie);

const parsed = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const stepsOf = async (requestId) => parsed((await one('select steps from bootstrap_runs where request_id = $1', [requestId])).steps);
const scaleWords = async (ws) => parsed((await one('select settings from workspaces where id = $1', [ws])).settings).scale?.words;
const fieldNamed = (ws, name) => one('select id, retired_at from person_fields where workspace_id = $1 and name = $2', [ws, name]);
// The campaign's log, as how many entries each action wrote.
const actionCounts = async (ws) => Object.fromEntries((await db.query(
  'select action, count(*)::int as n from events where workspace_id = $1 group by action order by action', [ws],
)).rows.map((r) => [r.action, r.n]));
const kindCounts = async (ws) => { const all = await actionCounts(ws); return KIND_ACTIONS.map((a) => all[a] || 0); };
// A person and a gift of $50, logged by the manager: how many receipts it got.
const receiptsForAGift = async (cookie, ws) => {
  const person = await act(cookie, 'person.create', { first_name: 'Pat', last_name: 'Example', email: 'pat@example.org' });
  assert.equal(person.status, 200, JSON.stringify(person.json));
  const gift = await act(cookie, 'gift.log', { person_id: person.json.person.id, amount_cents: 5000, date: '2027-01-15', method: 'cash' });
  assert.equal(gift.status, 200, JSON.stringify(gift.json));
  return (await one('select count(*)::int as n from receipts where workspace_id = $1', [ws])).n;
};

test('the words are the demo samples’ own: an organization’s the nonprofit’s, a fundraising campaign’s its own', () => {
  assert.deepEqual(Object.keys(KIND_START), ['organization', 'fundraising']);
  for (const [kind, sample] of [['organization', 'nonprofit'], ['fundraising', 'fundraising']]) {
    const start = kindStartOf(kind);
    assert.equal(start.sample, sample);
    const demo = kindOf(sample).sample(placeOf('vancouver'));
    assert.deepEqual({ ...start.scale }, demo.scale, `${kind}: the rating words`);
    assert.equal(start.taxReceipts, demo.taxReceipts, `${kind}: receipts`);
    assert.equal(start.taxReceipts, false);
    assert.deepEqual([start.fieldOff], demo.fieldsOff, `${kind}: the field taken off`);
  }
  for (const kind of ['candidate', 'slate', 'nomination', 'political', '', null, '__proto__', 'constructor']) assert.equal(kindStartOf(kind), null, String(kind));
  // Only plain text is a kind: nothing that merely reads as one.
  for (const kind of [['organization'], { toString: () => 'organization' }, Object('fundraising'), 1, true]) assert.equal(kindStartOf(kind), null);
  // No receipt as the samples have none, said for an organization.
  assert.equal(NO_RECEIPT_CENTS, SAMPLE_NO_RECEIPT_CENTS);
  assert.doesNotMatch(NO_RECEIPT_NOTICE, /sample/i);
  // The field is one every campaign starts with, and each change is a
  // manager's registered action.
  assert.ok(NEUTRAL_FIELDS.some((f) => f.name === CANDIDATE_FIELD));
  assert.deepEqual(CHANGES.map((c) => [c.name, c.action]), [['scale', 'scale.save'], ['receipts', 'receipt.settings'], ['field', 'field.retire']]);
  for (const c of CHANGES) assert.ok(ACTIONS[c.action].roles.includes('manager'), c.action);
  // The one slate the app is told.
  assert.deepEqual(kindSlates({ signedUp: { kind: 'organization' } }), [{ code: SLATES[0].code, label: 'General' }]);
  assert.equal(GENERAL_SLATE, 'General');
  for (const settings of [null, {}, { signedUp: {} }, { signedUp: { kind: 'candidate' } }, { signedUp: { kind: 'slate' } },
    // As the sign-up service's secret (v1) records an organization: a template, no kind.
    { signedUp: { template: 'organization' } }, { signedUp: { kind: ['organization'] } }, { signedUp: 'organization' }, 'organization']) {
    assert.equal(kindSlates(settings), null, JSON.stringify(settings));
  }
});

for (const kind of ['organization', 'fundraising']) {
  test(`${kind}: its own rating words, no receipts, the candidate field taken off, one 'General' slate, and the three on the log as the manager's`, async () => {
    await readyServer();
    const start = KIND_START[kind];
    const body = bodyFor(kind);
    const r = await setUp(body);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(Object.keys(r.json), ['ok', 'request_id', 'resumed', 'workspace_id', 'link', 'sign_in_url']);
    const ws = r.json.workspace_id;
    const manager = (await one('select id, password_hash from users where email = $1', ['sam@example.org']));
    assert.equal(manager.password_hash, 'none');

    // The rating scale says the kind's words.
    assert.deepEqual(await scaleWords(ws), { ...start.scale });
    // No receipts: every gift is under the amount that gets one, and the tax line says so.
    const receipts = await one('select threshold_cents, notice from receipt_settings where workspace_id = $1', [ws]);
    assert.equal(Number(receipts.threshold_cents), 100_000_000);
    assert.equal(receipts.notice, 'Gifts to this organization get no receipt.');
    // The candidate field is off the profile, kept; every other field stays.
    assert.ok((await fieldNamed(ws, CANDIDATE_FIELD)).retired_at, 'taken off');
    const live = (await db.query('select name from person_fields where workspace_id = $1 and retired_at is null', [ws])).rows.map((f) => f.name).sort();
    assert.deepEqual(live, NEUTRAL_FIELDS.map((f) => f.name).filter((n) => n !== CANDIDATE_FIELD).sort());

    // On the log: each once, by the first manager, after the campaign was made.
    const log = (await db.query('select action, entity_type, op, actor_id, payload from events where workspace_id = $1 order by seq', [ws])).rows;
    const mine = log.filter((e) => KIND_ACTIONS.includes(e.action));
    assert.deepEqual(mine.map((e) => e.action), KIND_ACTIONS);
    for (const e of mine) assert.equal(e.actor_id, manager.id, e.action);
    assert.deepEqual(parsed(mine[0].payload).words, { ...start.scale });
    assert.deepEqual(parsed(mine[1].payload), { threshold_cents: 100_000_000, notice: 'Gifts to this organization get no receipt.' });
    assert.equal(parsed(mine[2].payload).name, CANDIDATE_FIELD);
    assert.ok(log.findIndex((e) => e.action === 'site.seed') < log.findIndex((e) => e.action === 'scale.save'), 'after the website');
    assert.equal((await verifyChain(db, ws)).ok, true);
    // Each marked done, and no election day for an organization.
    const steps = await stepsOf(body.request_id);
    assert.deepEqual(steps.kind, { scale: true, receipts: true, field: true });
    assert.ok(!('pathtowin' in steps));
    assert.equal(await one('select 1 as x from path_to_win where workspace_id = $1', [ws]), undefined);

    // Outside B.C.: the rules 'none'.
    assert.equal((await one('select jurisdiction from workspaces where id = $1', [ws])).jurisdiction, 'none');
    assert.equal(parsed((await one('select settings from workspaces where id = $1', [ws])).settings).signedUp.kind, kind);

    // A link that has run out, or is no link, answers as it always has:
    // nothing about the account, a first one or not.
    const RUN_OUT = { error: 'That link has run out or was already used.' };
    await db.query("update password_resets set expires_at = now() - interval '1 minute' where user_id = $1", [manager.id]);
    for (const token of [r.json.link.token, 'f'.repeat(64), 'nope', null]) {
      const gone = await send('POST', '/api/auth/reset/check', { token });
      assert.deepEqual([gone.status, gone.json], [404, RUN_OUT], String(token));
    }
    await db.query("update password_resets set expires_at = now() + interval '7 days' where user_id = $1", [manager.id]);
    // The first link: the account has never had a password.
    const check = await send('POST', '/api/auth/reset/check', { token: r.json.link.token });
    assert.deepEqual([check.status, check.json], [200, { email: 'sam@example.org', first: true }]);
    // Signed in: one plain slate, in place of the server's two.
    const { cookie, me } = await signIn(r.json.link.token);
    assert.equal(me.role, 'manager');
    assert.ok(SLATES.length > 1, 'this server has more than one');
    assert.deepEqual(me.org.slates, [{ code: SLATES[0].code, label: 'General' }]);
    assert.equal(me.org.jurisdiction, 'none');
    const again = await send('GET', '/api/auth/me', undefined, cookie);
    assert.deepEqual(again.json.org.slates, [{ code: SLATES[0].code, label: 'General' }]);
    // The scale the app loads says the same words.
    const scale = await send('GET', '/api/scale', undefined, cookie);
    assert.deepEqual(scale.json.scale.steps.map((s) => s.word), Object.values(start.scale));
    // A gift gets no receipt.
    assert.equal(await receiptsForAGift(cookie, ws), 0);

    // A later link, once the password is chosen: not a first one.
    const later = await makeLink(db, manager.id);
    const next = await send('POST', '/api/auth/reset/check', { token: later.token });
    assert.deepEqual([next.status, next.json], [200, { email: 'sam@example.org' }]);
  });
}

test('a candidate: nothing changed, its election day saved, and the server’s own slates', async () => {
  await readyServer();
  const body = bodyFor('candidate', { campaign: { ...bodyFor('candidate').campaign, office: 'City council' } });
  const r = await setUp(body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ws = r.json.workspace_id;
  // As every campaign starts: the scale's own words, the receipt settings
  // never touched, every standard field on the profile.
  assert.equal(await scaleWords(ws), undefined);
  assert.equal(await one('select 1 as x from receipt_settings where workspace_id = $1', [ws]), undefined);
  assert.equal((await fieldNamed(ws, CANDIDATE_FIELD)).retired_at, null);
  assert.deepEqual(await kindCounts(ws), [0, 0, 0]);
  const steps = await stepsOf(body.request_id);
  assert.ok(!('kind' in steps), 'no mark for a kind with nothing to start with');
  assert.deepEqual(Object.keys(steps).sort(), ['created', 'link', 'pathtowin', 'settings', 'signup', 'site', 'workspace']);
  // The election day, where the path to win counts from.
  const day = await one('select election_day from path_to_win where workspace_id = $1', [ws]);
  assert.equal(new Date(day.election_day).toISOString().slice(0, 10), '2027-10-25');
  // A place outside B.C.: the rules 'none', whatever the kind.
  assert.equal((await one('select jurisdiction from workspaces where id = $1', [ws])).jurisdiction, 'none');
  assert.equal(process.env.BASE_JURISDICTION, 'none');

  const check = await send('POST', '/api/auth/reset/check', { token: r.json.link.token });
  assert.deepEqual(check.json, { email: 'sam@example.org', first: true });
  const { cookie, me } = await signIn(r.json.link.token);
  assert.deepEqual(me.org.slates, SLATES);
  assert.equal(me.org.jurisdiction, 'none');
  // An election's gift gets its receipt.
  assert.equal(await receiptsForAGift(cookie, ws), 1);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('the same set-up again: nothing is changed twice; stopped part-way, only what is not marked is done', async () => {
  await readyServer();
  const body = bodyFor('organization');
  const first = await setUp(body);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const ws = first.json.workspace_id;
  assert.deepEqual(await kindCounts(ws), [1, 1, 1]);
  const logged = await actionCounts(ws);
  for (let i = 0; i < 3; i += 1) {
    const r = await setUp(body);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.resumed, true);
  }
  assert.deepEqual(await actionCounts(ws), logged, 'nothing on the log twice');
  assert.deepEqual((await stepsOf(body.request_id)).kind, { scale: true, receipts: true, field: true });

  // As if the process ended after the scale: the other two not marked,
  // their changes not made.
  await db.query("update bootstrap_runs set steps = jsonb_set(steps, '{kind}', '{\"scale\": true}'::jsonb) where request_id = $1", [body.request_id]);
  await db.query('delete from receipt_settings where workspace_id = $1', [ws]);
  await db.query('update person_fields set retired_at = null where workspace_id = $1 and name = $2', [ws, CANDIDATE_FIELD]);
  const r = await setUp(body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(await kindCounts(ws), [1, 2, 2], 'the scale once, the two not marked again');
  assert.deepEqual((await stepsOf(body.request_id)).kind, { scale: true, receipts: true, field: true });
  assert.ok((await fieldNamed(ws, CANDIDATE_FIELD)).retired_at);
  assert.equal(Number((await one('select threshold_cents from receipt_settings where workspace_id = $1', [ws])).threshold_cents), 100_000_000);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('the same set-up twice at once: one workspace, and each change once', async () => {
  await readyServer();
  const body = bodyFor('fundraising');
  const [a, b] = await Promise.all([setUp(body), setUp(body)]);
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal(a.json.workspace_id, b.json.workspace_id);
  const ws = a.json.workspace_id;
  assert.deepEqual(await kindCounts(ws), [1, 1, 1]);
  assert.deepEqual((await stepsOf(body.request_id)).kind, { scale: true, receipts: true, field: true });
  assert.deepEqual(await scaleWords(ws), { ...KIND_START.fundraising.scale });
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('a change that fails is left out and said: the others are made, the set-up ends with a link that works, and a repeat does not try it again', async () => {
  await readyServer();
  const real = ACTIONS['receipt.settings'];
  const body = bodyFor('organization');
  let ws;
  let r;
  try {
    // It writes, then fails: its write is undone.
    ACTIONS['receipt.settings'] = {
      ...real,
      handler: async (...args) => { await real.handler(...args); throw new Error('receipts could not be saved'); },
    };
    r = await setUp(body);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    ws = r.json.workspace_id;
    assert.deepEqual((await stepsOf(body.request_id)).kind, { scale: true, receipts: { skipped: 'receipts could not be saved' }, field: true });
    assert.deepEqual(await kindCounts(ws), [1, 0, 1]);
    assert.equal(await one('select 1 as x from receipt_settings where workspace_id = $1', [ws]), undefined, 'nothing half-made');
    assert.deepEqual(await scaleWords(ws), { ...KIND_START.organization.scale });
    assert.ok((await fieldNamed(ws, CANDIDATE_FIELD)).retired_at);
    assert.ok((await one('select finished_at from bootstrap_runs where request_id = $1', [body.request_id])).finished_at, 'the set-up finished');
    assert.equal((await verifyChain(db, ws)).ok, true);
  } finally {
    ACTIONS['receipt.settings'] = real;
  }
  // The same set-up again, the action working: what was left out stays the
  // manager's to do. Nothing is tried twice.
  const again = await setUp(body);
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.deepEqual(await kindCounts(ws), [1, 0, 1]);
  assert.equal((await stepsOf(body.request_id)).kind.receipts.skipped, 'receipts could not be saved');
  // The link works: the manager is in, and can turn receipts off from the app.
  const check = await send('POST', '/api/auth/reset/check', { token: again.json.link.token });
  assert.deepEqual(check.json, { email: 'sam@example.org', first: true });
  const { cookie } = await signIn(again.json.link.token);
  const saved = await act(cookie, 'receipt.settings', { threshold_cents: NO_RECEIPT_CENTS, notice: NO_RECEIPT_NOTICE });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
});

test('applyKindStart: nothing for the other kinds; a field already off is said and skipped; an action not registered is skipped', async () => {
  await readyServer();
  const r = await setUp(bodyFor('candidate'));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ws = r.json.workspace_id;
  const userId = (await one('select id from users where email = $1', ['sam@example.org'])).id;
  for (const kind of ['candidate', 'slate', 'nomination', 'business', undefined]) {
    assert.deepEqual(await applyKindStart(db, { workspaceId: ws, userId, kind }), { done: [], skipped: [] }, String(kind));
  }
  assert.deepEqual(await kindCounts(ws), [0, 0, 0]);
  // By itself, with nothing marked: the three changes.
  assert.deepEqual(await applyKindStart(db, { workspaceId: ws, userId, kind: 'organization' }), { done: ['scale', 'receipts', 'field'], skipped: [] });
  // Again: the field is off already, so there is nothing to take off.
  const again = await applyKindStart(db, { workspaceId: ws, userId, kind: 'organization', settled: { scale: true, receipts: true } });
  assert.deepEqual(again, { done: [], skipped: [{ change: 'field', why: `no field called “${CANDIDATE_FIELD}” on the profile` }] });
  assert.deepEqual(await kindCounts(ws), [1, 1, 1]);
  // An action this server does not have: skipped, the others made.
  const real = ACTIONS['scale.save'];
  try {
    delete ACTIONS['scale.save'];
    const out = await applyKindStart(db, { workspaceId: ws, userId, kind: 'fundraising', settled: { field: true } });
    assert.deepEqual(out.done, ['receipts']);
    assert.deepEqual(out.skipped.map((s) => s.change), ['scale']);
  } finally { ACTIONS['scale.save'] = real; }
  // also() answering false: the change is undone and counts as neither.
  const undone = await applyKindStart(db, { workspaceId: ws, userId, kind: 'fundraising', settled: { receipts: true, field: true }, also: async () => false });
  assert.deepEqual(undone, { done: [], skipped: [] });
  assert.deepEqual(await scaleWords(ws), { ...KIND_START.organization.scale }, 'the fundraising words were undone');
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('only a manager of the campaign makes the changes: anyone else changes nothing, and nothing is on the log in their name', async () => {
  await readyServer();
  const r = await setUp(bodyFor('candidate'));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ws = r.json.workspace_id;
  const manager = (await one('select id from users where email = $1', ['sam@example.org'])).id;
  // Someone with an account here and no place on the team, and a member of staff.
  const stranger = newId();
  const staff = newId();
  await db.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [stranger, 'lee@example.org', 'Lee Example', 'none']);
  await db.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [staff, 'kai@example.org', 'Kai Example', 'none']);
  await db.query('insert into memberships (user_id, workspace_id, role) values ($1, $2, $3)', [staff, ws, 'staff']);
  const before = await actionCounts(ws);
  const leftOut = CHANGES.map((c) => ({ change: c.name, why: NOT_A_MANAGER }));
  for (const [who, userId, workspaceId] of [
    ['no place on the team', stranger, ws], ['staff', staff, ws], ['a campaign that is not here', manager, newId()],
    ['no one', null, ws], ['not an id', 'sam@example.org', ws],
  ]) {
    assert.deepEqual(await applyKindStart(db, { workspaceId, userId, kind: 'organization' }), { done: [], skipped: leftOut }, who);
  }
  // What was settled before is not said again.
  assert.deepEqual(
    await applyKindStart(db, { workspaceId: ws, userId: staff, kind: 'organization', settled: { scale: true, field: { skipped: 'x' } } }),
    { done: [], skipped: [{ change: 'receipts', why: NOT_A_MANAGER }] },
  );
  assert.deepEqual(await actionCounts(ws), before, 'nothing on the log');
  assert.equal(await scaleWords(ws), undefined);
  assert.equal(await one('select 1 as x from receipt_settings where workspace_id = $1', [ws]), undefined);
  assert.equal((await fieldNamed(ws, CANDIDATE_FIELD)).retired_at, null);
  assert.equal((await one('select count(*)::int as n from events where actor_id = any($1::uuid[])', [[stranger, staff]])).n, 0);
  // The manager's own: made, and on the log as theirs.
  assert.deepEqual(await applyKindStart(db, { workspaceId: ws, userId: manager, kind: 'organization' }), { done: ['scale', 'receipts', 'field'], skipped: [] });
  assert.deepEqual(await kindCounts(ws), [1, 1, 1]);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('a repeat that names another kind changes nothing: the words, the settings and the slate stay one kind’s', async () => {
  // A candidate's set-up, sent again as an organization's.
  await readyServer();
  const body = bodyFor('candidate');
  const first = await setUp(body);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const ws = first.json.workspace_id;
  const again = await setUp({ ...bodyFor('organization'), request_id: body.request_id });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.resumed, true);
  assert.deepEqual(await kindCounts(ws), [0, 0, 0]);
  assert.equal(await scaleWords(ws), undefined);
  assert.equal(await one('select 1 as x from receipt_settings where workspace_id = $1', [ws]), undefined);
  assert.equal((await fieldNamed(ws, CANDIDATE_FIELD)).retired_at, null);
  assert.ok(!('kind' in (await stepsOf(body.request_id))));
  assert.equal(parsed((await one('select settings from workspaces where id = $1', [ws])).settings).signedUp.kind, 'candidate');
  const { me } = await signIn(again.json.link.token);
  assert.deepEqual(me.org.slates, SLATES);

  // An organization's, stopped before its changes were made, sent again as
  // a fundraising campaign's: none of the other kind's words.
  await readyServer();
  const org = bodyFor('organization');
  const made = await setUp(org);
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const ws2 = made.json.workspace_id;
  await db.query("update bootstrap_runs set steps = steps - 'kind' where request_id = $1", [org.request_id]);
  const other = await setUp({ ...bodyFor('fundraising'), request_id: org.request_id });
  assert.equal(other.status, 200, JSON.stringify(other.json));
  assert.deepEqual(await kindCounts(ws2), [1, 1, 1]);
  assert.deepEqual(await scaleWords(ws2), { ...KIND_START.organization.scale });
  assert.ok(!('kind' in (await stepsOf(org.request_id))));
  // The same one again, as it was first sent: what is not marked is made.
  const same = await setUp(org);
  assert.equal(same.status, 200, JSON.stringify(same.json));
  assert.deepEqual((await stepsOf(org.request_id)).kind, { scale: true, receipts: true, field: { skipped: `no field called “${CANDIDATE_FIELD}” on the profile` } });
  assert.deepEqual(await scaleWords(ws2), { ...KIND_START.organization.scale });
  assert.equal((await verifyChain(db, ws2)).ok, true);
});

test('a campaign made with the sign-up service’s secret (v1): an organization there gets none of this, and the server’s own slates', async () => {
  await readyServer();
  const SECRET = 'a-set-up-secret-of-32-characters-or-more';
  const from = process.env.BOOTSTRAP_FROM;
  let made;
  try {
    delete process.env.BOOTSTRAP_FROM;
    process.env.BOOTSTRAP_SECRET = SECRET;
    const res = await app.request('/api/ops/bootstrap', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': nextIp(), authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({
        host: 'riverton-forward.base.win', plan: 'free', template: 'organization',
        campaign: { name: 'Riverton Forward', type: 'organization', office: '', country: 'Canada', region: 'ON', city: 'Ottawa', election_date: '' },
        admin: { name: 'Sam Example', email: 'sam@example.org', phone: '' },
        terms: { version: '2026-12-04', accepted_at: '2026-12-04T18:00:00.000Z' },
      }),
    });
    made = { status: res.status, json: await res.json().catch(() => null) };
  } finally {
    delete process.env.BOOTSTRAP_SECRET;
    process.env.BOOTSTRAP_FROM = from;
  }
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.deepEqual(Object.keys(made.json), ['sign_in_url']);
  const ws = (await one('select id, settings from workspaces'));
  assert.equal(parsed(ws.settings).signedUp.template, 'organization');
  assert.ok(!('kind' in parsed(ws.settings).signedUp));
  // As every campaign starts.
  assert.deepEqual(await kindCounts(ws.id), [0, 0, 0]);
  assert.equal(await scaleWords(ws.id), undefined);
  assert.equal(await one('select 1 as x from receipt_settings where workspace_id = $1', [ws.id]), undefined);
  assert.equal((await fieldNamed(ws.id, CANDIDATE_FIELD)).retired_at, null);
  assert.equal((await one('select count(*)::int as n from bootstrap_runs')).n, 0);
  const token = made.json.sign_in_url.match(/#t=([0-9a-f]{64})$/)?.[1];
  assert.ok(token);
  // Its manager has never had a password either, so the screen says so.
  const check = await send('POST', '/api/auth/reset/check', { token });
  assert.deepEqual([check.status, check.json], [200, { email: 'sam@example.org', first: true }]);
  const { cookie, me } = await signIn(token);
  assert.deepEqual(me.org.slates, SLATES);
  assert.equal(await receiptsForAGift(cookie, ws.id), 1);
});

test('the Reset screen: a first password has its own words, and a new one keeps the words it had', () => {
  assert.deepEqual(authWords, {
    'auth.first.title': 'Choose your password',
    'auth.first.save': 'Save and continue',
    'auth.first.hint': 'Use at least 8 characters. A password manager can make and keep one for you.',
    'auth.first.done': 'Password saved. You’re signed in.',
  });
  const screen = readFileSync(new URL('../../web/src/pages/Reset.jsx', import.meta.url), 'utf8');
  // First only when the server says so, and each line only then.
  assert.ok(screen.includes('const first = check.data?.first === true;'));
  for (const key of Object.keys(authWords)) {
    assert.equal(screen.split(`t('${key}')`).length, 2, `${key}: used once`);
    assert.ok(screen.includes(`first ? t('${key}') : `), `${key}: only for a first password`);
  }
  for (const words of ['Choose a new password', 'Save password', '8 or more characters.', 'Password changed. You’re signed out everywhere else.']) {
    assert.ok(screen.includes(`'${words}'`), words);
  }
});
