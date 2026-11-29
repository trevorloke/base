// t(): the words of a screen, a message or a page in one language
// (I18N.md §2.2, §2.10, §4.3). Small on purpose: {slot} placeholders,
// plurals by Intl.PluralRules, and three layers per key —
//
//   1. the campaign's own words for the key (campaign.words)
//   2. the shipped translation, when the campaign has accepted it
//      (a campaign layer is present and the key is not in campaign.english)
//   3. English
//
// With no campaign layer nothing shipped shows (D2: a fluent person on the
// campaign approves a language before anyone sees it). A translation that
// does not keep English's slots or shape is skipped, string by string. A
// key with no English says so once (onMiss) and renders as '' — never the key.
//
//   const t = makeT('pa', { english, shipped, campaign, number, isolate, onMiss })
//   t('door.knockAt', { address })     → '12 Oak St ਤੇ ਦਸਤਕ'
//   t('turf.doors', { n: 3 })          → plural by Intl.PluralRules
//   t.short('common.save')             → a button's short form
//   t.from('door.knockAt')             → 'campaign' | 'shipped' | 'english'
//   t.lang, t.dir
//
// number(n) writes number slot values (the screen's formatter); isolate(v,
// slot) wraps kept-name slots (name, phone, address, email, amount) in a
// right-to-left language — the app passes one that makes a <bdi>. A slot
// holding a node (a React element) makes the answer an array of parts.
import { isLang, intlLocale } from './languages.js';
import { checkWord, kindOf } from './catalogue.js';
import { dirOf, isolates } from './dir.js';
import { PSEUDO_LOCALES, pseudoCatalogue } from './pseudo.js';

// A {slot}; never a {{fill-in}} (§2.2, §2.5), the same lookarounds as the
// catalogue's ANY_BRACE.
const SPLIT = /(?<!\{)\{([a-z]+)\}(?!\})/g;
const rules = new Map();
const rulesFor = (lang) => {
  const loc = isLang(lang) ? intlLocale(lang) : 'en';
  if (!rules.has(loc)) rules.set(loc, new Intl.PluralRules(loc));
  return rules.get(loc);
};
// A count as a number. A count not given yet (undefined, null, '') is null:
// `other`, so a loading screen never says "no doors" or "1 door". A written
// count ('1,234', '1.000', '1 000') is read with `lang`'s own group and
// decimal marks (de/pt/it group with '.', fr-CA decimals with ','); English
// strips commas and spaces, as it always has.
const marks = new Map();
const marksOf = (lang) => {
  const loc = isLang(lang) ? intlLocale(lang) : 'en';
  if (!marks.has(loc)) {
    const parts = new Intl.NumberFormat(loc).formatToParts(12345.6);
    const of = (type, dflt) => parts.find((p) => p.type === type)?.value ?? dflt;
    marks.set(loc, { group: of('group', ','), decimal: of('decimal', '.') });
  }
  return marks.get(loc);
};
const countOf = (n, lang = 'en') => {
  if (typeof n === 'number') return n;
  if (n == null || n === '') return null;
  const s = String(n);
  const { group, decimal } = marksOf(lang);
  if (group === ',' && decimal === '.') return Number(s.replace(/[,\s  ]/g, ''));
  return Number(s.replace(/[\s  ]/g, '').split(group).join('').split(decimal).join('.'));
};
const selectIn = (lang, c) => (c != null && Number.isFinite(c) ? rulesFor(lang).select(c) : 'other');
export const pluralOf = (lang, n) => selectIn(lang, countOf(n, lang));

const isNode = (v) => v != null && typeof v === 'object';
export const interpolate = (str, slots, { number, isolate, lang = 'en' } = {}) => {
  if (!slots || !str.includes('{')) return str;
  const parts = [];
  let last = 0;
  for (const m of str.matchAll(SPLIT)) {
    parts.push(str.slice(last, m.index));
    last = m.index + m[0].length;
    const name = m[1];
    if (!Object.hasOwn(slots, name) || slots[name] === undefined) { parts.push(m[0]); continue; }
    let v = slots[name];
    if (typeof v === 'number') v = number ? number(v) : String(v);
    else if (!isNode(v)) v = String(v);
    if (isolate && isolates(lang, name)) v = isolate(v, name);
    parts.push(v);
  }
  parts.push(str.slice(last));
  if (!parts.some(isNode)) return parts.join('');
  const out = [];
  for (const p of parts) {
    if (p === '') continue;
    if (typeof p === 'string' && typeof out[out.length - 1] === 'string') out[out.length - 1] += p;
    else out.push(p);
  }
  return out;
};

export function makeT(lang, { english = {}, shipped = null, campaign = null, number, isolate, onMiss } = {}) {
  const pseudo = PSEUDO_LOCALES.includes(lang);
  const code = pseudo || isLang(lang) ? lang : 'en';
  const other = code !== 'en';
  const layerShipped = pseudo ? pseudoCatalogue(code, english) : shipped || {};
  const layer = pseudo ? { words: {}, english: [] } : campaign;
  const keepEnglish = new Set(layer?.english || []);
  const said = new Set();
  const miss = (key, why) => {
    if (!onMiss || said.has(`${key}|${why}`)) return;
    said.add(`${key}|${why}`);
    onMiss(key, why);
  };
  const usable = (key, value) => {
    if (value == null) return false;
    const bad = checkWord(pseudo ? 'en' : code, english[key], value);
    // Missing plural categories alone are fine (rule 4: the language's
    // `other`, then English's plural); anything else is refused.
    if (!bad.every((b) => b.startsWith('plural:'))) { miss(key, bad.find((b) => !b.startsWith('plural:'))); return false; }
    return true;
  };
  // → [value, from]
  const resolve = (key) => {
    if (!Object.hasOwn(english, key)) { miss(key, 'no-english'); return [null, 'english']; }
    if (other && layer) {
      const own = layer.words?.[key];
      // The campaign's own words come first. One that fails its checks (a
      // phone's cached override from older English) shows English, never the
      // shipped words the campaign replaced (§4.3 rules 2 and 5).
      if (own != null) {
        if (usable(key, own)) return [own, 'campaign'];
        miss(key, 'english');
        return [english[key], 'english'];
      }
      if (!keepEnglish.has(key) && Object.hasOwn(layerShipped, key) && usable(key, layerShipped[key])) return [layerShipped[key], 'shipped'];
    }
    if (other) miss(key, 'english');
    return [english[key], 'english'];
  };
  const pick = (key, value, from, slots) => {
    if (kindOf(value) !== 'plural') return value;
    // The count is read as the screen wrote it, in the screen's language.
    const c = countOf(slots?.n, pseudo ? 'en' : code);
    if (from === 'english') return value[selectIn('en', c)] ?? value.other;
    const cat = selectIn(pseudo ? 'en' : code, c);
    if (typeof value[cat] === 'string') return value[cat];
    if (typeof value.other === 'string') return value.other;
    const en = english[key];
    return en[selectIn('en', c)] ?? en.other;
  };
  const say = (key, slots, short = false) => {
    const [value, from] = resolve(key);
    if (value == null) return '';
    let str = pick(key, value, from, slots);
    if (kindOf(str) === 'button') str = short ? str.short ?? str.text : str.text;
    return interpolate(str, slots, { number, isolate, lang: code });
  };
  const t = (key, slots) => say(key, slots);
  t.short = (key, slots) => say(key, slots, true);
  t.from = (key) => resolve(key)[1];
  t.has = (key) => code === 'en' ? Object.hasOwn(english, key) : resolve(key)[1] !== 'english';
  t.lang = code;
  t.dir = dirOf(code);
  return t;
}
