// Promote and the staging records it reads, as text (GATE.md 8.1): the
// workflow files are pinned the way release-settings.test.js pins
// render.yaml. Who may push, what runs before a push, and that nothing is
// ever forced or skipped. (actionlint also passes on these files.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRules } from '../../scripts/release-gate-lib.mjs';
import { statusFor, resultFrom } from '../../scripts/commit-status.mjs';
import { decide, needsRecord } from '../../scripts/staging-watch.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const PROMOTE = read('.github/workflows/promote.yml');
const SUITE = read('.github/workflows/staging-suite.yml');
const CHECK = read('.github/workflows/staging-check.yml');

// The jobs of a workflow, each as its own text.
const jobs = (yml) => {
  const body = yml.slice(yml.indexOf('\njobs:\n') + 7);
  const out = {};
  const re = /^ {2}([\w-]+):\n/gm;
  const marks = [...body.matchAll(re)];
  marks.forEach((m, i) => { out[m[1]] = body.slice(m.index, marks[i + 1]?.index ?? body.length); });
  return out;
};
// Every command a workflow runs (one-line run: and run: | blocks).
const runs = (yml) => {
  const out = [];
  const lines = yml.split('\n');
  lines.forEach((l, i) => {
    const m = /^(\s*)(?:- )?run: (.*)$/.exec(l);
    if (!m) return;
    if (m[2].trim() !== '|') { out.push(m[2]); return; }
    const block = [];
    for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || lines[j].search(/\S/) > m[1].length); j += 1) block.push(lines[j]);
    out.push(block.join('\n'));
  });
  return out;
};

test('the workflow files are plain YAML: spaces, no tabs', () => {
  for (const [name, text] of [['promote', PROMOTE], ['staging-suite', SUITE], ['staging-check', CHECK]]) {
    assert.ok(!text.includes('\t'), `${name}: no tab`);
    assert.match(text, /^name: /m, name);
    assert.match(text, /^on:\n/m, name);
    assert.match(text, /^jobs:\n/m, name);
  }
});

test('Promote: its inputs (ref, soak_hours, accept, reason, dry_run) and one run at a time', () => {
  for (const k of ['ref', 'soak_hours', 'accept', 'reason', 'dry_run']) assert.match(PROMOTE, new RegExp(`\\n {6}${k}:\\n`), k);
  assert.match(PROMOTE, /dry_run:\n\s+description: "Only show the report; promote nothing"\n\s+type: boolean\n\s+default: false/);
  assert.match(PROMOTE, /reason:\n\s+description: "[^"]*Visible to anyone: no client names"/);
  assert.match(PROMOTE, /concurrency:\n\s+group: promote\n\s+cancel-in-progress: false/);
  assert.match(PROMOTE, /^permissions: \{\}$/m, 'nothing by default: each job says what it may do');
  assert.deepEqual(Object.keys(jobs(PROMOTE)), ['gate', 'promote', 'after']);
});

test('Promote: only the promote job may write, and it waits for the production environment', () => {
  const j = jobs(PROMOTE);
  assert.match(j.promote, /\n {4}environment: production\n/);
  assert.match(j.promote, /\n {6}contents: write\n/);
  for (const name of ['gate', 'after']) {
    assert.doesNotMatch(j[name], /: write/, `${name} writes nothing`);
    assert.doesNotMatch(j[name], /environment:/, name);
  }
  assert.match(j.promote, /\n {4}needs: gate\n/);
  assert.match(j.promote, /\n {4}if: \$\{\{ !inputs\.dry_run \}\}\n/, 'dry_run skips promote');
});

test('Promote: the gate job runs release-gate.mjs --for production and pushes nothing', () => {
  const j = jobs(PROMOTE);
  assert.ok(runs(j.gate).some((r) => r.includes('node scripts/release-gate.mjs --for production')));
  assert.doesNotMatch(j.gate, /git push|git tag/);
  assert.match(j.gate, /fetch-depth: 0/);
});

test('Promote: after approval the gate runs again on the same commit, before any push; the fast-forward guard stays', () => {
  const p = jobs(PROMOTE).promote;
  const gateAt = p.indexOf('node scripts/release-gate.mjs --for production');
  const pushAt = p.indexOf('git push');
  assert.ok(gateAt > 0 && pushAt > gateAt, 'the gate, then a push');
  assert.match(p, /GATE_REF: \$\{\{ needs\.gate\.outputs\.sha \}\}/);
  assert.match(p, /GATE_EXPECT_SHA: \$\{\{ needs\.gate\.outputs\.sha \}\}/);
  assert.match(p, /git merge-base --is-ancestor origin\/production "\$SHA"/);
  assert.match(p, /git push origin "\$SHA:refs\/heads\/production"/);
  // What is pushed is the commit the gate passed, never a branch name.
  for (const r of runs(p)) for (const push of r.match(/git push[^\n]*/g) || []) assert.match(push, /"\$SHA:refs\/heads\/production"|"refs\/tags\/\$TAG"/, push);
});

test('no workflow forces a push, and no run line holds an input (they go through env)', () => {
  for (const [name, text] of [['promote', PROMOTE], ['staging-suite', SUITE], ['staging-check', CHECK]]) {
    for (const r of runs(text)) {
      assert.doesNotMatch(r, /git push[^\n]*(--force|\s-f\b|\s\+[\w$"]|--delete|\s:refs)/, `${name}: ${r}`);
      assert.doesNotMatch(r, /\$\{\{/, `${name}: an expression inside a command: ${r.slice(0, 120)}`);
    }
  }
});

test('the rules Promote reads: 24 hours, never below 1, and the stage-1 checks', () => {
  const rules = loadRules(JSON.parse(read('release-gate.json')));
  assert.equal(rules.soakHours, 24);
  assert.equal(rules.soakFloorHours, 1);
  assert.equal(rules.ciCheck, 'base-win', 'the CI check keeps its name');
  for (const id of ['main', 'ff', 'ci', 'live', 'soak', 'suite', 'check', 'when', 'ok']) assert.ok(rules.require.includes(id), id);
  assert.equal(rules.tuesdayDeploy, false);
  assert.throws(() => loadRules({ ...rules, soakFloorHours: 0.5 }), /never below 1/);
  assert.throws(() => loadRules({ ...rules, require: [...rules.require, 'vibes'] }), /not a check/);
});

test('Staging suite: after each push to main and every 15 minutes; it may write statuses, deployments and its issue', () => {
  assert.match(SUITE, /on:\n {2}push:\n {4}branches: \[main\]\n {2}schedule:\n {4}- cron: '7,22,37,52 \* \* \* \*'/);
  assert.match(SUITE, /workflow_dispatch:/);
  for (const p of ['contents: read', 'statuses: write', 'deployments: write', 'issues: write']) assert.match(SUITE, new RegExp(`\\n {2}${p}\\n`), p);
  assert.match(SUITE, /concurrency:\n {2}group: staging-suite/);
  const w = jobs(SUITE).watch;
  const order = ['node scripts/staging-watch.mjs', 'node scripts/staging-walk.mjs', 'commit-status.mjs staging-suite', 'node scripts/staging-check.mjs', 'commit-status.mjs staging-check'];
  const at = order.map((s) => w.indexOf(s));
  assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])), `in order: ${at}`);
  assert.match(w, /labels: \['staging-suite'\], assignees: \[context\.repo\.owner\]/);
});

test('Staging check: it sets the status staging-check every run, pass or fail', () => {
  assert.match(CHECK, /\n {2}statuses: write\n/);
  assert.match(CHECK, /- name: Record the result on the commit\n\s+if: always\(\)\n[\s\S]*?run: node scripts\/commit-status\.mjs staging-check staging-check\.txt/);
  assert.match(CHECK, /holds up a release only for findings of class `code`/);
  assert.doesNotMatch(CHECK, /It never holds up a release/);
});

test('commit statuses from RESULT lines: the check by class, the walk by steps', () => {
  const r = resultFrom('FAIL  x\nRESULT {"sha":null,"commit":"34a4194","code":0,"content":1,"setting":0,"owner":1,"notes":0}\n');
  assert.deepEqual(statusFor('staging-check', r), { state: 'failure', description: 'code 0 · content 1 · setting 0 · owner 1' });
  assert.deepEqual(statusFor('staging-check', { code: 0, content: 0, setting: 0, owner: 1 }), { state: 'success', description: 'passed · owner steps 1' });
  assert.deepEqual(statusFor('staging-check', { code: 0, content: 0, setting: 0, owner: 0 }), { state: 'success', description: 'passed' });
  assert.equal(statusFor('staging-check', null).state, 'error');
  assert.deepEqual(statusFor('staging-suite', { passed: 19, total: 19 }), { state: 'success', description: '19 of 19 steps passed' });
  assert.deepEqual(statusFor('staging-suite', { passed: 17, total: 19 }), { state: 'failure', description: '17 of 19 steps passed' });
  assert.equal(statusFor('staging-suite', { passed: 0, total: 0 }).state, 'failure');
  assert.equal(resultFrom('no result here'), null);
});

test('the watcher: ready when staging runs the commit, superseded by a later one, else wait; one record per new commit', () => {
  const A = 'a'.repeat(40); const B = 'b'.repeat(40);
  const later = (x, y) => x === A && y === B;
  assert.equal(decide({ wanted: A, health: { env: 'staging', sha: A }, isAncestor: later }), 'ready');
  assert.equal(decide({ wanted: A, health: { env: 'staging', sha: B }, isAncestor: later }), 'superseded');
  assert.equal(decide({ wanted: B, health: { env: 'staging', sha: A }, isAncestor: later }), 'wait', 'still deploying');
  assert.equal(decide({ wanted: A, health: null, isAncestor: later }), 'wait', 'not answering');
  assert.equal(decide({ wanted: A, health: { env: 'production', sha: A }, isAncestor: later }), 'wait');
  assert.equal(decide({ wanted: null, health: { env: 'staging', sha: B }, isAncestor: later }), 'ready', 'a scheduled run: whatever staging runs');
  assert.equal(needsRecord([], A), true);
  assert.equal(needsRecord([{ sha: B }, { sha: A }], A), true, 'A again after B: a new record, so the clock restarts');
  assert.equal(needsRecord([{ sha: A }, { sha: B }], A), false, 'a restart on the same commit: the record stands');
});
