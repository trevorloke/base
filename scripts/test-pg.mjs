// Runs the whole server suite through node-postgres against a real Postgres
// wire-protocol server (PGlite's socket server, scripts/pg-server.mjs),
// proving the DATABASE_URL adapter end to end without a system Postgres
// install.
//   npm run test:pg
//   npm run test:pg -- --twice   (each file twice against one database)
// PGlite has one backend, so a test of two transactions at once can't run
// on it. The files in TWO_AT_ONCE run instead on a throwaway Postgres
// started from the one on this machine (scripts/pg-server.mjs: a new
// folder, 127.0.0.1 only, removed at the end), each in a fresh database of
// its own, with PG_POOL_MAX=4. With no Postgres here they run on PGlite like
// the rest, and their two-connection tests skip and say so.
// PG_THROWAWAY_PORT picks that server's port (default: a random one).
//
// Several files at once: --jobs N or TEST_PG_JOBS=N ('auto': as many as
// the cores here; default 1, as before). PGlite runs inside the process
// that starts it, so one process hosting every file's database does one
// thing at a time however many cores there are. With N > 1 each file gets a
// helper process of its own (this script with --one), which hosts that
// file's PGlite and runs the file against it, and N helpers run side by
// side. Every file still has a fresh database to itself and runs exactly as
// it does alone. A file's output is held and printed whole when it ends, so
// two files' lines never mix.
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { gather, HEADING } from './failing-tests.mjs';
import { startThrowawayPostgres, startPgliteServer } from './pg-server.mjs';

// Each test file gets its own fresh database, as it does under the in-memory
// runner (helpers.freshDb) — files may assume they start from nothing (the
// first-run setup) or that their campaign is the only one (the website).
// Optional arguments name the test files to run (default: all of them).
// --twice runs each file a second time against the same database, so the
// second run finds the first run's campaigns, jobs and markers (an upgrade
// job must leave them alone).
const args = process.argv.slice(2);
const twice = args.includes('--twice');
// An option with a value (--jobs 3, --one file --lists dir), taken out of args.
const take = (name) => {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  return args.splice(at, 2)[1];
};
const jobsSaid = take('--jobs') ?? process.env.TEST_PG_JOBS;
const jobs = String(jobsSaid ?? '').trim() === 'auto'
  ? Math.max(1, cpus().length)
  : (Number.isInteger(Number(jobsSaid)) && Number(jobsSaid) >= 1 ? Math.min(Number(jobsSaid), 16) : 1);
// The helper for one file: --one <file> --lists <folder> --nth <n>.
const one = take('--one');
const listsGiven = take('--lists');
const nthGiven = Number(take('--nth')) || 0;
const named = args.filter((a) => a !== '--twice');
const files = named.length
  ? named
  : readdirSync('server/test').filter((f) => f.endsWith('.test.js')).sort().map((f) => `server/test/${f}`);
const TWO_AT_ONCE = new Set(['server/test/doors-held.test.js', 'server/test/fields-lists.test.js', 'server/test/demo-two-at-once.test.js']);
const twoAtOnce = (file) => TWO_AT_ONCE.has(relative(process.cwd(), resolve(file)));
let real = null;
if (!one && files.some(twoAtOnce)) {
  try {
    real = await startThrowawayPostgres({ port: Number(process.env.PG_THROWAWAY_PORT) || undefined });
  } catch (e) {
    console.error(`test:pg: the throwaway Postgres didn't start (${e.message.split('\n')[0]})`);
  }
  console.log(real
    ? `test:pg: ${[...TWO_AT_ONCE].join(', ')} on a throwaway Postgres (${real.bin}, port ${real.port})`
    : `test:pg: no throwaway Postgres (none on this machine, or it didn't start; PG_BIN names its folder): the two-connection tests in ${[...TWO_AT_ONCE].join(', ')} skip`);
}
const stopReal = async () => { if (real) { const r = real; real = null; await r.stop(); } };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopReal().finally(() => process.exit(130)); });
// Each file's failing tests (scripts/failing-tests.mjs, beside its TAP),
// printed all together at the very end of the run.
const lists = listsGiven || mkdtempSync(join(tmpdir(), 'test-pg-failing-'));
const failing = [];
// The file once (twice with --twice) against one database → its exit code
// and which run it stopped on.
const runFile = async (file, url, poolMax, n = files.indexOf(file)) => {
  let code = 0;
  let run = 0;
  for (; run < (twice ? 2 : 1) && code === 0; run += 1) {
    const list = join(lists, `${n}-${run}.txt`);
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', '--test-reporter-destination=stdout',
      `--test-reporter=${new URL('./failing-tests.mjs', import.meta.url).pathname}`, `--test-reporter-destination=${list}`, file], {
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: url, PG_POOL_MAX: poolMax },
    });
    code = await new Promise((r) => child.on('exit', (c) => r(c ?? 1)));
    if (!one) failing.push(...gather(list, twice ? (run === 1 ? ' (second run)' : ' (first run)') : ''));
  }
  return { code, run };
};
// Helper mode: this file's own PGlite, the file against it, and out. The
// exit code says how it went: 0, or 10 + the run it stopped on (1 or 2).
if (one) {
  const pglite = await startPgliteServer({ port: 0 });
  const { code, run } = await runFile(one, pglite.url, '1', nthGiven);
  await pglite.stop();
  process.exit(code === 0 ? 0 : 10 + run);
}
// A file in a helper of its own, its output held until it ends → what
// runFile answers, with what it wrote (out, and err apart from it). The
// helper starts as this process did (node's own options, such as --import). A helper that died some other way
// (a signal, a crash before the file ran) is a failure of its first run.
const runApart = (file, n) => new Promise((resolveRun) => {
  const child = spawn(process.execPath, [...process.execArgv, new URL(import.meta.url).pathname, ...(twice ? ['--twice'] : []), '--one', file, '--lists', lists, '--nth', String(n)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });
  const out = [];
  const err = [];
  child.stdout.on('data', (d) => out.push(d));
  child.stderr.on('data', (d) => err.push(d));
  child.on('close', (c) => {
    const run = c === 0 ? (twice ? 2 : 1) : c === 12 ? 2 : 1;
    for (let r = 0; r < run; r += 1) failing.push(...gather(join(lists, `${n}-${r}.txt`), twice ? (r === 1 ? ' (second run)' : ' (first run)') : ''));
    resolveRun({ code: c === 0 ? 0 : 1, run, out: Buffer.concat(out), err: Buffer.concat(err) });
  });
});
const note = (file, { code, run }) => {
  if (code === 0) return;
  const which = twice ? (run === 2 ? ' (second run)' : ' (first run)') : '';
  failed += 1; failedFiles.push(file + which); console.error(`✗ ${file} failed over Postgres${which}`);
};
let failed = 0;
const failedFiles = [];
let nth = 0;
// The throwaway server outlives this process (pg_ctl starts it detached):
// stopped, and its folder removed, however the loop ends.
try {
  // Side by side: every file that runs on PGlite, N helpers at a time, in
  // the list's order. The files on the throwaway Postgres follow, one at a
  // time as before (they are the ones about two things happening at once).
  const apart = jobs > 1 ? files.filter((f) => !(real && twoAtOnce(f))) : [];
  if (apart.length) {
    console.log(`test:pg: ${apart.length} files, ${jobs} at a time`);
    let next = 0;
    const worker = async () => {
      while (next < apart.length) {
        const file = apart[next]; next += 1;
        const result = await runApart(file, files.indexOf(file));
        process.stdout.write(result.out);
        if (result.err.length) process.stderr.write(result.err);
        note(file, result);
      }
    };
    await Promise.all(Array.from({ length: Math.min(jobs, apart.length) }, worker));
  }
  for (const file of files) {
    if (apart.includes(file)) continue;
    nth += 1;
    let result;
    if (real && twoAtOnce(file)) {
      result = await runFile(file, await real.createDb(`test_pg_${nth}`), '4');
    } else {
      // Any free port: never one another runner (or a test's own server) holds.
      const pglite = await startPgliteServer({ port: 0 });
      result = await runFile(file, pglite.url, '1');
      await pglite.stop();
    }
    note(file, result);
  }
} finally {
  await stopReal();
}
rmSync(lists, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${files.length} test files failed over Postgres: ${failedFiles.join(', ')}` : `\nAll ${files.length} test files passed over Postgres`);
if (failing.length) console.log(`\n${HEADING} over Postgres (${failing.length}):\n${failing.join('\n')}`);
process.exit(failed ? 1 : 0);
