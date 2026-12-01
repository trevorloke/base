// Dates, times, relative days, numbers and lists in each language
// (I18N.md §2.3): English keeps today's code paths; every other language
// goes through Intl with the Gregorian calendar and Latin digits pinned,
// times show minutes only when they are not :00, and a runtime with no
// date names for a language (desktop Chromium has none for Punjabi) is
// caught by what it prints, and uses the catalogue's month and weekday
// names instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFormat, isoDayIn, hasDateData, _forgetDateData } from '../../shared/i18n/format.js';
import { makeT } from '../../shared/i18n/t.js';
import { CODES } from '../../shared/i18n/languages.js';
import { fmtIn } from '../../shared/dayparts.js';
import en from '../../shared/i18n/en/date.js';

// B.C. is on UTC-7 all year from March 2026 (shared/dayparts.js).
const WHEN = '2026-11-20T19:00:00Z'; // Friday Nov 20, 12 p.m. in Vancouver
const HALF = '2026-11-20T20:30:00Z'; // 1:30 p.m.
const TZ = 'America/Vancouver';

test('every language: a known date in Latin digits on the Gregorian calendar', () => {
  for (const code of CODES) {
    const f = makeFormat(code);
    const s = f.date(WHEN, { tz: TZ, style: 'full' });
    assert.ok(s.includes('2026'), `${code}: ${s}`);
    assert.ok(s.includes('20'), `${code}: ${s}`);
    assert.ok(!/[٠-٩۰-۹०-९੦-੯]/.test(s), `${code}: Latin digits (${s})`);
    assert.ok(!/AH|Heisei|Reiwa|令和|民國|民国/.test(s), `${code}: Gregorian (${s})`);
    const n = f.number(1234567);
    assert.match(n.replace(/[^\d]/g, ''), /^1234567$/, `${code}: ${n}`);
  }
});

test('English: today\'s code paths, unchanged', () => {
  const f = makeFormat('en');
  for (const [style, opts] of [
    ['full', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }],
    ['long', { weekday: 'long', month: 'long', day: 'numeric' }],
    ['short', { weekday: 'short', month: 'short', day: 'numeric' }],
    ['medium', { month: 'short', day: 'numeric', year: 'numeric' }],
    ['monthDay', { month: 'short', day: 'numeric' }],
  ]) assert.equal(f.date(WHEN, { tz: TZ, style }), fmtIn(WHEN, TZ, opts), style);
  assert.equal(f.date(WHEN, { tz: TZ, opts: { month: 'long' } }), fmtIn(WHEN, TZ, { month: 'long' }));
  assert.equal(f.time(WHEN, { tz: TZ }), '12 p.m.');
  assert.equal(f.time(HALF, { tz: TZ }), '1:30 p.m.');
  assert.equal(f.time('2026-11-20T07:05:00Z', { tz: TZ }), '12:05 a.m.');
  assert.equal(f.clock('20:00'), '8 p.m.');
  assert.equal(f.clock('08:30'), '8:30 a.m.');
  assert.equal(f.clock('00:00'), '12 a.m.');
  assert.equal(f.clock('nope'), '');
  assert.equal(f.clock('20:00', { minutes: 'always' }), '8:00 p.m.', 'WhoVoted keeps :00');
  assert.equal(f.clock('08:30', { minutes: 'always' }), '8:30 a.m.');
  assert.equal(f.clock('nope', { minutes: 'always' }), '');
  assert.equal(f.timeRange(WHEN, HALF, { tz: TZ }), '12 – 1:30 p.m.');
  assert.equal(f.timeRange('2026-11-20T17:30:00Z', HALF, { tz: TZ }), '10:30 a.m. – 1:30 p.m.');
  assert.equal(f.timeRange(WHEN, null, { tz: TZ }), '12 p.m.');
  assert.equal(f.number(1234.5), (1234.5).toLocaleString('en-CA'));
  assert.equal(f.relativeDays(0), 'today');
  assert.equal(f.relativeDays(12), 'in 12 days');
  assert.equal(f.relativeDays(-3), '3 days ago');
  assert.equal(f.relativeDays(-1), 'yesterday');
  assert.equal(f.relativeDays(1), 'tomorrow');
  assert.equal(f.relativeDays(1234), 'in 1,234 days');
  assert.equal(f.relativeDays('x'), '');
});

test('other languages: Intl, minutes only when not :00', () => {
  const de = makeFormat('de');
  assert.equal(de.time(WHEN, { tz: TZ }), '12 Uhr');
  assert.equal(de.time(HALF, { tz: TZ }), '13:30');
  assert.equal(de.clock('20:00'), '20 Uhr');
  assert.equal(de.clock('20:00', { minutes: 'always' }), '20:00');
  assert.equal(de.number(1234.5), '1.234,5');
  assert.equal(makeFormat('fr').number(1234.5), '1 234,5');
  assert.equal(makeFormat('fr').relativeDays(0), 'aujourd’hui');
  assert.equal(makeFormat('de').relativeDays(-1), 'gestern');
  assert.equal(makeFormat('ja').relativeDays(3), '3 日後');
  assert.ok(makeFormat('ko').time(WHEN, { tz: TZ }).includes('12시'));
  assert.ok(!makeFormat('ko').time(WHEN, { tz: TZ }).includes(':'), 'no :00');
  assert.ok(makeFormat('tl').date(WHEN, { tz: TZ, style: 'long' }).includes('Nobyembre'), 'tl formats as fil');
  assert.ok(makeFormat('es').timeRange(WHEN, HALF, { tz: TZ }).includes('13:30') || makeFormat('es').timeRange(WHEN, HALF, { tz: TZ }).includes('1:30'));
  assert.equal(makeFormat('fr').list(['a', 'b', 'c']), 'a, b et c');
  assert.equal(makeFormat('en').list(['a', 'b', 'c']), 'a, b and c');
});

// A runtime with no Punjabi date names (desktop Chromium prints "M11 20"),
// and one that falls back to its root names: both are caught by what they print.
class NoNames extends Intl.DateTimeFormat {
  constructor(_loc, opts) { super('und-u-ca-gregory-nu-latn', opts); }
}
class MNames {
  constructor(_loc, opts) { this.real = new Intl.DateTimeFormat('und-u-ca-gregory-nu-latn', opts); this.opts = opts || {}; }
  formatToParts(d) {
    return this.real.formatToParts(d).map((p) => (p.type === 'month' && /long|short/.test(this.opts.month) ? { ...p, value: `M${new Date(d).getUTCMonth() + 1}` } : p));
  }
  format(d) { return this.formatToParts(d).map((p) => p.value).join(''); }
  resolvedOptions() { return { locale: 'pa' }; }
}
const fakeIntl = (DateTimeFormat) => ({ ...Intl, DateTimeFormat, RelativeTimeFormat: Intl.RelativeTimeFormat, NumberFormat: Intl.NumberFormat, ListFormat: Intl.ListFormat });
const PA_DATE = { 'date.month.11': 'ਨਵੰਬਰ', 'date.weekday.5': 'ਸ਼ੁੱਕਰਵਾਰ' };

test('no date names in the runtime: the catalogue\'s names are used (pa, ur, sw)', () => {
  for (const code of ['pa', 'ur', 'sw']) {
    for (const DTF of [NoNames, MNames]) {
      _forgetDateData();
      const intl = fakeIntl(DTF);
      assert.equal(hasDateData(code, intl), false, `${code} with ${DTF.name}`);
      const tEn = makeT(code, { english: en });
      const plain = makeFormat(code, { t: tEn, intl }).date(WHEN, { tz: TZ, style: 'monthDay' });
      assert.ok(plain.includes('Nov'), `${code}: English names until the campaign approves (${plain})`);
      assert.ok(!/M\d/.test(plain), plain);
      const t = makeT(code, { english: en, shipped: PA_DATE, campaign: { words: {}, english: [] } });
      const s = makeFormat(code, { t, intl }).date(WHEN, { tz: TZ, style: 'long' });
      assert.ok(s.includes('ਨਵੰਬਰ') && s.includes('ਸ਼ੁੱਕਰਵਾਰ') && s.includes('20'), `${code} ${DTF.name}: ${s}`);
    }
  }
  _forgetDateData();
  assert.equal(hasDateData('pa'), true, 'this Node has Punjabi names');
  assert.equal(hasDateData('en'), true);
});

test('isoDayIn: the YYYY-MM-DD trick, en-CA on purpose', () => {
  for (const tz of ['America/Vancouver', 'Asia/Tokyo', 'UTC', 'Nope/Zone']) {
    const d = isoDayIn(tz, new Date(WHEN));
    assert.match(d, /^\d{4}-\d{2}-\d{2}$/, tz);
  }
  assert.equal(isoDayIn('America/Vancouver', new Date('2026-11-21T06:30:00Z')), '2026-11-20');
  assert.equal(isoDayIn('Asia/Tokyo', new Date('2026-11-20T20:00:00Z')), '2026-11-21');
  assert.equal(isoDayIn('Nope/Zone', new Date('2026-11-21T06:30:00Z')), '2026-11-20', 'an unknown zone is the campaign\'s');
  // The same answer as the trick it stands for.
  const trick = (tz, d) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  for (const iso of ['2026-01-01T00:00:00Z', '2026-06-30T23:59:59Z', '2026-11-21T06:30:00Z']) assert.equal(isoDayIn('America/Vancouver', new Date(iso)), trick('America/Vancouver', new Date(iso)));
});
