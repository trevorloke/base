// Each language's money pattern, captured from this Node's CLDR data (ICU)
// for the frozen table in shared/i18n/money.js (I18N.md §2.3). Money is
// never formatted with Intl at run time — the server and the browser have
// different ICU copies — so the table is captured once, reviewed, and
// checked in. Run again on a new ICU and compare:
//
//   node scripts/money-data.mjs
//
// Per language: decimal and group marks, grouping (primary, secondary),
// the fewest integer digits that are grouped at all, and where "$" goes
// (before or after) with the space between. Bidi marks are left out: the
// app and the websites isolate amounts in the markup, and money must read
// the same wherever it is printed. Hindi's lakh grouping (12,34,567) is
// CLDR's; its reviewer confirms it.
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from '../shared/i18n/languages.js';

const MARKS = /[‎‏؜]/g;
const parts = (locale, n) => new Intl.NumberFormat(`${locale}-u-nu-latn`, { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol' })
  .formatToParts(n).map((p) => ({ ...p, value: p.value.replace(MARKS, '') })).filter((p) => p.value !== '');

export const moneyData = () => Object.fromEntries(LANGUAGES.map((l) => {
  const big = parts(l.locale, 1234567.5);
  const four = parts(l.locale, 1234.5);
  const ints = big.filter((p) => p.type === 'integer').map((p) => p.value);
  const at = big.findIndex((p) => p.type === 'currency');
  const first = big.findIndex((p) => p.type === 'integer');
  const lit = (i) => (big[i]?.type === 'literal' ? big[i].value : '');
  const before = at < first;
  return [l.code, {
    decimal: big.find((p) => p.type === 'decimal').value,
    group: big.find((p) => p.type === 'group').value,
    grouping: [ints.at(-1).length, ints.length > 2 ? ints.at(-2).length : ints.at(-1).length],
    minGroup: four.some((p) => p.type === 'group') ? 1 : 2,
    symbol: before ? 'before' : 'after',
    space: before ? lit(at + 1) : lit(at - 1),
  }];
}));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(`// ICU ${process.versions.icu}`);
  for (const [code, d] of Object.entries(moneyData())) console.log(`  ${JSON.stringify(code)}: ${JSON.stringify(d).replace(/ /g, '\\u00a0')},`);
}
