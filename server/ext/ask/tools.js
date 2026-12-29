// What Ask base.win can look at (build plan WP-28). Every tool reads the
// asking campaign only (ctx.workspaceId is in every query), returns counts
// and shift titles, never a person, and writes nothing. The one tool that
// writes is ask.answer, which keeps the answer itself.
//
// Each tool that reads is also a source an answer can cite: SOURCES names
// it for the screen and says where on the desk the same numbers live.
import { z } from 'zod';
import { newId, runAction } from '../../lib/events.js';
import { registerAgentTool } from '../agents/registry.js';
import { cityNumbers } from '../blocks/index.js';
import { VOLUNTEER_IDS_SQL } from '../volunteers/data.js';

export const SOURCES = {
  'ask.people': { label: 'People on file', to: '/people' },
  'ask.contacts': { label: 'Doors, calls and texts logged', to: '/reports' },
  'ask.shifts': { label: 'Shifts in the next 14 days', to: '/crews' },
  'ask.signs': { label: 'Signs', to: '/signs' },
  'ask.city': { label: 'The map and the win meter', to: '/city' },
};
// The one button an answer may carry. It is a way to a screen: it does
// nothing until the person presses it, and then only opens that screen.
export const ACTIONS = {
  crews: { label: 'Open Crews', to: '/crews' },
  city: { label: 'Open City', to: '/city' },
  people: { label: 'Open People', to: '/people' },
  shifts: { label: 'Open Shifts', to: '/shifts' },
  signs: { label: 'Open Signs', to: '/signs' },
  decide: { label: 'Open Decide', to: '/decide' },
  reports: { label: 'Open Reports', to: '/reports' },
};
export const MAX_ANSWER = 1200;

const int = (v) => Number(v) || 0;

registerAgentTool('ask.people', {
  about: 'How many people the campaign has on file: in all, with a phone, with an email, added in the last 7 days, and how many are volunteers.',
  input: z.object({}),
  run: async (db, ctx) => {
    const r = (await db.query(
      `select count(*)::int as people,
              count(*) filter (where coalesce(phone, '') <> '')::int as with_phone,
              count(*) filter (where coalesce(email, '') <> '')::int as with_email,
              count(*) filter (where created_at > now() - interval '7 days')::int as added_7_days
         from persons where workspace_id = $1 and deleted_at is null`, [ctx.workspaceId],
    )).rows[0];
    const v = (await db.query(`select count(*)::int as n from (${VOLUNTEER_IDS_SQL}) v`, [ctx.workspaceId])).rows[0];
    return { people: int(r.people), with_phone: int(r.with_phone), with_email: int(r.with_email), added_7_days: int(r.added_7_days), volunteers: int(v.n) };
  },
});

registerAgentTool('ask.contacts', {
  about: 'Doors knocked, calls and texts logged over the last N days (default 7, at most 90): attempts and real conversations by channel, and how many different people were reached.',
  input: z.object({ days: z.number().int().min(1).max(90).optional() }),
  run: async (db, ctx, input) => {
    const days = input.days ?? 7;
    const rows = (await db.query(
      `select channel, count(*)::int as attempts, count(*) filter (where outcome = 'contacted')::int as conversations
         from contacts where workspace_id = $1 and created_at > now() - make_interval(days => $2::int)
        group by channel order by channel`, [ctx.workspaceId, days],
    )).rows;
    const reached = (await db.query(
      `select count(distinct person_id)::int as n from contacts
        where workspace_id = $1 and outcome = 'contacted' and created_at > now() - make_interval(days => $2::int)`, [ctx.workspaceId, days],
    )).rows[0];
    return {
      days,
      by_channel: rows.map((r) => ({ channel: r.channel, attempts: int(r.attempts), conversations: int(r.conversations) })),
      attempts: rows.reduce((a, r) => a + int(r.attempts), 0),
      conversations: rows.reduce((a, r) => a + int(r.conversations), 0),
      people_reached: int(reached.n),
    };
  },
});

registerAgentTool('ask.shifts', {
  about: 'The shifts in the next 14 days: title, start, seats, how many are filled and how many each is short. Up to 40, soonest first.',
  input: z.object({}),
  run: async (db, ctx) => {
    const rows = (await db.query(
      `select s.title, s.starts_at, s.capacity,
              (select count(*)::int from shift_assignments a where a.shift_id = s.id and a.workspace_id = s.workspace_id and a.status not in ('declined', 'no_show')) as filled
         from shifts s
        where s.workspace_id = $1 and s.deleted_at is null and coalesce(s.ends_at, s.starts_at) >= now() and s.starts_at < now() + interval '14 days'
        order by s.starts_at, s.id limit 40`, [ctx.workspaceId],
    )).rows;
    const shifts = rows.map((r) => {
      const filled = int(r.filled);
      const short = r.capacity == null ? 0 : Math.max(0, int(r.capacity) - filled);
      return { title: r.title, starts_at: new Date(r.starts_at).toISOString(), seats: r.capacity == null ? null : int(r.capacity), filled, short };
    });
    return { shifts, seats_short: shifts.reduce((a, s) => a + s.short, 0) };
  },
});

registerAgentTool('ask.signs', {
  about: 'Signs by where they stand (requested, installed, removed) and by size.',
  input: z.object({}),
  run: async (db, ctx) => {
    const rows = (await db.query(
      'select status, kind, count(*)::int as n from signs where workspace_id = $1 group by status, kind order by status, kind', [ctx.workspaceId],
    )).rows;
    const by = (key) => Object.fromEntries([...new Set(rows.map((r) => r[key]))].map((k) => [k, rows.filter((r) => r[key] === k).reduce((a, r) => a + int(r.n), 0)]));
    return { by_status: by('status'), by_size: by('kind'), signs: rows.reduce((a, r) => a + int(r.n), 0) };
  },
});

registerAgentTool('ask.city', {
  about: 'The campaign’s map and win meter. `unit` says what it counts: blocks (a city, one ward or one riding), wards (a city counted ward by ward) or ridings (a whole province or the country), and `group` what they are grouped by (neighbourhood, region or province); use those words in the answer. Gives how many units are lit (enough of the people living there have had a real conversation with the campaign), the win meter, and each group’s lit units against what it needs. The fields named blocks and neighbourhoods hold the units and groups whatever they are. Empty when nothing is loaded.',
  input: z.object({}),
  run: async (db, ctx) => {
    const c = await cityNumbers(db, ctx.workspaceId);
    return { ...c, neighbourhoods: c.neighbourhoods.slice(0, 60).map((n) => ({ name: n.name || `(no ${c.group || 'neighbourhood'})`, blocks_with_people: n.with_people, lit: n.lit, ...(n.needed === undefined ? {} : { needed: n.needed }) })) };
  },
});

registerAgentTool('ask.answer', {
  about: 'Give the answer. Call this exactly once, last. sources: the tools whose numbers the answer uses. action: at most one screen to offer, or null.',
  input: z.object({
    answer: z.string().trim().min(1).max(MAX_ANSWER),
    sources: z.array(z.enum(Object.keys(SOURCES))).max(Object.keys(SOURCES).length),
    action: z.enum(Object.keys(ACTIONS)).nullish(),
  }),
  run: async (db, ctx, input) => {
    // The log says an answer was given and what it drew on, never its words.
    await runAction(db, { workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'ask.answer' }, async (tx, emit) => {
      const id = newId();
      await tx.query(
        `insert into ask_answers (id, workspace_id, run_id, user_id, answer, sources, action) values ($1, $2, $3, $4, $5, $6::jsonb, $7)
         on conflict (run_id) do update set answer = excluded.answer, sources = excluded.sources, action = excluded.action`,
        [id, ctx.workspaceId, ctx.runId, ctx.userId, input.answer, JSON.stringify([...new Set(input.sources)]), input.action || null],
      );
      emit('ask', ctx.runId, 'create', { sources: [...new Set(input.sources)], action: input.action || null });
    });
    return { kept: true };
  },
});
