// Reading an event and issuing its tickets: the one way a ticket is made,
// whether the website's RSVP, the desk's "Add a guest" or a shift's
// bookings turned into tickets (EVENTS spec 4.2, 4.4, 4.7).
//
//   gatheringOf(q, ws, id)        a live event with its shift's fields
//   gatheringOfShift(q, ws, shiftId)  the live event a shift is, or null
//   rsvpType(q, ws, gatheringId)  the free type a website RSVP books
//   issueOrder(tx, ctx, emit, {...})  one order and its tickets
//
// A guest named by whoever books (attendee_name, _email, _phone) is never
// matched to a person or made into one: they become a person only when
// they act themselves, or when the desk chooses to. The log never carries
// a code, a code's hash, a short code or a guest's contact details.
import { newId } from '../../lib/events.js';
import { orderCode, seatCode, calCode, hashToken, freeShortCode } from './codes.js';
import { httpError } from '../../actions/util.js';
import { W } from './words.js';
import { canSell } from './capacity.js';
import { queueForget } from './forget.js';
import { ticketMoney } from './sums.js';
import { claimTable } from './seating.js';

export const GATHERING_COLS = `g.id, g.shift_id, g.type, g.mode, g.slug, g.summary, g.description, g.image_id, g.online_url,
  g.address_after_booking, g.max_guests, g.ask_needs, g.needs_keep_days, g.guests_due_at, g.published_at,
  g.cancelled_at, g.cancel_note, g.closed_at, g.created_at, g.slate,
  g.seating, g.waitlist, g.offer_hours, g.text_reminders, g.followed_up_at,
  s.title, s.starts_at, s.ends_at, s.location, s.capacity, s.public, s.kind, s.place_id, s.deleted_at as shift_deleted_at`;

export const gatheringOf = async (q, ws, id) => (await q.query(
  `select ${GATHERING_COLS} from gatherings g join shifts s on s.id = g.shift_id
    where g.id = $1 and g.workspace_id = $2 and g.deleted_at is null`, [id, ws],
)).rows[0] || null;

export const gatheringOfShift = async (q, ws, shiftId) => (await q.query(
  `select ${GATHERING_COLS} from gatherings g join shifts s on s.id = g.shift_id
    where g.shift_id = $1 and g.workspace_id = $2 and g.deleted_at is null`, [shiftId, ws],
)).rows[0] || null;

export const rsvpType = async (q, ws, gatheringId) => (await q.query(
  `select * from ticket_types where workspace_id = $1 and gathering_id = $2 and stopped_at is null and not walk_in and price_cents = 0
    order by sort, created_at, id limit 1`, [ws, gatheringId],
)).rows[0] || null;

// An extra's quantity against what live orders already took.
export const ADDON_TAKEN = `(select coalesce(sum(x.qty), 0)::int from ticket_order_addons x join ticket_orders xo on xo.id = x.order_id
    where x.addon_id = a.id and (xo.status in ('paid', 'free', 'partly_refunded') or (xo.status = 'held' and xo.held_until > now())))`;
export const addonRoom = async (q, ws, addon, qty) => {
  if (addon.stopped_at) throw httpError(409, W.addonGone);
  if (addon.quantity == null) return;
  const taken = Number((await q.query(`select ${ADDON_TAKEN} as n from ticket_addons a where a.id = $1 and a.workspace_id = $2`, [addon.id, ws])).rows[0]?.n || 0);
  if (taken + qty > addon.quantity) throw httpError(409, W.addonSoldOut);
};

const clean = (s, max) => {
  const v = String(s ?? '').trim().replace(/\s+/g, ' ');
  return v ? v.slice(0, max) : null;
};

// gathering: from gatheringOf. type: a ticket_types row. units: how many of
// the type (a table of 8 is one unit of eight seats). Or lines: [{ type,
// units }] for an order of several types (the website's order form).
// buyer: a person's id or null; the first seat is theirs (unless buyerSeat
// is false). attendees: the other seats' names, as typed, in order; seats
// past them are unnamed ("Guest of <buyer>"). needs: the buyer's seat's,
// when the event asks. assignmentId: the shift booking this order is made
// from.
// money (Part C, paid tickets; money.js): { status: 'held' | 'paid', method,
// holdUntil, paidOn } — each ticket keeps its type's price and fair value at
// this moment, the order its total, fair-value part and contribution; held
// tickets count for the room until holdUntil.
// → { order_id, code, tickets: [{ id, short_code, code, person_id }], total_cents, fmv_cents, contribution_cents }
export const issueOrder = async (tx, ctx, emit, {
  gathering, type = null, units = 1, lines = null, buyer = null, buyerSeat = true, attendees = [], needs = null,
  source = 'desk', siteActionId = null, clientKey = null, assignmentId = null, check = true, desk = false, money = null,
  addons = [], promo = null, members = false,
}) => {
  const ws = ctx.workspaceId;
  const priced = { promo, members, addons };
  const want = ticketMoney((lines || [{ type, units }]).filter((l) => l.units > 0), priced).lines;
  const orderId = newId();
  const code = orderCode();
  const full = ticketMoney(want, priced);
  const sum = money ? full : { total: 0, fmv: 0, contribution: 0 };
  if (!money && check && full.total > 0) throw httpError(409, W.paidNotOn);
  // A priced kind brought to 0 by a code or a member price of 0 (spec D.3):
  // the free path, which the caller reaches only with paid tickets on.
  const zeroed = !money && Boolean(promo || members) && full.total === 0;
  const status = money ? money.status : 'free';
  const seatStatus = money?.status === 'held' ? 'held' : 'issued';
  const holdUntil = money?.status === 'held' ? money.holdUntil : null;
  await tx.query(
    `insert into ticket_orders (id, workspace_id, gathering_id, person_id, code_hash, status, total_cents, method, source, site_action_id, client_key, created_by,
                                fmv_cents, contribution_cents, held_until, paid_on, promo_id, cal_hash)
     values ($1, $2, $3, $4, $5, $10, $11, $12, $6, $7, $8, $9, $13, $14, $15, $16, $17, $18)`,
    [orderId, ws, gathering.id, buyer, hashToken(code), source, siteActionId, clientKey, ctx.user?.id || null,
      status, sum.total, money ? money.method : 'free', money ? sum.fmv : null, money ? sum.contribution : null, holdUntil, money?.paidOn || null,
      promo?.id || null, hashToken(calCode(code))],
  );
  // The extras taken with the places (parking, an extra dinner): checked
  // against what's left, kept at their price now.
  for (const a of full.addons) {
    if (!a.qty) continue;
    if (check) await addonRoom(tx, ws, a.addon, a.qty);
    const aid = newId();
    await tx.query(
      `insert into ticket_order_addons (id, workspace_id, order_id, addon_id, gathering_id, qty, price_cents, fmv_cents) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [aid, ws, orderId, a.addon.id, gathering.id, a.qty, money ? a.unit : 0, money ? a.ufmv : 0],
    );
  }
  const taken = new Set();
  const out = [];
  const named = attendees.slice();
  let first = true;
  for (const line of want) {
    // Each line is checked with the seats before it already held (they are
    // in this same write), so an order can't pass the room line by line.
    const seats = check
      ? await canSell(tx, ws, { gathering, shift: gathering, type: line.type, units: line.units, desk, paid: Boolean(money) || zeroed })
      : line.units * (line.type.seats_per || 1);
    const price = money ? line.unit : 0;
    const fair = money ? line.ufmv : null;
    // A table or sponsorship takes a free table of its size when seating is
    // on (seating.js): one per unit, or the kind is sold out.
    const per = Math.max(1, line.type.seats_per || 1);
    const seated = gathering.seating && per > 1 && check;
    let tableId = null;
    for (let i = 0; i < seats; i += 1) {
      if (seated && i % per === 0) tableId = await claimTable(tx, ws, gathering.id, per);
      const id = newId();
      const own = first && buyer && buyerSeat;
      const guest = own ? null : named.shift() || null;
      const short = await freeShortCode(tx, ws, gathering.id, taken);
      const tcode = seatCode(code, id);
      const tNeeds = gathering.ask_needs ? clean(own || (first && !buyer) ? needs : guest?.needs, 300) : null;
      await tx.query(
        `insert into tickets (id, workspace_id, order_id, gathering_id, type_id, person_id, assignment_id,
                              attendee_name, attendee_email, attendee_phone, needs, price_cents, short_code, code_hash, status, fmv_cents, held_until, table_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $14, $12, $13, $15, $16, $17, $18)`,
        [id, ws, orderId, gathering.id, line.type.id, own ? buyer : null, own ? assignmentId : null,
          clean(guest?.name, 200), clean(guest?.email, 320)?.toLowerCase() || null, clean(guest?.phone, 40), tNeeds, short, hashToken(tcode),
          price, seatStatus, fair, holdUntil, tableId],
      );
      emit('ticket', id, 'create', {
        order_id: orderId, gathering_id: gathering.id, type_id: line.type.id,
        ...(own ? { person_id: buyer } : {}), ...(own && assignmentId ? { assignment_id: assignmentId } : {}),
        ...(guest?.name ? { named: true } : {}), ...(tNeeds ? { needs: true } : {}), ...(tableId ? { table_id: tableId } : {}),
      });
      out.push({ id, short_code: short, code: tcode, person_id: own ? buyer : null });
      first = false;
    }
  }
  // A need taken is a need with an end date (forget.js), published or not.
  if (gathering.ask_needs && out.length && (await tx.query(
    'select 1 from tickets where order_id = $1 and needs is not null limit 1', [orderId],
  )).rows[0]) await queueForget(tx, ws, gathering);
  emit('ticket_order', orderId, 'create', {
    gathering_id: gathering.id, person_id: buyer, source, status, tickets: out.length, type_id: want[0]?.type.id || null,
    ...(money ? { total_cents: sum.total, fmv_cents: sum.fmv, contribution_cents: sum.contribution, method: money.method } : {}),
    ...(promo ? { promo_id: promo.id } : {}), ...(full.addons.some((a) => a.qty) ? { addons: full.addons.filter((a) => a.qty).map((a) => ({ addon_id: a.addon.id, qty: a.qty })) } : {}),
    ...(want.length > 1 ? { types: want.map((l) => ({ type_id: l.type.id, units: l.units })) } : {}),
    ...(siteActionId ? { site_action_id: siteActionId } : {}),
  });
  return { order_id: orderId, code, tickets: out, total_cents: sum.total, fmv_cents: sum.fmv, contribution_cents: sum.contribution };
};
