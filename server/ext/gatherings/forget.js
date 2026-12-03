// When an event's dietary and access notes are cleared (EVENTS spec 4.7):
// needs_keep_days after it ends. The job (jobs.js gathering.forgetNeeds) is
// queued as soon as a ticket carries a need — published or not — and again
// when the event's keep days change; a job finding the event moved later
// queues itself for the new day.
import { enqueueJob, cancelJobs } from '../../lib/jobs.js';

export const FORGET_JOB = 'gathering.forgetNeeds';

export const forgetAt = (g) => new Date(new Date(g.ends_at || g.starts_at).getTime() + (g.needs_keep_days || 30) * 86400000).toISOString();

// g: { id, starts_at, ends_at, needs_keep_days }. One pending job an event.
export const queueForget = async (tx, ws, g) => {
  const at = forgetAt(g);
  const key = `${FORGET_JOB}:${g.id}:${at}`;
  const has = (await tx.query(`select 1 from jobs where workspace_id = $1 and key = $2 and status = 'pending'`, [ws, key])).rows[0];
  if (has) return;
  await cancelJobs(tx, { workspaceId: ws, kind: FORGET_JOB, where: { gathering_id: g.id } });
  const payload = { gathering_id: g.id };
  // A key used before (the day it moved away from and back to): no key.
  if (!(await enqueueJob(tx, { workspaceId: ws, kind: FORGET_JOB, runAt: at, payload, key }))) {
    await enqueueJob(tx, { workspaceId: ws, kind: FORGET_JOB, runAt: at, payload });
  }
};

// Events turned off (switch.js): needs already past their keep date are
// cleared now, in the switch's write. → how many.
export const forgetDueNow = async (tx, ws, emit) => {
  const gone = (await tx.query(
    `update tickets t set needs = null, updated_at = now()
       from gatherings g join shifts s on s.id = g.shift_id
      where t.workspace_id = $1 and t.gathering_id = g.id and t.needs is not null
        and coalesce(s.ends_at, s.starts_at) + make_interval(days => coalesce(g.needs_keep_days, 30)) <= now()
      returning t.gathering_id`, [ws],
  )).rows;
  const by = new Map();
  for (const r of gone) by.set(r.gathering_id, (by.get(r.gathering_id) || 0) + 1);
  for (const [id, n] of by) emit('gathering', id, 'update', { needs_cleared: n });
  return gone.length;
};

// Events turned on again (switch.js): each event with needs has its clearing
// queued for its day (a day already past: straight away).
export const queueForgetAll = async (tx, ws) => {
  const list = (await tx.query(
    `select g.id, s.starts_at, s.ends_at, g.needs_keep_days from gatherings g join shifts s on s.id = g.shift_id
      where g.workspace_id = $1 and g.deleted_at is null
        and exists (select 1 from tickets t where t.gathering_id = g.id and t.needs is not null)`, [ws],
  )).rows;
  for (const g of list) await queueForget(tx, ws, g);
  return list.length;
};
