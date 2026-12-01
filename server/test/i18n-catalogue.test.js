// The string catalogue (I18N.md §2.2, §5.1): its format, the checks every
// translation and every campaign's own words go through, and the checks
// over the catalogue as it is in the repo — English areas known and owned,
// keys unique, slots lower case, every locale key in English with English's
// slots and the language's plural categories, no → or › in a right-to-left
// language, no client's name anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hashOf, slotsOf, kindOf, checkWord, englishCatalogue, currentShipped, staleKeys, readLocaleDir, localeModuleSource,
} from '../../shared/i18n/catalogue.js';
import { AREAS, PARTS, partOf } from '../../shared/i18n/areas.js';
import { CODES } from '../../shared/i18n/languages.js';
import { loadEnglish } from '../lib/i18n.js';
import { loadWords, findIn } from '../../scripts/neutral-bundle.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const EN_DIR = join(ROOT, 'shared/i18n/en');
const LOCALES = join(ROOT, 'shared/i18n/locales');

test('the format: strings, plurals and buttons; slots; a stable hash', () => {
  assert.equal(kindOf('Hello'), 'text');
  assert.equal(kindOf({ one: '{n} door', other: '{n} doors' }), 'plural');
  assert.equal(kindOf({ text: 'Save changes', short: 'Save' }), 'button');
  assert.equal(kindOf({ text: 'Save' }), 'button');
  assert.equal(kindOf({ one: 'x' }), null, 'a plural needs other');
  assert.equal(kindOf({ other: 'x', lots: 'y' }), null);
  assert.equal(kindOf(3), null);
  assert.equal(kindOf(''), 'text');
  assert.deepEqual(slotsOf('Knock at {address} on {day}'), ['address', 'day']);
  assert.deepEqual(slotsOf({ one: '{n} door', other: '{n} doors on {street}' }), ['n', 'street']);
  assert.deepEqual(slotsOf('No slots, {{first_name}} is a fill-in'), [], 'fill-ins are not slots');
  assert.equal(hashOf('Knock at {address}'), hashOf('Knock at {address}'));
  assert.notEqual(hashOf('Knock at {address}'), hashOf('Knock on {address}'));
  assert.equal(hashOf({ other: '{n} doors', one: '{n} door' }), hashOf({ one: '{n} door', other: '{n} doors' }), 'key order does not matter');
  assert.match(hashOf('x'), /^[0-9a-f]{16}$/);
});

test('checkWord: what a translation must keep', () => {
  const en = 'Knock at {address}';
  assert.deepEqual(checkWord('pa', en, '{address} ਤੇ ਦਸਤਕ'), []);
  assert.deepEqual(checkWord('pa', en, 'ਦਸਤਕ'), ['slots']);
  assert.deepEqual(checkWord('pa', en, '{address} {extra}'), ['slots']);
  assert.deepEqual(checkWord('pa', en, ''), ['empty']);
  assert.deepEqual(checkWord('pa', en, '  '), ['empty']);
  assert.deepEqual(checkWord('pa', en, '<b>{address}</b>'), ['html']);
  assert.deepEqual(checkWord('pa', en, { one: '{address}', other: '{address}' }), ['kind']);
  const plural = { one: '{n} door', other: '{n} doors' };
  assert.deepEqual(checkWord('pa', plural, { one: '{n} ਦਰਵਾਜ਼ਾ', other: '{n} ਦਰਵਾਜ਼ੇ' }), []);
  assert.deepEqual(checkWord('ar', plural, { one: 'باب', other: '{n} باب' }), ['plural:zero', 'plural:two', 'plural:few', 'plural:many']);
  assert.deepEqual(checkWord('ja', plural, { other: '{n}軒' }), []);
  assert.deepEqual(checkWord('he', 'Settings → Services', 'הגדרות → שירותים'), ['arrow'], 'right to left writes the mirrored arrow');
  assert.deepEqual(checkWord('he', 'Settings → Services', 'הגדרות ← שירותים'), []);
  assert.deepEqual(checkWord('ur', 'Next ›', 'اگلا ›'), ['arrow']);
  assert.deepEqual(checkWord('fr', 'Settings → Services', 'Paramètres → Services'), []);
  // A campaign's own words also have a length limit: 4 × English + 40.
  assert.deepEqual(checkWord('pa', 'Save', 'x'.repeat(57), { override: true }), ['length']);
  assert.deepEqual(checkWord('pa', 'Save', 'x'.repeat(56), { override: true }), []);
  assert.deepEqual(checkWord('pa', { text: 'Save changes', short: 'Save' }, { text: 'ਬਦਲਾਅ ਸੰਭਾਲੋ', short: 'ਸੰਭਾਲੋ' }), []);
  assert.deepEqual(checkWord('pa', { text: 'Save changes', short: 'Save' }, 'ਸੰਭਾਲੋ'), ['kind']);
});

test('englishCatalogue refuses duplicate keys, unknown shapes and slot names that are not lower case', () => {
  const ok = englishCatalogue({ door: { 'door.knockAt': 'Knock at {address}' }, date: { 'date.today': 'today' } });
  assert.deepEqual(ok.areaOf, { 'door.knockAt': 'door', 'date.today': 'date' });
  assert.throws(() => englishCatalogue({ a: { 'x.one': 'a' }, b: { 'x.one': 'b' } }), /x\.one.*twice/);
  assert.throws(() => englishCatalogue({ a: { 'x.one': 'Hi {first_name}' } }), /slot/);
  assert.throws(() => englishCatalogue({ a: { 'x.one': 'Hi {Name}' } }), /slot/);
  assert.throws(() => englishCatalogue({ a: { 'x.one': 7 } }), /shape/);
  assert.throws(() => englishCatalogue({ a: { 'Bad Key': 'x' } }), /key/);
});

test('current shipped words: stale and broken entries are left out, metadata stripped', () => {
  const english = { 'a.one': 'One {n}', 'a.two': 'Two', 'a.three': 'Three {x}' };
  const entries = {
    'a.one': { text: 'ਇੱਕ {n}', source_hash: hashOf('One {n}'), origin: 'claude', check: { verdict: 'agrees' } },
    'a.two': { text: 'ਦੋ', source_hash: hashOf('Two, old'), origin: 'claude' },
    'a.three': { text: 'ਤਿੰਨ', source_hash: hashOf('Three {x}'), origin: 'claude' },
    'a.gone': { text: 'ਗਿਆ', source_hash: 'x', origin: 'claude' },
  };
  assert.deepEqual(currentShipped('pa', entries, english), { 'a.one': 'ਇੱਕ {n}' });
  assert.deepEqual(staleKeys(entries, english), ['a.two']);
  const src = localeModuleSource('pa', entries, english);
  assert.match(src, /^export default /);
  assert.ok(!src.includes('source_hash') && !src.includes('verdict'), 'no metadata in the chunk');
  assert.ok(src.includes('ਇੱਕ {n}'));
});

test('areas: every area has one review part', () => {
  assert.deepEqual([...PARTS], ['app', 'messages', 'site']);
  for (const [area, part] of Object.entries(AREAS)) assert.ok(PARTS.includes(part), area);
  assert.equal(partOf('date'), 'app');
  assert.equal(partOf('email'), 'messages');
  assert.equal(partOf('site'), 'site');
  assert.equal(partOf('nope'), null);
});

// ── The catalogue as it is in the repo ──
test('every English area is a known area, and its keys are its own', async () => {
  const files = readdirSync(EN_DIR).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 1);
  for (const f of files) assert.ok(Object.hasOwn(AREAS, f.slice(0, -3)), `${f} is in shared/i18n/areas.js`);
  const english = await loadEnglish();
  assert.ok(Object.keys(english.words).length > 0);
});

test('every locale file: keys exist in English, slots and plural categories match, RTL arrows mirrored', async () => {
  const english = await loadEnglish();
  if (!existsSync(LOCALES)) return; // no drafts yet (L11 writes them)
  const problems = [];
  const stale = [];
  for (const code of readdirSync(LOCALES)) {
    assert.ok(CODES.includes(code) && code !== 'en', `locales/${code} is a registry language other than English`);
    const entries = readLocaleDir(join(LOCALES, code));
    for (const [key, e] of Object.entries(entries)) {
      if (!Object.hasOwn(english.words, key)) { problems.push(`${code} ${key}: not in English`); continue; }
      for (const p of checkWord(code, english.words[key], e.text)) problems.push(`${code} ${key}: ${p}`);
      if (!['claude', 'person'].includes(e.origin)) problems.push(`${code} ${key}: origin`);
    }
    stale.push(...staleKeys(entries, english.words).map((k) => `${code} ${k}`));
  }
  if (stale.length) console.log(`i18n: ${stale.length} stale translations (shown in English until re-checked)`);
  assert.deepEqual(problems, []);
});

test('no client names in the i18n code, its catalogues or its tests (principle 9)', () => {
  const words = loadWords();
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else files.push(p); } };
  walk(join(ROOT, 'shared/i18n'));
  for (const f of readdirSync(join(ROOT, 'server/test'))) if (/^(i18n-|stop-words)/.test(f)) files.push(join(ROOT, 'server/test', f));
  files.push(join(ROOT, 'server/lib/i18n.js'), join(ROOT, 'web/vite-i18n.js'), join(ROOT, 'scripts/i18n-count.mjs'), join(ROOT, 'scripts/money-data.mjs'));
  const finds = files.flatMap((f) => findIn(readFileSync(f, 'utf8'), f.slice(ROOT.length), words).filter((x) => !x.pending));
  assert.deepEqual(finds.map((x) => `${x.at}: ${x.word}`), []);
});
