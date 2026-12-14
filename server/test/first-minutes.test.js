// Getting started on Today, for a campaign made at base.win/start
// (routes/api.js, the brief's activation). Its sign-up says what kind of
// organization it is and what it wants to do first (settings.signedUp.kind
// and first_use, as the signed set-up saves them: routes/bootstrap.js v2);
// the desk's first steps follow both, five at most, with what is done
// ticked. A campaign made any other way keeps the two steps it always had,
// exactly. The last test makes a campaign the real way, by a signed set-up.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Client, freshDb, fromNothing, own } from './helpers.js';
import { app } from '../index.js';
import { settingNames } from '../../shared/old-names.js';
import { ADOPTABLE } from '../lib/adopted.js';
import { BOOT_PREFIX } from '../lib/platformtoken.js';
import { signRequest } from './platform-token-sign.js';

const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${JSON.stringify(r.json)}`); return r.json; };
const tag = Math.random().toString(36).slice(2, 8);

const WORDS = {
  person: 'Add your first person',
  import: 'Bring in your list',
  website: 'Publish your website',
  event: 'Plan your first event',
  gift: 'Log your first gift',
  team: 'Invite a teammate',
};
// What every campaign had before, and every campaign not made at
// base.win/start still has: these two, and nothing else on the answer.
const AS_BEFORE = {
  steps: [
    { key: 'person', label: 'Add your first person', done: false },
    { key: 'gift', label: 'Log your first gift', done: false },
  ],
  complete: false,
};

let db;
let n = 0;
// A campaign, and what its sign-up said (as bootstrap v2 keeps it on the
// campaign's settings); with none, a campaign as every one is today.
const campaign = async (signedUp) => {
  const c = new Client();
  n += 1;
  const r = await c.signup({ workspaceName: `First minutes ${tag} ${n}`, email: own(`first.${tag}.${n}@example.org`) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const ws = r.json.workspace.id;
  if (signedUp !== undefined) {
    await db.query("update workspaces set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('signedUp', $2::jsonb) where id = $1", [ws, JSON.stringify(signedUp)]);
  }
  return { c, ws };
};
const signedUp = (kind, firstUse = []) => ({ via: 'base.win/start', plan: 'free', kind, first_use: firstUse });
const stepsOf = async (c) => ok(await c.get('/api/brief')).activation;
const keysOf = (a) => a.steps.map((s) => s.key);
const doneOf = (a) => a.steps.filter((s) => s.done).map((s) => s.key);
// Someone invited who joins: their own signed-in client and their id.
const join = async (mgr, role, who) => {
  const inv = ok(await mgr.action('member.invite', { email: own(`first.${who}.${tag}@example.org`), role }));
  const c = new Client();
  const j = ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${who} Example`, password: 'first-minutes-2026' }));
  return { c, id: j.user.id };
};

before(async () => { db = await freshDb(); });

test('a campaign not made at base.win/start keeps the two steps it had, exactly', async () => {
  const plain = await campaign();
  assert.deepEqual(await stepsOf(plain.c), AS_BEFORE);
  // A sign-up kept without a kind (the first set-up's own record), or with a
  // kind this server does not know: the same two.
  const v1 = await campaign({ via: 'base.win/start', plan: 'free', template: 'organization', first_use: ['website'] });
  assert.deepEqual(await stepsOf(v1.c), AS_BEFORE);
  for (const kind of ['party', '', null, 7, ['candidate'], 'constructor']) {
    const odd = await campaign({ via: 'base.win/start', kind, first_use: ['website'] });
    assert.deepEqual(await stepsOf(odd.c), AS_BEFORE, JSON.stringify(kind));
  }
  // …and they tick and finish as they always did.
  const p = await plain.c.createPerson('Grace Example');
  ok(await plain.c.action('gift.log', { person_id: p.id, amount_cents: 2500, date: '2026-03-01' }));
  assert.deepEqual(await stepsOf(plain.c), { steps: AS_BEFORE.steps.map((s) => ({ ...s, done: true })), complete: true });
});

test('each kind has its own order, five steps at most', async () => {
  const election = ['person', 'import', 'website', 'event', 'team'];
  const orders = {
    candidate: election,
    slate: election,
    nomination: election,
    organization: ['person', 'import', 'website', 'event', 'gift'],
    fundraising: ['gift', 'person', 'import', 'website', 'event'],
  };
  for (const [kind, keys] of Object.entries(orders)) {
    const { c } = await campaign(signedUp(kind));
    const a = await stepsOf(c);
    const gift = kind === 'organization' || kind === 'fundraising' ? 'Log your first donation' : WORDS.gift;
    assert.deepEqual(a, {
      steps: keys.map((key) => ({ key, label: key === 'gift' ? gift : WORDS[key], done: false })),
      complete: false, whole: true, show: true,
    }, kind);
  }
  // No first choices kept at all: still the kind's order.
  const bare = await campaign({ kind: 'candidate' });
  assert.deepEqual(keysOf(await stepsOf(bare.c)), election);
});

test('what they chose to do first comes first, then the kind’s order', async () => {
  const cases = [
    ['candidate', ['donations'], ['gift', 'person', 'import', 'website', 'event']],
    ['candidate', ['people', 'website'], ['person', 'website', 'import', 'event', 'team']],
    ['slate', ['volunteers', 'events', 'email'], ['team', 'event', 'import', 'person', 'website']],
    ['nomination', ['email'], ['import', 'person', 'website', 'event', 'team']],
    ['organization', ['events', 'volunteers'], ['event', 'team', 'person', 'import', 'website']],
    ['organization', ['website'], ['website', 'person', 'import', 'event', 'gift']],
    ['fundraising', ['website', 'people'], ['website', 'person', 'gift', 'import', 'event']],
    ['fundraising', ['donations'], ['gift', 'person', 'import', 'website', 'event']],
    // Anything that is not one of the six choices is passed over, and a
    // choice made twice counts once.
    ['organization', ['donations', 'parades', 7, null, 'donations', 'website'], ['gift', 'website', 'person', 'import', 'event']],
    ['organization', 'website', ['person', 'import', 'website', 'event', 'gift']],
    ['organization', { 0: 'website' }, ['person', 'import', 'website', 'event', 'gift']],
  ];
  for (const [kind, firstUse, keys] of cases) {
    const { c } = await campaign(signedUp(kind, firstUse));
    const a = await stepsOf(c);
    assert.deepEqual(keysOf(a), keys, `${kind} ${JSON.stringify(firstUse)}`);
    assert.equal(a.steps.find((s) => s.key === 'gift')?.label ?? null,
      keys.includes('gift') ? (kind === 'organization' || kind === 'fundraising' ? 'Log your first donation' : 'Log your first gift') : null);
  }
});

test('each step is ticked once it is done, from the campaign’s own rows; all done, the card goes', async () => {
  const { c, ws } = await campaign(signedUp('organization', ['events']));
  const other = await campaign(signedUp('organization', ['events']));
  let a = await stepsOf(c);
  assert.deepEqual(keysOf(a), ['event', 'person', 'import', 'website', 'gift']);
  assert.deepEqual(doneOf(a), []);

  // A person added by hand: that step only (no list was brought in).
  const p = await c.createPerson('Hana Example');
  assert.deepEqual(doneOf(await stepsOf(c)), ['person']);

  // A list brought in.
  const imp = ok(await c.post('/api/data/import', { rows: [{ name: 'Imported Example' }], file_name: 'list.csv' }));
  assert.equal(imp.created, 1);
  assert.deepEqual(doneOf(await stepsOf(c)), ['person', 'import']);

  // The website every campaign starts with is published as it is made:
  // that is not theirs to tick. A page they publish is.
  const site = ok(await c.get('/api/site'));
  assert.ok(site.pages.length > 0 && site.pages.every((pg) => pg.status === 'published'), 'the starter website is there, published');
  assert.deepEqual(doneOf(await stepsOf(c)), ['person', 'import']);
  const page = ok(await c.action('site.page.create', {
    title: `About us ${tag}`, modules: [{ id: 'txt1', kind: 'text', props: { title: 'Who we are', body: 'Neighbours, working together.' } }],
  })).page;
  assert.deepEqual(doneOf(await stepsOf(c)), ['person', 'import'], 'a draft is not published');
  ok(await c.action('site.page.publish', { id: page.id }));
  assert.deepEqual(doneOf(await stepsOf(c)), ['person', 'import', 'website']);

  // An event is a shift of kind Event; any other shift is not one.
  const at = new Date(Date.now() + 7 * 86_400_000).toISOString();
  ok(await c.action('shift.create', { title: 'Saturday canvass', starts_at: at, kind: 'canvass' }));
  assert.deepEqual(doneOf(await stepsOf(c)), ['person', 'import', 'website']);
  const ev = ok(await c.action('shift.create', { title: 'Spring open house', starts_at: at, kind: 'event' })).shift;
  a = await stepsOf(c);
  assert.deepEqual(doneOf(a), ['event', 'person', 'import', 'website']);
  assert.equal(a.complete, false);
  assert.equal(a.show, true);

  // The last one: every step ticked, and nothing left to show.
  ok(await c.action('gift.log', { person_id: p.id, amount_cents: 2500, date: '2026-03-01' }));
  a = await stepsOf(c);
  assert.deepEqual(a.steps.map((s) => s.done), [true, true, true, true, true]);
  assert.deepEqual({ complete: a.complete, whole: a.whole, show: a.show }, { complete: true, whole: true, show: false });

  // An event taken away is no longer one planned.
  ok(await c.action('shift.delete', { id: ev.id }));
  assert.deepEqual(doneOf(await stepsOf(c)), ['person', 'import', 'website', 'gift']);

  // None of it is another campaign's: the one beside it has done nothing.
  assert.deepEqual(doneOf(await stepsOf(other.c)), []);
  assert.notEqual(other.ws, ws);
});

test('a teammate: someone invited, or someone who joined; never base.win support’s own account', async () => {
  const { c, ws } = await campaign(signedUp('candidate', ['volunteers']));
  assert.deepEqual(keysOf(await stepsOf(c)), ['team', 'person', 'import', 'website', 'event']);
  assert.deepEqual(doneOf(await stepsOf(c)), []);
  // Support's account on the campaign (ext/operator) is not a teammate.
  const support = randomUUID();
  await db.query("insert into users (id, email, name, password_hash, support) values ($1, $2, 'base.win support', 'none', true)", [support, own(`first.support.${tag}@example.org`)]);
  await db.query("insert into memberships (user_id, workspace_id, role) values ($1, $2, 'manager')", [support, ws]);
  assert.deepEqual(doneOf(await stepsOf(c)), []);
  // An invitation sent: done, before anyone joins.
  const inv = ok(await c.action('member.invite', { email: own(`first.invited.${tag}@example.org`), role: 'volunteer' }));
  assert.ok(inv.joinUrl);
  assert.deepEqual(doneOf(await stepsOf(c)), ['team']);
  // …and with the invitations gone, a second member still counts.
  const two = await campaign(signedUp('candidate', ['volunteers']));
  await join(two.c, 'staff', 'second');
  await db.query('delete from invites where workspace_id = $1', [two.ws]);
  assert.deepEqual(doneOf(await stepsOf(two.c)), ['team']);
});

test('a volunteer gets no steps; a desk person without Donations has no gift step', async () => {
  const { c } = await campaign(signedUp('fundraising'));
  assert.deepEqual(keysOf(await stepsOf(c)), ['gift', 'person', 'import', 'website', 'event']);
  const vol = await join(c, 'volunteer', 'vol');
  const v = ok(await vol.c.get('/api/brief'));
  assert.equal(v.activation, null);
  assert.ok(!JSON.stringify(v).includes('Log your first'));
  // Staff see the same list as the manager…
  const staff = await join(c, 'staff', 'staff');
  assert.deepEqual(keysOf(await stepsOf(staff.c)), ['gift', 'person', 'import', 'website', 'event']);
  // …until Donations is not theirs: whether a gift was logged is not said,
  // and the list is still five.
  ok(await c.action('permission.member.set', { user_id: staff.id, grant: [], deny: ['money'] }));
  const a = await stepsOf(staff.c);
  assert.deepEqual(keysOf(a), ['person', 'import', 'website', 'event', 'team']);
  assert.ok(!JSON.stringify(a).includes('donation'));
  assert.deepEqual(keysOf(await stepsOf(c)), ['gift', 'person', 'import', 'website', 'event'], 'the manager’s is as it was');
});

test('the card is for a new campaign: after 30 days it is no longer shown, done or not', async () => {
  const { c, ws } = await campaign(signedUp('candidate'));
  await db.query("update workspaces set created_at = now() - interval '29 days' where id = $1", [ws]);
  assert.equal((await stepsOf(c)).show, true);
  await db.query("update workspaces set created_at = now() - interval '31 days' where id = $1", [ws]);
  const a = await stepsOf(c);
  assert.equal(a.show, false);
  assert.equal(a.complete, false);
  assert.equal(a.whole, true);
  assert.equal(a.steps.length, 5);
});

// ── The page ──
// Today (web/src/pages/Today.jsx) draws what the brief sends. Read as it is
// written: the old card still goes by the old rule, the new one by what the
// server says, and every step the server can send has a place to go.
test('Today: the old card by its old rule; each new step has its place, and done ones are marked', () => {
  const today = readFileSync(new URL('../../web/src/pages/Today.jsx', import.meta.url), 'utf8');
  // As it was, for every campaign not made at base.win/start.
  assert.ok(today.includes("const STEP_ROUTES = { person: '/people?new=1', gift: '/money?new=1' };"));
  assert.ok(today.includes('const stepsLeft = (b.activation?.steps ?? []).filter((s) => !s.done);'));
  assert.ok(today.includes(': !b.activation?.complete && peopleTotal < 5 && stepsLeft.length > 0;'));
  assert.ok(today.includes(': (STEP_ROLES[s.key] ?? []).includes(role);'));
  // The new list only when the brief says whole, shown while it says show.
  assert.ok(today.includes('const startSteps = b.activation?.whole === true ?'));
  assert.ok(today.includes('? b.activation.show === true && startSteps.some((s) => !s.done)'));
  assert.ok(today.includes('me={startSteps ? me : null}'));
  // A place for each step: five by name, and an event by whether event pages are on.
  const places = today.slice(today.indexOf('const START_STEPS = {'), today.indexOf('const mayStart'));
  for (const key of Object.keys(WORDS).filter((k) => k !== 'event')) assert.match(places, new RegExp(`\\n  ${key}: \\{ to: [^,]+, area: '[a-z]+' \\},`), key);
  assert.match(places, /if \(key === 'event'\) return eventsOn\(me\) && hasArea\(me, 'events'\) \? \{ to: '\/gatherings\?new=1', area: 'events' \} : \{ to: '\/shifts\?new=1', area: 'shifts' \};/);
  // Done is a word from Today's catalogue, never written into the page.
  assert.ok(today.includes("{todayT('today.steps.done')} <span aria-hidden=\"true\">✓</span>"));
});
test('Today’s new word is in its catalogue', async () => {
  const { default: words } = await import('../../shared/i18n/en/today.js');
  assert.deepEqual(words, { 'today.steps.done': 'Done' });
});

// ── The real way in: a ready server, set up by a signed call ──
// As server/test/ops-bootstrap.test.js sends it: the vector's body, a B.C.
// candidate who chose people and the website to start with.
const PV = JSON.parse(readFileSync(new URL('./platform-token-vector.json', import.meta.url), 'utf8'));
const OWN = 'https://base-win-example.onrender.com';
const BODY = JSON.parse(PV.cases.find((k) => k.name === 'boot').body);
const ENV = ['BASE_ENV', 'BOOTSTRAP_SECRET', 'BASE_PATH', 'BASE_BRAND', 'BASE_DEMO_EMAIL', 'BASE_PLATFORM_PUBKEY', 'BOOTSTRAP_FROM', 'BASE_OWN_URL',
  'RENDER_EXTERNAL_URL', 'BASE_OPEN_SIGNUP', ...ADOPTABLE.flatMap((name) => settingNames(name))];
const keptEnv = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

describe('made by a signed set-up', () => {
  before(async () => {
    // An empty server, as a ready one is: no campaign, no address, no place.
    await fromNothing(db);
    for (const k of ENV) delete process.env[k];
    Object.assign(process.env, { BASE_BRAND: 'base', BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: PV.publicKey, BASE_OWN_URL: OWN });
  });
  after(() => {
    for (const [k, v] of Object.entries(keptEnv)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });

  test('the manager’s first Today has the steps for what they signed up as, their first choices first', async () => {
    assert.equal(BODY.kind, 'candidate');
    assert.deepEqual(BODY.first_use, ['people', 'website']);
    const raw = JSON.stringify(BODY);
    const token = signRequest({ signingKey: PV.signingKey, prefix: BOOT_PREFIX, aud: OWN, method: 'POST', path: '/api/ops/bootstrap', body: raw }).token;
    const res = await app.request('/api/ops/bootstrap', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.77', 'x-base-token': token }, body: raw,
    });
    const made = await res.json();
    assert.equal(res.status, 200, JSON.stringify(made));
    // The manager chooses a password with the link, which signs them in.
    const mgr = new Client();
    const used = ok(await mgr.post('/api/auth/reset', { token: made.link.token, password: 'a-new-password-2027' }));
    assert.equal(used.role, 'manager');
    const a = await stepsOf(mgr);
    // The website the set-up made is published already: not theirs to tick.
    assert.deepEqual(a, {
      steps: ['person', 'website', 'import', 'event', 'team'].map((key) => ({ key, label: WORDS[key], done: false })),
      complete: false, whole: true, show: true,
    });
    await mgr.createPerson('Jordan Example');
    assert.deepEqual(doneOf(await stepsOf(mgr)), ['person']);
  });
});
