// The table plan (ext/gatherings/seating.js, EVENTS spec 4.19): tables with
// seats; a table of 8 booked takes a free table that seats 8, and with none
// free that kind is sold out; the desk seats a booking together, never past
// a table's seats; "Seat everyone else" keeps each booking together; a
// table taken off unseats its places; the door and the plan show the table.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, member, send, ok as okSite } from './site-helpers.js';

let db, mgr, staff, g, table8, general;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();

before(async () => {
  ({ db, mgr } = await campaign('Gala seating'));
  staff = await member(mgr, 'staff', 'Sasha Staff');
  ok(await mgr.get('/api/site'));
  ok(await mgr.action('workspace.gatherings', { on: true }));
  g = ok(await mgr.action('gathering.create', { title: 'Seated gala', starts_at: soon(48), ends_at: soon(52), type: 'gala', capacity: 60, seating: true })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  general = ok(await mgr.get(`/api/gatherings/${g.id}`)).types.find((y) => !y.walk_in);
  table8 = ok(await mgr.action('ticket.type.save', { gathering_id: g.id, name: 'Table of 8', seats_per: 8, max_per_order: 2 })).type;
});

test('a table of 8 takes a free table that seats 8; with none, it is sold out', async () => {
  // No tables yet: sold out though the room is there.
  const none = await send('tickets', { gathering_id: g.id, [`qty_${table8.id}`]: 1, first_name: 'Ada', email: 'ada.seat@example.org' });
  assert.equal(none.status, 400, JSON.stringify(none.json));
  assert.match(none.json.error, /all taken/);
  const made = ok(await mgr.action('gathering.tables.add', { gathering_id: g.id, count: 2, seats: 8 })).tables;
  assert.deepEqual(made.map((x) => x.name), ['Table 1', 'Table 2']);
  ok(await mgr.action('gathering.table.save', { gathering_id: g.id, name: 'Head table', seats: 10 }));
  okSite(await send('tickets', { gathering_id: g.id, [`qty_${table8.id}`]: 1, first_name: 'Ada', email: 'ada.seat@example.org' }));
  const seats = await rows(`select t.table_id from tickets t where t.type_id = $1 and t.status = 'issued'`, [table8.id]);
  assert.equal(seats.length, 8);
  assert.equal(new Set(seats.map((r) => r.table_id)).size, 1, 'all eight at one table');
  assert.ok(made.some((x) => x.id === seats[0].table_id), 'the smallest table that fits (8, not the head table of 10)');
  // Two more tables of 8: one 8-seat table left, then the 10-seat one.
  okSite(await send('tickets', { gathering_id: g.id, [`qty_${table8.id}`]: 2, first_name: 'Bo', email: 'bo.seat@example.org' }));
  const third = await send('tickets', { gathering_id: g.id, [`qty_${table8.id}`]: 1, first_name: 'Cy', email: 'cy.seat@example.org' });
  assert.equal(third.status, 400, "every table is taken");
  const page = ok(await mgr.get(`/api/gatherings/${g.id}/seating`));
  assert.equal(page.tables.reduce((n, x) => n + x.taken, 0), 24);
});

test('the desk seats a booking together, never past a table’s seats; seat everyone else', async () => {
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: general.id, units: 3, name: 'Dee Party' }));
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, type_id: general.id, units: 2, name: 'Eli Pair' }));
  const small = ok(await mgr.action('gathering.table.save', { gathering_id: g.id, name: 'Table 9', seats: 4 })).table;
  const plan = ok(await mgr.get(`/api/gatherings/${g.id}/seating`));
  const dee = plan.places.find((p) => p.name === 'Dee Party');
  assert.equal(dee.party, 3);
  ok(await staff.client.action('ticket.seat', { gathering_id: g.id, table_id: small.id, order_id: dee.order_id }));
  const eli = plan.places.find((p) => p.name === 'Eli Pair');
  const full = await mgr.action('ticket.seat', { gathering_id: g.id, table_id: small.id, order_id: eli.order_id });
  assert.equal(full.status, 409);
  assert.match(full.json.error, /1 seat free/);
  // One place moved on its own.
  ok(await mgr.action('ticket.seat', { gathering_id: g.id, table_id: small.id, ticket_ids: [eli.id] }));
  ok(await mgr.action('ticket.seat', { gathering_id: g.id, table_id: null, ticket_ids: [eli.id] }));
  // Fewer seats than sit there.
  assert.equal((await mgr.action('gathering.table.save', { gathering_id: g.id, id: small.id, name: 'Table 9', seats: 2 })).status, 409);
  // Seat everyone else: Eli's pair goes to one table together.
  const auto = ok(await mgr.action('gathering.seating.auto', { gathering_id: g.id }));
  assert.equal(auto.left, 0);
  const after = ok(await mgr.get(`/api/gatherings/${g.id}/seating`));
  const pair = after.places.filter((p) => p.order_id === eli.order_id);
  assert.equal(new Set(pair.map((p) => p.table_id)).size, 1);
  assert.ok(pair[0].table_id);
  // The door shows the table.
  const door = ok(await mgr.get(`/api/gatherings/${g.id}/door`));
  assert.ok(door.tickets.filter((t) => t.tb).length >= 29);
  // Taken off: its places are unseated, not cancelled.
  const gone = ok(await mgr.action('gathering.table.remove', { id: small.id }));
  assert.equal(gone.unseated, 3);
  const dee2 = ok(await mgr.get(`/api/gatherings/${g.id}/seating`)).places.filter((p) => p.order_id === dee.order_id);
  assert.ok(dee2.every((p) => p.table_id === null && p.status === 'issued'));
});

test('off: seating answers not found', async () => {
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await mgr.get(`/api/gatherings/${g.id}/seating`)).status, 404);
  assert.equal((await mgr.action('gathering.tables.add', { gathering_id: g.id, count: 1, seats: 8 })).status, 404);
  ok(await mgr.action('workspace.gatherings', { on: true }));
});
