// City blocks out of a city's open data (pure). Open data portals hand out
// GeoJSON: a FeatureCollection of Polygon or MultiPolygon features, corners
// as [lng, lat]. A block here is one ring of [lat, lng] corners, as a turf
// is (server/lib/geo.js).
//
//   blocksFrom(geojson, { nameField, neighbourhoodField, neighbourhoods })
//     → { blocks: [{ name, neighbourhood, polygon, holes }], skipped }
//
// A MultiPolygon gives its largest outline. A block that wraps another
// (a crescent around a cul-de-sac: Surrey's census blocks have 34) keeps
// its holes, so the people inside one count on the inner block alone. A block's
// name comes from nameField, else the first usual property that has one,
// else "Block 12" by its place in the file. Its neighbourhood comes from
// neighbourhoodField, else a usual property (neighbourhood, district,
// ward…), else from a second file of neighbourhood shapes
// (many cities publish blocks with no names at all): the shape its middle
// falls in. Where shapes overlap (Surrey's City Centre lies inside Whalley)
// the smallest one that holds the middle wins. A block whose middle falls in
// none (a bent block on the city's edge) takes the shape most of its corners
// fall in.
import { pointInPolygon } from '../../lib/geo.js';

export const MAX_BLOCKS = 20_000;
export const MAX_CORNERS = 400;
const HOODS = ['neighbourhood', 'neighborhood', 'NEIGHBOURHOOD', 'NEIGHBORHOOD', 'hood', 'local_area', 'geo_local_area', 'district', 'DISTRICT', 'ward', 'WARD'];
// Ridings: the names Elections BC, Elections Canada and Statistics Canada give an electoral district.
const RIDING_NAMES = ['ED_NAME', 'ED_NAMEE', 'EDNAME', 'FEDENAME', 'FEDNAME', 'ENNAME', 'ED_NAME_EN', 'ELECTORAL_DISTRICT_NAME', 'electoral_district', 'riding', 'RIDING'];
// Wards: the names cities give a ward in their open data.
const WARD_NAMES = ['WARD_NAME', 'ward_name', 'WardName', 'WARD_DESC', 'WARD', 'ward', 'Ward', 'WARD_NUM', 'ward_number'];
// What wards are grouped by, where a city groups them at all.
const AREAS = ['area', 'AREA', 'Area', 'community', 'COMMUNITY', 'borough', 'BOROUGH', 'Borough', 'district', 'DISTRICT'];
// What ridings are grouped by: a region of a province, or the province.
const REGIONS = ['region', 'REGION', 'Region', 'PRENAME', 'PRNAME', 'province', 'PROVINCE', 'Province', 'prov_name', 'PROV_NAME'];
// DBUID: Statistics Canada's number for a census block.
const NAMES = ['name', 'NAME', 'Name', 'block', 'BLOCK', 'block_id', 'BLOCK_ID', 'DBUID', 'label', 'id', 'ID', 'OBJECTID', 'objectid'];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ringOf = (coords) => {
  if (!Array.isArray(coords)) return null;
  const out = [];
  for (const c of coords) {
    const lng = num(c?.[0]);
    const lat = num(c?.[1]);
    if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    out.push([lat, lng]);
  }
  // GeoJSON closes a ring by repeating its first corner.
  if (out.length > 1 && out[0][0] === out.at(-1)[0] && out[0][1] === out.at(-1)[1]) out.pop();
  if (out.length < 3) return null;
  if (out.length <= MAX_CORNERS) return out;
  // A coastline of a block: keep every nth corner.
  const step = out.length / MAX_CORNERS;
  return Array.from({ length: MAX_CORNERS }, (_, i) => out[Math.floor(i * step)]);
};
const area = (ring) => Math.abs(ring.reduce((a, [y, x], i) => {
  const [y2, x2] = ring[(i + 1) % ring.length];
  return a + x * y2 - x2 * y;
}, 0)) / 2;
export const MAX_HOLES = 20;
// The outline, and the holes cut out of it (the rings after a polygon's first).
const shapeFrom = (geometry) => {
  const parts = geometry?.type === 'Polygon' ? [geometry.coordinates]
    : geometry?.type === 'MultiPolygon' && Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
  const shapes = parts.map((p) => ({ ring: ringOf(p?.[0]), rest: Array.isArray(p) ? p.slice(1) : [] })).filter((x) => x.ring);
  const top = shapes.sort((a, b) => area(b.ring) - area(a.ring))[0];
  if (!top) return null;
  return { polygon: top.ring, holes: top.rest.map(ringOf).filter(Boolean).slice(0, MAX_HOLES) };
};
const outlineOf = (geometry) => shapeFrom(geometry)?.polygon || null;
const featuresOf = (g) => (g?.type === 'FeatureCollection' && Array.isArray(g.features) ? g.features
  : g?.type === 'Feature' ? [g] : Array.isArray(g) ? g : []);
const text = (v) => (v == null ? '' : String(v).trim().slice(0, 120));
const named = (props, field, usual = NAMES) => {
  if (field) return text(props?.[field]);
  for (const k of usual) if (text(props?.[k])) return text(props[k]);
  return '';
};
export const middleOf = (ring) => [
  ring.reduce((a, c) => a + c[0], 0) / ring.length,
  ring.reduce((a, c) => a + c[1], 0) / ring.length,
];

// unit: 'block' (the default), 'ward' (a city's wards, a nameless one is
// "Ward 12") or 'riding', which reads an electoral
// district's usual name and region properties and calls a nameless one
// "Riding 12".
export const blocksFrom = (geojson, { nameField = '', neighbourhoodField = '', neighbourhoods = null, neighbourhoodsField = '', unit = 'block' } = {}) => {
  const riding = unit === 'riding';
  const ward = unit === 'ward';
  const names = riding ? [...RIDING_NAMES, ...NAMES] : ward ? [...WARD_NAMES, ...NAMES] : NAMES;
  const groups = riding ? [...REGIONS, ...HOODS] : ward ? AREAS : HOODS;
  const areas = featuresOf(neighbourhoods).map((f) => ({ name: named(f?.properties, neighbourhoodsField), ring: outlineOf(f?.geometry) }))
    .filter((a) => a.name && a.ring)
    .sort((a, b) => area(a.ring) - area(b.ring));
  const blocks = [];
  let skipped = 0;
  for (const [i, f] of featuresOf(geojson).entries()) {
    const shape = shapeFrom(f?.geometry);
    if (!shape) { skipped += 1; continue; }
    const { polygon, holes } = shape;
    let neighbourhood = named(f?.properties, neighbourhoodField, groups);
    if (!neighbourhood && areas.length) {
      const [lat, lng] = middleOf(polygon);
      neighbourhood = areas.find((a) => pointInPolygon(lat, lng, a.ring))?.name || '';
      if (!neighbourhood) {
        const best = areas.map((a) => ({ name: a.name, n: polygon.filter(([y, x]) => pointInPolygon(y, x, a.ring)).length }))
          .sort((a, b) => b.n - a.n)[0];
        if (best?.n > 0) neighbourhood = best.name;
      }
    }
    blocks.push({ name: named(f?.properties, nameField, names) || `${riding ? 'Riding' : ward ? 'Ward' : 'Block'} ${i + 1}`, neighbourhood, polygon, holes });
  }
  return { blocks, skipped };
};

// What the table keeps beside the corners: their bounds, and the corners as
// Postgres reads a polygon (x is the longitude). Holes are kept the same way.
const ptsOf = (ring) => ring.map(([lat, lng]) => `(${lng},${lat})`).join(',');
export const shapeOf = (polygon, holes = []) => ({
  s: Math.min(...polygon.map((c) => c[0])), n: Math.max(...polygon.map((c) => c[0])),
  w: Math.min(...polygon.map((c) => c[1])), e: Math.max(...polygon.map((c) => c[1])),
  pts: ptsOf(polygon),
  holes: holes.map(ptsOf),
});
