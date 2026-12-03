// A place's status without money (ext/gatherings words.js plainStatus, EVENTS
// spec 4.16): the statuses only a paid place has — held (being paid for),
// released (an unpaid hold let go), refunded — never reach someone kept out
// of money. Refunded and released read cancelled, held reads pending; the
// same on the guest list, its CSV, the table plan and every door answer.
// Someone who sees money is shown them as they are.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, member, send, ok as okSite } from './site-helpers.js';
import { app } from '../index.js';
import { _resetFind } from '../ext/gatherings/door.js';

let db, mgr, ws, staff, g;
const T = {};
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
let n = 0;
const cid = () => `plain-${Date.now()}-${(n += 1)}-abcdef`;
const PAID_ONLY = /^(held|released|refunded)$/;

before(async () => {
  ({ db, mgr, ws } = await campaign('Events plain status'));
  staff = await member(mgr, 'staff', 'Sid Nomoney');
  ok(await mgr.action('permission.member.set', { user_id: staff.id, grant: [], deny: ['money'] }));
  ok(await mgr.get('/api/site'));
  ok(await mgr.action('workspace.gatherings', { on: true }));
  g = ok(await mgr.action('gathering.create', { title: 'Plain town hall', starts_at: soon(2), ends_at: soon(4), type: 'town_hall', capacity: 40 })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  for (const [first, st] of [['Hal', 'held'], ['Rel', 'released'], ['Ref', 'refunded'], ['Iss', 'issued']]) {
    const email = `${first.toLowerCase()}.plain@example.org`;
    okSite(await send('rsvp', { first_name: first, last_name: 'Plainly', email, shift_id: g.shift_id, guests: 0 }));
    const t = await one(`select t.* from tickets t join ticket_orders o on o.id = t.order_id join persons p on p.id = o.person_id
      where lower(p.email) = $1`, [email]);
    await db.query(`update tickets set status = $2, held_until = $3 where id = $1`, [t.id, st, st === 'held' ? soon(1) : null]);
    T[st] = { ...t, status: st, name: `${first} Plainly` };
  }
});

test('the guest list: held reads pending, released and refunded cancelled; money sees them as they are', async () => {
  const mine = ok(await staff.client.get(`/api/gatherings/${g.id}/attendees`)).attendees;
  const st = (list, id) => list.find((a) => a.id === id)?.status;
  assert.deepEqual([st(mine, T.held.id), st(mine, T.released.id), st(mine, T.refunded.id), st(mine, T.issued.id)], ['pending', 'cancelled', 'cancelled', 'issued']);
  assert.ok(mine.every((a) => !PAID_ONLY.test(a.status)));
  const theirs = ok(await mgr.get(`/api/gatherings/${g.id}/attendees`)).attendees;
  assert.deepEqual([st(theirs, T.held.id), st(theirs, T.released.id), st(theirs, T.refunded.id)], ['held', 'released', 'refunded']);
});

test('the guest list CSV: no Held, Released or Refunded without money', async () => {
  const csv = async (cookie) => (await app.request(`/api/gatherings/${g.id}/attendees.csv`, { headers: { cookie } })).text();
  const mine = await csv(staff.client.cookie);
  const line = (text, name) => text.split('\n').find((l) => l.startsWith(name)) || '';
  assert.match(line(mine, 'Hal Plainly'), /Not confirmed yet/);
  assert.match(line(mine, 'Rel Plainly'), /Cancelled/);
  assert.match(line(mine, 'Ref Plainly'), /Cancelled/);
  assert.ok(!/Held|Released|Refunded/.test(mine), mine);
  const theirs = await csv(mgr.cookie);
  assert.match(line(theirs, 'Hal Plainly'), /Held/);
  assert.match(line(theirs, 'Rel Plainly'), /Released/);
  assert.match(line(theirs, 'Ref Plainly'), /Refunded/);
});

test('the table plan: a held place reads pending without money', async () => {
  const mine = ok(await staff.client.get(`/api/gatherings/${g.id}/seating`)).places;
  assert.equal(mine.find((p) => p.id === T.held.id)?.status, 'pending');
  assert.ok(mine.every((p) => !PAID_ONLY.test(p.status)));
  const theirs = ok(await mgr.get(`/api/gatherings/${g.id}/seating`)).places;
  assert.equal(theirs.find((p) => p.id === T.held.id)?.status, 'held');
});

test('the door: a check-in’s conflict, the list, the taps and a name found say cancelled or pending without money', async () => {
  _resetFind();
  const tap = async (c, t) => ok(await c.action('ticket.checkin', { gathering_id: g.id, ticket_id: t.id, client_id: cid() })).conflict;
  assert.equal(await tap(staff.client, T.refunded), 'cancelled');
  assert.equal(await tap(staff.client, T.released), 'cancelled');
  assert.equal(await tap(staff.client, T.held), 'pending');
  assert.equal(await tap(mgr, T.refunded), 'refunded');
  assert.equal(await tap(mgr, T.released), 'released');
  // A replay answers as the first did, in the same words.
  const again = cid();
  assert.equal(ok(await staff.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: T.refunded.id, client_id: again })).conflict, 'cancelled');
  const dup = ok(await staff.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: T.refunded.id, client_id: again }));
  assert.deepEqual([dup.duplicate, dup.conflict], [true, 'cancelled']);
  const door = ok(await staff.client.get(`/api/gatherings/${g.id}/door`));
  assert.ok(door.tickets.every((t) => !PAID_ONLY.test(t.st)), JSON.stringify(door.tickets));
  assert.equal(door.tickets.find((t) => t.id === T.refunded.id)?.st, 'cancelled');
  assert.ok(door.mine.length && door.mine.every((k) => !PAID_ONLY.test(k.conflict)), JSON.stringify(door.mine));
  assert.ok(door.conflicts.length && door.conflicts.every((k) => !PAID_ONLY.test(k.conflict)), JSON.stringify(door.conflicts));
  const found = ok(await staff.client.get(`/api/gatherings/${g.id}/find?q=plainly`)).rows;
  assert.ok(found.length >= 3 && found.every((r) => !PAID_ONLY.test(r.st)), JSON.stringify(found));
  assert.equal(found.find((r) => r.id === T.released.id)?.st, 'cancelled');
  const theirs = ok(await mgr.get(`/api/gatherings/${g.id}/door`));
  assert.equal(theirs.tickets.find((t) => t.id === T.refunded.id)?.st, 'refunded');
  assert.ok(theirs.conflicts.some((k) => k.conflict === 'refunded'));
});
