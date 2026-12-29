// Play Saturday (GET /api/blocks/saturday, ext/blocks rules.js playOf):
// what the coming Saturday's shifts could light.
//
//   · the blocks in play are the dark ones with someone on file, on a turf
//     a Saturday shift carries
//   · at most = all of them; at pace = the campaign's own four weeks, and
//     nothing until it has them
//   · each comes with the meter as it would read
//   · the desk reads it; volunteers do not
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { playOf, saturdayOf, shareOf } from '../ext/blocks/rules.js';
import { _forgetBlocksForTest } from '../ext/blocks/index.js';
import { isoDayIn } from '@base-win/shared/i18n/format.js';

const ok = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };

test('the coming Saturday: today when today is one', () => {
  assert.equal(saturdayOf(['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']), '2027-01-02');
  assert.equal(saturdayOf(['2027-01-02', '2027-01-03']), '2027-01-02');
});

test('the count by hand: at most, at pace, and the meter each way', () => {
  const b = (id, neighbourhood, people, lit) => ({ id, name: id, neighbourhood, people, talked: lit ? 1 : 0, lit });
  // East: four blocks with people, one lit. West: two, none lit, on no Saturday turf.
  const rows = [b('e1', 'East', 10, true), b('e2', 'East', 10, false), b('e3', 'East', 10, false), b('e4', 'East', 10, false), b('e5', 'East', 0, false),
    b('w1', 'West', 10, false), b('w2', 'West', 10, false)];
  const owners = new Map([['e1', 't1'], ['e2', 't1'], ['e3', 't1'], ['e4', 't2'], ['e5', 't1'], ['w1', 't9']]);
  const shifts = [{ id: 's1', people: 2, turfs: ['t1'] }, { id: 's2', people: 1, turfs: ['t2', 't1'] }];
  // Half the people are needed: East needs 2 of its 4, West 1 of its 2.
  const share = shareOf(30, 60);
  const none = playOf({ rows, owners, shifts, share, history: { blocks: 0, places: 0 } });
  assert.deepEqual(none.blocks, ['e2', 'e3', 'e4'], 'dark, with people, on a Saturday turf; by turf then name');
  assert.deepEqual([none.people, none.at_pace], [3, null]);
  assert.deepEqual(none.meter, { needed: 3, counted: 1, percent: 33 });
  assert.deepEqual(none.at_most, { blocks: 3, meter: { needed: 3, counted: 2, percent: 66 } }, 'East counts up to its need; West stays dark');
  // Four weeks: 2 blocks lit by 6 places held, a third of a block a place. Three places on Saturday: 1 block.
  const paced = playOf({ rows, owners, shifts, share, history: { blocks: 2, places: 6 } });
  assert.deepEqual([paced.at_pace.blocks, paced.at_pace.per_place, paced.at_pace.meter.counted], [1, 0.3, 2]);
  // A fast campaign is still held to the blocks in play.
  assert.equal(playOf({ rows, owners, shifts, share, history: { blocks: 50, places: 1 } }).at_pace.blocks, 3);
  // No win number: counts, no meter.
  assert.deepEqual(playOf({ rows, owners, shifts, share: null, history: null }).at_most, { blocks: 3, meter: null });
});

test('the desk plays Saturday: its shifts, their turfs, the blocks in play', async () => {
  await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  assert.ok((await mgr.signup({ workspaceName: `Saturday ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id);
  const LAT = 49.2; const LNG = -123.1; const D = 0.001;
  const square = (lat, lng, name, size = D) => ({ type: 'Feature', properties: { name, hood: 'East' },
    geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]]] } });

  // Nothing loaded: nothing to play.
  const empty = ok(await mgr.get('/api/blocks/saturday'));
  assert.deepEqual([empty.available, empty.shifts.length], [false, 0]);
  assert.equal(new Date(`${empty.day}T12:00:00Z`).getUTCDay(), 6);

  // Four blocks in a row; a turf over the first three.
  ok(await mgr.action('blocks.load', { neighbourhood_field: 'hood', geojson: { type: 'FeatureCollection',
    features: [0, 1, 2, 3].map((i) => square(LAT, LNG + i * 0.002, `B${i + 1}`)) } }));
  const turf = ok(await mgr.action('turf.create', { name: 'First three',
    polygon: [[LAT - D, LNG - D], [LAT - D, LNG + 0.0055], [LAT + 2 * D, LNG + 0.0055], [LAT + 2 * D, LNG - D]] })).turf;
  const people = [];
  for (const i of [0, 1, 2, 3]) people.push(ok(await mgr.action('person.create', { name: `Resident ${i + 1}`, lat: LAT + D / 2, lng: LNG + i * 0.002 + D / 2 })).person);
  // B1 is lit already.
  ok(await mgr.action('contact.log', { person_id: people[0].id, channel: 'door', outcome: 'contacted' }));

  // A shift on the coming Saturday at noon in Vancouver, carrying the turf, with two places filled.
  const day = saturdayDay();
  const shift = ok(await mgr.action('shift.create', { title: 'Saturday canvass', starts_at: `${day}T20:00:00.000Z`, ends_at: `${day}T23:00:00.000Z` })).shift;
  ok(await mgr.action('shift.turfs.set', { shift_id: shift.id, turf_ids: [turf.id] }));
  for (const n of ['Vera', 'Wes']) {
    const v = ok(await mgr.action('person.create', { name: `${n} Volunteer`, email: own(`sat-${n}@example.org`) })).person;
    ok(await mgr.action('shift.assign', { shift_id: shift.id, person_id: v.id }));
  }
  // A shift the day after is not Saturday's.
  const sunday = new Date(new Date(`${day}T20:00:00.000Z`).getTime() + 86_400_000).toISOString();
  ok(await mgr.action('shift.create', { title: 'Sunday phones', starts_at: sunday }));
  ok(await mgr.action('pathtowin.save', { races: { council: { how: 'direct', votes: 2 } } }));

  const got = ok(await mgr.get('/api/blocks/saturday?fresh=1'));
  assert.equal(got.day, day);
  assert.deepEqual(got.shifts.map((s) => [s.title, s.people, s.turfs.map((t) => t.name)]), [['Saturday canvass', 2, ['First three']]]);
  const names = new Map(ok(await mgr.get('/api/blocks?fresh=1')).blocks.map((b) => [b.id, b.name]));
  assert.deepEqual(got.blocks.map((id) => names.get(id)), ['B2', 'B3'], 'B1 is lit, B4 is on no turf');
  assert.deepEqual([got.people, got.at_most.blocks, got.at_pace], [2, 2, null], 'no shift has been held yet: no pace');
  assert.ok(got.at_most.meter.counted >= got.meter.counted);

  // A volunteer is not shown the desk's plan.
  const inv = ok(await mgr.action('member.invite', { email: own('sat-vol@example.org'), role: 'volunteer' }));
  const vol = new Client();
  ok(await vol.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vol Example', password: 'join-pass-123' }));
  assert.equal((await vol.get('/api/blocks/saturday')).status, 403);
});

function saturdayDay() {
  const days = Array.from({ length: 7 }, (_, i) => isoDayIn('America/Vancouver', new Date(Date.now() + i * 86_400_000)));
  return saturdayOf(days);
}
