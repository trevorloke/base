// The table plan for a gala (EVENTS spec 4.4, 4.19): tables with their
// seats, every place seated by the desk (picked or dragged), a whole
// booking — a sponsor's table of 8 — moved as one, and "Seat everyone
// else" filling the free seats keeping each booking together. Answers 404
// while the switch is off, as every other event write does.
//
// When the event's seating is on (gatherings.seating), a table or
// sponsorship (a kind with seats_per above 1) takes one free table — no
// place on it — with at least that many seats when it is booked, the
// smallest that fits; with none free, that kind is sold out ("Those tickets
// are sold out") even with room left (claimTable, from issue.js; the page's
// "N left" counts free tables too: freeTables). The desk may still move its
// places anywhere.
//
//   gathering.table.save   { gathering_id, id?, name, seats, sort? }
//                          fewer seats than sit there: 409
//   gathering.tables.add   { gathering_id, count, seats, start? } "Table 1" …
//   gathering.table.remove { id }   its places are unseated, never cancelled
//   ticket.seat            { gathering_id, table_id | null, ticket_ids? | order_id? }
//                          a booking (order_id) moves together; more than
//                          the table's free seats: 409
//   gathering.seating.auto { gathering_id } every live place not seated,
//                          booking by booking, largest first, to the table
//                          that fits it best; a booking too big for any
//                          table's free seats is left for the desk
//   GET /gatherings/:id/seating   tables and places, for the plan and the
//                          printouts (table list, place cards, name badges)
//
// The log names tables and places by id only: never a guest's name.
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { newId } from '../../lib/events.js';
import { mustBeOn } from './switch.js';
import { gatheringOf } from './issue.js';
import { HOLDING } from './capacity.js';
import { W } from './words.js';

const DESK = ['manager', 'treasurer', 'staff'];
const LIVE = `(t.status in ('issued', 'checked_in') or (t.status = 'held' and t.held_until > now()))`;

const live = async (tx, ctx, id) => {
  await mustBeOn(tx, ctx.workspaceId);
  const g = await gatheringOf(tx, ctx.workspaceId, id);
  if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
  return g;
};

// Tables with how many live places sit at each.
export const tablesOf = async (q, ws, gatheringId) => (await q.query(
  `select tb.id, tb.name, tb.seats, tb.sort,
          (select count(*)::int from tickets t where t.table_id = tb.id and t.workspace_id = tb.workspace_id and ${LIVE}) as taken
     from gathering_tables tb where tb.workspace_id = $1 and tb.gathering_id = $2 and tb.deleted_at is null
    order by tb.sort, tb.created_at, tb.id`, [ws, gatheringId],
)).rows;

// Free tables (no place on them) of at least n seats.
export const freeTables = async (q, ws, gatheringId, n) => Number((await q.query(
  `select count(*)::int as n from gathering_tables tb where tb.workspace_id = $1 and tb.gathering_id = $2 and tb.deleted_at is null and tb.seats >= $3
      and not exists (select 1 from tickets t where t.table_id = tb.id and ${HOLDING})`, [ws, gatheringId, n],
)).rows[0].n);

// For issue.js: the smallest free table that seats n, or a 409.
// not: tables already taken in this write by places not yet holding (a
// released order taken again, money.js roomFor).
export const claimTable = async (tx, ws, gatheringId, n, { not = [] } = {}) => {
  const tb = (await tx.query(
    `select tb.id from gathering_tables tb where tb.workspace_id = $1 and tb.gathering_id = $2 and tb.deleted_at is null and tb.seats >= $3
        and not (tb.id = any($4::uuid[]))
        and not exists (select 1 from tickets t where t.table_id = tb.id and ${HOLDING})
      order by tb.seats, tb.sort, tb.created_at, tb.id limit 1 for update`, [ws, gatheringId, n, not],
  )).rows[0];
  if (!tb) throw httpError(409, W.soldOut);
  return tb.id;
};

// Places to seat together, from the desk's choice: a booking's live places,
// or the places named.
const placesFor = async (tx, ws, g, input) => {
  if (input.order_id) {
    return (await tx.query(`select t.id, t.table_id from tickets t where t.workspace_id = $1 and t.gathering_id = $2 and t.order_id = $3 and ${LIVE}`,
      [ws, g.id, input.order_id])).rows;
  }
  const ids = [...new Set(input.ticket_ids || [])];
  const rows = (await tx.query(`select t.id, t.table_id from tickets t where t.workspace_id = $1 and t.gathering_id = $2 and t.id = any($3::uuid[]) and ${LIVE}`,
    [ws, g.id, ids])).rows;
  if (rows.length !== ids.length) throw httpError(404, 'ticket not found');
  return rows;
};

export const seatingActions = {
  'gathering.table.save': {
    roles: DESK,
    input: z.object({
      gathering_id: z.uuid(), id: z.uuid().nullish(), name: z.string().trim().min(1).max(60),
      seats: z.number().int().min(1).max(40), sort: z.number().int().min(0).max(1000).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      if (input.id) {
        const cur = (await tablesOf(tx, ws, g.id)).find((x) => x.id === input.id);
        if (!cur) throw httpError(404, 'table not found');
        if (input.seats < cur.taken) throw Object.assign(httpError(409, W.tableTooSmall(cur.taken)), { field: 'seats' });
        await tx.query('update gathering_tables set name = $3, seats = $4, sort = $5, updated_at = now() where id = $1 and workspace_id = $2',
          [cur.id, ws, input.name, input.seats, input.sort ?? cur.sort]);
        emit('gathering_table', cur.id, 'update', { name: input.name, seats: input.seats });
        return { table: { id: cur.id, name: input.name, seats: input.seats } };
      }
      const id = newId();
      const sort = input.sort ?? Number((await tx.query('select coalesce(max(sort), 0) + 1 as n from gathering_tables where workspace_id = $1 and gathering_id = $2', [ws, g.id])).rows[0].n);
      await tx.query('insert into gathering_tables (id, workspace_id, gathering_id, name, seats, sort) values ($1, $2, $3, $4, $5, $6)', [id, ws, g.id, input.name, input.seats, sort]);
      emit('gathering_table', id, 'create', { gathering_id: g.id, name: input.name, seats: input.seats });
      return { table: { id, name: input.name, seats: input.seats, sort } };
    },
  },

  // "Add 10 tables of 8": Table 1, Table 2… after the ones there.
  'gathering.tables.add': {
    roles: DESK,
    input: z.object({ gathering_id: z.uuid(), count: z.number().int().min(1).max(100), seats: z.number().int().min(1).max(40) }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      const had = await tablesOf(tx, ws, g.id);
      if (had.length + input.count > 200) throw httpError(409, W.tooManyTables);
      let sort = had.reduce((m, x) => Math.max(m, x.sort), 0);
      const nums = new Set(had.map((x) => (/^(?:Table )?(\d+)$/i.exec(x.name) || [])[1]).filter(Boolean).map(Number));
      let n = 0;
      const made = [];
      while (made.length < input.count) {
        n += 1;
        if (nums.has(n)) continue;
        const id = newId();
        sort += 1;
        const name = W.tableName(n);
        await tx.query('insert into gathering_tables (id, workspace_id, gathering_id, name, seats, sort) values ($1, $2, $3, $4, $5, $6)', [id, ws, g.id, name, input.seats, sort]);
        emit('gathering_table', id, 'create', { gathering_id: g.id, name, seats: input.seats });
        made.push({ id, name, seats: input.seats, sort });
      }
      return { tables: made };
    },
  },

  'gathering.table.remove': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const tb = (await tx.query('select * from gathering_tables where id = $1 and workspace_id = $2 and deleted_at is null', [input.id, ws])).rows[0];
      if (!tb) throw httpError(404, 'table not found');
      await live(tx, ctx, tb.gathering_id);
      const off = (await tx.query('update tickets set table_id = null, updated_at = now() where workspace_id = $1 and table_id = $2 returning id', [ws, tb.id])).rows;
      await tx.query('update gathering_tables set deleted_at = now(), updated_at = now() where id = $1 and workspace_id = $2', [tb.id, ws]);
      emit('gathering_table', tb.id, 'void', { unseated: off.length });
      return { id: tb.id, unseated: off.length };
    },
  },

  'ticket.seat': {
    roles: DESK,
    input: z.object({
      gathering_id: z.uuid(), table_id: z.uuid().nullable(),
      ticket_ids: z.array(z.uuid()).max(40).optional(), order_id: z.uuid().optional(),
    }).refine((x) => x.order_id || x.ticket_ids?.length, 'pick a booking or places'),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      const places = await placesFor(tx, ws, g, input);
      if (!places.length) throw httpError(409, W.nothingToSeat);
      if (input.table_id) {
        const tb = (await tablesOf(tx, ws, g.id)).find((x) => x.id === input.table_id);
        if (!tb) throw httpError(404, 'table not found');
        const moving = places.filter((p) => p.table_id !== tb.id).length;
        if (tb.taken + moving > tb.seats) throw httpError(409, W.tableFull(Math.max(0, tb.seats - tb.taken)));
      }
      const ids = places.map((p) => p.id);
      await tx.query('update tickets set table_id = $3, updated_at = now() where workspace_id = $1 and id = any($2::uuid[])', [ws, ids, input.table_id]);
      for (const id of ids) emit('ticket', id, 'update', { table_id: input.table_id });
      return { seated: ids.length, table_id: input.table_id };
    },
  },

  'gathering.seating.auto': {
    roles: DESK,
    input: z.object({ gathering_id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      const tables = (await tablesOf(tx, ws, g.id)).map((x) => ({ ...x, free: x.seats - x.taken }));
      const loose = (await tx.query(
        `select t.order_id, array_agg(t.id order by t.created_at, t.id) as ids from tickets t
          where t.workspace_id = $1 and t.gathering_id = $2 and t.table_id is null and ${LIVE}
          group by t.order_id order by count(*) desc, min(t.created_at)`, [ws, g.id],
      )).rows;
      let seated = 0;
      let left = 0;
      for (const party of loose) {
        const n = party.ids.length;
        // Best fit: the table this party fills most nearly (a table already
        // part-filled by this same booking first).
        const home = (await tx.query(`select t.table_id from tickets t where t.order_id = $1 and t.table_id is not null and ${LIVE} limit 1`, [party.order_id])).rows[0]?.table_id;
        const fit = tables.find((x) => x.id === home && x.free >= n)
          || tables.filter((x) => x.free >= n).sort((a, b) => a.free - b.free || a.sort - b.sort)[0];
        if (!fit) { left += n; continue; }
        await tx.query('update tickets set table_id = $3, updated_at = now() where workspace_id = $1 and id = any($2::uuid[])', [ws, party.ids, fit.id]);
        for (const id of party.ids) emit('ticket', id, 'update', { table_id: fit.id });
        fit.free -= n;
        seated += n;
      }
      return { seated, left };
    },
  },
};
