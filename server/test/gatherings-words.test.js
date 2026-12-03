// Events and tickets, the desk's screens after review (ext/gatherings,
// EVENTS spec Parts A and B): the words promise only what the build does
// (its address serves its page, the online link in the booking email and the
// reminder, a typed guest
// is not emailed, a type's quantity counts tables); a moved event asks once
// (never the old "It moved" prompt as well), and only when someone is going;
// the new kind of booking waits behind its own button; the RSVP's own limit
// is its guests; and every tap target is 44 px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import words from '../../shared/i18n/en/events.js';

const src = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('the words promise only what this part does', () => {
  assert.equal(words['events.one.onlineHint'], 'In the email to people who book on the website, and to everyone going the evening before.');
  assert.equal(words['events.one.publish'], 'List it on the website’s events');
  assert.equal(words['events.one.unpublish'], 'Take it off the website’s events');
  assert.equal(words['events.guests.addEmailHint'], 'Kept for the list. They aren’t emailed.');
  assert.match(words['events.one.typeHowManyHint'], /tables/);
  for (const [k, v] of Object.entries(words)) {
    // Paid tickets' own words (Part C, behind their own switch) are tickets.
    if (/^events\.(paid|money)\./.test(k)) continue;
    const all = typeof v === 'string' ? [v] : Object.values(v);
    for (const s of all) assert.ok(!/\btickets?\b/i.test(s), `${k}: never "tickets" while paid is held`);
  }
});

test('the event page: its address, with a link to the page it serves; taken in tables; the new kind behind a button; no "Most at once" for the RSVP', () => {
  const edit = src('web/src/pages/GatheringEdit.jsx');
  assert.ok(edit.includes('id="ev-slug"'), 'its address, now that a page serves it (Part B)');
  assert.match(edit, /g\.page && .*events\.one\.openPage/, 'a link to the page only once it is served');
  assert.match(edit, /typeTaken', \{ n: y\.taken/);
  assert.ok(!/typeTaken', \{ n: y\.issued/.test(edit));
  assert.match(edit, /events\.one\.typeAddOpen/);
  assert.match(edit, /!rsvp && \(/, 'Most at once is hidden for the RSVP type');
  const guests = src('web/src/pages/GatheringAttendees.jsx');
  assert.match(guests, /events\.guests\.addEmailHint/);
});

test('a moved event asks once, and only when someone is going', () => {
  const shifts = src('web/src/pages/Shifts.jsx');
  assert.match(shifts, /ask === 'tellTickets'/);
  assert.match(shifts, /moved=\{Boolean\(edited\?\.tellTickets\)\}/);
  const one = src('web/src/components/ShiftEvent.jsx');
  assert.match(one, /moved && !g\.cancelled_at && Number\(g\.issued\) > 0/);
  // The week board's card too: never "Tell them" (the shift's notice) for an event.
  const card = src('web/src/pages/ScheduleShift.jsx');
  assert.match(card, /ask === 'tellTickets'/);
  assert.match(card, /tell: moved && !event \? shift\.id : null/);
  const board = src('web/src/pages/ShiftsBoard.jsx');
  assert.match(board, /r\.event \? \{ label: t\('events\.one\.tell'\)/);
});

test('44 px: the settings boxes on their own lines, and the tabs', () => {
  const css = src('web/src/pages/gatherings.css');
  assert.match(css, /\.ev-card \.ot-check \{[^}]*display: flex;[^}]*min-height: 44px;/);
  assert.match(css, /\.ev-tabs a \{[^}]*min-height: 44px;/);
});
