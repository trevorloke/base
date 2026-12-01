// Database servers for the tests and speed checks, on this machine only.
//
// A throwaway Postgres server for the checks PGlite can't make: PGlite has
// one backend, so two transactions at once (one holding rows while another
// skips them) need a real server. This starts one from the Postgres found
// on this machine, in a new folder under the system's temp folder, on
// 127.0.0.1 only, with trust sign-in, and removes the folder when stopped.
// Nothing outside this machine is touched, and no other server is used.
//
//   const pg = await startThrowawayPostgres();   // null: none on this machine
//   pg.url('some_db')  → postgres://postgres@127.0.0.1:<port>/some_db
//   await pg.createDb('some_db'); …; await pg.stop();
//
// Where its programs are: PG_BIN (a folder with initdb and pg_ctl), else
// the PATH, else the usual install folders (Debian/Ubuntu, Homebrew,
// the source build's). Postgres refuses to run as root; run as root (a
// container), the server runs as the "postgres" user when there is one.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, chownSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, userInfo } from 'node:os';

const has = (dir) => dir && existsSync(join(dir, 'initdb')) && existsSync(join(dir, 'pg_ctl'));
const listed = (root, sub) => {
  try {
    return readdirSync(root).filter((v) => /^\d+/.test(v)).sort((a, b) => parseFloat(b) - parseFloat(a)).map((v) => join(root, v, sub));
  } catch { return []; }
};
export const findPgBin = (env = process.env) => {
  const tries = [
    env.PG_BIN,
    ...String(env.PATH || '').split(':'),
    ...listed('/usr/lib/postgresql', 'bin'),
    '/usr/local/pgsql/bin',
    '/opt/homebrew/bin', '/usr/local/bin',
  ];
  return tries.find(has) || null;
};

// Runs as root → as postgres (Postgres won't start as root).
const asUser = () => {
  if (typeof process.getuid !== 'function' || process.getuid() !== 0) return null;
  const r = spawnSync('id', ['-u', 'postgres'], { encoding: 'utf8' });
  if (r.status !== 0) return undefined;
  return { uid: Number(r.stdout.trim()), gid: Number(spawnSync('id', ['-g', 'postgres'], { encoding: 'utf8' }).stdout.trim()) };
};

// The hosted databases are en_US.UTF-8; the nearest this machine has (C
// alone lower-cases no accented letter).
const pickLocale = () => {
  const r = spawnSync('locale', ['-a'], { encoding: 'utf8' });
  const have = new Set(String(r.stdout || '').split('\n').map((l) => l.trim().toLowerCase().replace('utf-8', 'utf8')));
  return ['en_US.UTF-8', 'C.UTF-8'].find((l) => have.has(l.toLowerCase().replace('utf-8', 'utf8'))) || 'C';
};

const run = (bin, args, user) => {
  const r = user
    ? spawnSync('runuser', ['-u', 'postgres', '--', bin, ...args], { encoding: 'utf8' })
    : spawnSync(bin, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${bin} ${args.join(' ')}: ${(r.stderr || r.stdout || r.error?.message || '').trim()}`);
  return r.stdout;
};

// → { port, url(db), createDb(name), stop() }, or null when this machine has
// no Postgres server to start (the caller says what that leaves out).
export const startThrowawayPostgres = async ({ port } = {}) => {
  const bin = findPgBin();
  if (!bin) return null;
  const user = asUser();
  if (user === undefined) return null; // root with no postgres user: nobody it may run as
  const dir = mkdtempSync(join(tmpdir(), 'base-throwaway-pg-'));
  if (user) chownSync(dir, user.uid, user.gid);
  const data = join(dir, 'data');
  const P = port || 56500 + Math.floor(Math.random() * 900);
  let started = false;
  const stop = async () => {
    if (started) { try { run(join(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], user); } catch { /* already down */ } }
    started = false;
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    run(join(bin, 'initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', `--locale=${pickLocale()}`, '--no-sync'], user);
    // Postgres's own defaults otherwise (fsync on), so a timing on it is a fair one.
    run(join(bin, 'pg_ctl'), ['-D', data, '-l', join(dir, 'log'), '-w', '-t', '60', '-o',
      `-p ${P} -k ${dir} -c listen_addresses=127.0.0.1 -c max_connections=40`, 'start'], user);
    started = true;
  } catch (e) {
    await stop();
    throw e;
  }
  const url = (db = 'postgres') => `postgres://postgres@127.0.0.1:${P}/${db}`;
  const createDb = async (name) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`not a database name: ${name}`);
    const { default: pg } = await import('pg');
    const c = new pg.Client({ connectionString: url() });
    await c.connect();
    try { await c.query(`create database ${name}`); } finally { await c.end(); }
    return url(name);
  };
  return { port: P, bin, runAs: user ? 'postgres' : userInfo().username, url, createDb, stop };
};

// PGlite's own wire-protocol server (as npm run test:pg runs each file on).
// PGlite mishandles a chunk whose next message starts exactly at byte 16,384
// (it answers the messages before it and drops the rest, so the client
// waits for ever), and it crashes ("RuntimeError: unreachable") when one
// message comes in two parts — any message over 64 KB, which TCP hands
// over in pieces (a sweep's batch of 2,000 door parts is one). The socket
// server hands it whatever TCP delivered; this hands it one whole message
// at a time, as PGlite's own query() does, keeping a part until the rest
// arrives.
const STARTUP = new Set([196608, 80877102, 80877103, 80877104]); // protocol 3.0, cancel, SSL, GSS
export const oneMessageAtATime = (db) => {
  const raw = db.execProtocolRaw.bind(db);
  let part = Buffer.alloc(0);
  db.execProtocolRaw = async (data, opts) => {
    let view = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    // A new connection's first message has no type byte: passed on as it
    // came, and whatever an earlier connection left half sent is dropped.
    if (view.length >= 8 && view.readInt32BE(0) === view.length && STARTUP.has(view.readInt32BE(4))) {
      part = Buffer.alloc(0);
      return raw(data, opts);
    }
    if (part.length) { view = Buffer.concat([part, view]); part = Buffer.alloc(0); }
    const lengths = [];
    let i = 0;
    while (i + 5 <= view.length) {
      const len = view.readInt32BE(i + 1);
      if (len < 4) return raw(new Uint8Array(view), opts); // not a message this understands: as it came
      if (i + 1 + len > view.length) break;
      lengths.push(1 + len);
      i += 1 + len;
    }
    if (i < view.length) part = Buffer.from(view.subarray(i));
    if (!lengths.length) return new Uint8Array(0);
    const out = [];
    let at = 0;
    // Copied at once: each answer is a view PGlite reuses on the next call.
    for (const n of lengths) { out.push(Buffer.from(await raw(new Uint8Array(view.subarray(at, at + n)), opts))); at += n; }
    return new Uint8Array(Buffer.concat(out));
  };
  return db;
};

// PGlite in memory behind its socket server on 127.0.0.1:port (0: any free
// port) → { url, port, stop() }.
export const startPgliteServer = async ({ port = 0 } = {}) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
  const db = oneMessageAtATime(await PGlite.create());
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await server.start();
  return {
    url: `postgres://postgres:postgres@127.0.0.1:${server.port}/postgres`,
    port: server.port,
    stop: async () => { await server.stop(); await db.close(); },
  };
};
