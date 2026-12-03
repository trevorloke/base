// Events and tickets, who sees what (ext/gatherings, EVENTS spec Part A): the
// Events area (staff and treasurers by default, a volunteer never); the
// guest list's download (contacts only with the Data area); what a campaign
// export leaves out (codes, needs); and what deleting a person does to their
// bookings and their seats on someone else's.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own } from './helpers.js';
import { app } from '../index.js';

let db, mgr, ws, staff, vol, g;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const future = (h) => new Date(Date.now() + h * 3600000).toISOString();
const join = async (role, name) => {
  const inv = ok(await mgr.action('member.invite', { email: own(`gp-${name}@example.org`), role }));
  const c = new Client();
  const j = ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
  return { client: c, id: j.user.id };
};
const csv = async (c, q = '') => {
  const res = await app.request(`/api/gatherings/${g.id}/attendees.csv${q}`, { headers: { cookie: c.cookie } });
  return { status: res.status, text: await res.text() };
};

before(async () => {
  db = await freshDb();
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: 'Events perms', jurisdiction: 'bc-municipal' })).json.workspace.id;
  staff = await join('staff', 'Sam');
  vol = await join('volunteer', 'Vi');
  ok(await mgr.action('workspace.gatherings', { on: true }));
  g = ok(await mgr.action('gathering.create', { title: 'Spring gala', starts_at: future(48), type: 'gala' })).gathering;
});

test('a volunteer reads and does nothing here; staff run the desk', async () => {
  for (const path of ['/api/gatherings', `/api/gatherings/${g.id}`, `/api/gatherings/${g.id}/attendees`, '/api/gatherings/switch']) {
    assert.equal((await vol.client.get(path)).status, 403, path);
  }
  assert.equal((await vol.client.action('gathering.create', { title: 'Mine', starts_at: future(30) })).status, 403);
  assert.equal((await vol.client.action('ticket.order.free', { gathering_id: g.id, name: 'Jo Example' })).status, 403);
  ok(await staff.client.action('ticket.order.free', { gathering_id: g.id, name: 'Kai Example', email: 'kai.perms@example.org', needs: 'Vegetarian' }));
  assert.equal(ok(await staff.client.get(`/api/gatherings/${g.id}/attendees`)).attendees.length, 1);
  // Calling off and taking down are a manager's.
  assert.equal((await staff.client.action('gathering.cancel', { id: g.id })).status, 403);
  assert.equal((await staff.client.action('gathering.remove', { id: g.id })).status, 403);
});

test('the guest list download: needs on request; email and phone only with the Data area', async () => {
  const plain = await csv(staff.client);
  assert.equal(plain.status, 200);
  assert.match(plain.text.split('\n')[0], /^Name,Ticket,Status,Checked in\r?$/);
  assert.ok(!plain.text.includes('Vegetarian'));
  assert.ok((await csv(staff.client, '?needs=1')).text.includes('Vegetarian'));
  const contacts = await csv(mgr, '?contacts=1');
  assert.equal(contacts.status, 200);
  assert.ok(contacts.text.includes('kai.perms@example.org'));
  ok(await mgr.action('permission.member.set', { user_id: staff.id, grant: [], deny: ['data'] }));
  assert.equal((await csv(staff.client, '?contacts=1')).status, 403);
  assert.equal((await csv(staff.client)).status, 200, 'the plain list is still theirs');
  ok(await mgr.action('permission.member.set', { user_id: staff.id, grant: [], deny: [] }));
});

test('the campaign export leaves out every code and every need', async () => {
  const ex = ok(await mgr.get('/api/export'));
  assert.ok(ex.gatherings.length >= 1 && ex.ticket_types.length >= 1 && ex.tickets.length >= 1 && ex.ticket_orders.length >= 1);
  for (const t of ex.tickets) for (const k of ['code_hash', 'short_code', 'needs']) assert.ok(!(k in t), `tickets.${k}`);
  for (const o of ex.ticket_orders) assert.ok(!('code_hash' in o), 'ticket_orders.code_hash');
});

test('deleting a person: their own booking goes; a seat on someone else’s booking stays, no longer theirs', async () => {
  const buyer = await mgr.createPerson('Lee Example', { email: 'lee.perms@example.org' });
  const gone = await mgr.createPerson('Mo Example', { email: 'mo.perms@example.org' });
  const own1 = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: gone.id }));
  const theirs = ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: buyer.id, units: 2 }));
  // The second seat on Lee's booking is Mo's.
  await db.query('update tickets set person_id = $1 where id = $2', [gone.id, theirs.tickets[1].id]);
  ok(await mgr.action('workspace.deletePeople', { on: true }));
  const pre = ok(await mgr.get(`/api/people/delete/preview?person=${gone.id}`));
  ok(await mgr.action('person.delete', { person: gone.id, token: pre.token, typed: 'Mo Example' }));
  const count = async (sql, p) => Number((await db.query(sql, p)).rows[0].n);
  assert.equal(await count('select count(*)::int as n from ticket_orders where id = $1', [own1.order_id]), 0, 'their own booking is gone');
  assert.equal(await count('select count(*)::int as n from tickets where order_id = $1', [own1.order_id]), 0, 'and its seats');
  const seat = (await db.query('select person_id, attendee_name, attendee_email, needs from tickets where id = $1', [theirs.tickets[1].id])).rows[0];
  assert.deepEqual(seat, { person_id: null, attendee_name: null, attendee_email: null, needs: null }, 'the seat stays on Lee’s booking, no longer Mo’s');
  assert.equal(await count('select count(*)::int as n from tickets where order_id = $1', [theirs.order_id]), 2);
  assert.equal((await mgr.get('/api/audit/verify')).json.ok, true);
});
