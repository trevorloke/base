// Dates, times, relative days, numbers, lists and money in a language
// (I18N.md §2.3).
//
// The rule: English keeps today's code paths; every other language goes
// through Intl. Phone browsers ship different ICU copies (U+202F before
// "AM", "a.m." against "AM", capitals), so English could not be promised
// identical if it moved to Intl. For English each function is the helper
// the screens use today:
//   date       shared/dayparts.js fmtIn, en-CA
//   time       the notices' hand-built clock: "6 a.m.", "6:30 p.m."
//              (shared/ics.js; web/src/pages/Voted.jsx), ":00" dropped
//   timeRange  "6:30 – 8:30 a.m.", "11 a.m. – 1 p.m." (shared/ics.js)
//   relativeDays "today", "in 12 days", "3 days ago"
//              (web/src/components/FilingWords.js daysLeft)
//   number     toLocaleString('en-CA')
// i18n-english-snapshot.test.js holds them to it.
//
// Other languages: Intl with the Gregorian calendar and Latin digits pinned
// (languages.js intlLocale); a time shows its minutes only when they are
// not :00, as English does. A runtime with no date names for a language
// (desktop Chromium prints "M11 20" for Punjabi) is found by what it
// prints, not by resolvedOptions(), and the month and weekday names come
// from the `date` catalogue area through t() instead.
import { fmtIn, onClock, wallClock, safeZone } from '../dayparts.js';
import { intlLocale, isLang } from './languages.js';
import { fmtMoney } from './money.js';

const pad = (n) => String(n).padStart(2, '0');
export const DATE_STYLES = Object.freeze({
  full: Object.freeze({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
  long: Object.freeze({ weekday: 'long', month: 'long', day: 'numeric' }),
  short: Object.freeze({ weekday: 'short', month: 'short', day: 'numeric' }),
  medium: Object.freeze({ month: 'short', day: 'numeric', year: 'numeric' }),
  monthDay: Object.freeze({ month: 'short', day: 'numeric' }),
});
const optsOf = ({ style, opts } = {}) => opts || DATE_STYLES[style] || DATE_STYLES.medium;

// YYYY-MM-DD of a moment on the clock of `tz`. en-CA on purpose: this is
// the trick that writes ISO days, never display formatting.
export const isoDayIn = (tz, when = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: safeZone(tz), year: 'numeric', month: '2-digit', day: '2-digit',
}).format(when instanceof Date ? when : new Date(when));

// ── Whether this runtime has date names for a language ──
const PROBE = Date.UTC(2026, 10, 20, 12);
const dataKnown = new Map();
export const hasDateData = (lang, intl = Intl) => {
  if (lang === 'en' || !isLang(lang)) return true;
  const k = intl === Intl ? lang : null;
  if (k && dataKnown.has(k)) return dataKnown.get(k);
  let ok = true;
  try {
    const opts = { month: 'long', day: 'numeric', timeZone: 'UTC' };
    const said = new intl.DateTimeFormat(intlLocale(lang), opts).format(PROBE);
    const root = new Intl.DateTimeFormat('und-u-ca-gregory-nu-latn', opts).format(PROBE);
    ok = !/^M\d/.test(said) && !/\bM\d/.test(said) && said !== root;
  } catch { ok = false; }
  if (k) dataKnown.set(k, ok);
  return ok;
};
export const _forgetDateData = () => dataKnown.clear();

const enClock = (hour, minute) => `${hour % 12 || 12}${minute ? `:${pad(minute)}` : ''}`;
const enHalf = (hour) => (hour < 12 ? 'a.m.' : 'p.m.');

export function makeFormat(lang = 'en', { t = null, intl = Intl } = {}) {
  const code = isLang(lang) ? lang : 'en';
  const en = code === 'en';
  const loc = intlLocale(code);
  const named = en || hasDateData(code, intl);

  // A date by Intl, with the catalogue's names where the runtime has none.
  const intlDate = (when, opts, tz) => {
    const [d, zone] = onClock(when, tz);
    const f = new intl.DateTimeFormat(loc, { ...opts, timeZone: zone });
    if (named || !t) return f.format(d);
    const w = wallClock(when, tz);
    const weekday = new Date(`${w.day}T12:00:00Z`).getUTCDay();
    const month = Number(w.day.slice(5, 7));
    return f.formatToParts(d).map((p) => {
      if (p.type === 'month' && /long|short|narrow/.test(opts.month || '')) return t(opts.month === 'long' ? `date.month.${month}` : `date.monthShort.${month}`);
      if (p.type === 'weekday') return t(opts.weekday === 'long' ? `date.weekday.${weekday}` : `date.weekdayShort.${weekday}`);
      return p.value;
    }).join('');
  };

  const date = (when, o = {}) => (en ? fmtIn(when, o.tz, optsOf(o)) : intlDate(when, optsOf(o), o.tz));
  // keep: write ":00" too ("8:00 p.m.", as web/src/pages/WhoVoted.jsx does).
  const timeOf = (hour, minute, tz, keep = false) => {
    if (en) return `${keep ? `${hour % 12 || 12}:${pad(minute)}` : enClock(hour, minute)} ${enHalf(hour)}`;
    const d = new Date(Date.UTC(2026, 0, 1, hour, minute));
    return new intl.DateTimeFormat(loc, { hour: 'numeric', ...(minute || keep ? { minute: '2-digit' } : {}), timeZone: 'UTC' }).format(d);
  };
  const time = (when, { tz } = {}) => {
    const { hour, minute } = wallClock(when, tz);
    return timeOf(hour, minute, tz);
  };
  // A campaign wall time ('20:00') → "8 p.m."; '' when it is not one.
  // { minutes: 'always' } keeps ":00" ("8:00 p.m.").
  const clock = (hm, { minutes } = {}) => {
    if (!/^\d{2}:\d{2}$/.test(hm || '')) return '';
    const [h, m] = hm.split(':').map(Number);
    return timeOf(h, m, undefined, minutes === 'always');
  };
  const timeRange = (start, end, { tz } = {}) => {
    if (!end) return time(start, { tz });
    const a = wallClock(start, tz); const b = wallClock(end, tz);
    if (en) {
      return enHalf(a.hour) === enHalf(b.hour)
        ? `${enClock(a.hour, a.minute)} – ${enClock(b.hour, b.minute)} ${enHalf(b.hour)}`
        : `${enClock(a.hour, a.minute)} ${enHalf(a.hour)} – ${enClock(b.hour, b.minute)} ${enHalf(b.hour)}`;
    }
    const opts = { hour: 'numeric', ...(a.minute || b.minute ? { minute: '2-digit' } : {}), timeZone: 'UTC' };
    const f = new intl.DateTimeFormat(loc, opts);
    const x = new Date(Date.UTC(2026, 0, 1, a.hour, a.minute)); const y = new Date(Date.UTC(2026, 0, 1, b.hour, b.minute));
    return typeof f.formatRange === 'function' ? f.formatRange(x, y) : `${f.format(x)} – ${f.format(y)}`;
  };
  const number = (n, opts) => (en && !opts ? Number(n).toLocaleString('en-CA') : new intl.NumberFormat(loc, opts).format(Number(n)));
  // Days from today: "today", "tomorrow", "in 12 days", "yesterday", "3 days ago".
  const relativeDays = (days) => {
    const n = Number(days);
    if (!Number.isFinite(n)) return '';
    if (en) {
      if (n === 0) return 'today';
      if (n === 1) return 'tomorrow';
      if (n === -1) return 'yesterday';
      return n > 0 ? `in ${n.toLocaleString('en-CA')} days` : `${Math.abs(n).toLocaleString('en-CA')} days ago`;
    }
    return new intl.RelativeTimeFormat(loc, { numeric: 'auto' }).format(n, 'day');
  };
  const list = (items, { type = 'conjunction' } = {}) => new intl.ListFormat(en ? 'en-CA' : loc, { type }).format(items.map(String));
  const money = (cents, opts = {}) => fmtMoney(cents, { ...opts, lang: code });
  return { lang: code, date, time, clock, timeRange, number, relativeDays, list, money };
}
