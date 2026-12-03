// The writes for events and tickets (EVENTS spec, Part A). Every one answers
// 404 while the switch is off, for a manager too.
//
//   gathering.create   { shift_id } "Make this an event page" for an event
//                      shift: its live bookings each get a free ticket in
//                      the same write, and from then on its seats are
//                      counted from tickets only. Or { title, starts_at, … }:
//                      a new event shift and its page together.
//   gathering.edit     { id, … } the page's own settings (type, mode, slug,
//                      words, guests, needs, house-party address)
//   gathering.publish  { id, on } on the website (the shift with it)
//   gathering.cancel   { id, refund, note } (managers) stops RSVPs at once,
//                      cancels every ticket and tells everyone with one;
//                      refund 'all' refunds every paid order (money.js)
//   gathering.remove   { id } only once no ticket is in use: "Cancel the event first"
//   gathering.crew     { id, shift_ids } the volunteer shifts working it
//   ticket.type.save   { gathering_id, id?, name, price_cents, fmv_cents,
//                      fmv_note, … } a price needs paid tickets on ("Paid
//                      tickets aren't on yet") and the fair market value
//                      typed first ("Enter the fair market value first");
//                      the fair value is the treasurer's or a manager's
//   ticket.type.stop   { id }
//   ticket.order.free  { gathering_id, type_id?, units, person_id? | name, … }
//                      the desk adds a guest (no sales window; room is kept)
//   ticket.attendee.set { ticket_id, name?, email?, phone? | buyer: true }
//                      renames a seat: it no longer names a person on file,
//                      unless it goes back to the buyer
//   ticket.cancel      { ticket_id }   one seat
//   ticket.order.cancel { order_id }   a whole booking
//   ticket.order.send  { order_id }  "Send their places again" (email.js)
//   ticket.tellAll     { gathering_id, note } "Tell everyone with a ticket"
//
// Who: the desk (manager, treasurer, staff) and anyone given the Events area
// (lib/perms.js); gathering.cancel and gathering.remove are a manager's.
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { newId } from '../../lib/events.js';
import { cancelJobs } from '../../lib/jobs.js';
import { FORGET_JOB, queueForget } from './forget.js';
import { tellTickets, TICKET_TELL } from '../schedule/tell.js';
import { mustBeOn } from './switch.js';
import { W } from './words.js';
import { seatsHeld } from './capacity.js';
import { gatheringOf, issueOrder } from './issue.js';
import { endBookings } from './bookings.js';
import { queueDeskTicketEmail } from './email.js';
import { mayRun } from '../../lib/perms.js';
import { SLATE_CODES, DEFAULT_SLATE } from '@base-win/shared/canvass';
import { seesMoney } from '../calendar/content.js';
import { isPaidOn } from './switch.js';
import { refundEveryone } from './money.js';
import { cacheClear } from '../site/cache.js';

const DESK = ['manager', 'treasurer', 'staff'];
export const TYPES = ['gala', 'fundraiser', 'town_hall', 'rally', 'house_party', 'training', 'kickoff', 'online', 'other'];
// What each type of event starts with (4.1). Only defaults: no type is a
// code path of its own.
export const TYPE_DEFAULTS = {
  gala: { mode: 'tickets', ask_needs: true },
  fundraiser: { mode: 'tickets' },
  house_party: { address_after_booking: true },
};
const LIVE = ['issued', 'checked_in'];

const ts = () => z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'expected ISO timestamp');
const words = (max) => z.string().trim().max(max);
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RESERVED_SLUGS = ['tickets', 'thanks'];
// A website address (4.9): lowercase letters, digits and dashes, 3 to 60,
// never a uuid's shape and never ending ".ics" (/events/<uuid>.ics).
export const slugProblem = (s) => {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,58})[a-z0-9]$/.test(s) || s.includes('--')) return W.slugShape;
  if (UUID_SHAPE.test(s) || s.endsWith('.ics') || s.endsWith('-ics')) return W.slugShape;
  if (RESERVED_SLUGS.includes(s)) return W.slugReserved;
  return null;
};
export const slugFrom = (title) => String(title || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'event';
const slugUsed = async (q, ws, slug, notId = null) => Boolean((await q.query(
  'select 1 from gatherings where workspace_id = $1 and slug = $2 and deleted_at is null and ($3::uuid is null or id <> $3)', [ws, slug, notId],
)).rows[0]);
const checkSlug = async (q, ws, slug, notId) => {
  const why = slugProblem(slug);
  if (why) throw Object.assign(httpError(400, why), { field: 'slug' });
  if (await slugUsed(q, ws, slug, notId)) throw Object.assign(httpError(409, W.slugTaken), { field: 'slug' });
};
// A free address made from the title: "town-hall", then "town-hall-2"…
const freeSlug = async (q, ws, title, notId) => {
  let base = slugFrom(title);
  if (base.length < 3) base = `${base}-event`.replace(/^-/, '');
  if (slugProblem(base)) base = `event-${base}`.slice(0, 50).replace(/-+$/, '');
  for (let i = 1; i < 500; i += 1) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!slugProblem(s) && !(await slugUsed(q, ws, s, notId))) return s;
  }
  return `event-${newId().slice(0, 8)}`;
};

// The Events area never stands in for the Shifts or Website areas: making
// a shift, putting it on the website or linking a crew shift asks whether
// this person may run that shift action itself.
const mayAlso = async (ctx, name) => {
  if (!ctx.perms) return;
  const { ACTIONS } = await import('../../actions/index.js');
  if (!mayRun(ctx, name, ACTIONS[name])) throw httpError(403, 'not for you — ask a manager under Admin → Permissions');
};
// The public site's cached pages, after a write that changes what it lists.
const clearSite = async (db, ctx, result) => { cacheClear(ctx.workspaceId); return { result }; };

const live = async (tx, ctx, id) => {
  await mustBeOn(tx, ctx.workspaceId);
  const g = await gatheringOf(tx, ctx.workspaceId, id);
  if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
  return g;
};
const typeRow = async (tx, ws, id) => (await tx.query('select * from ticket_types where id = $1 and workspace_id = $2', [id, ws])).rows[0] || null;
const ticketRow = async (tx, ws, id) => (await tx.query(
  `select t.*, o.person_id as buyer_id, o.status as order_status from tickets t join ticket_orders o on o.id = t.order_id
    where t.id = $1 and t.workspace_id = $2`, [id, ws],
)).rows[0] || null;

const addType = async (tx, ctx, emit, gatheringId, t) => {
  const id = newId();
  await tx.query(
    `insert into ticket_types (id, workspace_id, gathering_id, name, price_cents, quantity, seats_per, sales_start_at, sales_end_at,
                               max_per_order, walk_in, perks, sort)
     values ($1, $2, $3, $4, 0, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [id, ctx.workspaceId, gatheringId, t.name, t.quantity ?? null, t.seats_per ?? 1, t.sales_start_at || null, t.sales_end_at || null,
      t.max_per_order ?? 10, Boolean(t.walk_in), t.perks || null, t.sort ?? 0],
  );
  emit('ticket_type', id, 'create', { gathering_id: gatheringId, name: t.name, price_cents: 0, walk_in: Boolean(t.walk_in), seats_per: t.seats_per ?? 1, quantity: t.quantity ?? null });
  return id;
};
// An RSVP books the first free type: it takes the event's guests (1 + max_guests).
const ensureRsvpType = async (tx, ctx, emit, gatheringId) => {
  const has = (await tx.query(
    'select id from ticket_types where workspace_id = $1 and gathering_id = $2 and stopped_at is null and not walk_in and price_cents = 0 limit 1',
    [ctx.workspaceId, gatheringId],
  )).rows[0];
  if (!has) await addType(tx, ctx, emit, gatheringId, { name: W.rsvpType, max_per_order: 21 });
};

// The job that clears dietary and access notes after the event (forget.js).
export { FORGET_JOB, queueForget };

const editFields = {
  type: z.enum(TYPES).optional(),
  mode: z.enum(['rsvp', 'tickets']).optional(),
  slug: z.string().trim().toLowerCase().max(60).nullish(),
  summary: words(300).nullish(),
  description: words(8000).nullish(),
  online_url: z.string().trim().url().max(1000).refine((u) => /^https?:\/\//i.test(u), 'a web address').nullish(),
  address_after_booking: z.boolean().optional(),
  max_guests: z.number().int().min(0).max(20).optional(),
  ask_needs: z.boolean().optional(),
  needs_keep_days: z.number().int().min(1).max(365).optional(),
  guests_due_at: ts().nullish(),
  slate: z.enum(SLATE_CODES).optional(),
  // The gala set (Part D): a table plan, a waiting list (and how long an
  // offered place is held), the reminder by text too.
  seating: z.boolean().optional(),
  waitlist: z.boolean().optional(),
  offer_hours: z.number().int().min(1).max(168).optional(),
  text_reminders: z.boolean().optional(),
};
// A paid order is in the books on the event's slate: it can't move after.
const hasPaidOrder = async (q, ws, id) => Boolean((await q.query(
  `select 1 from ticket_orders where workspace_id = $1 and gathering_id = $2 and total_cents > 0 and status in ('held', 'paid', 'partly_refunded', 'over_limit') limit 1`, [ws, id],
)).rows[0]);

// A priced order's places go back only with its money (Part C, D2: the
// whole order, refunded by the desk): never cancelled on their own.
const notPaidFor = async (q, ws, orderId) => {
  const o = (await q.query('select total_cents, status from ticket_orders where id = $1 and workspace_id = $2', [orderId, ws])).rows[0];
  if (o && Number(o.total_cents) > 0 && !['released', 'cancelled', 'refunded'].includes(o.status)) throw httpError(409, W.paidCancel);
};

const guestInput = z.object({ name: words(200).nullish(), email: z.string().trim().email().max(320).nullish(), phone: words(40).nullish(), needs: words(300).nullish() });

// A desk-made order's places by email, in the same write (the tick on "Add a
// guest", "Record a payment"): { emailed, not_sent } — not_sent says why it
// didn't go ('no_email': no email on file; 'no_site_address': the website has
// no address for the links yet), so the desk is told, never left thinking it went.
export const sendPlaces = async (tx, ws, orderId, emit) => {
  try {
    await queueDeskTicketEmail(tx, ws, orderId);
  } catch (e) {
    if (e.status === 409) return { emailed: false, not_sent: e.why || 'no_email' };
    throw e;
  }
  emit('ticket_order', orderId, 'update', { send: true });
  return { emailed: true, not_sent: null };
};

export const actions = {
  'gathering.create': {
    roles: DESK,
    input: z.object({
      shift_id: z.uuid().nullish(),
      title: words(300).min(1).nullish(),
      starts_at: ts().nullish(),
      ends_at: ts().nullish(),
      location: words(400).nullish(),
      place_id: z.uuid().nullish(),
      capacity: z.number().int().positive().nullish(),
      ...editFields,
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const { shift_id: shiftId, title, starts_at: startsAt, ends_at: endsAt, location, place_id: placeId, capacity, ...rest } = input;
      let shift;
      if (shiftId) {
        shift = (await tx.query('select id, title, kind from shifts where id = $1 and workspace_id = $2 and deleted_at is null', [shiftId, ws])).rows[0];
        if (!shift) throw httpError(404, 'shift not found');
        if (shift.kind && shift.kind !== 'event') throw httpError(409, W.onlyEventShift);
        const had = (await tx.query('select 1 from gatherings where workspace_id = $1 and shift_id = $2 and deleted_at is null', [ws, shiftId])).rows[0];
        if (had) throw httpError(409, W.alreadyPage);
      } else {
        if (!title || !startsAt) throw httpError(400, 'a title and when it starts');
        await mayAlso(ctx, 'shift.create');
        const { ACTIONS } = await import('../../actions/index.js');
        const made = await ACTIONS['shift.create'].handler(tx, ctx, {
          title, starts_at: startsAt, ends_at: endsAt || null, location: location || null, place_id: placeId || null,
          capacity: capacity ?? null, kind: 'event',
        }, emit);
        shift = { id: made.shift.id, title };
      }
      const type = rest.type || 'other';
      const d = { mode: 'rsvp', ask_needs: false, address_after_booking: false, ...TYPE_DEFAULTS[type] };
      const g = {
        type, mode: rest.mode || d.mode, ask_needs: rest.ask_needs ?? d.ask_needs, address_after_booking: rest.address_after_booking ?? d.address_after_booking,
        max_guests: rest.max_guests ?? 0, needs_keep_days: rest.needs_keep_days ?? 30,
        slug: rest.slug || null, summary: rest.summary || null, description: rest.description || null, online_url: rest.online_url || null,
        guests_due_at: rest.guests_due_at || null,
      };
      if (g.slug) await checkSlug(tx, ws, g.slug, null);
      const id = newId();
      await tx.query(
        `insert into gatherings (id, workspace_id, shift_id, type, mode, slug, summary, description, online_url, address_after_booking,
                                 max_guests, ask_needs, needs_keep_days, guests_due_at, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [id, ws, shift.id, g.type, g.mode, g.slug, g.summary, g.description, g.online_url, g.address_after_booking,
          g.max_guests, g.ask_needs, g.needs_keep_days, g.guests_due_at, ctx.user?.id || null],
      );
      const extra = ['seating', 'waitlist', 'offer_hours', 'text_reminders'].filter((k) => rest[k] !== undefined);
      for (const k of extra) {
        await tx.query(`update gatherings set ${k} = $3 where id = $1 and workspace_id = $2`, [id, ws, rest[k]]);
        g[k] = rest[k];
      }
      emit('gathering', id, 'create', { shift_id: shift.id, type: g.type, ...Object.fromEntries(extra.map((k) => [k, rest[k]])), mode: g.mode, slug: g.slug, max_guests: g.max_guests, ask_needs: g.ask_needs, address_after_booking: g.address_after_booking });
      if (g.mode === 'rsvp') await addType(tx, ctx, emit, id, { name: W.rsvpType, max_per_order: 21 });
      else await addType(tx, ctx, emit, id, { name: W.generalType });
      await addType(tx, ctx, emit, id, { name: W.walkInType, walk_in: true, max_per_order: 1, sort: 99 });
      // Its bookings, each a free ticket for the person booked (no new
      // consent: they booked through the campaign already).
      const gathering = await gatheringOf(tx, ws, id);
      const type0 = (await tx.query('select * from ticket_types where gathering_id = $1 and not walk_in order by sort, created_at limit 1', [id])).rows[0];
      const booked = (await tx.query(
        `select a.id, a.person_id from shift_assignments a join persons p on p.id = a.person_id and p.deleted_at is null
          where a.workspace_id = $1 and a.shift_id = $2 and a.status in ('assigned', 'confirmed', 'completed') order by a.created_at, a.id`,
        [ws, shift.id],
      )).rows;
      for (const a of booked) {
        await issueOrder(tx, ctx, emit, { gathering, type: type0, units: 1, buyer: a.person_id, source: 'rsvp', assignmentId: a.id, check: false });
      }
      return { gathering: { id, shift_id: shift.id, ...g }, converted: booked.length };
    },
    after: clearSite,
  },

  'gathering.edit': {
    roles: DESK,
    input: z.object({ id: z.uuid(), ...editFields }),
    handler: async (tx, ctx, input, emit) => {
      const g = await live(tx, ctx, input.id);
      const { id, ...patch } = input;
      if (patch.slate !== undefined && patch.slate !== (g.slate || DEFAULT_SLATE)) {
        if (!seesMoney(ctx.role, ctx.perms)) throw httpError(403, W.moneyOnly);
        if (await hasPaidOrder(tx, ctx.workspaceId, id)) throw Object.assign(httpError(409, W.slateFixed), { field: 'slate' });
      }
      if (patch.slug) await checkSlug(tx, ctx.workspaceId, patch.slug, id);
      if (patch.slug === '') patch.slug = null;
      const next = { ...g, ...patch };
      await tx.query(
        `update gatherings set type = $3, mode = $4, slug = $5, summary = $6, description = $7, online_url = $8, address_after_booking = $9,
           max_guests = $10, ask_needs = $11, needs_keep_days = $12, guests_due_at = $13, slate = $14,
           seating = $15, waitlist = $16, offer_hours = $17, text_reminders = $18, updated_at = now()
         where id = $1 and workspace_id = $2`,
        [id, ctx.workspaceId, next.type, next.mode, next.slug || null, next.summary || null, next.description || null, next.online_url || null,
          next.address_after_booking, next.max_guests, next.ask_needs, next.needs_keep_days, next.guests_due_at || null, next.slate || null,
          Boolean(next.seating), Boolean(next.waitlist), next.offer_hours || 24, Boolean(next.text_reminders)],
      );
      if (next.mode === 'rsvp') await ensureRsvpType(tx, ctx, emit, id);
      // No longer a house party: no host, and the host's link ends with it.
      if (g.type === 'house_party' && next.type !== 'house_party') {
        const gone = (await tx.query('delete from gathering_hosts where workspace_id = $1 and gathering_id = $2 returning id', [ctx.workspaceId, id])).rows;
        for (const h of gone) emit('gathering_host', h.id, 'void', { gathering_id: id, why: 'type' });
      }
      // Contact details are never in the log: the online link is said to be set.
      const { online_url: url, ...said } = patch;
      emit('gathering', id, 'update', { ...said, ...('online_url' in patch ? { online_url: url ? 'set' : null } : {}) });
      if ('needs_keep_days' in patch) await queueForget(tx, ctx.workspaceId, next);
      return { gathering: { id, ...patch } };
    },
    after: clearSite,
  },

  'gathering.publish': {
    roles: DESK,
    input: z.object({ id: z.uuid(), on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.id);
      await mayAlso(ctx, 'shift.public');
      if (input.on && g.cancelled_at) throw httpError(409, W.cancelled);
      let slug = g.slug;
      if (input.on && !slug) {
        slug = await freeSlug(tx, ws, g.title, g.id);
        await tx.query('update gatherings set slug = $3 where id = $1 and workspace_id = $2', [g.id, ws, slug]);
      }
      await tx.query(
        `update gatherings set published_at = case when $3::boolean then coalesce(published_at, now()) else null end, updated_at = now()
          where id = $1 and workspace_id = $2`, [g.id, ws, input.on],
      );
      if (input.on && !g.public) {
        await tx.query('update shifts set public = true where id = $1 and workspace_id = $2', [g.shift_id, ws]);
        emit('shift', g.shift_id, 'update', { public: true });
      }
      emit('gathering', g.id, 'update', { published: input.on, ...(slug !== g.slug ? { slug } : {}) });
      if (input.on) await queueForget(tx, ws, g);
      return { id: g.id, published: input.on, slug };
    },
    after: clearSite,
  },

  // Called off (4.8a): RSVPs stop at once, every ticket is cancelled, and
  // everyone with one is told. Paid orders are a later part: `refund` is
  // kept for it and changes nothing while every ticket is free.
  'gathering.cancel': {
    roles: ['manager'],
    input: z.object({ id: z.uuid(), refund: z.enum(['all', 'none']).default('none'), note: words(1000).nullish() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.id);
      if (g.cancelled_at) return { id: g.id, cancelled: 0, told: 0, already: true };
      await tx.query('update gatherings set cancelled_at = now(), cancel_note = $3, updated_at = now() where id = $1 and workspace_id = $2', [g.id, ws, input.note || null]);
      const gone = (await tx.query(
        `update tickets set status = 'cancelled', updated_at = now() where workspace_id = $1 and gathering_id = $2 and status in ('issued', 'held')
          returning id, order_id`, [ws, g.id],
      )).rows;
      await tx.query(
        `update ticket_orders o set status = 'cancelled', updated_at = now() where o.workspace_id = $1 and o.gathering_id = $2 and o.status in ('free', 'held')`,
        [ws, g.id],
      );
      for (const t of gone) emit('ticket', t.id, 'update', { status: 'cancelled', event_cancelled: true });
      // Paid orders (Part C): "Refund everyone" refunds each one (the job
      // calls Stripe after this write); "Don't refund" leaves them to the desk.
      // Whatever the paid switch says now: it gates new sales, never giving
      // back money already taken.
      const refunding = input.refund === 'all'
        ? await refundEveryone(tx, emit, (await tx.query('select id, name, jurisdiction, settings from workspaces where id = $1', [ws])).rows[0], g.id) : 0;
      emit('gathering', g.id, 'update', { cancelled: true, refund: input.refund, ...(refunding ? { refunding } : {}), ...(input.note ? { note: true } : {}) });
      const told = gone.length
        ? await tellTickets(tx, ctx, emit, { gathering: g, ticketIds: gone.map((t) => t.id), say: 'cancelled', note: input.note || null })
        : { people: 0 };
      return { id: g.id, cancelled: gone.length, told: told.people, refunding };
    },
    after: async (db, ctx, result) => { cacheClear(ctx.workspaceId); const { runJobsSoon } = await import('../../lib/jobs.js'); runJobsSoon(); return { result }; },
  },

  'gathering.remove': {
    roles: ['manager'],
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.id);
      const n = Number((await tx.query(
        `select count(*)::int as n from tickets where workspace_id = $1 and gathering_id = $2 and status in ('issued', 'checked_in', 'held')`, [ws, g.id],
      )).rows[0].n);
      if (n) throw httpError(409, W.cancelFirst);
      await tx.query('update gatherings set deleted_at = now(), published_at = null, updated_at = now() where id = $1 and workspace_id = $2', [g.id, ws]);
      await tx.query('update shifts set gathering_id = null where workspace_id = $1 and gathering_id = $2', [ws, g.id]);
      await cancelJobs(tx, { workspaceId: ws, kind: FORGET_JOB, where: { gathering_id: g.id } });
      // Its cancelled tickets keep no needs: nothing would clear them later.
      const cleared = (await tx.query(
        'update tickets set needs = null, updated_at = now() where workspace_id = $1 and gathering_id = $2 and needs is not null returning id', [ws, g.id],
      )).rows.length;
      emit('gathering', g.id, 'void', cleared ? { needs_cleared: cleared } : {});
      return { id: g.id };
    },
    after: clearSite,
  },

  // The volunteer shifts that work the event: their crew can use its door
  // (a later part). A shift is linked to one event at most.
  'gathering.crew': {
    roles: DESK,
    input: z.object({ id: z.uuid(), shift_ids: z.array(z.uuid()).max(50) }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.id);
      await mayAlso(ctx, 'shift.update');
      const want = [...new Set(input.shift_ids)].filter((s) => s !== g.shift_id);
      if (want.length) {
        const found = (await tx.query('select id from shifts where workspace_id = $1 and id = any($2::uuid[]) and deleted_at is null', [ws, want])).rows;
        if (found.length !== want.length) throw httpError(404, 'shift not found');
      }
      const off = (await tx.query(
        'update shifts set gathering_id = null where workspace_id = $1 and gathering_id = $2 and not (id = any($3::uuid[])) returning id', [ws, g.id, want],
      )).rows;
      const on = (await tx.query(
        'update shifts set gathering_id = $2 where workspace_id = $1 and id = any($3::uuid[]) and gathering_id is distinct from $2 returning id', [ws, g.id, want],
      )).rows;
      for (const s of off) emit('shift', s.id, 'update', { gathering_id: null });
      for (const s of on) emit('shift', s.id, 'update', { gathering_id: g.id });
      return { id: g.id, shift_ids: want };
    },
  },

  'ticket.type.save': {
    roles: DESK,
    input: z.object({
      gathering_id: z.uuid(),
      id: z.uuid().nullish(),
      name: words(120).min(1),
      // Left out: kept as it is (a new kind: free).
      price_cents: z.number().int().min(0).max(10_000_000).optional(),
      fmv_cents: z.number().int().min(0).max(10_000_000).nullish(),
      fmv_note: words(500).nullish(),
      // A members' price (Part D), unlocked by the event's member code.
      member_price_cents: z.number().int().min(0).max(10_000_000).nullish(),
      quantity: z.number().int().min(0).max(100000).nullish(),
      seats_per: z.number().int().min(1).max(20).default(1),
      sales_start_at: ts().nullish(),
      sales_end_at: ts().nullish(),
      max_per_order: z.number().int().min(1).max(100).default(10),
      perks: words(1000).nullish(),
      sort: z.number().int().min(0).max(1000).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      const cur = input.id ? await typeRow(tx, ws, input.id) : null;
      if (input.id && (!cur || cur.gathering_id !== g.id)) throw httpError(404, 'ticket type not found');
      const priceKept = input.price_cents === undefined;
      input.price_cents = priceKept ? Number(cur?.price_cents) || 0 : input.price_cents;
      if (input.price_cents > 0 && input.price_cents < 100) throw Object.assign(httpError(400, W.smallest), { field: 'price_cents' });
      // Paid (Part C): a price is set only while its own switch is on (one
      // already set is kept when the rest is edited); the walk-in type stays free.
      const priceNew = input.price_cents > 0 && input.price_cents !== (Number(cur?.price_cents) || 0);
      if (input.price_cents > 0 && (cur?.walk_in || (priceNew && !(await isPaidOn(tx, ws))))) throw Object.assign(httpError(409, W.paidNotOn), { field: 'price_cents' });
      // The fair value is the money desk's to type, and typed before a price
      // goes on sale (0 allowed, but typed).
      const fmvGiven = input.fmv_cents !== undefined || input.fmv_note !== undefined;
      const fmvChanged = fmvGiven && ((input.fmv_cents ?? null) !== (cur?.fmv_cents ?? null) || (input.fmv_note || null) !== (cur?.fmv_note || null));
      if (fmvChanged && !seesMoney(ctx.role, ctx.perms)) throw Object.assign(httpError(403, W.fmvMoney), { field: 'fmv_cents' });
      const fmv = fmvGiven ? { cents: input.fmv_cents ?? null, note: input.fmv_note || null } : { cents: cur?.fmv_cents ?? null, note: cur?.fmv_note || null };
      if (input.price_cents > 0 && (fmv.cents == null || !fmv.note)) throw Object.assign(httpError(409, W.fmvFirst), { field: fmv.cents == null ? 'fmv_cents' : 'fmv_note' });
      if (input.sales_start_at && input.sales_end_at && Date.parse(input.sales_end_at) <= Date.parse(input.sales_start_at)) {
        throw Object.assign(httpError(400, 'Sales end after they start'), { field: 'sales_end_at' });
      }
      const memberGiven = input.member_price_cents !== undefined;
      const memberPrice = memberGiven ? input.member_price_cents ?? null : cur?.member_price_cents ?? null;
      if (memberPrice != null && memberPrice > 0 && memberPrice < 100) throw Object.assign(httpError(400, W.smallest), { field: 'member_price_cents' });
      if (memberGiven && memberPrice != null && memberPrice !== (cur?.member_price_cents ?? null) && (cur?.walk_in || !(await isPaidOn(tx, ws)))) {
        throw Object.assign(httpError(409, W.paidNotOn), { field: 'member_price_cents' });
      }
      const setMember = async (typeId) => {
        if (!memberGiven || memberPrice === (cur?.member_price_cents ?? null)) return;
        await tx.query('update ticket_types set member_price_cents = $3 where id = $1 and workspace_id = $2', [typeId, ws, memberPrice]);
      };
      // The first paid type puts the event on a slate (the editor shows it).
      if (input.price_cents > 0 && !g.slate) {
        await tx.query('update gatherings set slate = $3 where id = $1 and workspace_id = $2 and slate is null', [g.id, ws, DEFAULT_SLATE]);
        emit('gathering', g.id, 'update', { slate: DEFAULT_SLATE });
      }
      if (!cur) {
        const id = await addType(tx, ctx, emit, g.id, input);
        if (input.price_cents > 0 || fmvGiven) {
          await tx.query('update ticket_types set price_cents = $3, fmv_cents = $4, fmv_note = $5 where id = $1 and workspace_id = $2', [id, ws, input.price_cents, fmv.cents, fmv.note]);
          emit('ticket_type', id, 'update', { price_cents: input.price_cents, fmv_cents: fmv.cents, fmv_note: fmv.note });
        }
        await setMember(id);
        if (memberGiven && memberPrice != null) emit('ticket_type', id, 'update', { member_price_cents: memberPrice });
        return { type: { id, ...input } };
      }
      await tx.query(
        `update ticket_types set name = $3, quantity = $4, seats_per = $5, sales_start_at = $6, sales_end_at = $7, max_per_order = $8,
           perks = $9, sort = $10, price_cents = $11, fmv_cents = $12, fmv_note = $13, updated_at = now() where id = $1 and workspace_id = $2`,
        [cur.id, ws, input.name, input.quantity ?? null, cur.walk_in ? 1 : input.seats_per, input.sales_start_at || null, input.sales_end_at || null,
          input.max_per_order, input.perks || null, input.sort ?? cur.sort, cur.walk_in ? 0 : input.price_cents, fmv.cents, fmv.note],
      );
      await setMember(cur.id);
      // Each change of price or fair value is in the log; tickets sold keep theirs.
      const { gathering_id: _g, id: _i, ...said } = input;
      emit('ticket_type', cur.id, 'update', said);
      return { type: { id: cur.id, ...said } };
    },
  },

  'ticket.type.stop': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const cur = await typeRow(tx, ws, input.id);
      if (!cur) throw httpError(404, 'ticket type not found');
      await live(tx, ctx, cur.gathering_id);
      if (!cur.stopped_at) {
        await tx.query('update ticket_types set stopped_at = now(), updated_at = now() where id = $1 and workspace_id = $2', [cur.id, ws]);
        emit('ticket_type', cur.id, 'update', { stopped: true });
      }
      return { id: cur.id, stopped: true };
    },
  },

  // The desk adds a guest: someone on file (person_id), or a name typed in
  // (kept on the ticket, never made into a person). No sales window; the
  // event's room is still kept.
  'ticket.order.free': {
    roles: DESK,
    input: z.object({
      gathering_id: z.uuid(),
      type_id: z.uuid().nullish(),
      units: z.number().int().min(1).max(100).default(1),
      person_id: z.uuid().nullish(),
      name: words(200).nullish(),
      email: z.string().trim().email().max(320).nullish(),
      phone: words(40).nullish(),
      needs: words(300).nullish(),
      attendees: z.array(guestInput).max(100).default([]),
      client_key: z.string().max(64).nullish(),
      // "Email them their places": a person on file with an email.
      send_places: z.boolean().default(false),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      if (input.client_key) {
        const had = (await tx.query('select id from ticket_orders where workspace_id = $1 and client_key = $2', [ws, input.client_key])).rows[0];
        if (had) return { order_id: had.id, duplicate: true };
      }
      if (!input.person_id && !input.name) throw Object.assign(httpError(400, 'Pick a person or type a name'), { field: 'name' });
      if (input.person_id) {
        const p = (await tx.query('select id from persons where id = $1 and workspace_id = $2 and deleted_at is null', [input.person_id, ws])).rows[0];
        if (!p) throw httpError(404, 'person not found');
      }
      const type = input.type_id ? await typeRow(tx, ws, input.type_id)
        : (await tx.query('select * from ticket_types where workspace_id = $1 and gathering_id = $2 and stopped_at is null and not walk_in order by sort, created_at limit 1', [ws, g.id])).rows[0];
      if (!type || type.gathering_id !== g.id || type.walk_in) throw httpError(404, 'ticket type not found');
      const attendees = input.person_id ? input.attendees : [{ name: input.name, email: input.email, phone: input.phone, needs: input.needs }, ...input.attendees];
      const made = await issueOrder(tx, ctx, emit, {
        gathering: g, type, units: input.units, buyer: input.person_id || null, attendees, needs: input.needs,
        source: 'desk', clientKey: input.client_key || null, desk: true,
      });
      const sent = input.send_places && input.person_id ? await sendPlaces(tx, ws, made.order_id, emit) : null;
      return { order_id: made.order_id, tickets: made.tickets.map((t) => ({ id: t.id, short_code: t.short_code })), emailed: Boolean(sent?.emailed), ...(sent && !sent.emailed ? { not_sent: sent.not_sent } : {}) };
    },
  },

  // A seat renamed (4.4): the door shows the new name. It names a person on
  // file again only when it goes back to the buyer.
  'ticket.attendee.set': {
    roles: DESK,
    input: z.object({
      ticket_id: z.uuid(),
      buyer: z.boolean().default(false),
      name: words(200).nullish(),
      email: z.string().trim().email().max(320).nullish(),
      phone: words(40).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const t = await ticketRow(tx, ws, input.ticket_id);
      if (!t) throw httpError(404, 'ticket not found');
      await live(tx, ctx, t.gathering_id);
      if (!['issued', 'held'].includes(t.status)) throw httpError(409, 'Only a ticket still to be used can be renamed');
      const toBuyer = input.buyer && t.buyer_id;
      await tx.query(
        `update tickets set person_id = $3, attendee_name = $4, attendee_email = $5, attendee_phone = $6, updated_at = now() where id = $1 and workspace_id = $2`,
        [t.id, ws, toBuyer ? t.buyer_id : null, toBuyer ? null : input.name || null, toBuyer ? null : input.email?.toLowerCase() || null, toBuyer ? null : input.phone || null],
      );
      emit('ticket', t.id, 'update', { renamed: true, ...(toBuyer ? { person_id: t.buyer_id } : {}) });
      return { id: t.id, renamed: true };
    },
  },

  'ticket.cancel': {
    roles: DESK,
    input: z.object({ ticket_id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const t = await ticketRow(tx, ws, input.ticket_id);
      if (!t) throw httpError(404, 'ticket not found');
      await live(tx, ctx, t.gathering_id);
      if (t.status === 'cancelled') return { id: t.id, status: 'cancelled' };
      if (!['issued', 'held'].includes(t.status)) throw httpError(409, 'That ticket can’t be cancelled now');
      await notPaidFor(tx, ws, t.order_id);
      await tx.query(`update tickets set status = 'cancelled', updated_at = now() where id = $1 and workspace_id = $2`, [t.id, ws]);
      emit('ticket', t.id, 'update', { status: 'cancelled' });
      await endBookings(tx, ws, emit, [t.id]);
      const left = Number((await tx.query(`select count(*)::int as n from tickets where order_id = $1 and status in ('issued', 'checked_in', 'held')`, [t.order_id])).rows[0].n);
      if (!left) {
        await tx.query(`update ticket_orders set status = 'cancelled', updated_at = now() where id = $1 and status in ('free', 'held')`, [t.order_id]);
        emit('ticket_order', t.order_id, 'update', { status: 'cancelled' });
      }
      return { id: t.id, status: 'cancelled' };
    },
  },

  'ticket.order.cancel': {
    roles: DESK,
    input: z.object({ order_id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const o = (await tx.query('select * from ticket_orders where id = $1 and workspace_id = $2', [input.order_id, ws])).rows[0];
      if (!o) throw httpError(404, 'order not found');
      await live(tx, ctx, o.gathering_id);
      await notPaidFor(tx, ws, o.id);
      const gone = (await tx.query(
        `update tickets set status = 'cancelled', updated_at = now() where order_id = $1 and workspace_id = $2 and status in ('issued', 'held') returning id`, [o.id, ws],
      )).rows;
      for (const t of gone) emit('ticket', t.id, 'update', { status: 'cancelled' });
      await endBookings(tx, ws, emit, gone.map((t) => t.id));
      if (['free', 'held'].includes(o.status)) {
        await tx.query(`update ticket_orders set status = 'cancelled', updated_at = now() where id = $1`, [o.id]);
        emit('ticket_order', o.id, 'update', { status: 'cancelled' });
      }
      return { order_id: o.id, cancelled: gone.length };
    },
  },

  // "Send their places again": the ticket email to the buyer, with new
  // links (the older ones stop working).
  'ticket.order.send': {
    roles: DESK,
    input: z.object({ order_id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const o = (await tx.query(
        `select o.id, o.gathering_id, p.email from ticket_orders o left join persons p on p.id = o.person_id and p.deleted_at is null
          where o.id = $1 and o.workspace_id = $2`, [input.order_id, ws],
      )).rows[0];
      if (!o) throw httpError(404, 'order not found');
      await live(tx, ctx, o.gathering_id);
      if (!o.email) throw Object.assign(httpError(409, W.noEmail), { extra: { not_sent: 'no_email' } });
      await queueDeskTicketEmail(tx, ws, o.id);
      emit('ticket_order', o.id, 'update', { send: true });
      return { order_id: o.id, queued: true };
    },
    after: async (db, ctx, result) => { const { runJobsSoon } = await import('../../lib/jobs.js'); runJobsSoon(); return { result }; },
  },

  // "Tell everyone with a ticket": a change of time or place, or anything
  // else the desk writes. One email a person (schedule/tell.js's ticket source).
  'ticket.tellAll': {
    roles: DESK,
    input: z.object({ gathering_id: z.uuid(), note: words(2000).nullish() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      const ids = (await tx.query(`select id from tickets where workspace_id = $1 and gathering_id = $2 and status = any($3::text[])`, [ws, g.id, LIVE])).rows.map((r) => r.id);
      if (!ids.length) throw httpError(409, W.nobodyToTell);
      const told = await tellTickets(tx, ctx, emit, { gathering: g, ticketIds: ids, say: 'change', note: input.note || null });
      if (!told.people) throw httpError(409, W.nobodyToTell);
      return { batch_id: told.batch_id, people: told.people };
    },
    after: async (db, ctx, result) => { const { runJobsSoon } = await import('../../lib/jobs.js'); runJobsSoon(); return { result }; },
  },
};

// Seats still held, for the shift guards (guards.js) and the desk.
export { seatsHeld, TICKET_TELL };
