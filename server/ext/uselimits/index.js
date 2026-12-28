// A list's use limits, kept with its import and so with every person the
// import brought in. A voters list comes with terms: in BC a candidate
// agrees in writing to use it only for the election. Until now those terms
// lived in someone's memory. Here the import says them, each person the
// file created or added to carries them, and a list past its date is named
// to a manager, who deletes what it created (ext/deletepeople).
//
//   imports.use_kind    'voters_list' | 'other'; null: no limits were said
//   imports.use_limit   what the list may be used for, in the campaign's words
//   imports.use_until   the day by which what it brought in is to be gone
//
//   People → Import     use: { kind, limit, until? } with the file's first
//                       part (routes/data.js keeps it with the import)
//   import.useLimit     manager: say, change or clear the limits of an
//                       import already on record (a list from before these
//                       were kept)
//   GET /persons/:id/sources   desk → the imports this person came from,
//                       each with its limits and whether its day has passed
//   GET /imports/use-limits    desk → every import with limits: the people
//                       it created who are still on file, and past_due
//
// Nothing here deletes anyone. A date that has passed is said, at the top
// of the list; the deleting is a manager's own act, with its own preview.
// A volunteer reads none of it.
import { Hono } from 'hono';
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { isoDayIn } from '@base-win/shared/i18n/format.js';
import { timeZone } from '../../lib/org.js';

export const after = ['deletepeople'];
export const sql = `
alter table imports add column if not exists use_kind text;
alter table imports add column if not exists use_limit text;
alter table imports add column if not exists use_until date;
create index if not exists imports_use_idx on imports (workspace_id, use_until) where use_kind is not null;
`;

const DESK = ['manager', 'treasurer', 'staff'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const USE_KINDS = Object.freeze(['voters_list', 'other']);
export const USE_LIMIT_MAX = 300;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// A real day of the calendar ("2027-02-30" is not one).
const realDay = (s) => DAY.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// The limits as an import or a manager says them. The words are needed: a
// limit with nothing said is not one. The day is not — some terms name none.
export const useInput = z.object({
  kind: z.enum(USE_KINDS),
  limit: z.string().trim().min(1).max(USE_LIMIT_MAX),
  until: z.string().refine(realDay, 'a day as YYYY-MM-DD').nullish(),
});
// As kept: without the one character a text column cannot hold.
export const useKept = (u) => (u ? { kind: u.kind, limit: u.limit.replaceAll('\u0000', '').trim(), until: u.until || null } : null);

// Today in the campaign's time zone, as YYYY-MM-DD: a list due "Nov 30" is
// past due on Dec 1 where the campaign is, not where the server is.
const today = () => isoDayIn(timeZone());
const dayOf = (d) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const shaped = (r, now) => {
  const until = dayOf(r.use_until);
  return { ...r, use_until: until, past_due: Boolean(until && until < now) };
};

export const actions = {
  'import.useLimit': {
    roles: ['manager'],
    input: z.object({ id: z.uuid(), use: useInput.nullable() }),
    handler: async (tx, ctx, input, emit) => {
      const u = useKept(input.use);
      const row = (await tx.query(
        `update imports set use_kind = $3, use_limit = $4, use_until = $5::date
          where id = $1 and workspace_id = $2 returning id`,
        [input.id, ctx.workspaceId, u?.kind ?? null, u?.limit ?? null, u?.until ?? null],
      )).rows[0];
      if (!row) throw httpError(404, 'import not found');
      emit('import', input.id, 'update', { use_kind: u?.kind ?? null, use_limit: u?.limit ?? null, use_until: u?.until ?? null });
      return { id: input.id, use: u };
    },
  },
};

export const api = new Hono();
api.get('/persons/:id/sources', async (c) => {
  const ctx = c.get('ctx');
  if (!DESK.includes(ctx.role)) return c.json({ error: 'volunteers cannot view this' }, 403);
  const id = c.req.param('id');
  if (!UUID_RE.test(id)) return c.json({ error: 'not found' }, 404);
  const db = c.get('db');
  const person = (await db.query('select 1 from persons where id = $1 and workspace_id = $2 and deleted_at is null', [id, ctx.workspaceId])).rows[0];
  if (!person) return c.json({ error: 'not found' }, 404);
  const { rows } = await db.query(
    `select i.id, i.file_name, i.started_at, ip.what, i.use_kind, i.use_limit, i.use_until
       from import_people ip join imports i on i.id = ip.import_id and i.workspace_id = ip.workspace_id
      where ip.workspace_id = $1 and ip.person_id = $2
      order by i.started_at desc limit 50`, [ctx.workspaceId, id],
  );
  const now = today();
  return c.json({ sources: rows.map((r) => shaped(r, now)) });
});
api.get('/imports/use-limits', async (c) => {
  const ctx = c.get('ctx');
  if (!DESK.includes(ctx.role)) return c.json({ error: 'volunteers cannot view this' }, 403);
  const { rows } = await c.get('db').query(
    `select i.id, i.file_name, i.started_at, i.created, i.filled, i.use_kind, i.use_limit, i.use_until,
            (select count(*)::int from import_people ip join persons p on p.id = ip.person_id and p.deleted_at is null
              where ip.import_id = i.id and ip.what = 'created') as still,
            (select count(*)::int from import_people ip join persons p on p.id = ip.person_id and p.deleted_at is null
              where ip.import_id = i.id and ip.what = 'filled') as still_filled
       from imports i
      where i.workspace_id = $1 and i.use_kind is not null
      order by i.use_until asc nulls last, i.started_at desc limit 200`, [ctx.workspaceId],
  );
  const now = today();
  const imports = rows.map((r) => shaped(r, now));
  return c.json({ imports, past_due: imports.filter((i) => i.past_due && (i.still > 0 || i.still_filled > 0)).length });
});

export const deskOnlyReads = [/^\/api\/persons\/[^/]+\/sources$/, '/imports/use-limits'];
