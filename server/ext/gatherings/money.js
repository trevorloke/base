// Paid tickets (EVENTS spec 4.5, Part C). Off unless Events are on AND paid
// tickets are on (settings.ticketsPaid, switch.js), which needs the
// financial agent's confirmed declaration first. [Financial agent / lawyer
// to confirm the treatment throughout: spec section 8.]
//
//   sums.js            the maths (re-exported here): per ticket, the part
//                      above fair market value is a contribution
//   orderCheckout(tx, ctx, emit, {...})
//       inside the website form's write: the order made with its seats held,
//       then the Stripe checkout kept (payments/checkout.js prepareCheckout,
//       kind 'ticket': the declaration and the limit about the contribution
//       part only), the hold set to Stripe's expiry + 10 minutes, and one
//       gathering.releaseHold job queued for then. Stripe is asked once the
//       write is done (openCheckout), as for a gift.
//   rehold(tx, ctx, say, orderId, expiresAt)
//       a retry made Stripe's page afresh (payments/checkout.js
//       retryCheckout): the seats held again until the new expiry + 10
//       minutes — or "Those tickets are sold out" when they've gone.
//   releaseHolds(tx, emit, ws, orderId, { why, expiredOnly })
//       held seats let go (the page expired; the hold ran out)
//   landTicket(tx, emit, ws, co, plan, helpers)
//       the webhook's ticket branch (payments/apply.js paidOnce). Changes
//       tickets only where they are held or released and the order only
//       where it is held or released, and writes nothing for an order
//       already paid — a delivery Stripe repeats lands once even if
//       paidOnce's own check were passed. What Stripe collected equal to
//       the order's total: under the limit, the contribution part (if any)
//       is a gift on the event's slate (apply.js giftFor's ticket branch;
//       none at 0); over it, no gift, the seats let go and the whole
//       payment refunded (D2, the over-limit refund). Different from the
//       total: tickets issued, no gift, the order flagged for the
//       treasurer ("Ticket payment doesn't match the order"). A late
//       payment on seats let go: issued again if there is still room, else
//       refunded (refund_reason 'sold_out').
//   unbookTickets / flagOrder   a refund or a dispute on the order's payment
//   askRefund(tx, emit, ws, paymentId, reason)   a refund the job will make
//                      (payments/refunds.js settleRefund): Stripe is only
//                      ever called from the job, never inside a write.
//   paidActions        ticket.order.refund, ticket.order.record (the
//                      treasurer or a manager, who see money)
//
// The ticket email goes out when the payment lands (the seats issued), never
// while they are only held.
import { z } from 'zod';
import { DEFAULT_SLATE } from '@base-win/shared/canvass';
import { httpError } from '../../actions/util.js';
import { enqueueJob } from '../../lib/jobs.js';
import { logGift, voidGift, campaignDay } from '../../lib/gifts.js';
import { prepareCheckout } from '../payments/checkout.js';
import { tzOf, overWhenLanding } from '../payments/limits.js';
import { seesMoney } from '../calendar/content.js';
import { ticketMoney, seatPrice, seatFmv, contributionPer, dollars } from './sums.js';
import { canSell, seatsHeld } from './capacity.js';
import { issueOrder, gatheringOf, addonRoom } from './issue.js';
import { claimTable } from './seating.js';
import { queueTicketEmail } from './email.js';
import { isOn, mustBeOn, mustBePaid } from './switch.js';
import { W } from './words.js';

export { ticketMoney, seatPrice, seatFmv, contributionPer, dollars };
export const HOLD_JOB = 'gathering.releaseHold';
// A hold outlasts Stripe's page by this much, so a payment made in its last
// minute still finds its seats.
export const HOLD_EXTRA_S = 10 * 60;
// Stripe's page lives 35 minutes (payments/checkout.js CHECKOUT_MINUTES).
const PAGE_S = 35 * 60;
export const REFUND_REASONS = ['desk', 'sold_out', 'event_cancelled', 'duplicate'];

const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };

export const queueHoldRelease = (tx, ws, orderId, until) => enqueueJob(tx, {
  workspaceId: ws, kind: HOLD_JOB, runAt: until.toISOString(), payload: { order_id: orderId }, key: `${HOLD_JOB}:${orderId}:${until.toISOString()}`,
});

const setHold = async (tx, ws, orderId, until) => {
  await tx.query(`update tickets set held_until = $3, updated_at = now() where order_id = $1 and workspace_id = $2 and status = 'held'`, [orderId, ws, until.toISOString()]);
  await tx.query(`update ticket_orders set held_until = $3, updated_at = now() where id = $1 and workspace_id = $2`, [orderId, ws, until.toISOString()]);
  await queueHoldRelease(tx, ws, orderId, until);
};

// ── The website's paid order ──
// ws: the workspace row (id, name); g: gatheringOf; lines: [{ type, units }];
// personId: the buyer (matched by email only: people.js strong).
export const orderCheckout = async (tx, ctx, emit, {
  g, lines, personId, needs = null, declaration = null, email, successUrl, cancelUrl, base, siteActionId = null, locale = 'auto',
  addons = [], promo = null, members = false,
}) => {
  const ws = ctx.workspaceId;
  const sum = ticketMoney(lines, { addons, promo, members });
  const order = await issueOrder(tx, ctx, emit, {
    gathering: g, lines, buyer: personId, needs, source: 'website', siteActionId, addons, promo, members,
    money: { status: 'held', method: 'card', holdUntil: new Date(Date.now() + (PAGE_S + HOLD_EXTRA_S) * 1000).toISOString() },
  });
  const co = await prepareCheckout(tx, ctx, {
    personId, kind: 'ticket', lineItems: sum.items, contributionCents: order.contribution_cents, slate: g.slate || DEFAULT_SLATE,
    declaration, successUrl, cancelUrl, email, gatheringId: g.id, orderId: order.order_id, locale,
    metadata: { site_base: base, gathering_id: g.id, ...(siteActionId ? { site_action_id: siteActionId } : {}) },
  }, emit);
  await tx.query('update ticket_orders set checkout_id = $3 where id = $1 and workspace_id = $2', [order.order_id, ws, co.id]);
  await setHold(tx, ws, order.order_id, new Date((co.expiresAt + HOLD_EXTRA_S) * 1000));
  return { checkoutId: co.id, orderId: order.order_id, total_cents: order.total_cents, contribution_cents: order.contribution_cents };
};

// A waiting list's offer of paid places, claimed (waitlist.js): the places
// already held for them go to payment as they are — the order's own prices,
// kept when it was offered — the hold running with Stripe's page.
export const claimCheckout = async (tx, ctx, emit, { order, g, personId, declaration = null, email, successUrl, cancelUrl, base, locale = 'auto' }) => {
  const ws = ctx.workspaceId;
  const items = (await tx.query(
    `select t.type_id, y.name, t.price_cents as unit_cents, count(*)::int as quantity from tickets t join ticket_types y on y.id = t.type_id
      where t.order_id = $1 and t.workspace_id = $2 and t.status = 'held' and t.price_cents > 0 group by t.type_id, y.name, t.price_cents order by y.name`,
    [order.id, ws],
  )).rows;
  const co = await prepareCheckout(tx, ctx, {
    personId, kind: 'ticket', lineItems: items, contributionCents: Number(order.contribution_cents) || 0, slate: g.slate || DEFAULT_SLATE,
    declaration, successUrl, cancelUrl, email, gatheringId: g.id, orderId: order.id, locale,
    metadata: { site_base: base, gathering_id: g.id, waitlist: true },
  }, emit);
  await tx.query('update ticket_orders set checkout_id = $3 where id = $1 and workspace_id = $2', [order.id, ws, co.id]);
  await setHold(tx, ws, order.id, new Date((co.expiresAt + HOLD_EXTRA_S) * 1000));
  return { checkoutId: co.id };
};

// Room for an order's seats that no longer hold any (let go, or their hold
// ran out), as a new order would need it: each kind's own window and
// quantity, the event's capacity once for all of them together, a free
// table for each unit of a seated kind (taken here, the places' old table
// let go), and the order's extras. desk: no sales window (a payment that
// already landed). Throws 409 "sold out" or "full" in plain words.
const roomFor = async (tx, ws, g, o, { desk = false } = {}) => {
  const lapsed = `(t.status = 'released' or (t.status = 'held' and t.held_until <= now()))`;
  const need = (await tx.query(
    `select t.type_id, count(*)::int as n from tickets t
      where t.order_id = $1 and t.workspace_id = $2 and ${lapsed}
      group by t.type_id order by t.type_id`, [o.id, ws],
  )).rows;
  if (!need.length) return;
  let seats = 0;
  const kinds = [];
  for (const r of need) {
    const type = (await tx.query('select * from ticket_types where id = $1 and workspace_id = $2', [r.type_id, ws])).rows[0];
    const units = Math.ceil(r.n / Math.max(1, type.seats_per || 1));
    // The kind on its own; the event's capacity below, for every kind at once.
    await canSell(tx, ws, { gathering: g, shift: { ...g, capacity: null }, type, units, desk, paid: true });
    seats += r.n;
    kinds.push(type);
  }
  if (g.capacity && (await seatsHeld(tx, ws, g.id)) + seats > g.capacity) throw httpError(409, W.full);
  // The order's extras, when the order itself no longer counts for them.
  const live = o.status !== 'released' && !(o.status === 'held' && o.held_until && new Date(o.held_until) <= new Date());
  if (!live) {
    const extras = (await tx.query(
      `select a.*, x.qty from ticket_order_addons x join ticket_addons a on a.id = x.addon_id where x.order_id = $1 and x.workspace_id = $2 and x.qty > 0`, [o.id, ws],
    )).rows;
    for (const a of extras) await addonRoom(tx, ws, { ...a, stopped_at: null }, Number(a.qty));
  }
  // Its old table may have gone to someone else meanwhile: a free one again.
  await tx.query(`update tickets t set table_id = null, updated_at = now() where t.order_id = $1 and t.workspace_id = $2 and ${lapsed} and t.table_id is not null`, [o.id, ws]);
  if (!g.seating) return;
  const taken = [];
  for (const type of kinds) {
    const per = Math.max(1, type.seats_per || 1);
    if (per <= 1) continue;
    const ids = (await tx.query(
      `select t.id from tickets t where t.order_id = $1 and t.workspace_id = $2 and t.type_id = $3 and ${lapsed} order by t.created_at, t.id`, [o.id, ws, type.id],
    )).rows.map((x) => x.id);
    for (let i = 0; i < ids.length; i += per) {
      const tableId = await claimTable(tx, ws, g.id, per, { not: taken });
      taken.push(tableId);
      await tx.query('update tickets set table_id = $3, updated_at = now() where workspace_id = $1 and id = any($2::uuid[])', [ws, ids.slice(i, i + per), tableId]);
    }
  }
};

export const rehold = async (tx, ctx, say, orderId, expiresAt) => {
  const ws = ctx.workspaceId;
  const o = (await tx.query('select * from ticket_orders where id = $1 and workspace_id = $2 for update', [orderId, ws])).rows[0];
  if (!o || !['held', 'released'].includes(o.status)) throw Object.assign(httpError(409, W.soldOut), { field: 'sold_out' });
  const g = await gatheringOf(tx, ws, o.gathering_id);
  if (!g) throw Object.assign(httpError(409, W.soldOut), { field: 'sold_out' });
  try {
    await roomFor(tx, ws, g, o);
  } catch (e) {
    if (e.status === 409 || e.status === 400) throw Object.assign(httpError(409, e.message === W.full ? W.soldOut : e.message), { field: 'sold_out' });
    throw e;
  }
  const until = new Date((Number(expiresAt) + HOLD_EXTRA_S) * 1000);
  await tx.query(
    `update tickets set status = 'held', held_until = $3, updated_at = now() where order_id = $1 and workspace_id = $2 and status in ('held', 'released')`,
    [o.id, ws, until.toISOString()],
  );
  await tx.query(`update ticket_orders set status = 'held', held_until = $3, updated_at = now() where id = $1 and workspace_id = $2`, [o.id, ws, until.toISOString()]);
  await queueHoldRelease(tx, ws, o.id, until);
  say?.('ticket_order', o.id, 'update', { status: 'held', held_again: true });
};

// → how many seats were let go.
export const releaseHolds = async (tx, emit, ws, orderId, { why = null, expiredOnly = false } = {}) => {
  const gone = (await tx.query(
    `update tickets set status = 'released', table_id = null, updated_at = now() where order_id = $1 and workspace_id = $2 and status = 'held'
        ${expiredOnly ? 'and held_until <= now()' : ''} returning id`, [orderId, ws],
  )).rows;
  if (!gone.length) return 0;
  const o = (await tx.query(
    `update ticket_orders set status = 'released', updated_at = now() where id = $1 and workspace_id = $2 and status = 'held'
        and not exists (select 1 from tickets t where t.order_id = $1 and t.status = 'held') returning id`, [orderId, ws],
  )).rows[0];
  emit('ticket_order', orderId, 'update', { ...(o ? { status: 'released' } : {}), released: gone.length, ...(why ? { why } : {}) });
  return gone.length;
};

// The job: at the hold's end, its still-held seats are let go. Nothing while
// Events are off (an expired hold counts for nothing anyway).
export const releaseHoldJob = async (db, job) => {
  const ws = job.workspace_id;
  const id = job.payload?.order_id;
  if (!id || !(await isOn(db, ws))) return;
  const { runAction } = await import('../../lib/events.js');
  await runAction(db, { workspaceId: ws, actorId: null, action: HOLD_JOB }, async (tx, emit) => {
    await releaseHolds(tx, emit, ws, id, { why: 'hold ended', expiredOnly: true });
  });
};

export const flagOrder = async (tx, emit, ws, orderId, flag) => {
  const r = (await tx.query(
    'update ticket_orders set flag = $3, updated_at = now() where id = $1 and workspace_id = $2 and flag is distinct from $3 returning id', [orderId, ws, flag],
  )).rows[0];
  if (r) emit('ticket_order', orderId, 'update', { flag });
};

// A full refund: the order's tickets refunded (their seats free again); a
// lost dispute: cancelled. Seats already let go stay as they are.
export const unbookTickets = async (tx, emit, ws, orderId, to = 'refunded') => {
  const from = to === 'refunded' ? ['issued', 'held', 'cancelled'] : ['issued', 'held'];
  const gone = (await tx.query(
    `update tickets set status = $3, held_until = null, updated_at = now() where order_id = $1 and workspace_id = $2 and status = any($4::text[]) returning id`,
    [orderId, ws, to, from],
  )).rows;
  const o = (await tx.query(
    `update ticket_orders set status = $3, updated_at = now() where id = $1 and workspace_id = $2 and status in ('paid', 'held', 'partly_refunded') returning id`,
    [orderId, ws, to === 'refunded' ? 'refunded' : 'cancelled'],
  )).rows[0];
  if (gone.length || o) emit('ticket_order', orderId, 'update', { ...(o ? { status: to === 'refunded' ? 'refunded' : 'cancelled' } : {}), tickets: gone.length });
};

// ── The webhook's ticket branch ──
// helpers: payments/apply.js's own (insertPayment, giftFor, donorOf,
// REFUND_JOB), passed in so neither module loads the other at start.
export const landTicket = async (tx, emit, ws, co, { amount, paidAt, refs }, { insertPayment, giftFor, donorOf, REFUND_JOB }) => {
  const date = campaignDay(paidAt, tzOf(ws));
  const o = co.order_id ? (await tx.query('select * from ticket_orders where id = $1 and workspace_id = $2 for update', [co.order_id, ws.id])).rows[0] : null;
  // Already paid: the same checkout again lands once. Another checkout for
  // the same order paid too (two claims at once): that second payment is
  // kept and refunded, the order as it is.
  let twice = false;
  if (o && ['paid', 'refunded', 'over_limit', 'partly_refunded', 'cancelled'].includes(o.status) && o.payment_id) {
    const first = (await tx.query('select checkout_id from stripe_payments where id = $1 and workspace_id = $2', [o.payment_id, ws.id])).rows[0];
    if (!first || !first.checkout_id || first.checkout_id === co.id) return { already: true };
    twice = true;
  }
  const donor = await donorOf(tx, ws.id, co.person_id);
  const slate = co.slate || DEFAULT_SLATE;
  const g = o ? await gatheringOf(tx, ws.id, o.gathering_id) : null;
  const base = {
    checkout_id: co.id, person_id: donor?.id || co.person_id, kind: 'ticket', cadence: 'once', slate, amount_cents: amount,
    paid_at: paidAt.toISOString(), paid_on: date, order_id: o?.id || null, contribution_cents: o ? Number(o.contribution_cents) || 0 : null, ...refs,
  };
  const out = { paymentId: null, giftId: null, status: null, refund: false, said: null };
  const refundAll = async (reason, said) => {
    out.paymentId = await insertPayment(tx, ws, { ...base, status: 'paid', refund_reason: reason });
    await enqueueJob(tx, { workspaceId: ws.id, kind: REFUND_JOB, payload: { payment_id: out.paymentId }, key: `${REFUND_JOB}:${out.paymentId}:${reason}` });
    out.status = reason;
    out.refund = true;
    out.said = said;
  };

  // Seats to issue: still held, or — paid late — taken again if there's room.
  let seatsOk = !twice && Boolean(o && g && ['held', 'released'].includes(o.status) && !g.cancelled_at);
  if (seatsOk) {
    try { await roomFor(tx, ws.id, g, o, { desk: true }); } catch (e) {
      if (e.status !== 409 && e.status !== 400) throw e;
      seatsOk = false;
    }
  }
  if (twice) {
    // The order stands on its first payment; this one goes back.
    await refundAll('duplicate', 'paid twice for one order: refunding this payment');
  } else if (!seatsOk) {
    await refundAll(g?.cancelled_at ? 'event_cancelled' : 'sold_out', 'paid after its tickets were let go: refunding');
    if (o) {
      await releaseHolds(tx, emit, ws.id, o.id, { why: 'paid too late' });
      await tx.query('update ticket_orders set payment_id = $3, updated_at = now() where id = $1 and workspace_id = $2', [o.id, ws.id, out.paymentId]);
    }
  } else {
    const total = Number(o.total_cents);
    const contribution = Number(o.contribution_cents) || 0;
    let flag = null;
    let issue = true;
    if (!donor) {
      out.paymentId = await insertPayment(tx, ws, { ...base, status: 'no_donor' });
      out.status = 'no_donor';
      out.said = 'no_donor';
    } else if (amount !== total) {
      // Never log the stored contribution against a different amount.
      out.paymentId = await insertPayment(tx, ws, { ...base, status: 'paid' });
      out.status = 'paid';
      flag = 'amount_differs';
      out.said = 'tickets issued: the amount differs from the order, flagged for the treasurer';
    } else if (contribution > 0 && (await overWhenLanding(tx, ws, donor.id, { date, slate, amountCents: contribution })).over) {
      // D2 [financial agent / lawyer to confirm]: the whole order refunded,
      // its seats let go now.
      out.paymentId = await insertPayment(tx, ws, { ...base, status: 'over_limit', over_limit: true });
      out.status = 'over_limit';
      out.refund = true;
      out.said = 'over_limit';
      issue = false;
      await enqueueJob(tx, { workspaceId: ws.id, kind: REFUND_JOB, payload: { payment_id: out.paymentId }, key: `${REFUND_JOB}:${out.paymentId}` });
      const let_go = (await tx.query(
        `update tickets set status = 'released', held_until = null, table_id = null, updated_at = now() where order_id = $1 and workspace_id = $2 and status in ('held', 'released') returning id`,
        [o.id, ws.id],
      )).rows.length;
      await tx.query(`update ticket_orders set status = 'over_limit', flag = 'over_limit', payment_id = $3, updated_at = now() where id = $1 and workspace_id = $2`, [o.id, ws.id, out.paymentId]);
      // released: the waiting list hears of the places freed (waitlist.js).
      emit('ticket_order', o.id, 'update', { status: 'over_limit', payment_id: out.paymentId, ...(let_go ? { released: let_go } : {}) });
    } else {
      out.paymentId = await insertPayment(tx, ws, { ...base, status: 'paid' });
      out.status = 'paid';
      if (contribution > 0) {
        const gift = await giftFor(tx, emit, ws, {
          donor, co, paymentId: out.paymentId, amount: contribution, date, cadence: 'once',
          ticket: { gathering_id: o.gathering_id, order_id: o.id, price_cents: total, fmv_cents: Number(o.fmv_cents) || 0, title: g.title },
        });
        out.giftId = gift.id;
        await tx.query('update stripe_payments set gift_id = $2 where id = $1', [out.paymentId, gift.id]);
      }
      out.said = out.giftId ? 'tickets issued, contribution recorded' : 'tickets issued';
    }
    if (issue) {
      const seats = (await tx.query(
        `update tickets set status = 'issued', held_until = null, updated_at = now() where order_id = $1 and workspace_id = $2 and status in ('held', 'released') returning id`,
        [o.id, ws.id],
      )).rows;
      await tx.query(
        `update ticket_orders set status = 'paid', payment_id = $3, gift_id = $4, flag = $5, held_until = null, updated_at = now()
          where id = $1 and workspace_id = $2 and status in ('held', 'released')`,
        [o.id, ws.id, out.paymentId, out.giftId, flag],
      );
      emit('ticket_order', o.id, 'update', { status: 'paid', payment_id: out.paymentId, gift_id: out.giftId, tickets: seats.length, ...(flag ? { flag } : {}) });
      const siteBase = parseJ(co.metadata, {})?.site_base;
      if (siteBase) await queueTicketEmail(tx, ws.id, o.id, { base: siteBase });
    }
  }
  emit('payment', out.paymentId, 'create', {
    checkout_id: co.id, person_id: base.person_id, gift_id: out.giftId, kind: 'ticket', cadence: 'once', slate, order_id: o?.id || null,
    amount_cents: amount, contribution_cents: base.contribution_cents, paid_on: date, status: ['sold_out', 'event_cancelled', 'duplicate'].includes(out.status) ? 'paid' : out.status,
    ...(out.status === 'over_limit' ? { reason: 'over this year’s contribution limit: refunding' } : {}),
    ...(out.refund && out.status !== 'over_limit' ? { refund_reason: out.status } : {}),
    stripe: { session_id: refs.session_id || null, payment_intent: refs.payment_intent || null },
  });
  return out;
};

// A refund the job will make (payments/refunds.js settleRefund): marked in
// this write, Stripe called after it. → 'asked' | 'already' | null (no card
// payment that can be refunded).
export const askRefund = async (tx, emit, ws, paymentId, reason) => {
  const p = (await tx.query('select * from stripe_payments where id = $1 and workspace_id = $2 for update', [paymentId, ws])).rows[0];
  if (!p) return null;
  // A ticket refund Stripe said no to for good may be asked for again: the
  // payment back to what it was, and the job queued under a new key.
  const again = p.status === 'refund_failed' && p.refund_reason && !p.over_limit;
  if (!again && (p.refund_reason || p.status === 'over_limit')) return 'already';
  if (!again && !['paid', 'partly_refunded', 'no_donor'].includes(p.status)) return null;
  const status = again ? (Number(p.refunded_cents) > 0 ? 'partly_refunded' : 'paid') : p.status;
  await tx.query(
    `update stripe_payments set refund_reason = $3, status = $4, refund_error = null, acknowledged_at = null, updated_at = now() where id = $1 and workspace_id = $2`,
    [p.id, ws, reason, status],
  );
  const { REFUND_JOB } = await import('../payments/apply.js');
  const key = `${REFUND_JOB}:${p.id}:${reason}${again ? `:again:${Date.now()}` : ''}`;
  await enqueueJob(tx, { workspaceId: ws, kind: REFUND_JOB, payload: { payment_id: p.id }, key });
  emit('payment', p.id, 'update', { refund_reason: reason, ...(again ? { status, again: true } : {}) });
  return 'asked';
};

// A paid order taken by the desk (cheque, e-transfer, cash), refunded or
// called off: the money goes back by hand, the gift leaves the books.
const unbookDesk = async (tx, emit, workspace, o) => {
  if (o.gift_id) {
    const live = (await tx.query('select 1 from gifts where id = $1 and workspace_id = $2 and deleted_at is null', [o.gift_id, workspace.id])).rows[0];
    if (live) await voidGift(tx, workspace, o.gift_id, emit);
  }
  await unbookTickets(tx, emit, workspace.id, o.id, 'refunded');
};

// Every paid order of an event that is called off with "Refund everyone"
// (actions.js gathering.cancel): card payments refunded by the job, the
// desk's taken back in the books. → how many orders.
export const refundEveryone = async (tx, emit, workspace, gatheringId) => {
  const orders = (await tx.query(
    `select * from ticket_orders where workspace_id = $1 and gathering_id = $2 and status in ('paid', 'partly_refunded')`, [workspace.id, gatheringId],
  )).rows;
  let n = 0;
  for (const o of orders) {
    if (o.payment_id) {
      if ((await askRefund(tx, emit, workspace.id, o.payment_id, 'event_cancelled')) === 'asked') n += 1;
    } else if (o.method !== 'card' && o.method !== 'free') {
      await unbookDesk(tx, emit, workspace, o);
      n += 1;
    }
  }
  return n;
};

const mustSeeMoney = (ctx) => { if (!seesMoney(ctx.role, ctx.perms)) throw httpError(403, W.moneyOnly); };
const MONEY_DESK = ['manager', 'treasurer'];
const workspaceRow = async (tx, ctx) => {
  const ws = (await tx.query('select id, name, jurisdiction, settings from workspaces where id = $1', [ctx.workspaceId])).rows[0];
  return { ...ws, settings: parseJ(ws.settings, {}) };
};

export const paidActions = {
  // "Refund this order": a card payment refunded through Stripe by the job;
  // one the desk took is taken back in the books (the money goes back by hand).
  'ticket.order.refund': {
    roles: MONEY_DESK,
    area: 'money',
    input: z.object({ order_id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      // Events on is enough: the paid switch gates new sales, never a
      // refund of money already taken.
      await mustBeOn(tx, ws);
      mustSeeMoney(ctx);
      const o = (await tx.query('select * from ticket_orders where id = $1 and workspace_id = $2 for update', [input.order_id, ws])).rows[0];
      if (!o) throw httpError(404, 'order not found');
      if (o.payment_id) {
        const asked = await askRefund(tx, emit, ws, o.payment_id, 'desk');
        if (asked === 'already') throw httpError(409, W.refundAsked);
        if (!asked) throw httpError(409, W.noPayment);
        return { order_id: o.id, refund: 'asked' };
      }
      if (!['paid', 'partly_refunded'].includes(o.status) || o.method === 'card' || o.method === 'free') throw httpError(409, W.noPayment);
      await unbookDesk(tx, emit, await workspaceRow(tx, ctx), o);
      return { order_id: o.id, refund: 'recorded' };
    },
    after: async (db, ctx, result) => { const { runJobsSoon } = await import('../../lib/jobs.js'); runJobsSoon(); return { result }; },
  },

  // "Record a payment taken elsewhere": a cheque, e-transfer or cash at the
  // door or the office, for tickets for someone on file. The contribution
  // part goes through the one gift path (logGift: over the limit is flagged
  // for the treasurer, never refused) on the event's slate, dated the day it
  // was paid. Cash only when there is no contribution part [financial agent
  // / lawyer to confirm: spec question 9].
  'ticket.order.record': {
    roles: MONEY_DESK,
    area: 'money',
    input: z.object({
      gathering_id: z.uuid(),
      person_id: z.uuid(),
      lines: z.array(z.object({ type_id: z.uuid(), units: z.number().int().min(1).max(100) })).min(1).max(10),
      method: z.enum(['cheque', 'etransfer', 'cash']),
      paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      client_key: z.string().max(64).nullish(),
      send_places: z.boolean().default(false),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBePaid(tx, ws);
      mustSeeMoney(ctx);
      if (input.client_key) {
        const had = (await tx.query('select id from ticket_orders where workspace_id = $1 and client_key = $2', [ws, input.client_key])).rows[0];
        if (had) return { order_id: had.id, duplicate: true };
      }
      const g = await gatheringOf(tx, ws, input.gathering_id);
      if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
      const person = (await tx.query('select id from persons where id = $1 and workspace_id = $2 and deleted_at is null', [input.person_id, ws])).rows[0];
      if (!person) throw Object.assign(httpError(400, W.needsPerson), { field: 'person_id' });
      const workspace = await workspaceRow(tx, ctx);
      if (input.paid_on > campaignDay(new Date(), tzOf(workspace))) throw Object.assign(httpError(400, W.paidOnFuture), { field: 'paid_on' });
      const types = (await tx.query('select * from ticket_types where workspace_id = $1 and gathering_id = $2 and id = any($3::uuid[])',
        [ws, g.id, input.lines.map((l) => l.type_id)])).rows;
      const lines = input.lines.map((l) => {
        const type = types.find((t) => t.id === l.type_id);
        if (!type || type.walk_in) throw httpError(404, 'ticket type not found');
        if (seatPrice(type) > 0 && type.fmv_cents == null) throw Object.assign(httpError(409, W.fmvFirst), { field: 'lines' });
        return { type, units: l.units };
      });
      const sum = ticketMoney(lines);
      if (sum.total <= 0) throw Object.assign(httpError(400, 'Pick a paid kind of ticket — free ones are added as guests'), { field: 'lines' });
      if (input.method === 'cash' && sum.contribution > 0) throw Object.assign(httpError(409, W.cashOnlyNoGift), { field: 'method' });
      const made = await issueOrder(tx, ctx, emit, {
        gathering: g, lines, buyer: person.id, source: 'desk', clientKey: input.client_key || null, desk: true,
        money: { status: 'paid', method: input.method, paidOn: input.paid_on },
      });
      let giftId = null;
      if (made.contribution_cents > 0) {
        const { gift } = await logGift(tx, workspace, {
          person_id: person.id, amount_cents: made.contribution_cents, date: input.paid_on, method: input.method, cadence: 'one-time',
          slate: g.slate || DEFAULT_SLATE, note: `Event tickets — ${String(g.title).slice(0, 120)}`, source: 'desk',
        }, emit);
        giftId = gift.id;
        await tx.query(`update gifts set attrs = coalesce(attrs, '{}'::jsonb) || $3::jsonb where id = $1 and workspace_id = $2`, [gift.id, ws, JSON.stringify({
          source: 'ticket', gathering_id: g.id, order_id: made.order_id, price_cents: made.total_cents, fmv_cents: made.fmv_cents, method: input.method,
        })]);
        await tx.query('update ticket_orders set gift_id = $3 where id = $1 and workspace_id = $2', [made.order_id, ws, gift.id]);
        emit('ticket_order', made.order_id, 'update', { gift_id: gift.id });
      }
      if (!g.slate) await tx.query('update gatherings set slate = $3 where id = $1 and workspace_id = $2 and slate is null', [g.id, ws, DEFAULT_SLATE]);
      // "Email them their places": the buyer's QR codes and order page, as a card buyer gets.
      let sent = null;
      if (input.send_places) {
        const { sendPlaces } = await import('./actions.js');
        sent = await sendPlaces(tx, ws, made.order_id, emit);
      }
      return { order_id: made.order_id, gift_id: giftId, total_cents: made.total_cents, contribution_cents: made.contribution_cents, tickets: made.tickets.length, emailed: Boolean(sent?.emailed), ...(sent && !sent.emailed ? { not_sent: sent.not_sent } : {}) };
    },
  },
};

// The money panel and contributions.csv (api.js): every paid order, as the
// financial agent needs it. Date, buyer, address, email, tickets, price,
// fair value, contribution, gift, receipt number, payment status, method,
// when the declaration was made. gift_cents is the contribution actually
// logged (none when the amount differed or no donor was matched);
// collected_cents what Stripe took for a card order.
export const contributionRows = async (q, ws, gatheringId) => (await q.query(
  `select o.id, o.created_at, o.paid_on, o.status, o.method, o.total_cents, o.fmv_cents, o.contribution_cents, o.gift_id, o.flag,
          p.name as buyer, p.email, p.address, p.city, p.postal,
          (select count(*)::int from tickets t where t.order_id = o.id) as tickets,
          sp.status as payment_status, sp.paid_on as card_paid_on, sp.refunded_cents, sp.refund_reason, sp.over_limit,
          sp.amount_cents as collected_cents,
          (select gf.amount_cents from gifts gf where gf.id = o.gift_id and gf.workspace_id = o.workspace_id and gf.deleted_at is null) as gift_cents,
          co.declaration->>'at' as declared_at,
          (select r.series || '-' || lpad(r.seq::text, 4, '0') from receipts r where r.workspace_id = o.workspace_id and r.gift_id = o.gift_id limit 1) as receipt
     from ticket_orders o
     left join persons p on p.id = o.person_id
     left join stripe_payments sp on sp.id = o.payment_id
     left join stripe_checkouts co on co.id = o.checkout_id
    where o.workspace_id = $1 and o.gathering_id = $2
      and ((o.total_cents > 0 and o.status not in ('held', 'released')) or o.payment_id is not null)
    order by coalesce(o.paid_on, o.created_at::date), o.created_at, o.id`, [ws, gatheringId],
)).rows.map((r) => ({ ...r, paid_on: r.paid_on ? iso(r.paid_on) : r.card_paid_on ? iso(r.card_paid_on) : null }));
