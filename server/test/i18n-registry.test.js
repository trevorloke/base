// The one language registry (I18N.md §2.1): all 116 written languages with
// their direction, Intl locale, digits, fonts and fallback; the website's
// list derived from it (every language, the first four as they were); the spoken-to-written
// mapping and its display labels; the dir helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LANGUAGES, CODES, LANG, isLang, langOf, toCode, matchBrowser, intlLocale, fallbackOf, RTL_CODES, siteRow, ownFaces, cased, APP_CODES,
} from '../../shared/i18n/languages.js';
import * as site from '../../shared/site/languages.js';
import { writtenOf, spokenLabel, voterWritten, SPOKEN } from '../../shared/i18n/spoken.js';
import { guideLangOf } from '../../shared/voteguide.js';
import { dirOf, isRtl, langAttrs, htmlOpen, applyDocLang, ISOLATED_SLOTS } from '../../shared/i18n/dir.js';
import { PLURAL_CATEGORIES } from '../../shared/i18n/plurals.js';

const SHIPPING = ['en', 'es', 'de', 'ja', 'pt', 'it', 'sw', 'ar', 'he', 'fr', 'pa', 'zh-Hans', 'zh-Hant', 'hi', 'tl', 'ko', 'ur'];

test('the registry: the first 17 languages in their order, 116 in all, each row complete', () => {
  assert.deepEqual(CODES.slice(0, 17), SHIPPING);
  assert.deepEqual([...APP_CODES], SHIPPING, 'the app, its emails and its texts: these 17; the rest are website-only');
  assert.equal(CODES.length, 116);
  assert.equal(new Set(CODES).size, CODES.length, 'no code twice');
  const FONTS = ['latin', 'latin-ext', 'cyrillic', 'greek', 'armenian', 'georgian', 'gurmukhi', 'devanagari', 'bengali', 'gujarati', 'tamil', 'telugu',
    'kannada', 'malayalam', 'odia', 'sinhala', 'thai', 'lao', 'khmer', 'myanmar', 'ethiopic', 'arabic', 'hebrew', 'cjk-sc', 'cjk-tc', 'ja', 'ko'];
  for (const l of LANGUAGES) {
    assert.ok(Object.isFrozen(l), l.code);
    for (const f of ['code', 'name', 'label', 'dir', 'locale', 'stripe', 'og', 'path', 'fonts', 'digits', 'fallback']) assert.ok(l[f] != null, `${l.code}.${f}`);
    assert.ok(['ltr', 'rtl'].includes(l.dir), l.code);
    assert.ok(FONTS.includes(l.fonts), l.code);
    assert.equal(l.fallback.at(-1), 'en', `${l.code} falls back to English last`);
    assert.equal(l.digits.shown, 'latn', `${l.code}: Latin digits on screens (D10)`);
    assert.ok(Intl.DateTimeFormat.supportedLocalesOf([l.locale]).length === 1, `${l.code}: Intl knows ${l.locale}`);
    if (l.code !== 'en') assert.ok(l.google || l.from, `${l.code} is sent to Google or converted`);
    assert.ok(PLURAL_CATEGORIES[l.code], `${l.code} has a fixed plural table`);
    assert.equal(PLURAL_CATEGORIES[l.code].at(-1), 'other', `${l.code}: other is last`);
    if (String(process.versions.icu).startsWith('78')) {
      assert.deepEqual([...PLURAL_CATEGORIES[l.code]].sort(), [...new Intl.PluralRules(l.locale).resolvedOptions().pluralCategories].sort(), `${l.code}: the plural table is CLDR's`);
    }
    assert.equal(l.site, true, `${l.code} can be a website language`);
    assert.equal(l.path === '', l.code === 'en', `${l.code}: only English has no prefix`);
  }
  assert.deepEqual([...RTL_CODES], ['ar', 'he', 'ur', 'fa', 'ps', 'ckb', 'sd', 'ug', 'yi'], 'the nine written right to left');
  // Websites ship files for Latin and Gurmukhi and name Chinese faces: every other set is the reader's own.
  for (const c of ['en', 'es', 'fr', 'pa', 'zh-Hans', 'zh-Hant', 'nl', 'sv']) assert.equal(ownFaces(c), false, c);
  for (const c of ['pl', 'vi', 'ru', 'el', 'ar', 'he', 'hi', 'ja', 'ko', 'th', 'am']) assert.equal(ownFaces(c), true, c);
  for (const c of ['en', 'pl', 'ru', 'el', 'hy', 'xx']) assert.equal(cased(c), true, c);
  for (const c of ['ar', 'he', 'hi', 'pa', 'zh-Hans', 'ja', 'ko', 'th', 'ka', 'am']) assert.equal(cased(c), false, c);
  // Prefixes are unique, lower case, and never 'en'.
  const paths = LANGUAGES.map((l) => l.path).filter(Boolean);
  assert.equal(new Set(paths).size, paths.length);
  for (const p of paths) assert.match(p, /^\/[a-z-]+$/);
  assert.equal(LANG.nb.google, 'no', 'Google calls Norwegian no');
  assert.equal(LANG.nb.path, '/nb', 'and /no stays free for a page');
  assert.equal(LANG.tl.locale, 'fil', 'Intl calls Tagalog fil');
  assert.equal(LANG['zh-Hant'].google, null);
  assert.equal(LANG['zh-Hant'].from, 'zh-Hans');
  assert.deepEqual(LANG.ar.digits.typed, ['arab', 'arabext']);
  assert.deepEqual(LANG.hi.digits.typed, ['deva']);
  assert.deepEqual(LANG.pa.digits.typed, ['guru']);
  assert.deepEqual(LANG.en.digits.typed, []);
});

test('codes in, codes out: lookups forgive case and other names', () => {
  assert.equal(isLang('pa'), true);
  assert.equal(isLang('PA'), false, 'isLang is exact');
  assert.equal(isLang('constructor'), false);
  assert.equal(langOf('xx'), null);
  for (const [raw, code] of [['PA', 'pa'], ['zh-hans', 'zh-Hans'], ['zh_Hant', 'zh-Hant'], ['fil', 'tl'], ['iw', 'he'], ['zh-CN', 'zh-Hans'], ['zh-TW', 'zh-Hant'], [' ar ', 'ar'], ['FA', 'fa'], ['no', 'nb'], ['xx', null], ['', null], [null, null]]) {
    assert.equal(toCode(raw), code, String(raw));
  }
  assert.equal(matchBrowser(['es-MX', 'en'], CODES), 'es');
  assert.equal(matchBrowser(['pt-PT'], CODES), 'pt');
  assert.equal(matchBrowser(['zh-TW'], CODES), 'zh-Hant');
  assert.equal(matchBrowser(['zh-Hant-HK'], CODES), 'zh-Hant');
  assert.equal(matchBrowser(['zh'], CODES), 'zh-Hans');
  // A written script wins over the region: Simplified as written in Hong Kong or Taiwan.
  assert.equal(matchBrowser(['zh-Hans-HK'], CODES), 'zh-Hans');
  assert.equal(matchBrowser(['zh-Hans-TW'], CODES), 'zh-Hans');
  assert.equal(matchBrowser(['zh_hans_mo'], CODES), 'zh-Hans');
  assert.equal(matchBrowser(['zh-Hant-CN'], CODES), 'zh-Hant');
  assert.equal(matchBrowser(['zh-HK'], CODES), 'zh-Hant', 'no script: the region decides');
  assert.equal(matchBrowser(['zh-SG'], CODES), 'zh-Hans');
  assert.equal(matchBrowser(['fa-IR', 'vi'], CODES), 'fa');
  assert.equal(matchBrowser(['nn-NO'], CODES), 'nb');
  assert.equal(matchBrowser(['tlh', 'xx-YY'], CODES), null, 'not written languages here');
  assert.equal(matchBrowser(['pa-IN'], ['en']), null, 'only among those offered');
  assert.equal(intlLocale('ar'), 'ar-u-ca-gregory-nu-latn');
  assert.equal(intlLocale('tl'), 'fil-u-ca-gregory-nu-latn');
  assert.equal(intlLocale('nope'), 'en-CA-u-ca-gregory-nu-latn');
  assert.deepEqual(fallbackOf('pa'), ['pa', 'en']);
  assert.deepEqual(fallbackOf('en'), ['en']);
  assert.deepEqual(fallbackOf('xx'), ['en']);
});

// What shared/site/languages.js held at 34a4194, written out by hand.
const SITE_BEFORE = [
  { code: 'en', name: 'English', label: 'English', og: 'en_CA', path: '', google: null, stripe: 'auto', locale: 'en-CA' },
  { code: 'pa', name: 'Punjabi', label: 'ਪੰਜਾਬੀ', og: 'pa_IN', path: '/pa', google: 'pa', stripe: 'auto', locale: 'pa' },
  { code: 'zh-Hans', name: 'Chinese (Simplified)', label: '简体', og: 'zh_CN', path: '/zh', google: 'zh-CN', stripe: 'zh', locale: 'zh-Hans' },
  { code: 'zh-Hant', name: 'Chinese (Traditional)', label: '繁體', og: 'zh_TW', path: '/zh-hant', google: null, from: 'zh-Hans', stripe: 'zh-TW', locale: 'zh-Hant' },
];

test("the website's list is the whole registry; its first four rows are what they were, byte for byte", () => {
  const first = site.LANGUAGES.filter((l) => SITE_BEFORE.some((b) => b.code === l.code));
  assert.equal(JSON.stringify(first), JSON.stringify(SITE_BEFORE));
  assert.deepEqual(site.LANGUAGES.map((l) => l.code), [...CODES]);
  assert.deepEqual(site.OTHER_CODES, CODES.filter((c) => c !== 'en'));
  // Punjabi, Simplified and Traditional keep their order in the switch.
  assert.deepEqual(site.OTHER_CODES.filter((c) => ['pa', 'zh-Hans', 'zh-Hant'].includes(c)), ['pa', 'zh-Hans', 'zh-Hant']);
  for (const [prefix, code] of [['pa', 'pa'], ['zh', 'zh-Hans'], ['zh-hant', 'zh-Hant'], ['ar', 'ar'], ['fr', 'fr'], ['nb', 'nb']]) assert.equal(site.LANG_BY_PREFIX[prefix], code);
  assert.equal(site.LANG_BY_PREFIX.no, undefined);
  assert.equal(site.LANG_SLUGS.length, CODES.length);
  assert.equal(site.LANG_SLUGS[0], 'en');
  assert.equal(site.labelFor('zh-Hans', ['zh-Hans']), '中文');
  assert.equal(site.labelFor('zh-Hant', ['zh-Hans', 'zh-Hant']), '繁體');
  assert.equal(site.langWord('pa'), 'ਪੰਜਾਬੀ');
  assert.equal(site.isOther('pa'), true);
  assert.equal(site.isOther('es'), true);
  assert.equal(site.isOther('en'), false);
  assert.equal(site.isOther('xx'), false);
  for (const l of site.LANGUAGES) assert.deepEqual(siteRow(LANG[l.code]), l, `${l.code}: the site fields are the registry's`);
});

test('spoken to written: the Language field\'s values map to the written languages', () => {
  const cases = [
    ['English', 'en'], ['Spanish', 'es'], ['German', 'de'], ['Japanese', 'ja'], ['Portuguese', 'pt'], ['Italian', 'it'],
    ['Swahili', 'sw'], ['Arabic', 'ar'], ['Hebrew', 'he'], ['French', 'fr'], ['Punjabi', 'pa'], ['Mandarin', 'zh-Hans'],
    ['Cantonese', 'zh-Hant'], ['Hindi', 'hi'], ['Filipino', 'tl'], ['Tagalog', 'tl'], ['Korean', 'ko'], ['Urdu', 'ur'],
    ['  punjabi ', 'pa'], ['MANDARIN', 'zh-Hans'], ['tagalog', 'tl'],
    ['Farsi', 'fa'], ['Persian', 'fa'], ['Vietnamese', 'vi'], ['Gujarati', 'gu'], ['Persian (Farsi)', 'fa'], ['Sorani', 'ckb'], ['maori', 'mi'],
    ['Other', null], ['Klingon', null], ['', null], [null, null], ['Punjabi and Hindi', null],
  ];
  for (const [spoken, code] of cases) assert.equal(writtenOf(spoken), code, String(spoken));
  // Every mapped code is a registry language, and every registry language is spoken by some value.
  for (const s of SPOKEN) assert.ok(isLang(s.written), s.spoken);
  for (const c of CODES) assert.ok(SPOKEN.some((s) => s.written === c), c);
  // The voter guide's own three agree (spoken.js replaces GUIDE_LANGS later, §2.1).
  for (const v of ['Punjabi', 'Mandarin', 'Cantonese', 'English']) assert.equal(writtenOf(v) || 'en', guideLangOf(v), v);
  assert.equal(guideLangOf('Farsi'), 'en', 'the guide is still sent in its own three');
});

test('Filipino and Tagalog both show as "Filipino (Tagalog)"; stored values are left alone', () => {
  assert.equal(spokenLabel('Filipino'), 'Filipino (Tagalog)');
  assert.equal(spokenLabel('Tagalog'), 'Filipino (Tagalog)');
  assert.equal(spokenLabel(' tagalog '), 'Filipino (Tagalog)');
  assert.equal(spokenLabel('Punjabi'), 'Punjabi');
  assert.equal(spokenLabel('Mandarin'), 'Mandarin');
  assert.equal(spokenLabel('Farsi'), 'Farsi', 'as stored');
  assert.equal(spokenLabel('Gujarati '), 'Gujarati');
  assert.equal(spokenLabel('Klingon '), 'Klingon ', 'as stored, exactly');
  assert.equal(spokenLabel(null), '');
});

test("a voter's written language: the first non-English value that maps", () => {
  assert.equal(voterWritten(['English', 'Punjabi']), 'pa');
  assert.equal(voterWritten(['Klingon', 'Mandarin', 'Punjabi']), 'zh-Hans');
  assert.equal(voterWritten(['Farsi', 'Mandarin']), 'fa');
  assert.equal(voterWritten(['English']), null, 'English is not a second language');
  assert.equal(voterWritten(['Klingon', 'Other']), null);
  assert.equal(voterWritten('Tagalog'), 'tl', 'one choice, not a list');
  assert.equal(voterWritten(null), null);
});

test('dir: right to left only for ar, he and ur; English markup unchanged', () => {
  for (const c of CODES) assert.equal(dirOf(c), RTL_CODES.includes(c) ? 'rtl' : 'ltr', c);
  assert.equal(dirOf('xx'), 'ltr');
  assert.equal(dirOf('ar-XB'), 'rtl', 'the pseudo-RTL locale');
  assert.equal(isRtl('he'), true);
  assert.equal(isRtl('en'), false);
  assert.equal(langAttrs('en'), 'lang="en"');
  assert.equal(langAttrs('pa'), 'lang="pa"');
  assert.equal(langAttrs('ar'), 'lang="ar" dir="rtl"');
  assert.equal(langAttrs('ur'), 'lang="ur" dir="rtl"');
  assert.equal(langAttrs('xx'), 'lang="en"', 'an unknown code is English');
  assert.equal(langAttrs('en', { en: 'en-CA' }), 'lang="en-CA"', "a surface keeps its own English lang");
  assert.equal(htmlOpen('en'), '<html lang="en">');
  assert.equal(htmlOpen('he'), '<html lang="he" dir="rtl">');
  assert.deepEqual([...ISOLATED_SLOTS], ['name', 'phone', 'address', 'email', 'amount']);
});

test('dir: the page element gets lang, and dir only when right to left', () => {
  const attrs = new Map([['lang', 'en']]);
  const el = {
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
  };
  const doc = { documentElement: el };
  applyDocLang(doc, 'ar');
  assert.deepEqual(Object.fromEntries(attrs), { lang: 'ar', dir: 'rtl' });
  applyDocLang(doc, 'pa');
  assert.deepEqual(Object.fromEntries(attrs), { lang: 'pa' }, 'dir removed, not set to ltr');
  applyDocLang(doc, 'en');
  assert.deepEqual(Object.fromEntries(attrs), { lang: 'en' });
  applyDocLang(null, 'ar'); // no document (server, worker): nothing happens
});
