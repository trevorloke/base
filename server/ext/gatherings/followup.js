// After the event (EVENTS spec 4.19): the places nobody used are marked
// "Didn't come", and the desk sends a thank-you to those who came and a
// different note to those who didn't. Answers 404 while Events are off.
//
// Closing (CLOSE_JOB, queued at the first check-in for three hours after
// the event ends; or the desk's follow-up, whichever is first): every place
// still "issued" becomes no_show, and gatherings.closed_at is set. Only an
// event where the door checked someone in is closed this way — with no
// check-ins at all, nobody can say who came, so nobody is marked. A ladder
// can start on "Came to an event" and "Didn't come to an event"
// (ext/ladders), and each person's History shows both (ext/timeline).
//
//   gathering.followup  { gathering_id, thanks?, missed? }  the event over;
//       once. thanks: the words to those who came; missed: to those who
//       didn't (at least one). Through the tickets' messages
//       (schedule/tell.js): one email a person, and only to people who
//       said yes to email (the ladder's rule: on the newsletter list) —
//       never an address that's opted out or suppressed. Held there until
//       the financial agent / lawyer confirms whether these notes are
//       messages the campaign may send without express consent (CASL,
//       spec question 7). → { thanked, missed, held }: the people each
//       note will reach, and how many it won't (no yes to email).
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { runAction } from '../../lib/events.js';
import { enqueueJob } from '../../lib/jobs.js';
import { tellTickets } from '../schedule/tell.js';
import { isOn, mustBeOn } from './switch.js';
import { gatheringOf } from './issue.js';
import { W } from './words.js';
import { mayReach, person } from '../../lib/reach.js';

export const CLOSE_JOB = 'gathering.close';
const DESK = ['manager', 'treasurer', 'staff'];
const H = 3600000;
const AFTER = 3 * H;

const endOf = (g) => new Date(g.ends_at || g.starts_at).getTime();

export const queueClose = async (q, ws, g) => {
  if (g.closed_at) return;
  const at = new Date(endOf(g) + AFTER).toISOString();
  await enqueueJob(q, { workspaceId: ws, kind: CLOSE_JOB, runAt: at, payload: { gathering_id: g.id }, key: `${CLOSE_JOB}:${g.id}:${at}` });
};

// The places nobody used: no_show. → how many, or null when it can't say
// (no check-ins) or isn't over.
export const closeEvent = async (tx, emit, ws, g) => {
  if (g.closed_at) return 0;
  if (endOf(g) > Date.now()) return null;
  const any = (await tx.query(`select 1 from tickets where workspace_id = $1 and gathering_id = $2 and status = 'checked_in' limit 1`, [ws, g.id])).rows[0];
  if (!any) return null;
  const gone = (await tx.query(
    `update tickets set status = 'no_show', updated_at = now() where workspace_id = $1 and gathering_id = $2 and status = 'issued' returning id`, [ws, g.id],
  )).rows;
  for (const t of gone) emit('ticket', t.id, 'update', { status: 'no_show' });
  await tx.query('update gatherings set closed_at = now(), updated_at = now() where id = $1 and workspace_id = $2', [g.id, ws]);
  emit('gathering', g.id, 'update', { closed: true, no_show: gone.length });
  return gone.length;
};

const closeJob = async (db, job) => {
  const ws = job.workspace_id;
  const id = job.payload?.gathering_id;
  if (!id || !(await isOn(db, ws))) return;
  const g = await gatheringOf(db, ws, id);
  if (!g || g.closed_at || g.cancelled_at || g.shift_deleted_at) return;
  // Moved later: asked again for its new end.
  if (endOf(g) + AFTER > Date.now() + 60000) { await queueClose(db, ws, g); return; }
  await runAction(db, { workspaceId: ws, actorId: null, action: CLOSE_JOB }, async (tx, emit) => { await closeEvent(tx, emit, ws, g); });
};
export const followupJobs = { [CLOSE_JOB]: closeJob };

const words = () => z.string().trim().max(2000);

// Of a follow-up's notices, the people it will email: an address, and the
// rule the send reads for the follow-up (lib/reach.js, 'ladder': said yes
// to email; never opted out, do-not-email or suppressed).
const reachable = async (q, ws, batchId) => (batchId ? Number((await q.query(
  `select count(*)::int as n from shift_notices n join persons p on p.id = n.person_id and p.workspace_id = n.workspace_id
    where n.workspace_id = $1 and n.batch_id = $2 and p.deleted_at is null and btrim(coalesce(p.email, '')) <> ''
      and ${mayReach('email', 'ladder', person('p', '$1'))}`, [ws, batchId],
)).rows[0].n) : 0);

export const followupActions = {
  'gathering.followup': {
    roles: DESK,
    input: z.object({ gathering_id: z.uuid(), thanks: words().nullish(), missed: words().nullish() })
      .refine((v) => v.thanks || v.missed, { message: 'write a note', path: ['thanks'] }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await mustBeOn(tx, ws);
      const g = await gatheringOf(tx, ws, input.gathering_id);
      if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
      if (endOf(g) > Date.now() || g.cancelled_at) throw httpError(409, W.notOverYet);
      if (g.followed_up_at) throw httpError(409, W.followedUp);
      await closeEvent(tx, emit, ws, g);
      // The people to tell: places with a person, as they stand now.
      const ids = async (status) => (await tx.query(
        `select t.id from tickets t join ticket_orders o on o.id = t.order_id
          where t.workspace_id = $1 and t.gathering_id = $2 and t.status = $3 and coalesce(t.person_id, o.person_id) is not null`, [ws, g.id, status],
      )).rows.map((r) => r.id);
      const came = input.thanks ? await ids('checked_in') : [];
      const missed = input.missed ? await ids('no_show') : [];
      const a = came.length ? await tellTickets(tx, ctx, emit, { gathering: g, ticketIds: came, say: 'thanks', note: input.thanks }) : { people: 0 };
      const b = missed.length ? await tellTickets(tx, ctx, emit, { gathering: g, ticketIds: missed, say: 'missed', note: input.missed }) : { people: 0 };
      if (!a.people && !b.people) throw httpError(409, W.nobodyToThank);
      // The counts the desk is told are the people it will reach: the send
      // (schedule/tell.js) skips anyone who hasn't said yes to email.
      const thanked = await reachable(tx, ws, a.batch_id);
      const sorry = await reachable(tx, ws, b.batch_id);
      if (!thanked && !sorry) throw httpError(409, W.nobodySaidYes);
      const held = a.people + b.people - thanked - sorry;
      await tx.query('update gatherings set followed_up_at = now(), updated_at = now() where id = $1 and workspace_id = $2', [g.id, ws]);
      emit('gathering', g.id, 'update', { followed_up: true, thanked, missed: sorry, held });
      return { thanked, missed: sorry, held };
    },
    after: async (db, ctx, result) => { const { runJobsSoon } = await import('../../lib/jobs.js'); runJobsSoon(); return { result }; },
  },
};
