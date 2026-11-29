// t() and tFor() (I18N.md §2.2, §2.10, §4.3): {slot} placeholders, plurals
// by Intl.PluralRules with the fixed table behind them, the three layers
// (the campaign's own words, the shipped translation the campaign
// accepted, English), English string by string whenever anything is
// missing, stale or unapproved, and never a raw key or a blank.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeT, interpolate, pluralOf } from '../../shared/i18n/t.js';
import { hashOf } from '../../shared/i18n/catalogue.js';
import { tFor, localeOf, campaignLayer, effectiveWord, loadEnglish, loadShipped, offeredOf, _setI18nForTest } from '../lib/i18n.js';

const EN = {
  'door.knockAt': 'Knock at {address}',
  'turf.doors': { one: '{n} door', other: '{n} doors' },
  'turf.left': { one: '{n} door left on {street}', other: '{n} doors left on {street}' },
  'common.save': { text: 'Save changes', short: 'Save' },
  'common.hello': 'Hello, {name}',
  'common.plain': 'Settings',
};

test('English is the value, slots filled as given', () => {
  const t = makeT('en', { english: EN });
  assert.equal(t('door.knockAt', { address: '12 Oak St' }), 'Knock at 12 Oak St');
  assert.equal(t('common.plain'), 'Settings');
  assert.equal(t('common.hello', { name: 'Ada' }), 'Hello, Ada');
  assert.equal(t('common.save'), 'Save changes');
  assert.equal(t.short('common.save'), 'Save');
  assert.equal(t.short('common.plain'), 'Settings', 'no short form: the text');
  assert.equal(t('common.hello'), 'Hello, {name}', 'a slot not given stays as written');
  assert.equal(t('door.knockAt', { address: 0 }), 'Knock at 0');
  assert.equal(t.lang, 'en');
  assert.equal(t.dir, 'ltr');
});

test('plurals: English one/other, by count', () => {
  const t = makeT('en', { english: EN });
  assert.equal(t('turf.doors', { n: 1 }), '1 door');
  assert.equal(t('turf.doors', { n: 0 }), '0 doors');
  assert.equal(t('turf.doors', { n: 2 }), '2 doors');
  assert.equal(t('turf.left', { n: 1, street: 'Elm' }), '1 door left on Elm');
  // A number slot is written by the formatter the screen passes, the count still picks the form.
  const tn = makeT('en', { english: EN, number: (n) => n.toLocaleString('en-CA') });
  assert.equal(tn('turf.doors', { n: 1234 }), '1,234 doors');
  assert.equal(tn('turf.doors', { n: '1,234' }), '1,234 doors', 'a written count picks the form too');
});

test('a missing key is never shown raw', () => {
  const misses = [];
  const t = makeT('en', { english: EN, onMiss: (k, why) => misses.push([k, why]) });
  assert.equal(t('nope.nothing'), '');
  t('nope.nothing');
  assert.deepEqual(misses, [['nope.nothing', 'no-english']], 'said once');
});

const PA = {
  'door.knockAt': '{address} ਤੇ ਦਸਤਕ',
  'turf.doors': { one: '{n} ਦਰਵਾਜ਼ਾ', other: '{n} ਦਰਵਾਜ਼ੇ' },
  'common.hello': 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ, {name}',
  'common.save': { text: 'ਬਦਲਾਅ ਸੰਭਾਲੋ', short: 'ਸੰਭਾਲੋ' },
};

test('nothing shipped shows until the campaign has accepted it (D2)', () => {
  // No campaign layer at all: English, everywhere.
  const bare = makeT('pa', { english: EN, shipped: PA });
  assert.equal(bare('door.knockAt', { address: '12 Oak St' }), 'Knock at 12 Oak St');
  assert.equal(bare.from('door.knockAt'), 'english');
  // The campaign accepted the shipped words except the ones it lists as English.
  const t = makeT('pa', { english: EN, shipped: PA, campaign: { words: {}, english: ['common.hello'] } });
  assert.equal(t('door.knockAt', { address: '12 Oak St' }), '12 Oak St ਤੇ ਦਸਤਕ');
  assert.equal(t.from('door.knockAt'), 'shipped');
  assert.equal(t('common.hello', { name: 'Ada' }), 'Hello, Ada', 'not accepted: English');
  assert.equal(t('common.plain'), 'Settings', 'not translated: English');
  assert.equal(t.short('common.save'), 'ਸੰਭਾਲੋ');
  // The campaign's own words come first.
  const own = makeT('pa', { english: EN, shipped: PA, campaign: { words: { 'door.knockAt': '{address} ਦਾ ਦਰਵਾਜ਼ਾ' }, english: [] } });
  assert.equal(own('door.knockAt', { address: '9 Elm' }), '9 Elm ਦਾ ਦਰਵਾਜ਼ਾ');
  assert.equal(own.from('door.knockAt'), 'campaign');
  assert.equal(t.lang, 'pa');
});

test('a translation whose slots differ from English shows English', () => {
  const misses = [];
  const t = makeT('pa', {
    english: EN,
    shipped: { 'door.knockAt': '{street} ਤੇ ਦਸਤਕ', 'common.hello': 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ' },
    campaign: { words: { 'common.plain': 'ਸੈਟਿੰਗਾਂ {x}' }, english: [] },
    onMiss: (k, why) => misses.push(`${k}:${why}`),
  });
  assert.equal(t('door.knockAt', { address: '12 Oak St' }), 'Knock at 12 Oak St');
  assert.equal(t('common.hello', { name: 'Ada' }), 'Hello, Ada');
  assert.equal(t('common.plain'), 'Settings');
  assert.ok(misses.includes('door.knockAt:slots'));
  // A plain string where English has a plural is not used either.
  const k = makeT('pa', { english: EN, shipped: { 'turf.doors': '{n} ਦਰਵਾਜ਼ੇ' }, campaign: { words: {}, english: [] } });
  assert.equal(k('turf.doors', { n: 3 }), '3 doors');
});

test('plurals in other languages: the runtime picks, `other` then English cover gaps', () => {
  const AR = { 'turf.doors': { zero: 'لا أبواب', one: 'باب واحد', two: 'بابان', few: '{n} أبواب', many: '{n} بابًا', other: '{n} باب' } };
  const ar = makeT('ar', { english: EN, shipped: AR, campaign: { words: {}, english: [] } });
  assert.equal(ar('turf.doors', { n: 0 }), 'لا أبواب');
  assert.equal(ar('turf.doors', { n: 2 }), 'بابان');
  assert.equal(ar('turf.doors', { n: 3 }), '3 أبواب');
  assert.equal(ar('turf.doors', { n: 11 }), '11 بابًا');
  assert.equal(ar('turf.doors', { n: 100 }), '100 باب');
  assert.equal(ar.dir, 'rtl');
  // A category missing → that language's other.
  const he = makeT('he', { english: EN, shipped: { 'turf.doors': { one: 'דלת אחת', other: '{n} דלתות' } }, campaign: { words: {}, english: [] } });
  assert.equal(he('turf.doors', { n: 2 }), '2 דלתות');
  // No `other` at all → English's plural.
  const ja = makeT('ja', { english: EN, shipped: { 'turf.doors': { one: '{n}軒' } }, campaign: { words: {}, english: [] } });
  assert.equal(ja('turf.doors', { n: 5 }), '5 doors');
  assert.equal(pluralOf('ja', 1), 'other');
  assert.equal(pluralOf('en', 1), 'one');
  assert.equal(pluralOf('fr', 1000000), 'many');
  assert.equal(pluralOf('tl', 1), 'one', 'tl is fil to Intl');
});

test('right to left: kept-name slots are isolated by the hook the screen gives', () => {
  const wrap = (v, slot) => `<bdi:${slot}>${v}</bdi>`;
  const ar = makeT('ar', { english: EN, shipped: { 'common.hello': 'مرحبًا {name}' }, campaign: { words: {}, english: [] }, isolate: wrap });
  assert.equal(ar('common.hello', { name: 'Ada' }), 'مرحبًا <bdi:name>Ada</bdi>');
  const en = makeT('en', { english: EN, isolate: wrap });
  assert.equal(en('common.hello', { name: 'Ada' }), 'Hello, Ada', 'left to right: bare, English unchanged');
  // A slot holding a node (a React element) makes the answer a list of parts.
  const node = { type: 'a', props: {} };
  assert.deepEqual(interpolate('Read {link} first', { link: node }), ['Read ', node, ' first']);
  assert.equal(interpolate('Read {link} first', { link: 'this' }), 'Read this first');
});

test('the pseudo-locales come from English and need no approval', () => {
  const xa = makeT('en-XA', { english: EN });
  const s = xa('door.knockAt', { address: '12 Oak St' });
  assert.match(s, /^⟦.*⟧$/);
  assert.ok(s.includes('12 Oak St'), 'the slot is kept');
  assert.equal(xa.lang, 'en-XA');
  const xb = makeT('ar-XB', { english: EN });
  assert.equal(xb.dir, 'rtl');
  assert.ok(xb('common.hello', { name: 'Ada' }).includes('Ada'));
});

// ── The server's side: the effective word, tFor and localeOf ──
const SHIPPED_ENTRIES = {
  'door.knockAt': { text: PA['door.knockAt'], source_hash: hashOf(EN['door.knockAt']) },
  'common.hello': { text: PA['common.hello'], source_hash: hashOf('Hello there, {name}') }, // made from older English: stale
  'common.save': { text: PA['common.save'], source_hash: hashOf(EN['common.save']) },
};

test('the effective word (§2.10): only what the campaign checked and is still current', () => {
  const en = EN['door.knockAt'];
  const shipped = SHIPPED_ENTRIES['door.knockAt'];
  const accepted = { text: null, source_hash: hashOf(en), shipped_hash: hashOf(shipped.text) };
  assert.deepEqual(effectiveWord(en, shipped, null), { from: 'english' }, 'unchecked → English');
  assert.deepEqual(effectiveWord(en, shipped, accepted), { from: 'shipped', value: shipped.text }, 'accepted and current → shipped');
  assert.deepEqual(effectiveWord('Knock on {address}', shipped, accepted), { from: 'english' }, 'English changed → English');
  assert.deepEqual(effectiveWord(en, { ...shipped, text: '{address} ਤੇ' }, accepted), { from: 'english' }, 'shipped text changed → English');
  const own = { text: '{address} ਦਾ ਦਰ', source_hash: hashOf(en), shipped_hash: null };
  assert.deepEqual(effectiveWord(en, shipped, own), { from: 'campaign', value: own.text }, 'override current → override');
  assert.deepEqual(effectiveWord('Knock on {address}', shipped, own), { from: 'english' }, 'override stale → English, not the shipped');
  assert.deepEqual(effectiveWord(en, null, own), { from: 'campaign', value: own.text }, 'an override needs no shipped word');
});

test('campaignLayer: the payload the app gets (words, and the keys that stay English)', () => {
  const rows = [
    { key: 'door.knockAt', text: null, source_hash: hashOf(EN['door.knockAt']), shipped_hash: hashOf(PA['door.knockAt']) },
    { key: 'common.plain', text: 'ਸੈਟਿੰਗਾਂ', source_hash: hashOf(EN['common.plain']), shipped_hash: null },
  ];
  const layer = campaignLayer(EN, SHIPPED_ENTRIES, rows);
  assert.deepEqual(layer.words, { 'common.plain': 'ਸੈਟਿੰਗਾਂ' });
  assert.deepEqual(layer.english.sort(), ['common.hello', 'common.save'], 'shipped but not accepted (or stale): English');
});

test('tFor: English for English, unknown codes and campaigns with nothing approved', async () => {
  _setI18nForTest({ english: EN, shipped: { pa: SHIPPED_ENTRIES } });
  try {
    const en = await tFor('en', null);
    assert.equal(en('door.knockAt', { address: '1 A St' }), 'Knock at 1 A St');
    const xx = await tFor('xx', null);
    assert.equal(xx.lang, 'en');
    const none = await tFor('pa', 'ws-1', { source: async () => ({ rows: [], parts: [] }) });
    assert.equal(none('door.knockAt', { address: '1 A St' }), 'Knock at 1 A St', 'no approval → English');
    const approved = await tFor('pa', 'ws-1', {
      source: async (ws, lang) => {
        assert.deepEqual([ws, lang], ['ws-1', 'pa']);
        return { parts: ['app'], rows: [{ key: 'door.knockAt', text: null, source_hash: hashOf(EN['door.knockAt']), shipped_hash: hashOf(PA['door.knockAt']) }] };
      },
    });
    assert.equal(approved('door.knockAt', { address: '1 A St' }), '1 A St ਤੇ ਦਸਤਕ');
    assert.equal(approved('common.hello', { name: 'Ada' }), 'Hello, Ada');
    // Accepted words in a part the campaign has not approved stay English.
    const unapproved = await tFor('pa', 'ws-1', {
      source: async () => ({ parts: ['messages'], rows: [{ key: 'door.knockAt', text: null, source_hash: hashOf(EN['door.knockAt']), shipped_hash: hashOf(PA['door.knockAt']) }] }),
    });
    assert.equal(unapproved('door.knockAt', { address: '1 A St' }), 'Knock at 1 A St');
    // With no database and no source, nothing is approved.
    const nodb = await tFor('pa', 'ws-1');
    assert.equal(nodb('door.knockAt', { address: '1 A St' }), 'Knock at 1 A St');
  } finally { _setI18nForTest(null); }
});

test('localeOf: X-Base-Lang only when the campaign offers that language, else en', () => {
  const c = (h) => ({ req: { header: (k) => (k.toLowerCase() === 'x-base-lang' ? h : undefined) } });
  assert.equal(localeOf(c('pa'), ['pa']), 'pa');
  assert.equal(localeOf(c('PA'), ['pa']), 'pa');
  assert.equal(localeOf(c('pa'), []), 'en', 'not offered');
  assert.equal(localeOf(c('pa')), 'en', 'nothing offered by default');
  assert.equal(localeOf(c(undefined), ['pa']), 'en', 'an old build sends no header');
  assert.equal(localeOf(c('fa'), ['fa']), 'en', 'not a registry language');
  assert.equal(localeOf(c('en-XA'), ['en-XA']), 'en', 'pseudo-locales never come from a header');
  assert.equal(localeOf({}, ['pa']), 'en');
  // What a campaign offers: switched on and still approved.
  assert.deepEqual(offeredOf({ i18n: { app: ['pa', 'ar', 'fa'] } }, ['pa']), ['en', 'pa']);
  assert.deepEqual(offeredOf({}, ['pa']), ['en']);
  assert.deepEqual(offeredOf(null, null), ['en']);
});

test('the loaders read the English areas and the locale files', async () => {
  const english = await loadEnglish();
  assert.equal(typeof english.words['date.today'], 'string');
  assert.equal(english.areaOf['date.today'], 'date');
  // No locale files are shipped yet: an empty layer, never an error.
  assert.deepEqual(loadShipped('pa', english.words), {});
  assert.deepEqual(loadShipped('nope', english.words), {});
});
