// The stakeholder map (build plan WP-18, "Circles and stakeholders"; the
// plan's Stakeholder record: organization, tag, level, lead, last touch,
// next step; levels Champion, Ally, Engaged, Watching).
//
// A stakeholder is an organization the campaign is building a relationship
// with: a residents' association, a union local, a business group, a
// temple. It is not a person on file: nothing here names one, and the lead
// is one of the campaign's own team.
//
//   GET /api/stakeholders   desk only: every stakeholder by level, the team
//                           who can lead one, and how many have gone quiet
//   stakeholder.save        add one, or change one (manager, treasurer, staff)
//   stakeholder.touch       "we were in touch today": sets last touch, and
//                           may set the next step in the same move
//   stakeholder.remove      take one off the map (kept, voided)
//
// Quiet: no touch on file, or none in QUIET_DAYS. The screen marks those,
// so the map answers "who have we let slip" and not only "who do we know".
// Nothing is sent to anyone from here: it costs nothing to use.
import { Hono } from 'hono';
import { z } from 'zod';
import { isoDayIn } from '@base-win/shared/i18n/format.js';
import { newId } from '../../lib/events.js';
import { httpError } from '../../actions/util.js';
import { now } from '../../lib/clock.js';

export const LEVELS = ['champion', 'ally', 'engaged', 'watching'];
export const QUIET_DAYS = 30;
export const MAX = 500;
const DAY_MS = 86_400_000;
const DESK = ['manager', 'treasurer', 'staff'];

export const sql = `
create table if not exists stakeholders (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  organization text not null,
  tag text,
  level text not null default 'watching',
  lead_user uuid references users(id) on delete set null,
  last_touch date,
  next_step text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  voided_at timestamptz
);
create index if not exists stakeholders_ws_idx on stakeholders (workspace_id) where voided_at is null;
`;

// Days since a touch, by the campaign's own calendar; null with none on file.
export const daysSince = (lastTouch, today) => {
  if (!lastTouch) return null;
  const day = typeof lastTouch === 'string' ? lastTouch.slice(0, 10) : new Date(lastTouch).toISOString().slice(0, 10);
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);
};
export const isQuiet = (lastTouch, today) => {
  const d = daysSince(lastTouch, today);
  return d == null || d >= QUIET_DAYS;
};

const todayOf = (ctx) => isoDayIn(ctx.workspace?.settings?.tz, new Date(now()));
const dayOf = (v) => (v == null ? null : typeof v === 'string' ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10));

const teamOf = async (db, ws) => (await db.query(
  `select u.id, u.name from memberships m join users u on u.id = m.user_id
    where m.workspace_id = $1 and m.role = any($2::text[]) order by u.name, u.id`,
  [ws, DESK],
)).rows;

export const api = new Hono();
api.get('/stakeholders', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const today = todayOf(ctx);
  const [rows, team] = await Promise.all([
    db.query(
      `select s.id, s.organization, s.tag, s.level, s.lead_user, s.last_touch::text as last_touch, s.next_step, u.name as lead_name
         from stakeholders s left join users u on u.id = s.lead_user
        where s.workspace_id = $1 and s.voided_at is null
        order by lower(s.organization), s.id limit ${MAX}`,
      [ws],
    ).then((r) => r.rows),
    teamOf(db, ws),
  ]);
  const stakeholders = rows.map((r) => ({
    id: r.id,
    organization: r.organization,
    tag: r.tag || null,
    level: LEVELS.includes(r.level) ? r.level : 'watching',
    lead: r.lead_user ? { id: r.lead_user, name: r.lead_name } : null,
    last_touch: dayOf(r.last_touch),
    days: daysSince(r.last_touch, today),
    quiet: isQuiet(r.last_touch, today),
    next_step: r.next_step || null,
  }));
  const counts = Object.fromEntries(LEVELS.map((l) => [l, stakeholders.filter((s) => s.level === l).length]));
  return c.json({
    levels: LEVELS,
    quiet_days: QUIET_DAYS,
    today,
    stakeholders,
    counts,
    quiet: stakeholders.filter((s) => s.quiet).length,
    no_lead: stakeholders.filter((s) => !s.lead).length,
    team,
  });
});

const blank = (v) => (v == null || v === '' ? null : v);
const mine = async (tx, ws, id) => (await tx.query(
  'select id, organization, level from stakeholders where workspace_id = $1 and id = $2 and voided_at is null', [ws, id],
)).rows[0];

export const actions = {
  'stakeholder.save': {
    roles: DESK,
    input: z.object({
      id: z.uuid().nullish(),
      organization: z.string().trim().min(1).max(120),
      tag: z.string().trim().max(40).nullish(),
      level: z.enum(LEVELS),
      lead_user: z.uuid().nullish(),
      next_step: z.string().trim().max(280).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      if (input.lead_user && !(await teamOf(tx, ws)).some((m) => m.id === input.lead_user)) {
        throw httpError(400, 'The lead has to be one of the campaign’s own team');
      }
      const same = (await tx.query(
        'select id from stakeholders where workspace_id = $1 and voided_at is null and lower(organization) = lower($2) and id is distinct from $3',
        [ws, input.organization, input.id || null],
      )).rows[0];
      if (same) throw httpError(409, 'That organization is on the map already');
      const data = {
        organization: input.organization, tag: blank(input.tag), level: input.level,
        lead_user: input.lead_user || null, next_step: blank(input.next_step),
      };
      const at = new Date(now()).toISOString();
      if (input.id) {
        if (!(await mine(tx, ws, input.id))) throw httpError(404, 'Not on the map');
        await tx.query(
          `update stakeholders set organization = $3, tag = $4, level = $5, lead_user = $6, next_step = $7, updated_at = $8
            where workspace_id = $1 and id = $2`,
          [ws, input.id, data.organization, data.tag, data.level, data.lead_user, data.next_step, at],
        );
        emit('stakeholders', input.id, 'update', data);
        return { id: input.id };
      }
      const n = Number((await tx.query('select count(*)::int as n from stakeholders where workspace_id = $1 and voided_at is null', [ws])).rows[0].n);
      if (n >= MAX) throw httpError(409, `The map holds ${MAX} organizations at most`);
      const id = newId();
      await tx.query(
        `insert into stakeholders (id, workspace_id, organization, tag, level, lead_user, next_step, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [id, ws, data.organization, data.tag, data.level, data.lead_user, data.next_step, at],
      );
      emit('stakeholders', id, 'create', data);
      return { id };
    },
  },
  'stakeholder.touch': {
    roles: DESK,
    input: z.object({ id: z.uuid(), next_step: z.string().trim().max(280).nullish() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      if (!(await mine(tx, ws, input.id))) throw httpError(404, 'Not on the map');
      const today = todayOf(ctx);
      const data = { last_touch: today };
      if (input.next_step !== undefined) data.next_step = blank(input.next_step);
      await tx.query(
        `update stakeholders set last_touch = $3::date, next_step = case when $4::boolean then $5 else next_step end, updated_at = $6
          where workspace_id = $1 and id = $2`,
        [ws, input.id, today, input.next_step !== undefined, data.next_step ?? null, new Date(now()).toISOString()],
      );
      emit('stakeholders', input.id, 'update', data);
      return { id: input.id, last_touch: today };
    },
  },
  'stakeholder.remove': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      if (!(await mine(tx, ws, input.id))) throw httpError(404, 'Not on the map');
      await tx.query('update stakeholders set voided_at = $3 where workspace_id = $1 and id = $2', [ws, input.id, new Date(now()).toISOString()]);
      emit('stakeholders', input.id, 'void', {});
      return { ok: true };
    },
  },
};

export const deskOnlyReads = ['/stakeholders'];
export const exportTables = ['stakeholders'];
