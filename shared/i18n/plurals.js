// The plural categories each language's words must supply (CLDR, checked
// against Node 22 / ICU 78). The table, not the runtime, is the source of
// truth for the catalogue test and the campaign's own words: a phone's
// ICU can differ (older ICU gave Hebrew `many`). t() still asks
// Intl.PluralRules which category a count is, and falls back to `other`.
const ONE_OTHER = Object.freeze(['one', 'other']);
const ONE_MANY_OTHER = Object.freeze(['one', 'many', 'other']);
const OTHER = Object.freeze(['other']);

const each = (codes, cats) => Object.fromEntries(codes.split(' ').map((c) => [c, cats]));

export const PLURAL_CATEGORIES = Object.freeze({
  en: ONE_OTHER, de: ONE_OTHER, sw: ONE_OTHER, pa: ONE_OTHER, hi: ONE_OTHER, tl: ONE_OTHER, ur: ONE_OTHER,
  es: ONE_MANY_OTHER, pt: ONE_MANY_OTHER, it: ONE_MANY_OTHER, fr: ONE_MANY_OTHER,
  he: Object.freeze(['one', 'two', 'other']),
  ar: Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other']),
  ja: OTHER, 'zh-Hans': OTHER, 'zh-Hant': OTHER, ko: OTHER,
  ...each('af sq am hy az eu bn bg ceb da nl et fi fy gl ka el gu ha haw hu is kn kk rw ku ky lb mk mg ml mi mr mn ne nb or ps fa st sn sd si so sv tg ta tt te tr tk ug uz xh yi zu as bho doi ee ckb ln lg mai om qu nso ti ak', ONE_OTHER),
  ...each('id ig jv km lo ms my su th vi yo bm', OTHER),
  ca: ONE_MANY_OTHER,
  ...each('be cs lt pl ru sk uk', Object.freeze(['one', 'few', 'many', 'other'])),
  ...each('bs hr ro sr', Object.freeze(['one', 'few', 'other'])),
  ...each('ga mt', Object.freeze(['one', 'two', 'few', 'many', 'other'])),
  ...each('gd sl', Object.freeze(['one', 'two', 'few', 'other'])),
  lv: Object.freeze(['zero', 'one', 'other']),
  cy: Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other']),
});
export const ALL_CATEGORIES = Object.freeze(['zero', 'one', 'two', 'few', 'many', 'other']);
// The pseudo-locales (pseudo.js) are English underneath.
export const categoriesOf = (lang) => PLURAL_CATEGORIES[lang] || PLURAL_CATEGORIES.en;
