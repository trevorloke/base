// Money in each language (I18N.md §2.3): one deterministic formatter, no
// Intl for other languages, because the website renders on the server and
// hydrates in the browser and their ICU copies differ. Each language's
// pattern is CLDR's (scripts/money-data.mjs), frozen in money.js; CAD is
// always "$". English per call site is in i18n-english-snapshot.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtMoney, MONEY_DATA } from '../../shared/i18n/money.js';
import { CODES } from '../../shared/i18n/languages.js';
import { moneyData } from '../../scripts/money-data.mjs';

const NB = ' ';

test("each language's pattern, with the right space character", () => {
  const cases = {
    fr: [123456, `1${NB}234,56${NB}$`],
    de: [123456, `1.234,56${NB}$`],
    pt: [123456, `$${NB}1.234,56`],
    it: [123456789, `1.234.567,89${NB}$`],
    es: [123456, '$1,234.56'],
    ja: [123456, '$1,234.56'],
    sw: [123456, `$${NB}1,234.56`],
    ar: [123456, `1,234.56${NB}$`],
    he: [123456, `1,234.56${NB}$`],
    hi: [123456789, '$12,34,567.89'],
    pa: [123456789, '$12,34,567.89'],
    ur: [123456, '$1,234.56'],
    'zh-Hans': [123456, '$1,234.56'],
    ko: [123456, '$1,234.56'],
    tl: [123456, '$1,234.56'],
  };
  for (const [lang, [cents, want]] of Object.entries(cases)) assert.equal(fmtMoney(cents, { lang }), want, lang);
  assert.equal(fmtMoney(123456, { lang: 'it' }), `1234,56${NB}$`, 'Italian groups only from five digits (CLDR)');
});

test('negatives, zero, whole dollars, cents, null and NaN in another language', () => {
  assert.equal(fmtMoney(-123450, { lang: 'fr' }), `-1${NB}234,50${NB}$`);
  assert.equal(fmtMoney(-123450, { lang: 'pt' }), `-$${NB}1.234,50`);
  assert.equal(fmtMoney(0, { lang: 'de' }), `0,00${NB}$`);
  assert.equal(fmtMoney(2500, { lang: 'de', decimals: 'when-needed' }), `25${NB}$`);
  assert.equal(fmtMoney(2550, { lang: 'de', decimals: 'when-needed' }), `25,50${NB}$`);
  assert.equal(fmtMoney(-2500, { lang: 'de', clamp: 'zero', decimals: 'when-needed' }), `0${NB}$`);
  assert.equal(fmtMoney(5, { lang: 'fr' }), `0,05${NB}$`);
  assert.equal(fmtMoney(null, { lang: 'fr' }), `0,00${NB}$`);
  assert.equal(fmtMoney(NaN, { lang: 'fr' }), `0,00${NB}$`);
  assert.equal(fmtMoney('abc', { lang: 'fr' }), `0,00${NB}$`);
  assert.equal(fmtMoney(12.5, { lang: 'fr' }), `0,13${NB}$`, 'part cents round');
  assert.equal(fmtMoney(123450, { lang: 'xx' }), fmtMoney(123450), 'an unknown language is English');
  // No bidi marks: the output is data-safe (the DOM isolates it).
  for (const lang of CODES) assert.ok(!/[‎‏؜]/.test(fmtMoney(-123456789, { lang })), lang);
});

test('the frozen table is what CLDR says, on the ICU it was captured from', { skip: !String(process.versions.icu).startsWith('78') && 'captured on ICU 78' }, () => {
  assert.deepEqual(MONEY_DATA, moneyData());
});
