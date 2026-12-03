// What a demo city other than Vancouver is made of (DEMO.md 3.9): the
// shape vancouver.js has, from one city's own made-up cast and its street
// map (streets/<key>.js, made by scripts/demo-place-streets.mjs from
// OpenStreetMap, kept here as numbers; the server never looks anything
// up). Nobody and no address in a sample is real:
//   - the people's surnames, the opponents and their elector organizations,
//     and the halls are made up; a first name alone names nobody;
//   - the streets and neighbourhoods are real, but every house number is in
//     a range none of the city's streets of those names has (data's
//     `house`, above twice the highest number found anywhere in the city);
//   - each pin is on its street's straight piece of centreline, so it is in
//     the roadway, never on somebody's lot;
//   - emails are at example.org; phones are in a range kept for fiction,
//     or there is none.
// The rules are a sample's, made up: nothing here is legal advice.
const DAY_SEED = 20261201;

// The same sample every time: a small seeded generator, never Math.random
// (lib/samplecampaign.js uses the same one).
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const seedOf = (text) => {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h | 0;
};

// An email's local part from a name: letters a to z only.
const ascii = (s) => s.replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z]/g, '').toLowerCase();

// Where a house's dot goes: (number - first) / 100 of the way along its
// street's piece, low-numbered end first, so numbers rise along the street.
export const pinOn = (segment, number, first) => {
  const f = (number - first) / 100;
  const [[a, b], [c, d]] = segment;
  return { lat: Number((a + f * (c - a)).toFixed(6)), lng: Number((b + f * (d - b)).toFixed(6)) };
};

// The people: n of them, spread over the neighbourhoods in turn.
export const peopleOf = (cast, data, n) => {
  const r = rng(DAY_SEED ^ seedOf(cast.key));
  const pick = (list) => list[Math.floor(r() * list.length)];
  const [first, last] = data.house;
  const areas = data.areas.filter((a) => a.streets.length);
  const out = [];
  for (let i = 0; i < n; i++) {
    const area = areas[i % areas.length];
    const given = pick(cast.firstNames);
    const surname = pick(cast.surnames);
    const tags = cast.tags.filter(() => r() < 0.12);
    const number = first + Math.floor(r() * (last - first + 1));
    const street = pick(area.streets);
    const email = r() < 0.6;
    const phone = r() < 0.7;
    out.push({
      area: area.name,
      first_name: given,
      last_name: surname,
      address: `${number} ${street}`,
      city: cast.city,
      ...pinOn(area.segments[street], number, first),
      email: email ? `${ascii(given)}.${ascii(surname)}.${i}@example.org` : null,
      phone: phone && cast.phone ? cast.phone(Math.floor(r() * 1000)) : null,
      tags: tags.length ? tags : null,
      knock: r() < 0.55 ? (r() < 0.62 ? { outcome: 'contacted', rating: pick(['1', '1', '2', '2', '2', '3', '3', '4']) } : { outcome: pick(['no_answer', 'no_answer', 'left_lit', 'refused']) }) : null,
      gift: r() < 0.08 ? pick(cast.gifts) : null,
    });
  }
  return out;
};

// A sample event's address: a number from the place's own range.
export const venue = (data, hall, street, offset = 50) => `${hall}, ${data.house[0] + offset} ${street}`;

// → the place, in vancouver.js's shape.
export const cityPlace = (cast, data) => {
  const box = [
    Math.min(...data.areas.map((a) => a.box[0])), Math.min(...data.areas.map((a) => a.box[1])),
    Math.max(...data.areas.map((a) => a.box[2])), Math.max(...data.areas.map((a) => a.box[3])),
  ];
  const areas = data.areas.filter((a) => a.streets.length).map(({ name, color, box: b }) => ({ name, color, box: [...b] }));
  return {
    key: cast.key,
    label: cast.label,
    country: cast.country,
    region: cast.region,
    city: cast.city,
    tz: cast.tz,
    currency: cast.currency,
    locale: cast.locale,
    // Only languages the app ships words for.
    languages: [...cast.languages],
    slates: cast.slates.map((s) => ({ ...s })),
    rules: { note: 'Sample rules, made up for the demo, not legal advice.' },
    map: { box },
    candidates: cast.opponents.map((o) => ({ ...o })),
    people: 200,
    // The same dataset whatever the kind: a kind adds its own name, start
    // and lines to try (server/demo/kinds/), not people.
    dataset(kind, n = this.people) {
      return {
        opponents: cast.opponents.map((o) => ({ ...o })),
        areas,
        people: peopleOf(cast, data, n),
        shifts: cast.shifts.map((s) => [...s]),
        events: cast.events.map((e) => ({ ...e, ...(e.table ? { table: { ...e.table } } : {}) })),
      };
    },
  };
};
