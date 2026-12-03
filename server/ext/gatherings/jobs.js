// The events' background work (EVENTS spec 4.7, 4.8). Every run reads the
// switch first: while it is off a run writes nothing about the event and
// sends nothing — it only asks again for the next day, so it still runs
// once the switch is back on.
//
//   gathering.forgetNeeds { gathering_id }  needs_keep_days after the event
//       ends, its tickets' dietary and access notes are cleared. Queued when
//       a ticket first carries a need (forget.js queueForget); an event
//       moved later is queued again for its new day.
//   gathering.close { gathering_id }  three hours after an event with a
//       check-in ends, its unused places are marked no_show (followup.js).
//   gathering.waitlistOffer { gathering_id }  the waiting list's offers
//       (waitlist.js).
//   gathering.releaseHold { order_id }  at a paid order's hold's end, its
//       still-held seats are let go (money.js, Part C).
import { runAction } from '../../lib/events.js';
import { enqueueJob } from '../../lib/jobs.js';
import { isOn } from './switch.js';
import { gatheringOf } from './issue.js';
import { FORGET_JOB } from './forget.js';
import { emailJobs } from './email.js';
import { HOLD_JOB, releaseHoldJob } from './money.js';
import { waitlistJobs } from './waitlist.js';
import { followupJobs } from './followup.js';

const DAY = 86400000;

const forgetNeeds = async (db, job) => {
  const ws = job.workspace_id;
  const id = job.payload?.gathering_id;
  if (!id) return;
  if (!(await isOn(db, ws))) {
    const at = new Date(Date.now() + DAY).toISOString();
    await enqueueJob(db, { workspaceId: ws, kind: FORGET_JOB, runAt: at, payload: { gathering_id: id }, key: `${FORGET_JOB}:${id}:off:${at.slice(0, 10)}` });
    return;
  }
  const g = await gatheringOf(db, ws, id);
  if (!g) return;
  const due = new Date(g.ends_at || g.starts_at).getTime() + (g.needs_keep_days || 30) * DAY;
  if (due > Date.now()) {
    const at = new Date(due).toISOString();
    await enqueueJob(db, { workspaceId: ws, kind: FORGET_JOB, runAt: at, payload: { gathering_id: id }, key: `${FORGET_JOB}:${id}:${at}` });
    return;
  }
  await runAction(db, { workspaceId: ws, actorId: null, action: FORGET_JOB }, async (tx, emit) => {
    const gone = (await tx.query(
      'update tickets set needs = null, updated_at = now() where workspace_id = $1 and gathering_id = $2 and needs is not null returning id', [ws, id],
    )).rows;
    if (gone.length) emit('gathering', id, 'update', { needs_cleared: gone.length });
  });
};

export const jobs = { [FORGET_JOB]: forgetNeeds, [HOLD_JOB]: releaseHoldJob, ...emailJobs, ...waitlistJobs, ...followupJobs };
