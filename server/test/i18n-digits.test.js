// Digits typed on other keyboards (I18N.md §2.7): Arabic-Indic, Persian
// and Urdu, Devanagari and Gurmukhi digits become ASCII on input, so a
// phone typed in Punjabi is still a phone; ASCII input is unchanged; in a
// comma-decimal language "50,00" is fifty dollars, never five thousand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAsciiDigits, parseAmount, parseCount, decimalMark } from '../../shared/i18n/digits.js';
import { e164 } from '../ext/texting/rules.js';

test('native digits normalise; ASCII is unchanged', () => {
  assert.equal(toAsciiDigits('٢٥٠-٥٥٥-٠١٠١'), '250-555-0101', 'Arabic-Indic');
  assert.equal(toAsciiDigits('۲۵۰ ۵۵۵ ۰۱۰۱'), '250 555 0101', 'Extended (Urdu, Persian)');
  assert.equal(toAsciiDigits('२५०-५५५-०१०१'), '250-555-0101', 'Devanagari');
  assert.equal(toAsciiDigits('੨੫੦-੫੫੫-੦੧੦੧'), '250-555-0101', 'Gurmukhi');
  assert.equal(toAsciiDigits('２５０'), '250', 'full width');
  assert.equal(toAsciiDigits('૧૨'), '12', 'Gujarati');
  const ascii = 'Unit 12B, 250-555-0101 ext 2 · $1,234.50';
  assert.equal(toAsciiDigits(ascii), ascii);
  assert.equal(toAsciiDigits(null), '');
  assert.equal(e164(toAsciiDigits('੨੫੦-੫੫੫-੦੧੦੧')), '+12505550101', 'a phone typed in Gurmukhi digits is a phone');
  assert.equal(parseCount('١٢'), 12);
  assert.equal(parseCount('੧,੨੩੪'), 1234);
  assert.equal(parseCount('12a'), null);
  assert.equal(parseCount(''), null);
});

test("money input: the language's decimal mark", () => {
  assert.equal(decimalMark('fr'), ',');
  assert.equal(decimalMark('de'), ',');
  assert.equal(decimalMark('en'), '.');
  assert.equal(parseAmount('50,00', 'fr'), 5000, 'fifty dollars, not five thousand');
  assert.equal(parseAmount('50,5', 'de'), 5050);
  assert.equal(parseAmount('1.234,56', 'de'), 123456);
  assert.equal(parseAmount('1 234,56 $', 'fr'), 123456);
  assert.equal(parseAmount('1 234,56', 'fr'), 123456);
  assert.equal(parseAmount('1.234', 'de'), 123400, 'a group of three is thousands');
  assert.equal(parseAmount('25.50', 'fr'), 2550, 'a typed point with cents is still a decimal');
  assert.equal(parseAmount('٥٠٫٥٠', 'ar'), 5050, 'the Arabic decimal mark');
  assert.equal(parseAmount('੫੦.੦੦', 'pa'), 5000);
  assert.equal(parseAmount('50,00', 'es'), 5000, 'two digits after a comma are cents in any language');
  assert.equal(parseAmount('1,234.50', 'es'), 123450);
  assert.equal(parseAmount('-5', 'fr'), null);
  assert.equal(parseAmount('abc', 'fr'), null);
  assert.equal(parseAmount('1,2,3', 'fr'), null);
  assert.equal(parseAmount('', 'de'), null);
  // English is unchanged (dollarsToCents; i18n-english-snapshot.test.js).
  assert.equal(parseAmount('50,00', 'en'), 500000);
});
