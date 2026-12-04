// The release gate (GATE.md 2, 8.1): the pure rules in
// scripts/release-gate-lib.mjs, over made-up GitHub, git and health answers.
// Each test name is the scenario. Promote runs the same functions against
// the real ones (scripts/release-gate.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  loadRules, parseInputs, docsOnly, pacific, whenCheck, soakStart, parseCheck, parseNote,
  evaluate, report, releaseTag, gather, CHECK_IDS, ACCEPTABLE,
} from '../../scripts/release-gate-lib.mjs';
import { classify, addedLines } from '../../scripts/risk-class.mjs';

const SHIPPED = loadRules(JSON.parse(readFileSync(new URL('../../release-gate.json', import.meta.url), 'utf8')));
// Most tests below use G-OK's reviewer mode (GitHub waits for a required
// reviewer); the shipped mode, start, has its own tests at the end.
// The soak tests below run on a 24-hour soak, the rule's old value, to
// exercise its boundaries; what ships (1 hour, Dec 4, 2026) is checked in
// promote-workflow.test.js.
const RULES = loadRules({ ...SHIPPED, approval: 'reviewer', soakHours: 24 });
const H = 3600_000;
const sha = (c) => c.repeat(40).slice(0, 40);
const T = sha('a');
const OLD = sha('0');
const X = sha('c');
// Wednesday 2 December 2026, 10:00 in Vancouver. B.C. stays on UTC-7 all
// year from March 2026 (server/lib/tzcheck.js), so that is 17:00 UTC.
const WED = Date.parse('2026-12-02T17:00:00Z');
// Monday 30 November 2026, 10:00 in Vancouver.
const MON_CLASS = Date.parse('2026-11-30T17:00:00Z');

const NOTE = '```json\n{"release":"2026-12-04","items":[{"kind":"fix","text":"Path to win shows its numbers again."},{"kind":"change","text":"Subscribers shows who left lists."}],"next":[],"ok":"Announced by hand on Nov 30"}\n```\n\nLonger words.\n';

// The same note, named for another day (a note is named for the day it
// reaches production: G-NOTE refuses any other day).
const noteOn = (day) => NOTE.replace('"release":"2026-12-04"', `"release":"${day}"`);
// The note a release promoted at `now` carries: named for that day in Vancouver.
const noteAt = (now) => { const day = pacific(now, RULES.tz).date; return { path: `docs/releases/${day}.md`, text: noteOn(day) }; };

// Everything right: staging has run T for 30 hours and every record says so.
const good = (over = {}) => ({
  for: 'production',
  rules: RULES,
  now: WED,
  inputs: parseInputs({}, RULES),
  target: { sha: T, subject: 'Merge pull request #31 from trevorloke/w1/gate' },
  main: { contains: true },
  branch: { name: 'production', sha: OLD, ff: true },
  staging: { reachable: true, ok: true, env: 'staging', sha: T, startedAt: new Date(WED - 31 * H).toISOString() },
  chain: { ok: true, commits: [T], docsFiles: [] },
  deployments: [{ sha: T, created_at: new Date(WED - 30 * H).toISOString(), same: true }, { sha: OLD, created_at: new Date(WED - 80 * H).toISOString(), same: false }],
  checkRuns: { 'base-win': 'success', 'browser-smoke': 'success' },
  statuses: {
    'staging-suite': { state: 'success', description: '11 of 11 steps passed', sha: T },
    'staging-check': { state: 'success', description: 'passed', sha: T, created_at: new Date(WED - 2 * H).toISOString() },
    'browser-full': { state: 'success', description: 'passed', sha: T },
    'demo-check': { state: 'success', description: 'passed', sha: T },
  },
  demo: { reachable: true, ok: true, sha: T },
  merges: [{ sha: T, subject: 'Merge pull request #31 from trevorloke/w1/gate', date: '2026-11-30T17:00:00Z', infra: false, riskData: false, labels: [], body: '' }],
  notes: { fresh: [noteAt(over.now ?? WED)], builder: false, whatsnew: null },
  features: null,
  environment: { exists: true, reviewers: 1 },
  ...over,
});
const result = (ev, id) => ev.results.find((r) => r.id === id);
const failed = (ev) => ev.results.filter((r) => r.state === 'fail').map((r) => r.id);

test('the table has 16 checks and the overridable ones are named', () => {
  assert.equal(CHECK_IDS.length, 16);
  assert.deepEqual(Object.keys(ACCEPTABLE).sort(), ['check-findings', 'class', 'demo', 'demo-check', 'soak', 'when']);
});

test('everything right: Promote may go ahead, and the report says each line in plain words', () => {
  const ev = evaluate(good());
  assert.deepEqual(failed(ev), []);
  assert.equal(ev.pass, true);
  assert.equal(ev.target, T);
  const text = report(ev);
  assert.match(text, /✓ On main/);
  assert.match(text, /✓ On staging for 31 h 00 m \(needs 24 h\)/, 'from startedAt, an hour before the watcher wrote its record');
  assert.match(text, /✓ Release note 2026-12-02, today in Vancouver: 1 fix, 0 new, 1 change/);
  assert.match(text, /– Browser tests, quick set, passed — not required yet/);
  assert.match(text, /Promote may go ahead/);
});

test('each required check fails with its plain-words message', () => {
  const cases = [
    ['main', { main: { contains: false } }, /not on main/],
    ['ff', { branch: { name: 'production', sha: OLD, ff: false } }, /production has commits/],
    ['ff', { branch: { name: 'production', sha: T, ff: true } }, /production already runs aaaaaaa: nothing new to promote/],
    ['ci', { checkRuns: { 'base-win': 'failure' } }, /Tests \(base-win\) have not passed on aaaaaaa \(it is: failure\)/],
    ['ci', { checkRuns: {} }, /it is: none/],
    ['suite', { statuses: { ...good().statuses, 'staging-suite': { state: 'failure', description: '9 of 11 steps passed', sha: T } } }, /walk-through failed: 9 of 11 steps passed/],
    ['suite', { statuses: { ...good().statuses, 'staging-suite': null } }, /has not run on aaaaaaa/],
    ['check', { statuses: { ...good().statuses, 'staging-check': null } }, /The staging check has not run on aaaaaaa; run Actions → Staging check → Run workflow/],
    ['note', { notes: { fresh: [], builder: false } }, /No new release note/],
    ['note', { notes: { fresh: [{ path: 'docs/releases/2026-12-04.md', text: 'no block' }], builder: false } }, /2026-12-04\.md: it must start with a ```json block/],
    ['ok', { environment: { exists: false } }, /Settings → Environments → New environment → production → Required reviewers/],
    ['ok', { environment: { exists: true, reviewers: 0 } }, /no required reviewer/],
    ['when', { now: Date.parse('2026-12-05T18:00:00Z') }, /Saturday/],
  ];
  for (const [id, over, words] of cases) {
    const ev = evaluate(good(over));
    assert.ok(failed(ev).includes(id), `${id}: ${failed(ev)}`);
    assert.equal(ev.pass, false, id);
    assert.match(result(ev, id).message, words, id);
  }
});

test('the browser checks are reported but not required at stage 1; at stage 2 they block and cannot be accepted', () => {
  const off = good({ checkRuns: { 'base-win': 'success', 'browser-smoke': 'failure' }, statuses: { ...good().statuses, 'browser-full': null } });
  let ev = evaluate(off);
  assert.equal(ev.pass, true);
  assert.equal(result(ev, 'smoke').state, 'not-required');
  assert.match(result(ev, 'smoke').message, /it is: failure/);
  const stage2 = loadRules({ ...RULES, require: [...RULES.require, 'smoke', 'full'] });
  ev = evaluate({ ...off, rules: stage2 });
  assert.deepEqual(failed(ev).sort(), ['full', 'smoke']);
  ev = evaluate({ ...off, rules: stage2, inputs: parseInputs({ accept: 'smoke', reason: 'The browser runner is down today, sorry' }, stage2) });
  assert.match(report(ev), /“smoke” cannot be overridden/);
  assert.equal(ev.pass, false);
});

test('soak boundaries: 23 h 59 m fails and 24 h 00 m passes', () => {
  const at = (ms) => good({ deployments: [{ sha: T, created_at: new Date(WED - ms).toISOString(), same: true }], staging: { ...good().staging, startedAt: new Date(WED - ms + 60_000).toISOString() } });
  let ev = evaluate(at(24 * H - 60_000));
  assert.deepEqual(failed(ev), ['soak']);
  assert.match(result(ev, 'soak').message, /On staging for 23 h 59 m; needs 24 h\. Wait until Wed 10:01, or set soak_hours \(at least 1\) with a reason\./);
  ev = evaluate(at(24 * H));
  assert.deepEqual(failed(ev), []);
});

test('soak_hours 1 with a reason passes at 1 h 00 m; 0.5 is refused; no reason or 19 characters is refused', () => {
  const oneHour = { deployments: [{ sha: T, created_at: new Date(WED - H).toISOString(), same: true }], staging: { ...good().staging, startedAt: new Date(WED - H).toISOString() } };
  const reason = 'Path to win blank for managers since this morning';
  let ev = evaluate(good({ ...oneHour, inputs: parseInputs({ soak_hours: '1', reason }, RULES) }));
  assert.deepEqual(failed(ev), []);
  assert.equal(result(ev, 'soak').state, 'pass');
  assert.deepEqual(ev.overrides, ['soak_hours 1 (normally 24)']);
  assert.match(report(ev), /Overrides: soak_hours 1 \(normally 24\)\. Reason: Path to win blank/);
  assert.match(parseInputs({ soak_hours: '0.5', reason }, RULES).errors[0], /soak_hours must be at least 1/);
  assert.match(parseInputs({ soak_hours: 'soon', reason }, RULES).errors[0], /soak_hours must be a number of hours/);
  assert.match(parseInputs({ soak_hours: '1' }, RULES).errors[0], /Write why you are overriding \(at least 20 characters\)\./);
  assert.match(parseInputs({ soak_hours: '1', reason: 'x'.repeat(19) }, RULES).errors[0], /at least 20 characters/);
  assert.deepEqual(parseInputs({ soak_hours: '1', reason: 'x'.repeat(20) }, RULES).errors, []);
  ev = evaluate(good({ ...oneHour, inputs: parseInputs({ soak_hours: '0.5', reason }, RULES) }));
  assert.equal(ev.pass, false, 'Promote never goes below the floor');
  // accept: soak means the floor, never no soak at all.
  ev = evaluate(good({ deployments: [{ sha: T, created_at: new Date(WED - 30 * 60_000).toISOString(), same: true }], staging: { ...good().staging, startedAt: new Date(WED - 30 * 60_000).toISOString() }, inputs: parseInputs({ accept: 'soak', reason }, RULES) }));
  assert.deepEqual(failed(ev), ['soak']);
  assert.match(result(ev, 'soak').message, /needs 1 h/);
  // Longer than 24 is not an override.
  assert.deepEqual(parseInputs({ soak_hours: '48' }, RULES).errors, []);
});

test('the soak start: from the deployment record', () => {
  const s = soakStart({ deployments: good().deployments, staging: { sha: T, startedAt: new Date(WED - 20 * H).toISOString() }, target: T });
  assert.equal(s.start, WED - 30 * H);
  assert.equal(s.from, 'deployment');
  assert.equal(s.targetSeen, true);
  assert.equal(s.restartedAt, WED - 20 * H, 'a restart on the same commit is noted, not counted');
});

test('the soak start: from startedAt when the watcher saw the deploy late', () => {
  const s = soakStart({
    deployments: [{ sha: T, created_at: new Date(WED - 20 * H).toISOString(), same: true }, { sha: OLD, created_at: new Date(WED - 40 * H).toISOString(), same: false }],
    staging: { sha: T, startedAt: new Date(WED - 25 * H).toISOString() }, target: T,
  });
  assert.equal(s.start, WED - 25 * H);
  assert.equal(s.from, 'startedAt');
  // Not when startedAt is before the previous commit's record (a stale clock).
  const t = soakStart({
    deployments: [{ sha: T, created_at: new Date(WED - 20 * H).toISOString(), same: true }, { sha: OLD, created_at: new Date(WED - 22 * H).toISOString(), same: false }],
    staging: { sha: T, startedAt: new Date(WED - 25 * H).toISOString() }, target: T,
  });
  assert.equal(t.start, WED - 20 * H);
  // With no record at all yet (before the watcher's first run), startedAt alone.
  const u = soakStart({ deployments: [], staging: { sha: T, startedAt: new Date(WED - 26 * H).toISOString() }, target: T });
  assert.equal(u.start, WED - 26 * H);
});

test('the soak start: a restart on the same commit does not reset the clock; another commit in between does', () => {
  const restarted = evaluate(good({ staging: { ...good().staging, startedAt: new Date(WED - 2 * H).toISOString() } }));
  assert.equal(restarted.pass, true);
  assert.match(report(restarted), /Staging restarted at Wed 08:00; Render → base-win-staging → Events says why/);
  const between = evaluate(good({ deployments: [
    { sha: T, created_at: new Date(WED - 3 * H).toISOString(), same: true },
    { sha: X, created_at: new Date(WED - 10 * H).toISOString(), same: false },
    { sha: T, created_at: new Date(WED - 30 * H).toISOString(), same: true },
  ], staging: { ...good().staging, startedAt: new Date(WED - 3 * H).toISOString() } }));
  assert.deepEqual(failed(between), ['soak']);
  assert.match(result(between, 'soak').message, /On staging for 3 h 00 m/);
});

test('docs-only chains: README.md and docs/x.md pass; docs/releases/… or any .js is not docs-only', () => {
  assert.equal(docsOnly(['README.md', 'docs/x.md', 'docs/img/a.png', 'apps/front/NOTES.md'], RULES.docsOnly), true);
  assert.equal(docsOnly(['docs/releases/2026-12-04.md'], RULES.docsOnly), false);
  assert.equal(docsOnly(['README.md', 'server/index.js'], RULES.docsOnly), false);
  assert.equal(docsOnly([], RULES.docsOnly), true);
});

test('G-CHECK: code 0 · content 2 with accept check-findings passes; code 1 fails whatever is accepted; none fails', () => {
  assert.deepEqual(parseCheck('code 0 · content 2 · setting 0 · owner 1'), { code: 0, content: 2, setting: 0, owner: 1 });
  const reason = 'A visitor typed a real-looking name on staging';
  const content = { statuses: { ...good().statuses, 'staging-check': { state: 'failure', description: 'code 0 · content 2 · setting 0', sha: T } } };
  let ev = evaluate(good(content));
  assert.deepEqual(failed(ev), ['check']);
  assert.match(result(ev, 'check').message, /content 2/);
  assert.match(result(ev, 'check').message, /accept: check-findings/);
  ev = evaluate(good({ ...content, inputs: parseInputs({ accept: 'check-findings', reason }, RULES) }));
  assert.equal(ev.pass, true);
  assert.equal(result(ev, 'check').state, 'accepted');
  const code = { statuses: { ...good().statuses, 'staging-check': { state: 'failure', description: 'code 1 · content 0 · setting 0', sha: T } } };
  ev = evaluate(good({ ...code, inputs: parseInputs({ accept: 'check-findings', reason }, RULES) }));
  assert.deepEqual(failed(ev), ['check']);
  assert.match(result(ev, 'check').message, /code findings are never accepted/);
  // An owner step waiting (staging's old address) does not block.
  ev = evaluate(good({ statuses: { ...good().statuses, 'staging-check': { state: 'success', description: 'passed · owner steps 1', sha: T } } }));
  assert.equal(ev.pass, true);
  assert.match(result(ev, 'check').message, /owner steps 1/);
  ev = evaluate(good({ statuses: { ...good().statuses, 'staging-check': { state: 'error', description: 'the check did not finish', sha: T } } }));
  assert.deepEqual(failed(ev), ['check']);
});

test('accept: ci or smoke is refused as not overridable, and the report names the check', () => {
  const p = parseInputs({ accept: 'ci, smoke', reason: 'I really want this out today' }, RULES);
  assert.equal(p.errors.length, 2);
  assert.match(p.errors[0], /“ci” cannot be overridden \(Tests passed \(base-win\)\)/);
  const ev = evaluate(good({ inputs: p }));
  assert.equal(ev.pass, false);
  assert.match(report(ev), /✗ accept: “smoke” cannot be overridden/);
  assert.match(parseInputs({ accept: 'nonsense', reason: 'I really want this out today' }, RULES).errors[0], /“nonsense” is not a check/);
});

test('require stages: with demo not in require, G-DEMO is reported as not required yet and passes', () => {
  const ev = evaluate(good({ demo: { reachable: false, error: 'no such host' } }));
  assert.equal(ev.pass, true);
  assert.equal(result(ev, 'demo').state, 'not-required');
  assert.match(result(ev, 'demo').message, /not required yet/);
});

test('G-DEMO and G-DEMOCHECK: skipped below an 18-hour soak; accepted with accept demo and a reason', () => {
  const stage3 = loadRules({ ...RULES, require: [...RULES.require, 'demo', 'democheck'] });
  const reason = 'The demo sandbox host is out of capacity';
  const offDemo = { rules: stage3, demo: { reachable: true, ok: true, sha: OLD } };
  let ev = evaluate(good(offDemo));
  assert.deepEqual(failed(ev), ['demo']);
  ev = evaluate(good({ ...offDemo, inputs: parseInputs({ soak_hours: '2', reason }, stage3) }));
  assert.equal(result(ev, 'demo').state, 'skipped');
  assert.equal(result(ev, 'democheck').state, 'skipped');
  assert.equal(ev.pass, true);
  ev = evaluate(good({ ...offDemo, inputs: parseInputs({ accept: 'demo', reason }, stage3) }));
  assert.equal(result(ev, 'demo').state, 'accepted');
  assert.equal(ev.pass, true);
});

test('G-CLASS: a risk:data change is refused on a Thursday or Friday unless accepted, and refused when a second risk:data change is in the release', () => {
  const rd = (n, body = 'Timing: 2.1 s lock on 300,000 rows') => ({ sha: sha(String(n)), subject: `Merge pull request #${n}`, date: '2026-11-30T17:00:00Z', infra: false, riskData: true, labels: [], body, why: ['risk:data: server/db/schema.js drops something'] });
  const thu = Date.parse('2026-12-03T18:00:00Z');
  let ev = evaluate(good({ now: thu, merges: [rd(1)] }));
  assert.deepEqual(failed(ev), ['class']);
  assert.match(result(ev, 'class').message, /A risk:data change \(#1\) on Thursday: data changes ship Monday to Wednesday unless you accept\. accept: class with a reason/);
  // The owner may take it out on another day the window allows (Dec 3, 2026).
  ev = evaluate(good({ now: thu, merges: [rd(1)], inputs: parseInputs({ accept: 'class', reason: 'Built ahead of schedule, timed on staging' }, RULES) }));
  assert.deepEqual(failed(ev), []);
  assert.equal(ev.pass, true);
  assert.equal(result(ev, 'class').state, 'accepted');
  assert.match(report(ev), /✓ A risk:data change \(#1\) ships on Thursday, outside Monday to Wednesday — accepted/);
  assert.match(report(ev), /Overrides: accept class \(G-CLASS\)\. Reason: Built ahead of schedule/);
  // The reason is required, as for every accept.
  ev = evaluate(good({ now: thu, merges: [rd(1)], inputs: parseInputs({ accept: 'class' }, RULES) }));
  assert.equal(ev.pass, false);
  assert.match(ev.errors.join(' '), /Write why you are overriding/);
  // Friday before noon is a day the window allows; the other problems ride along in the same accept.
  const fri = Date.parse('2026-12-04T17:00:00Z');
  ev = evaluate(good({ now: fri, merges: [rd(1), rd(2, 'no numbers')], inputs: parseInputs({ accept: 'class', reason: 'Both were timed together on staging' }, RULES) }));
  assert.equal(result(ev, 'class').state, 'accepted');
  assert.match(result(ev, 'class').message, /^Risk:data changes \(#1, #2\) ship on Friday, outside Monday to Wednesday; also: 2 risk:data changes .*; the PR for #2 does not record its timing/);
  // Never at a time G-WHEN refuses, even with accept: when as well.
  for (const [now, why] of [[Date.parse('2026-12-04T21:00:00Z'), 'Friday afternoon'], [Date.parse('2026-12-05T18:00:00Z'), 'Saturday']]) {
    ev = evaluate(good({ now, merges: [rd(1)], inputs: parseInputs({ accept: 'class when', reason: 'Built ahead of schedule, timed on staging' }, RULES) }));
    assert.equal(result(ev, 'class').state, 'fail', why);
    assert.match(result(ev, 'class').message, /only at a time G-WHEN allows/, why);
  }
  ev = evaluate(good({ now: thu, rules: { ...RULES, noRelease: [{ from: '2026-12-03', to: '2026-12-03', why: 'a test window' }] }, merges: [rd(1)], inputs: parseInputs({ accept: 'class when', reason: 'Built ahead of schedule, timed on staging' }, RULES) }));
  assert.equal(result(ev, 'class').state, 'fail', 'a no-release window');
  // Monday to Wednesday is unchanged.
  ev = evaluate(good({ now: MON_CLASS, merges: [rd(1)] }));
  assert.equal(result(ev, 'class').state, 'pass');
  assert.match(result(ev, 'class').message, /One risk:data change \(#1\), timed, on a Monday/);
  ev = evaluate(good({ merges: [rd(1)] }));
  assert.deepEqual(failed(ev), [], 'one risk:data change with its timing, on a Wednesday');
  ev = evaluate(good({ merges: [rd(1), rd(2)] }));
  assert.deepEqual(failed(ev), ['class']);
  assert.match(result(ev, 'class').message, /2 risk:data changes/);
  ev = evaluate(good({ merges: [rd(1, 'no numbers')] }));
  assert.match(result(ev, 'class').message, /does not record its timing/);
  ev = evaluate(good({ merges: [rd(1), rd(2)], inputs: parseInputs({ accept: 'class', reason: 'Both were timed together on staging' }, RULES) }));
  assert.equal(result(ev, 'class').state, 'accepted');
  // A label set by hand counts as well.
  ev = evaluate(good({ now: thu, merges: [{ ...rd(3), riskData: false, labels: ['risk:data'] }] }));
  assert.deepEqual(failed(ev), ['class']);
});

test('G-CLASS: an infra change merged on a Thursday is named, but holds nothing up (it took effect when merged)', () => {
  const ev = evaluate(good({ merges: [{ sha: X, subject: 'Merge pull request #40', date: '2026-12-03T20:00:00Z', infra: true, riskData: false, labels: [], body: '' }] }));
  assert.equal(ev.pass, true);
  assert.match(report(ev), /infra change merged on Thu/);
});

test('G-WHEN: Friday 11:59 in Vancouver passes and 12:01 fails; Dec 24 fails; the change to UTC-7 all year is handled', () => {
  assert.equal(whenCheck(Date.parse('2026-12-04T18:59:00Z'), RULES).ok, true, 'Fri 11:59 (UTC-7)');
  assert.equal(whenCheck(Date.parse('2026-12-04T19:01:00Z'), RULES).ok, false, 'Fri 12:01');
  assert.match(whenCheck(Date.parse('2026-12-24T18:00:00Z'), RULES).message, /Holiday freeze/);
  assert.equal(whenCheck(Date.parse('2027-01-04T18:00:00Z'), RULES).ok, false, 'the freeze includes Jan 4');
  assert.equal(whenCheck(Date.parse('2027-01-05T18:00:00Z'), RULES).ok, true);
  // Before March 8, 2026, B.C. was on standard time (UTC-8) in winter: Friday Feb 27, 11:59 was 19:59 UTC.
  assert.equal(whenCheck(Date.parse('2026-02-27T19:59:00Z'), RULES).ok, true);
  assert.equal(whenCheck(Date.parse('2026-02-27T20:01:00Z'), RULES).ok, false);
  // After it, no fall-back in November: Friday Nov 6, 2026 and Nov 12, 2027 stay UTC-7.
  assert.equal(whenCheck(Date.parse('2026-11-06T18:59:00Z'), RULES).ok, true);
  assert.equal(whenCheck(Date.parse('2026-11-06T19:01:00Z'), RULES).ok, false);
  assert.equal(whenCheck(Date.parse('2027-11-12T18:59:00Z'), RULES).ok, true);
  assert.equal(whenCheck(Date.parse('2027-11-12T19:01:00Z'), RULES).ok, false);
  assert.equal(pacific(Date.parse('2027-03-14T10:30:00Z'), RULES.tz).label, 'Sun 03:30');
  const reason = 'Path to win blank for managers since this morning';
  const ev = evaluate(good({ now: Date.parse('2026-12-04T22:00:00Z'), inputs: parseInputs({ accept: 'when', reason }, RULES) }));
  assert.equal(result(ev, 'when').state, 'accepted');
  assert.equal(ev.pass, true);
});

test('--for demo: never needs G-OK, G-NOTE or G-WHEN; uses demoSoakHours; refuses a target behind demo', () => {
  const demo = good({ for: 'demo', inputs: parseInputs({}, RULES, 'demo'), branch: { name: 'demo', sha: OLD, ff: true }, notes: { fresh: [] }, environment: { exists: false }, now: Date.parse('2026-12-05T18:00:00Z') });
  let ev = evaluate({ ...demo, deployments: [{ sha: T, created_at: new Date(Date.parse('2026-12-05T18:00:00Z') - 19 * H).toISOString(), same: true }], staging: { ...demo.staging, startedAt: new Date(Date.parse('2026-12-05T18:00:00Z') - 19 * H).toISOString() } });
  assert.deepEqual(failed(ev), []);
  assert.match(result(ev, 'soak').message, /needs 18 h/);
  for (const id of ['ok', 'note', 'when']) assert.equal(result(ev, id).state, 'not-required', id);
  ev = evaluate({ ...demo, branch: { name: 'demo', sha: X, ff: false } });
  assert.ok(failed(ev).includes('ff'));
  assert.match(result(ev, 'ff').message, /demo has commits/);
  // Content findings never hold the demo back; code findings do.
  ev = evaluate({ ...demo, statuses: { ...demo.statuses, 'staging-check': { state: 'failure', description: 'code 0 · content 3 · setting 0', sha: T } } });
  assert.equal(result(ev, 'check').state, 'pass');
});

test('unreachable staging health fails G-LIVE with "staging.base.win did not answer"; env other than staging fails', () => {
  let ev = evaluate(good({ staging: { reachable: false, error: 'timeout' } }));
  assert.ok(failed(ev).includes('live'));
  assert.match(result(ev, 'live').message, /staging\.base\.win did not answer \(timeout\)/);
  ev = evaluate(good({ staging: { ...good().staging, env: 'production' } }));
  assert.match(result(ev, 'live').message, /says env “production”, not staging/);
  ev = evaluate(good({ staging: { ...good().staging, ok: false } }));
  assert.match(result(ev, 'live').message, /not healthy/);
  ev = evaluate(good({ staging: { ...good().staging, sha: null } }));
  assert.match(result(ev, 'live').message, /does not say its full commit/);
  ev = evaluate(good({ target: { sha: null, error: 'staging.base.win did not answer (timeout)' } }));
  assert.equal(ev.pass, false);
  assert.match(report(ev), /No commit to promote: staging\.base\.win did not answer/);
});

test('release notes: the shape, the limits on a line, and the file name', () => {
  assert.equal(parseNote('docs/releases/2026-12-04.md', NOTE).ok, true);
  assert.deepEqual(parseNote('docs/releases/2026-12-04.md', NOTE).counts, { fix: 1, new: 0, change: 1 });
  assert.equal(parseNote('docs/releases/2026-12-04-fix.md', NOTE.replace('"kind":"change"', '"kind":"fix"')).ok, true);
  const bad = (text, words, name = 'docs/releases/2026-12-04.md') => assert.match(parseNote(name, text).errors.join(' | '), words);
  bad(NOTE.replace('"release":"2026-12-04"', '"release":"2026-12-11"'), /release is 2026-12-11, not the file's date 2026-12-04/);
  bad(NOTE, /name it docs\/releases\/<yyyy-mm-dd>\.md/, 'docs/releases/friday.md');
  bad(NOTE.replace('Path to win shows its numbers again.', 'x'.repeat(91)), /90 characters/);
  bad(NOTE.replace('"kind":"fix"', '"kind":"tweak"'), /kind “tweak”/);
  bad(NOTE.replace('"kind":"fix","text"', '"kind":"new","text"'), /names no feature/);
  bad('```json\n{oops\n```\n', /not valid JSON/);
  // A builder for What's new (GATE G4) makes the gate look for its output.
  const ev = evaluate(good({ notes: { ...good().notes, builder: true, whatsnew: '{"releases":[]}' } }));
  assert.match(result(ev, 'note').message, /shared\/whatsnew\.json was not rebuilt/);
});

test('release tags: release-<date>, then -2, -3 on the same day', () => {
  assert.equal(releaseTag('2026-12-04', []), 'release-2026-12-04');
  assert.equal(releaseTag('2026-12-04', ['release-2026-12-04']), 'release-2026-12-04-2');
  assert.equal(releaseTag('2026-12-04', ['release-2026-12-04', 'release-2026-12-04-2', 'release-2026-11-27']), 'release-2026-12-04-3');
});

test('risk classes from what a merge changes', () => {
  assert.deepEqual(classify({ files: ['web/src/App.jsx'] }), { infra: false, riskData: false, why: [] });
  assert.equal(classify({ files: ['.github/workflows/promote.yml'] }).infra, true);
  assert.equal(classify({ files: ['render.yaml'] }).infra, true);
  assert.equal(classify({ files: ['release-gate.json'] }).infra, true);
  const sql = (line, file = 'server/db/schema.js') => classify({ files: [file], added: [{ file, line }] }).riskData;
  assert.equal(sql("  `alter table persons add column if not exists nick text`,"), true);
  assert.equal(sql("  'create index if not exists persons_nick on persons (nick)',"), true);
  assert.equal(sql("  'drop index if exists persons_old_name'"), true);
  assert.equal(sql("  'alter table shifts add column if not exists note text'"), false, 'a table that holds no people');
  assert.equal(sql("  'drop table if exists x'", 'server/test/schema.test.js'), false, 'tests are not start-up SQL');
  // An index on a table the same change makes is not on an existing table.
  assert.equal(classify({ files: ['server/db/schema.js'], added: addedLines([
    '+++ b/server/db/schema.js',
    "+  'create table if not exists whatsnew_seen (workspace_id uuid not null)',",
    "+  'create index if not exists whatsnew_seen_ws on whatsnew_seen (workspace_id)',",
  ].join('\n')) }).riskData, false);
});

// ── gather: the facts from git, GitHub and the health answers ──

// A small history: production at P; main is P → T (code) → D (docs only) → M (code, not deployed yet).
const P = sha('1'); const D = sha('d'); const M = sha('e');
const COMMITS = {
  [P]: { parents: [], subject: 'Merge pull request #20', date: '2026-11-26T17:00:00Z', files: { 'server/index.js': 'v1', 'README.md': 'a' } },
  [T]: { parents: [P], subject: 'Merge pull request #31 from trevorloke/w1/gate', date: '2026-11-30T17:00:00Z', files: { 'server/index.js': 'v2', 'README.md': 'a', 'docs/releases/2026-12-02.md': noteOn('2026-12-02') } },
  [D]: { parents: [T], subject: 'Merge pull request #32 typo', date: '2026-12-01T17:00:00Z', files: { 'server/index.js': 'v2', 'README.md': 'b', 'docs/releases/2026-12-02.md': noteOn('2026-12-02') } },
  [M]: { parents: [D], subject: 'Merge pull request #33 code', date: '2026-12-02T16:00:00Z', files: { 'server/index.js': 'v3', 'README.md': 'b', 'docs/releases/2026-12-02.md': noteOn('2026-12-02') } },
};
const fakeGit = (refs = { 'origin/main': M, 'origin/production': P }) => {
  const ancestors = (s) => { const out = []; for (let c = s; c; c = COMMITS[c]?.parents[0]) out.push(c); return out; };
  return {
    revParse: (r) => refs[r] || (COMMITS[r] ? r : null),
    isAncestor: (a, b) => ancestors(b).includes(a),
    diffNames: (a, b) => [...new Set([...Object.keys(COMMITS[a].files), ...Object.keys(COMMITS[b].files)])].filter((f) => COMMITS[a].files[f] !== COMMITS[b].files[f]),
    firstParent: (a, b) => { const out = []; for (let c = b; c && c !== a; c = COMMITS[c].parents[0]) out.push(c); return out; },
    info: (s) => ({ subject: COMMITS[s].subject, date: COMMITS[s].date, parent: COMMITS[s].parents[0] || null }),
    classify: () => ({ infra: false, riskData: false, why: [] }),
    lsTree: (rev, dir) => Object.keys(COMMITS[rev]?.files || {}).filter((f) => f.startsWith(`${dir}/`)),
    show: (rev, path) => COMMITS[rev]?.files[path] ?? null,
    tags: () => [],
  };
};
const fakeApi = ({ deployments = [], statuses = {}, runs = {} } = {}) => async (path) => {
  if (path.includes('/deployments')) return deployments;
  let m = /\/commits\/(\w+)\/check-runs\?check_name=([\w-]+)/.exec(path);
  if (m) return { check_runs: runs[m[1]]?.[m[2]] ? [{ name: m[2], conclusion: runs[m[1]][m[2]], completed_at: '2026-11-30T18:00:00Z' }] : [] };
  m = /\/commits\/(\w+)\/statuses/.exec(path);
  if (m) return statuses[m[1]] || [];
  if (/\/commits\/\w+\/pulls/.test(path)) return [];
  if (path.endsWith('/environments/production')) return { protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }] };
  throw Object.assign(new Error('not found'), { status: 404 });
};
const okStatuses = (s) => [
  { context: 'staging-suite', state: 'success', description: '9 of 9 steps passed', created_at: '2026-11-30T18:30:00Z' },
  { context: 'staging-check', state: 'success', description: 'passed', created_at: '2026-11-30T18:31:00Z' },
].map((x) => ({ ...x, sha: s }));

test('gather: a blank ref takes the commit staging runs, not main’s tip', async () => {
  const facts = await gather({
    rules: RULES, inputs: parseInputs({}, RULES), now: WED, repo: 'o/r', git: fakeGit(),
    api: fakeApi({ deployments: [{ sha: T, created_at: '2026-11-30T17:20:00Z' }], statuses: { [T]: okStatuses(T) }, runs: { [T]: { 'base-win': 'success' } } }),
    health: async () => ({ reachable: true, ok: true, env: 'staging', sha: T, startedAt: '2026-11-30T17:15:00Z' }),
  });
  assert.equal(facts.target.sha, T, 'not M, main’s tip');
  const ev = evaluate(facts);
  assert.deepEqual(failed(ev), []);
  assert.match(report(ev), /Since production: #31/);
  assert.equal(ev.tag, 'release-2026-12-02');
});

test('gather: a ref behind staging fails G-LIVE unless the chain is docs-only', async () => {
  const base = {
    rules: RULES, now: WED, repo: 'o/r', git: fakeGit(),
    api: fakeApi({ deployments: [{ sha: D, created_at: '2026-12-01T17:20:00Z' }, { sha: T, created_at: '2026-11-30T17:20:00Z' }, { sha: P, created_at: '2026-11-26T17:20:00Z' }], statuses: { [T]: okStatuses(T) }, runs: { [T]: { 'base-win': 'success' } } }),
  };
  // Staging runs D, which is T plus a README change: T may go, and its soak runs from T's record.
  let facts = await gather({ ...base, inputs: parseInputs({ ref: T }, RULES), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: D, startedAt: '2026-12-01T17:15:00Z' }) });
  let ev = evaluate(facts);
  assert.deepEqual(failed(ev), []);
  assert.equal(ev.soak.start, Date.parse('2026-11-30T17:20:00Z'));
  assert.match(report(ev), /Docs-only merges since aaaaaaa: 1 \(files: README\.md\)/);
  // Staging runs M, which changes code after T: T may not go.
  facts = await gather({ ...base, inputs: parseInputs({ ref: T }, RULES), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: M, startedAt: '2026-12-02T16:15:00Z' }) });
  ev = evaluate(facts);
  assert.ok(failed(ev).includes('live'));
  assert.match(result(ev, 'live').message, /Staging runs eeeeeee, not aaaaaaa: it changes code since \(server\/index\.js\)/);
  // A ref staging has not reached yet (main's tip while staging still builds).
  facts = await gather({ ...base, inputs: parseInputs({ ref: M }, RULES), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: D, startedAt: '2026-12-01T17:15:00Z' }) });
  ev = evaluate(facts);
  assert.match(result(ev, 'live').message, /Staging runs ddddddd, not eeeeeee: staging has not deployed it yet/);
  // A commit that is not on main.
  facts = await gather({ ...base, git: fakeGit({ 'origin/main': D, 'origin/production': P }), inputs: parseInputs({ ref: M }, RULES), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: M, startedAt: '2026-12-02T16:15:00Z' }) });
  assert.equal(facts.main.contains, false);
});

test('gather: the docs-only commit staging runs keeps the soak of the code under it (GD8)', async () => {
  const facts = await gather({
    rules: RULES, inputs: parseInputs({}, RULES), now: WED, repo: 'o/r', git: fakeGit(),
    api: fakeApi({ deployments: [{ sha: D, created_at: '2026-12-01T17:20:00Z' }, { sha: T, created_at: '2026-11-30T17:20:00Z' }, { sha: P, created_at: '2026-11-26T17:20:00Z' }], statuses: { [D]: okStatuses(D) }, runs: { [D]: { 'base-win': 'success' } } }),
    health: async () => ({ reachable: true, ok: true, env: 'staging', sha: D, startedAt: '2026-12-01T17:15:00Z' }),
  });
  assert.equal(facts.target.sha, D);
  const ev = evaluate(facts);
  assert.equal(ev.soak.start, Date.parse('2026-11-30T17:20:00Z'), 'from T, whose code D is');
  assert.deepEqual(failed(ev), []);
});

// ── Review fixes (b13/gate review, Nov 30) ──

test('an urgent fix with no fresh note is refused, and the refusal says the note goes in the fix’s own pull request', () => {
  const reason = 'Path to win blank for managers since this morning';
  const oneHour = { deployments: [{ sha: T, created_at: new Date(WED - H).toISOString(), same: true }], staging: { ...good().staging, startedAt: new Date(WED - H).toISOString() } };
  const ev = evaluate(good({ ...oneHour, inputs: parseInputs({ soak_hours: '1', reason }, RULES), notes: { fresh: [], builder: false } }));
  assert.deepEqual(failed(ev), ['note']);
  assert.match(result(ev, 'note').message, /<yyyy-mm-dd>-fix\.md in the fix’s own pull request/);
});

test('a second urgent fix on the same day: <date>-fix-2.md is a valid name and passes G-NOTE', () => {
  const FIX = NOTE.replace('"kind":"change"', '"kind":"fix"');
  assert.equal(parseNote('docs/releases/2026-12-04-fix-2.md', FIX).ok, true);
  assert.equal(parseNote('docs/releases/2026-12-04-fix-3.md', FIX).ok, true);
  assert.match(parseNote('docs/releases/2026-12-04-fix-2.md', NOTE).errors.join(' | '), /fixes only/);
  assert.match(parseNote('docs/releases/2026-12-04-fixes.md', FIX).errors.join(' | '), /name it/);
  const ev = evaluate(good({ notes: { fresh: [{ path: 'docs/releases/2026-12-02-fix-2.md', text: noteOn('2026-12-02').replace('"kind":"change"', '"kind":"fix"') }], builder: false } }));
  assert.equal(result(ev, 'note').state, 'pass');
});

test('G-SUITE: an error (a late deploy, a walk that broke off) or a failure says how to run the walk again', () => {
  for (const st of [{ state: 'error', description: 'Staging did not deploy aaaaaaa within 30 minutes' }, { state: 'failure', description: '9 of 11 steps passed' }]) {
    const ev = evaluate(good({ statuses: { ...good().statuses, 'staging-suite': { ...st, sha: T } } }));
    assert.deepEqual(failed(ev), ['suite']);
    assert.match(result(ev, 'suite').message, /Run it again: Actions → Staging suite → Run workflow/);
  }
});

test('G-OK after approval: passes only when GitHub records this run as approved; an unreadable environment never lets it through', () => {
  // Before approval (the gate job, a dry run): an unreadable environment is a warning; GitHub still holds the job.
  let ev = evaluate(good({ environment: { error: 'GitHub answered 403' } }));
  assert.equal(result(ev, 'ok').state, 'pass');
  // After approval: the run's own approval record decides.
  ev = evaluate(good({ afterApproval: true, environment: { error: 'GitHub answered 403' }, approval: { approved: true } }));
  assert.equal(result(ev, 'ok').state, 'pass');
  assert.match(result(ev, 'ok').message, /approved this run in GitHub/);
  ev = evaluate(good({ afterApproval: true, environment: { error: 'GitHub answered 403' }, approval: { approved: false } }));
  assert.deepEqual(failed(ev), ['ok'], 'an environment GitHub made with no reviewer: nobody approved');
  assert.match(result(ev, 'ok').message, /no approval of this run/);
  ev = evaluate(good({ afterApproval: true, approval: { error: 'GitHub answered 502' } }));
  assert.deepEqual(failed(ev), ['ok'], 'unknown is a refusal, after approval');
  assert.match(result(ev, 'ok').message, /Run Promote again/);
  ev = evaluate(good({ afterApproval: true, inputs: parseInputs({ accept: 'ok', reason: 'nobody is around to approve today' }, RULES), approval: { approved: false } }));
  assert.equal(ev.pass, false, 'never accepted');
});

test('G-CLASS: a risk:data change undone later in the release (its SQL is not in the net change) does not count; a label still does', () => {
  const thu = Date.parse('2026-12-03T18:00:00Z');
  const rd = { sha: sha('5'), subject: 'Merge pull request #50', date: '2026-11-30T17:00:00Z', infra: false, riskData: true, labels: [], body: '' };
  const revert = { sha: sha('6'), subject: 'Merge pull request #51 revert', date: '2026-12-03T17:00:00Z', infra: false, riskData: false, labels: [], body: '' };
  let ev = evaluate(good({ now: thu, merges: [revert, rd], net: { riskData: false } }));
  assert.equal(result(ev, 'class').state, 'pass');
  assert.match(report(ev), /#50 is undone later in this release/);
  ev = evaluate(good({ now: thu, merges: [revert, rd], net: { riskData: true } }));
  assert.deepEqual(failed(ev), ['class'], 'still in the net change: it counts');
  ev = evaluate(good({ now: thu, merges: [revert, { ...rd, riskData: false, labels: ['risk:data'] }], net: { riskData: false } }));
  assert.deepEqual(failed(ev), ['class'], 'a hand label is the owner’s to remove');
});

test('risk classes: the sample’s SQL (staging and the demo only), the ops database and SQL words in comments are not risk:data', () => {
  const sql = (line, file = 'server/db/schema.js') => classify({ files: [file], added: [{ file, line }] }).riskData;
  assert.equal(sql("    await db.query('drop schema public cascade');", 'server/lib/samplecampaign.js'), false, 'staging and the demo only: never runs on a client’s server');
  assert.equal(sql('create index if not exists log_at on log (at);', 'apps/platform/db.sql'), false, 'the ops database: Promote ops (W2) gates it');
  assert.equal(sql('  // we never drop table persons here'), false);
  assert.equal(sql('  -- drop index if exists persons_old'), false);
  assert.equal(sql(' * create index on persons (x) is done elsewhere'), false);
  assert.equal(sql("  'drop index if exists persons_old_name'"), true, 'real start-up SQL still is');
  assert.equal(sql("  'create index if not exists calltime_results_person_idx on calltime_results (person_id)',", 'server/ext/candidates/sql.js'), true);
});

test('gather: every commit in the release is classified by its changes, however many; PR lookups stay bounded', async () => {
  const N = 75;
  const list = Array.from({ length: N }, (_, i) => (i + 1).toString(16).padStart(40, 'b'));
  const top = list[0];
  let pulls = 0;
  const git = {
    ...fakeGit({ 'origin/main': top, 'origin/production': P }),
    revParse: (r) => ({ 'origin/main': top, 'origin/production': P })[r] || (list.includes(r) || r === P ? r : null),
    isAncestor: (a, b) => a === P || a === b || (list.includes(a) && list.includes(b) && list.indexOf(a) >= list.indexOf(b)),
    diffNames: () => ['server/index.js'],
    firstParent: (a, b) => (a === P ? list.slice(list.indexOf(b)) : []),
    info: (s) => ({ subject: `Merge pull request #${list.indexOf(s) + 100}`, date: '2026-11-30T17:00:00Z', parent: list[list.indexOf(s) + 1] || P }),
    classify: (parent, s) => ({ infra: false, riskData: s === list[N - 1] || (parent === P && s === top), why: [] }),
    lsTree: () => [], show: () => null,
  };
  const api = async (path) => {
    if (/\/pulls$/.test(path)) { pulls += 1; return []; }
    if (path.includes('/deployments')) return [];
    if (path.includes('/check-runs')) return { check_runs: [] };
    if (path.includes('/statuses')) return [];
    return { protection_rules: [] };
  };
  const facts = await gather({ rules: RULES, inputs: parseInputs({ ref: top }, RULES), now: WED, repo: 'o/r', git, api, health: async () => ({ reachable: true, ok: true, env: 'staging', sha: top }) });
  assert.equal(facts.merges.length, N);
  assert.equal(facts.merges[N - 1].riskData, true, 'the oldest commit is still classified');
  assert.ok(pulls <= 61, `pull request lookups: ${pulls}`);
  assert.equal(facts.net.riskData, true, 'the net change of the whole release is classified too');
});

test('gather: after approval it reads this run’s approvals; approved means a production approval in state approved', async () => {
  const approvals = (list) => async (path) => {
    if (/\/actions\/runs\/77\/approvals$/.test(path)) { if (list instanceof Error) throw list; return list; }
    return fakeApi({ deployments: [{ sha: T, created_at: '2026-11-30T17:20:00Z' }], statuses: { [T]: okStatuses(T) }, runs: { [T]: { 'base-win': 'success' } } })(path);
  };
  const base = { rules: RULES, inputs: parseInputs({}, RULES), now: WED, repo: 'o/r', git: fakeGit(), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: T, startedAt: '2026-11-30T17:15:00Z' }), approvalRun: '77' };
  let facts = await gather({ ...base, api: approvals([{ state: 'approved', environments: [{ name: 'production' }] }]) });
  assert.equal(facts.afterApproval, true);
  assert.deepEqual(facts.approval, { approved: true });
  facts = await gather({ ...base, api: approvals([{ state: 'rejected', environments: [{ name: 'production' }] }, { state: 'approved', environments: [{ name: 'other' }] }]) });
  assert.deepEqual(facts.approval, { approved: false });
  facts = await gather({ ...base, api: approvals(Object.assign(new Error('x'), { status: 502 })) });
  assert.match(facts.approval.error, /502/);
  facts = await gather({ ...base, approvalRun: undefined, api: approvals([]) });
  assert.equal(facts.afterApproval, undefined, 'the gate job (before approval) does not ask');
});

test('approval: start (the shipped mode, Dec 2, 2026): no reviewer needed, but the production environment must exist', () => {
  assert.equal(SHIPPED.approval, 'start');
  assert.ok(SHIPPED.require.includes('ok'));
  const S = (over) => good({ rules: SHIPPED, inputs: parseInputs({}, SHIPPED), ...over });
  let ev = evaluate(S({ environment: { exists: true, reviewers: 0 } }));
  assert.equal(ev.pass, true);
  assert.match(result(ev, 'ok').message, /starting Promote is the approval/);
  assert.match(report(ev), /Promote may go ahead: aaaaaaa as release-[\d-]+, now\./);
  ev = evaluate(S({ environment: { exists: true, reviewers: 0 }, inputs: parseInputs({ dry_run: true }, SHIPPED) }));
  assert.match(report(ev), /This was a dry run: run Promote again without dry_run/);
  // After the gate, in the promote job: no approval record is needed.
  ev = evaluate(S({ afterApproval: true, approval: { approved: false } }));
  assert.equal(ev.pass, true);
  assert.match(result(ev, 'ok').message, /Started by you/);
  // A missing or unreadable environment still refuses.
  ev = evaluate(S({ environment: { exists: false } }));
  assert.deepEqual(failed(ev), ['ok']);
  assert.match(result(ev, 'ok').message, /no production environment/);
  ev = evaluate(S({ environment: { error: 'GitHub answered 403' } }));
  assert.deepEqual(failed(ev), ['ok']);
  // Every other check still refuses on its own.
  ev = evaluate(S({ checkRuns: { 'base-win': 'failure' } }));
  assert.deepEqual(failed(ev), ['ci']);
  assert.throws(() => loadRules({ ...SHIPPED, approval: 'later' }), /approval is “reviewer” or “start”/);
});

// ── A note is named for the day it reaches production (owner, Dec 3 2026) ──
// Every date a client reads (the version line, What changed, /api/health's
// release) is the note's date, so the gate refuses a note dated any other
// day than today in Vancouver, the day Promote runs. It cannot be accepted.

// Monday 7 December 2026, 08:40 in Vancouver (UTC-7 all year).
const MON = Date.parse('2026-12-07T15:40:00Z');
const TUE = MON + 24 * H;

test('G-NOTE: the newest note is named for today in Vancouver; a planned day is refused with the rename to make', () => {
  let ev = evaluate(good({ now: MON }));
  assert.equal(result(ev, 'note').state, 'pass');
  assert.match(result(ev, 'note').message, /Release note 2026-12-07, today in Vancouver/);
  // A note named for a planned Friday, promoted on the Monday before it.
  ev = evaluate(good({ now: MON, notes: { fresh: [{ path: 'docs/releases/2026-12-11.md', text: noteOn('2026-12-11') }], builder: false } }));
  assert.deepEqual(failed(ev), ['note']);
  assert.equal(ev.pass, false);
  assert.match(result(ev, 'note').message, /docs\/releases\/2026-12-11\.md is dated 2026-12-11, but this release reaches production today, 2026-12-07 in Vancouver/);
  assert.match(result(ev, 'note').message, /Rename it to docs\/releases\/2026-12-07\.md \(and its "release" to "2026-12-07"\), run node scripts\/whatsnew-build\.mjs/);
});

test('G-NOTE: a release that slips a day is refused until its note is renamed; accept cannot override it', () => {
  const monday = { fresh: [{ path: 'docs/releases/2026-12-07.md', text: noteOn('2026-12-07') }], builder: false };
  let ev = evaluate(good({ now: TUE, notes: monday }));
  assert.deepEqual(failed(ev), ['note']);
  assert.match(result(ev, 'note').message, /2026-12-07\.md is dated 2026-12-07, but this release reaches production today, 2026-12-08/);
  assert.match(result(ev, 'note').message, /Rename it to docs\/releases\/2026-12-08\.md/);
  // No accept word names it, and naming the check itself is refused.
  assert.ok(!Object.values(ACCEPTABLE).includes('note'));
  const tried = parseInputs({ accept: 'note', reason: 'The release slipped a day, the note says Monday' }, RULES);
  assert.match(tried.errors.join(' '), /accept: “note” cannot be overridden/);
  ev = evaluate(good({ now: TUE, notes: monday, inputs: tried }));
  assert.equal(ev.pass, false);
  assert.equal(result(ev, 'note').state, 'fail');
  // Renamed to Tuesday, it passes on Tuesday.
  ev = evaluate(good({ now: TUE, notes: { fresh: [{ path: 'docs/releases/2026-12-08.md', text: noteOn('2026-12-08') }], builder: false } }));
  assert.equal(result(ev, 'note').state, 'pass');
});

test('G-NOTE: today is Vancouver’s day, not the UTC day', () => {
  const dec7 = { fresh: [{ path: 'docs/releases/2026-12-07.md', text: noteOn('2026-12-07') }], builder: false };
  // 23:30 on Dec 7 in Vancouver is already Dec 8 in UTC.
  assert.equal(result(evaluate(good({ now: Date.parse('2026-12-08T06:30:00Z'), notes: dec7 })), 'note').state, 'pass');
  // 00:30 on Dec 8 in Vancouver.
  assert.equal(result(evaluate(good({ now: Date.parse('2026-12-08T07:30:00Z'), notes: dec7 })), 'note').state, 'fail');
  // The release tag is the same day as the note.
  assert.equal(evaluate(good({ now: MON })).tag, 'release-2026-12-07');
});

test('G-NOTE: an urgent fix is named for its own day too (-fix), and every new note in a release is dated today', () => {
  const FIX = (day) => noteOn(day).replace('"kind":"change"', '"kind":"fix"');
  let ev = evaluate(good({ now: TUE, notes: { fresh: [{ path: 'docs/releases/2026-12-08-fix.md', text: FIX('2026-12-08') }], builder: false } }));
  assert.equal(result(ev, 'note').state, 'pass');
  ev = evaluate(good({ now: TUE, notes: { fresh: [{ path: 'docs/releases/2026-12-07-fix.md', text: FIX('2026-12-07') }], builder: false } }));
  assert.match(result(ev, 'note').message, /Rename it to docs\/releases\/2026-12-08-fix\.md/);
  // Two new notes: the older one never reached anyone on its own day.
  ev = evaluate(good({ now: TUE, notes: { fresh: [{ path: 'docs/releases/2026-12-07.md', text: noteOn('2026-12-07') }, { path: 'docs/releases/2026-12-08-fix.md', text: FIX('2026-12-08') }], builder: false } }));
  assert.deepEqual(failed(ev), ['note']);
  assert.match(result(ev, 'note').message, /2026-12-07\.md is dated 2026-12-07/);
  assert.doesNotMatch(result(ev, 'note').message, /2026-12-08-fix\.md is dated/);
});

test('G-NOTE: a note production holds, renamed to the day it really shipped, is not a new note and is not refused', () => {
  const items = (n) => `\`\`\`json\n{"release":"${n.slice(0, 10)}","items":[{"kind":"fix","text":"Older fix ${n.slice(5)}."}],"next":[],"ok":null}\n\`\`\`\n`;
  // Production holds 2026-12-04.md (shipped on Dec 1); the release renames it to 2026-12-01.md and adds Monday's own note.
  const notes = {
    fresh: [{ path: 'docs/releases/2026-12-01.md', text: items('2026-12-01').replace('Older fix 12-01', 'Older fix 12-04') }, { path: 'docs/releases/2026-12-07.md', text: noteOn('2026-12-07') }],
    gone: [{ path: 'docs/releases/2026-12-04.md', text: items('2026-12-04') }],
    builder: false,
  };
  let ev = evaluate(good({ now: MON, notes }));
  assert.equal(result(ev, 'note').state, 'pass', result(ev, 'note').message);
  assert.match(result(ev, 'note').message, /Release note 2026-12-07, today in Vancouver: 1 fix, 0 new, 1 change; 1 older note renamed to the day it shipped/);
  // A rename alone is no release note.
  ev = evaluate(good({ now: MON, notes: { ...notes, fresh: [notes.fresh[0]] } }));
  assert.deepEqual(failed(ev), ['note']);
  assert.match(result(ev, 'note').message, /No new release note since production: 1 note in it is a note production already holds under another name/);
  // A renamed note whose items changed is a new note, and must be dated today.
  ev = evaluate(good({ now: MON, notes: { ...notes, fresh: [{ path: 'docs/releases/2026-12-01.md', text: items('2026-12-01') }, notes.fresh[1]] } }));
  assert.match(result(ev, 'note').message, /2026-12-01\.md is dated 2026-12-01/);
  // Knowing production's notes, it is never told to date that shipped note today.
  ev = evaluate(good({ now: MON, notes: { ...notes, held: ['docs/releases/2026-12-04.md'], fresh: [{ path: 'docs/releases/2026-12-01.md', text: items('2026-12-01') }, notes.fresh[1]] } }));
  const msg = result(ev, 'note').message;
  assert.equal(result(ev, 'note').state, 'fail');
  assert.doesNotMatch(msg, /Rename/);
  assert.match(msg, /dated on or before 2026-12-04, the newest note production holds/);
  assert.match(msg, /items must match production's exactly \(an edited item reads as a new note\): never date a shipped note today/);
  // A planned note after production's newest still gets the rename to make.
  ev = evaluate(good({ now: MON, notes: { held: ['docs/releases/2026-12-04.md'], fresh: [{ path: 'docs/releases/2026-12-11.md', text: noteOn('2026-12-11') }], builder: false } }));
  assert.match(result(ev, 'note').message, /Rename it to docs\/releases\/2026-12-07\.md/);
  assert.doesNotMatch(result(ev, 'note').message, /newest note production holds/);
});

test('G-NOTE: an urgent fix while main holds the week\'s planned note: refused until the week\'s note is named for today too', () => {
  // Thursday Dec 10: the week's note, named for its planned Monday (Dec 14), merged Wednesday; the fix carries 2026-12-10-fix.md.
  const THU = Date.parse('2026-12-10T18:00:00Z');
  const FIX = noteOn('2026-12-10').replace('"kind":"change"', '"kind":"fix"');
  const week = { path: 'docs/releases/2026-12-14.md', text: noteOn('2026-12-14') };
  const fix = { path: 'docs/releases/2026-12-10-fix.md', text: FIX };
  let ev = evaluate(good({ now: THU, notes: { held: ['docs/releases/2026-12-07.md'], fresh: [week, fix], builder: false } }));
  assert.deepEqual(failed(ev), ['note']);
  assert.match(result(ev, 'note').message, /2026-12-14\.md is dated 2026-12-14, but this release reaches production today, 2026-12-10/);
  assert.match(result(ev, 'note').message, /Rename it to docs\/releases\/2026-12-10\.md/);
  // The week ships with the fix: its note renamed to today, both pass.
  ev = evaluate(good({ now: THU, notes: { held: ['docs/releases/2026-12-07.md'], fresh: [{ path: 'docs/releases/2026-12-10.md', text: noteOn('2026-12-10') }, fix], builder: false } }));
  assert.equal(result(ev, 'note').state, 'pass', result(ev, 'note').message);
});

test('gather: today\'s note under a name production holds with other items (its old note renamed away) is fresh, and production\'s is gone', async () => {
  const R = sha('e');
  const P2 = sha('8');
  const today = noteOn('2026-12-04').replace('Path to win shows its numbers again.', 'Maps open at a zoom that fits.');
  // Production holds 2026-12-04.md, a note named for the day it was planned. The release
  // renames it to 2026-12-01.md (the day it really shipped, the same items) and adds
  // today's note, which is also 2026-12-04.md.
  COMMITS[P2] = { parents: [], subject: 'Merge pull request #19', date: '2026-11-25T17:00:00Z', files: { 'server/index.js': 'v0', 'docs/releases/2026-12-04.md': noteOn('2026-12-04') } };
  COMMITS[R] = { parents: [P2], subject: 'Merge pull request #35 note', date: '2026-12-04T08:00:00Z', files: { 'server/index.js': 'v2', 'docs/releases/2026-12-01.md': noteOn('2026-12-01'), 'docs/releases/2026-12-04.md': today } };
  const FRI = Date.parse('2026-12-04T15:00:00Z');
  try {
    const facts = await gather({
      rules: RULES, inputs: parseInputs({ ref: R }, RULES), now: FRI, repo: 'o/r', git: fakeGit({ 'origin/main': R, 'origin/production': P2 }),
      api: fakeApi(), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: R }),
    });
    assert.deepEqual(facts.notes.fresh.map((n) => n.path), ['docs/releases/2026-12-01.md', 'docs/releases/2026-12-04.md']);
    assert.deepEqual(facts.notes.gone.map((n) => n.path), ['docs/releases/2026-12-04.md']);
    assert.equal(facts.notes.gone[0].text, noteOn('2026-12-04'), 'production\'s own note, not the release\'s');
    const r = result(evaluate(facts), 'note');
    assert.equal(r.state, 'pass', r.message);
    assert.match(r.message, /Release note 2026-12-04, today in Vancouver: 1 fix, 0 new, 1 change; 1 older note renamed to the day it shipped/);
  } finally {
    delete COMMITS[P2];
    delete COMMITS[R];
  }
});

test('gather: a shipped note overwritten in place with today\'s items, not renamed away, is not a new note', async () => {
  const R = sha('c');
  const P2 = sha('6');
  const today = noteOn('2026-12-04').replace('Path to win shows its numbers again.', 'Maps open at a zoom that fits.');
  COMMITS[P2] = { parents: [], subject: 'Merge pull request #19', date: '2026-11-25T17:00:00Z', files: { 'server/index.js': 'v0', 'docs/releases/2026-12-04.md': noteOn('2026-12-04') } };
  COMMITS[R] = { parents: [P2], subject: 'Merge pull request #37', date: '2026-12-04T08:00:00Z', files: { 'server/index.js': 'v2', 'docs/releases/2026-12-04.md': today } };
  try {
    const facts = await gather({
      rules: RULES, inputs: parseInputs({ ref: R }, RULES), now: Date.parse('2026-12-04T15:00:00Z'), repo: 'o/r', git: fakeGit({ 'origin/main': R, 'origin/production': P2 }),
      api: fakeApi(), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: R }),
    });
    assert.deepEqual(facts.notes.fresh, []);
    assert.deepEqual(facts.notes.gone, []);
    const r = result(evaluate(facts), 'note');
    assert.equal(r.state, 'fail');
    assert.match(r.message, /No new release note/);
  } finally {
    delete COMMITS[P2];
    delete COMMITS[R];
  }
});

test('gather: an old note corrected in place beside today\'s note leaves today\'s the only new one', async () => {
  const R = sha('b');
  const P2 = sha('5');
  COMMITS[P2] = { parents: [], subject: 'Merge pull request #19', date: '2026-11-25T17:00:00Z', files: { 'server/index.js': 'v0', 'docs/releases/2026-11-20.md': noteOn('2026-11-20') } };
  COMMITS[R] = { parents: [P2], subject: 'Merge pull request #38', date: '2026-12-04T08:00:00Z', files: { 'server/index.js': 'v2', 'docs/releases/2026-11-20.md': noteOn('2026-11-20').replace('Path to win shows its numbers again.', 'Path to win shows its numbers once more.'), 'docs/releases/2026-12-04.md': noteOn('2026-12-04').replace('Path to win shows its numbers again.', 'Maps open at a zoom that fits.') } };
  try {
    const facts = await gather({
      rules: RULES, inputs: parseInputs({ ref: R }, RULES), now: Date.parse('2026-12-04T15:00:00Z'), repo: 'o/r', git: fakeGit({ 'origin/main': R, 'origin/production': P2 }),
      api: fakeApi(), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: R }),
    });
    assert.deepEqual(facts.notes.fresh.map((n) => n.path), ['docs/releases/2026-12-04.md']);
    assert.deepEqual(facts.notes.gone, []);
    const r = result(evaluate(facts), 'note');
    assert.equal(r.state, 'pass', r.message);
  } finally {
    delete COMMITS[P2];
    delete COMMITS[R];
  }
});

test('gather: a note production holds, unchanged in the release, is neither fresh nor gone', async () => {
  const R = sha('d');
  const P2 = sha('7');
  COMMITS[P2] = { parents: [], subject: 'Merge pull request #19', date: '2026-11-25T17:00:00Z', files: { 'server/index.js': 'v0', 'docs/releases/2026-11-30.md': noteOn('2026-11-30') } };
  COMMITS[R] = { parents: [P2], subject: 'Merge pull request #36', date: '2026-12-02T16:30:00Z', files: { 'server/index.js': 'v2', 'docs/releases/2026-11-30.md': noteOn('2026-11-30') + '\nA line of prose.\n', 'docs/releases/2026-12-02.md': noteOn('2026-12-02').replace('Path to win shows its numbers again.', 'Maps open at a zoom that fits.') } };
  try {
    const facts = await gather({
      rules: RULES, inputs: parseInputs({ ref: R }, RULES), now: WED, repo: 'o/r', git: fakeGit({ 'origin/main': R, 'origin/production': P2 }),
      api: fakeApi(), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: R }),
    });
    assert.deepEqual(facts.notes.fresh.map((n) => n.path), ['docs/releases/2026-12-02.md'], 'prose edited, the same items: the same note');
    assert.deepEqual(facts.notes.gone, []);
  } finally {
    delete COMMITS[P2];
    delete COMMITS[R];
  }
});

test('gather: a note production holds under a name the release no longer has is handed to G-NOTE as gone', async () => {
  const R = sha('f');
  const P2 = sha('9');
  const today = noteOn('2026-12-02').replace('Path to win shows its numbers again.', 'Maps open at a zoom that fits.');
  // Production holds 2026-12-04.md; the release holds it as 2026-11-30.md (the same items) and adds today's note.
  COMMITS[P2] = { parents: [], subject: 'Merge pull request #19', date: '2026-11-25T17:00:00Z', files: { 'server/index.js': 'v0', 'docs/releases/2026-12-04.md': noteOn('2026-12-04') } };
  COMMITS[R] = { parents: [P2], subject: 'Merge pull request #34 rename', date: '2026-12-02T16:30:00Z', files: { 'server/index.js': 'v2', 'docs/releases/2026-11-30.md': noteOn('2026-11-30'), 'docs/releases/2026-12-02.md': today } };
  try {
    const facts = await gather({
      rules: RULES, inputs: parseInputs({ ref: R }, RULES), now: WED, repo: 'o/r', git: fakeGit({ 'origin/main': R, 'origin/production': P2 }),
      api: fakeApi(), health: async () => ({ reachable: true, ok: true, env: 'staging', sha: R }),
    });
    assert.deepEqual(facts.notes.fresh.map((n) => n.path), ['docs/releases/2026-11-30.md', 'docs/releases/2026-12-02.md']);
    assert.deepEqual(facts.notes.gone.map((n) => n.path), ['docs/releases/2026-12-04.md']);
    assert.deepEqual(facts.notes.held, ['docs/releases/2026-12-04.md'], 'production\'s notes, by name');
    const r = result(evaluate(facts), 'note');
    assert.equal(r.state, 'pass', r.message);
    assert.match(r.message, /Release note 2026-12-02, today in Vancouver: 1 fix, 0 new, 1 change; 1 older note renamed to the day it shipped/);
  } finally {
    delete COMMITS[P2];
    delete COMMITS[R];
  }
});
