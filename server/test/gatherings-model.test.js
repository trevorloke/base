// Events and tickets, the model (ext/gatherings, EVENTS spec Part A): an
// event shift with bookings becomes an event page and each booking a free
// ticket; seats are counted once, from tickets; the website's RSVP to it is
// a ticket order; addresses, sales windows, capacity and quantity; the race
// for the last seat; a table of eight; renaming; one reminder a guest; a
// cancelled event and everyone told; the shift's own actions guarded.
// Email is a stand-in (a stubbed fetch); the clock is the texting rules'.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, send, ok as okSite, personBy } from './site-helpers.js';
import { runDueJobs } from '../lib/jobs.js';
import { _setClockForTest } from '../ext/texting/rules.js';
import { loadEvents } from '../ext/site/loaders.js';
import { slugProblem } from '../ext/gatherings/actions.js';

let db, mgr, ws;
const realFetch = globalThis.fetch;
const emails = [];
const savedKey = process.env.RESEND_API_KEY;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const future = (h) => new Date(Date.now() + h * 3600000).toISOString();
const runJobs = async () => {
  for (let i = 0; i < 12; i += 1) {
    const r = await runDueJobs(db, { workspaceId: ws });
    assert.equal(r.failed, 0, 'no job failed');
    if (!r.ran) break;
  }
};
const spotsOf = async (shiftId) => {
  const w = (await rows('select id, settings from workspaces where id = $1', [ws]))[0];
  return (await loadEvents(db, w, 200, 'event')).find((e) => e.id === shiftId)?.spots_left;
};
const eventShift = async (title, extra = {}) => ok(await mgr.action('shift.create', { title, starts_at: future(72), ends_at: future(74), kind: 'event', ...extra })).shift;

before(async () => {
  ({ db, mgr, ws } = await campaign('Events model'));
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      emails.push({ ...JSON.parse(init.body), key: init.headers?.['Idempotency-Key'] });
      return new Response('{}', { status: 200 });
    }
    return realFetch(url, init);
  };
  process.env.RESEND_API_KEY = 'test-key';
});
after(() => {
  globalThis.fetch = realFetch;
  _setClockForTest(null);
  if (savedKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = savedKey;
});

test('an event shift with bookings becomes an event page: each live booking a free ticket, seats counted once', async () => {
  const shift = await eventShift('Town hall', { capacity: 5 });
  ok(await mgr.action('shift.public', { id: shift.id, public: true }));
  const ann = await mgr.createPerson('Ann Example', { email: 'ann.events@example.org' });
  const bo = await mgr.createPerson('Bo Example', { email: 'bo.events@example.org' });
  const cy = await mgr.createPerson('Cy Example');
  ok(await mgr.action('shift.assign', { shift_id: shift.id, person_id: ann.id }));
  ok(await mgr.action('shift.assign', { shift_id: shift.id, person_id: bo.id }));
  const cyA = ok(await mgr.action('shift.assign', { shift_id: shift.id, person_id: cy.id })).assignment.id;
  ok(await mgr.action('shift.setStatus', { id: cyA, status: 'declined' }));
  // Off: the website counts bookings, as it always has.
  assert.equal(await spotsOf(shift.id), 3);
  ok(await mgr.action('workspace.gatherings', { on: true }));
  // Not an event shift: refused.
  const canvass = ok(await mgr.action('shift.create', { title: 'Canvass', starts_at: future(30), kind: 'canvass' })).shift;
  assert.equal((await mgr.action('gathering.create', { shift_id: canvass.id })).status, 409);
  const made = ok(await mgr.action('gathering.create', { shift_id: shift.id, type: 'town_hall', max_guests: 2 }));
  assert.equal(made.converted, 2);
  assert.equal((await mgr.action('gathering.create', { shift_id: shift.id })).status, 409, 'one page a shift');
  const tickets = await rows('select person_id, assignment_id, status from tickets where gathering_id = $1 order by created_at', [made.gathering.id]);
  assert.deepEqual(tickets.map((t) => [t.person_id, t.status]).sort(), [[ann.id, 'issued'], [bo.id, 'issued']].sort());
  assert.ok(tickets.every((t) => t.assignment_id));
  // Seats: two tickets — not two tickets and two bookings.
  assert.equal(await spotsOf(shift.id), 3);
  // The website's RSVP now books a ticket (and a guest's seat), never a shift booking.
  const before0 = (await rows('select count(*)::int as n from shift_assignments where shift_id = $1', [shift.id]))[0].n;
  okSite(await send('rsvp', { first_name: 'Dee', last_name: 'Example', email: 'dee.events@example.org', shift_id: shift.id, guests: 1, consent_email: true }));
  assert.equal((await rows('select count(*)::int as n from shift_assignments where shift_id = $1', [shift.id]))[0].n, before0);
  assert.equal(await spotsOf(shift.id), 1);
  const [dee] = await personBy(db, ws, "lower(email) = 'dee.events@example.org'");
  const order = (await rows('select * from ticket_orders where gathering_id = $1 and person_id = $2', [made.gathering.id, dee.id]))[0];
  assert.equal(order.source, 'website');
  assert.ok(order.site_action_id, 'the form it came from');
  const seats = await rows('select person_id, attendee_name from tickets where order_id = $1 order by created_at', [order.id]);
  assert.deepEqual(seats.map((s) => s.person_id), [dee.id, null], 'hers, and an unnamed guest');
  // The same form again: her ticket stands, nothing more.
  okSite(await send('rsvp', { email: 'dee.events@example.org', shift_id: shift.id }));
  assert.equal(await spotsOf(shift.id), 1);
  // More guests than the event takes; then the event is full.
  const many = await send('rsvp', { email: 'eve.events@example.org', shift_id: shift.id, guests: 3 });
  assert.deepEqual([many.status, many.json.field], [400, 'guests']);
  okSite(await send('rsvp', { email: 'fay.events@example.org', shift_id: shift.id }));
  const full = await send('rsvp', { email: 'gus.events@example.org', shift_id: shift.id });
  assert.equal(full.status, 400);
  assert.match(full.json.error, /full/);
  assert.equal(await spotsOf(shift.id), 0);
  // The desk's list names each seat; the unnamed one is the buyer's guest.
  const list = ok(await mgr.get(`/api/gatherings/${made.gathering.id}/attendees`)).attendees;
  assert.ok(list.some((a) => a.name === 'Guest of Dee Example' && a.guest));
  assert.equal(list.filter((a) => a.status === 'issued').length, 5);
  // Turned off again: the shift's bookings take over, unchanged.
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal(await spotsOf(shift.id), 3);
  ok(await mgr.action('workspace.gatherings', { on: true }));
});

test('addresses: lower case, 3 to 60, never a uuid’s shape or .ics; one live event an address', async () => {
  for (const bad of ['ab', 'Town-Hall', 'has space', '-lead', 'trail-', 'a--b', 'tickets', 'thanks', '0b6f1c9e-1f6a-4a6c-9a5e-0d5f7c1c2b3a', 'x'.repeat(61)]) {
    assert.ok(slugProblem(bad), bad);
  }
  for (const good of ['town-hall', 'gala-2026', 'abc']) assert.equal(slugProblem(good), null, good);
  const a = ok(await mgr.action('gathering.create', { title: 'Gala', starts_at: future(100), type: 'gala', slug: 'spring-gala' })).gathering;
  assert.equal(a.mode, 'tickets');
  assert.equal(a.ask_needs, true, 'a gala asks for needs');
  const b = ok(await mgr.action('gathering.create', { title: 'Gala two', starts_at: future(101) })).gathering;
  const taken = await mgr.action('gathering.edit', { id: b.id, slug: 'spring-gala' });
  assert.deepEqual([taken.status, taken.json.field], [409, 'slug']);
  assert.equal((await mgr.action('gathering.edit', { id: b.id, slug: '0b6f1c9e-1f6a-4a6c-9a5e-0d5f7c1c2b3a' })).status, 400);
  // Removed (no tickets in use): its address is free again.
  ok(await mgr.action('gathering.remove', { id: a.id }));
  ok(await mgr.action('gathering.edit', { id: b.id, slug: 'spring-gala' }));
  // Published with no address: one is made from the title.
  const c = ok(await mgr.action('gathering.create', { title: 'Coffee at a supporter’s home', starts_at: future(102), type: 'house_party' })).gathering;
  assert.equal(c.address_after_booking, true);
  const pub = ok(await mgr.action('gathering.publish', { id: c.id, on: true }));
  assert.equal(pub.slug, 'coffee-at-a-supporter-s-home');
  assert.equal((await rows('select public from shifts where id = $1', [c.shift_id]))[0].public, true);
});

test('sales windows, capacity and quantity; the desk adds a guest outside the window; a table is eight seats', async () => {
  const g = ok(await mgr.action('gathering.create', { title: 'Supper', starts_at: future(80), capacity: 10, type: 'fundraiser' })).gathering;
  const det = ok(await mgr.get(`/api/gatherings/${g.id}`));
  const general = det.types.find((t) => !t.walk_in);
  assert.equal(general.name, 'General');
  assert.ok(det.types.some((t) => t.walk_in), 'a walk-in type is made');
  // Paid waits for a later part.
  const paid = await mgr.action('ticket.type.save', { gathering_id: g.id, name: 'VIP', price_cents: 15000 });
  assert.equal(paid.status, 409);
  assert.match(paid.json.error, /Paid tickets/);
  assert.equal((await mgr.action('ticket.type.save', { gathering_id: g.id, name: 'Odd', price_cents: 50 })).status, 400);
  // A table of eight, one table to sell (a type's quantity counts tables).
  const table = ok(await mgr.action('ticket.type.save', { gathering_id: g.id, name: 'Table of 8', seats_per: 8, quantity: 1 })).type;
  const buyer = await mgr.createPerson('Hal Example');
  const t8 = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: table.id, person_id: buyer.id, attendees: [{ name: 'Ida Example' }] }));
  assert.equal(t8.tickets.length, 8);
  const seats = await rows('select person_id, attendee_name from tickets where order_id = $1 order by created_at', [t8.order_id]);
  assert.equal(seats[0].person_id, buyer.id);
  assert.equal(seats[1].attendee_name, 'Ida Example');
  assert.equal(seats.filter((s) => !s.person_id && !s.attendee_name).length, 6, 'the rest unnamed');
  assert.ok(new Set(t8.tickets.map((t) => t.short_code)).size === 8 && t8.tickets.every((t) => /^[A-HJ-NP-Z2-9]{6}$/.test(t.short_code)));
  // Sold out: the table type's quantity.
  const sold = await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: table.id, name: 'Jo Example' });
  assert.deepEqual([sold.status, sold.json.error], [409, 'Those tickets are sold out']);
  // Full: the event's capacity (8 of 10 taken).
  const two = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: general.id, units: 2, name: 'Kim Example' }));
  assert.equal(two.tickets.length, 2);
  const full = await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: general.id, name: 'Lu Example' });
  assert.deepEqual([full.status, full.json.error], [409, 'That event is full — pick another']);
  // Lowering the room below the seats taken: refused.
  assert.deepEqual([(await mgr.action('shift.update', { id: g.shift_id, capacity: 9 })).status], [409]);
  // A website RSVP honours the sales window (the desk does not need to).
  const w = ok(await mgr.action('gathering.create', { title: 'Rally', starts_at: future(90), type: 'rally' })).gathering;
  ok(await mgr.action('gathering.publish', { id: w.id, on: true }));
  const rsvp = ok(await mgr.get(`/api/gatherings/${w.id}`)).types.find((t) => !t.walk_in);
  ok(await mgr.action('ticket.type.save', { gathering_id: w.id, id: rsvp.id, name: rsvp.name, sales_start_at: future(10), max_per_order: 21 }));
  const early = await send('rsvp', { email: 'early.events@example.org', shift_id: w.shift_id });
  assert.equal(early.status, 400);
  assert.equal(early.json.error, 'Tickets aren’t on sale yet');
  ok(await mgr.action('ticket.order.free', { gathering_id: w.id, name: 'Mo Example' }));
  ok(await mgr.action('ticket.type.save', { gathering_id: w.id, id: rsvp.id, name: rsvp.name, sales_end_at: future(-1), max_per_order: 21 }));
  assert.equal((await send('rsvp', { email: 'late.events@example.org', shift_id: w.shift_id })).json.error, 'Ticket sales have ended');
});

test('the race for the last seat: two at once, one ticket', async () => {
  const g = ok(await mgr.action('gathering.create', { title: 'Small room', starts_at: future(60), capacity: 1 })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const r = await Promise.all([
    send('rsvp', { email: 'one.race@example.org', shift_id: g.shift_id }),
    send('rsvp', { email: 'two.race@example.org', shift_id: g.shift_id }),
  ]);
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 400]);
  assert.equal((await rows(`select count(*)::int as n from tickets where gathering_id = $1 and status = 'issued'`, [g.id]))[0].n, 1);
});

test('renaming a seat: it no longer names the person; back to the buyer, it does; nothing personal in History', async () => {
  const g = ok(await mgr.action('gathering.create', { title: 'Training night', starts_at: future(50), type: 'training' })).gathering;
  const nan = await mgr.createPerson('Nan Example', { email: 'nan.events@example.org' });
  const o = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: nan.id }));
  const tid = o.tickets[0].id;
  ok(await mgr.action('ticket.attendee.set', { ticket_id: tid, name: 'Oli Example', email: 'oli.events@example.org' }));
  let t = (await rows('select person_id, attendee_name, attendee_email from tickets where id = $1', [tid]))[0];
  assert.deepEqual(t, { person_id: null, attendee_name: 'Oli Example', attendee_email: 'oli.events@example.org' });
  assert.equal((await rows("select count(*)::int as n from persons where workspace_id = $1 and name = 'Oli Example'", [ws]))[0].n, 0, 'a guest is never made a person');
  const list = ok(await mgr.get(`/api/gatherings/${g.id}/attendees`)).attendees;
  assert.equal(list.find((a) => a.id === tid).name, 'Oli Example');
  ok(await mgr.action('ticket.attendee.set', { ticket_id: tid, buyer: true }));
  t = (await rows('select person_id, attendee_name from tickets where id = $1', [tid]))[0];
  assert.deepEqual(t, { person_id: nan.id, attendee_name: null });
  const log = (await rows(`select payload::text as p from events where workspace_id = $1 and entity_type in ('ticket', 'ticket_order', 'gathering', 'ticket_type')`, [ws])).map((e) => e.p).join('\n');
  assert.ok(!log.includes('oli.events@example.org') && !log.includes('Oli Example'), 'no guest details in History');
  assert.ok(!/short_code|code_hash/.test(log), 'no codes in History');
});

test('one reminder a guest the evening before (the shift reminders leave the event’s bookings to it); a bare seat is its buyer’s', async () => {
  emails.length = 0;
  // A clock of its own: Monday May 6, 2030, 3 pm in B.C.
  _setClockForTest(() => new Date('2030-05-06T22:00:00Z'));
  try {
    const shift = ok(await mgr.action('shift.create', { title: 'Kickoff', starts_at: '2030-05-07T18:00:00-07:00', ends_at: '2030-05-07T20:00:00-07:00', kind: 'event' })).shift;
    const crew = ok(await mgr.action('shift.create', { title: 'Kickoff crew', starts_at: '2030-05-07T16:00:00-07:00', kind: 'event' })).shift;
    const pa = await mgr.createPerson('Pat Example', { email: 'pat.events@example.org' });
    const qu = await mgr.createPerson('Quin Example', { email: 'quin.events@example.org' });
    const ro = await mgr.createPerson('Ros Example', { email: 'ros.events@example.org' });
    ok(await mgr.action('shift.assign', { shift_id: shift.id, person_id: pa.id }));
    ok(await mgr.action('shift.assign', { shift_id: crew.id, person_id: ro.id }));
    const g = ok(await mgr.action('gathering.create', { shift_id: shift.id, type: 'kickoff' })).gathering;
    // Quin books two seats (one a guest), and a third seat goes to Ros by name on Quin's order.
    const o = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: qu.id, units: 2 }));
    assert.equal(o.tickets.length, 2);
    ok(await mgr.action('shift.reminders', { on: true }));
    // 6 pm.
    _setClockForTest(() => new Date('2030-05-07T01:00:05Z'));
    await db.query(`update jobs set run_at = now() where workspace_id = $1 and key = 'schedule.remind:2030-05-06'`, [ws]);
    await runJobs();
    // (Places booked earlier on the website went out as they were booked.)
    const to = emails.filter((m) => !/^You’re booked/.test(m.subject)).map((m) => m.to[0]).sort();
    assert.deepEqual(to, ['pat.events@example.org', 'quin.events@example.org', 'ros.events@example.org'], 'Pat and Quin by ticket, Ros by her crew booking — once each');
    const quin = emails.find((m) => m.to[0] === 'quin.events@example.org');
    assert.equal(quin.subject, 'Tomorrow: Kickoff');
    assert.match(quin.text, /A reminder — see you tomorrow\.[\s\S]*You have 2 places\./);
    assert.equal(emails.find((m) => m.to[0] === 'ros.events@example.org').subject, 'Tomorrow: Kickoff crew');
    // Once only.
    emails.length = 0;
    await db.query(`update jobs set status = 'pending', run_at = now() where workspace_id = $1 and key = 'schedule.remind:2030-05-06'`, [ws]);
    await runJobs();
    assert.deepEqual(emails, []);
    ok(await mgr.action('shift.reminders', { on: false }));
  } finally { _setClockForTest(null); }
});

test('a cancelled event: RSVPs stop at once, every ticket is cancelled, everyone with one is told; then it can be removed', async () => {
  emails.length = 0;
  const g = ok(await mgr.action('gathering.create', { title: 'Picnic', starts_at: future(40), type: 'other' })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  okSite(await send('rsvp', { first_name: 'Sol', email: 'sol.events@example.org', shift_id: g.shift_id }));
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, name: 'Tam Example' }));
  // Not before it is cancelled.
  assert.deepEqual([(await mgr.action('gathering.remove', { id: g.id })).status], [409]);
  assert.equal((await mgr.action('shift.delete', { id: g.shift_id })).json.error, 'Cancel the event first');
  const staffish = await mgr.action('gathering.cancel', { id: g.id, note: 'Rain. See you next month.' });
  const c = ok(staffish);
  assert.equal(c.cancelled, 2);
  assert.equal(c.told, 1, 'Sol, by email; Tam was typed in and has no record');
  await runJobs();
  assert.equal(emails.length, 1);
  assert.equal(emails[0].subject, 'Cancelled: Picnic');
  assert.match(emails[0].text, /Picnic is cancelled\.[\s\S]*Rain\. See you next month\./);
  const late = await send('rsvp', { email: 'uma.events@example.org', shift_id: g.shift_id });
  assert.deepEqual([late.status, late.json.error], [400, 'This event is cancelled']);
  assert.equal((await rows(`select count(*)::int as n from tickets where gathering_id = $1 and status <> 'cancelled'`, [g.id]))[0].n, 0);
  ok(await mgr.action('gathering.remove', { id: g.id }));
  assert.equal((await mgr.get(`/api/gatherings/${g.id}`)).status, 404);
});

test('the shift’s own actions: a move asks to tell ticket holders, "Tell everyone with a ticket" sends, a series edit skips the event', async () => {
  emails.length = 0;
  const g = ok(await mgr.action('gathering.create', { title: 'Forum', starts_at: future(70), ends_at: future(72), capacity: 4 })).gathering;
  const vi = await mgr.createPerson('Vi Example', { email: 'vi.events@example.org' });
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: vi.id }));
  const moved = ok(await mgr.action('shift.update', { id: g.shift_id, starts_at: future(75), ends_at: future(77) }));
  assert.deepEqual([moved.ask, moved.gathering_id], ['tellTickets', g.id]);
  const words = ok(await mgr.action('shift.update', { id: g.shift_id, instructions: 'Use the side door' }));
  assert.equal(words.ask, undefined, 'only a change of time or place asks');
  ok(await mgr.action('shift.update', { id: g.shift_id, capacity: 1 }), 'room for the one ticket');
  const told = ok(await mgr.action('ticket.tellAll', { gathering_id: g.id, note: 'We start at the new time.' }));
  assert.equal(told.people, 1);
  await runJobs();
  assert.equal(emails.length, 1);
  assert.equal(emails[0].subject, 'Changed: Forum');
  assert.match(emails[0].text, /We start at the new time\./);
  // A series: the event's shift is left out of "this and the following".
  const other = ok(await mgr.action('shift.create', { title: 'Forum prep', starts_at: future(20), kind: 'event' })).shift;
  const series = '6b0d6a3e-0000-4000-8000-000000000001';
  await db.query('update shifts set series_id = $2 where id = any($1::uuid[])', [[other.id, g.shift_id], series]);
  const s = ok(await mgr.action('shift.series.update', { id: other.id, patch: { instructions: 'Bring chairs' } }));
  assert.deepEqual(s.events, [g.shift_id]);
  assert.deepEqual(s.changed, [other.id]);
  const cancelled = ok(await mgr.action('shift.series.cancel', { id: other.id }));
  assert.ok(!cancelled.called_off.includes(g.shift_id), 'never called off with its series');
  assert.equal((await rows('select deleted_at from shifts where id = $1', [g.shift_id]))[0].deleted_at, null);
});
