// The sample campaign (staging and demo only): a made-up campaign in
// Vancouver for the demo on the base.win website (lib/demo.js) and for
// trying changes on staging. Nobody in it is real:
// every name comes from lib/samplecast.js, where each was made up for it;
// the emails are example.org, the phones are in the 555-01xx range kept for
// fiction, and the house numbers (9900-9999) exist on none of these
// streets. Each pin is in the roadway, on its street's piece of
// centreline (samplecast.js SEGMENTS).
//   BASE_SAMPLE=vancouver   make it when the database holds no
//                               campaign, and make it again by itself when
//                               a release carries a newer SAMPLE_VERSION:
//                               the demo account (BASE_DEMO_EMAIL) as
//                               its manager, people in four neighbourhoods,
//                               turfs, knocks, shifts and gifts
//   BASE_SAMPLE_RESET       a word of your choosing (the owner's by-hand
//                               override). When it is one this database
//                               hasn't seen, EVERYTHING in the database is
//                               dropped first, and the sample is made in its
//                               place. The same word again does nothing.
// Both are read only where BASE_ENV is exactly "staging" or "demo"
// (lib/envname.js SAMPLE_ENVS): a client's production server never makes a
// sample and never drops anything. Below, "staging" means either of the
// two: each has its own database and its own sample.
// Its five shifts are kept ahead at start and every hour after
// (rollSampleShifts, at the end of this file), on a sample server only.
//
// Made again by itself only when every one of these holds (the guards):
//   G1, G2  BASE_ENV is exactly staging or demo, and BASE_SAMPLE is vancouver
//           (sampleWanted; checked before the database is even asked for)
//   G3      BASE_DEMO_EMAIL is set (lib/demo.js: '' on production)
//   G4      the sample recorded is older than this code's, or failed, or
//           died while being made, or is for another demo email
//   G5      the database holds exactly one campaign and its first manager
//           is the recorded demo account (demoOwnsIt), checked once before
//           and again under sign-up's lock in the write that drops
//   G6      this process won the claim on sample_meta.made
import { setting } from '@base-win/shared/old-names';
import { randomBytes } from 'node:crypto';
import { bootstrap } from '../db/schema.js';
import { getDb } from '../db/client.js';
import { runAction } from './events.js';
import { SESSION_COOKIE } from './auth.js';
import { demoEmail } from './demo.js';
import { orgName } from './org.js';
import { onSampleEnv, envName } from './envname.js';
import { SIGNUP_LOCK } from './setup.js';
import { keepSampleNumbers } from '../ext/insights/sample.js';
import { today as campaignToday } from '../ext/insights/count.js';
import { cacheClear } from '../ext/site/cache.js';
import { AREAS, FIRST_NAMES, SURNAMES, TAGS, SHIFTS, SEGMENTS, HOUSE_FIRST, HOUSE_LAST, OPPONENTS, EVENTS } from './samplecast.js';

export const sampleWanted = () => onSampleEnv() && String(setting('BASE_SAMPLE') || '').trim().toLowerCase() === 'vancouver';
const resetWord = () => (sampleWanted() ? String(setting('BASE_SAMPLE_RESET') || '').trim().slice(0, 100) : '');

// What the sample holds, as a number. Raise it by one whenever that
// changes: this file, samplecast.js, the staging block's BASE_ORG_NAME,
// BASE_JURISDICTION or BASE_TZ (all stored when the campaign is
// made), or the fields a new campaign starts with. The sample saves the
// cast's opponents on its own Rating scale when it is made (samplecast.js
// OPPONENTS), so BASE_CANDIDATES gives only their buttons' longer
// words. Not for BASE_DEMO_EMAIL (a change of it makes the sample
// again by itself). The first sample, before this
// number, counts as 0. The next release that starts on staging drops the
// old sample and makes this one, once (G1 to G6 above).
export const SAMPLE_VERSION = 4;
// A make still under way after this long has died (the process stopped).
const MAKING_MINUTES = 10;

// ── The people ──
// Every proper noun comes from lib/samplecast.js.
export { AREAS };

// The same sample every time: a small seeded generator, never Math.random.
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// A number from a word, for a pin that depends only on the address.
const seedOf = (text) => {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h | 0;
};

// Where a house's dot goes: (number - 9900) / 100 of the way along its
// street's piece of centreline (samplecast.js SEGMENTS), so it is in the
// roadway, numbers rise along the street, and one address is one dot.
// A street with no piece (none today): a point in the neighbourhood's box
// that depends only on the address.
export const pinFor = (area, number, street) => {
  const seg = SEGMENTS[street];
  if (seg) {
    const f = (number - HOUSE_FIRST) / 100;
    const [[a, b], [c, d]] = seg;
    return { lat: Number((a + f * (c - a)).toFixed(6)), lng: Number((b + f * (d - b)).toFixed(6)) };
  }
  const r = rng(seedOf(`${number} ${street}`));
  const [s, w, n, e] = area.box;
  return { lat: Number((s + r() * (n - s)).toFixed(6)), lng: Number((w + r() * (e - w)).toFixed(6)) };
};

// flavour: what a demo kind changes about its people (server/demo/kinds/):
// its tags, how its door conversations went, and its gifts. Left out,
// the people are staging's, exactly as they were before kinds existed.
const STAGING_PEOPLE = Object.freeze({
  tags: TAGS, ratings: ['1', '1', '2', '2', '2', '3', '3', '4'], giftRate: 0.08, gifts: [2500, 5000, 5000, 10000, 20000],
});
export const samplePeople = (n = 320, flavour = null) => {
  const { tags: TAG_LIST, ratings, giftRate, gifts } = { ...STAGING_PEOPLE, ...(flavour || {}) };
  const r = rng(20261117);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const out = [];
  for (let i = 0; i < n; i++) {
    const area = AREAS[i % AREAS.length];
    const first = pick(FIRST_NAMES);
    const last = pick(SURNAMES);
    const tags = TAG_LIST.filter(() => r() < 0.12);
    const number = HOUSE_FIRST + Math.floor(r() * (HOUSE_LAST - HOUSE_FIRST + 1));
    const street = pick(area.streets);
    out.push({
      area: area.name,
      first_name: first,
      last_name: last,
      address: `${number} ${street}`,
      city: 'Vancouver',
      ...pinFor(area, number, street),
      email: r() < 0.6 ? `${first}.${last}.${i}@example.org`.toLowerCase() : null,
      phone: r() < 0.7 ? `604-555-01${String(Math.floor(r() * 100)).padStart(2, '0')}` : null,
      tags: tags.length ? tags : null,
      // What happened at the door, for about half of them.
      knock: r() < 0.55 ? (r() < 0.62 ? { outcome: 'contacted', rating: pick(ratings) } : { outcome: pick(['no_answer', 'no_answer', 'left_lit', 'refused']) }) : null,
      gift: r() < giftRate ? pick(gifts) : null,
    });
  }
  return out;
};

// A sample shift's two hours, `days` from now at `hour` (UTC): always ahead.
const DAY = 86400_000;
const shiftTimes = (days, hour, now = Date.now()) => {
  const at = (h) => { const d = new Date(now + days * DAY); d.setUTCHours(h, 0, 0, 0); return d.toISOString(); };
  return { starts_at: at(hour), ends_at: at(hour + 2) };
};

// ── Starting over ──
// The words this database has seen are kept outside the schema that is
// dropped, so a deploy with the same word never drops it twice.
export const resetIfAsked = async (db, log = console.log) => {
  const word = resetWord();
  if (!word) return false;
  await db.query('create schema if not exists sample_meta');
  await db.query('create table if not exists sample_meta.resets (word text primary key, at timestamptz not null default now())');
  if ((await db.query('select 1 from sample_meta.resets where word = $1', [word])).rows[0]) return false;
  log(`sample: a new reset word on ${envName()} — dropping everything in the database`);
  await db.query('drop schema public cascade');
  await db.query('create schema public');
  await bootstrap(db);
  await db.query('insert into sample_meta.resets (word) values ($1)', [word]);
  return true;
};

// The sample's own sign-up, made in this process: open on an empty
// database even where the control centre's key closes sign-up to everyone
// else (routes/auth.js). A secret that never leaves this process.
const SAMPLE_HEADER = 'x-sample-signup';
const SAMPLE_KEY = randomBytes(32).toString('base64url');
export const sampleSignup = (c) => c.req.header(SAMPLE_HEADER) === SAMPLE_KEY;

// ── Which sample this database holds ──
// One row, outside the schema that is dropped: the version made (or being
// made), for which demo email, how it went, how many tries at it, and env:
// the environment (BASE_ENV) that last started the sample on this database.
// Staging's sample and the demo's are otherwise alike; the demo's switch to
// a sample for every visitor accepts a database holding the shared sample
// (left there, never shown) only when env says "demo" (lib/demoguard.js
// sharedSampleIn), so a demo pointed at staging's database by mistake
// refuses to start instead.
const META = `
create schema if not exists sample_meta;
create table if not exists sample_meta.made (
  id int primary key check (id = 1),
  version int not null,
  state text not null check (state in ('making', 'made', 'failed')),
  email text not null,
  attempts int not null default 0,
  at timestamptz not null default now()
);
alter table sample_meta.made add column if not exists env text`;
const readMade = async (db) => (await db.query(
  `select version, state, email, attempts, at, at > now() - interval '${MAKING_MINUTES} minutes' as fresh
     from sample_meta.made where id = 1`,
)).rows[0] || null;
const setState = (db, state) => db.query('update sample_meta.made set state = $1, at = now() where id = 1', [state]);

// Is the sample still being made, by this process or another? (The demo's
// door says "being refreshed" meanwhile: routes/auth.js.) Never asks
// anything of a server that makes no sample.
export const sampleMaking = async (db) => {
  if (!sampleWanted()) return false;
  try {
    const row = await readMade(db);
    return Boolean(row && row.state === 'making' && row.fresh);
  } catch { return false; } // no sample_meta yet: nothing is being made
};

// G5: the database holds exactly one campaign, and its first manager is
// `owner` (the demo account the sample was made for). Anything else is
// somebody's work, and is never dropped.
export const demoOwnsIt = async (db, owner) => {
  const row = (await db.query(
    `select lower(u.email) as email, (select count(*) from workspaces) as n
       from workspaces w join memberships m on m.workspace_id = w.id and m.role = 'manager'
       join users u on u.id = m.user_id
      where w.id = (select id from workspaces order by created_at, id limit 1)
      order by m.created_at, u.created_at limit 1`,
  )).rows[0];
  return Boolean(row && Number(row.n) === 1 && row.email === String(owner || '').toLowerCase());
};

const NOT_OURS = 'sample: this database’s first campaign is not the demo account’s, so nothing was dropped. To start over, set BASE_SAMPLE_RESET to a new word.';

// ── Making it ──
// Through the app's own doors (sign-up, then its actions), so everything the
// app keeps in step — names, the event log, the lists — is in step.
//
// Two halves. fillCampaign is the action calls: it fills a campaign that
// already exists, from a dataset, as the sign-in whose cookie it is handed.
// The demo's private samples use it too (server/demo/sandbox.js). The
// sign-up and the guards before it are staging's own and stay below.
//
// A dataset: { opponents: [{ code, name }], areas: [{ name, color, box }],
//   people: [{ area, first_name, …, knock, gift }], shifts: [[title, where,
//   days from now, hour (UTC)]] }.
//   events: samplecast.js EVENTS (Events turned on for the sample, with
//   places booked and some guests in at the door).
//   scale: { 1, 2, 3, 4 } (optional): the rating scale's own words.
//   petitions: [{ title, statement, goal }] (optional): the website's.
//   fieldsOff: [name] (optional): starting profile fields to take off.
//
// flavour (the demo's kinds, server/demo/kinds/): a sample for a union, a
// non-profit or a community organization instead of a political campaign:
// its people's tags and gifts, its shifts, events, scale words and
// petitions, and no opponents. Left out, the dataset is staging's,
// exactly as before (server/test/demo-kinds.test.js keeps it so).
export const sampleDataset = (n = 320, flavour = null) => (flavour
  ? {
    opponents: flavour.opponents || [], areas: AREAS, people: samplePeople(n, flavour.people), shifts: flavour.shifts, events: flavour.events || [],
    ...(flavour.scale ? { scale: flavour.scale } : {}), ...(flavour.petitions?.length ? { petitions: flavour.petitions } : {}),
    ...(flavour.fieldsOff?.length ? { fieldsOff: flavour.fieldsOff } : {}),
  }
  : { opponents: OPPONENTS, areas: AREAS, people: samplePeople(n), shifts: SHIFTS, events: EVENTS });

// One POST as the app makes it, carrying the cookie. headers: what the
// caller's own door needs (staging's sample sign-up; the demo's own load).
const callWith = (app, headers, jar) => async (path, body) => {
  const res = await app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers, ...(jar.cookie ? { cookie: jar.cookie } : {}) },
    body: JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set && set.startsWith(`${SESSION_COOKIE}=`)) jar.cookie = set.split(';')[0];
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { ok: res.status < 300, status: res.status, json };
};

// → what was made: { people, turfs, knocks, shifts, gifts, failed }.
export const fillCampaign = async (app, cookie, dataset, log = console.log, { headers = {}, now = Date.now() } = {}) => {
  const call = callWith(app, headers, { cookie });
  const made = { people: 0, turfs: 0, knocks: 0, shifts: 0, gifts: 0, events: 0, tickets: 0, failed: 0 };
  if (dataset.fieldsOff?.length) made.fieldsOff = 0;
  const act = async (name, input, count) => {
    const r = await call(`/api/actions/${name}`, input);
    if (r.ok) made[count] += 1;
    else if ((made.failed += 1) <= 5) log(`sample: ${name} → ${r.status} ${JSON.stringify(r.json)?.slice(0, 200)}`);
    return r.ok ? r.json : null;
  };
  // Its own opponents, saved on its Rating scale: the demo names the cast's
  // three whatever staging's BASE_CANDIDATES holds in Render.
  const scale = await call('/api/actions/scale.save', {
    candidates: dataset.opponents.map(({ code, name }) => ({ code, name })), ...(dataset.scale ? { words: dataset.scale } : {}),
  });
  if (!scale.ok) log(`sample: scale.save → ${scale.status} ${JSON.stringify(scale.json)?.slice(0, 200)}`);

  for (const a of dataset.areas) {
    const [s, w, n, e] = a.box;
    await act('turf.create', { name: a.name, color: a.color, polygon: [[s, w], [s, e], [n, e], [n, w]] }, 'turfs');
  }
  const today = new Date(now).toISOString().slice(0, 10);
  const peopleIds = [];
  for (const p of dataset.people) {
    const { area: _area, knock, gift, ...person } = p;
    const got = await act('person.create', person, 'people');
    const id = got?.person?.id;
    if (!id) continue;
    peopleIds.push(id);
    if (knock) await act('contact.log', { person_id: id, channel: 'door', ...knock }, 'knocks');
    if (gift) await act('gift.log', { person_id: id, amount_cents: gift, date: today, method: 'card' }, 'gifts');
  }
  // Evening and weekend shifts on Vancouver's clock, as UTC hours.
  for (const [title, location, days, hour] of dataset.shifts) {
    await act('shift.create', { title, location, ...shiftTimes(days, hour, now), capacity: 8 }, 'shifts');
  }
  // Events (ext/gatherings): on for the sample only, with its made-up
  // events, places booked by its people, and some guests in at the door.
  if (dataset.events?.length) await fillEvents(act, dataset.events, peopleIds, now);
  // Profile fields that make no sense for a demo kind (a union's "Interested
  // in being a candidate"), taken off as a manager would: retired, never
  // deleted. Staging's sample takes none off.
  if (dataset.fieldsOff?.length) {
    const res = await app.request('/api/fields', { headers: { ...headers, cookie } });
    const fields = res.ok ? ((await res.json()).fields || []) : [];
    for (const f of fields) {
      if (!f.retired && dataset.fieldsOff.includes(f.name)) await act('field.retire', { id: f.id }, 'fieldsOff');
    }
  }
  // The website's petitions (a demo kind's; staging's sample has none).
  if (dataset.petitions?.length) made.petitions = 0;
  for (const p of dataset.petitions || []) {
    await act('site.campaign.save', { kind: 'petition', title: p.title, statement: p.statement, excerpt: p.excerpt || p.statement, goal: p.goal }, 'petitions');
  }
  return made;
};

const fillEvents = async (act, events, peopleIds, now) => {
  if (!(await act('workspace.gatherings', { on: true }, 'events'))) return;
  let next = 0;
  for (const e of events) {
    const times = e.startsIn != null
      ? { starts_at: new Date(now + e.startsIn * 3600_000).toISOString(), ends_at: new Date(now + (e.startsIn + e.hours) * 3600_000).toISOString() }
      : (() => { const t = shiftTimes(e.days, e.hour, now); return { starts_at: t.starts_at, ends_at: new Date(Date.parse(t.starts_at) + e.hours * 3600_000).toISOString() }; })();
    const g = (await act('gathering.create', {
      title: e.title, type: e.type, slug: e.slug, location: e.where, capacity: e.capacity, summary: e.summary, ...times,
    }, 'events'))?.gathering;
    if (!g) continue;
    await act('gathering.publish', { id: g.id, on: true }, 'events');
    if (e.table) await act('ticket.type.save', { gathering_id: g.id, name: e.table.name, seats_per: e.table.seats_per, max_per_order: e.table.max_per_order }, 'events');
    const tickets = [];
    for (let i = 0; i < e.guests && peopleIds.length; i += 1) {
      // Every third booking brings a guest.
      const got = await act('ticket.order.free', { gathering_id: g.id, person_id: peopleIds[next % peopleIds.length], units: i % 3 === 2 ? 2 : 1, client_key: `sample-${e.slug}-${i}` }, 'tickets');
      next += 1;
      if (got?.tickets) tickets.push(...got.tickets);
    }
    for (const t of tickets.slice(0, e.checkedIn)) {
      await act('ticket.checkin', { gathering_id: g.id, ticket_id: t.id, client_id: `sample-in-${t.id}` }, 'events');
    }
  }
};


// → what was made, or null when the sample's own sign-up was refused.
const makeSample = async (app, log, n, email) => {
  const own = { [SAMPLE_HEADER]: SAMPLE_KEY };
  const jar = { cookie: '' };
  // The demo account is the campaign's manager. Its password is thrown
  // away: the only way in is the demo's own door (/api/auth/demo).
  const up = await callWith(app, own, jar)('/api/auth/signup', {
    name: 'Demo Visitor', email, password: randomBytes(24).toString('base64url'),
    workspaceName: orgName() || 'Sample Campaign', jurisdiction: setting('BASE_JURISDICTION') || 'bc-municipal',
  });
  if (!up.ok) { log(`sample: sign-up → ${up.status} ${JSON.stringify(up.json)?.slice(0, 200)}`); return null; }
  const made = await fillCampaign(app, jar.cookie, sampleDataset(n), log, { headers: own });
  // Website numbers (ext/insights): on for the sample only, with made-up
  // numbers for the last 90 days (insights/sample.js), kept up every hour
  // with its shifts (rollSampleShifts). A sample made before Website
  // numbers is not made again for them: rollSampleShifts turns them on.
  const on = await callWith(app, own, jar)('/api/actions/workspace.insights', { on: true });
  if (!on.ok) log(`sample: workspace.insights → ${on.status} ${JSON.stringify(on.json)?.slice(0, 200)}`);
  else await sampleNumbers(log);
  log(`sample: made ${JSON.stringify(made)}`);
  return made;
};

// Drop the old sample, keeping the server's instance (the control centre
// knows staging by it: apps/platform/campaigns.mjs) and the control
// centre's entries (their campaign and account go with the old sample).
// Only while G5 still holds, checked again under sign-up's lock. → true
// when dropped.
const dropOld = async (db, log, owner) => {
  const kept = await db.transaction(async (tx) => {
    await tx.query(`select pg_advisory_xact_lock(${SIGNUP_LOCK})`);
    if (!(await demoOwnsIt(tx, owner))) return null;
    const instance = (await tx.query('select instance from platform_identity where id = 1')).rows[0]?.instance || null;
    const entries = (await tx.query(
      'select nonce, operator_id, kid, iat, exp, used_at from operator_entries where exp > now()',
    )).rows;
    await tx.query('drop schema public cascade');
    await tx.query('create schema public');
    return { instance, entries };
  });
  if (!kept) return false;
  await bootstrap(db);
  if (kept.instance) await db.query('update platform_identity set instance = $1 where id = 1', [kept.instance]);
  for (const e of kept.entries) {
    await db.query(
      `insert into operator_entries (nonce, operator_id, kid, workspace_id, user_id, iat, exp, used_at)
       values ($1, $2, $3, null, null, $4, $5, $6) on conflict (nonce) do nothing`,
      [e.nonce, e.operator_id, e.kid, e.iat, e.exp, e.used_at],
    );
  }
  log('sample: the old sample was dropped (this server keeps its instance)');
  return true;
};

// One timer at a time, for a make another process started: if it died,
// this looks again once it would count as dead.
let retry = null;
const laterDefault = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };

// At every start on staging (server/index.js, after the server listens).
// → what was made, or null when nothing was.
// `later` and `beforeDrop` are for the tests: a timer they can see, and a
// moment between the decision and the drop.
export const seedSample = async (app, log = console.log, n = 320, { later = laterDefault, beforeDrop = null } = {}) => {
  // G1, G2: before the database is even asked for, so a client's server
  // never waits on this.
  if (!sampleWanted()) return null;
  // G3.
  const email = demoEmail();
  if (!email) { log('sample: BASE_DEMO_EMAIL is not set — no sample made'); return null; }
  const db = await getDb();
  await db.exec(META);
  // The owner's by-hand override, as before.
  await resetIfAsked(db, log);
  // Which environment started the sample here (META's env), on every start.
  await db.query('update sample_meta.made set env = $1 where id = 1 and env is distinct from $1', [envName()]);

  // Decide: skip, make (an empty database) or remake (drop the old sample).
  const row = await readMade(db);
  const hasCampaign = Boolean((await db.query('select 1 from workspaces limit 1')).rows[0]);
  const owner = row?.email || email;
  if (row?.state === 'making' && row.fresh) {
    // Another process is at it. Look again once it would count as dead.
    const ms = Math.max(0, new Date(row.at).getTime() + MAKING_MINUTES * 60_000 + 5_000 - Date.now());
    if (retry) clearTimeout(retry);
    retry = later(() => { retry = null; seedSample(app, log, n, { later, beforeDrop }).catch((e) => log(`sample: ${e.message}`)); }, ms);
    return null;
  }
  let remake = false;
  if (!hasCampaign) remake = false; // an empty sample server always makes the sample
  else if (row?.state === 'made' && row.version === SAMPLE_VERSION && row.email === email) return null; // the usual start
  else if (row && row.version > SAMPLE_VERSION) {
    log(`sample: this database holds sample version ${row.version}, newer than this release's ${SAMPLE_VERSION}; nothing changed`);
    return null;
  } else if (row && row.version === SAMPLE_VERSION && row.attempts >= 3) {
    log(`sample: version ${SAMPLE_VERSION} could not be made in 3 tries`);
    return null;
  } else if (await demoOwnsIt(db, owner)) remake = true; // G4 and G5
  else { log(NOT_OURS); return null; }

  // G6: claim it. Another process making it (and alive) keeps it.
  const won = (await db.query(
    `insert into sample_meta.made as made (id, version, email, state, attempts, at, env)
     values (1, $1, $2, 'making', 1, now(), $3)
     on conflict (id) do update set version = $1, email = $2, state = 'making', at = now(), env = $3,
       attempts = case when made.version = $1 then made.attempts + 1 else 1 end
     where made.state <> 'making' or made.at < now() - interval '${MAKING_MINUTES} minutes'
     returning 1`,
    [SAMPLE_VERSION, email, envName()],
  )).rows[0];
  if (!won) return null;

  if (remake && beforeDrop) await beforeDrop(db);
  if (remake && !(await dropOld(db, log, owner))) {
    log(NOT_OURS);
    await setState(db, 'failed');
    return null;
  }
  let made;
  try {
    made = await makeSample(app, log, n, email);
  } catch (e) {
    log(`sample: making it failed: ${e.message}`);
    await setState(db, 'failed');
    return null;
  }
  // Refused: a campaign appeared since the decision (the control centre's
  // first entry can make one). Never dropped.
  if (!made) { await setState(db, 'failed'); return null; }
  if (made.failed) log(`sample: ${made.failed} of its steps failed; it stays as made`);
  await db.query("update sample_meta.made set state = 'made', version = $1, attempts = 0, at = now() where id = 1", [SAMPLE_VERSION]);
  return made;
};

// ── Keeping its shifts ahead ──
// The sample's five shifts (samplecast.js SHIFTS) are 1 to 5 days ahead
// when it is made, and the shifts list shows only those not yet over, so
// without this the demo, and the daily staging check that wants five,
// would run out of shifts within days. At start and every hour after
// (server/index.js), each of the five that is over moves to its own place
// in the coming days (the same days and hour as when it was made), through
// shift.update, on the log like any write; one the sample no longer has (a
// visitor called it off) is made again. A sample shift is one with the
// cast's title and place; anything else is a visitor's and is left alone.
// Only where the sample is made (G1, G2, G3), it was made for this demo
// email and is not being made again, and the database is the demo
// account's alone (G5): never on a client's server.
// → { moved, made }, or null when nothing was looked at.
export const rollSampleShifts = async (log = console.log) => {
  if (!sampleWanted()) return null;
  const email = demoEmail();
  if (!email) return null;
  const db = await getDb();
  let row;
  try { row = await readMade(db); } catch { return null; } // no sample_meta: no sample
  if (!row || row.state !== 'made' || row.email !== email) return null;
  if (!(await demoOwnsIt(db, email))) return null;
  const ws = (await db.query('select * from workspaces order by created_at, id limit 1')).rows[0];
  const user = (await db.query('select id from users where lower(email) = $1', [email.toLowerCase()])).rows[0];
  if (!ws || !user) return null;
  const { ACTIONS } = await import('../actions/index.js');
  const settings = typeof ws.settings === 'string' ? JSON.parse(ws.settings) : ws.settings;
  const ctx = { workspaceId: ws.id, workspace: { ...ws, settings }, user: { id: user.id }, role: 'manager', perms: null };
  const write = (name, input) => runAction(db, { workspaceId: ws.id, actorId: user.id, action: name },
    (tx, emit) => ACTIONS[name].handler(tx, ctx, input, emit));
  const out = { moved: 0, made: 0 };
  for (const [title, location, days, hour] of SHIFTS) {
    const rows = (await db.query(
      `select id, coalesce(ends_at, starts_at) > now() as ahead from shifts
        where workspace_id = $1 and deleted_at is null and title = $2 and location = $3
        order by starts_at desc, id`,
      [ws.id, title, location],
    )).rows;
    if (rows.some((r) => r.ahead)) continue;
    try {
      if (rows[0]) {
        await write('shift.update', { id: rows[0].id, ...shiftTimes(days, hour) });
        out.moved += 1;
      } else {
        await write('shift.create', { title, location, ...shiftTimes(days, hour), capacity: 8 });
        out.made += 1;
      }
    } catch (e) { log(`sample: moving the shift “${title}” forward failed: ${e.message}`); }
  }
  if (out.moved || out.made) log(`sample: shifts kept ahead ${JSON.stringify(out)}`);
  // Website numbers: a sample made before them has them turned on here,
  // an update of the workspace's settings (workspace.insights), never by
  // making the sample again.
  if (settings?.insights !== true) {
    try {
      await write('workspace.insights', { on: true });
      cacheClear(ws.id);
      log('sample: website numbers turned on');
    } catch (e) { log(`sample: turning website numbers on failed: ${e.message}`); }
  }
  await sampleNumbers(log);
  return out;
};

// The sample's made-up website numbers, the days still missing of the last
// 90 (ext/insights/sample.js): the one campaign on a sample server, only
// while its Website numbers are on.
const sampleNumbers = async (log, ws = null) => {
  try {
    const db = await getDb();
    const w = ws || (await db.query('select id, settings from workspaces order by created_at, id limit 1')).rows[0];
    if (!w) return 0;
    const settings = typeof w.settings === 'string' ? JSON.parse(w.settings) : (w.settings || {});
    if (settings.insights !== true) return 0;
    return await keepSampleNumbers(db, w.id, campaignToday({ settings }));
  } catch (e) { log(`sample: website numbers failed: ${e.message}`); return 0; }
};

// At start and every hour after, on staging's sample server only. One per
// process. `every` is for the tests: (fn, ms) → a stop function.
const HOUR = 3600_000;
const everyDefault = (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); };
let rolling = null;
export const startSampleShifts = (log = console.log, { every = everyDefault } = {}) => {
  if (!sampleWanted()) return null;
  if (rolling) return rolling;
  const fn = () => rollSampleShifts(log).catch((e) => { log(`sample: keeping the shifts ahead failed: ${e.message}`); return null; });
  const stop = every(fn, HOUR);
  rolling = { fn, first: fn(), stop: () => { if (typeof stop === 'function') stop(); rolling = null; } };
  return rolling;
};
