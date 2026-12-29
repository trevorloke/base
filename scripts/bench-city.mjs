// A real city on the block model: load its published block outlines and
// neighbourhood shapes through blocks.load, put made-up people on the blocks
// (as many per block as the file's population column says, scaled to N), log
// a conversation with one in ten, and time the count and the City screen's
// read. Real shapes, made-up people: no voters list is read.
//
//   node scripts/bench-city.mjs blocks.geojson hoods.geojson \
//     --people 100000 --name DBUID --pop TOTAL_POPULATION_2011 \
//     --where CSDNAME=Surrey --hood NAME
//
// It starts its own throwaway Postgres (scripts/pg-server.mjs) and removes
// it after. Where Surrey's files come from: README.md, the block model.
import { readFileSync } from 'node:fs';
import { startThrowawayPostgres } from './pg-server.mjs';

const args = process.argv.slice(2);
const files = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
const opt = (k, d = '') => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
if (!files[0]) { console.log('Give a GeoJSON file of blocks, and optionally one of neighbourhood shapes'); process.exit(1); }
const PEOPLE = Number(opt('people', 100000));
const blocksFile = JSON.parse(readFileSync(files[0], 'utf8'));
const hoodsFile = files[1] ? JSON.parse(readFileSync(files[1], 'utf8')) : undefined;
const [whereKey, whereVal] = opt('where').split('=');
if (whereKey) blocksFile.features = blocksFile.features.filter((f) => String(f.properties?.[whereKey]) === whereVal);
console.log(`${files[0]}: ${blocksFile.features.length} blocks${whereKey ? ` where ${whereKey} is ${whereVal}` : ''}`);

const pg = await startThrowawayPostgres();
if (!pg) { console.log('No Postgres on this machine'); process.exit(0); }
try {
  await pg.createDb('bench_city');
  process.env.DATABASE_URL = pg.url('bench_city');
  const { freshDb, Client } = await import('../server/test/helpers.js');
  const { getDb } = await import('../server/db/client.js');
  const { blockRows } = await import('../server/ext/blocks/numbers.js');
  const { pointInPolygon } = await import('../server/lib/geo.js');
  await freshDb();
  const db = await getDb();
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: 'Bench city', jurisdiction: 'bc-municipal' })).json.workspace.id;

  let t = Date.now();
  const body = { geojson: blocksFile, name_field: opt('name') || undefined, neighbourhoods: hoodsFile, neighbourhoods_field: opt('hood') || undefined, source: 'bench-city' };
  console.log(`request: ${(JSON.stringify(body).length / 1e6).toFixed(1)} MB`);
  const loaded = await mgr.action('blocks.load', body);
  if (loaded.status !== 200) { console.log('load refused', loaded.status, JSON.stringify(loaded.json).slice(0, 300)); process.exit(1); }
  console.log(`load: ${Date.now() - t} ms · ${loaded.json.blocks} blocks, ${loaded.json.neighbourhoods} neighbourhoods, ${loaded.json.skipped} skipped`);

  // Made-up people: a point inside each block's own outline.
  const rows = (await db.query('select name, neighbourhood, polygon, s, w, n, e from blocks where workspace_id = $1', [ws])).rows;
  const popOf = new Map(blocksFile.features.map((f) => [String(f.properties?.[opt('name')] ?? ''), Number(f.properties?.[opt('pop')]) || 0]));
  const total = rows.reduce((a, r) => a + (popOf.get(r.name) || 0), 0);
  const lats = []; const lngs = [];
  for (const r of rows) {
    const want = total ? Math.round((popOf.get(r.name) || 0) * PEOPLE / total) : Math.round(PEOPLE / rows.length);
    const ring = typeof r.polygon === 'string' ? JSON.parse(r.polygon) : r.polygon;
    for (let i = 0, tries = 0; i < want && tries < want * 60; tries += 1) {
      const lat = Number(r.s) + Math.random() * (Number(r.n) - Number(r.s));
      const lng = Number(r.w) + Math.random() * (Number(r.e) - Number(r.w));
      if (pointInPolygon(lat, lng, ring)) { lats.push(lat); lngs.push(lng); i += 1; }
    }
  }
  t = Date.now();
  await db.query(
    `insert into persons (id, workspace_id, name, address, lat, lng)
     select gen_random_uuid(), $1, 'Person ' || i, i || ' Bench St', la, lo
       from unnest($2::float8[], $3::float8[]) with ordinality as p(la, lo, i)`, [ws, lats, lngs]);
  const me = (await db.query('select id from users limit 1')).rows[0].id;
  await db.query(
    `insert into contacts (id, workspace_id, person_id, channel, outcome, created_by)
     select gen_random_uuid(), $1, id, 'door', 'contacted', $2 from persons where workspace_id = $1 and random() < 0.1`, [ws, me]);
  await db.query('analyze');
  console.log(`people: ${lats.length} placed in ${Date.now() - t} ms`);

  const hoods = new Map();
  for (const r of rows) hoods.set(r.neighbourhood || '(none)', (hoods.get(r.neighbourhood || '(none)') || 0) + 1);
  console.log('blocks by neighbourhood:', [...hoods].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '));

  for (const run of [1, 2]) {
    t = Date.now();
    const out = await blockRows(db, ws);
    console.log(`count ${run}: ${Date.now() - t} ms · ${out.length} blocks, ${out.reduce((a, r) => a + r.people, 0)} people on them, ${out.filter((r) => r.people > 0).length} with people, ${out.filter((r) => r.talked > 0).length} lit`);
  }
  for (const run of [1, 2]) {
    t = Date.now();
    const res = await mgr.get('/api/blocks?fresh=1');
    console.log(`screen read ${run}: ${Date.now() - t} ms · ${(JSON.stringify(res.json).length / 1e6).toFixed(1)} MB · meter ${JSON.stringify(res.json?.meter)}`);
  }
} finally {
  await pg.stop();
}
