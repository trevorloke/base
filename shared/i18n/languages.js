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
//   fonts     the script font set it needs: latin | latin-ext (letters the
//             shipped Latin files lack) | cyrillic | greek | armenian |
//             georgian | gurmukhi | devanagari | bengali | gujarati | tamil |
//             telugu | kannada | malayalam | odia | sinhala | thai | lao |
//             khmer | myanmar | ethiopic | arabic | hebrew | cjk-sc |
//             cjk-tc | ja | ko. Websites ship files for latin and gurmukhi
//             only; every other set is drawn in the reader's own faces
//             (ownFaces below)
//   digits    { shown, typed }: shown is the Intl numbering system screens
//             use (always latn, D10); typed lists the native digit sets a
//             keyboard for the language may type (digits.js maps them to ASCII)
//   fallback  where a missing word comes from, in order; always ends in 'en'
//   site      true for the languages campaign websites can offer (all of
//             them today; a manager turns each on for a campaign)
//   siteOnly  true for a language only websites are written in: the app,
//             its emails and its texts are not (APP_CODES is the rest)
//
// Unverified (I18N.md §10): Google's v2 codes for Hebrew (he or iw) and
// Filipino (tl), and each Stripe locale, are checked before release. The
// rows added Dec 27, 2026 carry Google's published codes, not yet checked
// against a live key: a code Google refuses leaves that language "Getting
// ready" with the error on its row, and visitors never see it.
const row = ({ typed = [], ...r }) => Object.freeze({
  ...r, digits: Object.freeze({ shown: 'latn', typed: Object.freeze(typed) }), fallback: Object.freeze(['en']),
});

export const LANGUAGES = Object.freeze([
  { code: 'en', name: 'English', label: 'English', dir: 'ltr', locale: 'en-CA', google: null, stripe: 'auto', og: 'en_CA', path: '', fonts: 'latin', site: true },
  { code: 'es', name: 'Spanish', label: 'Español', dir: 'ltr', locale: 'es-419', google: 'es', stripe: 'es-419', og: 'es_LA', path: '/es', fonts: 'latin', site: true },
  { code: 'de', name: 'German', label: 'Deutsch', dir: 'ltr', locale: 'de', google: 'de', stripe: 'de', og: 'de_DE', path: '/de', fonts: 'latin', site: true },
  { code: 'ja', name: 'Japanese', label: '日本語', dir: 'ltr', locale: 'ja', google: 'ja', stripe: 'ja', og: 'ja_JP', path: '/ja', fonts: 'ja', site: true },
  { code: 'pt', name: 'Portuguese', label: 'Português', dir: 'ltr', locale: 'pt-BR', google: 'pt', stripe: 'pt-BR', og: 'pt_BR', path: '/pt', fonts: 'latin', site: true },
  { code: 'it', name: 'Italian', label: 'Italiano', dir: 'ltr', locale: 'it', google: 'it', stripe: 'it', og: 'it_IT', path: '/it', fonts: 'latin', site: true },
  { code: 'sw', name: 'Swahili', label: 'Kiswahili', dir: 'ltr', locale: 'sw', google: 'sw', stripe: 'auto', og: 'sw_KE', path: '/sw', fonts: 'latin', site: true },
  { code: 'ar', name: 'Arabic', label: 'العربية', dir: 'rtl', locale: 'ar', google: 'ar', stripe: 'auto', og: 'ar_AR', path: '/ar', fonts: 'arabic', typed: ['arab', 'arabext'], site: true },
  { code: 'he', name: 'Hebrew', label: 'עברית', dir: 'rtl', locale: 'he', google: 'he', stripe: 'auto', og: 'he_IL', path: '/he', fonts: 'hebrew', site: true },
  { code: 'fr', name: 'French', label: 'Français', dir: 'ltr', locale: 'fr-CA', google: 'fr', stripe: 'fr-CA', og: 'fr_CA', path: '/fr', fonts: 'latin', site: true },
  { code: 'pa', name: 'Punjabi', label: 'ਪੰਜਾਬੀ', dir: 'ltr', locale: 'pa', google: 'pa', stripe: 'auto', og: 'pa_IN', path: '/pa', fonts: 'gurmukhi', typed: ['guru'], site: true },
  { code: 'zh-Hans', name: 'Chinese (Simplified)', label: '简体', dir: 'ltr', locale: 'zh-Hans', google: 'zh-CN', stripe: 'zh', og: 'zh_CN', path: '/zh', fonts: 'cjk-sc', site: true },
  { code: 'zh-Hant', name: 'Chinese (Traditional)', label: '繁體', dir: 'ltr', locale: 'zh-Hant', google: null, from: 'zh-Hans', checkAs: 'zh-TW', stripe: 'zh-TW', og: 'zh_TW', path: '/zh-hant', fonts: 'cjk-tc', site: true },
  { code: 'hi', name: 'Hindi', label: 'हिन्दी', dir: 'ltr', locale: 'hi', google: 'hi', stripe: 'auto', og: 'hi_IN', path: '/hi', fonts: 'devanagari', typed: ['deva'], site: true },
  { code: 'tl', name: 'Filipino (Tagalog)', label: 'Filipino', dir: 'ltr', locale: 'fil', google: 'tl', stripe: 'fil', og: 'tl_PH', path: '/tl', fonts: 'latin', site: true },
  { code: 'ko', name: 'Korean', label: '한국어', dir: 'ltr', locale: 'ko', google: 'ko', stripe: 'ko', og: 'ko_KR', path: '/ko', fonts: 'ko', site: true },
  { code: 'ur', name: 'Urdu', label: 'اردو', dir: 'rtl', locale: 'ur', google: 'ur', stripe: 'auto', og: 'ur_PK', path: '/ur', fonts: 'arabic', typed: ['arabext', 'arab'], site: true },
  // Added Dec 27, 2026: every language Google translates that this runtime
  // can format dates and plurals for. Websites only (siteOnly) until each
  // one's app words and its reviewed opt-out words for texts exist.
  { code: 'nl', name: 'Dutch', label: 'Nederlands', dir: 'ltr', locale: 'nl', google: 'nl', stripe: 'nl', og: 'nl_NL', path: '/nl', fonts: 'latin', site: true, siteOnly: true },
  { code: 'pl', name: 'Polish', label: 'Polski', dir: 'ltr', locale: 'pl', google: 'pl', stripe: 'pl', og: 'pl_PL', path: '/pl', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ro', name: 'Romanian', label: 'Română', dir: 'ltr', locale: 'ro', google: 'ro', stripe: 'ro', og: 'ro_RO', path: '/ro', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'tr', name: 'Turkish', label: 'Türkçe', dir: 'ltr', locale: 'tr', google: 'tr', stripe: 'tr', og: 'tr_TR', path: '/tr', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'vi', name: 'Vietnamese', label: 'Tiếng Việt', dir: 'ltr', locale: 'vi', google: 'vi', stripe: 'vi', og: 'vi_VN', path: '/vi', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'id', name: 'Indonesian', label: 'Bahasa Indonesia', dir: 'ltr', locale: 'id', google: 'id', stripe: 'id', og: 'id_ID', path: '/id', fonts: 'latin', site: true, siteOnly: true },
  { code: 'ms', name: 'Malay', label: 'Bahasa Melayu', dir: 'ltr', locale: 'ms', google: 'ms', stripe: 'ms', og: 'ms_MY', path: '/ms', fonts: 'latin', site: true, siteOnly: true },
  { code: 'cs', name: 'Czech', label: 'Čeština', dir: 'ltr', locale: 'cs', google: 'cs', stripe: 'cs', og: 'cs_CZ', path: '/cs', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'sk', name: 'Slovak', label: 'Slovenčina', dir: 'ltr', locale: 'sk', google: 'sk', stripe: 'sk', og: 'sk_SK', path: '/sk', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'hu', name: 'Hungarian', label: 'Magyar', dir: 'ltr', locale: 'hu', google: 'hu', stripe: 'hu', og: 'hu_HU', path: '/hu', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'sv', name: 'Swedish', label: 'Svenska', dir: 'ltr', locale: 'sv', google: 'sv', stripe: 'sv', og: 'sv_SE', path: '/sv', fonts: 'latin', site: true, siteOnly: true },
  { code: 'da', name: 'Danish', label: 'Dansk', dir: 'ltr', locale: 'da', google: 'da', stripe: 'da', og: 'da_DK', path: '/da', fonts: 'latin', site: true, siteOnly: true },
  { code: 'nb', name: 'Norwegian', label: 'Norsk', dir: 'ltr', locale: 'nb', google: 'no', stripe: 'nb', og: 'nb_NO', path: '/nb', fonts: 'latin', site: true, siteOnly: true },
  { code: 'fi', name: 'Finnish', label: 'Suomi', dir: 'ltr', locale: 'fi', google: 'fi', stripe: 'fi', og: 'fi_FI', path: '/fi', fonts: 'latin', site: true, siteOnly: true },
  { code: 'is', name: 'Icelandic', label: 'Íslenska', dir: 'ltr', locale: 'is', google: 'is', stripe: 'auto', og: 'is_IS', path: '/is', fonts: 'latin', site: true, siteOnly: true },
  { code: 'hr', name: 'Croatian', label: 'Hrvatski', dir: 'ltr', locale: 'hr', google: 'hr', stripe: 'hr', og: 'hr_HR', path: '/hr', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'bs', name: 'Bosnian', label: 'Bosanski', dir: 'ltr', locale: 'bs', google: 'bs', stripe: 'auto', og: 'bs_BA', path: '/bs', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'sl', name: 'Slovenian', label: 'Slovenščina', dir: 'ltr', locale: 'sl', google: 'sl', stripe: 'sl', og: 'sl_SI', path: '/sl', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'sq', name: 'Albanian', label: 'Shqip', dir: 'ltr', locale: 'sq', google: 'sq', stripe: 'auto', og: 'sq_AL', path: '/sq', fonts: 'latin', site: true, siteOnly: true },
  { code: 'lt', name: 'Lithuanian', label: 'Lietuvių', dir: 'ltr', locale: 'lt', google: 'lt', stripe: 'lt', og: 'lt_LT', path: '/lt', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'lv', name: 'Latvian', label: 'Latviešu', dir: 'ltr', locale: 'lv', google: 'lv', stripe: 'lv', og: 'lv_LV', path: '/lv', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'et', name: 'Estonian', label: 'Eesti', dir: 'ltr', locale: 'et', google: 'et', stripe: 'et', og: 'et_EE', path: '/et', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ca', name: 'Catalan', label: 'Català', dir: 'ltr', locale: 'ca', google: 'ca', stripe: 'auto', og: 'ca_ES', path: '/ca', fonts: 'latin', site: true, siteOnly: true },
  { code: 'gl', name: 'Galician', label: 'Galego', dir: 'ltr', locale: 'gl', google: 'gl', stripe: 'auto', og: 'gl_ES', path: '/gl', fonts: 'latin', site: true, siteOnly: true },
  { code: 'eu', name: 'Basque', label: 'Euskara', dir: 'ltr', locale: 'eu', google: 'eu', stripe: 'auto', og: 'eu_ES', path: '/eu', fonts: 'latin', site: true, siteOnly: true },
  { code: 'cy', name: 'Welsh', label: 'Cymraeg', dir: 'ltr', locale: 'cy', google: 'cy', stripe: 'auto', og: 'cy_GB', path: '/cy', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ga', name: 'Irish', label: 'Gaeilge', dir: 'ltr', locale: 'ga', google: 'ga', stripe: 'auto', og: 'ga_IE', path: '/ga', fonts: 'latin', site: true, siteOnly: true },
  { code: 'gd', name: 'Scottish Gaelic', label: 'Gàidhlig', dir: 'ltr', locale: 'gd', google: 'gd', stripe: 'auto', og: 'gd_GB', path: '/gd', fonts: 'latin', site: true, siteOnly: true },
  { code: 'mt', name: 'Maltese', label: 'Malti', dir: 'ltr', locale: 'mt', google: 'mt', stripe: 'mt', og: 'mt_MT', path: '/mt', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'lb', name: 'Luxembourgish', label: 'Lëtzebuergesch', dir: 'ltr', locale: 'lb', google: 'lb', stripe: 'auto', og: 'lb_LU', path: '/lb', fonts: 'latin', site: true, siteOnly: true },
  { code: 'fy', name: 'Frisian', label: 'Frysk', dir: 'ltr', locale: 'fy', google: 'fy', stripe: 'auto', og: 'fy_NL', path: '/fy', fonts: 'latin', site: true, siteOnly: true },
  { code: 'af', name: 'Afrikaans', label: 'Afrikaans', dir: 'ltr', locale: 'af', google: 'af', stripe: 'auto', og: 'af_ZA', path: '/af', fonts: 'latin', site: true, siteOnly: true },
  { code: 'az', name: 'Azerbaijani', label: 'Azərbaycanca', dir: 'ltr', locale: 'az', google: 'az', stripe: 'auto', og: 'az_AZ', path: '/az', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'uz', name: 'Uzbek', label: 'Oʻzbekcha', dir: 'ltr', locale: 'uz', google: 'uz', stripe: 'auto', og: 'uz_UZ', path: '/uz', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'tk', name: 'Turkmen', label: 'Türkmençe', dir: 'ltr', locale: 'tk', google: 'tk', stripe: 'auto', og: 'tk_TM', path: '/tk', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ku', name: 'Kurdish (Kurmanji)', label: 'Kurdî', dir: 'ltr', locale: 'ku', google: 'ku', stripe: 'auto', og: 'ku_TR', path: '/ku', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'so', name: 'Somali', label: 'Soomaali', dir: 'ltr', locale: 'so', google: 'so', stripe: 'auto', og: 'so_SO', path: '/so', fonts: 'latin', site: true, siteOnly: true },
  { code: 'om', name: 'Oromo', label: 'Afaan Oromoo', dir: 'ltr', locale: 'om', google: 'om', stripe: 'auto', og: 'om_ET', path: '/om', fonts: 'latin', site: true, siteOnly: true },
  { code: 'ha', name: 'Hausa', label: 'Hausa', dir: 'ltr', locale: 'ha', google: 'ha', stripe: 'auto', og: 'ha_NG', path: '/ha', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'yo', name: 'Yoruba', label: 'Yorùbá', dir: 'ltr', locale: 'yo', google: 'yo', stripe: 'auto', og: 'yo_NG', path: '/yo', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ig', name: 'Igbo', label: 'Igbo', dir: 'ltr', locale: 'ig', google: 'ig', stripe: 'auto', og: 'ig_NG', path: '/ig', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'zu', name: 'Zulu', label: 'isiZulu', dir: 'ltr', locale: 'zu', google: 'zu', stripe: 'auto', og: 'zu_ZA', path: '/zu', fonts: 'latin', site: true, siteOnly: true },
  { code: 'xh', name: 'Xhosa', label: 'isiXhosa', dir: 'ltr', locale: 'xh', google: 'xh', stripe: 'auto', og: 'xh_ZA', path: '/xh', fonts: 'latin', site: true, siteOnly: true },
  { code: 'st', name: 'Sesotho', label: 'Sesotho', dir: 'ltr', locale: 'st', google: 'st', stripe: 'auto', og: 'st_ZA', path: '/st', fonts: 'latin', site: true, siteOnly: true },
  { code: 'nso', name: 'Sepedi', label: 'Sepedi', dir: 'ltr', locale: 'nso', google: 'nso', stripe: 'auto', og: 'nso_ZA', path: '/nso', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'sn', name: 'Shona', label: 'chiShona', dir: 'ltr', locale: 'sn', google: 'sn', stripe: 'auto', og: 'sn_ZW', path: '/sn', fonts: 'latin', site: true, siteOnly: true },
  { code: 'rw', name: 'Kinyarwanda', label: 'Ikinyarwanda', dir: 'ltr', locale: 'rw', google: 'rw', stripe: 'auto', og: 'rw_RW', path: '/rw', fonts: 'latin', site: true, siteOnly: true },
  { code: 'lg', name: 'Luganda', label: 'Luganda', dir: 'ltr', locale: 'lg', google: 'lg', stripe: 'auto', og: 'lg_UG', path: '/lg', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ln', name: 'Lingala', label: 'Lingála', dir: 'ltr', locale: 'ln', google: 'ln', stripe: 'auto', og: 'ln_CD', path: '/ln', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'mg', name: 'Malagasy', label: 'Malagasy', dir: 'ltr', locale: 'mg', google: 'mg', stripe: 'auto', og: 'mg_MG', path: '/mg', fonts: 'latin', site: true, siteOnly: true },
  { code: 'ak', name: 'Twi (Akan)', label: 'Akan', dir: 'ltr', locale: 'ak', google: 'ak', stripe: 'auto', og: 'ak_GH', path: '/ak', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ee', name: 'Ewe', label: 'Eʋegbe', dir: 'ltr', locale: 'ee', google: 'ee', stripe: 'auto', og: 'ee_GH', path: '/ee', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'bm', name: 'Bambara', label: 'Bamanankan', dir: 'ltr', locale: 'bm', google: 'bm', stripe: 'auto', og: 'bm_ML', path: '/bm', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'qu', name: 'Quechua', label: 'Runasimi', dir: 'ltr', locale: 'qu', google: 'qu', stripe: 'auto', og: 'qu_PE', path: '/qu', fonts: 'latin', site: true, siteOnly: true },
  { code: 'ceb', name: 'Cebuano', label: 'Cebuano', dir: 'ltr', locale: 'ceb', google: 'ceb', stripe: 'auto', og: 'cx_PH', path: '/ceb', fonts: 'latin', site: true, siteOnly: true },
  { code: 'jv', name: 'Javanese', label: 'Basa Jawa', dir: 'ltr', locale: 'jv', google: 'jv', stripe: 'auto', og: 'jv_ID', path: '/jv', fonts: 'latin', site: true, siteOnly: true },
  { code: 'su', name: 'Sundanese', label: 'Basa Sunda', dir: 'ltr', locale: 'su', google: 'su', stripe: 'auto', og: 'su_ID', path: '/su', fonts: 'latin', site: true, siteOnly: true },
  { code: 'mi', name: 'Māori', label: 'Māori', dir: 'ltr', locale: 'mi', google: 'mi', stripe: 'auto', og: 'mi_NZ', path: '/mi', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'haw', name: 'Hawaiian', label: 'ʻŌlelo Hawaiʻi', dir: 'ltr', locale: 'haw', google: 'haw', stripe: 'auto', og: 'haw_US', path: '/haw', fonts: 'latin-ext', site: true, siteOnly: true },
  { code: 'ru', name: 'Russian', label: 'Русский', dir: 'ltr', locale: 'ru', google: 'ru', stripe: 'ru', og: 'ru_RU', path: '/ru', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'uk', name: 'Ukrainian', label: 'Українська', dir: 'ltr', locale: 'uk', google: 'uk', stripe: 'auto', og: 'uk_UA', path: '/uk', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'bg', name: 'Bulgarian', label: 'Български', dir: 'ltr', locale: 'bg', google: 'bg', stripe: 'bg', og: 'bg_BG', path: '/bg', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'sr', name: 'Serbian', label: 'Српски', dir: 'ltr', locale: 'sr', google: 'sr', stripe: 'auto', og: 'sr_RS', path: '/sr', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'mk', name: 'Macedonian', label: 'Македонски', dir: 'ltr', locale: 'mk', google: 'mk', stripe: 'auto', og: 'mk_MK', path: '/mk', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'be', name: 'Belarusian', label: 'Беларуская', dir: 'ltr', locale: 'be', google: 'be', stripe: 'auto', og: 'be_BY', path: '/be', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'kk', name: 'Kazakh', label: 'Қазақша', dir: 'ltr', locale: 'kk', google: 'kk', stripe: 'auto', og: 'kk_KZ', path: '/kk', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'ky', name: 'Kyrgyz', label: 'Кыргызча', dir: 'ltr', locale: 'ky', google: 'ky', stripe: 'auto', og: 'ky_KG', path: '/ky', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'tg', name: 'Tajik', label: 'Тоҷикӣ', dir: 'ltr', locale: 'tg', google: 'tg', stripe: 'auto', og: 'tg_TJ', path: '/tg', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'tt', name: 'Tatar', label: 'Татарча', dir: 'ltr', locale: 'tt', google: 'tt', stripe: 'auto', og: 'tt_RU', path: '/tt', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'mn', name: 'Mongolian', label: 'Монгол', dir: 'ltr', locale: 'mn', google: 'mn', stripe: 'auto', og: 'mn_MN', path: '/mn', fonts: 'cyrillic', site: true, siteOnly: true },
  { code: 'el', name: 'Greek', label: 'Ελληνικά', dir: 'ltr', locale: 'el', google: 'el', stripe: 'el', og: 'el_GR', path: '/el', fonts: 'greek', site: true, siteOnly: true },
  { code: 'hy', name: 'Armenian', label: 'Հայերեն', dir: 'ltr', locale: 'hy', google: 'hy', stripe: 'auto', og: 'hy_AM', path: '/hy', fonts: 'armenian', site: true, siteOnly: true },
  { code: 'ka', name: 'Georgian', label: 'ქართული', dir: 'ltr', locale: 'ka', google: 'ka', stripe: 'auto', og: 'ka_GE', path: '/ka', fonts: 'georgian', site: true, siteOnly: true },
  { code: 'fa', name: 'Persian (Farsi)', label: 'فارسی', dir: 'rtl', locale: 'fa', google: 'fa', stripe: 'auto', og: 'fa_IR', path: '/fa', fonts: 'arabic', typed: ['arabext', 'arab'], site: true, siteOnly: true },
  { code: 'ps', name: 'Pashto', label: 'پښتو', dir: 'rtl', locale: 'ps', google: 'ps', stripe: 'auto', og: 'ps_AF', path: '/ps', fonts: 'arabic', typed: ['arabext', 'arab'], site: true, siteOnly: true },
  { code: 'ckb', name: 'Kurdish (Sorani)', label: 'کوردی', dir: 'rtl', locale: 'ckb', google: 'ckb', stripe: 'auto', og: 'cb_IQ', path: '/ckb', fonts: 'arabic', typed: ['arab', 'arabext'], site: true, siteOnly: true },
  { code: 'sd', name: 'Sindhi', label: 'سنڌي', dir: 'rtl', locale: 'sd', google: 'sd', stripe: 'auto', og: 'sd_PK', path: '/sd', fonts: 'arabic', typed: ['arab', 'arabext'], site: true, siteOnly: true },
  { code: 'ug', name: 'Uyghur', label: 'ئۇيغۇرچە', dir: 'rtl', locale: 'ug', google: 'ug', stripe: 'auto', og: 'ug_CN', path: '/ug', fonts: 'arabic', site: true, siteOnly: true },
  { code: 'yi', name: 'Yiddish', label: 'ייִדיש', dir: 'rtl', locale: 'yi', google: 'yi', stripe: 'auto', og: 'yi_DE', path: '/yi', fonts: 'hebrew', site: true, siteOnly: true },
  { code: 'bn', name: 'Bengali', label: 'বাংলা', dir: 'ltr', locale: 'bn', google: 'bn', stripe: 'auto', og: 'bn_IN', path: '/bn', fonts: 'bengali', typed: ['beng'], site: true, siteOnly: true },
  { code: 'as', name: 'Assamese', label: 'অসমীয়া', dir: 'ltr', locale: 'as', google: 'as', stripe: 'auto', og: 'as_IN', path: '/as', fonts: 'bengali', typed: ['beng'], site: true, siteOnly: true },
  { code: 'gu', name: 'Gujarati', label: 'ગુજરાતી', dir: 'ltr', locale: 'gu', google: 'gu', stripe: 'auto', og: 'gu_IN', path: '/gu', fonts: 'gujarati', typed: ['gujr'], site: true, siteOnly: true },
  { code: 'mr', name: 'Marathi', label: 'मराठी', dir: 'ltr', locale: 'mr', google: 'mr', stripe: 'auto', og: 'mr_IN', path: '/mr', fonts: 'devanagari', typed: ['deva'], site: true, siteOnly: true },
  { code: 'ne', name: 'Nepali', label: 'नेपाली', dir: 'ltr', locale: 'ne', google: 'ne', stripe: 'auto', og: 'ne_NP', path: '/ne', fonts: 'devanagari', typed: ['deva'], site: true, siteOnly: true },
  { code: 'bho', name: 'Bhojpuri', label: 'भोजपुरी', dir: 'ltr', locale: 'bho', google: 'bho', stripe: 'auto', og: 'bho_IN', path: '/bho', fonts: 'devanagari', typed: ['deva'], site: true, siteOnly: true },
  { code: 'mai', name: 'Maithili', label: 'मैथिली', dir: 'ltr', locale: 'mai', google: 'mai', stripe: 'auto', og: 'mai_IN', path: '/mai', fonts: 'devanagari', typed: ['deva'], site: true, siteOnly: true },
  { code: 'doi', name: 'Dogri', label: 'डोगरी', dir: 'ltr', locale: 'doi', google: 'doi', stripe: 'auto', og: 'doi_IN', path: '/doi', fonts: 'devanagari', typed: ['deva'], site: true, siteOnly: true },
  { code: 'ta', name: 'Tamil', label: 'தமிழ்', dir: 'ltr', locale: 'ta', google: 'ta', stripe: 'auto', og: 'ta_IN', path: '/ta', fonts: 'tamil', site: true, siteOnly: true },
  { code: 'te', name: 'Telugu', label: 'తెలుగు', dir: 'ltr', locale: 'te', google: 'te', stripe: 'auto', og: 'te_IN', path: '/te', fonts: 'telugu', site: true, siteOnly: true },
  { code: 'kn', name: 'Kannada', label: 'ಕನ್ನಡ', dir: 'ltr', locale: 'kn', google: 'kn', stripe: 'auto', og: 'kn_IN', path: '/kn', fonts: 'kannada', site: true, siteOnly: true },
  { code: 'ml', name: 'Malayalam', label: 'മലയാളം', dir: 'ltr', locale: 'ml', google: 'ml', stripe: 'auto', og: 'ml_IN', path: '/ml', fonts: 'malayalam', site: true, siteOnly: true },
  { code: 'or', name: 'Odia', label: 'ଓଡ଼ିଆ', dir: 'ltr', locale: 'or', google: 'or', stripe: 'auto', og: 'or_IN', path: '/or', fonts: 'odia', site: true, siteOnly: true },
  { code: 'si', name: 'Sinhala', label: 'සිංහල', dir: 'ltr', locale: 'si', google: 'si', stripe: 'auto', og: 'si_LK', path: '/si', fonts: 'sinhala', site: true, siteOnly: true },
  { code: 'th', name: 'Thai', label: 'ไทย', dir: 'ltr', locale: 'th', google: 'th', stripe: 'th', og: 'th_TH', path: '/th', fonts: 'thai', site: true, siteOnly: true },
  { code: 'lo', name: 'Lao', label: 'ລາວ', dir: 'ltr', locale: 'lo', google: 'lo', stripe: 'auto', og: 'lo_LA', path: '/lo', fonts: 'lao', site: true, siteOnly: true },
  { code: 'km', name: 'Khmer', label: 'ខ្មែរ', dir: 'ltr', locale: 'km', google: 'km', stripe: 'auto', og: 'km_KH', path: '/km', fonts: 'khmer', site: true, siteOnly: true },
  { code: 'my', name: 'Burmese', label: 'မြန်မာ', dir: 'ltr', locale: 'my', google: 'my', stripe: 'auto', og: 'my_MM', path: '/my', fonts: 'myanmar', site: true, siteOnly: true },
  { code: 'am', name: 'Amharic', label: 'አማርኛ', dir: 'ltr', locale: 'am', google: 'am', stripe: 'auto', og: 'am_ET', path: '/am', fonts: 'ethiopic', site: true, siteOnly: true },
  { code: 'ti', name: 'Tigrinya', label: 'ትግርኛ', dir: 'ltr', locale: 'ti', google: 'ti', stripe: 'auto', og: 'ti_ET', path: '/ti', fonts: 'ethiopic', site: true, siteOnly: true },
].map(row));

// Font sets the websites ship files for (or, for Chinese, name the reader's
// faces for). A language of any other set is drawn whole in the reader's
// own faces, so a word never mixes two typefaces.
const SHIPPED_FONTS = Object.freeze(['latin', 'gurmukhi', 'cjk-sc', 'cjk-tc']);
export const ownFaces = (code) => { const l = LANG[code]; return Boolean(l) && !SHIPPED_FONTS.includes(l.fonts); };
// Scripts with capital letters: every other script drops upper case and
// letter-spacing in headings.
const CASED_FONTS = Object.freeze(['latin', 'latin-ext', 'cyrillic', 'greek', 'armenian']);
export const cased = (code) => { const l = LANG[code]; return !l || CASED_FONTS.includes(l.fonts); };

// English first, then the order the languages were asked for.
export const CODES = Object.freeze(LANGUAGES.map((l) => l.code));
export const LANG = Object.freeze(Object.fromEntries(LANGUAGES.map((l) => [l.code, l])));
export const DEFAULT_LANG = 'en';
// The languages the app itself, its emails and its texts can be written in.
export const APP_CODES = Object.freeze(LANGUAGES.filter((l) => !l.siteOnly).map((l) => l.code));
export const OTHER_LANGS = Object.freeze(CODES.filter((c) => c !== DEFAULT_LANG));
export const RTL_CODES = Object.freeze(LANGUAGES.filter((l) => l.dir === 'rtl').map((l) => l.code));

export const isLang = (code) => typeof code === 'string' && Object.hasOwn(LANG, code);
export const langOf = (code) => (isLang(code) ? LANG[code] : null);

// A code as a browser, a header or an old record may write it → the
// registry's code, or null. Case and '_' are forgiven; Intl's and Google's
// other names for a row are accepted (fil → tl, iw → he, zh-CN → zh-Hans).
const ALIASES = { fil: 'tl', iw: 'he', no: 'nb', nn: 'nb', in: 'id', ji: 'yi', 'fa-af': 'fa', prs: 'fa', 'zh-cn': 'zh-Hans', 'zh-sg': 'zh-Hans', 'zh-tw': 'zh-Hant', 'zh-hk': 'zh-Hant', 'zh-mo': 'zh-Hant' };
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
