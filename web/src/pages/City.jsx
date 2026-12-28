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
const tipOf = (b) => (b.lit ? t('city.map.tipLit', { n: b.talked, name: b.name, people: num(b.people) })
  : b.people > 0 ? t('city.map.tipDark', { name: b.name, people: num(b.people) }) : t('city.map.tipEmpty', { name: b.name }));

function BlockMap({ blocks, turfs, tiles }) {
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
      // A lit block in its turf's colour; on no turf, the page's green.
      const lit = hexOf(turf?.color) || colour.lit;
      const poly = L.polygon(ring, {
        renderer, className: ['city-block', `city-block--${state}`].join(' '),
        color: state === 'lit' ? lit : colour.dark, weight: state === 'lit' ? 2 : 1,
        fillColor: state === 'lit' ? lit : colour.dark, fillOpacity: state === 'lit' ? 0.6 : state === 'dark' ? 0.12 : 0.03,
        dashArray: state === 'empty' ? [3, 4] : null,
      }).addTo(group);
      // A tooltip is HTML: the block's name comes from a file and is escaped.
      poly.bindTooltip(esc(turf ? t('city.map.tipTurf', { tip: tipOf(b), turf: turf.name }) : tipOf(b)), { sticky: true, className: 'ptw-tt' });
      bounds.push(...ring);
    }
    // Fitted to the blocks once: a later count must not move a map someone is reading.
    if (bounds.length && !fitted.current) {
      fitted.current = true;
      boundsRef.current = bounds;
      map.fitBounds(bounds, FIT);
    }
  }, [blocks, turfs]);
  return <div ref={boxRef} className="city-map" role="img" aria-label={t('city.map.label')} />;
}

// Words of this screen's own, about the file picked: shown as they are.
const said = (words) => Object.assign(new Error(words), { said: true });
const readJson = async (file) => {
  if (!file) return undefined;
  if (file.size > MAX_FILE) throw said(t('city.load.tooBig'));
  try { return JSON.parse(await file.text()); } catch { throw said(t('city.load.notJson')); }
};

function LoadBlocks({ onDone }) {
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
      const geojson = await readJson(file);
      const neighbourhoods = await readJson(hoodsRef.current?.files?.[0]);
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
      <label htmlFor={`${id}-b`}>{t('city.load.blocks')}</label>
      <input ref={blocksRef} id={`${id}-b`} type="file" accept=".geojson,.json,application/geo+json,application/json" onChange={(e) => setHas(Boolean(e.target.files?.length))} />
      <label htmlFor={`${id}-h`}>{t('city.load.hoods')}</label>
      <input ref={hoodsRef} id={`${id}-h`} type="file" accept=".geojson,.json,application/geo+json,application/json" aria-describedby={`${id}-hh`} />
      <p id={`${id}-hh`} className="city-load__hint">{t('city.load.hoodsHint')}</p>
      <p className="city-load__hint">{t('city.load.replace')}</p>
      <div className="city-load__acts">
        <button type="submit" className="btn btn-primary" disabled={busy || !has}>{t(busy ? 'city.load.busy' : 'city.load.go')}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {done && (
        <p role="status">
          {t('city.load.done', { n: done.blocks })}{done.skipped ? ` ${t('city.load.skipped', { n: done.skipped })}` : ''}
        </p>
      )}
    </form>
  );
}

function Turfs({ turfs }) {
  return (
    <section aria-labelledby="city-turfs-h" className="city-turfs">
      <h2 id="city-turfs-h">{t('city.turfs.h')}</h2>
      {turfs.length === 0 ? (
        <p className="city-turfs__about">
          {t('city.turfs.noneAbout', { link: <Link key="link" to="/map">{t('city.turfs.noneLink')}</Link> })}
        </p>
      ) : (
        <>
          <p className="city-turfs__about">{t('city.turfs.about')}</p>
          <div className="city-table-wrap">
            <table className="city-table">
              <thead>
                <tr>
                  <th scope="col">{t('city.turfs.name')}</th>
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

function Meter({ data }) {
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
        <span>{t('city.meter.big', { counted: num(meter.counted), needed: num(meter.needed) })}</span>
      </p>
      <span className="ptw-meter" role="progressbar" aria-label={t('city.meter.label')}
        aria-valuemin={0} aria-valuemax={meter.needed} aria-valuenow={meter.counted}
        aria-valuetext={t('city.meter.text', { counted: num(meter.counted), needed: num(meter.needed), pct: meter.percent })}>
        <span className="ptw-meter__fill" style={{ width: `${Math.max(meter.percent, meter.counted > 0 ? 1 : 0)}%` }} />
      </span>
      <p className="city-meter__how">{t('city.meter.how', { label: race.label, supporters: num(race.supporters_needed), people: num(people) })}</p>
    </section>
  );
}

export default function City() {
  const { me } = useOutletContext() ?? {};
  const qc = useQueryClient();
  const manager = me?.role === 'manager';
  const q = useQuery({ queryKey: CITY_KEY, queryFn: ({ signal }) => apiGet('/blocks', { signal }), refetchInterval: 30_000 });
  const tilesQ = useQuery({ queryKey: ['mapConfig'], queryFn: () => apiGet('/map/config'), staleTime: 10 * 60_000, retry: 1 });
  const tiles = tilesQ.data?.tiles?.url ? tilesQ.data.tiles : DEFAULT_TILES;
  const data = q.data;
  // Counted again now, and put on screen: the kept copy is from before the load.
  const reload = async () => { qc.setQueryData(CITY_KEY, await apiGet('/blocks?fresh=1')); };
  const hasNeeds = data?.neighbourhoods?.[0]?.needed !== undefined;
  return (
    <div className="page city-page">
      <Link className="ops-back" to="/">{t('city.back')}</Link>
      <h1>{t('city.title')}</h1>
      <p className="city-about">{t('city.about')}</p>
      {q.isPending && <p>{t('city.loading')}</p>}
      {q.isError && <p className="error" role="alert">{t('city.failed')}</p>}
      {data && data.blocks.length === 0 && (
        <section className="city-empty">
          <h2>{t('city.empty.h')}</h2>
          <p>{t(manager ? 'city.empty.manager' : 'city.empty.staff')}</p>
          {manager && <LoadBlocks onDone={reload} />}
        </section>
      )}
      {data && data.blocks.length > 0 && (
        <>
          <Meter data={data} />
          <p className="city-lit" data-testid="city-lit">{t('city.lit', { n: data.lit, total: num(data.blocks.length) })}</p>
          <BlockMap blocks={data.blocks} turfs={data.turfs} tiles={tiles} />
          <Turfs turfs={data.turfs || []} />
          <section aria-labelledby="city-hoods-h">
            <h2 id="city-hoods-h">{t('city.hoods.h')}</h2>
            <div className="city-table-wrap">
              <table className="city-table">
                <thead>
                  <tr>
                    <th scope="col">{t('city.hoods.name')}</th>
                    <th scope="col" className="num">{t('city.hoods.lit')}</th>
                    {hasNeeds && <th scope="col" className="num">{t('city.hoods.needed')}</th>}
                    <th scope="col" className="num">{t('city.hoods.blocks')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.neighbourhoods.map((n) => (
                    <tr key={n.name} data-done={hasNeeds && n.counted >= n.needed ? 'yes' : undefined}>
                      <th scope="row">{n.name || t('city.hoods.noName')}</th>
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
              <LoadBlocks onDone={reload} />
            </details>
          )}
        </>
      )}
    </div>
  );
}
