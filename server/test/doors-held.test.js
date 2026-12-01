// The door sweeper and a write that holds people's rows at the same time
// (server/lib/doors.js fillDoorParts: "for no key update skip locked"). An
// import's transaction holds the rows it wrote until it commits; the
// sweeper must leave those for its next pass, never wait for them (it
// would hold up start-up and every minute's pass) and never deadlock with
// the import, whichever of the two locks first.
//
// Needs a real Postgres with two connections at once: PGlite has one
// backend. npm run test:pg starts a throwaway one from the Postgres on this
// machine for this file (scripts/pg-server.mjs); by hand:
//   DATABASE_URL=postgres://…/scratch PG_POOL_MAX=4 node --test server/test/doors-held.test.js
// Without one, the tests below say so and don't run. Every name and
// address is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, Client } from './helpers.js';
import { sweepDoors, fillDoorParts, stopDoorSweeper, FRESH, BATCH } from '../lib/doors.js';

const twoAtOnce = !!process.env.DATABASE_URL && Number(process.env.PG_POOL_MAX || 10) > 1;
const NEEDS = !twoAtOnce && 'needs a Postgres with two connections (npm run test:pg starts one when this machine has Postgres)';

let db, ws, other;
const N = BATCH * 3 + 500; // more than one batch, so a pass runs several transactions
const HELD = 700;

// The second connection: one pg client of its own, outside the app's pool,
// as the import's transaction is.
const connect = async () => {
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  return c;
};
const staleIn = async (ids) => (await db.query(
  `select count(*)::int as n from persons p where p.id = any($1::uuid[]) and not (${FRESH('p')})`, [ids],
)).rows[0].n;
const staleAll = async () => (await db.query(
  `select count(*)::int as n from persons p where p.workspace_id = any($1::uuid[]) and not (${FRESH('p')})`, [[ws, other]],
)).rows[0].n;
// Each test's rows go when it ends, so a test that fails leaves nothing
// stale for the next one's sweep.
const gone = (ids) => db.query('delete from persons where id = any($1::uuid[])', [ids]);
// Made-up rows, inserted stale (no door parts yet), as a list arrives.
const seed = async (workspaceId, n, tag) => {
  const ids = Array.from({ length: n }, () => randomUUID());
  await db.query(
    `insert into persons (id, workspace_id, name, address, unit, city)
     select x.id, $2, 'Held ' || $3 || ' Example ' || x.n,
            (10000 + x.n % 900)::text || ' ' || (100 + x.n % 60)::text || ' St' || case when x.n % 5 = 0 then ' Bsmt' else '' end,
            case when x.n % 7 = 0 then (100 + x.n % 30)::text else null end, 'Exampleton'
       from unnest($1::uuid[]) with ordinality as x(id, n)`,
    [ids, workspaceId, tag],
  );
  return ids;
};

// Every watch still open when a test ends (one that failed part way).
const watching = new Set();
const stopWatching = async () => { for (const stop of watching) await stop(); watching.clear(); };
// A third connection that looks, every few ms, for a session waiting on a
// lock that is neither the import's nor its own: that is the sweep, which
// must never wait. → { stop() → the most seen waiting at once }.
const lockWatch = async (imp) => {
  const watch = await connect();
  const pids = [];
  for (const c of [imp, watch]) pids.push((await c.query('select pg_backend_pid() as pid')).rows[0].pid);
  let most = 0;
  let done = false;
  const looking = (async () => {
    while (!done) {
      const r = await watch.query(
        "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and pid <> all($1::int[])",
        [pids],
      );
      most = Math.max(most, r.rows[0].n);
      await new Promise((ok) => { setTimeout(ok, 5); });
    }
  })();
  let ended = null;
  const stop = () => { done = true; ended ??= looking.then(() => watch.end()).then(() => most); return ended; };
  watching.add(stop);
  return { stop };
};

before(async () => {
  if (!twoAtOnce) return;
  db = await freshDb();
  const mgr = new Client();
  ws = (await mgr.signup({ workspaceName: 'Held Doors Example', jurisdiction: 'bc-municipal' })).json.workspace.id;
  other = randomUUID();
  await db.query("insert into workspaces (id, name, jurisdiction) values ($1, 'Held Doors Other Example', 'bc-municipal')", [other]);
});
after(async () => { stopDoorSweeper(); });

test('an import holds some rows: the sweep skips them at once, fills the rest, and fills them after the import commits', { skip: NEEDS }, async () => {
  const ids = await seed(ws, N, 'a');
  const held = ids.slice(0, HELD);
  const imp = await connect();
  try {
    // The import: one transaction that has written these rows and not yet
    // committed (an update of the unit, as a re-import of the list does).
    await imp.query('begin');
    const u = await imp.query("update persons set unit = coalesce(unit, '') where id = any($1::uuid[])", [held]);
    assert.equal(u.rowCount, HELD);
    // Had it waited on a held row, the sweep's 2 s lock_timeout would end
    // it with an error; the watch sees any wait shorter than that.
    const looking = await lockWatch(imp);
    const filled = await sweepDoors(db);
    assert.equal(await looking.stop(), 0, 'the sweep never waited on a lock');
    assert.ok(filled >= N - HELD, `filled ${filled} of the ${N - HELD} rows nobody holds`);
    assert.equal(await staleIn(ids.slice(HELD)), 0, 'every row nobody holds is filled');
    assert.equal(await staleIn(held), HELD, 'the held rows are left for the next sweep');
    await imp.query('commit');
    await sweepDoors(db);
    assert.equal(await staleIn(ids), 0, 'the next sweep fills the rows the import held');
  } finally {
    await stopWatching();
    await imp.query('rollback').catch(() => {});
    await imp.end();
    await gone(ids);
  }
});

test('the sweep for one campaign and for the ids a write touched skip held rows too', { skip: NEEDS }, async () => {
  const ids = await seed(other, 900, 'b');
  const held = ids.slice(0, 300);
  const imp = await connect();
  try {
    await imp.query('begin');
    await imp.query("update persons set address = address || '' where id = any($1::uuid[])", [held]);
    const looking = await lockWatch(imp);
    const byIds = await fillDoorParts(db, { ids: [...held.slice(0, 100), ...ids.slice(300, 400)] });
    assert.equal(byIds.filled, 100, 'by ids: only the 100 nobody holds');
    const byWs = await fillDoorParts(db, { workspaceId: other });
    assert.equal(await looking.stop(), 0, 'neither waited on a lock');
    assert.equal(byWs.filled, 900 - 300 - 100);
    assert.equal(await staleIn(held), 300);
    await imp.query('commit');
    await fillDoorParts(db, { workspaceId: other });
    assert.equal(await staleIn(ids), 0);
  } finally {
    await stopWatching();
    await imp.query('rollback').catch(() => {});
    await imp.end();
    await gone(ids);
  }
});

test('an import and a sweep running at once, each taking rows the other wants: both finish, the sweep never waits, no deadlock', { skip: NEEDS }, async () => {
  const ids = await seed(ws, N, 'c');
  // The import holds the rows the sweep reaches last, then writes the rest
  // from the end back, towards the rows the sweep is locking: had the sweep
  // waited on a held row while holding its own batch, the two would wait on
  // each other.
  const held = ids.slice(-HELD);
  const rest = ids.slice(0, -HELD);
  const imp = await connect();
  try {
    await imp.query('begin');
    await imp.query("update persons set unit = coalesce(unit, '') where id = any($1::uuid[])", [held]);
    const looking = await lockWatch(imp);
    const sweeping = sweepDoors(db);
    const importing = (async () => {
      for (let i = rest.length; i > 0; i -= 250) {
        await imp.query("update persons set address = address || '' where id = any($1::uuid[])", [rest.slice(Math.max(0, i - 250), i)]);
      }
      await imp.query('commit');
    })();
    const [swept, imported] = await Promise.allSettled([sweeping, importing]);
    const waited = await looking.stop();
    assert.equal(swept.status, 'fulfilled', `the sweep: ${swept.reason?.code} ${swept.reason?.message}`);
    assert.equal(imported.status, 'fulfilled', `the import: ${imported.reason?.code} ${imported.reason?.message}`);
    assert.equal(waited, 0, 'the sweep never waited on a lock');
    // Whatever the sweep left (held, or written again after it filled
    // them), the next sweep fills; nothing else is stale.
    await sweepDoors(db);
    assert.equal(await staleIn(ids), 0);
    assert.equal(await staleAll(), 0);
  } finally {
    await stopWatching();
    await imp.query('rollback').catch(() => {});
    await imp.end();
    await gone(ids);
  }
});
