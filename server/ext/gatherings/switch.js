// The switch (EVENTS spec 4.17): settings.gatherings on the workspace,
// missing means off, as ext/deletepeople's switch.
//
//   isOn(q, ws)                 read from the database
//   onIn(settings)              read from settings already loaded
//   workspace.gatherings { on } managers only. base.win support may turn it
//                               off for a campaign (docs/ROLLBACK.md, G3),
//                               never on: "A manager turns this on".
//                               Turned on, it catches up on the bookings
//                               of event shifts changed while it was off
//                               (bookings.js catchUp).
//
// Paid tickets have a second switch (EVENTS spec 4.17, Part C):
//   paidIn(settings)            settings.ticketsPaid, read only while Events
//                               are on, and only once the ticket declaration
//                               is confirmed (declarationConfirmed)
//   paidBlockedBy(settings)     why paid tickets can't be turned on: null,
//                               'events_off', 'payments' or 'declaration'
//   workspace.ticketsPaid { on }  managers only; support only off. On needs
//                               Events on, online payments set up and the
//                               declaration confirmed by the financial agent
//                               (shared/site/wording.js
//                               TICKET_DECLARATION_CONFIRMED, false as
//                               shipped: 409 "Paid tickets wait for your
//                               financial agent to confirm the declaration.").
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { W } from './words.js';
import { catchUp } from './bookings.js';
import { forgetDueNow, queueForgetAll } from './forget.js';
import { cacheClear } from '../site/cache.js';
import { TICKET_DECLARATION_CONFIRMED } from '../../../shared/site/wording.js';
import { paymentsReady } from '../payments/stripe.js';

export const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };
export const onIn = (settings) => parseJ(settings, {})?.gatherings === true;
export const isOn = async (q, ws) => onIn((await q.query('select settings from workspaces where id = $1', [ws])).rows[0]?.settings);
// The declaration's confirmation is a release's (wording.js). The tests,
// which run the server in their own process, may stand in for it; nothing
// the server runs calls confirmDeclarationForTests (gatherings-paid-switch.test.js).
let confirmedForTests = false;
export const confirmDeclarationForTests = (v) => { confirmedForTests = v === true; };
export const declarationConfirmed = () => TICKET_DECLARATION_CONFIRMED === true || confirmedForTests;
export const paidIn = (settings) => {
  const s = parseJ(settings, {}) || {};
  return s.gatherings === true && s.ticketsPaid === true && declarationConfirmed();
};
export const isPaidOn = async (q, ws) => paidIn((await q.query('select settings from workspaces where id = $1', [ws])).rows[0]?.settings);
export const paidBlockedBy = (settings) => {
  if (!onIn(settings)) return 'events_off';
  if (!paymentsReady()) return 'payments';
  if (!declarationConfirmed()) return 'declaration';
  return null;
};
// Throws 404 while paid tickets are off.
export const mustBePaid = async (q, ws) => { if (!(await isPaidOn(q, ws))) throw httpError(404, W.notFound); };

// Throws 404 while off: every route and action but the switch's own.
export const mustBeOn = async (q, ws) => { if (!(await isOn(q, ws))) throw httpError(404, W.notFound); };

export const switchActions = {
  'workspace.gatherings': {
    roles: ['manager'],
    input: z.object({ on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (ctx.role !== 'manager') throw httpError(403, W.managersOnly);
      if (ctx.entry && input.on) throw httpError(403, W.managerTurnsOn);
      const cur = parseJ((await tx.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0].settings, {}) || {};
      const was = cur.gatherings === true;
      cur.gatherings = input.on;
      await tx.query('update workspaces set settings = $2 where id = $1', [ctx.workspaceId, JSON.stringify(cur)]);
      emit('workspace', ctx.workspaceId, 'update', { gatherings: input.on });
      if (input.on && !was) {
        await catchUp(tx, ctx, emit);
        await queueForgetAll(tx, ctx.workspaceId);
      }
      if (!input.on && was) await forgetDueNow(tx, ctx.workspaceId, emit);
      return { on: input.on };
    },
    // The public site lists events one way or the other: drawn again.
    after: async (db, ctx, result) => { cacheClear(ctx.workspaceId); return { result }; },
  },
  'workspace.ticketsPaid': {
    roles: ['manager'],
    input: z.object({ on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (ctx.role !== 'manager') throw httpError(403, W.managersOnly);
      if (ctx.entry && input.on) throw httpError(403, W.managerTurnsOn);
      const cur = parseJ((await tx.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0].settings, {}) || {};
      if (input.on) {
        const why = paidBlockedBy(cur);
        if (why === 'events_off') throw httpError(409, W.paidNeedsEvents);
        if (why === 'payments') throw httpError(409, W.paidNeedsPayments);
        if (why === 'declaration') throw httpError(409, W.paidWaitsDeclaration);
      }
      cur.ticketsPaid = input.on;
      await tx.query('update workspaces set settings = $2 where id = $1', [ctx.workspaceId, JSON.stringify(cur)]);
      emit('workspace', ctx.workspaceId, 'update', { ticketsPaid: input.on });
      return { on: input.on };
    },
    after: async (db, ctx, result) => { cacheClear(ctx.workspaceId); return { result }; },
  },
};
