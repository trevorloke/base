// GET /operator (managers): base.win support's visits here (visits.js) —
// each question, its reason and answer, when it started and ended, newest
// first — how long a visit lasts here, whether this is the demo (its
// visitors never see or change any of it), and the support accounts here
// with their last sign-in.
import { Hono } from 'hono';
import { onDemo } from '../../lib/demo.js';
import { ASK_HOURS, VISIT_HOURS_MAX, visitHours } from './visits.js';

export const api = new Hono();
const iso = (d) => (d ? new Date(d).toISOString() : null);
const VISITS_SHOWN = 50;

// One word for where a visit stands.
export const visitState = (v, nowMs = Date.now()) => {
  if (!v.decided_at) return Date.parse(v.asked_at) > nowMs - ASK_HOURS * 3600_000 ? 'asked' : 'lapsed';
  if (!v.approved) return 'declined';
  if (v.ended_at) return 'ended';
  if (Date.parse(v.until) <= nowMs) return 'over';
  return v.started_at ? 'on' : 'approved';
};

api.get('/operator', async (c) => {
  const ctx = c.get('ctx');
  if (ctx.role !== 'manager') return c.json({ error: 'managers only' }, 403);
  const db = c.get('db');
  const ws = (await db.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0];
  const support = (await db.query(
    `select u.id as user_id, u.name,
            (select max(e.used_at) from operator_entries e where e.user_id = u.id and e.workspace_id = $1) as last_entry_at
       from operator_links l join users u on u.id = l.user_id and u.support
       join memberships m on m.user_id = u.id and m.workspace_id = $1
      order by u.name`,
    [ctx.workspaceId],
  )).rows;
  const visits = (await db.query(
    `select v.*, d.name as decided_by_name, e.name as ended_by_name
       from support_visits v
       left join users d on d.id = v.decided_by
       left join users e on e.id = v.ended_by
      where v.workspace_id = $1 order by v.asked_at desc limit ${VISITS_SHOWN}`,
    [ctx.workspaceId],
  )).rows.map((v) => ({
    id: v.id,
    state: visitState(v),
    reason: v.reason,
    asked_at: iso(v.asked_at),
    decided_at: iso(v.decided_at),
    decided_by: v.decided_by_name || null,
    hours: v.hours,
    until: iso(v.until),
    started_at: iso(v.started_at),
    ended_at: iso(v.ended_at),
    ended_by: v.ended_by_name || null,
  }));
  return c.json({
    demo: onDemo(), hours: visitHours(ws?.settings), maxHours: VISIT_HOURS_MAX, askHours: ASK_HOURS, visits, support,
  });
});
