// What the map covers (server/ext/blocks rules.js SCOPES): a city, one
// riding, a province or the country.
//
//   · a provincial or federal campaign starts as a riding, anything else
//     as a city, until a manager says
//   · a province's or the country's units are ridings, grouped by region
//     or province, read from an electoral boundary file's own properties
//   · a riding lights once a share of its people have been reached, never
//     on one conversation in thousands; a block still lights on one
//   · only a manager sets it; a volunteer's own blocks show only where the
//     units are blocks
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { blocksFrom } from '../ext/blocks/geojson.js';
import { SCOPES, scopeFor, litAt, isLit, tally } from '../ext/blocks/rules.js';
import { _forgetBlocksForTest } from '../ext/blocks/index.js';
import { newId, verifyChain } from '../lib/events.js';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const square = (lat, lng, props = {}, size = 0.1) => ({
  type: 'Feature', properties: props,
  geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]]] },
});
const LAT = 49.2;
const LNG = -123.1;

test('the rule: where a campaign starts, and when a unit lights', () => {
  assert.deepEqual(['bc-municipal', 'bc-provincial', 'federal', 'none', undefined].map(scopeFor), ['city', 'riding', 'riding', 'city', 'city']);
  assert.deepEqual([SCOPES.city.unit, SCOPES.riding.unit, SCOPES.province.unit, SCOPES.country.unit], ['block', 'block', 'riding', 'riding']);
  assert.deepEqual([SCOPES.province.group, SCOPES.country.group], ['region', 'province']);
  // A block: anyone at all. A riding of 40,000 on file at 1 in 100: 400 people reached.
  assert.deepEqual([litAt(3, 0), litAt(0, 0), litAt(40_000, 1), litAt(40_001, 1), litAt(50, 1), litAt(0, 5)], [1, 1, 400, 401, 1, 1]);
  assert.deepEqual([isLit({ people: 3, talked: 1 }), isLit({ people: 3, talked: 0 }), isLit({ people: 40_000, talked: 399 }, 1), isLit({ people: 40_000, talked: 400 }, 1), isLit({ people: 0, talked: 0 }, 1)],
    [true, false, false, true, false]);
  // The count by group takes each row's own answer when it has one.
  assert.deepEqual(tally([{ neighbourhood: 'North', people: 40_000, talked: 399, lit: false }, { neighbourhood: 'North', people: 10, talked: 1, lit: true }], null),
    [{ name: 'North', blocks: 2, with_people: 2, lit: 1 }]);
});

test('ridings out of an electoral boundary file: its own names and regions', () => {
  const federal = { type: 'FeatureCollection', features: [
    square(LAT, LNG, { FEDUID: '59001', FEDENAME: 'Burnaby Central', PRENAME: 'British Columbia', id: 7 }),
    square(53.5, -113.5, { FEDUID: '48001', FEDENAME: 'Edmonton Centre', PRENAME: 'Alberta' }),
    square(45.4, -75.7, {}),
  ] };
  assert.deepEqual(blocksFrom(federal, { unit: 'riding' }).blocks.map((b) => [b.name, b.neighbourhood]),
    [['Burnaby Central', 'British Columbia'], ['Edmonton Centre', 'Alberta'], ['Riding 3', '']]);
  const provincial = { type: 'FeatureCollection', features: [square(LAT, LNG, { ED_NAME: 'Surrey-Newton', region: 'Fraser Valley' })] };
  assert.deepEqual(blocksFrom(provincial, { unit: 'riding' }).blocks.map((b) => [b.name, b.neighbourhood]), [['Surrey-Newton', 'Fraser Valley']]);
  // A named field still wins, and a city's blocks file is read as before: a province column is not a neighbourhood.
  assert.equal(blocksFrom(federal, { unit: 'riding', nameField: 'FEDUID' }).blocks[0].name, '59001');
  const city = { type: 'FeatureCollection', features: [square(LAT, LNG, { name: 'B1', province: 'BC', ED_NAME: 'ignored' }, 0.001)] };
  assert.deepEqual(blocksFrom(city).blocks.map((b) => [b.name, b.neighbourhood]), [['B1', '']]);
});

test('a provincial campaign: one riding by default, the whole province when a manager says', async () => {
  const db = await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: `Province ${runTag}`, jurisdiction: 'bc-provincial' })).json.workspace.id;
  const invite = async (role, name) => {
    const inv = ok(await mgr.action('member.invite', { email: own(`scope-${name}@example.org`), role }));
    const c = new Client();
    ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
    return c;
  };
  const staff = await invite('staff', 'Sam');
  const vol = await invite('volunteer', 'Vi');

  // Nobody has said: a provincial campaign is a riding, worked block by block.
  assert.deepEqual(ok(await mgr.get('/api/blocks')).scope, { scope: 'riding', unit: 'block', group: 'neighbourhood', lit_percent: 0, chosen: false });

  // Only a manager says what the map covers.
  assert.equal((await staff.action('blocks.scope', { scope: 'province' })).status, 403);
  assert.equal((await mgr.action('blocks.scope', { scope: 'county' })).status, 400);
  const { seq: _seq, ...set } = ok(await mgr.action('blocks.scope', { scope: 'province' }));
  assert.deepEqual(set, { scope: 'province', unit: 'riding', group: 'region', lit_percent: 1, chosen: true });
  // The campaign's own share: half, so the sums here are small. The scope keeps it.
  assert.equal(ok(await mgr.action('blocks.scope', { scope: 'province', lit_percent: 50 })).lit_percent, 50);
  assert.equal(ok(await mgr.action('blocks.scope', { scope: 'province' })).lit_percent, 50);

  // Three ridings in two regions, from a file that names them the way Elections BC does.
  const file = { type: 'FeatureCollection', features: [
    square(LAT, LNG, { ED_NAME: 'Riding A', region: 'Coast' }), square(LAT, LNG + 0.2, { ED_NAME: 'Riding B', region: 'Coast' }),
    square(LAT, LNG + 0.4, { ED_NAME: 'Riding C', region: 'Interior' }),
  ] };
  assert.equal(ok(await mgr.action('blocks.load', { geojson: file, source: 'made up' })).blocks, 3);
  // Four people in A, two in B, nobody in C.
  const at = { a1: [0.05, 0.01], a2: [0.05, 0.02], a3: [0.05, 0.03], a4: [0.05, 0.04], b1: [0.05, 0.21], b2: [0.05, 0.22] };
  const ids = {};
  for (const [k, [dlat, dlng]] of Object.entries(at)) {
    ids[k] = newId();
    await db.query('insert into persons (id, workspace_id, name, lat, lng) values ($1, $2, $3, $4, $5)', [ids[k], ws, `Person ${k}`, LAT + dlat, LNG + dlng]);
  }
  const read = async () => ok(await mgr.get('/api/blocks?fresh=1'));
  let r = await read();
  assert.deepEqual(r.blocks.map((b) => [b.name, b.neighbourhood, b.people, b.lit_at, b.lit]),
    [['Riding A', 'Coast', 4, 2, false], ['Riding B', 'Coast', 2, 1, false], ['Riding C', 'Interior', 0, 1, false]]);

  // One conversation in a riding of four is not half of it: A stays dark, B (one of two) lights.
  ok(await mgr.action('contact.log', { person_id: ids.a1, channel: 'door', outcome: 'contacted' }));
  ok(await mgr.action('contact.log', { person_id: ids.b1, channel: 'phone', outcome: 'contacted' }));
  r = await read();
  assert.deepEqual(r.blocks.map((b) => [b.name, b.talked, b.lit]), [['Riding A', 1, false], ['Riding B', 1, true], ['Riding C', 0, false]]);
  assert.equal(r.lit, 1);
  // The same person reached twice is still one person; a second person lights A.
  ok(await mgr.action('contact.log', { person_id: ids.a1, channel: 'text', outcome: 'contacted' }));
  assert.equal((await read()).blocks[0].lit, false);
  ok(await mgr.action('contact.log', { person_id: ids.a2, channel: 'door', outcome: 'contacted' }));
  r = await read();
  assert.deepEqual([r.blocks[0].lit, r.lit], [true, 2]);

  // The meter by region, with the same arithmetic as a city's by neighbourhood:
  // 3 supporters needed of 6 people is half; Coast needs 1 of its 2 ridings with anyone, Interior has none to need.
  ok(await mgr.action('pathtowin.save', { races: { council: { how: 'direct', votes: 3 } } }));
  r = ok(await mgr.get('/api/blocks'));
  assert.deepEqual(r.neighbourhoods, [
    { name: 'Coast', blocks: 2, with_people: 2, lit: 2, needed: 1, counted: 1 },
    { name: 'Interior', blocks: 1, with_people: 0, lit: 0, needed: 0, counted: 0 },
  ]);
  assert.deepEqual(r.meter, { needed: 1, counted: 1, percent: 100 });

  // A volunteer's own blocks are for maps of blocks: on a province's map there is nothing of theirs to show.
  assert.equal(ok(await vol.get('/api/blocks/mine')).loaded, false);
  // Back to the block's rule: any conversation lights, so all with anyone reached are lit.
  assert.equal(ok(await mgr.action('blocks.scope', { scope: 'riding' })).lit_percent, 0);
  r = await read();
  assert.deepEqual([r.scope.unit, r.blocks.map((b) => b.lit)], ['block', [true, true, false]]);
  assert.equal(ok(await vol.get('/api/blocks/mine')).loaded, true);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('a federal campaign starts as a riding, a campaign with no election rules as a city', async () => {
  await freshDb();
  _forgetBlocksForTest();
  for (const [jurisdiction, scope] of [['federal', 'riding'], ['none', 'city'], ['bc-municipal', 'city']]) {
    const c = new Client();
    await c.signup({ workspaceName: `Scope ${jurisdiction} ${runTag}`, jurisdiction });
    assert.equal(ok(await c.get('/api/blocks')).scope.scope, scope, jurisdiction);
  }
});

// Municipal wards, the city's own ridings (Trevor, Dec 28, 2026: "allow for
// wards in municipal elections (like ridings) too").
test('wards: one ward is worked block by block; a city can be counted ward by ward', async () => {
  const db = await freshDb();
  _forgetBlocksForTest();
  assert.deepEqual([SCOPES.ward, SCOPES.wards], [{ unit: 'block', group: 'neighbourhood', lit_percent: 0 }, { unit: 'ward', group: 'area', lit_percent: 1 }]);
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: `Wards ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  // A municipal campaign is a city until a manager says it is a ward.
  assert.equal(ok(await mgr.get('/api/blocks')).scope.scope, 'city');
  const { seq: _s1, ...one } = ok(await mgr.action('blocks.scope', { scope: 'ward' }));
  assert.deepEqual(one, { scope: 'ward', unit: 'block', group: 'neighbourhood', lit_percent: 0, chosen: true });

  // The city ward by ward: a wards file is read by its ward names, and a nameless ward is numbered.
  const { seq: _s2, ...all } = ok(await mgr.action('blocks.scope', { scope: 'wards', lit_percent: 50 }));
  assert.deepEqual(all, { scope: 'wards', unit: 'ward', group: 'area', lit_percent: 50, chosen: true });
  const LAT = 49.1; const LNG = -122.8; const S = 0.01;
  const ward = (i, props) => ({ type: 'Feature', properties: props,
    geometry: { type: 'Polygon', coordinates: [[[LNG + i * S, LAT], [LNG + (i + 1) * S, LAT], [LNG + (i + 1) * S, LAT + S], [LNG + i * S, LAT + S], [LNG + i * S, LAT]]] } });
  const file = { type: 'FeatureCollection', features: [ward(0, { WARD_NAME: 'Ward 1 Newton', name: 'shape 7' }), ward(1, { ward: 'Ward 2 Fleetwood', AREA: 'North' }), ward(2, {})] };
  assert.deepEqual(blocksFrom(file, { unit: 'ward' }).blocks.map((b) => [b.name, b.neighbourhood]),
    [['Ward 1 Newton', ''], ['Ward 2 Fleetwood', 'North'], ['Ward 3', '']]);
  ok(await mgr.action('blocks.load', { geojson: file, source: 'made up' }));

  // Two people live in ward 1 and one in ward 2. One conversation in each: at 50%, both light.
  const put = async (name, i) => {
    const id = newId();
    await db.query('insert into persons (id, workspace_id, name, lat, lng) values ($1, $2, $3, $4, $5)', [id, ws, name, LAT + S / 2, LNG + i * S + S / 2]);
    return id;
  };
  const a = await put('A Example', 0); await put('B Example', 0); const c = await put('C Example', 1);
  const read = async () => { const d = ok(await mgr.get('/api/blocks?fresh=1')); d.blocks.sort((x, y) => x.name.localeCompare(y.name)); return d; };
  let r = await read();
  assert.deepEqual(r.blocks.map((b) => [b.name, b.people, b.lit, b.lit_at]), [['Ward 1 Newton', 2, false, 1], ['Ward 2 Fleetwood', 1, false, 1], ['Ward 3', 0, false, 1]]);
  ok(await mgr.action('contact.log', { person_id: a, channel: 'door', outcome: 'contacted' }));
  ok(await mgr.action('contact.log', { person_id: c, channel: 'phone', outcome: 'contacted' }));
  r = await read();
  assert.deepEqual([r.scope.unit, r.lit, r.blocks.map((b) => b.lit)], ['ward', 2, [true, true, false]]);
  // Turf tools and a member's own blocks are for maps of blocks.
  assert.equal(ok(await mgr.get('/api/blocks/mine')).loaded, false);
  assert.deepEqual(ok(await mgr.get('/api/blocks/lit')).blocks, []);
  assert.equal((await verifyChain(db, ws)).ok, true);
});
