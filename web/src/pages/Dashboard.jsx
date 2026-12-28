// Activity: the managers' dashboard, its own screen (GET /api/dashboard,
// managers only). Reached from Today, under the map band ("Activity ›"), and
// from the search. What it shows:
//   Overview        contacts in the period — how many, doors, calls & texts,
//                   people reached, support, who is out now — each with
//                   today's and all-time figures underneath
//   Over time       a bar per day (per week on "All time"), stacked by
//                   outcome — Talked · No answer · Refused · Moved · No
//                   access · Left lit · Left message — in that fixed order and colour; Grouped lays
//                   the outcomes side by side; Table shows the numbers
//   In the field    the map: every contact in the period as a dot (its
//                   outcome's colour; tap one for who, what, by whom, when,
//                   and the profile), everyone who has canvassed as their
//                   initials — a ring and "out now" while they share their
//                   location (the map's switch), grey at their last door
//                   otherwise; tap one for their day and "only theirs" —
//                   the turfs' outlines (tap for the turf on the map); pick
//                   a person to see their trail (today), their contacts
//                   and their numbers
//   By team         each team's contacts and outcomes, how many of its
//                   members are out; "No team" for the rest
//   Latest          the last twenty contacts, who logged what where
// Today · 7 days · 30 days · All time is one filter row for everything but
// Latest (always the last twenty). Refreshes itself every minute while open
// (only here: Today no longer carries it). The map is a wide band, framed on
// the campaign's own data (dashFrame.js).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import { removeMap } from '../components/mapGone.js';
import 'leaflet/dist/leaflet.css';
import { apiGet, initials } from '../api.js';
import { DEFAULT_TILES, openHome, safeAttribution, useHomeView } from '../components/tiles.js';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import { frameOf } from './dashFrame.js';
import { isGoogleUrl } from './mapView.js';
import { OUTCOME_LABEL } from '../components/RatingButtons.jsx';
import { t as at } from '../activity-words.js';
import './dashboard.css';
import { adminHref } from '../mode.js';
import { NS } from '../base.js';
import { brandInk } from '../brand.js';

// The outcomes, in a fixed order with a fixed colour each (a filter never
// repaints a survivor). The hues pass the colour-vision checks on both the
// light and the dark surface (Left lit's sage was picked to stay apart from
// the other five under each colour-vision simulation; Left message's plum
// keeps every pair as far apart as before it came).
const OUT_KEY = {
  contacted: 'activity.out.contacted', no_answer: 'activity.out.noAnswer', refused: 'activity.out.refused', moved: 'activity.out.moved',
  inaccessible: 'activity.out.inaccessible', left_lit: 'activity.out.leftLit', left_message: 'activity.out.leftMessage',
};
// An outcome in the member's language; one this screen has no word for is said as the app says it elsewhere.
const outcomeWord = (code) => (OUT_KEY[code] ? at(OUT_KEY[code]) : OUTCOME_LABEL[code] || code);
const outcomeSeries = (key, color) => ({ key, color, get label() { return outcomeWord(key); } });
export const OUTCOME_SERIES = [
  outcomeSeries('contacted', '#2a9d8f'),
  outcomeSeries('no_answer', '#7b61ff'),
  outcomeSeries('refused', '#b91c1c'),
  outcomeSeries('moved', '#b97a00'),
  outcomeSeries('inaccessible', '#1f5fa8'),
  outcomeSeries('left_lit', '#809860'),
  outcomeSeries('left_message', '#a0457a'),
];
const COLOR = Object.fromEntries(OUTCOME_SERIES.map((o) => [o.key, o.color]));
// A period's key in the words (activity.count.week, activity.in.month…).
const PK = { today: 'today', '7d': 'week', '30d': 'month', all: 'all' };
const PERIODS = [{ key: 'today' }, { key: '7d' }, { key: '30d' }, { key: 'all' }];
const inPeriod = (stem, period, slots) => at(`${stem}.${PK[period] || 'all'}`, slots);
const PERIOD_PREF = `${NS}dash:period`;
const readPeriod = () => { try { return PERIODS.some((p) => p.key === localStorage.getItem(PERIOD_PREF)) ? localStorage.getItem(PERIOD_PREF) : '30d'; } catch { return '30d'; } };
const num = (n) => (Number(n) || 0).toLocaleString('en-CA');

export const timeAgo = (iso, now = Date.now()) => {
  if (!iso) return at('activity.ago.never');
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return at('activity.ago.now');
  const m = Math.round(s / 60);
  if (m < 60) return at('activity.ago.min', { count: m });
  const h = Math.round(m / 60);
  if (h < 36) return at('activity.ago.hours', { n: h, count: h });
  const d = Math.round(h / 24);
  if (d < 60) return at('activity.ago.days', { n: d, count: d });
  const mo = Math.round(d / 30);
  return at('activity.ago.months', { n: mo, count: mo });
};
const dayLabel = (ymd, long = false) => {
  const d = new Date(`${ymd}T12:00:00`);
  return d.toLocaleDateString('en-CA', long ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' });
};
const clock = (iso) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });

export default function Dashboard() {
  const [period, setPeriodState] = useState(readPeriod);
  const setPeriod = (p) => { setPeriodState(p); try { localStorage.setItem(PERIOD_PREF, p); } catch { /* storage blocked */ } };
  const q = useQuery({
    queryKey: ['dashboard', period],
    queryFn: () => apiGet(`/dashboard?period=${period}`),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    placeholderData: (prev) => prev,
  });
  const tilesQ = useQuery({ queryKey: ['mapConfig'], queryFn: () => apiGet('/map/config'), staleTime: 10 * 60_000, retry: 1 });
  // Never Google's billed tiles here (as the front page's map): over Google,
  // the free map the config always offers beside it.
  let tiles = tilesQ.data?.tiles || (tilesQ.isError ? DEFAULT_TILES : null);
  if (tiles && isGoogleUrl(tiles.url)) tiles = (tilesQ.data?.views ?? []).find((v) => v.fallback) || DEFAULT_TILES;
  const d = q.data;
  const [sel, setSel] = useState(null); // user id picked in the field list

  return (
    <div className="ops-page dash-page">
      <div className="ops-head">
        <h1>{at('activity.title')}</h1>
        <div className="dash-periods" role="radiogroup" aria-label={at('activity.periodLabel')}>
          {PERIODS.map((p) => (
            <button key={p.key} type="button" role="radio" aria-checked={period === p.key}
              className={`dash-period${period === p.key ? ' is-on' : ''}`} onClick={() => setPeriod(p.key)}>{inPeriod('activity.period', p.key)}</button>
          ))}
        </div>
      </div>
      <section className="dash" aria-label={at('activity.title')} data-testid="dashboard">
      {!d && (noSignal(q) ? <NoSignal /> : q.isError ? (
        <p className="dash-unavail" role="alert">
          <span className="muted">{at('activity.unavailable')}</span>
          <button type="button" className="btn ops-tap" onClick={() => q.refetch()} disabled={q.isFetching}>{at('activity.tryAgain')}</button>
        </p>
      ) : <p className="muted">{at('activity.loading')}</p>)}
      {d && (
        <div className={q.isFetching && q.data?.period !== period ? 'dash-stale' : undefined}>
          <Overview d={d} period={period} />
          <OverTime d={d} period={period} />
          <Field d={d} tiles={tiles} sel={sel} onSel={setSel} period={period} />
          <Teams d={d} period={period} />
          <Latest d={d} />
        </div>
      )}
      </section>
    </div>
  );
}

// ── Overview ──
function Overview({ d, period }) {
  const o = d.overview;
  const figs = [
    { key: 'contacts', get: (x) => x.contacts },
    { key: 'doors', get: (x) => x.doors },
    { key: 'callstexts', get: (x) => x.calls + x.texts },
    { key: 'people', get: (x) => x.people },
    { key: 'support', get: (x) => x.support },
    { key: 'who', get: (x) => x.who },
  ];
  return (
    <div className="dash-figs" role="list" aria-label={inPeriod('activity.figs', period)}>
      {figs.map((f) => (
        <div className="dash-fig" role="listitem" key={f.key}>
          <span className="dash-fig__n">{num(f.get(o.period))}</span>
          <span className="dash-fig__label">{at(`activity.fig.${f.key}`)}</span>
          <span className="dash-fig__sub mono">
            {period !== 'today' && <>{at('activity.sub.today', { count: num(f.get(o.today)) })} · </>}{period !== 'all' && <>{at('activity.sub.all', { count: num(f.get(o.all)) })}</>}
            {period === 'all' && <>{at('activity.sub.today', { count: num(f.get(o.today)) })}</>}
          </span>
        </div>
      ))}
      <div className="dash-fig dash-fig--live" role="listitem">
        <span className="dash-fig__n">{num(d.out_now)}</span>
        <span className="dash-fig__label">{at('activity.outNow')}</span>
        <span className="dash-fig__sub mono">{d.out_now ? at('activity.sharing') : at('activity.nobodySharing')}</span>
      </div>
    </div>
  );
}

// ── Over time: the stacked bar ──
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
const niceMax = (n) => {
  if (n <= 5) return 5;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= n) return m * p;
  return 10 * p;
};
// A bar with its top corners rounded (never the baseline end).
const topRounded = (x, y, w, h, r0) => {
  const r = Math.min(r0, w / 2, h);
  if (h <= 0) return '';
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
};

function OverTime({ d, period }) {
  const [mode, setMode] = useState('stacked');
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState(null); // index of the day under the pointer / focus
  const boxRef = useRef(null);
  const width = useWidth(boxRef);
  const series = d.series;
  const weekly = d.granularity === 'week';
  const totals = series.map((r) => OUTCOME_SERIES.reduce((a, o) => a + (r[o.key] || 0), 0));
  const sumBy = Object.fromEntries(OUTCOME_SERIES.map((o) => [o.key, series.reduce((a, r) => a + (r[o.key] || 0), 0)]));
  const grand = totals.reduce((a, b) => a + b, 0);
  const maxV = mode === 'stacked' ? Math.max(...totals, 0) : Math.max(...series.flatMap((r) => OUTCOME_SERIES.map((o) => r[o.key] || 0)), 0);
  const yMax = niceMax(maxV);
  const H = 180; const padL = 30; const padR = 6; const padT = 10; const padB = 24;
  const W = Math.max(width, 280);
  const innerW = W - padL - padR; const innerH = H - padT - padB;
  const n = series.length || 1;
  const slot = innerW / n;
  const y = (v) => padT + innerH - (v / yMax) * innerH;
  const ticks = [0, yMax / 2, yMax];
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 64))));
  const ttRef = useRef(null);
  const tipId = useId();

  return (
    <section className="dash-sec" aria-labelledby={`${tipId}-h`}>
      <header className="dash-sec__head">
        <h3 className="dash-sec__h" id={`${tipId}-h`}>{at('activity.time.title')} <span className="muted">· {grand ? inPeriod('activity.count', period, { count: num(grand) }) : inPeriod('activity.none', period)}</span></h3>
        <div className="dash-seg" role="group" aria-label={at('activity.time.chart')}>
          <button type="button" className={`dash-seg__b${mode === 'stacked' && !table ? ' is-on' : ''}`} aria-pressed={mode === 'stacked' && !table} onClick={() => { setMode('stacked'); setTable(false); }}>{at('activity.time.stacked')}</button>
          <button type="button" className={`dash-seg__b${mode === 'grouped' && !table ? ' is-on' : ''}`} aria-pressed={mode === 'grouped' && !table} onClick={() => { setMode('grouped'); setTable(false); }}>{at('activity.time.grouped')}</button>
          <button type="button" className={`dash-seg__b${table ? ' is-on' : ''}`} aria-pressed={table} onClick={() => setTable(true)}>{at('activity.time.table')}</button>
        </div>
      </header>
      <ul className="dash-legend" aria-label={at('activity.time.outcomes')}>
        {OUTCOME_SERIES.map((o) => (
          <li key={o.key} className="dash-legend__i"><span className="dash-swatch" style={{ background: o.color }} aria-hidden="true" />{o.label} <span className="mono muted">{num(sumBy[o.key])}</span></li>
        ))}
      </ul>
      {table ? (
        <div className="dash-tablewrap">
          <table className="dash-table">
            <thead><tr><th scope="col">{weekly ? at('activity.time.weekOf') : at('activity.time.day')}</th>{OUTCOME_SERIES.map((o) => <th scope="col" key={o.key}>{o.label}</th>)}<th scope="col">{at('activity.time.all')}</th></tr></thead>
            <tbody>
              {series.map((r, i) => (
                <tr key={r.day}><th scope="row">{dayLabel(r.day, !weekly)}</th>{OUTCOME_SERIES.map((o) => <td key={o.key} className="mono">{num(r[o.key])}</td>)}<td className="mono">{num(totals[i])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="dash-chart" ref={boxRef}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={weekly ? at('activity.time.perWeek') : at('activity.time.perDay')}>
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={padL} x2={W - padR} y1={y(tick)} y2={y(tick)} className="dash-grid" />
                <text x={padL - 6} y={y(tick) + 4} textAnchor="end" className="dash-axis">{num(tick)}</text>
              </g>
            ))}
            {series.map((r, i) => {
              const x0 = padL + i * slot;
              const parts = [];
              if (mode === 'stacked') {
                const bw = Math.max(2, Math.min(slot - 2, 36));
                const bx = x0 + (slot - bw) / 2;
                let acc = 0; let topKey = null;
                for (const o of OUTCOME_SERIES) if (r[o.key] > 0) topKey = o.key;
                for (const o of OUTCOME_SERIES) {
                  const v = r[o.key] || 0;
                  if (!v) continue;
                  const y1 = y(acc + v); const h = y(acc) - y1;
                  parts.push(o.key === topKey
                    ? <path key={o.key} d={topRounded(bx, y1, bw, h, 4)} fill={o.color} className="dash-bar" />
                    : <rect key={o.key} x={bx} y={y1} width={bw} height={h} fill={o.color} className="dash-bar" />);
                  acc += v;
                }
              } else {
                const gw = Math.max(1, (Math.min(slot, 60) - 4) / OUTCOME_SERIES.length);
                const gx = x0 + (slot - gw * OUTCOME_SERIES.length) / 2;
                OUTCOME_SERIES.forEach((o, j) => {
                  const v = r[o.key] || 0;
                  if (!v) return;
                  const y1 = y(v); const h = y(0) - y1;
                  parts.push(<path key={o.key} d={topRounded(gx + j * gw, y1, Math.max(1, gw - 1), h, 3)} fill={o.color} className="dash-bar" />);
                });
              }
              // The last bar is always named; one too close before it gives way.
              const show = i === n - 1 || (i % labelEvery === 0 && n - 1 - i >= labelEvery);
              return (
                <g key={r.day}>
                  {parts}
                  {show && <text x={x0 + slot / 2} y={H - 6} textAnchor="middle" className="dash-axis">{dayLabel(r.day)}</text>}
                  <rect
                    x={x0} y={padT} width={slot} height={innerH} className={`dash-hit${hover === i ? ' is-on' : ''}`}
                    tabIndex={0} aria-label={at('activity.time.dayContacts', { n: totals[i], count: totals[i], day: dayLabel(r.day, true) })}
                    aria-describedby={hover === i ? tipId : undefined}
                    onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  />
                </g>
              );
            })}
            <line x1={padL} x2={W - padR} y1={y(0)} y2={y(0)} className="dash-base" />
          </svg>
          {hover !== null && series[hover] && (
            <div className="dash-tip" id={tipId} role="tooltip" ref={ttRef}
              style={{ left: Math.min(Math.max(padL + hover * slot + slot / 2, 90), W - 90) }}>
              <strong>{weekly ? at('activity.time.weekOfDay', { day: dayLabel(series[hover].day) }) : dayLabel(series[hover].day, true)}</strong>
              <span className="mono">{at('activity.contacts', { n: totals[hover], count: num(totals[hover]) })}</span>
              {OUTCOME_SERIES.filter((o) => series[hover][o.key] > 0).map((o) => (
                <span key={o.key}><span className="dash-swatch" style={{ background: o.color }} aria-hidden="true" />{o.label} <span className="mono">{num(series[hover][o.key])}</span></span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── In the field: the map and the people ──
const personIcon = (p, selected) => L.divIcon({
  className: 'dash-who-wrap',
  html: `<div class="dash-who${p.out_now ? ' is-out' : ''}${p.sharing ? '' : ' is-stale'}${selected ? ' is-sel' : ''}" title="${p.name.replace(/"/g, '&quot;')}">${initials(p.name)}</div>`,
  iconSize: [34, 34], iconAnchor: [17, 17],
});

function Field({ d, tiles, sel, onSel, period }) {
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef(null);
  // The campaign's own frame, every time nobody is picked (dashFrame.js:
  // turfs, else the period's contacts and who was seen today — the
  // campaign's today — else the campaign's own area). A resize refits it until someone
  // zooms or drags (movedRef): a phone's address bar showing or hiding
  // changes the band's height, and must not throw their view away.
  // dataRef: the effects below read the latest.
  const dataRef = useRef(d);
  dataRef.current = d;
  // Where the campaign's maps open (tiles.js), for the effects below.
  const homeRef = useRef(null);
  homeRef.current = useHomeView();
  const fittingRef = useRef(false);
  const movedRef = useRef(false);
  const frameKeyRef = useRef('');
  const frameNow = () => {
    const x = dataRef.current;
    return frameOf({ turfs: x?.turfs, dots: x?.pins, people: x?.people, today: x?.today || Date.now(), tz: x?.tz });
  };
  const fitCity = (map) => {
    const box = frameNow();
    fittingRef.current = true;
    try {
      if (box) map.fitBounds(box, { padding: [16, 16], maxZoom: 16, animate: false });
      else openHome(map, homeRef.current);
    } finally { fittingRef.current = false; }
    movedRef.current = false;
    frameKeyRef.current = JSON.stringify(box);
  };
  const selected = d.people.find((p) => p.id === sel) || null;
  const selRef = useRef(sel);
  const wasSelRef = useRef(false);
  const framedRef = useRef(false); // the period last framed
  const headId = useId();

  useEffect(() => {
    const el = boxRef.current;
    if (!el || mapRef.current) return undefined;
    const map = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, zoomSnap: 1 }); // whole zooms: no hairline seams between tiles; the wheel scrolls the page past the band
    // Their own zoom or drag (not ours: fitCity's run with fittingRef set).
    map.on('dragstart zoomstart', () => { if (!fittingRef.current) movedRef.current = true; });
    fitCity(map);
    const layers = { turfs: L.layerGroup().addTo(map), pins: L.layerGroup().addTo(map), trail: L.layerGroup().addTo(map), people: L.layerGroup().addTo(map) };
    mapRef.current = map; layersRef.current = layers;
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => { map.invalidateSize(); if (!selRef.current && !movedRef.current) fitCity(map); });
      ro.observe(el);
    }
    return () => { ro?.disconnect(); removeMap(map); mapRef.current = null; layersRef.current = null; };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !tiles?.url) return undefined;
    const layer = L.tileLayer(tiles.url, { maxZoom: tiles.maxZoom || 19, attribution: safeAttribution(tiles.attribution) }).addTo(map);
    return () => { layer.remove(); };
  }, [tiles?.url, tiles?.maxZoom, tiles?.attribution]);

  useEffect(() => {
    const map = mapRef.current; const ly = layersRef.current;
    if (!map || !ly) return;
    ly.turfs.clearLayers(); ly.pins.clearLayers(); ly.trail.clearLayers(); ly.people.clearLayers();
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const nameOf = new Map(d.people.map((p) => [p.id, p.name]));
    for (const t of d.turfs) {
      if (!Array.isArray(t.polygon) || t.polygon.length < 3) continue;
      const poly = L.polygon(t.polygon.map(([a, b]) => [Number(a), Number(b)]), { color: t.color || brandInk(), weight: 1.5, fillOpacity: 0.05 }).addTo(ly.turfs);
      poly.bindTooltip(t.name, { sticky: true, className: 'dash-tt' });
      poly.bindPopup(`<div class="dash-pop"><strong>${esc(t.name)}</strong><br><a href="${adminHref(`/map?turf=${esc(t.id)}`)}">${esc(at('activity.pop.openMap'))}</a></div>`);
    }
    const pins = sel ? d.pins.filter((p) => p.user_id === sel) : d.pins;
    for (const p of pins) {
      const dot = L.circleMarker([p.lat, p.lng], { radius: 5, color: '#fff', weight: 1, fillColor: COLOR[p.outcome] || '#5b6472', fillOpacity: 0.9, bubblingMouseEvents: false }).addTo(ly.pins);
      const label = outcomeWord(p.outcome);
      dot.bindTooltip(`${p.name} · ${label}`, { direction: 'top', offset: [0, -6], className: 'dash-tt' });
      dot.bindPopup(`<div class="dash-pop">
        <strong>${esc(p.name)}</strong>${p.address ? `<br><span class="dash-pop__sub">${esc(p.address)}</span>` : ''}
        <br><span class="dash-pop__dot" style="background:${COLOR[p.outcome] || '#5b6472'}"></span> ${esc(label)}${p.rating ? ` · ${esc(at('activity.pop.rated', { rating: p.rating }))}` : ''}${p.channel !== 'door' ? ` · ${esc(at('activity.pop.by', { channel: p.channel }))}` : ''}
        <br><span class="dash-pop__sub">${esc(nameOf.get(p.user_id) || at('activity.someone'))} · ${esc(new Date(p.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</span>
        <br><a href="${adminHref(`/people/${esc(p.person_id)}`)}">${esc(at('activity.pop.profile'))}</a> · <a href="${adminHref(`/map?person=${esc(p.person_id)}`)}">${esc(at('activity.pop.onMap'))}</a>
      </div>`);
    }
    if (selected?.trail?.length > 1) {
      L.polyline(selected.trail.map(([a, b]) => [a, b]), { color: brandInk(), weight: 3, opacity: 0.7, dashArray: '2 6', interactive: false }).addTo(ly.trail);
    }
    for (const p of d.people) {
      if (!p.where) continue;
      const ll = [p.where.lat, p.where.lng];
      if (p.out_now && p.where.accuracy) L.circle(ll, { radius: p.where.accuracy, className: 'dash-acc', interactive: false }).addTo(ly.people);
      const m = L.marker(ll, { icon: personIcon(p, p.id === sel), keyboard: false, zIndexOffset: p.out_now ? 2000 : 1000 }).addTo(ly.people);
      m.bindTooltip(p.out_now ? at('activity.pop.outNowTip', { name: p.name }) : p.name, { direction: 'top', offset: [0, -18], className: 'dash-tt' });
      m.bindPopup(`<div class="dash-pop">
        <strong>${esc(p.name)}</strong> <span class="dash-pop__sub">${esc(p.teams.length ? p.teams.join(', ') : p.role)}</span>
        <br>${p.out_now ? `<span class="dash-pop__live">${esc(at('activity.outNow'))}</span> · ${esc(at('activity.pop.lastFix', { time: clock(p.where.at) }))}` : esc(at(p.where.from === 'position' ? 'activity.pop.lastSeen' : 'activity.pop.lastKnocked', { ago: timeAgo(p.where.at) }))}
        <br>${esc(inPeriod('activity.pop.contacts', period, { n: Number(p.contacts) || 0, count: num(p.contacts) }))}
        <br><button type="button" class="dash-pop__btn" data-sel="${esc(p.id)}">${esc(p.id === sel ? at('activity.showEveryone') : at('activity.pop.onlyTheirs'))}</button>
      </div>`);
      m.on('popupopen', (e) => {
        const btn = e.popup.getElement()?.querySelector('[data-sel]');
        if (btn) btn.addEventListener('click', () => { onSel(p.id === sel ? null : p.id); map.closePopup(); });
      });
    }
    if (selected?.where) {
      map.setView([selected.where.lat, selected.where.lng], Math.max(map.getZoom(), 15));
    } else if (wasSelRef.current || !framedRef.current || ((d.period ?? 'any') !== framedRef.current && JSON.stringify(frameNow()) !== frameKeyRef.current)) {
      // The first data, back from one person, or another period whose data
      // sits elsewhere (with no turfs the frame is the period's dots).
      fitCity(map);
    }
    if (!selected) framedRef.current = d.period ?? 'any';
    wasSelRef.current = !!selected;
    selRef.current = sel;
  }, [d, sel, selected, onSel, period]);

  const now = Date.now();
  return (
    <section className="dash-sec" aria-labelledby={headId}>
      <header className="dash-sec__head">
        <h3 className="dash-sec__h" id={headId}>{at('activity.field.title')} <span className="muted">· {d.out_now ? at('activity.field.outNow', { count: num(d.out_now) }) : at('activity.field.nobodyOut')}</span></h3>
        <span className="dash-sec__links">
          {sel && <button type="button" className="btn btn-quiet dash-sec__btn" onClick={() => onSel(null)}>{at('activity.showEveryone')}</button>}
          <Link className="dash-sec__link" to="/map">{at('activity.field.map')}</Link>
        </span>
      </header>
      <div className="dash-field">
        <div className="dash-map" ref={boxRef} role="region" aria-label={at('activity.field.where')} />
        <div className="dash-people">
          {d.people.length === 0 && <p className="today-empty">{at('activity.field.empty')}</p>}
          <ul className="dash-plist">
            {d.people.map((p) => (
              <li key={p.id}>
                <button type="button" className={`dash-prow${p.id === sel ? ' is-on' : ''}`} aria-pressed={p.id === sel} onClick={() => onSel(p.id === sel ? null : p.id)}>
                  <span className={`dash-who dash-prow__av${p.out_now ? ' is-out' : ''}${p.sharing ? '' : ' is-stale'}`} aria-hidden="true">{initials(p.name)}</span>
                  <span className="dash-prow__main">
                    <span className="dash-prow__name">{p.name}{p.out_now && <span className="chip chip-ok dash-live">{at('activity.field.outChip')}</span>}</span>
                    <span className="dash-prow__sub">{p.teams.length ? p.teams.join(', ') : p.role}{p.contacts > 0 && <> · {inPeriod('activity.count', period, { count: num(p.contacts) })}</>}</span>
                  </span>
                  <span className="dash-prow__when mono">{p.out_now ? clock(p.last_seen_at) : timeAgo(p.last_seen_at, now)}</span>
                  <span className="today-chev" aria-hidden="true">›</span>
                </button>
                {p.id === sel && (
                  <div className="dash-pdetail">
                    <p className="dash-pdetail__line">
                      {p.sharing ? (p.out_now ? at('activity.field.sharingNow', { time: clock(p.where.at) }) : at('activity.field.shared', { ago: timeAgo(p.where.at, now) }))
                        : p.where ? at('activity.field.lastDoor', { ago: timeAgo(p.where.at, now) }) : at('activity.field.noLocation')}
                      {p.trail.length > 1 && <> {at('activity.field.trail')}</>}
                    </p>
                    <ul className="dash-legend dash-pdetail__by">
                      {OUTCOME_SERIES.filter((o) => p.by_outcome[o.key] > 0).map((o) => (
                        <li key={o.key} className="dash-legend__i"><span className="dash-swatch" style={{ background: o.color }} aria-hidden="true" />{o.label} <span className="mono">{num(p.by_outcome[o.key])}</span></li>
                      ))}
                      {p.contacts === 0 && <li className="dash-legend__i muted">{inPeriod('activity.noContacts', period)} · {at('activity.inAll', { count: num(p.contacts_all) })}</li>}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="dash-note">{at('activity.field.note')}</p>
    </section>
  );
}

// ── By team ──
function Teams({ d, period }) {
  const headId = useId();
  if (!d.teams.length) {
    return (
      <section className="dash-sec" aria-labelledby={headId}>
        <h3 className="dash-sec__h" id={headId}>{at('activity.team.title')}</h3>
        <p className="today-empty">{at('activity.team.none', { link: <Link key="link" to="/settings/teams">{at('activity.team.make')}</Link> })}</p>
      </section>
    );
  }
  return (
    <section className="dash-sec" aria-labelledby={headId}>
      <header className="dash-sec__head">
        <h3 className="dash-sec__h" id={headId}>{at('activity.team.title')} <span className="muted">· {inPeriod('activity.in', period)}</span></h3>
        <Link className="dash-sec__link" to="/settings/teams">{at('activity.team.link')}</Link>
      </header>
      <div className="dash-tablewrap dash-teamtable">
        <table className="dash-table">
          <thead>
            <tr><th scope="col">{at('activity.team.team')}</th><th scope="col">{at('activity.team.members')}</th><th scope="col">{at('activity.outNow')}</th><th scope="col">{at('activity.team.contacts')}</th>{OUTCOME_SERIES.map((o) => <th scope="col" key={o.key}>{o.label}</th>)}</tr>
          </thead>
          <tbody>
            {d.teams.map((t) => (
              <tr key={t.id || 'none'}>
                <th scope="row">{t.name}</th>
                <td className="mono">{num(t.members)}</td>
                <td className="mono">{t.out ? <span className="chip chip-ok">{num(t.out)}</span> : '—'}</td>
                <td className="mono">{num(t.contacts)}</td>
                {OUTCOME_SERIES.map((o) => <td className="mono" key={o.key}>{t[o.key] ? num(t[o.key]) : <span className="muted">·</span>}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* A phone: each team as a short card, every number in view — a wide
          table there hides its outcomes off to the side. */}
      <ul className="dash-teamcards">
        {d.teams.map((t) => {
          const outs = OUTCOME_SERIES.filter((o) => Number(t[o.key]) > 0);
          return (
            <li key={t.id || 'none'} className="dash-teamcard">
              <span className="dash-teamcard__name">{t.name}</span>
              <span className="dash-teamcard__line mono">
                {at('activity.team.memberCount', { n: Number(t.members) || 0, count: num(t.members) })} · {at('activity.contacts', { n: Number(t.contacts) || 0, count: num(t.contacts) })}
                {Number(t.out) > 0 && <> · <span className="chip chip-ok">{at('activity.field.outNow', { count: num(t.out) })}</span></>}
              </span>
              <span className="dash-teamcard__line muted">
                {outs.length ? outs.map((o) => `${o.label} ${num(t[o.key])}`).join(' · ') : at('activity.team.noContacts')}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Latest ──
function Latest({ d }) {
  const headId = useId();
  const now = Date.now();
  return (
    <section className="dash-sec" aria-labelledby={headId}>
      <h3 className="dash-sec__h" id={headId}>{at('activity.latest.title')}</h3>
      {d.recent.length === 0 ? <p className="today-empty">{at('activity.latest.none')}</p> : (
        <ul className="dash-recent">
          {d.recent.map((r) => (
            <li key={r.id} className="dash-recent__i">
              {/* The whole row is the tap to the person (48 px on a phone). */}
              <Link to={`/people/${r.person_id}`} className="dash-recent__row">
                <span className="dash-swatch" style={{ background: COLOR[r.outcome] || '#5b6472' }} aria-hidden="true" />
                <span className="dash-recent__main">
                  <span className="dash-recent__name">{r.person}</span>
                  <span className="muted"> · {outcomeWord(r.outcome)}{r.channel !== 'door' && ` ${at('activity.pop.by', { channel: r.channel })}`} · {r.who || at('activity.someone')}</span>
                </span>
                <span className="dash-recent__when mono">{timeAgo(r.at, now)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
