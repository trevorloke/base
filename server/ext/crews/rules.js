// Crews: the arithmetic (pure).
//
//   seats     a shift's capacity against who holds a place on it (assigned,
//             confirmed or checked in). A shift with no capacity has no
//             seats to count: it is never short.
//   nearest   volunteers by how far they live from where the shift is: the
//             middle of its turfs. Someone with no place on the map comes
//             after everyone who has one; a shift with no turf sorts by name.
export const seatsOf = (capacity, filled) => {
  const cap = Number(capacity) > 0 ? Number(capacity) : null;
  return { capacity: cap, filled, short: cap == null ? 0 : Math.max(0, cap - filled) };
};

// Kilometres between two places, as the crow flies.
export const kmBetween = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
};

// The middle of every corner of every turf, or null with none.
export const middleOfTurfs = (polygons) => {
  const pts = polygons.flatMap((p) => (Array.isArray(p) ? p : [])).filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (!pts.length) return null;
  return [pts.reduce((a, c) => a + c[0], 0) / pts.length, pts.reduce((a, c) => a + c[1], 0) / pts.length];
};

export const nearestFirst = (people, middle) => people
  .map((p) => ({ ...p, km: middle && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? Math.round(kmBetween(middle, [p.lat, p.lng]) * 10) / 10 : null }))
  .sort((a, b) => (a.km == null) - (b.km == null) || (a.km ?? 0) - (b.km ?? 0) || a.name.localeCompare(b.name));
