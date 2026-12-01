// Digits typed on other keyboards (I18N.md §2.7). An Arabic, Urdu, Hindi
// or Punjabi keyboard types its own digits (٠-٩, ۰-۹, ०-९, ੦-੯); stripping
// "non-digits" would drop them and a phone would become invalid. Inputs
// for phones, units, house numbers, postal codes, money and counts go
// through toAsciiDigits first, on the phone and on the server. ASCII input
// comes out exactly as it went in.
import { MONEY_DATA } from './money.js';

// The first code point (zero) of each set of ten digits mapped to ASCII.
const ZEROS = [
  0x0660, // Arabic-Indic (arab)
  0x06f0, // Extended Arabic-Indic: Urdu, Persian (arabext)
  0x0966, // Devanagari (deva)
  0x09e6, // Bengali (beng)
  0x0a66, // Gurmukhi (guru)
  0x0ae6, // Gujarati (gujr)
  0xff10, // full width (a Japanese or Chinese keyboard)
];
const RANGE = new RegExp(`[${ZEROS.map((z) => `\\u${z.toString(16).padStart(4, '0')}-\\u${(z + 9).toString(16).padStart(4, '0')}`).join('')}]`, 'g');
const asciiOf = (ch) => {
  const cp = ch.codePointAt(0);
  const z = ZEROS.find((base) => cp >= base && cp <= base + 9);
  return String(cp - z);
};
export const toAsciiDigits = (s) => String(s ?? '').replace(RANGE, asciiOf);

// The Arabic decimal and thousands marks (٫ ٬) as typed with Arabic digits.
const ARABIC_MARKS = (s) => s.replace(/٫/g, '.').replace(/٬/g, ',');

// A count typed in any digits: "੧,੨੩੪" → 1234; null when it is not one.
export const parseCount = (text) => {
  const s = ARABIC_MARKS(toAsciiDigits(text)).replace(/[,\s  ]/g, '');
  return /^\d+$/.test(s) ? Number(s) : null;
};

export const decimalMark = (lang) => (MONEY_DATA[lang] || MONEY_DATA.en).decimal;

// English as web/src/api.js dollarsToCents has it, unchanged.
const englishCents = (str) => {
  const n = Number.parseFloat(String(str).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
};

// A money input → cents, or null. In another language: native digits
// become ASCII; a mark followed by one or two digits at the end is the
// decimal mark (so "50,00" is fifty dollars in any language, never five
// thousand); a mark followed by three digits groups thousands; spaces and
// "$" are ignored. Anything else is not an amount. English is unchanged.
export const parseAmount = (text, lang = 'en') => {
  if (lang === 'en') return englishCents(text);
  let s = ARABIC_MARKS(toAsciiDigits(text)).replace(/[$\s  ']/g, '');
  if (!s || s.startsWith('-')) return null;
  let cents = '';
  const tail = /[.,](\d{1,2})$/.exec(s);
  if (tail) { cents = tail[1].padEnd(2, '0'); s = s.slice(0, tail.index); }
  if (!/^\d{1,3}([.,]\d{3})*$/.test(s) && !/^\d+$/.test(s)) return null;
  const marks = new Set(s.replace(/\d/g, ''));
  if (marks.size > 1) return null;
  const whole = s.replace(/[.,]/g, '');
  return Number(whole) * 100 + Number(cents || 0);
};
