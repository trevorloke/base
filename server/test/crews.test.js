// Crews (server/ext/crews, build plan WP-29).
//
//   · the shifts ahead as seats: capacity against who holds a place
//   · the volunteers who could be asked, nearest first: only those with a
//     sign-in, free then, never asked for this slot. No phone, no email.
//   · the desk asks; the volunteer sees it on their own sign-in and answers.
//     Yes takes the seat; no leaves it. Nobody is asked twice for a slot.
//   · a volunteer cannot read the desk's lists, ask, or answer for another
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { seatsOf, kmBetween, middleOfTurfs, nearestFirst } from '../ext/crews/rules.js';
import { verifyChain } from '../lib/events.js';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const LAT = 49.2;
const LNG = -123.1;

test('seats and distance', () => {
  assert.deepEqual(seatsOf(5, 3), { capacity: 5, filled: 3, short: 2 });
  assert.deepEqual(seatsOf(2, 4), { capacity: 2, filled: 4, short: 0 });
  assert.deepEqual(seatsOf(null, 4), { capacity: null, filled: 4, short: 0 }, 'no capacity: never short');
  const km = kmBetween([49.2827, -123.1207], [49.1913, -122.849]);
  assert.ok(km > 21 && km < 23, `Vancouver to Surrey is about 22 km, got ${km}`);
  assert.equal(middleOfTurfs([]), null);
  assert.deepEqual(middleOfTurfs([[[0, 0], [2, 0], [2, 2], [0, 2]]]), [1, 1]);
  const people = [{ name: 'Far', lat: 2, lng: 2 }, { name: 'Nowhere', lat: null, lng: null }, { name: 'Near', lat: 1, lng: 1.001 }];
  assert.deepEqual(nearestFirst(people, [1, 1]).map((p) => p.name), ['Near', 'Far', 'Nowhere']);
  assert.deepEqual(nearestFirst(people, null).map((p) => [p.name, p.km]), [['Far', null], ['Near', null], ['Nowhere', null]]);
});

test('a short slot fills from volunteers’ answers, and nobody is asked twice', async () => {
  const db = await freshDb();
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: `Crews ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  // Three volunteers with a sign-in, at three distances; one volunteer on file with none.
  const vols = {};
  for (const [k, d] of [['near', 0.001], ['mid', 0.01], ['far', 0.05]]) {
    const email = own(`crews-${k}@example.org`);
    const inv = ok(await mgr.action('member.invite', { email, role: 'volunteer' }));
    const c = new Client();
    ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${k} Volunteer`, password: 'join-pass-123' }));
    const person = ok(await mgr.action('person.create', { name: `${k} Volunteer`, email, lat: LAT + d, lng: LNG, tags: ['volunteer'] })).person;
    vols[k] = { c, id: person.id };
  }
  const paper = ok(await mgr.action('person.create', { name: 'Paper Volunteer', lat: LAT, lng: LNG, tags: ['volunteer'] })).person;

  const turf = ok(await mgr.action('turf.create', { name: 'Hill', polygon: [[LAT - 0.001, LNG - 0.001], [LAT - 0.001, LNG + 0.001], [LAT + 0.001, LNG + 0.001], [LAT + 0.001, LNG - 0.001]] })).turf;
  const at = (h) => new Date(Date.now() + h * 3600_000).toISOString();
  const shift = ok(await mgr.action('shift.create', { title: 'Saturday canvass', starts_at: at(48), ends_at: at(51), capacity: 2 })).shift;
  ok(await mgr.action('shift.turfs.set', { shift_id: shift.id, turf_ids: [turf.id] }));
  const clash = ok(await mgr.action('shift.create', { title: 'Phone bank', starts_at: at(49), ends_at: at(50) })).shift;
  ok(await mgr.action('shift.create', { title: 'Next month', starts_at: at(24 * 40) }));

  let r = ok(await mgr.get('/api/crews'));
  assert.deepEqual(r.shifts.map((s) => [s.title, s.capacity, s.filled, s.short, s.turfs]),
    [['Saturday canvass', 2, 0, 2, ['Hill']], ['Phone bank', null, 0, 0, []]], 'the next 14 days, soonest first');
  assert.equal(r.short, 2);

  // Far is on the phone bank at the same time: not free. Paper has no sign-in: can't answer.
  ok(await vols.far.c.action('shift.join', { shift_id: clash.id }));
  let n = ok(await mgr.get(`/api/crews/${shift.id}/nearest`));
  assert.deepEqual(n.people.map((p) => p.name), ['near Volunteer', 'mid Volunteer']);
  assert.ok(n.people[0].km < n.people[1].km && n.people[0].km < 0.3);
  assert.deepEqual(Object.keys(n.people[0]).sort(), ['id', 'km', 'name'], 'never a phone or an email');

  // The desk asks both, and the one who is not free and the one with no sign-in are left out.
  assert.deepEqual([ok(await mgr.action('crew.ask', { shift_id: shift.id, person_ids: [vols.near.id, vols.mid.id, vols.far.id, paper.id] }))].map((a) => [a.asked, a.skipped]), [[2, 2]]);
  // Asked once: not offered again, and a second ask adds nothing.
  assert.deepEqual(ok(await mgr.get(`/api/crews/${shift.id}/nearest`)).people, []);
  assert.equal(ok(await mgr.action('crew.ask', { shift_id: shift.id, person_ids: [vols.near.id] })).asked, 0);
  assert.equal((await db.query('select count(*)::int as n from shift_asks where shift_id = $1', [shift.id])).rows[0].n, 2);
  assert.deepEqual(ok(await mgr.get('/api/crews')).shifts[0].asks, { waiting: 2, yes: 0, no: 0 });

  // Each sees their own ask, and only their own.
  const mine = ok(await vols.near.c.get('/api/crews/asks')).asks;
  assert.deepEqual(mine.map((a) => [a.title, a.turfs]), [['Saturday canvass', ['Hill']]]);
  assert.deepEqual(ok(await vols.far.c.get('/api/crews/asks')).asks, []);
  const mids = ok(await vols.mid.c.get('/api/crews/asks')).asks;
  assert.equal((await vols.far.c.action('crew.answer', { ask_id: mine[0].id, answer: 'yes' })).status, 404, 'not another’s ask');

  // Yes takes the seat; no leaves it; neither can be answered again.
  ok(await vols.near.c.action('crew.answer', { ask_id: mine[0].id, answer: 'yes' }));
  ok(await vols.mid.c.action('crew.answer', { ask_id: mids[0].id, answer: 'no' }));
  assert.equal((await vols.near.c.action('crew.answer', { ask_id: mine[0].id, answer: 'no' })).status, 409);
  r = ok(await mgr.get('/api/crews'));
  assert.deepEqual([r.shifts[0].filled, r.shifts[0].short, r.shifts[0].asks], [1, 1, { waiting: 0, yes: 1, no: 1 }]);
  assert.deepEqual(ok(await vols.near.c.get('/api/crews/asks')).asks, []);
  // Having said no, mid is still not asked again for this slot.
  assert.deepEqual(ok(await mgr.get(`/api/crews/${shift.id}/nearest`)).people, []);

  // A volunteer reads no desk list and asks nobody.
  assert.equal((await vols.near.c.get('/api/crews')).status, 403);
  assert.equal((await vols.near.c.get(`/api/crews/${shift.id}/nearest`)).status, 403);
  assert.equal((await vols.near.c.action('crew.ask', { shift_id: shift.id, person_ids: [vols.mid.id] })).status, 403);
  assert.equal((await mgr.get('/api/crews/not-a-shift/nearest')).status, 404);
  assert.equal((await verifyChain(db, ws)).ok, true);
});
