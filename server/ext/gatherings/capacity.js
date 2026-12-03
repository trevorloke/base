// Room (EVENTS spec 4.8). A seat is held by a ticket that is issued, checked
// in, or held with its hold still running: an expired hold counts for
// nothing, so no sweep is needed to stop it counting.
//
//   seatsHeld(q, ws, gatheringId)        seats taken in the event
//   typeHeld(q, ws, typeId)              tickets of one type
//   typeUnits(q, ws, typeId)             units of one type taken: a type's
//                                        quantity counts units (a table of 8
//                                        is one), never seats. A table with
//                                        any seat still held counts whole.
//   canSell(q, ws, { gathering, shift, type, units, now })
//       throws 409 in plain words when the event's capacity, the type's
//       quantity or its sales window would be broken; 400 past
//       max_per_order. paid: the order is a paid one (money.js), so a
//       priced type may be sold. Run inside the write: runAction holds the campaign's
//       lock, so two buyers of the last seat are one after the other.
import { httpError } from '../../actions/util.js';
import { W } from './words.js';

export const HOLDING = `(t.status in ('issued', 'checked_in') or (t.status = 'held' and t.held_until > now()))`;

export const seatsHeld = async (q, ws, gatheringId) => Number((await q.query(
  `select count(*)::int as n from tickets t where t.workspace_id = $1 and t.gathering_id = $2 and ${HOLDING}`, [ws, gatheringId],
)).rows[0].n);

export const typeHeld = async (q, ws, typeId) => Number((await q.query(
  `select count(*)::int as n from tickets t where t.workspace_id = $1 and t.type_id = $2 and ${HOLDING}`, [ws, typeId],
)).rows[0].n);

// Units of a type (y) taken, for a select over ticket_types y.
export const UNITS_SQL = `(select coalesce(sum(ceil(x.n::numeric / greatest(y.seats_per, 1))), 0)::int from (
    select count(*) as n from tickets t where t.type_id = y.id and ${HOLDING} group by t.order_id) x)`;
export const typeUnits = async (q, ws, typeId) => Number((await q.query(
  `select ${UNITS_SQL} as n from ticket_types y where y.id = $2 and y.workspace_id = $1`, [ws, typeId],
)).rows[0]?.n || 0);

const ms = (v) => (v == null ? null : new Date(v).getTime());

export const canSell = async (q, ws, { gathering, shift, type, units, now = new Date(), desk = false, paid = false }) => {
  if (gathering.cancelled_at) throw httpError(409, W.cancelled);
  const t = now.getTime();
  if (ms(shift.ends_at || shift.starts_at) < t) throw httpError(409, W.over);
  if (type.stopped_at) throw httpError(409, W.typeStopped);
  // A priced type sells only on the paid path (money.js), behind its switch.
  if (type.price_cents > 0 && !paid) throw httpError(409, W.paidNotOn);
  if (!desk) {
    if (type.sales_start_at && ms(type.sales_start_at) > t) throw httpError(409, W.notYet);
    const end = type.sales_end_at ? ms(type.sales_end_at) : ms(shift.starts_at);
    if (end <= t) throw httpError(409, W.salesOver);
    if (units > type.max_per_order) throw httpError(400, W.maxPerOrder(type.max_per_order));
  }
  const seats = units * (type.seats_per || 1);
  if (type.quantity != null && (await typeUnits(q, ws, type.id)) + units > type.quantity) throw httpError(409, W.soldOut);
  if (shift.capacity && (await seatsHeld(q, ws, gathering.id)) + seats > shift.capacity) throw httpError(409, W.full);
  return seats;
};
