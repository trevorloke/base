// English stays byte-identical (I18N.md §1, §5.1): every English formatter
// output of shared/i18n against the helper it stands in for, as main has
// it. Where a helper is not exported, its line is copied here and the test
// checks the line is still in its file, so the copy cannot drift. Delete
// this once the migration is complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeFormat } from '../../shared/i18n/format.js';
import { fmtMoney, MONEY_STYLES } from '../../shared/i18n/money.js';
import { parseAmount } from '../../shared/i18n/digits.js';
import { makeT } from '../../shared/i18n/t.js';
import { fmtIn } from '../../shared/dayparts.js';
import { whenWords } from '../../shared/ics.js';
import { money as siteMoney } from '../../shared/site/components/util.js';
import { money as receiptMoney } from '../ext/receipts/core.js';
import { fmtMoney as appMoney, dollarsToCents } from '../../web/src/api.js';
import { daysLeft } from '../../web/src/components/FilingWords.js';
import en from '../../shared/i18n/en/date.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const hasLine = (file, line) => assert.ok(readFileSync(`${ROOT}/${file}`, 'utf8').includes(line), `${file} still has: ${line}`);

// server/ext/site/forms.js:127 (not exported)
const FORMS_LINE = "const money = (c) => `$${(c / 100).toLocaleString('en-CA', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;";
const formsMoney = (c) => `$${(c / 100).toLocaleString('en-CA', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
// web/src/pages/Voted.jsx:40 (not exported): "8 a.m.", ":00" dropped
const VOTED_LINE = "return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'a.m.' : 'p.m.'}`;";
const votedClock = (hm) => {
  if (!/^\d{2}:\d{2}$/.test(hm || '')) return '';
  const [h, m] = hm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'a.m.' : 'p.m.'}`;
};

// web/src/pages/WhoVoted.jsx:43 (not exported): "8:00 p.m.", ":00" kept
const WHOVOTED_LINE = "const hmWord = (hm) => { const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}`; };";
const whoVotedClock = (hm) => { const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}`; };
// …and its count: Number(n || 0), so a count not loaded yet is "0".
const WHOVOTED_NUM = "const num = (n) => Number(n || 0).toLocaleString('en-CA');";

const CENTS = [0, 1, 5, 99, 100, 101, 2500, 2550, 123450, 100000, 123456789, -1, -100, -123450, -2550, 12.5, 0.4, -0.5, null, undefined, NaN, '2500', '', 'abc', Infinity];
const show = (v) => (typeof v === 'string' ? JSON.stringify(v) : String(v));

test('money: each call site\'s English, byte for byte', () => {
  hasLine('server/ext/site/forms.js', FORMS_LINE);
  for (const c of CENTS) {
    assert.equal(fmtMoney(c, MONEY_STYLES.app), appMoney(c), `app ${show(c)}`);
    assert.equal(fmtMoney(c, MONEY_STYLES.receipt), receiptMoney(c), `receipt ${show(c)}`);
    assert.equal(fmtMoney(c, MONEY_STYLES.site), siteMoney(c), `site ${show(c)}`);
    assert.equal(fmtMoney(c, MONEY_STYLES.form), formsMoney(c), `form ${show(c)}`);
  }
  // The plain options the spec names give the same answers.
  assert.equal(fmtMoney(-123450, { decimals: 'always', negative: 'after-symbol' }), '$-1,234.50');
  assert.equal(fmtMoney(2500, { decimals: 'when-needed', clamp: 'zero' }), '$25');
  assert.equal(fmtMoney(-2500, { decimals: 'when-needed', clamp: 'zero' }), '$0');
});

test('parsing money: English is dollarsToCents, unchanged', () => {
  for (const s of ['25', '25.50', '$1,000', ' 1 000 ', '12abc', '-5', '', 'x', '0.005', '1,234.567', '50,00']) {
    assert.equal(parseAmount(s, 'en'), dollarsToCents(s), JSON.stringify(s));
  }
});

test('dates and times: English is fmtIn, the notices\' a.m./p.m. and the filing words', () => {
  hasLine('web/src/pages/Voted.jsx', VOTED_LINE);
  const f = makeFormat('en', { t: makeT('en', { english: en }) });
  const TZ = 'America/Vancouver';
  const moments = ['2026-11-20T20:00:00Z', '2026-11-20T21:30:00Z', '2026-03-08T09:59:00Z', '2026-03-08T10:00:00Z', '2026-07-01T06:05:00Z', '2027-01-01T08:00:00Z'];
  for (const w of moments) {
    for (const opts of [{ weekday: 'long', month: 'long', day: 'numeric' }, { month: 'short', day: 'numeric', year: 'numeric' }, { hour: 'numeric', minute: '2-digit' }]) {
      assert.equal(f.date(w, { tz: TZ, opts }), fmtIn(w, TZ, opts), `${w} ${JSON.stringify(opts)}`);
    }
  }
  // A shift's words (shared/ics.js whenWords): the day, then the span. A
  // shift past midnight names both days, which whenWords does itself.
  let spans = 0;
  for (let i = 0; i < moments.length - 1; i++) {
    const [a, b] = [moments[i], new Date(new Date(moments[i]).getTime() + 90 * 60e3).toISOString()];
    if (f.date(a, { tz: TZ, style: 'long' }) !== f.date(b, { tz: TZ, style: 'long' })) continue;
    assert.equal(`${f.date(a, { tz: TZ, style: 'long' })}, ${f.timeRange(a, b, { tz: TZ })}`, whenWords(a, b, TZ), a);
    assert.equal(`${f.date(a, { tz: TZ, style: 'long' })}, ${f.time(a, { tz: TZ })}`, whenWords(a, null, TZ), a);
    spans++;
  }
  assert.ok(spans >= 4, `${spans} spans compared`);
  for (let h = 0; h < 24; h++) for (const m of [0, 5, 30]) {
    const hm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    assert.equal(f.clock(hm), votedClock(hm), hm);
    assert.equal(f.clock(hm, { minutes: 'always' }), whoVotedClock(hm), `WhoVoted ${hm}`);
  }
  hasLine('web/src/pages/WhoVoted.jsx', WHOVOTED_LINE);
  hasLine('web/src/pages/WhoVoted.jsx', WHOVOTED_NUM);
  // WhoVoted's count keeps its own `|| 0` when it moves: f.number(n || 0).
  for (const n of [0, 1, 1234, undefined, null, '']) assert.equal(f.number(n || 0), Number(n || 0).toLocaleString('en-CA'), String(n));
  for (let n = -40; n <= 40; n++) assert.equal(f.relativeDays(n), daysLeft(n), String(n));
  for (const n of [1234, -1234, 'x', null]) assert.equal(f.relativeDays(n), daysLeft(n), String(n));
  for (const n of [0, 1, 1234, 1234.5, -9876543.21]) assert.equal(f.number(n), n.toLocaleString('en-CA'));
});
