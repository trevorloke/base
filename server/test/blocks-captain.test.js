// A captain's own turf (GET /api/blocks/captain, server/ext/blocks): its
// crew by name, its lit blocks, and by name the blocks with people on file
// that are still dark. A block with nobody on file is not called dark, a
// map of ridings shows a captain nothing, and no person is named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { _forgetBlocksForTest } from '../ext/blocks/index.js';
import { newId } from '../lib/events.js';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const LAT = 49.19;
const LNG = -122.85;
const S = 0.001;
const square = (i, name) => ({ type: 'Feature', properties: { name },
  geometry: { type: 'Polygon', coordinates: [[[LNG + i * S, LAT], [LNG + (i + 1) * S, LAT], [LNG + (i + 1) * S, LAT + S], [LNG + i * S, LAT + S], [LNG + i * S, LAT]]] } });

test('a captain sees their turf’s crew, its lit blocks and the blocks still dark', async () => {
  const db = await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: `Captain ${runTag}` })).json.workspace.id;
  const inv = ok(await mgr.action('member.invite', { email: own('cap-vi@example.org'), role: 'volunteer' }));
  const cap = new Client();
  ok(await cap.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vi Example', password: 'join-pass-123' }));
  const capUser = ok(await cap.get('/api/auth/me')).user;
  const me = ok(await mgr.get('/api/auth/me')).user;

  // Four blocks in a row: A and B have people, C has nobody, D is outside the turf.
  ok(await mgr.action('blocks.load', { geojson: { type: 'FeatureCollection', features: ['A St', 'B St', 'C St', 'D St'].map((n, i) => square(i, n)) }, source: 'made up' }));
  const ids = {};
  for (const [k, i] of [['a', 0], ['b', 1], ['d', 3]]) {
    ids[k] = newId();
    await db.query('insert into persons (id, workspace_id, name, lat, lng) values ($1, $2, $3, $4, $5)', [ids[k], ws, `Private Person ${k}`, LAT + S / 2, LNG + i * S + S / 2]);
  }
  const turf = ok(await mgr.action('turf.create', { name: 'North row', color: '#0a7a4f',
    polygon: [[LAT - S, LNG - S], [LAT - S, LNG + 3 * S], [LAT + 2 * S, LNG + 3 * S], [LAT + 2 * S, LNG - S]] })).turf;
  for (const u of [me, capUser]) ok(await mgr.action('turf.assign', { turf_id: turf.id, user_id: u.id }));
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: capUser.id }));
  const read = async () => { await mgr.get('/api/blocks?fresh=1'); return ok(await cap.get('/api/blocks/captain')); };

  let r = await read();
  assert.deepEqual(r.turfs, [{ id: turf.id, name: 'North row', color: '#0a7a4f', crew: [me.name, 'Vi Example'].sort(), blocks: 3, lit: 0, brought: 0, dark: ['A St', 'B St'], dark_more: 0 }]);
  assert.doesNotMatch(JSON.stringify(r), /Private Person/, 'no person on a block is named');

  // A conversation on A lights it: only B is still dark.
  ok(await mgr.action('contact.log', { person_id: ids.a, channel: 'door', outcome: 'contacted' }));
  r = await read();
  assert.deepEqual([r.turfs[0].lit, r.turfs[0].dark], [1, ['B St']]);

  // The crew's share links: two sign-ups through the manager's link and one through a stranger's.
  const refer = async (email, who) => {
    const ref = newId();
    await db.query('insert into persons (id, workspace_id, name, email) values ($1, $2, $3, $4)', [ref, ws, 'Sharer on file', email]);
    for (const p of who) await db.query("insert into site_actions (id, workspace_id, person_id, kind, referrer_id) values ($1, $2, $3, 'signup', $4)", [newId(), ws, p, ref]);
  };
  await refer(me.email, [ids.a, ids.b, ids.a]);
  await refer(own('cap-stranger@example.org'), [ids.d]);
  assert.equal((await read()).turfs[0].brought, 2, 'people, not sign-ups, and only through the crew’s links');

  // Crew colours on a member's own map: the lit blocks of their own turfs, in the turf's colour.
  const lit = ok(await cap.get('/api/blocks/lit')).blocks;
  assert.deepEqual(lit.map((b) => [b.turf_id, b.color, Object.keys(b).sort()]), [[turf.id, '#0a7a4f', ['color', 'id', 'polygon', 'turf_id']]]);
  assert.ok(Array.isArray(lit[0].polygon) && lit[0].polygon.length >= 4, 'the block’s outline');
  // Someone on no turf sees no block at all.
  const inv2 = ok(await mgr.action('member.invite', { email: own('cap-out@example.org'), role: 'volunteer' }));
  const out = new Client();
  ok(await out.post('/api/auth/join', { token: inv2.joinUrl.split('/join/')[1], name: 'Out Example', password: 'join-pass-123' }));
  assert.deepEqual(ok(await out.get('/api/blocks/lit')).blocks, []);

  // On a map of ridings a turf is not what is counted: nothing for a captain.
  ok(await mgr.action('blocks.scope', { scope: 'province' }));
  assert.deepEqual(await read(), { turfs: [] });
  ok(await mgr.action('blocks.scope', { scope: 'city' }));
  assert.equal((await read()).turfs.length, 1);
});
