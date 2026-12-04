// Promote and the staging records it reads, as text (GATE.md 8.1): the
// workflow files are pinned the way release-settings.test.js pins
// render.yaml. Who may push, what runs before a push, and that nothing is
// ever forced or skipped. (actionlint also passes on these files.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRules } from '../../scripts/release-gate-lib.mjs';
import { statusFor, resultFrom, plan, blocks } from '../../scripts/commit-status.mjs';
import { decide, needsRecord, shouldWalk, othersActive, patience, onLate } from '../../scripts/staging-watch.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const PROMOTE = read('.github/workflows/promote.yml');
const SUITE = read('.github/workflows/staging-suite.yml');
const CHECK = read('.github/workflows/staging-check.yml');
const PROMOTE_MD = read('docs/PROMOTE.md');
const ROLLBACK_MD = read('docs/ROLLBACK.md');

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
  assert.match(j.promote, /\n {4}if: \$\{\{ !inputs\.dry_run && github\.ref == 'refs\/heads\/main' \}\}\n/, 'dry_run skips promote; only a run from main promotes');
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

test('the rules Promote reads: 1 hour on staging (the owner, Dec 4, 2026), never below 1, and the stage-1 checks', () => {
  const rules = loadRules(JSON.parse(read('release-gate.json')));
  assert.equal(rules.soakHours, 1);
  assert.equal(rules.soakFloorHours, 1);
  assert.equal(rules.ciCheck, 'base-win', 'the CI check keeps its name');
  for (const id of ['main', 'ff', 'ci', 'live', 'soak', 'suite', 'check', 'when', 'ok']) assert.ok(rules.require.includes(id), id);
  // The owner's decision, Dec 2, 2026: starting Promote is the approval (G-OK still checks the environment exists).
  assert.equal(rules.approval, 'start');
  assert.throws(() => loadRules({ ...rules, approval: 'maybe' }), /reviewer.*start/);
  assert.equal(rules.tuesdayDeploy, false);
  assert.throws(() => loadRules({ ...rules, soakFloorHours: 0.5 }), /never below 1/);
  assert.throws(() => loadRules({ ...rules, require: [...rules.require, 'vibes'] }), /not a check/);
});

test('Staging suite: after each push to main and every 15 minutes; it may write statuses, deployments and its issue', () => {
  assert.match(SUITE, /on:\n {2}push:\n {4}branches: \[main\]\n {2}schedule:\n {4}- cron: '7,22,37,52 \* \* \* \*'/);
  assert.match(SUITE, /workflow_dispatch:/);
  for (const p of ['contents: read', 'statuses: write', 'deployments: write', 'issues: write']) assert.match(SUITE, new RegExp(`\\n {2}${p}\\n`), p);
  assert.match(SUITE, /concurrency:\n {2}group: \$\{\{ [^\n]*'staging-suite' \}\}/);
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

// ── Review fixes (b13/gate review, Nov 30) ──

test('Promote: one promote job at a time, but a waiting approval never holds up a gate or a dry run', () => {
  const top = PROMOTE.slice(0, PROMOTE.indexOf('\njobs:\n'));
  assert.doesNotMatch(top, /^concurrency:/m, 'no workflow-wide queue');
  const j = jobs(PROMOTE);
  assert.match(j.promote, /\n {4}concurrency:\n {6}group: promote\n {6}cancel-in-progress: false\n/);
  assert.doesNotMatch(j.gate, /concurrency:/);
  assert.match(PROMOTE_MD, /\*\*Review deployments\*\* → \*\*Reject\*\*/, 'the checklist says how to clear a waiting run');
});

test('Promote: production moves first, then the release tag, so a failed fast-forward leaves no tag on a commit that never shipped', () => {
  const p = jobs(PROMOTE).promote;
  const ff = p.indexOf('git push origin "$SHA:refs/heads/production"');
  const tag = p.indexOf('git push origin "refs/tags/$TAG"');
  const guard = p.indexOf('git merge-base --is-ancestor origin/production "$SHA"');
  assert.ok(guard > 0 && ff > guard && tag > ff, `guard ${guard}, production ${ff}, tag ${tag}`);
});

test('Promote: the gate after approval knows it is after approval (it reads this run’s approval)', () => {
  const p = jobs(PROMOTE).promote;
  assert.match(p, /GATE_EXPECT_SHA: \$\{\{ needs\.gate\.outputs\.sha \}\}/);
  assert.match(p, /\n {6}actions: read\n/, 'reading a run’s approvals needs actions: read');
});

test('the urgent-fix and fix-forward steps put the -fix note in the fix’s own pull request, before Promote', () => {
  const urgent = PROMOTE_MD.slice(PROMOTE_MD.indexOf('## An urgent fix'));
  const step1 = urgent.slice(urgent.indexOf('1. '), urgent.indexOf('2. '));
  assert.match(step1, /docs\/releases\/<yyyy-mm-dd>-fix\.md/);
  assert.match(step1, /same\s+pull request/);
  assert.doesNotMatch(urgent.slice(urgent.indexOf('3. ')), /Add `docs\/releases/, 'never a note after Promote');
  const forward = ROLLBACK_MD.slice(ROLLBACK_MD.indexOf('## 2. Fix forward'), ROLLBACK_MD.indexOf('## 3.'));
  assert.match(forward, /-fix\.md/);
  assert.ok(forward.indexOf('-fix.md') < forward.indexOf('Promote with'), 'the note before Promote');
  assert.match(jobs(PROMOTE).after, /-fix\.md/, 'the rollback card says so too');
  assert.match(PROMOTE_MD, /before 12:00[^\n]*\n?[^\n]*accept: when/i, 'approving after Friday noon is refused: the checklist says so');
});

test('Staging suite: scheduled catch-ups queue apart from pushes and runs by hand; reading other runs needs actions: read', () => {
  assert.match(SUITE, /concurrency:\n {2}group: \$\{\{ github\.event_name == 'schedule' && 'staging-suite-catchup' \|\| 'staging-suite' \}\}\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'push' \}\}/);
  assert.match(SUITE, /\n {2}actions: read\n/);
  assert.doesNotMatch(SUITE, /cache: npm/, 'no cache restored on the 96 scheduled runs a day');
});

test('Staging suite: nothing is recorded by a cancelled run; the check fails the job only on what Promote can never accept', () => {
  const w = jobs(SUITE).watch;
  for (const name of ['Record the walk on the commit', 'Check staging', 'Record the check on the commit']) {
    const at = w.indexOf(`- name: ${name}`);
    assert.ok(at > 0, name);
    assert.match(w.slice(at, at + 200), /if: \$\{\{ !cancelled\(\) && steps\.watch\.outputs\.walk == 'true' \}\}/, name);
  }
  const check = w.slice(w.indexOf('- name: Check staging'), w.indexOf('- name: Record the check'));
  assert.match(check, /\| tee staging-check\.txt \|\| true/, 'its exit code (1 on any finding) is not the verdict here');
  assert.match(w, /commit-status\.mjs staging-check staging-check\.txt --sha "\$SHA" --fail-if-blocking/);
  assert.match(w, /commit-status\.mjs staging-suite staging-walk\.txt --sha "\$SHA" --fail-if-blocking/);
  assert.doesNotMatch(w, /The staging suite failed on \$\{sha7\}/, 'no blanket words: the issue says what was found, by class');
  assert.match(w, /Promote never accepts those/);
  assert.match(w, /A release may accept these with a reason \(accept: check-findings\)/);
});

test('the watcher: a scheduled run looks once, walks a commit with no walk yet or one whose walk errored (up to 3 times), and stays quiet when staging is down', () => {
  const st = (state, at) => ({ context: 'staging-suite', state, created_at: at });
  assert.equal(shouldWalk({ event: 'push', statuses: [st('success', '2026-11-30T10:00:00Z')] }), true);
  assert.equal(shouldWalk({ event: 'workflow_dispatch', statuses: [] }), true);
  assert.equal(shouldWalk({ event: 'schedule', statuses: [] }), true, 'no walk yet');
  assert.equal(shouldWalk({ event: 'schedule', statuses: [{ context: 'staging-check', state: 'failure' }] }), true);
  assert.equal(shouldWalk({ event: 'schedule', statuses: [st('error', '2026-11-30T10:00:00Z')] }), true, 'a late deploy or an install that broke off');
  assert.equal(shouldWalk({ event: 'schedule', statuses: [st('success', '2026-11-30T11:00:00Z'), st('error', '2026-11-30T10:00:00Z')] }), false, 'the newest decides');
  assert.equal(shouldWalk({ event: 'schedule', statuses: [st('error', '2026-11-30T10:00:00Z'), st('success', '2026-11-30T09:00:00Z')].reverse() }), true, 'whatever order GitHub lists them in');
  assert.equal(shouldWalk({ event: 'schedule', statuses: [st('failure', '2026-11-30T10:00:00Z')] }), false, 'a real failure waits for a fix or a run by hand');
  assert.equal(shouldWalk({ event: 'schedule', statuses: [st('error', '1'), st('error', '2'), st('error', '3')] }), false, 'three errors: by hand from here');
  assert.equal(patience('schedule', 30 * 60_000), 0, 'a scheduled run looks once');
  assert.equal(patience('push', 30 * 60_000), 30 * 60_000);
  assert.deepEqual(onLate({ event: 'schedule', wanted: null }), { status: false, exit: 0 }, 'staging down: no status, no issue (the daily check covers health)');
  assert.deepEqual(onLate({ event: 'push', wanted: 'a'.repeat(40) }), { status: true, exit: 1 });
  assert.deepEqual(onLate({ event: 'workflow_dispatch', wanted: null }), { status: false, exit: 1 });
  const runs = [{ id: 5, status: 'in_progress' }, { id: 6, status: 'queued' }];
  assert.equal(othersActive(runs, 5), true);
  assert.equal(othersActive([{ id: 5, status: 'in_progress' }], 5), false, 'only itself');
  assert.equal(othersActive([{ id: 7, status: 'completed' }], 5), false);
});

test('commit statuses land on the commit the walk or the check actually saw; a mismatch marks the watched one error', () => {
  const X = 'a'.repeat(40); const Y = 'b'.repeat(40);
  const r = { sha: Y, code: 0, content: 1, setting: 0, owner: 0 };
  assert.deepEqual(plan({ context: 'staging-check', result: { ...r, sha: X }, given: X }), [{ sha: X, state: 'failure', description: 'code 0 · content 1 · setting 0 · owner 0' }]);
  const two = plan({ context: 'staging-check', result: r, given: X });
  assert.deepEqual(two[0], { sha: Y, state: 'failure', description: 'code 0 · content 1 · setting 0 · owner 0' }, 'Y’s findings on Y');
  assert.equal(two[1].sha, X);
  assert.equal(two[1].state, 'error');
  assert.match(two[1].description, /staging moved to bbbbbbb during the run; run it again: Actions → Staging suite → Run workflow/);
  assert.deepEqual(plan({ context: 'staging-suite', result: { sha: null, passed: 3, total: 3 }, given: X }), [{ sha: X, state: 'success', description: '3 of 3 steps passed' }]);
  assert.deepEqual(plan({ context: 'staging-suite', result: null, given: X }), [{ sha: X, state: 'error', description: 'the walk did not finish' }]);
  assert.deepEqual(plan({ context: 'staging-suite', result: null, given: '' }), []);
  // What fails the job (and opens the issue): only what Promote never accepts.
  assert.equal(blocks('staging-check', { code: 0, content: 3, setting: 1 }), false);
  assert.equal(blocks('staging-check', { code: 1, content: 0, setting: 0 }), true);
  assert.equal(blocks('staging-check', null), true, 'the check broke off');
  assert.equal(blocks('staging-suite', { passed: 18, total: 19 }), true);
  assert.equal(blocks('staging-suite', { passed: 19, total: 19 }), false);
  assert.equal(blocks('staging-suite', null), true);
});

// ── Who may release (Dec 3, 2026) ──

import { spawnSync } from 'node:child_process';

const whoStep = (job) => {
  const at = job.indexOf('- name: Who may release');
  assert.ok(at > 0, 'the step is there');
  return job.slice(at, job.indexOf('\n      - ', at + 1));
};

test('Promote: the gate and promote jobs both check who started the run, before anything else', () => {
  const j = jobs(PROMOTE);
  for (const name of ['gate', 'promote']) {
    const steps = j[name].slice(j[name].indexOf('\n    steps:\n'));
    const first = steps.indexOf('\n      - ');
    assert.equal(steps.slice(first).search(/\n {6}- (?:name|uses):/), 0);
    assert.ok(steps.indexOf('- name: Who may release') < steps.indexOf('actions/checkout'), `${name}: before checkout`);
    const step = whoStep(j[name]);
    assert.match(step, /ACTOR: \$\{\{ github\.actor \}\}/);
    assert.match(step, /TRIGGERING: \$\{\{ github\.triggering_actor \}\}/);
    assert.match(step, /ALLOWED: \$\{\{ vars\.RELEASE_ACTORS \|\| github\.repository_owner \}\}/, 'the variable, or the owner when unset');
  }
  assert.equal(whoStep(j.gate), whoStep(j.promote), 'the same check in both');
  assert.match(PROMOTE_MD, /RELEASE_ACTORS/);
});

test('PROMOTE.md tells the truth about who may release', () => {
  const md = PROMOTE_MD.replace(/\s+/g, ' ');
  // The step splits the list on commas and spaces alike.
  assert.match(md, /comma or space separated/);
  // A dry run by an account not on the list stops too.
  assert.match(md, /dry run/i);
  // Unset in an organisation's repository, the owner is the organisation: no one may release.
  assert.match(md, /organisation/);
  // The step is a check inside the workflow; the settings that hold it are named.
  assert.match(md, /only from `main`/);
  assert.match(md, /`production` branch/);
});

test('Promote: the who-may-release check passes only for accounts on the list, and fails with a clear error', () => {
  const script = runs(whoStep(jobs(PROMOTE).gate))[0];
  const run = (env) => spawnSync('bash', ['-c', script], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  const ok = (env) => assert.equal(run(env).status, 0, JSON.stringify(env));
  const no = (env) => {
    const r = run(env);
    assert.equal(r.status, 1, JSON.stringify(env));
    assert.match(r.stdout, /::error::.*(may not run Promote|No one may release)/);
  };
  ok({ ACTOR: 'owner', TRIGGERING: 'owner', ALLOWED: 'owner' });
  ok({ ACTOR: 'Owner', TRIGGERING: 'OWNER', ALLOWED: 'owner' }, 'logins are not case sensitive');
  ok({ ACTOR: 'b', TRIGGERING: 'b', ALLOWED: 'a, b ,c' });
  ok({ ACTOR: 'b', TRIGGERING: 'a', ALLOWED: 'a b' });
  no({ ACTOR: 'builder', TRIGGERING: 'builder', ALLOWED: 'owner' });
  no({ ACTOR: 'owner', TRIGGERING: 'builder', ALLOWED: 'owner' }, 'a re-run by someone else');
  no({ ACTOR: 'own', TRIGGERING: 'own', ALLOWED: 'owner' }, 'no partial match');
  no({ ACTOR: 'owner-bot', TRIGGERING: 'owner-bot', ALLOWED: 'owner' });
  no({ ACTOR: 'a', TRIGGERING: 'a', ALLOWED: ' , ' });
  no({ ACTOR: '', TRIGGERING: '', ALLOWED: 'owner' });
  no({ ACTOR: 'x[bot]', TRIGGERING: 'x[bot]', ALLOWED: 'x' });
  ok({ ACTOR: 'x[bot]', TRIGGERING: 'x[bot]', ALLOWED: 'x[bot]' });
});
