// What a real city's files taught the block model (Surrey's census blocks
// and communities, loaded Dec 2026 with scripts/bench-city.mjs):
//
//   · neighbourhood shapes overlap (City Centre lies inside Whalley): the
//     smallest shape holding a block's middle names it
//   · a bent block whose middle falls outside every shape takes the shape
//     most of its corners fall in
//   · a block that wraps another keeps its hole: the people inside count
//     on the inner block alone
//   · two blocks that share a long slanted edge: a person 25 m inside one
//     is not counted on the other (Postgres compares with a fixed tolerance
//     that is wide in degrees; lib/geo.js sqlPolygon scales it away). Turfs
//     count their people the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, runTag } from './helpers.js';
import { blocksFrom, shapeOf } from '../ext/blocks/geojson.js';
import { _forgetBlocksForTest } from '../ext/blocks/index.js';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const ring = (lat, lng, h, w) => [[lng, lat], [lng + w, lat], [lng + w, lat + h], [lng, lat + h], [lng, lat]];
const shape = (props, ...rings) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: rings } });
const LAT = 49.19;
const LNG = -122.85;

test('overlapping neighbourhood shapes: the smallest that holds the block names it', () => {
  const hoods = { type: 'FeatureCollection', features: [
    shape({ NAME: 'WHALLEY' }, ring(LAT, LNG, 0.05, 0.05)),
    shape({ NAME: 'CITY CENTRE' }, ring(LAT + 0.01, LNG + 0.01, 0.01, 0.01)),
  ] };
  const file = { type: 'FeatureCollection', features: [
    shape({ name: 'in the centre' }, ring(LAT + 0.012, LNG + 0.012, 0.001, 0.001)),
    shape({ name: 'in Whalley' }, ring(LAT + 0.03, LNG + 0.03, 0.001, 0.001)),
    // An L along the city's edge: its middle falls outside every shape.
    shape({ name: 'bent' }, [[LNG + 0.04, LAT - 0.0005], [LNG + 0.06, LAT - 0.0005], [LNG + 0.06, LAT - 0.0004], [LNG + 0.0401, LAT - 0.0004],
      [LNG + 0.0401, LAT + 0.004], [LNG + 0.04, LAT + 0.004], [LNG + 0.04, LAT - 0.0005]]),
    shape({ name: 'far away' }, ring(LAT + 1, LNG + 1, 0.001, 0.001)),
  ] };
  const { blocks } = blocksFrom(file, { neighbourhoods: hoods, neighbourhoodsField: 'NAME' });
  assert.deepEqual(blocks.map((b) => [b.name, b.neighbourhood]),
    [['in the centre', 'CITY CENTRE'], ['in Whalley', 'WHALLEY'], ['bent', 'WHALLEY'], ['far away', '']]);
});

test('a block keeps its holes, as the table stores them', () => {
  const file = shape({ name: 'crescent' }, ring(LAT, LNG, 0.003, 0.003), ring(LAT + 0.001, LNG + 0.001, 0.001, 0.001));
  const [b] = blocksFrom(file).blocks;
  assert.equal(b.holes.length, 1);
  assert.deepEqual(b.holes[0][0], [LAT + 0.001, LNG + 0.001], 'a hole is corners as [lat, lng], like the outline');
  assert.equal(shapeOf(b.polygon, b.holes).holes[0].split('),(').length, 4);
  assert.deepEqual(blocksFrom(shape({}, ring(LAT, LNG, 0.001, 0.001))).blocks[0].holes, []);
});

// Two of Surrey's census blocks (2011, the city's open data), which share the
// edge from [-122.864157, 49.168183] to [-122.861515, 49.168836].
const NORTH = [[-122.861987, 49.169729], [-122.868042, 49.169777], [-122.868045, 49.168646], [-122.868048, 49.167155], [-122.868052, 49.166588],
  [-122.867276, 49.166606], [-122.866682, 49.16666], [-122.866261, 49.166766], [-122.866656, 49.167526], [-122.866682, 49.168357],
  [-122.865376, 49.16834], [-122.865379, 49.167616], [-122.865099, 49.167061], [-122.863925, 49.167359], [-122.864159, 49.167792],
  [-122.864157, 49.168183], [-122.861515, 49.168836], [-122.861987, 49.169729]];
const SOUTH = [[-122.861058, 49.168042], [-122.861515, 49.168836], [-122.864157, 49.168183], [-122.864159, 49.167792], [-122.863925, 49.167359], [-122.861058, 49.168042]];

test('each person counts on one block: holes, and a neighbour across a slanted edge', async () => {
  await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  assert.ok((await mgr.signup({ workspaceName: `Real city ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id);
  // A crescent wrapping a cul-de-sac, and the two real blocks.
  const file = { type: 'FeatureCollection', features: [
    shape({ name: 'crescent' }, ring(LAT, LNG, 0.003, 0.003), ring(LAT + 0.001, LNG + 0.001, 0.001, 0.001)),
    shape({ name: 'cul-de-sac' }, ring(LAT + 0.001, LNG + 0.001, 0.001, 0.001)),
    shape({ name: 'north' }, NORTH),
    shape({ name: 'south' }, SOUTH),
  ] };
  assert.equal(ok(await mgr.action('blocks.load', { geojson: file })).blocks, 4);
  const person = async (name, lat, lng) => ok(await mgr.action('person.create', { name, address: `${name} St`, lat, lng }));
  await person('In the cul-de-sac', LAT + 0.0015, LNG + 0.0015);
  await person('On the crescent', LAT + 0.0005, LNG + 0.0005);
  // On the south block, about 25 m from the shared edge: unscaled, Postgres counts them on both.
  await person('South', 49.16844474745546, -122.86215992622836);
  const got = ok(await mgr.get('/api/blocks?fresh=1'));
  assert.deepEqual(Object.fromEntries(got.blocks.map((b) => [b.name, b.people])),
    { crescent: 1, 'cul-de-sac': 1, north: 0, south: 1 });
});
