// The demo scope (server/lib/demoscope.js): on the demo where every visitor
// has a private sample of their own, each request and each background job
// answers with its own sample's name, rules, place, map and look, however
// they interleave, and a request with no sign-in is never answered with
// somebody's sample. A sample past its end answers 410.
// That nothing changed for a client's server or staging is
// demo-unchanged.test.js.
process.env.BASE_SLATES = 'council:City council,school_board:School board,main:Main campaign';
import { test, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { freshDb, fromNothing, Client } = await import('./helpers.js');
const { app } = await import('../index.js');
const { demoOn, lockDemo, _unlockDemoForTest } = await import('../lib/demoguard.js');
const { inSandbox, withPack, sandboxOver, sandboxId, registerPackLoader, packFor } = await import('../lib/demoscope.js');
// Sign-up is closed on the demo (routes/auth.js): a test's campaign there is made as a visitor's sample is.
const { bareSample } = await import('./demo-helpers.js');
const { DEMO_ENDED, demoGate } = await import('../lib/demogate.js');
const { csvStream } = await import('../lib/csv.js');
const { Hono } = await import('hono');
const org = await import('../lib/org.js');
const { preset, brandHas } = await import('../lib/preset.js');
const { defaultCandidates } = await import('../../shared/scale.js');
const { registerJob, enqueueJob, runDueJobs } = await import('../lib/jobs.js');
const { SESSION_COOKIE } = await import('../lib/auth.js');

// Two made-up places and kinds, as the packs will give them (DEMO.md 3.9.1).
const PACKS = {
  calgary: {
    name: 'Amalgamated Kite Menders, Local 000', jurisdiction: 'sample-calgary', tz: 'America/Edmonton', city: 'Calgary', region: 'AB',
    box: [50.99, -114.15, 51.09, -114.0], zoom: 12, currency: 'CAD', locale: 'en-CA', slates: [{ code: 'main', label: 'Members' }], candidates: [],
    demo: { kind: 'union', place: 'calgary', label: 'Union · Calgary', start: '/people', tryThis: ['Open People'], areasOff: ['money'] },
    preset: { training: { label: 'Talking to co-workers' }, fields: { languages: ['English', 'French'] }, site: { words: { headline: 'Sample local' } } },
  },
  seattle: {
    name: 'Sample Campaign for Seattle', jurisdiction: 'sample-seattle', tz: 'America/Los_Angeles', city: 'Seattle', region: 'WA',
    box: [47.55, -122.4, 47.7, -122.25], currency: 'USD', locale: 'en-US', slates: [{ code: 'council', label: 'City council' }, { code: 'made_up', label: 'Not this server’s' }],
    candidates: [{ code: '4A', name: 'Avendrel', label: 'Opposed — Lantern Quay Electors / Tamsin Avendrel' }],
    demo: { kind: 'political', place: 'seattle', label: 'Political campaign · Seattle' },
  },
};
const SETTINGS = [...new Set(['NODE_ENV', 'RENDER', 'BASE_OPEN_SIGNUP', 'BASE_DEMO_EMAIL', 'BASE_FRAME_HOSTS', 'BASE_SAMPLE', 'BASE_JURISDICTION', 'BASE_CANDIDATES', 'BASE_ENV', 'DEMO_SANDBOXES', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_TZ', 'BASE_CITY', 'BASE_PROVINCE', 'BASE_GEO_BOUNDS', 'BASE_CLOCK_SHIFT_MS'])];
let kept; let db;
before(() => {
  // The loader the sandbox lane will register: the pack by the sample's place, ending when the sign-in does.
  registerPackLoader(({ settings, endsAt }) => {
    const p = PACKS[settings.demo?.place];
    return p ? { ...p, demo: { ...p.demo, endsAt } } : null;
  });
});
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
// The demo, locked, with a sample in each place: → { calgary: { c, ws }, seattle: { c, ws } }.
const twoSamples = async () => {
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', BASE_ORG_NAME: 'Sample Organization', BASE_OPEN_SIGNUP: '1' });
  assert.equal(await lockDemo(db), null);
  const out = {};
  for (const place of ['calgary', 'seattle']) {
    const c = new Client();
    assert.equal((await bareSample(c, db, { workspaceName: `${place} sample` })).status, 201);
    const ws = (await c.get('/api/auth/me')).json.workspace.id;
    await db.query('update workspaces set settings = settings || $2::jsonb where id = $1', [ws, JSON.stringify({ demo: { kind: PACKS[place].demo.kind, place } })]);
    out[place] = { c, ws };
  }
  return out;
};
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
// What the readers say, with a pause in the middle so two askers overlap.
const said = async (pause) => {
  const first = { name: org.orgName(), tz: org.timeZone() };
  await tick(pause);
  return {
    ...first, jurisdiction: org.jurisdiction(), city: org.city(), province: org.province(), bounds: org.geoBounds(), box: org.geoBox(), map: org.mapHome(),
    out: org.orgOut(), candidates: preset().candidates.map((c) => c.code), scale: defaultCandidates().map((c) => c.code), presetCity: preset().org.city,
    training: preset().training.label, languages: preset().fields.languages, words: preset().site.words, id: sandboxId(),
  };
};

test('two samples, asked at once and interleaved: each answers with its own name, rules, time zone, place, map, slates, currency and opponents', async () => {
  const s = await twoSamples();
  const asks = [];
  for (let i = 0; i < 12; i += 1) {
    const place = i % 2 ? 'calgary' : 'seattle';
    asks.push(inSandbox(db, s[place].ws, () => said((i * 7) % 5)).then((got) => ({ place, got })));
  }
  for (const { place, got } of await Promise.all(asks)) {
    const p = PACKS[place];
    assert.equal(got.id, s[place].ws);
    assert.equal(got.name, p.name);
    assert.equal(got.tz, p.tz);
    assert.equal(got.jurisdiction, p.jurisdiction);
    assert.equal(got.city, p.city);
    assert.equal(got.presetCity, p.city);
    assert.equal(got.province, p.region);
    assert.deepEqual(got.box, p.box);
    assert.deepEqual(got.map.bounds, [[p.box[0], p.box[1]], [p.box[2], p.box[3]]]);
    assert.deepEqual(got.candidates, p.candidates.map((c) => c.code));
    assert.deepEqual(got.scale, p.candidates.map((c) => c.code), 'the rating scale starts from the sample’s own made-up opponents');
    assert.equal(got.out.name, p.name);
    assert.equal(got.out.currency, p.currency);
    assert.equal(got.out.locale, p.locale);
    assert.equal(got.out.env, 'demo');
    assert.equal(got.out.demo.kind, p.demo.kind);
    assert.equal(got.out.demo.label, p.demo.label);
  }
  // The details, once each.
  const cal = await inSandbox(db, s.calgary.ws, () => said(0));
  assert.equal(cal.map.zoom, 12, 'the pack’s own zoom');
  assert.deepEqual(cal.out.slates, [{ code: 'main', label: 'Members' }], 'its own slate, with its own label');
  assert.deepEqual(cal.out.demo, { kind: 'union', place: 'calgary', label: 'Union · Calgary', endsAt: null, start: '/people', tryThis: ['Open People'], areasOff: ['money'] });
  assert.equal(cal.training, 'Talking to co-workers');
  assert.deepEqual(cal.languages, ['English', 'French']);
  assert.deepEqual(cal.words, { headline: 'Sample local' });
  const sea = await inSandbox(db, s.seattle.ws, () => said(0));
  assert.equal(sea.map.zoom, org.zoomForBox(PACKS.seattle.box), 'no zoom given: worked out from the area');
  assert.deepEqual(sea.out.slates, [{ code: 'council', label: 'City council' }], 'only slates this server takes');
  assert.equal(sea.training, 'Training');
  assert.deepEqual(sea.out.demo.tryThis, []);
  // A sample's preset holds nothing of any client's.
  await inSandbox(db, s.seattle.ws, () => {
    assert.equal(preset().key, 'base');
    assert.equal(preset().sample, null);
    assert.equal(brandHas('membership'), false);
    assert.ok(Object.isFrozen(preset()) && Object.isFrozen(preset().candidates));
    assert.equal(preset(), preset(), 'made once for a pack');
  });
});

test('outside any sample the demo’s server answers with its own neutral settings, and an id that is no sample’s runs as it would have', async () => {
  const s = await twoSamples();
  assert.equal(sandboxOver(), null);
  assert.equal(org.orgName(), 'Sample Organization');
  assert.equal(org.timeZone(), 'America/Vancouver');
  assert.equal(org.geoBox(), null);
  assert.deepEqual(preset().candidates, []);
  assert.ok(!('demo' in org.orgOut()) && !('currency' in org.orgOut()));
  assert.equal(await inSandbox(db, '00000000-0000-4000-8000-00000000dead', () => sandboxOver()), null);
  assert.equal(await inSandbox(db, null, () => org.orgName()), 'Sample Organization');
  // The scope ends with the call that entered it.
  await inSandbox(db, s.calgary.ws, () => org.orgName());
  assert.equal(sandboxOver(), null);
  // A sample with no pack of its own (a place the loader does not know) is its own row: its name, its rules’ name, its time zone.
  const c = new Client();
  await bareSample(c, db, { workspaceName: 'A sample with no pack', jurisdiction: 'federal' });
  const ws = (await c.get('/api/auth/me')).json.workspace.id;
  const own = await inSandbox(db, ws, () => org.orgOut());
  assert.equal(own.name, 'A sample with no pack');
  assert.equal(own.jurisdiction, 'federal');
  assert.equal(own.currency, 'CAD');
  assert.deepEqual(own.demo, { kind: null, place: null, label: null, endsAt: null, start: null, tryThis: [], areasOff: [] });
});

test('through the app: each visitor’s requests, at once, are told their own sample; a visitor with no sign-in is told nobody’s', async () => {
  const s = await twoSamples();
  const asks = [];
  for (let i = 0; i < 10; i += 1) {
    const place = i % 2 ? 'calgary' : 'seattle';
    asks.push(s[place].c.get('/api/auth/me').then((r) => ({ place, r })));
    asks.push(new Client().get('/api/auth/setup').then((r) => ({ place: null, r })));
  }
  for (const { place, r } of await Promise.all(asks)) {
    assert.equal(r.status, 200);
    if (!place) {
      assert.equal(r.json.org.name, 'Sample Organization');
      assert.ok(!('demo' in r.json.org), 'no sample’s details without a sign-in');
      continue;
    }
    const p = PACKS[place];
    assert.equal(r.json.org.name, p.name);
    assert.equal(r.json.org.tz, p.tz);
    assert.equal(r.json.org.currency, p.currency);
    assert.equal(r.json.org.demo.kind, p.demo.kind);
    assert.match(r.json.org.demo.endsAt, /^\d{4}-\d\d-\d\dT/, 'when the sample ends: when its sign-in does');
    assert.equal(r.json.workspace.id, s[place].ws);
  }
});

test('an answer that is streamed is read as its own sample to the last row, long after the request’s handler has returned', async () => {
  const s = await twoSamples();
  // The real gate in front of a route that streams, as the quick reports' CSV does.
  const streamed = new Hono();
  streamed.use('*', demoGate);
  streamed.get('/rows.csv', (c) => csvStream(c, 'rows', ['name', 'tz', 'sample'], (async function* pages() {
    for (let i = 0; i < 3; i += 1) { await tick(2); yield [[org.orgName(), org.timeZone(), sandboxId()]]; }
  })()));
  const read = async (place) => (await (await streamed.request('/rows.csv', { headers: { cookie: s[place].c.cookie } })).text()).trim().split('\r\n').slice(1);
  const [calgary, seattle] = await Promise.all([read('calgary'), read('seattle')]);
  for (const [place, rows] of [['calgary', calgary], ['seattle', seattle]]) {
    assert.equal(rows.length, 3);
    const cell = (v) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    for (const row of rows) assert.equal(row, `${cell(PACKS[place].name)},${PACKS[place].tz},${s[place].ws}`, `${place}: every row, not only the first`);
  }
  // With no sign-in: nobody's sample, on every row.
  const none = (await (await streamed.request('/rows.csv')).text()).trim().split('\r\n').slice(1);
  assert.deepEqual(none, Array(3).fill('Sample Organization,America/Vancouver,'));
});

const seen = [];
registerJob('demo.scope.probe', async (dbx, job) => {
  const first = org.orgName();
  await tick(3);
  seen.push({ ws: job.workspace_id, name: first, tz: org.timeZone(), again: org.orgName(), id: sandboxId() });
  // Work handed back to the runner still runs as its sample.
  return { later: tick(3).then(() => { seen.push({ ws: job.workspace_id, later: org.orgName() }); }) };
});

test('a background job runs as its own sample, and work it hands back does too', async () => {
  const s = await twoSamples();
  seen.length = 0;
  for (const place of ['calgary', 'seattle', 'calgary']) await enqueueJob(db, { workspaceId: s[place].ws, kind: 'demo.scope.probe' });
  assert.deepEqual(await runDueJobs(db), { ran: 3, failed: 0 });
  assert.equal(seen.length, 6);
  for (const row of seen) {
    const p = row.ws === s.calgary.ws ? PACKS.calgary : PACKS.seattle;
    if ('later' in row) { assert.equal(row.later, p.name); continue; }
    assert.equal(row.name, p.name);
    assert.equal(row.again, p.name);
    assert.equal(row.tz, p.tz);
    assert.equal(row.id, row.ws);
  }
  assert.equal(sandboxOver(), null, 'the runner itself is in no sample');
  // The runner woken from inside one visitor's request (runJobsSoon): each job is still its own sample's,
  // and what belongs to no sample runs in nobody's.
  seen.length = 0;
  await enqueueJob(db, { workspaceId: s.seattle.ws, kind: 'demo.scope.probe' });
  await inSandbox(db, s.calgary.ws, async () => {
    assert.equal(org.orgName(), PACKS.calgary.name);
    assert.deepEqual(await runDueJobs(db), { ran: 1, failed: 0 });
    assert.equal(await inSandbox(db, null, () => org.orgName()), 'Sample Organization');
    assert.equal(await inSandbox(db, '00000000-0000-4000-8000-00000000dead', () => org.orgName()), 'Sample Organization');
    assert.equal(org.orgName(), PACKS.calgary.name, 'and the request goes on as its own');
  });
  assert.deepEqual(seen.map((r) => r.name || r.later), [PACKS.seattle.name, PACKS.seattle.name]);
});

test('a sample past its end answers 410 to the app’s calls and the sign-in’s cookie is taken away; the other sample is untouched', async () => {
  const s = await twoSamples();
  // The sign-in ends when its sample does: 24 hours after it started (the sandbox lane sets this).
  await db.query(`update sessions set expires_at = now() + interval '24 hours' where workspace_id = $1`, [s.calgary.ws]);
  await db.query(`update demo_sandboxes set expires_at = now() + interval '30 hours' where workspace_id = $1`, [s.seattle.ws]);
  process.env.BASE_CLOCK_SHIFT_MS = String(24 * 3_600_000 - 60_000);
  assert.equal((await s.calgary.c.get('/api/auth/me')).status, 200, 'at 23:59 it is alive');
  process.env.BASE_CLOCK_SHIFT_MS = String(24 * 3_600_000 + 1000);
  const res = await app.request('/api/persons', { headers: { cookie: s.calgary.c.cookie } });
  assert.equal(res.status, 410);
  assert.deepEqual(await res.json(), { error: DEMO_ENDED, demoEnded: true });
  assert.match(res.headers.get('set-cookie') || '', new RegExp(`^${SESSION_COOKIE}=;`), 'the cookie is cleared');
  // A write gets the same answer, and writes nothing.
  const people = Number((await db.query('select count(*) as n from persons where workspace_id = $1', [s.calgary.ws])).rows[0].n);
  assert.equal((await s.calgary.c.action('person.create', { name: 'Too Late' })).status, 410);
  assert.equal(Number((await db.query('select count(*) as n from persons where workspace_id = $1', [s.calgary.ws])).rows[0].n), people);
  // What still answers: whether the server is up, and its version.
  assert.equal((await app.request('/api/health', { headers: { cookie: s.calgary.c.cookie } })).status, 200);
  assert.equal((await app.request('/api/version', { headers: { cookie: s.calgary.c.cookie } })).status, 200);
  // The other visitor's sample, started later, has time left: alive.
  assert.equal((await s.seattle.c.get('/api/auth/me')).json.org.name, PACKS.seattle.name);
  // A cookie that is nobody's sign-in is simply not signed in.
  assert.equal((await app.request('/api/auth/me', { headers: { cookie: `${SESSION_COOKIE}=${'0'.repeat(64)}` } })).status, 401);
});

test('withPack and packFor: the pieces the sandbox lane builds on', async () => {
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' });
  assert.equal(await lockDemo(db), null);
  const pack = packFor({ id: 'w1', name: 'Row name', jurisdiction: 'sample-calgary', settings: JSON.stringify({ tz: 'America/Edmonton', demo: { kind: 'union', place: 'calgary' } }), ends_at: '2026-12-02T08:00:00Z' });
  assert.equal(pack.name, PACKS.calgary.name);
  assert.equal(pack.demo.endsAt, '2026-12-02T08:00:00.000Z');
  assert.equal(withPack('w1', pack, () => org.orgOut().demo.endsAt), '2026-12-02T08:00:00.000Z');
  // Off the demo a pack in scope is never read: the same call answers from the settings.
  _unlockDemoForTest();
  process.env.BASE_ENV = 'production';
  assert.equal(demoOn(), false);
  assert.equal(withPack('w1', pack, () => sandboxOver()), null);
  assert.equal(withPack('w1', pack, () => org.orgName()), null);
});
