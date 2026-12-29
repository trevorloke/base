// Geometry for turfs and walk lists. Polygons are [[lat, lng], ...] rings.
import { normAddr, civicOf, unitOf, unitCompare } from '@base-win/shared/buildings';
import { doorParts, doorKey, houseCompare, unitKind } from '../../shared/units.js';

// Ray-casting point-in-polygon on lat/lng (fine at neighbourhood scale).
export const pointInPolygon = (lat, lng, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i];
    const [yj, xj] = ring[j];
    const crosses = (yi > lat) !== (yj > lat)
      && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
};

// Split "12345 72 Ave" → { number: 12345, street: '72 ave' }. Anything that
// doesn't start with a house number sorts after numbered addresses. A unit
// or suite written inside the address ("1203-13450 104 Ave", "10388 134 St
// Bsmt") is not part of the house number or the street (shared/units.js
// doorParts), so a suite walks right after its house; and the street is
// spelled one way (normAddr): "104 Ave", "104 Avenue" and "104 Ave." are one.
export const parseAddress = (address = '') => {
  const m = String(doorParts({ address }).shown || address || '').trim().match(/^(\d+)[A-Za-z]?\s+(.*)$/);
  if (!m) return { number: Infinity, street: String(address).trim().toLowerCase() };
  return { number: Number(m[1]), street: normAddr(m[2]) };
};

// The doors of one house number: by civic address, then a house's doors in
// house order (Main, then its suites) or a building's floor by floor
// (shared/buildings.js unitCompare), never in the order the database gave.
const houseKind = (u) => ['main', 'suite'].includes(unitKind(u));
const sameNumber = (a, b) => a._c.localeCompare(b._c)
  || (houseKind(a._u) && houseKind(b._u) ? houseCompare(a._u, b._u) : unitCompare(a._u, b._u));

// Walk order: street by street; along each street, one side up (odd) then the
// other side back (even) — how canvassers actually work a block.
export const walkOrder = (doors) => {
  const byStreet = new Map();
  for (const d of doors) {
    const { number, street } = parseAddress(d.address);
    if (!byStreet.has(street)) byStreet.set(street, []);
    byStreet.get(street).push({ ...d, _n: number, _c: civicOf(d), _u: unitOf(d) });
  }
  const streets = [...byStreet.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const out = [];
  for (const st of streets) {
    const list = byStreet.get(st);
    const odd = list.filter((d) => Number.isFinite(d._n) && d._n % 2 === 1).sort((a, b) => a._n - b._n || sameNumber(a, b));
    const even = list.filter((d) => Number.isFinite(d._n) && d._n % 2 === 0).sort((a, b) => b._n - a._n || sameNumber(a, b));
    const other = list.filter((d) => !Number.isFinite(d._n));
    for (const d of [...odd, ...even, ...other]) {
      const { _n, _c, _u, ...rest } = d;
      out.push(rest);
    }
  }
  return out;
};

// Group located persons into doors, by the one door key (shared/units.js
// doorKey: "Main" and blank are one door, "1203-13450 104 Ave" and 13450
// 104 Ave unit 1203 are one, the main door and a suite are two); someone
// with no address is a door of their own. A door keeps its first person's
// address and unit (as on file) and carries its parts.
export const groupDoors = (persons) => {
  const doors = new Map();
  for (const p of persons) {
    if (p.lat == null || p.lng == null) continue;
    const key = doorKey(p, { none: (x) => `person:${x.id}` });
    if (!doors.has(key)) doors.set(key, { address: p.address, unit: p.unit, lat: p.lat, lng: p.lng, persons: [], parts: doorParts(p) });
    doors.get(key).persons.push(p);
  }
  return [...doors.values()];
};

// Postgres's own point-in-polygon test, made safe for coordinates in degrees.
// Its geometry compares with a fixed tolerance of 0.000001, which on a city
// block measured in degrees is wide enough to count a person on the block
// next door (Surrey's census blocks: one person in twenty counted twice).
// Scaling both sides by 100,000, so a unit is about a metre, makes the
// tolerance far smaller than a doorstep.
//   pts: SQL for the corners as text, "(lng,lat),(lng,lat)…".
const GEO_K = 100000;
export const sqlPolygon = (pts) => `polygon(path(('(' || ${pts} || ')')::polygon) * point(${GEO_K}, 0))`;
export const sqlPoint = (lng = 'p.lng', lat = 'p.lat') => `point(${lng} * ${GEO_K}, ${lat} * ${GEO_K})`;
