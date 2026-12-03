// The door (ext/gatherings/door.js, EVENTS spec 4.12, Part B): check-in by
// a ticket's id (the phone's kept copy), its short code typed, or its own
// code (the QR); a second tap answers "already"; a replay from a phone that
// had no signal lands once; the tap's time is capped at now; undo within
// 15 minutes takes back only its own tap; a cancelled ticket is a conflict
// for the desk; walk-ins online and as a note; the event's crew may use the
// door and nobody else; the crew's kept copy has no names; nothing at the
// door says money or paid.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, member, send, ok as okSite, personBy } from './site-helpers.js';
import { shortHash, codeOf, _resetFind } from '../ext/gatherings/door.js';
import { hashToken } from '../ext/gatherings/codes.js';

let db, mgr, ws, staff, vol, other;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
let n = 0;
const cid = () => `tap-${Date.now()}-${(n += 1)}-abcdef`;
let g;

before(async () => {
  ({ db, mgr, ws } = await campaign('Events door'));
  staff = await member(mgr, 'staff', 'Sasha Staff');
  vol = await member(mgr, 'volunteer', 'Vic Crew');
  other = await member(mgr, 'volunteer', 'Olly Other');
  ok(await mgr.get('/api/site'));
  ok(await mgr.action('workspace.gatherings', { on: true }));
  // Tonight's town hall, on the website, with a crew shift.
  g = ok(await mgr.action('gathering.create', { title: 'Door town hall', starts_at: soon(2), ends_at: soon(4), type: 'town_hall', max_guests: 2, capacity: 40 })).gathering;
  ok(await mgr.action('gathering.publish', { id: g.id, on: true }));
  const crew = ok(await mgr.action('shift.create', { title: 'Door crew', starts_at: soon(1.5), ends_at: soon(4) })).shift;
  ok(await mgr.action('gathering.crew', { id: g.id, shift_ids: [crew.id] }));
  const vp = await mgr.createPerson('Vic Crew', { email: vol.email });
  ok(await mgr.action('shift.assign', { shift_id: crew.id, person_id: vp.id }));
  for (const [first, email, guests] of [['Ana', 'ana.door@example.org', 1], ['Ben', 'ben.door@example.org', 0], ['Cal', 'cal.door@example.org', 2]]) {
    okSite(await send('rsvp', { first_name: first, last_name: 'Doorly', email, shift_id: g.shift_id, guests }));
  }
});

const ticketOf = async (email) => (await one(
  `select t.* from tickets t join ticket_orders o on o.id = t.order_id join persons p on p.id = o.person_id
    where lower(p.email) = $1 and t.person_id = p.id`, [email],
));

test('check in by the kept copy, by the short code and by the QR; a second tap is "already"', async () => {
  const ana = await ticketOf('ana.door@example.org');
  const door = ok(await mgr.get(`/api/gatherings/${g.id}/door`));
  assert.equal(door.access, 'desk');
  const row = door.tickets.find((t) => t.id === ana.id);
  assert.equal(row.s, shortHash(g.id, ana.short_code), 'the short code, hashed with the event');
  assert.equal(row.q, ana.code_hash.slice(0, 16), 'the QR code, hashed');
  assert.equal(row.n, 'Ana Doorly');
  assert.ok(door.tickets.some((t) => t.n === 'Guest of Ana Doorly' && t.g));
  assert.deepEqual([door.count.in, door.count.of], [0, 6]);
  // By id (what the phone matched from its copy).
  const c1 = cid();
  const a1 = ok(await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: ana.id, client_id: c1 }));
  assert.equal(a1.in, true);
  assert.equal(a1.name, 'Ana Doorly');
  assert.equal(a1.count.in, 1);
  // Again from another phone: already, at the first time.
  const a2 = ok(await mgr.action('ticket.checkin', { gathering_id: g.id, ticket_id: ana.id, client_id: cid() }));
  assert.equal(a2.already, true);
  assert.equal(a2.at, a1.at);
  // The short code, typed in lower case with a space.
  const ben = await ticketOf('ben.door@example.org');
  const typed = `${ben.short_code.slice(0, 3).toLowerCase()} ${ben.short_code.slice(3)}`;
  assert.equal(ok(await staff.client.action('ticket.checkin', { gathering_id: g.id, code: typed, client_id: cid() })).name, 'Ben Doorly');
  // The QR: the ticket's own address. Its code is only ever in the email,
  // so here a code is set as the email job would (hash stored).
  const cal = await ticketOf('cal.door@example.org');
  const code = 'Q'.repeat(21) + 'x';
  await db.query('update tickets set code_hash = $2 where id = $1', [cal.id, hashToken(code)]);
  assert.equal(codeOf(`https://example.org/site/k/${code}`), code);
  const q = ok(await vol.client.action('ticket.checkin', { gathering_id: g.id, code: `https://example.org/site/k/${code}`, client_id: cid() }));
  assert.equal(q.name, 'Cal Doorly');
  // A code from nowhere.
  assert.equal((await vol.client.action('ticket.checkin', { gathering_id: g.id, code: 'ZZZZZZ', client_id: cid() })).status, 404);
});

test('offline: a replay lands once; the tap time is when it was tapped, never later than now', async () => {
  const guest = await one(`select t.* from tickets t where t.gathering_id = $1 and t.status = 'issued' and t.person_id is null order by t.created_at limit 1`, [g.id]);
  const c = cid();
  const tapped = new Date(Date.now() - 20 * 60000).toISOString();
  const first = ok(await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: guest.id, client_id: c, client_at: tapped }));
  assert.equal(first.at, tapped);
  const again = ok(await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: guest.id, client_id: c, client_at: tapped }));
  assert.equal(again.duplicate, true);
  assert.equal(again.in, true);
  assert.equal((await one('select count(*)::int as n from ticket_checkins where ticket_id = $1', [guest.id])).n, 1);
  // A phone whose clock is ahead: capped at now.
  const g2 = await one(`select t.* from tickets t where t.gathering_id = $1 and t.status = 'issued' order by t.created_at limit 1`, [g.id]);
  const ahead = ok(await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: g2.id, client_id: cid(), client_at: soon(5) }));
  assert.ok(Date.parse(ahead.at) <= Date.now());
});

test('undo: within 15 minutes, only its own tap; another phone\'s tap of the ticket stands', async () => {
  const t = await one(`select t.* from tickets t where t.gathering_id = $1 and t.status = 'issued' order by t.created_at limit 1`, [g.id]);
  const mine = cid();
  const theirs = cid();
  ok(await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: t.id, client_id: mine }));
  ok(await staff.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: t.id, client_id: theirs }));
  const u = ok(await vol.client.action('ticket.checkin.undo', { client_id: mine }));
  assert.equal(u.undone, true);
  assert.equal((await one('select status from tickets where id = $1', [t.id])).status, 'checked_in', 'the other phone\'s tap stands');
  ok(await staff.client.action('ticket.checkin.undo', { client_id: theirs }));
  assert.equal((await one('select status, checked_in_at from tickets where id = $1', [t.id])).status, 'issued');
  // A replay of the undo is done already.
  assert.equal(ok(await staff.client.action('ticket.checkin.undo', { client_id: theirs })).duplicate, true);
  // Past 15 minutes: refused.
  const late = cid();
  ok(await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: t.id, client_id: late }));
  await db.query(`update ticket_checkins set created_at = now() - interval '16 minutes' where client_id = $1`, [late]);
  assert.equal((await vol.client.action('ticket.checkin.undo', { client_id: late })).status, 409);
});

test('a cancelled ticket: never let in, a conflict for the desk, "See the desk" on the phone', async () => {
  okSite(await send('rsvp', { first_name: 'Dot', last_name: 'Doorly', email: 'dot.door@example.org', shift_id: g.shift_id }));
  const dot = await ticketOf('dot.door@example.org');
  ok(await mgr.action('ticket.cancel', { ticket_id: dot.id }));
  // Tapped on a phone with no signal, sent later.
  const c = await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: dot.id, client_id: cid(), client_at: new Date().toISOString() });
  assert.equal(ok(c).conflict, 'cancelled');
  assert.equal((await one('select status from tickets where id = $1', [dot.id])).status, 'cancelled');
  const crew = ok(await vol.client.get(`/api/gatherings/${g.id}/door`));
  assert.deepEqual(crew.mine.map((m) => [m.conflict, m.name]), [['cancelled', 'Dot Doorly']]);
  const desk = ok(await mgr.get(`/api/gatherings/${g.id}/door`));
  const k = desk.conflicts.find((x) => x.ticket_id === dot.id);
  assert.equal(k.by, 'Vic Crew');
  ok(await mgr.action('gathering.conflict.seen', { id: k.id }));
  assert.equal(ok(await mgr.get(`/api/gatherings/${g.id}/door`)).conflicts.length, 0);
});

test('walk-ins: online at the desk (matched to a person), by the crew (kept on the ticket), and as a note to resolve', async () => {
  const before = ok(await mgr.get(`/api/gatherings/${g.id}/door`)).count;
  const d = ok(await staff.client.action('ticket.walkin', { gathering_id: g.id, name: 'Wes Walker', email: 'wes.walk@example.org', client_id: cid() }));
  assert.equal(d.in, true);
  assert.equal(d.matched, true);
  const [wes] = await personBy(db, ws, "lower(email) = 'wes.walk@example.org'");
  assert.ok(wes, 'the desk adds the person who gave their own details');
  const c = ok(await vol.client.action('ticket.walkin', { gathering_id: g.id, name: 'Wren Walker', email: 'wren.walk@example.org' }));
  assert.equal(c.matched, false);
  assert.equal((await personBy(db, ws, "lower(email) = 'wren.walk@example.org'")).length, 0, 'the crew\'s walk-in stays on the ticket');
  assert.equal((await one('select attendee_email from tickets where id = $1', [c.ticket_id])).attendee_email, 'wren.walk@example.org');
  // With no signal: a note, sent later (twice: it lands once).
  const nc = cid();
  ok(await vol.client.action('ticket.walkinNote', { gathering_id: g.id, name: 'Nia Note', note: 'came with Ben', client_id: nc }));
  assert.equal(ok(await vol.client.action('ticket.walkinNote', { gathering_id: g.id, name: 'Nia Note', client_id: nc })).duplicate, true);
  const door = ok(await mgr.get(`/api/gatherings/${g.id}/door`));
  assert.equal(door.count.in, before.in + 3);
  const w = door.walkins.find((x) => x.name === 'Nia Note');
  assert.equal(w.note, 'came with Ben');
  // Volunteers can't resolve; the desk can.
  assert.equal((await vol.client.action('gathering.walkin.resolve', { id: w.id })).status, 403);
  const r = ok(await mgr.action('gathering.walkin.resolve', { id: w.id }));
  assert.ok(r.ticket_id);
  const t = await one('select status, attendee_name from tickets where id = $1', [r.ticket_id]);
  assert.deepEqual([t.status, t.attendee_name], ['checked_in', 'Nia Note']);
  const after = ok(await mgr.get(`/api/gatherings/${g.id}/door`)).count;
  assert.equal(after.in, before.in + 3, 'counted once, before and after');
  assert.equal(after.walkins, 0);
  // "Add to our list": the crew's walk-in becomes a person when the desk says.
  const took = ok(await mgr.action('ticket.person.take', { ticket_id: c.ticket_id }));
  assert.equal(took.created, true);
});

test('who may use the door: the Events area or the event\'s crew on the day — refused by the handler, not the path', async () => {
  const o = await other.client.get(`/api/gatherings/${g.id}/door`);
  assert.equal(o.status, 403);
  assert.match(o.json.error, /crew/);
  okSite(await send('rsvp', { first_name: 'Eli', last_name: 'Doorly', email: 'eli.door@example.org', shift_id: g.shift_id }));
  const t = await ticketOf('eli.door@example.org');
  const x = await other.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: t.id, client_id: cid() });
  assert.equal(x.status, 403);
  assert.match(x.json.error, /crew/);
  // The crew read the door and look up names; never the desk's other reads.
  _resetFind();
  const f = ok(await vol.client.get(`/api/gatherings/${g.id}/find?q=doorly`));
  assert.ok(f.rows.length >= 3 && f.rows.length <= 8);
  assert.equal((await vol.client.get(`/api/gatherings/${g.id}`)).status, 403);
  assert.equal((await vol.client.get(`/api/gatherings/${g.id}/attendees`)).status, 403);
  // A crew booking on a far-off event: not that event's door.
  const later = ok(await mgr.action('gathering.create', { title: 'Next month', starts_at: soon(24 * 30) })).gathering;
  const crew2 = ok(await mgr.action('shift.create', { title: 'Crew later', starts_at: soon(24 * 30) })).shift;
  ok(await mgr.action('gathering.crew', { id: later.id, shift_ids: [crew2.id] }));
  const [vp] = await personBy(db, ws, 'lower(email) = $2', [vol.email]);
  ok(await mgr.action('shift.assign', { shift_id: crew2.id, person_id: vp.id }));
  assert.equal((await vol.client.get(`/api/gatherings/${later.id}/door`)).status, 403);
  // Off: 404 for everyone.
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await mgr.get(`/api/gatherings/${g.id}/door`)).status, 404);
  assert.equal((await vol.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: t.id, client_id: cid() })).status, 404);
  ok(await mgr.action('workspace.gatherings', { on: true }));
});

test('the crew\'s kept copy has no names; nothing at the door says money or paid', async () => {
  const crew = ok(await vol.client.get(`/api/gatherings/${g.id}/door`));
  assert.equal(crew.access, 'crew');
  for (const t of crew.tickets) assert.deepEqual(Object.keys(t).filter((k) => !['id', 's', 'q', 'st', 'at'].includes(k)), []);
  assert.equal(crew.by_type, undefined);
  assert.equal(crew.conflicts, undefined);
  const desk = ok(await mgr.get(`/api/gatherings/${g.id}/door`));
  const text = JSON.stringify([crew, desk, ok(await vol.client.get(`/api/gatherings/${g.id}/find?q=doorly`))]);
  assert.ok(!/price|cents|paid|amount|total|method|free/i.test(text), 'no money words');
  // A note is a mark, never the words.
  assert.ok(!/needs/.test(text));
});
