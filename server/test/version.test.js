// Which version a place runs and whether it is released (FINEPRINT 2-5):
//   · versionOf over the table: production is released whatever unreleased
//     files it holds; so is the demo, by its name (it runs what clients run
//     and reads as a client's does), and any place that follows the branch
//     only Promote moves (the demo under staging's name, today); anywhere
//     else is a candidate with none, ahead with some; no note at all is
//     unknown;
//   · the order of versions: -fix after its day, -fix-10 after -fix-9;
//   · the line's parts for each state (lineOf), which every surface writes
//     in its own words; "since" is the day where the reader is, never the
//     UTC day; no line shows a day still to come (a note is named for
//     the day it reached production);
//   · GET /api/version: public, no-store, the database never asked; on
//     production there is no `upcoming` even with unreleased files held;
//     on staging they are listed; a missing or broken shared/whatsnew.json
//     is "unknown", never an error;
//   · BASE_ENV under its older name still gives staging;
//   · /api/health gains `release` and keeps every field it had.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { OLD_SETTINGS, bothNames } from '../../shared/old-names.js';
import { cleanItems, compareIds, dateWords, dayIn, idLabel, isReleased, lineOf, newestRelease, noteDay, parseId, saysOff, versionOf } from '../../shared/version.js';
import './helpers.js';
import { app } from '../index.js';
import { _setSharedForTest, currentVersion } from '../lib/version.js';
import { envName } from '../lib/org.js';

const NOTES = (...ids) => ({ latest: ids[0] ?? null, releases: ids.map((id) => ({ id, release: id.slice(0, 10), fix: parseId(id).fix, items: [{ kind: 'fix', text: 'A fix.' }] })) });
const NEXT = [{ kind: 'fix', text: 'The volunteer calendar shows shifts you can sign up for.' }];
const AT = '2026-11-30T21:40:02.000Z';

test('the order of versions: by date, then the weekly note, then -fix, -fix-2 … -fix-10', () => {
  const ids = ['2026-12-08-fix-10', '2026-12-11', '2026-12-08-fix', '2026-12-04', '2026-12-08-fix-9', '2026-12-08', '2026-12-08-fix-2'];
  assert.deepEqual([...ids].sort(compareIds), ['2026-12-04', '2026-12-08', '2026-12-08-fix', '2026-12-08-fix-2', '2026-12-08-fix-9', '2026-12-08-fix-10', '2026-12-11']);
  assert.deepEqual(parseId('2026-12-08-fix'), { id: '2026-12-08-fix', date: '2026-12-08', fix: 1 });
  assert.deepEqual(parseId('2026-12-08-fix-10'), { id: '2026-12-08-fix-10', date: '2026-12-08', fix: 10 });
  assert.deepEqual(parseId('2026-12-04'), { id: '2026-12-04', date: '2026-12-04', fix: 0 });
  for (const bad of ['next', '2026-12-08-fix-1', '2026-12-08-fix-0', '2026-12-8', 'README', '', null, '2026-12-04.md']) assert.equal(parseId(bad), null, String(bad));
  assert.equal(idLabel('2026-12-04'), '2026-12-04');
  assert.equal(idLabel('2026-12-08-fix'), '2026-12-08 fix');
  assert.equal(idLabel('2026-12-08-fix-2'), '2026-12-08 fix 2');
  // The compiled copy is newest first, but the newest is found whatever its order.
  assert.deepEqual(newestRelease(NOTES('2026-12-04', '2026-12-08-fix', '2026-11-27')), { id: '2026-12-08-fix', date: '2026-12-08', fix: 1 });
  assert.equal(newestRelease({ releases: [] }), null);
  assert.equal(newestRelease(null), null);
  assert.equal(newestRelease({ releases: [{ id: 'next' }] }), null);
});

test('versionOf, by place and content', () => {
  const base = { commit: '754770c', startedAt: AT, whatsnew: NOTES('2026-12-04') };
  // production: released, whatever unreleased files it holds; and it never says them
  for (const next of [[], NEXT]) {
    const v = versionOf({ ...base, env: 'production', next });
    assert.deepEqual(v, { env: 'production', commit: '754770c', startedAt: AT, state: 'released', release: { id: '2026-12-04', date: '2026-12-04', fix: 0 } });
    assert.ok(!('upcoming' in v), 'a client never shows unreleased items');
  }
  for (const env of ['staging', 'local']) {
    assert.deepEqual(versionOf({ ...base, env, next: [] }), { env, commit: '754770c', startedAt: AT, state: 'candidate', release: { id: '2026-12-04', date: '2026-12-04', fix: 0 }, upcoming: [] });
    assert.deepEqual(versionOf({ ...base, env, next: NEXT }), { env, commit: '754770c', startedAt: AT, state: 'ahead', release: { id: '2026-12-04', date: '2026-12-04', fix: 0 }, upcoming: NEXT });
  }
  // The demo, by its name: the public copy of what every client runs. It is
  // released like a client's server, whatever unreleased files it holds and
  // whatever branch is or is not named; it never says them.
  for (const next of [[], NEXT]) {
    for (const released of [undefined, false, true]) {
      const v = versionOf({ ...base, env: 'demo', next, released });
      assert.deepEqual(v, { env: 'demo', commit: '754770c', startedAt: AT, state: 'released', release: { id: '2026-12-04', date: '2026-12-04', fix: 0 } });
      assert.ok(!('upcoming' in v), 'the demo never shows unreleased items');
    }
  }
  // A place that follows the branch only Promote moves runs a released build,
  // whatever it calls itself (the demo follows `production` under staging's
  // name today): it keeps its own name, and says nothing unreleased.
  for (const env of ['staging', 'local']) {
    for (const next of [[], NEXT]) {
      const v = versionOf({ ...base, env, next, released: true });
      assert.deepEqual(v, { env, commit: '754770c', startedAt: AT, state: 'released', release: { id: '2026-12-04', date: '2026-12-04', fix: 0 } });
      assert.ok(!('upcoming' in v), `${env}, released: nothing unreleased to show`);
    }
    assert.ok(!('upcoming' in versionOf({ env, commit: '754770c', startedAt: AT, whatsnew: null, next: NEXT, released: true })), 'nor with no note held');
    assert.equal(versionOf({ ...base, env, next: NEXT, released: false }).state, 'ahead');
    assert.equal(versionOf({ ...base, env, next: NEXT, released: 'yes' }).state, 'ahead', 'only true is released');
  }
  // no note at all: unknown, anywhere
  for (const env of ['production', 'staging', 'demo', 'local']) {
    for (const whatsnew of [null, undefined, {}, { releases: [] }, 'x']) {
      const v = versionOf({ env, commit: '754770c', startedAt: AT, whatsnew, next: NEXT });
      assert.equal(v.state, 'unknown');
      assert.equal(v.release, null);
      assert.equal('upcoming' in v, env === 'staging' || env === 'local', `${env}: only a place that is not released lists what is unreleased`);
    }
  }
  // a place it does not know is treated as a developer's machine, never as production
  assert.equal(versionOf({ ...base, env: 'prod' }).env, 'local');
  assert.equal(versionOf({ ...base, env: undefined }).env, 'local');
  // no commit: null, not ''
  assert.equal(versionOf({ ...base, env: 'production', commit: '' }).commit, null);
  // only good items are handed on, and only an item's own fields
  const messy = [{ kind: 'fix', text: 'Good.', by: 'someone' }, { kind: 'new', text: 'No feature named.' }, { kind: 'fix', text: 'x'.repeat(91) }, { kind: 'fix', text: 'two\nlines' }, { kind: 'idea', text: 'No.' }, null, 'x'];
  assert.deepEqual(versionOf({ ...base, env: 'staging', next: messy }).upcoming, [{ kind: 'fix', text: 'Good.' }]);
  assert.deepEqual(cleanItems([{ kind: 'new', feature: 'maps.choice', text: 'Choose the street map.' }]), [{ kind: 'new', feature: 'maps.choice', text: 'Choose the street map.' }]);
});

test('the line’s parts for each state', () => {
  const base = { commit: '754770c', startedAt: AT, whatsnew: NOTES('2026-12-04') };
  const R = { id: '2026-12-04', label: '2026-12-04', commit: '754770c' };
  const NONE = { place: null, version: null, build: null, when: null, since: null, link: null };
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'production', next: NEXT }), '2026-12-04', 'UTC'),
    { ...NONE, state: 'released', version: R, when: { kind: 'released', date: '2026-12-04' }, link: { to: 'note', id: '2026-12-04' } });
  assert.equal(lineOf(versionOf({ ...base, env: 'production' }), '2026-12-09').when.kind, 'released');
  assert.equal(lineOf(versionOf({ ...base, env: 'production' })).when.kind, 'released', 'no day known: the release’s date (the gate made it a real day)');
  // a candidate says "not yet released" before its note's day, with no day
  // named; never claims Promote ran; and says since when this place has run it
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'staging' }), '2026-12-03', 'UTC'),
    { ...NONE, state: 'candidate', place: 'staging', version: R, when: { kind: 'notYet' }, since: '2026-11-30', link: { to: 'note', id: '2026-12-04' } });
  assert.equal(lineOf(versionOf({ ...base, env: 'staging' }), '2026-12-04').when, null, 'its day: whether Promote has run is not known here');
  assert.equal(lineOf(versionOf({ ...base, env: 'staging' }), '2026-12-09').when, null);
  assert.equal(lineOf(versionOf({ ...base, env: 'staging' })).when, null, 'no day known: it claims nothing');
  assert.equal(lineOf(versionOf({ ...base, env: 'staging', startedAt: null }), '2026-12-03', 'UTC').since, null, 'no start known: no "since"');
  // ahead: the build, since when, and the unreleased list
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'staging', next: NEXT }), '2026-12-01', 'UTC'),
    { ...NONE, state: 'ahead', place: 'staging', build: '754770c', since: '2026-11-30', link: { to: 'next' } });
  assert.equal(lineOf(versionOf({ ...base, env: 'local', next: NEXT })).place, 'local');
  // the demo: a client's line, part for part (no place word), whatever it
  // holds: its own version, never "not yet", never the unreleased list
  for (const next of [[], NEXT]) {
    assert.deepEqual(lineOf(versionOf({ ...base, env: 'demo', next }), '2026-12-05', 'UTC'), lineOf(versionOf({ ...base, env: 'production', next }), '2026-12-05', 'UTC'));
    assert.deepEqual(lineOf(versionOf({ ...base, env: 'demo', next }), '2026-12-05', 'UTC'),
      { ...NONE, state: 'released', version: R, when: { kind: 'released', date: '2026-12-04' }, link: { to: 'note', id: '2026-12-04' } });
  }
  // an answer that names the demo is read as released whatever state it gives
  // (a kept answer, another server's): the line never says "not yet" there
  for (const state of ['ahead', 'candidate', 'released']) {
    const said = { env: 'demo', commit: '754770c', startedAt: AT, state, release: { id: '2026-12-04', date: '2026-12-04', fix: 0 }, upcoming: NEXT };
    assert.deepEqual(lineOf(said, '2026-12-05', 'UTC'), { ...NONE, state: 'released', version: R, when: { kind: 'released', date: '2026-12-04' }, link: { to: 'note', id: '2026-12-04' } }, state);
  }
  // unknown: the build and nothing else
  assert.deepEqual(lineOf(versionOf({ env: 'staging', commit: '754770c', startedAt: AT, next: NEXT })),
    { ...NONE, state: 'unknown', build: '754770c' });
  // an urgent fix
  const fix = lineOf(versionOf({ env: 'production', commit: '9f3c2aa', whatsnew: NOTES('2026-12-08-fix', '2026-12-04') }));
  assert.deepEqual(fix.version, { id: '2026-12-08-fix', label: '2026-12-08 fix', commit: '9f3c2aa' });
  assert.deepEqual(fix.when, { kind: 'released', date: '2026-12-08' });
  // nothing known yet (a first open with no signal)
  assert.deepEqual(lineOf(null), { ...NONE, state: 'none' });
  assert.equal(dateWords('2026-12-04'), 'Dec 4, 2026');
  assert.equal(dateWords('2026-11-30T21:40:02.000Z'), 'Nov 30, 2026');
  assert.equal(dateWords('soon'), '');
});

test('a released build under staging’s name keeps its place word and says “Released”; the demo, by its own name, has none', () => {
  const base = { commit: '754770c', startedAt: AT, whatsnew: NOTES('2026-12-04'), next: NEXT, released: true };
  const want = { state: 'released', place: null, version: { id: '2026-12-04', label: '2026-12-04', commit: '754770c' }, build: null,
    when: { kind: 'released', date: '2026-12-04' }, since: null, link: { to: 'note', id: '2026-12-04' } };
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'staging' }), '2026-12-05', 'UTC'), { ...want, place: 'staging' });
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'demo' }), '2026-12-05', 'UTC'), want);
  // Should it ever hold a note dated after today, the demo names no day, as a client does.
  assert.equal(lineOf(versionOf({ ...base, env: 'demo' }), '2026-12-03', 'UTC').when, null);
});

test('“since” is the day where the reader is, not the UTC day', () => {
  // 5:05 pm on Dec 1 in Vancouver is already Dec 2 in UTC.
  const evening = '2026-12-02T01:05:00.000Z';
  const base = { commit: '754770c', startedAt: evening, whatsnew: NOTES('2026-12-04') };
  for (const next of [[], NEXT]) {
    const v = versionOf({ ...base, env: 'staging', next });
    assert.equal(lineOf(v, '2026-12-01', 'America/Vancouver').since, '2026-12-01', 'the reader’s own day');
    assert.equal(lineOf(v, '2026-12-02', 'UTC').since, '2026-12-02');
    assert.equal(lineOf(v, '2026-12-02', 'Asia/Tokyo').since, '2026-12-02');
  }
  assert.equal(dayIn(evening, 'America/Vancouver'), '2026-12-01');
  assert.equal(dayIn(evening, 'UTC'), '2026-12-02');
  // Vancouver by B.C.'s rule (UTC-7 all year), whatever this runtime's zone
  // rules say: 07:30 UTC on Dec 2 is 00:30 on Dec 2 there, not 23:30 on Dec 1.
  assert.equal(dayIn('2026-12-02T06:59:59.000Z', 'America/Vancouver'), '2026-12-01');
  assert.equal(dayIn('2026-12-02T07:30:00.000Z', 'America/Vancouver'), '2026-12-02');
  // The day turns at that zone's own midnight (a zone eight hours behind UTC).
  assert.equal(dayIn('2026-12-01T07:59:59.000Z', 'Etc/GMT+8'), '2026-11-30');
  assert.equal(dayIn('2026-12-01T08:00:00.000Z', 'Etc/GMT+8'), '2026-12-01');
  // A date alone is a calendar day already: no zone moves it.
  assert.equal(dayIn('2026-12-04', 'America/Vancouver'), '2026-12-04');
  assert.equal(dayIn('2026-12-04', 'Asia/Tokyo'), '2026-12-04');
  // With no zone named it is this machine’s own calendar (a browser: the reader’s).
  assert.match(dayIn(evening), /^2026-12-0[12]$/);
  for (const bad of ['soon', '', null, undefined, '2026-13-45T99:00:00Z']) assert.equal(dayIn(bad, 'UTC'), null, String(bad));
  assert.equal(dayIn(evening, 'Not/AZone'), '2026-12-02', 'a zone it does not know: the UTC day, never an error');
});

test('no line and no note ever shows a day still to come (a note is named for the day it reached production)', () => {
  // A note held before its day: the gate refuses to promote it (G-NOTE), but
  // should a released place hold one, its line names no day at all.
  const v = versionOf({ env: 'production', commit: '754770c', startedAt: AT, whatsnew: NOTES('2026-12-04', '2026-12-03-fix') });
  assert.equal(v.release.id, '2026-12-04');
  assert.equal(lineOf(v, '2026-12-03').when, null, 'the day before: no day, not “Released” a day to come');
  assert.deepEqual(lineOf(v, '2026-12-04').when, { kind: 'released', date: '2026-12-04' });
  assert.deepEqual(lineOf(v, '2026-12-05').when, { kind: 'released', date: '2026-12-04' });
  assert.equal(lineOf(v, '2026-12-03').link.id, '2026-12-04');
  // Every place, every state, every day around the note's: a date on the
  // line is never after today.
  const days = ['2026-11-30', '2026-12-03', '2026-12-04', '2026-12-05', '2027-01-04'];
  for (const env of ['production', 'demo', 'staging', 'local']) {
    for (const next of [[], NEXT]) {
      for (const released of [false, true]) {
        for (const today of days) {
          const line = lineOf(versionOf({ env, commit: '754770c', startedAt: AT, whatsnew: NOTES('2026-12-04'), next, released }), today, 'UTC');
          if (line.when?.date) assert.ok(line.when.date <= today, `${env} ${today}: ${JSON.stringify(line.when)}`);
          if (line.when?.kind === 'notYet') assert.ok(today < '2026-12-04' && line.state !== 'released', `${env} ${today}: not yet only before the day, where it is not released`);
          const day = noteDay('2026-12-04', today, line.state === 'released');
          if (line.state === 'released') assert.notEqual(day?.kind, 'notYet', `${env} ${today}: a released place never says “Not yet released” on What changed`);
          if (day?.date) assert.ok(day.date <= today, `${env} ${today}: note day ${JSON.stringify(day)}`);
        }
      }
    }
  }
  // The What changed pages: the same rule for each note's day.
  assert.equal(noteDay('2026-12-04', '2026-12-03', true), null, 'a released place never says "not yet" about what it runs, and names no day to come');
  assert.deepEqual(noteDay('2026-12-04', '2026-12-03', false), { kind: 'notYet' });
  assert.deepEqual(noteDay('2026-12-04', '2026-12-04', true), { kind: 'released', date: '2026-12-04' });
  assert.deepEqual(noteDay('2026-12-04', '2026-12-09', false), { kind: 'date', date: '2026-12-04' }, 'a place that is not released claims no Promote');
  assert.deepEqual(noteDay('2026-12-04', null, true), { kind: 'released', date: '2026-12-04' });
  assert.equal(noteDay('soon', '2026-12-03', true), null);
  assert.equal(isReleased({ env: 'production', state: 'released' }), true);
  assert.equal(isReleased({ env: 'demo', state: 'candidate' }), true);
  assert.equal(isReleased({ env: 'staging', state: 'released' }), true, 'a copy Promote alone moves');
  assert.equal(isReleased({ env: 'staging', state: 'candidate' }), false);
  assert.equal(isReleased(null), false);
});

test('a new item says "Off until a manager turns it on" only where its own words do not already say when it is off', () => {
  assert.equal(saysOff({ kind: 'new', text: 'Paid tickets: built, and off until a later release, after your financial agent confirms.' }), true);
  assert.equal(saysOff({ kind: 'new', text: 'Events with free RSVPs: off for every campaign until a manager turns it on.' }), true);
  assert.equal(saysOff({ kind: 'new', text: 'Choose the street map your team sees.' }), false);
  // Every shipped note's paid-tickets item: no suffix a manager could not make true.
  const all = JSON.parse(readFileSync(new URL('../../shared/whatsnew.json', import.meta.url), 'utf8')).releases.flatMap((r) => r.items);
  for (const it of all.filter((x) => x.feature === 'ticketsPaid')) assert.ok(saysOff(it), it.text);
});

// ── The server ──
const ENV_KEYS = [...bothNames('BASE_ENV'), 'NODE_ENV', 'RENDER', 'RENDER_GIT_COMMIT', 'RENDER_GIT_BRANCH', 'GIT_COMMIT'];
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const setEnv = (settings) => {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, settings);
};
after(() => {
  for (const k of ENV_KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  _setSharedForTest(null);
});
// A shared/ folder of its own: the notes it holds, and the unreleased files.
const shared = ({ notes = NOTES('2026-12-04'), next = {} } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'version-'));
  mkdirSync(join(dir, 'whatsnew-next'));
  if (notes !== null) writeFileSync(join(dir, 'whatsnew.json'), typeof notes === 'string' ? notes : JSON.stringify(notes));
  writeFileSync(join(dir, 'whatsnew-next/README.md'), 'The rule.\n');
  for (const [name, body] of Object.entries(next)) writeFileSync(join(dir, 'whatsnew-next', name), typeof body === 'string' ? body : JSON.stringify(body));
  _setSharedForTest({ shared: dir });
  return dir;
};
const version = async () => {
  const res = await app.request('/api/version');
  return { res, body: await res.json() };
};

test('GET /api/version on production: released, and never the unreleased files', async () => {
  setEnv({ BASE_ENV: 'production', RENDER_GIT_COMMIT: '754770c0123456789abcdef0123456789abcdef0' });
  shared({ next: { 'calendar.json': NEXT } });
  const { res, body } = await version();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(body).sort(), ['commit', 'env', 'release', 'startedAt', 'state']);
  assert.equal(body.env, 'production');
  assert.equal(body.state, 'released');
  assert.deepEqual(body.release, { id: '2026-12-04', date: '2026-12-04', fix: 0 });
  assert.match(body.startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(!JSON.stringify(body).includes('calendar'), 'nothing unreleased is in a client’s answer');
});

test('GET /api/version on staging: ahead with unreleased files (listed, by file name), a candidate with none', async () => {
  setEnv({ BASE_ENV: 'staging' });
  shared({ next: {
    'b-maps.json': [{ kind: 'change', text: 'A change.' }],
    'a-calendar.json': NEXT,
    'Bad_Name.json': [{ kind: 'fix', text: 'A file whose name is not a branch’s is not read.' }],
    'broken.json': '{ not json',
    'notes.txt': 'not a list',
  } });
  const ahead = (await version()).body;
  assert.equal(ahead.env, 'staging');
  assert.equal(ahead.state, 'ahead');
  assert.deepEqual(ahead.upcoming, [...NEXT, { kind: 'change', text: 'A change.' }]);
  assert.deepEqual(ahead.release, { id: '2026-12-04', date: '2026-12-04', fix: 0 });
  shared();
  const candidate = (await version()).body;
  assert.equal(candidate.state, 'candidate');
  assert.deepEqual(candidate.upcoming, []);
});

test('a service that follows the production branch is released, whatever BASE_ENV calls it (the demo)', async () => {
  // demo.base.win follows `production` and is set up as staging: after
  // Promote it runs exactly what every client runs.
  setEnv({ BASE_ENV: 'staging', RENDER: 'true', RENDER_GIT_BRANCH: 'production', RENDER_GIT_COMMIT: '754770c0123456789abcdef0123456789abcdef0' });
  shared({ next: { 'calendar.json': NEXT } });
  // What it runs, as the server knows it (and /api/health says).
  const known = currentVersion();
  assert.deepEqual(Object.keys(known).sort(), ['commit', 'env', 'release', 'startedAt', 'state']);
  assert.equal(known.env, 'staging', 'it keeps its own name');
  assert.equal(known.state, 'released');
  assert.ok(!JSON.stringify(known).includes('calendar'), 'nothing unreleased is in its answer');
  // That is the demo today, and the demo shows nothing of the line (owner,
  // Dec 1 2026): its answer to the app says only that it is hidden.
  const { body } = await version();
  assert.deepEqual(body, { env: 'demo', state: 'hidden' });
  // Staging itself follows `main`: it runs ahead of releases.
  setEnv({ BASE_ENV: 'staging', RENDER: 'true', RENDER_GIT_BRANCH: 'main' });
  assert.equal((await version()).body.state, 'ahead');
  // A branch that runs ahead of releases too (the demo's own, later) is not released.
  setEnv({ BASE_ENV: 'staging', RENDER: 'true', RENDER_GIT_BRANCH: 'demo' });
  assert.equal((await version()).body.state, 'ahead');
  assert.deepEqual((await version()).body.upcoming, NEXT);
  // No branch said (a developer's machine, a test): nothing is claimed.
  setEnv({ BASE_ENV: 'staging' });
  assert.equal((await version()).body.state, 'ahead');
  setEnv({ BASE_ENV: 'staging', RENDER_GIT_BRANCH: ' production ' });
  assert.equal(currentVersion().state, 'released', 'spaces around the name are not part of it');
  assert.equal((await version()).body.state, 'hidden', 'and so it is the demo');
});

test('a hosted server named demo is released by its name, and its answer to the app is hidden', async () => {
  // BASE_ENV=demo on Render: "demo" is an environment's name
  // (lib/envname.js). What it runs is released, and the line it would have
  // is a client's, whatever branch it follows and with none named; but the
  // demo shows nothing of the line (owner, Dec 1 2026), so GET /api/version
  // answers only that it is hidden.
  for (const branch of [{}, { RENDER_GIT_BRANCH: 'production' }, { RENDER_GIT_BRANCH: 'main' }]) {
    setEnv({ BASE_ENV: 'demo', RENDER: 'true', RENDER_GIT_COMMIT: '754770c0123456789abcdef0123456789abcdef0', ...branch });
    shared({ next: { 'calendar.json': NEXT } });
    assert.deepEqual((await version()).body, { env: 'demo', state: 'hidden' });
    const body = currentVersion();
    assert.equal(envName(), 'demo', 'the server knows demo as a name');
    assert.equal(body.env, 'demo');
    assert.deepEqual(Object.keys(body).sort(), ['commit', 'env', 'release', 'startedAt', 'state']);
    assert.equal(body.state, 'released');
    assert.ok(!JSON.stringify(body).includes('calendar'), 'nothing unreleased is in its answer');
    const line = lineOf(body, '2026-12-05', 'UTC');
    assert.deepEqual(line, { state: 'released', place: null, version: { id: '2026-12-04', label: '2026-12-04', commit: '754770c' }, build: null,
      when: { kind: 'released', date: '2026-12-04' }, since: null, link: { to: 'note', id: '2026-12-04' } });
  }
  // The name alone decides it: no setting of this server's is read for it
  // but BASE_ENV.
  assert.equal(versionOf({ env: 'demo', commit: '754770c', whatsnew: NOTES('2026-12-04'), next: NEXT }).state, 'released');
});

test('BASE_ENV under its older name still gives staging', async () => {
  setEnv({ [OLD_SETTINGS.BASE_ENV]: 'staging' });
  shared({ next: { 'calendar.json': NEXT } });
  const { body } = await version();
  assert.equal(body.env, 'staging');
  assert.equal(body.state, 'ahead');
});

test('a missing or broken shared/whatsnew.json is “unknown”, never an error', async () => {
  setEnv({ BASE_ENV: 'production' });
  for (const notes of [null, '{ not json', '[]', '{"releases":"x"}']) {
    shared({ notes });
    const { res, body } = await version();
    assert.equal(res.status, 200);
    assert.equal(body.state, 'unknown');
    assert.equal(body.release, null);
    assert.equal((await (await app.request('/api/health')).json()).release, null);
  }
  // No shared folder at all.
  _setSharedForTest({ shared: join(tmpdir(), 'no-such-folder-for-version-test') });
  assert.equal((await version()).body.state, 'unknown');
  setEnv({ BASE_ENV: 'staging' });
  assert.deepEqual((await version()).body.upcoming, []);
});

test('the repository’s own notes: the server reads shared/ as it is', async () => {
  _setSharedForTest(null);
  setEnv({ BASE_ENV: 'production' });
  const compiled = JSON.parse(readFileSync(new URL('../../shared/whatsnew.json', import.meta.url), 'utf8'));
  assert.equal((await version()).body.release?.id ?? null, compiled.latest);
  assert.equal(currentVersion().release?.id ?? null, compiled.latest);
});

test('/api/health gains release, and keeps every field it had', async () => {
  setEnv({ BASE_ENV: 'staging' });
  shared({ notes: NOTES('2026-12-08-fix', '2026-12-04') });
  const h = await (await app.request('/api/health')).json();
  assert.equal(h.release, '2026-12-08-fix');
  for (const k of ['address', 'brand', 'build', 'campaignMade', 'commit', 'database', 'doorKey', 'entry', 'env', 'instance', 'ok', 'organization',
    'ownOrigin', 'platformKids', 'service', 'setupOpen', 'sha', 'startedAt', 'store', 'tzdataCurrent']) assert.ok(k in h, k);
  assert.equal(h.env, 'staging');
});

test('it is not answered on a campaign’s own website address', async () => {
  setEnv({ BASE_ENV: 'production' });
  shared();
  const before = process.env.SITE_HOSTS;
  process.env.SITE_HOSTS = 'campaign.example';
  try {
    const res = await app.request('http://campaign.example/api/version');
    const text = await res.text();
    assert.ok(res.status !== 200 || !/"release"/.test(text), `the website’s address gave ${res.status}`);
  } finally {
    if (before === undefined) delete process.env.SITE_HOSTS; else process.env.SITE_HOSTS = before;
  }
});
