// The app's version line, in words (web/src/components/FineprintWords.js
// lineWords): every state a place can be in, written out whole. Which parts
// a line has is decided in shared/version.js (lineOf); these are the words
// the app's foot, sign-in card and account menu show for them. The browser
// suite (e2e-fineprint.mjs) runs production and staging only, so the demo's
// line (a client's, word for word), the Local words, the urgent fix and a
// note dated after today (never shown as a day) are held here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lineOf, versionOf } from '../../shared/version.js';
import { LINE, PAGE, lineWords } from '../../web/src/components/FineprintWords.js';

const NOTES = (...ids) => ({ releases: ids.map((id) => ({ id })) });
const NEXT = [{ kind: 'fix', text: 'The volunteer calendar shows shifts you can sign up for.' }];
const AT = '2026-11-30T21:40:02.000Z';
const base = { commit: '754770c', startedAt: AT, whatsnew: NOTES('2026-12-04') };
// The line a reader in `zone` sees on `today`.
const words = (v, today = '2026-12-05', zone = 'UTC') => lineWords(lineOf(v === null ? null : versionOf(v), today, zone));
const NOTE_LINK = { to: '/whats-new/2026-12-04', text: 'What changed', name: 'What changed in version 2026-12-04' };
const NEXT_LINK = { to: '/whats-new/next', text: 'Upcoming changes', name: 'Upcoming changes, not yet released' };

test('released: the version, the day it was released, and the link to that release’s note', () => {
  const w = words({ ...base, env: 'production', next: NEXT });
  assert.equal(w.text, 'base.win · Version 2026-12-04 (754770c) · Released Dec 4, 2026 · What changed');
  assert.deepEqual(w.parts, [{ text: 'Version 2026-12-04 (754770c)' }, { text: 'Released', date: '2026-12-04' }]);
  assert.deepEqual(w.link, NOTE_LINK);
  // no commit known
  assert.equal(words({ ...base, env: 'production', commit: null }).text, 'base.win · Version 2026-12-04 · Released Dec 4, 2026 · What changed');
});

test('released, an urgent fix: “fix” in the version’s name', () => {
  const w = words({ env: 'production', commit: '9f3c2aa', whatsnew: NOTES('2026-12-08-fix', '2026-12-04') }, '2026-12-08');
  assert.equal(w.text, 'base.win · Version 2026-12-08 fix (9f3c2aa) · Released Dec 8, 2026 · What changed');
  assert.deepEqual(w.link, { to: '/whats-new/2026-12-08-fix', text: 'What changed', name: 'What changed in version 2026-12-08 fix' });
  assert.equal(words({ env: 'production', commit: '9f3c2aa', whatsnew: NOTES('2026-12-08-fix-2', '2026-12-08-fix') }, '2026-12-08').text,
    'base.win · Version 2026-12-08 fix 2 (9f3c2aa) · Released Dec 8, 2026 · What changed');
});

test('released, but holding a note dated after today (the gate refuses it): no day at all, never a day to come', () => {
  const v = { ...base, env: 'production', whatsnew: NOTES('2026-12-04', '2026-12-03-fix') };
  assert.equal(words(v, '2026-12-03').text, 'base.win · Version 2026-12-04 (754770c) · What changed');
  assert.equal(words(v, '2026-12-04').text, 'base.win · Version 2026-12-04 (754770c) · Released Dec 4, 2026 · What changed');
});

test('a released build under staging’s name (it follows the production branch): its place, and “Released”', () => {
  const w = words({ ...base, env: 'staging', next: NEXT, released: true });
  assert.equal(w.text, 'base.win · Staging · Version 2026-12-04 (754770c) · Released Dec 4, 2026 · What changed');
  assert.deepEqual(w.link, NOTE_LINK, 'never the unreleased list');
  assert.doesNotMatch(w.text, /Not yet released|Upcoming/);
});

test('a candidate: the version, “Not yet released” before its day with no day named, and since when this place has run it', () => {
  const v = { ...base, env: 'staging' };
  assert.equal(words(v, '2026-12-03').text, 'base.win · Staging · Version 2026-12-04 (754770c) · Not yet released · On staging since Nov 30, 2026 · What changed');
  assert.deepEqual(words(v, '2026-12-03').parts, [{ text: 'Staging' }, { text: 'Version 2026-12-04 (754770c)' }, { text: 'Not yet released' }, { text: 'On staging since', date: '2026-11-30' }]);
  // On and after its day: whether Promote has run is not known here, so no claim either way.
  assert.equal(words(v, '2026-12-04').text, 'base.win · Staging · Version 2026-12-04 (754770c) · On staging since Nov 30, 2026 · What changed');
  assert.deepEqual(words(v, '2026-12-04').parts, [{ text: 'Staging' }, { text: 'Version 2026-12-04 (754770c)' }, { text: 'On staging since', date: '2026-11-30' }]);
  assert.deepEqual(words(v).link, NOTE_LINK);
  for (const today of ['2026-12-03', '2026-12-04', '2026-12-05']) assert.doesNotMatch(words(v, today).text, /Released|Release day|Updated|Dec 4/, today);
  // A later deploy with nothing new to say: the same version, a newer "since".
  assert.equal(words({ ...v, startedAt: '2026-12-07T19:00:00.000Z' }, '2026-12-08').text, 'base.win · Staging · Version 2026-12-04 (754770c) · On staging since Dec 7, 2026 · What changed');
  // A developer's machine: "Running here since".
  assert.equal(words({ ...base, env: 'local', commit: null }, '2026-12-03').text, 'base.win · Local · Version 2026-12-04 · Not yet released · Running here since Nov 30, 2026 · What changed');
});

test('ahead: the build, “Not yet released”, since when, and the list of upcoming changes', () => {
  const w = words({ ...base, env: 'staging', next: NEXT });
  assert.equal(w.text, 'base.win · Staging · Build 754770c · Not yet released · On staging since Nov 30, 2026 · Upcoming changes');
  assert.deepEqual(w.link, NEXT_LINK);
  assert.doesNotMatch(w.text, /Version/);
  const local = words({ ...base, env: 'local', next: NEXT });
  assert.equal(local.text, 'base.win · Local · Build 754770c · Not yet released · Running here since Nov 30, 2026 · Upcoming changes');
  assert.deepEqual(local.link, NEXT_LINK);
  assert.equal(words({ ...base, env: 'local', commit: null, next: NEXT }).text, 'base.win · Local · Not yet released · Running here since Nov 30, 2026 · Upcoming changes');
});

test('“since” is the reader’s own day: an evening deploy in Vancouver is not “tomorrow”', () => {
  const v = { ...base, env: 'staging', next: NEXT, startedAt: '2026-12-02T01:05:00.000Z' };
  assert.equal(words(v, '2026-12-01', 'America/Vancouver').text, 'base.win · Staging · Build 754770c · Not yet released · On staging since Dec 1, 2026 · Upcoming changes');
  assert.equal(words(v, '2026-12-02', 'UTC').text, 'base.win · Staging · Build 754770c · Not yet released · On staging since Dec 2, 2026 · Upcoming changes');
});

test('the demo reads as a client’s server does, word for word: its own version, never “Not yet released”, never the unreleased list', () => {
  // Whatever unreleased files it holds, and whether or not a branch is named.
  for (const next of [[], NEXT]) {
    for (const released of [undefined, true]) {
      const w = words({ ...base, env: 'demo', next, released });
      assert.equal(w.text, 'base.win · Version 2026-12-04 (754770c) · Released Dec 4, 2026 · What changed');
      assert.deepEqual(w, words({ ...base, env: 'production', next }), 'a client’s line');
      assert.deepEqual(w.link, NOTE_LINK);
      assert.doesNotMatch(w.text, /Demo|Staging|Local|Upcoming|Not yet released|since|Build/);
    }
  }
  // Holding a note dated after today, and an urgent fix: as a client reads them.
  assert.equal(words({ ...base, env: 'demo', next: NEXT }, '2026-12-03').text, 'base.win · Version 2026-12-04 (754770c) · What changed');
  assert.equal(words({ env: 'demo', commit: '9f3c2aa', whatsnew: NOTES('2026-12-08-fix', '2026-12-04'), next: NEXT }, '2026-12-08').text, 'base.win · Version 2026-12-08 fix (9f3c2aa) · Released Dec 8, 2026 · What changed');
  // The words the line no longer has a use for are gone, not left to drift.
  assert.deepEqual(Object.keys(LINE.place).sort(), ['local', 'staging']);
  assert.ok(!('buildNewer' in LINE));
  // The words that named a planned day are gone: a note's day is the day it shipped.
  assert.deepEqual(Object.keys(LINE.when).sort(), ['notYet', 'released']);
  for (const w of Object.values(LINE.when)) assert.doesNotMatch(w, /Release day|Updated/);
});

test('no note held: the build alone, no link; nothing known yet: the link to every version', () => {
  for (const env of ['production', 'staging', 'demo', 'local']) {
    const w = words({ env, commit: '754770c', startedAt: AT, next: NEXT });
    assert.equal(w.text, 'base.win · Build 754770c', env);
    assert.equal(w.link, null);
  }
  assert.equal(words({ env: 'production' }).text, 'base.win');
  const none = words(null);
  assert.equal(none.text, 'base.win · What changed');
  assert.deepEqual(none.parts, []);
  assert.deepEqual(none.link, { to: '/whats-new', text: 'What changed', name: 'What changed in each version' });
});

test('the page of upcoming changes links on to “All versions”: a note held is not always released yet', () => {
  assert.equal(PAGE.all, 'All versions');
  for (const [key, value] of Object.entries(PAGE)) if (typeof value === 'string') assert.doesNotMatch(value, /Released versions/i, key);
  assert.ok(!('released' in PAGE), 'no link is named “Released versions”');
  const page = readFileSync(new URL('../../web/src/pages/WhatsNewPage.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /PAGE\.released/);
  assert.equal(LINE.brand, 'base.win');
});

test('the line draws these words and no others of its own', () => {
  const src = readFileSync(new URL('../../web/src/components/Fineprint.jsx', import.meta.url), 'utf8');
  assert.match(src, /lineWords\(/, 'Fineprint.jsx takes its words from lineWords');
  assert.doesNotMatch(src, /LINE\.(when|version|build|buildNewer|notYet|upcoming|whatChanged)/, 'and writes none beside it');
});
