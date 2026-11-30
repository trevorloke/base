// A node --test reporter that says, at the very end, which tests failed: by
// file, line and name, so a CI log shows them without scrolling back
// through thousands of lines. It sits beside the usual TAP reporter, and its
// lines are TAP comments ("# …"), so the output is still TAP and the exit
// code is node --test's own. Nothing is printed when every test passed.
//
//   node --test --test-reporter=tap --test-reporter-destination=stdout \
//     --test-reporter=./scripts/failing-tests.mjs --test-reporter-destination=stdout <files>
//
// scripts/test-pg.mjs sends it to a file per test file and prints them all
// together at the end of the run.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';

export const HEADING = '# Failing tests';
// One failing test, as a line: '#   server/test/x.test.js:12  its name › its subtest'.
export const lineOf = ({ file, line, names }) => `#   ${file ? relative(process.cwd(), file) : '(no file)'}${line ? `:${line}` : ''}  ${names.join(' › ')}`;

// One file's list, as this reporter wrote it to a file (test-pg.mjs): its
// lines, each with what to add (" (second run)"); [] when none failed or
// the file isn't there.
export const gather = (path, add = '') => {
  let text = '';
  try { text = readFileSync(path, 'utf8'); } catch { return []; }
  return text.split('\n').filter((l) => l.startsWith('#   ')).map((l) => `${l}${add}`);
};

export default async function* failingTests(source) {
  const failed = [];
  const open = []; // the names of the tests a subtest sits in, by nesting
  for await (const event of source) {
    if (event.type !== 'test:start' && event.type !== 'test:fail' && event.type !== 'test:pass') continue;
    const d = event.data;
    if (event.type === 'test:start') { open[d.nesting] = d.name; open.length = d.nesting + 1; continue; }
    if (event.type !== 'test:fail') continue;
    // A suite fails when a test in it does: only the test itself is listed.
    // A file that failed outside any test (it threw while loading) is listed
    // under its own name.
    if (d.details?.type === 'suite') continue;
    if (d.details?.error?.failureType === 'subtestsFailed') continue;
    // A todo test that throws, or one that skipped itself and then threw,
    // is not a failure to node --test (exit code 0, '# TODO' / '# SKIP'):
    // not listed either.
    if (d.todo !== undefined || d.skip !== undefined) continue;
    failed.push({ file: d.file, line: d.line, names: [...open.slice(0, d.nesting), d.name] });
  }
  if (!failed.length) return;
  yield `\n${HEADING} (${failed.length}):\n`;
  for (const f of failed) yield `${lineOf(f)}\n`;
}
