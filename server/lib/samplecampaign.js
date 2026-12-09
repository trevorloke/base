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
import { newId, runAction } from './events.js';
import { SESSION_COOKIE, createSession, destroySession } from './auth.js';
import { demoEmail } from './demo.js';
import { orgName, timeZone } from './org.js';
import { onSampleEnv, envName } from './envname.js';
import { SIGNUP_LOCK } from './setup.js';
import { keepSampleNumbers } from '../ext/insights/sample.js';
import { today as campaignToday } from '../ext/insights/count.js';
import { cacheClear } from '../ext/site/cache.js';
import { linkMember } from '../ext/candidates/invite.js';
import { AREAS, FIRST_NAMES, SURNAMES, TAGS, SHIFTS, SEGMENTS, HOUSE_FIRST, HOUSE_LAST, OPPONENTS, EVENTS, WEBSITE, SEASON } from './samplecast.js';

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
export const SAMPLE_VERSION = 5;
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
//   website: samplecast.js WEBSITE (optional; an election's): the home
//   page's words, who authorized it, a news post and a petition.
//   race: the slate its path to win is for (an election's; 'council').
//   Another kind's website (a nonprofit's or a fundraising campaign's,
//   server/demo/kinds/) has no "authorized by" (agent), says what a gift
//   pays for on its Donate page (donate: { intro, note }), and names the
//   ways to help its volunteer forms offer (roles: [label]).
//   prospects: { tag, n, steps, notes } (optional): major-gift prospects,
//   people tagged so, each with a donor's next step and someone who knows
//   them.
//   callTime: { office, bank, ask } (optional): a seat (ext/candidates) for
//   the first teammate, and a call-time bank of the prospects and the
//   biggest donors in it.
//   taxReceipts: false (optional): its gifts get no receipt. A receipt is
//   an election's contribution receipt (ext/receipts); a group's or a
//   fundraising campaign's gift is no contribution, and a sample must not
//   show one as a tax receipt either.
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
    ...(flavour.website ? { website: flavour.website } : {}), ...(flavour.prospects ? { prospects: flavour.prospects } : {}),
    ...(flavour.callTime ? { callTime: flavour.callTime } : {}), ...(flavour.taxReceipts === false ? { taxReceipts: false } : {}),
  }
  : { opponents: OPPONENTS, areas: AREAS, people: samplePeople(n), shifts: SHIFTS, events: EVENTS, website: WEBSITE });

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

// → what was made: { people, turfs, knocks, shifts, gifts, failed, … }.
//
// opts: headers (the caller's own door), now, db (the database the
// campaign is in; staging's own when left out), volunteer: { cookie, id }
// (the demo's sample's own volunteer account, given a walk list and a shift
// of its own here, so what its "Try this" lines promise is true).
//
// A season of work (SAMPLE_VERSION 5), each through the app's own actions
// as the person who would have done it, never written into the tables as
// if a form had been used:
//   - teammates: a few of the sample's own volunteers made members of the
//     campaign (a made-up account each, like the demo's own volunteer), on
//     a team, each with a walk list (turf.assign) in their neighbourhood;
//     the manager walks two lists of their own
//   - door visits logged by those teammates and by the manager, then dated
//     over the past six weeks (contact.log takes no date: the sample's own
//     made-up visits are dated here, after they are logged, and nothing
//     else is)
//   - gifts over this year and last (gift.log takes the date), monthly
//     donors (tagged "monthly donor"), lapsed donors, thank-yous and donor
//     next steps
//   - who knows whom (relationship.add): a few connectors who each know
//     several people, some close, donors linked to the volunteers who know
//     them, and a few people brought in by a connector; the teammates add
//     people they know themselves
//   - the website (an election's: dataset.website): its home page, who
//     authorized it, a news post and a petition; one share kit; a few
//     people who signed the petition through a teammate's link, sent
//     through the website's own form (forms.js), as a visitor's would be
//   - a welcome ladder (Off), training, a list, a survey, lawn signs for
//     the people tagged for one, and the path to win (an election's: a win
//     number and an election day)
// How much of it there is depends on how many people the sample has
// (lifeSizes): a sample of a dozen people has none of the teammates.
export const fillCampaign = async (app, cookie, dataset, log = console.log, { headers = {}, now = Date.now(), db = null, volunteer = null } = {}) => {
  const call = callWith(app, headers, { cookie });
  const made = { people: 0, turfs: 0, knocks: 0, shifts: 0, gifts: 0, events: 0, tickets: 0, failed: 0 };
  if (dataset.fieldsOff?.length) made.fieldsOff = 0;
  const failed = (name, r) => { if ((made.failed += 1) <= 5) log(`sample: ${name} → ${r.status} ${JSON.stringify(r.json)?.slice(0, 200)}`); };
  const actAs = async (as, name, input, count) => {
    const r = await callWith(app, headers, { cookie: as })(`/api/actions/${name}`, input);
    if (r.ok) { if (count) made[count] = (made[count] || 0) + 1; } else failed(name, r);
    return r.ok ? r.json : null;
  };
  const act = (name, input, count) => actAs(cookie, name, input, count);
  const get = async (path) => {
    const res = await app.request(path, { headers: { ...headers, cookie } });
    return res.ok ? res.json() : null;
  };
  const me = await get('/api/auth/me');
  const wsId = me?.workspace?.id || null;
  // The campaign's clock: its own, else the server's (as the app reads it).
  const tz = me?.workspace?.settings?.tz || timeZone();
  const sizes = lifeSizes(dataset.people.length);
  const r = rng(20261208);

  // Its own opponents, saved on its Rating scale: the demo names the cast's
  // three whatever staging's BASE_CANDIDATES holds in Render.
  const scale = await call('/api/actions/scale.save', {
    candidates: dataset.opponents.map(({ code, name }) => ({ code, name })), ...(dataset.scale ? { words: dataset.scale } : {}),
  });
  if (!scale.ok) log(`sample: scale.save → ${scale.status} ${JSON.stringify(scale.json)?.slice(0, 200)}`);
  // No receipts (taxReceipts: false): every gift is under the amount that
  // gets one, before any gift is logged; the tax line says so.
  if (dataset.taxReceipts === false) await act('receipt.settings', { threshold_cents: NO_RECEIPT_CENTS, notice: NO_RECEIPT_NOTICE });

  const turfIds = [];
  for (const a of dataset.areas) {
    const [s, w, n, e] = a.box;
    const got = await act('turf.create', { name: a.name, color: a.color, polygon: [[s, w], [s, e], [n, e], [n, w]] }, 'turfs');
    turfIds.push(got?.turf?.id || null);
  }
  const areaIndex = new Map(dataset.areas.map((a, i) => [a.name, i]));

  // Who is who: the teammates, the people a connector brought in, and the
  // people who signed through a teammate's link (made later, their own way).
  const plan = planPeople(dataset.people, sizes, areaIndex);
  const prospectIdx = pickProspects(dataset.people, plan, dataset.prospects);
  // A teammate's account needs an email nobody else's account has, in this
  // database of many samples: their own, with this sample's mark in it.
  const mark = randomBytes(4).toString('hex');
  const people = []; // { id, p, i }
  for (const [i, p] of dataset.people.entries()) {
    if (plan.later.has(i)) continue;
    const person = personOf(p);
    if (plan.teammates.includes(i)) {
      person.email = person.email.replace('@', `.${mark}@`);
      person.tags = [...new Set([...(person.tags || []), 'volunteer'])];
    }
    if (plan.monthly.has(i)) person.tags = [...new Set([...(person.tags || []), 'monthly donor'])];
    if (prospectIdx.includes(i)) person.tags = [...new Set([...(person.tags || []), dataset.prospects.tag])];
    const got = await act('person.create', person, 'people');
    const id = got?.person?.id;
    if (id) people.push({ id, p: { ...p, email: person.email, tags: person.tags }, i });
  }
  const byIndex = new Map(people.map((x) => [x.i, x]));

  // ── The team ──
  const team = await makeTeammates(db || await getDb(), wsId, plan.teammates.map((i) => byIndex.get(i)).filter(Boolean), log, now);
  try {
    // Walk lists: the manager two, each teammate their neighbourhood's, the
    // demo's own volunteer the first.
    const turf = (k) => turfIds[k % Math.max(1, turfIds.length)];
    if (me?.user?.id) for (const k of [0, 1]) if (turf(k)) await act('turf.assign', { turf_id: turf(k), user_id: me.user.id });
    for (const t of team) if (turf(t.area)) await act('turf.assign', { turf_id: turf(t.area), user_id: t.id });
    if (volunteer && turf(0)) await act('turf.assign', { turf_id: turf(0), user_id: volunteer.id });
    if (team.length && me?.user?.role !== 'volunteer') {
      const crew = await act('team.create', { name: SEASON.team.name, note: SEASON.team.note, lead_user_id: team[0].id });
      for (const t of team.slice(1)) if (crew?.team?.id) await act('team.member.add', { team_id: crew.team.id, user_id: t.id });
    }

    // ── Door visits: by the teammate whose neighbourhood it is, or by the
    // manager; dated over the past six weeks, the manager's this week.
    const dated = [];
    for (const x of people) {
      if (!x.p.knock) continue;
      const mate = team.find((t) => t.area === areaIndex.get(x.p.area));
      const byManager = !mate || r() < 0.3;
      const got = await actAs(byManager ? cookie : mate.cookie, 'contact.log', { person_id: x.id, channel: 'door', ...x.p.knock }, 'knocks');
      if (got?.contact?.id) dated.push([got.contact.id, byManager ? Math.floor(r() * 6) : Math.floor(r() * r() * 42)]);
    }
    await dateVisits(db || await getDb(), wsId, dated, now);

    // ── Gifts over this year and last ──
    const gifts = [];
    for (const x of people) {
      if (!x.p.gift) continue;
      for (const g of giftsFor(plan.donor.get(x.i), x.p.gift, now, r)) {
        const got = await act('gift.log', { person_id: x.id, amount_cents: g.amount, date: g.date, method: g.monthly ? 'pad' : 'card', ...(g.monthly ? { cadence: 'monthly' } : {}) }, 'gifts');
        if (got?.gift?.id) gifts.push({ id: got.gift.id, person: x.id, date: g.date, amount: g.amount });
      }
    }
    // Most gifts older than ten days are thanked; the newest wait for theirs.
    const tenDaysAgo = new Date(now - 10 * DAY).toISOString().slice(0, 10);
    made.thanked = 0;
    for (const [k, g] of gifts.entries()) {
      if (g.date <= tenDaysAgo && r() < 0.7) await act('gift.thank', { gift_id: g.id, how: SEASON.thanks[k % SEASON.thanks.length] }, 'thanked');
    }
    // The biggest donors this year each have a next step.
    const thisYear = new Date(now).toISOString().slice(0, 4);
    const top = [...new Map(gifts.filter((g) => g.date.startsWith(thisYear)).sort((a, b) => b.amount - a.amount).map((g) => [g.person, g])).values()].slice(0, 3);
    for (const [k, g] of top.entries()) {
      await act('donor.step', { person_id: g.person, step: SEASON.steps[k % SEASON.steps.length], due_on: new Date(now + (2 + k * 4) * DAY).toISOString().slice(0, 10) });
    }
    // Each major-gift prospect has their own next step (one per person: a
    // prospect who is also a top donor gets the prospect's).
    const prospects = prospectIdx.map((i) => byIndex.get(i)).filter(Boolean);
    if (dataset.prospects) made.prospects = prospects.length;
    for (const [k, x] of prospects.entries()) {
      const steps = dataset.prospects.steps;
      await act('donor.step', { person_id: x.id, step: steps[k % steps.length], due_on: new Date(now + (3 + k * 3) * DAY).toISOString().slice(0, 10) });
    }

    // Evening and weekend shifts on Vancouver's clock, as UTC hours; some
    // of the sample's volunteers are on the first ones, and the demo's own
    // volunteer has a place on the first.
    const shiftIds = [];
    for (const [title, location, days, hour] of dataset.shifts) {
      const got = await act('shift.create', { title, location, ...shiftTimes(days, hour, now), capacity: 8 }, 'shifts');
      if (got?.shift?.id) shiftIds.push(got.shift.id);
    }
    const helpers = [...people.filter((x) => x.p.tags?.includes('volunteer')), ...people.filter((x) => !x.p.tags?.includes('volunteer'))].slice(0, 5);
    for (const [k, x] of helpers.entries()) {
      const shift = shiftIds[k < 3 ? 0 : 1];
      if (shift) await act('shift.assign', { shift_id: shift, person_id: x.id });
    }
    if (volunteer && shiftIds[0]) await actAs(volunteer.cookie, 'shift.join', { shift_id: shiftIds[0] });
    // The roles a few of its volunteers took on (volunteer.assign), so the
    // Volunteers roster and the shifts board's tray name them.
    for (const [k, x] of people.filter((y) => y.p.tags?.includes('volunteer')).slice(0, 8).entries()) {
      await act('volunteer.assign', { person_id: x.id, role: VOLUNTEER_ROLES_TAKEN[k % VOLUNTEER_ROLES_TAKEN.length] });
    }

    // Events (ext/gatherings): on for the sample only, with its made-up
    // events, places booked by its people, and some guests in at the door.
    if (dataset.events?.length) await fillEvents(act, dataset.events, people.map((x) => x.id), now, tz);
    // Profile fields that make no sense for a demo kind (a union's "Interested
    // in being a candidate"), taken off as a manager would: retired, never
    // deleted. Staging's sample takes none off.
    if (dataset.fieldsOff?.length) {
      const fields = (await get('/api/fields'))?.fields || [];
      for (const f of fields) {
        if (!f.retired && dataset.fieldsOff.includes(f.name)) await act('field.retire', { id: f.id }, 'fieldsOff');
      }
    }
    // The website: an election's own words; a kind's petitions.
    if (dataset.website) await fillWebsite(act, get, dataset.website);
    const petitions = [...(dataset.petitions || []), ...(dataset.website?.petition ? [dataset.website.petition] : [])];
    if (petitions.length) made.petitions = 0;
    let petition = null;
    for (const p of petitions) {
      const got = await act('site.campaign.save', { kind: 'petition', title: p.title, statement: p.statement, excerpt: p.excerpt || p.statement, goal: p.goal }, 'petitions');
      petition = petition || got?.campaign || null;
    }

    // ── Who knows whom ──
    made.brought = await fillTies(act, actAs, { people, all: dataset.people, plan, byIndex, team, r, prospects, notes: dataset.prospects?.notes });
    made.people += made.brought;

    // ── Sharing: one kit, and people who signed through a teammate's link ──
    const kit = (await act('share.kit.save', { title: SEASON.kit.title, body: SEASON.kit.body, path: petition ? `/act/${petition.slug}` : '/' }))?.kit || null;
    made.referred = 0;
    // Whether /site/ answers as this campaign (the one campaign on staging;
    // the visitor's own sample on the demo).
    let own = null;
    const ownSite = async () => {
      if (own === null) {
        const page = await app.request(`/site/act/${petition.slug}`, { headers: { ...headers, cookie } });
        own = page.status === 200 && (await page.text()).includes(petition.id);
      }
      return own;
    };
    for (const [k, i] of plan.referred.entries()) {
      const p = dataset.people[i];
      const mate = team[k % Math.max(1, team.length)];
      const code = mate ? (await actAs(mate.cookie, 'share.me', {}))?.code : null;
      if (!petition || !code || !(await ownSite())) {
        // No petition, no teammate, or /site/ is another campaign's here (a
        // server holding several, as in the tests): made as anyone else is.
        await act('person.create', personOf(p), 'people');
        continue;
      }
      const res = await app.request('/site/api/forms/petition', {
        method: 'POST',
        // A made-up visitor from a documentation address (RFC 5737), so the
        // website's per-address limit counts each one on its own.
        headers: { 'content-type': 'application/json', ...headers, cookie, 'x-forwarded-for': `192.0.2.${(k % 250) + 1}` },
        body: JSON.stringify({
          campaign: petition.id, first_name: p.first_name, last_name: p.last_name, email: p.email || '', phone: p.email ? '' : (p.phone || ''),
          ref: code, source: kit ? `kit-${kit.code}` : '', client_key: `sample-${mark}-${k}`,
        }),
      });
      if (res.ok) {
        made.referred += 1;
        made.people += 1;
        // Their address, as they gave it when a teammate called to say thanks.
        const signed = (await (db || await getDb()).query(
          'select id from persons where workspace_id = $1 and lower(email) = $2 and deleted_at is null order by created_at desc limit 1', [wsId, String(p.email).toLowerCase()],
        )).rows[0];
        if (signed) await act('person.update', { id: signed.id, ...homeOf(p) });
      } else {
        failed('the petition form', { status: res.status, json: await res.json().catch(() => null) });
        await act('person.create', personOf(p), 'people');
      }
    }

    // ── The rest of a season ──
    await act('ladder.create', {
      name: SEASON.ladder.name, trigger: { kind: 'tag', ref: SEASON.ladder.tag },
      steps: [{ kind: 'followup', text: SEASON.ladder.followup }, { kind: 'wait', n: 3, unit: 'days' }, { kind: 'tag', tag: SEASON.ladder.after }],
    });
    const section = (await act('learn.section.save', SEASON.training.section))?.section;
    for (const l of SEASON.training.lessons) await act('learn.lesson.save', { section_id: section?.id || null, title: l.title, kind: 'note', body: l.body, audience: 'everyone', published: true });
    const unsure = people.filter((x) => x.p.knock?.rating === '3').slice(0, 25).map((x) => x.id);
    if (unsure.length) await act('list.create', { name: SEASON.list, kind: 'people', person_ids: unsure });
    const survey = (await act('survey.create', { name: SEASON.survey.name, context: 'door' }))?.survey;
    for (const q of survey ? SEASON.survey.questions : []) await act('survey.question.add', { survey_id: survey.id, ...q });
    for (const [k, x] of people.filter((y) => y.p.tags?.includes('lawn sign')).slice(0, 8).entries()) {
      await act('sign.place', { kind: 'lawn', person_id: x.id, status: k % 3 === 2 ? 'requested' : 'installed' });
    }
    // An election's path to win: the votes it needs (four in ten of its
    // people, as a sample's own number) and its election day.
    if (dataset.opponents.length) {
      const votes = Math.max(1, Math.round(dataset.people.length * 0.4));
      await act('pathtowin.save', { election_day: electionDay(now), races: { [dataset.race || 'council']: { how: 'direct', votes } } });
    }
    // Call time (callTime): the first teammate in a seat, and a bank of the
    // prospects and this year's biggest donors for them to call. Last, as
    // the seat changes what the teammate's own sign-in may do.
    if (dataset.callTime && team.length && me?.user?.role !== 'volunteer') {
      made.callTime = await fillCallTime(act, db || await getDb(), wsId, dataset.callTime, team[0], people, [...prospects.map((x) => x.id), ...top.map((g) => g.person)]);
    }
  } finally {
    await endTeammates(db || await getDb(), team);
  }
  return made;
};

// A dataset's person as person.create takes it.
const personOf = ({ area: _area, knock: _knock, gift: _gift, ...person }) => person;

// Where a dataset's person lives: everything person.create takes but who
// they are and how to reach them.
const homeOf = (p) => {
  const { first_name: _f, last_name: _l, name: _n, email: _e, phone: _p, tags: _t, ...home } = personOf(p);
  return home;
};

// A kind with no receipts (taxReceipts: false): the most receipt.settings
// takes, over any gift a sample logs, and a tax line that says so.
export const NO_RECEIPT_CENTS = 100_000_000;
export const NO_RECEIPT_NOTICE = 'Gifts to this sample get no receipt.';

// The major-gift prospects (dataset.prospects), by their place in the
// dataset's people: ones with a phone (call time calls them), never a
// teammate or someone made later, the biggest givers first, then in order.
// About one in twenty people, at least one, at most prospects.n.
const pickProspects = (people, plan, prospects) => {
  if (!prospects) return [];
  const n = Math.min(prospects.n, Math.max(1, Math.floor(people.length / 20)));
  return people.map((p, i) => [p, i])
    .filter(([p, i]) => p.phone && !plan.later.has(i) && !plan.teammates.includes(i))
    .sort(([a, i], [b, j]) => (b.gift || 0) - (a.gift || 0) || i - j)
    .slice(0, n)
    .map(([, i]) => i);
};

// Call time (dataset.callTime): a seat (candidate.save) for a teammate, the
// teammate's account put in it, and a call-time bank in it (bank.create
// with the seat) of the people given. → how many numbers the bank holds.
// The account goes in the seat as candidate.invite puts a member already on
// the team in one (ext/candidates/invite.js linkMember, in a write of the
// sample's own, as the teammates are made): the demo refuses invites
// (demo/off.js), and no invite is needed for a member already there.
const fillCallTime = async (act, db, wsId, { office, bank, ask }, mate, people, ids) => {
  const person = people.find((x) => x.id === mate.person);
  if (!person?.p.email || !wsId) return 0;
  const name = `${person.p.first_name} ${person.p.last_name}`.trim();
  const seat = (await act('candidate.save', { name, office, email: person.p.email }))?.candidate;
  if (!seat) return 0;
  await runAction(db, { workspaceId: wsId, actorId: null, action: 'sample.seat' }, async (tx, emit) => {
    await linkMember(tx, emit, wsId, seat, { user_id: mate.id, role: 'volunteer', name });
  });
  const got = await act('bank.create', { name: bank, person_ids: [...new Set(ids)], candidate_id: seat.id, ask_cents: ask });
  return got?.added || 0;
};

// How much of a season a sample of n people holds.
export const lifeSizes = (n) => ({
  teammates: Math.min(4, Math.floor(n / 15)),
  connectors: Math.min(6, Math.floor(n / 10)),
  brought: Math.min(4, Math.floor(n / 20)),
  referred: Math.min(6, Math.floor(n / 15)),
});

// An election day about eleven weeks ahead, on a Saturday.
export const electionDay = (now) => {
  const d = new Date(now + 75 * DAY);
  d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
};

// Who plays which part, by their place in the dataset's people.
//   teammates  one with an email in each neighbourhood (the first ones)
//   brought    the last ones with a phone or an email: brought in by a connector
//   referred   the ones before them with an email: signed through a link
//   donor      each donor's history: 'lapsed', 'monthly', 'renewed' or 'new'
const DONOR_KINDS = ['lapsed', 'monthly', 'renewed', 'new'];
const planPeople = (people, sizes, areaIndex) => {
  const teammates = [];
  for (let k = 0; k < sizes.teammates; k += 1) {
    const i = people.findIndex((p, j) => p.email && areaIndex.get(p.area) === k % Math.max(1, areaIndex.size) && !teammates.includes(j));
    if (i >= 0) teammates.push(i);
  }
  const brought = [];
  const referred = [];
  for (let i = people.length - 1; i >= 0 && (brought.length < sizes.brought || referred.length < sizes.referred); i -= 1) {
    const p = people[i];
    if (teammates.includes(i)) continue;
    if (brought.length < sizes.brought && (p.email || p.phone)) brought.push(i);
    else if (referred.length < sizes.referred && p.email) referred.push(i);
  }
  const later = new Set([...brought, ...referred]);
  const donor = new Map();
  const monthly = new Set();
  let n = 0;
  for (const [i, p] of people.entries()) {
    if (!p.gift || later.has(i)) continue;
    const kind = DONOR_KINDS[n % DONOR_KINDS.length];
    n += 1;
    donor.set(i, kind);
    if (kind === 'monthly') monthly.add(i);
  }
  return { teammates, brought, referred, later, donor, monthly };
};

// A donor's gifts: [{ date, amount, monthly }], none after today.
const giftsFor = (kind, amount, now, r) => {
  const today = new Date(now);
  const y = today.getUTCFullYear();
  const day = (d) => d.toISOString().slice(0, 10);
  const lastYear = () => day(new Date(Date.UTC(y - 1, Math.floor(r() * 12), 1 + Math.floor(r() * 28))));
  const thisYear = () => {
    const start = Date.UTC(y, 0, 1);
    return day(new Date(start + Math.floor(r() * ((now - start) / DAY + 1)) * DAY));
  };
  if (kind === 'lapsed') return [{ date: lastYear(), amount }, ...(r() < 0.5 ? [{ date: lastYear(), amount }] : [])];
  if (kind === 'renewed') return [{ date: lastYear(), amount }, { date: thisYear(), amount }];
  if (kind === 'monthly') {
    // The same day each month, for the last six months.
    const each = Math.max(100, Math.round(amount / 4 / 100) * 100);
    const dom = 1 + Math.floor(r() * 28);
    const out = [];
    for (let m = 0; m < 7 && out.length < 6; m += 1) {
      const d = new Date(Date.UTC(y, today.getUTCMonth() - m, dom));
      if (d.getTime() <= now) out.push({ date: day(d), amount: each, monthly: true });
    }
    return out;
  }
  return [{ date: thisYear(), amount }];
};

// The teammates' accounts: made in the campaign as its demo volunteer is
// (server/demo/sandbox.js), each a member with the volunteer role, signed
// in for the length of the fill only. Their passwords are no password at
// all: nobody can sign in as one.
const makeTeammates = async (db, wsId, mates, log, now) => {
  const out = [];
  if (!wsId) return out;
  for (const [area, x] of mates.entries()) {
    try {
      const id = newId();
      const name = `${x.p.first_name} ${x.p.last_name}`.trim();
      await db.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [id, x.p.email, name, 'none']);
      await db.query('insert into memberships (user_id, workspace_id, role) values ($1, $2, $3)', [id, wsId, 'volunteer']);
      await runAction(db, { workspaceId: wsId, actorId: null, action: 'sample.teammate' }, async (tx, emit) => {
        emit('membership', id, 'create', { email: x.p.email, role: 'volunteer' });
      });
      const token = await createSession(db, id, wsId, { expiresAt: new Date(now + 15 * 60_000) });
      out.push({ id, area, token, cookie: `${SESSION_COOKIE}=${token}`, person: x.id });
    } catch (e) { log(`sample: a teammate could not be made: ${String(e?.message || e).split('\n')[0].slice(0, 200)}`); }
  }
  return out;
};
const endTeammates = async (db, team) => {
  for (const t of team) await destroySession(db, t.token).catch(() => {});
};

// The sample's own visits, dated `days` before now (contact.log takes no
// date). [[contact id, days ago]], in this campaign only. A person a dated
// visit rated was rated then, not today (persons.rated_at follows their
// newest rated visit), so "rated" and "visited" tell the same story.
const dateVisits = async (db, wsId, dated, now) => {
  if (!wsId || !dated.length) return;
  const moved = [];
  for (const [id, days] of dated) {
    if (!days) continue;
    await db.query('update contacts set created_at = $3 where id = $1 and workspace_id = $2', [id, wsId, new Date(now - days * DAY - Math.floor((days * 7919) % 36_000) * 1000)]);
    moved.push(id);
  }
  if (!moved.length) return;
  await db.query(
    `update persons p set rated_at = c.at
       from (select person_id, max(created_at) as at from contacts
              where workspace_id = $1 and rating is not null
                and person_id in (select person_id from contacts where workspace_id = $1 and id = any ($2::uuid[]))
              group by person_id) c
      where p.id = c.person_id and p.workspace_id = $1 and p.rated_at is not null`,
    [wsId, moved],
  );
};
// The volunteer roles (shared/canvass.js) the sample's volunteers take on:
// ones any kind of campaign has.
const VOLUNTEER_ROLES_TAKEN = ['doorknocking', 'phoning', 'event_hosting', 'data_entry', 'social_media', 'food'];

// The home page's headline and positions, who authorized the site, and a
// news post, each published. Another kind's website (w.roles, w.donate)
// also names the ways to help its volunteer forms offer, in place of the
// full list, whose voting-place roles are an election's, and says on its
// Donate page what a gift pays for, in place of the template's "Who can
// give" (an election's rules).
const fillWebsite = async (act, get, w) => {
  if (w.agent) await act('site.settings.save', { org: { agentName: w.agent.name, agentContact: w.agent.contact } });
  const site = await get('/api/site');
  // A page's modules, each changed by fn, saved and published.
  const edit = async (slug, fn) => {
    const row = site?.pages?.find((p) => p.slug === slug);
    const page = row ? (await get(`/api/site/pages/${row.id}`))?.page : null;
    if (!page?.draft?.modules) return;
    const modules = page.draft.modules.map((m) => {
      if (m.kind === 'volunteer' && w.roles?.length) return { ...m, props: { ...m.props, roles: [...w.roles] } };
      return fn(m);
    });
    if (await act('site.page.save', { id: page.id, modules })) await act('site.page.publish', { id: page.id });
  };
  await edit('home', (m) => {
    if (m.kind === 'hero') return { ...m, props: { ...m.props, titlePrefix: w.headline, text: w.text } };
    if (m.kind === 'columns') return { ...m, props: { ...m.props, intro: w.intro, items: w.positions.map((p) => ({ ...p })) } };
    if (m.kind === 'donate' && w.donate) return { ...m, props: { ...m.props, intro: w.donate.intro } };
    return m;
  });
  if (w.donate) {
    await edit('donate', (m) => {
      if (m.kind === 'donate') return { ...m, props: { ...m.props, intro: w.donate.intro } };
      if (m.kind === 'text') return { ...m, props: { ...m.props, title: w.donate.note.title, body: w.donate.note.body } };
      return m;
    });
  }
  if (w.roles?.length) await edit('volunteer', (m) => m);
  const post = (await act('site.post.save', { title: w.post.title, excerpt: w.post.excerpt, body: w.post.body }))?.post;
  if (post) await act('site.post.publish', { id: post.id, published: true });
};

// Who knows whom: connectors who each know several people in their
// neighbourhood (the first ones close), donors linked to a volunteer who
// knows them, people brought in by a connector, and each teammate's own.
const fillTies = async (act, actAs, { people, all, plan, byIndex, team, r, prospects = [], notes = [] }) => {
  const teamPeople = new Set(team.map((t) => t.person));
  const volunteers = people.filter((x) => x.p.tags?.includes('volunteer') && !teamPeople.has(x.id));
  const others = people.filter((x) => !teamPeople.has(x.id) && !volunteers.includes(x));
  const connectors = [...volunteers, ...others].slice(0, plan.teammates.length ? Math.max(1, Math.min(6, Math.floor(people.length / 10))) : Math.min(1, people.length));
  const ties = SEASON.ties;
  for (const [c, from] of connectors.entries()) {
    const near = people.filter((x) => x.id !== from.id && x.p.area === from.p.area && !connectors.includes(x));
    const n = 4 + (c % 3);
    for (let k = 0; k < Math.min(n, near.length); k += 1) {
      const to = near[(c * 7 + k * 3) % near.length];
      await act('relationship.add', {
        from_id: from.id, person_id: to.id, kind: ties[(c + k) % ties.length], close: k < 2 && c % 2 === 0,
        ...(k === 0 ? { note: SEASON.notes[c % SEASON.notes.length] } : {}),
      });
    }
  }
  // Every donor known by a volunteer, so the nudge and the follow-up go to them.
  const knowers = connectors.length ? connectors : volunteers;
  for (const [k, i] of [...plan.donor.keys()].entries()) {
    const donor = byIndex.get(i);
    const from = knowers[k % Math.max(1, knowers.length)];
    if (donor && from && from.id !== donor.id) await act('relationship.add', { from_id: from.id, person_id: donor.id, kind: k % 2 ? 'friend' : 'neighbour', close: k % 3 === 0 });
  }
  // Each major-gift prospect known by a supporter, close, and how.
  for (const [k, x] of prospects.entries()) {
    const from = knowers[(k + 1) % Math.max(1, knowers.length)];
    if (from && from.id !== x.id) {
      await act('relationship.add', { from_id: from.id, person_id: x.id, kind: ties[(k + 2) % ties.length], close: true, ...(notes?.length ? { note: notes[k % notes.length] } : {}) });
    }
  }
  // Brought in by a connector: someone they know, new to the list.
  let brought = 0;
  for (const [k, i] of plan.brought.entries()) {
    const from = connectors[k % Math.max(1, connectors.length)];
    const p = all[i];
    if (!from) continue;
    const got = await act('relationship.add', {
      from_id: from.id, kind: ties[k % ties.length], close: k === 0,
      person: { name: `${p.first_name} ${p.last_name}`.trim(), ...(p.email ? { email: p.email } : { phone: p.phone }) },
    });
    if (got?.created_person) {
      brought += 1;
      // Their address, as the connector gave it later.
      await act('person.update', { id: got.person.id, ...homeOf(p) });
    }
    else if (!got) await act('person.create', personOf(p), 'people');
  }
  // Each teammate's own: people on their walk list they know.
  for (const t of team) {
    const area = people.find((y) => y.id === t.person)?.p.area;
    const near = people.filter((x) => x.id !== t.person && x.p.area === area);
    for (let k = 0; k < Math.min(3, near.length); k += 1) {
      await actAs(t.cookie, 'relationship.add', { person_id: near[(k * 5 + Math.floor(r() * 3)) % near.length].id, kind: ties[k % ties.length] });
    }
  }
  return brought;
};

// Today's event (startsIn): on today at a daytime or evening hour on the
// campaign's clock, whatever the hour the sample is made: begun an hour
// ago when that is between 9 am and 7 pm there, else at 9 am (made before
// it) or 7 pm (made after it).
export const todayStart = (now, tz) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(now)).map((x) => [x.type, Number(x.value)]));
  const hour = Math.min(19, Math.max(9, parts.hour - 1));
  return now - (parts.minute * 60 + parts.second) * 1000 - (parts.hour - hour) * 3600_000 - (now % 1000);
};

// Today's event's times: from todayStart, for `hours`, and still on at
// least an hour after `now`. Made late in the evening, the event that began
// at 7 pm would otherwise be over already, and its bookings and check-ins
// refused ("That event is over").
export const todayTimes = (now, tz, hours) => {
  const at = todayStart(now, tz);
  const ends = Math.max(at + hours * 3600_000, now - (now % 1000) + 3600_000);
  return { starts_at: new Date(at).toISOString(), ends_at: new Date(ends).toISOString() };
};

const fillEvents = async (act, events, peopleIds, now, tz = 'UTC') => {
  if (!(await act('workspace.gatherings', { on: true }, 'events'))) return;
  let next = 0;
  for (const e of events) {
    const times = e.startsIn != null
      ? todayTimes(now, tz, e.hours)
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
