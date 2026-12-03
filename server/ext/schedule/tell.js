// Telling people about their shifts without a tap per shift.
//
// shift.tellWeek { week }   "Tell everyone on this week's shifts" (desk).
//     `week`: any day of it. Everyone holding a spot on a shift of that week
//     still to come gets ONE message listing their own shifts. The write
//     sends nothing: it makes one shift_notices row a person ('asked') and
//     queues the job that sends them. 409 while that week's last notice is
//     still going out, or when nobody is on a shift that week.
//     → { batch_id, week, people, shifts }
// shift.reminders { on }    "Remind people the evening before" (managers) —
//     off until one turns it on. → { on, next_at }
//
// weekState(db, ctx, day)   the count before a week's notice is sent, how
//     its last one went, and the reminders' switch (GET /schedule/week).
// noticeResults(db, ws, batchId)   one notice, a person a row — names and
//     how each went, never an address or a number (GET /schedule/notices/:id);
//     a volunteer granted Shifts gets the names only.
//
// The evening before (REMIND_JOB — one per campaign evening, keyed by its
// day so an evening runs once): at 6 pm on the campaign's clock, or an hour
// before that day's texting hours close when they close by 6 (weekends),
// everyone booked on a shift tomorrow gets one reminder. A booking is
// reminded once (shift_assignments.reminded_at, set in the same write that
// queues its message); someone who can't make it is never reminded. Each
// run queues the next three evenings first, so one bad evening never ends
// them; while the switch is off a run does nothing and queues nothing, and
// with neither email nor texting connected it marks nobody as reminded.
//
// Sending (TELL_JOB) follows the newsletter's phases, never holding the
// campaign's lock while a provider is called:
//   1. claim   a few 'asked' rows → 'sending', committed before any call.
//              What to say is read here, as things stand: someone no longer
//              on any of those shifts (can't make it, taken off, called off)
//              is closed and told nothing.
//   2. send    each one's email (with its own idempotency key) and text,
//              outside any write. The texting rules hold for the text —
//              opt-outs, do-not-text, do-not-contact, quiet hours — and
//              do-not-email / do-not-contact for the email, which also
//              never goes to an address that bounced for good or reported
//              spam (the suppression list, ext/mail): 'suppressed'.
//   3. record  how each went on the row, and on each booking as shift.notify
//              keeps it (notified_at, notify_email, notify_text).
// A crash leaves the claimed few 'sending' — never sent again by itself (a
// text has no key to send twice safely) — and the rest 'asked': the job
// carries on with those. Every write is on the event log: a week's by the
// person who tapped, a reminder's by nobody (the system).
//
// Tickets (ext/gatherings, while its switch is on): an event's guests are
// told through the same rows and the same job, one row a person, each
// naming that person's ticket (shift_notices.ticket_id) instead of
// bookings. The evening before, everyone with a ticket for tomorrow is
// reminded once (tickets.reminded_at, claimed in the write that queues it);
// a bare seat ("Guest of …") is covered by its buyer's message. "Tell
// everyone with a ticket" (ticket.tellAll) and a cancelled event
// (gathering.cancel) use tellTickets below. Ticket messages are email only.
// A shift that is an event's has its bookings left out of the shift
// reminders and the week's notice: its guests hear through their tickets,
// so nobody is told twice.
import { z } from 'zod';
import { addDays, dayOf, fmtIn, instantOf, isDay, weekStart, weekdayIndex } from '@base-win/shared/dayparts';
import { pinPoint, whereWords } from '@base-win/shared/shiftkinds';
import { httpError } from '../../actions/util.js';
import { newId, runAction } from '../../lib/events.js';
import { runHooks } from '../../lib/hooks.js';
import { enqueueJob, jobRunnerOn, runJobsSoon } from '../../lib/jobs.js';
import { emailConfigured, sendEmail, sendText, shiftWhen, shiftWhenShort, textConfigured } from '../../lib/notify.js';
import { changedAt, shiftsAttachment, withCalendarLine } from '../../lib/calendar.js';
import { person as personCols, whyNotSql } from '../../lib/reach.js';
import { DEFAULT_TZ } from '../../lib/org.js';
import { azKey } from '../../lib/az.js';
import { mayRun } from '../../lib/perms.js';
// One clock for "when is it" in a send: the texting rules' own (their quiet
// hours read it, and the tests set it).
import { MAX_BODY, now } from '../texting/rules.js';
import { quietState, settingsFor as textingSettings } from '../texting/store.js';
import { dayInput, inParts, tzOf } from './rules.js';
import { onIn as eventsOnIn } from '../gatherings/switch.js';

export const TELL_JOB = 'schedule.tell';
const STOP_FOOTER = 'Reply STOP to opt out';
export const REMIND_JOB = 'schedule.remind';
const TELL_ACTION = 'shift.tellWeek';
const REMIND_ACTION = 'shift.remind';
export const TICKET_TELL = 'ticket.tellAll';
// A booking on a shift that is an event's page (ext/gatherings), left out
// while events are on: its guests are told through their tickets.
const NOT_EVENT_SHIFT = (alias) => `not exists (select 1 from gatherings g where g.shift_id = ${alias}.id and g.workspace_id = ${alias}.workspace_id and g.deleted_at is null)`;
const DESK = ['manager', 'treasurer', 'staff'];
// Holding a spot, as the core counts room; booked is the same without
// "Here" (nobody checked in needs reminding).
const HOLD = ['assigned', 'confirmed', 'completed'];
const BOOKED = ['assigned', 'confirmed'];
const onIt = (kind) => (kind === 'reminder' ? BOOKED : HOLD);
const parseJ = (v, d) => (typeof v === 'string' ? JSON.parse(v) : (v ?? d));
const iso = (v) => (v instanceof Date ? v.toISOString() : v);
const dateOnly = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
const pad = (n) => String(n).padStart(2, '0');

// ── The words ──
// One person's shifts as one message, soonest first. The email says
// everything; the text keeps to a line a shift (a text is paid by length).
// Each shift in the person's own hours when they said they can do only part
// of it (its row's arrive_at, leave_at), and a drop-in shift as one.
const TEXT_LINES = 8;
export const noticeWords = ({ kind, shifts, workspaceName, tz = DEFAULT_TZ, thisWeek = true, week = null }) => {
  const n = shifts.length;
  const head = kind === 'reminder' ? 'A reminder — you’re on tomorrow'
    : thisWeek || !week ? 'Your shifts this week'
      : `Your shifts for the week of ${fmtIn(instantOf(week, '12:00', tz), tz, { month: 'long', day: 'numeric' })}`;
  const subject = kind !== 'reminder' ? head : n === 1 ? `Tomorrow: ${shifts[0].title}` : `Tomorrow: your ${n} shifts`;
  // A place nobody has named is its map, never its coordinates as words.
  const block = (s) => [
    s.title,
    shiftWhen(s, s, tz),
    s.location ? `Where: ${whereWords(s.location)}` : null,
    s.instructions ? `Instructions: ${s.instructions}` : null,
    s.link ? `Details: ${s.link}` : null,
  ].filter(Boolean).join('\n');
  // A made name already says where ("Burma Shave — King George Blvd & 88 Ave").
  const line = (s) => {
    const where = !s.location ? ''
      : pinPoint(s.location) ? `, ${whereWords(s.location)}`
        : !String(s.title).toLowerCase().includes(String(s.location).toLowerCase()) ? `, ${s.location}` : '';
    return `${shiftWhenShort(s, s, tz)}: ${s.title}${where}`;
  };
  // The text is built to its length rather than cut: a shift's line goes in
  // whole (its map link with it) or not at all, what doesn't fit is counted
  // in "+ N more", and the sign-off always ends it.
  const textOf = (k) => [`${head}:`, ...shifts.slice(0, k).map(line),
    ...(k < n ? [`+ ${n - k} more — ask us for the full list`] : []), `— ${workspaceName}`].join('\n');
  let k = Math.min(n, TEXT_LINES);
  while (k > 0 && textOf(k).length > MAX_BODY) k -= 1;
  return {
    subject,
    email: [`${head}:`, ...shifts.map(block), `— ${workspaceName}`].join('\n\n'),
    text: textOf(k).slice(0, MAX_BODY),
  };
};

// ── When a reminder goes ──
// 6 pm on the campaign's clock — moved inside that day's texting hours when
// 6 pm is outside them: an hour before they close (weekends close at 6), or
// when they open. `texting`: ext/texting's settings.
const remindHour = (day, texting) => {
  const weekend = weekdayIndex(day) >= 5;
  const from = weekend ? texting.weekend_from : texting.allow_from;
  const until = weekend ? texting.weekend_until : texting.allow_until;
  return Math.min(Math.max(18, from), until - 1);
};
export const remindAt = (day, texting, tz) => instantOf(day, `${pad(remindHour(day, texting))}:00`, tz);
// The first evening whose hour hasn't come yet.
const nextEvening = (texting, tz) => {
  const t = now();
  const today = dayOf(t, tz);
  return Date.parse(remindAt(today, texting, tz)) > t.getTime() ? today : addDays(today, 1);
};
const remindKey = (day) => `${REMIND_JOB}:${day}`;
// The next three evenings, each queued once (a key a campaign evening).
const AHEAD = 3;
const queueReminders = async (q, ws, tz) => {
  const texting = await textingSettings(q, ws);
  const first = nextEvening(texting, tz);
  for (let i = 0; i < AHEAD; i += 1) {
    const day = addDays(first, i);
    await enqueueJob(q, { workspaceId: ws, kind: REMIND_JOB, runAt: remindAt(day, texting, tz), payload: { day }, key: remindKey(day) });
  }
  return remindAt(first, texting, tz);
};

// ── Who is on a week ──
// Every booking that holds a spot on a shift of the week still to come.
const weekBookings = async (q, ws, monday, tz, events = false) => (await q.query(
  `select a.id, a.person_id, a.shift_id
     from shift_assignments a
     join shifts s on s.id = a.shift_id and s.deleted_at is null
     join persons p on p.id = a.person_id and p.deleted_at is null
    where a.workspace_id = $1 and a.status = any($2::text[])
      and s.starts_at >= $3 and s.starts_at < $4 and coalesce(s.ends_at, s.starts_at) >= $5${events ? ` and ${NOT_EVENT_SHIFT('s')}` : ''}
    order by s.starts_at, a.id`,
  [ws, HOLD, instantOf(monday, '00:00', tz), instantOf(addDays(monday, 7), '00:00', tz), now().toISOString()],
)).rows;

const insertNotices = (tx, ws, { kind, batchId, week = null, userId = null }, list) => inParts(list, 25, (part) => tx.query(
  `insert into shift_notices (id, workspace_id, kind, batch_id, week, person_id, assignment_ids, created_by)
   select x.id, $1, $2, $3, $4::date, x.person_id, x.assignment_ids, $5
     from jsonb_to_recordset($6::jsonb) as x(id uuid, person_id uuid, assignment_ids jsonb)`,
  [ws, kind, batchId, week, userId, JSON.stringify(part)],
));
const insertTicketNotices = (tx, ws, { kind, batchId, userId = null }, list) => inParts(list, 25, (part) => tx.query(
  `insert into shift_notices (id, workspace_id, kind, batch_id, week, person_id, assignment_ids, created_by, ticket_id)
   select x.id, $1, $2, $3, null, x.person_id, '[]'::jsonb, $4, x.ticket_id
     from jsonb_to_recordset($5::jsonb) as x(id uuid, person_id uuid, ticket_id uuid)`,
  [ws, kind, batchId, userId, JSON.stringify(part)],
));

// ── Tickets ──
// Who hears about these tickets: each order's buyer once (on their own
// seat's ticket, else the order's first), and a seat that is another
// person on file who said yes to email themselves (a consent of their own,
// or the newsletter list) — EVENTS spec 4.7, until the CASL point is
// confirmed [financial agent / lawyer to confirm]. Anyone else on a seat,
// a typed name or a guest the desk added to the list, is covered by its
// buyer. One row a person. → [{ id, person_id, ticket_id }]
// A person's own yes to email: their last word on a form was yes, or their
// address is on the newsletter list. For p, a persons row; $1 the workspace.
const OWN_EMAIL_YES = `coalesce((select e.granted from consent_events e where e.workspace_id = p.workspace_id and e.person_id = p.id and e.channel = 'email'
      order by e.created_at desc limit 1), false)
    or lower(btrim(coalesce(p.email, ''))) in (select lower(s.email) from subscriptions s where s.workspace_id = p.workspace_id and s.status = 'subscribed')`;
const ticketPeople = async (q, ws, ticketIds) => {
  const rows = (await q.query(
    `select t.id, t.order_id, t.person_id, o.person_id as buyer
       from tickets t join ticket_orders o on o.id = t.order_id
      where t.workspace_id = $1 and t.id = any($2::uuid[])
      order by t.created_at, t.id`, [ws, ticketIds],
  )).rows;
  const live = new Set((await q.query(
    'select id from persons where workspace_id = $1 and deleted_at is null and id = any($2::uuid[])',
    [ws, [...new Set(rows.flatMap((r) => [r.person_id, r.buyer]).filter(Boolean))]],
  )).rows.map((r) => r.id));
  const guests = [...new Set(rows.filter((r) => r.person_id && r.person_id !== r.buyer).map((r) => r.person_id))];
  const said = new Set(guests.length ? (await q.query(
    `select p.id from persons p where p.workspace_id = $1 and p.id = any($2::uuid[]) and (${OWN_EMAIL_YES})`, [ws, guests],
  )).rows.map((r) => r.id) : []);
  const out = new Map();
  const byOrder = new Map();
  for (const r of rows) (byOrder.get(r.order_id) || byOrder.set(r.order_id, []).get(r.order_id)).push(r);
  for (const list of byOrder.values()) {
    const buyer = list[0].buyer;
    if (buyer && live.has(buyer) && !out.has(buyer)) out.set(buyer, (list.find((r) => r.person_id === buyer) || list[0]).id);
    for (const r of list) if (r.person_id && r.person_id !== buyer && live.has(r.person_id) && said.has(r.person_id) && !out.has(r.person_id)) out.set(r.person_id, r.id);
  }
  return [...out].map(([person_id, ticket_id]) => ({ id: newId(), person_id, ticket_id }));
};

// Tell the people with these tickets (ext/gatherings): say 'change'
// (ticket.tellAll: a new time or place, or the desk's own words in note)
// or 'cancelled' (gathering.cancel). Inside the caller's write: the rows,
// and the job that sends them. → { batch_id, people }
export const tellTickets = async (tx, ctx, emit, { gathering, ticketIds, say, note = null }) => {
  const ws = ctx.workspaceId;
  const list = await ticketPeople(tx, ws, ticketIds);
  if (!list.length) return { batch_id: null, people: 0 };
  const batchId = newId();
  await insertTicketNotices(tx, ws, { kind: 'week', batchId, userId: ctx.user?.id || null }, list);
  for (const r of list) emit('shift_notice', r.id, 'create', { batch_id: batchId, kind: 'ticket', say, gathering_id: gathering.id, person_id: r.person_id, ticket_id: r.ticket_id });
  await enqueueJob(tx, {
    workspaceId: ws, kind: TELL_JOB, key: `${TELL_JOB}:${batchId}`,
    payload: { batch_id: batchId, actor_id: ctx.user?.id || null, action: TICKET_TELL, ticket: { say, note } },
  });
  return { batch_id: batchId, people: list.length };
};

// The words of a message about a ticket. One event, as things stand.
// After the event (gathering.followup): 'thanks' to those who came,
// 'missed' to those who didn't, each with the desk's own words.
// A reminder says how they get in (their places are in the email that
// carried them: the codes are kept only hashed, so never here) and, when
// seated, their table.
export const ticketWords = ({ say, shift, note, count = 1, table = null, workspaceName, tz = DEFAULT_TZ }) => {
  const after = say === 'thanks' || say === 'missed';
  const head = say === 'reminder' ? 'A reminder — see you tomorrow'
    : say === 'cancelled' ? `${shift.title} is cancelled`
      : say === 'thanks' ? `Thank you for coming to ${shift.title}`
        : say === 'missed' ? `Sorry we missed you at ${shift.title}`
          : `A change to ${shift.title}`;
  const subject = say === 'reminder' ? `Tomorrow: ${shift.title}` : say === 'cancelled' ? `Cancelled: ${shift.title}`
    : say === 'thanks' ? `Thank you: ${shift.title}` : say === 'missed' ? `Sorry we missed you: ${shift.title}` : `Changed: ${shift.title}`;
  // A text (a reminder, when the event's text reminders are on): short,
  // naming the campaign, with the way out on it.
  const text = say === 'reminder'
    ? `Tomorrow: ${shift.title}, ${shiftWhenShort(shift, shift, tz)}${count > 1 ? ` · ${count} places` : ''} — ${workspaceName}. ${STOP_FOOTER}` : null;
  if (after) {
    return { subject, text: null, email: [`${head}.`, note || null, `— ${workspaceName}`].filter(Boolean).join('\n\n') };
  }
  const where = shift.hide_place ? null : shift.location ? `Where: ${whereWords(shift.location)}` : null;
  const block = [
    shift.title,
    shiftWhen(shift, shift, tz),
    say === 'cancelled' ? null : where,
    say !== 'cancelled' && shift.online_url ? `Join online: ${shift.online_url}` : null,
  ].filter(Boolean).join('\n');
  const parts = [
    `${head}.`,
    block,
    note ? note : null,
    say !== 'cancelled' && count > 1 ? `You have ${count} places.` : null,
    say !== 'cancelled' && table ? `Your table: ${table}.` : null,
    say === 'reminder' ? 'Bring the email with your places, or your codes. At the door we can also find you by name.' : null,
    `— ${workspaceName}`,
  ].filter(Boolean);
  return { subject, text, email: parts.join('\n\n') };
};

// One ticket's message, as things stand: null when there is nothing to say
// (the ticket was cancelled, the event is over, or — for a reminder — the
// day has passed). A cancellation is said about cancelled tickets.
const ticketNow = async (tx, ws, n, say, { t, tomorrow }) => {
  const r = (await tx.query(
    `select t.id, t.status, t.order_id, o.person_id as buyer, g.cancelled_at, g.online_url, g.address_after_booking, g.deleted_at as g_deleted, g.text_reminders,
            s.id as shift_id, s.title, s.starts_at, s.ends_at, s.drop_in, s.location, s.kind, s.deleted_at as s_deleted,
            (select count(*)::int from tickets x where x.order_id = t.order_id and x.status in ('issued', 'checked_in')) as live_in_order,
            (select count(*)::int from tickets x where x.order_id = t.order_id) as in_order,
            coalesce((select e.granted from consent_events e where e.workspace_id = $2 and e.person_id = $3 and e.channel = 'sms'
              order by e.created_at desc limit 1), false) as sms_yes,
            (select string_agg(distinct tb.name, ', ') from tickets x join gathering_tables tb on tb.id = x.table_id and tb.deleted_at is null
              where x.status in ('issued', 'checked_in') and (x.id = t.id or (o.person_id = $3 and x.order_id = t.order_id))) as tables
       from tickets t join ticket_orders o on o.id = t.order_id
       join gatherings g on g.id = t.gathering_id join shifts s on s.id = g.shift_id
      where t.id = $1 and t.workspace_id = $2`, [n.ticket_id, ws, n.person_id],
  )).rows[0];
  if (!r || r.g_deleted || r.s_deleted) return null;
  const isBuyer = r.buyer === n.person_id;
  if (say === 'cancelled') {
    if (r.status !== 'cancelled') return null;
  } else if (say === 'thanks' || say === 'missed') {
    if (r.cancelled_at || r.status !== (say === 'thanks' ? 'checked_in' : 'no_show')) return null;
  } else {
    if (r.cancelled_at) return null;
    if (isBuyer ? r.live_in_order === 0 : !['issued', 'checked_in'].includes(r.status)) return null;
    if (new Date(r.ends_at || r.starts_at) < t) return null;
    if (say === 'reminder' && new Date(r.starts_at) < new Date(tomorrow)) return null;
  }
  return {
    shift: {
      id: r.shift_id, title: r.title, starts_at: r.starts_at, ends_at: r.ends_at, drop_in: r.drop_in, location: r.location,
      online_url: r.online_url || null,
    },
    // A text to a seat's own person only with their own yes to texts.
    text: Boolean(r.text_reminders) && (isBuyer || Boolean(r.sms_yes)),
    table: r.tables || null,
    count: isBuyer ? (say === 'cancelled' ? r.in_order : r.live_in_order) : 1,
  };
};
// One row a person, from their bookings in order.
const byPerson = (bookings) => {
  const ids = new Map();
  for (const b of bookings) ids.set(b.person_id, [...(ids.get(b.person_id) || []), b.id]);
  return [...ids].map(([person_id, assignment_ids]) => ({ id: newId(), person_id, assignment_ids }));
};

// ── Sending ──
// A run sends to a hundred people, or for a minute when a provider is slow
// to answer — well inside the ten after which the job runner takes a
// running job for dead, even with a last group of slow answers — and the
// next run carries on.
const PER_RUN = 100;
const RUN_MS = 60_000;
const BATCH = 10;
let perRun = PER_RUN;
export const _setPerRunForTest = (n) => { perRun = n || PER_RUN; };
const GONE = 'No longer on a shift';
const EVENTS_OFF = 'Events are turned off';
const jobCtx = async (db, ws) => {
  const w = (await db.query('select name, settings from workspaces where id = $1', [ws])).rows[0];
  return w ? { workspaceId: ws, workspace: { name: w.name, settings: parseJ(w.settings, {}) || {} } } : null;
};

const deliver = async (db, ctx, batchId, { actorId = null, action = TELL_ACTION, max = perRun, ticket = null } = {}) => {
  const ws = ctx.workspaceId;
  const tz = tzOf(ctx);
  const act = (fn) => runAction(db, { workspaceId: ws, actorId, action }, fn);
  const started = Date.now();
  let claimed = 0;
  for (;;) {
    if (claimed >= max || Date.now() - started >= RUN_MS) {
      const left = (await db.query(`select 1 from shift_notices where workspace_id = $1 and batch_id = $2 and state = 'asked' limit 1`, [ws, batchId])).rows;
      return { more: left.length > 0 };
    }
    const t = now();
    const today = dayOf(t, tz);
    const { result: go } = await act(async (tx, emit) => {
      const asked = (await tx.query(
        `select id, kind, week, person_id, assignment_ids, ticket_id from shift_notices
          where workspace_id = $1 and batch_id = $2 and state = 'asked'
          order by created_at, id limit $3 for update skip locked`,
        [ws, batchId, Math.min(BATCH, max - claimed)],
      )).rows;
      const out = [];
      // A ticket's message goes only while events are on (ext/gatherings,
      // spec 4.8): turned off for the campaign, those still to go are closed.
      const eventsOff = asked.some((n) => n.ticket_id)
        && !eventsOnIn((await tx.query('select settings from workspaces where id = $1', [ws])).rows[0]?.settings);
      for (const n of asked) {
        if (n.ticket_id && eventsOff) {
          await tx.query(
            `update shift_notices set state = 'done', email = 'skipped', text = 'skipped', text_note = $3, sent_at = now() where id = $1 and workspace_id = $2`,
            [n.id, ws, EVENTS_OFF],
          );
          emit('shift_notice', n.id, 'update', { state: 'done', email: 'skipped', text: 'skipped', events_off: true });
          continue;
        }
        const tSay = n.ticket_id ? (n.kind === 'reminder' ? 'reminder' : ['cancelled', 'thanks', 'missed'].includes(ticket?.say) ? ticket.say : 'change') : null;
        const person = (await tx.query(
          `select p.id, p.name, p.email, p.phone, p.tags, ${whyNotSql('email', 'shift', personCols('p', '$2'))} as email_not,
                  ${whyNotSql('email', 'ladder', personCols('p', '$2'))} as email_not_asked
             from persons p where p.id = $1 and p.workspace_id = $2 and p.deleted_at is null`, [n.person_id, ws],
        )).rows[0];
        // What to say, as things stand now: their shifts of these that are
        // not over (as the count before the tap counted them). A reminder
        // is for tomorrow: one whose day has come is too late to send.
        const tk = person && n.ticket_id ? await ticketNow(tx, ws, n, tSay, { t, tomorrow: instantOf(addDays(today, 1), '00:00', tz) }) : null;
        const shifts = n.ticket_id ? (tk ? [tk.shift] : []) : person ? await changedAt(tx, ws, (await tx.query(
          `select a.id as assignment_id, a.arrive_at, a.leave_at, s.title, s.starts_at, s.ends_at, s.drop_in, s.location, s.instructions, s.link,
                  s.id, s.kind, pl.lat as place_lat, pl.lng as place_lng
             from shift_assignments a join shifts s on s.id = a.shift_id and s.deleted_at is null
             left join places pl on pl.id = s.place_id
            where a.workspace_id = $1 and a.id = any($2::uuid[]) and a.status = any($3::text[])
              and coalesce(s.ends_at, s.starts_at) >= $4 and ($5::timestamptz is null or s.starts_at >= $5)
            order by s.starts_at, s.id`,
          [ws, parseJ(n.assignment_ids, []), onIt(n.kind), t.toISOString(),
            n.kind === 'reminder' ? instantOf(addDays(today, 1), '00:00', tz) : null],
        )).rows) : [];
        if (!shifts.length) {
          await tx.query(
            `update shift_notices set state = 'done', email = 'skipped', text = 'skipped', text_note = $3, sent_at = now() where id = $1 and workspace_id = $2`,
            [n.id, ws, GONE],
          );
          emit('shift_notice', n.id, 'update', { state: 'done', email: 'skipped', text: 'skipped', gone: true });
          continue;
        }
        await tx.query(`update shift_notices set state = 'sending' where id = $1 and workspace_id = $2`, [n.id, ws]);
        emit('shift_notice', n.id, 'update', { state: 'sending' });
        out.push({ id: n.id, kind: n.kind, week: dateOnly(n.week), person, shifts, ...(tk ? { ticket: { say: tSay, count: tk.count, text: tk.text, table: tk.table } } : {}) });
      }
      return { rows: out, empty: asked.length === 0 };
    });
    if (go.empty) return { more: false };
    for (const n of go.rows) {
      claimed += 1;
      const words = n.ticket
        ? ticketWords({ say: n.ticket.say, shift: n.shifts[0], note: ticket?.note || null, count: n.ticket.count, table: n.ticket.table, workspaceName: ctx.workspace.name, tz })
        : noticeWords({
          kind: n.kind, shifts: n.shifts, workspaceName: ctx.workspace.name, tz, week: n.week, thisWeek: n.week === weekStart(today),
        });
      // Who may get it is decided in one place (lib/reach.js), read at the
      // claim a moment ago: a do-not tag, or an address on the suppression list.
      // The follow-up after an event (thanks, missed) is the desk's own words,
      // perhaps an ask: until the financial agent / lawyer confirms whether
      // it needs express consent (CASL, spec question 7), it goes only to
      // people who said yes (the ladder's rule: the newsletter list).
      const not = n.ticket && ['thanks', 'missed'].includes(n.ticket.say) ? n.person.email_not_asked : n.person.email_not;
      let email = { status: 'skipped' };
      if (n.person.email) {
        email = not === 'suppressed' ? { status: 'suppressed' }
          : not ? { status: 'opted_out' }
          // The email carries the person's shifts in this message as one
          // calendar file, and says so before its sign-off.
          : n.ticket ? await sendEmail({ to: n.person.email, subject: words.subject, text: words.email, idempotencyKey: `shift-notice-${n.id}` })
          : await sendEmail({
            to: n.person.email, subject: words.subject, text: withCalendarLine(words.email),
            attachments: [shiftsAttachment(n.shifts, { tz, name: ctx.workspace.name })],
            idempotencyKey: `shift-notice-${n.id}`,
          });
      }
      // The texting rules (ext/texting) decide, as for shift.notify: never an
      // opted-out or do-not-text number, never in quiet hours.
      let text = { status: 'skipped' };
      // A ticket's message is email only, but for the evening-before
      // reminder of an event with text reminders on (Part D), through the
      // same texting rules.
      const ticketText = n.ticket && n.ticket.say === 'reminder' && n.ticket.text && words.text;
      if (n.person.phone && (!n.ticket || ticketText)) {
        const guard = { to: n.person.phone, status: null, detail: null };
        await runHooks('textOut', db, ctx, { phone: n.person.phone, personId: n.person.id, kind: n.ticket ? 'event' : 'shift' }, guard);
        text = guard.status ? { status: guard.status, detail: guard.detail } : await sendText({ to: guard.to, body: words.text });
      }
      const note = ['opted_out', 'quiet'].includes(text.status) ? text.detail || null : null;
      await act(async (tx, emit) => {
        const r = await tx.query(
          `update shift_notices set state = 'done', email = $3, text = $4, text_note = $5, sent_at = now()
            where id = $1 and workspace_id = $2 and state = 'sending'`,
          [n.id, ws, email.status, text.status, note],
        );
        if (!r.affectedRows) return;
        if (!n.ticket) {
          await tx.query(
            `update shift_assignments set notified_at = now(), notify_email = $3, notify_text = $4 where workspace_id = $1 and id = any($2::uuid[])`,
            [ws, n.shifts.map((s) => s.assignment_id), email.status, text.status],
          );
        }
        emit('shift_notice', n.id, 'update', { state: 'done', email: email.status, text: text.status });
      });
    }
  }
};

// The job that sends a notice's rows, a run at a time (PER_RUN, RUN_MS), the
// next run straight away. The sending is handed back to the runner
// ({ later }, lib/jobs.js): other background work — a ladder's email, a
// receipt — is never kept waiting on a slow email or text service.
const runTellJob = async (db, job) => {
  const { batch_id: batchId, actor_id: actorId = null, action, ticket = null } = job.payload || {};
  const ctx = await jobCtx(db, job.workspace_id);
  if (!ctx || !batchId) return;
  return { later: (async () => {
    const run = await deliver(db, ctx, batchId, {
      actorId, action: [REMIND_ACTION, TICKET_TELL].includes(action) ? action : TELL_ACTION, ticket,
    });
    if (run.more) {
      await enqueueJob(db, { workspaceId: job.workspace_id, kind: TELL_JOB, payload: job.payload });
      runJobsSoon();
    }
  })() };
};

// One campaign evening (payload.day): everyone booked for tomorrow.
const runRemindJob = async (db, job) => {
  const ws = job.workspace_id;
  const ctx = await jobCtx(db, ws);
  if (!ctx) return;
  const on = (await db.query('select remind from schedule_settings where workspace_id = $1', [ws])).rows[0]?.remind;
  if (!on) return;
  const tz = tzOf(ctx);
  // The evenings to come first, so a failure below never ends them.
  await queueReminders(db, ws, tz);
  const day = job.payload?.day;
  const t = now();
  // Run on another day (the server was down at its hour): "tomorrow" would
  // be wrong by now, so nothing is sent.
  if (!isDay(day) || dayOf(t, tz) !== day) return;
  // Neither email nor texting connected: nobody could be reached, so no
  // booking is marked as reminded (GET /schedule/week says what is missing).
  if (!emailConfigured() && !textConfigured()) return;
  const tomorrow = addDays(day, 1);
  const events = eventsOnIn(ctx.workspace.settings);
  const from = instantOf(tomorrow, '00:00', tz);
  const to = instantOf(addDays(tomorrow, 1), '00:00', tz);
  const { result: queued } = await runAction(db, { workspaceId: ws, actorId: null, action: REMIND_ACTION }, async (tx, emit) => {
    // Claimed and queued in one write: a booking is reminded once.
    const due = (await tx.query(
      `update shift_assignments a set reminded_at = now()
         from shifts s, persons p
        where a.workspace_id = $1 and s.id = a.shift_id and s.deleted_at is null and p.id = a.person_id and p.deleted_at is null
          and a.status = any($2::text[]) and a.reminded_at is null
          and s.starts_at >= $3 and s.starts_at < $4${events ? ` and ${NOT_EVENT_SHIFT('s')}` : ''}
        returning a.id, a.person_id, s.starts_at`,
      [ws, BOOKED, from, to],
    )).rows.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at) || String(a.id).localeCompare(String(b.id)));
    let n = 0;
    if (due.length) {
      const batchId = newId();
      const list = byPerson(due);
      await insertNotices(tx, ws, { kind: 'reminder', batchId }, list);
      for (const r of list) emit('shift_notice', r.id, 'create', { batch_id: batchId, kind: 'reminder', day: tomorrow, person_id: r.person_id, assignment_ids: r.assignment_ids });
      await enqueueJob(tx, { workspaceId: ws, kind: TELL_JOB, payload: { batch_id: batchId, action: REMIND_ACTION } });
      n += list.length;
    }
    // Everyone with a ticket for an event tomorrow: claimed the same way —
    // and only when a message can reach them (email; or texts, for an event
    // with text reminders on), so connecting email later that evening still
    // reminds them.
    if (events && (emailConfigured() || textConfigured())) {
      const tickets = (await tx.query(
        `update tickets t set reminded_at = now()
           from gatherings g, shifts s
          where t.workspace_id = $1 and g.id = t.gathering_id and g.deleted_at is null and g.cancelled_at is null
            and s.id = g.shift_id and s.deleted_at is null and t.status = 'issued' and t.reminded_at is null
            and s.starts_at >= $2 and s.starts_at < $3 and ($4::boolean or g.text_reminders)
          returning t.id`,
        [ws, from, to, emailConfigured()],
      )).rows.map((r) => r.id);
      const list = tickets.length ? await ticketPeople(tx, ws, tickets) : [];
      if (list.length) {
        const batchId = newId();
        await insertTicketNotices(tx, ws, { kind: 'reminder', batchId }, list);
        for (const r of list) emit('shift_notice', r.id, 'create', { batch_id: batchId, kind: 'reminder', day: tomorrow, person_id: r.person_id, ticket_id: r.ticket_id });
        await enqueueJob(tx, { workspaceId: ws, kind: TELL_JOB, payload: { batch_id: batchId, action: REMIND_ACTION } });
        n += list.length;
      }
    }
    return n;
  });
  if (queued) runJobsSoon();
};

export const jobs = { [TELL_JOB]: runTellJob, [REMIND_JOB]: runRemindJob };

// ── The writes ──
export const tellActions = {
  'shift.tellWeek': {
    roles: DESK,
    input: z.object({ week: dayInput() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const monday = weekStart(input.week);
      // Two taps must not tell everyone twice: while the last notice for
      // this week still has people waiting or mid-send (a short list is
      // claimed whole at once) and a job sending them, wait.
      const going = (await tx.query(
        `select 1 from shift_notices n
          where n.workspace_id = $1 and n.kind = 'week' and n.week = $2::date and n.state in ('asked', 'sending')
            and exists (select 1 from jobs j where j.workspace_id = n.workspace_id and j.kind = $3 and j.status in ('pending', 'running')
                         and j.payload->>'batch_id' = n.batch_id::text)
          limit 1`,
        [ws, monday, TELL_JOB],
      )).rows[0];
      if (going) throw httpError(409, 'this week’s notice is still going out — give it a minute');
      const bookings = await weekBookings(tx, ws, monday, tzOf(ctx), eventsOnIn(ctx.workspace?.settings));
      if (!bookings.length) throw httpError(409, 'nobody is on a shift still to come that week');
      // What an older notice never got to send (its job gave up) is closed:
      // this one tells them.
      const stale = (await tx.query(
        `update shift_notices set state = 'done' where workspace_id = $1 and kind = 'week' and week = $2::date and state = 'asked' returning id`,
        [ws, monday],
      )).rows;
      for (const n of stale) emit('shift_notice', n.id, 'update', { state: 'done', replaced: true });
      const batchId = newId();
      const list = byPerson(bookings);
      await insertNotices(tx, ws, { kind: 'week', batchId, week: monday, userId: ctx.user.id }, list);
      for (const r of list) emit('shift_notice', r.id, 'create', { batch_id: batchId, kind: 'week', week: monday, person_id: r.person_id, assignment_ids: r.assignment_ids });
      await enqueueJob(tx, { workspaceId: ws, kind: TELL_JOB, payload: { batch_id: batchId, actor_id: ctx.user.id }, key: `${TELL_JOB}:${batchId}` });
      return { batch_id: batchId, week: monday, people: list.length, shifts: new Set(bookings.map((b) => b.shift_id)).size };
    },
    // Committed: the job sends, starting now.
    after: async (db, ctx, result) => { runJobsSoon(); return { result }; },
  },

  // A campaign-wide switch — it makes the campaign email and text people
  // every evening — so a manager's (lib/perms.js: the Admin area).
  'shift.reminders': {
    roles: ['manager'],
    input: z.object({ on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      await tx.query(
        `insert into schedule_settings (workspace_id, remind, updated_by, updated_at) values ($1, $2, $3, now())
         on conflict (workspace_id) do update set remind = excluded.remind, updated_by = excluded.updated_by, updated_at = now()`,
        [ws, input.on, ctx.user.id],
      );
      emit('workspace', ws, 'update', { shift_reminders: input.on });
      // On: the evenings to come are queued (off: those already queued find
      // the switch off when their hour comes, and do nothing).
      return { on: input.on, next_at: input.on ? await queueReminders(tx, ws, tzOf(ctx)) : null };
    },
  },
};

// ── The reads ──
export const weekState = async (db, ctx, day) => {
  const ws = ctx.workspaceId;
  const tz = tzOf(ctx);
  const monday = weekStart(day);
  const bookings = await weekBookings(db, ws, monday, tz, eventsOnIn(ctx.workspace?.settings));
  const last = (await db.query(
    `select n.batch_id, min(n.created_at) as at, count(*)::int as people,
            (count(*) filter (where n.state = 'asked'))::int as waiting,
            (count(*) filter (where n.state = 'sending'))::int as unsure,
            (count(*) filter (where n.email = 'sent' or n.text = 'sent'))::int as reached
       from shift_notices n where n.workspace_id = $1 and n.kind = 'week' and n.week = $2::date
      group by n.batch_id order by min(n.created_at) desc, n.batch_id limit 1`,
    [ws, monday],
  )).rows[0];
  const on = Boolean((await db.query('select remind from schedule_settings where workspace_id = $1', [ws])).rows[0]?.remind);
  const texting = await textingSettings(db, ws);
  // When the next reminders go: the first of the coming evenings that has
  // its job waiting — null when none has (nothing would send them).
  let nextAt = null;
  if (on) {
    const first = nextEvening(texting, tz);
    const days = Array.from({ length: AHEAD }, (_, i) => addDays(first, i));
    const waiting = new Set((await db.query(
      `select key from jobs where workspace_id = $1 and kind = $2 and status in ('pending', 'running') and key = any($3::text[])`,
      [ws, REMIND_JOB, days.map(remindKey)],
    )).rows.map((j) => j.key));
    const day0 = days.find((d) => waiting.has(remindKey(d)));
    nextAt = day0 ? remindAt(day0, texting, tz) : null;
  }
  const quiet = textConfigured() ? quietState(texting, ctx.workspace) : null;
  return {
    week: monday,
    people: new Set(bookings.map((b) => b.person_id)).size,
    shifts: new Set(bookings.map((b) => b.shift_id)).size,
    // What is connected, and whether this server sends in the background
    // at all (BASE_JOBS=off: notices wait).
    providers: { email: emailConfigured(), text: textConfigured() },
    jobs: jobRunnerOn(),
    quiet: quiet ? { now: quiet.now, opens: quiet.opens } : null,
    last: last ? { batch_id: last.batch_id, at: iso(last.at), people: last.people, waiting: last.waiting, unsure: last.unsure, reached: last.reached } : null,
    reminders: { on, next_at: nextAt, can_set: mayRun(ctx, 'shift.reminders', tellActions['shift.reminders']) },
  };
};

// `full`: with how each person's email and text went. A volunteer (granted
// Shifts) gets the names only, as on a shift's own page: how someone can or
// can't be reached is the desk's to know.
export const noticeResults = async (db, ws, batchId, { full = true } = {}) => {
  const rows = (await db.query(
    `select n.kind, n.week, n.created_at, n.person_id, p.name, n.state, n.email, n.text, n.text_note
       from shift_notices n join persons p on p.id = n.person_id
      where n.workspace_id = $1 and n.batch_id = $2 order by ${azKey('p')}, n.id`,
    [ws, batchId],
  )).rows;
  if (!rows.length) return null;
  return {
    batch_id: batchId, kind: rows[0].kind, week: dateOnly(rows[0].week), at: iso(rows[0].created_at),
    people: rows.map((r) => ({
      person_id: r.person_id, name: r.name, state: r.state,
      email: full ? r.email : null, text: full ? r.text : null, text_note: full ? r.text_note : null,
    })),
  };
};
