// The browser suites, run the same way by a person and by CI
// (scripts/e2e-suites.mjs, VISION-PIPELINE W1 item 2; GATE.md 3.4):
//   · one table names every e2e-*.mjs, the servers each needs, their ports
//     and settings, and the table agrees with what each suite reads;
//   · no suite names a browser path or loads Playwright itself: they all
//     launch through scripts/e2e-browser.mjs;
//   · no port is one Chromium refuses to load (6000, 4190, …);
//   · the runner names a failing suite and its FAIL lines at the end, stops
//     a suite that runs too long, and takes its servers down with it;
//   · ci.yml keeps `base-win` (Promote reads its check run) and adds
//     `browser-smoke`; browser-full.yml runs nightly on main, writes the
//     commit status `browser-full` on the commit it checked out, and opens
//     one issue when it fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { SUITES, SMOKE, SMOKE_LATER, unsafePort, planPorts, shard, pick, runSuites } from '../../scripts/e2e-suites.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const onDisk = readdirSync(ROOT).filter((f) => /^e2e.*\.mjs$/.test(f)).sort();
const filesInTable = [...new Set(SUITES.map((s) => s.file))].sort();

test('the table names every browser suite on disk, and only those (or ones a lane is bringing)', () => {
  for (const f of onDisk) assert.ok(filesInTable.includes(f), `${f} is not in scripts/e2e-suites.mjs`);
  for (const s of SUITES) {
    if (!existsSync(join(ROOT, s.file))) assert.ok(s.pending, `${s.id}: ${s.file} is not on disk (mark it pending: '<lane>' if a lane is bringing it)`);
    else assert.ok(!s.pending, `${s.file} is here now: take pending off ${s.id}, or the nightly run leaves it out`);
  }
  const ids = SUITES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'every id once');
  for (const s of SUITES) {
    assert.match(s.id, /^e2e[\w-]*(:[\w-]+)?$/, s.id);
    assert.equal(s.id.split(':')[0], s.file.replace(/\.mjs$/, ''), `${s.id} is ${s.file}`);
    assert.ok(['smoke', 'full'].includes(s.tier), `${s.id}: tier`);
    assert.ok(['self', 'server', 'none'].includes(s.starts), `${s.id}: starts`);
  }
});

test('no suite names a browser path or loads Playwright itself: one launcher', () => {
  for (const f of onDisk) {
    const src = read(f);
    assert.ok(!src.includes('/opt/pw-browsers'), `${f} names a browser path`);
    assert.ok(!/from 'playwright(-core)?'|require\('playwright(-core)?'\)|import\('playwright(-core)?'\)/.test(src), `${f} loads Playwright itself`);
    assert.ok(!/\b(chromium|webkit|firefox)\.launch\(/.test(src), `${f} launches a browser itself`);
    assert.ok(src.includes("from './scripts/e2e-browser.mjs'"), `${f} uses scripts/e2e-browser.mjs`);
  }
  const launcher = read('scripts/e2e-browser.mjs');
  assert.match(launcher, /import\('playwright-core'\)/, 'the pinned devDependency first');
  assert.match(launcher, /\/opt\/node-tools\/node_modules\/playwright-core/, 'then the local install');
});

test('playwright-core is a pinned devDependency, the same version in the lock file', () => {
  const pkg = JSON.parse(read('package.json'));
  const v = pkg.devDependencies?.['playwright-core'];
  assert.match(String(v), /^\d+\.\d+\.\d+$/, 'an exact version, no ^ or ~');
  assert.ok(!pkg.dependencies?.['playwright-core'], 'never a runtime dependency (Render installs with --omit=dev)');
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages['node_modules/playwright-core']?.version, v);
  assert.equal(lock.packages['node_modules/playwright-core']?.dev, true);
});

test('Chromium-refused ports: known ones are refused, and no port in the table is one', () => {
  for (const p of [1, 22, 25, 4190, 5060, 6000, 6566, 6665, 6669, 6679, 6697, 10080]) assert.equal(unsafePort(p), true, String(p));
  for (const p of [3200, 4102, 5410, 6620, 6639, 6664, 6670]) assert.equal(unsafePort(p), false, String(p));
  for (const s of SUITES) {
    for (const p of planPorts(s).all) assert.equal(unsafePort(p), false, `${s.id} uses :${p}, which Chromium refuses`);
  }
});

test('each entry agrees with its suite: the ports it reads, the settings it takes, the servers its header starts', () => {
  for (const s of SUITES.filter((x) => existsSync(join(ROOT, x.file)))) {
    const src = read(s.file);
    const reads = (k) => new RegExp(`process\\.env\\.${k}\\b|\\b${k}\\b`).test(src);
    if (s.starts === 'self' && s.port) {
      assert.ok(new RegExp(`process\\.env\\.${s.port.env}\\b`).test(src), `${s.id} reads ${s.port.env}`);
      assert.ok(src.includes(String(s.port.from)), `${s.id}: its usual port ${s.port.from} is in the suite`);
    }
    if (s.starts === 'self' && s.fixed) for (const p of s.fixed) assert.ok(src.includes(String(p)), `${s.id}: fixed :${p} is in the suite`);
    if (s.starts === 'server') {
      assert.ok(s.servers?.length, `${s.id}: its servers`);
      for (const sv of s.servers) {
        assert.ok(new RegExp(`process\\.env\\.${sv.as}\\b`).test(src), `${s.id} reads ${sv.as}`);
        assert.ok(src.includes(String(sv.port)), `${s.id}: the server's usual port ${sv.port} is in its header`);
        for (const k of Object.keys(sv.env || {})) assert.ok(reads(k), `${s.id}: the server setting ${k} is in its header`);
      }
    }
    for (const k of Object.keys(s.env || {})) assert.ok(new RegExp(`process\\.env\\.${k}\\b`).test(src), `${s.id} reads ${k}`);
    for (const k of Object.keys(s.ports || {})) assert.ok(new RegExp(`process\\.env\\.${k}\\b`).test(src), `${s.id} reads ${k}`);
  }
});

test('the modes humans had to remember are in the table: BASE_PATH, jobs every second, BIG=1, the website hosts', () => {
  const serverEnv = (k, v) => SUITES.some((s) => s.servers?.some((sv) => sv.env?.[k] === v) || s.env?.[k] === v);
  assert.ok(serverEnv('BASE_PATH', '/imaginesurrey'), 'a server under BASE_PATH');
  assert.ok(serverEnv('BASE_JOBS_EVERY_MS', '1000'), 'jobs every second (engagement, ladders)');
  assert.ok(SUITES.some((s) => s.id === 'e2e-units:big' && s.env.BIG === '1'), 'e2e-units with BIG=1');
  assert.ok(SUITES.some((s) => s.id === 'e2e-site-server:hosts' && s.servers[0].env.SITE_HOSTS === '127.0.0.1'), 'SITE_HOSTS');
  assert.ok(SUITES.some((s) => s.id === 'e2e-site-server:domain' && s.servers[0].env.BASE_SITE_DOMAIN === 'campaign.example' && s.env.DOMAIN === 'campaign.example'), 'BASE_SITE_DOMAIN');
  assert.ok(SUITES.some((s) => s.id === 'e2e-highrise' && s.servers.map((x) => x.as).join() === 'BASE,BUSY'), 'two servers');
});

test('the smoke set: the core suites named in VISION-PIPELINE W1, and the planned ones once they exist', () => {
  for (const id of ['e2e-core', 'e2e-offline', 'e2e-maplive', 'e2e-home', 'e2e-units', 'e2e-consent', 'e2e-site-render', 'e2e-ops']) {
    assert.ok(SMOKE.includes(id), `${id} is in browser-smoke`);
  }
  for (const id of SMOKE_LATER) {
    if (existsSync(join(ROOT, `${id}.mjs`))) assert.ok(SMOKE.includes(id), `${id} exists now: add it to browser-smoke (GATE.md 3.4)`);
  }
  assert.deepEqual(SMOKE, SUITES.filter((s) => s.tier === 'smoke' && !s.pending).map((s) => s.id));
});

test('planPorts: the usual ports, or moved into a range; fixed ones refused outside it', () => {
  const core = SUITES.find((s) => s.id === 'e2e-core');
  assert.deepEqual(planPorts(core).env, { PORT: '4103' });
  assert.deepEqual(planPorts(core, { from: 6620, to: 6639 }).env, { PORT: '6620' });
  const consent = SUITES.find((s) => s.id === 'e2e-consent');
  assert.deepEqual(planPorts(consent, { from: 6620, to: 6639 }).all, [6620, 6621, 6622]);
  const hr = SUITES.find((s) => s.id === 'e2e-highrise');
  const p = planPorts(hr, { from: 6630, to: 6639 });
  assert.deepEqual(p.servers.map((x) => x.port), [6630, 6631]);
  assert.equal(p.env.BASE, 'http://127.0.0.1:6630');
  assert.equal(p.env.BUSY, 'http://127.0.0.1:6631');
  const ops = SUITES.find((s) => s.id === 'e2e-ops');
  assert.throws(() => planPorts(ops, { from: 6620, to: 6639 }), /fixed ports 5600/);
  assert.equal(planPorts(ops).all[0], 5600);
  assert.throws(() => planPorts(consent, { from: 6620, to: 6621 }), /needs 3 ports/);
  assert.throws(() => planPorts(core, { from: 6000, to: 6010 }), /:6000, which Chromium refuses/);
});

test('shard splits a list into n parts that cover it once', () => {
  const ids = SUITES.map((s) => s.id);
  const parts = [1, 2, 3, 4].map((i) => shard(ids, i, 4));
  assert.deepEqual(parts.flat().sort(), [...ids].sort());
  for (const p of parts) assert.ok(p.length > 0);
  assert.throws(() => shard(ids, 0, 4));
  assert.throws(() => shard(ids, 5, 4));
});

test('pick: by tier, by id, by file name, and refuses a name it does not know', () => {
  assert.deepEqual(pick({ tier: 'smoke' }).map((s) => s.id), SMOKE);
  assert.deepEqual(pick({ names: ['e2e-units'] }).map((s) => s.id), ['e2e-units', 'e2e-units:big']);
  assert.deepEqual(pick({ names: ['e2e-units:big'] }).map((s) => s.id), ['e2e-units:big']);
  assert.deepEqual(pick({ names: ['e2e-core.mjs'] }).map((s) => s.id), ['e2e-core']);
  assert.throws(() => pick({ names: ['e2e-nope'] }), /e2e-nope/);
  assert.equal(pick({ tier: 'full' }).length, SUITES.filter((s) => !s.pending).length);
});

test('the runner: a pass, a failure named with its FAIL lines at the end, a suite stopped for time with its server', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  writeFileSync(join(dir, 'e2e-good.mjs'), "console.log('PASS  one'); console.log('port', process.env.PORT, 'shots', process.env.SHOTS);\n");
  writeFileSync(join(dir, 'e2e-bad.mjs'), "console.log('PASS  one'); console.log('FAIL  the second thing — why'); process.exit(1);\n");
  // A suite that starts a server of its own and never ends: the runner stops
  // both (the server is in the suite's process group).
  writeFileSync(join(dir, 'e2e-slow.mjs'), [
    "import { spawn } from 'node:child_process';",
    "const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    "console.log('kid', kid.pid);",
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  const table = [
    { id: 'e2e-good', file: 'e2e-good.mjs', tier: 'full', starts: 'self', port: { env: 'PORT', from: 4103, uses: [0] } },
    { id: 'e2e-bad', file: 'e2e-bad.mjs', tier: 'full', starts: 'none' },
    { id: 'e2e-slow', file: 'e2e-slow.mjs', tier: 'full', starts: 'none', minutes: 0.1 }, // 6 s: time to start on a busy machine
  ];
  const lines = [];
  const res = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: (l) => lines.push(l), quiet: true, needBuild: false });
  const out = lines.join('\n');
  assert.deepEqual(res.map((r) => [r.id, r.ok]), [['e2e-good', true], ['e2e-bad', false], ['e2e-slow', false]]);
  assert.match(readFileSync(join(dir, 'shots', 'e2e-good', 'log.txt'), 'utf8'), /port 4103 shots .*e2e-good/);
  const tail = out.slice(out.lastIndexOf('Browser suites:'));
  assert.match(tail, /2 failed/);
  assert.match(tail, /FAIL e2e-bad/);
  assert.match(tail, /FAIL  the second thing — why/);
  assert.match(tail, /FAIL e2e-slow .*stopped after/);
  const kid = Number(/kid (\d+)/.exec(readFileSync(join(dir, 'shots', 'e2e-slow', 'log.txt'), 'utf8'))[1]);
  await new Promise((r) => setTimeout(r, 300));
  // Gone, or a zombie its new parent has not reaped yet (a container's init).
  const alive = (() => {
    try { process.kill(kid, 0); } catch { return false; }
    try { return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${kid}/stat`, 'utf8')); } catch { return true; }
  })();
  assert.equal(alive, false, 'the suite\'s own server went with it');
});

// ── The workflows (text pins: the repository has no YAML parser) ──
const job = (yml, name) => {
  const at = yml.search(new RegExp(`^  ${name}:\\s*$`, 'm'));
  assert.ok(at >= 0, `job ${name}`);
  const rest = yml.slice(at + 1);
  const next = rest.search(/^  ([\w-]+:\s*$|#)/m);
  return next < 0 ? yml.slice(at) : yml.slice(at, at + 1 + next);
};

test('ci.yml: base-win unchanged (Promote reads its check run), browser-smoke on every pull request and push', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^on:\n  push:\n    branches: \[main, production\]\n  pull_request:\n/m);
  const base = job(ci, 'base-win');
  for (const step of ['npm test', 'npm run test:pg', 'npm run test:platform', 'npm run build', 'npm run test:bundle']) assert.ok(base.includes(`run: ${step}\n`), `base-win runs ${step}`);
  assert.ok(!/browser|playwright/i.test(base), 'base-win stays as it was');
  const smoke = job(ci, 'browser-smoke');
  assert.match(smoke, /^    name: browser-smoke$/m, 'its check run is named browser-smoke (GATE G-SMOKE)');
  assert.ok(!/continue-on-error/.test(smoke));
  assert.match(smoke, /timeout-minutes: (\d+)/);
  assert.match(smoke, /fetch-depth: 0/, 'e2e-offline builds the older app from git');
  assert.match(smoke, /run: npm ci\n/);
  assert.match(smoke, /run: npm run build\n/);
  assert.match(smoke, /playwright-core install --with-deps chromium webkit/);
  assert.match(smoke, /run: node scripts\/e2e-suites\.mjs run --tier smoke\n/);
  assert.match(smoke, /if: failure\(\)\n\s+uses: actions\/upload-artifact@v4/);
  assert.ok(!/secrets\./.test(smoke), 'no secrets in a job that runs on pull requests');
});

test('browser-full.yml: nightly on main and by hand with a commit; a status on that commit; one issue when red', () => {
  const y = read('.github/workflows/browser-full.yml');
  assert.match(y, /^  schedule:\n    - cron: '[\d*/ ,-]+'/m);
  assert.match(y, /^  workflow_dispatch:\n    inputs:\n      sha:/m);
  assert.match(y, /^      dry_run:/m);
  assert.match(y, /^  pull_request:\n    paths:/m, 'a pull request that changes it runs it as a dry run');
  assert.match(y, /^permissions:\n  contents: read\n\n/m, 'the suites run with a read-only token');
  const suites = job(y, 'suites');
  assert.match(suites, /shard: \[1, 2, 3, 4, 5, 6\]/);
  assert.match(suites, /timeout-minutes: (\d+)/);
  assert.ok(Number(/timeout-minutes: (\d+)/.exec(suites)[1]) <= 60, 'a shard ends within 60 minutes (a 1-hour soak is not held up)');
  assert.match(suites, /ref: \$\{\{ needs\.commit\.outputs\.sha \}\}/, 'every part tests the one commit');
  assert.match(suites, /fail-fast: false/);
  assert.match(suites, /node scripts\/e2e-suites\.mjs run --tier full --shard \$\{\{ matrix\.shard \}\}\/6/);
  assert.match(suites, /playwright-core install --with-deps chromium webkit/);
  assert.match(suites, /if: failure\(\)\n\s+uses: actions\/upload-artifact@v4/);
  const status = job(y, 'status');
  assert.match(status, /if: always\(\) && needs\.commit\.outputs\.sha != '' && github\.event_name != 'pull_request' && inputs\.dry_run != true/);
  assert.match(status, /permissions:\n      statuses: write\n      issues: write\n/, 'only this job writes');
  assert.match(status, /createCommitStatus/);
  assert.match(status, /context: 'browser-full'/);
  assert.match(status, /sha: process\.env\.SHA/);
  assert.match(status, /SHA: \$\{\{ needs\.commit\.outputs\.sha \}\}/, 'the commit it checked out, not main\'s tip');
  assert.match(status, /labels: 'browser-full'/);
  assert.match(status, /listForRepo/, 'adds to the open issue instead of opening another');
  const commit = job(y, 'commit');
  assert.match(commit, /ref: \$\{\{ inputs\.sha \|\| github\.sha \}\}/);
  assert.match(commit, /git rev-parse HEAD/);
});
