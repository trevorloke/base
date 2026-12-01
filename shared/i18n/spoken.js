// Spoken languages (a person's Language field) → written languages (the
// registry, languages.js). Matching ignores case and the space around a
// value; anything else (Farsi, Vietnamese, Gujarati, Other, a typed name)
// maps to no written language, and its speakers read English.
//
// Mandarin → Simplified and Cantonese → Traditional are guesses: the
// person's own "Reads" choice (I18N.md §2.6) overrides them.
//
// Filipino and Tagalog are one language. Stored values stay as they are
// (campaigns store either); wherever a value is shown, both read
// "Filipino (Tagalog)". A display mapping only, never a rewrite.
export const SPOKEN = Object.freeze([
  { spoken: 'English', written: 'en', label: 'English' },
  { spoken: 'Spanish', written: 'es', label: 'Spanish' },
  { spoken: 'German', written: 'de', label: 'German' },
  { spoken: 'Japanese', written: 'ja', label: 'Japanese' },
  { spoken: 'Portuguese', written: 'pt', label: 'Portuguese' },
  { spoken: 'Italian', written: 'it', label: 'Italian' },
  { spoken: 'Swahili', written: 'sw', label: 'Swahili' },
  { spoken: 'Arabic', written: 'ar', label: 'Arabic' },
  { spoken: 'Hebrew', written: 'he', label: 'Hebrew' },
  { spoken: 'French', written: 'fr', label: 'French' },
  { spoken: 'Punjabi', written: 'pa', label: 'Punjabi' },
  { spoken: 'Mandarin', written: 'zh-Hans', label: 'Mandarin' },
  { spoken: 'Cantonese', written: 'zh-Hant', label: 'Cantonese' },
  { spoken: 'Hindi', written: 'hi', label: 'Hindi' },
  { spoken: 'Filipino', written: 'tl', label: 'Filipino (Tagalog)' },
  { spoken: 'Tagalog', written: 'tl', label: 'Filipino (Tagalog)' },
  { spoken: 'Korean', written: 'ko', label: 'Korean' },
  { spoken: 'Urdu', written: 'ur', label: 'Urdu' },
].map(Object.freeze));

const BY_KEY = new Map(SPOKEN.map((s) => [s.spoken.toLowerCase(), s]));
const find = (value) => (typeof value === 'string' ? BY_KEY.get(value.trim().toLowerCase()) : undefined);

// 'Punjabi' → 'pa'; null when the value maps to no written language.
export const writtenOf = (value) => find(value)?.written ?? null;
// How a stored value is shown: the table's label when it maps, else exactly as stored.
export const spokenLabel = (value) => (value == null ? '' : find(value)?.label ?? String(value));
// A voter's spoken-derived written language (door scripts, I18N.md §2.5):
// the first value, in the field's order, that maps to a written language
// other than English. One value or a list (Pick several).
export const voterWritten = (values) => {
  for (const v of Array.isArray(values) ? values : [values]) {
    const code = writtenOf(v);
    if (code && code !== 'en') return code;
  }
  return null;
};
