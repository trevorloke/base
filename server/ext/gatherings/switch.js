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
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { W } from './words.js';
import { catchUp } from './bookings.js';
import { cacheClear } from '../site/cache.js';

export const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };
export const onIn = (settings) => parseJ(settings, {})?.gatherings === true;
export const isOn = async (q, ws) => onIn((await q.query('select settings from workspaces where id = $1', [ws])).rows[0]?.settings);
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
      if (input.on && !was) await catchUp(tx, ctx, emit);
      return { on: input.on };
    },
    // The public site lists events one way or the other: drawn again.
    after: async (db, ctx, result) => { cacheClear(ctx.workspaceId); return { result }; },
  },
};
