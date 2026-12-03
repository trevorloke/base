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
//   GET /gatherings/:id/seating      (Part D) tables and live places, by booking
//   GET /gatherings/:id/waitlist     (Part D) who is waiting or offered places
//   GET /gatherings/:id/dashboard    (Part D) places by kind, left, check-ins
//                                    over time, no-shows; money only for
//                                    someone who sees money
//   GET /gatherings/:id/attendees.csv  name, type, status, checked in;
//                                    ?needs=1 adds needs; ?contacts=1 adds
//                                    email and phone, with the Data area too
//   GET /gatherings/:id/money        (Part C) paid orders and their sums:
//                                    gross, contribution and fair-value parts,
//                                    refunds, over-limit refunds, payments
//                                    taken elsewhere, receipts — for those who
//                                    see money only (seesMoney)
//   GET /gatherings/:id/contributions.csv  (Part C) one row per paid order,
//                                    for the financial agent (seesMoney)
// Who: the Events area (lib/perms.js PATH_AREA); none of these is a
// volunteer's (index.js deskOnlyReads) unless they were given the area.
// Money — an order's total, what was paid, the fair value, the
// contribution, the method, paid or free — is only in the two money reads
// and, on the attendees, only for someone who sees money (forViewer). A
// kind of ticket's price stays visible: it is on the website.
import { Hono } from 'hono';
import { csvResponse } from '../../lib/csv.js';
import { areasFor } from '../../lib/perms.js';
import { isOn, onIn, paidIn, paidBlockedBy } from './switch.js';
import { W, plainStatus } from './words.js';
import { GATHERING_COLS, gatheringOf } from './issue.js';
import { HOLDING, UNITS_SQL } from './capacity.js';
import { doorRoutes } from './door.js';
import { seesMoney } from '../calendar/content.js';
import { seatsHeld } from './capacity.js';
import { contributionRows } from './money.js';
import { tablesOf } from './seating.js';
import { promoRows } from './promos.js';
import { hostOf } from './hosts.js';
import { waitlistRows } from './waitlist.js';
import { ADDON_TAKEN } from './issue.js';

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
  seating: Boolean(g.seating), waitlist: Boolean(g.waitlist), offer_hours: g.offer_hours || 24, text_reminders: Boolean(g.text_reminders),
  followed_up_at: iso(g.followed_up_at), closed_at: iso(g.closed_at),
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
    `select y.id, y.name, y.price_cents, y.member_price_cents, y.fmv_cents, y.fmv_note, y.quantity, y.seats_per, y.sales_start_at, y.sales_end_at, y.max_per_order, y.walk_in, y.perks, y.sort, y.stopped_at,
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
  // The gala set (Part D): codes, extras, who's waiting.
  const promos = (await promoRows(db, ws, id)).map((p) => ({ ...p, starts_at: iso(p.starts_at), ends_at: iso(p.ends_at), stopped_at: iso(p.stopped_at) }));
  const addons = (await db.query(
    `select a.id, a.name, a.price_cents, a.fmv_cents, a.fmv_note, a.quantity, a.max_per_order, a.stopped_at, ${ADDON_TAKEN} as taken
       from ticket_addons a where a.workspace_id = $1 and a.gathering_id = $2 order by a.stopped_at nulls first, a.sort, a.created_at, a.id`, [ws, id],
  )).rows.map((a) => ({ ...a, stopped_at: iso(a.stopped_at) }));
  const waiting = Number((await db.query(`select count(*)::int as n from ticket_waitlist where workspace_id = $1 and gathering_id = $2 and status in ('waiting', 'offered')`, [ws, id])).rows[0].n);
  const h = await hostOf(db, ws, id);
  const host = h ? { person_id: h.person_id, name: h.name, has_email: Boolean(h.email), has_link: h.has_link } : null;
  // Paid orders still holding money, only for someone who sees money: the
  // cancel step asks whether to refund them.
  const ctx = c.get('ctx');
  const paidOrders = seesMoney(ctx.role, ctx.perms)
    ? Number((await db.query(`select count(*)::int as n from ticket_orders where workspace_id = $1 and gathering_id = $2 and status in ('paid', 'partly_refunded')`, [ws, id])).rows[0].n)
    : null;
  return c.json({ gathering: { ...outOf(g), ...counts, page, waiting, ...(paidOrders != null ? { paid_orders: paidOrders } : {}) }, types, crew, nearby, promos, addons, host });
});

// Each seat: the name the door shows — the attendee's as typed, the person
// on file's, else "Guest of <buyer>". A booking with no buyer (a name the
// desk typed in) is named by its first named seat; else "Guest of a guest".
export const attendeeRows = async (db, ws, id) => named((await db.query(
  `select t.id, t.order_id, t.type_id, y.name as type_name, t.status, t.checked_in_at, t.needs, t.person_id, t.created_at,
          o.total_cents as order_total_cents, o.status as order_status, o.method,
          t.attendee_name, tp.name as person_name, b.name as buyer_name, o.person_id as buyer_id, o.source,
          coalesce(t.attendee_email, tp.email) as email, coalesce(t.attendee_phone, tp.phone) as phone, b.email is not null and b.email <> '' as buyer_has_email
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

// Money on a seat, only for someone who sees money (4.16).
export const forViewer = (ctx, row) => {
  if (seesMoney(ctx.role, ctx.perms)) return row;
  const { order_total_cents: _t, order_status: _s, paid: _p, price_cents: _pc, fmv_cents: _f, contribution_cents: _c, method: _m, amount_paid: _a, ...rest } = row;
  // A paid place's own statuses (refunded, released, held) read as words
  // that don't say it was paid for (plainStatus).
  return { ...rest, status: plainStatus(rest.status, false) };
};

api.get('/gatherings/:id/attendees', async (c) => {
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json({ error: 'event not found' }, 404);
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const g = await gatheringOf(db, ws, id);
  if (!g) return c.json({ error: 'event not found' }, 404);
  const rows = await attendeeRows(db, ws, id);
  return c.json({
    attendees: rows.map((r) => forViewer(ctx, {
      id: r.id, order_id: r.order_id, type_id: r.type_id, type: r.type_name, status: r.status, checked_in_at: iso(r.checked_in_at),
      name: r.name, guest: r.guest, buyer: r.buyer_name || null, buyer_id: r.buyer_id || null, is_buyer: Boolean(r.person_id && r.person_id === r.buyer_id),
      person_id: r.person_id || null, needs: r.needs || null, source: r.source, buyer_has_email: Boolean(r.buyer_has_email),
      paid: Number(r.order_total_cents) > 0, order_total_cents: Number(r.order_total_cents) || 0, order_status: r.order_status, method: r.method,
    })),
  });
});

// The table plan (seating.js): each table with its seats taken, and every
// live place with its booking, so a booking can be seated together. Also
// what the printouts draw (the table list, place cards, name badges).
api.get('/gatherings/:id/seating', async (c) => {
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json({ error: 'event not found' }, 404);
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const g = await gatheringOf(db, ws, id);
  if (!g || g.shift_deleted_at) return c.json({ error: 'event not found' }, 404);
  const money = seesMoney(ctx.role, ctx.perms);
  const tables = await tablesOf(db, ws, id);
  const seated = (await db.query(`select t.id, t.table_id from tickets t where t.workspace_id = $1 and t.gathering_id = $2 and ${HOLDING}`, [ws, id])).rows;
  const where = new Map(seated.map((r) => [r.id, r.table_id]));
  const rows = (await attendeeRows(db, ws, id)).filter((r) => where.has(r.id));
  const party = new Map();
  for (const r of rows) party.set(r.order_id, (party.get(r.order_id) || 0) + 1);
  return c.json({
    gathering: { id: g.id, title: g.title, starts_at: iso(g.starts_at), seating: Boolean(g.seating) },
    tables,
    places: rows.map((r) => ({
      id: r.id, order_id: r.order_id, name: r.name, guest: r.guest, buyer: r.buyer_name || null, type: r.type_name,
      table_id: where.get(r.id) || null, party: party.get(r.order_id), status: plainStatus(r.status, money),
    })),
  });
});

// Who is waiting (waitlist.js): in order, with what they asked for, and
// whether places are held for them now.
api.get('/gatherings/:id/waitlist', async (c) => {
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json({ error: 'event not found' }, 404);
  const db = c.get('db');
  const ws = c.get('ctx').workspaceId;
  const g = await gatheringOf(db, ws, id);
  if (!g || g.shift_deleted_at) return c.json({ error: 'event not found' }, 404);
  return c.json({ waitlist: Boolean(g.waitlist), offer_hours: g.offer_hours || 24, rows: await waitlistRows(db, ws, id) });
});

// The event's dashboard (Part D): places by kind, places left, check-ins
// over the evening (15 minutes a bar), no-shows and the waiting list; the
// money — taken, of it fair value and contributions, refunded — only for
// someone who sees money (4.16).
api.get('/gatherings/:id/dashboard', async (c) => {
  const id = c.req.param('id');
  if (!UUID.test(id)) return c.json({ error: 'event not found' }, 404);
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const g = await gatheringOf(db, ws, id);
  if (!g || g.shift_deleted_at) return c.json({ error: 'event not found' }, 404);
  const kinds = (await db.query(
    `select y.id, y.name, y.seats_per, y.quantity, y.walk_in,
            count(t.id) filter (where t.status in ('issued', 'checked_in', 'no_show'))::int as places,
            count(t.id) filter (where t.status = 'checked_in')::int as came,
            count(t.id) filter (where t.status = 'no_show')::int as missed,
            count(t.id) filter (where t.status = 'held' and t.held_until > now())::int as held,
            count(distinct t.order_id) filter (where t.status in ('issued', 'checked_in', 'no_show'))::int as orders,
            coalesce(sum(t.price_cents) filter (where t.status in ('issued', 'checked_in', 'no_show')), 0)::bigint as cents
       from ticket_types y left join tickets t on t.type_id = y.id and t.workspace_id = y.workspace_id
      where y.workspace_id = $1 and y.gathering_id = $2
      group by y.id order by y.walk_in, y.sort, y.created_at, y.id`, [ws, id],
  )).rows;
  const held = await seatsHeld(db, ws, id);
  const ins = (await db.query(
    `select (date_trunc('hour', checked_in_at) + floor(extract(minute from checked_in_at) / 15) * interval '15 minutes') as at, count(*)::int as n
       from tickets where workspace_id = $1 and gathering_id = $2 and checked_in_at is not null group by 1 order by 1`, [ws, id],
  )).rows.map((r) => ({ at: new Date(r.at).toISOString(), n: r.n }));
  const waiting = Number((await db.query(`select count(*)::int as n from ticket_waitlist where workspace_id = $1 and gathering_id = $2 and status in ('waiting', 'offered')`, [ws, id])).rows[0].n);
  const sum = (k) => kinds.reduce((n, x) => n + Number(x[k] || 0), 0);
  const out = {
    gathering: { id: g.id, title: g.title, starts_at: iso(g.starts_at), ends_at: iso(g.ends_at), capacity: g.capacity, closed_at: iso(g.closed_at) },
    kinds: kinds.map((k) => ({ id: k.id, name: k.name, seats_per: k.seats_per, quantity: k.quantity, walk_in: k.walk_in, places: k.places, orders: k.orders, came: k.came, missed: k.missed, held: k.held })),
    places: sum('places'), came: sum('came'), missed: sum('missed'), held: sum('held'),
    left: g.capacity ? Math.max(0, g.capacity - held) : null,
    checkins: ins, waiting,
  };
  if (seesMoney(ctx.role, ctx.perms)) {
    // As the money tab counts (moneyTotals): what was collected, and only
    // the contributions logged as gifts that still stand.
    const m = moneyTotals(await contributionRows(db, ws, id));
    out.money = { taken_cents: m.gross_cents, fmv_cents: m.fmv_cents, contribution_cents: m.contribution_cents, refunded_cents: m.refunded_cents };
    out.kinds = out.kinds.map((k, i) => ({ ...k, cents: Number(kinds[i].cents) }));
  }
  return c.json(out);
});

// ── Money (Part C) ──
const moneyGate = async (c) => {
  const id = c.req.param('id');
  const ctx = c.get('ctx');
  if (!UUID.test(id)) return { error: c.json({ error: 'event not found' }, 404) };
  if (!seesMoney(ctx.role, ctx.perms)) return { error: c.json({ error: W.moneyOnly }, 403) };
  const g = await gatheringOf(c.get('db'), ctx.workspaceId, id);
  if (!g) return { error: c.json({ error: 'event not found' }, 404) };
  return { g, ctx };
};

// What the treasurer needs to look at on an order, in plain words.
const FLAG_WORDS = {
  amount_differs: 'Amount differs from the order: no contribution logged',
  no_donor: 'No donor matched: no contribution logged',
  disputed: 'Disputed',
  dispute_lost: 'Dispute lost',
  partly_refunded: 'Partly refunded',
  over_limit: 'Over the limit',
  refund_failed: 'Refund failed',
};
const flagOf = (r) => (r.payment_status === 'refund_failed' ? 'refund_failed' : r.payment_status === 'no_donor' ? 'no_donor' : r.flag || null);
const grossOf = (r) => (r.collected_cents != null ? Number(r.collected_cents) : Number(r.total_cents) || 0);
const ORDER_WORDS = { paid: 'Paid', refunded: 'Refunded', partly_refunded: 'Partly refunded', over_limit: 'Over the limit — refunded', cancelled: 'Cancelled', released: 'Let go', held: 'Paying now' };
const METHOD_WORDS = { card: 'Card', cheque: 'Cheque', etransfer: 'E-transfer', cash: 'Cash' };

// The money tab's totals, and the dashboard's (one way of counting).
const moneyTotals = (rows) => {
  const sum = (list, f) => list.reduce((n, r) => n + (Number(f(r)) || 0), 0);
  const live = rows.filter((r) => ['paid', 'partly_refunded'].includes(r.status));
  return {
    // Money received (what Stripe took, for a card order); contributions
    // only as gifts were logged.
    gross_cents: sum(live, grossOf),
    contribution_cents: sum(live, (r) => r.gift_cents),
    fmv_cents: sum(live, (r) => r.fmv_cents),
    refunded_cents: sum(rows, (r) => r.refunded_cents),
    over_limit: rows.filter((r) => r.status === 'over_limit').length,
    elsewhere_cents: sum(live.filter((r) => r.method !== 'card'), (r) => r.total_cents),
    receipts: rows.filter((r) => r.receipt).length,
  };
};

api.get('/gatherings/:id/money', async (c) => {
  const { g, ctx, error } = await moneyGate(c);
  if (error) return error;
  const rows = await contributionRows(c.get('db'), ctx.workspaceId, g.id);
  return c.json({
    slate: g.slate || null,
    totals: moneyTotals(rows),
    orders: rows.map((r) => ({
      id: r.id, paid_on: r.paid_on, buyer: r.buyer || null, status: r.status, status_words: ORDER_WORDS[r.status] || r.status,
      method: r.method, method_words: METHOD_WORDS[r.method] || r.method, tickets: r.tickets,
      total_cents: Number(r.total_cents) || 0, fmv_cents: Number(r.fmv_cents) || 0, contribution_cents: Number(r.contribution_cents) || 0,
      collected_cents: grossOf(r), gift_cents: Number(r.gift_cents) || 0,
      refund_reason: r.refund_reason || null, flag: flagOf(r), flag_words: FLAG_WORDS[flagOf(r)] || null, receipt: r.receipt || null,
      refund_failed: r.payment_status === 'refund_failed', has_email: Boolean(r.email),
      can_refund: ['paid', 'partly_refunded'].includes(r.status) && (!r.refund_reason || r.payment_status === 'refund_failed'),
    })),
  });
});

const cents = (n) => (n == null ? '' : (Number(n) / 100).toFixed(2));
api.get('/gatherings/:id/contributions.csv', async (c) => {
  const { g, ctx, error } = await moneyGate(c);
  if (error) return error;
  const rows = await contributionRows(c.get('db'), ctx.workspaceId, g.id);
  const head = ['Date', 'Buyer', 'Address', 'City', 'Postal code', 'Email', 'Tickets', 'Price', 'Fair market value', 'Contribution',
    'Gift', 'Receipt', 'Payment status', 'Method', 'Declaration made', 'Collected', 'Needs you'];
  // Contribution: the gift logged, never a stored part with no gift behind it.
  return csvResponse(c, `contributions-${g.slug || 'event'}`, head, rows.map((r) => [
    r.paid_on || '', r.buyer || '', r.address || '', r.city || '', r.postal || '', r.email || '', r.tickets,
    cents(r.total_cents), cents(r.fmv_cents), cents(r.gift_cents || 0), r.gift_id || '', r.receipt || '',
    ORDER_WORDS[r.status] || r.status, METHOD_WORDS[r.method] || r.method, r.declared_at || '',
    cents(grossOf(r)), FLAG_WORDS[flagOf(r)] || '',
  ]));
});

const STATUS_WORDS = { issued: 'Booked', checked_in: 'Checked in', cancelled: 'Cancelled', held: 'Held', refunded: 'Refunded', released: 'Released', pending: 'Not confirmed yet', no_show: 'Didn’t come' };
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
  const money = seesMoney(ctx.role, ctx.perms);
  const head = ['Name', 'Ticket', 'Status', 'Checked in', ...(contacts ? ['Email', 'Phone'] : []), ...(needs ? ['Needs'] : [])];
  return csvResponse(c, `attendees-${g.slug || 'event'}`, head, rows.map((r) => [
    r.name, r.type_name, STATUS_WORDS[plainStatus(r.status, money)] || r.status, iso(r.checked_in_at) || '',
    ...(contacts ? [r.email || '', r.phone || ''] : []), ...(needs ? [r.needs || ''] : []),
  ]));
});
