// The shift actions' guards for a shift that is an event's page (EVENTS
// spec 4.8a), while the switch is on. Called from server/actions/field.js
// and ext/schedule/many.js; with the switch off, or a shift with no event,
// each answers null and the shift action goes on as it always has.
//
//   eventOfShift(q, ctx, shiftId)  the live event, or null
//   deleteGuard                    shift.delete → 409 "Cancel the event first"
//   capacityGuard                  room below the seats taken → 409
//   MOVES                          the fields whose change asks
//                                  "Tell everyone with a ticket?"
import { httpError } from '../../actions/util.js';
import { onIn } from './switch.js';
import { W } from './words.js';
import { seatsHeld } from './capacity.js';

export const MOVES = ['starts_at', 'ends_at', 'location', 'place_id'];

export const eventOfShift = async (q, ctx, shiftId) => {
  if (!onIn(ctx.workspace?.settings)) {
    // A context with no settings read (a job's): ask the database.
    if (ctx.workspace?.settings !== undefined) return null;
    const s = (await q.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0]?.settings;
    if (!onIn(s)) return null;
  }
  return (await q.query(
    'select id, shift_id from gatherings where workspace_id = $1 and shift_id = $2 and deleted_at is null', [ctx.workspaceId, shiftId],
  )).rows[0] || null;
};

export const deleteGuard = async (q, ctx, shiftId) => {
  if (await eventOfShift(q, ctx, shiftId)) throw httpError(409, W.cancelFirst);
};

export const capacityGuard = async (q, ctx, shiftId, capacity) => {
  if (capacity == null) return null;
  const g = await eventOfShift(q, ctx, shiftId);
  if (!g) return null;
  if (capacity < await seatsHeld(q, ctx.workspaceId, g.id)) throw httpError(409, W.moreHaveTickets);
  return g;
};
