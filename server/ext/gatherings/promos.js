// Promo codes, member prices and extras (EVENTS spec 4.18, 4.19). Money off
// and member prices are paid tickets' (Part C): every write here but a free
// extra needs paid tickets on, and answers 404 while Events are off.
//
//   ticket.promo.save  { gathering_id, id?, code, percent_off | amount_off_cents
//                      | members: true, type_id?, max_uses?, starts_at?, ends_at? }
//                      a code is 3 to 30 letters, numbers and dashes, one live
//                      code per spelling in an event (any capitals). members:
//                      the member code — it unlocks a kind's member price
//                      (ticket_types.member_price_cents) for a current member
//                      (ext/membership's member_terms), and nothing else.
//   ticket.promo.stop  { id }
//   ticket.addon.save  { gathering_id, id?, name, price_cents?, fmv_cents?,
//                      fmv_note?, quantity?, max_per_order? } — a price needs
//                      paid tickets on and its fair value first, as a kind does
//   ticket.addon.stop  { id }
//   promoFor(q, ws, g, code, { personId })   the live promo a buyer typed, or
//                      a 400 on the form's promo box ("That code doesn't work
//                      for this order") — the same words whatever the reason,
//                      so a code never tells a stranger who is a member.
//
// A promo's uses are counted from the orders holding places with it (held,
// paid, free) — a hold let go or an order cancelled gives its use back with
// nothing to undo. One order is one use.
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { newId } from '../../lib/events.js';
import { seesMoney } from '../calendar/content.js';
import { hasTable } from '../webdid/words.js';
import { mustBeOn, isPaidOn, mustBePaid } from './switch.js';
import { gatheringOf } from './issue.js';
import { W } from './words.js';

const DESK = ['manager', 'treasurer', 'staff'];
const ts = () => z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'expected ISO timestamp');
export const PROMO_RE = /^[A-Za-z0-9-]{3,30}$/;
export const PROMO_USED = `(select count(*)::int from ticket_orders po where po.promo_id = pr.id
    and (po.status in ('paid', 'free', 'partly_refunded') or (po.status = 'held' and po.held_until > now())))`;

const live = async (tx, ctx, id) => {
  await mustBeOn(tx, ctx.workspaceId);
  const g = await gatheringOf(tx, ctx.workspaceId, id);
  if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
  return g;
};

// A current member: a term not voided that runs to today or later.
export const isMember = async (q, ws, personId) => {
  if (!personId || !(await hasTable(q, 'member_terms'))) return false;
  return Boolean((await q.query(
    'select 1 from member_terms where workspace_id = $1 and person_id = $2 and voided_at is null and ends_on >= current_date limit 1', [ws, personId],
  )).rows[0]);
};

const bad = () => Object.assign(httpError(400, W.promoBad), { field: 'promo' });
export const promoFor = async (q, ws, g, code, { personId = null, now = Date.now() } = {}) => {
  const c = String(code || '').trim();
  if (!c) return null;
  if (!PROMO_RE.test(c)) throw bad();
  const pr = (await q.query(
    `select pr.*, ${PROMO_USED} as uses from ticket_promos pr
      where pr.workspace_id = $1 and pr.gathering_id = $2 and upper(pr.code) = upper($3) and pr.stopped_at is null`, [ws, g.id, c],
  )).rows[0];
  if (!pr) throw bad();
  if (pr.starts_at && new Date(pr.starts_at).getTime() > now) throw bad();
  if (pr.ends_at && new Date(pr.ends_at).getTime() <= now) throw bad();
  if (pr.max_uses != null && Number(pr.uses) >= pr.max_uses) throw bad();
  if (pr.members && !(await isMember(q, ws, personId))) throw bad();
  return pr;
};

export const promoRows = async (q, ws, gatheringId) => (await q.query(
  `select pr.id, pr.code, pr.percent_off, pr.amount_off_cents, pr.members, pr.type_id, pr.max_uses, pr.starts_at, pr.ends_at, pr.stopped_at,
          ${PROMO_USED} as uses
     from ticket_promos pr where pr.workspace_id = $1 and pr.gathering_id = $2 order by pr.stopped_at nulls first, pr.created_at, pr.id`, [ws, gatheringId],
)).rows;

export const promoActions = {
  'ticket.promo.save': {
    roles: DESK,
    input: z.object({
      gathering_id: z.uuid(), id: z.uuid().nullish(),
      code: z.string().trim().max(30),
      percent_off: z.number().int().min(1).max(100).nullish(),
      amount_off_cents: z.number().int().min(1).max(10_000_000).nullish(),
      members: z.boolean().default(false),
      type_id: z.uuid().nullish(),
      max_uses: z.number().int().min(1).max(100000).nullish(),
      starts_at: ts().nullish(), ends_at: ts().nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      await mustBePaid(tx, ws);
      if (!PROMO_RE.test(input.code)) throw Object.assign(httpError(400, W.promoShape), { field: 'code' });
      const ways = [input.percent_off, input.amount_off_cents, input.members || null].filter((v) => v != null && v !== false);
      if (ways.length !== 1) throw Object.assign(httpError(400, W.promoOne), { field: 'percent_off' });
      if (input.type_id) {
        const y = (await tx.query('select 1 from ticket_types where id = $1 and workspace_id = $2 and gathering_id = $3', [input.type_id, ws, g.id])).rows[0];
        if (!y) throw httpError(404, 'ticket type not found');
      }
      const clash = (await tx.query(
        'select 1 from ticket_promos where workspace_id = $1 and gathering_id = $2 and upper(code) = upper($3) and stopped_at is null and ($4::uuid is null or id <> $4)',
        [ws, g.id, input.code, input.id || null],
      )).rows[0];
      if (clash) throw Object.assign(httpError(409, W.promoTaken), { field: 'code' });
      const vals = [input.code, input.percent_off ?? null, input.amount_off_cents ?? null, input.members, input.type_id || null, input.max_uses ?? null,
        input.starts_at || null, input.ends_at || null];
      const said = { code_set: true, percent_off: vals[1], amount_off_cents: vals[2], members: input.members, type_id: vals[4], max_uses: vals[5] };
      if (input.id) {
        const r = (await tx.query(
          `update ticket_promos set code = $3, percent_off = $4, amount_off_cents = $5, members = $6, type_id = $7, max_uses = $8, starts_at = $9, ends_at = $10,
             updated_at = now() where id = $1 and workspace_id = $2 and gathering_id = $11 returning id`, [input.id, ws, ...vals, g.id],
        )).rows[0];
        if (!r) throw httpError(404, 'code not found');
        emit('ticket_promo', input.id, 'update', said);
        return { promo: { id: input.id } };
      }
      const id = newId();
      await tx.query(
        `insert into ticket_promos (id, workspace_id, gathering_id, code, percent_off, amount_off_cents, members, type_id, max_uses, starts_at, ends_at)
         values ($1, $2, $11, $3, $4, $5, $6, $7, $8, $9, $10)`, [id, ws, ...vals, g.id],
      );
      emit('ticket_promo', id, 'create', { gathering_id: g.id, ...said });
      return { promo: { id } };
    },
  },
  'ticket.promo.stop': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const pr = (await tx.query('select * from ticket_promos where id = $1 and workspace_id = $2', [input.id, ws])).rows[0];
      if (!pr) throw httpError(404, 'code not found');
      await live(tx, ctx, pr.gathering_id);
      if (!pr.stopped_at) {
        await tx.query('update ticket_promos set stopped_at = now(), updated_at = now() where id = $1 and workspace_id = $2', [pr.id, ws]);
        emit('ticket_promo', pr.id, 'update', { stopped: true });
      }
      return { id: pr.id, stopped: true };
    },
  },

  'ticket.addon.save': {
    roles: DESK,
    input: z.object({
      gathering_id: z.uuid(), id: z.uuid().nullish(),
      name: z.string().trim().min(1).max(120),
      price_cents: z.number().int().min(0).max(10_000_000).optional(),
      fmv_cents: z.number().int().min(0).max(10_000_000).nullish(),
      fmv_note: z.string().trim().max(500).nullish(),
      quantity: z.number().int().min(0).max(100000).nullish(),
      max_per_order: z.number().int().min(1).max(50).default(4),
    }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      const cur = input.id ? (await tx.query('select * from ticket_addons where id = $1 and workspace_id = $2 and gathering_id = $3', [input.id, ws, g.id])).rows[0] : null;
      if (input.id && !cur) throw httpError(404, 'extra not found');
      const price = input.price_cents === undefined ? Number(cur?.price_cents) || 0 : input.price_cents;
      if (price > 0 && price < 100) throw Object.assign(httpError(400, W.smallest), { field: 'price_cents' });
      if (price > 0 && price !== (Number(cur?.price_cents) || 0) && !(await isPaidOn(tx, ws))) throw Object.assign(httpError(409, W.paidNotOn), { field: 'price_cents' });
      const fmvGiven = input.fmv_cents !== undefined || input.fmv_note !== undefined;
      const fmvChanged = fmvGiven && ((input.fmv_cents ?? null) !== (cur?.fmv_cents ?? null) || (input.fmv_note || null) !== (cur?.fmv_note || null));
      if (fmvChanged && !seesMoney(ctx.role, ctx.perms)) throw Object.assign(httpError(403, W.fmvMoney), { field: 'fmv_cents' });
      const fmv = fmvGiven ? { cents: input.fmv_cents ?? null, note: input.fmv_note || null } : { cents: cur?.fmv_cents ?? null, note: cur?.fmv_note || null };
      if (price > 0 && (fmv.cents == null || !fmv.note)) throw Object.assign(httpError(409, W.fmvFirst), { field: fmv.cents == null ? 'fmv_cents' : 'fmv_note' });
      const vals = [input.name, price, fmv.cents, fmv.note, input.quantity ?? null, input.max_per_order];
      const said = { name: input.name, price_cents: price, fmv_cents: fmv.cents, quantity: input.quantity ?? null };
      if (cur) {
        await tx.query(
          `update ticket_addons set name = $3, price_cents = $4, fmv_cents = $5, fmv_note = $6, quantity = $7, max_per_order = $8, updated_at = now()
            where id = $1 and workspace_id = $2`, [cur.id, ws, ...vals],
        );
        emit('ticket_addon', cur.id, 'update', said);
        return { addon: { id: cur.id } };
      }
      const id = newId();
      await tx.query(
        `insert into ticket_addons (id, workspace_id, gathering_id, name, price_cents, fmv_cents, fmv_note, quantity, max_per_order)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [id, ws, g.id, ...vals],
      );
      emit('ticket_addon', id, 'create', { gathering_id: g.id, ...said });
      return { addon: { id } };
    },
  },
  'ticket.addon.stop': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const a = (await tx.query('select * from ticket_addons where id = $1 and workspace_id = $2', [input.id, ws])).rows[0];
      if (!a) throw httpError(404, 'extra not found');
      await live(tx, ctx, a.gathering_id);
      if (!a.stopped_at) {
        await tx.query('update ticket_addons set stopped_at = now(), updated_at = now() where id = $1 and workspace_id = $2', [a.id, ws]);
        emit('ticket_addon', a.id, 'update', { stopped: true });
      }
      return { id: a.id, stopped: true };
    },
  },
};
