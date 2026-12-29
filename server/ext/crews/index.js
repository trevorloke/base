// Crews (build plan WP-29): who's out. The shifts ahead as seats, the ones
// still short, and a way to fill a short one: ask the nearest free
// volunteers, each at most once for a slot, and let them answer on their
// own phone.
//
//   GET /crews                 the desk: shifts in the next 14 days with
//                              seats (rules.js), where each is, and how its
//                              asks stand
//   GET /crews/:shiftId/nearest  the desk: volunteers who could be asked,
//                              nearest first. Never a phone or an email.
//   crew.ask                   the desk asks up to 12 of them
//   GET /crews/asks            anyone: the asks waiting on me
//   crew.answer                the person asked says yes or no. Yes takes
//                              the seat through shift.join itself, so every
//                              rule of joining a shift holds.
//
// Who can be asked: a volunteer (ext/volunteers) who signs in to the app,
// because the answer is given there. Not someone already holding a place
// on the shift, on another shift at the same time, or already asked for
// this one: shift_asks has one row per shift and person, so nobody is
// asked twice for the same slot, whatever the answer was.
//
// An ask sends nothing by text or email: it waits in the volunteer's app.
// (Reaching their phone at once is the live stream's job, WP-27.)
import { Hono } from 'hono';
import { z } from 'zod';
import { newId } from '../../lib/events.js';
import { httpError } from '../../actions/util.js';
import { FIELD_ACTIONS } from '../../actions/field.js';
import { VOLUNTEER_IDS_SQL } from '../volunteers/data.js';
import { seatsOf, middleOfTurfs, nearestFirst } from './rules.js';

export const sql = `
create table if not exists shift_asks (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  shift_id uuid not null references shifts(id) on delete cascade,
  person_id uuid not null references persons(id) on delete cascade,
  asked_by uuid references users(id),
  answer text check (answer in ('yes', 'no')),
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (shift_id, person_id)
);
create index if not exists shift_asks_ws_person_idx on shift_asks (workspace_id, person_id) where answer is null;
`;

const DAYS = 14;
const MAX_ASK = 12;
// How many short shifts a captain is shown at once.
const MAX_CAPTAIN_SHIFTS = 5;
const HOLD = "('assigned', 'confirmed', 'completed')";
const uuid = () => z.uuid();
const parseJ = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

const shiftRows = async (db, ws, shiftId = null) => (await db.query(
  `select s.id, s.title, s.role, s.location, s.starts_at, s.ends_at, s.capacity,
          (select count(*)::int from shift_assignments a where a.shift_id = s.id and a.status in ${HOLD}) as filled,
          coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'polygon', t.polygon) order by t.name)
                      from shift_turfs st join turfs t on t.id = st.turf_id and t.deleted_at is null
                     where st.shift_id = s.id), '[]'::jsonb) as turfs,
          (select count(*)::int from shift_asks k where k.shift_id = s.id and k.answer is null) as waiting,
          (select count(*)::int from shift_asks k where k.shift_id = s.id and k.answer = 'yes') as said_yes,
          (select count(*)::int from shift_asks k where k.shift_id = s.id and k.answer = 'no') as said_no
     from shifts s
    where s.workspace_id = $1 and s.deleted_at is null
      and coalesce(s.ends_at, s.starts_at) >= now()
      and ($2::uuid is not null and s.id = $2::uuid or $2::uuid is null and s.starts_at < now() + make_interval(days => ${DAYS}))
    order by s.starts_at, s.id`,
  [ws, shiftId],
)).rows.map((r) => ({ ...r, turfs: parseJ(r.turfs) }));

const shown = ({ turfs, capacity, filled, waiting, said_yes: yes, said_no: no, ...s }) => ({
  ...s, ...seatsOf(capacity, filled), turfs: turfs.map((t) => t.name), asks: { waiting, yes, no },
});

export const api = new Hono();
api.get('/crews', async (c) => {
  const rows = await shiftRows(c.get('db'), c.get('ctx').workspaceId);
  const shifts = rows.map(shown);
  return c.json({ days: DAYS, shifts, short: shifts.reduce((a, s) => a + s.short, 0) });
});

// Volunteers with a sign-in who are free then and were never asked for it.
const candidates = async (db, ws, shift) => (await db.query(
  `select p.id, p.name, p.lat, p.lng
     from persons p
     join users u on lower(u.email) = lower(p.email)
     join memberships m on m.user_id = u.id and m.workspace_id = p.workspace_id
    where p.workspace_id = $1 and p.deleted_at is null and p.email is not null
      and p.id in (${VOLUNTEER_IDS_SQL})
      and not exists (select 1 from shift_asks k where k.shift_id = $2 and k.person_id = p.id)
      and not exists (
        select 1 from shift_assignments a join shifts o on o.id = a.shift_id and o.deleted_at is null
         where a.person_id = p.id and a.workspace_id = p.workspace_id and a.status in ${HOLD}
           and (o.id = $2 or (o.starts_at < $4::timestamptz and coalesce(o.ends_at, o.starts_at + interval '2 hours') > $3::timestamptz)))
    order by p.name, p.id`,
  [ws, shift.id, shift.starts_at, shift.ends_at || new Date(new Date(shift.starts_at).getTime() + 2 * 3600_000)],
)).rows;

const nearestOf = async (db, ws, shift) => nearestFirst(await candidates(db, ws, shift), middleOfTurfs(shift.turfs.map((t) => parseJ(t.polygon))));

// ── A captain and their own crew ──
// The people on the turfs this member captains (turf_members.captain,
// ext/blocks), as people on file: matched by the email they sign in with,
// the captain left out. Empty for anyone who captains nothing.
const crewOf = async (db, ws, userId) => (await db.query(
  `select distinct p.id
     from turf_members cap
     join turfs t on t.id = cap.turf_id and t.deleted_at is null
     join turf_members m on m.turf_id = cap.turf_id and m.user_id <> cap.user_id
     join users u on u.id = m.user_id
     join persons p on p.workspace_id = cap.workspace_id and p.deleted_at is null and lower(p.email) = lower(u.email)
    where cap.workspace_id = $1 and cap.user_id = $2 and cap.captain = true`,
  [ws, userId],
)).rows.map((r) => r.id);
const captains = async (db, ws, userId) => (await db.query(
  `select 1 from turf_members cap join turfs t on t.id = cap.turf_id and t.deleted_at is null
    where cap.workspace_id = $1 and cap.user_id = $2 and cap.captain = true limit 1`,
  [ws, userId],
)).rows.length > 0;
// Which of a captain's crew could be asked to this shift now (candidates' rule).
const crewFor = async (db, ws, shift, crew) => {
  if (!crew.length) return [];
  const may = new Set((await candidates(db, ws, shift)).map((p) => p.id));
  return crew.filter((id) => may.has(id));
};

// A captain's Today: the shifts still short, and for each how many of their
// own crew could be asked. Counts only: who is free and who is not stays
// with the desk. { captain: false } for anyone who captains nothing.
api.get('/crews/captain', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  if (!(await captains(db, ws, ctx.user.id))) return c.json({ captain: false, crew: 0, shifts: [] });
  const crew = await crewOf(db, ws, ctx.user.id);
  const short = (await shiftRows(db, ws)).filter((s) => seatsOf(s.capacity, s.filled).short > 0).slice(0, MAX_CAPTAIN_SHIFTS);
  const shifts = [];
  for (const s of short) {
    shifts.push({
      id: s.id, title: s.title, location: s.location, starts_at: s.starts_at, ends_at: s.ends_at,
      short: seatsOf(s.capacity, s.filled).short, turfs: s.turfs.map((t) => t.name), can_ask: (await crewFor(db, ws, s, crew)).length,
      asks: { waiting: s.waiting, yes: s.said_yes, no: s.said_no },
    });
  }
  return c.json({ captain: true, crew: crew.length, shifts });
});

api.get('/crews/asks', async (c) => {
  const ctx = c.get('ctx');
  const rows = (await c.get('db').query(
    `select k.id, s.id as shift_id, s.title, s.location, s.starts_at, s.ends_at,
            coalesce((select jsonb_agg(t.name order by t.name) from shift_turfs st join turfs t on t.id = st.turf_id and t.deleted_at is null
                       where st.shift_id = s.id), '[]'::jsonb) as turfs
       from shift_asks k
       join persons p on p.id = k.person_id and p.deleted_at is null and lower(p.email) = lower($2)
       join shifts s on s.id = k.shift_id and s.deleted_at is null and coalesce(s.ends_at, s.starts_at) >= now()
      where k.workspace_id = $1 and k.answer is null
      order by s.starts_at, k.id`,
    [ctx.workspaceId, String(ctx.user.email || '')],
  )).rows;
  return c.json({ asks: rows.map((r) => ({ ...r, turfs: parseJ(r.turfs) })) });
});

api.get('/crews/:shiftId/nearest', async (c) => {
  const ws = c.get('ctx').workspaceId;
  if (!z.uuid().safeParse(c.req.param('shiftId')).success) return c.json({ error: 'shift not found' }, 404);
  const shift = (await shiftRows(c.get('db'), ws, c.req.param('shiftId')))[0];
  if (!shift) return c.json({ error: 'shift not found' }, 404);
  const people = (await nearestOf(c.get('db'), ws, shift)).slice(0, MAX_ASK).map(({ id, name, km }) => ({ id, name, km }));
  return c.json({ shift: shown(shift), people });
});

export const actions = {
  'crew.ask': {
    roles: ['manager', 'treasurer', 'staff'],
    input: z.object({ shift_id: uuid(), person_ids: z.array(uuid()).min(1).max(MAX_ASK) }),
    handler: async (tx, ctx, input, emit) => {
      const shift = (await shiftRows(tx, ctx.workspaceId, input.shift_id))[0];
      if (!shift) throw httpError(404, 'shift not found');
      // Only who could be asked right now: free then, with a sign-in, never asked for it.
      const may = new Set((await candidates(tx, ctx.workspaceId, shift)).map((p) => p.id));
      const asked = [];
      for (const pid of [...new Set(input.person_ids)].filter((p) => may.has(p))) {
        const id = newId();
        await tx.query(
          'insert into shift_asks (id, workspace_id, shift_id, person_id, asked_by) values ($1, $2, $3, $4, $5)',
          [id, ctx.workspaceId, shift.id, pid, ctx.user.id],
        );
        emit('shift_ask', id, 'create', { shift_id: shift.id, person_id: pid });
        asked.push(pid);
      }
      return { asked: asked.length, skipped: new Set(input.person_ids).size - asked.length };
    },
  },
  // A captain asks their own crew: everyone on their turfs who is free
  // then, has a sign-in and was never asked for this shift. All of them at
  // once, so a captain picks no one out and learns no one's calendar. The
  // ask is the desk's own kind (shift_asks): answered on Today, one per
  // person per shift, no text or email.
  'crew.askMine': {
    roles: ['manager', 'treasurer', 'staff', 'volunteer'],
    input: z.object({ shift_id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      if (!(await captains(tx, ctx.workspaceId, ctx.user.id))) throw httpError(403, 'Only a turf’s captain can ask its crew');
      const shift = (await shiftRows(tx, ctx.workspaceId, input.shift_id))[0];
      if (!shift) throw httpError(404, 'shift not found');
      if (seatsOf(shift.capacity, shift.filled).short < 1) throw httpError(409, 'That shift is full now');
      const ask = (await crewFor(tx, ctx.workspaceId, shift, await crewOf(tx, ctx.workspaceId, ctx.user.id))).slice(0, MAX_ASK);
      for (const pid of ask) {
        const id = newId();
        await tx.query(
          'insert into shift_asks (id, workspace_id, shift_id, person_id, asked_by) values ($1, $2, $3, $4, $5)',
          [id, ctx.workspaceId, shift.id, pid, ctx.user.id],
        );
        emit('shift_ask', id, 'create', { shift_id: shift.id, person_id: pid, by_captain: true });
      }
      return { asked: ask.length };
    },
  },
  'crew.answer': {
    roles: ['manager', 'treasurer', 'staff', 'volunteer'],
    input: z.object({ ask_id: uuid(), answer: z.enum(['yes', 'no']) }),
    handler: async (tx, ctx, input, emit) => {
      const ask = (await tx.query(
        `select k.id, k.shift_id, k.answer from shift_asks k
           join persons p on p.id = k.person_id and p.deleted_at is null and lower(p.email) = lower($3)
          where k.id = $1 and k.workspace_id = $2 for update of k`,
        [input.ask_id, ctx.workspaceId, String(ctx.user.email || '')],
      )).rows[0];
      if (!ask) throw httpError(404, 'ask not found');
      if (ask.answer) throw httpError(409, 'you already answered this one');
      // Yes takes the seat as "Count me in" does: full, over and already-on-it are its to refuse.
      if (input.answer === 'yes') await FIELD_ACTIONS['shift.join'].handler(tx, ctx, { shift_id: ask.shift_id }, emit);
      await tx.query('update shift_asks set answer = $2, answered_at = now() where id = $1', [ask.id, input.answer]);
      emit('shift_ask', ask.id, 'update', { answer: input.answer });
      return { ask_id: ask.id, shift_id: ask.shift_id, answer: input.answer };
    },
  },
};

export const deskOnlyReads = ['/crews', '/crews/:shiftId/nearest'];
export const exportTables = ['shift_asks'];
