// The browser suites, run the same way by a person and by CI
// (scripts/e2e-suites.mjs, VISION-PIPELINE W1 item 2; GATE.md 3.4):
//   · one table names every e2e-*.mjs, the servers each needs, their ports
//     and settings, and the table agrees with what each suite reads;
//   · no suite names a browser path or loads Playwright itself: they all
//     launch through scripts/e2e-browser.mjs;
//   · no port is one Chromium refuses to load (6000, 4190, …);
//   · the runner names a failing suite and its FAIL lines at the end, stops
//     a suite that runs too long, and takes its servers down with it;
//   · what a suite needs from the machine (pdftotext, a font, an older
//     commit) is in the table, looked for before the first suite starts,
//     and installed by the workflows;
//   · nothing the runner starts reaches outside this machine: the servers
//     and suites (scripts/e2e-no-outside.mjs) and the browser
//     (scripts/e2e-browser.mjs under E2E_NO_OUTSIDE), whatever proxy the
//     shell names; a suite run by hand is held the same way by the launcher;
//   · the older app the update cases serve is rebuilt when the packages it
//     is built with change, and never left in web/dist by a stopped suite;
//   · ci.yml keeps `base-win` (Promote reads its check run) and adds
//     `browser-smoke`; browser-full.yml runs nightly on main, writes the
//     commit status `browser-full` on the commit it checked out, and opens
//     one issue when it fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, mkdirSync, lstatSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OLD_SETTINGS } from '../../shared/old-names.js';
import { SUITES, SMOKE, SMOKE_LATER, TOOLS, aptFor, missingTools, unsafePort, planPorts, shard, minutesOf, pick, runSuites, parseArgs, byHand } from '../../scripts/e2e-suites.mjs';
import { chromiumArgs } from '../../scripts/e2e-browser.mjs';
import { isThisMachine, heldEnv } from '../../scripts/e2e-no-outside.mjs';
import { olderCommit, olderBuild, olderCache, serveThisBuild } from '../../scripts/e2e-older-build.mjs';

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

// The Chromium the suites run (158, with playwright-core 1.63) answers
// scrollTo, scrollBy, scroll and scrollIntoView with a promise that settles
// once the scroll has finished. An evaluate whose arrow hands that promise
// back makes Playwright wait on it, with no time limit of its own: half a
// second a call on a page that scrolls smoothly. A suite scrolls in a block
// body and returns nothing.
// Held for e2e-front, whose page scrolls smoothly (apps/front: html
// {scroll-behavior:smooth}) and which scrolls it a screen at a time.
// (This promise was first taken for why e2e-front stood still until the
// runner stopped it at 10 minutes, the nightly run of Dec 9, 2026. It was
// not: the suite stood still on later nights too, with no promise handed
// back. The browser itself had stopped drawing the page; see the test after
// the next one.)
const scrollPromiseHandedBack = (src) => src.split('\n')
  .map((line, i) => [i + 1, line])
  .filter(([, line]) => /\.evaluate\(\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>(?!\s*\{)\s*(?:[^;]*?\.)?scroll(?:To|By|IntoView)?\(/.test(line))
  .map(([n, line]) => `${n}: ${line.trim().slice(0, 120)}`);

test('e2e-front hands Playwright no scroll\'s promise to wait on', () => {
  assert.deepEqual(scrollPromiseHandedBack("await page.evaluate((to) => window.scrollTo(0, to), y);\nawait page.evaluate(() => document.querySelector('.x').scrollIntoView({ block: 'end' }));\nawait page.evaluate(() => scrollBy(0, 9));").length, 3, 'the shapes it catches');
  assert.deepEqual(scrollPromiseHandedBack("await page.evaluate((to) => { window.scrollTo({ top: to, behavior: 'instant' }); }, y);\nawait page.evaluate(() => document.documentElement.scrollHeight);\nawait page.evaluate(() => window.scrollY);\nawait page.evaluate(() => CSS.supports('animation-timeline: scroll()'));"), [], 'and the ones it leaves alone');
  assert.deepEqual(scrollPromiseHandedBack(read('e2e-front.mjs')), [], 'e2e-front.mjs returns a scroll from page.evaluate');
});

// And every scroll it makes is instant: on a page that scrolls smoothly, a
// check read straight after a smooth scroll reads the page part-way there,
// and a second scroll (scrollBy after scrollIntoView) starts from wherever
// the first had got to.
test('every scroll e2e-front makes in the page is instant', () => {
  const smooth = read('e2e-front.mjs').split('\n')
    .map((line, i) => [i + 1, line])
    .flatMap(([n, line]) => [...line.matchAll(/\.scroll(?:To|By|IntoView)?\([^;]*/g)]
      .filter((m) => !/^[^;]*?behavior:\s*'instant'/.test(m[0]))
      .map((m) => `${n}: ${m[0].slice(0, 80)}`));
  assert.deepEqual(smooth, [], 'a scroll that leaves its behaviour to the page');
});

// What did stand e2e-front still: now and then the browser stops drawing a
// page that a script is scrolling down, and the page's next scripted scroll
// waits on that for good (e2e-front.mjs, `answered`, says what a trace of it
// showed). It was seen when the page was scrolled a step at a time with a
// pause of about two frames between the steps, whether the pause was a sleep
// or a wait on two frames, and not when a screen was scrolled every frame.
// Two things are held here. A walk down the page is made inside the page, a
// screen every frame of the browser's (`__frame`), never a step at a time
// from the suite; and it is made inside `answered`, which closes a visit
// gone silent and makes it again, so that a browser that stops is a line in
// the log and not ten minutes of nothing.
test('e2e-front walks a page inside the page, a screen every frame, in a visit that is made again if the browser goes silent', () => {
  const src = read('e2e-front.mjs');
  const walks = [...src.matchAll(/for \(let y = 0; y < to; y \+= screen\) \{\n\s*window\.scrollTo\(\{ top: y, behavior: 'instant' \}\);\n\s*await window\.__frame\(\);\n/g)];
  assert.equal(walks.length, 2, 'the two walks: every width in section 1, and reduced motion in section 7');
  assert.doesNotMatch(src, /for \(let y = 0; y < tall;/, 'a walk stepped from the suite, with the browser left idle between the steps');
  assert.match(src, /window\.__frame = \(\) => new Promise\(/, 'the browser\'s own frames, kept in every visit');
  assert.ok(src.indexOf('window.__frame = ') < src.indexOf('page.clock.install()'), 'kept before the suite\'s clock takes the page\'s frames');
  // Each walk is inside a visit made by `answered`, not by `visit` alone.
  for (const m of walks) {
    const before = src.slice(0, m.index);
    const made = Math.max(before.lastIndexOf('await answered('), before.lastIndexOf('await visit('));
    assert.ok(made >= 0 && before.startsWith('await answered(', made), 'a walk in a visit that is not made again');
  }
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
      // The offsets, so --ports moves every server the suite starts, not some:
      // the PORT + n it writes are exactly the table's (besides 0); a suite
      // with no PORT + n names each port it uses (PORT_FROM's at(5411), …).
      const plus = new Set([...src.matchAll(/\bPORT\s*\+\s*(\d+)\b/g)].map((m) => Number(m[1])));
      if (s.port.env === 'PORT' && plus.size) {
        assert.deepEqual([...plus].sort((a, b) => a - b), s.port.uses.filter((o) => o !== 0).sort((a, b) => a - b), `${s.id}: the PORT + n in the suite are the table's uses`);
      } else {
        for (const o of s.port.uses) assert.ok(src.includes(String(s.port.from + o)), `${s.id}: :${s.port.from + o} (offset ${o}) is in the suite`);
      }
    }
    if (s.starts === 'self' && s.fixed) for (const p of s.fixed) assert.ok(src.includes(String(p)), `${s.id}: fixed :${p} is in the suite`);
    if (s.starts === 'server') {
      assert.ok(s.servers?.length, `${s.id}: its servers`);
      for (const sv of s.servers) {
        assert.ok(new RegExp(`process\\.env\\.${sv.as}\\b`).test(src), `${s.id} reads ${sv.as}`);
        assert.ok(src.includes(String(sv.port)), `${s.id}: the server's usual port ${sv.port} is in its header`);
        for (const k of Object.keys(sv.env || {})) assert.ok(reads(k), `${s.id}: the server setting ${k} is in its header`);
      }
      for (const h of s.helpers || []) {
        assert.ok(existsSync(join(ROOT, h.file)), `${s.id}: its helper ${h.file}`);
        assert.ok(new RegExp(`process\\.env\\.${h.as}\\b`).test(src), `${s.id} reads ${h.as}`);
        assert.ok(src.includes(`PORT=${h.port} node ${h.file}`), `${s.id}: its header starts ${h.file} on :${h.port}`);
      }
    }
    for (const k of Object.keys(s.env || {})) assert.ok(new RegExp(`process\\.env\\.${k}\\b`).test(src), `${s.id} reads ${k}`);
    for (const k of Object.keys(s.ports || {})) assert.ok(new RegExp(`process\\.env\\.${k}\\b`).test(src), `${s.id} reads ${k}`);
  }
});

test('WebKit: a suite that launches it says so in the table, and none is in browser-smoke (it installs Chromium only)', () => {
  for (const s of SUITES.filter((x) => existsSync(join(ROOT, x.file)))) {
    const usesWebkit = /\blaunchWebkit\(/.test(read(s.file));
    assert.equal(usesWebkit, !!s.needs?.includes('webkit'), `${s.id}: needs webkit ${usesWebkit ? 'is missing' : 'is wrong'}`);
    if (usesWebkit) assert.notEqual(s.tier, 'smoke', `${s.id} launches WebKit, which browser-smoke does not install`);
  }
});

// A program a suite runs that is not Node: each is a tool in the table, so
// the runner can look for it first and the workflows install it.
const PROGRAMS = { pdftotext: 'pdftotext', 'fc-list': 'cjk-font' };
// (spawnSync('pdftotext', …), execSync(`fc-list …`); never a regular expression's .exec('…').)
const programsIn = (src) => [...new Set([...src.matchAll(/(?<![.\w])(?:spawnSync|execFileSync|execSync|spawn|execFile|exec)\(\s*['"`]([\w.-]+)/g)].map((m) => m[1]))];

test('what a suite needs from the machine is in the table: every program it runs, and the older commit it builds', () => {
  for (const f of onDisk) {
    const src = read(f);
    const entries = SUITES.filter((s) => s.file === f);
    const needs = new Set(entries.flatMap((s) => s.needs || []));
    for (const n of needs) assert.ok(TOOLS[n], `${f}: needs '${n}', which TOOLS does not name`);
    for (const prog of programsIn(src)) {
      assert.ok(PROGRAMS[prog], `${f} runs ${prog}: name the tool it comes from in TOOLS (scripts/e2e-suites.mjs) and in PROGRAMS here, so the workflows install it`);
      assert.ok(needs.has(PROGRAMS[prog]), `${f} runs ${prog}: its entry needs '${PROGRAMS[prog]}'`);
    }
    for (const [prog, tool] of Object.entries(PROGRAMS)) {
      if (needs.has(tool)) assert.ok(programsIn(src).includes(prog), `${f}: needs '${tool}' but never runs ${prog}`);
    }
    // The older app is built in one place (scripts/e2e-older-build.mjs), and a suite that asks for it says it needs git.
    assert.ok(!/git['"`],\s*\[\s*['"`]archive/.test(src), `${f} builds the older app itself: use olderBuild() from scripts/e2e-older-build.mjs`);
    assert.equal(/\bolderBuild\(/.test(src), needs.has('git'), `${f}: needs 'git' exactly when it builds the older app`);
  }
  for (const [n, t] of Object.entries(TOOLS)) {
    assert.ok(t.check === null || typeof t.check === 'function', `${n}: a check, or null when the runner does not look for it`);
    assert.equal(typeof t.how, 'string', `${n}: what to do about it`);
    assert.ok(Array.isArray(t.apt), `${n}: its packages (none is [])`);
    assert.ok(SUITES.some((s) => s.needs?.includes(n)), `${n}: no suite needs it any more, take it out`);
  }
  assert.deepEqual(aptFor(SUITES.filter((s) => s.tier === 'smoke')), ['poppler-utils']);
  assert.deepEqual(aptFor(SUITES), ['fontconfig', 'fonts-noto-cjk', 'poppler-utils']);
});

test('a missing tool is said before the first suite starts, and the suite that needs it fails with how to install it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  writeFileSync(join(dir, 'e2e-good.mjs'), "console.log('PASS  one');\n");
  writeFileSync(join(dir, 'e2e-pdf.mjs'), "console.log('PASS  it ran');\n");
  const table = [
    { id: 'e2e-good', file: 'e2e-good.mjs', tier: 'full', starts: 'none' },
    { id: 'e2e-pdf', file: 'e2e-pdf.mjs', tier: 'full', starts: 'none', needs: ['reader', 'here'] },
  ];
  const tools = {
    reader: { apt: ['reader-utils'], how: 'apt-get install -y reader-utils', check: () => 'reader is not installed' },
    here: { apt: [], how: '', check: () => null },
  };
  assert.deepEqual(missingTools(table, dir, tools), { reader: 'reader is not installed: apt-get install -y reader-utils' });
  assert.deepEqual(missingTools([table[0]], dir, tools), {}, 'only what the chosen suites need is looked for');
  const lines = [];
  const res = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: (l) => lines.push(l), quiet: true, needBuild: false, tools });
  assert.match(lines[0], /^MISSING reader — reader is not installed: apt-get install -y reader-utils\. Needed by e2e-pdf$/, 'the first thing said');
  assert.deepEqual(res.map((r) => [r.id, r.ok]), [['e2e-good', true], ['e2e-pdf', false]]);
  assert.match(res[1].why, /^needs reader — reader is not installed: apt-get install -y reader-utils$/);
  assert.ok(!existsSync(join(dir, 'shots', 'e2e-pdf', 'log.txt')), 'it was not started');
  const out = lines.join('\n');
  assert.match(out.slice(out.lastIndexOf('Browser suites:')), /1 passed, 1 failed[^]*FAIL e2e-pdf \(needs reader/);
  // The real ones answer here in words, never by throwing.
  for (const [n, t] of Object.entries(TOOLS)) {
    if (!t.check) continue;
    const why = t.check(ROOT);
    assert.ok(why === null || (typeof why === 'string' && why.length > 0), `${n}: null or a reason`);
  }
  // The tools the two failures on GitHub's runner were about are looked for.
  for (const n of ['pdftotext', 'git', 'cjk-font']) assert.equal(typeof TOOLS[n].check, 'function', n);
});

test('the older app\'s commit: found in a clone that has it, asked for in words in one that does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-older-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'one');
  const head = git('rev-parse', 'HEAD');
  assert.equal(olderCommit({ root: dir, env: { UPGRADE_REV: head.slice(0, 7) } }), head);
  assert.throws(() => olderCommit({ root: dir, env: {} }), /commit 82c8990 .* is not in this clone: fetch the whole history \(git fetch --unshallow; in a workflow, actions\/checkout with fetch-depth: 0\)/);
  assert.equal(olderCommit({ root: dir, env: { UPGRADE_FROM: '/a/build/made/elsewhere' } }), null, 'nothing is built from git then');
  // The build links the older app's shared code under the name its own
  // package.json gives (the name is never written in this repository), in
  // the unpacked tree, where it is found before any folder above the checkout.
  const src = read('scripts/e2e-older-build.mjs');
  assert.match(src, /JSON\.parse\(readFileSync\(join\(dir, 'shared\/package\.json'\), 'utf8'\)\)\.name/);
  assert.match(src, /const link = join\(dir, 'node_modules', name\);/);
  assert.match(src, /symlinkSync\(join\(dir, 'shared'\), link, 'dir'\)/);
});

// A clone with an "older app" in it, and a stand-in for vite that writes
// dist/index.html and counts its builds: enough to run the real recipe.
const olderClone = () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-older-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q');
  for (const [f, text] of Object.entries({ 'web/index.html': '<p>older app</p>\n', 'web/src/main.js': 'export {};\n', 'web/public/icon.txt': 'i\n',
    'web/vite.config.js': 'export default {};\n', 'shared/package.json': '{ "name": "@as-it-was/shared" }\n', 'shared/names.js': 'export const n = 1;\n' })) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'the older app');
  mkdirSync(join(dir, 'node_modules/vite/bin'), { recursive: true });
  writeFileSync(join(dir, 'node_modules/vite/bin/vite.js'), [
    "const fs = require('node:fs'); const path = require('node:path');",
    "fs.mkdirSync('dist', { recursive: true });",
    "fs.writeFileSync('dist/index.html', fs.readFileSync('index.html'));",
    "fs.appendFileSync(path.join(__dirname, '../../../builds.txt'), 'built\\n');",
  ].join('\n'));
  writeFileSync(join(dir, 'package-lock.json'), '{ "packages": { "node_modules/vite": { "version": "7.0.0" } } }\n');
  const builds = () => readFileSync(join(dir, 'builds.txt'), 'utf8').split('\n').filter(Boolean).length;
  return { dir, env: { UPGRADE_REV: git('rev-parse', 'HEAD') }, builds };
};

test('the older app is built once, and again when the commit, the recipe or the packages it is built with change', () => {
  const { dir, env, builds } = olderClone();
  const dist = olderBuild({ root: dir, env });
  assert.equal(dist, join(olderCache(dir), env.UPGRADE_REV, 'web/dist'));
  assert.equal(readFileSync(join(dist, 'index.html'), 'utf8'), '<p>older app</p>\n');
  assert.equal(builds(), 1);
  // Its shared code under its own older name, linked inside the unpacked tree.
  const link = join(olderCache(dir), env.UPGRADE_REV, 'node_modules/@as-it-was/shared');
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readFileSync(join(link, 'names.js'), 'utf8'), 'export const n = 1;\n');
  assert.equal(olderBuild({ root: dir, env }), dist);
  assert.equal(builds(), 1, 'the same commit, recipe and packages: the build is used again');
  // The older app is built with today's vite, react and the rest: after a
  // dependency bump a kept build would differ from the fresh one CI makes.
  writeFileSync(join(dir, 'package-lock.json'), '{ "packages": { "node_modules/vite": { "version": "7.0.1" } } }\n');
  olderBuild({ root: dir, env });
  assert.equal(builds(), 2, 'package-lock.json changed: built again');
  olderBuild({ root: dir, env });
  assert.equal(builds(), 2);
  // A build made before the lock file was recorded (or by another recipe) is made again.
  const stamp = join(olderCache(dir), env.UPGRADE_REV, 'built.json');
  const made = JSON.parse(readFileSync(stamp, 'utf8'));
  assert.equal(typeof made.lock, 'string');
  writeFileSync(stamp, JSON.stringify({ ...made, lock: undefined }));
  olderBuild({ root: dir, env });
  assert.equal(builds(), 3);
  writeFileSync(stamp, JSON.stringify({ ...JSON.parse(readFileSync(stamp, 'utf8')), recipe: 1 }));
  olderBuild({ root: dir, env });
  assert.equal(builds(), 4);
});

test('the older app never stays in web/dist: the suite puts this build back when it is stopped, and the runner when it could not', async () => {
  const older = pathToFileURL(join(ROOT, 'scripts/e2e-older-build.mjs')).href;
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  mkdirSync(join(dir, 'web/dist/assets'), { recursive: true });
  mkdirSync(join(dir, 'older/assets'), { recursive: true });
  writeFileSync(join(dir, 'web/dist/index.html'), 'this build\n');
  writeFileSync(join(dir, 'web/dist/assets/new.js'), 'new\n');
  writeFileSync(join(dir, 'older/index.html'), 'the older app\n');
  writeFileSync(join(dir, 'older/assets/old.js'), 'old\n');
  const served = () => readFileSync(join(dir, 'web/dist/index.html'), 'utf8').trim();
  // As e2e-offline and e2e-basepath do: the older app served for a while.
  const swap = [
    `import { serveOlder } from '${older}';`,
    "import { readFileSync } from 'node:fs';",
    "serveOlder('older', { root: process.cwd() });",
    "console.log('serving:', readFileSync('web/dist/index.html', 'utf8').trim());",
  ];
  // Stopped at its time limit (SIGTERM, as the runner does) while the older app is in web/dist.
  writeFileSync(join(dir, 'e2e-stopped.mjs'), [...swap, 'setInterval(() => {}, 1000);'].join('\n'));
  // Gone with no chance to tidy up (SIGKILL: a suite that did not stop when asked, a machine out of memory).
  writeFileSync(join(dir, 'e2e-killed.mjs'), [...swap, "process.kill(process.pid, 'SIGKILL');", 'setInterval(() => {}, 1000);'].join('\n'));
  writeFileSync(join(dir, 'e2e-next.mjs'), "import { readFileSync } from 'node:fs'; console.log('next is served:', readFileSync('web/dist/index.html', 'utf8').trim());\n");
  const entry = (id, more = {}) => ({ id, file: `${id.split(':')[0]}.mjs`, tier: 'full', starts: 'none', ...more });
  const table = [entry('e2e-stopped', { minutes: 0.1 }), entry('e2e-next'), entry('e2e-killed'), entry('e2e-next:again')];
  const lines = [];
  const res = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: (l) => lines.push(l), quiet: true });
  const logOf = (id) => readFileSync(join(dir, 'shots', id, 'log.txt'), 'utf8');
  assert.deepEqual(res.map((r) => [r.id, r.ok]), [['e2e-stopped', false], ['e2e-next', true], ['e2e-killed', false], ['e2e-next:again', true]], lines.join('\n'));
  assert.match(logOf('e2e-stopped'), /serving: the older app\n/);
  assert.match(logOf('e2e-next'), /next is served: this build\n/, 'a suite stopped for time put this build back itself');
  assert.match(logOf('e2e-killed'), /serving: the older app\n/);
  assert.match(logOf('e2e-next-again'), /next is served: this build\n/, 'and the runner did for the one that could not');
  const said = lines.filter((l) => /older app/.test(l));
  assert.equal(said.length, 1, lines.join('\n'));
  assert.match(said[0], /e2e-killed left the older app in web\/dist: this build was put back/);
  assert.equal(served(), 'this build');
  assert.ok(existsSync(join(dir, 'web/dist/assets/new.js')) && !existsSync(join(dir, 'web/dist/assets/old.js')), 'the whole build, not its first page only');

  // A kept checkout: the run before was stopped dead with the older app in
  // web/dist. The next run starts by putting this build back, so it is
  // neither served to every suite nor copied as "this build".
  const dead = () => spawnSync(process.execPath, ['e2e-killed.mjs'], { cwd: dir, env: heldEnv({ ...process.env }) });
  assert.equal(dead().signal, 'SIGKILL');
  assert.equal(served(), 'the older app');
  const again = [];
  const res2 = await runSuites([entry('e2e-next'), entry('e2e-stopped', { minutes: 0.1 })], { root: dir, shots: join(dir, 'shots2'), log: (l) => again.push(l), quiet: true });
  assert.match(again[0], /An earlier run left the older app in web\/dist: this build was put back/);
  assert.match(readFileSync(join(dir, 'shots2', 'e2e-next', 'log.txt'), 'utf8'), /next is served: this build\n/);
  assert.equal(res2[0].ok, true);
  assert.equal(served(), 'this build');
  // …unless the app was built again since: that build stays.
  assert.equal(dead().signal, 'SIGKILL');
  writeFileSync(join(dir, 'web/dist/index.html'), 'built since\n');
  assert.equal(serveThisBuild({ root: dir }), false);
  assert.equal(served(), 'built since');
  assert.equal(serveThisBuild({ root: dir }), false, 'and it is asked once');

  // The two suites that serve the older app do it through the one helper.
  for (const f of ['e2e-offline.mjs', 'e2e-basepath.mjs']) {
    const src = read(f);
    assert.match(src, /import \{[^}]*\bserveOlder\b[^}]*\} from '\.\/scripts\/e2e-older-build\.mjs';/, f);
    assert.match(src, /serveOlder\(olderBuild\(\)\)/, f);
    assert.ok(!/cpSync|this-build/.test(src), `${f}: web/dist is swapped by scripts/e2e-older-build.mjs only`);
  }
});

test('nothing the runner starts reaches outside this machine: its servers, its suites, and what they start', async () => {
  for (const h of ['localhost', 'LOCALHOST', 'demo.localhost', '127.0.0.1', '127.4.5.6', '[::1]', '::1', '0.0.0.0', '', undefined]) assert.equal(isThisMachine(h), true, String(h));
  for (const h of ['geocoder.api.gov.bc.ca', 'tile.openstreetmap.org', 'localhost.example.org', 'example.org', '8.8.8.8', '192.168.1.20', '10.0.0.1', '2001:db8::1', '127.0.0.1.example.org']) assert.equal(isThisMachine(h), false, h);

  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  mkdirSync(join(dir, 'server'));
  // What each process can reach: a name outside (fetch, and DNS asked
  // directly), an address outside, and a stand-in on this machine.
  const probe = [
    "const tried = async (label, p) => console.log(label, await p.then((r) => 'answered ' + (r.status ?? ''), (e) => e.cause?.code || e.code || e.message));",
    "const reach = async (who, local) => {",
    "  await tried(who + ' outside-name', fetch('https://geocoder.api.gov.bc.ca/addresses.json?addressString=7201%20128%20St'));",
    "  await tried(who + ' outside-address', fetch('http://93.184.216.34/'));",
    "  await tried(who + ' outside-dns', import('node:dns/promises').then((d) => d.resolveTxt('_dmarc.example.org')));",
    // A resolver of the caller's own, aimed at a name server that is not there: asked, it answers ECONNREFUSED.
    "  const dns = await import('node:dns');",
    "  const own = new dns.Resolver({ timeout: 500, tries: 1 }); own.setServers(['127.0.0.1:9']);",
    "  await tried(who + ' outside-resolver', new Promise((ok, no) => own.resolveTxt('_dmarc.example.org', (e, r) => (e ? no(e) : ok(r)))));",
    "  const ownP = new dns.promises.Resolver({ timeout: 500, tries: 1 }); ownP.setServers(['127.0.0.1:9']);",
    "  await tried(who + ' outside-resolver-promises', ownP.resolveMx('example.org'));",
    "  await tried(who + ' this-machine-resolver', ownP.resolve4('localhost').then(() => ({ status: 'asked' }), (e) => (e.code === 'ENOTFOUND' ? Promise.reject(e) : { status: 'asked' })));",
    "  if (local) await tried(who + ' this-machine', fetch(local));",
    "};",
  ].join('\n');
  writeFileSync(join(dir, 'server', 'index.js'), [
    probe,
    "const e = process.env;",
    "require('node:http').createServer((q, s) => s.end('ok')).listen(Number(e.PORT), '127.0.0.1', async () => { await reach('server'); console.log('base.win on :' + e.PORT); });",
  ].join('\n'));
  writeFileSync(join(dir, 'e2e-out.mjs'), [
    probe,
    "import { spawnSync } from 'node:child_process';",
    "await reach('suite', process.env.BASE);",
    // A server the suite starts itself, handed the suite's env as the suites do.
    "const kid = spawnSync(process.execPath, ['-e', \"fetch('https://tile.openstreetmap.org/0/0/0.png').then(() => console.log('kid answered'), (e) => console.log('kid', e.cause?.code))\"], { env: { ...process.env }, encoding: 'utf8' });",
    "console.log(kid.stdout.trim());",
    "console.log('flag', process.env.E2E_NO_OUTSIDE);",
  ].join('\n'));
  const port = await freePort();
  const table = [{ id: 'e2e-out', file: 'e2e-out.mjs', tier: 'full', starts: 'server', servers: [{ as: 'BASE', port }] }];
  // A proxy on this machine, as a person's shell (and this build machine's)
  // names one: handed a request, it would fetch the outside page itself.
  const proxied = [];
  const proxy = createHttpServer((q, s) => { proxied.push(`${q.method} ${q.url}`); s.end('from the proxy'); });
  proxy.on('connect', (q, socket) => { proxied.push(`CONNECT ${q.url}`); socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
  await new Promise((ok) => proxy.listen(0, '127.0.0.1', ok));
  const via = `http://127.0.0.1:${proxy.address().port}`;
  // A person's own geocoder settings never reach a run either, nor their proxy.
  const geo = { BC_GEOCODER_URL: 'https://geocoder.example', GEOCODER: 'nominatim', GEOCODE_ON_SAVE: 'on' };
  const shell = { ...geo, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: via, HTTPS_PROXY: via, ALL_PROXY: via, http_proxy: via, https_proxy: via, all_proxy: via,
    NO_PROXY: '', no_proxy: '', NODE_OPTIONS: [process.env.NODE_OPTIONS, '--use-env-proxy'].filter(Boolean).join(' ') };
  const before = Object.fromEntries(Object.keys(shell).map((k) => [k, process.env[k]]));
  Object.assign(process.env, shell);
  const lines = [];
  let res;
  try {
    res = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: (l) => lines.push(l), quiet: true, needBuild: false });
  } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    proxy.close();
  }
  const log = readFileSync(join(dir, 'shots', 'e2e-out', 'log.txt'), 'utf8');
  assert.equal(res[0].ok, true, log);
  for (const who of ['server', 'suite']) {
    assert.match(log, new RegExp(`${who} outside-name ENOTFOUND\\n`), `${who}: a name outside is not found`);
    assert.match(log, new RegExp(`${who} outside-address ENETUNREACH\\n`), `${who}: an address outside is unreachable`);
    assert.match(log, new RegExp(`${who} outside-dns ENOTFOUND\\n`), `${who}: DNS is not asked`);
    assert.match(log, new RegExp(`${who} outside-resolver ENOTFOUND\\n`), `${who}: nor by a resolver of the caller's own`);
    assert.match(log, new RegExp(`${who} outside-resolver-promises ENOTFOUND\\n`), `${who}: nor by its promises twin`);
    assert.match(log, new RegExp(`${who} this-machine-resolver answered asked\\n`), `${who}: a name of this machine is still asked`);
  }
  assert.deepEqual(proxied, [], 'the shell\'s proxy is handed nothing: it would reach outside for the suites');
  assert.match(log, /suite this-machine answered 200\n/, 'the servers on this machine still answer');
  assert.match(log, /kid ENOTFOUND\n/, 'what a suite starts is held too');
  assert.match(log, /flag 1\n/, 'the launcher is told (E2E_NO_OUTSIDE)');
  // Said after the suite: what was asked for, most asked first.
  assert.match(res[0].outside, /geocoder\.api\.gov\.bc\.ca ×2/);
  assert.match(res[0].outside, /tile\.openstreetmap\.org/);
  assert.match(lines.join('\n'), /e2e-out asked for these outside this machine, and was refused: .*geocoder\.api\.gov\.bc\.ca/);
  const runner = read('scripts/e2e-suites.mjs');
  for (const k of Object.keys(geo)) assert.ok(runner.includes(`'${k}'`), `${k} is one of the shell's settings the runner takes out`);
  // The same, as data: what everything the runner starts is handed.
  const held = heldEnv({ PATH: '/bin', NODE_OPTIONS: '--use-env-proxy --max-old-space-size=8192 --use-env-proxy', NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: via, https_proxy: via, HTTP_PROXY: via,
    http_proxy: via, ALL_PROXY: via, all_proxy: via, NO_PROXY: 'localhost' });
  const guard = `--import=${pathToFileURL(join(ROOT, 'scripts/e2e-no-outside.mjs')).href}`;
  assert.deepEqual(held, { PATH: '/bin', NODE_OPTIONS: `--max-old-space-size=8192 ${guard}`, NO_PROXY: 'localhost', E2E_NO_OUTSIDE: '1' });
  assert.deepEqual(heldEnv({ ...held }), held, 'held once');
});

test('a suite run by hand is held as under the runner, with what it starts and its browser; the staging walk is not', () => {
  const launcher = pathToFileURL(join(ROOT, 'scripts/e2e-browser.mjs')).href;
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  const body = [
    `import { chromiumArgs } from '${launcher}';`,
    "import { spawnSync } from 'node:child_process';",
    "import dns from 'node:dns';",
    "const tried = async (label, p) => console.log(label, await p.then((r) => 'answered ' + (r.status ?? ''), (e) => e.cause?.code || e.code || e.message));",
    "console.log('flag', process.env.E2E_NO_OUTSIDE ?? 'unset');",
    "console.log('held', dns.lookup.name === 'guardedLookup');",
    "console.log('browser', chromiumArgs().join(' '));",
    "if (process.env.E2E_NO_OUTSIDE === '1') {",
    "  await tried('suite outside-name', fetch('https://geocoder.api.gov.bc.ca/addresses.json?addressString=7201%20128%20St'));",
    // A server the suite starts itself, handed the suite's env as the suites do.
    "  const kid = spawnSync(process.execPath, ['-e', \"fetch('https://tile.openstreetmap.org/0/0/0.png').then(() => console.log('kid answered'), (e) => console.log('kid', e.cause?.code, 'proxy:', process.env.HTTPS_PROXY ?? process.env.https_proxy ?? 'none'))\"], { env: { ...process.env }, encoding: 'utf8' });",
    "  console.log(kid.stdout.trim());",
    "}",
  ].join('\n');
  writeFileSync(join(dir, 'e2e-byhand.mjs'), body);
  writeFileSync(join(dir, 'staging-walk.mjs'), body);
  // A person's shell: no runner, so none of its settings; a proxy named, as on a build machine.
  const shell = (more = {}) => {
    const env = { ...process.env, HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', ...more };
    for (const k of ['E2E_NO_OUTSIDE', 'E2E_OUTSIDE_LOG', 'NODE_USE_ENV_PROXY']) if (!(k in more)) delete env[k];
    env.NODE_OPTIONS = String(env.NODE_OPTIONS || '').split(/\s+/).filter((o) => o && !/e2e-no-outside|--use-env-proxy/.test(o)).join(' ');
    return env;
  };
  const run = (file, env = shell()) => spawnSync(process.execPath, [file], { cwd: dir, env, encoding: 'utf8' });
  const suite = run('e2e-byhand.mjs').stdout;
  assert.match(suite, /^flag 1\n/, suite);
  assert.match(suite, /^held true\n/m);
  assert.match(suite, /^browser .*--no-proxy-server --host-resolver-rules=MAP \* ~NOTFOUND, /m, 'its browser too');
  assert.match(suite, /^suite outside-name ENOTFOUND\n/m);
  assert.match(suite, /^kid ENOTFOUND proxy: none\n/m, 'and the server it starts, which is handed no proxy');
  // A server a person starts from a header's line is not the suite's to
  // hold: `show` prints the lines to type with the hold in front.
  const lines = byHand(SUITES.find((x) => x.id === 'e2e-search'));
  assert.equal(lines[0], 'export NODE_OPTIONS="$NODE_OPTIONS --import=$PWD/scripts/e2e-no-outside.mjs"');
  assert.match(lines[1], / node server\/index\.js &$/);
  assert.match(lines[2], / node e2e-search\.mjs$/);
  assert.deepEqual(byHand(SUITES.find((x) => x.id === 'e2e-core')), ['PORT=4103 node e2e-core.mjs'], 'a suite that starts its own server holds it itself');
  // That line typed in the checkout, then a program run from another folder
  // (as the suites start some): held, and the launcher still tells the browser.
  const typed = spawnSync('sh', ['-c', `${lines[0]}\ncd "$1" && exec "$0" e2e-byhand.mjs`, process.execPath, dir], { cwd: ROOT, env: shell(), encoding: 'utf8' });
  assert.match(typed.stdout, /^flag 1\nheld true\nbrowser .*--host-resolver-rules=MAP \* ~NOTFOUND, [^\n]*\nsuite outside-name ENOTFOUND\nkid ENOTFOUND proxy: none\n$/, typed.stdout + typed.stderr);
  // Node already handing this process's requests to the shell's proxy cannot
  // be held from inside: said in words, before the suite's first line.
  for (const more of [{ NODE_USE_ENV_PROXY: '1' }, { NODE_OPTIONS: '--use-env-proxy' }]) {
    const refused = run('e2e-byhand.mjs', { ...shell(), ...more });
    assert.equal(refused.status, 1, JSON.stringify(more));
    assert.equal(refused.stdout, '', 'nothing ran');
    assert.match(refused.stderr, /e2e-byhand\.mjs: a browser suite reaches nothing outside this machine, and this shell hands Node's requests to a proxy\. Run it without NODE_USE_ENV_PROXY and --use-env-proxy, or through the runner: node scripts\/e2e-suites\.mjs run e2e-byhand/);
  }
  // scripts/staging-walk.mjs launches through the same file and must reach the real staging.
  const walk = run('staging-walk.mjs', shell({ NODE_USE_ENV_PROXY: '1' })).stdout;
  assert.match(walk, /^flag unset\nheld false\nbrowser --no-sandbox --disable-dev-shm-usage\n$/, walk);
  assert.ok(!/E2E_NO_OUTSIDE|e2e-no-outside/.test(read('scripts/staging-walk.mjs')));
});

test('the browser of a held run resolves this machine only, after the suite\'s own names; the staging walk\'s is as it was', () => {
  const by = (env, asked = []) => chromiumArgs(asked, env);
  assert.deepEqual(by({}), ['--no-sandbox', '--disable-dev-shm-usage']);
  assert.deepEqual(by({}, ['--host-resolver-rules=MAP a.test 127.0.0.1']), ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP a.test 127.0.0.1'], 'not held: untouched');
  // ::1 without brackets: Chromium matches a rule against the host as it
  // resolves it, and "EXCLUDE [::1]" matched nothing (http://[::1]:port was "not found").
  const only = 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1, EXCLUDE ::1';
  assert.deepEqual(by({ E2E_NO_OUTSIDE: '1' }), ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server', `--host-resolver-rules=${only}`]);
  assert.deepEqual(by({ E2E_NO_OUTSIDE: '1' }, ['--host-resolver-rules=MAP campaign.example 127.0.0.1, MAP www.campaign.example 127.0.0.1', '--no-proxy-server']),
    ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server', `--host-resolver-rules=MAP campaign.example 127.0.0.1, MAP www.campaign.example 127.0.0.1, ${only}`],
    'one rule list (Chromium reads one), the suite\'s names first: the first match wins');
  // The real staging walk launches the same browser outside the runner, and must reach staging.
  assert.ok(!/E2E_NO_OUTSIDE/.test(read('scripts/staging-walk.mjs')));
  assert.ok(!/E2E_NO_OUTSIDE|e2e-no-outside/.test(read('.github/workflows/staging-suite.yml')));
});

// e2e-desk-offline asks for a browser that keeps no compiled code with a
// script it has run. With it kept, the nightly's browser now and then ends a
// script that the service worker answered from its cache, the desk shows
// "This screen didn’t load", and the suite's next wait runs out (the suite
// says what was seen and measured, where it launches). The argument has to
// reach the browser in a held run too, which is how the runner runs a suite.
// It makes the fault rare and does not remove it, so the suite names a script
// the browser ended, in every context it opens.
test('e2e-desk-offline launches a browser that keeps no compiled code with a script, held or not, and names a script the browser ended', () => {
  const flag = '--v8-cache-options=none';
  const suite = read('e2e-desk-offline.mjs');
  assert.ok(suite.includes(`const browser = await launchChromium({ args: ['${flag}'] });`), 'the suite asks for it');
  assert.deepEqual(chromiumArgs([flag], {}), ['--no-sandbox', '--disable-dev-shm-usage', flag]);
  assert.ok(chromiumArgs([flag], { E2E_NO_OUTSIDE: '1' }).includes(flag), 'kept in a held run');
  assert.match(suite, /NOTE {2}the browser ended a script \(net::ERR_ABORTED\)/, 'the note');
  const opened = suite.match(/browser\.newContext\(/g) || [];
  assert.ok(opened.length > 0 && opened.length === (suite.match(/noteEnded\(await browser\.newContext\(/g) || []).length, 'every context is watched');
});

test('the modes humans had to remember are in the table: BASE_PATH, jobs every second, BIG=1, the website hosts', () => {
  const serverEnv = (k, v) => SUITES.some((s) => s.servers?.some((sv) => sv.env?.[k] === v) || s.env?.[k] === v);
  assert.ok(serverEnv('BASE_PATH', '/imaginesurrey'), 'a server under BASE_PATH');
  assert.ok(serverEnv('BASE_JOBS_EVERY_MS', '1000'), 'jobs every second (engagement, ladders)');
  assert.ok(SUITES.some((s) => s.id === 'e2e-units:big' && s.env.BIG === '1'), 'e2e-units with BIG=1');
  assert.ok(SUITES.some((s) => s.id === 'e2e-units:basepath' && s.env.BP === '/imaginesurrey' && s.env.ONLY === '2,3,4'), 'e2e-units under BASE_PATH');
  assert.ok(SUITES.some((s) => s.id === 'e2e-site-server:hosts' && s.servers[0].env.SITE_HOSTS === '127.0.0.1'), 'SITE_HOSTS');
  assert.ok(SUITES.some((s) => s.id === 'e2e-site-server:domain' && s.servers[0].env.BASE_SITE_DOMAIN === 'campaign.example' && s.env.DOMAIN === 'campaign.example'), 'BASE_SITE_DOMAIN');
  assert.ok(SUITES.some((s) => s.id === 'e2e-highrise' && s.servers.map((x) => x.as).join() === 'BASE,BUSY'), 'two servers');
  const hooks = SUITES.find((s) => s.id === 'e2e-ladders:hooks');
  assert.ok(hooks, 'e2e-ladders with its stand-in receiver (HOOKS): webhook delivery, retry, redirect, hold');
  assert.deepEqual(hooks.helpers.map((h) => [h.as, h.file]), [['HOOKS', 'server/test/fake-receiver.js']]);
  assert.equal(hooks.servers[0].env.LADDER_WEBHOOK_API_BASE, '{HOOKS}', 'the server sends to the receiver');
  assert.equal(hooks.servers[0].env.BASE_JOBS_EVERY_MS, '1000');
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
  assert.deepEqual(planPorts(ops).all, [5600, 5601, 5602, 5603, 5604, 5605, 5606, 5608, 5609]);
  assert.deepEqual(planPorts(ops, { from: 6620, to: 6639 }).env, { PORT_FROM: '6620' }, 'e2e-ops moves now (PORT_FROM)');
  const fixed = { id: 'e2e-fixed', file: 'e2e-fixed.mjs', tier: 'full', starts: 'self', fixed: [5700, 5701] };
  assert.throws(() => planPorts(fixed, { from: 6620, to: 6639 }), /fixed ports 5700/);
  const hooks = SUITES.find((s) => s.id === 'e2e-ladders:hooks');
  assert.deepEqual(planPorts(hooks).env, { BASE: 'http://127.0.0.1:4103', HOOKS: 'http://127.0.0.1:4104' });
  assert.equal(planPorts(hooks).servers[0].env.LADDER_WEBHOOK_API_BASE, 'http://127.0.0.1:4104');
  const moved = planPorts(hooks, { from: 6620, to: 6639 });
  assert.deepEqual(moved.all, [6620, 6621]);
  assert.equal(moved.servers[0].env.LADDER_WEBHOOK_API_BASE, 'http://127.0.0.1:6621');
  assert.deepEqual(moved.helpers.map((h) => h.port), [6621]);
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

// browser-full's six parts are split by each suite's usual minutes. Guessed
// minutes put 34 minutes of suites in one part and 16 in another (Dec 4-7,
// 2026), leaving the long part little room for a slow setup in the job's hour.
test('the six nightly parts are even: none planned past 30 minutes of suites, none 5 off the mean', () => {
  const ids = SUITES.filter((s) => !s.pending).map((s) => s.id);
  const parts = [1, 2, 3, 4, 5, 6].map((i) => shard(ids, i, 6).reduce((sum, id) => sum + minutesOf(id), 0));
  const mean = parts.reduce((a, b) => a + b, 0) / parts.length;
  const said = parts.map((m) => m.toFixed(1)).join(', ');
  assert.ok(Math.max(...parts) <= 30, `the longest part is planned at most 30 minutes (${said})`);
  for (const m of parts) assert.ok(Math.abs(m - mean) <= 5, `every part within 5 minutes of the mean ${mean.toFixed(1)} (${said})`);
  assert.equal(minutesOf('e2e-not-measured-yet'), 2, 'a suite not yet measured counts as 2 minutes');
});

test('pick: by tier, by id, by file name, and refuses a name it does not know', () => {
  assert.deepEqual(pick({ tier: 'smoke' }).map((s) => s.id), SMOKE);
  assert.deepEqual(pick({ names: ['e2e-units'] }).map((s) => s.id), ['e2e-units', 'e2e-units:big', 'e2e-units:basepath']);
  assert.deepEqual(pick({ names: ['e2e-units:big'] }).map((s) => s.id), ['e2e-units:big']);
  assert.deepEqual(pick({ names: ['e2e-core.mjs'] }).map((s) => s.id), ['e2e-core']);
  assert.throws(() => pick({ names: ['e2e-nope'] }), /e2e-nope/);
  assert.equal(pick({ tier: 'full' }).length, SUITES.filter((s) => !s.pending).length);
});

// A port no one is using right now, so the runner's tests do not clash with a
// suite another run has on its usual port (4103 is e2e-core's and e2e-ladders').
const freePort = () => new Promise((ok, no) => {
  const srv = createServer();
  srv.once('error', no);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => ok(port)); });
});
// Gone, or a zombie its new parent has not reaped yet (a container's init).
const alive = (pid) => {
  try { process.kill(pid, 0); } catch { return false; }
  try { return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return true; }
};

test('the runner: a pass, a failure named with its FAIL lines at the end, a suite stopped for time with its server', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  writeFileSync(join(dir, 'e2e-good.mjs'), "console.log('PASS  one'); console.log('port', process.env.PORT, 'shots', process.env.SHOTS);\n");
  writeFileSync(join(dir, 'e2e-bad.mjs'), "console.log('PASS  one'); console.log('FAIL  the second thing — why'); console.log('✗ a third, marked the other way'); process.exit(1);\n");
  // A suite that starts a server of its own and never ends: the runner stops
  // both (the server is in the suite's process group).
  writeFileSync(join(dir, 'e2e-slow.mjs'), [
    "import { spawn } from 'node:child_process';",
    "const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    "console.log('kid', kid.pid);",
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  const port = await freePort();
  const table = [
    { id: 'e2e-good', file: 'e2e-good.mjs', tier: 'full', starts: 'self', port: { env: 'PORT', from: port, uses: [0] } },
    { id: 'e2e-bad', file: 'e2e-bad.mjs', tier: 'full', starts: 'none' },
    { id: 'e2e-slow', file: 'e2e-slow.mjs', tier: 'full', starts: 'none', minutes: 0.1 }, // 6 s: time to start on a busy machine
  ];
  const lines = [];
  const res = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: (l) => lines.push(l), quiet: true, needBuild: false });
  const out = lines.join('\n');
  assert.deepEqual(res.map((r) => [r.id, r.ok]), [['e2e-good', true], ['e2e-bad', false], ['e2e-slow', false]]);
  assert.match(readFileSync(join(dir, 'shots', 'e2e-good', 'log.txt'), 'utf8'), new RegExp(`port ${port} shots .*e2e-good`));
  const tail = out.slice(out.lastIndexOf('Browser suites:'));
  assert.match(tail, /2 failed/);
  assert.match(tail, /FAIL e2e-bad/);
  assert.match(tail, /FAIL  the second thing — why/);
  assert.match(tail, /✗ a third, marked the other way/, 'a ✗ line is a FAIL line too');
  assert.match(tail, /FAIL e2e-slow .*stopped after/);
  const kid = Number(/kid (\d+)/.exec(readFileSync(join(dir, 'shots', 'e2e-slow', 'log.txt'), 'utf8'))[1]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(alive(kid), false, 'the suite\'s own server went with it');
});

test('the runner: a suite that crashes while a server it started still holds its output ends at once, with its exit code', async () => {
  // e2e-core's shape: its server shares the suite's stderr, and an uncaught
  // error skips the server.kill(). Node exits 1; the server keeps the pipe open.
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  writeFileSync(join(dir, 'e2e-crash.mjs'), [
    "import { spawn } from 'node:child_process';",
    "const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'inherit'] });",
    "console.log('kid', kid.pid);",
    "setTimeout(() => { throw new Error('waitForSelector: Timeout 8000ms exceeded'); }, 200);",
  ].join('\n'));
  const table = [{ id: 'e2e-crash', file: 'e2e-crash.mjs', tier: 'full', starts: 'none', minutes: 1 }];
  const t0 = Date.now();
  const [r] = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: () => {}, quiet: true, needBuild: false });
  assert.equal(r.ok, false);
  assert.equal(r.why, 'exit 1', 'its own exit code, not "stopped after 1 min"');
  assert.ok(Date.now() - t0 < 30000, `it ended when the suite did (${Date.now() - t0} ms), not at its time limit`);
  const kid = Number(/kid (\d+)/.exec(readFileSync(join(dir, 'shots', 'e2e-crash', 'log.txt'), 'utf8'))[1]);
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(alive(kid), false, 'what it left running was stopped');
});

test('the runner: the servers it starts, a server that never says it is up, and the shell\'s own settings', async () => {
  // A setting under its older name too (shared/old-names.js), from the table, never typed.
  const OLD_PUBLIC = OLD_SETTINGS.BASE_PUBLIC_URL;
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  mkdirSync(join(dir, 'server'));
  // A stand-in for node server/index.js: says what it was given, takes its
  // port, then says the banner the runner waits for, unless told to keep quiet.
  writeFileSync(join(dir, 'server', 'index.js'), [
    "const e = process.env;",
    `console.log('server pid', process.pid, 'BASE_PATH=' + (e.BASE_PATH ?? ''), 'OLD_PUBLIC_URL=' + (e.${OLD_PUBLIC} ?? ''),`
    + " 'RESEND=' + (e.RESEND_API_KEY ?? ''), 'DB=' + (e.DATABASE_URL ?? ''), 'SITE_HOSTS=' + (e.SITE_HOSTS ?? ''), 'BRAND=' + e.BASE_BRAND);",
    "require('node:http').createServer((q, s) => s.end('ok')).listen(Number(e.PORT), '127.0.0.1', () => { if (!e.MUTE) console.log('base.win on :' + e.PORT); });",
  ].join('\n'));
  writeFileSync(join(dir, 'e2e-env.mjs'), "const e = process.env; console.log('suite', 'BASE=' + e.BASE, 'BASE_PATH=' + (e.BASE_PATH ?? ''), 'DB=' + (e.DATABASE_URL ?? ''), 'RESEND=' + (e.RESEND_API_KEY ?? ''));\n");
  writeFileSync(join(dir, 'e2e-after.mjs'), "console.log('after', process.env.BASE);\n");
  const port = await freePort();
  const table = [
    { id: 'e2e-env', file: 'e2e-env.mjs', tier: 'full', starts: 'server', servers: [{ as: 'BASE', port, env: { SITE_HOSTS: '127.0.0.1' } }] },
    { id: 'e2e-mute', file: 'e2e-after.mjs', tier: 'full', starts: 'server', servers: [{ as: 'BASE', port, env: { MUTE: '1' } }] },
    // The same port again, as the table does on purpose (4103, 4180, 5010, …).
    { id: 'e2e-after', file: 'e2e-after.mjs', tier: 'full', starts: 'server', servers: [{ as: 'BASE', port }] },
  ];
  const shell = { BASE_PATH: '/from-the-shell', [OLD_PUBLIC]: 'https://older-name.example', RESEND_API_KEY: 're_from_the_shell', DATABASE_URL: 'postgres://from-the-shell/db', SITE_HOSTS: 'shell.example' };
  const before = Object.fromEntries(Object.keys(shell).map((k) => [k, process.env[k]]));
  Object.assign(process.env, shell);
  let res;
  try {
    res = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: () => {}, quiet: true, needBuild: false, serverStartMs: 1500 });
  } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  const logOf = (id) => readFileSync(join(dir, 'shots', id, 'log.txt'), 'utf8');
  assert.deepEqual(res.map((r) => [r.id, r.ok]), [['e2e-env', true], ['e2e-mute', false], ['e2e-after', true]], JSON.stringify(res.map((r) => r.why)));
  const env = logOf('e2e-env');
  assert.match(env, /BASE_PATH= OLD_PUBLIC_URL= RESEND= DB= SITE_HOSTS=127\.0\.0\.1 BRAND=imagine-surrey/, 'the server gets the table\'s settings, none of the shell\'s');
  assert.match(env, new RegExp(`suite BASE=http://127\\.0\\.0\\.1:${port} BASE_PATH= DB= RESEND=\n`), 'nor does the suite (it hands its env to servers it starts)');
  assert.match(res[1].why, /did not start/);
  const mute = Number(/server pid (\d+)/.exec(logOf('e2e-mute'))[1]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(alive(mute), false, 'the server that never said it was up was stopped, and its port freed for the next suite');
});

test('the runner: a budget for the whole run, so it ends with its list of failures before the job\'s own time limit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-suites-'));
  writeFileSync(join(dir, 'e2e-slow.mjs'), 'setInterval(() => {}, 1000);\n');
  writeFileSync(join(dir, 'e2e-good.mjs'), "console.log('PASS  one');\n");
  const table = [
    { id: 'e2e-slow', file: 'e2e-slow.mjs', tier: 'full', starts: 'none', minutes: 5 },
    { id: 'e2e-good', file: 'e2e-good.mjs', tier: 'full', starts: 'none' },
  ];
  const lines = [];
  const t0 = Date.now();
  const res = await runSuites(table, { root: dir, shots: join(dir, 'shots'), log: (l) => lines.push(l), quiet: true, needBuild: false, budgetMinutes: 0.1 });
  assert.ok(Date.now() - t0 < 30000, `the run kept to its budget (${Date.now() - t0} ms)`);
  assert.deepEqual(res.map((r) => [r.id, r.ok]), [['e2e-slow', false], ['e2e-good', false]]);
  assert.match(res[0].why, /stopped: the run's 0\.1 min were used up/);
  assert.match(res[1].why, /not run: the run's 0\.1 min were used up/);
  const out = lines.join('\n');
  assert.match(out.slice(out.lastIndexOf('Browser suites:')), /0 passed, 2 failed/);
});

test('--budget on the command line', () => {
  assert.equal(parseArgs(['run', '--tier', 'smoke', '--budget', '35']).budget, 35);
  assert.throws(() => parseArgs(['run', '--budget', 'soon']), /--budget/);
  assert.throws(() => parseArgs(['run', '--budget', '0']), /--budget/);
});

// ── The workflows (text pins: the repository has no YAML parser) ──
const job = (yml, name) => {
  const at = yml.search(new RegExp(`^  ${name}:\\s*$`, 'm'));
  assert.ok(at >= 0, `job ${name}`);
  const rest = yml.slice(at + 1);
  const next = rest.search(/^  ([\w-]+:\s*$|#)/m);
  return next < 0 ? yml.slice(at) : yml.slice(at, at + 1 + next);
};

// The job installs every Ubuntu package the tools its suites need come in
// (TOOLS in scripts/e2e-suites.mjs), in one apt-get install line.
const installs = (jobText, packages, name) => {
  const line = /sudo apt-get install -y --no-install-recommends ([^\n]+)\n/.exec(jobText)?.[1] || '';
  assert.deepEqual(line.trim().split(/\s+/).sort(), packages, `${name} installs exactly what its suites' tools need (${packages.join(' ')})`);
  assert.match(jobText, /sudo apt-get update\n/);
  assert.ok(jobText.indexOf('apt-get install') < jobText.indexOf('e2e-suites.mjs run'), `${name}: installed before the suites run`);
};

// A browser Playwright downloads is built for one Ubuntu (WebKit above
// all), and `ubuntu-latest` moves: the kept browsers are keyed on the
// image's own version, read from the machine, so a new image downloads its own.
const cachedForThisUbuntu = (jobText, prefix, name) => {
  assert.match(jobText, /id: image\n\s+run: echo "os=\$\(\. \/etc\/os-release && echo "\$ID-\$VERSION_ID"\)" >> "\$GITHUB_OUTPUT"\n/, `${name} reads which Ubuntu it is on`);
  assert.ok(jobText.includes(`key: ${prefix}-\${{ runner.os }}-\${{ steps.image.outputs.os }}-\${{ hashFiles('package-lock.json') }}\n`), `${name}: the kept browsers are this Ubuntu's`);
  assert.ok(jobText.indexOf('id: image') < jobText.indexOf('actions/cache/restore@v4'), `${name}: read before the browsers are brought back`);
};

test('ci.yml: base-win unchanged (Promote reads its check run), browser-smoke on every pull request and push', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^on:\n  push:\n    branches: \[main, production\]\n  pull_request:\n/m);
  assert.match(ci, /^permissions:\n  contents: read\n/m, 'a read-only token for every job: npm ci and the suites need no more');
  const base = job(ci, 'base-win');
  for (const step of ['npm test', 'npm run test:pg', 'npm run test:platform', 'npm run build', 'npm run test:bundle']) assert.ok(base.includes(`run: ${step}\n`), `base-win runs ${step}`);
  assert.ok(!/browser|playwright/i.test(base), 'base-win stays as it was');
  const smoke = job(ci, 'browser-smoke');
  assert.match(smoke, /^    name: browser-smoke$/m, 'its check run is named browser-smoke (GATE G-SMOKE)');
  assert.ok(!/continue-on-error/.test(smoke));
  // It also runs on the push to production, on purpose: Promote (GATE
  // G-SMOKE, like G-CI) reads the newest browser-smoke check run on the
  // commit, and a job skipped there would leave a newer "skipped" one.
  assert.ok(!/^    if:/m.test(smoke), 'browser-smoke is never skipped on a branch it runs on');
  assert.match(smoke, /^    concurrency:\n      group: browser-smoke-\$\{\{ github\.event_name == 'pull_request' && format\('pr-\{0\}', github\.event\.pull_request\.number\) \|\| format\('\{0\}-\{1\}', github\.ref, github\.sha\) \}\}\n      cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}\n/m,
    'a newer push to a pull request replaces the older run; a push to main or production is never cancelled');
  const caps = (text) => {
    const job = Number(/^    timeout-minutes: (\d+)/m.exec(text)[1]);
    const step = Number(/^        timeout-minutes: (\d+)\n        run: node scripts\/e2e-suites\.mjs run /m.exec(text)?.[1]);
    const budget = Number(/node scripts\/e2e-suites\.mjs run .*--budget (\d+)/.exec(text)?.[1]);
    return { job, step, budget };
  };
  const c = caps(smoke);
  assert.ok(c.budget > 0 && c.budget < c.step && c.step < c.job, `the suites' budget (${c.budget}) < the step's cap (${c.step}) < the job's (${c.job}): a hang fails the step and the screenshots are kept`);
  assert.match(smoke, /fetch-depth: 0/, 'e2e-offline builds the older app from git');
  const smokeSuites = SUITES.filter((x) => x.tier === 'smoke');
  assert.ok(smokeSuites.some((x) => x.needs?.includes('git')), 'which is why the whole history is fetched');
  installs(smoke, aptFor(smokeSuites), 'browser-smoke');
  assert.match(smoke, /run: node scripts\/e2e-suites\.mjs needs --tier smoke\n/, 'what is missing is said in a step of its own');
  assert.ok(smoke.indexOf('e2e-suites.mjs needs') < smoke.indexOf('e2e-suites.mjs run'), 'before the suites run');
  assert.match(smoke, /run: npm ci\n/);
  assert.match(smoke, /run: npm run build\n/);
  assert.match(smoke, /playwright-core install --with-deps chromium\n/, 'Chromium only: no smoke suite launches WebKit');
  assert.match(smoke, /run: node scripts\/e2e-suites\.mjs run --tier smoke --budget \d+\n/);
  assert.match(smoke, /if: failure\(\) \|\| cancelled\(\)\n\s+uses: actions\/upload-artifact@v4/);
  // The browsers are saved once installed, whatever the suites then do.
  assert.match(smoke, /id: browsers\n\s+uses: actions\/cache\/restore@v4/);
  assert.match(smoke, /if: steps\.browsers\.outputs\.cache-hit != 'true'\n\s+uses: actions\/cache\/save@v4/);
  assert.ok(smoke.indexOf('actions/cache/save@v4') < smoke.indexOf('e2e-suites.mjs run'), 'saved before the suites run');
  cachedForThisUbuntu(smoke, 'playwright-chromium', 'browser-smoke');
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
  assert.match(suites, /shard: \$\{\{ github\.event_name == 'pull_request' && fromJSON\('\[1\]'\) \|\| fromJSON\('\[1, 2, 3, 4, 5, 6\]'\) \}\}/,
    'six parts, but one on a pull request (the dry run of the workflow, not three runner-hours)');
  assert.match(suites, /timeout-minutes: (\d+)/);
  assert.ok(Number(/timeout-minutes: (\d+)/.exec(suites)[1]) <= 60, 'a shard ends within 60 minutes (a 1-hour soak is not held up)');
  {
    const job = Number(/^    timeout-minutes: (\d+)/m.exec(suites)[1]);
    const step = Number(/^        timeout-minutes: (\d+)\n        run: node scripts\/e2e-suites\.mjs run /m.exec(suites)?.[1]);
    const budget = Number(/node scripts\/e2e-suites\.mjs run .*--budget (\d+)/.exec(suites)?.[1]);
    assert.ok(budget > 0 && budget < step && step < job, `the suites' budget (${budget}) < the step's cap (${step}) < the job's (${job})`);
  }
  assert.match(suites, /ref: \$\{\{ needs\.commit\.outputs\.sha \}\}/, 'every part tests the one commit');
  assert.match(suites, /ref: [^\n]+\n\s+fetch-depth: 0/, 'e2e-offline and e2e-basepath build the older app from git');
  installs(suites, aptFor(SUITES), 'browser-full');
  assert.match(suites, /run: node scripts\/e2e-suites\.mjs needs\n/, 'what is missing is said in a step of its own');
  assert.ok(suites.indexOf('e2e-suites.mjs needs') < suites.indexOf('e2e-suites.mjs run'), 'before the suites run');
  for (const f of ['scripts/e2e-suites.mjs', 'scripts/e2e-browser.mjs', 'scripts/e2e-no-outside.mjs', 'scripts/e2e-older-build.mjs']) {
    assert.ok(y.slice(y.indexOf('  pull_request:'), y.indexOf('\npermissions:')).includes(`      - ${f}\n`), `a pull request that changes ${f} runs a part of it`);
  }
  assert.match(suites, /fail-fast: false/);
  assert.match(suites, /node scripts\/e2e-suites\.mjs run --tier full --shard \$\{\{ matrix\.shard \}\}\/6 --budget \d+/);
  assert.match(suites, /playwright-core install --with-deps chromium webkit/);
  assert.match(suites, /if: failure\(\) \|\| cancelled\(\)\n\s+uses: actions\/upload-artifact@v4/);
  assert.match(suites, /if: steps\.browsers\.outputs\.cache-hit != 'true'\n\s+uses: actions\/cache\/save@v4/);
  cachedForThisUbuntu(suites, 'playwright-chromium-webkit', 'browser-full');
  // apt's downloads are kept between runs (a slow mirror once took 38 of a
  // part's 60 minutes): brought back before either install, kept before the
  // suites run, this Ubuntu's own.
  {
    const at = (s) => suites.indexOf(s);
    assert.match(suites, /Dir::Cache::Archives "%s";[^\n]*"\$HOME\/\.cache\/apt-debs" \\\n\s+\| sudo tee \/etc\/apt\/apt\.conf\.d\/90-keep-debs\n/, 'apt downloads into the kept folder');
    assert.ok(suites.includes("key: apt-debs-${{ runner.os }}-${{ steps.image.outputs.os }}-"), 'the kept packages are this Ubuntu\'s');
    assert.ok(at('id: image') < at('id: debs') && at('id: debs') < at('sudo apt-get update') && at('id: debs') < at('playwright-core install'), 'brought back before either install');
    assert.match(suites, /if: steps\.debs\.outputs\.cache-hit != 'true'\n\s+run: sudo chown -R [^\n]+apt-debs"\n/, 'made readable before they are kept');
    assert.match(suites, /if: steps\.debs\.outputs\.cache-hit != 'true'\n\s+uses: actions\/cache\/save@v4\n\s+with:\n\s+path: ~\/\.cache\/apt-debs\n/);
    assert.ok(suites.lastIndexOf('actions/cache/save@v4') < at('e2e-suites.mjs run'), 'kept before the suites run');
  }
  // One run per commit outside pull requests: a run started by hand for a
  // hotfix is never dropped because another commit's run was queued.
  assert.match(y, /^concurrency:\n  group: browser-full-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| format\('\{0\}-\{1\}-\{2\}', github\.event_name, inputs\.sha \|\| github\.sha, inputs\.dry_run\) \}\}\n  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}\n/m);
  const status = job(y, 'status');
  // Not when the run was cancelled: a cancelled run must not write failure
  // over an earlier success. A part that ran out of time still writes it.
  assert.match(status, /if: \$\{\{ !cancelled\(\) && needs\.commit\.outputs\.sha != '' && github\.event_name != 'pull_request' && inputs\.dry_run != true \}\}/);
  assert.ok(!/always\(\)/.test(status));
  assert.match(status, /permissions:\n      statuses: write\n      issues: write\n/, 'only this job writes');
  assert.match(status, /createCommitStatus/);
  assert.match(status, /context: 'browser-full'/);
  assert.match(status, /sha: process\.env\.SHA/);
  assert.match(status, /SHA: \$\{\{ needs\.commit\.outputs\.sha \}\}/, 'the commit it checked out, not main\'s tip');
  assert.match(status, /labels: 'browser-full'/);
  assert.match(status, /listForRepo/, 'adds to the open issue instead of opening another');
  const commit = job(y, 'commit');
  // A short sha (abc1234, as GATE's report prints it) works: the whole
  // history, then git turns what was typed into the full commit.
  assert.match(commit, /fetch-depth: 0/);
  assert.match(commit, /WANT: \$\{\{ inputs\.sha \}\}/, 'what was typed reaches the shell through env, never pasted into the script');
  assert.match(commit, /git rev-parse --verify --quiet "\$\{WANT:-\$GITHUB_SHA\}\^\{commit\}"/);
  assert.ok(!/inputs\.sha \}\}"?\s*$/m.test(commit.replace(/WANT: \$\{\{ inputs\.sha \}\}/, '')), 'inputs.sha only in env');
});
