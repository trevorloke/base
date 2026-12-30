// City: the city's blocks, and which of them the campaign has lit
// (server/ext/blocks, GET /api/blocks; build plan WP-09). A block is lit
// once someone living on it has had a real conversation with the campaign.
//
//   The meter    lit blocks counted against what each neighbourhood needs,
//                from Path to win's supporters needed. No number there, no
//                meter: the screen says where to set one.
//   The map      every block: lit, not lit yet, or nobody on file.
//   The table    the same count by neighbourhood, for a reader who can't
//                use a map.
//   Play Saturday  what the coming Saturday's shifts could light (GET
//                /api/blocks/saturday): the dark blocks on the turfs they
//                carry, shown on the map while it plays, with the meter
//                as it would read. A plan, never a count: nothing is saved.
//   Loading      a manager picks the city's open data file (and, where the
//                blocks carry no neighbourhood, a file of neighbourhood
//                shapes). Only when there are no blocks, or on asking.
//
// It reads again every half minute, so a conversation logged on a phone
// lights its block here without a reload.
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import english from '@base-win/shared/i18n/en/city.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import { removeMap } from '../components/mapGone.js';
import { DEFAULT_TILES, openHome, safeAttribution, useHomeView } from '../components/tiles.js';
import './shifts.css';
import './path-to-win.css';
import './city.css';

const t = liveT(english);
// The words for what this campaign's map covers (server/ext/blocks rules.js
// SCOPES): the scope's own wording of a key where there is one, else the
// wording shared by maps of ridings, else the city's.
const wordsFor = (scope) => {
  const tails = [scope, scope === 'province' || scope === 'country' ? 'ridings' : null].filter(Boolean);
  // 'wards' (a city counted ward by ward) has its own wording of every key that speaks of ridings.
  return (key, slots) => t(tails.map((x) => [key, x].join('.')).find((k) => k in english) || key, slots);
};
const SCOPE_NAMES = ['city', 'ward', 'wards', 'riding', 'province', 'country'];
// The maps whose units are bigger than a block, which light on a share of their people.
const BIG = ['wards', 'province', 'country'];
const fmt = makeFormat('en');
const num = (n) => fmt.number(n);
export const CITY_KEY = ['blocks'];
const MAX_FILE = 15 * 1024 * 1024;
// Past this many blocks the map draws on a canvas: thousands of shapes as
// page elements make a phone crawl.
const CANVAS_FROM = 1500;
const FIT = { padding: [16, 16], maxZoom: 17, animate: false };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A turf's colour as the map may use it: a plain hex colour, or none.
const hexOf = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : null);
const stateOf = (b) => (b.lit ? 'lit' : b.people > 0 ? 'dark' : 'empty');
const tipOf = (b, w) => (b.lit ? w('city.map.tipLit', { n: b.talked, name: b.name, people: num(b.people) })
  : b.people > 0 ? w('city.map.tipDark', { name: b.name, n: num(b.talked), people: num(b.people), at: num(b.lit_at ?? 1) }) : w('city.map.tipEmpty', { name: b.name }));

function BlockMap({ blocks, turfs, tiles, w, play }) {
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const groupRef = useRef(null);
  const fitted = useRef(false);
  const boundsRef = useRef(null);
  const homeRef = useRef(null);
  homeRef.current = useHomeView();
  useEffect(() => {
    const el = boxRef.current;
    if (!el || mapRef.current) return undefined;
    const map = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, zoomSnap: 0.25 });
    openHome(map, homeRef.current, { fit: true });
    groupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // The blocks back in view when the box changes width for real (a phone
    // turned, a window narrowed), not for a scrollbar coming or going.
    let last = el.getBoundingClientRect().width;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      map.invalidateSize();
      const w = el.getBoundingClientRect().width;
      if (Math.abs(w - last) > 24 && boundsRef.current) { last = w; map.fitBounds(boundsRef.current, FIT); }
    }) : null;
    ro?.observe(el);
    return () => { ro?.disconnect(); removeMap(map); mapRef.current = null; groupRef.current = null; };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !tiles?.url) return undefined;
    const layer = L.tileLayer(tiles.url, { maxZoom: tiles.maxZoom || 19, attribution: safeAttribution(tiles.attribution) }).addTo(map);
    return () => { layer.remove(); };
  }, [tiles?.url, tiles?.maxZoom, tiles?.attribution]);
  useEffect(() => {
    const map = mapRef.current; const group = groupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    // The page's own colours, read once: a canvas can't use a stylesheet.
    const css = getComputedStyle(boxRef.current);
    const colour = { lit: css.getPropertyValue('--ok').trim() || '#1a7f37', dark: css.getPropertyValue('--text-2').trim() || '#57606a' };
    const renderer = blocks.length >= CANVAS_FROM ? L.canvas({ padding: 0.3 }) : undefined;
    const turfOf = new Map((turfs || []).map((x) => [x.id, x]));
    const bounds = [];
    // Lit last, so a lit block's edge is never under a neighbour's.
    for (const b of [...blocks].sort((x, y) => Number(x.lit) - Number(y.lit))) {
      const ring = (b.polygon || []).map(([a, c]) => [Number(a), Number(c)]).filter(([a, c]) => Number.isFinite(a) && Number.isFinite(c));
      if (ring.length < 3) continue;
      const state = stateOf(b);
      const turf = turfOf.get(b.turf_id);
      // Playing Saturday: a dark block its crews could light, outlined in its turf's colour.
      const inPlay = Boolean(play?.has(b.id)) && state === 'dark';
      // A lit block in its turf's colour; on no turf, the page's green.
      const lit = hexOf(turf?.color) || colour.lit;
      const poly = L.polygon(ring, {
        renderer, className: ['city-block', `city-block--${inPlay ? 'play' : state}`].join(' '),
        color: state === 'lit' || inPlay ? lit : colour.dark, weight: state === 'lit' || inPlay ? 2 : 1,
        fillColor: state === 'lit' || inPlay ? lit : colour.dark, fillOpacity: state === 'lit' ? 0.6 : inPlay ? 0.3 : state === 'dark' ? 0.12 : 0.03,
        dashArray: state === 'empty' ? [3, 4] : inPlay ? [6, 4] : null,
      }).addTo(group);
      // A tooltip is HTML: the block's name comes from a file and is escaped.
      const tip = turf ? w('city.map.tipTurf', { tip: tipOf(b, w), turf: turf.name }) : tipOf(b, w);
      poly.bindTooltip(esc(inPlay ? t('city.play.tip', { tip }) : tip), { sticky: true, className: 'ptw-tt' });
      bounds.push(...ring);
    }
    // Fitted to the blocks once: a later count must not move a map someone is reading.
    if (bounds.length && !fitted.current) {
      fitted.current = true;
      boundsRef.current = bounds;
      map.fitBounds(bounds, FIT);
    }
  }, [blocks, turfs, w, play]);
  return <div ref={boxRef} className="city-map" role="img" aria-label={w('city.map.label')} />;
}

// Words of this screen's own, about the file picked: shown as they are.
const said = (words) => Object.assign(new Error(words), { said: true });
const readJson = async (file, w) => {
  if (!file) return undefined;
  if (file.size > MAX_FILE) throw said(w('city.load.tooBig'));
  try { return JSON.parse(await file.text()); } catch { throw said(w('city.load.notJson')); }
};

function LoadBlocks({ onDone, w }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [has, setHas] = useState(false);
  const blocksRef = useRef(null);
  const hoodsRef = useRef(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setDone(null);
    try {
      const file = blocksRef.current?.files?.[0];
      const geojson = await readJson(file, w);
      const neighbourhoods = await readJson(hoodsRef.current?.files?.[0], w);
      const r = await action('blocks.load', { geojson, ...(neighbourhoods ? { neighbourhoods } : {}), source: file.name.slice(0, 200) });
      setDone(r);
      onDone();
    } catch (err) {
      setError(!err.said && noAnswer(err) ? t('city.failed') : err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="city-load" onSubmit={submit}>
      <label htmlFor={`${id}-b`}>{w('city.load.blocks')}</label>
      <input ref={blocksRef} id={`${id}-b`} type="file" accept=".geojson,.json,application/geo+json,application/json" onChange={(e) => setHas(Boolean(e.target.files?.length))} />
      <label htmlFor={`${id}-h`}>{w('city.load.hoods')}</label>
      <input ref={hoodsRef} id={`${id}-h`} type="file" accept=".geojson,.json,application/geo+json,application/json" aria-describedby={`${id}-hh`} />
      <p id={`${id}-hh`} className="city-load__hint">{w('city.load.hoodsHint')}</p>
      <p className="city-load__hint">{w('city.load.replace')}</p>
      <div className="city-load__acts">
        <button type="submit" className="btn btn-primary" disabled={busy || !has}>{w(busy ? 'city.load.busy' : 'city.load.go')}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {done && (
        <p role="status">
          {w('city.load.done', { n: done.blocks })}{done.skipped ? ` ${t('city.load.skipped', { n: done.skipped })}` : ''}
        </p>
      )}
    </form>
  );
}

function Turfs({ turfs, onDone }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  // The desk names a captain from the turf's own crew.
  const pick = async (turf, userId) => {
    setBusy(turf.id); setError(null);
    try {
      await action('turf.captain', { turf_id: turf.id, user_id: userId || null });
      await onDone();
    } catch (err) {
      setError(noAnswer(err) ? t('city.failed') : err.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section aria-labelledby="city-turfs-h" className="city-turfs">
      <h2 id="city-turfs-h">{t('city.turfs.h')}</h2>
      {turfs.length === 0 ? (
        <p className="city-turfs__about">
          {t('city.turfs.noneAbout', { link: <Link key="link" to="/map">{t('city.turfs.noneLink')}</Link> })}
        </p>
      ) : (
        <>
          <p className="city-turfs__about">{t('city.turfs.about')} {t('city.turfs.captainHint')}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="city-table-wrap">
            <table className="city-table">
              <thead>
                <tr>
                  <th scope="col">{t('city.turfs.name')}</th>
                  <th scope="col">{t('city.turfs.captain')}</th>
                  <th scope="col">{t('city.turfs.crew')}</th>
                  <th scope="col" className="num">{t('city.turfs.lit')}</th>
                  <th scope="col" className="num">{t('city.turfs.blocks')}</th>
                </tr>
              </thead>
              <tbody>
                {turfs.map((x) => (
                  <tr key={x.id} data-testid="city-turf">
                    <th scope="row">
                      <span className="city-swatch" aria-hidden="true" style={{ background: hexOf(x.color) || undefined }} />
                      {x.name}
                    </th>
                    <td>
                      {(x.members || []).length ? (
                        <select className="city-captain" aria-label={t('city.turfs.captainOf', { turf: x.name })} value={x.captain || ''}
                          disabled={busy === x.id} onChange={(e) => pick(x, e.target.value)}>
                          <option value="">{t('city.turfs.noCaptain')}</option>
                          {x.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                        </select>
                      ) : t('city.turfs.noCaptain')}
                    </td>
                    <td>{x.crew.length ? fmt.list(x.crew) : t('city.turfs.noCrew')}</td>
                    <td className="num mono">{num(x.lit)}</td>
                    <td className="num mono">{num(x.blocks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

// Play Saturday: the plan for the coming Saturday's shifts, in words, and a
// button that shows it on the map. Only on a map of blocks.
const SATURDAY_KEY = ['blocks', 'saturday'];
const dayWords = (day) => fmt.date(`${day}T12:00:00Z`, { opts: { weekday: 'long', month: 'long', day: 'numeric' }, tz: 'UTC' });
function PlaySaturday({ playing, onPlay }) {
  const q = useQuery({ queryKey: SATURDAY_KEY, queryFn: () => apiGet('/blocks/saturday'), refetchInterval: 60_000 });
  const d = q.data;
  useEffect(() => { if (playing) onPlay(d?.available ? d.blocks : null); }, [d, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d?.available) return null;
  const turfs = new Set(d.shifts.flatMap((s) => s.turfs.map((x) => x.id))).size;
  const day = dayWords(d.day);
  const to = (m) => (m && d.meter ? t(m.percent === d.meter.percent ? 'city.play.meterSame' : 'city.play.meter', { from: d.meter.percent, to: m.percent }) : '');
  return (
    <section className="city-play" aria-labelledby="city-play-h" data-testid="city-play">
      <h2 id="city-play-h">{t('city.play.h')}</h2>
      {d.shifts.length === 0 ? (
        <p className="city-play__none">{t('city.play.noShifts', { day, link: <Link key="link" to="/shifts">{t('city.play.shiftsLink')}</Link> })}</p>
      ) : turfs === 0 ? (
        <p className="city-play__none">{t('city.play.noTurfs', { day, link: <Link key="link" to="/shifts">{t('city.play.shiftsLink')}</Link> })}</p>
      ) : (
        <>
          <p className="city-play__who">
            {day}: {t('city.play.shifts', { n: d.shifts.length })}, {t('city.play.places', { n: d.people })}, {t('city.play.turfs', { n: turfs })}.
          </p>
          <p data-testid="city-play-most">
            <strong>{t('city.play.most', { n: d.at_most.blocks })}</strong> {to(d.at_most.meter)}
          </p>
          {d.at_pace ? (
            <p data-testid="city-play-pace">
              {t('city.play.pace', { n: d.at_pace.blocks, per: num(d.at_pace.per_place) })} {to(d.at_pace.meter)}
            </p>
          ) : <p className="city-play__none" data-testid="city-play-pace">{t('city.play.noPace')}</p>}
          <p className="city-play__acts">
            <button type="button" className="btn" aria-pressed={playing} disabled={d.at_most.blocks === 0}
              onClick={() => onPlay(playing ? null : d.blocks)}>
              {playing ? t('city.play.stop') : t('city.play.go')}
            </button>
            <span className="city-play__hint">{playing ? t('city.play.showing') : t('city.play.hint')}</span>
          </p>
        </>
      )}
    </section>
  );
}

function Meter({ data, w }) {
  const { meter, race, people } = data;
  if (!meter || !race) {
    return (
      <section className="city-meter" aria-labelledby="city-meter-h">
        <h2 id="city-meter-h">{t('city.meter.h')}</h2>
        <p className="city-meter__none">
          {t('city.meter.none', { link: <Link key="link" to="/path-to-win">{t('city.meter.noneLink')}</Link> })}
        </p>
      </section>
    );
  }
  return (
    <section className="city-meter" aria-labelledby="city-meter-h">
      <h2 id="city-meter-h">{t('city.meter.h')}</h2>
      <p className="city-meter__big">
        <strong className="mono">{meter.percent}%</strong>
        <span>{w('city.meter.big', { counted: num(meter.counted), needed: num(meter.needed) })}</span>
      </p>
      <span className="ptw-meter" role="progressbar" aria-label={w('city.meter.label')}
        aria-valuemin={0} aria-valuemax={meter.needed} aria-valuenow={meter.counted}
        aria-valuetext={w('city.meter.text', { counted: num(meter.counted), needed: num(meter.needed), pct: meter.percent })}>
        <span className="ptw-meter__fill" style={{ width: `${Math.max(meter.percent, meter.counted > 0 ? 1 : 0)}%` }} />
      </span>
      <p className="city-meter__how">{w('city.meter.how', { label: race.label, supporters: num(race.supporters_needed), people: num(people) })}</p>
    </section>
  );
}

// What the map covers, and when a riding lights: a manager's call.
function Scope({ scope, onDone }) {
  const id = useId();
  const [pick, setPick] = useState(scope.scope);
  const [pct, setPct] = useState(String(scope.lit_percent));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const ridings = BIG.includes(pick);
  const pw = wordsFor(pick);
  const choose = (name) => {
    setPick(name); setSaved(false);
    // Each kind of map starts at its own rule; the one in use keeps the campaign's.
    setPct(name === scope.scope ? String(scope.lit_percent) : BIG.includes(name) ? '1' : '0');
  };
  const submit = async (e) => {
    e.preventDefault();
    setError(null); setSaved(false);
    const n = Number(pct);
    if (ridings && !(/^\d{1,3}$/.test(pct.trim()) && n <= 100)) { setError(t('city.scope.pctBad')); return; }
    setBusy(true);
    try {
      await action('blocks.scope', { scope: pick, ...(ridings ? { lit_percent: n } : {}) });
      await onDone();
      setSaved(true);
    } catch (err) {
      setError(noAnswer(err) ? t('city.failed') : err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="city-scope" onSubmit={submit} data-testid="city-scope">
      <fieldset>
        <legend>{t('city.scope.legend')}</legend>
        {SCOPE_NAMES.map((name) => (
          <label key={name} className="city-scope__one">
            <input type="radio" name={`${id}-scope`} value={name} checked={pick === name} onChange={() => choose(name)} />
            <span>
              <strong>{t(['city.scope', name].join('.'))}</strong>
              <span className="city-scope__about">{t(['city.scope', `${name}About`].join('.'))}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {ridings && (
        <>
          <label htmlFor={`${id}-pct`}>{pw('city.scope.pct')}</label>
          <input id={`${id}-pct`} className="city-scope__pct" inputMode="numeric" value={pct} onChange={(e) => { setPct(e.target.value); setSaved(false); }} aria-describedby={`${id}-ph`} />
          <p id={`${id}-ph`} className="city-load__hint">{pw('city.scope.pctHint')}</p>
        </>
      )}
      <p className="city-load__hint">{t('city.scope.note')}</p>
      <div className="city-load__acts">
        <button type="submit" className="btn btn-primary" disabled={busy}>{t(busy ? 'city.scope.saving' : 'city.scope.save')}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p role="status">{t('city.scope.saved')}</p>}
    </form>
  );
}

export default function City() {
  const { me } = useOutletContext() ?? {};
  const qc = useQueryClient();
  const manager = me?.role === 'manager';
  // The blocks Play Saturday is showing on the map, or null when it isn't playing.
  const [play, setPlay] = useState(null);
  const q = useQuery({ queryKey: CITY_KEY, queryFn: ({ signal }) => apiGet('/blocks', { signal }), refetchInterval: 30_000 });
  const tilesQ = useQuery({ queryKey: ['mapConfig'], queryFn: () => apiGet('/map/config'), staleTime: 10 * 60_000, retry: 1 });
  const tiles = tilesQ.data?.tiles?.url ? tilesQ.data.tiles : DEFAULT_TILES;
  const data = q.data;
  // Counted again now, and put on screen: the kept copy is from before the load.
  const reload = async () => { qc.setQueryData(CITY_KEY, await apiGet('/blocks?fresh=1')); };
  const hasNeeds = data?.neighbourhoods?.[0]?.needed !== undefined;
  const scope = data?.scope;
  const w = wordsFor(scope?.scope || 'city');
  const ridings = Boolean(scope) && scope.unit !== 'block';
  const aboutKey = scope?.unit === 'ward' ? 'wards' : 'ridings';
  const scopeBox = manager && scope && (
    <details className="city-again">
      <summary>{t('city.scope.h')}</summary>
      <Scope key={[scope.scope, scope.lit_percent].join(':')} scope={scope} onDone={reload} />
    </details>
  );
  return (
    <div className="page city-page">
      <Link className="ops-back" to="/">{t('city.back')}</Link>
      <h1>{w('city.title')}</h1>
      <p className="city-about">{ridings ? (scope.lit_percent > 0 ? t(['city.about', aboutKey].join('.'), { pct: scope.lit_percent }) : t(['city.about', `${aboutKey}Any`].join('.'))) : t('city.about')}</p>
      {q.isPending && <p>{t('city.loading')}</p>}
      {q.isError && <p className="error" role="alert">{t('city.failed')}</p>}
      {data && data.blocks.length === 0 && (
        <section className="city-empty">
          <h2>{w('city.empty.h')}</h2>
          <p>{w(manager ? 'city.empty.manager' : 'city.empty.staff')}</p>
          {manager && <LoadBlocks onDone={reload} w={w} />}
          {scopeBox}
        </section>
      )}
      {data && data.blocks.length > 0 && (
        <>
          <Meter data={data} w={w} />
          <p className="city-lit" data-testid="city-lit">{w('city.lit', { n: data.lit, total: num(data.blocks.length) })}</p>
          {!ridings && <PlaySaturday playing={Boolean(play)} onPlay={(ids) => setPlay(ids ? new Set(ids) : null)} />}
          <BlockMap blocks={data.blocks} turfs={ridings ? [] : data.turfs} tiles={tiles} w={w} play={ridings ? null : play} />
          {/* Turfs are walked: they belong to maps of blocks. */}
          {!ridings && <Turfs turfs={data.turfs || []} onDone={reload} />}
          <section aria-labelledby="city-hoods-h">
            <h2 id="city-hoods-h">{w('city.hoods.h')}</h2>
            <div className="city-table-wrap">
              <table className="city-table">
                <thead>
                  <tr>
                    <th scope="col">{w('city.hoods.name')}</th>
                    <th scope="col" className="num">{t('city.hoods.lit')}</th>
                    {hasNeeds && <th scope="col" className="num">{t('city.hoods.needed')}</th>}
                    <th scope="col" className="num">{w('city.hoods.blocks')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.neighbourhoods.map((n) => (
                    <tr key={n.name} data-done={hasNeeds && n.counted >= n.needed ? 'yes' : undefined}>
                      <th scope="row">{n.name || w('city.hoods.noName')}</th>
                      <td className="num mono">{num(n.lit)}</td>
                      {hasNeeds && <td className="num mono">{num(n.needed)}</td>}
                      <td className="num mono">{num(n.blocks)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {manager && (
            <details className="city-again">
              <summary>{t('city.load.again')}</summary>
              <LoadBlocks onDone={reload} w={w} />
            </details>
          )}
          {scopeBox}
        </>
      )}
    </div>
  );
}
