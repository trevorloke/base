// Which CI runs take the Postgres suite (scripts/ci-pg.mjs). Every push and
// every run by hand takes it, so the base-win check on each commit Promote
// can release is the whole one; a pull request takes it only when it touches
// what the suite is about, carries the label, or the variable says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide, LABEL, PG_PATHS } from '../../scripts/ci-pg.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('a push, a run by hand and a scheduled run always take the Postgres suite', () => {
  for (const event of ['push', 'workflow_dispatch', 'schedule', '']) {
    assert.equal(decide({ event, files: ['README.md'] }).run, true, event);
  }
});

test('a pull request that touches nothing of the database skips it, and says how to ask for it', () => {
  const d = decide({ event: 'pull_request', files: ['apps/front/index.html', 'web/src/app.css', 'server/routes/demo.js'] });
  assert.equal(d.run, false);
  assert.match(d.why, new RegExp(LABEL));
});

test('a pull request runs it when it changes the database code, the runner, the dependencies or the workflow', () => {
  for (const file of ['server/db/client.js', 'server/db/schema.js', 'server/lib/tzsql.js', 'scripts/test-pg.mjs', 'scripts/pg-server.mjs',
    'scripts/ci-pg.mjs', 'package.json', 'package-lock.json', '.github/workflows/ci.yml']) {
    assert.equal(decide({ event: 'pull_request', files: ['README.md', file] }).run, true, file);
  }
  // A folder rule is a folder, not a prefix of a name.
  assert.equal(decide({ event: 'pull_request', files: ['server/dbx.js', 'scripts/test-pg.mjs.bak'] }).run, false);
});

test('a pull request runs it with the label, or with CI_PG_ON_PRS=1, and when its files cannot be listed', () => {
  assert.equal(decide({ event: 'pull_request', labels: [LABEL], files: [] }).run, true);
  assert.equal(decide({ event: 'pull_request', labels: ['other'], files: [] }).run, false);
  assert.equal(decide({ event: 'pull_request', onPrs: '1', files: [] }).run, true);
  assert.equal(decide({ event: 'pull_request', onPrs: '0', files: [] }).run, false);
  assert.equal(decide({ event: 'pull_request', files: null }).run, true);
});

test('every path it watches is there', () => {
  for (const p of PG_PATHS) assert.ok(existsSync(join(ROOT, p)), p);
});

test('ci.yml: base-win decides with the script and runs test:pg only on its word; the gate check keeps its name', () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const job = ci.slice(ci.indexOf('\n  base-win:'), ci.indexOf('\n  browser-smoke:'));
  assert.match(job, /fetch-depth: 2/);
  assert.match(job, /id: pg\n\s+env:\n\s+CI_PG_ON_PRS: \$\{\{ vars\.CI_PG_ON_PRS \}\}\n\s+run: node scripts\/ci-pg\.mjs\n/);
  assert.match(job, /if: steps\.pg\.outputs\.run == 'true'\n\s+run: npm run test:pg\n/);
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
    writeFileSync(join(dir, 'page.html'), 'x');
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
