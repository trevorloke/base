// The one list of written languages base.win can be used in. Every other
// list of languages in the code is derived from this one (the website's,
// shared/site/languages.js, is the site fields of the rows marked `site`).
// Adding a language is a row here, its plural categories (plurals.js), its
// fonts and its words; nobody sees it until a campaign's fluent reviewer
// has approved it (I18N.md §2.10).
//
//   code      the written-language code everywhere (settings, tables, lang="")
//   name      its English name, for the desk
//   label     its name in its own script, for switchers
//   dir       'ltr' or 'rtl'
//   locale    the Intl base locale; format.js adds -u-ca-gregory-nu-latn
//   google    what Google Cloud Translation v2 calls it (null: not sent;
//             zh-Hant is converted from zh-Hans for the websites)
//   from      the language a site translation is converted from (zh-Hant)
//   checkAs   the Google code the product-words check uses when `google` is null
//   stripe    Stripe Checkout's locale ('auto': the payer's browser)
//   og        Open Graph's locale (websites)
//   path      the prefix of its addresses on websites and the front page
//   fonts     the script font set it needs: latin | gurmukhi | devanagari |
//             arabic | hebrew | cjk-sc | cjk-tc | ja | ko
//   digits    { shown, typed }: shown is the Intl numbering system screens
//             use (always latn, D10); typed lists the native digit sets a
//             keyboard for the language may type (digits.js maps them to ASCII)
//   fallback  where a missing word comes from, in order; always ends in 'en'
//   site      true for the languages campaign websites offer today
//
// Unverified (I18N.md §10): Google's v2 codes for Hebrew (he or iw) and
// Filipino (tl), and each Stripe locale, are checked before release.
const row = ({ typed = [], ...r }) => Object.freeze({
  ...r, digits: Object.freeze({ shown: 'latn', typed: Object.freeze(typed) }), fallback: Object.freeze(['en']),
});

export const LANGUAGES = Object.freeze([
  { code: 'en', name: 'English', label: 'English', dir: 'ltr', locale: 'en-CA', google: null, stripe: 'auto', og: 'en_CA', path: '', fonts: 'latin', site: true },
  { code: 'es', name: 'Spanish', label: 'Español', dir: 'ltr', locale: 'es-419', google: 'es', stripe: 'es-419', og: 'es_LA', path: '/es', fonts: 'latin' },
  { code: 'de', name: 'German', label: 'Deutsch', dir: 'ltr', locale: 'de', google: 'de', stripe: 'de', og: 'de_DE', path: '/de', fonts: 'latin' },
  { code: 'ja', name: 'Japanese', label: '日本語', dir: 'ltr', locale: 'ja', google: 'ja', stripe: 'ja', og: 'ja_JP', path: '/ja', fonts: 'ja' },
  { code: 'pt', name: 'Portuguese', label: 'Português', dir: 'ltr', locale: 'pt-BR', google: 'pt', stripe: 'pt-BR', og: 'pt_BR', path: '/pt', fonts: 'latin' },
  { code: 'it', name: 'Italian', label: 'Italiano', dir: 'ltr', locale: 'it', google: 'it', stripe: 'it', og: 'it_IT', path: '/it', fonts: 'latin' },
  { code: 'sw', name: 'Swahili', label: 'Kiswahili', dir: 'ltr', locale: 'sw', google: 'sw', stripe: 'auto', og: 'sw_KE', path: '/sw', fonts: 'latin' },
  { code: 'ar', name: 'Arabic', label: 'العربية', dir: 'rtl', locale: 'ar', google: 'ar', stripe: 'auto', og: 'ar_AR', path: '/ar', fonts: 'arabic', typed: ['arab', 'arabext'] },
  { code: 'he', name: 'Hebrew', label: 'עברית', dir: 'rtl', locale: 'he', google: 'he', stripe: 'auto', og: 'he_IL', path: '/he', fonts: 'hebrew' },
  { code: 'fr', name: 'French', label: 'Français', dir: 'ltr', locale: 'fr-CA', google: 'fr', stripe: 'fr-CA', og: 'fr_CA', path: '/fr', fonts: 'latin' },
  { code: 'pa', name: 'Punjabi', label: 'ਪੰਜਾਬੀ', dir: 'ltr', locale: 'pa', google: 'pa', stripe: 'auto', og: 'pa_IN', path: '/pa', fonts: 'gurmukhi', typed: ['guru'], site: true },
  { code: 'zh-Hans', name: 'Chinese (Simplified)', label: '简体', dir: 'ltr', locale: 'zh-Hans', google: 'zh-CN', stripe: 'zh', og: 'zh_CN', path: '/zh', fonts: 'cjk-sc', site: true },
  { code: 'zh-Hant', name: 'Chinese (Traditional)', label: '繁體', dir: 'ltr', locale: 'zh-Hant', google: null, from: 'zh-Hans', checkAs: 'zh-TW', stripe: 'zh-TW', og: 'zh_TW', path: '/zh-hant', fonts: 'cjk-tc', site: true },
  { code: 'hi', name: 'Hindi', label: 'हिन्दी', dir: 'ltr', locale: 'hi', google: 'hi', stripe: 'auto', og: 'hi_IN', path: '/hi', fonts: 'devanagari', typed: ['deva'] },
  { code: 'tl', name: 'Filipino (Tagalog)', label: 'Filipino', dir: 'ltr', locale: 'fil', google: 'tl', stripe: 'fil', og: 'tl_PH', path: '/tl', fonts: 'latin' },
  { code: 'ko', name: 'Korean', label: '한국어', dir: 'ltr', locale: 'ko', google: 'ko', stripe: 'ko', og: 'ko_KR', path: '/ko', fonts: 'ko' },
  { code: 'ur', name: 'Urdu', label: 'اردو', dir: 'rtl', locale: 'ur', google: 'ur', stripe: 'auto', og: 'ur_PK', path: '/ur', fonts: 'arabic', typed: ['arabext', 'arab'] },
].map(row));

// English first, then the order the languages were asked for.
export const CODES = Object.freeze(LANGUAGES.map((l) => l.code));
export const LANG = Object.freeze(Object.fromEntries(LANGUAGES.map((l) => [l.code, l])));
export const DEFAULT_LANG = 'en';
export const OTHER_LANGS = Object.freeze(CODES.filter((c) => c !== DEFAULT_LANG));
export const RTL_CODES = Object.freeze(LANGUAGES.filter((l) => l.dir === 'rtl').map((l) => l.code));

export const isLang = (code) => typeof code === 'string' && Object.hasOwn(LANG, code);
export const langOf = (code) => (isLang(code) ? LANG[code] : null);

// A code as a browser, a header or an old record may write it → the
// registry's code, or null. Case and '_' are forgiven; Intl's and Google's
// other names for a row are accepted (fil → tl, iw → he, zh-CN → zh-Hans).
const ALIASES = { fil: 'tl', iw: 'he', 'zh-cn': 'zh-Hans', 'zh-sg': 'zh-Hans', 'zh-tw': 'zh-Hant', 'zh-hk': 'zh-Hant', 'zh-mo': 'zh-Hant' };
const BY_LOWER = Object.fromEntries(LANGUAGES.map((l) => [l.code.toLowerCase(), l.code]));
export const toCode = (raw) => {
  const s = String(raw ?? '').trim().replace(/_/g, '-').toLowerCase();
  if (!s) return null;
  return BY_LOWER[s] || ALIASES[s] || null;
};

// The best registry language for a browser's list (navigator.languages):
// an exact match first, then by base language ('es-MX' → es, 'pt-PT' → pt,
// 'zh-Hant-TW' → zh-Hant, 'zh' → zh-Hans). Only among `offered`.
export const matchBrowser = (wanted = [], offered = CODES) => {
  const ok = new Set(offered);
  for (const raw of wanted) {
    const exact = toCode(raw);
    if (exact && ok.has(exact)) return exact;
    const parts = String(raw || '').replace(/_/g, '-').split('-');
    const base = parts[0].toLowerCase();
    let code = toCode(base);
    // A written script (Hans, Hant) decides; the region only when there is none.
    if (base === 'zh') {
      const script = parts.slice(1).find((p) => /^han[st]$/i.test(p));
      code = (script ? /^hant$/i.test(script) : parts.some((p) => /^(tw|hk|mo)$/i.test(p))) ? 'zh-Hant' : 'zh-Hans';
    }
    if (code && ok.has(code)) return code;
  }
  return null;
};

// The Intl locale a language's screens format with: Gregorian calendar and
// Latin digits pinned (ICU's defaults differ by locale; D10).
export const intlLocale = (code) => `${(langOf(code) || LANG.en).locale}-u-ca-gregory-nu-latn`;
export const fallbackOf = (code) => {
  const l = langOf(code);
  return l ? [l.code, ...l.fallback.filter((c) => c !== l.code)] : [DEFAULT_LANG];
};

// The website's fields of a row, in the order shared/site/languages.js has
// always written them (its importers and the islands' props see the same
// objects, byte for byte).
export const SITE_FIELDS = Object.freeze(['code', 'name', 'label', 'og', 'path', 'google', 'from', 'stripe', 'locale']);
export const siteRow = (l) => Object.fromEntries(SITE_FIELDS.filter((f) => f !== 'from' || l.from).map((f) => [f, l[f]]));
export const SITE_LANGUAGES = Object.freeze(LANGUAGES.filter((l) => l.site));
