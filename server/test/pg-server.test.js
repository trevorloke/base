// The database servers the tests and speed checks start on this machine
// (scripts/pg-server.mjs). PGlite's wire-protocol server is how npm run
// test:pg runs every file: a message bigger than one TCP read (64 KB) comes
// to PGlite in parts, and PGlite crashed on a part ("RuntimeError:
// unreachable") — a door sweep's batch of 2,000 is such a message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findPgBin, oneMessageAtATime, startPgliteServer } from '../../scripts/pg-server.mjs';

// A typed message: one type byte, then its length (itself included) and body.
const msg = (type, body) => {
  const b = Buffer.alloc(5 + body.length);
  b.write(type, 0, 'latin1');
  b.writeInt32BE(4 + body.length, 1);
  Buffer.from(body).copy(b, 5);
  return b;
};
const fake = () => {
  const got = [];
  const db = { execProtocolRaw: async (data) => { got.push(Buffer.from(data)); return new Uint8Array([got.length]); } };
  return { db: oneMessageAtATime(db), got };
};

test('a message that comes in parts reaches PGlite whole, once the last part is in', async () => {
  const { db, got } = fake();
  const big = msg('Q', Buffer.alloc(70_000, 'x'));
  const a = await db.execProtocolRaw(new Uint8Array(big.subarray(0, 65_536)));
  assert.equal(a.length, 0, 'nothing to answer yet');
  assert.equal(got.length, 0, 'the first part is kept, not handed on');
  await db.execProtocolRaw(new Uint8Array(big.subarray(65_536)));
  assert.equal(got.length, 1);
  assert.ok(got[0].equals(big));
});

test('several messages in one read go one at a time, and a part after them waits for the rest', async () => {
  const { db, got } = fake();
  const one = msg('P', 'select 1');
  const two = msg('S', '');
  const three = msg('Q', 'select 2');
  const r = await db.execProtocolRaw(new Uint8Array(Buffer.concat([one, two, three.subarray(0, 3)])));
  assert.deepEqual([...r], [1, 2], 'both answers, in order');
  assert.ok(got[0].equals(one) && got[1].equals(two));
  await db.execProtocolRaw(new Uint8Array(three.subarray(3)));
  assert.ok(got[2].equals(three));
});

test('a new connection’s first message (no type byte) passes as it came, and drops a part an earlier one left', async () => {
  const { db, got } = fake();
  await db.execProtocolRaw(new Uint8Array(msg('Q', 'select 3').subarray(0, 4)));
  const startup = Buffer.alloc(8 + 9);
  startup.writeInt32BE(startup.length, 0);
  startup.writeInt32BE(196608, 4);
  startup.write('user\0pg\0\0', 8, 'latin1');
  await db.execProtocolRaw(new Uint8Array(startup));
  assert.equal(got.length, 1);
  assert.ok(got[0].equals(startup));
  const q = msg('Q', 'select 4');
  await db.execProtocolRaw(new Uint8Array(q));
  assert.ok(got[1].equals(q), 'the old part is gone');
});

test('over PGlite’s server: a parameter of 200 KB and a sweep-sized update go through', async () => {
  const { default: pg } = await import('pg');
  const s = await startPgliteServer({ port: 0 });
  const c = new pg.Client({ connectionString: s.url });
  try {
    await c.connect();
    const r = await c.query('select length($1::text) as n', ['y'.repeat(200_000)]);
    assert.equal(r.rows[0].n, 200_000);
    await c.query('create table t (id int primary key, v text)');
    await c.query('insert into t select i, null from generate_series(1, 2000) i');
    const ids = Array.from({ length: 2000 }, (_, i) => i + 1);
    const u = await c.query('update t set v = x.v from unnest($1::int[], $2::text[]) as x(id, v) where t.id = x.id',
      [ids, ids.map((i) => `${i}|10388 134 st|bsmt|suite|1|10388 134 St Bsmt`)]);
    assert.equal(u.rowCount, 2000);
    assert.equal((await c.query('select 1 as one')).rows[0].one, 1, 'and it still answers after');
  } finally {
    await c.end().catch(() => {});
    await s.stop();
  }
});

// npm run test:pg starts a throwaway Postgres (pg_ctl start: it outlives the
// node process) for the files that need two connections. A run that fails
// partway — here, PGlite won't start for the file before the one that needs
// it — must still stop that server and remove its folder, or the next run
// on the same PG_THROWAWAY_PORT can't start its own and those tests skip.
// Runs under test:pg (DATABASE_URL set, as in CI), on a machine with a
// Postgres to start.
const throwawayCan = !!process.env.DATABASE_URL && !!findPgBin();
test('test:pg stops its throwaway Postgres and removes its folder when a run fails partway', {
  skip: throwawayCan ? false : 'runs under npm run test:pg on a machine with a Postgres (PG_BIN, the PATH or /usr/lib/postgresql)',
  timeout: 120_000,
}, async () => {
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  const tmp = mkdtempSync(join(tmpdir(), 'base-test-pg-leak-'));
  chmodSync(tmp, 0o755); // run as root, the server runs as postgres and needs to reach its folder
  const port = 57400 + Math.floor(Math.random() * 500);
  // PGlite made to fail to start, so the run throws in its file loop.
  const hooks = join(tmp, 'hooks.mjs');
  writeFileSync(hooks, `export async function resolve(spec, ctx, next) {
  if (spec === '@electric-sql/pglite') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const PGlite = { create: async () => { throw new Error("PGlite made to fail") } };') };
  return next(spec, ctx);
}\n`);
  const register = join(tmp, 'register.mjs');
  writeFileSync(register, `import { register } from 'node:module';\nregister(${JSON.stringify(pathToFileURL(hooks).href)});\n`);
  const left = () => readdirSync(tmp).filter((n) => n.startsWith('base-throwaway-pg-'));
  try {
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(register).href, 'scripts/test-pg.mjs',
      'server/test/no-such-file.test.js', 'server/test/doors-held.test.js'], {
      cwd: repo, encoding: 'utf8', timeout: 100_000,
      env: { ...process.env, TMPDIR: tmp, PG_THROWAWAY_PORT: String(port) },
    });
    assert.match(r.stdout, new RegExp(`on a throwaway Postgres \\(.*port ${port}\\)`), `the throwaway Postgres started:\n${r.stdout}${r.stderr}`);
    assert.notEqual(r.status, 0, 'the run fails');
    assert.match(r.stderr, /PGlite made to fail/);
    assert.deepEqual(left(), [], 'its folder is gone');
    const refused = await new Promise((done) => {
      const s = connect({ host: '127.0.0.1', port });
      s.on('connect', () => { s.destroy(); done(false); });
      s.on('error', () => done(true));
    });
    assert.ok(refused, `nothing listens on port ${port} any more`);
  } finally {
    // A server the run left behind is stopped here, so a failing run of this test leaves nothing either.
    const bin = findPgBin();
    for (const d of left()) {
      const args = ['-D', join(tmp, d, 'data'), '-m', 'immediate', '-w', 'stop'];
      if (process.getuid?.() === 0) spawnSync('runuser', ['-u', 'postgres', '--', join(bin, 'pg_ctl'), ...args]);
      else spawnSync(join(bin, 'pg_ctl'), args);
    }
    rmSync(tmp, { recursive: true, force: true });
  }
});
