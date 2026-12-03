// A visitor's private sample, a "sandbox" (DEMO.md 3.4): one made-up
// campaign in the demo's database, with two made-up accounts (its manager
// and one volunteer), started by a visitor's click and deleted 24 hours
// after that click, never later. Only on the demo, in the mode where every
// visitor has a sample of their own (lib/demoguard.js demoOn): every
// function here answers null or does nothing anywhere else.
//
//   build(db, { kind, place, pooled })   make one and fill it
//   start(db, { kind, place, ip, held }) what "Open my sample" does: one
//                                        from the pool at once, or one made
//                                        now; → { token, endsAt, start }.
//                                        One press is one sample, and a
//                                        sample the browser already holds
//                                        goes only once the new one is there
//   switchView(db, session, who)         the other account of the same sample
//   remove(db, workspaceId, what)        delete one, and count why
//   sandboxOf(db, workspaceId)           its row, or null
//   refillPool(db)                       keep a few ready ahead of visitors
//   count(db, row, what)                 one more in the demo's counts
//
// The 24 hours run from when the visitor starts the sample (started_at):
// expires_at is written once, then, and nothing moves it. A sample waiting
// in the pool has no end yet; one nobody takes is deleted six hours after
// it was made (server/demo/sweep.js).
//
// Nothing here keeps anything about a visitor: no address, nothing typed.
// The two accounts' emails end @demo.invalid (a name kept so no mail can
// reach it), and their passwords are no password at all: the only way in is
// the sign-in this file makes.
//
// A sample is never made as somebody else's: making one, and filling the
// pool, run with no sample in scope (lib/demoscope.js outOfScope) even when
// a visitor's own request started them, and the new sample's first lines
// of history are written as the new sample itself.
import { randomBytes } from 'node:crypto';
import { createSession, destroySession, SESSION_COOKIE } from '../lib/auth.js';
import { now } from '../lib/clock.js';
import { demoOn } from '../lib/demoguard.js';
import { busyRefusal, demoCaps, fillHeaders, forgetSample, makeRefusal, sampleEnds } from '../lib/democaps.js';
import { inSandbox, outOfScope, registerPackLoader } from '../lib/demoscope.js';
import { newId, runAction } from '../lib/events.js';
import { fillCampaign } from '../lib/samplecampaign.js';
import { createWorkspace, recordCreated, SIGNUP_LOCK } from '../lib/setup.js';
import { kindOf } from './kinds/index.js';
import { placeOf } from './places/index.js';
import { demoSchema } from './schema.js';

export const NOT_WORKED = 'That didn’t work. Try again?';
export const NOT_READY = 'That sample isn’t ready yet. Pick one that is.';
export const WAIT = 'Your sample is being set up. Give it a moment.';

// ── What a sample answers with (lib/demoscope.js) ──
// Its own name, rules, place and map, from its kind and its place. Only
// kind, place, labels and dates are ever kept in the campaign's settings:
// they are sent to every member, volunteers included.
export const packOf = ({ name, settings, endsAt }, base = {}) => {
  const kind = kindOf(settings?.demo?.kind);
  const place = placeOf(settings?.demo?.place);
  if (!kind || !place) return null;
  return {
    ...base,
    name: name || kind.name,
    jurisdiction: `sample-${place.key}`,
    tz: place.tz, city: place.city, region: place.region,
    box: [...place.map.box],
    currency: place.currency, locale: place.locale,
    slates: place.slates.map((s) => ({ ...s })),
    // A kind with no opponents (a union, say) names none on its scale.
    candidates: kind.opponents === false ? [] : place.candidates.map((c) => ({ ...c })),
    demo: {
      kind: kind.key, place: place.key, label: `${kind.label} · ${place.label}`, endsAt: endsAt || null,
      start: kind.start, tryThis: [...kind.tryThis], areasOff: [...kind.areasOff], rules: place.rules.note,
    },
  };
};
registerPackLoader(packOf);

// ── The demo's counts (DEMO.md 3.14): numbers by day, nothing else ──
const day = () => new Date(now()).toISOString().slice(0, 10);
const WHAT = /^[a-z_]{1,24}(:[a-z0-9_/-]{1,40})?$/;
export const count = async (db, { kind = '', place = '', country = '' } = {}, what, n = 1) => {
  if (!demoOn() || !WHAT.test(String(what))) return;
  try {
    await demoSchema(db);
    await db.query(
      `insert into demo_counts (day, kind, place, country, what, n) values ($1, $2, $3, $4, $5, $6)
       on conflict (day, kind, place, country, what) do update set n = demo_counts.n + excluded.n`,
      [day(), String(kind || ''), String(place || ''), String(country || ''), what, n],
    );
  } catch { /* a count never breaks what it counts */ }
};

export const sandboxOf = async (db, workspaceId) => {
  if (!demoOn() || !workspaceId) return null;
  await demoSchema(db);
  return (await db.query('select * from demo_sandboxes where workspace_id = $1', [workspaceId])).rows[0] || null;
};

// ── Deleting one ──
// The tables that hold a campaign's id with no link that deletes their rows
// when the campaign goes: read from the database itself, so a table added
// later is never forgotten (server/test/demo-expiry.test.js keeps it true).
const loose = async (tx) => (await tx.query(
  `select c.table_name as t from information_schema.columns c
     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'workspace_id' and c.table_name <> 'demo_sandboxes'
      and not exists (
        select 1 from pg_constraint k
          join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
         where k.contype = 'f' and k.confrelid = 'public.workspaces'::regclass and k.confdeltype = 'c'
           and k.conrelid = format('public.%I', c.table_name)::regclass and a.attname = 'workspace_id')
    order by 1`,
)).rows.map((r) => r.t);
// The tables that hold an account's id the same way (a user_id column with
// no deleting link to users).
const looseUsers = async (tx) => (await tx.query(
  `select c.table_name as t from information_schema.columns c
     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'user_id'
      and not exists (
        select 1 from pg_constraint k
          join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
         where k.contype = 'f' and k.confrelid = 'public.users'::regclass and k.confdeltype = 'c'
           and k.conrelid = format('public.%I', c.table_name)::regclass and a.attname = 'user_id')
    order by 1`,
)).rows.map((r) => r.t);
const ident = (t) => `"${String(t).replace(/"/g, '""')}"`;

// what: why it went, for the counts ('ended', 'changed', 'error', 'recycled');
// null: not counted (the bench's own samples, which no visitor ended).
// → true when a sample was deleted. Only ever a campaign that has a row in
// demo_sandboxes: nothing else can be deleted through here.
export const remove = async (db, workspaceId, what = 'ended') => {
  if (!demoOn() || !workspaceId) return false;
  await demoSchema(db);
  const row = await db.transaction(async (tx) => {
    const r = (await tx.query('select * from demo_sandboxes where workspace_id = $1 for update', [workspaceId])).rows[0];
    if (!r) return null;
    // Every account in the campaign, not only the two this file made: if
    // one were ever added, it goes too. Read before the campaign is deleted.
    const members = (await tx.query('select user_id from memberships where workspace_id = $1', [workspaceId])).rows.map((m) => m.user_id);
    const users = [...new Set([r.manager_id, r.volunteer_id, ...members].map(String))];
    for (const t of await loose(tx)) await tx.query(`delete from ${ident(t)} where workspace_id = $1`, [workspaceId]);
    await tx.query('delete from workspaces where id = $1', [workspaceId]);
    // Then each of those accounts that is in no campaign any more. One that
    // is also in another sample stays, with everything it has there.
    const gone = (await tx.query(
      'select id from users where id = any ($1::uuid[]) and not exists (select 1 from memberships m where m.user_id = users.id)', [users],
    )).rows.map((u) => u.id);
    if (gone.length) {
      for (const t of await looseUsers(tx)) await tx.query(`delete from ${ident(t)} where user_id = any ($1::uuid[])`, [gone]);
      await tx.query('delete from users where id = any ($1::uuid[])', [gone]);
    }
    return r;
  });
  if (row) forgetSample(workspaceId);
  if (row && what) await count(db, row, what);
  return Boolean(row);
};

// ── Making one ──
const settingsOf = (s) => (typeof s === 'string' ? JSON.parse(s) : s || {});
// The rows: two accounts, the campaign, the volunteer's place in it, and
// the sample's own row. One write, under sign-up's lock; and under that
// lock, once more, whether there is room (spare: a sample its visitor is
// giving up for this one). Two starts at the same moment are let through
// one after the other, so they cannot both take the last place.
// → null when the demo is full.
const rows = async (db, kind, place, { startedAt, spare = 0 }) => {
  const n = randomBytes(8).toString('hex');
  const manager = { id: newId(), email: `manager-${n}@demo.invalid`, name: kind.manager };
  const volunteer = { id: newId(), email: `volunteer-${n}@demo.invalid`, name: 'Sample Volunteer' };
  const jurisdiction = `sample-${place.key}`;
  const workspaceId = await db.transaction(async (tx) => {
    await tx.query(`select pg_advisory_xact_lock(${SIGNUP_LOCK})`);
    const live = Number((await tx.query("select count(*) as n from demo_sandboxes where state <> 'failed'")).rows[0].n);
    if (live - spare >= demoCaps().maxLive) return null;
    for (const u of [manager, volunteer]) {
      await tx.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [u.id, u.email, u.name, 'none']);
    }
    const id = await createWorkspace(tx, { userId: manager.id, name: kind.name, jurisdiction });
    const settings = settingsOf((await tx.query('select settings from workspaces where id = $1', [id])).rows[0].settings);
    // Its own address for its pages, which nobody can guess from its name.
    await tx.query('update workspaces set slug = $2, settings = $3 where id = $1', [id, `sample-${n}`,
      JSON.stringify({ ...settings, tz: place.tz, demo: { kind: kind.key, place: place.key } })]);
    await tx.query('insert into memberships (user_id, workspace_id, role) values ($1, $2, $3)', [volunteer.id, id, 'volunteer']);
    await tx.query(
      `insert into demo_sandboxes (workspace_id, kind, place, country, manager_id, volunteer_id, made_at, started_at, expires_at, state)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'making')`,
      [id, kind.key, place.key, place.country || null, manager.id, volunteer.id, new Date(now()), startedAt, startedAt ? sampleEnds(startedAt) : null],
    );
    return id;
  });
  return workspaceId ? { workspaceId, manager, volunteer, jurisdiction } : null;
};
// Its first lines of history, as any campaign's: who made it and who is in it.
const record = async (db, { workspaceId, manager, volunteer, jurisdiction }, kind) => {
  await recordCreated(db, { workspaceId, userId: manager.id, email: manager.email, name: kind.name, jurisdiction });
  await runAction(db, { workspaceId, actorId: manager.id, action: 'demo.volunteer' }, async (tx, emit) => {
    emit('membership', volunteer.id, 'create', { email: volunteer.email, role: 'volunteer' });
  });
};

// How many people a new sample holds: the place's own number, or
// DEMO_SAMPLE_PEOPLE (1 to 500) when it is set.
const samplePeople = (place, env = process.env) => {
  const n = Number(String(env.DEMO_SAMPLE_PEOPLE ?? '').trim());
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : place.people;
};

// The sample's people, turfs, visits, gifts and shifts, through the app's
// own doors as its manager (lib/samplecampaign.js fillCampaign), so the
// lists and the history are in step as they are in any campaign.
//
// Then what the sample's own "Try this" lines promise (kinds/*.js), so each
// is true the moment the visitor reads it: its volunteer has a turf to walk
// and a shift of their own, and a few of its people are signed up for the
// first shifts.
const fill = async (db, { workspaceId, manager, volunteer }, kind, place, log) => {
  const { app } = await import('../index.js');
  const ends = { expiresAt: new Date(now() + 15 * 60_000) };
  const token = await createSession(db, manager.id, workspaceId, ends);
  const asVolunteer = await createSession(db, volunteer.id, workspaceId, ends);
  try {
    const got = await fillCampaign(app, `${SESSION_COOKIE}=${token}`, place.dataset(kind, samplePeople(place)), log, { headers: fillHeaders(), now: now() });
    const act = async (who, name, input) => {
      const res = await app.request(`/api/actions/${name}`, {
        method: 'POST', headers: { 'content-type': 'application/json', ...fillHeaders(), cookie: `${SESSION_COOKIE}=${who}` }, body: JSON.stringify(input),
      });
      if (res.status >= 300 && (got.failed += 1) <= 5) log(`demo: ${name} → ${res.status} ${(await res.text()).slice(0, 200)}`);
    };
    const ids = async (sql) => (await db.query(sql, [workspaceId])).rows.map((r) => r.id);
    const [turf] = await ids('select id from turfs where workspace_id = $1 and deleted_at is null order by created_at, id limit 1');
    // The cast's shifts, not its events' (an event's shift books places, not people).
    const shifts = await ids(`select s.id from shifts s where s.workspace_id = $1 and s.deleted_at is null
      and not exists (select 1 from gatherings g where g.shift_id = s.id) order by s.starts_at, s.id limit 2`);
    const people = await ids('select id from persons where workspace_id = $1 and deleted_at is null order by created_at, id limit 5');
    if (turf) await act(token, 'turf.assign', { turf_id: turf, user_id: volunteer.id });
    for (const [i, person] of people.entries()) {
      const shift = shifts[i < 3 ? 0 : 1];
      if (shift) await act(token, 'shift.assign', { shift_id: shift, person_id: person });
    }
    if (shifts[0]) await act(asVolunteer, 'shift.join', { shift_id: shifts[0] });
    return got;
  } finally {
    await destroySession(db, token);
    await destroySession(db, asVolunteer);
  }
};

// What build answers when the demo is full at the moment the row would be
// written: nothing was made.
export const FULL = Object.freeze({ full: true });
// → the sample's row; null when it could not be made (it is then gone);
// FULL when there is no room. pooled: made ahead, for the next visitor who
// picks this kind and place. spare: 1 when the visitor is giving one up.
export const build = (db, opts, log = console.log) => (demoOn() ? outOfScope(() => buildOne(db, opts, log)) : Promise.resolve(null));
const buildOne = async (db, { kind: kindKey, place: placeKey, pooled = false, spare = 0 }, log) => {
  const kind = kindOf(kindKey);
  const place = placeOf(placeKey);
  if (!kind || !place) return null;
  await demoSchema(db);
  const startedAt = pooled ? null : new Date(now());
  let made = null;
  try {
    made = await rows(db, kind, place, { startedAt, spare });
    if (!made) return FULL;
    await inSandbox(db, made.workspaceId, () => record(db, made, kind));
    const got = await fill(db, made, kind, place, log);
    if (!got.people || !got.turfs) throw new Error(`the sample came out empty ${JSON.stringify(got)}`);
    if (got.failed) log(`demo: ${got.failed} of a sample’s steps failed; it stays as made`);
    return (await db.query('update demo_sandboxes set state = $2 where workspace_id = $1 returning *', [made.workspaceId, pooled ? 'pooled' : 'ready'])).rows[0] || null;
  } catch (e) {
    log(`demo: making a sample failed: ${String(e?.message || e).split('\n')[0].slice(0, 300)}`);
    if (made) {
      await db.query("update demo_sandboxes set state = 'failed' where workspace_id = $1", [made.workspaceId]).catch(() => {});
      await remove(db, made.workspaceId, 'error').catch(() => {});
    } else await count(db, { kind: kind.key, place: place.key, country: place.country }, 'error');
    return null;
  }
};

// One from the pool, the oldest that is not too old to hand out. Its 24
// hours start now.
const claim = async (db, kind, place) => {
  const at = new Date(now());
  const fresh = new Date(now() - demoCaps().pooledHours * 3_600_000);
  return (await db.query(
    `update demo_sandboxes set state = 'ready', started_at = $3, expires_at = $4
      where workspace_id = (
        select workspace_id from demo_sandboxes
         where state = 'pooled' and kind = $1 and place = $2 and made_at > $5
         order by made_at limit 1 for update skip locked)
        and state = 'pooled'
      returning *`,
    [kind, place, at, sampleEnds(at), fresh],
  )).rows[0] || null;
};

// How many samples are alive, how many visitors started one this hour, and
// how many are made ahead and ready to hand out (pooled).
export const liveNow = async (db) => {
  const r = (await db.query(
    `select count(*) filter (where state <> 'failed') as live,
            count(*) filter (where started_at > $1) as hour,
            min(started_at) filter (where state = 'ready') as oldest,
            count(*) filter (where state = 'pooled' and made_at > $2) as pooled
       from demo_sandboxes`, [new Date(now() - 3_600_000), new Date(now() - demoCaps().pooledHours * 3_600_000)],
  )).rows[0];
  return { live: Number(r.live), madeThisHour: Number(r.hour), oldest: r.oldest ? new Date(r.oldest).toISOString() : null, pooled: Number(r.pooled) };
};

const signIn = async (db, row, userId) => {
  const endsAt = new Date(row.expires_at);
  return { token: await createSession(db, userId, row.workspace_id, { expiresAt: endsAt }), endsAt, maxAge: Math.max(1, Math.floor((endsAt.getTime() - now()) / 1000)) };
};

// How many samples are being made for visitors at this moment (each is a
// few hundred calls through the app), the addresses with a first start
// under way, and the samples being changed for another.
let building = 0;
const starting = new Set();
const changing = new Map();

// "Open my sample". held: the sample this browser already has (its row), if
// any; it is deleted once the new one is there, so one browser holds one
// sample and a start that fails leaves the visitor with theirs.
// → { token, endsAt, maxAge, start, row } or { refused: { status, error } }.
//
// One press is one sample. A browser that holds a sample and presses twice
// gets the same new one for both presses (the two are told apart from any
// other browser by its own sign-in). A browser with none is known only by
// its address: while a start from that address is under way, another from
// it is asked to wait.
export const start = async (db, { kind: kindKey, place: placeKey, ip, held = null }, log = console.log) => {
  if (!demoOn()) return null;
  const kind = kindOf(kindKey);
  const place = placeOf(placeKey);
  if (!kind || !place) return { refused: { status: 400, error: NOT_READY } };
  if (held) {
    const key = String(held.workspace_id);
    if (!changing.has(key)) changing.set(key, startOne(db, { kind, place, ip, held }, log).finally(() => changing.delete(key)));
    return changing.get(key);
  }
  const who = String(ip || 'local');
  if (starting.has(who)) return { refused: { status: 409, error: WAIT } };
  starting.add(who);
  try { return await startOne(db, { kind, place, ip, held: null }, log); } finally { starting.delete(who); }
};
const startOne = async (db, { kind, place, ip, held }, log) => {
  await demoSchema(db);
  const say = async (refused) => {
    await count(db, { kind: kind.key, place: place.key, country: place.country }, refused.what);
    return { refused: { status: refused.status, error: refused.error } };
  };
  const spare = held ? 1 : 0;
  const { live, madeThisHour } = await liveNow(db);
  const refused = makeRefusal({ ip, live: live - spare, madeThisHour });
  if (refused) return say(refused);
  let row = await claim(db, kind.key, place.key);
  if (!row) {
    // No waiting between this check and the count: a burst cannot pass it together.
    if (building >= demoCaps().buildsAtOnce) return say(busyRefusal());
    building += 1;
    try { row = await build(db, { kind: kind.key, place: place.key, spare }, log); } finally { building -= 1; }
  }
  if (row === FULL) return say(busyRefusal());
  if (!row) return { refused: { status: 500, error: NOT_WORKED } };
  if (held) await remove(db, held.workspace_id, 'changed');
  await count(db, row, 'made');
  return { ...(await signIn(db, row, row.manager_id)), start: kind.start, row };
};

// "See what volunteers see", and back: a new sign-in as the other account
// of the caller's own sample, ending when the sample does; the old sign-in
// is dropped. Never anyone else's sample: the row is found by the caller's
// own campaign.
export const switchView = async (db, { workspaceId, session }, who) => {
  if (!demoOn() || !['volunteer', 'manager'].includes(who)) return null;
  const row = await sandboxOf(db, workspaceId);
  if (!row || row.state !== 'ready') return null;
  const signed = await signIn(db, row, who === 'volunteer' ? row.volunteer_id : row.manager_id);
  if (session) await db.query('delete from sessions where token_hash = $1', [session]);
  if (who === 'volunteer') await count(db, row, 'as_volunteer');
  return { ...signed, start: who === 'volunteer' ? '/' : kindOf(row.kind)?.start || '/admin/' };
};

// ── The pool ──
// A few samples of the most-picked kind and place, made ahead, so a
// visitor who picks it waits for nothing. DEMO_POOL: how many (2; 0: none).
export const POOLED = [{ kind: 'political', place: 'vancouver' }];
export const poolSize = (env = process.env) => {
  const n = Number(String(env.DEMO_POOL ?? '').trim() || 2);
  return Number.isInteger(n) && n >= 0 && n <= 20 ? n : 2;
};
let filling = null;
// One at a time in this process. → how many were made.
export const refillPool = (db, log = console.log) => {
  if (!demoOn()) return Promise.resolve(0);
  if (filling) return filling;
  // As nobody's sample, whichever visitor's request started it.
  filling = outOfScope(async () => {
    let made = 0;
    await demoSchema(db);
    const want = poolSize();
    const fresh = new Date(now() - demoCaps().pooledHours * 3_600_000);
    for (const { kind, place } of POOLED) {
      for (let i = 0; i < want; i += 1) {
        const have = Number((await db.query(
          "select count(*) as n from demo_sandboxes where kind = $1 and place = $2 and started_at is null and state in ('pooled', 'making') and made_at > $3",
          [kind, place, fresh],
        )).rows[0].n);
        if (have >= want || (await liveNow(db)).live >= demoCaps().maxLive) break;
        const row = await build(db, { kind, place, pooled: true }, log);
        if (!row || row === FULL) break;
        made += 1;
      }
    }
    return made;
  }).finally(() => { filling = null; });
  return filling;
};
