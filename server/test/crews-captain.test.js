// A captain asks their own crew to an open shift (server/ext/crews).
//
//   · a captain sees the short shifts ahead and how many of their own crew
//     could be asked to each: counts, never who is free
//   · one tap asks every crew member who is free, has a sign-in and was not
//     asked before; it is the desk's own kind of ask, answered on Today
//   · only a captain can do it, only for their own turf's people, and nobody
//     is asked twice for a shift
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const LAT = 49.21;
const LNG = -123.05;

test('a captain asks their own crew to a short shift, once each, and nobody else', async () => {
  const db = await freshDb();
  const mgr = new Client();
  ok({ status: 200, json: (await mgr.signup({ workspaceName: `Captain asks ${runTag}`, jurisdiction: 'bc-municipal' })).json });
  const join = async (k) => {
    const email = own(`capask-${k}@example.org`);
    const inv = ok(await mgr.action('member.invite', { email, role: 'volunteer' }));
    const c = new Client();
    ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${k} Volunteer`, password: 'join-pass-123' }));
    const person = ok(await mgr.action('person.create', { name: `${k} Volunteer`, email, lat: LAT, lng: LNG, tags: ['volunteer'] })).person;
    return { c, id: person.id, user: ok(await c.get('/api/auth/me')).user };
  };
  const cap = await join('cap');
  const ann = await join('ann');
  const bo = await join('bo');
  const busy = await join('busy');
  const other = await join('other'); // a volunteer on no turf of the captain's

  const poly = (d) => [[LAT + d, LNG], [LAT + d, LNG + 0.001], [LAT + d + 0.001, LNG + 0.001], [LAT + d + 0.001, LNG]];
  const turf = ok(await mgr.action('turf.create', { name: 'East side', polygon: poly(0) })).turf;
  const far = ok(await mgr.action('turf.create', { name: 'West side', polygon: poly(0.01) })).turf;
  for (const v of [cap, ann, bo, busy]) ok(await mgr.action('turf.assign', { turf_id: turf.id, user_id: v.user.id }));
  ok(await mgr.action('turf.assign', { turf_id: far.id, user_id: other.user.id }));

  const at = (h) => new Date(Date.now() + h * 3600_000).toISOString();
  const shift = ok(await mgr.action('shift.create', { title: 'Saturday canvass', starts_at: at(48), ends_at: at(51), capacity: 3 })).shift;
  const clash = ok(await mgr.action('shift.create', { title: 'Phone bank', starts_at: at(49), ends_at: at(50) })).shift;
  const full = ok(await mgr.action('shift.create', { title: 'Sign crew', starts_at: at(72), ends_at: at(74), capacity: 1 })).shift;
  ok(await busy.c.action('shift.join', { shift_id: clash.id }));
  ok(await other.c.action('shift.join', { shift_id: full.id }));

  // Before anyone is named captain: nothing to see, and no asking.
  assert.deepEqual(ok(await cap.c.get('/api/crews/captain')), { captain: false, crew: 0, shifts: [] });
  assert.equal((await cap.c.action('crew.askMine', { shift_id: shift.id })).status, 403);

  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: cap.user.id }));
  let r = ok(await cap.c.get('/api/crews/captain'));
  assert.equal(r.captain, true);
  assert.equal(r.crew, 3, 'the crew is the turf’s people, less the captain');
  assert.deepEqual(r.shifts.map((s) => [s.title, s.short, s.can_ask]), [['Saturday canvass', 3, 2]], 'only short shifts; busy is not free then');
  assert.doesNotMatch(JSON.stringify(r), /Volunteer|example\.org/, 'counts only: no names, no emails');

  // A full shift is refused, and another member still cannot ask.
  assert.equal((await cap.c.action('crew.askMine', { shift_id: full.id })).status, 409);
  assert.equal((await ann.c.action('crew.askMine', { shift_id: shift.id })).status, 403);

  // One ask reaches the two who are free: not the busy one, not the captain, not the other turf.
  assert.equal(ok(await cap.c.action('crew.askMine', { shift_id: shift.id })).asked, 2);
  const asked = (await db.query('select person_id, asked_by from shift_asks where shift_id = $1', [shift.id])).rows;
  assert.deepEqual(asked.map((a) => a.person_id).sort(), [ann.id, bo.id].sort());
  assert.ok(asked.every((a) => a.asked_by === cap.user.id));
  assert.equal(ok(await ann.c.get('/api/crews/asks')).asks.length, 1);
  assert.equal(ok(await busy.c.get('/api/crews/asks')).asks.length, 0);
  assert.equal(ok(await other.c.get('/api/crews/asks')).asks.length, 0);

  // Asked once: nobody left to ask, and a second ask adds nothing.
  r = ok(await cap.c.get('/api/crews/captain'));
  assert.deepEqual([r.shifts[0].can_ask, r.shifts[0].asks], [0, { waiting: 2, yes: 0, no: 0 }], 'the answers so far, as counts');
  assert.equal(ok(await cap.c.action('crew.askMine', { shift_id: shift.id })).asked, 0);

  // A yes takes the seat as any ask does, and the desk sees the captain's asks with its own.
  const mine = ok(await ann.c.get('/api/crews/asks')).asks[0];
  ok(await ann.c.action('crew.answer', { ask_id: mine.id, answer: 'yes' }));
  const desk = ok(await mgr.get('/api/crews')).shifts.find((s) => s.id === shift.id);
  assert.deepEqual([desk.filled, desk.asks], [1, { waiting: 1, yes: 1, no: 0 }]);

  // The title gone, the asking goes with it.
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: null }));
  assert.equal(ok(await cap.c.get('/api/crews/captain')).captain, false);
  assert.equal((await cap.c.action('crew.askMine', { shift_id: shift.id })).status, 403);
});
