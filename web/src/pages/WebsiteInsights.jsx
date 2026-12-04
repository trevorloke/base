// Website → Numbers (/website/insights): what the campaign's websites got
// once they were online (server/ext/insights, GET /api/site/insights).
//
//   Off (a new campaign): what it is, in plain words, and for a manager the
//   switch. Nobody else sees the screen until it is on.
//   On: one filter row (the period: 7, 30 or 90 days or two dates; the
//   website, when there is more than one), then the tiles (visitors, page
//   views, forms sent, given online with Donations' area; what a website
//   hosted elsewhere reports, apart and said so), each against the
//   period of the same length just before, in words and an arrow, never by
//   colour alone; the daily chart (one axis; this period a solid 2px line,
//   the period before dashed; a focusable day under the pointer with its
//   tooltip; a table instead); top pages; where visitors came from; what
//   people sent and from which source; the funnel per form; devices and
//   languages. Then Settings for whoever has Website (managers by default):
//   the switch, the script for a website hosted elsewhere and the
//   addresses it may count from, the campaign's own Google and Meta ids
//   (loaded only after a visitor says yes on the banner), the Monday email.
// The site_stats area (managers and staff by default; App.jsx guards the
// route, the server refuses everyone else).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import { WebsiteTabs } from '../components/site/Bits.jsx';
import { t, fmt, dayWords, kindWord } from '../insights-words.js';
import {
  rangeOf, rangeProblem, MAX_DAYS, changeOf, scaleOf, linePath, labelEvery, showLabel, shareOf, snippetOf, totalOf,
} from './insightsMath.js';
import './shifts.css';
import '../editor.css';
import './website.css';
import './dashboard.css';
import './website-insights.css';

const num = (n) => fmt.number(Number(n) || 0);
const money = (c) => fmt.money(Number(c) || 0);

function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => setW(el.getBoundingClientRect().width);
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export default function WebsiteInsights() {
  const { me } = useOutletContext() || {};
  const [preset, setPreset] = useState('d7');
  const [custom, setCustom] = useState(null); // { from, to } once shown
  const [site, setSite] = useState('all');
  const [range, setRange] = useState(null); // null: the server's default (last 7 days)
  const qs = new URLSearchParams({ ...(range ? { from: range.from, to: range.to } : {}), site }).toString();
  const q = useQuery({
    queryKey: ['site-insights', qs],
    queryFn: () => apiGet(`/site/insights?${qs}`),
    placeholderData: keepPreviousData,
    retry: false,
  });
  // A range the server refuses keeps the last answer on screen, with the
  // filter row, so the dates can be changed (never an empty page).
  const lastGood = useRef(null);
  if (q.data) lastGood.current = q.data;
  const d = q.data ?? lastGood.current;
  const failed = q.isError && !noSignal(q);
  const today = d?.today;
  const pick = (p) => {
    setPreset(p);
    if (p === 'custom') { setCustom((c) => c || (d?.range ? { from: d.range.from, to: d.range.to } : null)); return; }
    if (today) setRange(rangeOf(p, today));
  };

  return (
    <div className="wb-page wi-page">
      <div className="ops-head"><h1>{t('website.insights.title')}</h1></div>
      <WebsiteTabs />
      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.insights.loading')}</p>}
      {failed && (
        <p className="error" role="alert" data-testid="insights-error">{q.error.message} <button type="button" className="btn btn-quiet" onClick={() => q.refetch()}>{t('website.insights.retry')}</button></p>
      )}
      {d && d.on === false && <OffCard me={me} manager={d.manager} />}
      {d && d.on && (
        <div className={q.isPlaceholderData || failed ? 'dash-stale' : undefined} aria-busy={q.isFetching ? 'true' : undefined}>
          <Filters d={d} preset={preset} onPreset={pick} custom={preset === 'custom' ? custom : null} setCustom={setCustom}
            onCustom={(r) => setRange(r)} site={site} onSite={setSite} />
          <Tiles d={d} />
          <Daily d={d} />
          <div className="wi-two">
            <TopPages d={d} />
            <Sources d={d} />
          </div>
          <Conversions d={d} />
          <Funnel d={d} />
          <Audience d={d} />
          {d.settings && <SettingsCard me={me} s={d.settings} />}
        </div>
      )}
    </div>
  );
}

// ── Off ──
function OffCard({ me, manager }) {
  return (
    <section className="card wi-off" aria-labelledby="wi-off-h" data-testid="insights-off">
      <h2 id="wi-off-h" className="wi-h2">{t('website.insights.off.title')}</h2>
      <p>{t('website.insights.off.body')}</p>
      <p className="muted">{t('website.insights.off.private')}</p>
      {manager ? <Switch me={me} on={false} /> : <p className="muted">{t('website.insights.off.ask')}</p>}
    </section>
  );
}

function Switch({ me, on }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [want, setWant] = useState(null);
  const [error, setError] = useState(null);
  const hintId = useId();
  if (me?.role !== 'manager') return null;
  const checked = want ?? on;
  // base.win support: the switch only goes off.
  if (me.operator && !checked) return <p className="muted op-hint">{t('website.insights.switch.operator')}</p>;
  const toggle = async (next) => {
    setBusy(true); setError(null); setWant(next);
    try {
      await action('workspace.insights', { on: next });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['me'] }),
        queryClient.invalidateQueries({ queryKey: ['site-insights'] }),
        queryClient.invalidateQueries({ queryKey: ['brief'] }),
      ]);
    } catch (e) { setError(e.message); } finally { setWant(null); setBusy(false); }
  };
  return (
    <div className="wi-switch" data-testid="insights-switch">
      <label className="ot-check wi-check">
        <input type="checkbox" checked={checked} disabled={busy} aria-describedby={hintId} onChange={(e) => toggle(e.target.checked)} />
        <span>{t('website.insights.switch.label')}</span>
      </label>
      <p id={hintId} className="muted op-hint">{t('website.insights.switch.hint')}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

// ── The filter row: one for the whole screen ──
const PRESET_KEYS = ['d7', 'd30', 'd90', 'custom'];
function Filters({ d, preset, onPreset, custom, setCustom, onCustom, site, onSite }) {
  const fromId = useId();
  const toId = useId();
  const siteId = useId();
  const r = d.range;
  const sites = d.sites || [];
  const whyId = useId();
  // Checked here first, the server's 400 days too: Show waits, and says why.
  const problem = custom ? rangeProblem(custom, d.today) : 'missing';
  const ok = !problem;
  const why = problem === 'long' ? t('website.insights.range.long', { n: MAX_DAYS })
    : problem === 'order' ? t('website.insights.range.order')
      : problem === 'future' ? t('website.insights.range.future') : null;
  const siteName = (s) => (s.key === 'main' ? t('website.insights.site.main')
    : s.key === 'ext' ? t('website.insights.site.ext', { host: String(s.origins?.[0] || '').replace(/^https?:\/\//, '') })
      : s.name);
  return (
    <div className="wi-filters">
      <div className="dash-periods wi-periods" role="group" aria-label={t('website.insights.range.label')}>
        {PRESET_KEYS.map((k) => (
          <button key={k} type="button" aria-pressed={preset === k} onClick={() => onPreset(k)}>{t(`website.insights.range.${k}`)}</button>
        ))}
      </div>
      {sites.length > 1 && (
        <div className="wi-site">
          <label htmlFor={siteId} className="wi-label">{t('website.insights.site.label')}</label>
          <select id={siteId} className="input" value={site} onChange={(e) => onSite(e.target.value)}>
            <option value="all">{t('website.insights.site.all')}</option>
            {sites.map((s) => <option key={s.key} value={s.key}>{siteName(s)}</option>)}
          </select>
        </div>
      )}
      {custom && (
        <form className="wi-custom" onSubmit={(e) => { e.preventDefault(); if (ok) onCustom({ from: custom.from, to: custom.to }); }}>
          <span className="wi-field">
            <label htmlFor={fromId} className="wi-label">{t('website.insights.range.from')}</label>
            <input id={fromId} type="date" className="input" value={custom.from} max={d.today} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
          </span>
          <span className="wi-field">
            <label htmlFor={toId} className="wi-label">{t('website.insights.range.to')}</label>
            <input id={toId} type="date" className="input" value={custom.to} max={d.today} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </span>
          <button type="submit" className="btn" disabled={!ok} aria-describedby={why ? whyId : undefined}>{t('website.insights.range.apply')}</button>
          {why && <p id={whyId} className="error wi-why" role="status" data-testid="insights-range-why">{why}</p>}
        </form>
      )}
      <p className="wi-compare muted">
        {dayWords(r.from, 'medium')} – {dayWords(r.to, 'medium')}{' · '}
        {t('website.insights.range.compare', { from: dayWords(r.prev_from, 'monthDay'), to: dayWords(r.prev_to, 'monthDay') })}
      </p>
    </div>
  );
}

// ── The tiles ──
function Change({ now, prev, format = num }) {
  const c = changeOf(now, prev);
  const words = c.dir === 'up' ? t('website.insights.change.up', { pct: c.pct, prev: format(prev) })
    : c.dir === 'down' ? t('website.insights.change.down', { pct: c.pct, prev: format(prev) })
      : c.dir === 'same' ? t('website.insights.change.same', { prev: format(prev) })
        : c.dir === 'new' ? t('website.insights.change.new') : t('website.insights.change.none');
  const arrow = c.dir === 'up' ? '↑' : c.dir === 'down' ? '↓' : c.dir === 'same' ? '→' : '';
  return (
    <span className="wi-change" data-dir={c.dir}>
      {arrow && <span className="wi-change__arrow" aria-hidden="true">{arrow}</span>}{words}
    </span>
  );
}

function Tiles({ d }) {
  const tiles = [
    { key: 'visitors', n: d.totals.visitors, p: d.prev.visitors, hint: t('website.insights.tile.visitorsHint') },
    { key: 'views', n: d.totals.views, p: d.prev.views },
    { key: 'conversions', n: d.totals.conversions, p: d.prev.conversions },
    ...(d.money ? [{ key: 'raised', n: d.totals.raised_cents, p: d.prev.raised_cents, format: money }] : []),
    // What a website hosted elsewhere says of itself: apart, never money.
    ...(d.totals.reported || d.prev.reported ? [{ key: 'reported', n: d.totals.reported, p: d.prev.reported, hint: t('website.insights.conv.reportedHint') }] : []),
  ];
  return (
    <div className="dash-figs wi-tiles" role="list">
      {tiles.map((x) => (
        <div className="dash-fig" role="listitem" key={x.key} data-tile={x.key}>
          <span className="dash-fig__n">{(x.format || num)(x.n)}</span>
          <span className="dash-fig__label" title={x.hint}>{t(`website.insights.tile.${x.key}`)}</span>
          <span className="wi-fig__sub"><Change now={x.n} prev={x.p} format={x.format} /></span>
        </div>
      ))}
    </div>
  );
}

// ── The chart ──
function Daily({ d }) {
  const [what, setWhat] = useState('visitors'); // visitors · views · table
  const [hover, setHover] = useState(null);
  const boxRef = useRef(null);
  const width = useWidth(boxRef);
  const tipId = useId();
  const hId = useId();
  const days = d.daily || [];
  const key = what === 'views' ? 'views' : 'visitors';
  const now = days.map((r) => r[key]);
  const prev = days.map((r) => r[`prev_${key}`]);
  const W = Math.max(width, 280);
  const H = 200;
  const s = scaleOf({ width: W, height: H, n: days.length, values: [...now, ...prev] });
  const every = labelEvery(days.length, s.innerW);
  const empty = !totalOf(days, 'views') && !totalOf(days, 'prev_views');
  const label = t(`website.insights.chart.${key}`);
  return (
    <section className="dash-sec" aria-labelledby={hId}>
      <header className="dash-sec__head">
        <h2 className="dash-sec__h" id={hId}>{t('website.insights.chart.title')}</h2>
        <div className="dash-seg" role="group" aria-label={t('website.insights.chart.show')}>
          {['visitors', 'views', 'table'].map((k) => (
            <button key={k} type="button" className={`dash-seg__b${what === k ? ' is-on' : ''}`} aria-pressed={what === k} onClick={() => setWhat(k)}>
              {t(`website.insights.chart.${k}`)}
            </button>
          ))}
        </div>
      </header>
      {what !== 'table' && (
        <ul className="dash-legend" aria-label={label}>
          <li className="dash-legend__i"><span className="wi-key wi-key--now" aria-hidden="true" />{t('website.insights.chart.now')} <span className="mono muted">{num(totalOf(now.map((v) => ({ v })), 'v'))}</span></li>
          <li className="dash-legend__i"><span className="wi-key wi-key--prev" aria-hidden="true" />{t('website.insights.chart.prev')} <span className="mono muted">{num(totalOf(prev.map((v) => ({ v })), 'v'))}</span></li>
        </ul>
      )}
      {what === 'table' ? (
        <div className="dash-tablewrap">
          <table className="dash-table" data-testid="insights-daily-table">
            <thead><tr>
              <th scope="col">{t('website.insights.chart.day')}</th>
              <th scope="col">{t('website.insights.chart.visitors')}</th>
              <th scope="col">{t('website.insights.chart.views')}</th>
              <th scope="col">{t('website.insights.chart.sent')}</th>
              <th scope="col">{t('website.insights.chart.dayBefore')}</th>
              <th scope="col">{t('website.insights.chart.visitors')}</th>
              <th scope="col">{t('website.insights.chart.views')}</th>
            </tr></thead>
            <tbody>
              {days.map((r) => (
                <tr key={r.day}>
                  <th scope="row">{dayWords(r.day, 'short')}</th>
                  <td className="mono">{num(r.visitors)}</td><td className="mono">{num(r.views)}</td><td className="mono">{num(r.conversions)}</td>
                  <td>{dayWords(r.prev_day, 'short')}</td><td className="mono">{num(r.prev_visitors)}</td><td className="mono">{num(r.prev_views)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="dash-chart wi-chart" ref={boxRef}>
          {empty && <p className="wi-empty">{t('website.insights.chart.empty')}</p>}
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('website.insights.chart.aria', { what: label })} data-testid="insights-chart">
            {s.ticks.map((v) => (
              <g key={v}>
                <line x1={s.padL} x2={W - s.padR} y1={s.y(v)} y2={s.y(v)} className={v === 0 ? 'dash-base' : 'dash-grid'} />
                <text x={s.padL - 6} y={s.y(v) + 4} textAnchor="end" className="dash-axis">{num(v)}</text>
              </g>
            ))}
            {days.map((r, i) => (showLabel(i, days.length, every)
              ? <text key={r.day} x={s.x(i)} y={H - 6} textAnchor={i === days.length - 1 && days.length > 1 ? 'end' : 'middle'} className="dash-axis">{dayWords(r.day)}</text>
              : null))}
            <path d={linePath(prev, s.x, s.y)} className="wi-line wi-line--prev" />
            <path d={linePath(now, s.x, s.y)} className="wi-line wi-line--now" />
            {/* The latest value, named at the line's end. */}
            {days.length > 0 && <circle cx={s.x(days.length - 1)} cy={s.y(now[now.length - 1])} r={4} className="wi-dot wi-dot--now" />}
            {hover !== null && days[hover] && (
              <g aria-hidden="true">
                <line x1={s.x(hover)} x2={s.x(hover)} y1={s.padT} y2={s.padT + s.innerH} className="wi-cross" />
                <circle cx={s.x(hover)} cy={s.y(prev[hover])} r={4} className="wi-dot wi-dot--prev" />
                <circle cx={s.x(hover)} cy={s.y(now[hover])} r={4} className="wi-dot wi-dot--now" />
              </g>
            )}
            {days.map((r, i) => (
              <rect key={r.day} x={s.padL + i * s.slot} y={s.padT} width={s.slot} height={s.innerH}
                className={`dash-hit${hover === i ? ' is-on' : ''}`} tabIndex={0}
                aria-label={`${dayWords(r.day, 'long')}: ${label} ${num(now[i])}`}
                aria-describedby={hover === i ? tipId : undefined}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
            ))}
          </svg>
          {hover !== null && days[hover] && (
            <div className="dash-tip" id={tipId} role="tooltip" style={{ left: Math.min(Math.max(s.x(hover), 100), W - 100) }}>
              <strong>{dayWords(days[hover].day, 'long')}</strong>
              <span><span className="wi-key wi-key--now" aria-hidden="true" />{t('website.insights.chart.tipNow')} <span className="mono">{num(now[hover])}</span></span>
              <span><span className="wi-key wi-key--prev" aria-hidden="true" />{t('website.insights.chart.tipPrev', { day: dayWords(days[hover].prev_day) })} <span className="mono">{num(prev[hover])}</span></span>
              <Change now={now[hover]} prev={prev[hover]} />
              {days[hover].conversions > 0 && <span>{t('website.insights.chart.sent')} <span className="mono">{num(days[hover].conversions)}</span></span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── A small table of one list (top-N plus "Other") ──
function ListTable({ rows, nameOf, nameHead, cols, testid }) {
  if (!rows?.length) return <p className="muted wi-none">{t('website.insights.empty')}</p>;
  const by = cols[0].key;
  const total = totalOf(rows, by);
  return (
    <div className="dash-tablewrap">
      <table className="dash-table wi-table" data-testid={testid}>
        <thead><tr>
          <th scope="col">{nameHead}</th>
          {cols.map((c) => <th scope="col" key={c.key}>{c.label}</th>)}
          <th scope="col">{t('website.insights.col.share')}</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key ?? '\u0000other'}>
              <th scope="row" className="wi-name">{r.key === null ? t('website.insights.other', { n: r.other }) : nameOf(r.key)}</th>
              {cols.map((c) => <td key={c.key} className="mono">{(c.format || num)(r[c.key])}</td>)}
              <td className="wi-sharecell">
                <span className="wi-share" aria-hidden="true"><span style={{ width: `${shareOf(r[by], total)}%` }} /></span>
                <span className="mono">{shareOf(r[by], total)}%</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const pageName = (k) => (k === '/' ? t('website.insights.home') : k);
function TopPages({ d }) {
  const hId = useId();
  return (
    <section className="dash-sec" aria-labelledby={hId}>
      <h2 className="dash-sec__h wi-sec-h" id={hId}>{t('website.insights.pages.title')}</h2>
      <ListTable rows={d.pages} nameOf={pageName} nameHead={t('website.insights.pages.page')} testid="insights-pages"
        cols={[{ key: 'views', label: t('website.insights.col.views') }, { key: 'visitors', label: t('website.insights.col.visitors') }]} />
    </section>
  );
}

const SOURCE_TABS = ['referrers', 'sources', 'mediums', 'campaigns'];
function Sources({ d }) {
  const [tab, setTab] = useState('referrers');
  const hId = useId();
  const nameOf = tab === 'referrers' ? (k) => k || t('website.insights.sources.direct') : (k) => k;
  return (
    <section className="dash-sec" aria-labelledby={hId}>
      <header className="dash-sec__head">
        <h2 className="dash-sec__h" id={hId}>{t('website.insights.sources.title')}</h2>
      </header>
      <div className="dash-seg wi-seg" role="group" aria-labelledby={hId}>
        {SOURCE_TABS.map((k) => (
          <button key={k} type="button" className={`dash-seg__b${tab === k ? ' is-on' : ''}`} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {t(`website.insights.sources.${k}`)}
          </button>
        ))}
      </div>
      <ListTable rows={d[tab]} nameOf={nameOf} testid="insights-sources"
        nameHead={tab === 'referrers' ? t('website.insights.sources.site') : t('website.insights.sources.tag')}
        cols={[{ key: 'visitors', label: t('website.insights.col.visitors') }]} />
      {tab !== 'referrers' && <p className="dash-note">{t('website.insights.sources.hint')}</p>}
    </section>
  );
}

function Conversions({ d }) {
  const hId = useId();
  const rows = (d.conversions || []).filter((c) => !c.reported).map((c) => ({ key: c.kind, count: c.count, amount_cents: c.amount_cents }));
  const reported = (d.conversions || []).filter((c) => c.reported).map((c) => ({ key: c.kind, count: c.count }));
  const bySource = d.conversions_by_source || [];
  return (
    <section className="dash-sec" aria-labelledby={hId}>
      <h2 className="dash-sec__h wi-sec-h" id={hId}>{t('website.insights.conv.title')}</h2>
      {rows.length ? (
        <ListTable rows={rows} nameOf={kindWord} nameHead={t('website.insights.conv.kind')} testid="insights-conversions"
          cols={[{ key: 'count', label: t('website.insights.col.count') }, ...(d.money ? [{ key: 'amount_cents', label: t('website.insights.col.amount'), format: money }] : [])]} />
      ) : <p className="muted wi-none">{t('website.insights.conv.empty')}</p>}
      {Number(d.tickets?.orders) > 0 && (
        <p className="dash-note">
          {t('website.insights.conv.tickets', { n: d.tickets.orders })}
          {d.money && d.tickets.amount_cents > 0 && <> · <span className="mono">{money(d.tickets.amount_cents)}</span></>}
        </p>
      )}
      {bySource.length > 0 && rows.length > 0 && (
        <>
          <h3 className="wi-h3">{t('website.insights.conv.bySource')}</h3>
          <ListTable rows={bySource} nameOf={(k) => k || t('website.insights.conv.noSource')} nameHead={t('website.insights.sources.tag')}
            cols={[{ key: 'count', label: t('website.insights.col.count') }]} />
        </>
      )}
      {reported.length > 0 && (
        <>
          <h3 className="wi-h3">{t('website.insights.conv.reported')}</h3>
          <ListTable rows={reported} nameOf={kindWord} nameHead={t('website.insights.conv.kind')} testid="insights-reported"
            cols={[{ key: 'count', label: t('website.insights.col.count') }]} />
          <p className="dash-note">{t('website.insights.conv.reportedHint')}</p>
        </>
      )}
    </section>
  );
}

function Funnel({ d }) {
  const hId = useId();
  const rows = d.funnel || [];
  return (
    <section className="dash-sec" aria-labelledby={hId}>
      <h2 className="dash-sec__h wi-sec-h" id={hId}>{t('website.insights.funnel.title')}</h2>
      {rows.length ? (
        <div className="dash-tablewrap">
          <table className="dash-table wi-table" data-testid="insights-funnel">
            <thead><tr>
              <th scope="col">{t('website.insights.funnel.form')}</th>
              <th scope="col">{t('website.insights.funnel.views')}</th>
              <th scope="col">{t('website.insights.funnel.started')}</th>
              <th scope="col">{t('website.insights.funnel.sent')}</th>
              <th scope="col">{t('website.insights.funnel.rate')}</th>
            </tr></thead>
            <tbody>
              {rows.map((f) => (
                <tr key={`${f.page_id}:${f.module_id}:${f.kind}`}>
                  <th scope="row" className="wi-name">
                    {t('website.insights.funnel.on', { kind: kindWord(f.kind), page: f.title || (f.slug === 'home' ? t('website.insights.home') : f.slug) || t('website.insights.funnel.gone') })}
                  </th>
                  <td className="mono">{num(f.views)}</td>
                  <td className="mono">{num(f.starts)}</td>
                  <td className="mono">{num(f.sent)}</td>
                  <td className="mono">{f.views ? `${shareOf(f.sent, f.views)}%` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted wi-none">{t('website.insights.funnel.empty')}</p>}
      <p className="dash-note">{t('website.insights.funnel.hint')}</p>
    </section>
  );
}

// Languages and countries in words, by the browser's own names for them.
const displayName = (type, code) => {
  try { return new Intl.DisplayNames(['en'], { type }).of(code) || code; } catch { return code; }
};
const AUDIENCE = [
  ['devices', 'device', (k) => (['phone', 'tablet', 'desktop'].includes(k) ? t(`website.insights.device.${k}`) : k)],
  ['langs', 'lang', (k) => (!k || k === '?' ? t('website.insights.audience.unknown') : displayName('language', k))],
  ['countries', 'country', (k) => displayName('region', k)],
];
function Audience({ d }) {
  const hId = useId();
  return (
    <section className="dash-sec" aria-labelledby={hId}>
      <h2 className="dash-sec__h wi-sec-h" id={hId}>{t('website.insights.audience.title')}</h2>
      <div className="wi-three">
        {AUDIENCE.filter(([k]) => k !== 'countries' || d.countries?.length).map(([k, one, nameOf]) => (
          <div key={k} className="wi-col">
            <h3 className="wi-h3">{t(`website.insights.audience.${k}`)}</h3>
            <ListTable rows={d[k]} nameOf={nameOf} nameHead={t(`website.insights.audience.${one}`)}
              cols={[{ key: 'visitors', label: t('website.insights.col.visitors') }]} />
          </div>
        ))}
      </div>
    </section>
  );
}

// ── Settings: whoever has Website ──
const TAG_KEYS = ['ga4', 'gtm', 'meta_pixel'];
function SettingsCard({ me, s }) {
  const queryClient = useQueryClient();
  const hId = useId();
  const [form, setForm] = useState(() => ({ ga4: s.ga4, gtm: s.gtm, meta_pixel: s.meta_pixel, origins: s.origins.length ? s.origins : [''], weekly_email: s.weekly_email }));
  const [state, setState] = useState(null); // null · 'saving' · 'saved' · { error }
  const [copied, setCopied] = useState(false);
  const snippet = useMemo(() => snippetOf(s.script), [s.script]);
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setState(null); };
  const names = TAG_KEYS.filter((k) => s[k]).map((k) => t(`website.insights.set.name.${k.replace('_', '-')}`));
  const save = async (e) => {
    e.preventDefault();
    setState('saving');
    try {
      await action('site.insights.save', { ...form, origins: form.origins.map((o) => o.trim()).filter(Boolean) });
      await queryClient.invalidateQueries({ queryKey: ['site-insights'] });
      setState('saved');
    } catch (err) { setState({ error: err.message }); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(snippet); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* the text is selectable */ }
  };
  const field = (k, label, hint) => (
    <div className="field wi-idfield">
      <label htmlFor={`wi-${k}`}>{label}</label>
      <input id={`wi-${k}`} className="input mono" value={form[k]} autoComplete="off" spellCheck={false} aria-describedby={`wi-${k}-hint`}
        onChange={(e) => set(k, e.target.value)} />
      <p className="muted wi-hint" id={`wi-${k}-hint`}>{hint}</p>
    </div>
  );
  return (
    <section className="card wi-settings" aria-labelledby={hId} data-testid="insights-settings">
      <h2 id={hId} className="wi-h2">{t('website.insights.set.title')}</h2>
      <Switch me={me} on />
      <form onSubmit={save}>
        <h3 className="wi-h3">{t('website.insights.set.ext.title')}</h3>
        <p>{t('website.insights.set.ext.body')}</p>
        <div className="wi-snippet">
          <code className="mono" data-testid="insights-snippet">{snippet}</code>
          <button type="button" className="btn" onClick={copy}>{copied ? t('website.insights.set.ext.copied') : t('website.insights.set.ext.copy')}</button>
        </div>
        <p className="muted wi-hint">{t('website.insights.set.ext.convert')}</p>
        <p className="muted wi-hint">{t('website.insights.set.ext.twice')}</p>
        <fieldset className="wi-origins">
          <legend>{t('website.insights.set.origins')}</legend>
          <p className="muted wi-hint">{t('website.insights.set.originsHint')}</p>
          {s.website && <p className="wi-fixed mono">{t('website.insights.set.originFixed', { origin: s.website })}</p>}
          {form.origins.map((o, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <div className="wi-origin" key={i}>
              <input className="input mono" type="url" inputMode="url" value={o} placeholder="https://" aria-label={t('website.insights.set.origins')}
                onChange={(e) => set('origins', form.origins.map((x, j) => (j === i ? e.target.value : x)))} />
              <button type="button" className="btn btn-quiet wb-icon" aria-label={t('website.insights.set.originRemove', { origin: o || '' })}
                onClick={() => set('origins', form.origins.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          {form.origins.length < 5 && (
            <button type="button" className="btn" onClick={() => set('origins', [...form.origins, ''])}>{t('website.insights.set.originAdd')}</button>
          )}
        </fieldset>

        <h3 className="wi-h3">{t('website.insights.set.tags.title')}</h3>
        <p>{t('website.insights.set.tags.body')}</p>
        <p className="wb-note">
          {names.length ? t('website.insights.set.tags.named', { names: fmt.list(names) }) : t('website.insights.set.tags.privacy')}
          {' '}<Link to="/website/settings#wb-s-priv">{t('website.insights.set.tags.privacyLink')}</Link>
        </p>
        <div className="form-row wi-ids">
          {field('ga4', t('website.insights.set.ga4'), t('website.insights.set.ga4Hint'))}
          {field('gtm', t('website.insights.set.gtm'), t('website.insights.set.gtmHint'))}
          {field('meta_pixel', t('website.insights.set.meta'), t('website.insights.set.metaHint'))}
        </div>
        {form.gtm && <p className="muted wi-hint">{t('website.insights.set.tags.gtm')}</p>}

        <label className="ot-check wi-check">
          <input type="checkbox" checked={form.weekly_email} aria-describedby="wi-weekly-hint" onChange={(e) => set('weekly_email', e.target.checked)} />
          <span>{t('website.insights.set.weekly')}</span>
        </label>
        <p className="muted wi-hint" id="wi-weekly-hint">{t('website.insights.set.weeklyHint')}</p>

        <div className="wi-save">
          <button type="submit" className="btn btn-primary" disabled={state === 'saving'}>
            {state === 'saving' ? t('website.insights.set.saving') : t('website.insights.set.save')}
          </button>
          <span aria-live="polite" className="muted">{state === 'saved' ? t('website.insights.set.saved') : ''}</span>
        </div>
        {state?.error && <p className="error" role="alert">{state.error}</p>}
      </form>
    </section>
  );
}

