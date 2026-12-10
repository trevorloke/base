// Staging's sample campaign (lib/samplecampaign.js): everyone in it is made
// up; it is made on an empty database, made again by itself when a release
// carries a newer SAMPLE_VERSION, and only ever over the demo account's own
// sample (G1 to G6 in the file's header); a new reset word starts it over;
// production never.
//
// Every case starts from nothing (wipe): under test:pg the file's cases
// share one database. The staging block's values are set before the server
// is loaded (shared/scale.js reads the opponents when it loads; the test
// helper sets Imagine Surrey's brand when none is set).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { stagingBlock, SAMPLE_PRINT, printNow } from './sample-prints.js';
import { findReal } from './real-names.js';
import * as CAST from '../lib/samplecast.js';

const BLOCK = stagingBlock();
delete BLOCK.NODE_ENV;
Object.assign(process.env, BLOCK);
const { freshDb, Client } = await import('./helpers.js');
const { app } = await import('../index.js');
const { bootstrap } = await import('../db/schema.js');
const { createSession, SESSION_COOKIE } = await import('../lib/auth.js');
const { seedSample, samplePeople, pinFor, demoOwnsIt, sampleMaking, rollSampleShifts, startSampleShifts, SAMPLE_VERSION, AREAS } = await import('../lib/samplecampaign.js');

const DEMO = BLOCK.BASE_DEMO_EMAIL;
const KEYS = ['BASE_ENV', 'BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'BASE_DEMO_EMAIL', 'BASE_OPEN_SIGNUP', 'BASE_BRAND'];
let kept; let db;
const wipe = async () => {
  await db.query('drop schema public cascade');
  await db.query('create schema public');
  await db.query('drop schema if exists sample_meta cascade');
  await bootstrap(db);
};
beforeEach(async () => {
  kept = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  for (const k of KEYS) if (BLOCK[k] !== undefined) process.env[k] = BLOCK[k];
  db = await freshDb();
  await wipe();
});
afterEach(() => { for (const k of KEYS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; } });
const count = async (table) => Number((await db.query(`select count(*) as n from ${table}`)).rows[0].n);
const made = async () => (await db.query('select version, state, email, attempts from sample_meta.made where id = 1')).rows[0] || null;
const instance = async () => (await db.query('select instance from platform_identity where id = 1')).rows[0].instance;
const logs = () => { const lines = []; const log = (l) => lines.push(l); log.lines = lines; return log; };
const quiet = () => {};
const N = 8; // a small sample: the decisions are what is tested here
const enter = async () => {
  const r = await app.request('/api/auth/demo');
  assert.equal(r.status, 302);
  const c = new Client();
  c.cookie = r.headers.get('set-cookie').split(';')[0];
  return c;
};
// Somebody else's campaign, made the way a stranger would make it.
const strangersCampaign = async (email = 'someone@example.org') => {
  const wanted = process.env.BASE_SAMPLE;
  delete process.env.BASE_SAMPLE;
  process.env.BASE_OPEN_SIGNUP = '1';
  const c = new Client();
  const r = await c.signup({ email, workspaceName: 'Not The Sample' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  delete process.env.BASE_OPEN_SIGNUP;
  process.env.BASE_SAMPLE = wanted;
  return c;
};
// An app that fails where told to, for the cases where a make goes wrong.
const appThat = (fail) => ({ request: (path, init) => fail(path, init) ?? app.request(path, init) });

// ── Everyone in it is made up ──

test('the people: the cast’s surnames, 99xx house numbers on the 20 streets, made-up phones and emails', () => {
  const people = samplePeople(320);
  assert.deepEqual(samplePeople(320), people, 'the same sample every time');
  const streets = AREAS.flatMap((a) => a.streets);
  assert.equal(streets.length, 20);
  const ADDRESS = new RegExp(`^99\\d\\d (${streets.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);
  assert.equal(CAST.SURNAMES.length, 30);
  for (const p of people) {
    assert.ok(CAST.SURNAMES.includes(p.last_name), p.last_name);
    assert.ok(CAST.FIRST_NAMES.includes(p.first_name), p.first_name);
    assert.match(p.address, ADDRESS);
    assert.ok(AREAS.find((a) => a.name === p.area).streets.includes(p.address.slice(5)), `${p.address} is in ${p.area}`);
    assert.equal(p.city, 'Vancouver');
    for (const k of ['postal', 'unit', 'socials']) assert.equal(p[k], undefined, k);
    if (p.phone !== null) assert.match(p.phone, /^604-555-01\d\d$/);
    if (p.email !== null) assert.match(p.email, /@example\.org$/);
  }
});

test('each pin is inside its neighbourhood, and one address is one pin', () => {
  const at = new Map();
  for (const p of samplePeople(320)) {
    const [s, w, n, e] = AREAS.find((a) => a.name === p.area).box;
    assert.ok(p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e, `${p.address} is inside ${p.area}`);
    const pin = `${p.lat},${p.lng}`;
    if (at.has(p.address)) assert.equal(pin, at.get(p.address), `${p.address}: a household is one dot`);
    at.set(p.address, pin);
  }
});

test('every street has one straight piece of its centreline inside its neighbourhood', () => {
  const streets = AREAS.flatMap((a) => a.streets);
  assert.deepEqual(Object.keys(CAST.SEGMENTS).sort(), [...streets].sort(), 'one piece for each of the 20 streets, and no other');
  const metres = ([y1, x1], [y2, x2]) => Math.hypot((x2 - x1) * 111320 * Math.cos((y1 * Math.PI) / 180), (y2 - y1) * 110540);
  for (const a of AREAS) {
    const [s, w, n, e] = a.box;
    for (const street of a.streets) {
      const seg = CAST.SEGMENTS[street];
      assert.equal(seg.length, 2, street);
      for (const [lat, lng] of seg) assert.ok(lat >= s && lat <= n && lng >= w && lng <= e, `${street}: an end outside ${a.name}`);
      assert.ok(metres(...seg) >= 300, `${street}: at least 300 m, so the dots spread out`);
    }
  }
});

test('each pin is on its street’s piece of centreline', () => {
  for (const a of AREAS) for (const street of a.streets) assert.ok(CAST.SEGMENTS[street], `${street}: no segment`);
  for (const p of samplePeople(320)) {
    const [[y1, x1], [y2, x2]] = CAST.SEGMENTS[p.address.slice(5)];
    const f = (Number(p.address.slice(0, 4)) - 9900) / 100;
    assert.ok(Math.abs(p.lat - (y1 + f * (y2 - y1))) < 1e-6 && Math.abs(p.lng - (x1 + f * (x2 - x1))) < 1e-6, p.address);
  }
  assert.deepEqual(pinFor(AREAS[0], 9900, AREAS[0].streets[0]), pinFor(AREAS[0], 9900, AREAS[0].streets[0]));
  // The ends of the range: 9900 is the piece's first end, 9999 just short of its other.
  const [[a, b], [c, d]] = CAST.SEGMENTS['Main St'];
  assert.deepEqual(pinFor(AREAS[0], 9900, 'Main St'), { lat: a, lng: b });
  const last = pinFor(AREAS[0], 9999, 'Main St');
  assert.ok(Math.abs(last.lat - (a + 0.99 * (c - a))) < 1e-6 && Math.abs(last.lng - (b + 0.99 * (d - b))) < 1e-6);
});

test('nothing seeded is a real name: the people, the cast, the shifts', () => {
  const everything = JSON.stringify({ people: samplePeople(320), cast: CAST, block: BLOCK });
  assert.deepEqual(findReal(everything), []);
  assert.equal(CAST.OPPONENTS_LINE, BLOCK.BASE_CANDIDATES, 'render.yaml sets the cast’s opponents');
});

test('the print: a change to the sample raises SAMPLE_VERSION', async () => {
  const why = 'the sample changed: raise SAMPLE_VERSION and record the new print with it (server/test/sample-prints.js)';
  assert.equal(await printNow(), SAMPLE_PRINT.print, why);
  assert.ok(SAMPLE_VERSION >= SAMPLE_PRINT.version, why);
  assert.equal(SAMPLE_VERSION, 5);
});

// ── Made, and made again ──

test('an empty database with no sample_meta at all: made, and recorded', async () => {
  const got = await seedSample(app, quiet, N);
  assert.deepEqual([got.people, got.turfs, got.shifts, got.failed], [N, 4, 5, 0]);
  assert.ok(got.knocks > 0);
  assert.equal(await count('persons'), N);
  // Its events: Events on, the made-up gala and town hall on the website,
  // places booked by its own people, some of the town hall's guests in.
  const ws = (await db.query('select settings from workspaces limit 1')).rows[0];
  assert.equal((typeof ws.settings === 'string' ? JSON.parse(ws.settings) : ws.settings).gatherings, true);
  const events = (await db.query(
    `select s.title, g.slug, g.published_at is not null as listed,
            (select count(*)::int from tickets t where t.gathering_id = g.id) as places,
            (select count(*)::int from tickets t where t.gathering_id = g.id and t.status = 'checked_in') as inside
       from gatherings g join shifts s on s.id = g.shift_id order by s.starts_at`,
  )).rows;
  assert.deepEqual(events.map((e) => [e.slug, e.listed]), [['east-side-town-hall', true], ['supporters-dinner', true]]);
  assert.equal(events[0].inside, 8);
  assert.ok(events.every((e) => e.places >= 14), JSON.stringify(events));
  assert.ok(got.tickets >= 30, `${got.tickets} bookings`);
  // Website numbers: on for the sample, with made-up numbers for the last
  // 90 days (ext/insights/sample.js), and nothing in the day's marks.
  assert.equal((typeof ws.settings === 'string' ? JSON.parse(ws.settings) : ws.settings).insights, true);
  assert.equal(Number((await db.query('select count(distinct day) as n from site_stats_daily')).rows[0].n), 90);
  assert.equal(await count('site_visit_seen'), 0);
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'made', email: DEMO, attempts: 0 });
  assert.equal(await seedSample(app, quiet, N), null, 'the usual start: nothing more');
  assert.equal(await count('persons'), N);
});

// ── A season of work (SAMPLE_VERSION 5) ──

const SEASON_N = 80;
const localHour = (iso, tz = 'America/Vancouver') => Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: 'numeric' }).format(new Date(iso)));

test('a season of work: a team, visits over weeks, gifts over two years, who knows whom, the website, and counts that agree', async () => {
  const got = await seedSample(app, quiet, SEASON_N);
  assert.equal(got.failed, 0, JSON.stringify(got));
  assert.equal(got.people, SEASON_N);
  const c = await enter();
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  const one = async (sql, params = []) => Number((await q(sql, params))[0].n);

  // People and Path to win say the same number; the path has a win number and an election day.
  const total = (await c.get('/api/persons/count')).json.total;
  const ptw = (await c.get('/api/pathtowin?fresh=1')).json;
  assert.equal(total, SEASON_N);
  assert.equal(ptw.standing.people, total, 'Path to win and People agree');
  const council = ptw.races.find((r) => r.code === 'council');
  assert.ok(council.set && council.votes > 0, JSON.stringify(council));
  assert.match(String(ptw.election?.day), /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(ptw.election.days_left > 30, 'an election day ahead');

  // A team: teammates who are members, each with a walk list; the manager walks two.
  const brief = (await c.get('/api/brief')).json;
  assert.ok(brief.myTurfs.length >= 1, 'Start canvassing opens a walk list');
  assert.equal(await one("select count(*) as n from memberships where role = 'volunteer'"), 4);
  assert.equal(await one("select count(distinct m.user_id) as n from turf_members m join memberships v on v.user_id = m.user_id and v.role = 'volunteer'"), 4);
  assert.equal(await one('select count(*) as n from teams'), 1);
  // Visits by several people, over several weeks; the visitor's own differ from the team's.
  assert.ok(await one('select count(distinct created_by) as n from contacts') >= 3, 'visits by the manager and the teammates');
  assert.ok(await one("select count(*) as n from contacts where created_at < now() - interval '14 days'") > 0, 'visits from weeks ago');
  // A person a dated visit rated was rated then: rated_at is their newest rated visit's time.
  assert.equal(await one(`select count(*) as n from persons p
     where p.rated_at is not null and exists (select 1 from contacts c where c.person_id = p.id and c.rating is not null)
       and p.rated_at <> (select max(c.created_at) from contacts c where c.person_id = p.id and c.rating is not null)`), 0, 'rated when visited');
  assert.ok(await one("select count(*) as n from persons where rated_at < now() - interval '14 days'") > 0, 'some rated weeks ago');
  assert.ok(brief.field.mine.doors > 0 && brief.field.mine.doors < brief.field.doors, `You ${brief.field.mine.doors} · Team ${brief.field.doors}`);
  // Shifts with people on them.
  assert.ok(brief.shifts.some((s) => s.filled > 0), 'an upcoming shift is not 0 of 8');
  // Volunteers with roles (volunteer.assign): the shifts board's tray names them.
  assert.ok(await one('select count(*) as n from volunteer_roles') >= 3, 'volunteers with roles');
  const week = { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date(Date.now() + 6 * 86_400_000).toISOString() };
  const board = (await c.get(`/api/shifts/board?from=${encodeURIComponent(week.from)}&to=${encodeURIComponent(week.to)}`)).json;
  assert.ok(board.people.some((p) => (p.roles || []).length > 0), JSON.stringify(board.people?.slice(0, 2) ?? board));

  // Events at sensible hours on the campaign's clock.
  for (const g of await q('select s.title, s.starts_at from gatherings g join shifts s on s.id = g.shift_id')) {
    const h = localHour(g.starts_at);
    assert.ok(h >= 8 && h <= 21, `${g.title} starts at ${h}:00 in Vancouver`);
  }
  assert.deepEqual((await q('select slug from gatherings order by slug')).map((g) => g.slug), ['east-side-town-hall', 'supporters-dinner']);
  assert.ok(await one('select count(*) as n from persons where address is null') === 0, 'everyone has a made-up address, the people brought in too');

  // Gifts over this year and last: lapsed donors, monthly donors, thank-yous, next steps.
  const years = (await q("select distinct to_char(date, 'YYYY') as y from gifts order by y")).map((r) => r.y);
  const y = new Date().getUTCFullYear();
  assert.deepEqual(years, [String(y - 1), String(y)]);
  assert.ok(await one("select count(*) as n from gifts where date > current_date") === 0, 'no gift is dated after today');
  const st = (await c.get('/api/stewardship')).json;
  assert.ok(st.lapsed.length > 0, 'lapsed donors');
  assert.ok(st.steps.length > 0, 'donor next steps');
  assert.ok(await one('select count(*) as n from gift_thanks') > 0, 'thanked gifts');
  assert.ok(await one("select count(*) as n from gifts where cadence = 'monthly'") > 0, 'monthly gifts');
  assert.ok(await one("select count(*) as n from persons where tags ? 'monthly donor'") > 0, 'monthly donors tagged');

  // Who knows whom: connectors, close links, people brought in, donors known by a volunteer.
  const connected = (await c.get('/api/relationships/connected')).json.people;
  assert.ok(connected.filter((p) => p.knows > 0).length >= 5, JSON.stringify(connected.slice(0, 3)));
  assert.ok(await one('select count(*) as n from relationships where close') > 0);
  assert.ok(await one('select count(*) as n from relationships where brought_in is not null') >= 3);
  const donors = await q('select distinct person_id as id from gifts');
  for (const d of donors) {
    assert.ok(await one('select count(*) as n from relationships where removed_at is null and (person_a = $1 or person_b = $1)', [d.id]) > 0, 'every donor is known by someone');
  }

  // Sharing: one kit, and people who signed the petition through a teammate's
  // link, through the website's own form (site_actions, with their referrer).
  const kits = (await c.get('/api/share/kits')).json.kits;
  assert.equal(kits.length, 1);
  assert.ok(kits[0].signups > 0 && kits[0].live, JSON.stringify(kits[0]));
  assert.ok((await c.get('/api/share/top')).json.top.length > 0, 'Top sharers');
  assert.ok(await one("select count(*) as n from site_actions where kind = 'petition' and referrer_id is not null and source like 'kit-%'") > 0);
  assert.equal(await one('select count(*) as n from texting_messages') + await one('select count(*) as n from gmail_sends'), 0, 'nothing sent');

  // The website: its words, who authorized it, a news post and a petition; no placeholder left.
  const { PLACEHOLDERS } = await import('../../shared/site/placeholders.js');
  const home = await (await app.request('/site/')).text();
  assert.match(home, new RegExp(CAST.WEBSITE.headline));
  assert.match(home, /Authorized by Rowan Ashquill/);
  for (const words of Object.values(PLACEHOLDERS).flat()) assert.ok(!home.includes(words), `placeholder on the home page: ${words}`);
  for (const words of ['Three to five short points', 'First point', 'A sentence or two on what you will do']) assert.ok(!home.includes(words), words);
  assert.match(await (await app.request('/site/news')).text(), new RegExp(CAST.WEBSITE.post.title));
  assert.equal(await one("select count(*) as n from site_campaigns where kind = 'petition' and status = 'open'"), 1);

  // A little of everything else: a ladder (Off), training, a list, a survey, lawn signs.
  assert.deepEqual((await q('select active from ladders')).map((l) => l.active), [false]);
  assert.ok(await one('select count(*) as n from learn_lessons where published') >= 3);
  assert.equal(await one('select count(*) as n from lists'), 1);
  assert.ok(await one('select count(*) as n from survey_questions') >= 2);
  assert.ok(await one('select count(*) as n from signs') > 0);
  // Nothing in it is a real name.
  const names = (await q('select name from persons union all select name from users')).map((r) => r.name).join('\n');
  assert.deepEqual(findReal(names), []);
});

test('the demo with its one shared sample: its website answers only a visitor signed in to it, with the ribbon', async (t) => {
  process.env.BASE_ENV = 'demo';
  t.after(() => { process.env.BASE_ENV = 'staging'; });
  // Big enough for teammates: its referral sign-ups go through its own
  // website's form, past the same rule, as the manager making it.
  const made = await seedSample(app, quiet, SEASON_N);
  assert.equal(made.failed, 0, JSON.stringify(made));
  assert.ok(made.referred > 0, 'sign-ups through a teammate\'s link, through the form');
  for (const path of ['/site/', '/site/news', '/site/volunteer']) {
    const res = await app.request(path);
    assert.equal(res.status, 404, `${path} without the demo's sign-in`);
    assert.equal(await res.text(), 'Not found');
  }
  const form = await app.request('/site/api/forms/newsletter', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'x@example.org', consent_email: true }) });
  assert.equal(form.status, 404, 'no form takes anything from a passer-by');
  const c = await enter();
  const res = await app.request('/site/', { headers: { cookie: c.cookie } });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Demo · made-up data · a sample website for the base\.win demo/);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  // Staging's is as it was: open.
  process.env.BASE_ENV = 'staging';
  assert.equal((await app.request('/site/')).status, 200);
});

test('today’s staging (the first sample, no record) is made again, keeping the server’s instance', async () => {
  // The first sample: made before there was a record of it.
  assert.ok(await seedSample(app, quiet, N));
  await db.query('drop schema sample_meta cascade');
  const visitor = await enter();
  assert.ok((await visitor.createPerson('Left Behind')).id);
  const was = await instance();
  const got = await seedSample(app, quiet, N);
  assert.equal(got.people, N);
  assert.equal(await count('persons'), N);
  assert.equal((await db.query("select count(*) as n from persons where name = 'Left Behind'")).rows[0].n, 0);
  assert.equal(await instance(), was);
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'made', email: DEMO, attempts: 0 });
});

test('an older version over the demo’s own campaign: made again; the instance and the control centre’s entries stay', async () => {
  assert.ok(await seedSample(app, quiet, N));
  const visitor = await enter();
  assert.ok((await visitor.createPerson('Left Behind')).id);
  const ws = (await db.query('select id from workspaces')).rows[0].id;
  const user = (await db.query('select id from users where email = $1', [DEMO])).rows[0].id;
  await db.query(
    `insert into operator_entries (nonce, operator_id, kid, workspace_id, user_id, iat, exp)
     values ('n-1', 'op-1', 'k-1', $1, $2, now(), now() + interval '1 hour'), ('n-old', 'op-1', 'k-1', $1, $2, now() - interval '2 days', now() - interval '1 day')`,
    [ws, user],
  );
  await db.query('update sample_meta.made set version = $1', [SAMPLE_VERSION - 1]);
  const was = await instance();
  const log = logs();
  assert.equal((await seedSample(app, log, N)).people, N);
  assert.equal(await count('persons'), N, 'the visitor’s person is gone');
  assert.equal((await db.query("select count(*) as n from persons where name = 'Left Behind'")).rows[0].n, 0);
  assert.equal(await count('workspaces'), 1);
  assert.equal(await instance(), was, 'the control centre still knows the server');
  assert.deepEqual((await db.query('select nonce, workspace_id, user_id from operator_entries')).rows, [{ nonce: 'n-1', workspace_id: null, user_id: null }]);
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'made', email: DEMO, attempts: 0 });
  // The visitor's old sign-in is gone with the old sample.
  assert.equal((await visitor.get('/api/auth/me')).status, 401);
});

test('the same version: nothing; the same version for another demo email: made again as the new account', async () => {
  assert.ok(await seedSample(app, quiet, N));
  const visitor = await enter();
  await visitor.createPerson('Left Behind');
  assert.equal(await seedSample(app, quiet, N), null);
  assert.equal(await count('persons'), N + 1);

  process.env.BASE_DEMO_EMAIL = 'new-demo@base.win';
  assert.equal((await seedSample(app, quiet, N)).people, N);
  assert.equal(await count('persons'), N);
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'made', email: 'new-demo@base.win', attempts: 0 });
  assert.ok(await demoOwnsIt(db, 'new-demo@base.win'));
  assert.equal((await db.query('select count(*) as n from users where email = $1', [DEMO])).rows[0].n, 0);
});

test('a higher recorded version (a roll-back): nothing over a campaign; made on an empty database', async () => {
  assert.ok(await seedSample(app, quiet, N));
  await db.query('update sample_meta.made set version = $1', [SAMPLE_VERSION + 1]);
  const log = logs();
  assert.equal(await seedSample(app, log, N), null);
  assert.equal(await count('workspaces'), 1);
  assert.match(log.lines.join('\n'), /newer than this release/);

  await db.query('drop schema public cascade');
  await db.query('create schema public');
  await bootstrap(db);
  assert.equal((await seedSample(app, quiet, N)).people, N, 'an empty sample server always makes the sample');
});

test('G5: somebody else’s first campaign, or two campaigns: nothing dropped, and the log says what to do', async () => {
  const stranger = await strangersCampaign();
  await stranger.createPerson('Their Person');
  let log = logs();
  assert.equal(await seedSample(app, log, N), null);
  assert.equal(await count('persons'), 1);
  assert.match(log.lines.join('\n'), /this database’s first campaign is not the demo account’s, so nothing was dropped\. To start over, set BASE_SAMPLE_RESET to a new word\./);
  assert.equal(await made(), null, 'seen before anything is claimed');

  await wipe();
  assert.ok(await seedSample(app, quiet, N));
  await db.query('update sample_meta.made set version = 1');
  await strangersCampaign('second@example.org');
  log = logs();
  assert.equal(await seedSample(app, log, N), null);
  assert.equal(await count('workspaces'), 2);
  assert.equal(await count('persons'), N);
  assert.match(log.lines.join('\n'), /nothing was dropped/);
  assert.deepEqual(await made(), { version: 1, state: 'made', email: DEMO, attempts: 0 }, 'seen before anything is claimed');
});

test('G5 checked again under sign-up’s lock: a campaign made after the decision is never dropped', async () => {
  // Decision "make" (empty database); then, before the sample's sign-up,
  // the control centre's first entry makes a campaign.
  const sneak = appThat((path, init) => {
    if (path !== '/api/auth/signup') return null;
    return (async () => {
      await db.query(`insert into users (id, email, name, password_hash) values ('00000000-0000-4000-8000-000000000001', 'support@example.org', 'Support', 'none')`);
      await db.query(`insert into workspaces (id, name, slug, jurisdiction, settings) values ('00000000-0000-4000-8000-000000000002', 'Entered', 'entered', 'bc-municipal', '{}')`);
      await db.query(`insert into memberships (user_id, workspace_id, role) values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'manager')`);
      return app.request(path, init);
    })();
  });
  const log = logs();
  assert.equal(await seedSample(sneak, log, N), null);
  assert.equal(await count('workspaces'), 1);
  assert.equal((await db.query('select name from workspaces')).rows[0].name, 'Entered');
  assert.equal((await made()).state, 'failed');
  // And the next start does not drop it either: it is not the demo's.
  assert.equal(await seedSample(app, quiet, N), null);
  assert.equal((await db.query('select name from workspaces')).rows[0].name, 'Entered');
});

test('G5 checked again under sign-up’s lock: a campaign that appears after the decision to make it again stops the drop', async () => {
  assert.ok(await seedSample(app, quiet, N));
  await db.query('update sample_meta.made set version = 1');
  const beforeDrop = async () => { await strangersCampaign('late@example.org'); };
  const log = logs();
  assert.equal(await seedSample(app, log, N, { beforeDrop }), null);
  assert.equal(await count('workspaces'), 2);
  assert.equal(await count('persons'), N);
  assert.match(log.lines.join('\n'), /nothing was dropped/);
  assert.equal((await made()).state, 'failed');
});

test('G6: a make under way (1 minute old) is left to it, with one timer to look again; one 11 minutes old has died, and is made again', async () => {
  assert.ok(await seedSample(app, quiet, N));
  await db.query("update sample_meta.made set state = 'making', version = 1, at = now() - interval '1 minute'");
  const timers = [];
  const later = (fn, ms) => { timers.push(ms); return null; };
  assert.equal(await seedSample(app, quiet, N, { later }), null);
  assert.equal(timers.length, 1);
  assert.ok(timers[0] > 9 * 60_000 - 2_000 && timers[0] <= 9 * 60_000 + 5_000, `${timers[0]} ms`);
  assert.equal(await sampleMaking(db), true);

  await db.query("update sample_meta.made set at = now() - interval '11 minutes'");
  assert.equal(await sampleMaking(db), false);
  assert.equal((await seedSample(app, quiet, N, { later })).people, N);
  assert.equal(timers.length, 1);
  assert.equal((await made()).state, 'made');
});

test('two starts at once: only the one that wins the claim makes it', async () => {
  const [a, b] = await Promise.all([seedSample(app, quiet, N), seedSample(app, quiet, N)]);
  assert.equal([a, b].filter(Boolean).length, 1);
  assert.equal(await count('workspaces'), 1);
  assert.equal(await count('persons'), N);
});

test('two starts at once over an older sample: only the one that wins the claim drops it and makes it again', async () => {
  assert.ok(await seedSample(app, quiet, N));
  await db.query('update sample_meta.made set version = 1');
  const lines = logs();
  const [a, b] = await Promise.all([seedSample(app, lines, N), seedSample(app, lines, N)]);
  assert.equal([a, b].filter(Boolean).length, 1);
  assert.equal(lines.lines.filter((l) => /the old sample was dropped/.test(l)).length, 1, 'dropped once');
  assert.equal(await count('workspaces'), 1);
  assert.equal(await count('persons'), N);
  assert.equal((await made()).state, 'made');
});

test('a make that throws is "failed", made again at the next start, and left alone after three tries', async () => {
  const boom = appThat((path) => (path === '/api/actions/turf.create' ? Promise.reject(new Error('boom')) : null));
  assert.equal(await seedSample(boom, quiet, N), null);
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'failed', email: DEMO, attempts: 1 });
  assert.equal((await seedSample(app, quiet, N)).people, N, 'made again at the next start');
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'made', email: DEMO, attempts: 0 });

  await wipe();
  for (let i = 1; i <= 3; i++) {
    assert.equal(await seedSample(boom, quiet, N), null);
    assert.deepEqual([(await made()).state, (await made()).attempts], ['failed', i]);
  }
  const log = logs();
  assert.equal(await seedSample(app, log, N), null);
  assert.match(log.lines.join('\n'), new RegExp(`sample: version ${SAMPLE_VERSION} could not be made in 3 tries`));
  assert.equal((await made()).attempts, 3);
});

test('one failed step: "made", and not made again at the next start', async () => {
  let once = true;
  const oneFails = appThat((path) => {
    if (path !== '/api/actions/shift.create' || !once) return null;
    once = false;
    return Promise.resolve(new Response(JSON.stringify({ error: 'no' }), { status: 400, headers: { 'content-type': 'application/json' } }));
  });
  const got = await seedSample(oneFails, quiet, N);
  assert.equal(got.failed, 1);
  assert.equal(got.shifts, 4);
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'made', email: DEMO, attempts: 0 });
  assert.equal(await seedSample(app, quiet, N), null);
});

test('a new reset word starts it over; the same word again does nothing', async () => {
  assert.ok(await seedSample(app, quiet, N));
  const visitor = await enter();
  await visitor.createPerson('Left Behind');
  process.env.BASE_SAMPLE_RESET = 'first';
  assert.equal((await seedSample(app, quiet, N)).people, N);
  assert.equal(await count('persons'), N);
  assert.equal(await count('workspaces'), 1);
  assert.equal(await seedSample(app, quiet, N), null, 'the same word again drops nothing');
  assert.equal(await count('persons'), N);
});

test('production, or no sample asked for: nothing made, nothing dropped, whatever the record says', async () => {
  assert.ok(await seedSample(app, quiet, N));
  await (await enter()).createPerson('Left Behind');
  await db.query('update sample_meta.made set version = 1');
  for (const [k, v] of [['BASE_ENV', 'production'], ['BASE_SAMPLE', ''], ['BASE_DEMO_EMAIL', '']]) {
    const was = process.env[k];
    process.env[k] = v;
    assert.equal(await seedSample(app, quiet, N), null, `${k}=${JSON.stringify(v)}`);
    assert.equal(await count('persons'), N + 1);
    process.env[k] = was;
  }
});

// ── Its shifts stay ahead (staging only) ──
// The sample's five shifts are 1 to 5 days ahead when it is made, and the
// shifts list shows only those not yet over: without this, staging's demo
// (and its daily check, which wants five) runs out of shifts in days.

const HOURS = 3600_000;
// The cast's shifts only: the sample's events (samplecast.js EVENTS) are
// shifts too, and never roll.
const upcoming = async (c) => {
  const r = await c.get('/api/shifts');
  assert.equal(r.status, 200);
  return r.json.shifts.filter((s) => CAST.SHIFTS.some(([t]) => t === s.title));
};
const shiftEvents = async () => Number((await db.query("select count(*) as n from events where entity_type = 'shift'")).rows[0].n);
const intoThePast = (days) => db.query(`update shifts set starts_at = starts_at - interval '${days} days', ends_at = ends_at - interval '${days} days'`);

test('the sample’s shifts roll forward: one that is over moves to its place in the coming days, so its five are always ahead', async () => {
  assert.ok(await seedSample(app, quiet, N));
  const demo = await enter();
  assert.equal((await upcoming(demo)).length, 5);
  assert.deepEqual(await rollSampleShifts(quiet), { moved: 0, made: 0 }, 'none is over: nothing moves');

  // Ten days on: every one is over, and the list is empty.
  await intoThePast(10);
  assert.equal((await upcoming(demo)).length, 0);
  const ids = (await db.query('select id from shifts s where not exists (select 1 from gatherings g where g.shift_id = s.id) order by id')).rows.map((r) => r.id);
  const events = await shiftEvents();
  const before = Date.now();
  assert.deepEqual(await rollSampleShifts(quiet), { moved: 5, made: 0 });

  const ahead = await upcoming(demo);
  assert.equal(ahead.length, 5);
  assert.deepEqual(ahead.map((s) => s.id).sort(), ids, 'the same five shifts, moved, not new ones');
  assert.deepEqual(ahead.map((s) => [s.title, s.location]).sort(), CAST.SHIFTS.map(([t, l]) => [t, l]).sort());
  for (const s of ahead) {
    const [, , days, hour] = CAST.SHIFTS.find(([t]) => t === s.title);
    const starts = new Date(s.starts_at);
    assert.equal(starts.getUTCHours(), hour, s.title);
    assert.ok(starts.getTime() > before, `${s.title}: ahead`);
    // On the day `days` from now, at its hour: never later than that day ends.
    assert.ok(starts.getTime() < before + (days + 1) * 24 * HOURS, `${s.title}: on the day ${days} days from now`);
    assert.equal(new Date(s.ends_at) - starts, 2 * HOURS, `${s.title}: two hours`);
  }
  assert.equal(await shiftEvents(), events + 5, 'each move is on the event log');
  assert.deepEqual(await rollSampleShifts(quiet), { moved: 0, made: 0 }, 'and again: nothing more');
});

// A sample made before Website numbers (SAMPLE_VERSION unchanged) gets them
// turned on by the hourly roll, never by making the sample again.
const insightsOnNow = async () => {
  const ws = (await db.query('select settings from workspaces limit 1')).rows[0];
  return (typeof ws.settings === 'string' ? JSON.parse(ws.settings) : ws.settings).insights;
};
const statDays = async () => Number((await db.query('select count(distinct day) as n from site_stats_daily')).rows[0].n);
test('website numbers on an existing sample: the roll turns them on, with no remake', async () => {
  assert.ok(await seedSample(app, quiet, N));
  // As a sample made before Website numbers: off, with no numbers.
  await db.query(`update workspaces set settings = settings::jsonb - 'insights'`);
  await db.query('delete from site_stats_daily');
  assert.notEqual(await insightsOnNow(), true);
  const persons = await count('persons');
  const visitor = await enter();
  assert.ok((await visitor.createPerson('Still Here')).id);
  // The start: no remake (the same version), so nothing is dropped.
  assert.equal(await seedSample(app, quiet, N), null, 'the usual start: nothing more');
  assert.equal(await count('persons'), persons + 1);
  const log = logs();
  assert.deepEqual(await rollSampleShifts(log), { moved: 0, made: 0 });
  assert.equal(await insightsOnNow(), true);
  assert.equal(await statDays(), 90);
  assert.equal(await count('site_visit_seen'), 0);
  assert.ok(log.lines.includes('sample: website numbers turned on'), JSON.stringify(log.lines));
  assert.equal((await db.query("select count(*) as n from persons where name = 'Still Here'")).rows[0].n, 1, 'the visitor’s work stays');
  assert.deepEqual(await made(), { version: SAMPLE_VERSION, state: 'made', email: DEMO, attempts: 0 });
  // And again: already on, nothing turned on twice, the numbers kept.
  const again = logs();
  assert.deepEqual(await rollSampleShifts(again), { moved: 0, made: 0 });
  assert.ok(!again.lines.includes('sample: website numbers turned on'));
  assert.equal(await statDays(), 90);
});

test('only a shift that is over moves; one the sample is missing is made again; a visitor’s own shift is left alone', async () => {
  assert.ok(await seedSample(app, quiet, N));
  const demo = await enter();
  // A visitor's own shift, long over, and one of the sample's called off.
  const past = new Date(Date.now() - 20 * 24 * HOURS).toISOString();
  const theirs = await demo.action('shift.create', { title: 'A visitor’s shift', location: 'Somewhere', starts_at: past });
  assert.equal(theirs.status, 200, JSON.stringify(theirs.json));
  const [first, ...rest] = await upcoming(demo);
  assert.equal((await demo.action('shift.delete', { id: first.id })).status, 200);
  // Two of the rest are over; the other two are still ahead.
  await db.query(`update shifts set starts_at = starts_at - interval '9 days', ends_at = ends_at - interval '9 days' where id = any($1::uuid[])`, [rest.slice(0, 2).map((s) => s.id)]);
  const kept = Object.fromEntries((await db.query('select id, starts_at from shifts where id = any($1::uuid[])', [rest.slice(2).map((s) => s.id)])).rows.map((r) => [r.id, new Date(r.starts_at).toISOString()]));

  assert.deepEqual(await rollSampleShifts(quiet), { moved: 2, made: 1 });
  const ahead = await upcoming(demo);
  assert.equal(ahead.length, 5);
  assert.deepEqual(ahead.map((s) => s.title).sort(), CAST.SHIFTS.map(([t]) => t).sort());
  assert.ok(!ahead.some((s) => s.id === first.id), 'the one called off stays called off');
  for (const [id, at] of Object.entries(kept)) assert.equal(new Date(ahead.find((s) => s.id === id).starts_at).toISOString(), at, 'a shift still ahead keeps its time');
  const visitor = (await db.query('select starts_at, deleted_at from shifts where id = $1', [theirs.json.shift.id])).rows[0];
  assert.equal(new Date(visitor.starts_at).toISOString(), past, 'the visitor’s shift is not the sample’s');
});

test('the shifts never roll on a client’s server, without the sample, or over somebody else’s campaign', async () => {
  assert.ok(await seedSample(app, quiet, N));
  await intoThePast(10);
  const times = async () => (await db.query('select starts_at from shifts order by id')).rows.map((r) => new Date(r.starts_at).toISOString());
  const was = await times();
  for (const [k, v] of [['BASE_ENV', 'production'], ['BASE_ENV', ''], ['BASE_SAMPLE', ''], ['BASE_DEMO_EMAIL', '']]) {
    const keep = process.env[k];
    process.env[k] = v;
    assert.equal(await rollSampleShifts(quiet), null, `${k}=${JSON.stringify(v)}`);
    process.env[k] = keep;
  }
  // A sample still being made, or one made for another demo email.
  await db.query("update sample_meta.made set state = 'making', at = now()");
  assert.equal(await rollSampleShifts(quiet), null, 'being made');
  await db.query("update sample_meta.made set state = 'made', email = 'someone-else@base.win'");
  assert.equal(await rollSampleShifts(quiet), null, 'another demo email');
  await db.query('update sample_meta.made set email = $1', [DEMO]);
  // A second campaign: the database is no longer the demo's alone (G5).
  await strangersCampaign('second@example.org');
  assert.equal(await rollSampleShifts(quiet), null, 'two campaigns');
  assert.deepEqual(await times(), was, 'nothing moved');
});

test('the shifts roll at start and every hour after, on staging only', async () => {
  const calls = [];
  const every = (fn, ms) => { calls.push(ms); return { fn }; };
  process.env.BASE_ENV = 'production';
  assert.equal(startSampleShifts(quiet, { every }), null, 'a client’s server sets no timer');
  assert.equal(calls.length, 0);
  process.env.BASE_ENV = BLOCK.BASE_ENV;

  assert.ok(await seedSample(app, quiet, N));
  await intoThePast(10);
  const timer = startSampleShifts(quiet, { every });
  assert.deepEqual(calls, [HOURS]);
  await timer.first;
  assert.equal((await upcoming(await enter())).length, 5, 'rolled at start');
  await intoThePast(10);
  assert.deepEqual(await timer.fn(), { moved: 5, made: 0 }, 'and on the timer');
  assert.equal(startSampleShifts(quiet, { every }), timer, 'one timer per process');
  timer.stop();
});

// ── The demo account stays the demo's ──

test('the demo account can’t be removed, demoted or given two-step sign-in, so a second manager can’t switch the self-rebuild off', async () => {
  assert.ok(await seedSample(app, quiet, N));
  const demo = await enter();
  const ws = (await db.query('select id from workspaces')).rows[0].id;
  const demoId = (await db.query('select id from users where email = $1', [DEMO])).rows[0].id;
  // A second manager, as a visitor could invite and become.
  const otherId = '00000000-0000-4000-8000-0000000000aa';
  await db.query("insert into users (id, email, name, password_hash) values ($1, 'second@example.org', 'Second Manager', 'none')", [otherId]);
  await db.query("insert into memberships (user_id, workspace_id, role) values ($1, $2, 'manager')", [otherId, ws]);
  const other = new Client();
  other.cookie = `${SESSION_COOKIE}=${await createSession(db, otherId, ws)}`;
  assert.equal((await other.get('/api/auth/me')).status, 200);

  for (const [name, input] of [['member.remove', { user_id: demoId }], ['member.setRole', { user_id: demoId, role: 'volunteer' }]]) {
    const r = await other.action(name, input);
    assert.equal(r.status, 409, name);
    assert.equal(r.json.error, 'The demo can’t change this.');
  }
  for (const [name, input] of [['twostep.start', {}], ['twostep.require', { on: true }]]) {
    const r = await demo.action(name, input);
    assert.equal(r.status, 409, name);
    assert.equal(r.json.error, 'The demo can’t change this.', name);
  }
  // The second manager can still be changed, as anyone can.
  assert.equal((await demo.action('member.setRole', { user_id: otherId, role: 'staff' })).status, 200);
  // G5 still holds, so the next sample still replaces this one.
  assert.ok(await demoOwnsIt(db, DEMO));
  await db.query('update sample_meta.made set version = 1');
  assert.equal((await seedSample(app, quiet, N)).people, N);
  assert.equal(await count('users'), 1);
});

test('today’s sample event is still on whatever the hour it is made, and starts between 9 am and 7 pm on the campaign’s clock', async () => {
  const { todayTimes } = await import('../lib/samplecampaign.js');
  const hourIn = (ms, tz) => Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: 'numeric' }).format(new Date(ms)));
  const dayIn = (ms, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));
  for (const tz of ['America/Vancouver', 'UTC', 'Asia/Kolkata']) {
    for (let m = 0; m < 24 * 60; m += 20) {
      const now = Date.UTC(2026, 11, 9, 0, 0, 7, 250) + m * 60_000;
      for (const hours of [1, 2, 3]) {
        const t = todayTimes(now, tz, hours);
        const s = Date.parse(t.starts_at); const e = Date.parse(t.ends_at);
        const at = `${tz} ${new Date(now).toISOString()} ${hours}h`;
        assert.ok(e >= now + 59 * 60_000, `${at}: still on an hour from now (ends ${t.ends_at})`);
        assert.ok(e - s >= hours * 3600_000, `${at}: at least its own length`);
        assert.equal(dayIn(s, tz), dayIn(now, tz), `${at}: today on the campaign’s clock`);
        assert.ok(hourIn(s, tz) >= 9 && hourIn(s, tz) <= 19, `${at}: starts at ${hourIn(s, tz)}`);
      }
    }
  }
});
