// The waiting list (EVENTS spec 4.18, 4.19): once an event (or a kind of
// place) is full and its waiting list is on (gatherings.waitlist), the page
// takes names instead; when a place frees, the first person waiting whose
// places fit is offered them — held for them, as an order of their own,
// for offer_hours (never past the start) — and emailed a link to claim
// them. Claimed: free places are theirs at once; a paid kind goes to
// payment (money.js claimCheckout), the hold running with Stripe's page.
// Not claimed in time, or given up: the places go back and the next
// person is offered them. Everything here does nothing while the switch is
// off: no job writes or sends.
//
//   joinWaitlist(tx, ctx, emit, { g, type, units, personId, siteActionId })
//       the website's form (site/forms.js, tickets with waitlist=1)
//   waitlistHook   the events hook: places let go (a cancel, a hold that
//       ended, a refund), more room (capacity, a kind's quantity) or the
//       list turned on → one offer job for that event
//   gathering.waitlistOffer { gathering_id }  the job: offers that ran out
//       end (their places go back), then the next people are offered
//   claimFree / giveUp   the claim page's two buttons (site/eventpages.js)
//   gathering.waitlist.offer  { gathering_id }  the desk: offer now
//   gathering.waitlist.remove { id }            the desk: take off the list
//   GET /gatherings/:id/waitlist  (api.js) who is waiting, offered, claimed
//
// The offer email goes to the address they gave for it (whyNot 'self': they
// asked for it); the link's code is kept only hashed. The log never carries
// a code.
import { z } from 'zod';
import { fmtIn } from '@base-win/shared/dayparts';
import { httpError } from '../../actions/util.js';
import { newId, runAction } from '../../lib/events.js';
import { enqueueJob, runJobsSoon } from '../../lib/jobs.js';
import { sendEmail, shiftWhen } from '../../lib/notify.js';
import { whyNot } from '../../lib/reach.js';
import { DEFAULT_TZ } from '../../lib/org.js';
import { isOn, isPaidOn, mustBeOn } from './switch.js';
import { gatheringOf, issueOrder } from './issue.js';
import { canSell } from './capacity.js';
import { orderCode, hashToken } from './codes.js';
import { queueTicketEmail } from './email.js';
import { W } from './words.js';

export const OFFER_JOB = 'gathering.waitlistOffer';
const DESK = ['manager', 'treasurer', 'staff'];
const H = 3600000;
const iso = (v) => (v instanceof Date ? v.toISOString() : v ?? null);
const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };

// One offer job waiting per event is enough: it reads the list as it runs.
export const queueOffers = async (tx, ws, gatheringId, at = null) => {
  const pending = (await tx.query(
    `select 1 from jobs where workspace_id = $1 and kind = $2 and status = 'pending' and payload @> $3::jsonb
        and run_at <= coalesce($4::timestamptz, now()) + interval '5 seconds' limit 1`,
    [ws, OFFER_JOB, JSON.stringify({ gathering_id: gatheringId }), at],
  )).rows[0];
  if (pending) return false;
  await enqueueJob(tx, { workspaceId: ws, kind: OFFER_JOB, runAt: at, payload: { gathering_id: gatheringId } });
  return true;
};

export const joinWaitlist = async (tx, ctx, emit, { g, type, units, personId, siteActionId = null }) => {
  const ws = ctx.workspaceId;
  const had = (await tx.query(
    `select id, status from ticket_waitlist where workspace_id = $1 and gathering_id = $2 and person_id = $3 and status in ('waiting', 'offered')`,
    [ws, g.id, personId],
  )).rows[0];
  if (had) return { id: had.id, already: true };
  const id = newId();
  await tx.query(
    `insert into ticket_waitlist (id, workspace_id, gathering_id, type_id, person_id, units, site_action_id) values ($1, $2, $3, $4, $5, $6, $7)`,
    [id, ws, g.id, type.id, personId, units, siteActionId],
  );
  emit('ticket_waitlist', id, 'create', { gathering_id: g.id, type_id: type.id, person_id: personId, units });
  return { id };
};

// Whether these places could be booked now (the room, the kind's quantity,
// its window) — the page offers the list only when they couldn't.
export const roomNow = async (tx, ws, g, type, units, paid) => {
  try {
    await canSell(tx, ws, { gathering: g, shift: g, type, units, paid });
    return true;
  } catch (e) {
    if (e.status === 409 || e.status === 400) return false;
    throw e;
  }
};

// Offers that ran out: their places go back (as the hold job would) and
// the entry ends. → how many.
const endOffers = async (tx, emit, ws, gatheringId, { ids = null } = {}) => {
  const ended = (await tx.query(
    `update ticket_waitlist set status = 'expired', code_hash = null, updated_at = now()
      where workspace_id = $1 and gathering_id = $2 and status = 'offered'
        and (($3::uuid[] is null and offered_until <= now()) or id = any($3::uuid[]))
      returning id, order_id`, [ws, gatheringId, ids],
  )).rows;
  for (const e of ended) {
    emit('ticket_waitlist', e.id, 'update', { status: 'expired' });
    if (e.order_id) await letGo(tx, emit, ws, e.order_id, 'offer ended');
  }
  return ended.length;
};

// An offer's held places let go (money.js releaseHolds, without importing it
// at start: money.js loads this file).
const letGo = async (tx, emit, ws, orderId, why) => {
  const { releaseHolds } = await import('./money.js');
  await releaseHolds(tx, emit, ws, orderId, { why });
};

// The job. → offers made: [{ id, person_id, code, until }]
export const offerJob = async (db, job) => {
  const ws = job.workspace_id;
  const id = job.payload?.gathering_id;
  if (!id || !(await isOn(db, ws))) return;
  const g = await gatheringOf(db, ws, id);
  if (!g || g.shift_deleted_at || !g.waitlist || g.cancelled_at || !g.slug || !g.published_at) return;
  const { mainAddress, readSettings } = await import('../site/store.js');
  const base = mainAddress(await readSettings(db, ws));
  const paid = await isPaidOn(db, ws);
  const ctx = { workspaceId: ws, user: null, role: null, perms: null };
  const { result: made } = await runAction(db, { workspaceId: ws, actorId: null, action: OFFER_JOB }, async (tx, emit) => {
    await endOffers(tx, emit, ws, g.id);
    const out = [];
    const startMs = new Date(g.starts_at).getTime();
    if (startMs <= Date.now() || !base) return out;
    const waiting = (await tx.query(
      `select w.*, y.price_cents, y.stopped_at as type_stopped from ticket_waitlist w join ticket_types y on y.id = w.type_id
        join persons p on p.id = w.person_id and p.deleted_at is null
        where w.workspace_id = $1 and w.gathering_id = $2 and w.status = 'waiting' order by w.created_at, w.id limit 200`, [ws, g.id],
    )).rows;
    for (const w of waiting) {
      if (w.type_stopped || (Number(w.price_cents) > 0 && !paid)) continue;
      const type = (await tx.query('select * from ticket_types where id = $1', [w.type_id])).rows[0];
      // First who fits: a party too big for the room left waits for more.
      if (!(await roomNow(tx, ws, g, type, w.units, paid))) continue;
      const until = new Date(Math.min(Date.now() + (g.offer_hours || 24) * H, startMs));
      const order = await issueOrder(tx, ctx, emit, {
        gathering: g, type, units: w.units, buyer: w.person_id, source: 'website',
        money: { status: 'held', method: Number(w.price_cents) > 0 ? 'card' : 'free', holdUntil: until.toISOString() },
      });
      const code = orderCode();
      await tx.query(
        `update ticket_waitlist set status = 'offered', order_id = $3, code_hash = $4, offered_until = $5, offered_at = now(), updated_at = now()
          where id = $1 and workspace_id = $2`, [w.id, ws, order.order_id, hashToken(code), until.toISOString()],
      );
      emit('ticket_waitlist', w.id, 'update', { status: 'offered', order_id: order.order_id, offered_until: until.toISOString() });
      const { queueHoldRelease } = await import('./money.js');
      await queueHoldRelease(tx, ws, order.order_id, until);
      // And look again when it ends: the next person is offered what's left.
      await enqueueJob(tx, { workspaceId: ws, kind: OFFER_JOB, runAt: new Date(until.getTime() + 1000).toISOString(), payload: { gathering_id: g.id } });
      out.push({ id: w.id, person_id: w.person_id, code, until, units: w.units, paid: Number(w.price_cents) > 0 });
    }
    return out;
  });
  if (!made?.length) return;
  const w = (await db.query('select name, settings from workspaces where id = $1', [ws])).rows[0];
  const tz = parseJ(w?.settings, {})?.tz || DEFAULT_TZ;
  for (const m of made) {
    const p = (await db.query('select id, email, tags from persons where id = $1 and workspace_id = $2', [m.person_id, ws])).rows[0];
    if (!p?.email || await whyNot(db, 'email', 'self', { workspaceId: ws, email: p.email, personId: p.id, tags: p.tags })) continue;
    const words = offerWords({ g, url: `${base}/events/${g.slug}/claim/${m.code}`, until: m.until, units: m.units, paid: m.paid, workspaceName: w?.name || '', tz });
    await sendEmail({ to: p.email, subject: words.subject, text: words.text, idempotencyKey: `waitlist-offer-${m.id}-${m.until.getTime()}` });
  }
};

export const offerWords = ({ g, url, until, units, paid, workspaceName, tz = DEFAULT_TZ }) => {
  const by = fmtIn(until, tz, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const places = units === 1 ? 'A place' : `${units} places`;
  return {
    subject: `${places} for you: ${g.title}`,
    text: [
      `${places} opened up at ${g.title}, and ${units === 1 ? 'it’s' : 'they’re'} held for you until ${by}.`,
      [g.title, shiftWhen(g, g, tz)].join('\n'),
      `${paid ? 'Claim and pay' : 'Claim them'} here: ${url}`,
      'If you can’t come, open the link and give them up — the next person waiting gets them.',
      `— ${workspaceName}`,
    ].join('\n\n'),
  };
};

// The claim page's entry, by its code: null unless it's offered and live.
export const offerOf = async (q, ws, code) => (await q.query(
  `select w.*, y.price_cents from ticket_waitlist w join ticket_types y on y.id = w.type_id
    where w.workspace_id = $1 and w.code_hash = $2`, [ws, hashToken(code)],
)).rows[0] || null;

// The offer, locked inside the claim's write: still offered and in time, or
// a 409 (gone: true). Two claims at once (a double tap) are one after the
// other here, and the second finds it claimed.
export const lockOffer = async (tx, ws, id) => {
  const w = (await tx.query(
    `select * from ticket_waitlist where id = $1 and workspace_id = $2 for update`, [id, ws],
  )).rows[0];
  if (!w || w.status !== 'offered' || !w.offered_until || new Date(w.offered_until).getTime() <= Date.now()) {
    throw Object.assign(httpError(409, W.offerGone), { gone: true });
  }
  return w;
};

// Free places claimed: the held places are theirs, the ticket email goes.
export const claimFree = async (tx, emit, ws, offered, { base }) => {
  const w = await lockOffer(tx, ws, offered.id);
  const seats = (await tx.query(
    `update tickets set status = 'issued', held_until = null, updated_at = now() where order_id = $1 and workspace_id = $2 and status = 'held' returning id`,
    [w.order_id, ws],
  )).rows;
  if (!seats.length) throw httpError(409, W.offerGone);
  await tx.query(`update ticket_orders set status = 'free', held_until = null, updated_at = now() where id = $1 and workspace_id = $2 and status = 'held'`, [w.order_id, ws]);
  await tx.query(`update ticket_waitlist set status = 'claimed', code_hash = null, updated_at = now() where id = $1 and workspace_id = $2`, [w.id, ws]);
  for (const s of seats) emit('ticket', s.id, 'update', { status: 'issued', from_waitlist: true });
  emit('ticket_order', w.order_id, 'update', { status: 'free', claimed: true });
  emit('ticket_waitlist', w.id, 'update', { status: 'claimed' });
  await queueTicketEmail(tx, ws, w.order_id, { base });
  return { order_id: w.order_id, places: seats.length };
};

// "I can't come": the held places go to the next person.
export const giveUp = async (tx, emit, ws, w) => {
  if (!['offered', 'waiting'].includes(w.status)) return false;
  await tx.query(`update ticket_waitlist set status = 'left', code_hash = null, updated_at = now() where id = $1 and workspace_id = $2`, [w.id, ws]);
  emit('ticket_waitlist', w.id, 'update', { status: 'left' });
  if (w.order_id && w.status === 'offered') await letGo(tx, emit, ws, w.order_id, 'gave up');
  await queueOffers(tx, ws, w.gathering_id);
  return true;
};

// ── The events hook: room came free, so the list is looked at ──
const FREED = new Set(['cancelled', 'refunded', 'released']);
export const waitlistHook = async (tx, meta, events) => {
  const ws = meta.workspaceId;
  if (meta.action === OFFER_JOB) return;
  const tickets = [];
  const orders = [];
  const shifts = [];
  const types = [];
  const gatherings = new Set();
  for (const e of events) {
    const p = e.payload || {};
    if (e.entityType === 'ticket' && e.op === 'update' && FREED.has(p.status)) tickets.push(e.entityId);
    else if (e.entityType === 'ticket_order' && e.op === 'update' && (FREED.has(p.status) || p.released)) orders.push(e.entityId);
    else if (e.entityType === 'shift' && e.op === 'update' && 'capacity' in p) shifts.push(e.entityId);
    else if (e.entityType === 'ticket_type' && e.op === 'update' && ('quantity' in p || 'seats_per' in p)) types.push(e.entityId);
    else if (e.entityType === 'gathering' && e.op === 'update' && p.waitlist === true) gatherings.add(e.entityId);
    else if (e.entityType === 'gathering_table' && e.op !== 'void') gatherings.add(p.gathering_id);
  }
  if (!tickets.length && !orders.length && !shifts.length && !types.length && !gatherings.size) return;
  const found = (await tx.query(
    `select distinct gathering_id as id from tickets where workspace_id = $1 and id = any($2::uuid[])
     union select distinct gathering_id from ticket_orders where workspace_id = $1 and id = any($3::uuid[])
     union select id from gatherings where workspace_id = $1 and shift_id = any($4::uuid[]) and deleted_at is null
     union select gathering_id from ticket_types where workspace_id = $1 and id = any($5::uuid[])`,
    [ws, tickets, orders, shifts, types],
  )).rows;
  for (const r of found) gatherings.add(r.id);
  const ids = [...gatherings].filter(Boolean);
  if (!ids.length) return;
  const want = (await tx.query(
    `select g.id from gatherings g where g.workspace_id = $1 and g.id = any($2::uuid[]) and g.waitlist and g.deleted_at is null
        and exists (select 1 from ticket_waitlist w where w.gathering_id = g.id and w.status = 'waiting')`, [ws, ids],
  )).rows;
  if (!want.length || !(await isOn(tx, ws))) return;
  for (const r of want) await queueOffers(tx, ws, r.id);
};

export const waitlistActions = {
  'gathering.waitlist.offer': {
    roles: DESK,
    input: z.object({ gathering_id: z.uuid() }),
    handler: async (tx, ctx, input) => {
      await mustBeOn(tx, ctx.workspaceId);
      const g = await gatheringOf(tx, ctx.workspaceId, input.gathering_id);
      if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
      if (!g.waitlist) throw httpError(409, W.waitlistOff);
      await queueOffers(tx, ctx.workspaceId, g.id);
      return { queued: true };
    },
    after: async (db, ctx, result) => { runJobsSoon(); return { result }; },
  },
  'gathering.waitlist.remove': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const w = (await tx.query('select * from ticket_waitlist where id = $1 and workspace_id = $2', [input.id, ws])).rows[0];
      if (!w) throw httpError(404, 'not on the list');
      await giveUp(tx, emit, ws, w);
      return { id: w.id, status: 'left' };
    },
    after: async (db, ctx, result) => { runJobsSoon(); return { result }; },
  },
};

// The desk's list (api.js).
export const waitlistRows = async (q, ws, gatheringId) => (await q.query(
  `select w.id, w.status, w.units, w.created_at, w.offered_until, w.order_id, y.name as type_name, p.name
     from ticket_waitlist w join ticket_types y on y.id = w.type_id left join persons p on p.id = w.person_id
    where w.workspace_id = $1 and w.gathering_id = $2 order by (w.status in ('waiting', 'offered')) desc, w.created_at, w.id limit 500`,
  [ws, gatheringId],
)).rows.map((r) => ({ ...r, created_at: iso(r.created_at), offered_until: iso(r.offered_until) }));

export const waitlistJobs = { [OFFER_JOB]: offerJob };
