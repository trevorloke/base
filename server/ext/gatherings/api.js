// The signed-in reads (EVENTS spec 4.13, 4.15, 4.17). Every one answers 404
// while the switch is off, for a manager too — except the switch itself,
// which the Settings card reads.
//
//   GET /gatherings/switch           { on, paid, paidBlockedBy, can_set }
//                                    paidBlockedBy: null · events_off ·
//                                    payments · declaration
//                                    (any desk member; a volunteer is refused)
//   GET /gatherings                  upcoming and past events, seats taken
//   GET /gatherings/shift/:shiftId   the event a shift is (and its places
//                                    taken), or null
//   GET /gatherings/:id              one event: its shift, types (taken:
//                                    units, a table of 8 is one), crew
//   GET /gatherings/:id/attendees    who has a ticket (no contact details)
//   GET /gatherings/:id/attendees.csv  name, type, status, checked in;
//                                    ?needs=1 adds needs; ?contacts=1 adds
//                                    email and phone, with the Data area too
// Who: the Events area (lib/perms.js PATH_AREA); none of these is a
// volunteer's (index.js deskOnlyReads) unless they were given the area.
import { Hono } from 'hono';
import { csvResponse } from '../../lib/csv.js';
import { areasFor } from '../../lib/perms.js';
import { isOn, onIn, paidIn, paidBlockedBy } from './switch.js';
import { W } from './words.js';
import { GATHERING_COLS, gatheringOf } from './issue.js';
import { HOLDING, UNITS_SQL } from './capacity.js';
import { doorRoutes } from './door.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v) => (v instanceof Date ? v.toISOString() : v ?? null);

export const api = new Hono();
const gate = async (c, next) => {
  if (/\/gatherings\/switch$/.test(c.req.path)) return next();
  const ctx = c.get('ctx');
  if (!(await isOn(c.get('db'), ctx.workspaceId))) return c.json({ error: W.notFound }, 404);
  return next();
};
api.use('/gatherings', gate);
api.use('/gatherings/*', gate);
// The door's reads (door.js): before /gatherings/:id, which they never are.
doorRoutes(api);

api.get('/gatherings/switch', async (c) => {
  const ctx = c.get('ctx');
  if (ctx.role === 'volunteer') return c.json({ error: 'volunteers cannot view this' }, 403);
  const settings = (await c.get('db').query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0]?.settings;
  const on = onIn(settings);
  // Paid tickets: their own switch, read only while Events are on.
  return c.json({ on, paid: paidIn(settings), paidBlockedBy: paidBlockedBy(settings), can_set: ctx.role === 'manager' && !ctx.entry });
});

const outOf = (g) => ({
  id: g.id, shift_id: g.shift_id, type: g.type, mode: g.mode, slug: g.slug, summary: g.summary, description: g.description,
  online_url: g.online_url, address_after_booking: g.address_after_booking, max_guests: g.max_guests, ask_needs: g.ask_needs,
  needs_keep_days: g.needs_keep_days, guests_due_at: iso(g.guests_due_at), published_at: iso(g.published_at),
  cancelled_at: iso(g.cancelled_at), cancel_note: g.cancel_note, slate: g.slate || null,
  title: g.title, starts_at: iso(g.starts_at), ends_at: iso(g.ends_at), location: g.location, capacity: g.capacity, public: Boolean(g.public),
});

api.get('/gatherings', async (c) => {
  const ctx = c.get('ctx');
  const rows = (await c.get('db').query(
    `select ${GATHERING_COLS},
            (select count(*)::int from tickets t where t.gathering_id = g.id and ${HOLDING}) as issued,
            (select count(*)::int from tickets t where t.gathering_id = g.id and t.status = 'checked_in') as checked_in
       from gatherings g join shifts s on s.id = g.shift_id and s.deleted_at is null
      where g.workspace_id = $1 and g.deleted_at is null
      order by s.starts_at desc, g.id limit 500`, [ctx.workspaceId],
  )).rows;
  const now = Date.now();
  const all = rows.map((g) => ({ ...outOf(g), issued: g.issued, checked_in: g.checked_in }));
  const past = (g) => new Date(g.ends_at || g.starts_at).getTime() < now;
  return c.json({
    upcoming: all.filter((g) => !past(g)).reverse(),
    past: all.filter(past),
  });
});

api.get('/gatherings/shift/:shiftId', async (c) => {
  const id = c.req.param('shiftId');
  if (!UUID.test(id)) return c.json({ gathering: null });
  const g = (await c.get('db').query(
    `select g.id, g.slug, g.published_at, g.cancelled_at,
            (select count(*)::int from tickets t where t.gathering_id = g.id and ${HOLDING}) as issued
       from gatherings g where g.workspace_id = $1 and g.shift_id = $2 and g.deleted_at is null`, [c.get('ctx').workspaceId, id],
  )).rows[0];
  return c.json({ gathering: g ? { id: g.id, slug: g.slug, published_at: iso(g.published_at), cancelled_at: iso(g.cancelled_at), issued: g.issued } : null });
});

api.get('/gatherings/:id', async (c) => {
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json({ error: 'event not found' }, 404);
  const db = c.get('db');
  const ws = c.get('ctx').workspaceId;
  const g = await gatheringOf(db, ws, id);
  if (!g || g.shift_deleted_at) return c.json({ error: 'event not found' }, 404);
  const types = (await db.query(
    `select y.id, y.name, y.price_cents, y.quantity, y.seats_per, y.sales_start_at, y.sales_end_at, y.max_per_order, y.walk_in, y.perks, y.sort, y.stopped_at,
            (select count(*)::int from tickets t where t.type_id = y.id and ${HOLDING}) as issued,
            (select count(*)::int from tickets t where t.type_id = y.id and t.status = 'checked_in') as checked_in,
            ${UNITS_SQL} as taken
       from ticket_types y where y.workspace_id = $1 and y.gathering_id = $2 order by y.walk_in, y.sort, y.created_at, y.id`, [ws, id],
  )).rows.map((y) => ({ ...y, sales_start_at: iso(y.sales_start_at), sales_end_at: iso(y.sales_end_at), stopped_at: iso(y.stopped_at) }));
  const crew = (await db.query(
    `select s.id, s.title, s.starts_at, s.ends_at,
            (select count(*)::int from shift_assignments a where a.shift_id = s.id and a.status in ('assigned', 'confirmed', 'completed')) as booked
       from shifts s where s.workspace_id = $1 and s.gathering_id = $2 and s.deleted_at is null order by s.starts_at, s.id`, [ws, id],
  )).rows.map((s) => ({ ...s, starts_at: iso(s.starts_at), ends_at: iso(s.ends_at) }));
  // Shifts on the event's day that could be its crew.
  const day0 = new Date(new Date(g.starts_at).getTime() - 12 * 3600000);
  const day1 = new Date(new Date(g.starts_at).getTime() + 12 * 3600000);
  const nearby = (await db.query(
    `select s.id, s.title, s.starts_at from shifts s
      where s.workspace_id = $1 and s.deleted_at is null and s.id <> $2 and s.starts_at between $3 and $4
        and not exists (select 1 from gatherings x where x.shift_id = s.id and x.deleted_at is null)
      order by s.starts_at, s.id limit 40`, [ws, g.shift_id, day0.toISOString(), day1.toISOString()],
  )).rows.map((s) => ({ ...s, starts_at: iso(s.starts_at) }));
  const counts = (await db.query(
    `select (select count(*)::int from tickets t where t.gathering_id = $2 and t.workspace_id = $1 and ${HOLDING}) as issued,
            (select count(*)::int from tickets t where t.gathering_id = $2 and t.workspace_id = $1 and t.status = 'checked_in') as checked_in`, [ws, id],
  )).rows[0];
  // Its own page on the website, once it is on it (site/eventpages.js).
  const { mainAddress, readSettings } = await import('../site/store.js');
  const page = g.published_at && g.slug ? `${mainAddress(await readSettings(db, ws), '/site')}/events/${g.slug}` : null;
  return c.json({ gathering: { ...outOf(g), ...counts, page }, types, crew, nearby });
});

// Each seat: the name the door shows — the attendee's as typed, the person
// on file's, else "Guest of <buyer>". A booking with no buyer (a name the
// desk typed in) is named by its first named seat; else "Guest of a guest".
const attendeeRows = async (db, ws, id) => named((await db.query(
  `select t.id, t.order_id, t.type_id, y.name as type_name, t.status, t.checked_in_at, t.needs, t.person_id, t.created_at,
          t.attendee_name, tp.name as person_name, b.name as buyer_name, o.person_id as buyer_id, o.source,
          coalesce(t.attendee_email, tp.email) as email, coalesce(t.attendee_phone, tp.phone) as phone
     from tickets t join ticket_orders o on o.id = t.order_id join ticket_types y on y.id = t.type_id
     left join persons tp on tp.id = t.person_id
     left join persons b on b.id = o.person_id
    where t.workspace_id = $1 and t.gathering_id = $2
    order by o.created_at, o.id, coalesce(t.person_id = o.person_id, false) desc, (t.attendee_name is null and t.person_id is null), t.created_at, t.id`, [ws, id],
)).rows);
const named = (rows) => {
  const first = new Map();
  for (const r of rows) if (!first.has(r.order_id) && (r.attendee_name || r.person_name)) first.set(r.order_id, r.attendee_name || r.person_name);
  return rows.map((r) => {
    const buyer = r.buyer_name || first.get(r.order_id) || null;
    return { ...r, buyer_name: buyer, name: r.attendee_name || r.person_name || W.guestOf(buyer), guest: !r.attendee_name && !r.person_name };
  });
};

api.get('/gatherings/:id/attendees', async (c) => {
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json({ error: 'event not found' }, 404);
  const db = c.get('db');
  const ws = c.get('ctx').workspaceId;
  const g = await gatheringOf(db, ws, id);
  if (!g) return c.json({ error: 'event not found' }, 404);
  const rows = await attendeeRows(db, ws, id);
  return c.json({
    attendees: rows.map((r) => ({
      id: r.id, order_id: r.order_id, type_id: r.type_id, type: r.type_name, status: r.status, checked_in_at: iso(r.checked_in_at),
      name: r.name, guest: r.guest, buyer: r.buyer_name || null, buyer_id: r.buyer_id || null, is_buyer: Boolean(r.person_id && r.person_id === r.buyer_id),
      person_id: r.person_id || null, needs: r.needs || null, source: r.source,
    })),
  });
});

const STATUS_WORDS = { issued: 'Booked', checked_in: 'Checked in', cancelled: 'Cancelled', held: 'Held', refunded: 'Refunded', released: 'Released', no_show: 'Didn’t come' };
api.get('/gatherings/:id/attendees.csv', async (c) => {
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json({ error: 'event not found' }, 404);
  const db = c.get('db');
  const ctx = c.get('ctx');
  const g = await gatheringOf(db, ctx.workspaceId, id);
  if (!g) return c.json({ error: 'event not found' }, 404);
  const needs = c.req.query('needs') === '1';
  const contacts = c.req.query('contacts') === '1';
  if (contacts && !areasFor(ctx).includes('data')) return c.json({ error: 'Email and phone need the Data area too' }, 403);
  const rows = await attendeeRows(db, ctx.workspaceId, id);
  const head = ['Name', 'Ticket', 'Status', 'Checked in', ...(contacts ? ['Email', 'Phone'] : []), ...(needs ? ['Needs'] : [])];
  return csvResponse(c, `attendees-${g.slug || 'event'}`, head, rows.map((r) => [
    r.name, r.type_name, STATUS_WORDS[r.status] || r.status, iso(r.checked_in_at) || '',
    ...(contacts ? [r.email || '', r.phone || ''] : []), ...(needs ? [r.needs || ''] : []),
  ]));
});
