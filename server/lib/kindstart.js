// What a workspace made at base.win/start begins with, for the kind chosen
// there (routes/bootstrap.js v2, step f). A candidate, a slate and a
// nomination start as every campaign does: nothing here changes for them.
// An organization and a fundraising campaign start with the words and
// settings the demo's sample of that kind has (server/demo/kinds/
// nonprofit.js and fundraising.js):
//
//   scale     the rating scale's four steps in the kind's own words
//             (scale.save)
//   receipts  no receipt for a gift: every gift is under the amount that
//             gets one, and the tax line says so (receipt.settings). A
//             receipt is an election's contribution receipt
//   field     the profile field only an election asks, "Interested in
//             being a candidate", taken off; nothing is deleted
//             (field.retire)
//
// Each is the registered action a manager's own press runs (actions/
// index.js), in a runAction of its own as the first manager, so the log
// shows them as that manager's first changes and each can be put back from
// its own screen. One that fails is left out and said (skipped); it never
// stops the set-up. Asked for anyone who is not a manager of the campaign,
// every change is left out.
//
// The words are written here, not read from the demo: there they sit
// inside each kind's sample(place), with its made-up people and events.
// server/test/kind-start.test.js holds the two the same.
import { DEFAULT_SLATE } from '@base-win/shared/canvass';
import { runAction } from './events.js';

// The most receipt.settings takes: over any gift, so none gets a receipt
// (as lib/samplecampaign.js NO_RECEIPT_CENTS, for the demo's samples).
export const NO_RECEIPT_CENTS = 100_000_000;
export const NO_RECEIPT_NOTICE = 'Gifts to this organization get no receipt.';
const CANDIDATE_FIELD = 'Interested in being a candidate';

export const KIND_START = Object.freeze({
  organization: Object.freeze({
    sample: 'nonprofit',
    scale: Object.freeze({ 1: 'Strong supporter', 2: 'Supporter', 3: 'Not sure yet', 4: 'Not interested' }),
    taxReceipts: false,
    fieldOff: CANDIDATE_FIELD,
  }),
  fundraising: Object.freeze({
    sample: 'fundraising',
    scale: Object.freeze({ 1: 'Ready to give', 2: 'Interested', 3: 'Not sure yet', 4: 'Not now' }),
    taxReceipts: false,
    fieldOff: CANDIDATE_FIELD,
  }),
});
// Only a kind written as plain text: a list or an object that reads as one
// is not a kind.
export const kindStartOf = (kind) => (typeof kind === 'string' && Object.hasOwn(KIND_START, kind) ? KIND_START[kind] : null);

// The changes, in order: each names its action and makes that action's own
// input (null: nothing here to change, with why).
export const CHANGES = Object.freeze([
  { name: 'scale', action: 'scale.save', input: async (_tx, _ws, start) => ({ input: { words: { ...start.scale } } }) },
  {
    name: 'receipts',
    action: 'receipt.settings',
    input: async (_tx, _ws, start) => (start.taxReceipts === false
      ? { input: { threshold_cents: NO_RECEIPT_CENTS, notice: NO_RECEIPT_NOTICE } }
      : { why: 'this kind keeps its receipts' }),
  },
  {
    name: 'field',
    action: 'field.retire',
    input: async (tx, ws, start) => {
      const f = (await tx.query(
        'select id from person_fields where workspace_id = $1 and retired_at is null and lower(name) = lower($2) order by position limit 1',
        [ws, start.fieldOff],
      )).rows[0];
      return f ? { input: { id: f.id } } : { why: `no field called “${start.fieldOff}” on the profile` };
    },
  },
]);

// A change already recorded by the same call running twice at once: its
// write is undone, and it counts as neither done nor skipped here.
class Recorded extends Error {}
class Nothing extends Error {}
const whyOf = (e) => String(e?.message || 'failed').slice(0, 200);
// Who makes the changes must be a manager of this campaign, as a press
// from the app is checked against the team: anyone else changes nothing,
// and nothing goes on the log in their name.
export const NOT_A_MANAGER = 'not a manager of this campaign';
const isManager = async (db, workspaceId, userId) => {
  try {
    return (await db.query('select role from memberships where workspace_id = $1 and user_id = $2', [workspaceId, userId])).rows[0]?.role === 'manager';
  } catch { return false; }
};

// → { done: [name], skipped: [{ change, why }] }. Any other kind: both empty.
//   settled   { [name]: … } the changes a set-up before this one already
//             recorded (done or skipped): left alone
//   also      (tx, name) => more of the same write. Answering false says
//             the change is recorded already, and undoes this one
//             (routes/bootstrap.js marks each change in its own write)
export const applyKindStart = async (db, { workspaceId, userId, kind, settled = {}, also = null }) => {
  const done = [];
  const skipped = [];
  const start = kindStartOf(kind);
  if (!start) return { done, skipped };
  if (!(await isManager(db, workspaceId, userId))) {
    return { done, skipped: CHANGES.filter((c) => !settled?.[c.name]).map((c) => ({ change: c.name, why: NOT_A_MANAGER })) };
  }
  // The registry, asked for when used (as lib/samplecampaign.js does): it
  // loads every feature.
  const { ACTIONS } = await import('../actions/index.js');
  const ctx = { workspaceId, user: { id: userId }, role: 'manager' };
  for (const change of CHANGES) {
    if (settled?.[change.name]) continue;
    try {
      const action = Object.hasOwn(ACTIONS, change.action) ? ACTIONS[change.action] : null;
      if (!action || !action.roles.includes(ctx.role)) throw new Nothing(`${change.action} is not a manager’s action here`);
      await runAction(db, { workspaceId, actorId: userId, action: change.action }, async (tx, emit) => {
        const made = await change.input(tx, workspaceId, start);
        if (!made.input) throw new Nothing(made.why);
        // The action's own input contract, as a press from the app is checked.
        await action.handler(tx, ctx, action.input.parse(made.input), emit);
        if (also && (await also(tx, change.name)) === false) throw new Recorded();
      });
      done.push(change.name);
    } catch (e) {
      if (e instanceof Recorded) continue;
      skipped.push({ change: change.name, why: whyOf(e) });
    }
  }
  return { done, skipped };
};

// The slates the app is told (routes/auth.js /me) for a workspace whose
// sign-up said organization or fundraising: one plain choice in place of
// the server's (council and school board, where none are set), so a gift
// asks for no slate. null for every other workspace: the server's own.
// Only what the app shows changes: a gift with no slate is on the first
// one either way (shared/canvass.js DEFAULT_SLATE), and downloads read the
// server's list.
export const GENERAL_SLATE = 'General';
export const kindSlates = (settings) => (kindStartOf(settings?.signedUp?.kind) ? [{ code: DEFAULT_SLATE, label: GENERAL_SLATE }] : null);
