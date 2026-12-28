// Writes drafted words for one language into the catalogue
// (shared/i18n/locales/<code>/<area>.json), each with the hash of the
// English it was made from (shared/i18n/catalogue.js).
//
//   node scripts/i18n-draft.mjs <code> <draft.json>
//
// draft.json is { "key": "words" | { one, other, … } | { text, short } }.
// A key English doesn't have, or words that fail the catalogue's checks
// (slots, plural categories, HTML, an arrow in a right-to-left language),
// stop the run and nothing is written. A key already in the catalogue keeps
// its entry when the words are the same, so a person's check on it is not
// lost. Drafted words are origin "claude": no campaign's members see them
// until a manager there has approved the language (server/ext/langreview).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashOf, checkWord } from '../shared/i18n/catalogue.js';
import { APP_CODES } from '../shared/i18n/languages.js';
import { loadEnglish } from '../server/lib/i18n.js';

const [code, file] = process.argv.slice(2);
if (!APP_CODES.includes(code) || code === 'en' || !file) {
  console.error('usage: node scripts/i18n-draft.mjs <code> <draft.json>   (an app language other than English)');
  process.exit(2);
}
const draft = JSON.parse(readFileSync(file, 'utf8'));
const { words: english, areaOf } = await loadEnglish();
const problems = [];
for (const [key, text] of Object.entries(draft)) {
  if (!Object.hasOwn(english, key)) { problems.push(`${key}: not in English`); continue; }
  const bad = checkWord(code, english[key], text);
  if (bad.length) problems.push(`${key}: ${bad.join(', ')}`);
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

const dir = join(fileURLToPath(new URL('../shared/i18n/locales/', import.meta.url)), code);
mkdirSync(dir, { recursive: true });
const byArea = {};
for (const key of Object.keys(draft)) (byArea[areaOf[key]] ??= []).push(key);
let written = 0;
for (const [area, keys] of Object.entries(byArea)) {
  const path = join(dir, `${area}.json`);
  const cur = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  for (const key of keys) {
    const source_hash = hashOf(english[key]);
    const same = cur[key] && cur[key].source_hash === source_hash && hashOf(cur[key].text) === hashOf(draft[key]);
    if (!same) { cur[key] = { text: draft[key], source_hash, origin: 'claude' }; written += 1; }
  }
  // In English's order, so a change reads as a small diff.
  const order = Object.keys(english).filter((k) => Object.hasOwn(cur, k));
  writeFileSync(path, `${JSON.stringify(Object.fromEntries(order.map((k) => [k, cur[k]])), null, 2)}\n`);
}
console.log(`${code}: ${written} written, ${Object.keys(draft).length - written} unchanged, in ${Object.keys(byArea).length} files`);
