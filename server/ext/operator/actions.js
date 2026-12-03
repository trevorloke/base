// The campaign's say over base.win support's visits (visits.js), at
// Settings → Members. Managers only, never from a visit itself
// (OPERATOR_DENIED), and never on the demo, whose visitors are strangers.
//
//   support.approve { id, hours? }  yes to a question still waiting: the
//                                   visit may start now and ends `hours`
//                                   later (the campaign's own length when
//                                   not given)
//   support.decline { id }          no
//   support.end     { id }          ends a visit (or a yes not used yet)
//                                   now: its sign-in ends in the same write
//   support.hours   { hours }       how long a visit lasts here
//   workspace.operatorEntry { on }  from before visits needed a yes: off
//                                   ends every visit and every yes not used
//                                   yet; on is refused (each visit is
//                                   asked for now)
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { onDemo } from '../../lib/demo.js';
import { ASK_HOURS, SUPPORT_ACCOUNT, VISIT_HOURS_MAX, visitHours } from './visits.js';

const parseJ = (v, d) => (typeof v === 'string' ? JSON.parse(v) : (v ?? d));
const DEMO = 'The demo can’t change this.';
const hours = () => z.number().int().min(1).max(VISIT_HOURS_MAX);

// The campaign's own manager: never base.win support's account, however it
// came to be signed in.
const ownManager = async (tx, ctx) => {
  if (onDemo()) throw httpError(409, DEMO);
  if (ctx.entry) throw httpError(403, 'Only the campaign’s own managers decide this.');
  const u = (await tx.query(`select ${SUPPORT_ACCOUNT('u')} as support from users u where u.id = $1`, [ctx.user.id])).rows[0];
  if (!u || u.support) throw httpError(403, 'Only the campaign’s own managers decide this.');
};
const visitOf = async (tx, ctx, id) => {
  const v = (await tx.query('select * from support_visits where id = $1 and workspace_id = $2 for update', [id, ctx.workspaceId])).rows[0];
  if (!v) throw httpError(404, 'That visit isn’t here.');
  return v;
};
const waiting = (v) => !v.decided_at && Date.parse(v.asked_at) > Date.now() - ASK_HOURS * 3600_000;
const endSessions = async (tx, ctx, where, params) => (await tx.query(
  `delete from sessions where workspace_id = $1 and entry is not null and ${where} returning 1`, [ctx.workspaceId, ...params],
)).rows.length;

export const actions = {
  'support.approve': {
    roles: ['manager'],
    input: z.object({ id: z.uuid(), hours: hours().optional() }),
    handler: async (tx, ctx, input, emit) => {
      await ownManager(tx, ctx);
      const v = await visitOf(tx, ctx, input.id);
      if (!waiting(v)) throw httpError(409, v.decided_at ? 'That visit has already been answered.' : 'That question has run out. base.win support can ask again.');
      const h = input.hours ?? visitHours((await tx.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0].settings);
      const row = (await tx.query(
        `update support_visits set decided_at = now(), decided_by = $2, approved = true, hours = $3,
                until = now() + make_interval(hours => $3::int)
          where id = $1 returning until`,
        [v.id, ctx.user.id, h],
      )).rows[0];
      const until = new Date(row.until).toISOString();
      emit('support_visit', v.id, 'update', { approved: true, hours: h, until });
      return { id: v.id, approved: true, hours: h, until };
    },
  },
  'support.decline': {
    roles: ['manager'],
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      await ownManager(tx, ctx);
      const v = await visitOf(tx, ctx, input.id);
      if (v.decided_at) throw httpError(409, 'That visit has already been answered.');
      await tx.query('update support_visits set decided_at = now(), decided_by = $2, approved = false where id = $1', [v.id, ctx.user.id]);
      emit('support_visit', v.id, 'update', { approved: false });
      return { id: v.id, approved: false };
    },
  },
  'support.end': {
    roles: ['manager'],
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      await ownManager(tx, ctx);
      const v = await visitOf(tx, ctx, input.id);
      if (!v.approved || v.ended_at || Date.parse(v.until) <= Date.now()) throw httpError(409, 'That visit isn’t on.');
      await tx.query('update support_visits set ended_at = now(), ended_by = $2 where id = $1', [v.id, ctx.user.id]);
      const ended = await endSessions(tx, ctx, 'visit_id = $2', [v.id]);
      emit('support_visit', v.id, 'update', { ended: true, signed_out: ended });
      return { id: v.id, ended: true, signed_out: ended };
    },
  },
  'support.hours': {
    roles: ['manager'],
    input: z.object({ hours: hours() }),
    handler: async (tx, ctx, input, emit) => {
      await ownManager(tx, ctx);
      const cur = (await tx.query('select settings from workspaces where id = $1 for update', [ctx.workspaceId])).rows[0];
      const settings = { ...parseJ(cur.settings, {}), supportVisitHours: input.hours };
      await tx.query('update workspaces set settings = $2 where id = $1', [ctx.workspaceId, JSON.stringify(settings)]);
      emit('workspace', ctx.workspaceId, 'update', { support_visit_hours: input.hours });
      return { hours: input.hours };
    },
  },
  'workspace.operatorEntry': {
    roles: ['manager'],
    input: z.object({ on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (onDemo()) throw httpError(409, DEMO);
      if (input.on) throw httpError(409, 'base.win support asks for each visit now, and a manager approves it under Settings → Members.');
      const visits = (await tx.query(
        `update support_visits set ended_at = now(), ended_by = $2
          where workspace_id = $1 and approved and ended_at is null and until > now() returning id`,
        [ctx.workspaceId, ctx.user.id],
      )).rows.map((r) => r.id);
      const ended = await endSessions(tx, ctx, 'true', []);
      for (const id of visits) emit('support_visit', id, 'update', { ended: true });
      emit('workspace', ctx.workspaceId, 'update', { operator_entry: false, ended });
      return { on: false, ended };
    },
  },
};
