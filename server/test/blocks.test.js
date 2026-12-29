// The block model (server/ext/blocks, build plan WP-25).
//
//   · a city's blocks load from GeoJSON, named and placed in a
//     neighbourhood from the file or from a second file of shapes
//   · a real conversation with someone living on a block lights it, on the
//     next read; a knock nobody answered does not
//   · the win meter is the count a person would make by hand
//   · managers load; the desk reads; volunteers do neither
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { blocksFrom, shapeOf, MAX_CORNERS } from '../ext/blocks/geojson.js';
import { shareOf, tally, meterOf } from '../ext/blocks/rules.js';
import { _forgetBlocksForTest } from '../ext/blocks/index.js';
import { newId, verifyChain } from '../lib/events.js';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
// A square block: its south-west corner, 0.001° a side. GeoJSON is [lng, lat], closed.
const square = (lat, lng, props = {}, size = 0.001) => ({
  type: 'Feature', properties: props,
  geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]]] },
});
const LAT = 49.2;
const LNG = -123.1;

test('blocks out of open data: names, neighbourhoods from a second file, odd shapes', () => {
  const file = {
    type: 'FeatureCollection',
    features: [
      square(LAT, LNG, { BLOCK_ID: 'A1', hood: 'East' }),
      square(LAT, LNG + 0.002),
      { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [
        square(LAT + 0.01, LNG, {}, 0.0001).geometry.coordinates, square(LAT + 0.02, LNG, {}, 0.002).geometry.coordinates] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [LNG, LAT] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[LNG, 95], [LNG, 96], [LNG + 1, 96]]] } },
    ],
  };
  const west = { type: 'FeatureCollection', features: [square(LAT - 0.001, LNG + 0.0015, { name: 'West' }, 0.003)] };
  const { blocks, skipped } = blocksFrom(file, { neighbourhoodField: 'hood', neighbourhoods: west });
  assert.equal(skipped, 2, 'a point and a shape off the globe');
  assert.deepEqual(blocks.map((b) => [b.name, b.neighbourhood, b.polygon.length]), [['A1', 'East', 4], ['Block 2', 'West', 4], ['Block 3', '', 4]]);
  assert.deepEqual(blocks[0].polygon[0], [LAT, LNG], 'corners as [lat, lng], the closing corner dropped');
  assert.ok(Math.abs(blocks[2].polygon[0][0] - (LAT + 0.02)) < 1e-9, 'a MultiPolygon gives its largest outline');
  assert.deepEqual(shapeOf(blocks[0].polygon).pts.split('),(').length, 4);
  // A block drawn with thousands of corners is thinned, not refused.
  const round = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [Array.from({ length: 3000 }, (_, i) => [LNG + Math.cos(i / 477) / 1000, LAT + Math.sin(i / 477) / 1000])] } };
  assert.equal(blocksFrom(round).blocks[0].polygon.length, MAX_CORNERS);
  // A usual property is found with no field named.
  assert.equal(blocksFrom(square(LAT, LNG, { neighbourhood: 'Kitsilano' })).blocks[0].neighbourhood, 'Kitsilano');
});

test('the win meter is a count a person can make by hand', () => {
  assert.equal(shareOf(12_000, 48_000), 0.25);
  assert.equal(shareOf(500, 100), 1, 'never more than every block');
  assert.equal(shareOf(0, 100), null);
  const rows = [
    ...Array.from({ length: 40 }, (_, i) => ({ neighbourhood: 'East', people: 5, talked: i < 14 ? 1 : 0 })),
    ...Array.from({ length: 9 }, (_, i) => ({ neighbourhood: 'West', people: i < 8 ? 3 : 0, talked: i < 1 ? 2 : 0 })),
  ];
  const n = tally(rows, 0.25);
  // East: a quarter of 40 is 10, and 14 lit counts as 10. West: a quarter of its 8 blocks with anyone is 2, and 1 is lit.
  assert.deepEqual(n, [
    { name: 'East', blocks: 40, with_people: 40, lit: 14, needed: 10, counted: 10 },
    { name: 'West', blocks: 9, with_people: 8, lit: 1, needed: 2, counted: 1 },
  ]);
  assert.deepEqual(meterOf(n), { needed: 12, counted: 11, percent: 91 });
  assert.equal(meterOf(tally(rows, null)), null, 'no number set: no meter');
});

test('a conversation lights its block; the desk reads the meter; managers load', async () => {
  const db = await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: `Blocks ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  const invite = async (role, name) => {
    const inv = ok(await mgr.action('member.invite', { email: own(`blocks-${name}@example.org`), role }));
    const c = new Client();
    ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
    return c;
  };

  // Nothing loaded: an empty city, no meter.
  const empty = ok(await mgr.get('/api/blocks'));
  assert.deepEqual([empty.blocks.length, empty.meter, empty.race], [0, null, null]);

  // Four blocks in a row: two in East by the file, two placed in West by a shape.
  const file = { type: 'FeatureCollection', features: [
    square(LAT, LNG, { name: 'E1', hood: 'East' }), square(LAT, LNG + 0.002, { name: 'E2', hood: 'East' }),
    square(LAT, LNG + 0.004, { name: 'W1' }), square(LAT, LNG + 0.006, { name: 'W2' }),
    { type: 'Feature', properties: {}, geometry: null },
  ] };
  const west = { type: 'FeatureCollection', features: [square(LAT - 0.001, LNG + 0.0035, { name: 'West' }, 0.004)] };
  assert.equal((await mgr.action('blocks.load', { geojson: { type: 'FeatureCollection', features: [] } })).status, 400);
  const loaded = ok(await mgr.action('blocks.load', { geojson: file, neighbourhood_field: 'hood', neighbourhoods: west, source: 'made up for the test' }));
  assert.deepEqual([loaded.blocks, loaded.neighbourhoods, loaded.skipped], [4, 2, 1]);

  // People: two on E1, one on E2, one on W1, nobody on W2, one off every block.
  const at = { e1a: [LAT + 0.0005, LNG + 0.0005], e1b: [LAT + 0.0002, LNG + 0.0008], e2: [LAT + 0.0005, LNG + 0.0025], w1: [LAT + 0.0005, LNG + 0.0045], off: [LAT + 0.5, LNG] };
  const ids = {};
  for (const [k, [lat, lng]] of Object.entries(at)) {
    ids[k] = newId();
    await db.query('insert into persons (id, workspace_id, name, address, lat, lng) values ($1, $2, $3, $4, $5, $6)', [ids[k], ws, `Person ${k}`, `${k} St`, lat, lng]);
  }
  let r = ok(await mgr.get('/api/blocks?fresh=1'));
  assert.deepEqual(r.blocks.map((b) => [b.name, b.neighbourhood, b.people, b.lit]),
    [['E1', 'East', 2, false], ['E2', 'East', 1, false], ['W1', 'West', 1, false], ['W2', 'West', 0, false]]);
  assert.deepEqual([r.people, r.lit, r.meter], [4, 0, null]);
  assert.equal(r.blocks[0].polygon.length, 4);
  assert.equal('polygon' in ok(await mgr.get('/api/blocks?shapes=0')).blocks[0], false);

  // A knock nobody answered lights nothing; a conversation does, on the next read.
  ok(await mgr.action('contact.log', { person_id: ids.e1a, channel: 'door', outcome: 'no_answer' }));
  ok(await mgr.action('contact.log', { person_id: ids.off, channel: 'door', outcome: 'contacted' }));
  r = ok(await mgr.get('/api/blocks?fresh=1'));
  assert.equal(r.lit, 0);
  ok(await mgr.action('contact.log', { person_id: ids.e1b, channel: 'phone', outcome: 'contacted' }));
  ok(await mgr.action('contact.log', { person_id: ids.e2, channel: 'door', outcome: 'contacted' }));
  r = ok(await mgr.get('/api/blocks?fresh=1'));
  assert.deepEqual(r.blocks.map((b) => [b.name, b.talked, b.lit, Boolean(b.first_at)]),
    [['E1', 1, true, true], ['E2', 1, true, true], ['W1', 0, false, false], ['W2', 0, false, false]]);

  // The meter, against Path to win: 2 supporters needed of 4 people is half.
  // East: half of 2 blocks is 1, and 2 lit counts as 1. West: half of its 1 block with anyone is 1, and none is lit.
  ok(await mgr.action('pathtowin.save', { races: { council: { how: 'direct', votes: 2 } } }));
  r = ok(await mgr.get('/api/blocks'));
  assert.deepEqual(r.race, { code: 'council', label: 'City council', supporters_needed: 2 });
  assert.deepEqual(r.neighbourhoods, [
    { name: 'East', blocks: 2, with_people: 2, lit: 2, needed: 1, counted: 1 },
    { name: 'West', blocks: 2, with_people: 1, lit: 0, needed: 1, counted: 0 },
  ]);
  assert.deepEqual(r.meter, { needed: 2, counted: 1, percent: 50 });
  ok(await mgr.action('contact.log', { person_id: ids.w1, channel: 'text', outcome: 'contacted' }));
  assert.deepEqual(ok(await mgr.get('/api/blocks?fresh=1')).meter, { needed: 2, counted: 2, percent: 100 });

  // Whose blocks: a turf drawn over E1 and E2, given to the manager. W1 and W2 are on no turf.
  const turf = ok(await mgr.action('turf.create', { name: 'East side', color: '#7a3cff',
    polygon: [[LAT - 0.0005, LNG - 0.0005], [LAT - 0.0005, LNG + 0.0032], [LAT + 0.0015, LNG + 0.0032], [LAT + 0.0015, LNG - 0.0005]] })).turf;
  const me = ok(await mgr.get('/api/auth/me')).user;
  ok(await mgr.action('turf.assign', { turf_id: turf.id, user_id: me.id }));
  r = ok(await mgr.get('/api/blocks?fresh=1'));
  assert.deepEqual(r.blocks.map((b) => [b.name, b.turf_id === turf.id]), [['E1', true], ['E2', true], ['W1', false], ['W2', false]]);
  assert.deepEqual(r.turfs, [{ id: turf.id, name: 'East side', color: '#7a3cff', crew: [me.name], members: [{ id: me.id, name: me.name }], captain: null, blocks: 2, lit: 2 }]);

  // Staff read and cannot load; a volunteer does neither.
  const staff = await invite('staff', 'Sam');
  assert.equal(ok(await staff.get('/api/blocks')).blocks.length, 4);
  assert.equal((await staff.action('blocks.load', { geojson: file })).status, 403);
  const vol = await invite('volunteer', 'Vi');
  assert.equal((await vol.get('/api/blocks')).status, 403);

  // The turf's captain: one of its crew, named by the desk; at most one; gone with their place on the turf.
  const staffUser = ok(await staff.get('/api/auth/me')).user;
  const captainOf = async () => ok(await mgr.get('/api/blocks?fresh=1')).turfs[0].captain;
  assert.equal((await vol.action('turf.captain', { turf_id: turf.id, user_id: me.id })).status, 403);
  assert.equal((await mgr.action('turf.captain', { turf_id: turf.id, user_id: staffUser.id })).status, 400, 'not on the turf yet');
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: me.id }));
  assert.equal(await captainOf(), me.id);
  ok(await mgr.action('turf.assign', { turf_id: turf.id, user_id: staffUser.id }));
  ok(await staff.action('turf.captain', { turf_id: turf.id, user_id: staffUser.id }));
  assert.equal(await captainOf(), staffUser.id, 'the new captain takes the old one’s place');
  ok(await mgr.action('turf.unassign', { turf_id: turf.id, user_id: staffUser.id }));
  assert.equal(await captainOf(), null, 'taken off the turf, no longer its captain');
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: me.id }));
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: null }));
  assert.equal(await captainOf(), null);

  // What a captain sees of their own turf: its crew, its lit blocks and the ones still dark. Nobody else sees one.
  assert.deepEqual(ok(await mgr.get('/api/blocks/captain')), { turfs: [] });
  const volMe = ok(await vol.get('/api/auth/me')).user;
  ok(await mgr.action('turf.assign', { turf_id: turf.id, user_id: volMe.id }));
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: volMe.id }));
  await mgr.get('/api/blocks?fresh=1');
  assert.deepEqual(ok(await vol.get('/api/blocks/captain')), { turfs: [{ id: turf.id, name: 'East side', color: '#7a3cff', crew: [me.name, volMe.name].sort(), blocks: 2, lit: 2, brought: 0, dark: [], dark_more: 0 }] });
  assert.deepEqual(ok(await mgr.get('/api/blocks/captain')), { turfs: [] }, 'on the turf, not its captain');
  assert.deepEqual(ok(await staff.get('/api/blocks/captain')), { turfs: [] });
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: null }));
  assert.equal((await vol.action('blocks.clear', {})).status, 403);

  // Their own blocks, for anyone signed in: the manager lit E1, E2 and W1.
  let mine = ok(await mgr.get('/api/blocks/mine'));
  assert.deepEqual([mine.loaded, mine.lit, mine.first, mine.blocks.map((b) => b.name).sort()], [true, 3, 3, ['E1', 'E2', 'W1']]);
  assert.deepEqual(mine.neighbourhoods, [{ name: 'East', blocks: 2, lit: 2, mine: 2 }, { name: 'West', blocks: 1, lit: 1, mine: 1 }]);
  // A volunteer who has talked to nobody has none, and sees no neighbourhood.
  mine = ok(await vol.get('/api/blocks/mine'));
  assert.deepEqual(mine, { loaded: true, blocks: [], lit: 0, first: 0, neighbourhoods: [] });
  // They talk to someone on E1, lit already, and to someone new on W2, which they light.
  const volUser = ok(await vol.get('/api/auth/me')).user;
  ids.w2 = newId();
  await db.query('insert into persons (id, workspace_id, name, address, lat, lng) values ($1, $2, $3, $4, $5, $6)', [ids.w2, ws, 'Person w2', 'w2 St', LAT + 0.0005, LNG + 0.0065]);
  for (const k of ['e1a', 'w2', 'off']) {
    await db.query("insert into contacts (id, workspace_id, person_id, channel, outcome, created_by) values ($1, $2, $3, 'door', 'contacted', $4)", [newId(), ws, ids[k], volUser.id]);
  }
  await db.query("insert into contacts (id, workspace_id, person_id, channel, outcome, created_by) values ($1, $2, $3, 'door', 'no_answer', $4)", [newId(), ws, ids.e2, volUser.id]);
  ok(await mgr.get('/api/blocks?fresh=1'));
  mine = ok(await vol.get('/api/blocks/mine'));
  assert.deepEqual(mine.blocks.map((b) => [b.name, b.neighbourhood, b.first]).sort(), [['E1', 'East', false], ['W2', 'West', true]]);
  assert.deepEqual([mine.lit, mine.first], [2, 1]);
  assert.deepEqual(mine.neighbourhoods, [{ name: 'East', blocks: 2, lit: 2, mine: 1 }, { name: 'West', blocks: 2, lit: 2, mine: 1 }]);
  assert.equal(JSON.stringify(mine).includes('needed'), false, 'never what a neighbourhood needs');
  assert.equal(JSON.stringify(mine).includes('Person'), false, 'and nobody by name');

  // The shift wrap. No shift lately: nothing. Then a shift Vi held a place on, ended ten minutes ago.
  assert.deepEqual(ok(await vol.get('/api/blocks/wrap')), { shift: null });
  const viPerson = newId();
  await db.query('insert into persons (id, workspace_id, name, email) values ($1, $2, $3, $4)', [viPerson, ws, 'Vi Example', volUser.email]);
  const shiftId = newId();
  const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
  await db.query('insert into shifts (id, workspace_id, title, starts_at, ends_at) values ($1, $2, $3, $4, $5)', [shiftId, ws, 'Evening canvass', ago(190), ago(10)]);
  await db.query("insert into shift_assignments (id, workspace_id, shift_id, person_id, status) values ($1, $2, $3, $4, 'confirmed')", [newId(), ws, shiftId, viPerson]);
  // Her four contacts were logged just now, inside the hour after it ended: 4 doors, 3 conversations,
  // 2 on blocks (E1, lit before by the manager; W2, lit by her). One from yesterday does not count.
  await db.query("insert into contacts (id, workspace_id, person_id, channel, outcome, created_by, created_at) values ($1, $2, $3, 'door', 'contacted', $4, $5)", [newId(), ws, ids.w1, volUser.id, ago(60 * 26)]);
  const wrap = ok(await vol.get('/api/blocks/wrap'));
  assert.deepEqual([wrap.shift.id, wrap.shift.title, wrap.doors, wrap.conversations, wrap.loaded, wrap.blocks, wrap.first],
    [shiftId, 'Evening canvass', 4, 3, true, 2, 1]);
  assert.deepEqual(ok(await mgr.get('/api/blocks/wrap')), { shift: null }, 'only the one who was on it');

  // Loading again replaces; clearing empties; the event log holds.
  assert.equal(ok(await mgr.action('blocks.load', { geojson: { type: 'FeatureCollection', features: file.features.slice(0, 2) } })).blocks, 2);
  assert.equal(ok(await mgr.get('/api/blocks?fresh=1')).blocks.length, 2);
  assert.equal(ok(await mgr.action('blocks.clear', {})).blocks, 2);
  assert.equal(ok(await mgr.get('/api/blocks?fresh=1')).blocks.length, 0);
  assert.equal((await verifyChain(db, ws)).ok, true);
});
