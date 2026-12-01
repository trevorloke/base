// The string catalogue's format (I18N.md §2.2, §4.1) and the checks every
// translation goes through. Plain data, no React, no Node: the server, the
// build and the tests all use it.
//
// English (shared/i18n/en/<area>.js, `export default { key: value }`):
//   'door.knockAt': 'Knock at {address}'                 text with {slot}s
//   'turf.doors': { one: '{n} door', other: '{n} doors' } a plural, by CLDR category
//   'common.save': { text: 'Save changes', short: 'Save' } a button with a short form
// Keys are area.camelName; English is the value. Slot names are lower-case
// letters only ({address}, never {first_name}); {{first_name}} is a
// fill-in, not a slot. No HTML inside a string: a link is a slot.
//
// A language (shared/i18n/locales/<code>/<area>.json):
//   "door.knockAt": { "text": "…", "source_hash": "<hashOf(English)>",
//                     "origin": "claude" | "person", "check": {…}, "note": "…" }
// An entry is current while its source_hash is the hash of today's
// English; a stale one never shows (English does).
import { ALL_CATEGORIES, categoriesOf } from './plurals.js';
import { isRtl } from './dir.js';

export const SLOT_RE = /\{([a-z]+)\}/g;
const ANY_BRACE = /(?<!\{)\{([^{}]*)\}(?!\})/g;
const KEY_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9][a-zA-Z0-9-]*)+$/;
const HTML_RE = /<[a-z!/]/i;
const RTL_ARROWS = /[→›]/;

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
export const kindOf = (v) => {
  if (typeof v === 'string') return 'text';
  if (!isObj(v)) return null;
  const keys = Object.keys(v);
  if (typeof v.text === 'string' && keys.every((k) => (k === 'text' || k === 'short') && typeof v[k] === 'string')) return 'button';
  if (typeof v.other === 'string' && keys.every((k) => ALL_CATEGORIES.includes(k) && typeof v[k] === 'string')) return 'plural';
  return null;
};
const strings = (v) => (typeof v === 'string' ? [v] : isObj(v) ? Object.values(v).filter((s) => typeof s === 'string') : []);
export const slotsOf = (v) => {
  const out = new Set();
  for (const s of strings(v)) for (const m of s.matchAll(ANY_BRACE)) if (/^[a-z]+$/.test(m[1])) out.add(m[1]);
  return [...out].sort();
};
const badSlots = (v) => strings(v).flatMap((s) => [...s.matchAll(ANY_BRACE)].map((m) => m[1]).filter((n) => !/^[a-z]+$/.test(n)));

// A stable hash of an English value (key order does not matter): what a
// translation and a campaign's check record they were made from.
const canon = (v) => (isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
export const hashOf = (v) => {
  const s = canon(v);
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
};

// What is wrong with `value` as `lang`'s word for an English value: [] when
// nothing. 'kind' (not the same shape), 'slots' (not English's slots),
// 'plural:<category>' (a category the fixed table requires is missing),
// 'empty', 'html', 'arrow' (→ or › in a right-to-left language), and for a
// campaign's own words ({ override: true }) 'length' (over 4 × English + 40).
export const checkWord = (lang, english, value, { override = false } = {}) => {
  const kind = kindOf(english);
  if (kindOf(value) !== kind) return ['kind'];
  if (strings(value).some((s) => !s.trim())) return ['empty'];
  const out = [];
  const a = slotsOf(english).join(','); const b = slotsOf(value).join(',');
  if (a !== b || badSlots(value).length) out.push('slots');
  if (kind === 'plural') for (const c of categoriesOf(lang)) if (typeof value[c] !== 'string') out.push(`plural:${c}`);
  if (strings(value).some((s) => HTML_RE.test(s))) out.push('html');
  if (isRtl(lang) && strings(value).some((s) => RTL_ARROWS.test(s))) out.push('arrow');
  if (override) {
    const longest = Math.max(...strings(english).map((s) => s.length));
    if (strings(value).some((s) => s.length > longest * 4 + 40)) out.push('length');
  }
  return out;
};

// { area: { key: value } } → { words: { key: value }, areaOf: { key: area } }.
// Throws on a key used twice, a bad key, an unknown shape or a slot name
// that is not lower-case letters.
export const englishCatalogue = (areas) => {
  const words = {}; const areaOf = {};
  for (const [area, entries] of Object.entries(areas)) {
    for (const [key, value] of Object.entries(entries || {})) {
      if (!KEY_RE.test(key)) throw new Error(`i18n: bad key "${key}" in ${area}`);
      if (Object.hasOwn(words, key)) throw new Error(`i18n: ${key} is in ${areaOf[key]} and ${area} (twice)`);
      if (!kindOf(value)) throw new Error(`i18n: ${key} in ${area} has an unknown shape`);
      const bad = badSlots(value);
      if (bad.length) throw new Error(`i18n: ${key} in ${area}: slot {${bad[0]}} is not lower-case letters`);
      words[key] = value; areaOf[key] = area;
    }
  }
  return { words, areaOf };
};

// A language's entries → the words that may ship: those still current
// (made from today's English) and passing checkWord. Metadata stripped.
export const currentShipped = (lang, entries, english) => {
  const out = {};
  for (const [key, e] of Object.entries(entries || {})) {
    if (!Object.hasOwn(english, key) || !e || e.source_hash !== hashOf(english[key])) continue;
    if (checkWord(lang, english[key], e.text).length) continue;
    out[key] = e.text;
  }
  return out;
};
export const staleKeys = (entries, english) => Object.entries(entries || {})
  .filter(([key, e]) => Object.hasOwn(english, key) && e?.source_hash !== hashOf(english[key])).map(([key]) => key).sort();

// The JS module one language's chunk is (web/vite-i18n.js serves it as
// virtual:i18n/<code>): its current words, no metadata.
export const localeModuleSource = (lang, entries, english) => `export default ${JSON.stringify(currentShipped(lang, entries, english))};\n`;

// shared/i18n/locales/<code>/*.json → { key: entry } (Node only: the
// caller passes fs). A file that does not parse is an error, not English.
export const readLocaleDir = (dir, fs = globalThis.process?.getBuiltinModule?.('node:fs')) => {
  const out = {};
  if (!fs || !fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const data = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8'));
    for (const [key, e] of Object.entries(data)) {
      if (Object.hasOwn(out, key)) throw new Error(`i18n: ${key} twice in ${dir}`);
      out[key] = e;
    }
  }
  return out;
};
