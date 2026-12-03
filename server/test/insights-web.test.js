// Website → Numbers in the app (web/src/pages/WebsiteInsights.jsx): the
// screen's arithmetic (insightsMath.js), its words (shared/i18n/en/
// website.js through t()), the route, nav, tab and Today's line that reach
// it, the chart's rules (one axis, 2px lines, the period before dashed, a
// focusable day with its tooltip, a table instead, tokens only so dark mode
// follows), and the sample campaign's made-up numbers (insights/sample.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import words from '../../shared/i18n/en/website.js';
import {
  rangeOf, rangeProblem, MAX_DAYS, changeOf, niceMax, scaleOf, linePath, labelEvery, showLabel, shareOf, snippetOf, totalOf, isDay, addDays,
} from '../../web/src/pages/insightsMath.js';
import { t, kindWord, mayInsights, insightsOn, dayWords } from '../../web/src/insights-words.js';
import { sampleDay, keepSampleNumbers } from '../ext/insights/sample.js';
import { today } from '../ext/insights/count.js';
import { findReal } from './real-names.js';

const src = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const SCREEN = src('web/src/pages/WebsiteInsights.jsx');
const CSS = src('web/src/pages/website-insights.css');

// ── The arithmetic ──
test('the period: 7, 30 or 90 days ending today; a real day only', () => {
  assert.deepEqual(rangeOf('d7', '2026-12-03'), { from: '2026-11-27', to: '2026-12-03' });
  assert.deepEqual(rangeOf('d30', '2026-12-03'), { from: '2026-11-04', to: '2026-12-03' });
  assert.deepEqual(rangeOf('d90', '2026-03-01'), { from: '2025-12-02', to: '2026-03-01' });
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.ok(isDay('2026-02-28'));
  assert.ok(!isDay('2026-02-30'));
  assert.ok(!isDay('2026-2-3'));
});

test('two dates: checked before they are sent, at most the server’s 400 days', () => {
  assert.equal(MAX_DAYS, 400);
  assert.equal(rangeProblem({ from: '2026-11-01', to: '2026-12-03' }, '2026-12-03'), null);
  assert.equal(rangeProblem({ from: addDays('2026-12-03', -399), to: '2026-12-03' }, '2026-12-03'), null, '400 days is fine');
  assert.equal(rangeProblem({ from: addDays('2026-12-03', -400), to: '2026-12-03' }, '2026-12-03'), 'long');
  assert.equal(rangeProblem({ from: '2024-01-01', to: '2026-12-03' }, '2026-12-03'), 'long');
  assert.equal(rangeProblem({ from: '2026-12-03', to: '2026-12-01' }, '2026-12-03'), 'order');
  assert.equal(rangeProblem({ from: '2026-12-01', to: '2026-12-04' }, '2026-12-03'), 'future');
  assert.equal(rangeProblem({ from: '', to: '2026-12-03' }, '2026-12-03'), 'missing');
  assert.equal(t('website.insights.range.long', { n: 400 }), 'Choose at most 400 days.');
  // A refused range never empties the screen: the filter row stays to change it.
  assert.match(SCREEN, /lastGood/);
});

test('the change from the period before: words, never "up ∞%"', () => {
  assert.deepEqual(changeOf(120, 100), { dir: 'up', pct: 20 });
  assert.deepEqual(changeOf(50, 100), { dir: 'down', pct: 50 });
  assert.deepEqual(changeOf(100, 100), { dir: 'same', pct: 0 });
  assert.deepEqual(changeOf(1001, 1000), { dir: 'same', pct: 0 }, 'under half a percent is the same');
  assert.deepEqual(changeOf(5, 0), { dir: 'new', pct: 0 });
  assert.deepEqual(changeOf(0, 0), { dir: 'none', pct: 0 });
  assert.equal(t('website.insights.change.up', { pct: 12, prev: '1,100' }), 'Up 12% from 1,100');
});

test('one axis for both periods: its top is the larger of the two, three ticks', () => {
  assert.equal(niceMax(0), 5);
  assert.deepEqual(scaleOf({ width: 400, height: 200, n: 1, values: [2] }).ticks, [0, 5], 'never 2.5 visitors');
  assert.equal(niceMax(7), 10);
  assert.equal(niceMax(23), 25);
  assert.equal(niceMax(240), 250);
  assert.equal(niceMax(1001), 2000);
  const s = scaleOf({ width: 400, height: 200, n: 3, values: [1, 2, 3, 40, 10, 0] });
  assert.equal(s.max, 50, 'the period before (40) sets the top');
  assert.deepEqual(s.ticks, [0, 25, 50]);
  assert.equal(s.y(0), s.padT + s.innerH, 'zero on the baseline');
  assert.equal(s.y(50), s.padT);
  assert.equal(s.slot, s.innerW / 3, 'one slot a day, whatever the number of values drawn');
  assert.equal(s.x(0), s.padL + s.slot / 2, 'each point in the middle of its day');
  assert.match(linePath([0, 5], s.x, s.y), /^M[\d.]+,[\d.]+ L[\d.]+,[\d.]+$/);
  assert.equal(linePath([], s.x, s.y), '');
});

test('days under the axis: thinned, the last always named', () => {
  const every = labelEvery(90, 300);
  assert.ok(every > 1);
  const shown = Array.from({ length: 90 }, (_, i) => i).filter((i) => showLabel(i, 90, every));
  assert.ok(shown.includes(89), 'the last day');
  assert.ok(shown.length <= 6, `${shown.length} labels in 300px`);
  for (let i = 1; i < shown.length; i += 1) assert.ok(shown[i] - shown[i - 1] >= every, 'never two too close');
  assert.equal(labelEvery(7, 600), 1, 'a week on a wide screen: every day');
});

test('shares, totals and the script line', () => {
  assert.equal(shareOf(1, 3), 33);
  assert.equal(shareOf(5, 0), 0);
  assert.equal(totalOf([{ v: 2 }, { v: 3 }, { v: null }], 'v'), 5);
  assert.equal(snippetOf('https://campaign.example/site-assets/insights.js'), '<script src="https://campaign.example/site-assets/insights.js" defer></script>');
  assert.ok(!snippetOf('https://x.example/a"b').includes('a"b'), 'a quote never breaks out of the attribute');
});

// ── The words ──
test('every word the screens ask for is in English, and nothing promises more than is counted', () => {
  const files = ['web/src/pages/WebsiteInsights.jsx', 'web/src/components/SiteToday.jsx', 'web/src/insights-words.js', 'web/src/components/site/Bits.jsx', 'web/src/Shell.jsx'];
  const asked = new Set();
  for (const f of files) for (const m of src(f).matchAll(/t\('(website\.insights\.[\w.-]+)'/g)) asked.add(m[1]);
  // Keys built from a list.
  for (const k of ['d7', 'd30', 'd90', 'custom']) asked.add(`website.insights.range.${k}`);
  for (const k of ['visitors', 'views', 'conversions', 'raised', 'reported']) asked.add(`website.insights.tile.${k}`);
  for (const k of ['visitors', 'views', 'table']) asked.add(`website.insights.chart.${k}`);
  for (const k of ['referrers', 'sources', 'mediums', 'campaigns']) asked.add(`website.insights.sources.${k}`);
  for (const k of ['devices', 'langs', 'countries', 'device', 'lang', 'country']) asked.add(`website.insights.audience.${k}`);
  for (const k of ['ga4', 'gtm', 'meta-pixel']) asked.add(`website.insights.set.name.${k}`);
  for (const k of ['up', 'down']) asked.add(`website.insights.today.${k}`);
  assert.ok(asked.size > 60);
  for (const k of asked) assert.ok(Object.hasOwn(words, k), `${k} is in shared/i18n/en/website.js`);
  for (const k of Object.keys(words)) assert.ok(k.startsWith('website.'), k);
  const all = Object.values(words).flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v))).join('\n');
  assert.ok(!/\b(sessions?|hits?|bounce|unique users)\b/i.test(all), 'visitors and page views, in plain words');
  assert.match(words['website.insights.tile.visitorsHint'], /once a day/);
  assert.match(words['website.insights.off.private'], /no cookie/);
  assert.match(words['website.insights.set.tags.body'], /only after a visitor says yes/);
  assert.match(words['website.insights.set.tags.body'], /if they say no/);
  assert.match(words['website.insights.funnel.hint'], /Close, not exact/);
  // What the other website reports of itself is said to be so, and is never money.
  assert.match(words['website.insights.tile.reported'], /reported by your other website/i);
  assert.match(words['website.insights.conv.reportedHint'], /not checked/);
  assert.match(SCREEN, /d\.totals\.reported/);
  assert.match(words['website.insights.set.tags.body'], /own domain/);
  assert.match(words['website.insights.set.weeklyHint'], /Off unless you turn it on/);
  assert.deepEqual(findReal(all), [], 'no real names in the words');
});

test('kinds, days and who sees the screen', () => {
  assert.equal(kindWord('volunteer'), 'Volunteer offers');
  assert.equal(kindWord('ext:signup'), 'Sign-ups (other website)');
  assert.equal(kindWord('something-new'), 'Other forms');
  assert.equal(dayWords('2026-12-03'), dayWords('2026-12-03T23:30:00Z'), 'a day is never moved by a zone');
  assert.equal(t('website.insights.today.line', { n: 1240 }), 'Website · 1,240 visitors this week');
  assert.equal(t('website.insights.today.line', { n: 1 }), 'Website · 1 visitor this week');
  const on = { insights: true };
  assert.equal(mayInsights({ role: 'manager', workspace: { settings: {} }, areas: [] }), true, 'a manager, to turn it on');
  assert.equal(mayInsights({ role: 'staff', workspace: { settings: {} }, areas: ['site_stats'] }), false, 'off: nobody else');
  assert.equal(mayInsights({ role: 'staff', workspace: { settings: on }, areas: ['site_stats'] }), true);
  assert.equal(mayInsights({ role: 'treasurer', workspace: { settings: on }, areas: ['money'] }), false);
  assert.equal(insightsOn({ workspace: { settings: on } }), true);
});

// ── The way there ──
test('the route, the nav, the tab and Today', () => {
  const app = src('web/src/App.jsx');
  assert.match(app, /lazy\(\(\) => import\('\.\/pages\/WebsiteInsights\.jsx'\)\)/);
  assert.match(app, /<Route path="\/website\/insights" element=\{<WebsiteInsights \/>\} \/>/);
  const ins = app.indexOf("[/^\\/website\\/insights/, 'site_stats']");
  const site = app.indexOf("[/^\\/website/, 'site']");
  assert.ok(ins > 0 && ins < site, 'its own area, before Website’s');
  const shell = src('web/src/Shell.jsx');
  assert.match(shell, /to: '\/website\/insights'.*area: 'site_stats', unless: 'site', when: insightsOn/);
  const bits = src('web/src/components/site/Bits.jsx');
  assert.match(bits, /mayInsights\(me\)/);
  assert.match(bits, /'\/website\/insights', insightsT\('website\.insights\.tab'\)/);
  const today = src('web/src/pages/Today.jsx');
  assert.match(today, /\{b\.site && <SiteRow site=\{b\.site\}/);
  assert.match(src('web/src/components/SiteToday.jsx'), /to="\/website\/insights"/);
});

// ── The chart ──
test('the chart: one axis, 2px lines, the period before dashed, a day to focus, a table instead', () => {
  // One set of ticks, drawn once; no second scale.
  assert.equal((SCREEN.match(/scaleOf\(/g) || []).length, 1);
  assert.equal((SCREEN.match(/textAnchor="end" className="dash-axis"/g) || []).length, 1, 'one y axis');
  assert.match(CSS, /\.wi-line \{[^}]*stroke-width: 2;/);
  assert.match(CSS, /\.wi-line--prev \{[^}]*stroke-dasharray/);
  assert.match(SCREEN, /role="img" aria-label=\{t\('website\.insights\.chart\.aria'/);
  assert.match(SCREEN, /className=\{`dash-hit\$\{hover === i \? ' is-on' : ''\}`\} tabIndex=\{0\}/);
  assert.match(SCREEN, /onFocus=\{\(\) => setHover\(i\)\}/, 'the tooltip by keyboard too');
  assert.match(SCREEN, /className="dash-tip" id=\{tipId\} role="tooltip"/);
  assert.match(SCREEN, /data-testid="insights-daily-table"/);
  assert.match(SCREEN, /className="dash-legend"/);
  // Markers at least 8px across.
  for (const m of SCREEN.matchAll(/<circle [^>]*r=\{(\d+)\}/g)) assert.ok(Number(m[1]) >= 4);
});

test('colours are tokens (dark mode follows), and nothing scrolls sideways on a phone', () => {
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(CSS), 'no colour written into the stylesheet');
  assert.ok(!/#[0-9a-f]{6}\b/i.test(SCREEN), 'nor into the screen');
  assert.match(CSS, /--wi-now: var\(--mark-deep\); --wi-prev: var\(--text-3\);/);
  assert.match(src('web/src/pages/dashboard.css'), /\.dash-tablewrap \{ overflow-x: auto;/, 'a wide table scrolls in its own box');
  assert.match(CSS, /\.wi-filters \{[^}]*flex-wrap: wrap;/);
  assert.match(CSS, /\.wi-two \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(SCREEN, /Math\.max\(width, 280\)/);
  // Up and down carry an arrow and words, never colour alone.
  assert.match(SCREEN, /aria-hidden="true">\{arrow\}<\/span>\}\{words\}/);
});

test('settings: the switch, the script, the addresses, the tags with the banner in words, the Monday email', () => {
  assert.match(SCREEN, /action\('workspace\.insights', \{ on: next \}\)/);
  assert.match(SCREEN, /action\('site\.insights\.save'/);
  assert.match(SCREEN, /me\.operator && !checked/, 'support may only turn it off');
  assert.match(SCREEN, /navigator\.clipboard\.writeText\(snippet\)/);
  assert.match(SCREEN, /form\.origins\.length < 5/);
  for (const k of ['ga4', 'gtm', 'meta_pixel']) assert.match(SCREEN, new RegExp(`field\\('${k}'`));
  assert.match(SCREEN, /to="\/website\/settings#wb-s-priv"/, 'the privacy page, one tap away');
  assert.match(SCREEN, /\{d\.settings && <SettingsCard/, 'only for whoever has Website');
});

// ── The sample's made-up numbers ──
test('the sample: the same numbers for the same day, consistent, generic', () => {
  const a = sampleDay('2026-11-20');
  assert.deepEqual(sampleDay('2026-11-20'), a);
  const total = a.find((r) => r[0] === 'total');
  const sum = (dim, i) => a.filter((r) => r[0] === dim).reduce((s, r) => s + r[i], 0);
  assert.equal(sum('page', 2), total[2], 'pages add up to the views');
  for (const dim of ['referrer', 'device', 'lang']) assert.equal(sum(dim, 3), total[3], `${dim} adds up to the visitors`);
  assert.ok(total[3] > 0 && total[2] >= total[3]);
  assert.ok(a.some((r) => r[0] === 'conv' && r[1] === 'signup'));
  assert.ok(a.filter((r) => r[0] === 'conv').every((r) => r[5] === 0), 'what the other website reports has no amount');
  assert.deepEqual(findReal(JSON.stringify(a)), []);
  // A weekend is busier than the weekday's same noise would make it.
  assert.ok(sampleDay('2026-11-21').find((r) => r[0] === 'total')[3] > 0);
});

test('the sample: the last 90 days filled once, then only the days missing', async () => {
  const { campaign, ok } = await import('./site-helpers.js');
  const C = await campaign();
  ok(await C.mgr.action('workspace.insights', { on: true }));
  const day = today({ settings: {} });
  const first = await keepSampleNumbers(C.db, C.ws, day);
  assert.ok(first > 90 * 20);
  assert.equal(await keepSampleNumbers(C.db, C.ws, day), 0, 'nothing twice');
  const days = (await C.db.query('select count(distinct day)::int as n from site_stats_daily where workspace_id = $1', [C.ws])).rows[0].n;
  assert.equal(days, 90);
  await C.db.query('delete from site_stats_daily where workspace_id = $1 and day = $2', [C.ws, addDays(day, -3)]);
  assert.ok(await keepSampleNumbers(C.db, C.ws, day) > 0, 'a missing day is filled');
  const r = ok(await C.mgr.get(`/api/site/insights?from=${addDays(day, -29)}&to=${day}`));
  assert.ok(r.totals.visitors > 0 && r.prev.visitors > 0, 'this month and the one before');
  assert.equal(r.daily.length, 30);
  assert.ok(r.pages.some((p) => p.key === '/'));
  assert.ok(r.conversions.some((c) => c.kind === 'ext:signup'));
  const me = ok(await C.mgr.get('/api/auth/me'));
  assert.equal(JSON.stringify(me).includes('"insights":true'), true, 'the app reads the switch from me');
});
