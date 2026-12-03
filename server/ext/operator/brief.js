// A manager's Today (GET /api/brief): base.win support's sign-ins in the
// last seven days, newest first, at most three — so a visit is never a
// surprise — and the visits support has asked for that wait for an answer
// (visits.js), so a question doesn't sit unseen.
import { ASK_HOURS } from './visits.js';

export const briefSupport = async (db, ctx, body) => {
  if (ctx.role !== 'manager' || ctx.entry) return;
  const rows = (await db.query(
    `select used_at from operator_entries
     where workspace_id = $1 and user_id is not null and used_at > now() - interval '7 days'
     order by used_at desc limit 3`,
    [ctx.workspaceId],
  )).rows;
  if (rows.length) body.supportVisits = rows.map((r) => ({ at: r.used_at }));
  const asks = (await db.query(
    `select id, reason, asked_at from support_visits
      where workspace_id = $1 and decided_at is null and asked_at > now() - interval '${ASK_HOURS} hours'
      order by asked_at desc`,
    [ctx.workspaceId],
  )).rows;
  if (asks.length) body.supportAsks = asks.map((a) => ({ id: a.id, reason: a.reason, at: a.asked_at }));
};
