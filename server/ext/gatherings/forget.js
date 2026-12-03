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
