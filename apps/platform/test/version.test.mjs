// The control centre's own version line (FINEPRINT 7): it deploys apart
// from clients, so it says its own version, from its own checkout.
//   · which place it is: on Render, the branch `main` is the staging copy
//     and any other branch is released; off Render it is a developer's machine;
//   · the line's words for each state; a build that is not released says
//     since when it has run here, on the owner's calendar (Vancouver), not
//     the UTC day; no line or note shows a day still to come (a note is
//     named for the day it reached production);
//   · the line is on every page, the sign-in page too; "What changed" is a
//     link only when signed in, so the control centre gains no open route;
//   · /whats-new needs sign-in, and lists the releases this checkout holds
//     (and, off production, what is in no note yet);
//   · /healthz gains commit, sha, startedAt, release and env, on any host,
//     and still says nothing else.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { freshApp, setUp, browser, baseEnv, HEALTH_KEYS } from './helpers.mjs';
import { opsPlace, opsVersion, lineWords, _setSharedForTest } from '../version.mjs';
import { whatsNewPage } from '../pages/whatsnew.mjs';
import { dateWords, dayIn } from '../../../shared/version.js';

const KEYS = ['RENDER', 'RENDER_GIT_COMMIT', 'RENDER_GIT_BRANCH', 'GIT_COMMIT', 'RENDER_API_KEY', 'RENDER_SERVICE_ID'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
for (const k of KEYS) delete process.env[k];
after(() => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  _setSharedForTest(null);
  baseEnv();
});

const NOTE = (id, items = [{ kind: 'fix', text: 'Path to win shows its numbers again.' }], more = {}) => ({ id, release: id.slice(0, 10), fix: /-fix/.test(id) ? 1 : 0, items, ...more });
const NEXT = [{ kind: 'fix', text: 'The volunteer calendar shows shifts you can sign up for.' }];
// A shared/ folder of its own: the notes it holds, and the unreleased files.
const shared = ({ releases = [NOTE('2026-12-04')], next = null } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ops-version-'));
  mkdirSync(join(dir, 'whatsnew-next'));
  if (releases) writeFileSync(join(dir, 'whatsnew.json'), JSON.stringify({ latest: releases[0]?.id ?? null, releases }));
  if (next) writeFileSync(join(dir, 'whatsnew-next/calendar.json'), JSON.stringify(next));
  _setSharedForTest({ shared: dir });
};
const SHA = '754770c0123456789abcdef0123456789abcdef0';

test('which place it is: on Render the branch main is the staging copy, any other is released; off Render, local', () => {
  assert.equal(opsPlace({ onRender: true, gitBranch: 'main' }), 'staging');
  assert.equal(opsPlace({ onRender: true, gitBranch: 'ops' }), 'production');
  assert.equal(opsPlace({ onRender: true, gitBranch: 'production' }), 'production');
  assert.equal(opsPlace({ onRender: true, gitBranch: '' }), 'production', 'no branch said: never taken for the staging copy');
  assert.equal(opsPlace({ onRender: false, gitBranch: 'main' }), 'local');
  assert.equal(opsPlace({ onRender: false, gitBranch: '' }), 'local');
});

test('the line’s words for each state', () => {
  shared({ next: NEXT });
  // 5:05 pm on Dec 1 in Vancouver: already Dec 2 in UTC.
  const EVENING = '2026-12-02T01:05:00.000Z';
  const at = (settings, today, startedAt = EVENING) => lineWords({ ...opsVersion({ gitCommit: SHA, ...settings }), startedAt }, today).text;
  // released: whatever unreleased files the checkout holds
  assert.equal(at({ onRender: true, gitBranch: 'ops' }, '2026-12-04'), 'base.win control centre · Version 2026-12-04 (754770c) · Released Dec 4, 2026 · What changed');
  assert.equal(at({ onRender: true, gitBranch: 'ops' }, '2026-12-09'), 'base.win control centre · Version 2026-12-04 (754770c) · Released Dec 4, 2026 · What changed');
  assert.ok(!('upcoming' in opsVersion({ onRender: true, gitBranch: 'ops', gitCommit: SHA })));
  // released, but holding a note dated after today (the gate refuses it): no day at all
  assert.equal(at({ onRender: true, gitBranch: 'ops' }, '2026-12-03'), 'base.win control centre · Version 2026-12-04 (754770c) · What changed');
  // the staging copy, ahead: since the day it started, on the owner's calendar
  assert.equal(at({ onRender: true, gitBranch: 'main' }, '2026-12-01'), 'base.win control centre · Staging · Build 754770c · Not yet released · On staging since Dec 1, 2026 · Upcoming changes');
  assert.equal(at({ onRender: true, gitBranch: 'main' }, '2026-12-01', '2026-12-01T21:40:00.000Z'), 'base.win control centre · Staging · Build 754770c · Not yet released · On staging since Dec 1, 2026 · Upcoming changes');
  // its own start, when none is handed in
  assert.match(lineWords(opsVersion({ onRender: true, gitBranch: 'main', gitCommit: SHA })).text, /^base\.win control centre · Staging · Build 754770c · Not yet released · On staging since [A-Z][a-z]{2} \d{1,2}, \d{4} · Upcoming changes$/);
  // the staging copy with nothing unreleased: a candidate, "Not yet released"
  // before its day with no day named, no claim on or after it, and since
  // when it has run here
  shared();
  assert.equal(at({ onRender: true, gitBranch: 'main' }, '2026-12-03'), 'base.win control centre · Staging · Version 2026-12-04 (754770c) · Not yet released · On staging since Dec 1, 2026 · What changed');
  assert.equal(at({ onRender: true, gitBranch: 'main' }, '2026-12-04'), 'base.win control centre · Staging · Version 2026-12-04 (754770c) · On staging since Dec 1, 2026 · What changed');
  const cand = lineWords({ ...opsVersion({ onRender: true, gitBranch: 'main', gitCommit: SHA }), startedAt: EVENING }, '2026-12-03');
  assert.deepEqual(cand.parts, [{ text: 'base.win control centre' }, { text: 'Staging' }, { text: 'Version 2026-12-04 (754770c)' }, { text: 'Not yet released' }, { text: 'On staging since', date: '2026-12-01' }]);
  // a developer's machine, no commit
  assert.equal(at({ onRender: false, gitCommit: '' }, '2026-12-09'), 'base.win control centre · Local · Version 2026-12-04 · Running here since Dec 1, 2026 · What changed');
  // never a day still to come, wherever it runs
  for (const settings of [{ onRender: true, gitBranch: 'ops' }, { onRender: true, gitBranch: 'main' }, { onRender: false }]) {
    for (const today of ['2026-12-01', '2026-12-03']) assert.doesNotMatch(at(settings, today), /Dec 4|Release day|Updated|Released/, `${JSON.stringify(settings)} ${today}`);
  }
  // an urgent fix
  shared({ releases: [NOTE('2026-12-08-fix'), NOTE('2026-12-04')] });
  assert.equal(at({ onRender: true, gitBranch: 'ops' }, '2026-12-08'), 'base.win control centre · Version 2026-12-08 fix (754770c) · Released Dec 8, 2026 · What changed');
  // no note held: the build alone, and no link
  shared({ releases: null });
  const none = lineWords(opsVersion({ onRender: true, gitBranch: 'ops', gitCommit: SHA }));
  assert.equal(none.text, 'base.win control centre · Build 754770c');
  assert.equal(none.link, null);
  assert.equal(lineWords(opsVersion({ onRender: false, gitCommit: '' })).text, 'base.win control centre');
});

const { app, db } = await freshApp();
const op = await setUp(app, db);
const made = await op.b.post('/new', { name: 'x', display: 'Example X', city: 'Exampleton', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: 'council', sw: '50.6, -120.5', ne: '50.8, -120.2' });
assert.equal(made.status, 303);
const footOf = (body) => /<footer class="oc-fine"[^>]*>([\s\S]*?)<\/footer>/.exec(body)?.[1] ?? null;
const plain = (foot) => foot.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

test('the line is on every page; “What changed” is a link only when signed in', async (t) => {
  shared();
  process.env.RENDER_GIT_COMMIT = SHA;
  // Undone even when an assertion fails, so no later test sees this commit.
  t.after(() => { delete process.env.RENDER_GIT_COMMIT; });
  // Since when this machine has run it: the day it started, on the owner's calendar.
  const started = dayIn((await (await op.b.get('/healthz')).json()).startedAt, 'America/Vancouver');
  // A candidate: "Not yet released" before the note's day (Dec 4), no claim after it.
  const want = `base.win control centre · Local · Version 2026-12-04 (754770c) · Running here since ${dateWords(started)} · What changed`;
  const dueWant = want.replace(' · Running here', ' · Not yet released · Running here');
  for (const path of ['/', '/new', '/existing', '/c/x', '/c/x/setup', '/c/x/edit', '/key', '/log', '/whats-new']) {
    const res = await op.b.get(path);
    assert.equal(res.status, 200, path);
    const body = await res.text();
    const foot = footOf(body);
    assert.ok(foot, `${path} has the line`);
    assert.ok([want, dueWant].includes(plain(foot)), `${path}: ${plain(foot)}`);
    assert.match(foot, /<a href="\/whats-new" aria-label="What changed in version 2026-12-04">What changed<\/a>/, `${path}: the link, by its full name`);
    // The only date on the line is since when this machine has run it (which
    // is the note's own day when the tests run on Dec 4): never a release day.
    assert.doesNotMatch(foot, /Released/, `${path}: a candidate names no release day`);
    assert.equal(foot.match(/<time\b/g).length, 1, `${path}: one date, since when`);
    assert.ok(foot.includes(`<time datetime="${started}">${dateWords(started)}</time>`), `${path}: since when, as a date`);
    assert.equal(body.match(/<footer class="oc-fine"/g).length, 1, 'once');
    assert.ok(body.indexOf('</main>') < body.indexOf('<footer class="oc-fine"'), 'after the page’s own content');
    assert.doesNotMatch(foot, /style=|<script/, 'no inline style or script (the CSP allows neither)');
  }
  const out = browser(app);
  for (const path of ['/signin']) {
    const res = await out.get(path);
    assert.equal(res.status, 200, path);
    const foot = footOf(await res.text());
    assert.ok(foot, `${path} has the line`);
    const outWant = [want, dueWant].map((w) => w.replace(' · What changed', ''));
    assert.ok(outWant.includes(plain(foot)), plain(foot));
    assert.doesNotMatch(foot, /<a\b|What changed/, 'signed out: no link, and no words that would be one');
  }
  delete process.env.RENDER_GIT_COMMIT;
});

test('/whats-new needs sign-in; signed in it lists the releases, and off production what is in no note yet', async () => {
  shared({ releases: [NOTE('2026-12-11', [
    { kind: 'fix', text: 'Path to win shows its numbers again.' },
    { kind: 'new', feature: 'maps.choice', text: 'Choose the street map your team sees.' },
    { kind: 'change', text: 'A lettered door at a house now reads "Suite B".' },
  ], { next: [{ text: 'The calendar link will be called "<campaign> calendar".' }] }), NOTE('2026-12-04')], next: NEXT });
  const out = browser(app);
  const refused = await out.get('/whats-new');
  assert.equal(refused.status, 303);
  assert.equal(refused.headers.get('location'), '/signin');
  assert.doesNotMatch(await refused.text(), /Path to win|Suite B/);

  const res = await op.b.get('/whats-new');
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /<h1>What changed<\/h1>/);
  assert.ok(body.indexOf('id="2026-12-11"') > 0 && body.indexOf('id="2026-12-11"') < body.indexOf('id="2026-12-04"'), 'newest first');
  for (const words of ['Version 2026-12-11', 'Fixed', 'Changed', 'New', 'Path to win shows its numbers again.', 'Choose the street map your team sees.', 'Off until a manager turns it on',
    'A lettered door at a house now reads &quot;Suite B&quot;.', 'Coming in a later release:', 'The calendar link will be called &quot;&lt;campaign&gt; calendar&quot;.']) assert.ok(body.includes(words), words);
  // A developer's machine is not production: the unreleased list is shown, marked.
  assert.match(body, /<h2 id="upcoming">Upcoming changes<\/h2>/);
  assert.ok(body.includes(NEXT[0].text));
  assert.match(footOf(body), /<a href="\/whats-new#upcoming" aria-label="Upcoming changes, not yet released">Upcoming changes<\/a>/);
  // Released (on Render, not the main branch): never the unreleased list.
  Object.assign(process.env, { RENDER: 'true', RENDER_GIT_BRANCH: 'ops' });
  const released = await (await op.b.get('/whats-new')).text();
  assert.doesNotMatch(released, /Upcoming changes|id="upcoming"|in no release note yet/i);
  assert.ok(!released.includes(NEXT[0].text), 'a released control centre shows nothing unreleased');
  // "Released" from the note's day on; a day still to come is never shown.
  const when = dayIn(new Date().toISOString(), 'America/Vancouver') < '2026-12-11' ? '' : ' · Released Dec 11, 2026';
  assert.equal(plain(footOf(released)), `base.win control centre · Version 2026-12-11${when} · What changed`);
  delete process.env.RENDER;
  delete process.env.RENDER_GIT_BRANCH;
});

test('/whats-new: each note’s day is “Released <day>” where released, the bare day where not, and never a day to come', () => {
  const releases = [NOTE('2026-12-07'), NOTE('2026-12-02'), NOTE('2026-12-01')];
  const page = (version, today) => String(whatsNewPage({ version, releases, today }));
  const released = page({ env: 'production', state: 'released' }, '2026-12-07');
  for (const [id, words] of [['2026-12-07', 'Dec 7, 2026'], ['2026-12-02', 'Dec 2, 2026'], ['2026-12-01', 'Dec 1, 2026']]) {
    assert.ok(released.includes(`Released <time datetime="${id}">${words}</time>`), id);
  }
  // Staging the Thursday before: Monday's note is not released yet, and no day is named for it.
  const staging = page({ env: 'staging', state: 'candidate', upcoming: [] }, '2026-12-03');
  assert.match(staging, /<h2>Version 2026-12-07<\/h2>\s*<p class="oc-help">Not yet released<\/p>/);
  assert.ok(!staging.includes('datetime="2026-12-07"') && !staging.includes('Dec 7, 2026'), 'no planned day anywhere');
  assert.ok(staging.includes('<p class="oc-help"><time datetime="2026-12-02">Dec 2, 2026</time></p>'), 'an older note: its day, with no claim that Promote ran here');
  assert.doesNotMatch(staging, /Released/);
  // Should a released copy ever hold a note dated after today: no day at all,
  // never the day, and never "Not yet released" about the version it runs.
  const early = page({ env: 'production', state: 'released' }, '2026-12-03').split('<section class="oc-note" id="2026-12-07">')[1].split('</section>')[0];
  assert.doesNotMatch(early, /Dec 7, 2026|datetime="2026-12-07"|Not yet released/);
  assert.match(early, /<h2>Version 2026-12-07<\/h2>\s*<h3>/, 'the note: no day line under its heading');
});

test('/whats-new: a new item whose own words say when it is off gets no "Off until a manager turns it on"', () => {
  const items = [{ kind: 'new', feature: 'ticketsPaid', text: 'Paid tickets: built, and off until a later release, after your financial agent confirms.' }, { kind: 'new', feature: 'map', text: 'Choose the street map your team sees.' }];
  const body = String(whatsNewPage({ version: { env: 'production', state: 'released' }, releases: [NOTE('2026-12-07', items)], today: '2026-12-07' }));
  assert.ok(body.includes('after your financial agent confirms.</li>'), 'no suffix a manager could not make true');
  assert.ok(body.includes('Choose the street map your team sees. <span class="oc-help">Off until a manager turns it on</span>'));
});

test('/healthz gains commit, sha, startedAt, release and env, on any host, and nothing else', async (t) => {
  t.after(() => { for (const k of ['RENDER', 'RENDER_GIT_BRANCH', 'RENDER_GIT_COMMIT']) delete process.env[k]; });
  shared({ releases: [NOTE('2026-12-08-fix'), NOTE('2026-12-04')], next: NEXT });
  const b = browser(app);
  for (const host of [process.env.OPS_HOST, 'base-platform.onrender.com']) {
    const res = await b.get('/healthz', { host });
    assert.equal(res.status, 200);
    const h = await res.json();
    assert.deepEqual(Object.keys(h).sort(), HEALTH_KEYS);
    assert.deepEqual([h.ok, h.db], [true, 'ok']);
    assert.deepEqual([h.commit, h.sha], [null, null], 'no commit set here');
    assert.match(h.startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(h.release, '2026-12-08-fix');
    assert.equal(h.env, 'local');
  }
  Object.assign(process.env, { RENDER: 'true', RENDER_GIT_BRANCH: 'main', RENDER_GIT_COMMIT: SHA });
  const staging = await (await b.get('/healthz')).json();
  assert.deepEqual([staging.env, staging.commit, staging.sha, staging.release], ['staging', '754770c', SHA, '2026-12-08-fix']);
  assert.ok(!JSON.stringify(staging).includes('calendar'), 'never the unreleased items');
  process.env.RENDER_GIT_BRANCH = 'ops';
  assert.equal((await (await b.get('/healthz')).json()).env, 'production');
  for (const k of ['RENDER', 'RENDER_GIT_BRANCH', 'RENDER_GIT_COMMIT']) delete process.env[k];
  shared({ releases: null });
  assert.equal((await (await b.get('/healthz')).json()).release, null);
});
