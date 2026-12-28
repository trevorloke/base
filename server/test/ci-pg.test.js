// Which CI runs take the Postgres suite (scripts/ci-pg.mjs). Every push and
// every run by hand takes it, so the base-win check on each commit Promote
// can release is the whole one. A pull request takes it unless every file it
// changes is writing, the front end, a page or a browser suite; or when it
// carries the label, or the variable says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide, LABEL, SKIP_DIRS } from '../../scripts/ci-pg.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('a push, a run by hand and a scheduled run always take the Postgres suite', () => {
  for (const event of ['push', 'workflow_dispatch', 'schedule', '']) {
    assert.equal(decide({ event, files: ['README.md'] }).run, true, event);
  }
});

test('a pull request that changes only pages, the front end, browser suites or writing skips it, and says how to ask for it', () => {
  const d = decide({ event: 'pull_request', files: ['apps/front/index.html', 'web/src/app.css', 'web/src/pages/People.jsx',
    'e2e-events.mjs', 'docs/RELEASE-CHECKLIST.md', 'README.md', 'server/README.md', '.github/workflows/browser-full.yml'] });
  assert.equal(d.run, false);
  assert.match(d.why, new RegExp(LABEL));
});

test('a pull request runs it when it changes any server code or test, shared code, a script, the dependencies or the workflow', () => {
  for (const file of ['server/db/client.js', 'server/db/schema.js', 'server/lib/tzsql.js', 'server/lib/jobs.js', 'server/lib/events.js',
    'server/routes/demo.js', 'server/demo/make.js', 'server/ext/site/public.js', 'server/index.js', 'server/test/events.test.js',
    'shared/dayparts.js', 'apps/platform/server.mjs', 'samples/surrey-import-test.csv', 'scripts/test-pg.mjs', 'scripts/pg-server.mjs',
    'scripts/ci-pg.mjs', 'package.json', 'package-lock.json', '.github/workflows/ci.yml', 'Dockerfile', 'some-new-top-level-file.js']) {
    assert.equal(decide({ event: 'pull_request', files: ['README.md', file] }).run, true, file);
  }
  // A folder rule is a folder, not a prefix of a name.
  assert.equal(decide({ event: 'pull_request', files: ['webby/x.js'] }).run, true);
  assert.equal(decide({ event: 'pull_request', files: ['e2e-x.mjs.bak'] }).run, true);
  // A pull request with no changed files has nothing for it to check.
  assert.equal(decide({ event: 'pull_request', files: [] }).run, false);
});

// Every tracked file that runs SQL, or that the server suite loads, must make
// a pull request run the Postgres suite. This walks the repository rather than
// trusting the list, so a new folder of database code cannot slip past.
const SQL = /\b(db|tx|client|pool|conn)\s*\.\s*(prepare|exec|query|all|get|run)\s*\(|\.prepare\s*\(/;
const tracked = () => execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

test('every file that runs SQL and is not a browser suite makes a pull request run it', () => {
  const missed = [];
  for (const f of tracked()) {
    if (!/\.(c|m)?(j|t)sx?$/.test(f) || f.includes('node_modules/')) continue;
    if (/^e2e[^/]*\.mjs$/.test(f)) continue; // browser suites: run by the browser jobs, never by npm run test:pg
    if (f.startsWith('apps/web/')) continue; // its own app, its own database layer and tests; not in the server suite
    if (f.startsWith('apps/signup-worker/')) continue; // the sign-up service: Cloudflare's own database, its own test in ci.yml; never Postgres
    let text;
    try { text = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
    if (SQL.test(text) && !decide({ event: 'pull_request', files: [f] }).run) missed.push(f);
  }
  assert.deepEqual(missed, []);
});

test('every file under server/, shared/ and scripts/ that is not writing makes a pull request run it', () => {
  const missed = tracked().filter((f) => /^(server|shared|scripts)\//.test(f) && !f.endsWith('.md'))
    .filter((f) => !decide({ event: 'pull_request', files: [f] }).run);
  assert.deepEqual(missed, []);
});

test('a pull request runs it with the label, or with CI_PG_ON_PRS=1, and when its files cannot be listed', () => {
  assert.equal(decide({ event: 'pull_request', labels: [LABEL], files: [] }).run, true);
  assert.equal(decide({ event: 'pull_request', labels: ['other'], files: ['README.md'] }).run, false);
  assert.equal(decide({ event: 'pull_request', onPrs: '1', files: [] }).run, true);
  assert.equal(decide({ event: 'pull_request', onPrs: '0', files: ['README.md'] }).run, false);
  assert.equal(decide({ event: 'pull_request', files: null }).run, true);
});

test('every folder it may skip is there', () => {
  for (const p of SKIP_DIRS) assert.ok(existsSync(join(ROOT, p)), p);
});

test('ci.yml: base-win decides with the script and runs test:pg only on its word; the gate check keeps its name', () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const job = ci.slice(ci.indexOf('\n  base-win:'), ci.indexOf('\n  browser-smoke:'));
  assert.match(job, /fetch-depth: 2/);
  assert.match(job, /id: pg\n\s+env:\n\s+CI_PG_ON_PRS: \$\{\{ vars\.CI_PG_ON_PRS \}\}\n\s+run: node scripts\/ci-pg\.mjs\n/);
  // …several files at a time (scripts/test-pg.mjs), still only on the script's word.
  assert.match(job, /if: steps\.pg\.outputs\.run == 'true'\n\s+env:\n\s+TEST_PG_JOBS: auto\n\s+run: npm run test:pg\n/);
  assert.equal(job.match(/npm run test:pg/g).length, 1, 'test:pg is in base-win once');
  // The other steps keep running on every pull request.
  for (const step of ['npm test', 'npm run test:platform', 'npm run build', 'npm run test:bundle']) {
    assert.ok(job.includes(`run: ${step}\n`), step);
  }
  assert.match(ci, /\n {2}push:\n {4}branches: \[main, production\]\n/);
  assert.match(ci, /\n {2}workflow_dispatch:\n/);
  const gate = JSON.parse(readFileSync(join(ROOT, 'release-gate.json'), 'utf8'));
  assert.equal(gate.ciCheck, 'base-win');
  assert.ok(gate.require.includes('ci'), 'Promote still requires the base-win check');
});

test('run as Actions runs it: a pull request with only a page changed writes run=false, a push writes run=true', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-pg-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
    git('init', '-q');
    git('-c', 'user.email=t@example.org', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base');
    mkdirSync(join(dir, 'web'));
    writeFileSync(join(dir, 'web/page.html'), 'x');
    git('add', '.');
    git('-c', 'user.email=t@example.org', '-c', 'user.name=t', 'commit', '-q', '-m', 'change');
    const ev = join(dir, 'event.json');
    writeFileSync(ev, JSON.stringify({ pull_request: { labels: [{ name: 'docs' }] } }));
    const run = (event) => {
      const out = join(dir, `out-${event}`);
      writeFileSync(out, '');
      const log = execFileSync(process.execPath, [join(ROOT, 'scripts/ci-pg.mjs')], {
        cwd: dir, encoding: 'utf8',
        env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: ev, GITHUB_OUTPUT: out },
      });
      return { log, out: readFileSync(out, 'utf8') };
    };
    const pr = run('pull_request');
    assert.equal(pr.out, 'run=false\n');
    assert.match(pr.log, /skipped/);
    assert.equal(run('push').out, 'run=true\n');
    writeFileSync(ev, JSON.stringify({ pull_request: { labels: [{ name: LABEL }] } }));
    assert.equal(run('pull_request').out, 'run=true\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('run as Actions: a pull request that moves a server file into docs/ runs it (the old path counts too)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-pg-mv-'));
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.email=t@example.org', '-c', 'user.name=t', ...a], { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    mkdirSync(join(dir, 'server/ext/foo'), { recursive: true });
    writeFileSync(join(dir, 'server/ext/foo/index.js'), 'export const sql = "create table foo (id integer primary key, name text)";\n');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'pr');
    mkdirSync(join(dir, 'docs'));
    git('mv', 'server/ext/foo', 'docs/foo');
    git('commit', '-q', '-m', 'move');
    git('checkout', '-q', 'main');
    // Built like the merge commit actions/checkout checks out for a pull request.
    git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
    const out = join(dir, 'out');
    writeFileSync(out, '');
    execFileSync(process.execPath, [join(ROOT, 'scripts/ci-pg.mjs')], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'pull_request', GITHUB_OUTPUT: out },
    });
    assert.equal(readFileSync(out, 'utf8'), 'run=true\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
