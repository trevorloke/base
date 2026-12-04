// Money in words, the same on the server and in the browser (I18N.md
// §2.3). shared/site/components/util.js says why: "Money (no Intl: the
// server and the browser must print it the same)". So every language but
// English is printed by one deterministic function from a frozen table.
//
//   fmtMoney(cents, { lang, decimals, negative, clamp })
//     decimals  'always' (2) | 'when-needed' (none for whole dollars)
//     negative  'after-symbol' ("$-1,234.50", the app's English today)
//     clamp     'zero': never below $0 (the website)
//
// English keeps each call site's code exactly as it is today (MONEY_STYLES):
// the app's and the receipts' toLocaleString('en-CA'), the website's
// hand-built groups, the forms' "no cents when whole". i18n-english-
// snapshot.test.js holds them to it byte for byte. CAD is always "$".
import { isLang } from './languages.js';

// Captured with scripts/money-data.mjs on Node 22 / ICU 78.3 (CLDR), and
// reviewed: Hindi and Punjabi group in lakhs (12,34,567) as CLDR has it,
// for each one's reviewer to confirm; Italian groups only from five digits.
export const MONEY_DATA = Object.freeze({
  en: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
  es: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
  de: { decimal: ',', group: '.', grouping: [3, 3], minGroup: 1, symbol: 'after', space: ' ' },
  ja: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
  pt: { decimal: ',', group: '.', grouping: [3, 3], minGroup: 1, symbol: 'before', space: ' ' },
  it: { decimal: ',', group: '.', grouping: [3, 3], minGroup: 2, symbol: 'after', space: ' ' },
  sw: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: ' ' },
  ar: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'after', space: ' ' },
  he: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'after', space: ' ' },
  fr: { decimal: ',', group: ' ', grouping: [3, 3], minGroup: 1, symbol: 'after', space: ' ' },
  pa: { decimal: '.', group: ',', grouping: [3, 2], minGroup: 1, symbol: 'before', space: '' },
  'zh-Hans': { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
  'zh-Hant': { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
  hi: { decimal: '.', group: ',', grouping: [3, 2], minGroup: 1, symbol: 'before', space: '' },
  tl: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
  ko: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
  ur: { decimal: '.', group: ',', grouping: [3, 3], minGroup: 1, symbol: 'before', space: '' },
});

// Today's English call sites, by name:
//   app      web/src/api.js fmtMoney: always cents, "$-1,234.50"
//   receipt  server/ext/receipts/core.js money: always cents
//   site     shared/site/components/util.js money: "$25", never below $0
//   form     server/ext/site/forms.js money: no cents when whole
export const MONEY_STYLES = Object.freeze({
  app: Object.freeze({ decimals: 'always', negative: 'after-symbol' }),
  receipt: Object.freeze({ decimals: 'always' }),
  site: Object.freeze({ decimals: 'when-needed', clamp: 'zero' }),
  form: Object.freeze({ decimals: 'when-needed' }),
});

const TWO = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
const thousands = (n) => String(Math.max(0, Math.round(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// English, each exactly as its call site has it.
const english = (cents, { decimals = 'always', clamp = null } = {}) => {
  if (clamp === 'zero') {
    const n = Math.max(0, Math.round(Number(cents) || 0));
    const c = n % 100;
    if (decimals === 'always') return `$${thousands(Math.floor(n / 100))}.${String(c).padStart(2, '0')}`;
    return `$${thousands(Math.floor(n / 100))}${c ? `.${String(c).padStart(2, '0')}` : ''}`;
  }
  if (decimals === 'when-needed') return `$${(cents / 100).toLocaleString('en-CA', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
  // 'always': the app's '$' + …, the receipt's `$${…}` (the same text).
  return `$${(Number(cents || 0) / 100).toLocaleString('en-CA', TWO)}`;
};

const group = (digits, { group: mark, grouping: [first, rest], minGroup }) => {
  if (digits.length < first + minGroup) return digits;
  const out = [digits.slice(-first)];
  let left = digits.slice(0, -first);
  while (left.length > rest) { out.unshift(left.slice(-rest)); left = left.slice(0, -rest); }
  if (left) out.unshift(left);
  return out.join(mark);
};

export function fmtMoney(cents, { lang = 'en', decimals = 'always', negative, clamp = null } = {}) {
  if (lang === 'en' || !isLang(lang)) return english(cents, { decimals, negative, clamp });
  const d = MONEY_DATA[lang];
  let n = Math.round(Number(cents));
  if (!Number.isFinite(n)) n = 0;
  if (clamp === 'zero') n = Math.max(0, n);
  const neg = n < 0;
  const abs = Math.abs(n);
  const whole = group(String(Math.floor(abs / 100)), d);
  const c = abs % 100;
  const num = decimals === 'when-needed' && !c ? whole : `${whole}${d.decimal}${String(c).padStart(2, '0')}`;
  const body = d.symbol === 'before' ? `$${d.space}${num}` : `${num}${d.space}$`;
  return neg ? `-${body}` : body;
}

// ── A sample's own currency (the demo's samples outside Canada) ──
// Only the demo names a currency (me.org.currency, lib/org.js orgOut): a
// client's server and staging are CAD, printed by english() above exactly
// as before. Amounts stay in hundredths of the currency everywhere (the
// wire, the database, the reports' "/ 100"), yen too; only what is shown
// differs. Printed in the app's English, with its own negative ("¥-30,000");
// so euros too are "€2,500.00", the symbol first as English writes it.
//   symbol    before the number, no space
//   decimals  how many are shown (yen: none, rounded to the whole yen)
//   grouping  [first, rest]: [3, 2] is lakhs and crores ("1,23,456.78")
export const CURRENCIES = Object.freeze({
  CAD: Object.freeze({ symbol: '$', decimals: 2, grouping: [3, 3] }),
  USD: Object.freeze({ symbol: '$', decimals: 2, grouping: [3, 3] }),
  GBP: Object.freeze({ symbol: '£', decimals: 2, grouping: [3, 3] }),
  EUR: Object.freeze({ symbol: '€', decimals: 2, grouping: [3, 3] }),
  JPY: Object.freeze({ symbol: '¥', decimals: 0, grouping: [3, 3] }),
  INR: Object.freeze({ symbol: '₹', decimals: 2, grouping: [3, 2] }),
  ZAR: Object.freeze({ symbol: 'R', decimals: 2, grouping: [3, 3] }),
});
export const currencyOf = (code) => (Object.hasOwn(CURRENCIES, String(code)) ? String(code) : 'CAD');

// cents: hundredths of the currency, as everywhere in the app.
export function fmtCurrency(cents, code = 'CAD', { decimals = 'always' } = {}) {
  const cur = currencyOf(code);
  if (cur === 'CAD') return english(cents, { decimals });
  const { symbol, decimals: shown, grouping } = CURRENCIES[cur];
  let n = Math.round(Number(cents));
  if (!Number.isFinite(n)) n = 0;
  const abs = Math.abs(n);
  const whole = group(String(shown ? Math.floor(abs / 100) : Math.round(abs / 100)), { group: ',', grouping, minGroup: 1 });
  const part = abs % 100;
  const num = shown && !(decimals === 'when-needed' && !part) ? `${whole}.${String(part).padStart(2, '0')}` : whole;
  return `${symbol}${n < 0 && (shown ? abs : Math.round(abs / 100)) ? '-' : ''}${num}`;
}
