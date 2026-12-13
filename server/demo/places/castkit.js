// What Tokyo, Mumbai and Cape Town are made of (DEMO.md 3.9): the shape
// vancouver.js has, from one city's own made-up cast (tokyo.js, mumbai.js,
// cape-town.js) and its street map (data/<key>.js, made by hand with
// scripts/demo-streets.mjs from OpenStreetMap and kept here as numbers; the
// server never looks anything up). Nobody and no address in a sample is
// real:
//   - the people's surnames, the opponents and their elector organizations,
//     and the halls are made up; a first name alone names nobody;
//   - the streets and neighbourhoods are real, but every address is one the
//     city does not have: in Mumbai and Cape Town a house number in a range
//     none of the city's streets of those names has (data's `house`); in
//     Tokyo, where an address is a block in a district and not a number on
//     a street, a chome (the district's numbered part) the district does
//     not have;
//   - each pin is on its street's straight piece of centreline, so it is in
//     the roadway, never on somebody's lot;
//   - emails are at example.org; there are no phones (no range kept for
//     fiction was found for these three countries).
// The rules are a sample's, made up: nothing here is legal advice.
import { flavouredDataset, scaledPeople } from '../kinds/shape.js';
import { WEBSITE } from '../../lib/samplecast.js';

// The made-up halls of a cast's events (their names, before the address).
const EVENT_HALLS = (events) => events.map((e) => e.where);
export const NOTE = 'Sample rules, made up for the demo, not legal advice.';

// The same sample every time: a small seeded generator, never Math.random
// (lib/samplecampaign.js uses the same one).
export const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const seedOf = (text) => {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h | 0;
};

// An email's local part from a name: letters a to z only.
export const ascii = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z]/g, '').toLowerCase();

// A point f (0 to 1) of the way along a straight piece [[lat, lng], [lat, lng]]:
// on the centreline, so in the roadway.
export const pinOn = (segment, f) => {
  const [[a, b], [c, d]] = segment;
  const t = Math.min(1, Math.max(0, f));
  return { lat: Number((a + t * (c - a)).toFixed(6)), lng: Number((b + t * (d - b)).toFixed(6)) };
};

// A street address: a number from the sample's own range, then the street
// and the neighbourhood ("9912 Kloof Street, Gardens"). Its pin is
// (number - first) / 100 of the way along the piece, so numbers rise along
// the street and one address is one dot.
export const numberedDoor = ({ house: [first, last] }) => (r, street, area) => {
  const n = first + Math.floor(r() * (last - first + 1));
  return { house_number: String(n), address: `${n} ${street}, ${area.name}`, f: (n - first) / 100 };
};

// The people: n of them, spread over the neighbourhoods in turn.
// door(r, street, area) → { address, house_number, f }.
// flavour (a kind's people: server/demo/kinds/): its tags, how its door
// conversations went, and its gifts. Left out, the cast's own.
export const peopleOf = (cast, data, n, flavour = null) => {
  const { tags: tagList, ratings, giftRate, gifts } = {
    tags: cast.tags, ratings: ['1', '1', '2', '2', '2', '3', '3', '4'], giftRate: 0.08, gifts: cast.gifts, ...(flavour || {}),
  };
  const r = rng(20261203 ^ seedOf(cast.key));
  const pick = (list) => list[Math.floor(r() * list.length)];
  const areas = data.areas.filter((a) => a.streets.length);
  const door = cast.door(data);
  const out = [];
  for (let i = 0; i < n; i++) {
    const area = areas[i % areas.length];
    const given = pick(cast.firstNames);
    const surname = pick(cast.surnames);
    const tags = tagList.filter(() => r() < 0.12);
    const street = pick(area.streets);
    const { address, house_number, f } = door(r, street, area);
    const email = r() < 0.6;
    out.push({
      area: area.name,
      first_name: given,
      last_name: surname,
      address,
      house_number,
      city: cast.city,
      ...pinOn(area.segments[street], f),
      email: email ? `${ascii(given)}.${ascii(surname)}.${i}@example.org` : null,
      phone: null,
      tags: tags.length ? tags : null,
      // What happened at the door, for about half of them.
      knock: r() < 0.55 ? (r() < 0.62 ? { outcome: 'contacted', rating: pick(ratings) } : { outcome: pick(['no_answer', 'no_answer', 'left_lit', 'refused']) }) : null,
      gift: r() < giftRate ? pick(gifts) : null,
    });
  }
  return out;
};

// → the place, in vancouver.js's shape; null while its street map is not
// made yet (the chooser then shows it as coming soon).
export const cityPlace = (cast, data) => {
  if (!data) return null;
  const box = [
    Math.min(...data.areas.map((a) => a.box[0])), Math.min(...data.areas.map((a) => a.box[1])),
    Math.max(...data.areas.map((a) => a.box[2])), Math.max(...data.areas.map((a) => a.box[3])),
  ];
  const areas = data.areas.filter((a) => a.streets.length).map(({ name, color, box: b }) => ({ name, color, box: [...b] }));
  const events = cast.events(data);
  return {
    key: cast.key,
    label: cast.label,
    country: cast.country,
    region: cast.region,
    city: cast.city,
    tz: cast.tz,
    currency: cast.currency,
    locale: cast.locale,
    // The app's English: these samples' words are English, the names romanised.
    languages: ['en'],
    slates: cast.slates.map((s) => ({ ...s })),
    rules: { note: NOTE },
    map: { box },
    candidates: cast.opponents.map((o) => ({ ...o })),
    people: 200,
    // What a kind's own sample (server/demo/kinds/shape.js) is put on:
    // the neighbourhoods, a corner in each to meet at, and the made-up halls.
    areas: areas.map(({ name }) => ({ name })),
    meet: { ...cast.meet },
    halls: [...(cast.halls || EVENT_HALLS(events))],
    giftScale: cast.giftScale || 1,
    // A political campaign's sample is the cast's own; another kind's is
    // its flavour (kind.sample) on the same streets and people.
    dataset(kind, n = this.people) {
      const flavour = kind?.sample ? kind.sample(this) : null;
      if (flavour) return flavouredDataset(flavour, { areas, people: peopleOf(cast, data, n, scaledPeople(flavour.people, this.giftScale)) });
      return {
        opponents: cast.opponents.map((o) => ({ ...o })),
        areas,
        people: peopleOf(cast, data, n),
        shifts: cast.shifts.map((s) => [...s]),
        events: events.map((e) => ({ ...e, ...(e.table ? { table: { ...e.table } } : {}) })),
        // An election's website, in the same made-up words as Vancouver's.
        website: WEBSITE,
      };
    },
  };
};

// A street map, or null while it is not made yet (data/<key>.js is written
// by scripts/demo-streets.mjs).
export const streetsOf = async (key) => {
  try {
    return (await import(`./data/${key}.js`)).default || null;
  } catch (e) {
    if (e?.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw e;
  }
};
