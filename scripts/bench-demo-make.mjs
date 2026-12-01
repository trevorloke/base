// How long the demo takes to make a visitor's sample, and how big one is
// (DEMO.md 4.3). 20 made one after another, then 10 at once; it says the
// middle time and the slow end (p50, p95), and megabytes for each sample
// when the database can say its size. It fails above 8 seconds at p95 or
// 5 MB a sample.
//
//   node scripts/bench-demo-make.mjs                 the built-in database, in memory
//   DATABASE_URL=postgres://… node scripts/bench-demo-make.mjs
//
// Only ever against a database that is the demo's own or empty: it starts
// as the demo starts (the same refusal applies), makes samples, and deletes
// every one it made before it stops. Never point it at a client's database:
// the start would refuse, and that is the point.
process.env.BASE_ENV = 'demo';
process.env.DEMO_SANDBOXES = 'on';
process.env.DEMO_POOL = '0';
process.env.DEMO_MAKES_PER_HOUR = '1000';
process.env.BASE_BRAND = process.env.BASE_BRAND || 'base';
if (!process.env.DATABASE_URL) process.env.BASE_DATA = 'memory';

const { getDb } = await import('../server/db/client.js');
const { lockDemo } = await import('../server/lib/demoguard.js');
const { build, remove } = await import('../server/demo/sandbox.js');

const db = await getDb();
const refused = await lockDemo(db);
if (refused) { console.error(refused); process.exit(1); }
const size = async () => Number((await db.query('select pg_database_size(current_database()) as n')).rows[0].n);
const quiet = () => {};
const made = [];
const one = async () => {
  const t = Date.now();
  const row = await build(db, { kind: 'political', place: 'vancouver' }, quiet);
  if (!row) throw new Error('a sample could not be made');
  made.push(row.workspace_id);
  return Date.now() - t;
};
const pct = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(p * list.length) - 1)];
let failed = false;
try {
  const before = await size();
  const row = [];
  for (let i = 0; i < 20; i += 1) row.push(await one());
  const mb = (await size() - before) / 20 / 1_048_576;
  const once = await Promise.all(Array.from({ length: 10 }, one));
  console.log(`one after another: p50 ${pct(row, 0.5)} ms, p95 ${pct(row, 0.95)} ms`);
  console.log(`ten at once:       p50 ${pct(once, 0.5)} ms, p95 ${pct(once, 0.95)} ms`);
  console.log(`size:              ${mb.toFixed(2)} MB a sample`);
  if (pct(row, 0.95) > 8000) { console.error('FAIL: slower than 8 seconds at p95'); failed = true; }
  if (mb > 5) { console.error('FAIL: more than 5 MB a sample'); failed = true; }
} finally {
  for (const id of made) await remove(db, id, 'ended').catch(() => {});
}
process.exit(failed ? 1 : 0);
