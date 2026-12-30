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
// ── What the map covers ──
// A campaign is not always a city. The same model holds at every size:
// units, each in a group, and a unit lights when the campaign has really
// talked with the people in it.
//
//   scope      units      groups            a unit lights when…
//   city       blocks     neighbourhoods    anyone on it has been reached
//   riding     blocks     neighbourhoods    anyone on it has been reached
//   province   ridings    regions           a share of its people have been
//   country    ridings    provinces         a share of its people have been
//
// A riding (an electoral district, provincial or federal) is worked block
// by block, as a city is. A province-wide or country-wide campaign counts
// whole ridings, where one conversation says nothing: there a riding
// lights once lit_percent of the people on file who live in it have been
// reached (1 in 100 unless the campaign sets its own), and never on fewer
// than one. At 0 the rule is the block's: anyone at all.
export const SCOPES = Object.freeze({
  city: Object.freeze({ unit: 'block', group: 'neighbourhood', lit_percent: 0 }),
  riding: Object.freeze({ unit: 'block', group: 'neighbourhood', lit_percent: 0 }),
  // Municipal wards, the city's own ridings: one ward's seat is worked block
  // by block like a riding; a city-wide race in a ward city counts its wards
  // the way a province counts ridings.
  ward: Object.freeze({ unit: 'block', group: 'neighbourhood', lit_percent: 0 }),
  wards: Object.freeze({ unit: 'ward', group: 'area', lit_percent: 1 }),
  province: Object.freeze({ unit: 'riding', group: 'region', lit_percent: 1 }),
  country: Object.freeze({ unit: 'riding', group: 'province', lit_percent: 1 }),
});
export const SCOPE_NAMES = Object.freeze(Object.keys(SCOPES));
// Where a campaign starts before a manager says: a provincial or federal
// campaign is one riding; anything else is a city.
export const scopeFor = (jurisdiction) => (['bc-provincial', 'federal'].includes(jurisdiction) ? 'riding' : 'city');
// How many of a unit's people must have been reached for it to light.
export const litAt = (people, percent) => Math.max(1, Math.ceil((Number(people) || 0) * (Number(percent) || 0) / 100 - 1e-9));
export const isLit = (r, percent = 0) => r.talked > 0 && r.talked >= litAt(r.people, percent);
// A row's own answer when it carries one (index.js sets it by the campaign's rule); else the block's rule.
const litOf = (r) => (r.lit === undefined ? r.talked > 0 : Boolean(r.lit));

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
    if (litOf(r)) n.lit += 1;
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
    if (litOf(r)) c.lit += 1;
  }
  return { owners, turfs: rings.map(({ t }) => ({ id: t.id, name: t.name, color: t.color || null, crew: t.crew || [], members: t.members || [], captain: t.captain || null, ...count.get(t.id) })) };
};

// What one member sees of their own work (GET /blocks/mine). rows are the
// campaign's blocks as counted for the desk; mine is [{ id, at }], the
// blocks this member has had a conversation on.
//   first   they were the one who lit it: nobody reached anyone there sooner
//   neighbourhoods   only the ones they have worked in, with how many of
//             its blocks that have anyone on file are lit. Never the number
//             a neighbourhood needs: that comes from the win number, which
//             is the desk's.
export const mineOf = (rows, mine) => {
  const at = new Map(mine.map((m) => [m.id, new Date(m.at).getTime()]));
  const blocks = rows.filter((r) => at.has(r.id)).map((r) => ({
    id: r.id, name: r.name, neighbourhood: r.neighbourhood || '',
    at: new Date(at.get(r.id)).toISOString(),
    // A count kept from a moment ago may not know of their conversation yet.
    first: r.first_at == null || at.get(r.id) <= new Date(r.first_at).getTime(),
  })).sort((a, b) => b.at.localeCompare(a.at));
  const worked = new Set(blocks.map((b) => b.neighbourhood));
  const neighbourhoods = tally(rows.filter((r) => worked.has(r.neighbourhood || '')), null)
    .map((n) => ({ name: n.name, blocks: n.with_people, lit: n.lit, mine: blocks.filter((b) => b.neighbourhood === n.name).length }));
  return { blocks, lit: blocks.length, first: blocks.filter((b) => b.first).length, neighbourhoods };
};

// Play Saturday (GET /blocks/saturday): what the coming Saturday's shifts
// could light, as a count a person can make by hand.
//
//   rows     the blocks as counted, each with id, name, neighbourhood, people, lit
//   owners   block id → turf id (ownersOf)
//   shifts   Saturday's shifts: [{ id, people, turfs: [turf id] }]
//   share    the meter's share (shareOf), or null with no win number
//   history  { blocks, places }: blocks first lit and places held on shifts
//            that carried a turf, over the last four weeks
//
// The blocks in play are the dark ones with someone on file, on a turf a
// Saturday shift carries, in the order a list is read: by turf, then name.
//   at_most  all of them: every crew finishes its turf
//   at_pace  the campaign's own pace (blocks lit per place held) times the
//            places filled on Saturday, never more than at_most. null until
//            the campaign has four weeks with a block lit and a place held.
// Each comes with the meter as it would read then.
export const PLAY_WEEKS = 4;
export const playOf = ({ rows, owners, shifts, share, history }) => {
  const turfs = new Set(shifts.flatMap((s) => s.turfs));
  const people = shifts.reduce((a, s) => a + s.people, 0);
  const play = rows.filter((r) => !litOf(r) && r.people > 0 && turfs.has(owners.get(r.id)))
    .sort((a, b) => String(owners.get(a.id)).localeCompare(String(owners.get(b.id))) || a.name.localeCompare(b.name));
  const meterWith = (n) => {
    const lit = new Set(play.slice(0, n).map((r) => r.id));
    return meterOf(tally(rows.map((r) => (lit.has(r.id) ? { ...r, lit: true } : r)), share));
  };
  const pace = history && history.blocks > 0 && history.places > 0 ? history.blocks / history.places : null;
  const atPace = pace == null ? null : Math.min(play.length, Math.round(pace * people));
  return {
    people,
    blocks: play.map((r) => r.id),
    meter: meterOf(tally(rows, share)),
    at_most: { blocks: play.length, meter: meterWith(play.length) },
    at_pace: atPace == null ? null : { blocks: atPace, meter: meterWith(atPace), per_place: Math.round(pace * 10) / 10, from: history },
  };
};

// The coming Saturday as YYYY-MM-DD: today, if today is one. days are the
// next seven days in the campaign's zone, today first.
export const saturdayOf = (days) => days.find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 6) || null;
