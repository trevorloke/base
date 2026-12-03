// Website → Numbers (WebsiteInsights.jsx): the arithmetic the screen does,
// apart from React so it can be tested on its own
// (server/test/insights-web.test.js).
//
//   rangeOf(preset, today)       { from, to } of 'd7' · 'd30' · 'd90'
//   rangeProblem(r, today)       why two dates can't be shown, before they
//                                are sent: 'missing' · 'order' · 'future' ·
//                                'long' (past MAX_DAYS, the server's limit),
//                                or null
//   changeOf(now, prev)          { dir: 'up'|'down'|'same'|'new'|'none', pct }
//   niceMax(n)                   the axis top: 5, 10, 20, 25, 50, 100, …
//   scaleOf({ …, n, values })    the chart's geometry for n days and every
//                                value drawn: x(i), y(v), ticks
//   linePath(values, x, y)       an SVG path through the points
//   labelEvery(n, innerW)        how often a day is named under the axis
//   shareOf(n, total)            a whole percent, 0 when there is no total
//   snippetOf(script)            the line a website hosted elsewhere pastes
export const addDays = (day, n) => {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
export const PRESETS = { d7: 7, d30: 30, d90: 90 };
export const rangeOf = (preset, today) => {
  const n = PRESETS[preset] || 7;
  return { from: addDays(today, -(n - 1)), to: today };
};
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && addDays(s, 0) === s;
// The longest range the server shows (server/ext/insights/read.js MAX_DAYS).
export const MAX_DAYS = 400;
export const rangeProblem = (r, today) => {
  if (!r || !isDay(r.from) || !isDay(r.to)) return 'missing';
  if (r.from > r.to) return 'order';
  if (today && r.to > today) return 'future';
  if (addDays(r.from, MAX_DAYS - 1) < r.to) return 'long';
  return null;
};

// The change from the period before, as a whole percent. Nothing before
// and something now is "new" (never "up ∞%"); nothing either time is "none".
export const changeOf = (now, prev) => {
  const a = Number(now) || 0;
  const b = Number(prev) || 0;
  if (!a && !b) return { dir: 'none', pct: 0 };
  if (!b) return { dir: 'new', pct: 0 };
  const pct = Math.round((Math.abs(a - b) / b) * 100);
  if (pct === 0) return { dir: 'same', pct: 0 };
  return { dir: a > b ? 'up' : 'down', pct };
};

export const niceMax = (n) => {
  if (!(n > 5)) return 5;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= n) return m * p;
  return 10 * p;
};

// One y axis for both lines: the top is the larger of the two periods
// (values holds both).
export const scaleOf = ({ width, height, padL = 36, padR = 12, padT = 12, padB = 26, n, values }) => {
  const max = niceMax(Math.max(0, ...values.filter((v) => Number.isFinite(v))));
  const innerW = Math.max(1, width - padL - padR);
  const innerH = Math.max(1, height - padT - padB);
  // Points sit in the middle of each day's slot, so the hover area is the day.
  const slot = innerW / Math.max(1, n);
  return {
    max, innerW, innerH, slot, padL, padR, padT, padB,
    x: (i) => padL + slot * i + slot / 2,
    y: (v) => padT + innerH - (Math.max(0, v) / max) * innerH,
    // No half-visitor on the axis: the middle tick only when it is whole.
    ticks: Number.isInteger(max / 2) ? [0, max / 2, max] : [0, max],
  };
};

export const linePath = (values, x, y) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');

// Days named under the axis: about one per 64 px; the last always (the
// caller names it and lets the one too close before it go).
export const labelEvery = (n, innerW) => Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 64))));
export const showLabel = (i, n, every) => i === n - 1 || (i % every === 0 && n - 1 - i >= every);

export const shareOf = (n, total) => (total > 0 ? Math.round((Number(n) / total) * 100) : 0);

// The script tag for a website hosted elsewhere (public.js serves it).
export const snippetOf = (script) => ['<script', `src="${String(script).replace(/"/g, '&quot;')}"`, 'defer></script>'].join(' ');

// A list row's key in words is the caller's; the "Other" row has key null.
export const totalOf = (rows, by) => (rows || []).reduce((s, r) => s + (Number(r[by]) || 0), 0);
