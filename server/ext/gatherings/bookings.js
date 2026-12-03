// A shift's own bookings on a shift that is an event's page (EVENTS spec
// 4.8a), while the switch is on: a booking is a ticket, so the room is
// counted once and the guest is told through their ticket.
//
//   bookSeat(tx, ctx, emit, event, { personId, assignmentId, desk })
//       shift.assign, shift.join, shift.setStatus back to booked: a free
//       ticket for the person, made under the room's count (canSell), tied to
//       the booking. Someone who already holds a seat keeps it (tied to this
//       booking from now on). No free type to book: 409.
//   dropSeats(tx, ctx, emit, assignmentIds)
//       shift.unassign, shift.leave, shift.setStatus to declined or a
//       no-show: the booking's tickets are cancelled (and their order once
//       none is left), and no ticket names a booking that is gone.
//   endBookings(tx, ws, emit, ticketIds)
//       ticket.cancel, ticket.order.cancel: a cancelled place made from a
//       booking ends that booking too (declined), so the shift and the guest
//       list agree, and turning the switch on again never gives it back.
//   catchUp(tx, ctx, emit)
//       the switch turned on: what changed while it was off. A live booking
//       on an event's shift with no seat gets one (as gathering.create does);
//       a ticket whose booking has ended is cancelled.
import { httpError } from '../../actions/util.js';
import { W } from './words.js';
import { gatheringOf, rsvpType, issueOrder } from './issue.js';
import { HOLDING } from './capacity.js';

const BOOKED = ['assigned', 'confirmed', 'completed'];

const cancelTickets = async (tx, ws, emit, tickets) => {
  for (const t of tickets) emit('ticket', t.id, 'update', { status: 'cancelled', booking_ended: true });
  const orders = [...new Set(tickets.map((t) => t.order_id))];
  if (!orders.length) return;
  const closed = (await tx.query(
    `update ticket_orders o set status = 'cancelled', updated_at = now()
      where o.workspace_id = $1 and o.id = any($2::uuid[]) and o.status in ('free', 'held')
        and not exists (select 1 from tickets t where t.order_id = o.id and t.status in ('issued', 'checked_in', 'held'))
      returning o.id`, [ws, orders],
  )).rows;
  for (const o of closed) emit('ticket_order', o.id, 'update', { status: 'cancelled' });
};

export const bookSeat = async (tx, ctx, emit, event, { personId, assignmentId, desk = true }) => {
  const ws = ctx.workspaceId;
  const g = await gatheringOf(tx, ws, event.id);
  if (!g || g.cancelled_at) throw httpError(409, W.cancelled);
  const held = (await tx.query(
    `select t.id, t.assignment_id from tickets t where t.workspace_id = $1 and t.gathering_id = $2 and t.person_id = $3 and ${HOLDING}
      order by t.created_at limit 1`, [ws, g.id, personId],
  )).rows[0];
  if (held) {
    if (held.assignment_id !== assignmentId) {
      await tx.query('update tickets set assignment_id = $3, updated_at = now() where id = $1 and workspace_id = $2', [held.id, ws, assignmentId]);
      emit('ticket', held.id, 'update', { assignment_id: assignmentId });
    }
    return { ticket_id: held.id, already: true };
  }
  const type = await rsvpType(tx, ws, g.id);
  if (!type) throw httpError(409, W.addAsGuest);
  const made = await issueOrder(tx, ctx, emit, { gathering: g, type, units: 1, buyer: personId, source: desk ? 'desk' : 'rsvp', assignmentId, desk });
  return { ticket_id: made.tickets[0].id };
};

export const dropSeats = async (tx, ctx, emit, assignmentIds) => {
  const ws = ctx.workspaceId;
  if (!assignmentIds.length) return 0;
  const gone = (await tx.query(
    `update tickets set status = 'cancelled', updated_at = now()
      where workspace_id = $1 and assignment_id = any($2::uuid[]) and status in ('issued', 'held') returning id, order_id`, [ws, assignmentIds],
  )).rows;
  await cancelTickets(tx, ws, emit, gone);
  return gone.length;
};

export const endBookings = async (tx, ws, emit, ticketIds) => {
  if (!ticketIds.length) return 0;
  const ended = (await tx.query(
    `update shift_assignments a set status = 'declined'
       from tickets t where t.workspace_id = $1 and t.id = any($2::uuid[]) and a.id = t.assignment_id
        and a.workspace_id = $1 and a.status = any($3::text[])
      returning a.id, a.status`, [ws, ticketIds, ['assigned', 'confirmed']],
  )).rows;
  for (const a of ended) emit('shift_assignment', a.id, 'update', { status: 'declined', place_cancelled: true });
  return ended.length;
};

// For a booking about to be deleted: its tickets no longer name it.
export const forgetBooking = (tx, ws, assignmentId) => tx.query(
  'update tickets set assignment_id = null, updated_at = now() where workspace_id = $1 and assignment_id = $2', [ws, assignmentId],
);

export const catchUp = async (tx, ctx, emit) => {
  const ws = ctx.workspaceId;
  // Ended while off: the booking is gone, declined or a no-show.
  const ended = (await tx.query(
    `update tickets t set status = 'cancelled', updated_at = now()
      where t.workspace_id = $1 and t.assignment_id is not null and t.status in ('issued', 'held')
        and not exists (select 1 from shift_assignments a where a.id = t.assignment_id and a.status = any($2::text[]))
      returning t.id, t.order_id`, [ws, BOOKED],
  )).rows;
  await cancelTickets(tx, ws, emit, ended);
  await tx.query(
    `update tickets t set assignment_id = null where t.workspace_id = $1 and t.assignment_id is not null
       and not exists (select 1 from shift_assignments a where a.id = t.assignment_id)`, [ws],
  );
  // Booked while off: a seat each, as gathering.create gives one.
  const missing = (await tx.query(
    `select g.id as gathering_id, a.id as assignment_id, a.person_id
       from gatherings g join shifts s on s.id = g.shift_id and s.deleted_at is null
       join shift_assignments a on a.shift_id = s.id and a.workspace_id = g.workspace_id and a.status = any($2::text[])
       join persons p on p.id = a.person_id and p.deleted_at is null
      where g.workspace_id = $1 and g.deleted_at is null and g.cancelled_at is null and coalesce(s.ends_at, s.starts_at) >= now()
        and not exists (select 1 from tickets t where t.gathering_id = g.id and t.person_id = a.person_id and t.status in ('issued', 'checked_in', 'held'))
      order by a.created_at, a.id`, [ws, BOOKED],
  )).rows;
  const events = new Map();
  for (const m of missing) {
    if (!events.has(m.gathering_id)) {
      const g = await gatheringOf(tx, ws, m.gathering_id);
      events.set(m.gathering_id, { g, type: g && await rsvpType(tx, ws, g.id) });
    }
    const { g, type } = events.get(m.gathering_id);
    if (!g || !type) continue;
    await issueOrder(tx, ctx, emit, { gathering: g, type, units: 1, buyer: m.person_id, source: 'rsvp', assignmentId: m.assignment_id, check: false });
  }
  return { issued: missing.length, cancelled: ended.length };
};
