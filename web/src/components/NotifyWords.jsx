// How a notice went, in words — shared by a shift's page (pages/Shifts.jsx),
// the week's "Tell them" and "Tell everyone on this week's shifts"
// (pages/ScheduleShift.jsx, ScheduleWeek.jsx). The statuses are the
// server's (lib/notify.js, ext/texting, ext/schedule):
//   sent · queued (that channel isn't connected: nothing was sent and
//   nothing sends later) · failed · skipped (nothing on file) · opted_out ·
//   quiet (a text held back by the campaign's hours) · suppressed (an email
//   left off: the address bounced for good or reported spam)
//
//   outcomeOf(email, text)   one person across both channels
//   notifySummary(results)   one line for a whole notice: { text, ok }
//   <NotifyChip channel status />
//   NOTIFIED_WORD            "Notified" · "Tried" · "Saved" beside a time
//   people(n)                "1 person" · "3 people"
import { t as st } from '../shifts-words.js';

const NOTIFY_CHIP = { sent: 'chip-ok', queued: 'chip-warn', failed: 'chip-danger', skipped: '', opted_out: '', quiet: 'chip-warn', suppressed: 'chip-warn' };
// What happened to one message, in plain words ("Email not sent"). 'queued'
// means the server sent nothing because that channel isn't connected, and
// nothing sends it later: connect it, then Notify again.
const KEY = { opted_out: 'optedOut' };
const keyOf = (status) => KEY[status] || status;
const NOTIFY_WORDS = { email: ['sent', 'queued', 'failed', 'skipped', 'opted_out', 'suppressed'], text: ['sent', 'queued', 'failed', 'skipped', 'opted_out', 'quiet'] };
const NOTIFY_TITLE = { email: ['queued', 'failed', 'opted_out', 'suppressed'], text: ['queued', 'failed', 'opted_out', 'quiet'] };
const wordOf = (channel, status) => (NOTIFY_WORDS[channel]?.includes(status) ? st(`shifts.told.${channel}.${keyOf(status)}`) : undefined);
const titleOf = (channel, status) => (NOTIFY_TITLE[channel]?.includes(status) ? st(`shifts.told.why.${channel}.${keyOf(status)}`) : undefined);

// One person's outcome across both channels:
//   reached — at least one message went out
//   failed  — nothing went out, and a provider turned one down
//   offline — nothing went out: that channel isn't connected
//   quiet   — nothing went out: the text waits for the campaign's hours
//   optedout — nothing went out: no email, and they opted out of texts
//   skipped — no email or phone on file
export const outcomeOf = (email, text) => {
  if (email === 'sent' || text === 'sent') return 'reached';
  if (email === 'failed' || text === 'failed') return 'failed';
  if (email === 'queued' || text === 'queued') return 'offline';
  if (text === 'quiet') return 'quiet';
  if (text === 'opted_out') return 'optedout';
  return 'skipped';
};
export const people = (n) => st('shifts.told.people', { n, count: n });

// The result of one Notify, counted per person, in one line:
//   "✓ Sent to 2 people"
//   "✓ Sent to 1 of 2 · 1 not reached — see Details"
//   "Not sent · 2 people — connect email and text, then Notify again"
// Green only when everyone was reached.
export function notifySummary(results) {
  const total = results.length;
  const n = { reached: 0, failed: 0, offline: 0, quiet: 0, optedout: 0, skipped: 0 };
  // Texts held back for quiet hours, whoever else reached them by email.
  const quietTexts = results.filter((r) => r.text === 'quiet');
  let offEmail = false;
  let offText = false;
  for (const r of results) {
    const o = outcomeOf(r.email, r.text);
    n[o] += 1;
    if (o === 'offline') {
      if (r.email === 'queued') offEmail = true;
      if (r.text === 'queued') offText = true;
    }
  }
  const connect = offEmail && offText ? 'both' : offEmail ? 'email' : 'text';
  const parts = [];
  if (n.reached) parts.push(n.reached === total ? st('shifts.told.sentAll', { people: people(total) }) : st('shifts.told.sentSome', { reached: n.reached, total }));
  // The first part leads ("Not sent · 2 people …"); later ones are counts.
  const say = (lead, count) => parts.push(parts.length === 0 ? lead : count);
  if (n.failed) say(st('shifts.told.failed.lead', { people: people(n.failed) }), st('shifts.told.failed.count', { count: n.failed }));
  if (n.offline) {
    const next = st(`shifts.told.connect.${connect}`);
    say(st('shifts.told.offline.lead', { people: people(n.offline), next }), st('shifts.told.offline.count', { count: n.offline, next }));
  }
  if (quietTexts.length) {
    // "Quiet hours — sending opens at 9 am" (the server's words).
    const note = quietTexts.find((r) => r.text_note)?.text_note || st('shifts.told.quiet.note');
    const k = quietTexts.length;
    say(st('shifts.told.quiet.lead', { n: k, count: k, note }), st('shifts.told.quiet.count', { n: k, count: k, note: note.toLowerCase() }));
  }
  if (n.optedout) say(st('shifts.told.opted.lead', { people: people(n.optedout) }), st('shifts.told.opted.count', { count: n.optedout }));
  if (n.skipped) say(st('shifts.told.skipped.lead', { people: people(n.skipped) }), st('shifts.told.skipped.count', { count: n.skipped }));
  return { text: parts.join(' · '), ok: total > 0 && n.reached === total && quietTexts.length === 0 };
}

export function NotifyChip({ channel, status }) {
  if (!status) return null;
  return (
    <span className={`chip ${NOTIFY_CHIP[status] ?? ''}`.trim()} title={titleOf(channel, status)}>
      {wordOf(channel, status) ?? `${channel} ${status}`}
    </span>
  );
}

const NOTIFIED_KEY = { reached: 'notified', failed: 'tried', offline: 'saved', quiet: 'saved', optedout: 'saved', skipped: 'saved' };
// Read at render, so it follows the member's language.
export const NOTIFIED_WORD = Object.defineProperties({}, Object.fromEntries(
  Object.entries(NOTIFIED_KEY).map(([k, w]) => [k, { enumerable: true, get: () => st(`shifts.told.word.${w}`) }]),
));
