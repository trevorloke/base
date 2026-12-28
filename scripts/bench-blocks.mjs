// How long the block model's count takes on a city: a grid of made-up
// blocks, N made-up people spread over them, a conversation with one in
// ten, on a real Postgres (the in-memory engine is not the measure).
//
//   node scripts/bench-blocks.mjs 100000 70     (people, blocks a side)
//
// It starts its own throwaway Postgres on this machine (scripts/pg-server.mjs)
// and removes it after.
import { startThrowawayPostgres } from './pg-server.mjs';

const PEOPLE = Number(process.argv[2]) || 100_000;
const SIDE = Number(process.argv[3]) || 70;
const pg = await startThrowawayPostgres();
if (!pg) { console.log('No Postgres on this machine'); process.exit(0); }
try {
  await pg.createDb('bench_blocks');
  process.env.DATABASE_URL = pg.url('bench_blocks');
  const { freshDb, Client } = await import('../server/test/helpers.js');
  const { getDb } = await import('../server/db/client.js');
  const { blockRows } = await import('../server/ext/blocks/numbers.js');
  await freshDb();
  const db = await getDb();
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: 'Bench blocks', jurisdiction: 'bc-municipal' })).json.workspace.id;
  const LAT = 49.2; const LNG = -123.2; const D = 0.001;
  const features = [];
  for (let r = 0; r < SIDE; r += 1) for (let c = 0; c < SIDE; c += 1) {
    const s = LAT + r * D; const w = LNG + c * D;
    features.push({ type: 'Feature', properties: { name: `B${r}-${c}`, hood: `N${Math.floor(r / 10)}` },
      geometry: { type: 'Polygon', coordinates: [[[w, s], [w + D * 0.9, s], [w + D * 0.9, s + D * 0.9], [w, s + D * 0.9], [w, s]]] } });
  }
  let t = Date.now();
  const loaded = await mgr.action('blocks.load', { geojson: { type: 'FeatureCollection', features }, neighbourhood_field: 'hood' });
  console.log(`load ${loaded.json.blocks} blocks: ${Date.now() - t} ms`);
  await db.query(
    `insert into persons (id, workspace_id, name, address, lat, lng)
     select gen_random_uuid(), $1, 'Person ' || i, i || ' Bench St',
            $2 + random() * $4, $3 + random() * $4
       from generate_series(1, $5::int) i`, [ws, LAT, LNG, SIDE * D, PEOPLE]);
  const me = (await db.query('select id from users limit 1')).rows[0].id;
  await db.query(
    `insert into contacts (id, workspace_id, person_id, channel, outcome, created_by)
     select gen_random_uuid(), $1, id, 'door', 'contacted', $2 from persons where workspace_id = $1 and random() < 0.1`, [ws, me]);
  await db.query('analyze');
  for (const run of [1, 2]) {
    t = Date.now();
    const rows = await blockRows(db, ws);
    console.log(`count ${run}: ${Date.now() - t} ms · ${rows.length} blocks, ${rows.reduce((a, r) => a + r.people, 0)} people on them, ${rows.filter((r) => r.talked > 0).length} lit`);
  }
} finally {
  await pg.stop();
}
