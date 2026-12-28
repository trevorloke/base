// The block model's arithmetic (pure). Nothing here is a rule of any
// jurisdiction: the only number that comes from outside is the campaign's
// own supporters needed (Path to win).
//
//   A block is lit once anyone living on it has had a real conversation
//   with the campaign: a logged contact that reached them, at the door, on
//   the phone or by text.
//
//   share     supporters needed ÷ people on file who live on a block, at
//             most 1. With 12,000 needed and 48,000 on file it is a quarter.
//   needed    per neighbourhood: that share of its blocks that have anyone
//             on file, rounded up. 40 such blocks at a quarter is 10.
//   counted   per neighbourhood: its lit blocks, up to what it needs. A
//             neighbourhood lit past its need does not make up for another.
//   meter     counted ÷ needed, across the neighbourhoods.
//
// So the meter can be checked by hand: count the lit blocks per
// neighbourhood, cap each at its need, add them up.
export const shareOf = (supportersNeeded, people) => {
  const s = Number(supportersNeeded);
  const p = Number(people);
  return s > 0 && p > 0 ? Math.min(1, s / p) : null;
};

// rows: [{ neighbourhood, people, talked }] → the neighbourhoods, by name.
export const tally = (rows, share) => {
  const by = new Map();
  for (const r of rows) {
    const k = r.neighbourhood || '';
    const n = by.get(k) || { name: k, blocks: 0, with_people: 0, lit: 0 };
    n.blocks += 1;
    if (r.people > 0) n.with_people += 1;
    if (r.talked > 0) n.lit += 1;
    by.set(k, n);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name)).map((n) => {
    if (share == null) return n;
    const needed = Math.ceil(share * n.with_people - 1e-9);
    return { ...n, needed, counted: Math.min(n.lit, needed) };
  });
};

export const meterOf = (neighbourhoods) => {
  if (!neighbourhoods.length || neighbourhoods[0].needed === undefined) return null;
  const needed = neighbourhoods.reduce((a, n) => a + n.needed, 0);
  const counted = neighbourhoods.reduce((a, n) => a + n.counted, 0);
  return { needed, counted, percent: needed ? Math.floor((counted * 100) / needed) : 0 };
};

// Whose block it is: the first turf, oldest first, that the block's middle
// falls in. A block on no turf is nobody's yet. inside(lat, lng, ring) is
// the point-in-polygon test (server/lib/geo.js).
//   → { owners: block id → turf id, turfs: [{ id, name, color, crew, blocks, lit }] }
export const ownersOf = (rows, turfs, inside) => {
  const rings = turfs.map((t) => ({ t, ring: (Array.isArray(t.polygon) ? t.polygon : []).filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])) }))
    .filter((x) => x.ring.length >= 3)
    .map((x) => ({ ...x, s: Math.min(...x.ring.map((c) => c[0])), n: Math.max(...x.ring.map((c) => c[0])), w: Math.min(...x.ring.map((c) => c[1])), e: Math.max(...x.ring.map((c) => c[1])) }));
  const owners = new Map();
  const count = new Map(rings.map((x) => [x.t.id, { blocks: 0, lit: 0 }]));
  for (const r of rows) {
    const ring = r.polygon || [];
    if (!ring.length) continue;
    const lat = ring.reduce((a, c) => a + c[0], 0) / ring.length;
    const lng = ring.reduce((a, c) => a + c[1], 0) / ring.length;
    const hit = rings.find((x) => lat >= x.s && lat <= x.n && lng >= x.w && lng <= x.e && inside(lat, lng, x.ring));
    if (!hit) continue;
    owners.set(r.id, hit.t.id);
    const c = count.get(hit.t.id);
    c.blocks += 1;
    if (r.talked > 0) c.lit += 1;
  }
  return { owners, turfs: rings.map(({ t }) => ({ id: t.id, name: t.name, color: t.color || null, crew: t.crew || [], ...count.get(t.id) })) };
};
