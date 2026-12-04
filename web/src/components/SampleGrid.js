// The sample's own map on the demo (DEMO.md 3.9.5, 3.11): a plain paper
// background with the sample's streets drawn on it and their names, and the
// corner note "Sample streets, made up". It stands in for any outside map:
// drawn in the browser, never fetched, so the demo asks no map service for
// anything (the demo's page policy forbids it anyway: server/demo/private.js)
// and no pin ever seems to sit on someone's real home.
//
// The streets come from the sample itself: each sample person's pin is on
// the roadway of their street (server/lib/samplecast.js pinFor), so the
// pins of one street lie on one line. A street is drawn from its first pin
// to its last, a little longer each way. No street list, no place data and
// nothing of any city is in the app's bundle.
//
//   streetsFrom(persons)          → [{ name, a: [lat, lng], b: [lat, lng] }]
//   drawTile(ctx, tile, streets)  one paper tile (a canvas's 2D context)
//   sampleGridLayer(L, getPersons, { note })  a Leaflet layer: the paper,
//                                 the streets, and their names from zoom 15
//   onSampleMap(me)               whether this map is the demo's
//   mapCredit(me, attribution)    the small map's corner: the note on the demo
//   cardPersons(...)              whose streets the small map draws
// The Map (pages/Map.jsx) and the small map on Today (MapWindowMap.jsx)
// each call it in place of their street map's layer on the demo; nowhere
// else changes.
//
// When the demo's map is Google's (GET /api/map/config says google.demo),
// the Map draws Google's tiles from base.win's own /tiles over this paper,
// and the paper's street names only while Google's aren't drawing: past the
// demo's daily map limits, or while Google isn't answering, the map is this
// paper again, never a blank. The small map on Today stays on the paper.
//   googleOnDemo(me, config)      whether the Map draws Google over the paper
import { demoOf, t } from '../demo.js';

export const onSampleMap = (me) => Boolean(demoOf(me));
export const googleOnDemo = (me, config) => onSampleMap(me) && config?.google?.demo === true && config?.google?.tiles === true;
// The Map's corner note on the demo: the made-up streets, or over Google's
// map, the made-up people and house numbers.
export const sampleNote = (google) => t(google ? 'demo.map.noteGoogle' : 'demo.map.note');
// The Map's line while Google's map isn't drawing on the demo.
export const googleDownWords = () => t('demo.map.googleDown');

// The small map's corner (MapWindowMap.jsx): on the demo the sample note,
// never a street map's credit (none is drawn); elsewhere the credit as before.
export const mapCredit = (me, attribution) => {
  if (onSampleMap(me)) return { note: t('demo.map.note') };
  return attribution ? { html: attribution } : null;
};
// The people whose streets the small map draws on the demo: a manager's
// card (a band) has no doors of its own, so it draws the whole sample's.
// Off the demo: none (no grid at all).
export const cardPersons = ({ sampleMap, band, mine, all }) => {
  if (!sampleMap) return undefined;
  return band ? all : mine;
};

// '9912 Main St, Vancouver' → 'Main St'. A number first, then the street,
// up to a comma. Anything else is no street.
export const streetOf = (address) => {
  const m = /^\s*\d+[A-Za-z]?\s+([^,\n]{2,60})/.exec(String(address ?? ''));
  return m ? m[1].trim().replace(/\s+/g, ' ') : null;
};

const num = (v) => (typeof v === 'number' ? v : v == null || v === '' ? NaN : Number(v));
// Each street with two or more pins: the two pins furthest apart along it,
// pushed out by a fifth of its length each way (a little road beyond the
// last door).
export const streetsFrom = (persons, { reach = 0.2 } = {}) => {
  const by = new Map();
  for (const p of Array.isArray(persons) ? persons : []) {
    const lat = num(p?.lat); const lng = num(p?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const name = streetOf(p.address);
    if (!name) continue;
    if (!by.has(name)) by.set(name, []);
    by.get(name).push([lat, lng]);
  }
  const out = [];
  for (const [name, pts] of by) {
    if (pts.length < 2) continue;
    // The furthest pair: from any pin, the pin furthest from it, then the
    // pin furthest from that one (exact for pins on one line).
    const far = (from) => pts.reduce((best, q) => ((q[0] - from[0]) ** 2 + (q[1] - from[1]) ** 2 > (best[0] - from[0]) ** 2 + (best[1] - from[1]) ** 2 ? q : best), from);
    const a0 = far(pts[0]); const b0 = far(a0);
    if (a0[0] === b0[0] && a0[1] === b0[1]) continue;
    const d = [b0[0] - a0[0], b0[1] - a0[1]];
    out.push({ name, a: [a0[0] - d[0] * reach, a0[1] - d[1] * reach], b: [b0[0] + d[0] * reach, b0[1] + d[1] * reach] });
  }
  return out.sort((x, y) => x.name.localeCompare(y.name));
};

// The paper's colours, from the page's own (app.css roles), so the map
// follows light and dark like every screen.
export const PAPER = { page: '#f3f1ea', line: '#d9d4c7', street: '#ffffff', edge: '#c9c2b0' };
export const paperColours = (doc = typeof document === 'undefined' ? null : document) => {
  try {
    const s = doc && doc.defaultView?.getComputedStyle(doc.documentElement);
    const v = (name, d) => (s?.getPropertyValue(name) || '').trim() || d;
    return { page: v('--panel', PAPER.page), line: v('--line', PAPER.line), street: v('--card', PAPER.street), edge: v('--line-strong', PAPER.edge) };
  } catch { return { ...PAPER }; }
};

// One tile: the paper, a faint 100 m grid from zoom 15, and the streets as
// roads (an edge, then the road over it). tile: { x, y, size, zoom,
// project([lat, lng]) → [px, py] in the zoom's pixels }.
export const drawTile = (ctx, tile, streets, colours = PAPER) => {
  const { x, y, size, zoom, project } = tile;
  ctx.fillStyle = colours.page;
  ctx.fillRect(0, 0, size, size);
  const width = Math.max(2, Math.min(18, 2 ** (zoom - 13) * 1.5));
  let drawn = 0;
  for (const pass of ['edge', 'street']) {
    ctx.strokeStyle = colours[pass];
    ctx.lineWidth = pass === 'edge' ? width + 2 : width;
    ctx.lineCap = 'round';
    for (const s of streets) {
      const [ax, ay] = project(s.a); const [bx, by] = project(s.b);
      const lx = ax - x; const ly = ay - y; const mx = bx - x; const my = by - y;
      // Only the streets that cross this tile (with the road's width).
      const pad = width + 2;
      if (Math.max(lx, mx) < -pad || Math.min(lx, mx) > size + pad || Math.max(ly, my) < -pad || Math.min(ly, my) > size + pad) continue;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(mx, my);
      ctx.stroke();
      if (pass === 'street') drawn += 1;
    }
  }
  return drawn;
};

// The Leaflet layer: a grid of drawn tiles, and the street names as labels
// (zoom 15 and in) that are never cut at a tile's edge. getPersons() is
// read whenever the sample's people change: call layer.refresh().
export const sampleGridLayer = (L, getPersons, { note = t('demo.map.note'), maxZoom = 19, names: showNames = true } = {}) => {
  let streets = streetsFrom(getPersons());
  let colours = paperColours();
  const names = L.layerGroup();
  const Grid = L.GridLayer.extend({
    createTile(coords) {
      const tile = document.createElement('canvas');
      const size = this.getTileSize();
      tile.width = size.x; tile.height = size.y;
      const map = this._map;
      const ctx = tile.getContext('2d');
      if (ctx && map) {
        drawTile(ctx, {
          x: coords.x * size.x, y: coords.y * size.y, size: size.x, zoom: coords.z,
          project: (ll) => { const p = map.project(ll, coords.z); return [p.x, p.y]; },
        }, streets, colours);
      }
      return tile;
    },
  });
  // Under every other tile layer (Google's, when it draws over it).
  const grid = new Grid({ maxZoom, attribution: note, className: 'sample-grid', zIndex: 0 });
  let namesOn = showNames;
  const label = () => {
    names.clearLayers();
    const map = grid._map;
    if (!map || !namesOn || map.getZoom() < 15) return;
    for (const s of streets) {
      const mid = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
      const pa = map.latLngToContainerPoint(s.a); const pb = map.latLngToContainerPoint(s.b);
      let deg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;
      const el = document.createElement('span');
      el.className = 'sample-grid__name';
      el.textContent = s.name;
      el.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg)`;
      names.addLayer(L.marker(mid, { icon: L.divIcon({ className: 'sample-grid__label', html: el.outerHTML, iconSize: null }), interactive: false, keyboard: false }));
    }
  };
  let on = null;
  grid.on('add', () => { on = grid._map; names.addTo(on); label(); on.on('zoomend', label); });
  grid.on('remove', () => { on?.off('zoomend', label); names.remove(); on = null; });
  grid.refresh = () => { streets = streetsFrom(getPersons()); colours = paperColours(); grid.redraw(); label(); };
  grid.streets = () => streets;
  // The street names on or off (off while Google's own are drawn over it).
  grid.showNames = (on) => { if (namesOn !== Boolean(on)) { namesOn = Boolean(on); label(); } };
  return grid;
};
