// The ladder engine.
//
// Enrolling: the events hook sees every write's events before they are
// chained. From them it reads what just happened to whom — the newsletter
// joined, a first gift or any gift, a tag got, a 1 or 2 at the door / phone /
// text, something done on the website (a site_action: SITE.md), a shift
// booked, checked in or missed, a membership, a survey answered — and puts the person on every ladder
// that is on and starts that way: once per ladder (again only when the ladder
// allows it and their last run is over). Step 1 is scheduled in the same
// transaction, so enrolling commits with the write that caused it or not at
// all. Imports and the sample campaign never start a ladder.
//
// Running: each step is a 'ladder.step' job. The handler writes through
// runAction (system actor), so what a step did is on the hash chain, and it
// schedules the next step. A run carries a token; a job whose token, step or
// status no longer match (the ladder was turned off, the person was taken
// off, a duplicate) does nothing.
//
// Email steps go only to people who said yes to email: an address on the
// newsletter list as subscribed (every email opt-in puts it there).
// Everyone else is skipped, and the reason goes in the run's log: no email,
// unsubscribed, do-not-email, do-not-contact, or "didn't ask for email" (a
// signer who left the box unticked, a voter rated 1 at the door). With
// email not connected the run waits ("Waiting — email isn't connected") and
// a fresh job looks again every hour; nothing pretends to send, and no retry
// attempts are spent. A provider refusal is tried again hourly, three times
// in all, then logged as failed and the run moves on.
//
// Sending is two writes around the provider call: (1) the step records
// 'sending' and commits; (2) the email goes, outside any transaction, keyed
// by the run's token and step so the provider sends it once; (3) a second
// write records what the provider said and moves the run on. A job retried
// after (1) finds 'sending' and never sends again by itself: the log says
// "not sure it went" and the run moves on.
//
// Text steps go through the campaign's texting (ext/texting), by its rules:
// never to a number that replied STOP — or asked to stop in words ("No
// thanks, stop"), which the Inbox only flags for a person to decide on, as
// nobody reads the thread before a ladder sends — someone tagged
// do-not-text or do-not-contact, someone who said no to texts on the
// website, or someone a teammate is texting right now (one campaign
// conversation per number) —
// skipped, with the reason in the log. Outside the hours texts may go the
// run waits for them ("Waiting for texting hours"); with texting not
// connected it waits and looks again hourly. Each text names the campaign
// (checked when the ladder is saved), ends "Reply STOP to opt out", and is
// filed in the Inbox as the campaign's own conversation, so a reply (or a
// STOP) lands where the desk reads it. Sent in the same two writes as an
// email; a text is never tried twice by itself (texts carry no key the
// provider could use to send one once).
//
// "Send to a web address" steps post one small signed message about the
// person to the address the desk typed (webhook.js): their email or mobile
// only when an email or a text step could reach them, nothing at all for
// do-not-contact. Sent in the same two writes as an email, 5 seconds at
// most; an address that doesn't take it is tried again after a minute,
// then after five more — three tries in all — then logged as failed and
// the run moves on. Each try carries the same key (the run and the step),
// so a receiver that got one after all can tell. A redirect is never
// followed and never tried again (the same one would come back). The job
// runner isn't made to wait for an address: the step is handed back to it,
// whatever is queued behind goes on at once, and the steps for one address
// go one at a time in a line of their own (runStepJob). An address that has
// stopped answering is left alone for five minutes (webhook.js), so nobody
// in its line waits out the silence: whoever reaches the step meanwhile
// waits for the five minutes to end, with no try used up ("Waiting — the
// address isn't answering"), and half an hour after reaching the step it
// ends there as failed.
// Two things never go to a web address at all. A sample person (isSample):
// the step is skipped and the run moves on. And anything from staging or
// the demo (sendHook): those two servers hold made-up people only, so the
// step and "Send a test" make no call there and say so.
//
// An answer that comes in after the run has ended (someone taken off, or
// their goal reached, while the email or the address was being called) is
// logged after the end, with no promise of another try: nothing will.
//
// Goals: a ladder may have one (came to a shift, gave, became a member,
// voted). The events hook takes anyone who does it off every ladder with
// that goal at once, whatever step they are on — on or off — and each step
// looks again before it runs.
import { setting } from '@base-win/shared/old-names';
import { newId, runAction } from '../../lib/events.js';
import { enqueueJob, cancelJobs } from '../../lib/jobs.js';
import { emailConfigured, sendEmail, textConfigured, unsubscribeHeaders } from '../../lib/notify.js';
import { DEFAULT_TZ } from '../../lib/org.js';
import { campaignDay } from '../../lib/gifts.js';
import { e164, withFooter, withAuthorized, localMinutes, now as textClock } from '../texting/rules.js';
import { footOf, footLines, authLines } from '../abtests/send.js';
import { authorizedOf, autoMissing } from '../../lib/authorized.js';
import {
  settingsFor, quietState, applyOptOut, inTouch, isFirstOut, tzOf,
} from '../texting/store.js';
import { sendSms, publicBase } from '../texting/twilio.js';
import { hasTable } from '../webdid/words.js';
import { whyNot } from '../../lib/reach.js';
import { envName, onSampleEnv } from '../../lib/envname.js';
import { demoOn } from '../../lib/demoguard.js';
import {
  parseJson, tagsOf, sameTag, isDnc, fillIn, waitMs,
} from './shape.js';
import { answerEntry, hookBody, postHook, secretNo, signingSecret, silentUntil } from './webhook.js';

export const JOB = 'ladder.step';
export const STEP_ACTION = 'ladder.step';
const HOUR = 3600_000;
const EMAIL_TRIES = 3;
const HOOK_TRIES = 3;
// After a try at a web address that failed: again in a minute, then in five.
const HOOK_BACKOFF = [60_000, 5 * 60_000];
// How long someone may wait for an address that has stopped answering.
const HOOK_WAIT_MAX = 30 * 60_000;
const LOG_KEEP = 50;
// Writes that never start a ladder (gifts brought in from another tool's
// file, and settled from its pile, among them: ext/giftimport).
const QUIET_ACTIONS = new Set(['sample.load', 'sample.clear', 'import.persons', 'gift.import', 'gift.importSettle']);
const YES_RATINGS = new Set(['1', '2']);

const iso = (ms) => new Date(ms).toISOString();
const lower = (s) => String(s || '').trim().toLowerCase();

// ── Who is never sent to a web address, and where from ──

// A sample person ("Load sample data", routes/data.js): one who carries the
// sample's tag, or whose id the load wrote down in the campaign's settings.
// The load itself never starts a ladder (QUIET_ACTIONS, and the mark on
// each of its events), but a later write about one of them does: a tag
// added by hand is a write like any other. Nothing about a made-up person
// goes to another tool, so the step asks about the person, not about the
// write that put them there. One a Clear kept (a record of yours hangs on
// them) is no longer marked either way, and is sent like anyone.
const SAMPLE_TAG = 'sample';
export const isSample = (person, settings) => {
  if (tagsOf(person).some((t) => sameTag(t, SAMPLE_TAG))) return true;
  const made = settings?.sample?.ids?.persons;
  return Array.isArray(made) && made.some((id) => lower(id) === lower(person?.id));
};
// A sample loaded before the load wrote its ids down (settings.sample with
// none) is read as "Clear sample data" reads it (routes/data.js
// legacySampleIds): the people it made carry its own instant, the same as
// its 'sample.load' event. Asked through the person's own first event, so
// for anyone a load didn't make the latest load is never looked for.
const madeByOlderLoad = async (tx, ws, person, settings) => {
  const marks = settings?.sample;
  if (!marks || typeof marks !== 'object' || marks.ids) return false;
  return Boolean((await tx.query(
    `select 1 from events e
      where e.workspace_id = $1 and e.entity_type = 'person' and e.entity_id = $2 and e.op = 'create' and e.action = 'sample.load'
        and e.server_ts = (select server_ts from events where workspace_id = $1 and action = 'sample.load' order by seq desc limit 1)`,
    [ws, person.id],
  )).rows[0]);
};

// The one way a message reaches the sender (webhook.js postHook), for a
// step and for "Send a test" alike. On staging and on the demo, by the
// server's name (lib/envname.js), nothing is sent: no call is made, no name
// is looked up, and the tests' stand-in receiver is not a way round it. The
// answer is the sender's own "never will be" (final), and says which server
// it was: the log reads "Staging: not sent" or "Demo: not sent". The demo
// that gives every visitor a private sample is refused in the sender
// itself, which also counts the refusal (lib/demoguard.js), so it is left
// to it. A client's server, and a developer's machine, send as they always did.
export const sendsNothing = () => (!demoOn() && onSampleEnv() ? envName() : null);
export const sendHook = async (args) => {
  const here = sendsNothing();
  return here ? { ok: false, final: true, why: here } : postHook(args);
};

// ── Scheduling ──

// Put a run on `step` and schedule that step: now, or at `at` (ms since
// epoch). A new token retires every job scheduled for this run before.
export const schedule = async (tx, run, { step, at = null, wait = null }) => {
  const token = newId();
  await tx.query(
    `update ladder_runs set step = $3, status = 'active', wait = $4, next_at = $5, token = $6, updated_at = now()
     where id = $1 and workspace_id = $2`,
    [run.id, run.workspace_id, step, wait, at ? iso(at) : null, token],
  );
  await enqueueJob(tx, {
    workspaceId: run.workspace_id, kind: JOB, runAt: at ? iso(at) : null,
    payload: { run_id: run.id, ladder_id: run.ladder_id, step, token },
  });
  return token;
};

// Turning a ladder off: every run on it holds its place (step, and the end of
// a wait), and its pending jobs are cancelled.
export const pauseLadder = async (tx, workspaceId, ladderId) => {
  const paused = (await tx.query(
    `update ladder_runs set status = 'paused', token = null, updated_at = now()
     where workspace_id = $1 and ladder_id = $2 and status = 'active' returning id`,
    [workspaceId, ladderId],
  )).rows.length;
  await cancelJobs(tx, { workspaceId, kind: JOB, where: { ladder_id: ladderId } });
  return paused;
};

// Turning it back on: each paused run picks up at the same step — a wait
// that hasn't ended yet still ends when it would have.
export const resumeLadder = async (tx, workspaceId, ladderId) => {
  const runs = (await tx.query(
    `select id, workspace_id, ladder_id, step, wait, next_at from ladder_runs
     where workspace_id = $1 and ladder_id = $2 and status = 'paused'`,
    [workspaceId, ladderId],
  )).rows;
  for (const r of runs) {
    const end = r.next_at ? new Date(r.next_at).getTime() : 0;
    const later = r.wait === 'time' && end > Date.now();
    await schedule(tx, r, { step: r.step, at: later ? end : null, wait: later ? 'time' : r.wait === 'time' ? null : r.wait });
  }
  return runs.length;
};

// Take one person off a ladder (desk) or end a run (Stop, last step).
export const endRun = async (tx, run) => {
  await tx.query(
    `update ladder_runs set status = 'done', wait = null, next_at = null, token = null,
       finished_at = now(), updated_at = now()
     where id = $1 and workspace_id = $2`,
    [run.id, run.workspace_id],
  );
  await cancelJobs(tx, { workspaceId: run.workspace_id, kind: JOB, where: { run_id: run.id } });
};

export const appendLog = async (tx, run, entry) => {
  const log = [...parseJson(run.log, []), { ...entry, at: new Date().toISOString() }].slice(-LOG_KEEP);
  run.log = log;
  await tx.query('update ladder_runs set log = $3, updated_at = now() where id = $1 and workspace_id = $2',
    [run.id, run.workspace_id, JSON.stringify(log)]);
};

// ── Enrolling (the events hook) ──

const findPerson = async (tx, ws, { email, phone, name }) => {
  const em = lower(email);
  if (em) {
    return (await tx.query(
      'select id from persons where workspace_id = $1 and lower(email) = $2 and deleted_at is null order by created_at limit 1',
      [ws, em],
    )).rows[0]?.id || null;
  }
  if (phone && name) {
    return (await tx.query(
      `select id from persons where workspace_id = $1 and phone = $2 and lower(name) = lower($3) and deleted_at is null
       order by created_at limit 1`,
      [ws, phone, name],
    )).rows[0]?.id || null;
  }
  return null;
};

// A signer who ticked "Email me updates" joins the list in the signature's
// write, before they exist as a person; the person comes a moment later.
const firstGift = async (tx, ws, personId, giftId) => (await tx.query(
  'select count(*)::int as n from gifts where workspace_id = $1 and person_id = $2 and deleted_at is null and id <> $3',
  [ws, personId, giftId],
)).rows[0].n === 0;

// Tags people got in this transaction (noted by the persons trigger), plus a
// sweep of any an untracked write left behind.
const takeTagChanges = async (tx, ws) => (await tx.query(
  `delete from ladder_tag_changes
   where workspace_id = $1 and (tx = txid_current() or created_at < now() - interval '1 hour')
   returning person_id, added, (tx = txid_current()) as mine`,
  [ws],
)).rows.filter((r) => r.mine).map((r) => ({ personId: r.person_id, added: parseJson(r.added, []) }));

// A shift booking's move, from its event (the core's shift.assign / join /
// leave / setStatus, ext/volunteers' shift.add): 'booked' (a new booking, or
// booked again after "Can't make it" or a no-show — never booked → confirmed),
// 'attended' (checked in: "Here") or 'no_show'; null for anything else.
const BOOKED = new Set(['assigned', 'confirmed']);
const shiftMove = (e) => {
  const p = e.payload || {};
  if (e.op === 'create') return BOOKED.has(p.status ?? 'assigned') ? 'booked' : null;
  if (e.op !== 'update' || typeof p.status !== 'string' || p.status === p.from) return null;
  if (p.status === 'completed') return 'attended';
  if (p.status === 'no_show') return 'no_show';
  // A self-booking again ("Count me in" after "Can't make it") carries self, no from.
  if (BOOKED.has(p.status) && (['declined', 'no_show'].includes(p.from) || (p.self && p.from == null && p.status === 'confirmed'))) return 'booked';
  return null;
};
const SHIFT_TRIGGER = { booked: 'shift_booked', attended: 'shift_attended', no_show: 'shift_no_show' };
const EVENT_TRIGGERS = new Set(['event_registered', 'event_attended', 'event_no_show', 'event_bought']);

// The person and shift of bookings named only by id (an update's payload
// carries the status, not who).
const bookingsOf = async (tx, ws, ids) => (ids.length ? new Map((await tx.query(
  'select id, person_id, shift_id from shift_assignments where workspace_id = $1 and id = any($2::uuid[])', [ws, ids],
)).rows.map((r) => [r.id, r])) : new Map());

// What just happened, as { personId, kind, ref } facts.
const factsOf = async (tx, meta, events, kinds) => {
  const ws = meta.workspaceId;
  const out = [];
  const add = (personId, kind, ref = null, lang = null) => {
    if (personId && kinds.has(kind)) out.push({ personId, kind, ref: ref == null ? null : String(ref), ...(lang ? { lang } : {}) });
  };
  const shiftEvents = [];
  const ticketEvents = [];
  for (const e of events) {
    const p = e.payload || {};
    if (p.sample) continue;
    if (e.entityType === 'subscription'
        && ((e.op === 'create' && p.status !== 'unsubscribed') || (e.op === 'update' && p.status === 'subscribed'))) {
      if (kinds.has('newsletter') && p.email) add(await findPerson(tx, ws, { email: p.email }), 'newsletter');
    } else if (e.entityType === 'person' && e.op === 'create') {
      const tags = Array.isArray(p.tags) ? p.tags.map(String) : [];
      for (const t of tags) add(e.entityId, 'tag', t);
    } else if (e.entityType === 'gift' && e.op === 'create' && p.person_id) {
      if (kinds.has('donation') && await firstGift(tx, ws, p.person_id, e.entityId)) add(p.person_id, 'donation');
      add(p.person_id, 'gift');
    } else if (e.entityType === 'contact' && (e.op === 'create' || e.op === 'update') && YES_RATINGS.has(String(p.rating))) {
      // update: a rating that finished the visit's "Save answers" contact.
      add(p.person_id, 'rating');
    } else if (e.entityType === 'site_action' && e.op === 'create' && p.person_id) {
      // SITE.md: { kind, person_id, campaign_id, … } — a ladder on the kind
      // ("signed a petition") or on the one petition or pledge.
      // In the website language it was done in (TR; English when the event doesn't say).
      add(p.person_id, 'web', p.kind, p.lang || 'en');
      if (p.campaign_id) add(p.person_id, 'web', `campaign:${String(p.campaign_id).toLowerCase()}`, p.lang || 'en');
    } else if (e.entityType === 'membership' && e.op === 'create' && p.person_id) {
      // A membership term (ext/membership). A teammate joining the campaign
      // is a 'membership' too, with no person_id.
      add(p.person_id, 'member');
    } else if (e.entityType === 'survey_response' && e.op === 'create' && p.person_id) {
      add(p.person_id, 'survey', p.survey_id);
    } else if (e.entityType === 'shift_assignment' && SHIFT_TRIGGER[shiftMove(e)] && kinds.has(SHIFT_TRIGGER[shiftMove(e)])) {
      shiftEvents.push(e);
    } else if (e.entityType === 'ticket_order' || e.entityType === 'ticket') {
      ticketEvents.push(e);
    }
  }
  // Events (ext/gatherings): a booking made (free, a waiting list's places
  // claimed, or paid for), a place used, a place not used. ref: the event.
  if (ticketEvents.length && [...EVENT_TRIGGERS].some((k) => kinds.has(k))) {
    for (const e of ticketEvents) {
      const p = e.payload || {};
      if (e.entityType === 'ticket_order') {
        const booked = (e.op === 'create' && p.status === 'free') || (e.op === 'update' && (p.status === 'paid' || (p.status === 'free' && p.claimed)));
        if (!booked) continue;
        const o = e.op === 'create' ? { person_id: p.person_id, gathering_id: p.gathering_id }
          : (await tx.query('select person_id, gathering_id from ticket_orders where id = $1 and workspace_id = $2', [e.entityId, ws])).rows[0];
        if (!o?.person_id) continue;
        add(o.person_id, 'event_registered', o.gathering_id);
        if (p.status === 'paid') add(o.person_id, 'event_bought', o.gathering_id);
      } else if (e.op === 'update' && (p.status === 'checked_in' || p.status === 'no_show')) {
        const t = (await tx.query('select person_id, gathering_id from tickets where id = $1 and workspace_id = $2', [e.entityId, ws])).rows[0];
        if (t?.person_id) add(t.person_id, p.status === 'checked_in' ? 'event_attended' : 'event_no_show', t.gathering_id);
      }
    }
  }
  if (shiftEvents.length) {
    const rows = await bookingsOf(tx, ws, shiftEvents.filter((e) => e.op === 'update').map((e) => e.entityId));
    for (const e of shiftEvents) {
      const row = e.op === 'create' ? e.payload : rows.get(e.entityId);
      if (row?.person_id) add(row.person_id, SHIFT_TRIGGER[shiftMove(e)], row.shift_id);
    }
  }
  if (kinds.has('tag') && events.some((e) => e.entityType === 'person' && e.op === 'update')) {
    for (const r of await takeTagChanges(tx, ws)) for (const t of r.added) add(r.personId, 'tag', t);
  }
  return out;
};

// ── Goals ──

// Whether a run's person has done its ladder's goal. since: when they were
// put on it (a run's started_at), or null when they are about to be — then
// only "voted" can already be true. Gifts, memberships and shifts count
// from strictly after the run started, so the gift that started a "gave"
// ladder never ends it in the same breath.
export const goalMet = async (tx, ws, personId, goal, since = null) => {
  if (goal === 'voted') {
    return Boolean((await tx.query(
      'select voted_at from persons where id = $1 and workspace_id = $2', [personId, ws],
    )).rows[0]?.voted_at);
  }
  if (!since) return false;
  const one = async (sql) => Boolean((await tx.query(sql, [ws, personId, since])).rows[0]);
  if (goal === 'gift') {
    // A gift brought in from another tool's file (ext/giftimport) is on the
    // books today whenever it was given: it counts by the day it was given
    // (the campaign's calendar), so a gift from long before ends nothing.
    const tz = (await tx.query(`select settings->>'tz' as tz from workspaces where id = $1`, [ws])).rows[0]?.tz;
    return Boolean((await tx.query(
      `select 1 from gifts where workspace_id = $1 and person_id = $2 and deleted_at is null
          and case when coalesce(attrs->>'source', '') = 'import' then date >= $4::date else created_at > $3 end
        limit 1`,
      [ws, personId, since, campaignDay(since, tz || DEFAULT_TZ)],
    )).rows[0]);
  }
  if (goal === 'member') {
    if (!(await hasTable(tx, 'member_terms'))) return false;
    return one('select 1 from member_terms where workspace_id = $1 and person_id = $2 and voided_at is null and created_at > $3 limit 1');
  }
  if (goal === 'shift_attended') {
    // Checked in on a shift that ended after they were put on the ladder.
    return one(`select 1 from shift_assignments a join shifts s on s.id = a.shift_id
      where a.workspace_id = $1 and a.person_id = $2 and a.status = 'completed' and coalesce(s.ends_at, s.starts_at) > $3 limit 1`);
  }
  return false;
};

// Who in this write did a goal: { goal → Set(person ids) } — and
// broughtIn: whose gift came in from another tool's file (ext/giftimport),
// which reaches "gave" only if it was given since they were put on.
const goalFactsOf = async (tx, ws, events, goals) => {
  const who = Object.fromEntries([...goals].map((g) => [g, new Set()]));
  const broughtIn = new Set();
  const add = (goal, personId) => { if (personId && who[goal]) who[goal].add(personId); };
  const attended = [];
  for (const e of events) {
    const p = e.payload || {};
    if (p.sample) continue;
    if (e.entityType === 'gift' && e.op === 'create' && p.source === 'import') { if (p.person_id && who.gift) broughtIn.add(p.person_id); }
    else if (e.entityType === 'gift' && e.op === 'create') add('gift', p.person_id);
    else if (e.entityType === 'membership' && e.op === 'create') add('member', p.person_id);
    else if (e.entityType === 'voted_mark' && e.op === 'create' && p.voted === true) add('voted', p.person_id);
    else if (e.entityType === 'person' && (e.op === 'create' || e.op === 'update') && p.voted_at) add('voted', e.entityId);
    else if (e.entityType === 'shift_assignment' && who.shift_attended && shiftMove(e) === 'attended') attended.push(e.entityId);
  }
  if (attended.length) for (const r of (await bookingsOf(tx, ws, attended)).values()) add('shift_attended', r.person_id);
  return { who, broughtIn };
};

// Off every ladder whose goal they just did — paused runs too: they did the
// thing, so the ladder won't pick them up again when it's back on.
const reachGoals = async (tx, meta, events, goals) => {
  const ws = meta.workspaceId;
  const emits = [];
  const { who, broughtIn } = await goalFactsOf(tx, ws, events, goals);
  for (const [goal, people] of Object.entries(who)) {
    const maybe = goal === 'gift' ? [...broughtIn].filter((id) => !people.has(id)) : [];
    if (!people.size && !maybe.length) continue;
    const runs = (await tx.query(
      `select r.id, r.workspace_id, r.ladder_id, r.person_id, r.step, r.log, r.started_at from ladder_runs r
       join ladders l on l.id = r.ladder_id and l.workspace_id = r.workspace_id and l.deleted_at is null and l.goal = $2
       where r.workspace_id = $1 and r.status <> 'done' and r.person_id = any($3::uuid[])
       for update of r`,
      [ws, goal, [...people, ...maybe]],
    )).rows;
    for (const run of runs) {
      if (!people.has(run.person_id) && !(await goalMet(tx, ws, run.person_id, goal, run.started_at))) continue;
      await endRun(tx, run);
      await appendLog(tx, run, { step: Number(run.step), kind: 'end', result: 'goal', goal });
      emits.push(['ladder_run', run.id, 'update', {
        ladder_id: run.ladder_id, person_id: run.person_id, status: 'done', reason: 'goal', goal,
      }]);
    }
  }
  return emits;
};

const matches = (ladder, fact) => {
  if (ladder.trigger_kind !== fact.kind) return false;
  if (ladder.trigger_lang && fact.kind === 'web' && (fact.lang || 'en') !== ladder.trigger_lang) return false;
  if (!ladder.trigger_ref) return fact.kind !== 'tag';
  return fact.kind === 'tag' ? sameTag(ladder.trigger_ref, fact.ref) : ladder.trigger_ref === fact.ref;
};

const enroll = async (tx, meta, ladder, fact, emits) => {
  const prev = (await tx.query(
    `select status from ladder_runs where workspace_id = $1 and ladder_id = $2 and person_id = $3
     order by started_at desc limit 1`,
    [meta.workspaceId, ladder.id, fact.personId],
  )).rows[0];
  // Once per ladder; again only if the ladder allows it, their last run is
  // over, and it wasn't a ladder's own step that would put them back on.
  if (prev && (prev.status !== 'done' || !ladder.reentry || meta.action === STEP_ACTION)) return;
  const person = (await tx.query(
    'select id from persons where id = $1 and workspace_id = $2 and deleted_at is null',
    [fact.personId, meta.workspaceId],
  )).rows[0];
  if (!person) return;
  // Already there (they voted): a ladder that ends at its goal has nothing for them.
  if (ladder.goal && await goalMet(tx, meta.workspaceId, fact.personId, ladder.goal)) return;
  const id = newId();
  const token = newId();
  await tx.query(
    `insert into ladder_runs (id, workspace_id, ladder_id, person_id, step, status, token, trigger_note)
     values ($1, $2, $3, $4, 0, 'active', $5, $6)`,
    [id, meta.workspaceId, ladder.id, fact.personId, token, fact.ref ? `${fact.kind}:${fact.ref}` : fact.kind],
  );
  await enqueueJob(tx, {
    workspaceId: meta.workspaceId, kind: JOB,
    payload: { run_id: id, ladder_id: ladder.id, step: 0, token },
  });
  emits.push(['ladder_run', id, 'create', {
    ladder_id: ladder.id, person_id: fact.personId, trigger: fact.kind, ref: fact.ref, again: Boolean(prev),
  }]);
};

const enrollAll = async (tx, meta, events, ladders) => {
  const facts = await factsOf(tx, meta, events, new Set(ladders.map((l) => l.trigger_kind)));
  const emits = [];
  const seen = new Set();
  for (const fact of facts) {
    for (const ladder of ladders) {
      const key = `${ladder.id}|${fact.personId}`;
      if (seen.has(key) || !matches(ladder, fact)) continue;
      seen.add(key);
      await enroll(tx, meta, ladder, fact, emits);
    }
  }
  return emits;
};

// Every write passes through here, so a campaign with no ladder on (and no
// ladder with a goal) costs one small read. A fault past that must never
// cost anyone their door knock or signature: enrolling runs under a
// savepoint, and its events join the chain only if it all went through.
// (Tags noted by an import or the sample load are never read as "got a
// tag"; the next read sweeps them after an hour.) Goals are reached first —
// an import of who voted takes them off too — then the write's facts put
// people on.
export const onEvents = async (tx, meta, events) => {
  const ladders = (await tx.query(
    `select id, trigger_kind, trigger_ref, trigger_lang, reentry, active, goal from ladders
     where workspace_id = $1 and deleted_at is null and (active or goal is not null) order by created_at`,
    [meta.workspaceId],
  )).rows;
  if (ladders.length === 0) return;
  const goals = new Set(ladders.map((l) => l.goal).filter(Boolean));
  const on = QUIET_ACTIONS.has(meta.action) ? [] : ladders.filter((l) => l.active);
  if (!goals.size && !on.length) return;
  await tx.query('savepoint ladders_enroll');
  try {
    const emits = goals.size ? await reachGoals(tx, meta, events, goals) : [];
    if (on.length) emits.push(...await enrollAll(tx, meta, events, on));
    await tx.query('release savepoint ladders_enroll');
    for (const e of emits) meta.emit(...e);
  } catch (err) {
    await tx.query('rollback to savepoint ladders_enroll');
    await tx.query('release savepoint ladders_enroll');
    console.error('ladders: enrolling skipped —', err.message);
  }
};

// ── Running a step (the job) ──

const loadStepContext = async (tx, job) => {
  const { run_id: runId, step, token } = job.payload || {};
  const run = (await tx.query(
    'select * from ladder_runs where id = $1 and workspace_id = $2 for update',
    [runId, job.workspace_id],
  )).rows[0];
  if (!run || run.status !== 'active' || Number(run.step) !== Number(step) || String(run.token) !== String(token)) return null;
  const ladder = (await tx.query(
    `select l.*, w.name as campaign, w.settings as campaign_settings from ladders l join workspaces w on w.id = l.workspace_id
     where l.id = $1 and l.workspace_id = $2`,
    [run.ladder_id, job.workspace_id],
  )).rows[0];
  if (!ladder || ladder.deleted_at || !ladder.active) return null;
  const person = (await tx.query(
    `select id, name, first_name, last_name, email, phone, postal, tags from persons
     where id = $1 and workspace_id = $2 and deleted_at is null`,
    [run.person_id, job.workspace_id],
  )).rows[0];
  // The campaign as the texting rules read it (its time zone, for the hours).
  const workspace = { id: job.workspace_id, name: ladder.campaign, settings: parseJson(ladder.campaign_settings, {}) };
  return { run, ladder, person, workspace, steps: parseJson(ladder.steps, []), step: Number(step) };
};

const record = async (c, entry) => {
  await appendLog(c.tx, c.run, { step: c.step, ...entry });
  c.emit('ladder_run', c.run.id, 'update', {
    ladder_id: c.run.ladder_id, person_id: c.run.person_id, step: c.step, ...entry,
  });
};

const finish = async (c, reason) => {
  await endRun(c.tx, c.run);
  await appendLog(c.tx, c.run, { step: c.step, kind: 'end', result: reason });
  c.emit('ladder_run', c.run.id, 'update', {
    ladder_id: c.run.ladder_id, person_id: c.run.person_id, status: 'done', reason,
  });
  return { done: reason };
};

// On to the next step, now — or finish if this was the last one.
const next = async (c) => {
  const n = c.step + 1;
  if (n >= c.steps.length) return finish(c, 'finished');
  await schedule(c.tx, c.run, { step: n });
  return { next: n };
};

// Why an email step won't email this person, or null. Who may be emailed is
// decided in one place (lib/reach.js): a ladder's email goes only to an
// address on the newsletter list as subscribed — never one that left it,
// do-not-email or do-not-contact, or one that bounced for good or reported
// spam (the suppression list, ext/mail).
const skipReason = (tx, ws, person) => whyNot(tx, 'email', 'ladder', {
  workspaceId: ws, personId: person.id, email: person.email, tags: tagsOf(person),
});

// The same step again in `ms` (email not connected, a provider refusal).
const again = (c, ms, extra = {}) => enqueueJob(c.tx, {
  workspaceId: c.run.workspace_id, kind: JOB, runAt: iso(Date.now() + ms),
  payload: { run_id: c.run.id, ladder_id: c.run.ladder_id, step: c.step, token: c.run.token, ...extra },
});

// Why this person may not be texted at all, or null. Who may be texted is
// decided in one place (lib/reach.js): never do-not-contact or do-not-text,
// a number that can't be texted or replied STOP, one that asked to stop in
// words (a reply only flagged for the desk — nobody reads the thread before
// a ladder sends), or someone whose last word on the website was no to
// texts. Also what decides whether a "Send to a web address" step may pass
// their mobile on.
const noTextReason = (tx, ws, person) => whyNot(tx, 'text', 'ladder', {
  workspaceId: ws, personId: person.id, phone: person.phone, tags: tagsOf(person),
});

// Why a text step won't text this person, or null — the texting module's
// rules (ext/texting): the above, and one campaign conversation per number
// (a teammate texting them lately).
const textSkip = async (tx, ws, person) => (await noTextReason(tx, ws, person))
  || (await inTouch(tx, ws, e164(person.phone), null) ? 'in_conversation' : null);

// When the hours texts may go open next, from now in the campaign's time
// (the text blast's rule): later today, or tomorrow at the day's start. A
// weekday's start used for a Saturday is caught when the step looks again.
const opensAt = (quiet, workspace) => {
  const t = textClock();
  const nowMin = localMinutes(t, tzOf(workspace));
  const wait = nowMin < quiet.from * 60 ? quiet.from * 60 - nowMin : 24 * 60 - nowMin + quiet.from * 60;
  return new Date(t.getTime() + Math.max(wait, 1) * 60_000);
};

const STEPS = {
  wait: async (c, s) => {
    const until = Date.now() + waitMs(s);
    await record(c, { kind: 'wait', result: 'waiting', until: iso(until) });
    await schedule(c.tx, c.run, { step: c.step + 1, at: until, wait: 'time' });
    return { waitUntil: iso(until) };
  },

  email: async (c, s, attempt) => {
    const { tx, run, person } = c;
    // Handed to the provider by an earlier try that never recorded the
    // answer: it may have gone. Never again by itself.
    if (run.wait === 'sending') {
      await tx.query('update ladder_runs set wait = null where id = $1', [run.id]);
      await record(c, { kind: 'email', result: 'unsure' });
      return next(c);
    }
    const skip = await skipReason(tx, run.workspace_id, person);
    if (skip) {
      await record(c, { kind: 'email', result: 'skipped', reason: skip });
      return next(c);
    }
    if (!emailConfigured()) {
      // Logged once, when the run starts waiting; the hourly looks write nothing.
      if (run.wait !== 'email') {
        await tx.query("update ladder_runs set wait = 'email', next_at = null where id = $1", [run.id]);
        await record(c, { kind: 'email', result: 'waiting', reason: 'email_not_connected' });
      }
      await again(c, HOUR);
      return { waiting: 'email' };
    }
    const base = (setting('BASE_PUBLIC_URL') || c.ladder.public_url || '').replace(/\/$/, '');
    const fill = { person, campaign: c.ladder.campaign };
    const unsubscribe = `${base}/lu/${run.id}`;
    // The lines under every campaign email (abtests/send.js footOf): the
    // mailing address, the contact, "Authorized by …" (and its approved
    // words for a ladder in another language). Text only, as always. A
    // line the step's words already carry (typed in before ladders added
    // it) is not said again.
    const foot = await footOf(tx, run.workspace_id, 'email-ladder', { lang: c.ladder.trigger_lang || 'en' });
    const body = fillIn(s.body, fill);
    const more = [...footLines(foot), ...authLines(foot).filter((l) => !body.includes(l))].map((l) => `${l}.\n`).join('');
    // An automatic send can't ask "Send without it": it goes, and says so
    // on the entry that records it went (deliver), once, whatever the tries.
    const missing = autoMissing(foot.line);
    // 1. Claim the send: 'sending', committed before the provider is called.
    await tx.query("update ladder_runs set wait = 'sending', updated_at = now() where id = $1", [run.id]);
    run.wait = 'sending';
    await record(c, { kind: 'email', result: 'sending' });
    return {
      send: {
        run_id: run.id, step: c.step, token: String(run.token), attempt, authMissing: missing,
        to: person.email,
        subject: fillIn(s.subject, fill),
        // Every ladder email says who sent it and carries the reader's own
        // unsubscribe (it takes them off the newsletter too), in the text and
        // as the mail app's own Unsubscribe button.
        text: `${body}\n\n—\nSent by ${c.ladder.campaign}.\n${more}Unsubscribe: ${unsubscribe}`,
        headers: unsubscribeHeaders(unsubscribe),
      },
    };
  },

  text: async (c, s) => {
    const { tx, run, person } = c;
    const ws = run.workspace_id;
    // Handed to the provider by an earlier try that never recorded the
    // answer: it may have gone. Never again by itself.
    if (run.wait === 'sending') {
      await tx.query('update ladder_runs set wait = null where id = $1', [run.id]);
      await record(c, { kind: 'text', result: 'unsure' });
      return next(c);
    }
    const skip = await textSkip(tx, ws, person);
    if (skip) {
      await record(c, { kind: 'text', result: 'skipped', reason: skip });
      return next(c);
    }
    if (!textConfigured()) {
      // Logged once, when the run starts waiting; the hourly looks write nothing.
      if (run.wait !== 'text') {
        await tx.query("update ladder_runs set wait = 'text', next_at = null where id = $1", [run.id]);
        await record(c, { kind: 'text', result: 'waiting', reason: 'text_not_connected' });
      }
      await again(c, HOUR);
      return { waiting: 'text' };
    }
    const quiet = quietState(await settingsFor(tx, ws), c.workspace);
    if (quiet.now) {
      // Held until the hours open, said once ("Waiting for texting hours").
      const at = opensAt(quiet, c.workspace);
      if (run.wait !== 'quiet') await record(c, { kind: 'text', result: 'waiting', reason: 'quiet_hours', until: iso(at) });
      await schedule(tx, run, { step: c.step, at: at.getTime(), wait: 'quiet' });
      return { waiting: 'quiet', until: iso(at) };
    }
    // "Authorized by …" before the opt-out line (shared/site/authorized.js),
    // with its approved words for a ladder in another language.
    const auth = await authorizedOf(tx, ws, { channel: 'sms-ladder', lang: c.ladder.trigger_lang || 'en' });
    // Without the line after its date: said on the entry that records it
    // went (deliverText), never on a text Twilio refused.
    const missing = autoMissing(auth);
    // 1. Claim the send: 'sending', committed before the provider is called.
    await tx.query("update ladder_runs set wait = 'sending', next_at = null, updated_at = now() where id = $1", [run.id]);
    run.wait = 'sending';
    await record(c, { kind: 'text', result: 'sending' });
    return {
      sendText: {
        run_id: run.id, step: c.step, person_id: person.id, ladder_id: run.ladder_id, authMissing: missing,
        to: e164(person.phone),
        // Who it's from is in the words (checked on save); the opt-out line on each.
        body: withFooter(withAuthorized(fillIn(s.body, { person, campaign: c.ladder.campaign }), auth)),
      },
    };
  },

  tag: async (c, s) => {
    const tags = tagsOf(c.person);
    if (!tags.some((t) => sameTag(t, s.tag))) {
      const nextTags = [...tags, s.tag];
      await c.tx.query('update persons set tags = $3, updated_at = now() where id = $1 and workspace_id = $2',
        [c.person.id, c.run.workspace_id, JSON.stringify(nextTags)]);
      c.emit('person', c.person.id, 'update', { tags: nextTags, source: 'ladder', ladder_id: c.run.ladder_id });
    }
    await record(c, { kind: 'tag', result: 'done', tag: s.tag });
    return next(c);
  },

  untag: async (c, s) => {
    const tags = tagsOf(c.person);
    if (tags.some((t) => sameTag(t, s.tag))) {
      const nextTags = tags.filter((t) => !sameTag(t, s.tag));
      await c.tx.query('update persons set tags = $3, updated_at = now() where id = $1 and workspace_id = $2',
        [c.person.id, c.run.workspace_id, JSON.stringify(nextTags)]);
      c.emit('person', c.person.id, 'update', { tags: nextTags, source: 'ladder', ladder_id: c.run.ladder_id });
    }
    await record(c, { kind: 'untag', result: 'done', tag: s.tag });
    return next(c);
  },

  followup: async (c, s) => {
    if (isDnc(c.person)) {
      await record(c, { kind: 'followup', result: 'skipped', reason: 'do_not_contact' });
      return next(c);
    }
    const id = newId();
    const text = fillIn(s.text, { person: c.person, campaign: c.ladder.campaign });
    await c.tx.query(
      `insert into ladder_followups (id, workspace_id, ladder_id, run_id, person_id, text)
       values ($1, $2, $3, $4, $5, $6)`,
      [id, c.run.workspace_id, c.run.ladder_id, c.run.id, c.person.id, text],
    );
    c.emit('ladder_followup', id, 'create', {
      ladder_id: c.run.ladder_id, run_id: c.run.id, person_id: c.person.id, text,
    });
    await record(c, { kind: 'followup', result: 'done', followup_id: id });
    return next(c);
  },

  stop: async (c) => finish(c, 'stopped'),

  webhook: async (c, s, attempt, at) => {
    const { tx, run, person } = c;
    const ws = run.workspace_id;
    // Handed to the address by an earlier try that never recorded the
    // answer: it may have arrived. Never again by itself.
    if (run.wait === 'sending') {
      await tx.query('update ladder_runs set wait = null where id = $1', [run.id]);
      await record(c, { kind: 'webhook', label: s.label, result: 'unsure' });
      return next(c);
    }
    // Asked not to be contacted: nothing about them leaves base.win.
    if (isDnc(person)) {
      await record(c, { kind: 'webhook', label: s.label, result: 'skipped', reason: 'do_not_contact' });
      return next(c);
    }
    // A sample person: made up, so nothing about them goes to another tool.
    if (isSample(person, c.workspace.settings) || await madeByOlderLoad(tx, ws, person, c.workspace.settings)) {
      await record(c, { kind: 'webhook', label: s.label, result: 'skipped', reason: 'sample' });
      return next(c);
    }
    // When they reached this step — a later try says the same, under the
    // same key.
    const when = at || new Date().toISOString();
    // An address that has stopped answering is left alone (webhook.js): it
    // isn't called and no try is used up. The same try is held until the
    // five minutes end (said once), when the first call finds out for
    // everyone waiting. Half an hour after reaching the step it ends there,
    // so an address that never comes back holds nobody for ever.
    const quietUntil = silentUntil(s.url);
    if (quietUntil) {
      if (Date.now() - (Date.parse(when) || 0) >= HOOK_WAIT_MAX) {
        await record(c, { kind: 'webhook', label: s.label, result: 'failed', reason: 'gave_up', why: 'not_answering', tries: attempt });
        return next(c);
      }
      if (run.wait !== 'quiet') {
        await tx.query("update ladder_runs set wait = 'quiet', next_at = null, updated_at = now() where id = $1", [run.id]);
        await record(c, { kind: 'webhook', label: s.label, result: 'waiting', reason: 'not_answering' });
      }
      await again(c, quietUntil + 1000 - Date.now(), { attempt, at: when });
      return { waiting: 'quiet' };
    }
    // What started the ladder for them (the run's own note: the ladder's
    // trigger may have been changed since).
    const [event, ...ref] = String(run.trigger_note || c.ladder.trigger_kind).split(':');
    const key = `ladder-${run.id}-${c.step}`;
    const body = hookBody({
      id: key, event, ref: ref.join(':') || null, ladder: c.ladder.name, step: s.label, at: when, campaign: c.ladder.campaign,
      person,
      emailOk: !(await skipReason(tx, ws, person)),
      textOk: !(await noTextReason(tx, ws, person)),
    });
    // 1. Claim the send: 'sending', committed before the address is called.
    await tx.query("update ladder_runs set wait = 'sending', next_at = null, updated_at = now() where id = $1", [run.id]);
    run.wait = 'sending';
    await record(c, { kind: 'webhook', label: s.label, result: 'sending' });
    // Signed with the campaign's secret as it is now: a new one made
    // between two tries signs the next.
    return {
      post: {
        run_id: run.id, step: c.step, attempt, at: when, url: s.url, label: s.label, key, body,
        secretNo: secretNo(c.workspace.settings),
      },
    };
  },
};

const act = (db, ws, fn) => runAction(db, { workspaceId: ws, actorId: null, action: STEP_ACTION }, fn);

// 2 + 3. The email claimed above goes now, outside any transaction; then the
// second write says what the provider answered and moves the run on.
const deliver = async (db, ws, send) => {
  const res = await sendEmail({
    to: send.to, subject: send.subject, text: send.text, headers: send.headers,
    idempotencyKey: `ladder-${send.token}-${send.step}`,
  });
  await act(db, ws, async (tx, emit) => {
    const run = (await tx.query(
      'select * from ladder_runs where id = $1 and workspace_id = $2 for update', [send.run_id, ws],
    )).rows[0];
    if (!run) return { gone: true };
    const ladder = (await tx.query('select steps from ladders where id = $1 and workspace_id = $2', [run.ladder_id, ws])).rows[0];
    const c = { tx, emit, run, steps: parseJson(ladder?.steps, []), step: send.step };
    const sent = res.status === 'sent';
    const unsure = !sent && res.status === 'failed' && res.unknown;
    const detail = sent ? undefined : String(res.detail || res.status).slice(0, 200);
    const tries = send.attempt + 1;
    // The run moved on meanwhile (taken off, deleted, a goal reached, or a
    // retry already said "not sure it went"): say what happened, promise no
    // other try, change nothing else.
    const late = run.wait !== 'sending' || Number(run.step) !== send.step;
    const retry = !late && !sent && !unsure && tries < EMAIL_TRIES;
    const entry = { kind: 'email', ...(sent ? { result: 'sent', ...(send.authMissing ? { auth_missing: true } : {}) }
      : unsure ? { result: 'unsure', detail }
      : { result: 'failed', reason: retry ? 'will_retry' : 'gave_up', detail, tries }) };
    if (late) {
      await record(c, entry);
      return { late: true };
    }
    await tx.query('update ladder_runs set wait = $2, updated_at = now() where id = $1', [run.id, retry ? 'retry' : null]);
    await record(c, entry);
    if (run.status === 'paused') {
      // Turned off mid-send: it holds its place after this step (a retry
      // waits as 'retry' and runs again when the ladder is back on).
      if (!retry) await tx.query('update ladder_runs set step = $2 where id = $1', [run.id, send.step + 1]);
      return { paused: true };
    }
    if (run.status !== 'active') return { done: true };
    if (retry) {
      await again(c, HOUR, { attempt: tries });
      return { failed: tries };
    }
    // On to the next step; its new token retires any other job for this one.
    return next(c);
  });
};

// 2 + 3 for a text: it goes now, outside any transaction (the texting
// module's Twilio client); then the second write files it in the Inbox —
// the campaign's own conversation with them, so a reply or a STOP lands
// where the desk reads it — and moves the run on. A text is tried once:
// whatever Twilio answered is what the log says.
const deliverText = async (db, ws, send) => {
  const msgId = newId();
  const base = publicBase();
  const res = await sendSms({
    to: send.to, body: send.body, statusCallback: base ? `${base}/api/public/twilio/sms-status/${msgId}` : undefined,
  });
  await act(db, ws, async (tx, emit) => {
    let conv = (await tx.query(
      `select id from texting_conversations
       where workspace_id = $1 and person_id = $2 and started_by is null and phone = $3 order by created_at limit 1`,
      [ws, send.person_id, send.to],
    )).rows[0];
    if (!conv) {
      conv = { id: newId() };
      await tx.query(
        'insert into texting_conversations (id, workspace_id, person_id, phone, started_by) values ($1, $2, $3, $4, null)',
        [conv.id, ws, send.person_id, send.to],
      );
      emit('texting_conversation', conv.id, 'create', { person_id: send.person_id, phone: send.to, started_by: null, ladder_id: send.ladder_id });
    }
    const first = await isFirstOut(tx, conv.id);
    const status = res.ok ? 'sent' : 'failed';
    const detail = res.ok ? null : String(res.detail || 'not sent').slice(0, 200);
    await tx.query(
      `insert into texting_messages (id, workspace_id, conversation_id, direction, phone, body, status, first, provider_sid, error, sent_by)
       values ($1, $2, $3, 'out', $4, $5, $6, $7, $8, $9, null)`,
      [msgId, ws, conv.id, send.to, send.body, status, first, res.sid || null, detail],
    );
    await tx.query('update texting_conversations set last_at = now() where id = $1 and workspace_id = $2', [conv.id, ws]);
    emit('texting_message', msgId, 'create', {
      conversation_id: conv.id, direction: 'out', status, first, ladder_id: send.ladder_id, run_id: send.run_id, error: detail,
    });
    // Twilio 21610: the carrier has this number opted out — recorded here too.
    if (!res.ok && res.code === 21610) await applyOptOut(tx, emit, ws, send.to, { out: true, keyword: 'carrier' });

    const run = (await tx.query(
      'select * from ladder_runs where id = $1 and workspace_id = $2 for update', [send.run_id, ws],
    )).rows[0];
    if (!run) return { gone: true };
    const ladder = (await tx.query('select steps from ladders where id = $1 and workspace_id = $2', [run.ladder_id, ws])).rows[0];
    const c = { tx, emit, run, steps: parseJson(ladder?.steps, []), step: send.step };
    const entry = { kind: 'text', ...(res.ok ? { result: 'sent', ...(send.authMissing ? { auth_missing: true } : {}) } : { result: 'failed', reason: 'gave_up', detail }) };
    // The run moved on meanwhile (taken off, deleted, a goal reached): say
    // what happened, change nothing else.
    if (run.wait !== 'sending' || Number(run.step) !== send.step) {
      await record(c, entry);
      return { late: true };
    }
    await tx.query('update ladder_runs set wait = null, updated_at = now() where id = $1', [run.id]);
    await record(c, entry);
    if (run.status === 'paused') {
      // Turned off mid-send: it holds its place after this step.
      await tx.query('update ladder_runs set step = $2 where id = $1', [run.id, send.step + 1]);
      return { paused: true };
    }
    if (run.status !== 'active') return { done: true };
    return next(c);
  });
};

// 2 + 3 for a web address: the message claimed above goes now, outside any
// transaction, signed with the campaign's secret; then the second write
// says what the address answered ("Sent · 200") and moves the run on — or
// schedules the next try. On staging and the demo no call is made
// (sendHook): the second write says so, once, and the run moves on.
const deliverHook = async (db, ws, post) => {
  const res = await sendHook({ url: post.url, body: post.body, key: post.key, secret: await signingSecret(ws, post.secretNo) });
  await act(db, ws, async (tx, emit) => {
    const run = (await tx.query(
      'select * from ladder_runs where id = $1 and workspace_id = $2 for update', [post.run_id, ws],
    )).rows[0];
    if (!run) return { gone: true };
    const ladder = (await tx.query('select steps from ladders where id = $1 and workspace_id = $2', [run.ladder_id, ws])).rows[0];
    const c = { tx, emit, run, steps: parseJson(ladder?.steps, []), step: post.step };
    const tries = post.attempt + 1;
    // The run moved on meanwhile (taken off, deleted, a goal reached, or a
    // retry already said "not sure it went"): say what the address
    // answered, promise no other try, change nothing else.
    const late = run.wait !== 'sending' || Number(run.step) !== post.step;
    // Never tried again: an address that may not be called, or one that
    // answered with a redirect (the same one would come back).
    const retry = !late && !res.ok && !res.final && tries < HOOK_TRIES;
    const entry = { kind: 'webhook', label: post.label, ...answerEntry(res, { retry, tries }) };
    if (late) {
      await record(c, entry);
      return { late: true };
    }
    await tx.query('update ladder_runs set wait = $2, updated_at = now() where id = $1', [run.id, retry ? 'retry' : null]);
    await record(c, entry);
    if (run.status === 'paused') {
      // Turned off mid-send: it holds its place after this step (a retry
      // waits as 'retry' and runs again when the ladder is back on).
      if (!retry) await tx.query('update ladder_runs set step = $2 where id = $1', [run.id, post.step + 1]);
      return { paused: true };
    }
    if (run.status !== 'active') return { done: true };
    if (retry) {
      await again(c, HOOK_BACKOFF[tries - 1], { attempt: tries, at: post.at });
      return { failed: tries };
    }
    return next(c);
  });
};

const runStep = async (db, job) => {
  const ws = job.workspace_id;
  const { result } = await act(db, ws, async (tx, emit) => {
    const loaded = await loadStepContext(tx, job);
    if (!loaded) return { stale: true };
    const c = { tx, emit, ...loaded };
    if (!c.person) return finish(c, 'person_removed');
    // Did the thing the ladder is for (a path the events hook didn't see —
    // a goal added while they were on it): off now, before the next step.
    if (c.ladder.goal && await goalMet(tx, ws, c.person.id, c.ladder.goal, c.run.started_at)) return finish(c, 'goal');
    if (c.step >= c.steps.length) return finish(c, 'finished');
    const s = c.steps[c.step];
    const fn = STEPS[s?.kind];
    if (!fn) return finish(c, 'unknown_step');
    return fn(c, s, Number(job.payload?.attempt) || 0, job.payload?.at);
  });
  if (result?.send) await deliver(db, ws, result.send);
  if (result?.sendText) await deliverText(db, ws, result.sendText);
  if (result?.post) await deliverHook(db, ws, result.post);
};

// A web address may take seconds to answer, and the job runner runs one
// job at a time: waited for, every such call would hold whatever is queued
// behind it — another ladder's email, a receipt. So a step that sends to a
// web address is handed back to the runner (lib/jobs.js `later`), which
// goes on to the next job at once. The steps for one address stand in a
// line of their own and go one at a time, as they always have — an address
// is never handed two messages at once, three in a row with no answer still
// means three people, and each step is claimed just before its own call —
// while another address isn't made to wait for it. Should a line grow long
// (a burst of people at a slow address), a step that would join it goes
// back to the queue a few seconds on instead (lib/jobs.js `again`, no try
// counted): no more pile up in memory, and the runner never waits for it.
const LINE_MAX = 25;
const LINE_FULL_MS = 5000;
let lineMax = LINE_MAX;
export const _setLineMaxForTest = (n) => { lineMax = n || LINE_MAX; };
const lines = new Map(); // address → the end of the last step in its line
let inLines = 0;
const inLine = (url, fn) => {
  inLines += 1;
  const mine = (lines.get(url) || Promise.resolve()).then(fn);
  // What the next one waits for: this one's end, however it ended.
  const end = mine.then(() => {}, () => {}).then(() => {
    inLines -= 1;
    if (lines.get(url) === end) lines.delete(url);
  });
  lines.set(url, end);
  return mine;
};

// The address this job's step sends to, if it is a "Send to a web address"
// step: asked before the step runs (which reads the steps again itself, as
// they are by then).
const hookAddress = async (db, job) => {
  const { ladder_id: ladderId, step } = job.payload || {};
  if (!ladderId || !Number.isInteger(Number(step))) return null;
  const s = parseJson((await db.query(
    'select steps -> $3::int as step from ladders where id = $1 and workspace_id = $2', [ladderId, job.workspace_id, Number(step)],
  )).rows[0]?.step, null);
  return s?.kind === 'webhook' ? String(s.url) : null;
};

export const runStepJob = async (db, job) => {
  const url = await hookAddress(db, job);
  if (!url) return runStep(db, job);
  if (inLines >= lineMax) return { again: LINE_FULL_MS };
  return { later: inLine(url, () => runStep(db, job)) };
};
