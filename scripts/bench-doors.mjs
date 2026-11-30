// How long the door parts take on a city's voter file (server/lib/doors.js):
// 300,000 made-up people whose parts are not worked out yet, as every list
// is at the first start after the deploy that added them. It times:
//   - the list going in (with every other index on persons in place);
//   - the three persons indexes doorSchemaSql makes, each built on the full
//     table: first with the parts empty (the first start after the deploy:
//     every row is stale), then again with them filled (as when they are
//     built later on a list already worked out);
//   - the first sweep (sweepDoors: every stale row, BATCH at a time), and a
//     second one with nothing left to do.
//
//   node scripts/bench-doors.mjs throwaway [people]
//       a throwaway Postgres from the one on this machine (scripts/pg-server.mjs)
//   node scripts/bench-doors.mjs pglite [people]
//       PGlite's wire-protocol server, as npm run test:pg uses
//   node scripts/bench-doors.mjs embedded [people]
//       the built-in database in this process, in memory (no DATABASE_URL)
//   node scripts/bench-doors.mjs postgres://127.0.0.1/doors_bench [people]
//       a local database of your own: refused unless it is on this machine,
//       its name says bench or scratch, and it holds no campaign
// PORT (default 5533) is the PGlite or throwaway server's port. Every name
// and address is made up; nothing outside this machine is touched.
import pg from 'pg';
import { startThrowawayPostgres, startPgliteServer } from './pg-server.mjs';

const [where = 'throwaway', many] = process.argv.slice(2);
const N = Number(many) || 300_000;
const PORT = Number(process.env.PORT) || 5533;
const say = (...a) => console.log(...a);
const secs = (ms) => `${(ms / 1000).toFixed(2)} s`;
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

let server = null;
let url;
if (where === 'throwaway') {
  server = await startThrowawayPostgres({ port: PORT });
  if (!server) { console.error('no Postgres server on this machine (PG_BIN names its folder)'); process.exit(2); }
  url = await server.createDb('doors_bench');
} else if (where === 'pglite') {
  server = await startPgliteServer({ port: PORT });
  url = server.url;
} else if (where === 'embedded') {
  url = null;
} else {
  url = where;
  const u = new URL(url);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]', ''].includes(u.hostname)) { console.error(`refused: ${u.hostname} is not this machine`); process.exit(2); }
  const name = u.pathname.slice(1);
  if (!/bench|scratch/i.test(name)) { console.error(`refused: "${name}" doesn't say bench or scratch`); process.exit(2); }
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const has = (await c.query("select to_regclass('public.workspaces') is not null as t")).rows[0].t;
  const n = has ? Number((await c.query('select count(*) from workspaces')).rows[0].count) : 0;
  await c.end();
  if (n) { console.error(`refused: "${name}" already holds ${n} campaign(s)`); process.exit(2); }
}

try {
  if (url) {
    process.env.DATABASE_URL = url;
    process.env.PG_POOL_MAX = where === 'pglite' ? '1' : '4';
  } else {
    delete process.env.DATABASE_URL;
    process.env.BASE_DATA = 'memory';
  }
  const { getDb } = await import('../server/db/client.js');
  const { Client } = await import('../server/test/helpers.js');
  const { doorSchemaSql, sweepDoors, BATCH, FRESH } = await import('../server/lib/doors.js');
  const db = await getDb();
  const version = (await db.query('select version() as v')).rows[0].v.split(' on ')[0];
  say(`${where === 'pglite' ? `PGlite's wire-protocol server (${version})` : where === 'embedded' ? `the built-in database, in memory (${version})` : version}, ${N.toLocaleString('en-CA')} people, BATCH ${BATCH}`);
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: 'Doors bench', email: 'doors-bench@example.org', jurisdiction: 'bc-municipal' })).json.workspace.id;

  // The three indexes, as start-up makes them.
  const made = doorSchemaSql().split(';').map((s) => s.trim()).filter((s) => /^create index/i.test(s));
  const nameOf = (s) => s.match(/create index if not exists (\S+)/i)[1];
  const dropAll = async () => { for (const s of made) await db.exec(`drop index if exists ${nameOf(s)}`); };
  const buildAll = async (label) => {
    let total = 0;
    say(`\nThe three indexes, ${label}:`);
    for (const s of made) {
      const t0 = performance.now();
      await db.exec(s);
      const ms = performance.now() - t0;
      total += ms;
      const size = (await db.query('select pg_relation_size($1::regclass) as b', [nameOf(s)])).rows[0].b;
      say(`  ${nameOf(s)}: ${secs(ms)}, ${mb(Number(size))}`);
    }
    say(`  all three: ${secs(total)} (writes to persons wait this long)`);
  };
  await dropAll();

  // A made-up city: houses, basement suites, units written in front of the
  // address or in the Unit column, a letter, and a few with no address.
  let t0 = performance.now();
  for (let from = 0; from < N; from += 50_000) {
    const to = Math.min(N, from + 50_000);
    await db.query(
      `insert into persons (id, workspace_id, name, address, unit, city)
       select gen_random_uuid(), $1, 'Doors Bench ' || i || ' Example',
         case
           when i % 100 < 2 then null
           when i % 100 < 12 then (10000 + i % 9000) || ' ' || (100 + i % 90) || ' St Bsmt'
           when i % 100 < 22 then (100 + i % 2500) || '-' || (13000 + i % 900) || ' ' || (100 + i % 40) || ' Ave'
           when i % 100 < 27 then '#' || (100 + i % 2500) || ' ' || (13000 + i % 900) || ' ' || (100 + i % 40) || ' Ave'
           when i % 100 < 32 then (10000 + i % 9000) || ' ' || (100 + i % 90) || ' St Suite ' || chr(65 + i % 3)
           else (10000 + i % 9000) || ' ' || (100 + i % 90) || case when i % 2 = 0 then ' St' else ' Ave' end
         end,
         case when i % 100 between 32 and 39 then (100 + i % 400)::text when i % 100 = 40 then 'Main' else null end,
         'Exampleton'
       from generate_series($2::int, $3::int) as i`,
      [ws, from, to - 1],
    );
  }
  say(`\n${N.toLocaleString('en-CA')} people in: ${secs(performance.now() - t0)} (every other persons index in place)`);
  // As autovacuum leaves a hosted database soon after a big import.
  await db.exec('vacuum analyze persons');

  await buildAll('at the first start after the deploy (no parts yet: every row stale)');

  t0 = performance.now();
  const filled = await sweepDoors(db);
  const first = performance.now() - t0;
  say(`\nFirst sweep: ${filled.toLocaleString('en-CA')} people in ${secs(first)} (${Math.round(filled / (first / 1000)).toLocaleString('en-CA')} a second, ${Math.ceil(filled / BATCH)} transactions)`);
  t0 = performance.now();
  const again = await sweepDoors(db);
  say(`A sweep with nothing stale: ${again} in ${secs(performance.now() - t0)}`);
  const kinds = (await db.query(
    `select coalesce(door_kind, '(no address)') as k, count(*)::int as n from persons where workspace_id = $1 group by 1 order by 2 desc`, [ws],
  )).rows.map((r) => `${r.k} ${r.n.toLocaleString('en-CA')}`).join(', ');
  const left = (await db.query(`select count(*)::int as n from persons p where p.workspace_id = $1 and not (${FRESH('p')})`, [ws])).rows[0].n;
  say(`  doors by kind: ${kinds}; still stale: ${left}`);

  await dropAll();
  await db.exec('vacuum analyze persons');
  await buildAll('on the list with its parts filled');
  await db.close();
} finally {
  await server?.stop();
}
