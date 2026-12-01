// The one language registry (I18N.md §2.1): all 17 written languages with
// their direction, Intl locale, digits, fonts and fallback; the website's
// list derived from it, byte for byte what it was; the spoken-to-written
// mapping and its display labels; the dir helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LANGUAGES, CODES, LANG, isLang, langOf, toCode, matchBrowser, intlLocale, fallbackOf, RTL_CODES, siteRow,
} from '../../shared/i18n/languages.js';
import * as site from '../../shared/site/languages.js';
import { writtenOf, spokenLabel, voterWritten, SPOKEN } from '../../shared/i18n/spoken.js';
import { guideLangOf } from '../../shared/voteguide.js';
import { dirOf, isRtl, langAttrs, htmlOpen, applyDocLang, ISOLATED_SLOTS } from '../../shared/i18n/dir.js';
import { PLURAL_CATEGORIES } from '../../shared/i18n/plurals.js';

const SHIPPING = ['en', 'es', 'de', 'ja', 'pt', 'it', 'sw', 'ar', 'he', 'fr', 'pa', 'zh-Hans', 'zh-Hant', 'hi', 'tl', 'ko', 'ur'];

test('the registry: exactly the 17 languages that ship, each row complete', () => {
  assert.deepEqual([...CODES], SHIPPING);
  const FONTS = ['latin', 'gurmukhi', 'devanagari', 'arabic', 'hebrew', 'cjk-sc', 'cjk-tc', 'ja', 'ko'];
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
    assert.equal(l.path === '', l.code === 'en', `${l.code}: only English has no prefix`);
  }
  assert.deepEqual([...RTL_CODES], ['ar', 'he', 'ur'], 'Arabic, Hebrew and Urdu are right to left');
  // Prefixes are unique, lower case, and never 'en'.
  const paths = LANGUAGES.map((l) => l.path).filter(Boolean);
  assert.equal(new Set(paths).size, paths.length);
  for (const p of paths) assert.match(p, /^\/[a-z-]+$/);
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
  for (const [raw, code] of [['PA', 'pa'], ['zh-hans', 'zh-Hans'], ['zh_Hant', 'zh-Hant'], ['fil', 'tl'], ['iw', 'he'], ['zh-CN', 'zh-Hans'], ['zh-TW', 'zh-Hant'], [' ar ', 'ar'], ['fa', null], ['', null], [null, null]]) {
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
  assert.equal(matchBrowser(['fa-IR', 'vi'], CODES), null, 'Farsi and Vietnamese are not written languages here');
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

test("the website's list is derived from the registry and is what it was, byte for byte", () => {
  assert.equal(JSON.stringify(site.LANGUAGES), JSON.stringify(SITE_BEFORE));
  assert.deepEqual(site.LANGUAGES, SITE_BEFORE);
  assert.deepEqual(site.OTHER_CODES, ['pa', 'zh-Hans', 'zh-Hant']);
  assert.deepEqual(site.LANG_BY_PREFIX, { pa: 'pa', zh: 'zh-Hans', 'zh-hant': 'zh-Hant' });
  assert.deepEqual(site.LANG_SLUGS, ['en', 'pa', 'zh', 'zh-hant']);
  assert.equal(site.labelFor('zh-Hans', ['zh-Hans']), '中文');
  assert.equal(site.labelFor('zh-Hant', ['zh-Hans', 'zh-Hant']), '繁體');
  assert.equal(site.langWord('pa'), 'ਪੰਜਾਬੀ');
  assert.equal(site.isOther('pa'), true);
  assert.equal(site.isOther('es'), false, 'a registry row is not a site language until the site work turns it on');
  for (const l of site.LANGUAGES) assert.deepEqual(siteRow(LANG[l.code]), l, `${l.code}: the site fields are the registry's`);
});

test('spoken to written: the Language field\'s values map to the written languages', () => {
  const cases = [
    ['English', 'en'], ['Spanish', 'es'], ['German', 'de'], ['Japanese', 'ja'], ['Portuguese', 'pt'], ['Italian', 'it'],
    ['Swahili', 'sw'], ['Arabic', 'ar'], ['Hebrew', 'he'], ['French', 'fr'], ['Punjabi', 'pa'], ['Mandarin', 'zh-Hans'],
    ['Cantonese', 'zh-Hant'], ['Hindi', 'hi'], ['Filipino', 'tl'], ['Tagalog', 'tl'], ['Korean', 'ko'], ['Urdu', 'ur'],
    ['  punjabi ', 'pa'], ['MANDARIN', 'zh-Hans'], ['tagalog', 'tl'],
    ['Farsi', null], ['Vietnamese', null], ['Gujarati', null], ['Other', null], ['', null], [null, null], ['Punjabi and Hindi', null],
  ];
  for (const [spoken, code] of cases) assert.equal(writtenOf(spoken), code, String(spoken));
  // Every mapped code is a registry language, and every registry language is spoken by some value.
  for (const s of SPOKEN) assert.ok(isLang(s.written), s.spoken);
  for (const c of CODES) assert.ok(SPOKEN.some((s) => s.written === c), c);
  // The voter guide's own three agree (spoken.js replaces GUIDE_LANGS later, §2.1).
  for (const v of ['Punjabi', 'Mandarin', 'Cantonese', 'English', 'Farsi']) assert.equal(writtenOf(v) || 'en', guideLangOf(v), v);
});

test('Filipino and Tagalog both show as "Filipino (Tagalog)"; stored values are left alone', () => {
  assert.equal(spokenLabel('Filipino'), 'Filipino (Tagalog)');
  assert.equal(spokenLabel('Tagalog'), 'Filipino (Tagalog)');
  assert.equal(spokenLabel(' tagalog '), 'Filipino (Tagalog)');
  assert.equal(spokenLabel('Punjabi'), 'Punjabi');
  assert.equal(spokenLabel('Mandarin'), 'Mandarin');
  assert.equal(spokenLabel('Farsi'), 'Farsi', 'as stored');
  assert.equal(spokenLabel('Gujarati '), 'Gujarati ', 'as stored, exactly');
  assert.equal(spokenLabel(null), '');
});

test("a voter's written language: the first non-English value that maps", () => {
  assert.equal(voterWritten(['English', 'Punjabi']), 'pa');
  assert.equal(voterWritten(['Farsi', 'Mandarin', 'Punjabi']), 'zh-Hans');
  assert.equal(voterWritten(['English']), null, 'English is not a second language');
  assert.equal(voterWritten(['Farsi', 'Gujarati']), null);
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
