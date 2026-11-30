// Which version a place runs and whether it is released (FINEPRINT 2-5):
//   · versionOf over the table: production is released whatever unreleased
//     files it holds; anywhere else is a candidate with none, ahead with
//     some; no note at all is unknown;
//   · the order of versions: -fix after its day, -fix-10 after -fix-9;
//   · the line's parts for each state (lineOf), which every surface writes
//     in its own words;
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
import { cleanItems, compareIds, dateWords, idLabel, lineOf, newestRelease, parseId, versionOf } from '../../shared/version.js';
import './helpers.js';
import { app } from '../index.js';
import { _setSharedForTest, currentVersion } from '../lib/version.js';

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
  for (const env of ['staging', 'demo', 'local']) {
    assert.deepEqual(versionOf({ ...base, env, next: [] }), { env, commit: '754770c', startedAt: AT, state: 'candidate', release: { id: '2026-12-04', date: '2026-12-04', fix: 0 }, upcoming: [] });
    assert.deepEqual(versionOf({ ...base, env, next: NEXT }), { env, commit: '754770c', startedAt: AT, state: 'ahead', release: { id: '2026-12-04', date: '2026-12-04', fix: 0 }, upcoming: NEXT });
  }
  // no note at all: unknown, anywhere
  for (const env of ['production', 'staging', 'demo', 'local']) {
    for (const whatsnew of [null, undefined, {}, { releases: [] }, 'x']) {
      const v = versionOf({ env, commit: '754770c', startedAt: AT, whatsnew, next: NEXT });
      assert.equal(v.state, 'unknown');
      assert.equal(v.release, null);
      assert.equal('upcoming' in v, env !== 'production');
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
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'production', next: NEXT }), '2026-12-01'),
    { state: 'released', place: null, version: R, build: null, when: { kind: 'updated', date: '2026-12-04' }, link: { to: 'note', id: '2026-12-04' }, newerThan: null });
  // a candidate says "not yet" until its release day, and never claims Promote ran
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'staging' }), '2026-12-03'),
    { state: 'candidate', place: 'staging', version: R, build: null, when: { kind: 'due', date: '2026-12-04' }, link: { to: 'note', id: '2026-12-04' }, newerThan: null });
  assert.equal(lineOf(versionOf({ ...base, env: 'staging' }), '2026-12-04').when.kind, 'day');
  assert.equal(lineOf(versionOf({ ...base, env: 'staging' }), '2026-12-09').when.kind, 'day');
  assert.equal(lineOf(versionOf({ ...base, env: 'staging' })).when.kind, 'day', 'no day known: it claims nothing');
  // ahead: the build, since when, and the unreleased list
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'staging', next: NEXT }), '2026-12-01'),
    { state: 'ahead', place: 'staging', version: null, build: '754770c', when: { kind: 'since', date: '2026-11-30' }, link: { to: 'next' }, newerThan: null });
  assert.equal(lineOf(versionOf({ ...base, env: 'local', next: NEXT })).place, 'local');
  // the demo, ahead: the newest note, never the unreleased list
  assert.deepEqual(lineOf(versionOf({ ...base, env: 'demo', next: NEXT }), '2026-12-01'),
    { state: 'ahead', place: 'demo', version: null, build: '754770c', when: null, link: { to: 'note', id: '2026-12-04' }, newerThan: '2026-12-04' });
  // unknown: the build and nothing else
  assert.deepEqual(lineOf(versionOf({ env: 'staging', commit: '754770c', startedAt: AT, next: NEXT })),
    { state: 'unknown', place: null, version: null, build: '754770c', when: null, link: null, newerThan: null });
  // an urgent fix
  const fix = lineOf(versionOf({ env: 'production', commit: '9f3c2aa', whatsnew: NOTES('2026-12-08-fix', '2026-12-04') }));
  assert.deepEqual(fix.version, { id: '2026-12-08-fix', label: '2026-12-08 fix', commit: '9f3c2aa' });
  assert.deepEqual(fix.when, { kind: 'updated', date: '2026-12-08' });
  // nothing known yet (a first open with no signal)
  assert.deepEqual(lineOf(null), { state: 'none', place: null, version: null, build: null, when: null, link: null, newerThan: null });
  assert.equal(dateWords('2026-12-04'), 'Dec 4, 2026');
  assert.equal(dateWords('2026-11-30T21:40:02.000Z'), 'Nov 30, 2026');
  assert.equal(dateWords('soon'), '');
});

// ── The server ──
const ENV_KEYS = [...bothNames('BASE_ENV'), 'NODE_ENV', 'RENDER', 'RENDER_GIT_COMMIT', 'GIT_COMMIT'];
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
