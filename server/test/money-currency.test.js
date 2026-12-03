// Money in a sample's own currency (shared/i18n/money.js fmtCurrency), for
// the demo's samples outside Canada: yen shown with no decimals, rupees
// grouped in lakhs, rand. Amounts stay in hundredths everywhere (yen too),
// so the server's sums and reports are unchanged; only what is shown
// differs. CAD is the app's own "$" and is printed exactly as before. The
// app's fmtMoney and dollarsToCents (web/src/api.js) follow the sample's
// currency only once the server names one (me.org.currency, which only a
// demo sample carries).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fmtCurrency, currencyOf, CURRENCIES } from '../../shared/i18n/money.js';
import { fmtMoney, dollarsToCents, setMoneyCurrency, moneyCurrency } from '../../web/src/api.js';

afterEach(() => setMoneyCurrency(null));

test('yen: shown with no decimals, rounded to the whole yen', () => {
  assert.equal(fmtCurrency(0, 'JPY'), '¥0');
  assert.equal(fmtCurrency(500000, 'JPY'), '¥5,000');
  assert.equal(fmtCurrency(123456700, 'JPY'), '¥1,234,567');
  assert.equal(fmtCurrency(-3000000, 'JPY'), '¥-30,000', 'the app’s own negative: after the symbol');
  assert.equal(fmtCurrency(1260, 'JPY'), '¥13');
  assert.equal(fmtCurrency(-20, 'JPY'), '¥0', 'never ¥-0');
  assert.equal(fmtCurrency(null, 'JPY'), '¥0');
  assert.equal(fmtCurrency(500000, 'JPY', { decimals: 'when-needed' }), '¥5,000');
  assert.equal(currencyOf('JPY'), 'JPY');
});

test('rupees: two decimals, grouped in lakhs and crores', () => {
  assert.equal(fmtCurrency(50000, 'INR'), '₹500.00');
  assert.equal(fmtCurrency(12345678, 'INR'), '₹1,23,456.78');
  assert.equal(fmtCurrency(123456789012, 'INR'), '₹1,23,45,67,890.12');
  assert.equal(fmtCurrency(-250000, 'INR'), '₹-2,500.00');
  assert.equal(fmtCurrency(250000, 'INR', { decimals: 'when-needed' }), '₹2,500');
});

test('rand, and CAD exactly as the app has always printed it', () => {
  assert.equal(fmtCurrency(123456, 'ZAR'), 'R1,234.56');
  assert.equal(fmtCurrency(5, 'ZAR'), 'R0.05');
  for (const c of [0, 5, 2500, 123456, -123450, 99999999]) {
    assert.equal(fmtCurrency(c, 'CAD'), `$${(c / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  }
  assert.equal(fmtCurrency(123456, 'XXX'), fmtCurrency(123456, 'CAD'), 'an unknown code is CAD');
  assert.ok(Object.isFrozen(CURRENCIES));
});

test('dollars, pounds and euros: each its own symbol, never CAD’s by default', () => {
  assert.equal(fmtCurrency(250000, 'USD'), '$2,500.00');
  assert.equal(fmtCurrency(2500, 'GBP'), '£25.00');
  assert.equal(fmtCurrency(-123456, 'GBP'), '£-1,234.56');
  assert.equal(fmtCurrency(2500, 'EUR'), '€25.00');
  assert.equal(fmtCurrency(250000, 'EUR', { decimals: 'when-needed' }), '€2,500');
  for (const c of ['USD', 'GBP', 'EUR']) assert.equal(currencyOf(c), c);
  setMoneyCurrency('GBP');
  assert.equal(moneyCurrency(), 'GBP');
  assert.equal(fmtMoney(2500), '£25.00');
  assert.equal(dollarsToCents('£1,234.50'), 123450);
  setMoneyCurrency('EUR');
  assert.equal(fmtMoney(2500), '€25.00');
  assert.equal(dollarsToCents('€25'), 2500);
  assert.equal(dollarsToCents('25 €'), 2500);
  setMoneyCurrency('USD');
  assert.equal(fmtMoney(2500), '$25.00');
  assert.equal(dollarsToCents('$25'), 2500);
});

test('the app: CAD until the server names another, and back', () => {
  assert.equal(moneyCurrency(), 'CAD');
  assert.equal(fmtMoney(123450), '$1,234.50');
  assert.equal(dollarsToCents('$1,234.50'), 123450);
  setMoneyCurrency('JPY');
  assert.equal(fmtMoney(500000), '¥5,000');
  assert.equal(dollarsToCents('5,000'), 500000, 'yen typed, kept in hundredths as all money is');
  assert.equal(dollarsToCents('¥3000'), 300000);
  setMoneyCurrency('INR');
  assert.equal(fmtMoney(12345678), '₹1,23,456.78');
  assert.equal(dollarsToCents('₹1,23,456.78'), 12345678);
  setMoneyCurrency('ZAR');
  assert.equal(dollarsToCents('R250'), 25000);
  assert.equal(dollarsToCents('-5'), null);
  setMoneyCurrency('nonsense');
  assert.equal(moneyCurrency(), 'CAD');
  setMoneyCurrency(undefined);
  assert.equal(fmtMoney(-2500), '$-25.00');
});
