// The door (EVENTS spec 4.12, Part B): guests checked in on a phone, by the
// QR on their ticket, the short code typed, or a name looked up; walk-ins;
// the live count. Every route and action answers 404 while the switch is
// off. Never a price, an amount or whether a ticket was paid for.
//
// Who: a desk member with the Events area (or anyone granted it), or a
// volunteer booked on a crew shift linked to the event (shifts.gathering_id)
// while it is on — from 18 hours before it starts to 6 hours after it ends.
// These are no area's in lib/perms.js (as field.ping), so a volunteer
// reaches the handler, which decides (doorAccess).
//
//   GET /gatherings/:id/door     what the phone keeps (refreshed at least
//       every 60 s while online; it doubles as the live count):
//       { gathering, access: 'desk' | 'crew', count: { in, of, capacity,
//         walkins }, tickets: [{ id, s, q, st, n?, g?, note? }], by_type,
//         conflicts, walkins, mine }
//       s: the short code's hash with the event's id (shortHash); q: the
//       first 16 of the ticket code's hash (the QR's); st: the status
//       (without money, refunded and released read cancelled and held
//       pending, here and in every conflict: words.js plainStatus).
//       tb: the table's name, when seated (a table plan: seating.js).
//       Desk only (D6): n the name (or "Guest of …"), g a guest of the
//       buyer, note: has a dietary or access note (never the note itself),
//       by_type, conflicts ("See the desk") and walkins to match. Crew get
//       ids, hashes and statuses only; names come from `find` and from the
//       answer to a check-in. mine: this phone's own taps that hit a
//       cancelled ticket ("See the desk"), with the name.
//   GET /gatherings/:id/find?q=  a name, at most 8 rows; ?code= one ticket
//       by its short code or its own code (or the QR's whole address).
//       120 a minute per person (findLimit).
//
//   ticket.checkin      { gathering_id, ticket_id | code, client_id, client_at? }
//       → { ticket_id, name, at, in } | { already: true, at } |
//         { conflict: status }. Every tap is a ticket_checkins row; a replay
//         (the same client_id) answers what the first did.
//   ticket.checkin.undo { client_id }  within 15 minutes, that tap only: the
//       ticket stays in while another tap of it stands.
//   ticket.walkin       { gathering_id, name, email?, phone?, client_id? }
//       a free walk-in ticket, checked in. The desk matches or adds the
//       person (they gave their own details); a crew member's stays on the
//       ticket for the desk.
//   ticket.walkinNote   { gathering_id, name, note?, client_id, client_at? }
//       with no signal: a name for the desk to match.
//   gathering.walkin.resolve { id, person_id? | name?, … | drop: true } the
//       desk: a walk-in ticket, checked in at the note's time; or "same
//       person twice".
//   gathering.conflict.seen { id }  the desk has dealt with a "See the desk".
//   ticket.person.take  { ticket_id }  "Add to our list": a named guest at
//       the desk, matched or added from the details on their ticket (4.7).
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { newId } from '../../lib/events.js';
import { areasFor } from '../../lib/perms.js';
import { takePerson } from '../site/people.js';
import { mustBeOn, isOn } from './switch.js';
import { W, plainStatus } from './words.js';
import { seesMoney } from '../calendar/content.js';
import { gatheringOf, issueOrder } from './issue.js';
import { SHORT_RE } from './codes.js';
import { hashToken } from './codes.js';
import { queueClose } from './followup.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const H = 3600000;
const SKEW_MS = 5 * 60_000; // a phone's clock may run a little fast (passes/hooks.js)
export const UNDO_MINUTES = 15;
const ROWS = 8;
const iso = (v) => (v instanceof Date ? v.toISOString() : v ?? null);

// The kept copy's hashes: the short code with the event's id; the ticket
// code's (the QR's) as stored, cut to 16. The phone works out the same from
// what is typed or scanned (web/src/pages/doorCodes.js).
export const shortHash = (gatheringId, short) => createHash('sha256').update(`${gatheringId}:${String(short).toUpperCase()}`).digest('hex').slice(0, 16);
export const QHASH_LEN = 16;

// The ticket code out of whatever was scanned or typed: the /k/<code>
// address, or the 22 characters alone.
export const codeOf = (raw) => {
  const s = String(raw || '').trim();
  const m = /\/k\/([A-Za-z0-9_-]{22})(?:[/?#]|$)/.exec(s) || /^([A-Za-z0-9_-]{22})$/.exec(s);
  return m ? m[1] : null;
};

// The crew of an event: a volunteer booked on a shift linked to it, while
// the event is on.
const onCrew = async (q, ctx, g) => {
  const t = Date.now();
  const from = new Date(g.starts_at).getTime() - 18 * H;
  const to = new Date(g.ends_at || g.starts_at).getTime() + 6 * H;
  if (t < from || t > to) return false;
  const email = String(ctx.user?.email || '').trim().toLowerCase();
  if (!email) return false;
  return Boolean((await q.query(
    `select 1 from shift_assignments a join shifts s on s.id = a.shift_id and s.deleted_at is null
       join persons p on p.id = a.person_id and p.deleted_at is null
      where a.workspace_id = $1 and s.gathering_id = $2 and a.status in ('assigned', 'confirmed', 'completed')
        and lower(p.email) = $3 limit 1`, [ctx.workspaceId, g.id, email],
  )).rows[0]);
};

// 'desk' | 'crew', or a 403 in plain words.
export const doorAccess = async (q, ctx, g) => {
  if (areasFor(ctx).includes('events')) return 'desk';
  if (await onCrew(q, ctx, g)) return 'crew';
  throw httpError(403, W.notCrew);
};

const liveEvent = async (q, ctx, id) => {
  await mustBeOn(q, ctx.workspaceId);
  const g = UUID.test(String(id || '')) ? await gatheringOf(q, ctx.workspaceId, id) : null;
  if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
  return g;
};

// Each seat's name at the door: the guest's as typed, the person on file's,
// else "Guest of <buyer>" (the order's buyer, or its first named seat).
const SEATS = `select t.id, t.order_id, t.type_id, t.status, t.short_code, t.code_hash, t.checked_in_at, (t.needs is not null) as has_note,
          t.person_id, t.attendee_name, tp.name as person_name, b.name as buyer_name, y.name as type_name, tb.name as table_name,
          (select coalesce(x.attendee_name, xp.name) from tickets x left join persons xp on xp.id = x.person_id
            where x.order_id = t.order_id and coalesce(x.attendee_name, xp.name) is not null order by x.created_at, x.id limit 1) as first_name
     from tickets t join ticket_orders o on o.id = t.order_id join ticket_types y on y.id = t.type_id
     left join persons tp on tp.id = t.person_id left join persons b on b.id = o.person_id
     left join gathering_tables tb on tb.id = t.table_id and tb.deleted_at is null`;
// Without money, a paid place's own statuses read plain (words.js).
const stOf = (ctx, st) => plainStatus(st, seesMoney(ctx.role, ctx.perms));
const nameOf = (r) => r.attendee_name || r.person_name || W.guestOf(r.buyer_name || r.first_name);
const guestOf = (r) => !r.attendee_name && !r.person_name;
const seat = async (q, ws, id) => (await q.query(`${SEATS} where t.id = $1 and t.workspace_id = $2`, [id, ws])).rows[0] || null;

export const doorCount = async (q, ws, g) => {
  const r = (await q.query(
    `select (select count(*)::int from tickets where workspace_id = $1 and gathering_id = $2 and status = 'checked_in') as checked,
            (select count(*)::int from tickets where workspace_id = $1 and gathering_id = $2
               and (status in ('issued', 'checked_in') or (status = 'held' and held_until > now()))) as seats,
            (select count(*)::int from gathering_walkins where workspace_id = $1 and gathering_id = $2 and resolved_at is null) as walkins`,
    [ws, g.id],
  )).rows[0];
  return { in: r.checked + r.walkins, of: r.seats + r.walkins, capacity: g.capacity || null, walkins: r.walkins };
};

// ── the reads ──
const findLimit = new Map();
const takeFind = (ws, uid) => {
  const k = `${ws}:${uid}`;
  const t = Date.now();
  const list = (findLimit.get(k) || []).filter((x) => t - x < 60_000);
  if (list.length >= 120) { findLimit.set(k, list); return false; }
  list.push(t);
  findLimit.set(k, list);
  if (findLimit.size > 5000) findLimit.clear();
  return true;
};
export const _resetFind = () => findLimit.clear();

const escLike = (s) => s.replace(/[%_\\]/g, (m) => `\\${m}`);

export const doorRoutes = (api) => {
  api.get('/gatherings/:id/door', async (c) => {
    const db = c.get('db');
    const ctx = c.get('ctx');
    let g;
    let access;
    try {
      g = await liveEvent(db, ctx, c.req.param('id'));
      access = await doorAccess(db, ctx, g);
    } catch (e) { return c.json({ error: e.message }, e.status || 500); }
    const ws = ctx.workspaceId;
    const desk = access === 'desk';
    const rows = (await db.query(`${SEATS} where t.workspace_id = $1 and t.gathering_id = $2 and t.status <> 'held' order by t.created_at, t.id`, [ws, g.id])).rows;
    const tickets = rows.map((r) => ({
      id: r.id, s: shortHash(g.id, r.short_code), q: String(r.code_hash || '').slice(0, QHASH_LEN), st: stOf(ctx, r.status),
      ...(desk ? { n: nameOf(r), ...(guestOf(r) ? { g: true } : {}), ...(r.has_note ? { note: true } : {}), t: r.type_name } : {}),
      ...(r.table_name ? { tb: r.table_name } : {}),
      ...(r.checked_in_at ? { at: iso(r.checked_in_at) } : {}),
    }));
    const mine = (await db.query(
      `select k.id, k.ticket_id, k.conflict, k.at from ticket_checkins k
        where k.workspace_id = $1 and k.gathering_id = $2 and k.by_user_id = $3 and k.conflict is not null and k.conflict_seen_at is null
        order by k.at desc limit 50`, [ws, g.id, ctx.user.id],
    )).rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out = {
      gathering: {
        id: g.id, title: g.title, starts_at: iso(g.starts_at), ends_at: iso(g.ends_at), cancelled: Boolean(g.cancelled_at),
      },
      access,
      count: await doorCount(db, ws, g),
      tickets,
      mine: mine.map((k) => ({ id: k.id, ticket_id: k.ticket_id, conflict: stOf(ctx, k.conflict), at: iso(k.at), name: byId.get(k.ticket_id) ? nameOf(byId.get(k.ticket_id)) : null })),
      at: new Date().toISOString(),
    };
    if (desk) {
      out.by_type = (await db.query(
        `select y.id, y.name, y.walk_in,
                count(t.id) filter (where t.status in ('issued', 'checked_in') or (t.status = 'held' and t.held_until > now()))::int as seats,
                count(t.id) filter (where t.status = 'checked_in')::int as checked_in
           from ticket_types y left join tickets t on t.type_id = y.id
          where y.workspace_id = $1 and y.gathering_id = $2 group by y.id order by y.walk_in, y.sort, y.created_at, y.id`, [ws, g.id],
      )).rows.filter((y) => y.seats || !y.walk_in);
      out.conflicts = (await db.query(
        `select k.id, k.ticket_id, k.conflict, k.at, u.name as by_name from ticket_checkins k left join users u on u.id = k.by_user_id
          where k.workspace_id = $1 and k.gathering_id = $2 and k.conflict is not null and k.conflict_seen_at is null
          order by k.at desc limit 100`, [ws, g.id],
      )).rows.map((k) => ({ id: k.id, ticket_id: k.ticket_id, conflict: stOf(ctx, k.conflict), at: iso(k.at), by: k.by_name || null, name: byId.get(k.ticket_id) ? nameOf(byId.get(k.ticket_id)) : null }));
      out.walkins = (await db.query(
        `select w.id, w.name, w.note, w.client_at, w.created_at, u.name as by_name from gathering_walkins w left join users u on u.id = w.by_user_id
          where w.workspace_id = $1 and w.gathering_id = $2 and w.resolved_at is null order by w.created_at, w.id limit 200`, [ws, g.id],
      )).rows.map((w) => ({ id: w.id, name: w.name, note: w.note || null, at: iso(w.client_at || w.created_at), by: w.by_name || null }));
    }
    c.header('Cache-Control', 'no-store');
    return c.json(out);
  });

  api.get('/gatherings/:id/find', async (c) => {
    const db = c.get('db');
    const ctx = c.get('ctx');
    let g;
    try {
      g = await liveEvent(db, ctx, c.req.param('id'));
      await doorAccess(db, ctx, g);
    } catch (e) { return c.json({ error: e.message }, e.status || 500); }
    if (!takeFind(ctx.workspaceId, ctx.user.id)) return c.json({ error: W.slowDown }, 429);
    const ws = ctx.workspaceId;
    const row = (r) => ({ id: r.id, name: nameOf(r), type: r.type_name, st: stOf(ctx, r.status), ...(guestOf(r) ? { g: true } : {}), ...(r.has_note ? { note: true } : {}), ...(r.checked_in_at ? { at: iso(r.checked_in_at) } : {}), ...(r.table_name ? { table: r.table_name } : {}) });
    const code = String(c.req.query('code') || '').trim();
    if (code) {
      const full = codeOf(code);
      const short = code.toUpperCase().replace(/[\s-]/g, '');
      const r = full
        ? (await db.query(`${SEATS} where t.workspace_id = $1 and t.gathering_id = $2 and t.code_hash = $3`, [ws, g.id, hashToken(full)])).rows[0]
        : SHORT_RE.test(short) ? (await db.query(`${SEATS} where t.workspace_id = $1 and t.gathering_id = $2 and t.short_code = $3`, [ws, g.id, short])).rows[0] : null;
      return c.json({ rows: r ? [row(r)] : [], more: false });
    }
    const words = String(c.req.query('q') || '').trim().toLowerCase().split(/[\s,]+/).filter(Boolean).slice(0, 4);
    if (!words.length || words.join('').length < 2) return c.json({ rows: [], more: false, short: true });
    const params = [ws, g.id];
    const conds = words.map((w) => {
      params.push(`%${escLike(w)}%`);
      const p = `$${params.length}`;
      return `(lower(coalesce(t.attendee_name, '')) like ${p} or lower(coalesce(tp.name, '')) like ${p}
               or (t.attendee_name is null and t.person_id is null and lower(coalesce(b.name, '')) like ${p}))`;
    });
    const rows = (await db.query(
      `${SEATS} where t.workspace_id = $1 and t.gathering_id = $2 and t.status <> 'held' and ${conds.join(' and ')}
        order by t.status = 'checked_in', coalesce(t.attendee_name, tp.name, b.name), t.id limit ${ROWS + 1}`, params,
    )).rows;
    return c.json({ rows: rows.slice(0, ROWS).map(row), more: rows.length > ROWS });
  });
};

// ── the writes ──
const tappedAt = (clientAt) => {
  const t = clientAt ? Date.parse(clientAt) : NaN;
  const now = Date.now();
  return new Date(Number.isNaN(t) ? now : Math.min(t, now));
};
const ALL = ['manager', 'treasurer', 'staff', 'volunteer'];
const DESK = ['manager', 'treasurer', 'staff'];
const clientId = z.string().trim().min(8).max(64);
const LIVE_IN = `k.undoes is null and k.conflict is null and not exists (select 1 from ticket_checkins u where u.undoes = k.id)`;

// The ticket's checked_in_at and status from the taps that stand.
const settle = async (tx, ws, ticketId) => {
  const first = (await tx.query(
    `select min(k.at) as at from ticket_checkins k where k.workspace_id = $1 and k.ticket_id = $2 and ${LIVE_IN}`, [ws, ticketId],
  )).rows[0]?.at || null;
  await tx.query(
    `update tickets set status = case when $3::timestamptz is null then 'issued' else 'checked_in' end, checked_in_at = $3, updated_at = now()
      where id = $1 and workspace_id = $2 and status in ('issued', 'checked_in')`, [ticketId, ws, first],
  );
  return first;
};

const answerFor = async (tx, ctx, k, g) => {
  const r = await seat(tx, ctx.workspaceId, k.ticket_id);
  const base = { ticket_id: k.ticket_id, client_id: k.client_id, name: r ? nameOf(r) : null, ...(r && guestOf(r) ? { g: true } : {}), ...(r?.has_note ? { note: true } : {}), type: r?.type_name || null, ...(r?.table_name ? { table: r.table_name } : {}) };
  const count = await doorCount(tx, ctx.workspaceId, g);
  if (k.conflict) return { ...base, conflict: stOf(ctx, k.conflict), count };
  if (k.already) return { ...base, already: true, at: iso(r?.checked_in_at || k.at), count };
  return { ...base, in: true, at: iso(k.at), count };
};

export const checkin = async (tx, ctx, emit, g, t, { clientId: cid, clientAt, walkIn = false }) => {
  const ws = ctx.workspaceId;
  const at = tappedAt(clientAt);
  const id = newId();
  const conflict = ['cancelled', 'refunded', 'released', 'no_show'].includes(t.status) || (t.status === 'held') ? t.status : null;
  const already = !conflict && t.status === 'checked_in';
  await tx.query(
    `insert into ticket_checkins (id, workspace_id, ticket_id, gathering_id, by_user_id, client_id, client_at, at, conflict, already)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [id, ws, t.id, g.id, ctx.user?.id || null, cid || null, Number.isNaN(Date.parse(clientAt || '')) ? null : new Date(clientAt).toISOString(), at.toISOString(), conflict, already],
  );
  emit('ticket_checkin', id, 'create', { ticket_id: t.id, gathering_id: g.id, ...(conflict ? { conflict } : {}), ...(already ? { already: true } : {}), ...(walkIn ? { walk_in: true } : {}) });
  if (!conflict) {
    const first = await settle(tx, ws, t.id);
    if (!already) emit('ticket', t.id, 'update', { status: 'checked_in', checked_in_at: iso(first) });
    // Someone came: the event can be closed after it (followup.js).
    if (!already && !g.closed_at && g.starts_at) await queueClose(tx, ws, g);
  }
  return { id, ticket_id: t.id, client_id: cid || null, at, conflict, already };
};

export const doorActions = {
  'ticket.checkin': {
    roles: ALL,
    input: z.object({
      gathering_id: z.uuid(),
      ticket_id: z.uuid().nullish(),
      code: z.string().trim().max(300).nullish(),
      client_id: clientId,
      client_at: z.string().max(40).nullish(),
    }).refine((v) => v.ticket_id || v.code, { message: 'a ticket or a code' }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await liveEvent(tx, ctx, input.gathering_id);
      await doorAccess(tx, ctx, g);
      // A replay: what the first tap was told.
      const prev = (await tx.query('select * from ticket_checkins where workspace_id = $1 and client_id = $2', [ws, input.client_id])).rows[0];
      if (prev) {
        if (prev.gathering_id !== g.id) throw httpError(409, 'That tap was for another event');
        return { ...(await answerFor(tx, ctx, prev, g)), duplicate: true };
      }
      let t = null;
      if (input.ticket_id) {
        t = (await tx.query('select id, status, gathering_id from tickets where id = $1 and workspace_id = $2 for update', [input.ticket_id, ws])).rows[0];
      } else {
        const full = codeOf(input.code);
        const short = String(input.code).toUpperCase().replace(/[\s-]/g, '');
        t = full
          ? (await tx.query('select id, status, gathering_id from tickets where workspace_id = $1 and gathering_id = $2 and code_hash = $3 for update', [ws, g.id, hashToken(full)])).rows[0]
          : SHORT_RE.test(short) ? (await tx.query('select id, status, gathering_id from tickets where workspace_id = $1 and gathering_id = $2 and short_code = $3 for update', [ws, g.id, short])).rows[0] : null;
      }
      if (!t) throw httpError(404, W.noSuchTicket);
      if (t.gathering_id !== g.id) throw httpError(409, W.otherEvent);
      const k = await checkin(tx, ctx, emit, g, t, { clientId: input.client_id, clientAt: input.client_at });
      return answerFor(tx, ctx, k, g);
    },
  },

  // Taken back: only this tap (its client_id), within 15 minutes of it.
  'ticket.checkin.undo': {
    roles: ALL,
    input: z.object({ client_id: clientId }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const k = (await tx.query('select * from ticket_checkins where workspace_id = $1 and client_id = $2', [ws, input.client_id])).rows[0];
      if (!k) throw httpError(404, W.noSuchTap);
      const g = await liveEvent(tx, ctx, k.gathering_id);
      await doorAccess(tx, ctx, g);
      const done = (await tx.query('select 1 from ticket_checkins where undoes = $1 and workspace_id = $2', [k.id, ws])).rows[0];
      if (done) return { client_id: k.client_id, undone: true, duplicate: true, count: await doorCount(tx, ws, g) };
      if (Date.now() - new Date(k.created_at).getTime() > UNDO_MINUTES * 60_000) throw httpError(409, W.undoLate);
      const id = newId();
      await tx.query(
        `insert into ticket_checkins (id, workspace_id, ticket_id, gathering_id, by_user_id, at, undoes) values ($1, $2, $3, $4, $5, now(), $6)`,
        [id, ws, k.ticket_id, g.id, ctx.user?.id || null, k.id],
      );
      emit('ticket_checkin', id, 'create', { ticket_id: k.ticket_id, gathering_id: g.id, undoes: k.id });
      if (!k.conflict) {
        const first = await settle(tx, ws, k.ticket_id);
        if (!first) emit('ticket', k.ticket_id, 'update', { status: 'issued', checked_in_at: null });
      }
      return { client_id: k.client_id, undone: true, count: await doorCount(tx, ws, g) };
    },
  },

  'ticket.walkin': {
    roles: ALL,
    input: z.object({
      gathering_id: z.uuid(),
      name: z.string().trim().min(1).max(200),
      email: z.string().trim().email().max(320).nullish(),
      phone: z.string().trim().max(40).nullish(),
      client_id: clientId.nullish(),
      client_at: z.string().max(40).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await liveEvent(tx, ctx, input.gathering_id);
      const access = await doorAccess(tx, ctx, g);
      if (g.cancelled_at) throw httpError(409, W.cancelled);
      if (input.client_id) {
        const prev = (await tx.query('select * from ticket_checkins where workspace_id = $1 and client_id = $2', [ws, input.client_id])).rows[0];
        if (prev) return { ...(await answerFor(tx, ctx, prev, g)), duplicate: true };
      }
      const type = await walkInType(tx, ctx, emit, g);
      let buyer = null;
      if (access === 'desk' && (input.email || input.phone)) {
        const [first, ...rest] = input.name.split(/\s+/);
        const p = await takePerson(tx, ws, { first_name: first, last_name: rest.join(' '), email: input.email || '', phone: input.phone || '' }, { tags: [], source: 'walk-in' }, emit);
        buyer = p.id;
      }
      const made = await issueOrder(tx, ctx, emit, {
        gathering: g, type, units: 1, buyer, attendees: buyer ? [] : [{ name: input.name, email: input.email, phone: input.phone }],
        source: 'walk-in', check: false,
      });
      const t = { id: made.tickets[0].id, status: 'issued' };
      const k = await checkin(tx, ctx, emit, g, t, { clientId: input.client_id || null, clientAt: input.client_at, walkIn: true });
      return { ...(await answerFor(tx, ctx, k, g)), walk_in: true, matched: Boolean(buyer) };
    },
  },

  'ticket.walkinNote': {
    roles: ALL,
    input: z.object({
      gathering_id: z.uuid(),
      name: z.string().trim().min(1).max(200),
      note: z.string().trim().max(500).nullish(),
      client_id: clientId,
      client_at: z.string().max(40).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await liveEvent(tx, ctx, input.gathering_id);
      await doorAccess(tx, ctx, g);
      const prev = (await tx.query('select id from gathering_walkins where workspace_id = $1 and client_id = $2', [ws, input.client_id])).rows[0];
      if (prev) return { id: prev.id, duplicate: true, count: await doorCount(tx, ws, g) };
      const id = newId();
      await tx.query(
        `insert into gathering_walkins (id, workspace_id, gathering_id, name, note, by_user_id, client_id, client_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, ws, g.id, input.name, input.note || null, ctx.user?.id || null, input.client_id, tappedAt(input.client_at).toISOString()],
      );
      // A name is a person's detail: the log says only that one came in.
      emit('gathering', g.id, 'update', { walkin_note: id });
      return { id, count: await doorCount(tx, ws, g) };
    },
  },

  'gathering.walkin.resolve': {
    roles: DESK,
    input: z.object({
      id: z.uuid(),
      drop: z.boolean().default(false),
      person_id: z.uuid().nullish(),
      name: z.string().trim().max(200).nullish(),
      email: z.string().trim().email().max(320).nullish(),
      phone: z.string().trim().max(40).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const w = (await tx.query('select * from gathering_walkins where id = $1 and workspace_id = $2 for update', [input.id, ws])).rows[0];
      if (!w) throw httpError(404, 'walk-in not found');
      const g = await liveEvent(tx, ctx, w.gathering_id);
      if (w.resolved_at) return { id: w.id, ticket_id: w.ticket_id || null, duplicate: true };
      let ticketId = null;
      if (!input.drop) {
        if (input.person_id) {
          const p = (await tx.query('select id from persons where id = $1 and workspace_id = $2 and deleted_at is null', [input.person_id, ws])).rows[0];
          if (!p) throw httpError(404, 'person not found');
        }
        const type = await walkInType(tx, ctx, emit, g);
        const made = await issueOrder(tx, ctx, emit, {
          gathering: g, type, units: 1, buyer: input.person_id || null,
          attendees: input.person_id ? [] : [{ name: input.name || w.name, email: input.email, phone: input.phone }],
          source: 'walk-in', check: false,
        });
        ticketId = made.tickets[0].id;
        await checkin(tx, ctx, emit, g, { id: ticketId, status: 'issued' }, { clientId: null, clientAt: iso(w.client_at), walkIn: true });
      }
      await tx.query('update gathering_walkins set resolved_at = now(), ticket_id = $3, updated_at = now() where id = $1 and workspace_id = $2', [w.id, ws, ticketId]);
      emit('gathering', g.id, 'update', { walkin_resolved: w.id, ...(ticketId ? { ticket_id: ticketId } : { dropped: true }) });
      return { id: w.id, ticket_id: ticketId };
    },
  },

  'gathering.conflict.seen': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const k = (await tx.query('select id, gathering_id from ticket_checkins where id = $1 and workspace_id = $2 and conflict is not null', [input.id, ws])).rows[0];
      if (!k) throw httpError(404, 'not found');
      await liveEvent(tx, ctx, k.gathering_id);
      await tx.query('update ticket_checkins set conflict_seen_at = coalesce(conflict_seen_at, now()), updated_at = now() where id = $1', [k.id]);
      emit('ticket_checkin', k.id, 'update', { seen: true });
      return { id: k.id, seen: true };
    },
  },

  // "Add to our list" (4.7): a guest the buyer named becomes a person only
  // when the desk chooses, from the details on the ticket.
  'ticket.person.take': {
    roles: DESK,
    input: z.object({ ticket_id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const t = (await tx.query('select * from tickets where id = $1 and workspace_id = $2', [input.ticket_id, ws])).rows[0];
      if (!t) throw httpError(404, 'ticket not found');
      await liveEvent(tx, ctx, t.gathering_id);
      if (t.person_id) return { ticket_id: t.id, person_id: t.person_id, duplicate: true };
      if (!t.attendee_name) throw httpError(409, W.noName);
      const [first, ...rest] = t.attendee_name.split(/\s+/);
      const p = await takePerson(tx, ws, { first_name: first, last_name: rest.join(' '), email: t.attendee_email || '', phone: t.attendee_phone || '' }, { tags: [], source: 'event' }, emit);
      await tx.query('update tickets set person_id = $3, updated_at = now() where id = $1 and workspace_id = $2', [t.id, ws, p.id]);
      emit('ticket', t.id, 'update', { person_id: p.id });
      return { ticket_id: t.id, person_id: p.id, created: Boolean(p.created) };
    },
  },
};

// The event's walk-in type (one a gathering is made with; made again if
// it was ever lost).
const walkInType = async (tx, ctx, emit, g) => {
  const ws = ctx.workspaceId;
  const had = (await tx.query('select * from ticket_types where workspace_id = $1 and gathering_id = $2 and walk_in order by created_at limit 1', [ws, g.id])).rows[0];
  if (had) return had;
  const id = newId();
  await tx.query(
    `insert into ticket_types (id, workspace_id, gathering_id, name, walk_in, max_per_order, sort) values ($1, $2, $3, $4, true, 1, 99)`,
    [id, ws, g.id, W.walkInType],
  );
  emit('ticket_type', id, 'create', { gathering_id: g.id, name: W.walkInType, price_cents: 0, walk_in: true, seats_per: 1, quantity: null });
  return (await tx.query('select * from ticket_types where id = $1', [id])).rows[0];
};

export { isOn };
