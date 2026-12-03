// Events and tickets, after review (ext/gatherings, EVENTS spec Part A): the
// shift's own booking paths on an event's shift go through tickets (room is
// counted once; dropping out frees the seat); turning the switch on catches
// up on what changed while it was off; a table's quantity counts tables;
// dietary and access notes always have an end date; a house party's address
// never reaches the public website; the Shifts area still decides what the
// Events area may do to a shift; ticket messages stop when
// the switch does; a typed guest is emptied when that person is deleted; the
// Events area stays out of sight while off; a booking with no buyer still
// has a name; and guests read "places", never "tickets".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, send, ok as okSite, member, hit } from './site-helpers.js';
import { runDueJobs } from '../lib/jobs.js';
import { _setClockForTest } from '../ext/texting/rules.js';
import { loadEvents } from '../ext/site/loaders.js';
import { ticketWords } from '../ext/schedule/tell.js';

let db, mgr, ws;
const realFetch = globalThis.fetch;
const emails = [];
const ENV = ['RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const future = (h) => new Date(Date.now() + h * 3600000).toISOString();
const runJobs = async () => {
  for (let i = 0; i < 12; i += 1) {
    const r = await runDueJobs(db, { workspaceId: ws });
    assert.equal(r.failed, 0, 'no job failed');
    if (!r.ran) break;
  }
};
const switchTo = async (on) => ok(await mgr.action('workspace.gatherings', { on }));
const live = async (gid) => Number((await one(`select count(*)::int as n from tickets where gathering_id = $1 and status in ('issued', 'checked_in')`, [gid])).n);
const eventPage = async (title, extra = {}) => ok(await mgr.action('gathering.create', { title, starts_at: future(72), ends_at: future(74), ...extra })).gathering;

before(async () => {
  ({ db, mgr, ws } = await campaign('Events review'));
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      emails.push({ ...JSON.parse(init.body) });
      return new Response('{}', { status: 200 });
    }
    if (String(url).startsWith('https://api.twilio.com/')) return new Response(JSON.stringify({ sid: 'SM1', status: 'queued' }), { status: 201 });
    return realFetch(url, init);
  };
  process.env.RESEND_API_KEY = 'test-key';
  ok(await mgr.get('/api/site')); // the website, with its Events section
  await switchTo(true);
});
after(() => {
  globalThis.fetch = realFetch;
  _setClockForTest(null);
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});

test('a full event refuses "Count me in" and the desk\'s assign; with room, each is a ticket counted against it', async () => {
  const g = await eventPage('Full hall', { capacity: 2 });
  const vol = await member(mgr, 'volunteer', 'Val Example');
  // Room: the desk's assign is a ticket, under the room's count.
  const ann = await mgr.createPerson('Ann Review', { email: 'ann.review@example.org' });
  const a = ok(await mgr.action('shift.assign', { shift_id: g.shift_id, person_id: ann.id })).assignment;
  const t = await one('select person_id, assignment_id, status from tickets where gathering_id = $1', [g.id]);
  assert.deepEqual(t, { person_id: ann.id, assignment_id: a.id, status: 'issued' }, 'the booking holds a seat as a ticket');
  // A typed guest takes the last seat: the event is full.
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, name: 'Bo Review' }));
  assert.equal(await live(g.id), 2);
  const bea = await mgr.createPerson('Bea Review');
  const assign = await mgr.action('shift.assign', { shift_id: g.shift_id, person_id: bea.id });
  assert.equal(assign.status, 409, JSON.stringify(assign.json));
  const joined = await vol.client.action('shift.join', { shift_id: g.shift_id });
  assert.equal(joined.status, 409, JSON.stringify(joined.json));
  assert.equal(await live(g.id), 2, 'never an eleventh person');
  assert.equal(Number((await one('select count(*)::int as n from shift_assignments where shift_id = $1', [g.shift_id])).n), 1);
});

test('dropping out frees the seat: taken off, "Can\'t make it" and declined each cancel the ticket', async () => {
  const g = await eventPage('Drop night', { capacity: 3 });
  const vol = await member(mgr, 'volunteer', 'Wen Example');
  const cy = await mgr.createPerson('Cy Review');
  const di = await mgr.createPerson('Di Review');
  const cyA = ok(await mgr.action('shift.assign', { shift_id: g.shift_id, person_id: cy.id })).assignment.id;
  const diA = ok(await mgr.action('shift.assign', { shift_id: g.shift_id, person_id: di.id })).assignment.id;
  ok(await vol.client.action('shift.join', { shift_id: g.shift_id }));
  assert.equal(await live(g.id), 3);
  // Declined at the desk: the seat is free, the order closed.
  ok(await mgr.action('shift.setStatus', { id: cyA, status: 'declined' }));
  assert.equal(await live(g.id), 2);
  const cyT = await one('select t.status, o.status as order_status from tickets t join ticket_orders o on o.id = t.order_id where t.assignment_id = $1', [cyA]);
  assert.deepEqual(cyT, { status: 'cancelled', order_status: 'cancelled' });
  // Back on: a fresh ticket, under the room.
  ok(await mgr.action('shift.setStatus', { id: cyA, status: 'assigned' }));
  assert.equal(await live(g.id), 3);
  // The volunteer's own "Can't make it".
  ok(await vol.client.action('shift.leave', { shift_id: g.shift_id }));
  assert.equal(await live(g.id), 2);
  // Taken off: cancelled, and no ticket names a booking that is gone.
  ok(await mgr.action('shift.unassign', { id: diA }));
  assert.equal(await live(g.id), 1);
  assert.equal(Number((await one('select count(*)::int as n from tickets where assignment_id = $1', [diA])).n), 0);
  // The other way: a place cancelled on the guest list ends its booking, so
  // turning the switch off and on never gives it back.
  const left = await one(`select id, assignment_id from tickets where gathering_id = $1 and status = 'issued'`, [g.id]);
  ok(await mgr.action('ticket.cancel', { ticket_id: left.id }));
  assert.equal((await one('select status from shift_assignments where id = $1', [left.assignment_id])).status, 'declined');
  await switchTo(false);
  await switchTo(true);
  assert.equal(await live(g.id), 0);
});

test('turned on again: bookings made while it was off get a ticket; ones that ended lose theirs', async () => {
  const g = await eventPage('Off and on', { capacity: 10 });
  const ed = await mgr.createPerson('Ed Review');
  const fi = await mgr.createPerson('Fi Review');
  const fiA = ok(await mgr.action('shift.assign', { shift_id: g.shift_id, person_id: fi.id })).assignment.id;
  assert.equal(await live(g.id), 1);
  await switchTo(false);
  ok(await mgr.action('shift.assign', { shift_id: g.shift_id, person_id: ed.id }));
  ok(await mgr.action('shift.setStatus', { id: fiA, status: 'declined' }));
  assert.equal(await live(g.id), 1, 'nothing written while off');
  await switchTo(true);
  const held = await rows(`select person_id from tickets where gathering_id = $1 and status = 'issued'`, [g.id]);
  assert.deepEqual(held.map((r) => r.person_id), [ed.id]);
});

test('a table\'s quantity counts tables: 5 tables of 8 sell five, never a sixth; "taken" is in tables', async () => {
  const g = await eventPage('Table supper', { type: 'fundraiser', capacity: 100 });
  const table = ok(await mgr.action('ticket.type.save', { gathering_id: g.id, name: 'Table of 8', seats_per: 8, quantity: 5 })).type;
  for (let i = 0; i < 5; i += 1) {
    const o = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: table.id, name: `Host ${i} Review` }), `table ${i + 1}`);
    assert.equal(o.tickets.length, 8);
  }
  const sixth = await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: table.id, name: 'Host Six Review' });
  assert.deepEqual([sixth.status, sixth.json.error], [409, 'Those tickets are sold out']);
  const det = ok(await mgr.get(`/api/gatherings/${g.id}`));
  assert.equal(det.types.find((t) => t.id === table.id).taken, 5);
});

test('needs always end: an unpublished event\'s are queued to clear; off, the job queues nothing and due needs are cleared as it is turned off; a removed event\'s go at once', async () => {
  const g = await eventPage('Quiet supper', { type: 'gala' });
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, name: 'Gil Review', needs: 'No shellfish' }));
  const job = await one(`select run_at from jobs where workspace_id = $1 and kind = 'gathering.forgetNeeds' and status = 'pending' and payload->>'gathering_id' = $2`, [ws, g.id]);
  assert.ok(job, 'queued with the first need, published or not');
  // A second event, not yet due, keeps its needs while off.
  const k = await eventPage('Later supper', { type: 'gala' });
  ok(await mgr.action('ticket.order.free', { gathering_id: k.id, name: 'Kim Review', needs: 'No gluten' }));
  // Over, and its day come: turned off, the due needs go in that same write.
  await db.query(`update shifts set starts_at = now() - interval '50 days', ends_at = now() - interval '50 days' where id = $1`, [g.shift_id]);
  await switchTo(false);
  assert.equal((await one('select needs from tickets where gathering_id = $1', [g.id])).needs, null, 'past its day: cleared as it was turned off');
  await db.query(`update jobs set run_at = now() where workspace_id = $1 and kind = 'gathering.forgetNeeds' and status = 'pending'`, [ws]);
  await runJobs();
  assert.equal((await one('select needs from tickets where gathering_id = $1', [k.id])).needs, 'No gluten', 'nothing written while off');
  const again = await one(`select run_at from jobs where workspace_id = $1 and kind = 'gathering.forgetNeeds' and status = 'pending' and payload->>'gathering_id' = $2`, [ws, k.id]);
  assert.equal(again, undefined, 'nothing queued while off');
  await switchTo(true);
  const back = await one(`select run_at from jobs where workspace_id = $1 and kind = 'gathering.forgetNeeds' and status = 'pending' and payload->>'gathering_id' = $2`, [ws, k.id]);
  assert.ok(back, 'queued again once on');
  await db.query(`update shifts set starts_at = now() - interval '50 days', ends_at = now() - interval '50 days' where id = $1`, [k.shift_id]);
  await db.query(`update jobs set run_at = now() where workspace_id = $1 and kind = 'gathering.forgetNeeds' and status = 'pending'`, [ws]);
  await runJobs();
  assert.equal((await one('select needs from tickets where gathering_id = $1', [k.id])).needs, null, 'cleared once on');
  // A removed event: its cancelled tickets keep no needs.
  const h = await eventPage('Removed supper', { type: 'gala' });
  const o = ok(await mgr.action('ticket.order.free', { gathering_id: h.id, name: 'Hu Review', needs: 'Step-free' }));
  ok(await mgr.action('ticket.order.cancel', { order_id: o.order_id }));
  ok(await mgr.action('gathering.remove', { id: h.id }));
  assert.equal((await one('select needs from tickets where gathering_id = $1', [h.id])).needs, null);
});

test('ticket reminders are claimed only when email can send them', async () => {
  _setClockForTest(() => new Date('2030-05-06T22:00:00Z'));
  const saveKey = process.env.RESEND_API_KEY;
  try {
    const g = ok(await mgr.action('gathering.create', { title: 'Texting only', starts_at: '2030-05-07T18:00:00-07:00', ends_at: '2030-05-07T20:00:00-07:00' })).gathering;
    const ivy = await mgr.createPerson('Ivy Review', { email: 'ivy.review@example.org', phone: '+16045550111' });
    const o = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: ivy.id }));
    ok(await mgr.action('shift.reminders', { on: true }));
    delete process.env.RESEND_API_KEY;
    Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'ACreview', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+16045550100' });
    _setClockForTest(() => new Date('2030-05-07T01:00:05Z'));
    await db.query(`update jobs set run_at = now() where workspace_id = $1 and key = 'schedule.remind:2030-05-06'`, [ws]);
    await runJobs();
    assert.equal((await one('select reminded_at from tickets where id = $1', [o.tickets[0].id])).reminded_at, null, 'left for when email is connected');
    ok(await mgr.action('shift.reminders', { on: false }));
  } finally {
    process.env.RESEND_API_KEY = saveKey;
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) delete process.env[k];
    _setClockForTest(null);
  }
});

test('a house party\'s address stays off the public website, its calendars and its map', async () => {
  const before0 = (await hit('/site/')).text;
  assert.ok(!before0.includes('Lantern Evening'));
  const g = await eventPage('Lantern Evening', { type: 'house_party', location: '41 Example Crescent' });
  assert.equal(g.address_after_booking, true);
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const w = await one('select id, settings from workspaces where id = $1', [ws]);
  const e = (await loadEvents(db, w, 200, 'event')).find((x) => x.id === g.shift_id);
  assert.ok(e, 'listed');
  assert.deepEqual([e.location, e.lat, e.lng], ['', null, null]);
  const home = (await hit('/site/')).text;
  assert.ok(home.includes('Lantern Evening'), 'on the page as soon as it is published');
  assert.ok(!home.includes('Example Crescent'), 'never the address');
  for (const path of ['/site/events.ics', `/site/events/${g.shift_id}.ics`]) {
    const r = await hit(path);
    assert.equal(r.status, 200, path);
    assert.ok(r.text.includes('Lantern Evening'), path);
    assert.ok(!r.text.includes('Example Crescent'), path);
  }
  // Shown again once the box is cleared.
  ok(await mgr.action('gathering.edit', { id: g.id, address_after_booking: false }));
  assert.ok((await hit(`/site/events/${g.shift_id}.ics`)).text.includes('Example Crescent'));
});

test('the Shifts area still decides: Events alone never makes, publishes or crews a shift', async () => {
  const sam = await member(mgr, 'staff', 'Sam Review');
  const g = await eventPage('Area check');
  const crewShift = ok(await mgr.action('shift.create', { title: 'Area crew', starts_at: future(70), kind: 'event' })).shift;
  ok(await mgr.action('permission.member.set', { user_id: sam.id, grant: [], deny: ['shifts'] }));
  assert.equal((await sam.client.action('gathering.create', { title: 'Sneaky', starts_at: future(30) })).status, 403);
  assert.equal((await sam.client.action('gathering.crew', { id: g.id, shift_ids: [crewShift.id] })).status, 403);
  // Putting a shift on the website is shift.public's, as on the Shifts screen.
  assert.equal((await sam.client.action('gathering.publish', { id: g.id, on: true })).status, 403);
  ok(await mgr.action('permission.member.set', { user_id: sam.id, grant: [], deny: [] }));
  ok(await sam.client.action('gathering.publish', { id: g.id, on: true }));
  ok(await sam.client.action('gathering.crew', { id: g.id, shift_ids: [crewShift.id] }));
});

test('messages already queued about tickets stop when the switch is turned off', async () => {
  emails.length = 0;
  const g = await eventPage('Stopped message');
  const jo = await mgr.createPerson('Jo Review', { email: 'jo.review@example.org' });
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: jo.id }));
  ok(await mgr.action('ticket.tellAll', { gathering_id: g.id, note: 'New room.' }));
  await switchTo(false);
  await runJobs();
  assert.deepEqual(emails.map((m) => m.to[0]), [], 'nothing sent while off');
  const n = await rows(`select state from shift_notices where workspace_id = $1 and ticket_id is not null and person_id = $2`, [ws, jo.id]);
  assert.deepEqual(n.map((r) => r.state), ['done'], 'closed, not left to go out later');
  await switchTo(true);
});

test('deleting a person empties a seat that names them only by email or phone', async () => {
  const g = await eventPage('Named guest');
  const kit = await mgr.createPerson('Kit Review', { email: 'kit.review@example.org', phone: '+16045550177' });
  const host = await mgr.createPerson('Lou Review');
  const o = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: host.id, units: 3, attendees: [
    { name: 'Kit R.', email: 'KIT.review@example.org' }, { name: 'Kit again', phone: '604 555 0177' },
  ] }));
  ok(await mgr.action('workspace.deletePeople', { on: true }));
  const pre = ok(await mgr.get(`/api/people/delete/preview?person=${kit.id}`));
  ok(await mgr.action('person.delete', { person: kit.id, token: pre.token, typed: 'Kit Review' }));
  const seats = await rows('select attendee_name, attendee_email, attendee_phone from tickets where order_id = $1 and person_id is null order by created_at', [o.order_id]);
  assert.deepEqual(seats, [
    { attendee_name: null, attendee_email: null, attendee_phone: null },
    { attendee_name: null, attendee_email: null, attendee_phone: null },
  ]);
});

test('while off, the Events area is nowhere: not under Permissions, not in anyone\'s areas', async () => {
  const sam = await member(mgr, 'staff', 'Sue Review');
  await switchTo(false);
  try {
    const perms = ok(await mgr.get('/api/admin/permissions'));
    assert.ok(!perms.areas.some((a) => a.key === 'events'));
    assert.ok(!Object.values(perms.base).some((l) => l.includes('events')));
    assert.ok(!perms.members.some((m) => m.areas.includes('events')));
    assert.ok(!ok(await sam.client.get('/api/auth/me')).areas.includes('events'));
    assert.ok(!ok(await mgr.get('/api/auth/me')).areas.includes('events'));
  } finally { await switchTo(true); }
  assert.ok(ok(await sam.client.get('/api/auth/me')).areas.includes('events'));
  assert.ok(ok(await mgr.get('/api/admin/permissions')).areas.some((a) => a.key === 'events'));
});

test('a booking with no buyer is named by its first seat: "Guest of Mia Review", never "Guest of "', async () => {
  const g = await eventPage('No buyer');
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, name: 'Mia Review', units: 3 }));
  const list = ok(await mgr.get(`/api/gatherings/${g.id}/attendees`)).attendees;
  assert.deepEqual(list.map((a) => a.name), ['Mia Review', 'Guest of Mia Review', 'Guest of Mia Review']);
  assert.ok(list.every((a) => a.buyer === 'Mia Review'));
});

test('guests read "places", never "tickets"', () => {
  const w = ticketWords({ say: 'reminder', shift: { title: 'Gala', starts_at: '2030-05-07T01:00:00Z' }, count: 3, workspaceName: 'Example' });
  assert.match(w.email, /You have 3 places\./);
  assert.ok(!/ticket/i.test(w.email + w.subject));
});

test('the website\'s RSVP form asks how many guests and about needs, only for an event that takes them', async () => {
  const g = await eventPage('Form check', { type: 'gala', max_guests: 2 });
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const html = (await hit('/site/')).text;
  const form = html.slice(html.indexOf(g.shift_id) - 4000, html.indexOf(g.shift_id) + 4000);
  assert.match(html, new RegExp(`name="guests"`));
  assert.match(html, /name="needs"/);
  assert.ok(form.length > 0);
  okSite(await send('rsvp', { first_name: 'Nia', email: 'nia.review@example.org', shift_id: g.shift_id, guests: 2, needs: 'Wheelchair' }));
  assert.equal(await live(g.id), 3);
  // Off: the form is as it always was.
  await switchTo(false);
  try {
    const off = (await hit('/site/')).text;
    assert.ok(!/name="guests"/.test(off) && !/name="needs"/.test(off));
  } finally { await switchTo(true); }
});

test('a moved event asks to tell everyone only when someone is going', async () => {
  const g = await eventPage('Nobody yet');
  const empty = ok(await mgr.action('shift.update', { id: g.shift_id, starts_at: future(80), ends_at: future(82) }));
  assert.equal(empty.ask, undefined, 'nobody to tell');
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, name: 'Oz Review' }));
  const moved = ok(await mgr.action('shift.update', { id: g.shift_id, starts_at: future(84), ends_at: future(86) }));
  assert.deepEqual([moved.ask, moved.gathering_id], ['tellTickets', g.id]);
});
