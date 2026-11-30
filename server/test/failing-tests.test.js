// The CI log ends with the failing tests by name (scripts/failing-tests.mjs):
// npm test and test:platform run it beside TAP, test-pg.mjs gathers each
// file's and prints them all at the end, and the control centre's and the
// door's workflows do the same. The output stays TAP and the exit code is
// node --test's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const REPORTER = join(ROOT, 'scripts/failing-tests.mjs');
const WITH = ['--test-reporter=tap', '--test-reporter-destination=stdout', `--test-reporter=${REPORTER}`, '--test-reporter-destination=stdout'];

// Made-up test files in a folder of their own, run as npm test runs its own.
const run = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'failing-tests-'));
  try {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
    const r = spawnSync(process.execPath, ['--test', ...WITH, ...Object.keys(files)], { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
const PASSING = "import { test } from 'node:test';\ntest('adds up', () => {});\n";
const FAILING = [
  "import { test } from 'node:test';",
  "import assert from 'node:assert/strict';",
  "test('adds up', () => {});",
  "test('the door count', () => { assert.equal(1, 2); });",
  "test('a turf', async (t) => {",
  "  await t.test('its outline', () => {});",
  "  await t.test('its doors', () => { throw new Error('no doors'); });",
  '});',
  '',
].join('\n');

test('a failing run: TAP as before, then every failing test by file, line and name, last; exit code 1', () => {
  const { code, out } = run({ 'a.test.mjs': PASSING, 'b.test.mjs': FAILING });
  assert.equal(code, 1, 'node --test’s own exit code');
  assert.match(out, /^TAP version 13$/m);
  assert.match(out, /^not ok \d+ - the door count$/m, 'the TAP lines are all there');
  const tail = out.trimEnd().split('\n');
  const at = tail.findIndex((l) => /^# Failing tests \(2\):$/.test(l));
  assert.ok(at > 0, out.slice(-800));
  assert.deepEqual(tail.slice(at + 1), [
    '#   b.test.mjs:4  the door count',
    '#   b.test.mjs:7  a turf › its doors',
  ], 'the failing tests close the log; a parent failing because of its subtest is not listed again');
  for (const l of tail.slice(at)) assert.match(l, /^#/, 'TAP comments: the output is still TAP');
});

test('a passing run says nothing more and exits 0', () => {
  const { code, out } = run({ 'a.test.mjs': PASSING });
  assert.equal(code, 0);
  assert.doesNotMatch(out, /Failing tests/);
});

test('a failing todo test, or one skipped as it ran, is not a failure: no list, exit 0', () => {
  const TODO = [
    "import { test } from 'node:test';",
    "test('adds up', () => {});",
    "test('the walk sheet', { todo: true }, () => { throw new Error('not yet'); });",
    "test('a turf', async (t) => {",
    "  await t.test('its doors', { todo: 'later' }, () => { throw new Error('not yet'); });",
    "  t.todo('its outline');",
    '});',
    "test('the map', (t) => { t.skip('no tiles here'); throw new Error('no tiles'); });",
    '',
  ].join('\n');
  const { code, out } = run({ 'd.test.mjs': TODO });
  assert.equal(code, 0, out);
  assert.match(out, /^not ok \d+ - the walk sheet # TODO$/m, 'node --test reports it as a todo, not a failure');
  assert.match(out, /^not ok \d+ - the map # SKIP no tiles here$/m, 'and this one as skipped');
  assert.doesNotMatch(out, /Failing tests/);
  // And beside a real failure, only the real one is listed.
  const both = run({ 'b.test.mjs': FAILING, 'd.test.mjs': TODO });
  assert.equal(both.code, 1);
  assert.match(both.out, /# Failing tests \(2\):\n#   b\.test\.mjs:4  the door count\n#   b\.test\.mjs:7  a turf › its doors\n?$/);
});

test('a file that throws before any test is listed by its own name', () => {
  const { code, out } = run({ 'a.test.mjs': PASSING, 'c.test.mjs': "throw new Error('broken import');\n" });
  assert.equal(code, 1);
  assert.match(out, /# Failing tests \(1\):\n#   c\.test\.mjs(:\d+)?  .*c\.test\.mjs/);
});

test('npm test, test:platform and the Postgres runs end with the list; the platform and door workflows too', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  for (const s of ['test', 'test:platform']) {
    assert.match(pkg.scripts[s], /--test-reporter=tap --test-reporter-destination=stdout --test-reporter=\.\/scripts\/failing-tests\.mjs --test-reporter-destination=stdout/, s);
  }
  assert.match(pkg.scripts['test:pg'], /^node scripts\/test-pg\.mjs/);
  assert.match(pkg.scripts['test:platform:pg'], /^node scripts\/test-pg\.mjs /);
  const pg = readFileSync(join(ROOT, 'scripts/test-pg.mjs'), 'utf8');
  assert.match(pg, /failing-tests\.mjs/, 'test-pg.mjs runs each file with the reporter');
  const platform = readFileSync(join(ROOT, '.github/workflows/base-platform.yml'), 'utf8');
  assert.match(platform, /run: npm run test:platform\n/);
  assert.match(platform, /run: npm run test:platform:pg\n/);
  // The door's workflow runs its npm test's own command, with the reporter.
  const door = readFileSync(join(ROOT, '.github/workflows/base-door.yml'), 'utf8');
  const doorTest = JSON.parse(readFileSync(join(ROOT, 'apps/door/package.json'), 'utf8')).scripts.test;
  assert.equal(doorTest, 'node --test door.test.mjs');
  assert.match(door, /run: node --test --test-reporter=tap --test-reporter-destination=stdout --test-reporter=\.\.\/\.\.\/scripts\/failing-tests\.mjs --test-reporter-destination=stdout door\.test\.mjs\n/);
});

test('test-pg.mjs prints every file’s failing tests together at the end, each with its run', async () => {
  const { gather } = await import('../../scripts/failing-tests.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'failing-tests-pg-'));
  try {
    const one = join(dir, 'one.txt');
    writeFileSync(one, '\n# Failing tests (2):\n#   server/test/a.test.js:4  the door count\n#   server/test/a.test.js:9  a turf › its doors\n');
    const none = join(dir, 'none.txt');
    writeFileSync(none, '');
    assert.deepEqual(gather(one, ' (second run)'), ['#   server/test/a.test.js:4  the door count (second run)', '#   server/test/a.test.js:9  a turf › its doors (second run)']);
    assert.deepEqual(gather(none), []);
    assert.deepEqual(gather(join(dir, 'missing.txt')), [], 'a file that never ran its reporter');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('test-pg.mjs, end to end: a failing file over the wire, its failing tests at the very end, exit code 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'failing-tests-wire-'));
  try {
    const file = join(dir, 'b.test.mjs');
    writeFileSync(file, FAILING);
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts/test-pg.mjs'), file], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    assert.equal(r.status, 1, r.stderr);
    const tail = r.stdout.trimEnd().split('\n').slice(-3);
    const shown = relative(ROOT, file);
    assert.deepEqual(tail, ['# Failing tests over Postgres (2):', `#   ${shown}:4  the door count`, `#   ${shown}:7  a turf › its doors`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
